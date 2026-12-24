/**
 * Signal smoothing and anti-tremor filtering utilities.
 * Includes:
 * - EMA smoothing
 * - Sustain / Dwell-to-trigger (prevents accidental twitches / head-tilt false triggers)
 * - Mutually exclusive Short vs Long gesture state machine (P0.1 fix)
 * - Hysteresis + Cooldown + Neutral-release requirement before rearming
 */

export class ExponentialSmoother {
  private value: number | null = null;

  constructor(private alpha: number = 0.28) {}

  reset(): void {
    this.value = null;
  }

  update(raw: number): number {
    if (!Number.isFinite(raw)) return this.value ?? 0;
    if (this.value === null) {
      this.value = raw;
      return raw;
    }
    this.value = this.alpha * raw + (1 - this.alpha) * this.value;
    return this.value;
  }
}

export interface TriggerEvent {
  fired: boolean;
  heldLong: boolean;
  progress: number; // 0..1 progress toward trigger
}

export type DetectorTelemetryPhase =
  | 'ready'
  | 'arming'
  | 'holding_short'
  | 'holding_long'
  | 'triggered'
  | 'cancelled'
  | 'release_to_rearm';

export interface DetectorTelemetry {
  phase: DetectorTelemetryPhase;
  progress: number;
  signalRatio: number;
  shortReady: boolean;
  triggeredKind?: 'short' | 'long';
  elapsedMs: number;
  targetMs: number;
  waitingRelease: boolean;
}

type DetectorState = 'idle' | 'arming' | 'wait_release';

/**
 * Mutually-exclusive Sustain + Hysteresis + Cooldown + Hold detector:
 * - When `holdMs > 0` (long-hold action enabled):
 *   - Signal must stay >= `enterThreshold` for `sustainMs` to arm.
 *   - Releasing (< `exitThreshold`) after `sustainMs` and before `holdMs` emits `fired: true` (SHORT) once.
 *   - Holding until `holdMs` emits `heldLong: true` (LONG) once and enters `wait_release`.
 *   - A single continuous gesture NEVER emits both SHORT and LONG.
 * - When `holdMs <= 0`:
 *   - Emits `fired: true` upon reaching `sustainMs`, then enters `wait_release`.
 * - Must return below `exitThreshold` (neutral release) before rearming.
 */
export class SignalTriggerDetector {
  private state: DetectorState = 'idle';
  private aboveSince = 0;
  private sustained = false;
  private lastFiredAt = 0;
  private lastTelemetry: DetectorTelemetry = {
    phase: 'ready',
    progress: 0,
    signalRatio: 0,
    shortReady: false,
    elapsedMs: 0,
    targetMs: 0,
    waitingRelease: false,
  };

  /**
   * Reset detector state.
   * Pass `waitForNeutral = true` on tracking recovery or gesture switch so a
   * mid-gesture value must return below exitThreshold before arming a new command.
   */
  reset(waitForNeutral: boolean = false): void {
    this.state = waitForNeutral ? 'wait_release' : 'idle';
    this.aboveSince = 0;
    this.sustained = false;
    this.lastTelemetry = {
      phase: waitForNeutral ? 'release_to_rearm' : 'ready',
      progress: 0,
      signalRatio: 0,
      shortReady: false,
      elapsedMs: 0,
      targetMs: 0,
      waitingRelease: waitForNeutral,
    };
  }

  /** Enter the neutral-release gate after tracking loss or a gesture assignment change. */
  waitForNeutral(): void {
    this.reset(true);
  }

  getTelemetry(): DetectorTelemetry {
    return this.lastTelemetry;
  }

  update(
    value: number,
    threshold: number,
    sustainMs: number,
    cooldownMs: number,
    holdMs: number = 0,
    lockedUntil: number = 0,
    now: number = performance.now()
  ): TriggerEvent {
    if (!Number.isFinite(value)) {
      this.lastTelemetry = {
        phase: this.state === 'wait_release' ? 'release_to_rearm' : 'ready',
        progress: 0,
        signalRatio: 0,
        shortReady: false,
        elapsedMs: 0,
        targetMs: Math.max(0, sustainMs),
        waitingRelease: this.state === 'wait_release',
      };
      return { fired: false, heldLong: false, progress: 0 };
    }

    const enterThreshold = Math.max(0.05, threshold);
    const exitThreshold = enterThreshold * 0.6;
    const requiredSustain = Math.max(0, sustainMs);
    const signalRatio = Math.min(1, Math.max(0, value / enterThreshold));
    const hasFiniteLongHold = holdMs > 0 && Number.isFinite(holdMs) && holdMs < 1e9;

    if (this.state === 'wait_release') {
      if (value < exitThreshold) {
        this.state = 'idle';
        this.aboveSince = 0;
        this.sustained = false;
        this.lastTelemetry = {
          phase: 'ready',
          progress: 0,
          signalRatio,
          shortReady: false,
          elapsedMs: 0,
          targetMs: requiredSustain,
          waitingRelease: false,
        };
      } else {
        this.lastTelemetry = {
          phase: 'release_to_rearm',
          progress: 0,
          signalRatio,
          shortReady: false,
          elapsedMs: 0,
          targetMs: 0,
          waitingRelease: true,
        };
      }
      return { fired: false, heldLong: false, progress: 0 };
    }

    if (this.state === 'idle') {
      // Cross-talk lockout from another channel prevents arming
      if (now < lockedUntil) {
        this.lastTelemetry = {
          phase: 'ready',
          progress: 0,
          signalRatio,
          shortReady: false,
          elapsedMs: 0,
          targetMs: requiredSustain,
          waitingRelease: false,
        };
        return { fired: false, heldLong: false, progress: 0 };
      }

      if (value >= enterThreshold) {
        this.state = 'arming';
        this.aboveSince = now;
        this.sustained = requiredSustain === 0;

        if (this.sustained && holdMs <= 0 && now - this.lastFiredAt >= cooldownMs) {
          this.lastFiredAt = now;
          this.state = 'wait_release';
          this.lastTelemetry = {
            phase: 'triggered',
            progress: 1,
            signalRatio: 1,
            shortReady: true,
            triggeredKind: 'short',
            elapsedMs: 0,
            targetMs: 0,
            waitingRelease: true,
          };
          return { fired: true, heldLong: false, progress: 1 };
        }
        const initialProgress = this.sustained ? 1 : 0.05;
        this.lastTelemetry = {
          phase: this.sustained ? (hasFiniteLongHold ? 'holding_long' : 'holding_short') : 'arming',
          progress: initialProgress,
          signalRatio: 1,
          shortReady: this.sustained,
          elapsedMs: 0,
          targetMs: this.sustained && hasFiniteLongHold ? holdMs : requiredSustain,
          waitingRelease: false,
        };
        return {
          fired: false,
          heldLong: false,
          progress: initialProgress,
        };
      }

      this.lastTelemetry = {
        phase: 'ready',
        progress: 0,
        signalRatio,
        shortReady: false,
        elapsedMs: 0,
        targetMs: requiredSustain,
        waitingRelease: false,
      };
      return {
        fired: false,
        heldLong: false,
        progress: Math.min(0.5, Math.max(0, (value / enterThreshold) * 0.5)),
      };
    }

    // state === 'arming'
    const held = Math.max(0, now - this.aboveSince);

    if (!this.sustained) {
      if (value < enterThreshold) {
        this.state = 'idle';
        this.aboveSince = 0;
        this.lastTelemetry = {
          phase: 'cancelled',
          progress: 0,
          signalRatio,
          shortReady: false,
          elapsedMs: held,
          targetMs: requiredSustain,
          waitingRelease: false,
        };
        return { fired: false, heldLong: false, progress: 0 };
      }
      if (held >= requiredSustain) {
        this.sustained = true;
      } else {
        const progress = requiredSustain > 0 ? Math.min(0.99, held / requiredSustain) : 0.99;
        this.lastTelemetry = {
          phase: 'arming',
          progress,
          signalRatio: 1,
          shortReady: false,
          elapsedMs: held,
          targetMs: requiredSustain,
          waitingRelease: false,
        };
        return { fired: false, heldLong: false, progress };
      }
    }

    // Gesture has met sustainMs
    if (holdMs > 0) {
      // Check release first -> emit SHORT gesture exclusively
      if (value < exitThreshold) {
        this.state = 'idle';
        this.aboveSince = 0;
        this.sustained = false;
        if (now >= lockedUntil && now - this.lastFiredAt >= cooldownMs) {
          this.lastFiredAt = now;
          this.lastTelemetry = {
            phase: 'triggered',
            progress: 1,
            signalRatio,
            shortReady: true,
            triggeredKind: 'short',
            elapsedMs: held,
            targetMs: requiredSustain,
            waitingRelease: false,
          };
          return { fired: true, heldLong: false, progress: 1 };
        }
        this.lastTelemetry = {
          phase: 'cancelled',
          progress: 0,
          signalRatio,
          shortReady: false,
          elapsedMs: held,
          targetMs: requiredSustain,
          waitingRelease: false,
        };
        return { fired: false, heldLong: false, progress: 0 };
      }

      // Check long-hold threshold -> emit LONG gesture exclusively and wait for release
      if (held >= holdMs) {
        this.state = 'wait_release';
        this.aboveSince = 0;
        this.sustained = false;
        if (now >= lockedUntil && now - this.lastFiredAt >= cooldownMs) {
          this.lastFiredAt = now;
          this.lastTelemetry = {
            phase: 'triggered',
            progress: 1,
            signalRatio: 1,
            shortReady: true,
            triggeredKind: 'long',
            elapsedMs: held,
            targetMs: holdMs,
            waitingRelease: true,
          };
          return { fired: false, heldLong: true, progress: 1 };
        }
        this.lastTelemetry = {
          phase: 'release_to_rearm',
          progress: 0,
          signalRatio: 1,
          shortReady: false,
          elapsedMs: held,
          targetMs: holdMs,
          waitingRelease: true,
        };
        return { fired: false, heldLong: false, progress: 0 };
      }

      // Still holding between sustainMs and holdMs: show progress toward hold
      const holdProgress = Math.min(0.99, Math.max(0.5, held / holdMs));
      const holdDisplayProgress = hasFiniteLongHold ? Math.min(0.99, held / holdMs) : 1;
      this.lastTelemetry = {
        phase: hasFiniteLongHold ? 'holding_long' : 'holding_short',
        progress: holdDisplayProgress,
        signalRatio: 1,
        shortReady: true,
        elapsedMs: held,
        targetMs: hasFiniteLongHold ? holdMs : requiredSustain,
        waitingRelease: false,
      };
      return { fired: false, heldLong: false, progress: holdProgress };
    }

    // holdMs <= 0: emit SHORT immediately once sustained, then require neutral release
    if (value < exitThreshold) {
      this.state = 'idle';
      this.aboveSince = 0;
      this.sustained = false;
      this.lastTelemetry = {
        phase: 'cancelled',
        progress: 0,
        signalRatio,
        shortReady: false,
        elapsedMs: held,
        targetMs: requiredSustain,
        waitingRelease: false,
      };
      return { fired: false, heldLong: false, progress: 0 };
    }

    if (now >= lockedUntil && now - this.lastFiredAt >= cooldownMs) {
      this.lastFiredAt = now;
      this.state = 'wait_release';
      this.aboveSince = 0;
      this.sustained = false;
      this.lastTelemetry = {
        phase: 'triggered',
        progress: 1,
        signalRatio: 1,
        shortReady: true,
        triggeredKind: 'short',
        elapsedMs: held,
        targetMs: requiredSustain,
        waitingRelease: true,
      };
      return { fired: true, heldLong: false, progress: 1 };
    }

    this.lastTelemetry = {
      phase: 'release_to_rearm',
      progress: 0,
      signalRatio: 1,
      shortReady: false,
      elapsedMs: held,
      targetMs: requiredSustain,
      waitingRelease: true,
    };
    return { fired: false, heldLong: false, progress: 1 };
  }
}
