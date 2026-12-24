import type { TriggerEvent } from '../shared/filters';
import { t, type UiLanguage } from '../shared/i18n';
import type { CalibrationProfile, FaceSignalType, HandSignalType } from '../shared/types';

export interface GestureConflictResult {
  level: 'none' | 'warn' | 'error';
  message: string;
  prevConflictsWithNav: boolean;
  secondaryConflictsWithPrimary: boolean;
  tertiaryConflictsWithNav: boolean;
}

const COUPLED_PAIRS: Array<{
  a: FaceSignalType | HandSignalType;
  b: FaceSignalType | HandSignalType;
  en: string;
  vi: string;
}> = [
  {
    a: 'mouth_open',
    b: 'smile',
    en: 'Mouth open and Smile share the mouth region — cross-talk is likely; consider recalibrating.',
    vi: 'Há miệng và Mỉm cười cùng dùng vùng miệng — dễ nhiễu chéo, nên Calibrate lại.',
  },
  {
    a: 'head_nod_down',
    b: 'blink_hold',
    en: 'Head nod down and Blink hold may mildly interfere with each other.',
    vi: 'Gật đầu xuống và Nhắm mắt giữ có thể hơi ảnh hưởng nhẹ lẫn nhau.',
  },
  {
    a: 'fist',
    b: 'open_palm',
    en: 'Fist and Open palm are opposite hand poses — rest in a neutral pose between gestures.',
    vi: 'Khép tay và Mở tay là hai thái cực đối ngược nhau — hãy thả lỏng ở mức trung tính giữa hai cử chỉ.',
  },
];

export function evaluateGestureConflicts(
  profile: CalibrationProfile,
  uiLang: UiLanguage = 'en'
): GestureConflictResult {
  if (profile.modality === 'manual') {
    return {
      level: 'none',
      message: '',
      prevConflictsWithNav: false,
      secondaryConflictsWithPrimary: false,
      tertiaryConflictsWithNav: false,
    };
  }

  const twoMotion = profile.controlMode === 'two_motion';
  const prevActive = twoMotion && profile.prevSignal !== 'none';
  const secondarySame = twoMotion && profile.primarySignal === profile.secondarySignal;
  const prevSame =
    prevActive &&
    (profile.prevSignal === profile.primarySignal ||
      profile.prevSignal === profile.secondarySignal);
  const tertiarySame =
    profile.modeSwitchSignal !== 'none' &&
    (profile.modeSwitchSignal === profile.primarySignal ||
      (prevActive && profile.modeSwitchSignal === profile.prevSignal) ||
      (twoMotion && profile.modeSwitchSignal === profile.secondarySignal));

  if (secondarySame) {
    return {
      level: 'error',
      message: t(
        uiLang,
        '⚠️ Move and Select gestures are identical — Select channel is temporarily locked to avoid accidental triggers. Pick 2 different gestures.',
        '⚠️ Cử động Chuyển và Chọn đang giống hệt nhau — kênh Chọn đã tạm khóa để tránh bấm nhầm. Hãy chọn 2 cử động khác nhau!'
      ),
      prevConflictsWithNav: prevSame,
      secondaryConflictsWithPrimary: true,
      tertiaryConflictsWithNav: tertiarySame,
    };
  }

  if (prevSame) {
    return {
      level: 'error',
      message: t(
        uiLang,
        '⚠️ Move Up (PREV) matches Move Down or Select — Move Up channel is temporarily locked.',
        '⚠️ Cử động Lên (PREV) đang trùng với cử động Xuống hoặc Chọn — kênh Lên đã tạm khóa.'
      ),
      prevConflictsWithNav: true,
      secondaryConflictsWithPrimary: false,
      tertiaryConflictsWithNav: tertiarySame,
    };
  }

  if (tertiarySame) {
    return {
      level: 'error',
      message: t(
        uiLang,
        '⚠️ Mode-switch gesture matches a navigation gesture — mode-switch channel is temporarily locked.',
        '⚠️ Cử động Đổi chế độ đang trùng với cử động điều hướng — kênh đổi chế độ thứ 3 đã tạm khóa.'
      ),
      prevConflictsWithNav: false,
      secondaryConflictsWithPrimary: false,
      tertiaryConflictsWithNav: true,
    };
  }

  if (twoMotion) {
    for (const pair of COUPLED_PAIRS) {
      const pairHit =
        (profile.primarySignal === pair.a && profile.secondarySignal === pair.b) ||
        (profile.primarySignal === pair.b && profile.secondarySignal === pair.a) ||
        (prevActive &&
          ((profile.prevSignal === pair.a && profile.secondarySignal === pair.b) ||
            (profile.prevSignal === pair.b && profile.secondarySignal === pair.a)));
      if (pairHit) {
        return {
          level: 'warn',
          message: t(uiLang, `ℹ️ Note: ${pair.en}`, `ℹ️ Lưu ý: ${pair.vi}`),
          prevConflictsWithNav: false,
          secondaryConflictsWithPrimary: false,
          tertiaryConflictsWithNav: false,
        };
      }
    }
  }

  return {
    level: 'none',
    message: '',
    prevConflictsWithNav: false,
    secondaryConflictsWithPrimary: false,
    tertiaryConflictsWithNav: false,
  };
}

export type FrameWinner =
  | { channel: 'none' }
  | { channel: 'primary'; kind: 'short' | 'long' }
  | { channel: 'prev'; kind: 'short' | 'long' }
  | { channel: 'secondary'; kind: 'short' | 'long' }
  | { channel: 'tertiary'; kind: 'short' | 'long' };

export function arbitrateFrameWinner(input: {
  pEv: TriggerEvent;
  prevEv?: TriggerEvent;
  sEv: TriggerEvent;
  tEv: TriggerEvent;
  primaryRatio: number;
  prevRatio?: number;
  secondaryRatio: number;
  tertiaryRatio: number;
}): FrameWinner {
  const candidates: Array<{
    channel: 'primary' | 'prev' | 'secondary' | 'tertiary';
    kind: 'short' | 'long';
    ratio: number;
    priority: number;
  }> = [];

  if (input.sEv.heldLong) {
    candidates.push({ channel: 'secondary', kind: 'long', ratio: input.secondaryRatio, priority: 3 });
  } else if (input.sEv.fired) {
    candidates.push({ channel: 'secondary', kind: 'short', ratio: input.secondaryRatio, priority: 2 });
  }

  if (input.pEv.heldLong) {
    candidates.push({ channel: 'primary', kind: 'long', ratio: input.primaryRatio, priority: 3 });
  } else if (input.pEv.fired) {
    candidates.push({ channel: 'primary', kind: 'short', ratio: input.primaryRatio, priority: 1 });
  }

  if (input.prevEv?.heldLong) {
    candidates.push({ channel: 'prev', kind: 'long', ratio: input.prevRatio ?? 0, priority: 3 });
  } else if (input.prevEv?.fired) {
    candidates.push({ channel: 'prev', kind: 'short', ratio: input.prevRatio ?? 0, priority: 1 });
  }

  if (input.tEv.heldLong) {
    candidates.push({ channel: 'tertiary', kind: 'long', ratio: input.tertiaryRatio, priority: 2 });
  } else if (input.tEv.fired) {
    candidates.push({ channel: 'tertiary', kind: 'short', ratio: input.tertiaryRatio, priority: 0 });
  }

  if (candidates.length === 0) return { channel: 'none' };

  candidates.sort((a, b) => {
    if (Math.abs(b.ratio - a.ratio) > 0.12) return b.ratio - a.ratio;
    return b.priority - a.priority;
  });

  const best = candidates[0];
  return { channel: best.channel, kind: best.kind };
}
