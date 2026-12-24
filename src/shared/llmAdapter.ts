import { t, type UiLanguage } from './i18n';
import type {
  DomSnapshot,
  IntentClarification,
  IntentPlan,
  LlmIntentAdapter,
  LlmIntentAdapterRequest,
  LlmResolutionStatus,
  LlmSemanticResolution,
  LlmUnavailableReason,
  RedactedDomCatalog,
  SemanticIntentAnalysis,
} from './intentTypes';
import {
  analyzeInformationSeekingGoal,
  buildGoalPresets,
  buildNormalizedWordSet,
  compileDeterministicIntent,
  compileSemanticIntentPlan,
  extractGoalContentTokens,
  isSensitivePageForLlm,
  normalizeIntentText,
  redactDomSnapshotForLLM,
  sanitizeOriginForLlm,
  sanitizePathnameForLlm,
  scrubOutboundPii,
  tokenMatchesWords,
  validateIntentPlan,
} from './intentCompiler';
import {
  DEFAULT_CLIENT_LLM_TIMEOUT_MS,
  DEFAULT_WORKER_PROXY_OVERHEAD_MS,
  MAX_LLM_TIMEOUT_MS,
  MIN_LLM_TIMEOUT_MS,
  composeAbortSignal,
  createAbortError,
  createTimeoutError,
  extractRetryHintFromBodyMs,
  extractUpstreamRateLimitSnapshot,
  isAbortError,
  isTimeoutError,
  parseRetryAfterMs,
} from './rateLimit';

export interface LlmBackendPolicy {
  /** Must remain false until provider, privacy boundaries, and cost controls are approved */
  liveCallsEnabled: boolean;
  /** Explicit user opt-in required before any outbound catalog transmission (defaults to false) */
  userConsentGranted?: boolean;
  /** Optional Nudge-controlled HTTPS backend proxy endpoint (NEVER holds provider API keys in extension) */
  backendProxyUrl?: string;
  privacyMode: 'redacted_catalog_only';
  maxCatalogActions: number;
  maxOutputTokens: number;
  requestTimeoutMs: number;
  minIntervalMs: number;
  dailyRequestCap: number;
}

export const DEFAULT_LLM_BACKEND_POLICY: LlmBackendPolicy = {
  liveCallsEnabled: false,
  userConsentGranted: false,
  backendProxyUrl: undefined,
  privacyMode: 'redacted_catalog_only',
  maxCatalogActions: 40,
  maxOutputTokens: 450,
  requestTimeoutMs: DEFAULT_CLIENT_LLM_TIMEOUT_MS,
  minIntervalMs: 1500,
  dailyRequestCap: 80,
};

export interface LlmRankedDomAction {
  nudgeId: string;
  score: number;
  reason: string;
}

export interface SecureBackendRequestEnvelope {
  schemaVersion: '1.0';
  requestId: string;
  rawGoal: string;
  catalog: RedactedDomCatalog;
  constraints: {
    privacyMode: 'redacted_catalog_only';
    maxOutputTokens: number;
    allowInventedUrls: false;
    allowArbitrarySelectors: false;
  };
}

export interface SecureBackendResponseEnvelope {
  schemaVersion: '1.0';
  routeHint: 'page_intent' | 'browser_intent' | 'ambiguous_or_unsupported';
  rankedActions: LlmRankedDomAction[];
  proposedPlan: IntentPlan | null;
  semantic?: SemanticIntentAnalysis | null;
  /** Safe query string only; client never accepts raw external URLs from LLM output */
  proposedWebSearchQuery?: string;
  model?: string;
  usage?: {
    inputTokens: number;
    outputTokens: number;
  };
}

export interface LlmCostGuardState {
  dayKey: string;
  requestsToday: number;
  lastRequestAt: number;
  cooldownUntilMs?: number;
  inFlightRequests?: number;
}

const SECRET_KEY_PATTERN =
  /\b(gsk_[0-9A-Za-z_-]{10,}|sk-[a-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{15,}|bearer\s+[a-z0-9._-]{12,})\b/i;

const DIRECT_LLM_PROVIDER_HOSTS = new Set([
  'api.groq.com',
  'api.openai.com',
  'api.anthropic.com',
  'generativelanguage.googleapis.com',
  'openrouter.ai',
  'api.together.xyz',
  'api.fireworks.ai',
  'api.mistral.ai',
  'api.cohere.com',
]);

export function isAllowedBackendEndpointUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.username || parsed.password || parsed.hash) return false;
    if (DIRECT_LLM_PROVIDER_HOSTS.has(parsed.hostname.toLowerCase())) return false;
    if (parsed.protocol === 'https:') return true;
    if (parsed.protocol === 'http:') {
      return (
        parsed.hostname === '127.0.0.1' ||
        parsed.hostname === 'localhost' ||
        parsed.hostname === '::1' ||
        parsed.hostname === '[::1]'
      );
    }
    return false;
  } catch {
    return false;
  }
}

export function assertNoClientSideSecrets(value: unknown): boolean {
  if (typeof value !== 'string') return true;
  return !SECRET_KEY_PATTERN.test(value);
}

export function validateAndCanonicalizeBackendEndpointUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (!isAllowedBackendEndpointUrl(trimmed) || !assertNoClientSideSecrets(trimmed)) {
    return null;
  }
  try {
    return new URL(trimmed).href;
  } catch {
    return null;
  }
}

const PERSONAL_ROLES_FOR_BACKEND = new Set(['fullName', 'phone', 'email', 'address']);

export function scrubCatalogForBackend(
  catalog: RedactedDomCatalog,
  maxCatalogActions: number = DEFAULT_LLM_BACKEND_POLICY.maxCatalogActions
): RedactedDomCatalog {
  return {
    snapshotId: catalog.snapshotId,
    origin: sanitizeOriginForLlm(catalog.origin),
    pathname: sanitizePathnameForLlm(catalog.pathname),
    title: scrubOutboundPii(catalog.title).slice(0, 80),
    headings: (catalog.headings ?? [])
      .slice(0, 8)
      .map((h) => scrubOutboundPii(h).slice(0, 70))
      .filter(Boolean),
    actions: (catalog.actions ?? []).slice(0, maxCatalogActions).map((a) => {
      const isPersonal = a.fieldRole !== undefined && PERSONAL_ROLES_FOR_BACKEND.has(a.fieldRole);
      return {
        nudgeId: a.nudgeId,
        kind: a.kind,
        label: isPersonal ? `[${a.fieldRole}]` : scrubOutboundPii(a.label).slice(0, 60),
        category: a.category,
        formId: a.formId,
        fieldRole: a.fieldRole,
        required: a.required,
        filled: a.filled,
        checked: a.checked,
        isRisky: a.isRisky,
        options:
          a.kind === 'select' && !isPersonal && a.options
            ? a.options.slice(0, 12).map((o) => ({
                index: o.index,
                label: scrubOutboundPii(o.label).slice(0, 45),
                selected: o.selected,
              }))
            : undefined,
      };
    }),
  };
}

export function evaluateOutboundPrivacyGate(
  catalog: RedactedDomCatalog,
  policy: LlmBackendPolicy = DEFAULT_LLM_BACKEND_POLICY
): { ok: true } | { ok: false; reason: string } {
  if (!policy.liveCallsEnabled) {
    return { ok: false, reason: 'live_calls_disabled_for_review' };
  }
  if (policy.userConsentGranted !== true) {
    return { ok: false, reason: 'explicit_user_consent_required' };
  }
  const sensitivity = isSensitivePageForLlm(catalog);
  if (sensitivity.sensitive) {
    return { ok: false, reason: `sensitive_page_blocked:${sensitivity.reasons.join(',')}` };
  }
  if (!policy.backendProxyUrl) {
    return { ok: false, reason: 'missing_backend_endpoint' };
  }
  if (!isAllowedBackendEndpointUrl(policy.backendProxyUrl)) {
    return { ok: false, reason: 'insecure_endpoint' };
  }
  if (!assertNoClientSideSecrets(policy.backendProxyUrl)) {
    return { ok: false, reason: 'secret_detected' };
  }
  return { ok: true };
}

export function buildSecureBackendRequest(
  req: LlmIntentAdapterRequest,
  policy: LlmBackendPolicy = DEFAULT_LLM_BACKEND_POLICY
): SecureBackendRequestEnvelope {
  const boundedCatalog = scrubCatalogForBackend(req.catalog, policy.maxCatalogActions);

  return {
    schemaVersion: '1.0',
    requestId: `nudge-llm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    rawGoal: scrubOutboundPii(req.rawGoal).slice(0, 200),
    catalog: boundedCatalog,
    constraints: {
      privacyMode: 'redacted_catalog_only',
      maxOutputTokens: policy.maxOutputTokens,
      allowInventedUrls: false,
      allowArbitrarySelectors: false,
    },
  };
}

const responseCooldownHints = new WeakMap<object, number>();

export class BackendHttpError extends Error {
  public readonly status: number;
  public readonly retryAfterMs?: number;
  public readonly upstreamError?: string;

  constructor(message: string, status: number, retryAfterMs?: number, upstreamError?: string) {
    super(message);
    this.name = 'BackendHttpError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.upstreamError = upstreamError;
  }
}

export class LlmBudgetGuard {
  private state: Required<LlmCostGuardState> = {
    dayKey: new Date().toISOString().slice(0, 10),
    requestsToday: 0,
    lastRequestAt: 0,
    cooldownUntilMs: 0,
    inFlightRequests: 0,
  };

  constructor(private readonly policy: LlmBackendPolicy = DEFAULT_LLM_BACKEND_POLICY) {}

  private rolloverDayIfNeeded(now: number): void {
    const dayKey = new Date(now).toISOString().slice(0, 10);
    if (this.state.dayKey !== dayKey) {
      this.state = {
        dayKey,
        requestsToday: 0,
        lastRequestAt: 0,
        cooldownUntilMs: this.state.cooldownUntilMs > now ? this.state.cooldownUntilMs : 0,
        inFlightRequests: this.state.inFlightRequests,
      };
    }
  }

  public canRequest(now = Date.now()): {
    ok: boolean;
    reason?: string;
    retryAfterMs?: number;
    source?: 'min_interval' | 'upstream_cooldown' | 'in_flight';
  } {
    if (!this.policy.liveCallsEnabled) {
      return { ok: false, reason: 'live_calls_disabled_for_review' };
    }
    if (this.policy.userConsentGranted !== true) {
      return { ok: false, reason: 'explicit_user_consent_required' };
    }
    this.rolloverDayIfNeeded(now);
    if (this.state.requestsToday >= this.policy.dailyRequestCap) {
      return { ok: false, reason: 'daily_budget_exceeded' };
    }
    if (this.state.inFlightRequests > 0) {
      return {
        ok: false,
        reason: 'rate_limit_cooldown',
        retryAfterMs: Math.max(500, this.policy.minIntervalMs),
        source: 'in_flight',
      };
    }
    if (this.state.cooldownUntilMs > now) {
      return {
        ok: false,
        reason: 'rate_limit_cooldown',
        retryAfterMs: this.state.cooldownUntilMs - now,
        source: 'upstream_cooldown',
      };
    }
    if (now - this.state.lastRequestAt < this.policy.minIntervalMs) {
      return {
        ok: false,
        reason: 'rate_limit_cooldown',
        retryAfterMs: this.policy.minIntervalMs - (now - this.state.lastRequestAt),
        source: 'min_interval',
      };
    }
    return { ok: true };
  }

  public recordRequest(now = Date.now()): void {
    this.rolloverDayIfNeeded(now);
    this.state.requestsToday += 1;
    this.state.lastRequestAt = now;
  }

  public acquireInFlight(): void {
    this.state.inFlightRequests += 1;
  }

  public releaseInFlight(): void {
    this.state.inFlightRequests = Math.max(0, this.state.inFlightRequests - 1);
  }

  public recordRateLimitCooldown(retryAfterMs: number, now = Date.now()): void {
    this.rolloverDayIfNeeded(now);
    const boundedMs = Math.max(
      500,
      Math.min(120_000, Math.round(Number.isFinite(retryAfterMs) ? retryAfterMs : 2000))
    );
    this.state.cooldownUntilMs = Math.max(this.state.cooldownUntilMs, now + boundedMs);
  }

  public refundRateLimitedRequest(now = Date.now()): void {
    this.refundRequest(now);
  }

  public refundRequest(now = Date.now()): void {
    const dayKey = new Date(now).toISOString().slice(0, 10);
    if (this.state.dayKey === dayKey && this.state.requestsToday > 0) {
      this.state.requestsToday -= 1;
    }
  }

  public getStatus(): LlmCostGuardState {
    return { ...this.state };
  }
}

export function buildLlmPayloadFingerprint(
  endpointUrl: string,
  payload: Pick<SecureBackendRequestEnvelope, 'rawGoal' | 'catalog'> & {
    constraints?: { maxOutputTokens?: number };
  }
): string {
  const cat = payload.catalog;
  return JSON.stringify({
    endpointUrl,
    rawGoal: payload.rawGoal ?? '',
    maxOutputTokens: payload.constraints?.maxOutputTokens ?? DEFAULT_LLM_BACKEND_POLICY.maxOutputTokens,
    origin: cat?.origin ?? '',
    pathname: cat?.pathname ?? '',
    title: cat?.title ?? '',
    headings: Array.isArray(cat?.headings) ? cat.headings : [],
    actions: Array.isArray(cat?.actions)
      ? cat.actions.map((a) => ({
          nudgeId: a.nudgeId,
          kind: a.kind,
          label: a.label,
          category: a.category,
          formId: a.formId,
          fieldRole: a.fieldRole,
          required: a.required,
          filled: a.filled,
          checked: a.checked,
          isRisky: a.isRisky,
          options: a.options,
        }))
      : [],
  });
}

function clampClientTimeoutMs(rawTimeoutMs: number | undefined, fallbackMs: number): number {
  const candidate =
    typeof rawTimeoutMs === 'number' && Number.isFinite(rawTimeoutMs) && rawTimeoutMs > 0
      ? rawTimeoutMs
      : fallbackMs;
  return Math.max(MIN_LLM_TIMEOUT_MS, Math.min(MAX_LLM_TIMEOUT_MS, Math.round(candidate)));
}

function racePromiseWithAbortSignal<T>(
  promise: Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(createAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

function racePromiseWithComposedDeadline<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<T> {
  const composed = composeAbortSignal(timeoutMs, signal);
  if (composed.signal.aborted) {
    composed.cleanup();
    return Promise.reject(
      composed.isExternalAbort() ? createAbortError() : createTimeoutError('Request timed out')
    );
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      composed.cleanup();
      reject(
        composed.isExternalAbort() ? createAbortError() : createTimeoutError('Request timed out')
      );
    };
    composed.signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        composed.cleanup();
        resolve(value);
      },
      (err) => {
        composed.cleanup();
        if (composed.isExternalAbort() || signal?.aborted || isAbortError(err)) {
          reject(createAbortError());
          return;
        }
        if (composed.isTimeoutAbort() || isTimeoutError(err)) {
          reject(createTimeoutError('Request timed out'));
          return;
        }
        reject(err);
      }
    );
  });
}

export type BackendTransport = (
  endpointUrl: string,
  payload: SecureBackendRequestEnvelope,
  timeoutMs: number,
  signal?: AbortSignal
) => Promise<SecureBackendResponseEnvelope>;

export function createDefaultBackendTransport(): BackendTransport {
  return async (endpointUrl, payload, timeoutMs, signal) => {
    const effectiveTimeoutMs = clampClientTimeoutMs(timeoutMs, DEFAULT_CLIENT_LLM_TIMEOUT_MS);
    if (signal?.aborted) {
      throw createAbortError();
    }

    if (
      typeof window !== 'undefined' &&
      typeof chrome !== 'undefined' &&
      Boolean(chrome.runtime?.id) &&
      typeof chrome.runtime?.sendMessage === 'function' &&
      !window.location?.protocol?.startsWith('chrome-extension:')
    ) {
      const workerTimeoutMs = Math.max(
        MIN_LLM_TIMEOUT_MS,
        effectiveTimeoutMs - DEFAULT_WORKER_PROXY_OVERHEAD_MS
      );
      const reply = (await racePromiseWithComposedDeadline(
        chrome.runtime.sendMessage({
          type: 'LLM_SEMANTIC_PROXY',
          llmProxyRequest: { endpointUrl, payload, timeoutMs: workerTimeoutMs },
        }),
        effectiveTimeoutMs,
        signal
      )) as
        | {
            ok?: boolean;
            data?: SecureBackendResponseEnvelope;
            error?: string;
            retryAfterMs?: number;
            upstreamError?: string;
            cooldownMs?: number;
          }
        | undefined;
      if (!reply?.ok || !reply.data) {
        const errCode = reply?.error ?? 'llm_proxy_failed';
        if (errCode === 'request_aborted') {
          throw createAbortError();
        }
        if (errCode === 'backend_timeout' || errCode === 'backend_http_504') {
          throw createTimeoutError(errCode);
        }
        if (
          errCode === 'backend_http_429' ||
          errCode === 'rate_limit_cooldown' ||
          typeof reply?.retryAfterMs === 'number'
        ) {
          throw new BackendHttpError(errCode, 429, reply?.retryAfterMs, reply?.upstreamError);
        }
        throw new Error(errCode);
      }
      if (typeof reply.cooldownMs === 'number' && reply.cooldownMs > 0) {
        responseCooldownHints.set(reply.data, reply.cooldownMs);
      }
      return reply.data;
    }

    const composed = composeAbortSignal(effectiveTimeoutMs, signal);
    try {
      const res = await fetch(endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Nudge-Timeout-Ms': String(effectiveTimeoutMs),
        },
        body: JSON.stringify(payload),
        signal: composed.signal,
      });
      if (!res.ok) {
        if (res.status === 429) {
          const headerRetryMs = parseRetryAfterMs(res.headers);
          const errText = typeof res.text === 'function' ? await res.text().catch(() => '') : '';
          const bodyRetryMs = extractRetryHintFromBodyMs(errText);
          let upstreamError: string | undefined;
          if (errText.trim().startsWith('{')) {
            try {
              const parsed = JSON.parse(errText) as { error?: unknown };
              if (typeof parsed.error === 'string' && parsed.error.trim()) {
                upstreamError = parsed.error.trim();
              }
            } catch {
              // Ignore non-JSON error body
            }
          }
          const retryMs = Math.max(headerRetryMs ?? 0, bodyRetryMs ?? 0) || undefined;
          throw new BackendHttpError('backend_http_429', 429, retryMs, upstreamError);
        }
        if (res.status === 504) {
          throw createTimeoutError('backend_http_504');
        }
        throw new BackendHttpError(`backend_http_${res.status}`, res.status);
      }
      const snapshot = extractUpstreamRateLimitSnapshot(res.headers);
      const data = (await res.json()) as SecureBackendResponseEnvelope;
      const tokCooldown =
        snapshot.remainingTokens === 0 && snapshot.resetTokensMs !== null && snapshot.resetTokensMs > 0
          ? snapshot.resetTokensMs
          : 0;
      const reqCooldown =
        snapshot.remainingRequests === 0 && snapshot.resetRequestsMs !== null && snapshot.resetRequestsMs > 0
          ? snapshot.resetRequestsMs
          : 0;
      const proactiveCooldown = Math.max(tokCooldown, reqCooldown);
      if (proactiveCooldown > 0 && data && typeof data === 'object') {
        responseCooldownHints.set(data, proactiveCooldown);
      }
      return data;
    } catch (err) {
      if (composed.isExternalAbort() || signal?.aborted || isAbortError(err)) {
        throw createAbortError();
      }
      if (composed.isTimeoutAbort() || isTimeoutError(err)) {
        throw createTimeoutError('Request timed out');
      }
      throw err;
    } finally {
      composed.cleanup();
    }
  };
}

interface InFlightSharedEntry {
  fingerprint: string;
  controller: AbortController;
  waiters: number;
  settled: boolean;
  promise: Promise<SecureBackendResponseEnvelope | null>;
}

export function mapGateReasonToUnavailableReason(reason?: string): LlmUnavailableReason {
  if (reason === 'live_calls_disabled_for_review') return 'live_calls_disabled';
  if (reason === 'explicit_user_consent_required') return 'consent_required';
  if (reason?.startsWith('sensitive_page_blocked:')) return 'privacy_blocked';
  return 'backend_unreachable';
}

export function mapBudgetReasonToUnavailableReason(reason?: string): LlmUnavailableReason {
  if (reason === 'live_calls_disabled_for_review') return 'live_calls_disabled';
  if (reason === 'explicit_user_consent_required') return 'consent_required';
  if (reason === 'daily_budget_exceeded') return 'daily_budget_exceeded';
  return 'cooldown_active';
}

export function classifyBackendErrorToResolutionStatus(
  err: unknown,
  minIntervalMs = DEFAULT_LLM_BACKEND_POLICY.minIntervalMs,
  now = Date.now()
): { status: LlmResolutionStatus; isRateLimit: boolean; retryAfterMs?: number } {
  if (isAbortError(err)) {
    return {
      isRateLimit: false,
      status: {
        usedAi: false,
        fallbackActive: true,
        reason: 'cancelled',
        recordedAt: now,
      },
    };
  }
  const isRateLimit =
    (err instanceof BackendHttpError && err.status === 429) ||
    (err instanceof Error &&
      (err.message === 'backend_http_429' ||
        err.message === 'rate_limit_cooldown' ||
        err.message === 'upstream_rate_limited'));
  if (isRateLimit) {
    const retryMs =
      err instanceof BackendHttpError && typeof err.retryAfterMs === 'number'
        ? err.retryAfterMs
        : err instanceof Error && err.message === 'rate_limit_cooldown'
          ? Math.max(1000, minIntervalMs)
          : 5000;
    const reason: LlmUnavailableReason =
      err instanceof Error && err.message === 'rate_limit_cooldown'
        ? 'cooldown_active'
        : 'rate_limited';
    return {
      isRateLimit: true,
      retryAfterMs: retryMs,
      status: {
        usedAi: false,
        fallbackActive: true,
        reason,
        retryAfterMs: retryMs,
        recordedAt: now,
      },
    };
  }
  if (
    isTimeoutError(err) ||
    (err instanceof BackendHttpError && err.status === 504) ||
    (err instanceof Error &&
      (err.message === 'backend_timeout' ||
        err.message === 'upstream_timeout' ||
        err.message === 'backend_http_504'))
  ) {
    return {
      isRateLimit: false,
      status: {
        usedAi: false,
        fallbackActive: true,
        reason: 'timeout',
        recordedAt: now,
      },
    };
  }
  if (err instanceof BackendHttpError && err.status >= 400) {
    return {
      isRateLimit: false,
      status: {
        usedAi: false,
        fallbackActive: true,
        reason: 'backend_error',
        recordedAt: now,
      },
    };
  }
  if (
    err instanceof Error &&
    /^backend_http_\d+$/.test(err.message)
  ) {
    return {
      isRateLimit: false,
      status: {
        usedAi: false,
        fallbackActive: true,
        reason: 'backend_error',
        recordedAt: now,
      },
    };
  }
  return {
    isRateLimit: false,
    status: {
      usedAi: false,
      fallbackActive: true,
      reason: 'backend_unreachable',
      recordedAt: now,
    },
  };
}

/**
 * Secure server-side proxy adapter contract.
 * - API keys NEVER reside in extension code or chrome.storage.
 * - Live calls are disabled by default (liveCallsEnabled: false) and require explicit user consent + review.
 * - Sensitive pages (non-HTTP, auth, password, payment, banking, medical) are blocked locally.
 * - Only scrubbed, minimized DOM catalogs are serialized (no raw PII, values, query strings, or local paths).
 */
export class SecureBackendLlmAdapter implements LlmIntentAdapter {
  public readonly name = 'secure-backend-llm-adapter';
  public readonly isMock = false;
  public readonly policy: LlmBackendPolicy;
  private readonly budgetGuard: LlmBudgetGuard;
  private readonly transport: BackendTransport;
  private readonly inFlightByFingerprint = new Map<string, InFlightSharedEntry>();
  private lastResolutionStatus: LlmResolutionStatus | null = null;

  constructor(
    policy: Partial<LlmBackendPolicy> = {},
    transport?: BackendTransport
  ) {
    this.policy = { ...DEFAULT_LLM_BACKEND_POLICY, ...policy };
    this.budgetGuard = new LlmBudgetGuard(this.policy);
    this.transport = transport ?? createDefaultBackendTransport();
  }

  public getDiagnosticState(): {
    liveCallsEnabled: boolean;
    userConsentGranted: boolean;
    hasEndpoint: boolean;
    privacyMode: LlmBackendPolicy['privacyMode'];
    dailyCap: number;
  } {
    return {
      liveCallsEnabled: this.policy.liveCallsEnabled,
      userConsentGranted: this.policy.userConsentGranted === true,
      hasEndpoint: Boolean(this.policy.backendProxyUrl),
      privacyMode: this.policy.privacyMode,
      dailyCap: this.policy.dailyRequestCap,
    };
  }

  public getBudgetStatus(): LlmCostGuardState {
    return this.budgetGuard.getStatus();
  }

  public getLastResolutionStatus(): LlmResolutionStatus | null {
    return this.lastResolutionStatus ? { ...this.lastResolutionStatus } : null;
  }

  public async rankActions(req: LlmIntentAdapterRequest): Promise<LlmRankedDomAction[]> {
    const budget = this.budgetGuard.canRequest();
    const gate = evaluateOutboundPrivacyGate(req.catalog, this.policy);
    if (!budget.ok || !gate.ok) {
      // Deterministic local ranking fallback without external calls
      const info = analyzeInformationSeekingGoal(req.rawGoal);
      const contentTokens =
        info.isInfoSeeking && info.topicTokens.length > 0
          ? info.topicTokens
          : extractGoalContentTokens(req.rawGoal, true);
      const tokens =
        contentTokens.length > 0
          ? contentTokens
          : !info.isInfoSeeking
            ? normalizeIntentText(req.rawGoal)
                .split(/\s+/)
                .filter((t) => t.length >= 2)
            : [];
      return req.catalog.actions
        .map((a) => {
          const lblWords = buildNormalizedWordSet(normalizeIntentText(a.label));
          const hits = tokens.filter((t) => tokenMatchesWords(lblWords, t)).length;
          return {
            nudgeId: a.nudgeId,
            score: hits > 0 ? hits * 10 + (a.category === 'primary' ? 3 : 0) : 0,
            reason: hits > 0 ? 'Matched goal keywords' : 'Local semantic priority',
          };
        })
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);
    }

    const res = await this.invokeBackend(req);
    if (!res) return [];
    const validIds = new Set(req.catalog.actions.map((a) => a.nudgeId));
    return res.rankedActions.filter((r) => validIds.has(r.nudgeId)).slice(0, 8);
  }

  public async resolveSemantic(
    req: LlmIntentAdapterRequest
  ): Promise<LlmSemanticResolution | null> {
    const res = await this.invokeBackend(req);
    if (!res || res.schemaVersion !== '1.0') return null;
    return {
      routeHint: res.routeHint,
      rankedActions: Array.isArray(res.rankedActions) ? res.rankedActions : [],
      proposedPlan: res.proposedPlan ?? null,
      semantic: res.semantic ?? null,
      proposedWebSearchQuery: res.proposedWebSearchQuery ?? null,
      usage: res.usage,
      model: res.model,
    };
  }

  private async awaitSharedEntry(
    entry: InFlightSharedEntry,
    signal?: AbortSignal
  ): Promise<SecureBackendResponseEnvelope | null> {
    entry.waiters += 1;
    let released = false;
    const onCallerAbort = () => {
      if (released) return;
      released = true;
      entry.waiters = Math.max(0, entry.waiters - 1);
      if (entry.waiters === 0 && !entry.settled) {
        entry.controller.abort(createAbortError());
      }
    };
    if (signal) {
      if (signal.aborted) {
        onCallerAbort();
        this.lastResolutionStatus = {
          usedAi: false,
          fallbackActive: true,
          reason: 'cancelled',
          recordedAt: Date.now(),
        };
        throw createAbortError();
      }
      signal.addEventListener('abort', onCallerAbort, { once: true });
    }
    try {
      return await racePromiseWithAbortSignal(entry.promise, signal);
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) {
        this.lastResolutionStatus = {
          usedAi: false,
          fallbackActive: true,
          reason: 'cancelled',
          recordedAt: Date.now(),
        };
        throw createAbortError();
      }
      throw err;
    } finally {
      if (signal) {
        signal.removeEventListener('abort', onCallerAbort);
      }
      if (!released) {
        released = true;
        entry.waiters = Math.max(0, entry.waiters - 1);
      }
    }
  }

  private async invokeBackend(
    req: LlmIntentAdapterRequest
  ): Promise<SecureBackendResponseEnvelope | null> {
    const now = Date.now();
    if (req.signal?.aborted) {
      this.lastResolutionStatus = {
        usedAi: false,
        fallbackActive: true,
        reason: 'cancelled',
        recordedAt: now,
      };
      throw createAbortError();
    }

    const gate = evaluateOutboundPrivacyGate(req.catalog, this.policy);
    if (!gate.ok) {
      this.lastResolutionStatus = {
        usedAi: false,
        fallbackActive: true,
        reason: mapGateReasonToUnavailableReason(gate.reason),
        recordedAt: now,
      };
      return null;
    }
    if (!this.policy.backendProxyUrl) {
      this.lastResolutionStatus = {
        usedAi: false,
        fallbackActive: true,
        reason: 'backend_unreachable',
        recordedAt: now,
      };
      return null;
    }

    const envelope = buildSecureBackendRequest(req, this.policy);
    const fingerprint = buildLlmPayloadFingerprint(this.policy.backendProxyUrl, envelope);
    const existingInFlight = this.inFlightByFingerprint.get(fingerprint);
    if (existingInFlight && !existingInFlight.settled) {
      return this.awaitSharedEntry(existingInFlight, req.signal);
    }

    const budget = this.budgetGuard.canRequest(now);
    if (!budget.ok) {
      this.lastResolutionStatus = {
        usedAi: false,
        fallbackActive: true,
        reason: mapBudgetReasonToUnavailableReason(budget.reason),
        ...(typeof budget.retryAfterMs === 'number'
          ? { retryAfterMs: budget.retryAfterMs }
          : {}),
        recordedAt: now,
      };
      return null;
    }

    const effectiveTimeoutMs = clampClientTimeoutMs(req.timeoutMs, this.policy.requestTimeoutMs);
    const endpointUrl = this.policy.backendProxyUrl;
    const sharedController = new AbortController();
    this.budgetGuard.recordRequest(now);
    this.budgetGuard.acquireInFlight();

    const entry: InFlightSharedEntry = {
      fingerprint,
      controller: sharedController,
      waiters: 0,
      settled: false,
      promise: Promise.resolve(null),
    };

    entry.promise = (async (): Promise<SecureBackendResponseEnvelope | null> => {
      try {
        const res = await racePromiseWithComposedDeadline(
          this.transport(endpointUrl, envelope, effectiveTimeoutMs, sharedController.signal),
          effectiveTimeoutMs,
          sharedController.signal
        );
        if (res && typeof res === 'object') {
          const hintMs = responseCooldownHints.get(res);
          if (typeof hintMs === 'number' && hintMs > 0) {
            this.budgetGuard.recordRateLimitCooldown(hintMs);
          }
        }
        this.lastResolutionStatus = {
          usedAi: true,
          fallbackActive: false,
          recordedAt: Date.now(),
        };
        return res;
      } catch (err) {
        if (sharedController.signal.aborted || isAbortError(err)) {
          this.budgetGuard.refundRequest();
          this.lastResolutionStatus = {
            usedAi: false,
            fallbackActive: true,
            reason: 'cancelled',
            recordedAt: Date.now(),
          };
          throw createAbortError();
        }
        const classified = classifyBackendErrorToResolutionStatus(
          err,
          this.policy.minIntervalMs
        );
        if (classified.isRateLimit && typeof classified.retryAfterMs === 'number') {
          this.budgetGuard.recordRateLimitCooldown(classified.retryAfterMs);
          this.budgetGuard.refundRateLimitedRequest();
        }
        this.lastResolutionStatus = classified.status;
        return null;
      } finally {
        entry.settled = true;
        if (this.inFlightByFingerprint.get(fingerprint) === entry) {
          this.inFlightByFingerprint.delete(fingerprint);
        }
        this.budgetGuard.releaseInFlight();
      }
    })();

    this.inFlightByFingerprint.set(fingerprint, entry);
    return this.awaitSharedEntry(entry, req.signal);
  }

  async proposePlan(req: LlmIntentAdapterRequest): Promise<IntentPlan | null> {
    // Hard safety gate: do NOT make live LLM calls while liveCallsEnabled is false
    const res = await this.invokeBackend(req);
    if (!res || !res.proposedPlan) return null;
    return res.proposedPlan;
  }
}

/**
 * Mocked provider-independent adapter for offline testing & future backend integration.
 * Never makes external HTTP calls and receives ONLY a redacted DOM catalog (no PII or field values).
 */
export class MockLlmIntentAdapter implements LlmIntentAdapter {
  public readonly name = 'mock-intent-adapter';
  public readonly isMock = true;

  async proposePlan(req: LlmIntentAdapterRequest): Promise<IntentPlan | null> {
    const norm = normalizeIntentText(req.rawGoal);
    if (!norm) return null;

    // Example: natural-language phrasing that benefits from semantic paraphrase
    const searchAction = req.catalog.actions.find(
      (a) => a.fieldRole === 'search' || a.category === 'search'
    );
    const sortAction = req.catalog.actions.find((a) => a.fieldRole === 'sort');
    const stockAction = req.catalog.actions.find(
      (a) => a.kind === 'checkbox' && /con hang|stock/.test(normalizeIntentText(a.label))
    );

    if (/\b(cheap|budget|tiet kiem|phu kien re|do ban lam viec)\b/.test(norm) && searchAction) {
      const steps: IntentPlan['steps'] = [];
      if (norm.includes('ban lam viec') || norm.includes('ergonomic') || norm.includes('desk')) {
        steps.push({
          id: 'mock-fill-1',
          type: 'fill_input',
          targetNudgeId: searchAction.nudgeId,
          expectedKind: 'input',
          expectedRawLabel: searchAction.label,
          label: searchAction.label,
          suggestedValue: 'stand',
          valueSource: 'goal_query',
          autoApplySafe: false,
          status: 'ready',
        });
      }
      if (sortAction?.options) {
        const ascOpt = sortAction.options.find((o) =>
          /\b(tang dan|thap den cao|asc|low)\b/.test(normalizeIntentText(o.label))
        );
        if (ascOpt) {
          steps.push({
            id: 'mock-sort-1',
            type: 'set_option',
            targetNudgeId: sortAction.nudgeId,
            expectedKind: 'select',
            expectedRawLabel: sortAction.label,
            label: sortAction.label,
            optionIndex: ascOpt.index,
            optionLabel: ascOpt.label,
            status: 'ready',
          });
        }
      }
      if (stockAction) {
        steps.push({
          id: 'mock-stock-1',
          type: 'set_option',
          targetNudgeId: stockAction.nudgeId,
          expectedKind: 'checkbox',
          expectedRawLabel: stockAction.label,
          label: stockAction.label,
          desiredChecked: true,
          status: 'ready',
        });
      }

      if (steps.length > 0) {
        return {
          id: `mock-plan-${Date.now()}`,
          snapshotId: req.catalog.snapshotId,
          tabScopeId: 'mock',
          documentUrl: `${req.catalog.origin}${req.catalog.pathname}`,
          rawGoal: req.rawGoal,
          taskFamily: 'search_filter',
          source: 'llm_mock',
          confidence: 0.82,
          summary: 'Mock AI: Budget filter suggestion',
          steps,
          clarifications: [],
          quickChips: [],
          resultPreviewIds: [],
          warnings: [],
          rejectedStepReasons: [],
        };
      }
    }

    return null;
  }
}

const PRICE_OR_CONSTRAINT_RE =
  /\b(duoi|tren|tu|den|khoang|tam|under|below|over|above|max|min|budget|affordable|inexpensive|cheap(?:est)?|rating|rated|top\s*rated|best\s*rated|highest\s*rated|newest|popular|hoa\s*toc|nhanh|express|tiet\s*kiem|re\s*nhat|ban\s*chay|less\s*than|cheaper\s*than|at\s*most|no\s*more\s*than|within|in[\s-]*(?:stock|stalk)|available|sort(?:ed)?\s*(?:by|buy|bye)|low\s*(?:to|two|2)\s*high|high\s*(?:to|two|2)\s*low)\b|\$\s*\d+|\d+\s*(k|tr|trieu|m|usd|vnd|d|dollars?|bucks?)\b/;
const ASR_OR_HOMOPHONE_CUE_RE =
  /\b(in\s+stalk|low\s+(?:two|2)|high\s+(?:two|2)|(?:two|2)\s+(?:high|low)|sort\s+(?:buy|bye)|air\s+buds?|key\s+board|head\s+phones?|ear\s+buds?|ear\s+phone|lap\s+top|pick\s+up|same\s+day)\b/;
const CONVERSATIONAL_CUE_RE =
  /\b(giup|toi|minh|cho|muon|can|nho|hay|kiem|ho|nhe|please|looking\s+for|need|want|show\s+me|find\s+me|which|what|best|could\s+you|can\s+you|would\s+like|help\s+me|something\s+to)\b/;
const FORM_CHOICE_CUE_RE =
  /\b(giao|van chuyen|ship|shipping|hoa toc|tiet kiem|thanh toan|payment|cod|cash|card|vi|the|chon|select|option|ghi chu|pickup|pick up|delivery|qr|express)\b/;

export function evaluateLlmInvocationNeed(
  rawGoal: string,
  deterministic: IntentPlan,
  snapshot: DomSnapshot
): boolean {
  const trimmed = rawGoal.trim();
  if (!trimmed || trimmed.startsWith('__preset_')) return false;

  if (deterministic.confidence < 0.72) return true;
  if (deterministic.clarifications.length > 0) return true;

  const info = analyzeInformationSeekingGoal(trimmed);
  if (info.isInfoSeeking && deterministic.resultPreviewIds.length === 0) {
    return true;
  }

  const norm = normalizeIntentText(trimmed);
  const words = norm.split(/\s+/).filter(Boolean);

  if (ASR_OR_HOMOPHONE_CUE_RE.test(norm)) {
    return true;
  }

  if (
    deterministic.taskFamily === 'form_complete' &&
    deterministic.steps.some((s) => s.type === 'set_option' && s.status === 'pending') &&
    FORM_CHOICE_CUE_RE.test(norm)
  ) {
    return true;
  }

  if (PRICE_OR_CONSTRAINT_RE.test(norm)) {
    const searchStep = deterministic.steps.find((s) => s.type === 'fill_input');
    const hasPendingSortOrFilter = deterministic.steps.some(
      (s) => s.type === 'set_option' && s.status === 'pending'
    );
    const hasExplicitBudgetOrRating =
      /\b(under|below|over|above|less\s+than|cheaper|budget|affordable|inexpensive|max|min|duoi|tren|khoang|tam|rating|rated|popular|newest)\b|\$\s*\d+|\d+\s*(k|tr|trieu|m|usd|vnd|d|dollars?|bucks?)/.test(
        norm
      );
    if (
      hasPendingSortOrFilter ||
      hasExplicitBudgetOrRating ||
      (searchStep &&
        searchStep.type === 'fill_input' &&
        /\d|duoi|under|below|over|above|less|max|budget|cheap|affordable|rating|rated|hoa toc|express|tiet kiem/.test(
          normalizeIntentText(searchStep.suggestedValue)
        ))
    ) {
      return true;
    }
  }

  // Long multi-clause goal (>= 6 tokens) that fell through to bare navigate on a searchable/filterable page
  if (
    words.length >= 6 &&
    deterministic.taskFamily === 'navigate' &&
    snapshot.actions.some((a) => a.category === 'search' || a.kind === 'select')
  ) {
    return true;
  }

  // Cross-lingual or conversational multi-clause goals (>= 5 tokens)
  if (words.length >= 5 && CONVERSATIONAL_CUE_RE.test(norm)) {
    return true;
  }

  if (words.length >= 2) {
    const pageNorm = normalizeIntentText(
      [
        snapshot.title,
        ...snapshot.headings,
        ...snapshot.actions.map((a) => `${a.label} ${(a.options ?? []).map((o) => o.label).join(' ')}`),
      ].join(' ')
    );
    const pageWordSet = buildNormalizedWordSet(pageNorm);
    const queryContentWords =
      info.isInfoSeeking && info.topicTokens.length > 0
        ? info.topicTokens
        : extractGoalContentTokens(trimmed, false).filter((w) => w.length >= 3);
    if (queryContentWords.length > 0) {
      const hasAnyOverlap = queryContentWords.some((w) => tokenMatchesWords(pageWordSet, w));
      const hasAllContentOverlap = queryContentWords.every((w) => tokenMatchesWords(pageWordSet, w));
      if (deterministic.resultPreviewIds.length === 0 && !hasAnyOverlap) return true;
      if (
        (deterministic.taskFamily === 'search_filter' || deterministic.taskFamily === 'navigate') &&
        !hasAllContentOverlap
      ) {
        return true;
      }
    }
  }

  return false;
}

export function attachFallbackUncertaintyClarification(
  plan: IntentPlan,
  snapshot: DomSnapshot,
  aiStatus: LlmResolutionStatus | undefined,
  uiLang: UiLanguage = 'en'
): IntentPlan {
  if (
    !aiStatus?.fallbackActive ||
    aiStatus.reason === 'cancelled' ||
    aiStatus.reason === 'live_calls_disabled' ||
    aiStatus.reason === 'privacy_blocked'
  ) {
    return aiStatus ? { ...plan, aiStatus } : plan;
  }

  if (plan.clarifications.length > 0 || (plan.confidence >= 0.72 && plan.steps.length > 0)) {
    return { ...plan, aiStatus };
  }

  const presets = buildGoalPresets(snapshot, uiLang).slice(0, 2);
  const choices: IntentClarification['choices'] = presets.map((p) => ({
    id: `ai-fallback-${p.id}`,
    label: `${p.icon} ${p.label}`,
    hint: p.hint,
    resolvedGoal: p.goalText,
  }));
  choices.push({
    id: 'ai-fallback-cancel',
    label: t(uiLang, '❌ Cancel & browse all actions', '❌ Hủy & xem toàn bộ thao tác'),
    confirmAction: 'cancel',
  });

  return {
    ...plan,
    aiStatus,
    clarifications: [
      {
        id: 'clarify-ai-fallback-uncertain',
        prompt: t(
          uiLang,
          'Smart AI is temporarily unavailable and the local match is uncertain. Choose how to proceed:',
          'AI tạm thời không khả dụng và gợi ý cục bộ chưa chắc chắn. Chọn hướng tiếp theo:'
        ),
        reason: 'ai_fallback',
        choices,
      },
    ],
  };
}

export async function resolveIntentWithFallbackWithStatus(
  rawGoal: string,
  snapshot: DomSnapshot,
  adapter?: LlmIntentAdapter,
  uiLang: UiLanguage = 'en',
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<{ plan: IntentPlan; aiStatus?: LlmResolutionStatus }> {
  if (options?.signal?.aborted) {
    throw createAbortError();
  }
  const deterministic = compileDeterministicIntent(rawGoal, snapshot, uiLang);

  if (!adapter || !evaluateLlmInvocationNeed(rawGoal, deterministic, snapshot)) {
    return { plan: deterministic };
  }

  // Never send sensitive pages (auth, payment, banking, non-HTTP) to any LLM adapter
  if (isSensitivePageForLlm(snapshot).sensitive) {
    const aiStatus: LlmResolutionStatus | undefined = !adapter.isMock
      ? {
          usedAi: false,
          fallbackActive: true,
          reason: 'privacy_blocked',
          recordedAt: Date.now(),
        }
      : undefined;
    return {
      plan: aiStatus ? { ...deterministic, aiStatus } : deterministic,
      aiStatus,
    };
  }

  try {
    const catalog = redactDomSnapshotForLLM(snapshot);
    const scrubbedGoal = scrubOutboundPii(rawGoal);

    if (typeof adapter.resolveSemantic === 'function') {
      const semRes = await adapter.resolveSemantic({
        rawGoal: scrubbedGoal,
        catalog,
        signal: options?.signal,
        timeoutMs: options?.timeoutMs,
      });
      if (options?.signal?.aborted) {
        throw createAbortError();
      }
      const adapterStatus = adapter.getLastResolutionStatus?.() ?? undefined;
      if (semRes) {
        if (semRes.semantic || semRes.rankedActions.length > 0 || semRes.routeHint === 'browser_intent') {
          const compiled = compileSemanticIntentPlan(rawGoal, snapshot, semRes, uiLang);
          if (compiled.steps.length > 0 || compiled.clarifications.length > 0 || semRes.routeHint === 'browser_intent') {
            const successStatus: LlmResolutionStatus = adapterStatus ?? {
              usedAi: true,
              fallbackActive: false,
              recordedAt: Date.now(),
            };
            return {
              plan: { ...compiled, aiStatus: successStatus },
              aiStatus: successStatus,
            };
          }
        }
        if (semRes.proposedPlan) {
          const validated = validateIntentPlan(semRes.proposedPlan, snapshot, uiLang);
          if (validated.steps.length > 0 || validated.clarifications.length > 0) {
            const successStatus: LlmResolutionStatus = adapterStatus ?? {
              usedAi: true,
              fallbackActive: false,
              recordedAt: Date.now(),
            };
            return {
              plan: { ...validated, aiStatus: successStatus },
              aiStatus: successStatus,
            };
          }
        }
      }
      const fallbackStatus: LlmResolutionStatus | undefined =
        adapterStatus && adapterStatus.fallbackActive
          ? adapterStatus
          : !adapter.isMock
            ? {
                usedAi: false,
                fallbackActive: true,
                reason: 'backend_error',
                recordedAt: Date.now(),
              }
            : undefined;
      return {
        plan: attachFallbackUncertaintyClarification(deterministic, snapshot, fallbackStatus, uiLang),
        aiStatus: fallbackStatus,
      };
    }

    const proposal = await adapter.proposePlan({
      rawGoal: scrubbedGoal,
      catalog,
      signal: options?.signal,
      timeoutMs: options?.timeoutMs,
    });
    if (options?.signal?.aborted) {
      throw createAbortError();
    }
    const adapterStatus = adapter.getLastResolutionStatus?.() ?? undefined;
    if (!proposal) {
      const fallbackStatus: LlmResolutionStatus | undefined =
        adapterStatus ??
        (!adapter.isMock
          ? {
              usedAi: false,
              fallbackActive: true,
              reason: 'backend_unreachable',
              recordedAt: Date.now(),
            }
          : undefined);
      return {
        plan: attachFallbackUncertaintyClarification(deterministic, snapshot, fallbackStatus, uiLang),
        aiStatus: fallbackStatus,
      };
    }

    // Mock adapter runs locally without tabScopeId/query string; real adapters must pass strict tab/URL checks
    const candidatePlan: IntentPlan =
      adapter.isMock && proposal.tabScopeId === 'mock'
        ? {
            ...proposal,
            tabScopeId: snapshot.tabScopeId,
            documentUrl: snapshot.url,
          }
        : proposal;

    const validated = validateIntentPlan(candidatePlan, snapshot, uiLang);
    if (validated.steps.length === 0 && validated.clarifications.length === 0) {
      const fallbackStatus: LlmResolutionStatus = {
        usedAi: false,
        fallbackActive: true,
        reason: 'backend_error',
        recordedAt: Date.now(),
      };
      return {
        plan: attachFallbackUncertaintyClarification(deterministic, snapshot, fallbackStatus, uiLang),
        aiStatus: fallbackStatus,
      };
    }
    const successStatus: LlmResolutionStatus = adapterStatus ?? {
      usedAi: true,
      fallbackActive: false,
      recordedAt: Date.now(),
    };
    return {
      plan: { ...validated, aiStatus: successStatus },
      aiStatus: successStatus,
    };
  } catch (err) {
    if (isAbortError(err) || options?.signal?.aborted) {
      throw createAbortError();
    }
    const classified = classifyBackendErrorToResolutionStatus(err);
    return {
      plan: attachFallbackUncertaintyClarification(deterministic, snapshot, classified.status, uiLang),
      aiStatus: classified.status,
    };
  }
}

export async function resolveIntentWithFallback(
  rawGoal: string,
  snapshot: DomSnapshot,
  adapter?: LlmIntentAdapter,
  uiLang: UiLanguage = 'en',
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<IntentPlan> {
  const { plan } = await resolveIntentWithFallbackWithStatus(
    rawGoal,
    snapshot,
    adapter,
    uiLang,
    options
  );
  return plan;
}
