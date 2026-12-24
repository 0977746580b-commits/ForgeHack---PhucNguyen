import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SpeechDeduplicator,
  evaluateVoiceGestureConflict,
  parseDictationControlEscape,
  parseVoiceCommand,
} from '../src/shared/voiceParser';
import {
  WebSpeechVoiceController,
  type SpeechRecognitionLike,
} from '../src/shared/voiceController';
import {
  VoiceInteractionCoordinator,
  type VoiceExecutionContext,
} from '../src/content/voiceCoordinator';
import { SignalTriggerDetector } from '../src/shared/filters';
import { arbitrateFrameWinner } from '../src/sidepanel/gesturePolicy';
import { type MotionCommand } from '../src/shared/types';
import { DEFAULT_CALIBRATION } from '../src/shared/storage';
import { compileDeterministicIntent } from '../src/shared/intentCompiler';
import type { DomSnapshot } from '../src/shared/intentTypes';
import { computeImpactMetrics } from '../src/content/restructurer';
import {
  buildHomeChoices,
  buildIntentPickerChoices,
} from '../src/content/overlayViewModel';
import { inferToastTone, type ToastTone } from '../src/content/overlayUI';
import type { VoiceMode, VoiceTranscriptEnvelope } from '../src/shared/voiceTypes';

function makeContext(overrides: Partial<VoiceExecutionContext> = {}): VoiceExecutionContext {
  return {
    enabled: true,
    sleeping: false,
    tabScopeId: 'tab-scope-1',
    currentUrl: 'https://shop.example.test/products',
    activeSessionId: 'voice-sess-1',
    activeVoiceMode: 'command',
    viewMode: 'home',
    focusIndex: 0,
    confirmGateOpenedAt: 0,
    hasSelectedDictationTarget: false,
    selectedDictationTargetConnected: false,
    selectedDictationTargetSensitive: false,
    selectedDictationTargetReadOnly: false,
    selectedDictationTargetSnapshotId: undefined,
    currentSnapshotId: 'snap-1',
    ...overrides,
  };
}

function makeEnvelope(overrides: Partial<VoiceTranscriptEnvelope> = {}): VoiceTranscriptEnvelope {
  return {
    utteranceId: `u-${Math.random().toString(36).slice(2, 8)}`,
    transcript: 'xuống',
    confidence: 0.94,
    isFinal: true,
    language: 'vi-VN',
    mode: 'command',
    sessionId: 'voice-sess-1',
    targetTabScopeId: 'tab-scope-1',
    targetUrl: 'https://shop.example.test/products',
    capturedAt: 10000,
    ...overrides,
  };
}

function makeActionsHarness() {
  const calls = {
    intentGoals: [] as string[],
    motions: [] as MotionCommand[],
    openedPicker: 0,
    clearedIntent: 0,
    confirmedRisky: 0,
    stoppedListening: 0,
    switchedModes: [] as VoiceMode[],
    dictated: [] as string[],
    notices: [] as string[],
    noticeEntries: [] as Array<{ message: string; tone?: ToastTone }>,
    interpretations: [] as Array<{
      rawTranscript: string;
      interpretedLabel: string;
      fuzzyMatched: boolean;
      requiresConfirmation: boolean;
      tone?: ToastTone;
      clarificationPrompt?: string;
    }>,
  };
  let dictateResult = true;

  const coordinator = new VoiceInteractionCoordinator({
    onSetIntentGoal: (goalText) => {
      calls.intentGoals.push(goalText);
    },
    onMotionCommand: (cmd) => {
      calls.motions.push(cmd);
    },
    onOpenIntentPicker: () => {
      calls.openedPicker++;
    },
    onClearIntent: () => {
      calls.clearedIntent++;
    },
    onConfirmRisky: () => {
      calls.confirmedRisky++;
    },
    onInterpretationUpdated: (info) => {
      calls.interpretations.push(info);
    },
    onStopListening: () => {
      calls.stoppedListening++;
    },
    onSwitchVoiceMode: (mode) => {
      calls.switchedModes.push(mode);
    },
    onDictateText: (text) => {
      calls.dictated.push(text);
      return dictateResult;
    },
    onNotify: (msg, tone) => {
      calls.notices.push(msg);
      calls.noticeEntries.push({ message: msg, tone });
    },
  });

  return {
    coordinator,
    calls,
    setDictateResult: (v: boolean) => {
      dictateResult = v;
    },
  };
}

test('Vietnamese and English commands map accurately across motion and intent actions', () => {
  // Vietnamese (with and without diacritics/punctuation)
  assert.deepEqual(parseVoiceCommand('xuống', 'vi-VN'), {
    type: 'motion',
    command: 'NEXT',
    label: 'Xuống (Next)',
  });
  assert.deepEqual(parseVoiceCommand('Xuong!', 'vi-VN'), {
    type: 'motion',
    command: 'NEXT',
    label: 'Xuống (Next)',
  });
  assert.deepEqual(parseVoiceCommand('lên', 'vi-VN'), {
    type: 'motion',
    command: 'PREV',
    label: 'Lên (Prev)',
  });
  assert.deepEqual(parseVoiceCommand('chọn.', 'vi-VN'), {
    type: 'motion',
    command: 'SELECT',
    label: 'Chọn (Select)',
  });
  assert.deepEqual(parseVoiceCommand('quay lại', 'vi-VN'), {
    type: 'motion',
    command: 'BACK',
    label: 'Quay lại (Back)',
  });
  assert.deepEqual(parseVoiceCommand('chọn mục tiêu', 'vi-VN')?.type, 'intent_picker');
  assert.deepEqual(parseVoiceCommand('xóa mục tiêu', 'vi-VN')?.type, 'clear_intent');
  assert.deepEqual(parseVoiceCommand('tắt micro', 'vi-VN')?.type, 'stop_listening');
  assert.deepEqual(parseVoiceCommand('xác nhận', 'vi-VN')?.type, 'confirm_risky');

  // English
  assert.deepEqual(parseVoiceCommand('next', 'en-US')?.type, 'motion');
  assert.equal((parseVoiceCommand('down', 'en-US') as { command?: string })?.command, 'NEXT');
  assert.equal((parseVoiceCommand('previous', 'en-US') as { command?: string })?.command, 'PREV');
  assert.equal((parseVoiceCommand('select', 'en-US') as { command?: string })?.command, 'SELECT');
  assert.equal((parseVoiceCommand('go back', 'en-US') as { command?: string })?.command, 'BACK');
  assert.equal(
    (parseVoiceCommand('scroll down', 'en-US') as { command?: string })?.command,
    'SCROLL_DOWN'
  );
  assert.equal(parseVoiceCommand('scroll to top', 'en-US')?.type, 'motion');
  assert.equal(
    (parseVoiceCommand('scroll to top', 'en-US') as { command?: string })?.command,
    'SCROLL_TOP'
  );
  assert.equal(
    (parseVoiceCommand('cuộn xuống cuối', 'vi-VN') as { command?: string })?.command,
    'SCROLL_BOTTOM'
  );
  assert.equal(parseVoiceCommand('choose goal', 'en-US')?.type, 'intent_picker');
  assert.equal(parseVoiceCommand('clear goal', 'en-US')?.type, 'clear_intent');
  assert.equal(parseVoiceCommand('switch to dictation', 'en-US')?.type, 'switch_mode');
  assert.equal(parseVoiceCommand('confirm', 'en-US')?.type, 'confirm_risky');

  // Dictation escape phrases only trigger on explicit "nudge ..." prefix
  assert.equal(parseDictationControlEscape('xuống'), null);
  assert.equal(parseDictationControlEscape('stop listening'), null);
  assert.equal(parseDictationControlEscape('nudge stop listening'), 'stop_listening');
  assert.equal(parseDictationControlEscape('nudge tắt micro'), 'stop_listening');
  assert.equal(parseDictationControlEscape('nudge command mode'), 'switch_command');
});

test('Intent vs Command vs Dictation mode separation is strictly enforced', async () => {
  const { coordinator, calls } = makeActionsHarness();

  // 1. Intent mode compiles spoken goals without triggering motion commands or dictation
  const intentOut = await coordinator.processEnvelope(
    makeEnvelope({
      mode: 'intent',
      transcript: 'tìm tai nghe dưới 1 triệu',
      capturedAt: 10000,
    }),
    makeContext({ activeVoiceMode: 'intent' }),
    10100
  );
  assert.equal(intentOut.accepted, true);
  assert.equal(intentOut.reason, 'intent_compiled');
  assert.deepEqual(calls.intentGoals, ['tìm tai nghe dưới 1 triệu']);
  assert.equal(calls.motions.length, 0);
  assert.equal(calls.dictated.length, 0);

  // Exact scroll commands are safe utility actions in Goal mode, not AI goals.
  const intentScrollOut = await coordinator.processEnvelope(
    makeEnvelope({
      mode: 'intent',
      transcript: 'scroll down',
      language: 'en-US',
      capturedAt: 10150,
    }),
    makeContext({ activeVoiceMode: 'intent' }),
    10200
  );
  assert.equal(intentScrollOut.accepted, true);
  assert.equal(intentScrollOut.reason, 'scroll_command');
  assert.deepEqual(calls.motions, ['SCROLL_DOWN']);
  assert.deepEqual(calls.intentGoals, ['tìm tai nghe dưới 1 triệu']);

  // 2. Command mode rejects arbitrary goal phrases and only runs recognized commands
  const unknownCmdOut = await coordinator.processEnvelope(
    makeEnvelope({
      mode: 'command',
      transcript: 'tìm tai nghe dưới 1 triệu',
      capturedAt: 10200,
    }),
    makeContext(),
    10300
  );
  assert.equal(unknownCmdOut.accepted, false);
  assert.equal(unknownCmdOut.reason, 'unknown_command');
  assert.equal(calls.intentGoals.length, 1);

  const validCmdOut = await coordinator.processEnvelope(
    makeEnvelope({
      mode: 'command',
      transcript: 'select',
      language: 'en-US',
      capturedAt: 10400,
    }),
    makeContext(),
    10500
  );
  assert.equal(validCmdOut.accepted, true);
  assert.deepEqual(calls.motions, ['SCROLL_DOWN', 'SELECT']);

  // 3. Dictation mode treats command words ("select", "xuống") strictly as dictated text
  const dictCmdWordOut = await coordinator.processEnvelope(
    makeEnvelope({
      mode: 'dictation',
      transcript: 'select',
      capturedAt: 10600,
    }),
    makeContext({
      activeVoiceMode: 'dictation',
      hasSelectedDictationTarget: true,
      selectedDictationTargetConnected: true,
      selectedDictationTargetSnapshotId: 'snap-1',
    }),
    10700
  );
  assert.equal(dictCmdWordOut.accepted, true);
  assert.equal(dictCmdWordOut.reason, 'dictated_text');
  assert.deepEqual(calls.dictated, ['select']);
  assert.equal(calls.motions.length, 2); // scroll down + select

  // 4. Dictation blocks sensitive, readonly, missing, and snapshot-stale targets
  const sensitiveOut = await coordinator.processEnvelope(
    makeEnvelope({ mode: 'dictation', transcript: 'mật khẩu bí mật', capturedAt: 10800 }),
    makeContext({
      activeVoiceMode: 'dictation',
      hasSelectedDictationTarget: true,
      selectedDictationTargetConnected: true,
      selectedDictationTargetSensitive: true,
    }),
    10900
  );
  assert.equal(sensitiveOut.accepted, false);
  assert.equal(sensitiveOut.reason, 'sensitive_target_blocked');

  const staleSnapOut = await coordinator.processEnvelope(
    makeEnvelope({ mode: 'dictation', transcript: 'địa chỉ mới', capturedAt: 11000 }),
    makeContext({
      activeVoiceMode: 'dictation',
      hasSelectedDictationTarget: true,
      selectedDictationTargetConnected: true,
      selectedDictationTargetSnapshotId: 'snap-old',
      currentSnapshotId: 'snap-new',
    }),
    11100
  );
  assert.equal(staleSnapOut.accepted, false);
  assert.equal(staleSnapOut.reason, 'stale_target_snapshot');

  // 5. Explicit "nudge ..." escape phrase works inside dictation mode
  const escapeOut = await coordinator.processEnvelope(
    makeEnvelope({ mode: 'dictation', transcript: 'nudge command mode', capturedAt: 11200 }),
    makeContext({ activeVoiceMode: 'dictation' }),
    11300
  );
  assert.equal(escapeOut.accepted, true);
  assert.equal(escapeOut.reason, 'dictation_escape_command');
  assert.deepEqual(calls.switchedModes, ['command']);
});

test('Duplicate and interim recognition events never execute actions twice', async () => {
  const dedup = new SpeechDeduplicator(2200);
  const first = makeEnvelope({ utteranceId: 'u-1', transcript: 'xuống', capturedAt: 5000 });
  assert.equal(dedup.shouldAccept(first).ok, true);
  assert.equal(dedup.shouldAccept(first).reason, 'duplicate_id');

  const repeatText = makeEnvelope({
    utteranceId: 'u-2',
    transcript: 'Xuống!',
    capturedAt: 6200,
  });
  assert.equal(dedup.shouldAccept(repeatText).reason, 'duplicate_window');

  const afterWindow = makeEnvelope({
    utteranceId: 'u-3',
    transcript: 'xuống',
    capturedAt: 8500,
  });
  assert.equal(dedup.shouldAccept(afterWindow).ok, true);

  // Mock WebSpeech recognition stream emitting interim + duplicate final results
  let mockInstance: SpeechRecognitionLike | null = null;
  class MockSpeechRecognition implements SpeechRecognitionLike {
    lang = 'vi-VN';
    continuous = false;
    interimResults = false;
    maxAlternatives = 1;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((ev: { error: string; message?: string }) => void) | null = null;
    onresult: ((ev: unknown) => void) | null = null;
    start() {
      mockInstance = this;
      this.onstart?.();
    }
    stop() {
      this.onend?.();
    }
    abort() {
      this.onend?.();
    }
  }

  const finalEnvelopes: VoiceTranscriptEnvelope[] = [];
  const statuses: string[] = [];
  const ctrl = new WebSpeechVoiceController(
    {
      onStatusChange: (s) => statuses.push(s.state),
      onFinalTranscript: (env) => finalEnvelopes.push(env),
      resolveTargetContext: () => ({
        tabId: 7,
        tabScopeId: 'tab-scope-7',
        url: 'https://shop.example.test',
      }),
    },
    MockSpeechRecognition
  );
  ctrl.setPermissionGranted(true);
  ctrl.setMode('command');
  assert.equal(ctrl.start().ok, true);
  assert.ok(mockInstance);

  // Interim result must only put controller into 'processing' and NOT emit final transcript
  (mockInstance as SpeechRecognitionLike).onresult?.({
    resultIndex: 0,
    results: [
      {
        isFinal: false,
        length: 1,
        0: { transcript: 'xuống', confidence: 0.7 },
      },
    ],
  });
  assert.equal(ctrl.getStatus().state, 'processing');
  assert.equal(finalEnvelopes.length, 0);

  // Final result emitted twice within window -> only 1 final transcript delivered
  const finalEvent = {
    resultIndex: 0,
    results: [
      {
        isFinal: true,
        length: 1,
        0: { transcript: 'xuống', confidence: 0.95 },
      },
    ],
  };
  (mockInstance as SpeechRecognitionLike).onresult?.(finalEvent);
  (mockInstance as SpeechRecognitionLike).onresult?.(finalEvent);
  assert.equal(finalEnvelopes.length, 1);
  assert.equal(finalEnvelopes[0].targetTabId, 7);
  assert.equal(finalEnvelopes[0].targetTabScopeId, 'tab-scope-7');
  assert.ok(statuses.includes('processing'));
  ctrl.stop();
});

test('Microphone failure or unsupported browser leaves gesture and intent workflows intact', () => {
  // 1. Unsupported browser
  const unsupportedCtrl = new WebSpeechVoiceController(
    {
      onStatusChange: () => {},
      onFinalTranscript: () => {},
    },
    null
  );
  assert.equal(unsupportedCtrl.isSupported(), false);
  const startUnsupported = unsupportedCtrl.start();
  assert.equal(startUnsupported.ok, false);
  assert.equal(unsupportedCtrl.getStatus().state, 'error');

  // 2. Permission denied / network failure on mock SpeechRecognition
  let activeMock: SpeechRecognitionLike | null = null;
  class FailingSpeechRecognition implements SpeechRecognitionLike {
    lang = 'vi-VN';
    continuous = false;
    interimResults = false;
    maxAlternatives = 1;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((ev: { error: string; message?: string }) => void) | null = null;
    onresult: ((ev: unknown) => void) | null = null;
    start() {
      activeMock = this;
      this.onstart?.();
    }
    stop() {}
    abort() {}
  }

  const ctrl = new WebSpeechVoiceController(
    {
      onStatusChange: () => {},
      onFinalTranscript: () => {},
    },
    FailingSpeechRecognition
  );
  ctrl.setPermissionGranted(true);
  assert.equal(ctrl.start().ok, true);
  activeMock!.onerror?.({ error: 'network' });
  assert.equal(ctrl.getStatus().state, 'error');
  assert.match(ctrl.getStatus().errorMessage || '', /mạng|network|Cử chỉ/i);

  ctrl.setPermissionGranted(true);
  assert.equal(ctrl.start().ok, true);
  activeMock!.onerror?.({ error: 'not-allowed' });
  assert.equal(ctrl.getStatus().state, 'error');
  assert.equal(ctrl.getStatus().permissionGranted, false);

  // 3. Existing gesture detector & deterministic Intent Compiler remain fully operational
  const detector = new SignalTriggerDetector();
  const s1 = detector.update(0.8, 0.5, 160, 400, 900, 0, 1000);
  const s2 = detector.update(0.82, 0.5, 160, 400, 900, 0, 1200);
  const s3 = detector.update(0.1, 0.5, 160, 400, 900, 0, 1250);
  assert.equal(s1.fired, false);
  assert.equal(s2.fired, false);
  assert.equal(s3.fired, true);
  const noEv = { fired: false, heldLong: false, progress: 0 };
  const winner = arbitrateFrameWinner({
    pEv: s3,
    prevEv: noEv,
    sEv: noEv,
    tEv: noEv,
    primaryRatio: 1.6,
    prevRatio: 0,
    secondaryRatio: 0,
    tertiaryRatio: 0,
  });
  assert.equal(winner.channel, 'primary');

  const snapshot: DomSnapshot = {
    snapshotId: 's-1',
    tabScopeId: 'tab-1',
    url: 'https://shop.example.test/',
    origin: 'https://shop.example.test',
    pathname: '/',
    title: 'Shop',
    capturedAt: 1000,
    headings: ['Sản phẩm nổi bật'],
    actions: [
      {
        nudgeId: 'n1',
        kind: 'input',
        label: 'Tìm sản phẩm',
        rawLabel: 'Tìm sản phẩm',
        category: 'search',
        fieldRole: 'search',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'n2',
        kind: 'button',
        label: 'Tìm kiếm',
        rawLabel: 'Tìm kiếm',
        category: 'search',
        filled: false,
        disabled: false,
        isRisky: false,
      },
    ],
  };
  const compiled = compileDeterministicIntent('tìm tai nghe', snapshot);
  assert.equal(compiled.taskFamily, 'search_filter');
  assert.ok(compiled.steps.length >= 1);
});

test('Tab switching, URL change, session invalidation, and stale transcripts are rejected', async () => {
  const { coordinator, calls } = makeActionsHarness();

  const tabMismatch = await coordinator.processEnvelope(
    makeEnvelope({ targetTabScopeId: 'tab-old', capturedAt: 10000 }),
    makeContext({ tabScopeId: 'tab-new' }),
    10100
  );
  assert.equal(tabMismatch.accepted, false);
  assert.equal(tabMismatch.reason, 'tab_scope_mismatch');

  const urlMismatch = await coordinator.processEnvelope(
    makeEnvelope({ targetUrl: 'https://shop.example.test/cart', capturedAt: 10000 }),
    makeContext({ currentUrl: 'https://shop.example.test/checkout' }),
    10100
  );
  assert.equal(urlMismatch.accepted, false);
  assert.equal(urlMismatch.reason, 'url_mismatch');

  const sessionMismatch = await coordinator.processEnvelope(
    makeEnvelope({ sessionId: 'old-session', capturedAt: 10000 }),
    makeContext({ activeSessionId: 'new-session' }),
    10100
  );
  assert.equal(sessionMismatch.accepted, false);
  assert.equal(sessionMismatch.reason, 'session_mismatch');

  const expired = await coordinator.processEnvelope(
    makeEnvelope({ capturedAt: 1000 }),
    makeContext(),
    15000
  );
  assert.equal(expired.accepted, false);
  assert.equal(expired.reason, 'stale_timestamp');

  const disabled = await coordinator.processEnvelope(
    makeEnvelope({ capturedAt: 10000 }),
    makeContext({ enabled: false }),
    10100
  );
  assert.equal(disabled.accepted, false);
  assert.equal(disabled.reason, 'companion_disabled');

  assert.equal(calls.motions.length, 0);

  // Controller session invalidation cleanly stops active recognition
  let stoppedCalled = false;
  class ActiveMockRec implements SpeechRecognitionLike {
    lang = 'vi-VN';
    continuous = false;
    interimResults = false;
    maxAlternatives = 1;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((ev: { error: string }) => void) | null = null;
    onresult: ((ev: unknown) => void) | null = null;
    start() {
      this.onstart?.();
    }
    stop() {
      stoppedCalled = true;
    }
    abort() {}
  }
  const ctrl = new WebSpeechVoiceController(
    { onStatusChange: () => {}, onFinalTranscript: () => {} },
    ActiveMockRec
  );
  ctrl.setPermissionGranted(true);
  ctrl.start();
  assert.equal(ctrl.getStatus().state, 'listening');
  assert.ok(ctrl.getStatus().sessionId);
  ctrl.invalidateSession();
  assert.equal(stoppedCalled, true);
  assert.equal(ctrl.getStatus().state, 'stopped');
  assert.equal(ctrl.getStatus().sessionId, null);
});

test('Voice and face gesture conflict resolution suppresses mouth gestures during dictation/speech while keeping non-mouth gestures', () => {
  const mouthProfile = {
    ...DEFAULT_CALIBRATION,
    modality: 'face' as const,
    primarySignal: 'mouth_open' as const,
    prevSignal: 'head_turn_left' as const,
    secondarySignal: 'blink' as const,
    modeSwitchSignal: 'brow_raise' as const,
  };

  // Dictation active -> always suppress mouth gestures, keep eye/head/brow gestures
  const dictConflict = evaluateVoiceGestureConflict({
    voiceState: 'listening',
    voiceMode: 'dictation',
    speechActive: false,
    profile: mouthProfile,
  });
  assert.equal(dictConflict.suppressMouthGestures, true);
  assert.equal(dictConflict.allowNonMouthGestures, true);
  assert.ok(dictConflict.suppressReason);

  // Command mode idle -> mouth gestures allowed; active speech -> suppressed temporarily
  const cmdIdle = evaluateVoiceGestureConflict({
    voiceState: 'listening',
    voiceMode: 'command',
    speechActive: false,
    profile: mouthProfile,
  });
  assert.equal(cmdIdle.suppressMouthGestures, false);

  const cmdSpeaking = evaluateVoiceGestureConflict({
    voiceState: 'processing',
    voiceMode: 'command',
    speechActive: true,
    profile: mouthProfile,
  });
  assert.equal(cmdSpeaking.suppressMouthGestures, true);
  assert.equal(cmdSpeaking.allowNonMouthGestures, true);

  // Voice stopped -> no suppression
  const stopped = evaluateVoiceGestureConflict({
    voiceState: 'stopped',
    voiceMode: 'dictation',
    speechActive: false,
    profile: mouthProfile,
  });
  assert.equal(stopped.suppressMouthGestures, false);
});

test('Risk confirmation enforcement blocks pre-gate or implicit confirmations and accepts fresh explicit confirm', async () => {
  const { coordinator, calls } = makeActionsHarness();

  // 1. "confirm" when no confirm gate is open -> rejected
  const noGate = await coordinator.processEnvelope(
    makeEnvelope({ mode: 'command', transcript: 'confirm', language: 'en-US', capturedAt: 20000 }),
    makeContext({ viewMode: 'home' }),
    20100
  );
  assert.equal(noGate.accepted, false);
  assert.equal(noGate.reason, 'no_active_confirmation');
  assert.equal(calls.confirmedRisky, 0);

  // 2. Generic "select" while focused on Confirm button (focusIndex 1) inside confirm_risk -> blocked
  const genericSelect = await coordinator.processEnvelope(
    makeEnvelope({ mode: 'command', transcript: 'select', language: 'en-US', capturedAt: 20500 }),
    makeContext({ viewMode: 'confirm_risk', focusIndex: 1, confirmGateOpenedAt: 20200 }),
    20600
  );
  assert.equal(genericSelect.accepted, false);
  assert.equal(genericSelect.reason, 'risk_requires_explicit_confirm');
  assert.equal(calls.confirmedRisky, 0);

  // 3. Transcript captured BEFORE confirm gate opened -> rejected
  const stalePreGate = await coordinator.processEnvelope(
    makeEnvelope({ mode: 'command', transcript: 'xác nhận', capturedAt: 20100 }),
    makeContext({ viewMode: 'confirm_risk', focusIndex: 1, confirmGateOpenedAt: 20200 }),
    20700
  );
  assert.equal(stalePreGate.accepted, false);
  assert.equal(stalePreGate.reason, 'stale_before_confirm_gate');
  assert.equal(calls.confirmedRisky, 0);

  // 4. Fresh explicit confirmation captured AFTER gate opened -> accepted
  const validConfirm = await coordinator.processEnvelope(
    makeEnvelope({ mode: 'command', transcript: 'xác nhận', capturedAt: 20800 }),
    makeContext({ viewMode: 'confirm_risk', focusIndex: 0, confirmGateOpenedAt: 20200 }),
    20900
  );
  assert.equal(validConfirm.accepted, true);
  assert.equal(validConfirm.reason, 'confirmed_risk_gate');
  assert.equal(calls.confirmedRisky, 1);

  // 5. Duplicate accepted confirmation within window is blocked
  const dupConfirm = await coordinator.processEnvelope(
    makeEnvelope({ mode: 'command', transcript: 'xác nhận', capturedAt: 21000 }),
    makeContext({ viewMode: 'confirm_risk', focusIndex: 0, confirmGateOpenedAt: 20200 }),
    21100
  );
  assert.equal(dupConfirm.accepted, false);
  assert.equal(dupConfirm.reason, 'duplicate_window');
  assert.equal(calls.confirmedRisky, 1);
});

test('Impact metrics cleanly separate item reduction from post-action step savings', () => {
  const preAction = computeImpactMetrics(
    { rawInteractiveCount: 20, adaptivePrimaryCount: 5, rawStepsEstimate: 12 },
    0,
    0
  );
  assert.equal(preAction.estItemReductionPercent, 75);
  assert.equal(preAction.estStepSavingsPercent, null);

  const postAction = computeImpactMetrics(
    { rawInteractiveCount: 20, adaptivePrimaryCount: 5, rawStepsEstimate: 12 },
    3,
    1
  );
  assert.equal(postAction.estItemReductionPercent, 75);
  assert.equal(postAction.estStepSavingsPercent, 75);
});

test('Speak a goal overlay choices explicitly force Intent mode regardless of prior voice mode', () => {
  for (const prevMode of ['command', 'dictation', 'intent'] as const) {
    const home = buildHomeChoices({
      priorityItems: [],
      groups: [],
      hasActiveIntent: false,
      voiceStatus: {
        state: 'stopped',
        mode: prevMode,
        language: 'en-US',
        permissionGranted: true,
        supported: true,
        sessionId: null,
        interimText: '',
        speechActive: false,
      },
      uiLang: 'en',
    });
    const speakGoalCard = home.find((c) => c.id === 'home-speak-goal');
    assert.ok(speakGoalCard);
    assert.deepEqual(speakGoalCard.payload, { kind: 'voice_toggle', voiceMode: 'intent' });
    assert.match(speakGoalCard.hint || '', /Goal mode/i);

    const picker = buildIntentPickerChoices({
      presets: [],
      page: 0,
      hasActiveIntent: false,
      voiceStatus: {
        state: 'stopped',
        mode: prevMode,
        language: 'en-US',
        permissionGranted: true,
        supported: true,
        sessionId: null,
        interimText: '',
        speechActive: false,
      },
      uiLang: 'en',
    });
    const pickerVoice = picker.choices.find((c) => c.id === 'intent-voice-toggle');
    assert.ok(pickerVoice);
    assert.deepEqual(pickerVoice.payload, { kind: 'voice_toggle', voiceMode: 'intent' });
  }

  class MockSpeechRec implements SpeechRecognitionLike {
    lang = 'en-US';
    continuous = false;
    interimResults = false;
    maxAlternatives = 1;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: ((ev: { error: string }) => void) | null = null;
    onresult: ((ev: unknown) => void) | null = null;
    start() {
      this.onstart?.();
    }
    stop() {}
    abort() {}
  }
  const ctrl = new WebSpeechVoiceController(
    { onStatusChange: () => {}, onFinalTranscript: () => {} },
    MockSpeechRec
  );
  ctrl.setPermissionGranted(true);
  ctrl.setMode('command');
  assert.equal(ctrl.getStatus().mode, 'command');
  ctrl.start();
  ctrl.setMode('intent');
  assert.equal(ctrl.getStatus().mode, 'intent');
  assert.equal(ctrl.getStatus().interimText, '');
});

test('Unrecognized commands emit warning notifications (never success) while keeping Command and Dictation separated', async () => {
  const { coordinator, calls } = makeActionsHarness();

  // Natural-language goal spoken while in Command mode is rejected with warning feedback
  const unrecognized = await coordinator.processEnvelope(
    makeEnvelope({
      mode: 'command',
      language: 'en-US',
      transcript: 'track my order',
      capturedAt: 10000,
    }),
    makeContext({ activeVoiceMode: 'command' }),
    10100
  );
  assert.equal(unrecognized.accepted, false);
  assert.equal(unrecognized.reason, 'unknown_command');
  assert.equal(calls.intentGoals.length, 0);
  assert.equal(calls.dictated.length, 0);
  const lastNotice = calls.noticeEntries[calls.noticeEntries.length - 1];
  assert.ok(lastNotice);
  assert.match(lastNotice.message, /^⚠️\s+Unrecognized command/i);
  assert.equal(lastNotice.tone, 'warning');
  const lastInterp = calls.interpretations[calls.interpretations.length - 1];
  assert.equal(lastInterp?.tone, 'warning');
  assert.match(lastInterp?.clarificationPrompt || '', /Speak a goal/i);

  // Toast tone inference never treats unrecognized or warning text as green success
  assert.equal(inferToastTone('⚠️ Unrecognized command: "track my order"'), 'warning');
  assert.equal(inferToastTone('Unrecognized command: "track my order"'), 'warning');
  assert.equal(inferToastTone('🔒 Blocked fuzzy auto-confirm for "checkout"'), 'warning');
  assert.equal(inferToastTone('🎯 Voice: Goal mode — speak what you want to do'), 'info');
  assert.equal(inferToastTone('✅ Executed: Track Order'), 'success');

  // Dictation mode stays strictly separate from Command navigation until explicit "nudge ..." escape
  const dictatedNext = await coordinator.processEnvelope(
    makeEnvelope({
      mode: 'dictation',
      language: 'en-US',
      transcript: 'next',
      capturedAt: 10500,
      capturedDictationTargetNudgeId: 'nudge-input-1',
    }),
    makeContext({
      activeVoiceMode: 'dictation',
      hasSelectedDictationTarget: true,
      selectedDictationTargetConnected: true,
      selectedDictationTargetSensitive: false,
      selectedDictationTargetReadOnly: false,
      selectedDictationTargetNudgeId: 'nudge-input-1',
    }),
    10600
  );
  assert.equal(dictatedNext.accepted, true);
  assert.equal(dictatedNext.reason, 'dictated_text');
  assert.deepEqual(calls.dictated, ['next']);
  assert.equal(calls.motions.length, 0);
});

test('Voice timing distinguishes slow utterance duration from delivery delay while preserving consequential freshness', async () => {
  const realDateNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;

  try {
    let recInstance: SpeechRecognitionLike | null = null;
    class TimedMockSpeechRec implements SpeechRecognitionLike {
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

    const emitted: VoiceTranscriptEnvelope[] = [];
    const targetCtx = {
      tabId: 12,
      tabScopeId: 'tab-scope-1',
      url: 'https://shop.example.test/products',
    };
    const ctrl = new WebSpeechVoiceController(
      {
        onStatusChange: () => {},
        onFinalTranscript: (env) => emitted.push(env),
        resolveTargetContext: () => ({ ...targetCtx }),
      },
      TimedMockSpeechRec
    );
    ctrl.setPermissionGranted(true);
    ctrl.setMode('intent');
    ctrl.setLanguage('vi-VN');
    assert.equal(ctrl.start().ok, true);
    assert.ok(recInstance);
    let activeRec: SpeechRecognitionLike = recInstance!;

    const { coordinator, calls } = makeActionsHarness();

    // 1. Slow natural-language Goal (11.4s total from onspeechstart through onspeechend + ASR tail, 20ms IPC delivery)
    activeRec.onspeechstart?.();
    now += 3200;
    activeRec.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: false, length: 1, 0: { transcript: 'tìm tai nghe bluetooth' } }],
    });
    now += 4600;
    activeRec.onspeechend?.();
    now += 3600;
    activeRec.onresult?.({
      resultIndex: 0,
      results: [
        {
          isFinal: true,
          length: 1,
          0: { transcript: 'tìm tai nghe bluetooth chống ồn', confidence: 0.91 },
        },
      ],
    });

    assert.equal(emitted.length, 1);
    const slowEnv = emitted[0];
    assert.equal(slowEnv.capturedAt, 1_000_000);
    assert.equal(slowEnv.speechEndedAt, 1_007_800);
    assert.equal(slowEnv.finalizedAt, 1_011_400);

    const slowOutcome = await coordinator.processEnvelope(
      slowEnv,
      makeContext({
        activeSessionId: slowEnv.sessionId,
        activeVoiceMode: 'intent',
        currentUrl: targetCtx.url,
      }),
      slowEnv.finalizedAt! + 20
    );
    assert.equal(slowOutcome.accepted, true);
    assert.equal(slowOutcome.reason, 'intent_compiled');
    assert.equal(slowOutcome.timing?.utteranceDurationMs, 11_400);
    assert.equal(slowOutcome.timing?.asrTailMs, 3_600);
    assert.equal(slowOutcome.timing?.deliveryDelayMs, 20);
    assert.equal(slowOutcome.timing?.freshnessPolicy, 'utterance_and_delivery');
    assert.equal(calls.intentGoals.at(-1), 'tìm tai nghe bluetooth chống ồn');

    // 2. Delayed delivery (>8s after finalizedAt) must STILL be rejected as stale_timestamp
    const delayedOutcome = await coordinator.processEnvelope(
      { ...slowEnv, utteranceId: 'u-delayed-delivery' },
      makeContext({
        activeSessionId: slowEnv.sessionId,
        activeVoiceMode: 'intent',
        currentUrl: targetCtx.url,
      }),
      slowEnv.finalizedAt! + 8_500
    );
    assert.equal(delayedOutcome.accepted, false);
    assert.equal(delayedOutcome.reason, 'stale_timestamp');
    assert.equal(delayedOutcome.timing?.deliveryDelayMs, 8_500);

    // 3. Orphan pre-speech noise (onspeechstart -> empty onresult -> onspeechend) does NOT poison next short sentence
    now = 1_100_000;
    activeRec.onspeechstart?.();
    now += 200;
    activeRec.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: false, length: 1, 0: { transcript: '   ' } }],
    });
    now += 600;
    activeRec.onspeechend?.();
    // Wait 15s silently, then speak a short one-shot goal
    now = 1_116_000;
    activeRec.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: false, length: 1, 0: { transcript: 'mở' } }],
    });
    now = 1_117_200;
    activeRec.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, length: 1, 0: { transcript: 'mở giỏ hàng', confidence: 0.93 } }],
    });

    assert.equal(emitted.length, 2);
    const shortAfterNoise = emitted[1];
    assert.equal(shortAfterNoise.capturedAt, 1_116_000);
    assert.equal(shortAfterNoise.finalizedAt! - shortAfterNoise.capturedAt, 1200);
    const shortAfterNoiseOutcome = await coordinator.processEnvelope(
      shortAfterNoise,
      makeContext({
        activeSessionId: shortAfterNoise.sessionId,
        activeVoiceMode: 'intent',
        currentUrl: targetCtx.url,
      }),
      shortAfterNoise.finalizedAt! + 15
    );
    assert.equal(shortAfterNoiseOutcome.accepted, true);
    assert.equal(shortAfterNoiseOutcome.reason, 'intent_compiled');

    // 4. Non-fatal error ('no-speech') and onend auto-reopen clear abandoned captures; stop + restart yields clean short goal
    now = 1_200_000;
    activeRec.onspeechstart?.();
    activeRec.onerror?.({ error: 'no-speech' });
    activeRec.onend?.();
    activeRec = recInstance!;
    now = 1_220_000;
    activeRec.onspeechstart?.();
    now = 1_221_400;
    activeRec.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, length: 1, 0: { transcript: 'xem đơn hàng', confidence: 0.9 } }],
    });
    assert.equal(emitted.length, 3);
    assert.equal(emitted[2].capturedAt, 1_220_000);

    // Explicit stop + restart mic on the same tab -> reliable short goal
    ctrl.stop();
    now = 1_230_000;
    assert.equal(ctrl.start().ok, true);
    activeRec = recInstance!;
    now = 1_231_000;
    activeRec.onspeechstart?.();
    now = 1_232_500;
    activeRec.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: true, length: 1, 0: { transcript: 'đăng nhập', confidence: 0.92 } }],
    });
    assert.equal(emitted.length, 4);
    const restartedOutcome = await coordinator.processEnvelope(
      emitted[3],
      makeContext({
        activeSessionId: emitted[3].sessionId,
        activeVoiceMode: 'intent',
        currentUrl: targetCtx.url,
      }),
      emitted[3].finalizedAt! + 10
    );
    assert.equal(restartedOutcome.accepted, true);
    assert.equal(restartedOutcome.reason, 'intent_compiled');

    // 5. Genuinely stale utterance (>45s capture-to-final) and strict consequential freshness (>8s total age)
    const tooLongUtterance = await coordinator.processEnvelope(
      makeEnvelope({
        utteranceId: 'u-too-long',
        mode: 'intent',
        transcript: 'mở cài đặt tài khoản',
        sessionId: emitted[3].sessionId,
        targetUrl: targetCtx.url,
        capturedAt: 2_000_000,
        finalizedAt: 2_046_500,
      }),
      makeContext({
        activeSessionId: emitted[3].sessionId,
        activeVoiceMode: 'intent',
        currentUrl: targetCtx.url,
      }),
      2_046_520
    );
    assert.equal(tooLongUtterance.accepted, false);
    assert.equal(tooLongUtterance.reason, 'stale_timestamp');

    // Consequential confirmation remains strictly bound to <=8s from capturedAt even with fast delivery
    const staleConfirm = await coordinator.processEnvelope(
      makeEnvelope({
        utteranceId: 'u-stale-confirm',
        mode: 'command',
        language: 'en-US',
        transcript: 'confirm',
        confidence: 0.95,
        sessionId: emitted[3].sessionId,
        targetUrl: targetCtx.url,
        capturedAt: 2_100_200,
        finalizedAt: 2_109_000,
      }),
      makeContext({
        activeSessionId: emitted[3].sessionId,
        activeVoiceMode: 'command',
        viewMode: 'confirm_risk',
        confirmGateOpenedAt: 2_100_000,
        currentUrl: targetCtx.url,
      }),
      2_109_015
    );
    assert.equal(staleConfirm.accepted, false);
    assert.equal(staleConfirm.reason, 'stale_timestamp');
    assert.equal(staleConfirm.timing?.freshnessPolicy, 'consequential_strict');
    assert.equal(calls.confirmedRisky, 0);

    const freshConfirm = await coordinator.processEnvelope(
      makeEnvelope({
        utteranceId: 'u-fresh-confirm',
        mode: 'command',
        language: 'en-US',
        transcript: 'confirm',
        confidence: 0.95,
        sessionId: emitted[3].sessionId,
        targetUrl: targetCtx.url,
        capturedAt: 2_110_200,
        finalizedAt: 2_111_400,
      }),
      makeContext({
        activeSessionId: emitted[3].sessionId,
        activeVoiceMode: 'command',
        viewMode: 'confirm_risk',
        confirmGateOpenedAt: 2_110_000,
        currentUrl: targetCtx.url,
      }),
      2_111_415
    );
    assert.equal(freshConfirm.accepted, true);
    assert.equal(freshConfirm.reason, 'confirmed_risk_gate');
    assert.equal(freshConfirm.timing?.freshnessPolicy, 'consequential_strict');
    assert.equal(calls.confirmedRisky, 1);

    // Consequential route_goal ('close tab') enforces strict <=8s freshness in both command and intent modes
    const staleCloseTabCmd = await coordinator.processEnvelope(
      makeEnvelope({
        utteranceId: 'u-stale-close-cmd',
        mode: 'command',
        language: 'en-US',
        transcript: 'close tab',
        confidence: 0.96,
        sessionId: emitted[3].sessionId,
        targetUrl: targetCtx.url,
        capturedAt: 2_200_000,
        finalizedAt: 2_209_200,
      }),
      makeContext({
        activeSessionId: emitted[3].sessionId,
        activeVoiceMode: 'command',
        currentUrl: targetCtx.url,
      }),
      2_209_020
    );
    assert.equal(staleCloseTabCmd.accepted, false);
    assert.equal(staleCloseTabCmd.reason, 'stale_timestamp');
    assert.equal(staleCloseTabCmd.timing?.freshnessPolicy, 'consequential_strict');

    const staleCloseTabIntent = await coordinator.processEnvelope(
      makeEnvelope({
        utteranceId: 'u-stale-close-intent',
        mode: 'intent',
        language: 'en-US',
        transcript: 'close tab',
        confidence: 0.96,
        sessionId: emitted[3].sessionId,
        targetUrl: targetCtx.url,
        capturedAt: 2_220_000,
        finalizedAt: 2_229_200,
      }),
      makeContext({
        activeSessionId: emitted[3].sessionId,
        activeVoiceMode: 'intent',
        currentUrl: targetCtx.url,
      }),
      2_229_020
    );
    assert.equal(staleCloseTabIntent.accepted, false);
    assert.equal(staleCloseTabIntent.reason, 'stale_timestamp');
    assert.equal(staleCloseTabIntent.timing?.freshnessPolicy, 'consequential_strict');

    ctrl.stop();
  } finally {
    Date.now = realDateNow;
  }
});
