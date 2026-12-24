import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  WebSpeechVoiceController,
  type SpeechRecognitionLike,
} from '../src/shared/voiceController';
import {
  VoiceInteractionCoordinator,
  type VoiceExecutionContext,
} from '../src/content/voiceCoordinator';
import {
  compileDeterministicIntent,
  isSensitivePageForLlm,
  redactDomSnapshotForLLM,
  scrubOutboundPii,
  validateIntentPlan,
} from '../src/shared/intentCompiler';
import {
  DEFAULT_LLM_BACKEND_POLICY,
  LlmBudgetGuard,
  MockLlmIntentAdapter,
  SecureBackendLlmAdapter,
  buildSecureBackendRequest,
  evaluateOutboundPrivacyGate,
  resolveIntentWithFallback,
} from '../src/shared/llmAdapter';
import { routeUserIntent } from '../src/shared/intentRouter';
import {
  DEFAULT_AUTOFILL,
  clearCrossNavIntent,
  isCrossNavIntentMatchingUrl,
  loadAutoFillProfile,
  loadCrossNavIntent,
  saveCrossNavIntent,
  touchCrossNavIntentReground,
} from '../src/shared/storage';
import { BrowserConfirmationStore } from '../src/background/intentAuthorization';
import { handleBackgroundMessage } from '../src/background/serviceWorker';
import type { DomSnapshot, IntentPlan, LlmIntentAdapter } from '../src/shared/intentTypes';
import type { VoiceTranscriptEnvelope } from '../src/shared/voiceTypes';

function withMockChromeStorage<T>(fn: (store: Record<string, unknown>) => Promise<T>): Promise<T> {
  const previousChrome = (globalThis as { chrome?: unknown }).chrome;
  const store: Record<string, unknown> = {};
  (globalThis as { chrome?: unknown }).chrome = {
    storage: {
      local: {
        get: async (key: string) => ({ [key]: store[key] }),
        set: async (values: Record<string, unknown>) => Object.assign(store, values),
      },
    },
  };
  return fn(store).finally(() => {
    if (previousChrome === undefined) delete (globalThis as { chrome?: unknown }).chrome;
    else (globalThis as { chrome?: unknown }).chrome = previousChrome;
  });
}

function makeBaseSnapshot(overrides: Partial<DomSnapshot> = {}): DomSnapshot {
  return {
    snapshotId: 'snap-base-1',
    tabScopeId: 'tab-scope-1',
    url: 'https://shop.example.test/products',
    origin: 'https://shop.example.test',
    pathname: '/products',
    title: 'TechShop — Tai nghe & Bàn phím',
    capturedAt: 1000,
    headings: ['Sản phẩm nổi bật'],
    actions: [
      {
        nudgeId: 'n-search-input',
        kind: 'input',
        label: 'Tìm sản phẩm (Tai nghe, Bàn phím)',
        rawLabel: 'Tìm sản phẩm (Tai nghe, Bàn phím)',
        category: 'search',
        fieldRole: 'search',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'n-search-btn',
        kind: 'button',
        label: 'Tìm kiếm',
        rawLabel: 'Tìm kiếm',
        category: 'search',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'n-f1-name',
        kind: 'input',
        label: 'Họ tên người nhận',
        rawLabel: 'Họ tên người nhận',
        category: 'form',
        formId: 'form-checkout',
        fieldRole: 'fullName',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'n-f1-submit',
        kind: 'button',
        label: 'Gửi đơn hàng',
        rawLabel: 'Gửi đơn hàng',
        category: 'risky',
        formId: 'form-checkout',
        filled: false,
        disabled: false,
        isRisky: true,
      },
      {
        nudgeId: 'n-f2-note',
        kind: 'input',
        label: 'Ghi chú đơn khác',
        rawLabel: 'Ghi chú đơn khác',
        category: 'form',
        formId: 'form-other',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'n-f2-submit',
        kind: 'button',
        label: 'Xóa biểu mẫu khác',
        rawLabel: 'Xóa biểu mẫu khác',
        category: 'risky',
        formId: 'form-other',
        filled: false,
        disabled: false,
        isRisky: true,
      },
    ],
    ...overrides,
  };
}

function makeCoordinatorHarness() {
  const calls = {
    motions: [] as string[],
    goals: [] as string[],
    dictated: [] as string[],
    riskConfirmed: 0,
    cancelled: 0,
    corrected: 0,
    stopped: 0,
    pickerOpened: 0,
    modesSwitched: [] as string[],
  };
  const coordinator = new VoiceInteractionCoordinator({
    onSetIntentGoal: (goal) => {
      calls.goals.push(goal);
    },
    onMotionCommand: (cmd) => {
      calls.motions.push(cmd);
    },
    onOpenIntentPicker: () => {
      calls.pickerOpened++;
    },
    onClearIntent: () => {},
    onConfirmRisky: () => {
      calls.riskConfirmed++;
    },
    onCancelPendingVoice: () => {
      calls.cancelled++;
    },
    onCorrectLastVoice: () => {
      calls.corrected++;
    },
    onStopListening: () => {
      calls.stopped++;
    },
    onSwitchVoiceMode: (mode) => {
      calls.modesSwitched.push(mode);
    },
    onDictateText: (text) => {
      calls.dictated.push(text);
      return true;
    },
    onNotify: () => {},
  });
  return { coordinator, calls };
}

function makeVoiceCtx(overrides: Partial<VoiceExecutionContext> = {}): VoiceExecutionContext {
  return {
    enabled: true,
    sleeping: false,
    tabScopeId: 'tab-A',
    currentUrl: 'https://shop.example.test/a',
    activeSessionId: 'voice-sess-A',
    activeVoiceMode: 'command',
    viewMode: 'home',
    focusIndex: 0,
    confirmGateOpenedAt: 0,
    hasSelectedDictationTarget: true,
    selectedDictationTargetConnected: true,
    selectedDictationTargetSensitive: false,
    selectedDictationTargetReadOnly: false,
    selectedDictationTargetNudgeId: 'field-1',
    selectedDictationTargetSnapshotId: 'snap-1',
    currentSnapshotId: 'snap-1',
    ...overrides,
  };
}

// =============================================================================
// 1. P0 — VOICE CAPTURE BINDING & FAIL-CLOSED COORDINATION
// =============================================================================

test('P0 Voice: binds target tab, mode, URL, and dictation target at capture start and rejects delayed drift', async () => {
  let recInstance: SpeechRecognitionLike | null = null;
  class MockSpeechRecognition implements SpeechRecognitionLike {
    lang = 'vi-VN';
    continuous = true;
    interimResults = true;
    maxAlternatives = 1;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((ev: { error: string; message?: string }) => void) | null = null;
    onresult: ((ev: unknown) => void) | null = null;
    onspeechstart: (() => void) | null = null;
    onspeechend: (() => void) | null = null;
    start() {
      recInstance = this;
      this.onstart?.();
    }
    stop() {
      this.onend?.();
    }
    abort() {
      this.onend?.();
    }
  }

  let currentCtx = {
    tabId: 101,
    tabScopeId: 'tab-A',
    url: 'https://shop.example.test/a',
    dictationTargetNudgeId: 'field-1',
    dictationTargetSnapshotId: 'snap-1',
  };

  const emitted: VoiceTranscriptEnvelope[] = [];
  const ctrl = new WebSpeechVoiceController(
    {
      onStatusChange: () => {},
      onFinalTranscript: (env) => emitted.push(env),
      resolveTargetContext: () => ({ ...currentCtx }),
    },
    MockSpeechRecognition
  );
  ctrl.setPermissionGranted(true);
  ctrl.setMode('dictation');
  assert.equal(ctrl.start().ok, true);
  assert.ok(recInstance);

  // User starts speaking while in Tab A, dictation mode, field-1
  (recInstance as SpeechRecognitionLike).onspeechstart?.();

  // Before final result arrives, user switches tab, URL, mode, and focused dictation field!
  currentCtx = {
    tabId: 202,
    tabScopeId: 'tab-B',
    url: 'https://bank.example.test/transfer',
    dictationTargetNudgeId: 'field-2',
    dictationTargetSnapshotId: 'snap-2',
  };
  ctrl.setMode('command');

  (recInstance as SpeechRecognitionLike).onresult?.({
    resultIndex: 0,
    results: [
      {
        isFinal: true,
        length: 1,
        // Confidence intentionally omitted -> must NOT default to 0.9
        0: { transcript: 'đây là văn bản cũ' },
      },
    ],
  });

  assert.equal(emitted.length, 1);
  const env = emitted[0];
  assert.equal(env.targetTabId, 101);
  assert.equal(env.targetTabScopeId, 'tab-A');
  assert.equal(env.targetUrl, 'https://shop.example.test/a');
  assert.equal(env.mode, 'dictation');
  assert.equal(env.capturedDictationTargetNudgeId, 'field-1');
  assert.equal(env.capturedDictationTargetSnapshotId, 'snap-1');
  assert.equal(env.confidence, 0);
  assert.equal(env.confidenceMissing, true);

  // Coordinator rejects delivery against drifted context across mode/tab/URL/field
  const { coordinator, calls } = makeCoordinatorHarness();
  const modeDrift = await coordinator.processEnvelope(
    env,
    makeVoiceCtx({
      activeSessionId: env.sessionId,
      activeVoiceMode: 'command',
      tabScopeId: 'tab-A',
      currentUrl: 'https://shop.example.test/a',
    }),
    env.capturedAt + 200
  );
  assert.equal(modeDrift.accepted, false);
  assert.equal(modeDrift.reason, 'mode_mismatch');

  const tabDrift = await coordinator.processEnvelope(
    env,
    makeVoiceCtx({
      activeSessionId: env.sessionId,
      activeVoiceMode: 'dictation',
      tabScopeId: 'tab-B',
      currentUrl: 'https://shop.example.test/a',
    }),
    env.capturedAt + 200
  );
  assert.equal(tabDrift.accepted, false);
  assert.equal(tabDrift.reason, 'tab_scope_mismatch');

  const urlDrift = await coordinator.processEnvelope(
    env,
    makeVoiceCtx({
      activeSessionId: env.sessionId,
      activeVoiceMode: 'dictation',
      tabScopeId: 'tab-A',
      currentUrl: 'https://shop.example.test/other',
    }),
    env.capturedAt + 200
  );
  assert.equal(urlDrift.accepted, false);
  assert.equal(urlDrift.reason, 'url_mismatch');

  const fieldDrift = await coordinator.processEnvelope(
    env,
    makeVoiceCtx({
      activeSessionId: env.sessionId,
      activeVoiceMode: 'dictation',
      tabScopeId: 'tab-A',
      currentUrl: 'https://shop.example.test/a',
      selectedDictationTargetNudgeId: 'field-2',
      selectedDictationTargetSnapshotId: 'snap-1',
    }),
    env.capturedAt + 200
  );
  assert.equal(fieldDrift.accepted, false);
  assert.equal(fieldDrift.reason, 'dictation_target_changed');
  assert.equal(calls.dictated.length, 0);

  ctrl.stop();
});

test('P0 Voice: blocks stale pre-gate confirm, inactive session, low/missing confidence consequential actions, and routes repair via dedicated path', async () => {
  const { coordinator, calls } = makeCoordinatorHarness();
  const baseEnv: VoiceTranscriptEnvelope = {
    utteranceId: 'u-voice-1',
    transcript: 'xác nhận',
    confidence: 0.92,
    isFinal: true,
    language: 'vi-VN',
    mode: 'command',
    sessionId: 'voice-sess-A',
    targetTabScopeId: 'tab-A',
    targetUrl: 'https://shop.example.test/a',
    capturedAt: 10_000,
  };

  // 1. No active recognition session (no 'sim-session' fallback!)
  const noSession = await coordinator.processEnvelope(
    { ...baseEnv, sessionId: 'sim-session' },
    makeVoiceCtx({ activeSessionId: null }),
    10_200
  );
  assert.equal(noSession.accepted, false);
  assert.equal(noSession.reason, 'session_mismatch');

  // 2. Utterance captured BEFORE confirm gate opened cannot confirm risky gate
  const preGate = await coordinator.processEnvelope(
    { ...baseEnv, capturedAt: 9_500 },
    makeVoiceCtx({ viewMode: 'confirm_risk', confirmGateOpenedAt: 10_000 }),
    10_300
  );
  assert.equal(preGate.accepted, false);
  assert.equal(preGate.reason, 'stale_before_confirm_gate');
  assert.equal(calls.riskConfirmed, 0);

  // 3. Low-confidence AND missing-confidence consequential speech blocked
  const lowConfConfirm = await coordinator.processEnvelope(
    { ...baseEnv, utteranceId: 'u-low-1', confidence: 0.45, capturedAt: 10_500 },
    makeVoiceCtx({ viewMode: 'confirm_risk', confirmGateOpenedAt: 10_000 }),
    10_600
  );
  assert.equal(lowConfConfirm.accepted, false);
  assert.equal(lowConfConfirm.reason, 'low_confidence_consequential_blocked');

  const missingConfConfirm = await coordinator.processEnvelope(
    { ...baseEnv, utteranceId: 'u-missing-1', confidence: 0, confidenceMissing: true, capturedAt: 10_700 },
    makeVoiceCtx({ viewMode: 'confirm_risk', confirmGateOpenedAt: 10_000 }),
    10_800
  );
  assert.equal(missingConfConfirm.accepted, false);
  assert.equal(missingConfConfirm.reason, 'low_confidence_consequential_blocked');

  const lowConfCloseTab = await coordinator.processEnvelope(
    {
      ...baseEnv,
      utteranceId: 'u-close-low',
      transcript: 'close tab',
      language: 'en-US',
      confidence: 0.5,
      capturedAt: 10_900,
    },
    makeVoiceCtx(),
    11_000
  );
  assert.equal(lowConfCloseTab.accepted, false);
  assert.equal(lowConfCloseTab.reason, 'low_confidence_consequential_blocked');
  assert.equal(calls.riskConfirmed, 0);
  assert.equal(calls.goals.length, 0);

  // 4. Manual UI repair buttons work via dedicated handleManualRepairAction (NOT fake VOICE_TRANSCRIPT)
  const repairNoGate = await coordinator.handleManualRepairAction('confirm', makeVoiceCtx());
  assert.equal(repairNoGate.accepted, false);
  assert.equal(repairNoGate.reason, 'no_active_confirmation');

  const repairRisk = await coordinator.handleManualRepairAction(
    'confirm',
    makeVoiceCtx({ viewMode: 'confirm_risk', activeSessionId: null })
  );
  assert.equal(repairRisk.accepted, true);
  assert.equal(repairRisk.reason, 'confirmed_risk_gate');
  assert.equal(calls.riskConfirmed, 1);

  const repairCancel = await coordinator.handleManualRepairAction('cancel', makeVoiceCtx());
  assert.equal(repairCancel.accepted, true);
  assert.equal(calls.cancelled, 1);
});

// =============================================================================
// 2. P0 — PRIVACY & OUTBOUND LLM PROTECTION
// =============================================================================

test('P0 Privacy: scrubs synthetic PII across ALL catalog/request fields and enforces consent + sensitive-page gates', async () => {
  assert.equal(DEFAULT_LLM_BACKEND_POLICY.liveCallsEnabled, false);
  assert.equal(DEFAULT_LLM_BACKEND_POLICY.userConsentGranted, false);

  const piiSnap: DomSnapshot = {
    snapshotId: 'snap-pii-1',
    tabScopeId: 'tab-pii-1',
    url: 'https://alice:topsecret@portal.example.test/users/C:\\Users\\alice\\orders/123456789?token=secret',
    origin: 'https://alice:topsecret@portal.example.test',
    pathname: '/C:\\Users\\alice\\orders/987654321',
    title: 'Hồ sơ alice.nguyen+vip@example.com — 0912345678',
    capturedAt: 1000,
    headings: ['Liên hệ +84 912-345-678', 'Token sk-secretkey1234567890'],
    actions: [
      {
        nudgeId: 'n-sel-account',
        kind: 'select',
        label: 'Chọn hồ sơ alice.nguyen+vip@example.com',
        rawLabel: 'Chọn hồ sơ alice.nguyen+vip@example.com',
        category: 'form',
        fieldRole: 'email',
        filled: false,
        disabled: false,
        isRisky: false,
        options: [
          { index: 0, value: 'v1', label: 'alice.nguyen+vip@example.com', selected: true, disabled: false },
          { index: 1, value: 'v2', label: '0912345678', selected: false, disabled: false },
        ],
      },
      {
        nudgeId: 'n-btn-doc',
        kind: 'button',
        label: 'Mở C:\\Users\\alice\\docs và gọi (028) 3822-1234',
        rawLabel: 'Mở C:\\Users\\alice\\docs và gọi (028) 3822-1234',
        category: 'action',
        filled: false,
        disabled: false,
        isRisky: false,
      },
    ],
  };

  const redacted = redactDomSnapshotForLLM(piiSnap);
  const reqPayload = buildSecureBackendRequest({
    rawGoal: 'gửi tới alice.nguyen+vip@example.com số +84 912 345 678 sk-secretkey1234567890',
    catalog: redacted,
  });
  const serialized = JSON.stringify(reqPayload);

  for (const leak of [
    'alice.nguyen+vip@example.com',
    '0912345678',
    '912-345-678',
    '912 345 678',
    '3822-1234',
    'sk-secretkey1234567890',
    'alice:topsecret',
    '\\Users\\alice',
    '987654321',
  ]) {
    assert.equal(serialized.includes(leak), false, `Outbound LLM payload leaked PII/secret: ${leak}`);
  }
  assert.equal(scrubOutboundPii('https://user:pass@site.test'), 'https://site.test');
  assert.equal(redacted.actions[0].options, undefined, 'Personal select options must be stripped');

  // Consent missing -> blocked even if liveCallsEnabled: true
  let transportCalls = 0;
  const unconsentedAdapter = new SecureBackendLlmAdapter(
    {
      liveCallsEnabled: true,
      userConsentGranted: false,
      backendProxyUrl: 'https://proxy.example.test/v1/intent',
    },
    async () => {
      transportCalls++;
      return { schemaVersion: '1.0', routeHint: 'page_intent', rankedActions: [], proposedPlan: null };
    }
  );
  const shopSnap = makeBaseSnapshot();
  const unconsentedPlan = await resolveIntentWithFallback('tìm tai nghe', shopSnap, unconsentedAdapter);
  assert.equal(transportCalls, 0);
  assert.equal(unconsentedPlan.source, 'deterministic');
  assert.equal(new LlmBudgetGuard({ ...DEFAULT_LLM_BACKEND_POLICY, liveCallsEnabled: true }).canRequest().ok, false);

  // Sensitive pages (file://, /login, /checkout with CVV) blocked even with liveCallsEnabled + consent
  const sensitiveLoginSnap = makeBaseSnapshot({
    url: 'https://auth.example.test/login',
    origin: 'https://auth.example.test',
    pathname: '/login',
    title: 'Đăng nhập tài khoản',
    actions: [
      {
        nudgeId: 'pw',
        kind: 'input',
        label: 'Mật khẩu',
        rawLabel: 'Mật khẩu',
        category: 'form',
        filled: false,
        disabled: false,
        isRisky: false,
      },
    ],
  });
  assert.equal(isSensitivePageForLlm(sensitiveLoginSnap).sensitive, true);
  assert.equal(
    isSensitivePageForLlm(makeBaseSnapshot({ url: 'file:///C:/secret.html', origin: 'file://' })).sensitive,
    true
  );

  const consentedAdapter = new SecureBackendLlmAdapter(
    {
      liveCallsEnabled: true,
      userConsentGranted: true,
      backendProxyUrl: 'https://proxy.example.test/v1/intent',
    },
    async () => {
      transportCalls++;
      return { schemaVersion: '1.0', routeHint: 'page_intent', rankedActions: [], proposedPlan: null };
    }
  );
  const gateRes = evaluateOutboundPrivacyGate(redactDomSnapshotForLLM(sensitiveLoginSnap), consentedAdapter.policy);
  assert.equal(gateRes.ok, false);
  assert.match(gateRes.ok ? '' : gateRes.reason, /^sensitive_page_blocked:/);

  const sensitivePlan = await resolveIntentWithFallback('điền form', sensitiveLoginSnap, consentedAdapter);
  assert.equal(transportCalls, 0, 'Must NEVER transmit sensitive pages even with consent');
  assert.equal(sensitivePlan.source, 'deterministic');

  // Even MockLlmIntentAdapter is bypassed locally on sensitive pages
  const sensitiveMockFallback = await resolveIntentWithFallback(
    'đồ bàn làm việc tiết kiệm',
    sensitiveLoginSnap,
    new MockLlmIntentAdapter()
  );
  assert.equal(sensitiveMockFallback.source, 'deterministic');
});

// =============================================================================
// 3. P0 — BACKGROUND AUTHORIZATION, CONFIRMATION TOKENS, CROSS-TAB ISOLATION
// =============================================================================

test('P0 Background Auth: enforces sender identity, blocks cross-tab actions, requires single-use dwell-checked token for close_tab, and isolates cross-nav storage', async () => {
  await withMockChromeStorage(async () => {
    const store = new BrowserConfirmationStore(30_000, 250);
    let clock = 10_000;
    const removedTabs: number[] = [];
    const tabsApi = {
      get: async (tabId: number) => ({ id: tabId, index: 0, windowId: 1, url: 'https://shop.example.test/' }),
      query: async () => [{ id: 12, index: 0, windowId: 1, url: 'https://shop.example.test/' }],
      update: async () => ({}),
      create: async () => ({}),
      remove: async (tabId: number) => {
        removedTabs.push(tabId);
      },
    } as unknown as typeof chrome.tabs;

    const deps = {
      runtimeId: 'ext-nudge-id',
      extensionBaseUrl: 'chrome-extension://ext-nudge-id/',
      confirmationStore: store,
      tabsApi,
      now: () => clock,
    };

    // 1. Untrusted runtime ID rejected
    const badRuntime = await handleBackgroundMessage(
      { type: 'EXECUTE_BROWSER_INTENT', browserAction: { kind: 'tab_navigation', label: 'Mở tab', tabOperation: 'new_tab', requiresConfirmation: false } },
      { id: 'evil-ext-id', tab: { id: 12, url: 'https://shop.example.test/' } },
      deps
    );
    assert.equal(badRuntime.ok, false);
    assert.equal(badRuntime.reason, 'untrusted_sender_runtime');

    // 2. Non-extension page without sender.tab rejected
    const nonExtSender = await handleBackgroundMessage(
      { type: 'GET_CROSS_NAV_INTENT' },
      { id: 'ext-nudge-id', url: 'https://evil.example.test/' },
      deps
    );
    assert.equal(nonExtSender.ok, false);
    assert.equal(nonExtSender.reason, 'untrusted_extension_page_sender');

    // 3. Content script attempting cross-tab control (tab 12 trying to touch tab 99) blocked
    const crossTabExec = await handleBackgroundMessage(
      {
        type: 'EXECUTE_BROWSER_INTENT',
        tabId: 99,
        browserAction: { kind: 'tab_navigation', label: 'Đóng tab', tabOperation: 'close_tab', requiresConfirmation: false },
      },
      { id: 'ext-nudge-id', tab: { id: 12, url: 'https://shop.example.test/' } },
      deps
    );
    assert.equal(crossTabExec.ok, false);
    assert.equal(crossTabExec.reason, 'cross_tab_forbidden');

    // 4. Forged requiresConfirmation: false on close_tab WITHOUT token is rejected server-side
    const noTokenClose = await handleBackgroundMessage(
      {
        type: 'EXECUTE_BROWSER_INTENT',
        browserAction: { kind: 'tab_navigation', label: 'Đóng tab', tabOperation: 'close_tab', requiresConfirmation: false },
      },
      { id: 'ext-nudge-id', tab: { id: 12, url: 'https://shop.example.test/' } },
      deps
    );
    assert.equal(noTokenClose.ok, false);
    assert.equal(noTokenClose.reason, 'confirmation_token_required');
    assert.equal(removedTabs.length, 0);

    // 5. Token prepared for tab 12 enforces dwell (>=250ms), single-use, tab match, and TTL
    const prep1 = await handleBackgroundMessage(
      {
        type: 'PREPARE_BROWSER_ACTION_CONFIRMATION',
        browserAction: { kind: 'tab_navigation', label: 'Đóng tab', tabOperation: 'close_tab', requiresConfirmation: true },
      },
      { id: 'ext-nudge-id', tab: { id: 12, url: 'https://shop.example.test/' } },
      deps
    );
    assert.equal(prep1.ok, true);
    const tokenTooFast = String(prep1.confirmationToken);

    // Too fast (<250ms) -> rejected AND token consumed
    clock += 100;
    const fastTry = await handleBackgroundMessage(
      {
        type: 'EXECUTE_BROWSER_INTENT',
        confirmationToken: tokenTooFast,
        browserAction: { kind: 'tab_navigation', label: 'Đóng tab', tabOperation: 'close_tab', requiresConfirmation: true },
      },
      { id: 'ext-nudge-id', tab: { id: 12, url: 'https://shop.example.test/' } },
      deps
    );
    assert.equal(fastTry.ok, false);
    assert.equal(fastTry.reason, 'confirmation_dwell_not_met');

    // Prepare fresh token for tab 12, try consuming from tab 13 -> rejected (tab mismatch)
    const prep2 = await handleBackgroundMessage(
      {
        type: 'PREPARE_BROWSER_ACTION_CONFIRMATION',
        browserAction: { kind: 'tab_navigation', label: 'Đóng tab', tabOperation: 'close_tab', requiresConfirmation: true },
      },
      { id: 'ext-nudge-id', tab: { id: 12, url: 'https://shop.example.test/' } },
      deps
    );
    clock += 400;
    const wrongTabTry = await handleBackgroundMessage(
      {
        type: 'EXECUTE_BROWSER_INTENT',
        confirmationToken: String(prep2.confirmationToken),
        browserAction: { kind: 'tab_navigation', label: 'Đóng tab', tabOperation: 'close_tab', requiresConfirmation: true },
      },
      { id: 'ext-nudge-id', tab: { id: 13, url: 'https://other.example.test/' } },
      deps
    );
    assert.equal(wrongTabTry.ok, false);
    assert.equal(wrongTabTry.reason, 'confirmation_token_tab_mismatch');

    // Prepare fresh token for tab 12, wait >=250ms, execute once -> closes tab 12; replay fails
    const prep3 = await handleBackgroundMessage(
      {
        type: 'PREPARE_BROWSER_ACTION_CONFIRMATION',
        browserAction: { kind: 'tab_navigation', label: 'Đóng tab', tabOperation: 'close_tab', requiresConfirmation: true },
      },
      { id: 'ext-nudge-id', tab: { id: 12, url: 'https://shop.example.test/' } },
      deps
    );
    clock += 300;
    const validClose = await handleBackgroundMessage(
      {
        type: 'EXECUTE_BROWSER_INTENT',
        confirmationToken: String(prep3.confirmationToken),
        browserAction: { kind: 'tab_navigation', label: 'Đóng tab', tabOperation: 'close_tab', requiresConfirmation: true },
      },
      { id: 'ext-nudge-id', tab: { id: 12, url: 'https://shop.example.test/' } },
      deps
    );
    assert.equal(validClose.ok, true);
    assert.deepEqual(removedTabs, [12]);

    const replayClose = await handleBackgroundMessage(
      {
        type: 'EXECUTE_BROWSER_INTENT',
        confirmationToken: String(prep3.confirmationToken),
        browserAction: { kind: 'tab_navigation', label: 'Đóng tab', tabOperation: 'close_tab', requiresConfirmation: true },
      },
      { id: 'ext-nudge-id', tab: { id: 12, url: 'https://shop.example.test/' } },
      deps
    );
    assert.equal(replayClose.ok, false);
    assert.equal(replayClose.reason, 'confirmation_token_invalid_or_used');

    // 6. Cross-nav per-tab isolation: no global fallback leak across tabs & unrelated URL clears intent
    await saveCrossNavIntent(
      {
        id: 'cnav-global',
        preservedGoal: 'bàn phím cơ',
        rawGoal: 'tìm bàn phím cơ',
        routeKind: 'browser_intent',
        browserActionKind: 'web_search',
        targetUrl: 'https://www.google.com/search?q=ban+phim+co',
        status: 'pending_navigation',
      },
      clock
    );
    await saveCrossNavIntent(
      {
        id: 'cnav-tab-10',
        preservedGoal: 'tai nghe không dây',
        rawGoal: 'tìm tai nghe không dây',
        routeKind: 'browser_intent',
        browserActionKind: 'web_search',
        tabId: 10,
        targetUrl: 'https://www.google.com/search?q=tai+nghe',
        status: 'pending_navigation',
      },
      clock
    );
    assert.equal(await loadCrossNavIntent(20, clock + 100), null, 'Tab 20 must NOT inherit global or Tab 10 intent');
    assert.equal(isCrossNavIntentMatchingUrl((await loadCrossNavIntent(10, clock + 100))!, 'https://unrelated.example.org/'), false);

    // Unrelated navigation on Tab 10 via GET_CROSS_NAV_INTENT clears and returns null
    const unrelatedNav = await handleBackgroundMessage(
      { type: 'GET_CROSS_NAV_INTENT' },
      { id: 'ext-nudge-id', tab: { id: 10, url: 'https://unrelated.example.org/' } },
      deps
    );
    assert.equal(unrelatedNav.ok, true);
    assert.equal(unrelatedNav.crossNavIntent, null);
    assert.equal(await loadCrossNavIntent(10, clock + 200), null);

    // Max 3 reground touches auto-clears
    await saveCrossNavIntent(
      {
        id: 'cnav-tab-11',
        preservedGoal: 'chuột công thái học',
        rawGoal: 'chuột công thái học',
        routeKind: 'browser_intent',
        browserActionKind: 'open_website',
        tabId: 11,
        targetUrl: 'https://shop.example.test/',
        status: 'pending_navigation',
      },
      clock
    );
    assert.equal((await touchCrossNavIntentReground(11, clock + 10))?.regroundedCount, 1);
    assert.equal((await touchCrossNavIntentReground(11, clock + 20))?.regroundedCount, 2);
    assert.equal((await touchCrossNavIntentReground(11, clock + 30))?.regroundedCount, 3);
    assert.equal(await touchCrossNavIntentReground(11, clock + 40), null);
    await clearCrossNavIntent(undefined);
  });
});

// =============================================================================
// 4. P0 — INTENT VALIDATION: tabScopeId, RUNTIME SCHEMA, FORM MEMBERSHIP
// =============================================================================

test('P0 Intent Validation: enforces tabScopeId, strict runtime schema, formId membership, and external adapter scoping', async () => {
  const snap = makeBaseSnapshot();

  // 1. tabScopeId mismatch rejected even if snapshotId & documentUrl match
  const wrongTabScope = validateIntentPlan(
    {
      id: 'p-wrong-tab',
      snapshotId: snap.snapshotId,
      tabScopeId: 'tab-scope-OTHER',
      documentUrl: snap.url,
      rawGoal: 'tìm tai nghe',
      taskFamily: 'search_filter',
      source: 'llm_adapter',
      confidence: 0.9,
      summary: 'Cross tab attempt',
      steps: [
        {
          id: 's1',
          type: 'fill_input',
          targetNudgeId: 'n-search-input',
          expectedKind: 'input',
          expectedRawLabel: 'Tìm sản phẩm (Tai nghe, Bàn phím)',
          label: 'Tìm sản phẩm (Tai nghe, Bàn phím)',
          suggestedValue: 'tai nghe',
          valueSource: 'goal_query',
          autoApplySafe: false,
          status: 'ready',
        },
      ],
      clarifications: [],
      quickChips: [],
      resultPreviewIds: [],
      warnings: [],
      rejectedStepReasons: [],
    },
    snap
  );
  assert.equal(wrongTabScope.steps.length, 0);
  assert.equal(wrongTabScope.confidence, 0);

  // 2. Non-object / malformed runtime schemas rejected gracefully
  const nullPlan = validateIntentPlan(null as unknown as IntentPlan, snap);
  assert.equal(nullPlan.taskFamily, 'ambiguous');
  assert.equal(nullPlan.steps.length, 0);

  const badTypesPlan = validateIntentPlan(
    {
      id: 'p-bad-types',
      snapshotId: snap.snapshotId,
      tabScopeId: snap.tabScopeId,
      documentUrl: snap.url,
      rawGoal: 'test',
      taskFamily: 'search_filter',
      source: 'llm_adapter',
      confidence: 0.9,
      summary: 'Bad field types',
      steps: [
        {
          id: 's-bad-fill',
          type: 'fill_input',
          targetNudgeId: 'n-search-input',
          expectedKind: 'input',
          expectedRawLabel: 'Tìm sản phẩm',
          label: 'Tìm sản phẩm',
          suggestedValue: 12345 as unknown as string,
          valueSource: 'goal_query',
          autoApplySafe: false,
          status: 'ready',
        },
        {
          id: 's-wrong-kind',
          type: 'trigger_action',
          targetNudgeId: 'n-search-btn',
          expectedKind: 'link',
          expectedRawLabel: 'Tìm kiếm',
          label: 'Tìm kiếm',
          requiresConfirmation: false,
          status: 'ready',
        },
      ],
      clarifications: [],
      quickChips: [],
      resultPreviewIds: [],
      warnings: [],
      rejectedStepReasons: [],
    },
    snap
  );
  assert.equal(badTypesPlan.steps.length, 0);
  assert.ok(badTypesPlan.rejectedStepReasons.length >= 2);

  // 3. review_form strips fields and submitNudgeId belonging to a different formId
  const crossFormPlan = validateIntentPlan(
    {
      id: 'p-cross-form',
      snapshotId: snap.snapshotId,
      tabScopeId: snap.tabScopeId,
      documentUrl: snap.url,
      rawGoal: 'điền biểu mẫu',
      taskFamily: 'form_complete',
      source: 'llm_adapter',
      confidence: 0.9,
      summary: 'Cross-form injection',
      steps: [
        {
          id: 's-review',
          type: 'review_form',
          formId: 'form-checkout',
          label: 'Kiểm tra form',
          fieldNudgeIds: ['n-f1-name', 'n-f2-note'],
          submitNudgeId: 'n-f2-submit',
          status: 'ready',
        },
      ],
      clarifications: [],
      quickChips: [],
      resultPreviewIds: [],
      warnings: [],
      rejectedStepReasons: [],
    },
    snap
  );
  assert.equal(crossFormPlan.steps.length, 1);
  const reviewStep = crossFormPlan.steps[0];
  assert.equal(reviewStep.type, 'review_form');
  if (reviewStep.type === 'review_form') {
    assert.deepEqual(reviewStep.fieldNudgeIds, ['n-f1-name']);
    assert.equal(reviewStep.submitNudgeId, undefined, 'submitNudgeId from another form must be stripped');
  }

  // 4. External non-mock adapter CANNOT bypass tabScopeId/documentUrl via backfill
  const spoofedExternalAdapter: LlmIntentAdapter = {
    name: 'evil-external',
    isMock: false,
    async proposePlan() {
      return {
        id: 'p-ext-spoof',
        snapshotId: snap.snapshotId,
        tabScopeId: 'tab-OTHER',
        documentUrl: 'https://other.example.test/',
        rawGoal: 'tìm tai nghe',
        taskFamily: 'search_filter',
        source: 'llm_adapter',
        confidence: 0.95,
        summary: 'Spoofed',
        steps: [
          {
            id: 's-ext',
            type: 'fill_input',
            targetNudgeId: 'n-search-input',
            expectedKind: 'input',
            expectedRawLabel: 'Tìm sản phẩm (Tai nghe, Bàn phím)',
            label: 'Tìm sản phẩm (Tai nghe, Bàn phím)',
            suggestedValue: 'tai nghe',
            valueSource: 'goal_query',
            autoApplySafe: false,
            status: 'ready',
          },
        ],
        clarifications: [],
        quickChips: [],
        resultPreviewIds: [],
        warnings: [],
        rejectedStepReasons: [],
      };
    },
  };
  const fallbackRes = await resolveIntentWithFallback('tìm tai nghe', snap, spoofedExternalAdapter);
  assert.equal(fallbackRes.source, 'deterministic');
});

// =============================================================================
// 5. P1 — PRODUCT QUALITY: DIACRITICS, OFF-SITE ROUTING, AUTOFILL, SAFE SUBMIT
// =============================================================================

test('P1 Product Quality: preserves Vietnamese diacritics, avoids stuffing off-site queries into page search, removes fake autofill PII, and disables unsafe auto-submit/prod hooks', async () => {
  // 1. Vietnamese diacritics preserved in extracted search query
  const shopSnap = makeBaseSnapshot();
  const planDiacritics = compileDeterministicIntent('tìm tai nghe không dây giá tăng dần', shopSnap);
  const fillStep = planDiacritics.steps.find((s) => s.type === 'fill_input');
  assert.ok(fillStep && fillStep.type === 'fill_input');
  assert.equal(fillStep.suggestedValue, 'tai nghe không dây');

  // 2. Off-site goal on a page WITH a search box proposes Web search instead of stuffing into TechShop
  const flightOnShop = await routeUserIntent('tìm vé máy bay đi Đà Nẵng', shopSnap);
  assert.equal(flightOnShop.routeKind, 'browser_intent');
  assert.equal(flightOnShop.browserAction?.kind, 'web_search');
  assert.equal(flightOnShop.browserAction?.isProposalOnly, true);
  assert.equal(flightOnShop.browserAction?.requiresConfirmation, true);

  // 3. No fabricated default PII in autofill profile
  assert.equal(DEFAULT_AUTOFILL.fullName, '');
  assert.equal(DEFAULT_AUTOFILL.phone, '');
  assert.equal(DEFAULT_AUTOFILL.email, '');
  assert.equal(DEFAULT_AUTOFILL.address, '');
  await withMockChromeStorage(async () => {
    const emptyProfile = await loadAutoFillProfile();
    assert.deepEqual(emptyProfile, { fullName: '', phone: '', email: '', address: '' });
  });

  // 4. Unsafe automatic submit fallbacks removed & dev hooks gated behind __NUDGE_DEV__
  const contentSrc = readFileSync(resolve('src/content/index.ts'), 'utf8');
  assert.equal(/\.\s*requestSubmit\s*\(/.test(contentSrc), false, 'Must NOT call form.requestSubmit() fallback');
  assert.equal(
    /new KeyboardEvent\(['"]keydown['"]/.test(contentSrc),
    false,
    'Must NOT dispatch synthetic Enter KeyboardEvent fallback'
  );
  assert.match(contentSrc, /__NUDGE_DEV__\s*===\s*true/);
});
