import type { IncomingMessage, ServerResponse } from 'node:http';
import type { BackendConfig } from './config';
import {
  isAllowedOrigin,
  ServerRateAndSpendGuard,
  validateAndNormalizeBackendRequest,
} from './guards';
import { GroqRateLimitError, type IntentLlmProvider } from './groqProvider';
import {
  computeBoundedDeadlineTimeoutMs,
  DEFAULT_BACKEND_TRANSPORT_MARGIN_MS,
  isAbortError,
  isTimeoutError,
  type UpstreamRateLimitSnapshot,
} from '../src/shared/rateLimit';

export interface BackendHandlerDeps {
  config: BackendConfig;
  provider: IntentLlmProvider;
  guard?: ServerRateAndSpendGuard;
}

function writeJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  originHeader?: string,
  extraHeaders: Record<string, string> = {}
): void {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  };
  if (originHeader) {
    headers['Access-Control-Allow-Origin'] = originHeader;
    headers['Vary'] = 'Origin';
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

function readJsonBodyWithLimit(req: IncomingMessage, maxBytes: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const contentLenHeader = req.headers['content-length'];
    if (typeof contentLenHeader === 'string') {
      const declared = Number.parseInt(contentLenHeader, 10);
      if (Number.isFinite(declared) && declared > maxBytes) {
        reject(new Error('payload_too_large'));
        return;
      }
    }

    let bytes = 0;
    let text = '';
    req.setEncoding('utf8');

    req.on('data', (chunk: unknown) => {
      const str = typeof chunk === 'string' ? chunk : String(chunk ?? '');
      bytes += str.length * 3; // conservative upper bound for UTF-8 before Buffer allocation
      if (bytes > maxBytes * 3) {
        reject(new Error('payload_too_large'));
        req.destroy();
        return;
      }
      text += str;
      if (new TextEncoder().encode(text).byteLength > maxBytes) {
        reject(new Error('payload_too_large'));
        req.destroy();
      }
    });

    req.on('end', () => {
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new Error('invalid_json'));
      }
    });

    req.on('error', () => reject(new Error('request_stream_error')));
  });
}

export function createIntentBackendHandler(deps: BackendHandlerDeps) {
  const guard = deps.guard ?? new ServerRateAndSpendGuard(deps.config);

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const rawOriginHeader = Array.isArray(req.headers.origin)
      ? req.headers.origin[0]
      : req.headers.origin;
    const originHeader =
      typeof rawOriginHeader === 'string' && rawOriginHeader.trim()
        ? rawOriginHeader.trim()
        : undefined;

    if (!isAllowedOrigin(rawOriginHeader, deps.config)) {
      writeJson(res, 403, { error: 'origin_not_allowed' });
      return;
    }

    const reqPath = (req.url ?? '/').split('?')[0];

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...(originHeader ? { 'Access-Control-Allow-Origin': originHeader, Vary: 'Origin' } : {}),
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-Nudge-Timeout-Ms',
        'Access-Control-Max-Age': '600',
      });
      res.end();
      return;
    }

    if (req.method === 'GET' && reqPath === '/health') {
      writeJson(
        res,
        200,
        {
          ok: true,
          provider: deps.provider.name,
          model: deps.config.groqModel,
          configured: Boolean(deps.config.groqApiKey),
          limits: {
            maxBodyBytes: deps.config.maxBodyBytes,
            maxGoalChars: deps.config.maxGoalChars,
            maxCatalogActions: deps.config.maxCatalogActions,
            maxOutputTokens: deps.config.maxOutputTokens,
            requestTimeoutMs: deps.config.requestTimeoutMs,
            rateLimitMaxRequests: deps.config.rateLimitMaxRequests,
            rateLimitWindowMs: deps.config.rateLimitWindowMs,
          },
          usage: guard.getSnapshot(),
        },
        originHeader
      );
      return;
    }

    if (req.method !== 'POST' || reqPath !== '/v1/intent') {
      writeJson(res, 404, { error: 'not_found' }, originHeader);
      return;
    }

    const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
    if (!contentType.includes('application/json')) {
      writeJson(res, 415, { error: 'unsupported_media_type' }, originHeader);
      return;
    }

    let rawBody: unknown;
    try {
      rawBody = await readJsonBodyWithLimit(req, deps.config.maxBodyBytes);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'invalid_json';
      const status = msg === 'payload_too_large' ? 413 : 400;
      writeJson(res, status, { error: msg }, originHeader);
      return;
    }

    const validation = validateAndNormalizeBackendRequest(rawBody, deps.config);
    if (!validation.ok) {
      writeJson(res, validation.status, { error: validation.reason }, originHeader);
      return;
    }

    const clientKey = `${req.socket.remoteAddress ?? 'local'}:${originHeader ?? 'no-origin'}`;
    const budget = guard.checkBeforeRequest(clientKey, validation.estimatedInputTokens);
    if (!budget.ok) {
      const rateHeaders: Record<string, string> = {};
      if (budget.retryAfterSec) rateHeaders['Retry-After'] = String(budget.retryAfterSec);
      if (budget.retryAfterMs) rateHeaders['Retry-After-Ms'] = String(budget.retryAfterMs);
      writeJson(
        res,
        budget.status,
        {
          error: budget.reason,
          ...(budget.retryAfterSec ? { retryAfterSec: budget.retryAfterSec } : {}),
          ...(budget.retryAfterMs ? { retryAfterMs: budget.retryAfterMs } : {}),
        },
        originHeader,
        rateHeaders
      );
      return;
    }

    if (!deps.config.groqApiKey && deps.provider.name === 'groq') {
      writeJson(res, 503, { error: 'provider_not_configured' }, originHeader);
      return;
    }

    const buildUpstreamRateHeaders = (rateLimit?: UpstreamRateLimitSnapshot): Record<string, string> => {
      if (!rateLimit) return {};
      const out: Record<string, string> = {};
      if (rateLimit.remainingTokens !== null) {
        out['X-RateLimit-Remaining-Tokens'] = String(rateLimit.remainingTokens);
      }
      if (rateLimit.resetTokensMs !== null) {
        out['X-RateLimit-Reset-Tokens'] = `${rateLimit.resetTokensMs}ms`;
      }
      if (rateLimit.remainingRequests !== null) {
        out['X-RateLimit-Remaining-Requests'] = String(rateLimit.remainingRequests);
      }
      if (rateLimit.resetRequestsMs !== null) {
        out['X-RateLimit-Reset-Requests'] = `${rateLimit.resetRequestsMs}ms`;
      }
      return out;
    };

    const rawTimeoutHeader = req.headers['x-nudge-timeout-ms'];
    const parsedTimeoutHeader =
      typeof rawTimeoutHeader === 'string' && /^\d+$/.test(rawTimeoutHeader.trim())
        ? Number.parseInt(rawTimeoutHeader.trim(), 10)
        : undefined;
    const providerTimeoutMs = computeBoundedDeadlineTimeoutMs(
      parsedTimeoutHeader,
      deps.config.requestTimeoutMs,
      DEFAULT_BACKEND_TRANSPORT_MARGIN_MS
    );

    const disconnectController = new AbortController();
    const onReqAborted = () => {
      if (!disconnectController.signal.aborted) {
        disconnectController.abort(new DOMException('Client disconnected', 'AbortError'));
      }
    };
    const onResClosed = () => {
      if (!res.writableFinished && !disconnectController.signal.aborted) {
        disconnectController.abort(new DOMException('Response closed early', 'AbortError'));
      }
    };
    req.on?.('aborted', onReqAborted);
    res.on?.('close', onResClosed);

    try {
      const result = await deps.provider.analyzeIntent(validation.envelope, {
        maxOutputTokens: validation.maxOutputTokens,
        timeoutMs: providerTimeoutMs,
        signal: disconnectController.signal,
      });
      if (disconnectController.signal.aborted || res.writableEnded || res.destroyed) {
        return;
      }
      guard.recordUsage(result.model, result.inputTokens, result.outputTokens);
      guard.recordUpstreamResponse(result.rateLimit, false);
      writeJson(
        res,
        200,
        result.response,
        originHeader,
        buildUpstreamRateHeaders(result.rateLimit)
      );
    } catch (err) {
      if (disconnectController.signal.aborted || res.writableEnded || res.destroyed) {
        if (disconnectController.signal.aborted) {
          guard.refundRequest();
        }
        return;
      }
      if (err instanceof GroqRateLimitError) {
        guard.refundRequest();
        guard.recordUpstreamResponse(err.rateLimit, true, err.retryAfterMs);
        writeJson(
          res,
          429,
          {
            error: 'upstream_rate_limited',
            retryAfterSec: err.retryAfterSec,
            retryAfterMs: err.retryAfterMs,
          },
          originHeader,
          {
            'Retry-After': String(err.retryAfterSec),
            'Retry-After-Ms': String(err.retryAfterMs),
            ...buildUpstreamRateHeaders(err.rateLimit),
          }
        );
        return;
      }

      const errObj = err && typeof err === 'object' ? (err as { name?: unknown; message?: unknown }) : null;
      const errName = typeof errObj?.name === 'string' ? errObj.name : '';
      const code = typeof errObj?.message === 'string' ? errObj.message : 'provider_error';
      if (code.startsWith('groq_rate_limited:')) {
        const retrySec = Math.max(1, Number.parseInt(code.split(':')[1] ?? '2', 10) || 2);
        const retryAfterMs = retrySec * 1000;
        guard.refundRequest();
        guard.recordUpstreamResponse(undefined, true, retryAfterMs);
        writeJson(
          res,
          429,
          { error: 'upstream_rate_limited', retryAfterSec: retrySec, retryAfterMs },
          originHeader,
          {
            'Retry-After': String(retrySec),
            'Retry-After-Ms': String(retryAfterMs),
          }
        );
        return;
      }
      const isTimeout =
        isTimeoutError(err) ||
        isAbortError(err) ||
        errName === 'TimeoutError' ||
        errName === 'AbortError' ||
        code === 'TimeoutError' ||
        /timeout|timed out|abort/i.test(code);
      writeJson(
        res,
        isTimeout ? 504 : 502,
        { error: isTimeout ? 'upstream_timeout' : 'upstream_provider_error' },
        originHeader
      );
    } finally {
      req.off?.('aborted', onReqAborted);
      res.off?.('close', onResClosed);
    }
  };
}
