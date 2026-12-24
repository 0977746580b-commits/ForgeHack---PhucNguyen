import { getOppositeNavSignal } from './gestureTiming';
import { DEFAULT_UI_LANGUAGE, normalizeUiLanguage, type UiLanguage } from './i18n';
import type { PersistedCrossNavIntent } from './intentTypes';
import { validateAndCanonicalizeBackendEndpointUrl } from './llmAdapter';
import {
  areSearchQueriesEquivalent,
  inspectSearchEnginePage,
  isGoogleSearchHostname,
} from './searchEngine';
import type { CalibrationProfile, OnboardingState, UserAutoFillProfile } from './types';
import type { VoiceSettings } from './voiceTypes';

const CALIBRATION_KEY = 'nudge_calibration_v1';
const AUTOFILL_KEY = 'nudge_autofill_profile_v1';
const DOMAIN_FREQ_KEY = 'nudge_domain_freq_v1';
const COMPANION_ENABLED_KEY = 'nudge_companion_enabled_v1';
const VOICE_SETTINGS_KEY = 'nudge_voice_settings_v1';
const UI_LANGUAGE_KEY = 'nudge_ui_language_v1';
const CROSS_NAV_INTENT_KEY = 'nudge_cross_nav_intent_v1';
const ONBOARDING_KEY = 'nudge_onboarding_v1';
const CAMERA_CONSENT_KEY = 'nudge_camera_consent_v1';
const REQUESTED_VIEW_KEY = 'nudge_requested_view_v1';
const LLM_CONSENT_KEY = 'nudge_llm_consent_v1';
const DEFAULT_CROSS_NAV_TTL_MS = 5 * 60 * 1000;

export interface LlmConsentPolicySettings {
  backendSemanticEnabled: boolean;
  backendProxyUrl: string;
}

export const DEFAULT_LLM_CONSENT_SETTINGS: LlmConsentPolicySettings = {
  backendSemanticEnabled: false,
  backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
};

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  mode: 'intent',
  language: 'en-US',
  micPermissionGranted: false,
};

export const DEFAULT_CALIBRATION: CalibrationProfile = {
  modality: 'face',
  controlMode: 'two_motion',
  // Turning right steps DOWN (NEXT), paired with turning left to step UP (PREV).
  primarySignal: 'head_turn_right',
  prevSignal: 'head_turn_left',
  // Eyes-closed hold is less tiring than keeping the mouth open for Select.
  secondarySignal: 'blink_hold',
  // Disabled by default: an incidental brow raise must never change control mode.
  modeSwitchSignal: 'none',
  modeSwitchConfigured: false,
  bidirectionalMigrated: true,
  thresholdFloorMigrated: true,
  primaryBaseline: 0.04,
  primaryNoise: 0.02,
  primaryThreshold: 0.35,
  prevBaseline: 0.04,
  prevNoise: 0.02,
  prevThreshold: 0.35,
  secondaryBaseline: 0.03,
  secondaryNoise: 0.02,
  secondaryThreshold: 0.42,
  modeSwitchThreshold: 0.45,
  sustainMs: 200,
  cooldownMs: 700,
  // Deliberate long-hold action: 4s avoids accidental mode/sleep changes.
  holdActionMs: 4000,
  scanIntervalMs: 1350,
  calibrated: false,
  updatedAt: 0,
};

export const DEFAULT_AUTOFILL: UserAutoFillProfile = {
  fullName: '',
  phone: '',
  email: '',
  address: '',
};

function hasChromeStorage(): boolean {
  return typeof chrome !== 'undefined' && !!chrome.storage?.local;
}

async function getRaw<T>(key: string, fallback: T): Promise<T> {
  try {
    if (hasChromeStorage()) {
      const res = await chrome.storage.local.get(key);
      if (res && res[key] !== undefined) return res[key] as T;
    } else if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(key);
      if (raw) return JSON.parse(raw) as T;
    }
  } catch {
    // Ignore storage read failure; fallback safely
  }
  return fallback;
}

async function setRaw<T>(key: string, val: T): Promise<void> {
  try {
    if (hasChromeStorage()) {
      await chrome.storage.local.set({ [key]: val });
    } else if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, JSON.stringify(val));
    }
  } catch {
    // Ignore storage write failure
  }
}

export async function loadCalibration(): Promise<CalibrationProfile> {
  const saved = await getRaw<Partial<CalibrationProfile>>(CALIBRATION_KEY, {});
  const profile = { ...DEFAULT_CALIBRATION, ...saved };

  // One-time safety migration: older builds shipped brow_raise as the default
  // mode switch. Do not preserve that implicit assignment as an active trigger;
  // an explicit user selection is marked by modeSwitchConfigured on save.
  if (saved.modeSwitchSignal === 'brow_raise' && !saved.modeSwitchConfigured) {
    profile.modeSwitchSignal = 'none';
    profile.modeSwitchConfigured = false;
  }
  if (saved.holdActionMs === 1400) {
    profile.holdActionMs = 4000;
  }

  // Replace the tiring mouth-open default with an intentional eye-closure hold.
  // Reset only the secondary calibration because mouth and blink signals have
  // different baselines; the user's primary gesture remains untouched.
  if (saved.secondarySignal === 'mouth_open') {
    profile.secondarySignal = 'blink_hold';
    profile.secondaryBaseline = DEFAULT_CALIBRATION.secondaryBaseline;
    profile.secondaryNoise = DEFAULT_CALIBRATION.secondaryNoise;
    profile.secondaryThreshold = DEFAULT_CALIBRATION.secondaryThreshold;
    profile.calibrated = false;
  }

  // Upgrade legacy downward-only tilt default to bidirectional head turns
  // (turn right = NEXT/down, turn left = PREV/up) once per stored profile.
  let migrated = false;
  if (!saved.bidirectionalMigrated) {
    if (!saved.primarySignal || saved.primarySignal === 'head_tilt_right') {
      profile.primarySignal = 'head_turn_right';
      profile.prevSignal = 'head_turn_left';
      profile.primaryBaseline = DEFAULT_CALIBRATION.primaryBaseline;
      profile.primaryNoise = DEFAULT_CALIBRATION.primaryNoise;
      profile.primaryThreshold = DEFAULT_CALIBRATION.primaryThreshold;
      profile.prevBaseline = DEFAULT_CALIBRATION.prevBaseline;
      profile.prevNoise = DEFAULT_CALIBRATION.prevNoise;
      profile.prevThreshold = DEFAULT_CALIBRATION.prevThreshold;
      profile.calibrated = false;
    } else if (!saved.prevSignal) {
      profile.prevSignal = getOppositeNavSignal(profile.primarySignal);
    }
    profile.bidirectionalMigrated = true;
    migrated = true;
  } else if (!profile.prevSignal) {
    profile.prevSignal = 'none';
  }

  // One-time guard: reset overly-sensitive (<0.25 nav / <0.28 select) stored thresholds
  // from earlier light calibrations so micro head-tilts stop misfiring.
  if (!saved.thresholdFloorMigrated) {
    if (
      profile.primaryThreshold < 0.25 ||
      (profile.prevSignal !== 'none' && profile.prevThreshold < 0.25) ||
      profile.secondaryThreshold < 0.28
    ) {
      profile.primaryBaseline = DEFAULT_CALIBRATION.primaryBaseline;
      profile.primaryNoise = DEFAULT_CALIBRATION.primaryNoise;
      profile.primaryThreshold = DEFAULT_CALIBRATION.primaryThreshold;
      profile.prevBaseline = DEFAULT_CALIBRATION.prevBaseline;
      profile.prevNoise = DEFAULT_CALIBRATION.prevNoise;
      profile.prevThreshold = DEFAULT_CALIBRATION.prevThreshold;
      profile.secondaryBaseline = DEFAULT_CALIBRATION.secondaryBaseline;
      profile.secondaryNoise = DEFAULT_CALIBRATION.secondaryNoise;
      profile.secondaryThreshold = DEFAULT_CALIBRATION.secondaryThreshold;
      profile.calibrated = false;
    }
    profile.thresholdFloorMigrated = true;
    migrated = true;
  }

  if (migrated && Object.keys(saved).length > 0) {
    await setRaw(CALIBRATION_KEY, profile);
  }

  return profile;
}

export async function saveCalibration(profile: CalibrationProfile): Promise<void> {
  await setRaw(CALIBRATION_KEY, { ...profile, updatedAt: Date.now() });
}

export async function loadAutoFillProfile(): Promise<UserAutoFillProfile> {
  const saved = await getRaw<Partial<UserAutoFillProfile>>(AUTOFILL_KEY, {});
  return { ...DEFAULT_AUTOFILL, ...saved };
}

export async function saveAutoFillProfile(profile: UserAutoFillProfile): Promise<void> {
  await setRaw(AUTOFILL_KEY, profile);
}

export type DomainFrequencyMap = Record<string, Record<string, number>>;

export async function loadDomainFrequencies(domain: string): Promise<Record<string, number>> {
  const all = await getRaw<DomainFrequencyMap>(DOMAIN_FREQ_KEY, {});
  return all[domain] ?? {};
}

export async function recordActionUsage(domain: string, actionLabel: string): Promise<void> {
  const normalized = actionLabel.trim().toLowerCase();
  if (!normalized || normalized.length > 60) return;
  const all = await getRaw<DomainFrequencyMap>(DOMAIN_FREQ_KEY, {});
  const domainMap = all[domain] ?? {};
  domainMap[normalized] = (domainMap[normalized] ?? 0) + 1;
  all[domain] = domainMap;
  await setRaw(DOMAIN_FREQ_KEY, all);
}

/** Global switch shared by every content-script instance and every new tab. */
export async function loadCompanionEnabled(): Promise<boolean> {
  return getRaw<boolean>(COMPANION_ENABLED_KEY, false);
}

export async function saveCompanionEnabled(enabled: boolean): Promise<void> {
  await setRaw(COMPANION_ENABLED_KEY, enabled);
}

export async function loadVoiceSettings(): Promise<VoiceSettings> {
  const saved = await getRaw<Partial<VoiceSettings>>(VOICE_SETTINGS_KEY, {});
  return {
    mode:
      saved.mode === 'intent' || saved.mode === 'command' || saved.mode === 'dictation'
        ? saved.mode
        : DEFAULT_VOICE_SETTINGS.mode,
    language:
      saved.language === 'vi-VN' || saved.language === 'en-US'
        ? saved.language
        : DEFAULT_VOICE_SETTINGS.language,
    micPermissionGranted: Boolean(saved.micPermissionGranted),
  };
}

export async function saveVoiceSettings(settings: VoiceSettings): Promise<void> {
  await setRaw(VOICE_SETTINGS_KEY, settings);
}

export async function loadUiLanguage(): Promise<UiLanguage> {
  const saved = await getRaw<string | null>(UI_LANGUAGE_KEY, null);
  return saved ? normalizeUiLanguage(saved) : DEFAULT_UI_LANGUAGE;
}

export async function saveUiLanguage(language: UiLanguage): Promise<void> {
  await setRaw(UI_LANGUAGE_KEY, normalizeUiLanguage(language));
}

type CrossNavIntentMap = Record<string, PersistedCrossNavIntent>;

function getTabScopeKey(tabId?: number): string {
  return typeof tabId === 'number' && Number.isInteger(tabId) && tabId >= 0 ? `tab:${tabId}` : 'global';
}

export function isCrossNavIntentMatchingUrl(
  intent: PersistedCrossNavIntent,
  currentUrl?: string
): boolean {
  if (!currentUrl) return true;
  if (!intent.targetUrl) return true;
  try {
    const target = new URL(intent.targetUrl);
    const current = new URL(currentUrl);
    const targetSearchInfo = inspectSearchEnginePage(target.toString());
    const currentSearchInfo = inspectSearchEnginePage(current.toString());

    // Search-engine SERP cross-nav must stay scoped to the active search query (ignore tracking params/redirects,
    // allow Google country-TLD redirects like google.com -> google.com.vn, but reject homepage '/' or different ?q=).
    if (intent.browserActionKind === 'web_search' || targetSearchInfo.isSerp) {
      const sameOrigin = target.origin === current.origin;
      const bothGoogleSearch =
        isGoogleSearchHostname(target.hostname) && isGoogleSearchHostname(current.hostname);
      if (!sameOrigin && !bothGoogleSearch) return false;
      if (!currentSearchInfo.isSerp) return false;
      if (targetSearchInfo.activeQuery) {
        return areSearchQueriesEquivalent(
          targetSearchInfo.activeQuery,
          currentSearchInfo.activeQuery
        );
      }
      return target.pathname === current.pathname && target.search === current.search;
    }

    // Non-SERP destinations: allow same-origin continuation within TTL unless landed on an unrelated SERP
    if (target.origin === current.origin) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * Extension-managed cross-navigation intent state.
 * Preserves the user's high-level goal across page navigations and redirects
 * while forcing fresh DOM re-grounding on every loaded document.
 * Strictly isolated per tabId — tabs can NEVER read or clear another tab's intent.
 */
export async function saveCrossNavIntent(
  intent: Omit<PersistedCrossNavIntent, 'createdAt' | 'expiresAt' | 'regroundedCount'> &
    Partial<Pick<PersistedCrossNavIntent, 'createdAt' | 'expiresAt' | 'regroundedCount'>>,
  now = Date.now(),
  ttlMs = DEFAULT_CROSS_NAV_TTL_MS
): Promise<PersistedCrossNavIntent> {
  const all = await getRaw<CrossNavIntentMap>(CROSS_NAV_INTENT_KEY, {});
  // Prune expired entries opportunistically
  for (const [k, v] of Object.entries(all)) {
    if (!v || typeof v.expiresAt !== 'number' || v.expiresAt <= now) {
      delete all[k];
    }
  }
  const record: PersistedCrossNavIntent = {
    ...intent,
    createdAt: intent.createdAt ?? now,
    expiresAt: intent.expiresAt ?? now + ttlMs,
    regroundedCount: intent.regroundedCount ?? 0,
  };
  all[getTabScopeKey(intent.tabId)] = record;
  await setRaw(CROSS_NAV_INTENT_KEY, all);
  return record;
}

export async function loadCrossNavIntent(
  tabId?: number,
  now = Date.now()
): Promise<PersistedCrossNavIntent | null> {
  const all = await getRaw<CrossNavIntentMap>(CROSS_NAV_INTENT_KEY, {});
  const key = getTabScopeKey(tabId);
  const candidate = all[key];
  if (!candidate) return null;
  if (typeof candidate.expiresAt !== 'number' || candidate.expiresAt <= now) {
    delete all[key];
    await setRaw(CROSS_NAV_INTENT_KEY, all);
    return null;
  }
  return candidate;
}

export async function touchCrossNavIntentReground(
  tabId?: number,
  now = Date.now()
): Promise<PersistedCrossNavIntent | null> {
  const all = await getRaw<CrossNavIntentMap>(CROSS_NAV_INTENT_KEY, {});
  const key = getTabScopeKey(tabId);
  const entry = all[key];
  if (!entry || entry.expiresAt <= now) return null;
  // Limit automatic cross-nav regrounding to prevent unbounded stale persistence across unrelated hops
  if ((entry.regroundedCount ?? 0) >= 3) {
    delete all[key];
    await setRaw(CROSS_NAV_INTENT_KEY, all);
    return null;
  }
  const updated: PersistedCrossNavIntent = {
    ...entry,
    status: 'active_on_target',
    regroundedCount: (entry.regroundedCount ?? 0) + 1,
    expiresAt: now + DEFAULT_CROSS_NAV_TTL_MS,
  };
  all[key] = updated;
  await setRaw(CROSS_NAV_INTENT_KEY, all);
  return updated;
}

export async function clearCrossNavIntent(tabId?: number): Promise<void> {
  const all = await getRaw<CrossNavIntentMap>(CROSS_NAV_INTENT_KEY, {});
  const key = getTabScopeKey(tabId);
  if (key in all) {
    delete all[key];
    await setRaw(CROSS_NAV_INTENT_KEY, all);
  }
}

export async function loadOnboardingState(): Promise<OnboardingState> {
  const saved = await getRaw<Partial<OnboardingState> | null>(ONBOARDING_KEY, null);
  if (saved && typeof saved === 'object') {
    return {
      completed: Boolean(saved.completed),
      skipped: Boolean(saved.skipped),
      completedAt: typeof saved.completedAt === 'number' ? saved.completedAt : undefined,
    };
  }
  // Returning users who already calibrated or saved settings skip first-run setup automatically
  const cal = await getRaw<Partial<CalibrationProfile> | null>(CALIBRATION_KEY, null);
  if (cal && typeof cal.updatedAt === 'number' && cal.updatedAt > 0) {
    return { completed: true, skipped: false, completedAt: cal.updatedAt };
  }
  return { completed: false, skipped: false };
}

export async function saveOnboardingState(state: OnboardingState): Promise<void> {
  await setRaw(ONBOARDING_KEY, state);
}

export async function loadCameraConsentGranted(): Promise<boolean> {
  return getRaw<boolean>(CAMERA_CONSENT_KEY, false);
}

export async function saveCameraConsentGranted(granted: boolean): Promise<void> {
  await setRaw(CAMERA_CONSENT_KEY, granted);
}

export async function saveRequestedSidepanelView(view: 'home' | 'setup' | 'settings' | null): Promise<void> {
  await setRaw(REQUESTED_VIEW_KEY, view);
}

export async function consumeRequestedSidepanelView(): Promise<'home' | 'setup' | 'settings' | null> {
  const view = await getRaw<'home' | 'setup' | 'settings' | null>(REQUESTED_VIEW_KEY, null);
  if (view) {
    await setRaw(REQUESTED_VIEW_KEY, null);
  }
  return view;
}

export async function loadLlmConsentSettings(): Promise<LlmConsentPolicySettings> {
  const saved = await getRaw<Partial<LlmConsentPolicySettings> | null>(LLM_CONSENT_KEY, null);
  if (!saved || typeof saved !== 'object') {
    return { ...DEFAULT_LLM_CONSENT_SETTINGS };
  }
  const hasStoredUrl = typeof saved.backendProxyUrl === 'string' && saved.backendProxyUrl.trim().length > 0;
  if (!hasStoredUrl) {
    return {
      backendSemanticEnabled: saved.backendSemanticEnabled === true,
      backendProxyUrl: DEFAULT_LLM_CONSENT_SETTINGS.backendProxyUrl,
    };
  }
  const canonicalUrl = validateAndCanonicalizeBackendEndpointUrl(saved.backendProxyUrl);
  if (!canonicalUrl) {
    // Fail closed if persisted proxy URL is malformed, insecure, secret-bearing, or a direct LLM host
    return {
      backendSemanticEnabled: false,
      backendProxyUrl: '',
    };
  }
  return {
    backendSemanticEnabled: saved.backendSemanticEnabled === true,
    backendProxyUrl: canonicalUrl,
  };
}

export async function saveLlmConsentSettings(
  settings: Partial<LlmConsentPolicySettings>
): Promise<LlmConsentPolicySettings> {
  const current = await loadLlmConsentSettings();
  let nextProxyUrl = current.backendProxyUrl || DEFAULT_LLM_CONSENT_SETTINGS.backendProxyUrl;
  if (settings.backendProxyUrl !== undefined) {
    const canonical = validateAndCanonicalizeBackendEndpointUrl(settings.backendProxyUrl);
    if (!canonical) {
      throw new Error('invalid_or_insecure_backend_endpoint');
    }
    nextProxyUrl = canonical;
  }
  const next: LlmConsentPolicySettings = {
    backendSemanticEnabled:
      typeof settings.backendSemanticEnabled === 'boolean'
        ? settings.backendSemanticEnabled
        : current.backendSemanticEnabled,
    backendProxyUrl: nextProxyUrl,
  };
  await setRaw(LLM_CONSENT_KEY, next);
  return next;
}

