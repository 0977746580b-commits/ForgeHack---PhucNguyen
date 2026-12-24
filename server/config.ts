import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEFAULT_BACKEND_LLM_TIMEOUT_MS,
  MAX_LLM_TIMEOUT_MS,
  MIN_LLM_TIMEOUT_MS,
} from '../src/shared/rateLimit';

export type StructuredOutputMode = 'auto' | 'json_schema' | 'json_object';
export type GroqReasoningEffort = 'none' | 'low' | 'medium' | 'high';

export interface BackendConfig {
  groqApiKey: string;
  groqModel: string;
  groqBaseUrl: string;
  structuredOutputMode: StructuredOutputMode;
  reasoningEffort: GroqReasoningEffort;
  host: string;
  port: number;
  maxBodyBytes: number;
  maxGoalChars: number;
  maxCatalogActions: number;
  maxOutputTokens: number;
  requestTimeoutMs: number;
  rateLimitWindowMs: number;
  rateLimitMaxRequests: number;
  dailyRequestCap: number;
  dailyTokenCap: number;
  dailySpendUsdCap: number;
  allowedOrigins: string[];
}

function parsePositiveInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function parsePositiveFloat(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (!raw) return fallback;
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

export function loadLocalDotEnv(cwd: string = process.cwd()): Record<string, string> {
  const loaded: Record<string, string> = {};
  for (const filename of ['.env', '.env.local']) {
    const envPath = resolve(cwd, filename);
    if (!existsSync(envPath)) continue;
    try {
      const raw = readFileSync(envPath, 'utf8');
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx <= 0) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        if (!/^[A-Z0-9_]+$/.test(key)) continue;
        let val = trimmed.slice(eqIdx + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
          (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
        ) {
          val = val.slice(1, -1);
        }
        loaded[key] = val;
      }
    } catch {
      // Ignore malformed env file; explicit process.env takes precedence
    }
  }
  return loaded;
}

export function validateGroqBaseUrl(rawUrl: string): string {
  const candidate = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Invalid GROQ_BASE_URL');
  }
  if (parsed.username || parsed.password) {
    throw new Error('GROQ_BASE_URL must not contain credentials');
  }
  const isLoopback =
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === 'localhost' ||
    parsed.hostname === '::1' ||
    parsed.hostname === '[::1]';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
    throw new Error('GROQ_BASE_URL must use HTTPS (or loopback HTTP for local tests)');
  }
  return parsed.toString();
}

export function loadBackendConfig(
  envOverrides?: Record<string, string | undefined>,
  cwd: string = process.cwd()
): BackendConfig {
  const dotEnv = loadLocalDotEnv(cwd);
  const readEnv = (key: string): string | undefined => {
    if (envOverrides && key in envOverrides) return envOverrides[key];
    return process.env[key] ?? dotEnv[key];
  };

  const modeRaw = (readEnv('GROQ_STRUCTURED_OUTPUT_MODE') ?? 'auto').trim().toLowerCase();
  const structuredOutputMode: StructuredOutputMode =
    modeRaw === 'json_schema' || modeRaw === 'json_object' ? modeRaw : 'auto';

  const effortRaw = (readEnv('GROQ_REASONING_EFFORT') ?? 'low').trim().toLowerCase();
  const reasoningEffort: GroqReasoningEffort =
    effortRaw === 'none' || effortRaw === 'medium' || effortRaw === 'high' ? effortRaw : 'low';

  const allowedOrigins = (readEnv('NUDGE_ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    groqApiKey: (readEnv('GROQ_API_KEY') ?? '').trim(),
    groqModel: (readEnv('GROQ_MODEL') ?? 'openai/gpt-oss-20b').trim() || 'openai/gpt-oss-20b',
    groqBaseUrl: validateGroqBaseUrl(
      readEnv('GROQ_BASE_URL') ?? 'https://api.groq.com/openai/v1/chat/completions'
    ),
    structuredOutputMode,
    reasoningEffort,
    host: (readEnv('NUDGE_BACKEND_HOST') ?? '127.0.0.1').trim() || '127.0.0.1',
    port: parsePositiveInt(readEnv('NUDGE_BACKEND_PORT'), 8787, 0, 65535),
    maxBodyBytes: parsePositiveInt(readEnv('NUDGE_LLM_MAX_BODY_BYTES'), 32_768, 1024, 131_072),
    maxGoalChars: parsePositiveInt(readEnv('NUDGE_LLM_MAX_GOAL_CHARS'), 220, 24, 500),
    maxCatalogActions: parsePositiveInt(readEnv('NUDGE_LLM_MAX_ACTIONS'), 40, 1, 60),
    maxOutputTokens: parsePositiveInt(readEnv('NUDGE_LLM_MAX_OUTPUT_TOKENS'), 650, 128, 2048),
    requestTimeoutMs: parsePositiveInt(
      readEnv('NUDGE_LLM_TIMEOUT_MS'),
      DEFAULT_BACKEND_LLM_TIMEOUT_MS,
      MIN_LLM_TIMEOUT_MS,
      MAX_LLM_TIMEOUT_MS
    ),
    rateLimitWindowMs: parsePositiveInt(
      readEnv('NUDGE_LLM_RATE_LIMIT_WINDOW_MS'),
      60_000,
      1000,
      3_600_000
    ),
    rateLimitMaxRequests: parsePositiveInt(readEnv('NUDGE_LLM_RATE_LIMIT_MAX_REQ'), 20, 1, 500),
    dailyRequestCap: parsePositiveInt(readEnv('NUDGE_LLM_DAILY_REQUEST_CAP'), 200, 1, 10_000),
    dailyTokenCap: parsePositiveInt(readEnv('NUDGE_LLM_DAILY_TOKEN_CAP'), 150_000, 1000, 10_000_000),
    dailySpendUsdCap: parsePositiveFloat(readEnv('NUDGE_LLM_DAILY_SPEND_USD_CAP'), 0.25, 0.01, 50),
    allowedOrigins,
  };
}
