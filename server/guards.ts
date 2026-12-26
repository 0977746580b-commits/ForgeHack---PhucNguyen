import type { RedactedDomCatalog } from '../src/shared/intentTypes';
import {
  isSensitivePageForLlm,
  sanitizeOriginForLlm,
  sanitizePathnameForLlm,
  scrubOutboundPii,
} from '../src/shared/intentCompiler';
import type { SecureBackendRequestEnvelope } from '../src/shared/llmAdapter';
import {
  computeEffective429WaitMs,
  createEmptyUpstreamRateLimitSnapshot,
  hasAnyRateLimitSignal,
  type UpstreamRateLimitSnapshot,
} from '../src/shared/rateLimit';
import type { BackendConfig } from './config';

const SECRET_IN_BODY_RE =
  /\b(gsk_[0-9A-Za-z_-]{10,}|sk-[a-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{15,}|bearer\s+[a-z0-9._-]{12,})\b/i;

export interface ModelPricingPer1M {
  inputUsd: number;
  outputUsd: number;
}

const MODEL_PRICING_TABLE: Record<string, ModelPricingPer1M> = {
  'openai/gpt-oss-20b': { inputUsd: 0.17, outputUsd: 0.36 },
  'openai/gpt-oss-120b': { inputUsd: 0.33, outputUsd: 0.71 },
  'llama-3.1-8b-instant': { inputUsd: 0.05, outputUsd: 0.08 },
  'llama-3.3-70b-versatile': { inputUsd: 0.59, outputUsd: 0.79 },
  'qwen/qwen3-32b': { inputUsd: 0.29, outputUsd: 0.59 },
  'qwen/qwen3.8-27b': { inputUsd: 0.3, outputUsd: 0.6 },
};

const FALLBACK_MODEL_PRICING: ModelPricingPer1M = { inputUsd: 1.0, outputUsd: 2.0 };

export function estimateUsageCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number
): number {
  const pricing = MODEL_PRICING_TABLE[model] ?? FALLBACK_MODEL_PRICING;
  const safeIn = Math.max(0, Number.isFinite(inputTokens) ? inputTokens : 0);
  const safeOut = Math.max(0, Number.isFinite(outputTokens) ? outputTokens : 0);
  return (safeIn / 1_000_000) * pricing.inputUsd + (safeOut / 1_000_000) * pricing.outputUsd;
}

export interface ServerGuardOptions {
  now?: number;
  nowImpl?: () => number;
  enforceUpstreamRateLimits?: boolean;
}

export class ServerRateAndSpendGuard {
  private readonly clientTimestamps = new Map<string, number[]>();
  private readonly nowImpl: () => number;
  private readonly enforceUpstreamRateLimits: boolean;
  private dayKey: string;
  private requestsToday = 0;
  private tokensToday = 0;
  private spendUsdToday = 0;
  private upstreamCooldownUntilMs = 0;
  private lastUpstreamRateLimit: UpstreamRateLimitSnapshot | null = null;
  private tokenObservedAtMs = 0;
  private tokenResetAtMs = 0;
  private requestResetAtMs = 0;

  constructor(private readonly config: BackendConfig, nowOrOptions?: number | ServerGuardOptions) {
    const opts: ServerGuardOptions =
      typeof nowOrOptions === 'number' ? { now: nowOrOptions } : (nowOrOptions ?? {});
    this.nowImpl = opts.nowImpl ?? Date.now;
    this.enforceUpstreamRateLimits = opts.enforceUpstreamRateLimits ?? true;
    const initNow = opts.now ?? this.nowImpl();
    this.dayKey = new Date(initNow).toISOString().slice(0, 10);
  }

  private rolloverDayIfNeeded(now: number): void {
    const today = new Date(now).toISOString().slice(0, 10);
    if (today !== this.dayKey) {
      this.dayKey = today;
      this.requestsToday = 0;
      this.tokensToday = 0;
      this.spendUsdToday = 0;
      this.clientTimestamps.clear();
      if (this.upstreamCooldownUntilMs <= now) {
        this.upstreamCooldownUntilMs = 0;
      }
    }
  }

  public checkBeforeRequest(
    clientKey: string,
    estimatedInputTokens: number,
    now = this.nowImpl()
  ):
    | { ok: true }
    | { ok: false; status: number; reason: string; retryAfterSec?: number; retryAfterMs?: number } {
    this.rolloverDayIfNeeded(now);

    if (this.requestsToday >= this.config.dailyRequestCap) {
      return { ok: false, status: 429, reason: 'daily_request_cap_reached' };
    }
    if (this.tokensToday + estimatedInputTokens > this.config.dailyTokenCap) {
      return { ok: false, status: 429, reason: 'daily_token_cap_reached' };
    }
    if (this.spendUsdToday >= this.config.dailySpendUsdCap) {
      return { ok: false, status: 429, reason: 'daily_spend_cap_reached' };
    }

    if (this.enforceUpstreamRateLimits && this.upstreamCooldownUntilMs > now) {
      const remainingMs = this.upstreamCooldownUntilMs - now;
      const retryAfterSec = Math.max(1, Math.ceil(remainingMs / 1000));
      return {
        ok: false,
        status: 429,
        reason: 'upstream_cooldown_active',
        retryAfterSec,
        retryAfterMs: remainingMs,
      };
    }

    if (this.enforceUpstreamRateLimits && this.lastUpstreamRateLimit) {
      const remTok = this.lastUpstreamRateLimit.remainingTokens;
      if (remTok !== null && this.tokenResetAtMs > now) {
        const limitTok = this.lastUpstreamRateLimit.limitTokens;
        const windowMs = Math.max(1, this.tokenResetAtMs - this.tokenObservedAtMs);
        const elapsedMs = Math.max(0, now - this.tokenObservedAtMs);
        const refillPerMs =
          limitTok !== null && limitTok > remTok ? (limitTok - remTok) / windowMs : 0;
        const projectedAvailable = remTok + elapsedMs * refillPerMs;

        if (projectedAvailable <= 0 || projectedAvailable < estimatedInputTokens) {
          const remainingWindowMs = this.tokenResetAtMs - now;
          const neededTokens = Math.max(1, estimatedInputTokens - projectedAvailable);
          const waitForRefillMs =
            refillPerMs > 0
              ? Math.min(remainingWindowMs, Math.ceil(neededTokens / refillPerMs))
              : remainingWindowMs;
          const retryAfterMs = Math.max(1000, waitForRefillMs);
          const retryAfterSec = Math.max(1, Math.ceil(retryAfterMs / 1000));
          return {
            ok: false,
            status: 429,
            reason: 'upstream_quota_exhausted',
            retryAfterSec,
            retryAfterMs,
          };
        }
      }

      const remReq = this.lastUpstreamRateLimit.remainingRequests;
      if (remReq !== null && remReq <= 0 && this.requestResetAtMs > now) {
        const remainingMs = this.requestResetAtMs - now;
        const retryAfterSec = Math.max(1, Math.ceil(remainingMs / 1000));
        return {
          ok: false,
          status: 429,
          reason: 'upstream_quota_exhausted',
          retryAfterSec,
          retryAfterMs: remainingMs,
        };
      }
    }

    const windowStart = now - this.config.rateLimitWindowMs;
    const prev = this.clientTimestamps.get(clientKey) ?? [];
    const recent = prev.filter((ts) => ts > windowStart);
    if (recent.length >= this.config.rateLimitMaxRequests) {
      const oldest = recent[0] ?? now;
      const remainingMs = Math.max(1, oldest + this.config.rateLimitWindowMs - now);
      const retryAfterSec = Math.max(1, Math.ceil(remainingMs / 1000));
      this.clientTimestamps.set(clientKey, recent);
      return {
        ok: false,
        status: 429,
        reason: 'rate_limit_exceeded',
        retryAfterSec,
        retryAfterMs: remainingMs,
      };
    }

    recent.push(now);
    this.clientTimestamps.set(clientKey, recent);
    this.requestsToday += 1;
    return { ok: true };
  }

  public recordUpstreamResponse(
    snapshot: UpstreamRateLimitSnapshot | undefined,
    isRateLimited: boolean,
    retryAfterMs?: number,
    now = this.nowImpl()
  ): void {
    this.rolloverDayIfNeeded(now);

    if (hasAnyRateLimitSignal(snapshot) && snapshot) {
      this.lastUpstreamRateLimit = { ...snapshot };
      this.tokenObservedAtMs = now;
      this.tokenResetAtMs =
        snapshot.resetTokensMs !== null && snapshot.resetTokensMs > 0
          ? now + Math.min(120_000, snapshot.resetTokensMs)
          : 0;
      this.requestResetAtMs =
        snapshot.resetRequestsMs !== null && snapshot.resetRequestsMs > 0
          ? now + Math.min(120_000, snapshot.resetRequestsMs)
          : 0;
    } else if (!isRateLimited) {
      this.lastUpstreamRateLimit = null;
      this.tokenObservedAtMs = 0;
      this.tokenResetAtMs = 0;
      this.requestResetAtMs = 0;
    }

    if (isRateLimited) {
      const effectiveMs = computeEffective429WaitMs(
        snapshot ?? createEmptyUpstreamRateLimitSnapshot(),
        retryAfterMs,
        2000,
        60_000
      );
      this.upstreamCooldownUntilMs = Math.max(this.upstreamCooldownUntilMs, now + effectiveMs);
      return;
    }

    if (this.upstreamCooldownUntilMs <= now) {
      this.upstreamCooldownUntilMs = 0;
    }

    if (snapshot) {
      const tokWait =
        snapshot.remainingTokens === 0 && snapshot.resetTokensMs !== null && snapshot.resetTokensMs > 0
          ? Math.min(60_000, snapshot.resetTokensMs)
          : 0;
      const reqWait =
        snapshot.remainingRequests === 0 &&
        snapshot.resetRequestsMs !== null &&
        snapshot.resetRequestsMs > 0
          ? Math.min(60_000, snapshot.resetRequestsMs)
          : 0;
      const exhaustedWait = Math.max(tokWait, reqWait);
      if (exhaustedWait > 0) {
        this.upstreamCooldownUntilMs = Math.max(this.upstreamCooldownUntilMs, now + exhaustedWait);
      }
    }
  }

  public recordUsage(
    model: string,
    inputTokens: number,
    outputTokens: number,
    now = this.nowImpl()
  ): void {
    this.rolloverDayIfNeeded(now);
    const safeIn = Math.max(0, Math.round(Number.isFinite(inputTokens) ? inputTokens : 0));
    const safeOut = Math.max(0, Math.round(Number.isFinite(outputTokens) ? outputTokens : 0));
    this.tokensToday += safeIn + safeOut;
    this.spendUsdToday += estimateUsageCostUsd(model, safeIn, safeOut);
  }

  public refundRequest(now = this.nowImpl()): void {
    this.rolloverDayIfNeeded(now);
    if (this.requestsToday > 0) {
      this.requestsToday -= 1;
    }
  }

  public getSnapshot(now = this.nowImpl()): {
    dayKey: string;
    requestsToday: number;
    dailyRequestCap: number;
    tokensToday: number;
    dailyTokenCap: number;
    spendUsdToday: number;
    dailySpendUsdCap: number;
    upstreamCooldownRemainingMs: number;
    upstreamRemainingTokens: number | null;
    upstreamRemainingRequests: number | null;
  } {
    this.rolloverDayIfNeeded(now);
    return {
      dayKey: this.dayKey,
      requestsToday: this.requestsToday,
      dailyRequestCap: this.config.dailyRequestCap,
      tokensToday: this.tokensToday,
      dailyTokenCap: this.config.dailyTokenCap,
      spendUsdToday: Number(this.spendUsdToday.toFixed(6)),
      dailySpendUsdCap: this.config.dailySpendUsdCap,
      upstreamCooldownRemainingMs: Math.max(0, this.upstreamCooldownUntilMs - now),
      upstreamRemainingTokens:
        this.tokenResetAtMs > now ? (this.lastUpstreamRateLimit?.remainingTokens ?? null) : null,
      upstreamRemainingRequests:
        this.requestResetAtMs > now ? (this.lastUpstreamRateLimit?.remainingRequests ?? null) : null,
    };
  }
}

function normalizeOriginValue(rawOrigin: string, options?: { allowTrailingSlash?: boolean }): string | null {
  const trimmed = rawOrigin.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase().startsWith('chrome-extension://')) {
    const extensionRe = options?.allowTrailingSlash
      ? /^chrome-extension:\/\/[a-p]{32}\/?$/i
      : /^chrome-extension:\/\/[a-p]{32}$/i;
    if (!extensionRe.test(trimmed)) {
      return null;
    }
    return trimmed.replace(/\/+$/, '').toLowerCase();
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      trimmed.includes('?') ||
      trimmed.includes('#')
    ) {
      return null;
    }
    // An HTTP Origin header carries no path (or / when normalized in config)
    const hasValidPath = options?.allowTrailingSlash
      ? parsed.pathname === '/' || parsed.pathname === ''
      : rawOrigin.trim().endsWith('/')
        ? false
        : parsed.pathname === '/';
    if (!hasValidPath) {
      return null;
    }
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function isAllowedOrigin(originHeader: string | undefined, config: BackendConfig): boolean {
  if (originHeader === undefined) {
    // MV3 background Service Worker or local test harness may omit Origin
    return true;
  }
  const trimmed = originHeader.trim();
  if (!trimmed) return false;

  const normalizedRequestOrigin = normalizeOriginValue(trimmed, { allowTrailingSlash: false });
  if (!normalizedRequestOrigin) return false;

  if (config.allowedOrigins.length > 0) {
    const allowlist = new Set(
      config.allowedOrigins
        .map((entry) => normalizeOriginValue(entry, { allowTrailingSlash: true }))
        .filter((entry): entry is string => entry !== null)
    );
    return allowlist.has(normalizedRequestOrigin);
  }

  if (normalizedRequestOrigin.startsWith('chrome-extension://')) {
    return true;
  }
  try {
    const parsed = new URL(normalizedRequestOrigin);
    const isLoopback =
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '[::1]';
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && isLoopback;
  } catch {
    return false;
  }
}

export type RequestValidationResult =
  | {
      ok: true;
      envelope: SecureBackendRequestEnvelope;
      maxOutputTokens: number;
      estimatedInputTokens: number;
    }
  | {
      ok: false;
      status: number;
      reason: string;
    };

export function validateAndNormalizeBackendRequest(
  rawBody: unknown,
  config: BackendConfig
): RequestValidationResult {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return { ok: false, status: 400, reason: 'invalid_json_object' };
  }
  const body = rawBody as Record<string, unknown>;
  if (body.schemaVersion !== '1.0') {
    return { ok: false, status: 400, reason: 'unsupported_schema_version' };
  }

  const rawGoalInput = typeof body.rawGoal === 'string' ? body.rawGoal : '';
  const cleanedGoal = scrubOutboundPii(rawGoalInput.replace(/[\x00-\x1F\x7F]/g, ' ').trim());
  if (!cleanedGoal || cleanedGoal.length > config.maxGoalChars) {
    return { ok: false, status: 400, reason: 'invalid_raw_goal' };
  }
  if (SECRET_IN_BODY_RE.test(rawGoalInput)) {
    return { ok: false, status: 400, reason: 'secret_rejected_in_goal' };
  }

  const rawCatalog = body.catalog;
  if (!rawCatalog || typeof rawCatalog !== 'object' || Array.isArray(rawCatalog)) {
    return { ok: false, status: 400, reason: 'missing_catalog' };
  }
  const cat = rawCatalog as Record<string, unknown>;
  const snapshotId =
    typeof cat.snapshotId === 'string' ? cat.snapshotId.trim().slice(0, 64) : '';
  const originRaw = typeof cat.origin === 'string' ? cat.origin.trim() : '';
  const pathnameRaw = typeof cat.pathname === 'string' ? cat.pathname.trim() : '/';
  if (!snapshotId || !originRaw) {
    return { ok: false, status: 400, reason: 'invalid_catalog_identity' };
  }

  const safeOrigin = sanitizeOriginForLlm(originRaw);
  const safePathname = sanitizePathnameForLlm(pathnameRaw);
  const safeTitle = scrubOutboundPii(typeof cat.title === 'string' ? cat.title : '').slice(0, 80);
  const safeHeadings = Array.isArray(cat.headings)
    ? cat.headings
        .filter((h): h is string => typeof h === 'string')
        .slice(0, 8)
        .map((h) => scrubOutboundPii(h).slice(0, 70))
        .filter(Boolean)
    : [];

  const rawActions = Array.isArray(cat.actions) ? cat.actions : [];
  if (rawActions.length === 0) {
    return { ok: false, status: 400, reason: 'empty_catalog_actions' };
  }
  if (rawActions.length > config.maxCatalogActions + 10) {
    return { ok: false, status: 400, reason: 'catalog_actions_exceed_limit' };
  }

  const validKinds = new Set(['button', 'link', 'input', 'select', 'checkbox', 'radio']);
  const validCategories = new Set(['primary', 'search', 'filter', 'form', 'navigation', 'media']);
  const personalRoles = new Set(['fullName', 'phone', 'email', 'address']);

  const safeActions: RedactedDomCatalog['actions'] = [];
  for (const item of rawActions.slice(0, config.maxCatalogActions)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const a = item as Record<string, unknown>;
    const nudgeId = typeof a.nudgeId === 'string' ? a.nudgeId.trim().slice(0, 48) : '';
    const kind = typeof a.kind === 'string' && validKinds.has(a.kind)
      ? (a.kind as RedactedDomCatalog['actions'][number]['kind'])
      : null;
    if (!nudgeId || !kind) continue;

    const category =
      typeof a.category === 'string' && validCategories.has(a.category)
        ? (a.category as RedactedDomCatalog['actions'][number]['category'])
        : 'primary';
    const fieldRole =
      typeof a.fieldRole === 'string'
        ? (a.fieldRole.slice(0, 24) as RedactedDomCatalog['actions'][number]['fieldRole'])
        : undefined;
    const isPersonal = fieldRole !== undefined && personalRoles.has(fieldRole);
    const labelRaw = typeof a.label === 'string' ? a.label : '';
    if (SECRET_IN_BODY_RE.test(labelRaw)) {
      return { ok: false, status: 400, reason: 'secret_rejected_in_catalog' };
    }

    const safeLabel = isPersonal
      ? `[${fieldRole}]`
      : scrubOutboundPii(labelRaw.replace(/[\x00-\x1F\x7F]/g, ' ')).slice(0, 60);

    const options =
      kind === 'select' && !isPersonal && Array.isArray(a.options)
        ? a.options
            .slice(0, 12)
            .map((opt) => {
              if (!opt || typeof opt !== 'object' || Array.isArray(opt)) return null;
              const o = opt as Record<string, unknown>;
              const idx = typeof o.index === 'number' && Number.isInteger(o.index) ? o.index : -1;
              const lbl = typeof o.label === 'string' ? scrubOutboundPii(o.label).slice(0, 45) : '';
              if (idx < 0 || !lbl) return null;
              return { index: idx, label: lbl, selected: o.selected === true };
            })
            .filter((x): x is NonNullable<typeof x> => x !== null)
        : undefined;

    safeActions.push({
      nudgeId,
      kind,
      label: safeLabel,
      category,
      formId: typeof a.formId === 'string' ? a.formId.slice(0, 40) : undefined,
      fieldRole,
      required: a.required === true ? true : undefined,
      filled: a.filled === true,
      checked: typeof a.checked === 'boolean' ? a.checked : undefined,
      isRisky: a.isRisky === true,
      options,
    });
  }

  if (safeActions.length === 0) {
    return { ok: false, status: 400, reason: 'no_valid_catalog_actions' };
  }

  const normalizedCatalog: RedactedDomCatalog = {
    snapshotId,
    origin: safeOrigin,
    pathname: safePathname,
    title: safeTitle,
    headings: safeHeadings,
    actions: safeActions,
  };

  // Server-side defense-in-depth sensitive-page check
  const sensitivity = isSensitivePageForLlm(normalizedCatalog);
  if (sensitivity.sensitive) {
    return {
      ok: false,
      status: 403,
      reason: `sensitive_page_blocked:${sensitivity.reasons.join(',')}`,
    };
  }

  const reqConstraints =
    body.constraints && typeof body.constraints === 'object' && !Array.isArray(body.constraints)
      ? (body.constraints as Record<string, unknown>)
      : {};
  const requestedTokens =
    typeof reqConstraints.maxOutputTokens === 'number' &&
    Number.isFinite(reqConstraints.maxOutputTokens)
      ? Math.round(reqConstraints.maxOutputTokens)
      : config.maxOutputTokens;
  const clampedMaxOutputTokens = Math.max(128, Math.min(config.maxOutputTokens, requestedTokens));

  const requestId =
    typeof body.requestId === 'string' && body.requestId.trim()
      ? body.requestId.trim().slice(0, 64)
      : `nudge-req-${Date.now()}`;

  const envelope: SecureBackendRequestEnvelope = {
    schemaVersion: '1.0',
    requestId,
    rawGoal: cleanedGoal,
    catalog: normalizedCatalog,
    constraints: {
      privacyMode: 'redacted_catalog_only',
      maxOutputTokens: clampedMaxOutputTokens,
      allowInventedUrls: false,
      allowArbitrarySelectors: false,
    },
  };

  const estimatedInputTokens = Math.ceil(JSON.stringify(envelope).length / 3.5) + 420;
  return {
    ok: true,
    envelope,
    maxOutputTokens: clampedMaxOutputTokens,
    estimatedInputTokens,
  };
}
