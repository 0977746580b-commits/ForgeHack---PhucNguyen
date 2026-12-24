import type { FaceSignalType, HandSignalType } from './types';

export const BLINK_SELECT_SUSTAIN_MS = 900;

export interface SecondaryGestureTiming {
  sustainMs: number;
  holdMs: number;
}

/**
 * A natural blink is too brief to be a reliable Select command. Blink Select
 * therefore needs an intentional ~900ms eye closure and never emits the
 * secondary long action (Back) while the eyes remain closed.
 */
export function getSecondaryGestureTiming(
  signal: FaceSignalType | HandSignalType,
  configuredSustainMs: number,
  configuredHoldMs: number
): SecondaryGestureTiming {
  if (signal === 'blink_hold') {
    return {
      sustainMs: Math.max(BLINK_SELECT_SUSTAIN_MS, configuredSustainMs + 60),
      holdMs: Number.MAX_SAFE_INTEGER,
    };
  }

  return {
    sustainMs: configuredSustainMs + 60,
    holdMs: configuredHoldMs,
  };
}

/**
 * Returns the natural opposite gesture for directional face navigation
 * (e.g. turn right = down/NEXT paired with turn left = up/PREV).
 */
export function getOppositeNavSignal(
  signal: FaceSignalType | HandSignalType
): FaceSignalType | HandSignalType | 'none' {
  switch (signal) {
    case 'head_turn_right':
      return 'head_turn_left';
    case 'head_turn_left':
      return 'head_turn_right';
    case 'head_tilt_right':
      return 'head_tilt_left';
    case 'head_tilt_left':
      return 'head_tilt_right';
    case 'head_nod_down':
      return 'head_nod_up';
    case 'head_nod_up':
      return 'head_nod_down';
    default:
      return 'none';
  }
}
