export const MIN_LLM_TIMEOUT_MS = 500;
export const MAX_LLM_TIMEOUT_MS = 15_000;
export const DEFAULT_CLIENT_LLM_TIMEOUT_MS = 6500;
export const DEFAULT_WORKER_PROXY_OVERHEAD_MS = 350;
export const DEFAULT_WORKER_LLM_TIMEOUT_MS =
  DEFAULT_CLIENT_LLM_TIMEOUT_MS - DEFAULT_WORKER_PROXY_OVERHEAD_MS;
export const DEFAULT_BACKEND_TRANSPORT_MARGIN_MS = 400;
export const DEFAULT_BACKEND_LLM_TIMEOUT_MS = DEFAULT_CLIENT_LLM_TIMEOUT_MS;
export const MAX_INLINE_429_RETRY_WAIT_MS = 2500;
export const MIN_REMAINING_DEADLINE_FOR_RETRY_MS = 1200;

export function createAbortError(message = 'Aborted'): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException(message, 'AbortError');
  }
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function createTimeoutError(message = 'Request timed out'): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException(message, 'TimeoutError');
  }
  const err = new Error(message);
  err.name = 'TimeoutError';
  return err;
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: unknown }).name === 'AbortError';
}

export function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as { name?: unknown; message?: unknown };
  if (obj.name === 'TimeoutError') return true;
  if (typeof obj.message === 'string') {
    return obj.message === 'TimeoutError' || obj.message === 'backend_timeout' || obj.message === 'upstream_timeout';
  }
  return false;
}

/**
 * Computes an effective inner provider/proxy timeout bounded by both server config
 * and caller-advertised remaining budget minus a transport margin.
 */
export function computeBoundedDeadlineTimeoutMs(
  requestedTimeoutMs: number | undefined,
  configTimeoutMs: number,
  transportMarginMs = 0,
  minMs = MIN_LLM_TIMEOUT_MS,
  maxMs = MAX_LLM_TIMEOUT_MS
): number {
  const clampedConfig = Math.max(
    minMs,
    Math.min(
      maxMs,
      Math.round(Number.isFinite(configTimeoutMs) ? configTimeoutMs : DEFAULT_BACKEND_LLM_TIMEOUT_MS)
    )
  );
  const clampedRequested =
    typeof requestedTimeoutMs === 'number' && Number.isFinite(requestedTimeoutMs) && requestedTimeoutMs > 0
      ? Math.max(minMs, Math.min(maxMs, Math.round(requestedTimeoutMs)))
      : clampedConfig;
  const effective = Math.min(clampedConfig, clampedRequested);
  const safeMargin = Math.max(0, Math.round(transportMarginMs));
  if (effective > minMs + safeMargin) {
    return effective - safeMargin;
  }
  if (effective > minMs + 200) {
    return minMs;
  }
  return effective;
}

/**
 * Combines a finite deadline timer with an optional caller AbortSignal.
 * Caller aborts yield AbortError; deadline expiration yields TimeoutError.
 */
export function composeAbortSignal(
  timeoutMs: number,
  externalSignal?: AbortSignal
): {
  signal: AbortSignal;
  cleanup: () => void;
  isExternalAbort: () => boolean;
  isTimeoutAbort: () => boolean;
} {
  const controller = new AbortController();
  let externalAborted = false;
  let timeoutAborted = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const onExternalAbort = () => {
    if (controller.signal.aborted) return;
    externalAborted = true;
    const reason = externalSignal?.reason;
    controller.abort(isAbortError(reason) ? reason : createAbortError());
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  if (!controller.signal.aborted) {
    const safeTimeoutMs = Math.max(1, Math.round(Number.isFinite(timeoutMs) ? timeoutMs : DEFAULT_CLIENT_LLM_TIMEOUT_MS));
    timer = setTimeout(() => {
      if (controller.signal.aborted) return;
      timeoutAborted = true;
      controller.abort(createTimeoutError('Request timed out'));
    }, safeTimeoutMs);
    if (typeof (timer as { unref?: () => void }).unref === 'function') {
      (timer as { unref?: () => void }).unref?.();
    }
  }

  const cleanup = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  };

  return {
    signal: controller.signal,
    cleanup,
    isExternalAbort: () => externalAborted,
    isTimeoutAbort: () => timeoutAborted,
  };
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  const safeMs = Math.max(0, Math.round(Number.isFinite(ms) ? ms : 0));
  if (safeMs === 0) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      resolve();
    }, safeMs);
    if (typeof (timer as { unref?: () => void }).unref === 'function') {
      (timer as { unref?: () => void }).unref?.();
    }
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export interface HeaderLookup {
  get(name: string): string | null;
}

export interface UpstreamRateLimitSnapshot {
  limitRequests: number | null;
  remainingRequests: number | null;
  resetRequestsMs: number | null;
  limitTokens: number | null;
  remainingTokens: number | null;
  resetTokensMs: number | null;
  retryAfterMs: number | null;
}

export function createEmptyUpstreamRateLimitSnapshot(): UpstreamRateLimitSnapshot {
  return {
    limitRequests: null,
    remainingRequests: null,
    resetRequestsMs: null,
    limitTokens: null,
    remainingTokens: null,
    resetTokensMs: null,
    retryAfterMs: null,
  };
}

export function parseNonNegativeIntHeader(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number.parseInt(trimmed, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Parses Groq / standard duration strings such as:
 *   "40.86s", "1m30.5s", "500ms", "2h1m5s", or plain numeric seconds "7.66"
 */
export function parseRateLimitDurationMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const secs = Number.parseFloat(trimmed);
    return Number.isFinite(secs) && secs >= 0 ? Math.round(secs * 1000) : null;
  }

  // Require the entire string to consist of duration tokens so HTTP-dates like "23 Dec" never match "23 d".
  if (!/^(?:\d+(?:\.\d+)?\s*(?:ms|s|m|h|d)\s*)+$/i.test(trimmed)) {
    return null;
  }

  let totalMs = 0;
  let matched = false;
  const unitRe = /(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)/gi;
  let match: RegExpExecArray | null = null;
  while ((match = unitRe.exec(trimmed)) !== null) {
    matched = true;
    const val = Number.parseFloat(match[1]);
    if (!Number.isFinite(val) || val < 0) continue;
    const unit = match[2].toLowerCase();
    if (unit === 'ms') totalMs += val;
    else if (unit === 's') totalMs += val * 1000;
    else if (unit === 'm') totalMs += val * 60_000;
    else if (unit === 'h') totalMs += val * 3_600_000;
    else if (unit === 'd') totalMs += val * 86_400_000;
  }

  return matched ? Math.max(0, Math.round(totalMs)) : null;
}

/**
 * Parses HTTP Retry-After / Retry-After-Ms headers across numeric seconds,
 * Groq duration tokens, and HTTP-date timestamps.
 */
export function parseRetryAfterMs(
  headers: HeaderLookup | null | undefined,
  nowMs = Date.now()
): number | null {
  if (!headers || typeof headers.get !== 'function') return null;

  const retryAfterMsRaw = headers.get('retry-after-ms');
  if (retryAfterMsRaw) {
    const trimmedMs = retryAfterMsRaw.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmedMs)) {
      const n = Number.parseFloat(trimmedMs);
      if (Number.isFinite(n) && n >= 0) return Math.round(n);
    }
  }

  const raw = headers.get('retry-after');
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const secs = Number.parseFloat(trimmed);
    return Number.isFinite(secs) && secs >= 0 ? Math.round(secs * 1000) : null;
  }

  const durationMs = parseRateLimitDurationMs(trimmed);
  if (durationMs !== null) {
    return durationMs;
  }

  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, Math.round(parsedDate - nowMs));
  }

  return null;
}

/**
 * Extracts retry hint durations from upstream/backend error payloads, supporting:
 * - Groq text messages like "Please try again in 7.66s" or "try again in 1m2.5s"
 * - Backend JSON fields `{ retryAfterMs, retryAfterSec }`
 */
export function extractRetryHintFromBodyMs(bodyText: string | null | undefined): number | null {
  if (!bodyText) return null;

  const trimmed = bodyText.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        retryAfterMs?: unknown;
        retryAfterSec?: unknown;
        error?: { message?: unknown } | unknown;
      };
      if (typeof parsed.retryAfterMs === 'number' && Number.isFinite(parsed.retryAfterMs) && parsed.retryAfterMs >= 0) {
        return Math.round(parsed.retryAfterMs);
      }
      if (typeof parsed.retryAfterSec === 'number' && Number.isFinite(parsed.retryAfterSec) && parsed.retryAfterSec >= 0) {
        return Math.round(parsed.retryAfterSec * 1000);
      }
    } catch {
      // Fall through to regex inspection
    }
  }

  const match = bodyText.match(
    /try again in\s+((?:\d+(?:\.\d+)?\s*(?:ms|s|m|h|d)\s*)+)/i
  );
  if (!match) return null;
  return parseRateLimitDurationMs(match[1]);
}

export function extractUpstreamRateLimitSnapshot(
  headers: HeaderLookup | null | undefined,
  nowMs = Date.now()
): UpstreamRateLimitSnapshot {
  if (!headers || typeof headers.get !== 'function') {
    return createEmptyUpstreamRateLimitSnapshot();
  }
  return {
    limitRequests: parseNonNegativeIntHeader(headers.get('x-ratelimit-limit-requests')),
    remainingRequests: parseNonNegativeIntHeader(headers.get('x-ratelimit-remaining-requests')),
    resetRequestsMs: parseRateLimitDurationMs(headers.get('x-ratelimit-reset-requests')),
    limitTokens: parseNonNegativeIntHeader(headers.get('x-ratelimit-limit-tokens')),
    remainingTokens: parseNonNegativeIntHeader(headers.get('x-ratelimit-remaining-tokens')),
    resetTokensMs: parseRateLimitDurationMs(headers.get('x-ratelimit-reset-tokens')),
    retryAfterMs: parseRetryAfterMs(headers, nowMs),
  };
}

export function hasAnyRateLimitSignal(snapshot: UpstreamRateLimitSnapshot | null | undefined): boolean {
  if (!snapshot) return false;
  return (
    snapshot.limitRequests !== null ||
    snapshot.remainingRequests !== null ||
    snapshot.resetRequestsMs !== null ||
    snapshot.limitTokens !== null ||
    snapshot.remainingTokens !== null ||
    snapshot.resetTokensMs !== null ||
    snapshot.retryAfterMs !== null
  );
}

/**
 * Resolves an explicit 429 wait hint in milliseconds when upstream headers or body
 * supply one; returns null if the upstream gave no timing signal.
 */
export function resolveExplicit429WaitMs(
  snapshot: UpstreamRateLimitSnapshot,
  bodyHintMs: number | null
): number | null {
  if (snapshot.retryAfterMs !== null || bodyHintMs !== null) {
    return Math.max(snapshot.retryAfterMs ?? 0, bodyHintMs ?? 0);
  }
  if (snapshot.remainingTokens === 0 && snapshot.resetTokensMs !== null) {
    return snapshot.resetTokensMs;
  }
  if (snapshot.remainingRequests === 0 && snapshot.resetRequestsMs !== null) {
    return snapshot.resetRequestsMs;
  }
  return null;
}

export function computeEffective429WaitMs(
  snapshot: UpstreamRateLimitSnapshot,
  bodyHintMs: number | null | undefined,
  defaultWaitMs = 2000,
  maxWaitMs = 60_000
): number {
  const explicit = resolveExplicit429WaitMs(snapshot, bodyHintMs ?? null);
  const raw = explicit !== null ? explicit : defaultWaitMs;
  return Math.max(1000, Math.min(maxWaitMs, Math.round(raw)));
}
