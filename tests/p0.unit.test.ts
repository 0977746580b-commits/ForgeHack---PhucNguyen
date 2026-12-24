import test from 'node:test';
import assert from 'node:assert/strict';
import { SignalTriggerDetector } from '../src/shared/filters';
import { getOppositeNavSignal, getSecondaryGestureTiming } from '../src/shared/gestureTiming';
import { CalibrationSession } from '../src/sidepanel/calibration';
import { arbitrateFrameWinner, evaluateGestureConflicts } from '../src/sidepanel/gesturePolicy';
import { ClusterKeyboardState } from '../src/content/clusterKeyboard';
import { detectPageIntent } from '../src/content/restructurer';
import { predictFromClusters } from '../src/shared/dictionary';
import {
  DEFAULT_CALIBRATION,
  loadCalibration,
  loadCompanionEnabled,
  saveCompanionEnabled,
} from '../src/shared/storage';
import type { AdaptiveActionItem, CalibrationProfile } from '../src/shared/types';

function makeProfile(overrides: Partial<CalibrationProfile> = {}): CalibrationProfile {
  return {
    ...DEFAULT_CALIBRATION,
    ...overrides,
  };
}

test('P1: companion enabled preference persists across content-script instances', async () => {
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

  await saveCompanionEnabled(true);
  assert.equal(await loadCompanionEnabled(), true);
  await saveCompanionEnabled(false);
  assert.equal(await loadCompanionEnabled(), false);

  if (previousChrome === undefined) delete (globalThis as { chrome?: unknown }).chrome;
  else (globalThis as { chrome?: unknown }).chrome = previousChrome;
});

test('P1: blink Select ignores natural blinks and avoids the secondary long action', () => {
  const timing = getSecondaryGestureTiming('blink_hold', 200, 4000);
  assert.equal(timing.sustainMs, 900);
  assert.equal(timing.holdMs, Number.MAX_SAFE_INTEGER);

  const detector = new SignalTriggerDetector();
  const naturalBlink = [
    detector.update(0.8, 0.4, timing.sustainMs, 700, timing.holdMs, 0, 1000),
    detector.update(0, 0.4, timing.sustainMs, 700, timing.holdMs, 0, 1250),
  ];
  assert.equal(naturalBlink.some((event) => event.fired || event.heldLong), false);

  const intentionalClose = [
    detector.update(0.8, 0.4, timing.sustainMs, 700, timing.holdMs, 0, 2000),
    detector.update(0.8, 0.4, timing.sustainMs, 700, timing.holdMs, 0, 2800),
    detector.update(0.8, 0.4, timing.sustainMs, 700, timing.holdMs, 0, 3000),
    detector.update(0, 0.4, timing.sustainMs, 700, timing.holdMs, 0, 3100),
  ];
  assert.equal(intentionalClose.at(-1)?.fired, true);
  assert.equal(intentionalClose.some((event) => event.heldLong), false);
});

test('P0.1: continuous hold gesture emits ONLY long action, never short + long', () => {
  const detector = new SignalTriggerDetector();
  const events: string[] = [];

  // Timeline from QA audit:
  // 1000ms: start gesture
  // 1200ms: sustainMs (200ms) reached
  // 2400ms: holdMs (1400ms) reached
  // 5000ms: still holding
  // 5100ms: release
  const samples: Array<[number, number]> = [
    [900, 0.0],
    [1000, 0.8],
    [1100, 0.8],
    [1200, 0.8],
    [1500, 0.8],
    [2400, 0.8],
    [3000, 0.8],
    [5000, 0.8],
    [5100, 0.0],
    [5200, 0.0],
  ];

  for (const [t, val] of samples) {
    const ev = detector.update(val, 0.4, 200, 700, 1400, 0, t);
    if (ev.fired) events.push(`short@${t}`);
    if (ev.heldLong) events.push(`long@${t}`);
  }

  assert.equal(events.length, 1, `Expected 1 command, got: ${JSON.stringify(events)}`);
  assert.match(events[0], /^long@/, `Expected long command, got: ${events[0]}`);
});

test('P0.1: short gesture emits ONLY short action on release and requires neutral release before rearming', () => {
  const detector = new SignalTriggerDetector();
  const events: string[] = [];

  const samples: Array<[number, number]> = [
    [1000, 0.8],
    [1250, 0.8], // >= 200ms sustain, < 1400ms hold
    [1350, 0.0], // released -> should emit short
    [1400, 0.0],
    // Quick second gesture after cooldown (700ms)
    [2200, 0.8],
    [2450, 0.8],
    [2550, 0.0],
  ];

  for (const [t, val] of samples) {
    const ev = detector.update(val, 0.4, 200, 700, 1400, 0, t);
    if (ev.fired) events.push(`short@${t}`);
    if (ev.heldLong) events.push(`long@${t}`);
  }

  assert.deepEqual(events, ['short@1350', 'short@2550']);
});

test('P0.1: sub-sustain twitch does not fire', () => {
  const detector = new SignalTriggerDetector();
  const events: string[] = [];

  const samples: Array<[number, number]> = [
    [1000, 0.8],
    [1120, 0.8], // 120ms < 200ms sustain
    [1150, 0.0], // released early
  ];

  for (const [t, val] of samples) {
    const ev = detector.update(val, 0.4, 200, 700, 1400, 0, t);
    if (ev.fired) events.push(`short@${t}`);
    if (ev.heldLong) events.push(`long@${t}`);
  }

  assert.deepEqual(events, []);
});

test('P0.8: calibration MUST fail when no landmarks are detected', () => {
  const session = new CalibrationSession();
  const profile = makeProfile({ calibrated: false });
  session.start();

  let lastRes: ReturnType<CalibrationSession['step']> | null = null;
  const start = performance.now();
  // Step through all 3 phases (~11s) with detected = false
  for (let ms = 0; ms <= 11500; ms += 100) {
    lastRes = session.step(0, 0, profile, start + ms, 0, false);
    if (lastRes.status.phase === 'done' || lastRes.status.phase === 'failed') break;
  }

  assert.ok(lastRes, 'Calibration should return a terminal status');
  assert.equal(lastRes.updatedProfile, undefined, 'Must NOT produce an updatedProfile when no face/hand detected');
  assert.equal(lastRes.status.phase, 'failed');
});

test('P0.8: calibration MUST fail when resting baseline is saturated high (e.g. 0.97 vs 0.99)', () => {
  const session = new CalibrationSession();
  const profile = makeProfile({ calibrated: false });
  session.start();

  let lastRes: ReturnType<CalibrationSession['step']> | null = null;
  const start = performance.now();
  for (let ms = 0; ms <= 15500; ms += 100) {
    const t = start + ms;
    if (ms < 3600) {
      lastRes = session.step(0.97, 0.97, profile, t, 0.97, true, 0.97);
    } else if (ms < 7200) {
      lastRes = session.step(0.99, 0.97, profile, t, 0.97, true, 0.97);
    } else if (ms < 10800) {
      lastRes = session.step(0.97, 0.97, profile, t, 0.97, true, 0.99);
    } else {
      lastRes = session.step(0.97, 0.99, profile, t, 0.97, true, 0.97);
    }
    if (lastRes.status.phase === 'done' || lastRes.status.phase === 'failed') break;
  }

  assert.ok(lastRes);
  assert.equal(lastRes.updatedProfile, undefined, 'Must NOT succeed with saturated baseline 0.97');
  assert.equal(lastRes.status.phase, 'failed');
});

test('P1.1: tracking loss requires neutral release before detector can rearm', () => {
  const detector = new SignalTriggerDetector();
  detector.waitForNeutral();

  const blocked = detector.update(0.9, 0.4, 0, 700, 0, 0, 1000);
  assert.equal(blocked.fired, false, 'High value immediately after loss must be blocked');

  detector.update(0, 0.4, 0, 700, 0, 0, 1100);
  const rearmed = detector.update(0.9, 0.4, 0, 700, 0, 0, 2000);
  assert.equal(rearmed.fired, true, 'Detector should rearm after a neutral frame');
});

test('P1.2: frame arbitration picks one strongest event and favors long safety actions on ties', () => {
  const noEvent = { fired: false, heldLong: false, progress: 0 };
  const winner = arbitrateFrameWinner({
    pEv: { fired: true, heldLong: false, progress: 1 },
    sEv: { fired: true, heldLong: false, progress: 1 },
    tEv: noEvent,
    primaryRatio: 1.4,
    secondaryRatio: 1.1,
    tertiaryRatio: 0,
  });
  assert.deepEqual(winner, { channel: 'primary', kind: 'short' });

  const longWinner = arbitrateFrameWinner({
    pEv: { fired: false, heldLong: true, progress: 1 },
    sEv: { fired: true, heldLong: false, progress: 1 },
    tEv: noEvent,
    primaryRatio: 1.0,
    secondaryRatio: 1.0,
    tertiaryRatio: 0,
  });
  assert.deepEqual(longWinner, { channel: 'primary', kind: 'long' });
});

test('P1.3: duplicate gesture assignments are an error, coupled gestures only warn', () => {
  const duplicate = evaluateGestureConflicts({
    ...DEFAULT_CALIBRATION,
    primarySignal: 'smile',
    secondarySignal: 'smile',
  });
  assert.equal(duplicate.level, 'error');
  assert.equal(duplicate.secondaryConflictsWithPrimary, true);

  const coupled = evaluateGestureConflicts({
    ...DEFAULT_CALIBRATION,
    primarySignal: 'mouth_open',
    secondarySignal: 'smile',
  });
  assert.equal(coupled.level, 'warn');
});

test('P1.5: keyboard drill-down preserves exact letters, digits, symbols, and unresolved submit input', () => {
  const keyboard = new ClusterKeyboardState();
  keyboard.open('field-1', 'Search', '', true);

  const cluster = keyboard.getOptions().find((o) => o.id === 'kb-c1');
  assert.ok(cluster);
  keyboard.applyOption(cluster);
  const char = keyboard.getOptions().find((o) => o.id === 'kb-ch-b');
  assert.ok(char);
  keyboard.applyOption(char);
  assert.equal(keyboard.text, 'b');

  const digitCluster = keyboard.getOptions().find((o) => o.id === 'kb-d1');
  assert.ok(digitCluster);
  keyboard.applyOption(digitCluster);
  const digit = keyboard.getOptions().find((o) => o.id === 'kb-ch-2');
  assert.ok(digit);
  keyboard.applyOption(digit);
  assert.equal(keyboard.text, 'b2');

  const symbolCluster = keyboard.getOptions().find((o) => o.id === 'kb-sym');
  assert.ok(symbolCluster);
  keyboard.applyOption(symbolCluster);
  const symbol = keyboard.getOptions().find((o) => o.id === 'kb-ch-@');
  assert.ok(symbol);
  keyboard.applyOption(symbol);
  assert.equal(keyboard.text, 'b2@');

  keyboard.clusterBuffer.push('c2');
  assert.equal(keyboard.applyOption({ id: 'submit', label: 'submit', kind: 'submit' }), 'submit');
  assert.equal(keyboard.clusterBuffer.length, 0);
});

test('P1.5: predictive dictionary remains token-aware after a typed prefix', () => {
  const suggestions = predictFromClusters(['c4', 'c2', 'c2', 'c2'], 'tai ', 4);
  assert.ok(suggestions.some((value) => value.startsWith('tai ')));
});

test('P0.8: calibration never produces threshold >= peak or threshold <= baseline on valid motion', () => {
  const session = new CalibrationSession();
  const profile = makeProfile({ calibrated: false });
  session.start();

  let lastRes: ReturnType<CalibrationSession['step']> | null = null;
  const start = performance.now();
  // Clean small motion: rest 0.05 (tiny noise), peak 0.13
  for (let ms = 0; ms <= 15500; ms += 100) {
    const t = start + ms;
    const jitter = (ms % 200 === 0 ? 0.004 : -0.004);
    if (ms < 3600) {
      lastRes = session.step(0.05 + jitter, 0.05 + jitter, profile, t, 0.05, true, 0.05 + jitter);
    } else if (ms < 7200) {
      const pVal = ms > 4500 && ms < 6500 ? 0.13 : 0.05;
      lastRes = session.step(pVal, 0.05, profile, t, 0.05, true, 0.05);
    } else if (ms < 10800) {
      const prevVal = ms > 8100 && ms < 10100 ? 0.13 : 0.05;
      lastRes = session.step(0.05, 0.05, profile, t, 0.05, true, prevVal);
    } else {
      const sVal = ms > 11700 && ms < 13700 ? 0.13 : 0.05;
      lastRes = session.step(0.05, sVal, profile, t, 0.05, true, 0.05);
    }
    if (lastRes.status.phase === 'done' || lastRes.status.phase === 'failed') break;
  }

  assert.ok(lastRes);
  if (lastRes.updatedProfile) {
    assert.ok(
      lastRes.updatedProfile.primaryThreshold > lastRes.updatedProfile.primaryBaseline,
      'primaryThreshold must exceed baseline'
    );
    assert.ok(
      lastRes.updatedProfile.primaryThreshold < 0.13,
      `primaryThreshold (${lastRes.updatedProfile.primaryThreshold}) must stay below user peak (0.13)`
    );
    assert.ok(
      lastRes.updatedProfile.secondaryThreshold > lastRes.updatedProfile.secondaryBaseline,
      'secondaryThreshold must exceed baseline'
    );
    assert.ok(
      lastRes.updatedProfile.secondaryThreshold < 0.13,
      `secondaryThreshold (${lastRes.updatedProfile.secondaryThreshold}) must stay below user peak (0.13)`
    );
  } else {
    assert.equal(lastRes.status.phase, 'failed');
  }
});

test('Bidirectional nav: defaults use right/left head turn and legacy tilt profiles migrate cleanly', async () => {
  assert.equal(DEFAULT_CALIBRATION.primarySignal, 'head_turn_right');
  assert.equal(DEFAULT_CALIBRATION.prevSignal, 'head_turn_left');
  assert.equal(getOppositeNavSignal('head_turn_right'), 'head_turn_left');
  assert.equal(getOppositeNavSignal('head_turn_left'), 'head_turn_right');
  assert.equal(getOppositeNavSignal('smile'), 'none');

  const previousChrome = (globalThis as { chrome?: unknown }).chrome;
  const store: Record<string, unknown> = {
    nudge_calibration_v1: {
      ...DEFAULT_CALIBRATION,
      primarySignal: 'head_tilt_right',
      prevSignal: undefined,
      bidirectionalMigrated: false,
      thresholdFloorMigrated: true,
      calibrated: true,
    },
  };
  (globalThis as { chrome?: unknown }).chrome = {
    storage: {
      local: {
        get: async (key: string) => ({ [key]: store[key] }),
        set: async (values: Record<string, unknown>) => Object.assign(store, values),
      },
    },
  };

  const migrated = await loadCalibration();
  assert.equal(migrated.primarySignal, 'head_turn_right');
  assert.equal(migrated.prevSignal, 'head_turn_left');
  assert.equal(migrated.bidirectionalMigrated, true);
  assert.equal(migrated.calibrated, false);

  if (previousChrome === undefined) delete (globalThis as { chrome?: unknown }).chrome;
  else (globalThis as { chrome?: unknown }).chrome = previousChrome;
});

test('Bidirectional nav: frame arbitration & conflict policy support prevSignal', () => {
  const noEvent = { fired: false, heldLong: false, progress: 0 };
  const prevWinner = arbitrateFrameWinner({
    pEv: noEvent,
    prevEv: { fired: true, heldLong: false, progress: 1 },
    sEv: noEvent,
    tEv: noEvent,
    primaryRatio: 0,
    prevRatio: 1.3,
    secondaryRatio: 0,
    tertiaryRatio: 0,
  });
  assert.deepEqual(prevWinner, { channel: 'prev', kind: 'short' });

  const conflict = evaluateGestureConflicts({
    ...DEFAULT_CALIBRATION,
    primarySignal: 'head_turn_right',
    prevSignal: 'head_turn_right',
    secondarySignal: 'blink_hold',
  });
  assert.equal(conflict.level, 'error');
  assert.equal(conflict.prevConflictsWithNav, true);
});

test('Bidirectional nav: calibration measures asymmetric NEXT and PREV peaks independently', () => {
  const session = new CalibrationSession();
  const profile = makeProfile({
    calibrated: false,
    primarySignal: 'head_turn_right',
    prevSignal: 'head_turn_left',
  });
  session.start();

  let lastRes: ReturnType<CalibrationSession['step']> | null = null;
  const start = performance.now();
  for (let ms = 0; ms <= 15500; ms += 100) {
    const t = start + ms;
    if (ms < 3600) {
      lastRes = session.step(0.04, 0.04, profile, t, 0, true, 0.04);
    } else if (ms < 7200) {
      const nextVal = ms > 4500 && ms < 6500 ? 0.52 : 0.04;
      lastRes = session.step(nextVal, 0.04, profile, t, 0, true, 0.04);
    } else if (ms < 10800) {
      const prevVal = ms > 8100 && ms < 10100 ? 0.85 : 0.04;
      lastRes = session.step(0.04, 0.04, profile, t, 0, true, prevVal);
    } else {
      const selectVal = ms > 11700 && ms < 13700 ? 0.65 : 0.04;
      lastRes = session.step(0.04, selectVal, profile, t, 0, true, 0.04);
    }
    if (lastRes.status.phase === 'done' || lastRes.status.phase === 'failed') break;
  }

  assert.ok(lastRes?.updatedProfile);
  assert.equal(lastRes.status.phase, 'done');
  assert.ok(lastRes.updatedProfile.primaryThreshold > lastRes.updatedProfile.primaryBaseline);
  assert.ok(lastRes.updatedProfile.prevThreshold > lastRes.updatedProfile.prevBaseline);
  assert.ok(lastRes.updatedProfile.secondaryThreshold > lastRes.updatedProfile.secondaryBaseline);
  assert.notEqual(
    lastRes.updatedProfile.prevThreshold,
    lastRes.updatedProfile.primaryThreshold,
    'PREV threshold must reflect its own weaker/stronger comfortable movement range'
  );
  assert.ok(
    lastRes.updatedProfile.prevThreshold > lastRes.updatedProfile.primaryThreshold,
    'The larger PREV peak should produce a higher independent threshold'
  );
});

test('Single-switch calibration still calibrates its SELECT channel only', () => {
  const session = new CalibrationSession();
  const profile = makeProfile({ calibrated: false, controlMode: 'single_switch' });
  session.start();

  let lastRes: ReturnType<CalibrationSession['step']> | null = null;
  const start = performance.now();
  for (let ms = 0; ms <= 7500; ms += 100) {
    const t = start + ms;
    if (ms < 3600) {
      lastRes = session.step(0.04, 0.03, profile, t, 0, true, 0.04);
    } else {
      const selectVal = ms > 4500 && ms < 6500 ? 0.62 : 0.04;
      lastRes = session.step(selectVal, 0.03, profile, t, 0, true, 0.04);
    }
    if (lastRes.status.phase === 'done' || lastRes.status.phase === 'failed') break;
  }

  assert.ok(lastRes?.updatedProfile);
  assert.equal(lastRes.status.phase, 'done');
  assert.ok(lastRes.updatedProfile.primaryThreshold > lastRes.updatedProfile.primaryBaseline);
  assert.equal(lastRes.updatedProfile.prevThreshold, profile.prevThreshold);
  assert.equal(lastRes.updatedProfile.secondaryThreshold, profile.secondaryThreshold);
});

test('Threshold sanity: overly-sensitive stored thresholds migrate back to comfortable defaults', async () => {
  const previousChrome = (globalThis as { chrome?: unknown }).chrome;
  const store: Record<string, unknown> = {
    nudge_calibration_v1: {
      ...DEFAULT_CALIBRATION,
      bidirectionalMigrated: true,
      thresholdFloorMigrated: false,
      primaryThreshold: 0.05,
      prevThreshold: 0.14,
      secondaryThreshold: 0.26,
      calibrated: true,
    },
  };
  (globalThis as { chrome?: unknown }).chrome = {
    storage: {
      local: {
        get: async (key: string) => ({ [key]: store[key] }),
        set: async (values: Record<string, unknown>) => Object.assign(store, values),
      },
    },
  };

  const repaired = await loadCalibration();
  assert.equal(repaired.primaryThreshold, DEFAULT_CALIBRATION.primaryThreshold);
  assert.equal(repaired.prevThreshold, DEFAULT_CALIBRATION.prevThreshold);
  assert.equal(repaired.secondaryThreshold, DEFAULT_CALIBRATION.secondaryThreshold);
  assert.equal(repaired.calibrated, false);
  assert.equal(repaired.thresholdFloorMigrated, true);

  if (previousChrome === undefined) delete (globalThis as { chrome?: unknown }).chrome;
  else (globalThis as { chrome?: unknown }).chrome = previousChrome;
});

test('Threshold sanity: weak micro-motion during calibration fails instead of saving a 0.05 hair-trigger', () => {
  const session = new CalibrationSession();
  const profile = makeProfile({ calibrated: false });
  session.start();

  let lastRes: ReturnType<CalibrationSession['step']> | null = null;
  const start = performance.now();
  for (let ms = 0; ms <= 15500; ms += 100) {
    const t = start + ms;
    if (ms < 3600) {
      lastRes = session.step(0.01, 0.01, profile, t, 0, true, 0.01);
    } else if (ms < 7200) {
      const nextVal = ms > 4500 && ms < 6500 ? 0.10 : 0.01;
      lastRes = session.step(nextVal, 0.01, profile, t, 0, true, 0.01);
    } else if (ms < 10800) {
      const prevVal = ms > 8100 && ms < 10100 ? 0.10 : 0.01;
      lastRes = session.step(0.01, 0.01, profile, t, 0, true, prevVal);
    } else {
      const selectVal = ms > 11700 && ms < 13700 ? 0.10 : 0.01;
      lastRes = session.step(0.01, selectVal, profile, t, 0, true, 0.01);
    }
    if (lastRes.status.phase === 'done' || lastRes.status.phase === 'failed') break;
  }

  assert.ok(lastRes);
  assert.equal(lastRes.status.phase, 'failed');
  assert.equal(lastRes.updatedProfile, undefined);
});

test('Page intent detection classifies encyclopedic wiki pages as Reading instead of Video', () => {
  const prevDoc = (globalThis as { document?: unknown }).document;
  const prevWin = (globalThis as { window?: unknown }).window;
  (globalThis as { document?: unknown }).document = {
    title: 'Kiến – Wikipedia tiếng Việt',
    querySelector: () => ({ textContent: 'Kiến' }),
  };
  (globalThis as { window?: unknown }).window = {
    location: { hostname: 'vi.wikipedia.org', pathname: '/wiki/Ki%E1%BA%BFn' },
  };

  const wikiItems: AdaptiveActionItem[] = [
    {
      nudgeId: 'n1',
      label: 'Xem tập tin phương tiện',
      rawLabel: 'Xem tập tin phương tiện',
      category: 'navigation',
      kind: 'link',
      score: 10,
      isRisky: false,
      selectorHint: 'a',
    },
    {
      nudgeId: 'n2',
      label: 'Đăng nhập',
      rawLabel: 'Đăng nhập',
      category: 'account',
      kind: 'link',
      score: 8,
      isRisky: false,
      selectorHint: 'a',
    },
  ];
  assert.equal(detectPageIntent(wikiItems), 'Reading & Lookup');
  assert.equal(detectPageIntent(wikiItems, 'vi'), 'Đọc tin & Tra cứu');

  if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
  else (globalThis as { document?: unknown }).document = prevDoc;
  if (prevWin === undefined) delete (globalThis as { window?: unknown }).window;
  else (globalThis as { window?: unknown }).window = prevWin;
});
