import type {
  ActionGroup,
  AdaptiveActionItem,
  ControlMode,
  ExtensionMessage,
  GestureFeedbackSnapshot,
  MotionCommand,
  UserAutoFillProfile,
} from '../shared/types';
import type {
  BrowserIntentAction,
  DomSnapshot,
  GoalPreset,
  IntentPlan,
  IntentRoutingDecision,
  LlmIntentAdapter,
  LlmResolutionStatus,
  PersistedCrossNavIntent,
} from '../shared/intentTypes';
import type {
  VoiceLanguage,
  VoiceManualRepairAction,
  VoiceMode,
  VoiceProcessOutcome,
  VoiceSettings,
  VoiceStatusSnapshot,
  VoiceTranscriptEnvelope,
} from '../shared/voiceTypes';
import { buildGoalPresets } from '../shared/intentCompiler';
import {
  extractCoreGoalForRegrounding,
  routeUserIntent,
  validateExplicitHttpUrl,
} from '../shared/intentRouter';
import {
  MockLlmIntentAdapter,
  resolveIntentWithFallbackWithStatus,
  SecureBackendLlmAdapter,
} from '../shared/llmAdapter';
import { isAbortError } from '../shared/rateLimit';
import { getScrollBehavior } from '../shared/reducedMotion';
import { normalizeUiLanguage, t as tr, type UiLanguage } from '../shared/i18n';
import { areSearchQueriesEquivalent, inspectSearchEnginePage } from '../shared/searchEngine';
import {
  clearCrossNavIntent,
  DEFAULT_VOICE_SETTINGS,
  isCrossNavIntentMatchingUrl,
  loadAutoFillProfile,
  loadCalibration,
  loadCompanionEnabled,
  loadCrossNavIntent,
  loadDomainFrequencies,
  loadLlmConsentSettings,
  loadUiLanguage,
  loadVoiceSettings,
  recordActionUsage,
  saveCompanionEnabled,
  saveCrossNavIntent,
  saveVoiceSettings,
  touchCrossNavIntentReground,
} from '../shared/storage';
import {
  getDefaultSpeechRecognitionCtor,
  WebSpeechVoiceController,
} from '../shared/voiceController';
import {
  VoiceInteractionCoordinator,
  type VoiceExecutionContext,
} from './voiceCoordinator';
import { scrollPage, type PageScrollDirection } from './pageScroller';
import {
  captureDomSnapshot,
  evaluateLiveRisk,
  extractSemanticActions,
  findElementByNudgeId,
  findSafeSearchSubmitButton,
  getElementLabel,
  getOrAssignStableNudgeId,
  isElementDisabled,
  isElementVisible,
  isSensitiveInput,
  revalidateActionTarget,
  revalidateSelectOptionTarget,
} from './domExtractor';
import {
  buildIntentWorkspaceEntries,
  buildRestructuredView,
  buildRoutingClarificationEntries,
  computeImpactMetrics,
  type RestructuredModel,
  type WorkspaceEntry,
} from './restructurer';
import { ClusterKeyboardState } from './clusterKeyboard';
import {
  inferToastTone,
  OverlayUI,
  type AutoFillPreviewField,
  type FormReviewFieldSummary,
  type FormReviewPending,
  type OptionPickerPending,
  type OverlayViewMode,
  type PendingAutoFillPreview,
  type ToastTone,
  type VoiceInterpretationDisplay,
} from './overlayUI';
import {
  buildBrowseGroupChoices,
  buildGroupSliceChoices,
  buildHomeChoices,
  buildIntentPickerChoices,
  buildOptionPickerChoices,
  buildPersistentScrollChoices,
  buildPowerMenuChoices,
  buildUtilitiesChoices,
  buildWorkspaceChoices,
  OVERLAY_SLICE_LIMIT,
  type OverlayChoiceCard,
} from './overlayViewModel';
import {
  createRiskConfirmation,
  type PendingRiskConfirmation,
} from './safetyLayer';

const USERNAME_OR_SEARCH_REGEX = /user.?name|login|account|nick|handle|search|query|tìm/i;
const FULLNAME_FIELD_REGEX =
  /full.?name|họ.?tên|ho.?ten|recipient|người nhận|customer.?name|your.?name|\bname\b/i;
const PHONE_FIELD_REGEX = /phone|sđt|sdt|điện.?thoại|mobile|telephone|tel\b/i;
const EMAIL_FIELD_REGEX = /e-?mail|thư điện tử/i;
const ADDRESS_FIELD_REGEX = /address|địa.?chỉ|dia.?chi|street|shipping|giao hàng/i;

function maskPhone(phone: string): string {
  const trimmed = phone.trim();
  if (trimmed.length <= 4) return '••••';
  return `${'•'.repeat(Math.max(4, trimmed.length - 4))}${trimmed.slice(-4)}`;
}

function classifyAutoFillField(
  el: HTMLInputElement | HTMLTextAreaElement,
  profile: UserAutoFillProfile,
  uiLang: UiLanguage = 'en'
): {
  fieldType: AutoFillPreviewField['fieldType'];
  fieldLabel: string;
  value: string;
  maskedPreview: string;
} | null {
  if (el instanceof HTMLInputElement) {
    const t = el.type.toLowerCase();
    if (!['text', 'email', 'tel', ''].includes(t)) return null;
  }
  if (isSensitiveInput(el)) return null;

  const autocomplete = (el.getAttribute('autocomplete') || '').toLowerCase();
  if (autocomplete.includes('username')) return null;

  const rawHint = `${el.name} ${el.id} ${el.placeholder} ${el.getAttribute('aria-label') ?? ''}`.trim();
  if (USERNAME_OR_SEARCH_REGEX.test(rawHint)) return null;

  const inputType = el instanceof HTMLInputElement ? el.type.toLowerCase() : 'text';

  if (
    inputType === 'email' ||
    autocomplete === 'email' ||
    (EMAIL_FIELD_REGEX.test(rawHint) && inputType !== 'tel')
  ) {
    const emailVal = profile.email.trim();
    if (!emailVal) return null;
    return {
      fieldType: 'email',
      fieldLabel: 'Email',
      value: emailVal,
      maskedPreview: emailVal.replace(/(^.).*(@.*$)/, '$1•••$2'),
    };
  }

  if (inputType === 'tel' || autocomplete === 'tel' || PHONE_FIELD_REGEX.test(rawHint)) {
    const phoneVal = profile.phone.trim();
    if (!phoneVal) return null;
    return {
      fieldType: 'phone',
      fieldLabel: tr(uiLang, 'Phone', 'Điện thoại'),
      value: phoneVal,
      maskedPreview: maskPhone(phoneVal),
    };
  }

  if (autocomplete.includes('street-address') || ADDRESS_FIELD_REGEX.test(rawHint)) {
    const addressVal = profile.address.trim();
    if (!addressVal) return null;
    return {
      fieldType: 'address',
      fieldLabel: tr(uiLang, 'Address', 'Địa chỉ'),
      value: addressVal,
      maskedPreview: addressVal.length > 22 ? `${addressVal.slice(0, 18)}…` : addressVal,
    };
  }

  if (autocomplete === 'name' || FULLNAME_FIELD_REGEX.test(rawHint)) {
    const nameVal = profile.fullName.trim();
    if (!nameVal) return null;
    return {
      fieldType: 'fullName',
      fieldLabel: tr(uiLang, 'Full name', 'Họ tên'),
      value: nameVal,
      maskedPreview: nameVal,
    };
  }

  return null;
}

declare const __NUDGE_DEV__: boolean | undefined;

const INTENT_GOAL_SESSION_KEY = 'nudge_active_intent_goal_v1';
const INTENT_GOAL_SESSION_TTL_MS = 5 * 60 * 1000;
const CUSTOM_INTENT_KB_ID = '__custom_intent_goal__';
const WEB_SEARCH_KB_ID = '__web_search_query__';
const SINGLETON_SYMBOL = Symbol.for('nudge.companion.controller.singleton.v1');
const mockLlmAdapter = new MockLlmIntentAdapter();
let cachedBackendAdapter: { url: string; adapter: SecureBackendLlmAdapter } | null = null;

async function resolveActiveIntentAdapter(
  useAiFallback: boolean
): Promise<LlmIntentAdapter | undefined> {
  const consent = await loadLlmConsentSettings();
  if (consent.backendSemanticEnabled) {
    if (!cachedBackendAdapter || cachedBackendAdapter.url !== consent.backendProxyUrl) {
      cachedBackendAdapter = {
        url: consent.backendProxyUrl,
        adapter: new SecureBackendLlmAdapter({
          liveCallsEnabled: true,
          userConsentGranted: true,
          backendProxyUrl: consent.backendProxyUrl,
        }),
      };
    }
    return cachedBackendAdapter.adapter;
  }
  if (!useAiFallback) return undefined;
  return mockLlmAdapter;
}

function normalizeUrlForHide(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}${parsed.search}`;
  } catch {
    return rawUrl.split('#')[0] ?? rawUrl;
  }
}

function loadSessionIntentGoal(): { goal: string; useMock: boolean } | null {
  try {
    const raw = window.sessionStorage?.getItem(INTENT_GOAL_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      goal?: unknown;
      useMock?: unknown;
      origin?: unknown;
      pathname?: unknown;
      search?: unknown;
      savedAt?: unknown;
    };
    const isFresh =
      typeof parsed.savedAt === 'number' && Date.now() - parsed.savedAt <= INTENT_GOAL_SESSION_TTL_MS;
    const sameBaseRoute =
      parsed.origin === window.location.origin && parsed.pathname === window.location.pathname;
    let sameQueryScope = false;
    if (sameBaseRoute) {
      const savedSearch = typeof parsed.search === 'string' ? parsed.search : '';
      const currentSearchInfo = inspectSearchEnginePage(window.location.href);
      const savedSearchInfo = inspectSearchEnginePage({
        origin: typeof parsed.origin === 'string' ? parsed.origin : '',
        pathname: typeof parsed.pathname === 'string' ? parsed.pathname : '',
        url: `${typeof parsed.origin === 'string' ? parsed.origin : ''}${
          typeof parsed.pathname === 'string' ? parsed.pathname : ''
        }${savedSearch}`,
      });
      if (currentSearchInfo.isSerp || savedSearchInfo.isSerp) {
        sameQueryScope =
          typeof parsed.search === 'string' &&
          currentSearchInfo.isSerp &&
          savedSearchInfo.isSerp &&
          areSearchQueriesEquivalent(savedSearchInfo.activeQuery, currentSearchInfo.activeQuery);
      } else {
        sameQueryScope =
          typeof parsed.search === 'string'
            ? savedSearch === window.location.search
            : window.location.search === '';
      }
    }
    const sameRoute = sameBaseRoute && sameQueryScope;
    if (!isFresh || !sameRoute) {
      window.sessionStorage?.removeItem(INTENT_GOAL_SESSION_KEY);
      return null;
    }
    if (typeof parsed.goal === 'string' && parsed.goal.trim().length > 0) {
      return { goal: parsed.goal, useMock: Boolean(parsed.useMock) };
    }
  } catch {
    // Ignore storage restriction
  }
  return null;
}

function saveSessionIntentGoal(goal: string | null, useMock = false): void {
  try {
    const clean = goal?.trim() ?? '';
    if (!clean) {
      window.sessionStorage?.removeItem(INTENT_GOAL_SESSION_KEY);
    } else {
      window.sessionStorage?.setItem(
        INTENT_GOAL_SESSION_KEY,
        JSON.stringify({
          goal: clean,
          useMock,
          origin: window.location.origin,
          pathname: window.location.pathname,
          search: window.location.search,
          savedAt: Date.now(),
        })
      );
    }
  } catch {
    // Ignore storage restriction
  }
}

export class AdaptiveCompanionController {
  private readonly tabScopeId = `tab-${Math.random().toString(36).slice(2, 10)}`;
  private readonly startedWithExtensionRuntime =
    typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
  private disposed = false;

  private globalEnabled = false;
  private hiddenForUrl: string | null = null;
  private enabled = false; // Effective active overlay state on the current page
  private uiLang: UiLanguage = 'en';

  private compact = true;
  private sleeping = false;
  private viewMode: OverlayViewMode = 'home';
  private returnViewFromUtilities: 'home' | 'intent_workspace' = 'home';
  private controlMode: ControlMode = 'two_motion';
  private scanIntervalMs = 1350;

  private allItems: AdaptiveActionItem[] = [];
  private snapshot: DomSnapshot = captureDomSnapshot([], this.tabScopeId);
  private model: RestructuredModel = buildRestructuredView([]);

  private activeGroup: ActionGroup | null = null;
  private intentPickerPage = 0;
  private workspacePage = 0;
  private browseGroupsPage = 0;
  private groupPage = 0;
  private groupBucketMode = false;
  private groupRangeStart: number | null = null;
  private groupRangeEnd: number | null = null;
  private optionPickerPage = 0;
  private focusIndex = 0;

  private lastKnownHref = typeof location !== 'undefined' ? location.href : '';

  private activeGoalText: string | null = null;
  private useMockAiFallback = false;
  private activeIntentPlan: IntentPlan | null = null;
  private activeRoutingDecision: IntentRoutingDecision | null = null;
  private activeAiStatus: LlmResolutionStatus | null = null;
  private activeIntentAbortController: AbortController | null = null;
  private intentRequestSeq = 0;
  private crossNavRegrounded = false;
  private intentPresets: GoalPreset[] = [];
  private workspaceEntries: WorkspaceEntry[] = [];
  private optionPickerPending: OptionPickerPending | null = null;
  private formReviewPending: FormReviewPending | null = null;
  private lastVoiceInterpretation: VoiceInterpretationDisplay | null = null;

  private keyboard = new ClusterKeyboardState();
  private riskPending: PendingRiskConfirmation | null = null;
  private autoFillPending: PendingAutoFillPreview | null = null;
  private confirmGateOpenedAt = 0;
  private pendingBrowserConfirmToken: string | null = null;
  private lastInteractedForm: HTMLFormElement | null = null;
  private dictationTargetNudgeId: string | null = null;
  private dictationTargetSnapshotId: string | null = null;

  private voiceCoordinator: VoiceInteractionCoordinator;
  private standaloneVoiceController: WebSpeechVoiceController | null = null;
  private voiceSettings: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS };
  private remoteVoiceStatus: VoiceStatusSnapshot | null = null;

  private motionsUsed = 0;
  private actionsCompleted = 0;
  private toastMessage = '';
  private toastTone: ToastTone = 'info';
  private gestureFeedback: GestureFeedbackSnapshot | null = null;
  private toastTimer: number | null = null;

  private scanProgress = 0;
  private scanTickHandle: number | null = null;
  private lastScanStepAt = 0;
  private mutationObserver: MutationObserver | null = null;
  private refreshTimer: number | null = null;
  private waitingForBodyMount = false;

  private ui: OverlayUI;
  private ready: Promise<void> = Promise.resolve();

  private runtimeMsgListener:
    | ((
        msg: ExtensionMessage,
        sender: unknown,
        sendResponse: (response?: unknown) => void
      ) => boolean | void)
    | null = null;
  private storageChangeListener:
    | ((changes: Record<string, { newValue?: unknown }>, areaName: string) => void)
    | null = null;
  private focusInListener: ((e: FocusEvent) => void) | null = null;
  private pageHideListener: (() => void) | null = null;
  private keyDownListener: ((e: KeyboardEvent) => void) | null = null;
  private routeChangeListener: (() => void) | null = null;
  private visibilityListener: (() => void) | null = null;

  constructor() {
    this.voiceCoordinator = new VoiceInteractionCoordinator({
      onSetIntentGoal: async (goalText) => {
        await this.setIntentGoal(goalText, this.useMockAiFallback);
      },
      onMotionCommand: (command) => {
        this.handleCommand(command, true);
      },
      onOpenIntentPicker: () => {
        this.intentPresets = buildGoalPresets(this.snapshot, this.uiLang);
        this.intentPickerPage = 0;
        this.viewMode = 'intent_picker';
        this.focusIndex = this.intentPresets.length > 0 ? 1 : 0;
        this.render();
      },
      onClearIntent: () => {
        this.clearIntent();
      },
      onConfirmRisky: async () => {
        if (this.viewMode === 'confirm_risk' && this.riskPending) {
          this.focusIndex = 1;
          this.lastVoiceInterpretation = null;
          await this.activateFocused();
          this.notifyStatusChanged();
          return true;
        }
        if (this.viewMode === 'confirm_autofill' && this.autoFillPending) {
          this.focusIndex = 1;
          this.lastVoiceInterpretation = null;
          await this.activateFocused();
          this.notifyStatusChanged();
          return true;
        }
        if (
          this.activeRoutingDecision?.browserAction?.requiresConfirmation &&
          !this.activeRoutingDecision.browserAction.isProposalOnly
        ) {
          const token = this.pendingBrowserConfirmToken ?? undefined;
          this.pendingBrowserConfirmToken = null;
          const confirmedAction: BrowserIntentAction = {
            ...this.activeRoutingDecision.browserAction,
            requiresConfirmation: false,
          };
          this.lastVoiceInterpretation = null;
          const ok = await this.executeBrowserIntent(confirmedAction, token);
          if (ok && this.activeRoutingDecision) {
            this.confirmGateOpenedAt = 0;
            this.activeRoutingDecision = {
              ...this.activeRoutingDecision,
              browserAction: confirmedAction,
            };
          }
          this.notifyStatusChanged();
          return ok;
        }
        return false;
      },
      onConfirmGoalProposal: async () => {
        if (this.activeRoutingDecision?.browserAction?.isProposalOnly) {
          const token = this.pendingBrowserConfirmToken ?? undefined;
          this.pendingBrowserConfirmToken = null;
          const confirmedAction: BrowserIntentAction = {
            ...this.activeRoutingDecision.browserAction,
            requiresConfirmation: false,
          };
          this.lastVoiceInterpretation = null;
          const ok = await this.executeBrowserIntent(confirmedAction, token);
          if (ok && this.activeRoutingDecision) {
            this.confirmGateOpenedAt = 0;
            this.activeRoutingDecision = {
              ...this.activeRoutingDecision,
              browserAction: confirmedAction,
            };
          }
          this.notifyStatusChanged();
          return ok;
        }
        return false;
      },
      onUnclearIntentGoal: () => {
        this.cancelPendingIntentRequest();
        this.activeGoalText = null;
        this.activeIntentPlan = null;
        this.activeRoutingDecision = null;
        this.activeAiStatus = null;
        this.pendingBrowserConfirmToken = null;
        this.workspaceEntries = [];
        this.workspacePage = 0;
        this.resetActiveFormScoping({ clearFocusedHostInput: true });
        this.intentPresets = buildGoalPresets(this.snapshot, this.uiLang);
        this.intentPickerPage = 0;
        this.viewMode = 'intent_picker';
        this.focusIndex = this.intentPresets.length > 0 ? 1 : 0;
        this.render();
        this.notifyStatusChanged();
      },
      onCancelPendingVoice: () => {
        this.lastVoiceInterpretation = null;
        this.pendingBrowserConfirmToken = null;
        if (this.viewMode === 'confirm_risk' || this.viewMode === 'confirm_autofill') {
          this.riskPending = null;
          this.autoFillPending = null;
          this.confirmGateOpenedAt = 0;
          this.viewMode = this.activeIntentPlan ? 'intent_workspace' : 'home';
          this.focusIndex =
            this.viewMode === 'intent_workspace'
              ? this.getDefaultWorkspaceFocusIndex()
              : this.getDefaultHomeFocusIndex();
        } else if (
          this.activeRoutingDecision &&
          this.activeRoutingDecision.routeKind !== 'page_intent'
        ) {
          this.activeGoalText = null;
          this.activeRoutingDecision = null;
          this.workspaceEntries = [];
          this.workspacePage = 0;
          this.viewMode = this.activeIntentPlan ? 'intent_workspace' : 'home';
          this.focusIndex =
            this.viewMode === 'intent_workspace'
              ? this.getDefaultWorkspaceFocusIndex()
              : this.getDefaultHomeFocusIndex();
        }
        this.render();
        this.notifyStatusChanged();
      },
      onCorrectLastVoice: () => {
        this.lastVoiceInterpretation = null;
        this.render();
        this.notifyStatusChanged();
      },
      onInterpretationUpdated: (info) => {
        this.lastVoiceInterpretation = info;
        this.render();
        this.notifyStatusChanged();
      },
      onStopListening: () => {
        this.stopVoiceListeningSafe(true);
        this.showToast(tr(this.uiLang, '⏹️ Stopped voice listening', '⏹️ Đã dừng nghe giọng nói'));
        this.render();
      },
      onSwitchVoiceMode: (mode) => {
        void this.setVoiceMode(mode);
      },
      onDictateText: async (text) => this.dictateIntoSelectedField(text),
      onNotify: (msg, tone) => {
        this.showToast(msg, tone);
        this.render();
      },
    });
    this.ui = new OverlayUI(
      (idx) => {
        this.focusIndex = idx;
        this.handleCommand('SELECT', false);
      },
      () => {
        void this.hideLocally();
      },
      () => this.setSleeping(false)
    );
    this.registerListeners();
    this.ready = this.bootstrapPersistentState();
  }

  public isRuntimeAlive(): boolean {
    if (this.disposed) return false;
    if (!this.startedWithExtensionRuntime) return true;
    return typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
  }

  private checkRuntimeIntegrity(): boolean {
    if (this.startedWithExtensionRuntime && (typeof chrome === 'undefined' || !chrome.runtime?.id)) {
      this.dispose();
      return false;
    }
    return !this.disposed;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.enabled = false;
    this.cancelPendingIntentRequest();
    this.stopVoiceListeningSafe(false);
    this.stopObserver();
    this.stopAutoScanTimer();
    if (this.refreshTimer) {
      window.clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    if (this.toastTimer) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.ui.unmount();

    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage && this.runtimeMsgListener) {
      try {
        chrome.runtime.onMessage.removeListener?.(this.runtimeMsgListener as never);
      } catch {
        // Ignore invalidated context
      }
    }
    if (
      typeof chrome !== 'undefined' &&
      chrome.storage?.onChanged &&
      this.storageChangeListener
    ) {
      try {
        chrome.storage.onChanged.removeListener?.(this.storageChangeListener);
      } catch {
        // Ignore invalidated context
      }
    }
    if (this.focusInListener) document.removeEventListener('focusin', this.focusInListener);
    if (this.pageHideListener) window.removeEventListener('pagehide', this.pageHideListener);
    if (this.keyDownListener) window.removeEventListener('keydown', this.keyDownListener);
    if (this.routeChangeListener) {
      window.removeEventListener('popstate', this.routeChangeListener);
      window.removeEventListener('hashchange', this.routeChangeListener);
    }
    if (this.visibilityListener) {
      document.removeEventListener('visibilitychange', this.visibilityListener);
    }
  }

  private isHiddenOnCurrentUrl(): boolean {
    if (!this.hiddenForUrl) return false;
    return this.hiddenForUrl === normalizeUrlForHide(location.href);
  }

  private syncRouteChange(): boolean {
    if (location.href === this.lastKnownHref) return false;
    const prevBaseUrl = this.lastKnownHref.split('#')[0];
    const nextBaseUrl = location.href.split('#')[0];
    this.lastKnownHref = location.href;
    const normalized = normalizeUrlForHide(location.href);
    if (this.hiddenForUrl && this.hiddenForUrl !== normalized) {
      this.hiddenForUrl = null;
    }
    if (prevBaseUrl && prevBaseUrl !== nextBaseUrl) {
      this.activeIntentPlan = null;
      this.activeRoutingDecision = null;
      this.pendingBrowserConfirmToken = null;
      this.resetActiveFormScoping();
      if (this.activeGoalText && !loadSessionIntentGoal()) {
        this.activeGoalText = null;
        this.crossNavRegrounded = false;
        this.workspaceEntries = [];
        if (this.viewMode === 'intent_workspace') {
          this.viewMode = 'home';
          this.focusIndex = this.getDefaultHomeFocusIndex();
        }
      }
    }
    return true;
  }

  private async handleSpaRouteRefresh(): Promise<void> {
    const crossNav = await this.loadExtensionCrossNavIntent();
    if (crossNav && crossNav.preservedGoal) {
      this.crossNavRegrounded = true;
      this.activeRoutingDecision = null;
      this.activeIntentPlan = null;
      this.activeGoalText = extractCoreGoalForRegrounding(crossNav.preservedGoal);
      this.useMockAiFallback = Boolean(crossNav.useMockAiFallback);
      saveSessionIntentGoal(this.activeGoalText, this.useMockAiFallback);
      this.viewMode = 'intent_workspace';
      this.workspacePage = 0;
    }
    await this.refreshDOM({ allowAi: Boolean(this.activeGoalText) });
    this.notifyStatusChanged();
  }

  private async bootstrapPersistentState(): Promise<void> {
    if (typeof chrome === 'undefined' || !chrome.runtime?.id) {
      const [enabled, vSettings, uiLang] = await Promise.all([
        loadCompanionEnabled(),
        loadVoiceSettings(),
        loadUiLanguage(),
      ]);
      this.uiLang = uiLang;
      this.voiceSettings = vSettings;
      this.globalEnabled = enabled;
      if (enabled) {
        await this.activateOverlay();
      }
      return;
    }
    const [enabled, profile, vSettings, uiLang] = await Promise.all([
      loadCompanionEnabled(),
      loadCalibration(),
      loadVoiceSettings(),
      loadUiLanguage(),
    ]);
    this.uiLang = uiLang;
    this.voiceSettings = vSettings;
    this.globalEnabled = enabled;
    this.setControlMode(profile.controlMode, profile.scanIntervalMs);
    if (enabled && !this.isHiddenOnCurrentUrl()) {
      await this.activateOverlay();
    }
  }

  public async syncFromRuntime(globalEnabled?: boolean): Promise<void> {
    await this.ready;
    if (!this.checkRuntimeIntegrity()) return;
    if (typeof globalEnabled === 'boolean') {
      await this.applyGlobalSync(globalEnabled);
      return;
    }
    const persisted = await loadCompanionEnabled();
    await this.applyGlobalSync(persisted);
  }

  private async applyGlobalSync(nextGlobalEnabled: boolean): Promise<void> {
    const routeChanged = this.syncRouteChange();
    this.globalEnabled = nextGlobalEnabled;

    if (!nextGlobalEnabled) {
      this.hiddenForUrl = null;
      if (this.enabled) {
        await this.deactivateOverlay();
      } else {
        this.ui.unmount();
      }
      return;
    }

    if (this.isHiddenOnCurrentUrl()) {
      if (this.enabled) {
        await this.deactivateOverlay();
      }
      return;
    }

    if (!this.enabled) {
      await this.activateOverlay();
    } else if (routeChanged) {
      await this.handleSpaRouteRefresh();
    } else {
      this.render();
    }
  }

  private notifyStatusChanged(): void {
    if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.runtime?.sendMessage) {
      chrome.runtime
        .sendMessage({
          type: 'COMPANION_STATUS_CHANGED',
          status: this.getStatus(),
        })
        .catch(() => {});
    }
  }

  private registerListeners(): void {
    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      this.runtimeMsgListener = (msg: ExtensionMessage, _sender, sendResponse) => {
        if (!this.checkRuntimeIntegrity()) return false;

        if (msg.type === 'PING') {
          sendResponse({
            ok: true,
            enabled: this.enabled,
            globalEnabled: this.globalEnabled,
            hiddenLocally: this.isHiddenOnCurrentUrl(),
          });
          return true;
        }
        if (msg.type === 'SYNC_GLOBAL_COMPANION') {
          this.ready
            .then(async () => {
              const target =
                typeof msg.enabled === 'boolean' ? msg.enabled : await loadCompanionEnabled();
              await this.applyGlobalSync(target);
              sendResponse({ ok: true, status: this.getStatus() });
            })
            .catch(() => sendResponse({ ok: false }));
          return true;
        }
        if (msg.type === 'TOGGLE_COMPANION') {
          this.ready
            .then(async () => {
              const scope = msg.scope ?? 'global';
              const target = msg.enabled ?? !this.enabled;
              await this.setEnabled(target, { scope, persist: scope === 'global' });
              sendResponse({
                ok: true,
                enabled: this.enabled,
                globalEnabled: this.globalEnabled,
                hiddenLocally: this.isHiddenOnCurrentUrl(),
                status: this.getStatus(),
              });
            })
            .catch(() => sendResponse({ ok: false }));
          return true;
        }
        if (msg.type === 'SET_SCAN_MODE' && msg.controlMode) {
          this.setControlMode(msg.controlMode, msg.scanIntervalMs);
          sendResponse({ ok: true });
          return true;
        }
        if (msg.type === 'GESTURE_FEEDBACK' && msg.gestureFeedback) {
          this.gestureFeedback = msg.gestureFeedback;
          if (this.enabled) {
            const updatedInPlace = this.ui.updateGestureFeedback(this.gestureFeedback, this.uiLang);
            if (!updatedInPlace) {
              this.render();
            }
          }
          sendResponse({ ok: true });
          return true;
        }
        if (msg.type === 'SET_SLEEP' && typeof msg.sleeping === 'boolean') {
          if (!this.enabled) {
            sendResponse({ ok: false, ignored: true });
            return true;
          }
          this.setSleeping(msg.sleeping);
          sendResponse({ ok: true, sleeping: this.sleeping, status: this.getStatus() });
          return true;
        }
        if (msg.type === 'FULL_SHUTDOWN') {
          this.ready
            .then(async () => {
              this.sleeping = false;
              this.gestureFeedback = null;
              this.stopVoiceListeningSafe(false);
              await this.setEnabled(false, { scope: 'global', persist: true });
              sendResponse({ ok: true, status: this.getStatus() });
            })
            .catch(() => sendResponse({ ok: false }));
          return true;
        }
        if (msg.type === 'OPEN_OVERLAY_VIEW' && msg.overlayView) {
          this.ready
            .then(async () => {
              if (!this.enabled) {
                await this.setEnabled(true, { scope: 'global', persist: true });
              }
              if (this.sleeping) {
                this.setSleeping(false);
              }
              if (msg.overlayView === 'web_search') {
                this.openWebSearchKeyboard();
              } else if (msg.overlayView === 'browse_groups') {
                this.browseGroupsPage = 0;
                this.viewMode = 'browse_groups';
                const { choices } = this.getActiveChoicesMeta();
                this.focusIndex = choices.length > 1 ? 1 : 0;
                this.render();
              } else if (msg.overlayView === 'intent_picker') {
                this.intentPresets = buildGoalPresets(this.snapshot, this.uiLang);
                this.intentPickerPage = 0;
                this.viewMode = 'intent_picker';
                const { choices } = this.getActiveChoicesMeta();
                this.focusIndex = choices.length > 1 ? 1 : 0;
                this.render();
              } else if (msg.overlayView === 'utilities') {
                this.returnViewFromUtilities =
                  this.viewMode === 'intent_workspace' ? 'intent_workspace' : 'home';
                this.viewMode = 'utilities';
                this.focusIndex = 1;
                this.render();
              } else {
                this.viewMode = 'home';
                this.focusIndex = this.getDefaultHomeFocusIndex();
                this.render();
              }
              this.notifyStatusChanged();
              sendResponse({ ok: true, status: this.getStatus() });
            })
            .catch(() => sendResponse({ ok: false, status: this.getStatus() }));
          return true;
        }
        if (msg.type === 'COMMAND' && msg.command) {
          if (!this.enabled) {
            sendResponse({ ok: false, ignored: true });
            return true;
          }
          const wasSleeping = this.sleeping;
          this.handleCommand(msg.command, true);
          sendResponse({
            ok: true,
            sleeping: this.sleeping,
            wokeFromSleep: wasSleeping && !this.sleeping,
          });
          return true;
        }
        if (msg.type === 'GET_PAGE_STATUS') {
          this.ready
            .then(async () => {
              const persisted = await loadCompanionEnabled();
              if (persisted !== this.globalEnabled) {
                await this.applyGlobalSync(persisted);
              } else {
                this.syncRouteChange();
              }
              sendResponse({
                type: 'PAGE_STATUS',
                status: this.getStatus(),
              });
            })
            .catch(() =>
              sendResponse({
                type: 'PAGE_STATUS',
                status: this.getStatus(),
              })
            );
          return true;
        }
        if (msg.type === 'SET_INTENT_GOAL' && typeof msg.goalText === 'string') {
          this.ready
            .then(async () => {
              this.lastVoiceInterpretation = null;
              if (!this.enabled) {
                await this.setEnabled(true, { scope: 'global', persist: true });
              }
              const plan = await this.setIntentGoal(msg.goalText!, Boolean(msg.useMockAiFallback));
              sendResponse({
                ok: true,
                status: this.getStatus(),
                planSummary: plan?.summary ?? this.activeRoutingDecision?.reason,
                planSource: plan?.source ?? this.activeRoutingDecision?.routeKind,
              });
            })
            .catch(() => {
              sendResponse({ ok: false, status: this.getStatus() });
            });
          return true;
        }
        if (msg.type === 'CLEAR_INTENT') {
          this.ready.then(() => {
            this.lastVoiceInterpretation = null;
            this.clearIntent();
            sendResponse({ ok: true, status: this.getStatus() });
          });
          return true;
        }
        if (msg.type === 'VOICE_TRANSCRIPT' && msg.voiceEnvelope) {
          this.ready.then(async () => {
            if (typeof msg.useMockAiFallback === 'boolean') {
              this.useMockAiFallback = msg.useMockAiFallback;
            }
            if (
              msg.voiceEnvelope!.mode === 'intent' &&
              !this.enabled &&
              !this.sleeping &&
              !this.isHiddenOnCurrentUrl()
            ) {
              await this.setEnabled(true, { scope: 'global', persist: true });
            }
            const outcome = await this.handleVoiceTranscriptEnvelope(msg.voiceEnvelope!);
            sendResponse({ ok: outcome.accepted, outcome, status: this.getStatus() });
          });
          return true;
        }
        if (msg.type === 'VOICE_REPAIR_ACTION' && msg.voiceRepairAction) {
          this.ready.then(async () => {
            const outcome = await this.handleManualVoiceRepair(msg.voiceRepairAction!);
            sendResponse({ ok: outcome.accepted, outcome, status: this.getStatus() });
          });
          return true;
        }
        if (msg.type === 'VOICE_STATUS' && msg.voiceStatus) {
          const prevActive =
            this.remoteVoiceStatus?.state === 'listening' ||
            this.remoteVoiceStatus?.state === 'processing';
          const prevMode = this.remoteVoiceStatus?.mode ?? this.voiceSettings.mode;
          const nextActive =
            msg.voiceStatus.state === 'listening' || msg.voiceStatus.state === 'processing';
          if (msg.voiceStatus.mode === 'intent' && nextActive && (!prevActive || prevMode !== 'intent')) {
            this.resetActiveFormScoping({ clearFocusedHostInput: true });
          }
          this.remoteVoiceStatus = msg.voiceStatus;
          this.voiceSettings = {
            mode: msg.voiceStatus.mode,
            language: msg.voiceStatus.language,
            micPermissionGranted: msg.voiceStatus.permissionGranted,
          };
          this.render();
          sendResponse({ ok: true });
          return true;
        }
        return false;
      };
      chrome.runtime.onMessage.addListener(this.runtimeMsgListener);
    }

    const storageEvents =
      typeof chrome !== 'undefined'
        ? (chrome as unknown as {
            storage?: {
              onChanged?: {
                addListener(
                  listener: (
                    changes: Record<string, { newValue?: unknown }>,
                    areaName: string
                  ) => void
                ): void;
                removeListener?(
                  listener: (
                    changes: Record<string, { newValue?: unknown }>,
                    areaName: string
                  ) => void
                ): void;
              };
            };
          }).storage
        : null;
    this.storageChangeListener = (changes, areaName) => {
      if (areaName !== 'local' || !this.checkRuntimeIntegrity()) return;
      const enabledChange = changes.nudge_companion_enabled_v1?.newValue;
      if (typeof enabledChange === 'boolean') {
        void this.applyGlobalSync(enabledChange);
      }
      const voiceVal = changes.nudge_voice_settings_v1?.newValue as Partial<VoiceSettings> | undefined;
      if (voiceVal && typeof voiceVal === 'object') {
        this.voiceSettings = {
          ...this.voiceSettings,
          ...voiceVal,
        };
        this.render();
      }
      if ('nudge_ui_language_v1' in changes) {
        const nextLang = normalizeUiLanguage(
          typeof changes.nudge_ui_language_v1?.newValue === 'string'
            ? changes.nudge_ui_language_v1.newValue
            : undefined
        );
        if (nextLang !== this.uiLang) {
          this.uiLang = nextLang;
          if (this.enabled) {
            void this.refreshDOM({ allowAi: Boolean(this.activeGoalText) });
          } else {
            this.render();
          }
        }
      }
    };
    storageEvents?.onChanged?.addListener(this.storageChangeListener);

    this.focusInListener = (e) => {
      if (!this.checkRuntimeIntegrity()) return;
      const target = e.target;
      if (
        !(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) ||
        target.closest('#nudge-companion-host') ||
        target.closest('#sandbox-sim-bar')
      ) {
        return;
      }
      if (!isSensitiveInput(target) && !target.readOnly && !isElementDisabled(target)) {
        const nid = getOrAssignStableNudgeId(target);
        this.dictationTargetNudgeId = nid;
        this.dictationTargetSnapshotId = this.snapshot.snapshotId;
        this.lastInteractedForm = target.closest('form');
      } else {
        this.dictationTargetNudgeId = null;
        this.dictationTargetSnapshotId = null;
      }
    };
    document.addEventListener('focusin', this.focusInListener);

    this.pageHideListener = () => {
      this.stopVoiceListeningSafe();
    };
    window.addEventListener('pagehide', this.pageHideListener);

    this.routeChangeListener = () => {
      if (!this.checkRuntimeIntegrity()) return;
      if (this.syncRouteChange() && this.globalEnabled) {
        void this.applyGlobalSync(this.globalEnabled);
      }
    };
    window.addEventListener('popstate', this.routeChangeListener);
    window.addEventListener('hashchange', this.routeChangeListener);

    this.visibilityListener = () => {
      if (!this.checkRuntimeIntegrity()) return;
      if (document.visibilityState === 'visible') {
        void this.syncFromRuntime();
      }
    };
    document.addEventListener('visibilitychange', this.visibilityListener);

    this.keyDownListener = (e) => {
      if (!this.enabled || !this.checkRuntimeIntegrity()) return;
      const activeEl = document.activeElement;
      const activeTag = activeEl?.tagName.toLowerCase();
      const nonTextInputTypes = new Set([
        'checkbox',
        'radio',
        'button',
        'submit',
        'reset',
        'range',
        'color',
        'file',
        'image',
      ]);
      const isTextEditable =
        activeTag === 'textarea' ||
        (activeEl instanceof HTMLElement && activeEl.isContentEditable) ||
        (activeTag === 'input' &&
          !nonTextInputTypes.has(((activeEl as HTMLInputElement).type || 'text').toLowerCase()));
      if (isTextEditable) return;

      if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        this.handleCommand('NEXT', true);
      } else if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        this.handleCommand('PREV', true);
      } else if (e.altKey && e.key === 'Enter') {
        e.preventDefault();
        this.handleCommand('SELECT', true);
      } else if (e.altKey && e.key === 'Backspace') {
        e.preventDefault();
        this.handleCommand('BACK', true);
      }
    };
    window.addEventListener('keydown', this.keyDownListener);
  }

  public getEffectiveVoiceStatus(): VoiceStatusSnapshot {
    if (this.standaloneVoiceController) {
      return this.standaloneVoiceController.getStatus();
    }
    if (this.remoteVoiceStatus) {
      return this.remoteVoiceStatus;
    }
    return {
      state: 'stopped',
      mode: this.voiceSettings.mode,
      language: this.voiceSettings.language,
      permissionGranted: this.voiceSettings.micPermissionGranted,
      supported: getDefaultSpeechRecognitionCtor() !== null,
      sessionId: null,
      interimText: '',
      speechActive: false,
    };
  }

  private getPendingVoiceConfirmationKind():
    | 'command_repair'
    | 'risk_gate'
    | 'autofill_gate'
    | 'browser_confirm'
    | 'goal_proposal'
    | null {
    if (this.viewMode === 'confirm_risk' && this.riskPending) {
      return 'risk_gate';
    }
    if (this.viewMode === 'confirm_autofill' && this.autoFillPending) {
      return 'autofill_gate';
    }
    if (this.voiceCoordinator.getPendingClarification()) {
      return 'command_repair';
    }
    if (this.activeRoutingDecision?.browserAction?.requiresConfirmation) {
      return this.activeRoutingDecision.browserAction.isProposalOnly
        ? 'goal_proposal'
        : 'browser_confirm';
    }
    return null;
  }

  public getStatus() {
    const pendingKind = this.getPendingVoiceConfirmationKind();
    const hasClarificationChoices = Boolean(
      this.activeRoutingDecision?.clarifications?.some((c) => c.choices.length > 0) ||
        this.activeIntentPlan?.clarifications?.some((c) => c.choices.length > 0)
    );
    return {
      enabled: this.enabled,
      globalEnabled: this.globalEnabled,
      hiddenLocally: this.isHiddenOnCurrentUrl(),
      sleeping: this.sleeping,
      url: location.href,
      title: document.title,
      tabScopeId: this.tabScopeId,
      dictationTargetNudgeId: this.dictationTargetNudgeId,
      dictationTargetSnapshotId: this.dictationTargetSnapshotId,
      dictationTargetValid: this.hasValidDictationTarget(),
      metrics: computeImpactMetrics(
        this.model.metricsBase,
        this.motionsUsed,
        this.actionsCompleted
      ),
      activeView: this.viewMode,
      activeGoal: this.activeGoalText ?? undefined,
      activeTaskFamily: this.activeIntentPlan?.taskFamily,
      activeRouteKind: this.activeRoutingDecision?.routeKind,
      intentSummary:
        this.activeIntentPlan?.summary ?? this.activeRoutingDecision?.reason,
      aiStatus:
        this.activeAiStatus ??
        this.activeRoutingDecision?.aiStatus ??
        this.activeIntentPlan?.aiStatus ??
        null,
      voice: this.getEffectiveVoiceStatus(),
      gestureFeedback: this.gestureFeedback ?? undefined,
      lastTranscriptRaw: this.lastVoiceInterpretation?.rawTranscript,
      lastInterpretedLabel: this.lastVoiceInterpretation?.interpretedLabel,
      pendingVoiceConfirmation: Boolean(pendingKind),
      pendingVoiceConfirmationKind: pendingKind,
      hasClarificationChoices,
    };
  }

  public getDebugState() {
    const meta = this.getActiveChoicesMeta();
    return {
      snapshotId: this.snapshot.snapshotId,
      tabScopeId: this.tabScopeId,
      enabled: this.enabled,
      globalEnabled: this.globalEnabled,
      hiddenLocally: this.isHiddenOnCurrentUrl(),
      viewMode: this.viewMode,
      focusIndex: this.focusIndex,
      activeChoices: meta.choices.map((c) => ({ id: c.id, label: c.label, badge: c.badge })),
      motionsUsed: this.motionsUsed,
      actionsCompleted: this.actionsCompleted,
      activeGoalText: this.activeGoalText,
      activeIntentPlan: this.activeIntentPlan,
      activeRoutingDecision: this.activeRoutingDecision,
      aiStatus:
        this.activeAiStatus ??
        this.activeRoutingDecision?.aiStatus ??
        this.activeIntentPlan?.aiStatus ??
        null,
      crossNavRegrounded: this.crossNavRegrounded,
      workspaceEntries: this.workspaceEntries.map((e) => ({ id: e.id, label: e.label, kind: e.kind })),
      priorityItems: this.model.priorityItems.map((p) => p.label),
      voice: this.getEffectiveVoiceStatus(),
      lastVoiceInterpretation: this.lastVoiceInterpretation,
      dictationTargetNudgeId: this.dictationTargetNudgeId,
      dictationTargetSnapshotId: this.dictationTargetSnapshotId,
      confirmGateOpenedAt: this.confirmGateOpenedAt,
    };
  }

  public getVoiceDebugState() {
    return {
      voice: this.getEffectiveVoiceStatus(),
      tabScopeId: this.tabScopeId,
      snapshotId: this.snapshot.snapshotId,
      dictationTargetNudgeId: this.dictationTargetNudgeId,
      dictationTargetSnapshotId: this.dictationTargetSnapshotId,
      confirmGateOpenedAt: this.confirmGateOpenedAt,
      viewMode: this.viewMode,
      focusIndex: this.focusIndex,
    };
  }

  public async simulateVoiceTranscript(
    partial: Partial<VoiceTranscriptEnvelope> & { transcript: string }
  ): Promise<VoiceProcessOutcome> {
    const status = this.getEffectiveVoiceStatus();
    const envelope: VoiceTranscriptEnvelope = {
      utteranceId: partial.utteranceId ?? `sim-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      transcript: partial.transcript,
      confidence: partial.confidence ?? 0.94,
      confidenceMissing: partial.confidenceMissing,
      isFinal: partial.isFinal ?? true,
      language: partial.language ?? status.language,
      mode: partial.mode ?? status.mode,
      sessionId: partial.sessionId ?? (status.sessionId || ''),
      targetTabId: partial.targetTabId ?? undefined,
      targetTabScopeId: partial.targetTabScopeId !== undefined ? partial.targetTabScopeId : this.tabScopeId,
      targetUrl: partial.targetUrl !== undefined ? partial.targetUrl : location.href,
      capturedDictationTargetNudgeId:
        partial.capturedDictationTargetNudgeId !== undefined
          ? partial.capturedDictationTargetNudgeId
          : this.dictationTargetNudgeId,
      capturedDictationTargetSnapshotId:
        partial.capturedDictationTargetSnapshotId !== undefined
          ? partial.capturedDictationTargetSnapshotId
          : this.dictationTargetSnapshotId,
      capturedAt: partial.capturedAt ?? Date.now(),
      speechEndedAt: partial.speechEndedAt,
      finalizedAt: partial.finalizedAt,
    };
    return this.handleVoiceTranscriptEnvelope(envelope);
  }

  public setVoiceStatusForTest(status: VoiceStatusSnapshot): void {
    this.remoteVoiceStatus = status;
    this.voiceSettings = {
      mode: status.mode,
      language: status.language,
      micPermissionGranted: status.permissionGranted,
    };
    this.render();
  }

  private async loadExtensionCrossNavIntent(): Promise<PersistedCrossNavIntent | null> {
    if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.runtime?.sendMessage) {
      try {
        const res = (await chrome.runtime.sendMessage({
          type: 'GET_CROSS_NAV_INTENT',
        })) as { crossNavIntent?: PersistedCrossNavIntent | null } | undefined;
        return res?.crossNavIntent ?? null;
      } catch {
        // Fallback to local storage helper
      }
    }
    const localIntent = await loadCrossNavIntent();
    if (!localIntent) return null;
    if (!isCrossNavIntentMatchingUrl(localIntent, window.location.href)) {
      await clearCrossNavIntent();
      return null;
    }
    return (await touchCrossNavIntentReground()) ?? localIntent;
  }

  public async hideLocally(): Promise<void> {
    await this.ready;
    this.hiddenForUrl = normalizeUrlForHide(location.href);
    await this.deactivateOverlay();
    this.notifyStatusChanged();
  }

  public async disableGlobally(): Promise<void> {
    this.sleeping = false;
    this.gestureFeedback = null;
    this.stopVoiceListeningSafe(true);
    await this.setEnabled(false, { scope: 'global', persist: true });
    if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage({ type: 'FULL_SHUTDOWN' }).catch(() => {});
    }
    this.notifyStatusChanged();
  }

  public async setEnabled(
    next: boolean,
    options?: { scope?: 'global' | 'local'; persist?: boolean }
  ): Promise<void> {
    await this.ready;
    const scope = options?.scope ?? 'global';
    const shouldPersist = options?.persist ?? scope === 'global';

    if (!next && scope === 'local') {
      await this.hideLocally();
      return;
    }

    if (next) {
      this.hiddenForUrl = null;
      this.globalEnabled = true;
      if (shouldPersist) {
        await saveCompanionEnabled(true);
      }
      await this.activateOverlay();
      this.notifyStatusChanged();
      return;
    }

    this.hiddenForUrl = null;
    this.globalEnabled = false;
    if (shouldPersist) {
      await saveCompanionEnabled(false);
    }
    await this.deactivateOverlay();
    this.notifyStatusChanged();
  }

  private async activateOverlay(): Promise<void> {
    if (!document.body) {
      if (!this.waitingForBodyMount) {
        this.waitingForBodyMount = true;
        document.addEventListener(
          'DOMContentLoaded',
          () => {
            this.waitingForBodyMount = false;
            if (this.globalEnabled && !this.isHiddenOnCurrentUrl() && !this.disposed) {
              void this.activateOverlay();
            }
          },
          { once: true }
        );
      }
      return;
    }

    this.enabled = true;
    this.lastKnownHref = location.href;

    const crossNav = await this.loadExtensionCrossNavIntent();
    const savedIntent = loadSessionIntentGoal();
    if (crossNav && crossNav.preservedGoal) {
      this.crossNavRegrounded = true;
      this.activeRoutingDecision = null;
      this.activeGoalText = extractCoreGoalForRegrounding(crossNav.preservedGoal);
      this.useMockAiFallback = Boolean(crossNav.useMockAiFallback);
      saveSessionIntentGoal(this.activeGoalText, this.useMockAiFallback);
    } else if (savedIntent && !this.activeGoalText) {
      this.activeRoutingDecision = null;
      this.activeGoalText = savedIntent.goal;
      this.useMockAiFallback = savedIntent.useMock;
    }

    await this.refreshDOM({ allowAi: Boolean(this.activeGoalText) });
    if (this.crossNavRegrounded && this.activeIntentPlan) {
      this.showToast(
        tr(
          this.uiLang,
          `🎯 Resumed goal on new page: ${this.activeIntentPlan.summary}`,
          `🎯 Giữ mục tiêu qua trang mới: ${this.activeIntentPlan.summary}`
        )
      );
    }

    this.viewMode =
      this.activeIntentPlan || this.workspaceEntries.length > 0 ? 'intent_workspace' : 'home';
    this.workspacePage = 0;
    this.intentPickerPage = 0;
    this.browseGroupsPage = 0;
    this.groupPage = 0;
    this.groupBucketMode = false;
    this.groupRangeStart = null;
    this.groupRangeEnd = null;
    this.riskPending = null;
    this.autoFillPending = null;
    this.confirmGateOpenedAt = 0;
    this.optionPickerPending = null;
    this.formReviewPending = null;
    this.focusIndex =
      this.viewMode === 'intent_workspace'
        ? this.getDefaultWorkspaceFocusIndex()
        : this.getDefaultHomeFocusIndex();
    this.startObserver();
    this.restartAutoScanTimer();
    this.render();
  }

  private async deactivateOverlay(): Promise<void> {
    this.enabled = false;
    this.sleeping = false;
    this.cancelPendingIntentRequest();
    this.riskPending = null;
    this.autoFillPending = null;
    this.confirmGateOpenedAt = 0;
    this.optionPickerPending = null;
    this.formReviewPending = null;
    this.stopVoiceListeningSafe(true);
    this.stopObserver();
    this.stopAutoScanTimer();
    this.ui.unmount();
  }

  private getDefaultHomeFocusIndex(): number {
    return 0;
  }

  private getDefaultWorkspaceFocusIndex(): number {
    const meta = buildWorkspaceChoices({
      entries: this.workspaceEntries,
      page: this.workspacePage,
      uiLang: this.uiLang,
    });
    return meta.choices.length > 1 && !meta.choices[1]?.isBack ? 1 : 0;
  }

  private getActiveChoicesMeta(): {
    heading: string;
    subtitle?: string;
    choices: OverlayChoiceCard[];
  } {
    const meta = this.getActiveChoicesMetaBase();
    const persistentViews: OverlayViewMode[] = [
      'home',
      'intent_picker',
      'intent_workspace',
      'browse_groups',
      'group',
    ];
    if (!persistentViews.includes(this.viewMode)) return meta;
    return {
      ...meta,
      choices: [...meta.choices, ...buildPersistentScrollChoices(this.uiLang)],
    };
  }

  private getActiveChoicesMetaBase(): {
    heading: string;
    subtitle?: string;
    choices: OverlayChoiceCard[];
  } {
    const pagePrefix = tr(this.uiLang, 'Page', 'Trang');
    if (this.viewMode === 'home') {
      return {
        heading: this.activeGoalText
          ? tr(this.uiLang, 'Active goal', 'Mục tiêu đang chạy')
          : tr(this.uiLang, 'Page actions', 'Việc trên trang này'),
        subtitle: this.activeIntentPlan ? this.activeIntentPlan.summary : undefined,
        choices: buildHomeChoices({
          priorityItems: this.model.priorityItems,
          groups: this.model.groups,
          hasActiveIntent: Boolean(this.activeIntentPlan || this.workspaceEntries.length > 0),
          activeIntentSummary:
            this.activeIntentPlan?.summary ?? this.activeRoutingDecision?.reason,
          voiceStatus: this.getEffectiveVoiceStatus(),
          uiLang: this.uiLang,
        }),
      };
    }

    if (this.viewMode === 'intent_picker') {
      const res = buildIntentPickerChoices({
        presets: this.intentPresets,
        page: this.intentPickerPage,
        hasActiveIntent: Boolean(this.activeGoalText || this.activeIntentPlan),
        voiceStatus: this.getEffectiveVoiceStatus(),
        uiLang: this.uiLang,
      });
      this.intentPickerPage = res.page;
      return {
        heading: tr(this.uiLang, 'What would you like to do?', 'Bạn muốn làm gì?'),
        subtitle: res.totalPages > 1 ? `${pagePrefix} ${res.page + 1}/${res.totalPages}` : undefined,
        choices: res.choices,
      };
    }

    if (this.viewMode === 'intent_workspace') {
      const res = buildWorkspaceChoices({
        entries: this.workspaceEntries,
        page: this.workspacePage,
        uiLang: this.uiLang,
      });
      this.workspacePage = res.page;
      const heading =
        this.activeIntentPlan?.summary ||
        (this.activeRoutingDecision?.routeKind === 'browser_intent'
          ? this.activeRoutingDecision.browserAction?.label || this.activeRoutingDecision.reason
          : this.activeRoutingDecision?.routeKind === 'ambiguous_or_unsupported'
            ? tr(this.uiLang, 'Clarify your goal', 'Làm rõ mục tiêu')
            : tr(this.uiLang, 'Goal steps', 'Bước theo mục tiêu'));
      return {
        heading,
        subtitle: res.totalPages > 1 ? `${pagePrefix} ${res.page + 1}/${res.totalPages}` : undefined,
        choices: res.choices,
      };
    }

    if (this.viewMode === 'browse_groups') {
      const res = buildBrowseGroupChoices({
        priorityItems: this.model.priorityItems,
        groups: this.model.groups,
        page: this.browseGroupsPage,
        uiLang: this.uiLang,
      });
      this.browseGroupsPage = res.page;
      return {
        heading: tr(this.uiLang, 'Page categories', 'Danh mục trên trang'),
        subtitle: res.totalPages > 1 ? `${pagePrefix} ${res.page + 1}/${res.totalPages}` : undefined,
        choices: res.choices,
      };
    }

    if (this.viewMode === 'group' && this.activeGroup) {
      const res = buildGroupSliceChoices({
        group: this.activeGroup,
        page: this.groupPage,
        rangeStart: this.groupRangeStart,
        rangeEnd: this.groupRangeEnd,
        bucketMode: this.groupBucketMode,
        uiLang: this.uiLang,
      });
      this.groupPage = res.page;
      return {
        heading: this.activeGroup.title,
        subtitle: res.subtitle,
        choices: res.choices,
      };
    }

    if (this.viewMode === 'utilities') {
      return {
        heading: tr(this.uiLang, 'Settings & Options', 'Cài đặt & Tùy chọn'),
        choices: buildUtilitiesChoices({
          controlMode: this.controlMode,
          compact: this.compact,
          voiceStatus: this.getEffectiveVoiceStatus(),
          uiLang: this.uiLang,
        }),
      };
    }

    if (this.viewMode === 'power_menu') {
      return {
        heading: tr(this.uiLang, 'Pause, Hide or Shut Down', 'Tạm nghỉ, Ẩn hoặc Tắt hẳn'),
        choices: buildPowerMenuChoices({ compact: this.compact, uiLang: this.uiLang }),
      };
    }

    if (this.viewMode === 'option_picker' && this.optionPickerPending) {
      const res = buildOptionPickerChoices({
        options: this.optionPickerPending.options,
        page: this.optionPickerPage,
        uiLang: this.uiLang,
      });
      this.optionPickerPage = res.page;
      return {
        heading: this.optionPickerPending.targetLabel,
        subtitle: res.totalPages > 1 ? `${pagePrefix} ${res.page + 1}/${res.totalPages}` : undefined,
        choices: res.choices,
      };
    }

    return { heading: 'Nudge', choices: [] };
  }

  public setControlMode(mode: ControlMode, scanIntervalMs?: number): void {
    this.controlMode = mode;
    if (scanIntervalMs) this.scanIntervalMs = scanIntervalMs;
    this.restartAutoScanTimer();
    this.render();
  }

  public setUiLanguage(lang: UiLanguage): void {
    this.uiLang = lang;
    if (this.enabled) {
      void this.refreshDOM({ allowAi: Boolean(this.activeGoalText) });
    } else {
      this.render();
    }
  }

  private cancelPendingIntentRequest(): void {
    this.intentRequestSeq += 1;
    if (this.activeIntentAbortController) {
      try {
        this.activeIntentAbortController.abort();
      } catch {
        // Ignore abort errors on already-closed controller
      }
      this.activeIntentAbortController = null;
    }
  }

  private captureFocusedChoiceId(): string | null {
    const meta = this.getActiveChoicesMeta();
    return meta.choices[this.focusIndex]?.id ?? null;
  }

  public async refreshDOM(options: { allowAi?: boolean } = {}): Promise<void> {
    const refreshStartSeq = this.intentRequestSeq;
    const prevView = this.viewMode;
    const focusedChoiceId = this.captureFocusedChoiceId();
    const prevGroupId = this.activeGroup?.id ?? null;

    const freq = await loadDomainFrequencies(location.hostname || 'local-sandbox');
    if (this.disposed || this.intentRequestSeq !== refreshStartSeq) {
      return;
    }
    const items = extractSemanticActions(freq, this.uiLang);
    this.allItems = items;
    this.snapshot = captureDomSnapshot(items, this.tabScopeId);
    this.intentPresets = buildGoalPresets(this.snapshot, this.uiLang);
    this.model = buildRestructuredView(items, this.uiLang);

    if (this.activeGoalText) {
      if (options.allowAi) {
        if (this.activeIntentAbortController) {
          return;
        }
        const reqSeq = ++this.intentRequestSeq;
        const controller = new AbortController();
        this.activeIntentAbortController = controller;
        const adapter = await resolveActiveIntentAdapter(this.useMockAiFallback);
        if (reqSeq !== this.intentRequestSeq || controller.signal.aborted || this.disposed) {
          if (this.activeIntentAbortController === controller) {
            this.activeIntentAbortController = null;
          }
          return;
        }
        try {
          const decision = await routeUserIntent(
            this.activeGoalText,
            this.snapshot,
            adapter,
            this.uiLang,
            { signal: controller.signal }
          );
          if (reqSeq !== this.intentRequestSeq || controller.signal.aborted || this.disposed) {
            return;
          }
          if (this.activeIntentAbortController === controller) {
            this.activeIntentAbortController = null;
          }
          this.activeRoutingDecision = decision;
          this.activeIntentPlan = decision.routeKind === 'page_intent' ? decision.pagePlan ?? null : null;
          this.activeAiStatus = decision.aiStatus ?? decision.pagePlan?.aiStatus ?? null;
          if (decision.routeKind !== 'page_intent') {
            this.workspaceEntries = buildRoutingClarificationEntries(decision, this.uiLang);
          }
        } catch (err) {
          if (this.activeIntentAbortController === controller) {
            this.activeIntentAbortController = null;
          }
          if (
            isAbortError(err) ||
            reqSeq !== this.intentRequestSeq ||
            controller.signal.aborted ||
            this.disposed
          ) {
            return;
          }
          const decision = await routeUserIntent(
            this.activeGoalText,
            this.snapshot,
            undefined,
            this.uiLang
          );
          if (reqSeq !== this.intentRequestSeq || this.disposed) {
            return;
          }
          this.activeRoutingDecision = decision;
          this.activeIntentPlan = decision.routeKind === 'page_intent' ? decision.pagePlan ?? null : null;
          this.activeAiStatus = decision.aiStatus ?? decision.pagePlan?.aiStatus ?? null;
          if (decision.routeKind !== 'page_intent') {
            this.workspaceEntries = buildRoutingClarificationEntries(decision, this.uiLang);
          }
        }
      } else if (
        this.activeRoutingDecision &&
        this.activeRoutingDecision.routeKind !== 'page_intent'
      ) {
        this.activeIntentPlan = null;
        this.workspaceEntries = buildRoutingClarificationEntries(
          this.activeRoutingDecision,
          this.uiLang
        );
      } else if (
        !this.activeIntentPlan ||
        (this.activeIntentPlan.documentUrl && this.activeIntentPlan.documentUrl !== this.snapshot.url)
      ) {
        const decision = await routeUserIntent(
          this.activeGoalText,
          this.snapshot,
          undefined,
          this.uiLang
        );
        if (this.disposed || this.intentRequestSeq !== refreshStartSeq) {
          return;
        }
        this.activeRoutingDecision = decision;
        this.activeIntentPlan = decision.routeKind === 'page_intent' ? decision.pagePlan ?? null : null;
        this.activeAiStatus =
          decision.aiStatus ?? decision.pagePlan?.aiStatus ?? this.activeAiStatus;
        if (decision.routeKind !== 'page_intent') {
          this.workspaceEntries = buildRoutingClarificationEntries(decision, this.uiLang);
        }
      }

      if (this.activeIntentPlan) {
        this.workspaceEntries = buildIntentWorkspaceEntries(
          this.activeIntentPlan,
          this.snapshot,
          this.allItems,
          this.uiLang
        );
      }
    } else {
      this.activeIntentPlan = null;
      this.activeRoutingDecision = null;
      this.activeAiStatus = null;
      this.workspaceEntries = [];
    }

    if (prevView === 'group' && prevGroupId) {
      if (prevGroupId === 'grp-priority-rest' && this.model.priorityItems.length > 0) {
        this.activeGroup = {
          id: 'grp-priority-rest',
          title: tr(this.uiLang, 'Suggested page actions', 'Hành động gợi ý trên trang'),
          icon: '★',
          items: this.model.priorityItems,
        };
      } else {
        const updatedGroup = this.model.groups.find((g) => g.id === prevGroupId);
        if (updatedGroup) {
          this.activeGroup = updatedGroup;
        } else {
          this.viewMode = 'browse_groups';
          this.activeGroup = null;
          this.groupBucketMode = false;
          this.groupRangeStart = null;
          this.groupRangeEnd = null;
          this.focusIndex = 1;
        }
      }
    }

    if (focusedChoiceId && this.viewMode === prevView) {
      const nextChoices = this.getActiveChoicesMeta().choices;
      const idx = nextChoices.findIndex((c) => c.id === focusedChoiceId);
      if (idx >= 0) this.focusIndex = idx;
    }

    this.refreshDictationTargetValidity();
    this.clampFocus();
    this.render();
  }

  private async prepareBrowserConfirmationToken(action: BrowserIntentAction): Promise<void> {
    this.pendingBrowserConfirmToken = null;
    if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.runtime?.sendMessage) {
      try {
        const res = (await chrome.runtime.sendMessage({
          type: 'PREPARE_BROWSER_ACTION_CONFIRMATION',
          browserAction: action,
        })) as { ok?: boolean; confirmationToken?: string } | undefined;
        if (res?.ok && res.confirmationToken) {
          this.pendingBrowserConfirmToken = res.confirmationToken;
        }
      } catch {
        this.pendingBrowserConfirmToken = null;
      }
    }
  }

  public async executeBrowserIntent(
    action: BrowserIntentAction,
    confirmationToken?: string
  ): Promise<boolean> {
    if (action.requiresConfirmation) {
      this.showToast(
        tr(
          this.uiLang,
          '⚠️ This browser action requires explicit confirmation.',
          '⚠️ Thao tác trình duyệt này cần xác nhận rõ ràng.'
        )
      );
      return false;
    }

    if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.runtime?.sendMessage) {
      try {
        const res = (await chrome.runtime.sendMessage({
          type: 'EXECUTE_BROWSER_INTENT',
          browserAction: action,
          confirmationToken,
          useMockAiFallback: this.useMockAiFallback,
        })) as { ok?: boolean; reason?: string } | undefined;
        if (res?.ok) {
          this.showToast(`🌐 ${action.label}`);
          this.render();
          return true;
        }
        this.showToast(
          tr(
            this.uiLang,
            `⚠️ Could not execute: ${res?.reason || 'navigation error'}`,
            `⚠️ Không thể thực thi: ${res?.reason || 'lỗi điều hướng'}`
          )
        );
        this.render();
        return false;
      } catch {
        this.showToast(
          tr(
            this.uiLang,
            '⚠️ Lost connection to Background Service Worker',
            '⚠️ Mất kết nối Background Service Worker'
          )
        );
        return false;
      }
    }

    if (action.kind === 'web_search' || action.kind === 'open_website') {
      const safeUrl = action.targetUrl ? validateExplicitHttpUrl(action.targetUrl) : null;
      if (!safeUrl) {
        this.showToast(
          tr(
            this.uiLang,
            '⚠️ Invalid or unverified URL',
            '⚠️ URL không hợp lệ hoặc không được xác thực'
          )
        );
        return false;
      }
      if (action.preservedGoal) {
        await saveCrossNavIntent({
          id: `cnav-${Date.now()}`,
          preservedGoal: action.preservedGoal,
          rawGoal: action.preservedGoal,
          routeKind: 'browser_intent',
          browserActionKind: action.kind,
          targetUrl: safeUrl,
          useMockAiFallback: this.useMockAiFallback,
          status: 'pending_navigation',
        });
      } else {
        await clearCrossNavIntent();
      }
      this.showToast(`🌐 ${action.label}`);
      this.render();
      return true;
    }

    if (action.kind === 'tab_navigation') {
      if (action.tabOperation === 'history_back') {
        window.history.back();
        return true;
      }
      if (action.tabOperation === 'history_forward') {
        window.history.forward();
        return true;
      }
      if (action.tabOperation === 'reload_tab') {
        window.location.reload();
        return true;
      }
      this.showToast(
        tr(
          this.uiLang,
          `🌐 ${action.label} (Available in Chrome Extension)`,
          `🌐 ${action.label} (Khả dụng khi chạy trong Chrome Extension)`
        )
      );
      this.render();
      return true;
    }

    return false;
  }

  private resetActiveFormScoping(options: { clearFocusedHostInput?: boolean } = {}): void {
    this.lastInteractedForm = null;
    this.dictationTargetNudgeId = null;
    this.dictationTargetSnapshotId = null;
    this.formReviewPending = null;
    this.optionPickerPending = null;
    this.autoFillPending = null;
    this.riskPending = null;
    this.confirmGateOpenedAt = 0;
    this.keyboard.reset();
    if (
      options.clearFocusedHostInput &&
      typeof document !== 'undefined' &&
      document.activeElement instanceof HTMLElement &&
      !document.activeElement.closest('#nudge-companion-host') &&
      !document.activeElement.closest('#sandbox-sim-bar') &&
      (document.activeElement instanceof HTMLInputElement ||
        document.activeElement instanceof HTMLTextAreaElement ||
        document.activeElement instanceof HTMLSelectElement)
    ) {
      document.activeElement.blur();
    }
  }

  private async tryAutoExecuteSafeSearchFilterPlan(plan: IntentPlan): Promise<number> {
    const searchInfo = inspectSearchEnginePage(this.snapshot);
    if (searchInfo.isSearchEngine) {
      return 0;
    }
    if (
      plan.taskFamily !== 'search_filter' ||
      plan.confidence < 0.78 ||
      plan.clarifications.length > 0 ||
      plan.steps.length === 0
    ) {
      return 0;
    }
    if (
      plan.steps.some(
        (s) =>
          s.type === 'review_form' ||
          (s.status === 'ready' &&
            s.type === 'trigger_action' &&
            Boolean(s.requiresConfirmation)) ||
          (s.status === 'ready' &&
            s.type === 'fill_input' &&
            !s.suggestedValue?.trim())
      )
    ) {
      return 0;
    }

    let executedCount = 0;
    let lastSearchInput: HTMLInputElement | HTMLTextAreaElement | null = null;
    let clickedSearchTrigger = false;
    const descById = new Map(this.snapshot.actions.map((a) => [a.nudgeId, a]));

    for (const step of plan.steps) {
      if (step.status !== 'ready') continue;
      if (step.type === 'review_form') continue;
      const item = this.allItems.find((i) => i.nudgeId === step.targetNudgeId);
      const desc = descById.get(step.targetNudgeId);
      if (!item || item.isRisky || desc?.isRisky) continue;

      if (step.type === 'fill_input') {
        const value = step.suggestedValue?.trim();
        if (!value) continue;
        const reval = revalidateActionTarget(item, this.uiLang);
        if (!reval.ok) continue;
        const el = reval.element;
        if (
          isSensitiveInput(el) ||
          !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) ||
          el.readOnly
        ) {
          continue;
        }
        if (el.value !== value) {
          const nativeSetter = Object.getOwnPropertyDescriptor(
            Object.getPrototypeOf(el),
            'value'
          )?.set;
          if (nativeSetter) {
            nativeSetter.call(el, value);
          } else {
            el.value = value;
          }
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          executedCount++;
        }
        if (item.category === 'search' || desc?.fieldRole === 'search') {
          lastSearchInput = el;
        }
        continue;
      }

      if (step.type === 'set_option') {
        const reval = revalidateActionTarget(item, this.uiLang);
        if (!reval.ok) continue;
        const el = reval.element;
        if (isSensitiveInput(el) || evaluateLiveRisk(el)) continue;

        if (el instanceof HTMLSelectElement && step.optionIndex !== undefined) {
          const optReval = revalidateSelectOptionTarget(
            item,
            {
              optionIndex: step.optionIndex,
              optionValue: step.optionValue,
              optionLabel: step.optionLabel,
            },
            this.uiLang
          );
          if (optReval.ok && optReval.element.selectedIndex !== optReval.resolvedIndex) {
            optReval.element.selectedIndex = optReval.resolvedIndex;
            optReval.element.dispatchEvent(new Event('change', { bubbles: true }));
            executedCount++;
          }
        } else if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
          if (!el.checked) {
            el.click();
            executedCount++;
          }
        } else if (
          item.category === 'search' ||
          desc?.fieldRole === 'filter' ||
          desc?.fieldRole === 'sort'
        ) {
          el.click();
          executedCount++;
        }
        continue;
      }

      if (step.type === 'trigger_action' && item.category === 'search') {
        const reval = revalidateActionTarget(item, this.uiLang);
        if (!reval.ok) continue;
        if (isSensitiveInput(reval.element) || evaluateLiveRisk(reval.element)) continue;
        reval.element.click();
        clickedSearchTrigger = true;
        executedCount++;
      }
    }

    if (lastSearchInput && !clickedSearchTrigger) {
      const submitBtn = findSafeSearchSubmitButton(lastSearchInput);
      if (submitBtn && !evaluateLiveRisk(submitBtn)) {
        submitBtn.click();
        executedCount++;
      }
    }

    if (executedCount > 0) {
      this.actionsCompleted += executedCount;
      const freq = await loadDomainFrequencies(location.hostname || 'local-sandbox');
      this.allItems = extractSemanticActions(freq, this.uiLang);
      this.snapshot = captureDomSnapshot(this.allItems, this.tabScopeId);
      this.intentPresets = buildGoalPresets(this.snapshot, this.uiLang);
      this.model = buildRestructuredView(this.allItems, this.uiLang);
    }

    return executedCount;
  }

  public async setIntentGoal(
    goalText: string,
    useMockAiFallback = false,
    options: { skipBrowserRouting?: boolean } = {}
  ): Promise<IntentPlan | null> {
    this.cancelPendingIntentRequest();
    this.resetActiveFormScoping({ clearFocusedHostInput: true });
    this.activeIntentPlan = null;
    this.activeRoutingDecision = null;
    this.workspaceEntries = [];
    this.workspacePage = 0;
    this.pendingBrowserConfirmToken = null;
    const reqSeq = ++this.intentRequestSeq;
    const controller = new AbortController();
    this.activeIntentAbortController = controller;

    this.activeGoalText = goalText.trim();
    this.useMockAiFallback = useMockAiFallback;
    this.activeAiStatus = null;
    if (!this.activeGoalText) {
      saveSessionIntentGoal(null);
    }

    const freq = await loadDomainFrequencies(location.hostname || 'local-sandbox');
    if (reqSeq !== this.intentRequestSeq || controller.signal.aborted || this.disposed) {
      return null;
    }
    this.allItems = extractSemanticActions(freq, this.uiLang);
    this.snapshot = captureDomSnapshot(this.allItems, this.tabScopeId);
    this.intentPresets = buildGoalPresets(this.snapshot, this.uiLang);
    this.model = buildRestructuredView(this.allItems, this.uiLang);

    const adapter = await resolveActiveIntentAdapter(useMockAiFallback);
    if (reqSeq !== this.intentRequestSeq || controller.signal.aborted || this.disposed) {
      return null;
    }

    try {
      if (!options.skipBrowserRouting) {
        this.crossNavRegrounded = false;
        const decision = await routeUserIntent(
          this.activeGoalText,
          this.snapshot,
          adapter,
          this.uiLang,
          { signal: controller.signal }
        );
        if (reqSeq !== this.intentRequestSeq || controller.signal.aborted || this.disposed) {
          return null;
        }
        if (this.activeIntentAbortController === controller) {
          this.activeIntentAbortController = null;
        }
        this.activeRoutingDecision = decision;
        this.activeAiStatus = decision.aiStatus ?? decision.pagePlan?.aiStatus ?? null;

        if (decision.routeKind === 'browser_intent' && decision.browserAction) {
          saveSessionIntentGoal(null);
          if (!decision.browserAction.requiresConfirmation && !decision.browserAction.isProposalOnly) {
            this.activeIntentPlan = null;
            this.workspaceEntries = buildRoutingClarificationEntries(decision, this.uiLang);
            this.workspacePage = 0;
            this.viewMode = 'intent_workspace';
            this.focusIndex = this.getDefaultWorkspaceFocusIndex();
            await this.executeBrowserIntent(decision.browserAction);
            this.notifyStatusChanged();
            return null;
          }
          if (decision.browserAction.requiresConfirmation) {
            await this.prepareBrowserConfirmationToken(decision.browserAction);
            this.confirmGateOpenedAt = decision.browserAction.isProposalOnly ? 0 : Date.now();
          }
          this.activeIntentPlan = null;
          this.workspaceEntries = buildRoutingClarificationEntries(decision, this.uiLang);
          this.workspacePage = 0;
          this.viewMode = 'intent_workspace';
          this.focusIndex = this.getDefaultWorkspaceFocusIndex();
          this.showToast(`🌐 ${decision.browserAction.label}`);
          this.render();
          this.notifyStatusChanged();
          return null;
        }

        if (decision.routeKind === 'ambiguous_or_unsupported') {
          saveSessionIntentGoal(null);
          if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.runtime?.sendMessage) {
            chrome.runtime.sendMessage({ type: 'CLEAR_CROSS_NAV_INTENT' }).catch(() => {});
          } else {
            void clearCrossNavIntent();
          }
          if (decision.proposedBrowserFallback?.requiresConfirmation) {
            await this.prepareBrowserConfirmationToken(decision.proposedBrowserFallback);
          }
          this.activeIntentPlan = null;
          this.workspaceEntries = buildRoutingClarificationEntries(decision, this.uiLang);
          this.workspacePage = 0;
          this.viewMode = 'intent_workspace';
          this.focusIndex = this.getDefaultWorkspaceFocusIndex();
          this.showToast(
            tr(
              this.uiLang,
              '❓ Clarify goal or choose scope',
              '❓ Cần làm rõ mục tiêu hoặc chọn phạm vi'
            )
          );
          this.render();
          this.notifyStatusChanged();
          return null;
        }

        if (decision.pagePlan) {
          saveSessionIntentGoal(this.activeGoalText, useMockAiFallback);
          if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.runtime?.sendMessage) {
            chrome.runtime.sendMessage({ type: 'CLEAR_CROSS_NAV_INTENT' }).catch(() => {});
          } else {
            void clearCrossNavIntent();
          }
          this.activeIntentPlan = decision.pagePlan;
          const autoExecuted = await this.tryAutoExecuteSafeSearchFilterPlan(decision.pagePlan);
          this.workspaceEntries = buildIntentWorkspaceEntries(
            decision.pagePlan,
            this.snapshot,
            this.allItems,
            this.uiLang
          );
          this.workspacePage = 0;
          this.viewMode = 'intent_workspace';
          this.focusIndex = this.getDefaultWorkspaceFocusIndex();
          this.showToast(
            autoExecuted > 0
              ? tr(
                  this.uiLang,
                  `🔍 Applied: ${decision.pagePlan.summary}`,
                  `🔍 Đã áp dụng: ${decision.pagePlan.summary}`
                )
              : `🎯 ${decision.pagePlan.summary}`
          );
          this.render();
          this.notifyStatusChanged();
          return decision.pagePlan;
        }
      }

      const resolved = await resolveIntentWithFallbackWithStatus(
        this.activeGoalText,
        this.snapshot,
        adapter,
        this.uiLang,
        { signal: controller.signal }
      );
      if (reqSeq !== this.intentRequestSeq || controller.signal.aborted || this.disposed) {
        return null;
      }
      if (this.activeIntentAbortController === controller) {
        this.activeIntentAbortController = null;
      }
      const plan = resolved.plan;
      this.activeAiStatus = resolved.aiStatus ?? plan.aiStatus ?? null;
      this.activeRoutingDecision = {
        routeKind: 'page_intent',
        explicitScope: 'auto',
        rawGoal: this.activeGoalText,
        normalizedGoal: this.activeGoalText.toLowerCase(),
        reason: tr(
          this.uiLang,
          'Re-grounded goal on the current page.',
          'Đã re-ground mục tiêu trên trang hiện tại.'
        ),
        confidence: plan.confidence,
        pagePlan: plan,
        clarifications: plan.clarifications,
        aiStatus: this.activeAiStatus,
      };
      this.activeIntentPlan = plan;
      const autoExecuted = await this.tryAutoExecuteSafeSearchFilterPlan(plan);
      this.workspaceEntries = buildIntentWorkspaceEntries(plan, this.snapshot, this.allItems, this.uiLang);
      this.workspacePage = 0;
      this.viewMode = 'intent_workspace';
      this.focusIndex = this.getDefaultWorkspaceFocusIndex();
      this.showToast(
        autoExecuted > 0
          ? tr(this.uiLang, `🔍 Applied: ${plan.summary}`, `🔍 Đã áp dụng: ${plan.summary}`)
          : `🎯 ${plan.summary}`
      );
      this.render();
      this.notifyStatusChanged();
      return plan;
    } catch (err) {
      if (this.activeIntentAbortController === controller) {
        this.activeIntentAbortController = null;
      }
      if (
        isAbortError(err) ||
        reqSeq !== this.intentRequestSeq ||
        controller.signal.aborted ||
        this.disposed
      ) {
        return null;
      }
      throw err;
    }
  }

  public clearIntent(): void {
    this.cancelPendingIntentRequest();
    this.activeGoalText = null;
    this.activeIntentPlan = null;
    this.activeRoutingDecision = null;
    this.activeAiStatus = null;
    this.pendingBrowserConfirmToken = null;
    this.crossNavRegrounded = false;
    this.workspaceEntries = [];
    this.workspacePage = 0;
    this.resetActiveFormScoping();
    saveSessionIntentGoal(null);
    if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage({ type: 'CLEAR_CROSS_NAV_INTENT' }).catch(() => {});
    } else {
      void clearCrossNavIntent();
    }
    this.viewMode = 'home';
    this.focusIndex = this.getDefaultHomeFocusIndex();
    this.showToast(tr(this.uiLang, 'Returned to home', 'Đã trở về màn hình chính'));
    this.render();
    this.notifyStatusChanged();
  }

  private startObserver(): void {
    if (this.mutationObserver || !document.body) return;
    this.mutationObserver = new MutationObserver((mutations) => {
      if (!this.checkRuntimeIntegrity()) return;
      const relevant = mutations.some((m) => {
        if (!(m.target instanceof HTMLElement)) return true;
        return (
          !m.target.closest('#nudge-companion-host') &&
          m.target.id !== 'nudge-dom-highlight-ring'
        );
      });
      if (!relevant) return;
      if (this.refreshTimer) window.clearTimeout(this.refreshTimer);
      this.refreshTimer = window.setTimeout(() => {
        if (!this.enabled || !this.checkRuntimeIntegrity()) return;
        const routeChanged = this.syncRouteChange();
        if (routeChanged) {
          if (this.isHiddenOnCurrentUrl()) {
            void this.deactivateOverlay();
            return;
          }
          void this.handleSpaRouteRefresh();
          return;
        }
        if (
          this.viewMode === 'home' ||
          this.viewMode === 'browse_groups' ||
          this.viewMode === 'group' ||
          this.viewMode === 'intent_workspace'
        ) {
          void this.refreshDOM();
        }
      }, 450);
    });
    this.mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled', 'aria-disabled', 'hidden', 'aria-hidden', 'style', 'class'],
    });
  }

  private stopObserver(): void {
    this.mutationObserver?.disconnect();
    this.mutationObserver = null;
  }

  public setSleeping(next: boolean): void {
    this.sleeping = next;
    if (next) {
      this.stopVoiceListeningSafe(true);
    } else {
      this.showToast(tr(this.uiLang, '☀️ Nudge is awake again', '☀️ Nudge đã hoạt động lại'));
    }
    this.restartAutoScanTimer();
    this.render();
    this.notifyStatusChanged();
  }

  public setCompact(next: boolean): void {
    this.compact = next;
    this.showToast(
      next
        ? tr(this.uiLang, 'Control bar collapsed', 'Đã thu gọn khung điều khiển')
        : tr(this.uiLang, 'Control bar expanded', 'Đã mở rộng khung điều khiển')
    );
    this.render();
  }

  private restartAutoScanTimer(): void {
    this.stopAutoScanTimer();
    if (!this.enabled || this.sleeping || this.controlMode !== 'single_switch') return;

    this.lastScanStepAt = performance.now();
    this.scanTickHandle = window.setInterval(() => {
      const now = performance.now();
      const elapsed = now - this.lastScanStepAt;
      this.scanProgress = Math.min(1, elapsed / this.scanIntervalMs);
      if (elapsed >= this.scanIntervalMs) {
        this.lastScanStepAt = now;
        this.scanProgress = 0;
        this.moveFocus(1);
      } else {
        this.render();
      }
    }, 90);
  }

  private stopAutoScanTimer(): void {
    if (this.scanTickHandle !== null) {
      window.clearInterval(this.scanTickHandle);
      this.scanTickHandle = null;
    }
    this.scanProgress = 0;
  }

  public handleCommand(cmd: MotionCommand, countMotion: boolean): void {
    if (!this.enabled) return;

    if (cmd === 'TOGGLE_SLEEP') {
      this.setSleeping(!this.sleeping);
      return;
    }

    if (this.sleeping) {
      if (cmd === 'BACK' || cmd === 'TOGGLE_MODE') {
        this.setSleeping(false);
      }
      return;
    }

    if (countMotion) this.motionsUsed++;

    switch (cmd) {
      case 'TOGGLE_OVERLAY':
        void this.hideLocally();
        return;
      case 'TOGGLE_COMPACT':
        this.setCompact(!this.compact);
        return;
      case 'TOGGLE_MODE': {
        const nextMode: ControlMode =
          this.controlMode === 'two_motion' ? 'single_switch' : 'two_motion';
        this.setControlMode(nextMode);
        if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
          chrome.runtime
            .sendMessage({ type: 'REQUEST_MODE_CHANGE', controlMode: nextMode })
            .catch(() => {});
        }
        this.showToast(
          nextMode === 'single_switch'
            ? tr(
                this.uiLang,
                '🔄 1-Gesture Mode (Auto-Scan)',
                '🔄 Chế độ 1 cử động (Tự quét)'
              )
            : tr(this.uiLang, '🔄 2-Gesture Mode', '🔄 Chế độ 2 cử động')
        );
        return;
      }
      case 'NEXT':
        this.moveFocus(1);
        this.lastScanStepAt = performance.now();
        return;
      case 'PREV':
        this.moveFocus(-1);
        this.lastScanStepAt = performance.now();
        return;
      case 'BACK':
        this.goBack();
        return;
      case 'SCROLL_DOWN':
        this.scrollPage('down');
        return;
      case 'SCROLL_UP':
        this.scrollPage('up');
        return;
      case 'SCROLL_TOP':
        this.scrollPage('top');
        return;
      case 'SCROLL_BOTTOM':
        this.scrollPage('bottom');
        return;
      case 'SELECT':
        void this.activateFocused();
        this.lastScanStepAt = performance.now();
        return;
    }
  }

  private getCurrentOptionCount(): number {
    if (this.viewMode === 'keyboard') {
      return this.keyboard.getOptions(this.uiLang).length;
    }
    if (this.viewMode === 'confirm_risk' || this.viewMode === 'confirm_autofill') {
      return 2;
    }
    if (this.viewMode === 'review_form_summary') {
      return this.formReviewPending?.submitItem ? 2 : 1;
    }
    return Math.max(1, this.getActiveChoicesMeta().choices.length);
  }

  private clampFocus(): void {
    const count = Math.max(1, this.getCurrentOptionCount());
    if (this.focusIndex >= count) this.focusIndex = 0;
    if (this.focusIndex < 0) this.focusIndex = count - 1;
  }

  private moveFocus(delta: number): void {
    const count = Math.max(1, this.getCurrentOptionCount());
    this.focusIndex = (this.focusIndex + delta + count) % count;
    this.render();
  }

  private scrollPage(direction: PageScrollDirection): void {
    const result = scrollPage(direction);
    const directionLabel =
      direction === 'up'
        ? tr(this.uiLang, 'Scrolled up', 'Đã cuộn lên')
        : direction === 'down'
          ? tr(this.uiLang, 'Scrolled down', 'Đã cuộn xuống')
          : direction === 'top'
            ? tr(this.uiLang, 'Scrolled to top', 'Đã cuộn lên đầu')
            : tr(this.uiLang, 'Scrolled to bottom', 'Đã cuộn xuống cuối');
    this.showToast(
      result.handled
        ? `${directionLabel} · ${result.target === 'container' ? tr(this.uiLang, 'panel', 'khung') : tr(this.uiLang, 'page', 'trang')}`
        : tr(this.uiLang, 'Already at that scroll position', 'Đã ở vị trí cuộn đó'),
      result.handled ? 'success' : 'info'
    );
    this.render();
  }

  private goBack(): void {
    if (this.viewMode === 'option_picker' && this.optionPickerPending) {
      const ret = this.optionPickerPending.returnView;
      this.optionPickerPending = null;
      this.optionPickerPage = 0;
      this.viewMode = ret;
      this.focusIndex =
        ret === 'intent_workspace'
          ? this.getDefaultWorkspaceFocusIndex()
          : ret === 'group'
            ? 1
            : this.getDefaultHomeFocusIndex();
      this.showToast(tr(this.uiLang, '← Option picker canceled', '← Đã hủy chọn tùy chọn'));
      this.render();
      return;
    }
    if (this.viewMode === 'review_form_summary') {
      this.formReviewPending = null;
      this.viewMode = 'intent_workspace';
      this.focusIndex = this.getDefaultWorkspaceFocusIndex();
      this.showToast(tr(this.uiLang, '← Returned to goal steps', '← Đã quay lại các bước mục tiêu'));
      this.render();
      return;
    }
    if (this.viewMode === 'confirm_risk' || this.viewMode === 'confirm_autofill') {
      this.riskPending = null;
      this.autoFillPending = null;
      this.confirmGateOpenedAt = 0;
      this.viewMode = this.activeIntentPlan ? 'intent_workspace' : 'home';
      this.focusIndex =
        this.viewMode === 'intent_workspace'
          ? this.getDefaultWorkspaceFocusIndex()
          : this.getDefaultHomeFocusIndex();
      this.showToast(tr(this.uiLang, '← Action canceled', '← Đã hủy thao tác'));
      this.render();
      this.notifyStatusChanged();
      return;
    }
    if (this.viewMode === 'keyboard') {
      if (this.keyboard.targetNudgeId === CUSTOM_INTENT_KB_ID) {
        this.viewMode = 'intent_picker';
        this.focusIndex = 1;
      } else if (this.keyboard.targetNudgeId === WEB_SEARCH_KB_ID) {
        this.viewMode = 'home';
        this.focusIndex = this.getDefaultHomeFocusIndex();
      } else if (this.activeIntentPlan) {
        this.viewMode = 'intent_workspace';
        this.focusIndex = this.getDefaultWorkspaceFocusIndex();
      } else {
        this.viewMode = 'home';
        this.focusIndex = this.getDefaultHomeFocusIndex();
      }
      this.showToast(tr(this.uiLang, '← Keyboard closed', '← Đã đóng bàn phím'));
      this.render();
      return;
    }
    if (this.viewMode === 'power_menu') {
      this.viewMode = 'utilities';
      this.focusIndex = 1;
      this.render();
      return;
    }
    if (this.viewMode === 'utilities') {
      this.viewMode = this.returnViewFromUtilities;
      this.focusIndex =
        this.viewMode === 'intent_workspace'
          ? this.getDefaultWorkspaceFocusIndex()
          : this.getDefaultHomeFocusIndex();
      this.render();
      return;
    }
    if (this.viewMode === 'group') {
      if (this.groupRangeStart !== null) {
        this.groupRangeStart = null;
        this.groupRangeEnd = null;
        this.groupBucketMode = true;
        this.groupPage = 0;
        const { choices } = this.getActiveChoicesMeta();
        this.focusIndex = choices.length > 1 ? 1 : 0;
        this.render();
        return;
      }
      if (this.groupBucketMode) {
        this.groupBucketMode = false;
        this.groupPage = 0;
        const { choices } = this.getActiveChoicesMeta();
        this.focusIndex = choices.length > 1 ? 1 : 0;
        this.render();
        return;
      }
      this.activeGroup = null;
      this.groupPage = 0;
      this.viewMode = 'browse_groups';
      const { choices } = this.getActiveChoicesMeta();
      this.focusIndex = choices.length > 1 ? 1 : 0;
      this.render();
      return;
    }
    if (this.viewMode === 'browse_groups') {
      this.viewMode = 'home';
      this.focusIndex = this.getDefaultHomeFocusIndex();
      this.render();
      return;
    }
    if (this.viewMode === 'intent_picker') {
      if (this.activeIntentPlan || this.workspaceEntries.length > 0) {
        this.viewMode = 'intent_workspace';
        this.focusIndex = this.getDefaultWorkspaceFocusIndex();
      } else {
        this.viewMode = 'home';
        this.focusIndex = this.getDefaultHomeFocusIndex();
      }
      this.render();
      return;
    }
    if (this.viewMode === 'intent_workspace') {
      this.viewMode = 'home';
      this.focusIndex = this.getDefaultHomeFocusIndex();
      this.render();
      return;
    }

    window.history.back();
  }

  private async activateFocused(): Promise<void> {
    if (this.viewMode === 'confirm_risk' && this.riskPending) {
      if (this.focusIndex === 0) {
        this.goBack();
        return;
      }
      const confirmedItem = this.riskPending.item;
      this.riskPending = null;
      this.confirmGateOpenedAt = 0;
      this.viewMode = this.activeIntentPlan ? 'intent_workspace' : 'home';
      this.focusIndex = 0;
      await this.executeActionItem(confirmedItem, true);
      this.notifyStatusChanged();
      return;
    }

    if (this.viewMode === 'confirm_autofill' && this.autoFillPending) {
      if (this.focusIndex === 0) {
        this.goBack();
        return;
      }
      const pending = this.autoFillPending;
      this.autoFillPending = null;
      this.confirmGateOpenedAt = 0;
      this.viewMode = this.activeIntentPlan ? 'intent_workspace' : 'home';
      this.focusIndex =
        this.viewMode === 'intent_workspace'
          ? this.getDefaultWorkspaceFocusIndex()
          : this.getDefaultHomeFocusIndex();
      await this.applyAutoFillPreview(pending);
      this.notifyStatusChanged();
      return;
    }

    if (this.viewMode === 'review_form_summary' && this.formReviewPending) {
      if (this.focusIndex === 0) {
        this.goBack();
        return;
      }
      const submitItem = this.formReviewPending.submitItem;
      this.formReviewPending = null;
      if (submitItem) {
        await this.executeActionItem(submitItem, false);
      } else {
        this.showToast(
          tr(
            this.uiLang,
            '⚠️ Form submit button is no longer on the page',
            '⚠️ Nút gửi biểu mẫu không còn tồn tại trong trang'
          )
        );
        this.viewMode = 'intent_workspace';
        this.focusIndex = this.getDefaultWorkspaceFocusIndex();
        await this.refreshDOM();
      }
      return;
    }

    if (this.viewMode === 'keyboard') {
      const opts = this.keyboard.getOptions(this.uiLang);
      const chosen = opts[this.focusIndex];
      if (!chosen) return;
      const result = this.keyboard.applyOption(chosen);
      if (result === 'cancel') {
        this.goBack();
        return;
      }
      if (result === 'submit') {
        await this.commitKeyboardToDom();
        return;
      }
      if (chosen.kind === 'suggestion') {
        const updatedOpts = this.keyboard.getOptions(this.uiLang);
        const submitIdx = updatedOpts.findIndex((o) => o.kind === 'submit');
        if (submitIdx >= 0) {
          this.focusIndex = submitIdx;
          this.render();
          return;
        }
      } else if (chosen.kind === 'cluster') {
        this.focusIndex = 1;
        this.render();
        return;
      } else if (chosen.kind === 'char' || chosen.kind === 'drill_back') {
        this.focusIndex = 1;
        this.clampFocus();
        this.render();
        return;
      }
      this.clampFocus();
      this.render();
      return;
    }

    const { choices } = this.getActiveChoicesMeta();
    const chosenCard = choices[this.focusIndex];
    if (!chosenCard) return;
    await this.executeChoiceCard(chosenCard);
  }

  private async executeChoiceCard(card: OverlayChoiceCard): Promise<void> {
    const p = card.payload;
    switch (p.kind) {
      case 'back':
        this.goBack();
        return;

      case 'page_nav': {
        if (this.viewMode === 'intent_picker') this.intentPickerPage = p.targetPage;
        else if (this.viewMode === 'intent_workspace') this.workspacePage = p.targetPage;
        else if (this.viewMode === 'browse_groups') this.browseGroupsPage = p.targetPage;
        else if (this.viewMode === 'group') this.groupPage = p.targetPage;
        else if (this.viewMode === 'option_picker') this.optionPickerPage = p.targetPage;
        const { choices } = this.getActiveChoicesMeta();
        this.focusIndex = choices.length > 1 ? 1 : 0;
        this.render();
        return;
      }

      case 'open_view': {
        if (p.view === 'intent_picker') {
          this.intentPresets = buildGoalPresets(this.snapshot, this.uiLang);
          this.intentPickerPage = 0;
          this.viewMode = 'intent_picker';
          const { choices } = this.getActiveChoicesMeta();
          this.focusIndex = choices.length > 1 ? 1 : 0;
        } else if (p.view === 'intent_workspace') {
          this.workspacePage = 0;
          this.viewMode = 'intent_workspace';
          this.focusIndex = this.getDefaultWorkspaceFocusIndex();
        } else if (p.view === 'browse_groups') {
          this.browseGroupsPage = 0;
          this.viewMode = 'browse_groups';
          const { choices } = this.getActiveChoicesMeta();
          this.focusIndex = choices.length > 1 ? 1 : 0;
        } else if (p.view === 'utilities') {
          this.returnViewFromUtilities =
            this.viewMode === 'intent_workspace' ? 'intent_workspace' : 'home';
          this.viewMode = 'utilities';
          this.focusIndex = 1;
        } else if (p.view === 'power_menu') {
          this.viewMode = 'power_menu';
          this.focusIndex = 1;
        }
        this.render();
        return;
      }

      case 'open_group': {
        this.activeGroup = p.group;
        this.groupPage = 0;
        this.groupBucketMode = false;
        this.groupRangeStart = null;
        this.groupRangeEnd = null;
        this.viewMode = 'group';
        const { choices } = this.getActiveChoicesMeta();
        this.focusIndex = choices.length > 1 ? 1 : 0;
        this.render();
        return;
      }

      case 'open_bucket_index': {
        this.groupBucketMode = true;
        this.groupRangeStart = null;
        this.groupRangeEnd = null;
        this.groupPage = 0;
        const { choices } = this.getActiveChoicesMeta();
        this.focusIndex = choices.length > 1 ? 1 : 0;
        this.render();
        return;
      }

      case 'open_bucket': {
        this.groupBucketMode = false;
        this.groupRangeStart = p.start;
        this.groupRangeEnd = p.end;
        this.groupPage = 0;
        const { choices } = this.getActiveChoicesMeta();
        this.focusIndex = choices.length > 1 ? 1 : 0;
        this.render();
        return;
      }

      case 'scroll':
        this.scrollPage(p.direction);
        return;

      case 'action':
        await this.executeActionItem(p.item, false);
        return;

      case 'workspace_entry':
        await this.executeWorkspaceEntry(p.entry);
        return;

      case 'preset':
        await this.setIntentGoal(p.goalText, false);
        return;

      case 'custom_goal':
        this.keyboard.open(
          CUSTOM_INTENT_KB_ID,
          tr(this.uiLang, 'Custom goal', 'Mục tiêu tùy chỉnh'),
          this.activeGoalText || '',
          true,
          tr(this.uiLang, '🎯 Apply goal', '🎯 Áp dụng mục tiêu')
        );
        this.viewMode = 'keyboard';
        this.focusIndex = 1;
        this.render();
        return;

      case 'open_web_search':
        this.openWebSearchKeyboard();
        return;

      case 'open_settings':
        if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
          chrome.runtime.sendMessage({ type: 'REQUEST_OPEN_SETTINGS' }).catch(() => {});
          this.showToast(
            tr(
              this.uiLang,
              '⚙️ Opening Settings in Side Panel…',
              '⚙️ Đang mở Cài đặt ở Side Panel…'
            )
          );
        } else {
          this.showToast(
            tr(
              this.uiLang,
              'Settings are available in the Extension Side Panel',
              'Cài đặt khả dụng trong Extension Side Panel'
            )
          );
        }
        this.render();
        return;

      case 'voice_toggle':
        await this.requestVoiceToggle('gesture', p.voiceMode);
        return;

      case 'voice_mode_cycle':
        await this.cycleVoiceMode();
        return;

      case 'clear_intent':
        this.clearIntent();
        return;

      case 'toggle_mode':
        this.handleCommand('TOGGLE_MODE', false);
        return;

      case 'toggle_compact':
        this.setCompact(!this.compact);
        return;

      case 'calibrate':
        if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
          chrome.runtime.sendMessage({ type: 'REQUEST_CALIBRATION' }).catch(() => {});
          this.showToast(
            tr(
              this.uiLang,
              '🎯 Opening Calibration in Side Panel…',
              '🎯 Đang mở Calibration ở Side Panel…'
            )
          );
        } else {
          this.showToast(
            tr(
              this.uiLang,
              'Calibration is available with the Extension Side Panel',
              'Calibration khả dụng khi chạy kèm Extension Side Panel'
            )
          );
        }
        this.render();
        return;

      case 'sleep':
        this.viewMode = this.activeIntentPlan ? 'intent_workspace' : 'home';
        this.focusIndex =
          this.viewMode === 'intent_workspace'
            ? this.getDefaultWorkspaceFocusIndex()
            : this.getDefaultHomeFocusIndex();
        this.setSleeping(true);
        return;

      case 'hide_local':
        await this.hideLocally();
        return;

      case 'disable_global':
        await this.disableGlobally();
        return;

      case 'select_option': {
        if (!this.optionPickerPending) return;
        const item = this.allItems.find(
          (i) => i.nudgeId === this.optionPickerPending?.targetNudgeId
        );
        const returnView = this.optionPickerPending.returnView;
        this.optionPickerPending = null;
        this.optionPickerPage = 0;
        if (!item) {
          this.showToast(
            tr(this.uiLang, '⚠️ Option is no longer valid', '⚠️ Tùy chọn không còn hợp lệ')
          );
          this.viewMode = returnView;
          await this.refreshDOM();
          return;
        }
        await this.applyValidatedSelectOption(
          item,
          {
            optionIndex: p.optionIndex,
            optionValue: p.optionValue,
            optionLabel: p.optionLabel,
          },
          returnView
        );
        return;
      }
    }
  }

  private async executeWorkspaceEntry(entry: WorkspaceEntry): Promise<void> {
    if (entry.kind === 'open_intent_picker') {
      this.intentPresets = buildGoalPresets(this.snapshot, this.uiLang);
      this.intentPickerPage = 0;
      this.viewMode = 'intent_picker';
      this.focusIndex = this.intentPresets.length > 0 ? 1 : 0;
      this.render();
      return;
    }

    if (entry.kind === 'autofill_macro') {
      await this.prepareSmartAutoFillPreview();
      return;
    }

    if (entry.kind === 'clarification_choice' && entry.clarificationChoice) {
      const ch = entry.clarificationChoice;
      if (ch.confirmAction === 'cancel') {
        this.clearIntent();
        return;
      }
      if (ch.browserAction) {
        const token = this.pendingBrowserConfirmToken ?? undefined;
        this.pendingBrowserConfirmToken = null;
        const confirmed: BrowserIntentAction = {
          ...ch.browserAction,
          requiresConfirmation: false,
        };
        const ok = await this.executeBrowserIntent(confirmed, token);
        if (ok && this.activeRoutingDecision?.browserAction) {
          this.confirmGateOpenedAt = 0;
          this.activeRoutingDecision = {
            ...this.activeRoutingDecision,
            browserAction: {
              ...this.activeRoutingDecision.browserAction,
              requiresConfirmation: false,
            },
          };
        }
        this.notifyStatusChanged();
        return;
      }
      if (ch.resolvedGoal) {
        await this.setIntentGoal(ch.resolvedGoal, this.useMockAiFallback);
        return;
      }
      if (ch.targetNudgeId && ch.optionIndex !== undefined) {
        const item = this.allItems.find((i) => i.nudgeId === ch.targetNudgeId);
        if (item) {
          await this.applyValidatedSelectOption(
            item,
            {
              optionIndex: ch.optionIndex,
              optionValue: ch.optionValue,
              optionLabel: ch.optionLabel,
            },
            'intent_workspace'
          );
          return;
        }
      }
      if (ch.targetNudgeId) {
        const item = this.allItems.find((i) => i.nudgeId === ch.targetNudgeId);
        if (item) {
          await this.executeActionItem(item, false);
          return;
        }
      }
      this.showToast(
        tr(
          this.uiLang,
          '⚠️ Clarification choice no longer matches the current page',
          '⚠️ Lựa chọn làm rõ không còn khớp với trang hiện tại'
        )
      );
      await this.refreshDOM();
      return;
    }

    if (entry.kind === 'quick_chip' && entry.targetNudgeId && entry.chipValue !== undefined) {
      const item = this.allItems.find((i) => i.nudgeId === entry.targetNudgeId);
      if (!item) {
        this.showToast(
          tr(
            this.uiLang,
            '⚠️ Search field changed; refreshing page controls',
            '⚠️ Ô tìm kiếm đã thay đổi, đang cập nhật lại'
          )
        );
        await this.refreshDOM();
        return;
      }
      await this.applyTextToInput(item, entry.chipValue, true);
      return;
    }

    if (entry.kind === 'preview_action' && entry.actionItem) {
      await this.executeActionItem(entry.actionItem, false);
      return;
    }

    if (entry.kind === 'review_form_summary' && entry.step?.type === 'review_form') {
      this.openFormReviewSummary(entry.step.formId, entry.step.submitNudgeId);
      return;
    }

    if (entry.kind === 'intent_step' && entry.step) {
      const step = entry.step;
      if (step.type === 'review_form') {
        this.openFormReviewSummary(step.formId, step.submitNudgeId);
        return;
      }
      const item = this.allItems.find((i) => i.nudgeId === step.targetNudgeId);
      if (!item) {
        this.showToast(
          tr(
            this.uiLang,
            '⚠️ Target control is no longer on this page',
            '⚠️ Thành phần mục tiêu không còn trên trang'
          )
        );
        await this.refreshDOM();
        return;
      }

      if (step.type === 'fill_input') {
        const reval = revalidateActionTarget(item, this.uiLang);
        if (!reval.ok) {
          this.showToast(tr(this.uiLang, `⚠️ Canceled: ${reval.reason}`, `⚠️ Đã hủy thao tác: ${reval.reason}`));
          await this.refreshDOM();
          return;
        }
        const el = reval.element;
        if (isSensitiveInput(el)) {
          this.showToast(tr(this.uiLang, '🔒 Sensitive field is protected', '🔒 Trường nhạy cảm được bảo vệ'));
          return;
        }
        const curVal =
          el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value.trim() : '';
        if (step.suggestedValue && curVal !== step.suggestedValue) {
          await this.applyTextToInput(item, step.suggestedValue, item.category === 'search');
          return;
        }
        this.lastInteractedForm = el.closest('form');
        this.dictationTargetNudgeId = item.nudgeId;
        this.dictationTargetSnapshotId = this.snapshot.snapshotId;
        this.keyboard.open(item.nudgeId, item.label, curVal, item.category === 'search');
        this.viewMode = 'keyboard';
        this.focusIndex = 1;
        this.render();
        return;
      }

      if (step.type === 'set_option') {
        const reval = revalidateActionTarget(item, this.uiLang);
        if (!reval.ok) {
          this.showToast(tr(this.uiLang, `⚠️ Canceled: ${reval.reason}`, `⚠️ Đã hủy thao tác: ${reval.reason}`));
          await this.refreshDOM();
          return;
        }
        const el = reval.element;
        if (el instanceof HTMLSelectElement) {
          if (
            step.optionIndex !== undefined &&
            step.status === 'ready' &&
            el.selectedIndex !== step.optionIndex
          ) {
            await this.applyValidatedSelectOption(
              item,
              {
                optionIndex: step.optionIndex,
                optionValue: step.optionValue,
                optionLabel: step.optionLabel,
              },
              'intent_workspace'
            );
            return;
          }
          this.openOptionPicker(item, el, 'intent_workspace');
          return;
        }
        await this.executeActionItem(item, false);
        return;
      }

      if (step.type === 'trigger_action') {
        await this.executeActionItem(item, false);
      }
    }
  }

  private openOptionPicker(
    item: AdaptiveActionItem,
    el: HTMLSelectElement,
    returnView: 'home' | 'group' | 'intent_workspace'
  ): void {
    const options = Array.from(el.options).map((opt, idx) => ({
      index: idx,
      value: opt.value,
      label: (
        opt.text ||
        opt.label ||
        opt.value ||
        tr(this.uiLang, `Option ${idx + 1}`, `Tùy chọn ${idx + 1}`)
      ).trim(),
      selected: opt.selected,
      disabled: opt.disabled,
    }));
    this.optionPickerPending = {
      targetNudgeId: item.nudgeId,
      targetLabel: item.label,
      expectedRawLabel: getElementLabel(el, this.uiLang) || item.label,
      options,
      returnView,
    };
    const enabled = options.filter((o) => !o.disabled);
    const selPos = enabled.findIndex((o) => o.selected);
    this.optionPickerPage = selPos >= 0 ? Math.floor(selPos / OVERLAY_SLICE_LIMIT) : 0;
    this.viewMode = 'option_picker';
    this.focusIndex =
      selPos >= 0 ? 1 + (selPos % OVERLAY_SLICE_LIMIT) : enabled.length > 0 ? 1 : 0;
    this.render();
  }

  private openFormReviewSummary(formId: string, submitNudgeId?: string): void {
    const fields: FormReviewFieldSummary[] = [];
    const formItems = this.allItems.filter(
      (i) =>
        (i.kind === 'input' || i.kind === 'select' || i.kind === 'checkbox' || i.kind === 'radio') &&
        (!formId || i.formId === formId)
    );
    const notFilledText = tr(this.uiLang, '(not filled)', '(chưa điền)');
    for (const item of formItems) {
      const el = findElementByNudgeId(item.nudgeId);
      if (!el || !el.isConnected) continue;
      let valuePreview = notFilledText;
      let filled = false;
      if (isSensitiveInput(el)) {
        const hasVal = el instanceof HTMLInputElement && el.value.trim().length > 0;
        valuePreview = hasVal
          ? tr(this.uiLang, '•••••• (sensitive)', '•••••• (nhạy cảm)')
          : notFilledText;
        filled = hasVal;
      } else if (el instanceof HTMLSelectElement) {
        const opt = el.options[el.selectedIndex];
        valuePreview = opt ? opt.text.trim() : tr(this.uiLang, '(none selected)', '(chưa chọn)');
        filled = Boolean(opt && opt.value !== '');
      } else if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
        valuePreview = el.checked
          ? tr(this.uiLang, 'Checked', 'Đã chọn')
          : tr(this.uiLang, 'Unchecked', 'Chưa chọn');
        filled = el.checked;
      } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
        const v = el.value.trim();
        valuePreview = v || tr(this.uiLang, '(empty)', '(trống)');
        filled = v.length > 0;
      }
      fields.push({
        label: item.label,
        valuePreview,
        filled,
        required: Boolean(item.required),
      });
    }
    const submitItem = submitNudgeId
      ? this.allItems.find((i) => i.nudgeId === submitNudgeId) ?? null
      : null;
    this.formReviewPending = {
      formId: formId || 'form',
      fields,
      submitItem,
    };
    this.viewMode = 'review_form_summary';
    this.focusIndex = 0;
    this.render();
  }

  private async applyValidatedSelectOption(
    item: AdaptiveActionItem,
    expected: { optionIndex?: number; optionValue?: string; optionLabel?: string },
    returnView: 'home' | 'group' | 'intent_workspace'
  ): Promise<void> {
    const reval = revalidateSelectOptionTarget(item, expected, this.uiLang);
    if (!reval.ok) {
      this.showToast(
        tr(this.uiLang, `⚠️ Selection canceled: ${reval.reason}`, `⚠️ Đã hủy chọn: ${reval.reason}`)
      );
      this.viewMode = returnView;
      await this.refreshDOM();
      return;
    }
    reval.element.selectedIndex = reval.resolvedIndex;
    reval.element.dispatchEvent(new Event('change', { bubbles: true }));
    await recordActionUsage(location.hostname || 'local-sandbox', item.label);
    this.actionsCompleted++;
    this.showToast(tr(this.uiLang, `✅ Selected: ${reval.resolvedLabel}`, `✅ Đã chọn: ${reval.resolvedLabel}`));
    this.viewMode = returnView;
    await this.refreshDOM();
  }

  private async applyTextToInput(
    item: AdaptiveActionItem,
    value: string,
    submitIfSearch: boolean
  ): Promise<void> {
    const reval = revalidateActionTarget(item, this.uiLang);
    if (!reval.ok) {
      this.showToast(
        tr(this.uiLang, `⚠️ Input canceled: ${reval.reason}`, `⚠️ Đã hủy nhập: ${reval.reason}`)
      );
      await this.refreshDOM();
      return;
    }
    const target = reval.element;
    if (
      isSensitiveInput(target) ||
      !(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) ||
      target.readOnly
    ) {
      this.showToast(
        tr(
          this.uiLang,
          '⚠️ Input field is protected or read-only',
          '⚠️ Ô nhập liệu được bảo vệ hoặc chỉ đọc'
        )
      );
      return;
    }
    this.lastInteractedForm = target.closest('form');
    const nativeSetter = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(target),
      'value'
    )?.set;
    if (nativeSetter) {
      nativeSetter.call(target, value);
    } else {
      target.value = value;
    }
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));

    let submittedWithSafeButton = false;
    if (submitIfSearch) {
      const submitBtn = findSafeSearchSubmitButton(target);
      if (submitBtn && !evaluateLiveRisk(submitBtn)) {
        submitBtn.click();
        submittedWithSafeButton = true;
      }
    }
    await recordActionUsage(location.hostname || 'local-sandbox', item.label);
    this.actionsCompleted++;
    this.showToast(
      submitIfSearch && !submittedWithSafeButton
        ? tr(
            this.uiLang,
            `✅ Entered "${value}" (not auto-submitted — no safe search button found)`,
            `✅ Đã nhập "${value}" (chưa tự gửi vì không thấy nút tìm kiếm an toàn)`
          )
        : tr(this.uiLang, `✅ Applied: "${value}"`, `✅ Đã áp dụng: "${value}"`)
    );
    window.setTimeout(() => void this.refreshDOM(), 200);
  }

  private async executeActionItem(item: AdaptiveActionItem, bypassRisk: boolean): Promise<void> {
    if (item.kind === 'macro' && item.nudgeId === 'macro-autofill') {
      await this.prepareSmartAutoFillPreview();
      return;
    }

    if (item.kind === 'system') {
      if (item.nudgeId === 'sys-toggle-mode') {
        this.handleCommand('TOGGLE_MODE', false);
      } else if (item.nudgeId === 'sys-toggle-compact') {
        this.setCompact(!this.compact);
      } else if (item.nudgeId === 'sys-calibrate') {
        if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
          chrome.runtime.sendMessage({ type: 'REQUEST_CALIBRATION' }).catch(() => {});
          this.showToast(
            tr(
              this.uiLang,
              '🎯 Starting Calibration in Side Panel…',
              '🎯 Đang chạy Calibration ở Side Panel…'
            )
          );
        } else {
          this.showToast(
            tr(
              this.uiLang,
              'Calibration is available with the Extension Side Panel',
              'Calibration khả dụng khi chạy kèm Extension Side Panel'
            )
          );
        }
      } else if (item.nudgeId === 'sys-sleep') {
        this.setSleeping(true);
      } else if (item.nudgeId === 'sys-exit') {
        await this.hideLocally();
        return;
      }
      this.viewMode = 'home';
      this.focusIndex = this.getDefaultHomeFocusIndex();
      this.render();
      return;
    }

    const reval = revalidateActionTarget(item, this.uiLang);
    if (!reval.ok) {
      this.showToast(
        tr(this.uiLang, `⚠️ Action canceled: ${reval.reason}`, `⚠️ Đã hủy thao tác: ${reval.reason}`)
      );
      this.viewMode = this.activeIntentPlan ? 'intent_workspace' : 'home';
      this.focusIndex =
        this.viewMode === 'intent_workspace'
          ? this.getDefaultWorkspaceFocusIndex()
          : this.getDefaultHomeFocusIndex();
      await this.refreshDOM();
      return;
    }
    const el = reval.element;

    const liveRisky = item.isRisky || evaluateLiveRisk(el);
    if (liveRisky && !bypassRisk) {
      const liveLabel = getElementLabel(el, this.uiLang) || item.label;
      this.riskPending = createRiskConfirmation({
        ...item,
        label: liveLabel,
        isRisky: true,
      });
      this.confirmGateOpenedAt = Date.now();
      this.viewMode = 'confirm_risk';
      this.focusIndex = 0;
      this.render();
      this.notifyStatusChanged();
      return;
    }

    if (item.kind === 'input') {
      if (isSensitiveInput(el)) {
        this.showToast(
          tr(
            this.uiLang,
            '🔒 Sensitive field is protected from predictive keyboard',
            '🔒 Trường nhạy cảm được bảo vệ khỏi bàn phím dự đoán'
          )
        );
        return;
      }
      this.lastInteractedForm = el.closest('form');
      this.dictationTargetNudgeId = item.nudgeId;
      this.dictationTargetSnapshotId = this.snapshot.snapshotId;
      const currentVal = (el as HTMLInputElement | HTMLTextAreaElement).value || '';
      this.keyboard.open(item.nudgeId, item.label, currentVal, item.category === 'search');
      this.viewMode = 'keyboard';
      this.focusIndex = 1;
      this.render();
      return;
    }

    if (item.kind === 'select' && el instanceof HTMLSelectElement) {
      if (el.options.length === 0) return;
      const returnView =
        this.viewMode === 'group' || this.viewMode === 'intent_workspace' ? this.viewMode : 'home';
      this.openOptionPicker(item, el, returnView);
      return;
    }

    await recordActionUsage(location.hostname || 'local-sandbox', item.label);
    this.actionsCompleted++;

    el.scrollIntoView({ behavior: getScrollBehavior(), block: 'center' });
    el.focus();
    el.click();

    this.showToast(tr(this.uiLang, `✅ Executed: ${item.label}`, `✅ Đã thực hiện: ${item.label}`));
    this.viewMode = this.activeIntentPlan ? 'intent_workspace' : 'home';
    this.focusIndex =
      this.viewMode === 'intent_workspace'
        ? this.getDefaultWorkspaceFocusIndex()
        : this.getDefaultHomeFocusIndex();
    window.setTimeout(() => void this.refreshDOM(), 300);
  }

  private openWebSearchKeyboard(): void {
    this.keyboard.open(
      WEB_SEARCH_KB_ID,
      tr(this.uiLang, 'Search the web', 'Tìm kiếm trên web'),
      '',
      true,
      tr(this.uiLang, '🔎 Search web', '🔎 Tìm trên mạng')
    );
    this.viewMode = 'keyboard';
    this.focusIndex = 1;
    this.render();
  }

  private async commitKeyboardToDom(): Promise<void> {
    const val = this.keyboard.text.trim();
    if (this.keyboard.targetNudgeId === CUSTOM_INTENT_KB_ID) {
      if (!val) {
        this.showToast(
          tr(
            this.uiLang,
            '⚠️ Enter or select a goal before applying',
            '⚠️ Hãy nhập hoặc chọn mục tiêu trước khi áp dụng'
          )
        );
        this.viewMode = 'intent_picker';
        this.focusIndex = 0;
        this.render();
        return;
      }
      await this.setIntentGoal(val, this.useMockAiFallback);
      return;
    }

    if (this.keyboard.targetNudgeId === WEB_SEARCH_KB_ID) {
      if (!val) {
        this.showToast(
          tr(
            this.uiLang,
            '⚠️ Enter a search query before searching',
            '⚠️ Hãy nhập từ khóa trước khi tìm kiếm'
          )
        );
        this.render();
        return;
      }
      await this.setIntentGoal(
        this.uiLang === 'vi' ? `tìm trên mạng ${val}` : `web search for ${val}`,
        this.useMockAiFallback
      );
      return;
    }

    const target = findElementByNudgeId(this.keyboard.targetNudgeId);
    if (
      target &&
      target.isConnected &&
      isElementVisible(target) &&
      !isElementDisabled(target) &&
      !isSensitiveInput(target) &&
      (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) &&
      !target.readOnly
    ) {
      const nativeSetter = Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(target),
        'value'
      )?.set;
      if (nativeSetter) {
        nativeSetter.call(target, val);
      } else {
        target.value = val;
      }
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.dispatchEvent(new Event('change', { bubbles: true }));

      let submittedWithSafeButton = false;
      if (this.keyboard.isSearchBox) {
        const submitBtn = findSafeSearchSubmitButton(target);
        if (submitBtn && !evaluateLiveRisk(submitBtn)) {
          submitBtn.click();
          submittedWithSafeButton = true;
        }
      }
      this.actionsCompleted++;
      this.showToast(
        this.keyboard.isSearchBox && !submittedWithSafeButton
          ? tr(
              this.uiLang,
              `✅ Entered "${val}" (not auto-submitted — no safe search button found)`,
              `✅ Đã nhập "${val}" (chưa tự gửi vì không thấy nút tìm kiếm an toàn)`
            )
          : tr(this.uiLang, `✅ Entered: "${val}"`, `✅ Đã nhập: "${val}"`)
      );
    } else {
      this.showToast(
        tr(
          this.uiLang,
          '⚠️ Input field changed or is locked',
          '⚠️ Ô nhập liệu đã thay đổi hoặc bị khóa'
        )
      );
    }
    this.viewMode = this.activeIntentPlan ? 'intent_workspace' : 'home';
    this.focusIndex =
      this.viewMode === 'intent_workspace'
        ? this.getDefaultWorkspaceFocusIndex()
        : this.getDefaultHomeFocusIndex();
    window.setTimeout(() => void this.refreshDOM(), 250);
  }

  private async prepareSmartAutoFillPreview(): Promise<void> {
    const profile = await loadAutoFillProfile();

    const allInputs = Array.from(
      document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')
    ).filter(
      (el) =>
        !el.closest('#nudge-companion-host') &&
        !el.closest('#sandbox-sim-bar') &&
        isElementVisible(el) &&
        !isElementDisabled(el) &&
        !el.readOnly &&
        !isSensitiveInput(el)
    );

    const formBuckets = new Map<
      HTMLFormElement | null,
      Array<HTMLInputElement | HTMLTextAreaElement>
    >();
    for (const el of allInputs) {
      const form = el.closest('form');
      const list = formBuckets.get(form) ?? [];
      list.push(el);
      formBuckets.set(form, list);
    }

    const goalFormId =
      this.activeIntentPlan?.steps.find((s) => s.type === 'review_form')?.formId ?? null;
    const goalTargetNudgeIds = new Set(
      (this.activeIntentPlan?.steps ?? [])
        .map((s) => ('targetNudgeId' in s ? s.targetNudgeId : undefined))
        .filter((id): id is string => Boolean(id))
    );
    const goalTargetForm =
      goalFormId || goalTargetNudgeIds.size > 0
        ? Array.from(formBuckets.keys()).find((form) => {
            if (!form) return false;
            const bucket = formBuckets.get(form) ?? [];
            const formNodeId = form.getAttribute('data-nudge-form-id') || form.id;
            if (goalFormId && (formNodeId === goalFormId || form.id === goalFormId)) {
              return true;
            }
            return bucket.some((el) => {
              const nid = el.getAttribute('data-nudge-id');
              return Boolean(nid && goalTargetNudgeIds.has(nid));
            });
          }) ?? null
        : null;

    const focusedForm =
      document.activeElement instanceof HTMLElement ? document.activeElement.closest('form') : null;
    const activeForm =
      goalTargetForm ??
      focusedForm ??
      (this.lastInteractedForm?.isConnected ? this.lastInteractedForm : null);

    let bestFields: AutoFillPreviewField[] = [];
    let bestSkipped = 0;
    let bestTotalScore = -1;

    for (const [form, bucket] of formBuckets.entries()) {
      const fields: AutoFillPreviewField[] = [];
      let skippedExisting = 0;

      for (const el of bucket) {
        const classified = classifyAutoFillField(el, profile, this.uiLang);
        if (!classified) continue;

        if (el.value.trim().length > 0) {
          skippedExisting++;
          continue;
        }

        const nudgeId = getOrAssignStableNudgeId(el);
        const label = getElementLabel(el, this.uiLang) || classified.fieldLabel;
        fields.push({
          nudgeId,
          fieldLabel: label,
          fieldType: classified.fieldType,
          maskedPreview: classified.maskedPreview,
          value: classified.value,
        });
      }

      const bucketScore =
        fields.length * 10 +
        (form && activeForm === form ? 1000 : 0) +
        (form !== null ? 2 : 0);

      if (fields.length > 0 && bucketScore > bestTotalScore) {
        bestTotalScore = bucketScore;
        bestFields = fields;
        bestSkipped = skippedExisting;
      } else if (bestFields.length === 0 && skippedExisting > bestSkipped) {
        bestSkipped = skippedExisting;
      }
    }

    if (bestFields.length === 0) {
      const hasSavedProfile =
        Boolean(profile.fullName.trim()) ||
        Boolean(profile.phone.trim()) ||
        Boolean(profile.email.trim()) ||
        Boolean(profile.address.trim());
      this.showToast(
        !hasSavedProfile
          ? tr(
              this.uiLang,
              'ℹ️ No saved Auto-Fill profile yet — enter your details in the Side Panel.',
              'ℹ️ Chưa có hồ sơ Auto-Fill đã lưu — hãy nhập thông tin của bạn trong Side Panel.'
            )
          : bestSkipped > 0
            ? tr(
                this.uiLang,
                `🔒 Preserved ${bestSkipped} pre-filled field(s) (no overwrite)`,
                `🔒 Đã giữ nguyên ${bestSkipped} ô có sẵn dữ liệu (không ghi đè)`
              )
            : tr(
                this.uiLang,
                'No suitable empty fields found to fill',
                'Không có ô thông tin trống phù hợp để điền'
              )
      );
      this.viewMode = 'home';
      this.focusIndex = this.getDefaultHomeFocusIndex();
      this.render();
      return;
    }

    this.autoFillPending = {
      fields: bestFields,
      skippedExistingCount: bestSkipped,
    };
    this.confirmGateOpenedAt = Date.now();
    this.viewMode = 'confirm_autofill';
    this.focusIndex = 0;
    this.render();
    this.notifyStatusChanged();
  }

  private async applyAutoFillPreview(pending: PendingAutoFillPreview): Promise<void> {
    let filledCount = 0;
    for (const f of pending.fields) {
      const el = findElementByNudgeId(f.nudgeId);
      if (
        !el ||
        !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) ||
        !el.isConnected ||
        !isElementVisible(el) ||
        isElementDisabled(el) ||
        el.readOnly ||
        isSensitiveInput(el) ||
        el.value.trim().length > 0
      ) {
        continue;
      }

      const nativeSetter = Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(el),
        'value'
      )?.set;
      if (nativeSetter) {
        nativeSetter.call(el, f.value);
      } else {
        el.value = f.value;
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      filledCount++;
    }

    if (filledCount > 0) {
      this.actionsCompleted++;
      this.showToast(
        tr(
          this.uiLang,
          `⚡ Safely filled ${filledCount} field(s)!`,
          `⚡ Đã điền an toàn ${filledCount} trường thông tin!`
        )
      );
    } else {
      this.showToast(
        tr(
          this.uiLang,
          '⚠️ No fields filled (changed or already populated)',
          '⚠️ Không có trường nào được điền (đã thay đổi hoặc có sẵn dữ liệu)'
        )
      );
    }
    await this.refreshDOM();
  }

  private showToast(msg: string, tone?: ToastTone): void {
    this.toastMessage = msg;
    this.toastTone = inferToastTone(msg, tone);
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastMessage = '';
      this.toastTone = 'info';
      this.render();
    }, 2600);
  }

  private hasValidDictationTarget(): boolean {
    if (!this.dictationTargetNudgeId) return false;
    const el = findElementByNudgeId(this.dictationTargetNudgeId);
    return Boolean(
      el &&
        el.isConnected &&
        (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) &&
        isElementVisible(el) &&
        !isElementDisabled(el) &&
        !el.readOnly &&
        !isSensitiveInput(el)
    );
  }

  private refreshDictationTargetValidity(): void {
    if (!this.dictationTargetNudgeId) {
      this.dictationTargetSnapshotId = null;
      return;
    }
    const el = findElementByNudgeId(this.dictationTargetNudgeId);
    if (
      !el ||
      !el.isConnected ||
      !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) ||
      !isElementVisible(el) ||
      isElementDisabled(el) ||
      el.readOnly ||
      isSensitiveInput(el)
    ) {
      this.dictationTargetNudgeId = null;
      this.dictationTargetSnapshotId = null;
      return;
    }
    const stillInSnapshot = this.snapshot.actions.some(
      (s) => s.nudgeId === this.dictationTargetNudgeId
    );
    if (stillInSnapshot) {
      this.dictationTargetSnapshotId = this.snapshot.snapshotId;
    } else {
      this.dictationTargetNudgeId = null;
      this.dictationTargetSnapshotId = null;
    }
  }

  private async dictateIntoSelectedField(text: string): Promise<boolean> {
    const targetId = this.dictationTargetNudgeId;
    if (!targetId) {
      this.showToast(
        tr(
          this.uiLang,
          '⚠️ Select a valid text field before dictating',
          '⚠️ Hãy chọn một ô nhập liệu hợp lệ trước khi đọc chữ'
        )
      );
      return false;
    }
    const target = findElementByNudgeId(targetId);
    if (
      !target ||
      !target.isConnected ||
      !(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) ||
      !isElementVisible(target) ||
      isElementDisabled(target) ||
      target.readOnly ||
      isSensitiveInput(target)
    ) {
      this.dictationTargetNudgeId = null;
      this.dictationTargetSnapshotId = null;
      this.showToast(
        tr(
          this.uiLang,
          '🔒 Input field is no longer valid or is protected',
          '🔒 Ô nhập liệu không còn hợp lệ hoặc được bảo vệ'
        )
      );
      return false;
    }

    const current = target.value ?? '';
    const nextValue =
      current.trim().length === 0
        ? text
        : /\s$/.test(current)
          ? `${current}${text}`
          : `${current} ${text}`;

    const nativeSetter = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(target),
      'value'
    )?.set;
    if (nativeSetter) {
      nativeSetter.call(target, nextValue);
    } else {
      target.value = nextValue;
    }
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));

    if (this.viewMode === 'keyboard' && this.keyboard.targetNudgeId === targetId) {
      this.keyboard.text = nextValue;
    }
    this.actionsCompleted++;
    const label = getElementLabel(target, this.uiLang) || tr(this.uiLang, 'input field', 'ô nhập');
    this.showToast(
      tr(this.uiLang, `🎙️ Dictated into "${label}"`, `🎙️ Đã đọc chữ vào "${label}"`)
    );
    this.render();
    return true;
  }

  private buildVoiceExecutionContext(): VoiceExecutionContext {
    const status = this.getEffectiveVoiceStatus();
    const targetEl = this.dictationTargetNudgeId
      ? findElementByNudgeId(this.dictationTargetNudgeId)
      : null;
    const targetValid =
      Boolean(targetEl) &&
      Boolean(targetEl?.isConnected) &&
      (targetEl instanceof HTMLInputElement || targetEl instanceof HTMLTextAreaElement) &&
      isElementVisible(targetEl) &&
      !isElementDisabled(targetEl);
    const targetSensitive = targetEl ? isSensitiveInput(targetEl) : false;
    const targetReadOnly =
      targetEl instanceof HTMLInputElement || targetEl instanceof HTMLTextAreaElement
        ? targetEl.readOnly
        : true;

    return {
      enabled: this.enabled,
      sleeping: this.sleeping,
      tabScopeId: this.tabScopeId,
      currentUrl: location.href,
      uiLang: this.uiLang,
      activeSessionId: status.sessionId,
      activeVoiceMode: status.mode,
      viewMode: this.viewMode,
      focusIndex: this.focusIndex,
      confirmGateOpenedAt: this.confirmGateOpenedAt,
      hasSelectedDictationTarget: Boolean(this.dictationTargetNudgeId),
      selectedDictationTargetConnected: targetValid,
      selectedDictationTargetSensitive: targetSensitive,
      selectedDictationTargetReadOnly: targetReadOnly,
      selectedDictationTargetNudgeId: this.dictationTargetNudgeId,
      selectedDictationTargetSnapshotId: this.dictationTargetSnapshotId ?? undefined,
      currentSnapshotId: this.snapshot.snapshotId,
      hasPendingExternalConfirmation: Boolean(
        this.activeRoutingDecision?.browserAction?.requiresConfirmation &&
          !this.activeRoutingDecision.browserAction.isProposalOnly
      ),
      hasPendingGoalProposal: Boolean(
        this.activeRoutingDecision?.browserAction?.requiresConfirmation &&
          this.activeRoutingDecision.browserAction.isProposalOnly
      ),
    };
  }

  public async handleVoiceTranscriptEnvelope(
    envelope: VoiceTranscriptEnvelope
  ): Promise<VoiceProcessOutcome> {
    const receivedAt = Date.now();
    const outcome = await this.voiceCoordinator.processEnvelope(
      envelope,
      this.buildVoiceExecutionContext(),
      receivedAt
    );
    if (typeof console !== 'undefined' && typeof console.debug === 'function') {
      console.debug('[Nudge][VoiceTiming]', {
        utteranceId: envelope.utteranceId,
        mode: outcome.mode,
        accepted: outcome.accepted,
        reason: outcome.reason,
        timing: outcome.timing,
      });
    }
    return outcome;
  }

  public async handleManualVoiceRepair(
    action: VoiceManualRepairAction
  ): Promise<VoiceProcessOutcome> {
    return this.voiceCoordinator.handleManualRepairAction(action, this.buildVoiceExecutionContext());
  }

  public async setVoiceMode(
    mode: VoiceMode,
    options: { silent?: boolean; notifyExtension?: boolean } = {}
  ): Promise<void> {
    this.voiceSettings = { ...this.voiceSettings, mode };
    await saveVoiceSettings(this.voiceSettings);
    this.standaloneVoiceController?.setMode(mode);
    if (this.remoteVoiceStatus) {
      this.remoteVoiceStatus = { ...this.remoteVoiceStatus, mode };
    }
    if (
      options.notifyExtension !== false &&
      typeof chrome !== 'undefined' &&
      chrome.runtime?.id &&
      chrome.runtime?.sendMessage
    ) {
      chrome.runtime
        .sendMessage({
          type: 'REQUEST_VOICE_MODE',
          voiceMode: mode,
          voiceLanguage: this.voiceSettings.language,
        })
        .catch(() => {});
    }
    if (!options.silent) {
      this.showToast(
        mode === 'intent'
          ? tr(
              this.uiLang,
              '🎯 Voice: Goal mode — speak what you want to do',
              '🎯 Giọng nói: Chế độ Mục tiêu — nói việc bạn muốn làm'
            )
          : mode === 'command'
            ? tr(
                this.uiLang,
                '🗣️ Voice: Command mode — speak navigation commands',
                '🗣️ Giọng nói: Chế độ Lệnh — nói lệnh điều khiển'
              )
            : tr(
                this.uiLang,
                '✍️ Voice: Dictation mode — speak into the selected text field',
                '✍️ Giọng nói: Chế độ Đọc chữ — đọc nội dung vào ô đang chọn'
              ),
        'info'
      );
      this.render();
    }
  }

  public async cycleVoiceMode(): Promise<void> {
    const order: VoiceMode[] = ['intent', 'command', 'dictation'];
    const cur = this.getEffectiveVoiceStatus().mode;
    const next = order[(order.indexOf(cur) + 1) % order.length];
    await this.setVoiceMode(next);
  }

  private describeVoiceStartPurpose(mode: VoiceMode): string {
    if (mode === 'intent') {
      return tr(
        this.uiLang,
        '🎤 Listening for a Goal — speak what you want to do',
        '🎤 Đang nghe Mục tiêu — hãy nói việc bạn muốn làm'
      );
    }
    if (mode === 'command') {
      return tr(
        this.uiLang,
        '🗣️ Listening for Commands — say "down", "select", or "back"',
        '🗣️ Đang nghe Lệnh — nói "xuống", "chọn" hoặc "quay lại"'
      );
    }
    return tr(
      this.uiLang,
      '✍️ Listening for Dictation — speak text for the selected field',
      '✍️ Đang nghe Đọc chữ — đọc văn bản vào ô đang chọn'
    );
  }

  public async requestVoiceToggle(
    _source: 'gesture' | 'voice' | 'ui',
    requestedVoiceMode?: VoiceMode
  ): Promise<void> {
    const cur = this.getEffectiveVoiceStatus();
    const isRunning = cur.state === 'listening' || cur.state === 'processing';
    const wantEnable =
      requestedVoiceMode && isRunning && cur.mode !== requestedVoiceMode ? true : !isRunning;

    let effectiveMode = this.voiceSettings.mode;
    const isExtRuntime =
      typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id) && Boolean(chrome.runtime?.sendMessage);
    if (wantEnable && requestedVoiceMode) {
      effectiveMode = requestedVoiceMode;
      if (requestedVoiceMode === 'intent') {
        this.resetActiveFormScoping({ clearFocusedHostInput: true });
      }
      await this.setVoiceMode(requestedVoiceMode, {
        silent: true,
        notifyExtension: !isExtRuntime,
      });
    }

    if (isExtRuntime) {
      chrome.runtime
        .sendMessage({
          type: 'REQUEST_VOICE_TOGGLE',
          enabled: wantEnable,
          voiceMode: effectiveMode,
          voiceLanguage: this.voiceSettings.language,
        })
        .catch(() => {});
      this.showToast(
        wantEnable
          ? effectiveMode === 'intent'
            ? tr(
                this.uiLang,
                '🎤 Opening Goal mode (Mic) in Side Panel…',
                '🎤 Đang bật chế độ Mục tiêu (Micro) ở Side Panel…'
              )
            : tr(
                this.uiLang,
                '🎤 Requesting Microphone from Side Panel…',
                '🎤 Đang yêu cầu bật Micro từ Side Panel…'
              )
          : tr(this.uiLang, '⏹️ Turning off Microphone…', '⏹️ Đang tắt Micro…'),
        'info'
      );
      this.render();
      return;
    }

    const ctrl = this.ensureStandaloneVoiceController();
    if (!wantEnable) {
      ctrl.stop(tr(this.uiLang, 'Microphone turned off', 'Đã tắt Micro'));
      this.showToast(tr(this.uiLang, '⏹️ Microphone off', '⏹️ Đã tắt Micro'), 'info');
      this.render();
      return;
    }

    if (!ctrl.isSupported()) {
      this.showToast(
        tr(
          this.uiLang,
          '⚠️ Browser does not support Web Speech API (Gestures remain active)',
          '⚠️ Trình duyệt không hỗ trợ Web Speech API (Cử chỉ vẫn hoạt động)'
        ),
        'warning'
      );
      this.render();
      return;
    }

    if (!this.voiceSettings.micPermissionGranted) {
      try {
        const stream = await navigator.mediaDevices?.getUserMedia?.({ audio: true, video: false });
        stream?.getTracks().forEach((t) => t.stop());
        this.voiceSettings = { ...this.voiceSettings, micPermissionGranted: true };
        ctrl.setPermissionGranted(true);
        await saveVoiceSettings(this.voiceSettings);
      } catch {
        this.voiceSettings = { ...this.voiceSettings, micPermissionGranted: false };
        await saveVoiceSettings(this.voiceSettings);
        this.showToast(
          tr(
            this.uiLang,
            '⚠️ Microphone permission denied (Gestures remain active)',
            '⚠️ Quyền Micro bị từ chối (Cử chỉ vẫn hoạt động)'
          ),
          'warning'
        );
        this.render();
        return;
      }
    }

    ctrl.setMode(effectiveMode);
    if (requestedVoiceMode && isRunning && cur.mode !== requestedVoiceMode) {
      this.showToast(this.describeVoiceStartPurpose(effectiveMode), 'info');
      this.render();
      return;
    }

    const started = ctrl.start();
    if (!started.ok) {
      this.showToast(
        started.error || tr(this.uiLang, '⚠️ Could not enable Microphone', '⚠️ Không thể bật Micro'),
        'warning'
      );
    } else {
      this.showToast(this.describeVoiceStartPurpose(effectiveMode), 'info');
    }
    this.render();
  }

  private ensureStandaloneVoiceController(): WebSpeechVoiceController {
    if (!this.standaloneVoiceController) {
      this.standaloneVoiceController = new WebSpeechVoiceController({
        onStatusChange: () => {
          this.render();
        },
        onFinalTranscript: async (envelope) => {
          await this.handleVoiceTranscriptEnvelope(envelope);
        },
        resolveTargetContext: () => ({
          tabScopeId: this.tabScopeId,
          url: location.href,
          dictationTargetNudgeId: this.dictationTargetNudgeId,
          dictationTargetSnapshotId: this.dictationTargetSnapshotId,
        }),
      });
      this.standaloneVoiceController.setMode(this.voiceSettings.mode);
      this.standaloneVoiceController.setLanguage(this.voiceSettings.language);
      this.standaloneVoiceController.setPermissionGranted(this.voiceSettings.micPermissionGranted);
    }
    return this.standaloneVoiceController;
  }

  private stopVoiceListeningSafe(notifyExtension = false): void {
    this.voiceCoordinator.resetDedup();
    this.standaloneVoiceController?.stop();
    if (
      this.remoteVoiceStatus &&
      (this.remoteVoiceStatus.state === 'listening' ||
        this.remoteVoiceStatus.state === 'processing')
    ) {
      this.remoteVoiceStatus = {
        ...this.remoteVoiceStatus,
        state: 'stopped',
        interimText: '',
        speechActive: false,
      };
    }
    if (
      notifyExtension &&
      typeof chrome !== 'undefined' &&
      chrome.runtime?.id &&
      chrome.runtime?.sendMessage
    ) {
      chrome.runtime.sendMessage({ type: 'REQUEST_VOICE_TOGGLE', enabled: false }).catch(() => {});
    }
  }

  private updateDomHighlight(choices: OverlayChoiceCard[]): void {
    if (!this.enabled || this.sleeping) {
      this.ui.clearTargetHighlight();
      return;
    }

    let focusedNudgeId: string | undefined;
    if (this.viewMode === 'option_picker' && this.optionPickerPending) {
      focusedNudgeId = this.optionPickerPending.targetNudgeId;
    } else if (
      this.viewMode === 'review_form_summary' &&
      this.formReviewPending?.submitItem &&
      this.focusIndex === 1
    ) {
      focusedNudgeId = this.formReviewPending.submitItem.nudgeId;
    } else if (this.viewMode === 'confirm_risk' && this.focusIndex === 1) {
      focusedNudgeId = this.riskPending?.item.nudgeId;
    } else if (
      this.viewMode !== 'keyboard' &&
      this.viewMode !== 'confirm_autofill'
    ) {
      focusedNudgeId = choices[this.focusIndex]?.targetNudgeId;
    }

    if (focusedNudgeId) {
      this.ui.highlightTarget(findElementByNudgeId(focusedNudgeId));
    } else {
      this.ui.clearTargetHighlight();
    }
  }

  private render(): void {
    const meta = this.getActiveChoicesMeta();
    this.clampFocus();
    this.updateDomHighlight(meta.choices);
    this.ui.render({
      enabled: this.enabled,
      compact: this.compact,
      sleeping: this.sleeping,
      uiLang: this.uiLang,
      viewMode: this.viewMode,
      viewHeading: meta.heading,
      viewSubtitle: meta.subtitle,
      pageIntent: this.model.pageIntent,
      controlMode: this.controlMode,
      scanProgress: this.scanProgress,
      focusIndex: this.focusIndex,
      activeChoices: meta.choices,
      keyboard: this.keyboard,
      keyboardOptions: this.viewMode === 'keyboard' ? this.keyboard.getOptions(this.uiLang) : [],
      riskPending: this.riskPending,
      autoFillPending: this.autoFillPending,
      activeIntentPlan: this.activeIntentPlan,
      activeRoutingDecision: this.activeRoutingDecision,
      aiStatus:
        this.activeAiStatus ??
        this.activeRoutingDecision?.aiStatus ??
        this.activeIntentPlan?.aiStatus ??
        null,
      crossNavRegrounded: this.crossNavRegrounded,
      optionPickerPending: this.optionPickerPending,
      formReviewPending: this.formReviewPending,
      voiceStatus: this.getEffectiveVoiceStatus(),
      gestureFeedback: this.gestureFeedback,
      lastVoiceInterpretation: this.lastVoiceInterpretation,
      metrics: computeImpactMetrics(
        this.model.metricsBase,
        this.motionsUsed,
        this.actionsCompleted
      ),
      toastMessage: this.toastMessage,
      toastTone: this.toastTone,
    });
  }
}

function getOrCreateSingletonController(): AdaptiveCompanionController {
  const g = globalThis as Record<symbol, AdaptiveCompanionController | undefined>;
  const existing = g[SINGLETON_SYMBOL];
  if (existing && existing.isRuntimeAlive()) {
    void existing.syncFromRuntime();
    return existing;
  }
  if (existing) {
    existing.dispose();
  }
  const fresh = new AdaptiveCompanionController();
  g[SINGLETON_SYMBOL] = fresh;
  return fresh;
}

const controller = getOrCreateSingletonController();

export function getSandboxCompanionBridge(): AdaptiveCompanionController | undefined {
  if (typeof document === 'undefined' || typeof location === 'undefined') return undefined;
  const hasSimBar = Boolean(document.getElementById('sandbox-sim-bar'));
  const isSandboxPath = location.pathname.endsWith('/sandbox.html');
  if (!hasSimBar || !isSandboxPath) return undefined;
  return controller;
}

if (typeof __NUDGE_DEV__ !== 'undefined' && __NUDGE_DEV__ === true) {
  (window as unknown as { __nudgeCompanion?: AdaptiveCompanionController }).__nudgeCompanion =
    controller;
}
