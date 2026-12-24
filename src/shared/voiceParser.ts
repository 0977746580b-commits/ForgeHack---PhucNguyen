import { t as tr, voiceLanguageToUiLanguage, type UiLanguage } from './i18n';
import { normalizeIntentText } from './intentCompiler';
import type { CalibrationProfile, FaceSignalType, HandSignalType } from './types';
import type {
  VoiceCommandAction,
  VoiceGestureConflictStatus,
  VoiceInterpretationCandidate,
  VoiceInterpretationResult,
  VoiceLanguage,
  VoiceMode,
  VoiceState,
  VoiceTranscriptEnvelope,
} from './voiceTypes';

const MOUTH_FACE_SIGNALS = new Set<FaceSignalType | HandSignalType | 'none'>([
  'mouth_open',
  'smile',
]);

interface CommandRule {
  id: string;
  aliases: string[];
  patterns: RegExp[];
  action: VoiceCommandAction;
  labelVi: string;
  /** Consequential commands MUST NEVER be matched or authorized via fuzzy matching */
  consequential?: boolean;
}

function getActionWithLang(rule: CommandRule, language?: VoiceLanguage): VoiceCommandAction {
  if (language === 'vi-VN') {
    return { ...rule.action, label: rule.labelVi };
  }
  return rule.action;
}

const COMMAND_RULES: CommandRule[] = [
  // Multi-word and high-specificity commands first to prevent prefix collisions
  {
    id: 'stop_listening',
    aliases: [
      'tat micro',
      'dung nghe',
      'dung micro',
      'ngung nghe',
      'tat mic',
      'stop listening',
      'mic off',
      'microphone off',
      'mute mic',
    ],
    patterns: [
      /^(tat micro|tat mic|dung nghe|dung micro|ngung nghe|stop listening|mic off|microphone off|mute mic)$/,
    ],
    action: { type: 'stop_listening', label: 'Turn Off Mic' },
    labelVi: 'Tắt Micro',
  },
  {
    id: 'switch_intent',
    aliases: [
      'che do muc tieu',
      'giong noi muc tieu',
      'muc tieu',
      'intent mode',
      'switch to intent',
    ],
    patterns: [/^(che do muc tieu|giong noi muc tieu|intent mode|switch to intent)$/],
    action: { type: 'switch_mode', mode: 'intent', label: 'Goal Mode (Intent)' },
    labelVi: 'Chế độ Mục tiêu (Intent)',
  },
  {
    id: 'switch_command',
    aliases: [
      'che do lenh',
      'giong noi lenh',
      'ra lenh',
      'command mode',
      'switch to command',
    ],
    patterns: [/^(che do lenh|giong noi lenh|command mode|switch to command)$/],
    action: { type: 'switch_mode', mode: 'command', label: 'Command Mode' },
    labelVi: 'Chế độ Lệnh (Command)',
  },
  {
    id: 'switch_dictation',
    aliases: [
      'che do nhap lieu',
      'che do nhap chu',
      'doc chinh ta',
      'che do doc chinh ta',
      'dictation mode',
      'start dictation',
      'switch to dictation',
    ],
    patterns: [
      /^(che do nhap lieu|che do nhap chu|doc chinh ta|che do doc chinh ta|dictation mode|start dictation|switch to dictation)$/,
    ],
    action: { type: 'switch_mode', mode: 'dictation', label: 'Dictation Mode' },
    labelVi: 'Chế độ Nhập liệu (Dictation)',
  },
  {
    id: 'intent_picker',
    aliases: [
      'chon muc tieu',
      'doi muc tieu',
      'mo muc tieu',
      'intent picker',
      'choose goal',
      'change goal',
      'select goal',
    ],
    patterns: [
      /^(chon muc tieu|doi muc tieu|mo muc tieu|intent picker|choose goal|change goal|select goal)$/,
    ],
    action: { type: 'intent_picker', label: 'Open Goal Picker' },
    labelVi: 'Mở chọn mục tiêu',
  },
  {
    id: 'clear_intent',
    aliases: [
      'che do thuong',
      'thoat muc tieu',
      'xoa muc tieu',
      'quay ve thuong',
      'normal mode',
      'clear goal',
      'reset goal',
      'exit intent',
    ],
    patterns: [
      /^(che do thuong|thoat muc tieu|xoa muc tieu|quay ve thuong|normal mode|clear goal|reset goal|exit intent)$/,
    ],
    action: { type: 'clear_intent', label: 'Return to Normal Mode' },
    labelVi: 'Về chế độ thường',
  },
  {
    id: 'confirm_risky',
    aliases: [
      'xac nhan thuc hien',
      'dong y thuc hien',
      'xac nhan',
      'dong y',
      'confirm action',
      'yes confirm',
      'confirm',
    ],
    patterns: [
      /^(xac nhan thuc hien|dong y thuc hien|xac nhan|dong y|confirm action|yes confirm|confirm)$/,
    ],
    action: { type: 'confirm_risky', label: 'Confirm Action' },
    labelVi: 'Xác nhận thao tác',
    consequential: true,
  },
  {
    id: 'correct_last',
    aliases: [
      'sua lai',
      'noi lai',
      'khong phai',
      'nham roi',
      'hieu nham',
      'correct',
      'correction',
      'fix that',
      'not that',
    ],
    patterns: [
      /^(sua lai|noi lai|khong phai|nham roi|hieu nham|correct|correction|fix that|not that)$/,
    ],
    action: { type: 'correct_last', label: 'Correct Last Phrase' },
    labelVi: 'Sửa lại câu nói',
  },
  {
    id: 'repeat_last',
    aliases: ['lap lai', 'doc lai', 'thu lai', 'repeat', 'say again', 'retry last'],
    patterns: [/^(lap lai|doc lai|thu lai|repeat|say again|retry last)$/],
    action: { type: 'repeat_last', label: 'Repeat Last Action' },
    labelVi: 'Lặp lại thao tác vừa rồi',
  },
  {
    id: 'cancel_pending',
    aliases: ['huy lenh', 'bo qua', 'thoi khong lam', 'cancel that', 'never mind', 'skip'],
    patterns: [/^(huy lenh|bo qua|thoi khong lam|cancel that|never mind|skip)$/],
    action: { type: 'cancel_pending', label: 'Cancel Pending Request' },
    labelVi: 'Hủy yêu cầu đang chờ',
  },
  // Browser-level navigation commands usable directly in Command mode
  {
    id: 'tab_new',
    aliases: ['mo tab moi', 'tab moi', 'new tab', 'open new tab'],
    patterns: [/^(mo tab moi|tab moi|new tab|open new tab)$/],
    action: { type: 'route_goal', goalText: 'new tab', label: 'Open New Tab' },
    labelVi: 'Mở tab mới',
  },
  {
    id: 'tab_next',
    aliases: ['tab tiep', 'tab sau', 'chuyen tab', 'next tab', 'switch tab'],
    patterns: [/^(tab tiep|tab sau|chuyen tab|next tab|switch tab)$/],
    action: { type: 'route_goal', goalText: 'next tab', label: 'Switch to Next Tab' },
    labelVi: 'Chuyển sang tab tiếp theo',
  },
  {
    id: 'tab_prev',
    aliases: ['tab truoc', 'quay lai tab truoc', 'previous tab', 'prev tab'],
    patterns: [/^(tab truoc|quay lai tab truoc|previous tab|prev tab)$/],
    action: { type: 'route_goal', goalText: 'prev tab', label: 'Switch to Previous Tab' },
    labelVi: 'Quay lại tab trước',
  },
  {
    id: 'history_back',
    aliases: ['lui trang', 'trang truoc', 'browser back', 'go back a page'],
    patterns: [/^(lui trang|trang truoc|browser back|go back a page)$/],
    action: { type: 'route_goal', goalText: 'browser back', label: 'Browser Back' },
    labelVi: 'Quay lại trang trước',
  },
  {
    id: 'history_forward',
    aliases: ['tien trang', 'trang sau', 'browser forward', 'go forward'],
    patterns: [/^(tien trang|trang sau|browser forward|go forward)$/],
    action: { type: 'route_goal', goalText: 'browser forward', label: 'Browser Forward' },
    labelVi: 'Tiến tới trang sau',
  },
  {
    id: 'tab_reload',
    aliases: ['tai lai trang', 'lam moi trang', 'reload page', 'refresh page', 'reload'],
    patterns: [/^(tai lai trang|lam moi trang|reload page|refresh page|reload)$/],
    action: { type: 'route_goal', goalText: 'reload page', label: 'Reload Page' },
    labelVi: 'Tải lại trang',
  },
  {
    id: 'tab_close',
    aliases: ['dong tab', 'tat tab', 'close tab'],
    patterns: [/^(dong tab|tat tab|close tab)$/],
    action: {
      type: 'route_goal',
      goalText: 'close tab',
      label: 'Close Current Tab',
      isConsequential: true,
    },
    labelVi: 'Đóng tab hiện tại',
    consequential: true,
  },
  {
    id: 'scroll_top',
    aliases: [
      'cuon len dau',
      've dau trang',
      'dau trang',
      'scroll to top',
      'scroll top',
      'go to top',
      'top of page',
    ],
    patterns: [
      /^(cuon len dau|ve dau trang|dau trang|scroll to top|scroll top|go to top|top of page)$/,
    ],
    action: { type: 'motion', command: 'SCROLL_TOP', label: 'Scroll to Top' },
    labelVi: 'Cuộn lên đầu',
  },
  {
    id: 'scroll_bottom',
    aliases: [
      'cuon xuong cuoi',
      've cuoi trang',
      'cuoi trang',
      'scroll to bottom',
      'scroll bottom',
      'go to bottom',
      'bottom of page',
    ],
    patterns: [
      /^(cuon xuong cuoi|ve cuoi trang|cuoi trang|scroll to bottom|scroll bottom|go to bottom|bottom of page)$/,
    ],
    action: { type: 'motion', command: 'SCROLL_BOTTOM', label: 'Scroll to Bottom' },
    labelVi: 'Cuộn xuống cuối',
  },
  {
    id: 'scroll_down',
    aliases: ['cuon xuong', 'keo xuong', 'xuong trang', 'scroll down', 'page down'],
    patterns: [/^(cuon xuong|keo xuong|xuong trang|scroll down|page down)$/],
    action: { type: 'motion', command: 'SCROLL_DOWN', label: 'Scroll Down' },
    labelVi: 'Cuộn xuống',
  },
  {
    id: 'scroll_up',
    aliases: ['cuon len', 'keo len', 'len trang', 'scroll up', 'page up'],
    patterns: [/^(cuon len|keo len|len trang|scroll up|page up)$/],
    action: { type: 'motion', command: 'SCROLL_UP', label: 'Scroll Up' },
    labelVi: 'Cuộn lên',
  },
  {
    id: 'nav_prev',
    aliases: [
      'quay lai muc truoc',
      'muc truoc',
      'len tren',
      'previous item',
      'go up',
      'move up',
      'prev',
      'previous',
      'up',
      'len',
      'truoc',
    ],
    patterns: [
      /^(quay lai muc truoc|muc truoc|len tren|previous item|go up|move up|prev|previous|up|len|truoc)$/,
    ],
    action: { type: 'motion', command: 'PREV', label: 'Prev' },
    labelVi: 'Lên (Prev)',
  },
  {
    id: 'nav_next',
    aliases: [
      'muc tiep theo',
      'tiep theo',
      'xuong duoi',
      'di xuong',
      'next item',
      'move down',
      'go down',
      'next',
      'down',
      'xuong',
      'tiep',
    ],
    patterns: [
      /^(muc tiep theo|tiep theo|xuong duoi|di xuong|next item|move down|go down|next|down|xuong|tiep)$/,
    ],
    action: { type: 'motion', command: 'NEXT', label: 'Next' },
    labelVi: 'Xuống (Next)',
  },
  {
    id: 'nav_select',
    aliases: [
      'chon muc nay',
      'bam chon',
      'chon di',
      'chon',
      'mo muc',
      'kich hoat',
      'ap dung',
      'select',
      'choose',
      'open',
      'activate',
      'click',
    ],
    patterns: [
      /^(chon muc nay|bam chon|chon di|chon|mo muc|kich hoat|ap dung|select|choose|open|activate|click)$/,
    ],
    action: { type: 'motion', command: 'SELECT', label: 'Select' },
    labelVi: 'Chọn (Select)',
  },
  {
    id: 'nav_back',
    aliases: ['quay lai', 'tro lai', 'lui lai', 'huy bo', 'huy', 'dong', 'go back', 'back', 'cancel', 'return'],
    patterns: [/^(quay lai|tro lai|lui lai|huy bo|huy|dong|go back|back|cancel|return)$/],
    action: { type: 'motion', command: 'BACK', label: 'Back' },
    labelVi: 'Quay lại (Back)',
  },
  {
    id: 'toggle_compact',
    aliases: ['thu gon', 'mo rong', 'che do gon', 'toggle compact', 'compact', 'expand'],
    patterns: [/^(thu gon|mo rong|che do gon|toggle compact|compact|expand)$/],
    action: { type: 'motion', command: 'TOGGLE_COMPACT', label: 'Toggle Compact' },
    labelVi: 'Thu gọn / Mở rộng',
  },
  {
    id: 'toggle_mode',
    aliases: [
      'doi che do cu chi',
      'che do tu quet',
      'switch control mode',
      'toggle mode',
      'single switch',
      'two motion',
    ],
    patterns: [
      /^(doi che do cu chi|che do tu quet|switch control mode|toggle mode|single switch|two motion)$/,
    ],
    action: { type: 'motion', command: 'TOGGLE_MODE', label: 'Switch Gesture Mode' },
    labelVi: 'Đổi chế độ cử chỉ',
  },
  {
    id: 'toggle_sleep',
    aliases: ['tam nghi', 'nghi ngoi', 'sleep nudge', 'pause nudge', 'sleep'],
    patterns: [/^(tam nghi|nghi ngoi|sleep nudge|pause nudge|sleep)$/],
    action: { type: 'motion', command: 'TOGGLE_SLEEP', label: 'Sleep Mode' },
    labelVi: 'Tạm nghỉ',
  },
];

const CONVERSATIONAL_FILLERS_RE =
  /^(?:nudge\s+)?(?:xin\s+vui\s+long|lam\s+on|vui\s+long|hay|cho\s+toi|giup\s+toi|please|can\s+you|hey\s+nudge)\s+/i;

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function similarityScore(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshteinDistance(a, b) / maxLen;
}

export function parseVoiceCommand(
  transcript: string,
  language?: VoiceLanguage
): VoiceCommandAction | null {
  const norm = normalizeIntentText(transcript);
  if (!norm) return null;

  for (const rule of COMMAND_RULES) {
    if (rule.patterns.some((re) => re.test(norm))) {
      return getActionWithLang(rule, language);
    }
  }
  return null;
}

/**
 * Rich Speech-to-Intent interpreter:
 * - Preserves rawTranscript separately from interpretedLabel.
 * - Uses bounded fuzzy matching in Command mode for non-consequential aliases ONLY.
 * - NEVER uses fuzzy matching to authorize consequential actions (confirm_risky, close_tab).
 * - Preserves literal dictation semantics in Dictation mode (zero fuzzy rewriting).
 */
export function interpretVoiceTranscript(
  transcript: string,
  mode: VoiceMode,
  language?: VoiceLanguage
): VoiceInterpretationResult {
  const rawTranscript = transcript;
  const norm = normalizeIntentText(transcript);
  const uiLang: UiLanguage = voiceLanguageToUiLanguage(language);

  if (mode === 'dictation') {
    return {
      rawTranscript,
      normalizedTranscript: norm,
      interpretedLabel: rawTranscript.trim()
        ? tr(uiLang, `Verbatim dictation: "${rawTranscript.trim()}"`, `Chính tả nguyên văn: "${rawTranscript.trim()}"`)
        : tr(uiLang, 'Empty', 'Trống'),
      matchType: 'literal_dictation',
      fuzzyMatched: false,
      requiresConfirmation: false,
      action: null,
    };
  }

  if (mode === 'intent') {
    const cleaned = norm.replace(CONVERSATIONAL_FILLERS_RE, '').trim();
    const isShortVague = !cleaned || cleaned.length < 2;
    return {
      rawTranscript,
      normalizedTranscript: norm,
      interpretedLabel: isShortVague
        ? tr(uiLang, 'Unclear goal', 'Chưa rõ mục tiêu')
        : tr(uiLang, `Goal: "${rawTranscript.trim()}"`, `Mục tiêu: "${rawTranscript.trim()}"`),
      matchType: isShortVague ? 'unrecognized' : 'intent_utterance',
      fuzzyMatched: false,
      requiresConfirmation: false,
      action: null,
    };
  }

  // Command mode: 1) Check exact alias match (also after stripping polite filler like "nudge next")
  if (!norm) {
    return {
      rawTranscript,
      normalizedTranscript: '',
      interpretedLabel: tr(uiLang, 'Could not hear command', 'Không nghe rõ lệnh'),
      matchType: 'unrecognized',
      fuzzyMatched: false,
      requiresConfirmation: false,
      action: null,
    };
  }

  const exact = parseVoiceCommand(norm, language);
  if (exact) {
    return {
      rawTranscript,
      normalizedTranscript: norm,
      interpretedLabel: exact.label,
      matchType: 'exact_alias',
      fuzzyMatched: false,
      similarityScore: 1,
      requiresConfirmation: false,
      action: exact,
    };
  }

  const strippedNorm = norm.replace(CONVERSATIONAL_FILLERS_RE, '').trim();
  if (strippedNorm && strippedNorm !== norm) {
    const exactStripped = parseVoiceCommand(strippedNorm, language);
    if (exactStripped) {
      return {
        rawTranscript,
        normalizedTranscript: norm,
        interpretedLabel: exactStripped.label,
        matchType: 'exact_alias',
        fuzzyMatched: false,
        similarityScore: 0.96,
        requiresConfirmation: false,
        action: exactStripped,
      };
    }
  }

  // 2) Limited fuzzy matching (bounded edit distance <= 2, alias length >= 4, score >= 0.72)
  const targetText = strippedNorm || norm;
  if (targetText.length < 4) {
    return {
      rawTranscript,
      normalizedTranscript: norm,
      interpretedLabel: tr(
        uiLang,
        `No matching command: "${rawTranscript.trim()}"`,
        `Không khớp lệnh: "${rawTranscript.trim()}"`
      ),
      matchType: 'unrecognized',
      fuzzyMatched: false,
      requiresConfirmation: false,
      action: null,
    };
  }

  const scoredRules: Array<{ rule: CommandRule; alias: string; score: number; dist: number }> = [];
  for (const rule of COMMAND_RULES) {
    let bestRuleMatch: { alias: string; score: number; dist: number } | null = null;
    for (const alias of rule.aliases) {
      if (alias.length < 4) continue;
      if (Math.abs(alias.length - targetText.length) > 2) continue;
      const dist = levenshteinDistance(targetText, alias);
      if (dist > 2) continue;
      const score = similarityScore(targetText, alias);
      if (score < 0.72) continue;
      if (!bestRuleMatch || score > bestRuleMatch.score) {
        bestRuleMatch = { alias, score, dist };
      }
    }
    if (bestRuleMatch) {
      scoredRules.push({ rule, ...bestRuleMatch });
    }
  }

  scoredRules.sort((a, b) => b.score - a.score);
  if (scoredRules.length === 0) {
    return {
      rawTranscript,
      normalizedTranscript: norm,
      interpretedLabel: tr(
        uiLang,
        `Unrecognized command: "${rawTranscript.trim()}"`,
        `Chưa nhận diện được lệnh cho "${rawTranscript.trim()}"`
      ),
      matchType: 'unrecognized',
      fuzzyMatched: false,
      requiresConfirmation: false,
      action: null,
    };
  }

  const top = scoredRules[0];
  const second = scoredRules[1];
  const topAction = getActionWithLang(top.rule, language);

  // CRITICAL SAFETY RULE: NEVER use fuzzy matching to authorize consequential actions!
  if (top.rule.consequential) {
    return {
      rawTranscript,
      normalizedTranscript: norm,
      interpretedLabel: tr(
        uiLang,
        `Blocked automatic fuzzy confirmation for "${topAction.label}"`,
        `Từ chối tự động xác nhận mờ cho "${topAction.label}"`
      ),
      matchType: 'ambiguous',
      fuzzyMatched: true,
      similarityScore: top.score,
      requiresConfirmation: true,
      blockedFuzzyConsequential: true,
      action: null,
      ambiguousCandidates: [
        {
          id: `blocked-conseq-${top.rule.id}`,
          label: tr(
            uiLang,
            `Say "${top.alias}" clearly or confirm with a gesture`,
            `Nói rõ "${top.alias}" hoặc xác nhận bằng cử chỉ`
          ),
          action: topAction,
        },
      ],
    };
  }

  // Ambiguous when two distinct non-consequential commands are nearly tied
  const nonConseqClose = scoredRules.filter(
    (s) => !s.rule.consequential && top.score - s.score <= 0.08
  );
  if (nonConseqClose.length > 1 && second && !second.rule.consequential && top.score - second.score <= 0.08) {
    const candidates: VoiceInterpretationCandidate[] = nonConseqClose.slice(0, 3).map((c) => {
      const act = getActionWithLang(c.rule, language);
      return {
        id: `cand-${c.rule.id}`,
        label: act.label,
        action: act,
      };
    });
    return {
      rawTranscript,
      normalizedTranscript: norm,
      interpretedLabel: tr(
        uiLang,
        `Ambiguous between ${candidates.map((c) => c.label).join(' / ')}`,
        `Mơ hồ giữa ${candidates.map((c) => c.label).join(' / ')}`
      ),
      matchType: 'ambiguous',
      fuzzyMatched: true,
      similarityScore: top.score,
      requiresConfirmation: true,
      action: null,
      ambiguousCandidates: candidates,
    };
  }

  return {
    rawTranscript,
    normalizedTranscript: norm,
    interpretedLabel: tr(uiLang, `${topAction.label} (approx.)`, `${topAction.label} (gần đúng)`),
    matchType: 'fuzzy_alias',
    fuzzyMatched: true,
    similarityScore: top.score,
    requiresConfirmation: true,
    action: topAction,
    ambiguousCandidates: [
      {
        id: `fuzzy-${top.rule.id}`,
        label: topAction.label,
        action: topAction,
      },
    ],
  };
}

/**
 * Dictation mode treats ordinary words (including "next", "select", "chọn")
 * strictly as dictated text. Only explicit "nudge ..." escape phrases exit dictation.
 */
export function parseDictationControlEscape(
  transcript: string
): 'stop_listening' | 'switch_command' | null {
  const norm = normalizeIntentText(transcript);
  if (!norm) return null;

  if (/^nudge\s+(stop|stop listening|mic off|tat micro|dung nghe|dung doc)$/.test(norm)) {
    return 'stop_listening';
  }
  if (/^nudge\s+(command|command mode|che do lenh)$/.test(norm)) {
    return 'switch_command';
  }
  return null;
}

export function isMouthGestureSignal(signal: FaceSignalType | HandSignalType | 'none'): boolean {
  return MOUTH_FACE_SIGNALS.has(signal);
}

/**
 * Prevents mouth movements during speech or dictation from firing face gestures,
 * while preserving non-mouth gestures (e.g. head turns or blink_hold) so the user
 * can still control or stop the microphone hands-free.
 */
export function evaluateVoiceGestureConflict(params: {
  voiceState: VoiceState;
  voiceMode: VoiceMode;
  speechActive: boolean;
  uiLang?: UiLanguage;
  profile: Pick<
    CalibrationProfile,
    'modality' | 'primarySignal' | 'prevSignal' | 'secondarySignal' | 'modeSwitchSignal'
  >;
}): VoiceGestureConflictStatus {
  const { voiceState, voiceMode, speechActive, profile, uiLang = 'en' } = params;
  if (profile.modality !== 'face') {
    return { suppressMouthGestures: false, allowNonMouthGestures: true };
  }

  const voiceRunning = voiceState === 'listening' || voiceState === 'processing';
  if (!voiceRunning) {
    return { suppressMouthGestures: false, allowNonMouthGestures: true };
  }

  const usesMouth =
    isMouthGestureSignal(profile.primarySignal) ||
    isMouthGestureSignal(profile.prevSignal) ||
    isMouthGestureSignal(profile.secondarySignal) ||
    isMouthGestureSignal(profile.modeSwitchSignal);

  if (voiceMode === 'dictation') {
    return {
      suppressMouthGestures: true,
      suppressReason: usesMouth
        ? tr(
            uiLang,
            'Voice Dictation active: mouth gestures (Mouth Open / Smile) paused to avoid false triggers while speaking.',
            'Đang bật Giọng nói (Dictation): tạm khóa cử động miệng (Há miệng / Mỉm cười) để tránh nhận nhầm khi đọc.'
          )
        : tr(
            uiLang,
            'Dictation active: mouth gestures safely locked; eye and head gestures remain active.',
            'Đang bật Dictation: cử động miệng được khóa an toàn; cử chỉ mắt/đầu vẫn hoạt động.'
          ),
      allowNonMouthGestures: true,
    };
  }

  if (speechActive) {
    return {
      suppressMouthGestures: true,
      suppressReason: usesMouth
        ? tr(
            uiLang,
            'Speech detected: pausing mouth gestures to prevent false triggers.',
            'Đang phát hiện giọng nói: tạm khóa cử động miệng để tránh xung đột cử chỉ.'
          )
        : undefined,
      allowNonMouthGestures: true,
    };
  }

  return {
    suppressMouthGestures: false,
    allowNonMouthGestures: true,
  };
}

export interface VoiceModeSuggestion {
  suggestedMode: VoiceMode;
  shortLabel: string;
  reason: string;
}

/**
 * Context-aware voice mode suggestion (non-binding advisory only).
 * Never silently weakens explicit mode overrides or safety gates.
 */
export function suggestVoiceModeForContext(
  ctx: {
    activeView?: string;
    hasActiveGoal?: boolean;
    hasValidDictationTarget?: boolean;
    dictationTargetSensitive?: boolean;
    uiLang?: UiLanguage;
  },
  uiLangParam?: UiLanguage
): VoiceModeSuggestion {
  const uiLang = uiLangParam ?? ctx.uiLang ?? 'en';
  if (ctx.hasValidDictationTarget && !ctx.dictationTargetSensitive) {
    return {
      suggestedMode: 'dictation',
      shortLabel: tr(uiLang, 'Dictation', 'Đọc chữ'),
      reason: tr(
        uiLang,
        'Text field selected — Dictation suggested for entering text.',
        'Đang chọn ô nhập liệu — gợi ý Đọc chữ để nhập nội dung.'
      ),
    };
  }

  if (
    ctx.activeView === 'confirm_risk' ||
    ctx.activeView === 'confirm_autofill' ||
    ctx.activeView === 'option_picker' ||
    ctx.activeView === 'group' ||
    ctx.activeView === 'controls' ||
    ctx.activeView === 'more_actions' ||
    ctx.activeView === 'workspace_more' ||
    ctx.activeView === 'review_form_summary'
  ) {
    return {
      suggestedMode: 'command',
      shortLabel: tr(uiLang, 'Command', 'Lệnh'),
      reason: tr(
        uiLang,
        'Browsing a list or confirmation — Command mode suggested (next, select, back).',
        'Đang duyệt danh sách hoặc xác nhận — gợi ý Lệnh (xuống, chọn, quay lại).'
      ),
    };
  }

  if (ctx.activeView === 'intent_workspace' && ctx.hasActiveGoal) {
    return {
      suggestedMode: 'command',
      shortLabel: tr(uiLang, 'Command', 'Lệnh'),
      reason: tr(
        uiLang,
        'Goal active — Command mode suggested to step through actions.',
        'Mục tiêu đang chạy — gợi ý Lệnh để điều khiển các bước.'
      ),
    };
  }

  return {
    suggestedMode: 'intent',
    shortLabel: tr(uiLang, 'Goal', 'Mục tiêu'),
    reason: tr(
      uiLang,
      'Goal mode suggested — say what you want to do on this page.',
      'Gợi ý Mục tiêu — nói điều bạn muốn làm trên trang.'
    ),
  };
}

function resolveDedupTimestamp(
  envelope: Pick<VoiceTranscriptEnvelope, 'capturedAt' | 'finalizedAt'>
): number {
  if (
    typeof envelope.finalizedAt === 'number' &&
    Number.isFinite(envelope.finalizedAt) &&
    envelope.finalizedAt >= envelope.capturedAt
  ) {
    return envelope.finalizedAt;
  }
  return envelope.capturedAt;
}

export class SpeechDeduplicator {
  private seenUtteranceIds = new Set<string>();
  private lastAccepted: { normText: string; mode: VoiceMode; timestamp: number } | null = null;

  constructor(private readonly dedupWindowMs = 2200) {}

  check(
    envelope: Pick<
      VoiceTranscriptEnvelope,
      'utteranceId' | 'transcript' | 'isFinal' | 'mode' | 'capturedAt' | 'finalizedAt'
    >
  ): { ok: true } | { ok: false; reason: 'not_final' | 'empty' | 'duplicate_id' | 'duplicate_window' } {
    if (!envelope.isFinal) {
      return { ok: false, reason: 'not_final' };
    }
    const normText = normalizeIntentText(envelope.transcript);
    if (!normText) {
      return { ok: false, reason: 'empty' };
    }
    if (this.seenUtteranceIds.has(envelope.utteranceId)) {
      return { ok: false, reason: 'duplicate_id' };
    }
    const eventTs = resolveDedupTimestamp(envelope);
    if (
      this.lastAccepted &&
      this.lastAccepted.normText === normText &&
      this.lastAccepted.mode === envelope.mode &&
      eventTs - this.lastAccepted.timestamp < this.dedupWindowMs
    ) {
      return { ok: false, reason: 'duplicate_window' };
    }
    return { ok: true };
  }

  record(
    envelope: Pick<
      VoiceTranscriptEnvelope,
      'utteranceId' | 'transcript' | 'mode' | 'capturedAt' | 'finalizedAt'
    >
  ): void {
    const normText = normalizeIntentText(envelope.transcript);
    if (!normText) return;
    this.seenUtteranceIds.add(envelope.utteranceId);
    if (this.seenUtteranceIds.size > 150) {
      const oldest = this.seenUtteranceIds.values().next().value;
      if (oldest) this.seenUtteranceIds.delete(oldest);
    }
    this.lastAccepted = {
      normText,
      mode: envelope.mode,
      timestamp: resolveDedupTimestamp(envelope),
    };
  }

  shouldAccept(
    envelope: Pick<
      VoiceTranscriptEnvelope,
      'utteranceId' | 'transcript' | 'isFinal' | 'mode' | 'capturedAt' | 'finalizedAt'
    >
  ): { ok: true } | { ok: false; reason: 'not_final' | 'empty' | 'duplicate_id' | 'duplicate_window' } {
    const result = this.check(envelope);
    if (!result.ok) return result;
    this.record(envelope);
    return { ok: true };
  }

  reset(): void {
    this.seenUtteranceIds.clear();
    this.lastAccepted = null;
  }
}
