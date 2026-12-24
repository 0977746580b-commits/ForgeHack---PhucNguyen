import type {
  BrowserIntentAction,
  PersistedCrossNavIntent,
  RedactedDomCatalog,
} from '../shared/intentTypes';
import { isSensitivePageForLlm } from '../shared/intentCompiler';
import {
  DEFAULT_WORKER_LLM_TIMEOUT_MS,
  MAX_LLM_TIMEOUT_MS,
  MIN_LLM_TIMEOUT_MS,
  composeAbortSignal,
  extractRetryHintFromBodyMs,
  extractUpstreamRateLimitSnapshot,
  isAbortError,
  isTimeoutError,
  parseRetryAfterMs,
} from '../shared/rateLimit';
import { validateExplicitHttpUrl } from '../shared/intentRouter';
import {
  LlmBudgetGuard,
  buildLlmPayloadFingerprint,
  validateAndCanonicalizeBackendEndpointUrl,
  type SecureBackendRequestEnvelope,
} from '../shared/llmAdapter';
import {
  clearCrossNavIntent,
  isCrossNavIntentMatchingUrl,
  loadCompanionEnabled,
  loadCrossNavIntent,
  loadLlmConsentSettings,
  loadVoiceSettings,
  saveCompanionEnabled,
  saveCrossNavIntent,
  saveRequestedSidepanelView,
  saveVoiceSettings,
  touchCrossNavIntentReground,
  type LlmConsentPolicySettings,
} from '../shared/storage';
import type { ExtensionMessage } from '../shared/types';
import {
  BrowserConfirmationStore,
  isConsequentialBrowserAction,
  resolveAuthorizedTabId,
  type SenderLike,
  validateMessageSender,
} from './intentAuthorization';
import { TabCompanionSyncCoordinator } from './tabSync';

export interface BackgroundHandlerDeps {
  runtimeId?: string;
  extensionBaseUrl?: string;
  confirmationStore: BrowserConfirmationStore;
  tabsApi?: typeof chrome.tabs;
  syncCoordinator?: TabCompanionSyncCoordinator;
  setGlobalCompanionEnabled?: (enabled: boolean) => Promise<void>;
  getLlmConsentSettings?: () => Promise<LlmConsentPolicySettings>;
  llmBudgetGuard?: LlmBudgetGuard;
  fetchImpl?: typeof fetch;
  isSidePanelOpen?: () => Promise<boolean>;
  openSidePanel?: (windowId?: number) => Promise<boolean>;
  now?: () => number;
}

interface WorkerLlmProxyReply {
  [key: string]: unknown;
  ok: boolean;
  data?: unknown;
  error?: string;
  retryAfterMs?: number;
  upstreamError?: string;
  cooldownMs?: number;
  deduplicated?: boolean;
}

interface WorkerDedupState {
  inFlight: Map<string, Promise<WorkerLlmProxyReply>>;
  recentSuccess: Map<
    string,
    {
      reply: WorkerLlmProxyReply;
      recordedAt: number;
    }
  >;
}

const WORKER_DEDUP_SETTLED_TTL_MS = 2500;
const workerDedupByGuard = new WeakMap<LlmBudgetGuard, WorkerDedupState>();

function getWorkerDedupState(guard: LlmBudgetGuard): WorkerDedupState {
  let state = workerDedupByGuard.get(guard);
  if (!state) {
    state = {
      inFlight: new Map(),
      recentSuccess: new Map(),
    };
    workerDedupByGuard.set(guard, state);
  }
  return state;
}

function pruneExpiredWorkerDedup(state: WorkerDedupState, now: number): void {
  for (const [key, entry] of state.recentSuccess.entries()) {
    if (now < entry.recordedAt || now - entry.recordedAt >= WORKER_DEDUP_SETTLED_TTL_MS) {
      state.recentSuccess.delete(key);
    }
  }
}

async function defaultIsSidePanelOpen(): Promise<boolean> {
  try {
    const rt = typeof chrome !== 'undefined' ? (chrome.runtime as unknown as {
      getContexts?: (filter: { contextTypes: string[] }) => Promise<unknown[]>;
    }) : undefined;
    if (typeof rt?.getContexts === 'function') {
      const contexts = await rt.getContexts({ contextTypes: ['SIDE_PANEL'] });
      return Array.isArray(contexts) && contexts.length > 0;
    }
  } catch {
    // Ignore unsupported getContexts
  }
  return false;
}

async function defaultTryOpenSidePanel(windowId?: number): Promise<boolean> {
  try {
    if (typeof chrome !== 'undefined' && chrome.sidePanel?.open && windowId !== undefined) {
      await chrome.sidePanel.open({ windowId });
      return true;
    }
  } catch {
    // Chrome may require an explicit user gesture to open the side panel
  }
  return false;
}

async function resolveTargetTab(
  tabsApi: typeof chrome.tabs | undefined,
  senderTab?: SenderLike['tab'],
  authorizedTabId?: number
): Promise<chrome.tabs.Tab | null> {
  if (typeof authorizedTabId === 'number' && tabsApi?.get) {
    try {
      return await tabsApi.get(authorizedTabId);
    } catch {
      // Fall through to sender/active tab only if same-tab
    }
  }
  if (senderTab?.id !== undefined) {
    return senderTab as chrome.tabs.Tab;
  }
  if (tabsApi?.query) {
    const [active] = await tabsApi.query({ active: true, currentWindow: true });
    return active ?? null;
  }
  return null;
}

export async function handleBackgroundMessage(
  msg: ExtensionMessage,
  sender: SenderLike | undefined,
  deps: BackgroundHandlerDeps
): Promise<Record<string, unknown>> {
  const now = deps.now ? deps.now() : Date.now();
  const senderCheck = validateMessageSender(sender, deps.runtimeId, deps.extensionBaseUrl);
  if (!senderCheck.ok) {
    return { ok: false, reason: senderCheck.reason };
  }
  const { caller } = senderCheck;

  if (msg?.type === 'SYNC_GLOBAL_COMPANION') {
    if (caller.kind !== 'extension_page') {
      return { ok: false, reason: 'privileged_extension_page_required' };
    }

    const persistGlobal = deps.setGlobalCompanionEnabled ?? saveCompanionEnabled;
    if (typeof msg.enabled === 'boolean') {
      await persistGlobal(msg.enabled);
    }

    if (!deps.syncCoordinator) {
      return { ok: false, reason: 'sync_coordinator_unavailable' };
    }

    const syncResult =
      typeof msg.tabId === 'number'
        ? await deps.syncCoordinator.syncTab(msg.tabId, {
            overrideGlobalEnabled: msg.enabled,
          })
        : await deps.syncCoordinator.syncActiveTab({
            overrideGlobalEnabled: msg.enabled,
          });

    if (typeof msg.enabled === 'boolean') {
      // Propagate global state across all other eligible open tabs in background
      void deps.syncCoordinator.syncAllEligibleTabs(msg.enabled);
    }

    return {
      ok: Boolean(syncResult?.ok),
      syncResult,
      status: syncResult?.status,
      reason: syncResult?.errorMessage ?? syncResult?.state,
    };
  }

  if (msg?.type === 'FULL_SHUTDOWN') {
    const persistGlobal = deps.setGlobalCompanionEnabled ?? saveCompanionEnabled;
    await persistGlobal(false);
    if (deps.syncCoordinator) {
      await deps.syncCoordinator.syncAllEligibleTabs(false);
    }
    return { ok: true, shutdown: true };
  }

  if (msg?.type === 'REQUEST_OPEN_SETTINGS') {
    await saveRequestedSidepanelView('settings');
    const sidePanelOpen = deps.isSidePanelOpen
      ? await deps.isSidePanelOpen()
      : await defaultIsSidePanelOpen();
    if (sidePanelOpen) {
      return { ok: true, delegatedToSidePanel: true };
    }
    const targetTab = await resolveTargetTab(deps.tabsApi, sender?.tab);
    const opened = deps.openSidePanel
      ? await deps.openSidePanel(targetTab?.windowId)
      : await defaultTryOpenSidePanel(targetTab?.windowId);
    return { ok: opened, openedSidePanel: opened };
  }

  if (msg?.type === 'REQUEST_CALIBRATION') {
    await saveRequestedSidepanelView('setup');
    const sidePanelOpen = deps.isSidePanelOpen
      ? await deps.isSidePanelOpen()
      : await defaultIsSidePanelOpen();
    if (sidePanelOpen) {
      return { ok: true, delegatedToSidePanel: true };
    }
    const targetTab = await resolveTargetTab(deps.tabsApi, sender?.tab);
    const opened = deps.openSidePanel
      ? await deps.openSidePanel(targetTab?.windowId)
      : await defaultTryOpenSidePanel(targetTab?.windowId);
    return { ok: opened, openedSidePanel: opened };
  }

  if (msg?.type === 'REQUEST_VOICE_TOGGLE') {
    const sidePanelOpen = deps.isSidePanelOpen
      ? await deps.isSidePanelOpen()
      : await defaultIsSidePanelOpen();
    if (sidePanelOpen) {
      // Side Panel is active and handles mic lifecycle directly without racing
      return { ok: true, delegatedToSidePanel: true };
    }
    if (msg.enabled === true) {
      const loadedVoiceSettings = await loadVoiceSettings();
      const voiceSettings =
        msg.voiceMode || msg.voiceLanguage
          ? {
              ...loadedVoiceSettings,
              mode: msg.voiceMode ?? loadedVoiceSettings.mode,
              language: msg.voiceLanguage ?? loadedVoiceSettings.language,
            }
          : loadedVoiceSettings;
      if (msg.voiceMode || msg.voiceLanguage) {
        await saveVoiceSettings(voiceSettings);
      }
      const targetTab = await resolveTargetTab(deps.tabsApi, sender?.tab);
      if (!voiceSettings.micPermissionGranted && deps.tabsApi?.create && deps.extensionBaseUrl) {
        await deps.tabsApi.create({
          url: `${deps.extensionBaseUrl.replace(/\/$/, '')}/permission.html?mode=mic`,
        });
        return { ok: false, reason: 'mic_permission_required', openedPermissionTab: true };
      }
      const opened = deps.openSidePanel
        ? await deps.openSidePanel(targetTab?.windowId)
        : await defaultTryOpenSidePanel(targetTab?.windowId);
      if (!opened && targetTab?.id !== undefined && deps.tabsApi?.sendMessage) {
        await deps.tabsApi
          .sendMessage(targetTab.id, {
            type: 'VOICE_STATUS',
            voiceStatus: {
              supported: true,
              permissionGranted: voiceSettings.micPermissionGranted,
              state: 'error',
              mode: voiceSettings.mode,
              language: voiceSettings.language,
              interimText: '',
              speechActive: false,
              errorMessage: 'Open Nudge Side Panel to run Microphone',
            },
          })
          .catch(() => {});
      }
      return { ok: opened, openedSidePanel: opened, reason: opened ? undefined : 'sidepanel_closed' };
    }
    return { ok: true };
  }

  if (msg?.type === 'PREPARE_BROWSER_ACTION_CONFIRMATION' && msg.browserAction) {
    const tabRes = resolveAuthorizedTabId(caller, msg.tabId);
    if (!tabRes.ok) {
      return { ok: false, reason: tabRes.reason };
    }
    const targetTab = await resolveTargetTab(deps.tabsApi, sender?.tab, tabRes.tabId);
    const tabId = targetTab?.id;
    if (tabId === undefined) {
      return { ok: false, reason: 'no_tab_id' };
    }
    if (!isConsequentialBrowserAction(msg.browserAction)) {
      return { ok: false, reason: 'confirmation_not_required' };
    }
    const prepared = deps.confirmationStore.prepare(tabId, msg.browserAction, now);
    return { ok: true, ...prepared };
  }

  if (msg?.type === 'EXECUTE_BROWSER_INTENT' && msg.browserAction) {
    const action: BrowserIntentAction = msg.browserAction;
    const tabRes = resolveAuthorizedTabId(caller, msg.tabId);
    if (!tabRes.ok) {
      return { ok: false, reason: tabRes.reason };
    }
    const targetTab = await resolveTargetTab(deps.tabsApi, sender?.tab, tabRes.tabId);
    const tabId = targetTab?.id;

    // Server-side consequential action gate (ignores client-forged requiresConfirmation: false on close_tab)
    if (isConsequentialBrowserAction(action)) {
      const consumed = deps.confirmationStore.consume(
        msg.confirmationToken,
        tabId,
        action,
        now
      );
      if (!consumed.ok) {
        return { ok: false, reason: consumed.reason };
      }
    }

    const tabsApi = deps.tabsApi;
    if (action.kind === 'web_search' || action.kind === 'open_website') {
      const safeUrl = action.targetUrl ? validateExplicitHttpUrl(action.targetUrl) : null;
      if (!safeUrl) {
        return { ok: false, reason: 'invalid_or_unverified_url' };
      }

      let persisted: PersistedCrossNavIntent | undefined;
      if (action.preservedGoal && action.preservedGoal.trim().length > 0 && tabId !== undefined) {
        persisted = await saveCrossNavIntent(
          {
            id: `cnav-${now}-${Math.random().toString(36).slice(2, 6)}`,
            preservedGoal: action.preservedGoal.trim(),
            rawGoal: action.preservedGoal.trim(),
            routeKind: 'browser_intent',
            browserActionKind: action.kind,
            tabId,
            targetUrl: safeUrl,
            useMockAiFallback: msg.useMockAiFallback,
            status: 'pending_navigation',
          },
          now
        );
      } else if (tabId !== undefined) {
        await clearCrossNavIntent(tabId);
      }

      if (tabId !== undefined && tabsApi?.update) {
        await tabsApi.update(tabId, { url: safeUrl });
      } else if (tabsApi?.create) {
        await tabsApi.create({ url: safeUrl, active: true });
      } else {
        return { ok: false, reason: 'tabs_api_unavailable' };
      }

      return { ok: true, crossNavIntent: persisted };
    }

    if (action.kind === 'tab_navigation' && action.tabOperation) {
      if (!tabsApi) {
        return { ok: false, reason: 'tabs_api_unavailable' };
      }
      switch (action.tabOperation) {
        case 'new_tab':
          await tabsApi.create({
            url: 'https://www.google.com/',
            active: true,
            windowId: targetTab?.windowId,
          });
          return { ok: true };

        case 'next_tab':
        case 'prev_tab': {
          const tabs = await tabsApi.query({ windowId: targetTab?.windowId });
          if (tabs.length <= 1 || tabId === undefined) {
            return { ok: false, reason: 'no_other_tab' };
          }
          const sorted = [...tabs].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
          const curIdx = sorted.findIndex((t) => t.id === tabId);
          const delta = action.tabOperation === 'next_tab' ? 1 : -1;
          const nextTab = sorted[(Math.max(0, curIdx) + delta + sorted.length) % sorted.length];
          if (nextTab?.id !== undefined) {
            await tabsApi.update(nextTab.id, { active: true });
            return { ok: true };
          }
          return { ok: false, reason: 'tab_switch_failed' };
        }

        case 'history_back':
          if (tabId === undefined) return { ok: false, reason: 'no_tab_id' };
          await tabsApi.goBack(tabId);
          return { ok: true };

        case 'history_forward':
          if (tabId === undefined) return { ok: false, reason: 'no_tab_id' };
          await tabsApi.goForward(tabId);
          return { ok: true };

        case 'reload_tab':
          if (tabId === undefined) return { ok: false, reason: 'no_tab_id' };
          await tabsApi.reload(tabId);
          return { ok: true };

        case 'close_tab':
          if (tabId === undefined) return { ok: false, reason: 'no_tab_id' };
          deps.confirmationStore.clearForTab(tabId);
          await clearCrossNavIntent(tabId);
          await tabsApi.remove(tabId);
          return { ok: true };
      }
    }

    return { ok: false, reason: 'unsupported_browser_action' };
  }

  if (msg?.type === 'GET_CROSS_NAV_INTENT') {
    const tabRes = resolveAuthorizedTabId(caller, msg.tabId);
    if (!tabRes.ok) {
      return { ok: false, reason: tabRes.reason, crossNavIntent: null };
    }
    const targetTab = await resolveTargetTab(deps.tabsApi, sender?.tab, tabRes.tabId);
    const tabId = targetTab?.id;
    if (tabId === undefined) {
      return { ok: false, reason: 'no_tab_id', crossNavIntent: null };
    }

    const intent = await loadCrossNavIntent(tabId, now);
    if (!intent) {
      return { ok: true, crossNavIntent: null };
    }
    const currentUrl = targetTab?.url ?? caller.tabUrl;
    if (!isCrossNavIntentMatchingUrl(intent, currentUrl)) {
      await clearCrossNavIntent(tabId);
      return { ok: true, crossNavIntent: null };
    }
    const touched = await touchCrossNavIntentReground(tabId, now);
    return { ok: true, crossNavIntent: touched ?? intent };
  }

  if (msg?.type === 'CLEAR_CROSS_NAV_INTENT') {
    const tabRes = resolveAuthorizedTabId(caller, msg.tabId);
    if (!tabRes.ok) {
      return { ok: false, reason: tabRes.reason };
    }
    const targetTab = await resolveTargetTab(deps.tabsApi, sender?.tab, tabRes.tabId);
    const tabId = targetTab?.id;
    if (tabId === undefined) {
      return { ok: false, reason: 'no_tab_id' };
    }
    await clearCrossNavIntent(tabId);
    return { ok: true };
  }

  if (msg?.type === 'LLM_SEMANTIC_PROXY' && msg.llmProxyRequest) {
    const req = msg.llmProxyRequest;
    const readConsent = deps.getLlmConsentSettings ?? loadLlmConsentSettings;
    const consent = await readConsent();
    if (!consent.backendSemanticEnabled) {
      return { ok: false, error: 'explicit_user_consent_required' };
    }

    // Validate against trusted persisted user consent first — never trust request-supplied configuration
    const pinnedEndpointUrl = validateAndCanonicalizeBackendEndpointUrl(consent.backendProxyUrl);
    if (!pinnedEndpointUrl) {
      return { ok: false, error: 'invalid_or_insecure_backend_endpoint' };
    }

    // Require request endpointUrl to be valid AND pinned strictly to persisted consent.backendProxyUrl
    const requestedEndpointUrl = validateAndCanonicalizeBackendEndpointUrl(req.endpointUrl);
    if (!requestedEndpointUrl) {
      return { ok: false, error: 'invalid_or_insecure_backend_endpoint' };
    }
    if (requestedEndpointUrl !== pinnedEndpointUrl) {
      return { ok: false, error: 'unauthorized_backend_endpoint' };
    }

    const payload = req.payload as { schemaVersion?: unknown; catalog?: RedactedDomCatalog } | null;
    if (!payload || typeof payload !== 'object' || payload.schemaVersion !== '1.0' || !payload.catalog) {
      return { ok: false, error: 'invalid_llm_payload' };
    }
    const sensitivity = isSensitivePageForLlm(payload.catalog);
    if (sensitivity.sensitive) {
      return { ok: false, error: `sensitive_page_blocked:${sensitivity.reasons.join(',')}` };
    }

    const guard =
      deps.llmBudgetGuard ??
      defaultWorkerLlmBudgetGuard;
    const dedupState = getWorkerDedupState(guard);
    pruneExpiredWorkerDedup(dedupState, now);

    const typedEnvelope = payload as Pick<SecureBackendRequestEnvelope, 'rawGoal' | 'catalog'> & {
      constraints?: { maxOutputTokens?: number };
    };
    const fingerprint = buildLlmPayloadFingerprint(pinnedEndpointUrl, typedEnvelope);

    const existingInFlight = dedupState.inFlight.get(fingerprint);
    if (existingInFlight) {
      const sharedReply = await existingInFlight;
      return sharedReply.ok ? { ...sharedReply, deduplicated: true } : sharedReply;
    }

    const budgetCheck = guard.canRequest(now);
    const cachedSuccess = dedupState.recentSuccess.get(fingerprint);
    if (
      cachedSuccess &&
      (budgetCheck.ok || budgetCheck.source === 'min_interval')
    ) {
      return { ...cachedSuccess.reply, deduplicated: true };
    }

    if (!budgetCheck.ok) {
      return {
        ok: false,
        error: budgetCheck.reason,
        ...(typeof budgetCheck.retryAfterMs === 'number'
          ? { retryAfterMs: budgetCheck.retryAfterMs }
          : {}),
      };
    }

    const boundedTimeout = Math.max(
      MIN_LLM_TIMEOUT_MS,
      Math.min(
        MAX_LLM_TIMEOUT_MS,
        typeof req.timeoutMs === 'number' && Number.isFinite(req.timeoutMs)
          ? Math.round(req.timeoutMs)
          : DEFAULT_WORKER_LLM_TIMEOUT_MS
      )
    );
    const fetcher = deps.fetchImpl ?? fetch;

    guard.recordRequest(now);
    guard.acquireInFlight();

    let inflightPromise!: Promise<WorkerLlmProxyReply>;
    const runProxyRequest = async (): Promise<WorkerLlmProxyReply> => {
      const composed = composeAbortSignal(boundedTimeout);
      try {
        const upstream = await fetcher(pinnedEndpointUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Nudge-Timeout-Ms': String(boundedTimeout),
          },
          body: JSON.stringify(payload),
          redirect: 'manual',
          signal: composed.signal,
        });
        const responseUrlCanonical =
          typeof upstream.url === 'string' && upstream.url.length > 0
            ? validateAndCanonicalizeBackendEndpointUrl(upstream.url)
            : pinnedEndpointUrl;
        if (
          upstream.type === 'opaqueredirect' ||
          upstream.redirected ||
          upstream.status === 0 ||
          (upstream.status >= 300 && upstream.status < 400) ||
          responseUrlCanonical !== pinnedEndpointUrl
        ) {
          return { ok: false, error: 'backend_redirect_rejected' };
        }
        if (!upstream.ok) {
          if (upstream.status === 429) {
            const headerRetryMs = parseRetryAfterMs(upstream.headers, now);
            const errText = typeof upstream.text === 'function' ? await upstream.text().catch(() => '') : '';
            const bodyRetryMs = extractRetryHintFromBodyMs(errText);
            let upstreamError: string | undefined;
            if (errText.trim().startsWith('{')) {
              try {
                const parsed = JSON.parse(errText) as { error?: unknown };
                if (typeof parsed.error === 'string' && parsed.error.trim()) {
                  upstreamError = parsed.error.trim();
                }
              } catch {
                // Ignore malformed JSON error payload
              }
            }
            const fallbackMs = upstreamError?.startsWith('daily_') ? 30_000 : 5000;
            const retryAfterMs = Math.max(headerRetryMs ?? 0, bodyRetryMs ?? 0) || fallbackMs;
            guard.recordRateLimitCooldown(retryAfterMs, now);
            guard.refundRateLimitedRequest(now);
            return {
              ok: false,
              error: 'backend_http_429',
              retryAfterMs,
              ...(upstreamError ? { upstreamError } : {}),
            };
          }
          return { ok: false, error: `backend_http_${upstream.status}` };
        }

        const rateSnapshot = extractUpstreamRateLimitSnapshot(upstream.headers, now);
        const tokCooldown =
          rateSnapshot.remainingTokens === 0 &&
          rateSnapshot.resetTokensMs !== null &&
          rateSnapshot.resetTokensMs > 0
            ? rateSnapshot.resetTokensMs
            : 0;
        const reqCooldown =
          rateSnapshot.remainingRequests === 0 &&
          rateSnapshot.resetRequestsMs !== null &&
          rateSnapshot.resetRequestsMs > 0
            ? rateSnapshot.resetRequestsMs
            : 0;
        const proactiveCooldownMs = Math.max(tokCooldown, reqCooldown);
        if (proactiveCooldownMs > 0) {
          guard.recordRateLimitCooldown(proactiveCooldownMs, now);
        }

        const data = await upstream.json();
        const successReply: WorkerLlmProxyReply = {
          ok: true,
          data,
          ...(proactiveCooldownMs > 0 ? { cooldownMs: proactiveCooldownMs } : {}),
        };
        dedupState.recentSuccess.set(fingerprint, {
          reply: successReply,
          recordedAt: now,
        });
        return successReply;
      } catch (err) {
        if (err instanceof Error && /redirect/i.test(err.message)) {
          return { ok: false, error: 'backend_redirect_rejected' };
        }
        if (composed.isTimeoutAbort() || isTimeoutError(err) || isAbortError(err)) {
          return { ok: false, error: 'backend_timeout' };
        }
        return { ok: false, error: 'backend_unreachable' };
      } finally {
        composed.cleanup();
        if (dedupState.inFlight.get(fingerprint) === inflightPromise) {
          dedupState.inFlight.delete(fingerprint);
        }
        guard.releaseInFlight();
      }
    };

    inflightPromise = runProxyRequest();
    dedupState.inFlight.set(fingerprint, inflightPromise);
    return await inflightPromise;
  }

  return { ok: false, reason: 'unhandled_message' };
}

const defaultConfirmationStore = new BrowserConfirmationStore();
const defaultWorkerLlmBudgetGuard = new LlmBudgetGuard({
  liveCallsEnabled: true,
  userConsentGranted: true,
  backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
  privacyMode: 'redacted_catalog_only',
  maxCatalogActions: 40,
  maxOutputTokens: 650,
  requestTimeoutMs: DEFAULT_WORKER_LLM_TIMEOUT_MS,
  minIntervalMs: 1500,
  dailyRequestCap: 150,
});

if (typeof chrome !== 'undefined' && chrome.runtime) {
  const defaultCoordinator = new TabCompanionSyncCoordinator({
    getGlobalEnabled: loadCompanionEnabled,
    getExtensionOrigin: () => {
      const base = chrome.runtime.getURL?.('');
      if (!base) return undefined;
      try {
        const parsed = new URL(base);
        return parsed.origin && parsed.origin !== 'null'
          ? parsed.origin
          : `${parsed.protocol}//${parsed.host}`;
      } catch {
        return undefined;
      }
    },
    tabs: chrome.tabs,
    scripting: chrome.scripting,
    contentScriptFiles: ['content.js'],
  });

  const syncOpenTabsFromPersistedState = async () => {
    const enabled = await loadCompanionEnabled();
    if (enabled) {
      await defaultCoordinator.syncAllEligibleTabs(true);
    }
  };

  chrome.runtime.onInstalled?.addListener(() => {
    if (chrome.sidePanel?.setPanelBehavior) {
      chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {
        // Ignore if unsupported in older Chrome versions
      });
    }
    void syncOpenTabsFromPersistedState();
  });

  chrome.runtime.onStartup?.addListener(() => {
    void syncOpenTabsFromPersistedState();
  });

  chrome.action?.onClicked?.addListener(async (tab) => {
    if (tab.windowId !== undefined && chrome.sidePanel?.open) {
      try {
        await chrome.sidePanel.open({ windowId: tab.windowId });
      } catch {
        // Fallback handled by setPanelBehavior
      }
    }
  });

  chrome.tabs?.onActivated?.addListener((activeInfo) => {
    void defaultCoordinator.syncTab(activeInfo.tabId);
  });

  chrome.tabs?.onUpdated?.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.url || changeInfo.status === 'complete') {
      if (tab?.status === 'complete' || changeInfo.status === 'complete' || Boolean(changeInfo.url)) {
        void defaultCoordinator.syncTab(tabId);
      }
    }
  });

  chrome.tabs?.onRemoved?.addListener((tabId) => {
    defaultConfirmationStore.clearForTab(tabId);
    void clearCrossNavIntent(tabId);
  });

  chrome.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    const enabledChange = changes.nudge_companion_enabled_v1?.newValue;
    if (typeof enabledChange === 'boolean') {
      void defaultCoordinator.syncAllEligibleTabs(enabledChange);
    }
  });

  chrome.runtime.onMessage?.addListener((msg: ExtensionMessage, sender, sendResponse) => {
    const knownTypes = new Set([
      'SYNC_GLOBAL_COMPANION',
      'FULL_SHUTDOWN',
      'REQUEST_OPEN_SETTINGS',
      'REQUEST_CALIBRATION',
      'REQUEST_VOICE_TOGGLE',
      'PREPARE_BROWSER_ACTION_CONFIRMATION',
      'EXECUTE_BROWSER_INTENT',
      'GET_CROSS_NAV_INTENT',
      'CLEAR_CROSS_NAV_INTENT',
      'LLM_SEMANTIC_PROXY',
    ]);
    if (!msg?.type || !knownTypes.has(msg.type)) {
      return false;
    }

    handleBackgroundMessage(msg, sender as SenderLike, {
      runtimeId: chrome.runtime.id,
      extensionBaseUrl: chrome.runtime.getURL?.(''),
      confirmationStore: defaultConfirmationStore,
      tabsApi: chrome.tabs,
      syncCoordinator: defaultCoordinator,
    })
      .then((res) => sendResponse(res))
      .catch((err) =>
        sendResponse({
          ok: false,
          reason: err instanceof Error ? err.message : 'browser_intent_failed',
        })
      );
    return true;
  });
}
