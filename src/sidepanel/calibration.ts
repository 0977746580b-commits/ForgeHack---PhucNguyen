import { t, type UiLanguage } from '../shared/i18n';
import type { CalibrationProfile } from '../shared/types';

export type CalibrationPhase = 'idle' | 'rest' | 'primary' | 'prev' | 'secondary' | 'done' | 'failed';

export interface CalibrationStatus {
  phase: CalibrationPhase;
  secondsLeft: number;
  progress: number; // 0..1
  instruction: string;
  errorReason?: string;
}

const MIN_VALID_FRAMES_PER_PHASE = 8;
const MAX_REST_BASELINE = 0.65;

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function stdDev(arr: number[], avg: number): number {
  if (arr.length < 2) return 0.005;
  const variance = arr.reduce((acc, x) => acc + (x - avg) ** 2, 0) / arr.length;
  return Math.sqrt(variance);
}

function topPercentileMean(arr: number[], fraction = 0.18): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => b - a);
  const count = Math.max(1, Math.floor(sorted.length * fraction));
  return mean(sorted.slice(0, count));
}

function evaluateChannel(
  restSamples: number[],
  activeSamples: number[],
  channelName: string,
  uiLang: UiLanguage = 'en'
):
  | { ok: true; baseline: number; noise: number; threshold: number }
  | { ok: false; reason: string } {
  if (restSamples.length < MIN_VALID_FRAMES_PER_PHASE) {
    return {
      ok: false,
      reason: t(
        uiLang,
        `Calibration failed (${channelName}): Not enough valid frames while resting.`,
        `Calibration thất bại (${channelName}): Không đủ khung hình nhận diện khi thả lỏng.`
      ),
    };
  }
  if (activeSamples.length < MIN_VALID_FRAMES_PER_PHASE) {
    return {
      ok: false,
      reason: t(
        uiLang,
        `Calibration failed (${channelName}): Lost camera tracking during the gesture.`,
        `Calibration thất bại (${channelName}): Mất nhận diện camera khi thực hiện cử động.`
      ),
    };
  }

  const baseline = mean(restSamples);
  const noise = stdDev(restSamples, baseline);
  const peak = topPercentileMean(activeSamples, 0.18);

  if (baseline >= MAX_REST_BASELINE) {
    return {
      ok: false,
      reason: t(
        uiLang,
        `Calibration failed (${channelName}): Resting baseline signal too high (${baseline.toFixed(2)}). Relax or choose another gesture.`,
        `Calibration thất bại (${channelName}): Tín hiệu nền quá cao (${baseline.toFixed(2)}). Hãy thả lỏng hoặc đổi cử chỉ khác.`
      ),
    };
  }

  const separation = peak - baseline;
  const minSeparation = Math.max(0.14, noise * 3.5);
  if (separation < minSeparation) {
    return {
      ok: false,
      reason: t(
        uiLang,
        `Calibration failed (${channelName}): Gesture did not separate cleanly from rest (baseline ${baseline.toFixed(2)}, peak ${peak.toFixed(2)}). Exaggerate slightly or use safe defaults.`,
        `Calibration thất bại (${channelName}): Cử động chưa tách biệt rõ khỏi trạng thái nghỉ (nền ${baseline.toFixed(2)}, đỉnh ${peak.toFixed(2)}). Hãy làm rõ hơn hoặc giữ ngưỡng mặc định.`
      ),
    };
  }

  const rawThreshold = baseline + Math.max(noise * 3.5, separation * 0.52);
  const threshold = Math.min(0.92, Math.max(0.22, rawThreshold));

  // Strict invariant: threshold must sit strictly between resting baseline and user's gesture peak
  if (threshold <= baseline + 0.01 || threshold >= peak * 0.95) {
    return {
      ok: false,
      reason: t(
        uiLang,
        `Calibration failed (${channelName}): Could not determine a safe threshold (baseline ${baseline.toFixed(2)}, threshold ${threshold.toFixed(2)}, peak ${peak.toFixed(2)}). Try a clearer gesture or keep safe defaults.`,
        `Calibration thất bại (${channelName}): Không tìm được ngưỡng an toàn (nền ${baseline.toFixed(2)}, ngưỡng ${threshold.toFixed(2)}, đỉnh ${peak.toFixed(2)}). Hãy thử làm rõ hơn hoặc giữ ngưỡng mặc định.`
      ),
    };
  }

  return {
    ok: true,
    baseline: Number(baseline.toFixed(3)),
    noise: Number(noise.toFixed(3)),
    threshold: Number(threshold.toFixed(3)),
  };
}

export class CalibrationSession {
  private phase: CalibrationPhase = 'idle';
  private phaseStartMs = 0;
  private restPrimary: number[] = [];
  private restPrev: number[] = [];
  private restSecondary: number[] = [];
  private restTertiary: number[] = [];
  private activePrimary: number[] = [];
  private activePrev: number[] = [];
  private activeSecondary: number[] = [];
  private errorReason = '';

  private readonly phaseDurationMs = 3500;

  start(): void {
    this.phase = 'rest';
    this.phaseStartMs = performance.now();
    this.restPrimary = [];
    this.restPrev = [];
    this.restSecondary = [];
    this.restTertiary = [];
    this.activePrimary = [];
    this.activePrev = [];
    this.activeSecondary = [];
    this.errorReason = '';
  }

  cancel(): void {
    this.phase = 'idle';
    this.errorReason = '';
  }

  isRunning(): boolean {
    return (
      this.phase === 'rest' ||
      this.phase === 'primary' ||
      this.phase === 'prev' ||
      this.phase === 'secondary'
    );
  }

  step(
    primaryVal: number,
    secondaryVal: number,
    profile: CalibrationProfile,
    now: number = performance.now(),
    tertiaryVal = 0,
    detected = true,
    prevVal = 0,
    uiLang: UiLanguage = 'en'
  ): { status: CalibrationStatus; updatedProfile?: CalibrationProfile } {
    if (this.phase === 'idle' || this.phase === 'done' || this.phase === 'failed') {
      return {
        status: {
          phase: this.phase,
          secondsLeft: 0,
          progress: this.phase === 'done' ? 1 : 0,
          instruction: this.phase === 'failed' ? this.errorReason : '',
          errorReason: this.phase === 'failed' ? this.errorReason : undefined,
        },
      };
    }

    const elapsed = now - this.phaseStartMs;
    const progress = Math.min(1, elapsed / this.phaseDurationMs);
    const secondsLeft = Math.max(0, Math.ceil((this.phaseDurationMs - elapsed) / 1000));

    if (this.phase === 'rest') {
      if (detected && Number.isFinite(primaryVal) && Number.isFinite(secondaryVal)) {
        this.restPrimary.push(primaryVal);
        this.restSecondary.push(secondaryVal);
        if (Number.isFinite(prevVal)) this.restPrev.push(prevVal);
        if (Number.isFinite(tertiaryVal)) this.restTertiary.push(tertiaryVal);
      }

      if (elapsed >= this.phaseDurationMs) {
        if (this.restPrimary.length < MIN_VALID_FRAMES_PER_PHASE) {
          return this.fail(
            t(
              uiLang,
              'Calibration failed: Face or hand was not detected during baseline measurement.',
              'Calibration thất bại: Không phát hiện được khuôn mặt/bàn tay trước camera trong bước đo nền.'
            )
          );
        }
        this.phase = 'primary';
        this.phaseStartMs = now;
      }

      return {
        status: {
          phase: 'rest',
          secondsLeft,
          progress,
          instruction: detected
            ? t(
                uiLang,
                profile.controlMode === 'single_switch'
                  ? 'Step 1/2: Relax naturally to measure resting baseline…'
                  : 'Step 1/4: Relax naturally to measure resting baseline…',
                profile.controlMode === 'single_switch'
                  ? 'Bước 1/2: Thả lỏng tự nhiên để máy đo độ rung nền…'
                  : 'Bước 1/4: Thả lỏng tự nhiên để máy đo độ rung nền…'
              )
            : t(
                uiLang,
                'Step 1/3: ⚠️ Face or hand not visible in camera…',
                'Bước 1/3: ⚠️ Chưa thấy khuôn mặt/bàn tay trước camera…'
              ),
        },
      };
    }

    if (this.phase === 'primary') {
      if (detected && Number.isFinite(primaryVal)) {
        this.activePrimary.push(primaryVal);
      }

      if (elapsed >= this.phaseDurationMs) {
        if (this.activePrimary.length < MIN_VALID_FRAMES_PER_PHASE) {
          return this.fail(
            t(
              uiLang,
              profile.controlMode === 'single_switch'
                ? 'Calibration failed: Lost camera tracking during SELECT gesture measurement.'
                : 'Calibration failed: Lost camera tracking during NEXT gesture measurement.',
              profile.controlMode === 'single_switch'
                ? 'Calibration thất bại: Mất tín hiệu camera trong bước đo cử động CHỌN.'
                : 'Calibration thất bại: Mất tín hiệu camera trong bước đo cử động XUỐNG.'
            )
          );
        }
        if (profile.controlMode === 'single_switch') {
          return this.finalize(profile, uiLang);
        }
        this.phase = profile.prevSignal !== 'none' ? 'prev' : 'secondary';
        this.phaseStartMs = now;
      }

      return {
        status: {
          phase: 'primary',
          secondsLeft,
          progress,
          instruction: detected
            ? profile.controlMode === 'single_switch'
              ? t(
                  uiLang,
                  'Step 2/2: Perform your SELECT gesture, then relax (2–3 times)…',
                  'Bước 2/2: Thực hiện cử động CHỌN, rồi thả về nghỉ (2–3 lần)…'
                )
              : t(
                  uiLang,
                  'Step 2/4: Perform your NEXT gesture, then relax (2–3 times)…',
                  'Bước 2/4: Thực hiện cử động XUỐNG, rồi thả về nghỉ (2–3 lần)…'
                )
            : t(
                uiLang,
                'Step 2: ⚠️ Tracking lost — keep your face or hand in frame…',
                'Bước 2: ⚠️ Mất tín hiệu camera — hãy giữ mặt/tay trong khung hình…'
              ),
        },
      };
    }

    if (this.phase === 'prev') {
      if (detected && Number.isFinite(prevVal)) {
        this.activePrev.push(prevVal);
      }

      if (elapsed >= this.phaseDurationMs) {
        if (this.activePrev.length < MIN_VALID_FRAMES_PER_PHASE) {
          return this.fail(
            t(
              uiLang,
              'Calibration failed: Lost camera tracking during PREV gesture measurement.',
              'Calibration thất bại: Mất tín hiệu camera trong bước đo cử động LÊN.'
            )
          );
        }
        this.phase = 'secondary';
        this.phaseStartMs = now;
      }

      return {
        status: {
          phase: 'prev',
          secondsLeft,
          progress,
          instruction: detected
            ? t(
                uiLang,
                'Step 3/4: Perform your PREV gesture, then relax (2–3 times)…',
                'Bước 3/4: Thực hiện cử động LÊN, rồi thả về nghỉ (2–3 lần)…'
              )
            : t(
                uiLang,
                'Step 3/4: ⚠️ Tracking lost — keep your face or hand in frame…',
                'Bước 3/4: ⚠️ Mất tín hiệu camera — hãy giữ mặt/tay trong khung hình…'
              ),
        },
      };
    }

    // phase === 'secondary'
    if (detected && Number.isFinite(secondaryVal)) {
      this.activeSecondary.push(secondaryVal);
    }

    if (elapsed >= this.phaseDurationMs) {
      return this.finalize(profile, uiLang);
    }

    return {
      status: {
        phase: 'secondary',
        secondsLeft,
        progress,
        instruction: detected
          ? t(
              uiLang,
              'Step 4/4: Perform your SELECT gesture, then relax (2–3 times)…',
              'Bước 4/4: Thực hiện cử động XÁC NHẬN, rồi thả về nghỉ (2–3 lần)…'
            )
          : t(
              uiLang,
              'Step 4/4: ⚠️ Tracking lost — keep your face or hand in frame…',
              'Bước 4/4: ⚠️ Mất tín hiệu camera — hãy giữ mặt/tay trong khung hình…'
            ),
      },
    };
  }

  private fail(reason: string): { status: CalibrationStatus } {
    this.phase = 'failed';
    this.errorReason = reason;
    return {
      status: {
        phase: 'failed',
        secondsLeft: 0,
        progress: 0,
        instruction: reason,
        errorReason: reason,
      },
    };
  }

  private finalize(
    base: CalibrationProfile,
    uiLang: UiLanguage = 'en'
  ): {
    status: CalibrationStatus;
    updatedProfile?: CalibrationProfile;
  } {
    const primaryEval = evaluateChannel(
      this.restPrimary,
      this.activePrimary,
      t(uiLang, 'Primary gesture', 'Cử động chính'),
      uiLang
    );
    if (!primaryEval.ok) {
      return this.fail(primaryEval.reason);
    }

    let sBase = base.secondaryBaseline;
    let sNoise = base.secondaryNoise;
    let sThreshold = base.secondaryThreshold;

    if (base.controlMode === 'two_motion') {
      const secondaryEval = evaluateChannel(
        this.restSecondary,
        this.activeSecondary,
        t(uiLang, 'Select gesture', 'Cử động xác nhận'),
        uiLang
      );
      if (!secondaryEval.ok) {
        return this.fail(secondaryEval.reason);
      }
      sBase = secondaryEval.baseline;
      sNoise = secondaryEval.noise;
      sThreshold = secondaryEval.threshold;
    }

    let prevBase = base.prevBaseline;
    let prevNoise = base.prevNoise;
    let prevThreshold = base.prevThreshold;
    if (base.controlMode === 'two_motion' && base.prevSignal !== 'none') {
      const prevEval = evaluateChannel(
        this.restPrev,
        this.activePrev,
        t(uiLang, 'PREV gesture', 'Cử động LÊN'),
        uiLang
      );
      if (!prevEval.ok) {
        return this.fail(prevEval.reason);
      }
      prevBase = prevEval.baseline;
      prevNoise = prevEval.noise;
      prevThreshold = prevEval.threshold;
    }

    let modeSwitchThreshold = base.modeSwitchThreshold;
    if (base.modeSwitchSignal !== 'none' && this.restTertiary.length >= MIN_VALID_FRAMES_PER_PHASE) {
      const tBase = mean(this.restTertiary);
      const tNoise = stdDev(this.restTertiary, tBase);
      if (tBase >= MAX_REST_BASELINE) {
        return this.fail(
          t(
            uiLang,
            `Calibration failed (Mode-switch gesture): Resting signal too high (${tBase.toFixed(2)}). Choose another gesture.`,
            `Calibration thất bại (Cử động đổi chế độ): Tín hiệu nền quá cao (${tBase.toFixed(2)}). Hãy chọn cử chỉ khác.`
          )
        );
      }
      modeSwitchThreshold = Math.min(0.92, Math.max(0.42, tBase + Math.max(tNoise * 4.0, 0.24)));
    }

    this.phase = 'done';
    return {
      status: {
        phase: 'done',
        secondsLeft: 0,
        progress: 1,
        instruction: t(
          uiLang,
          'Personal calibration complete!',
          'Đã hoàn tất calibration cá nhân!'
        ),
      },
      updatedProfile: {
        ...base,
        primaryBaseline: primaryEval.baseline,
        primaryNoise: primaryEval.noise,
        primaryThreshold: primaryEval.threshold,
        prevBaseline: prevBase,
        prevNoise,
        prevThreshold,
        secondaryBaseline: sBase,
        secondaryNoise: sNoise,
        secondaryThreshold: sThreshold,
        modeSwitchThreshold: Number(modeSwitchThreshold.toFixed(3)),
        calibrated: true,
        updatedAt: Date.now(),
      },
    };
  }
}
