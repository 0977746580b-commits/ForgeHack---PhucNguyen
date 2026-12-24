import type { ActionGroup, AdaptiveActionItem, ControlMode } from '../shared/types';
import type { GoalPreset } from '../shared/intentTypes';
import type { VoiceMode, VoiceStatusSnapshot } from '../shared/voiceTypes';
import type { WorkspaceEntry } from './restructurer';
import { t as tr, type UiLanguage } from '../shared/i18n';

export type OverlayChoicePayload =
  | {
      kind: 'open_view';
      view: 'intent_picker' | 'intent_workspace' | 'browse_groups' | 'utilities' | 'power_menu';
    }
  | { kind: 'action'; item: AdaptiveActionItem }
  | { kind: 'scroll'; direction: 'up' | 'down' | 'top' | 'bottom' }
  | { kind: 'back' }
  | { kind: 'page_nav'; targetPage: number }
  | { kind: 'open_group'; group: ActionGroup }
  | { kind: 'open_bucket_index' }
  | { kind: 'open_bucket'; start: number; end: number }
  | { kind: 'clear_intent' }
  | { kind: 'preset'; goalText: string }
  | { kind: 'custom_goal' }
  | { kind: 'voice_toggle'; voiceMode?: VoiceMode }
  | { kind: 'voice_mode_cycle' }
  | { kind: 'workspace_entry'; entry: WorkspaceEntry }
  | { kind: 'open_web_search' }
  | { kind: 'open_settings' }
  | { kind: 'toggle_mode' }
  | { kind: 'toggle_compact' }
  | { kind: 'calibrate' }
  | { kind: 'sleep' }
  | { kind: 'hide_local' }
  | { kind: 'disable_global' }
  | { kind: 'select_option'; optionIndex: number; optionValue?: string; optionLabel?: string };

export interface OverlayChoiceCard {
  id: string;
  label: string;
  hint?: string;
  badge?: string;
  isBack?: boolean;
  isRisky?: boolean;
  isPrimary?: boolean;
  isActive?: boolean;
  targetNudgeId?: string;
  payload: OverlayChoicePayload;
}

export const OVERLAY_SLICE_LIMIT = 3;
export const GROUP_BUCKET_THRESHOLD = 12;
export const GROUP_BUCKET_SIZE = 12;

export function buildPersistentScrollChoices(uiLang: UiLanguage = 'en'): OverlayChoiceCard[] {
  return [
    {
      id: 'persistent-scroll-up',
      label: tr(uiLang, 'Scroll up', 'Cuộn lên'),
      hint: tr(uiLang, 'Scroll the page or the focused nested panel upward', 'Cuộn trang hoặc khung đang chọn lên trên'),
      badge: tr(uiLang, 'Page', 'Trang'),
      payload: { kind: 'scroll', direction: 'up' },
    },
    {
      id: 'persistent-scroll-down',
      label: tr(uiLang, 'Scroll down', 'Cuộn xuống'),
      hint: tr(uiLang, 'Scroll the page or the focused nested panel downward', 'Cuộn trang hoặc khung đang chọn xuống dưới'),
      badge: tr(uiLang, 'Page', 'Trang'),
      payload: { kind: 'scroll', direction: 'down' },
    },
    {
      id: 'persistent-scroll-top',
      label: tr(uiLang, 'Scroll to top', 'Cuộn lên đầu'),
      hint: tr(uiLang, 'Go to the top of the page or nested panel', 'Về đầu trang hoặc khung đang chọn'),
      badge: tr(uiLang, 'Page', 'Trang'),
      payload: { kind: 'scroll', direction: 'top' },
    },
    {
      id: 'persistent-scroll-bottom',
      label: tr(uiLang, 'Scroll to bottom', 'Cuộn xuống cuối'),
      hint: tr(uiLang, 'Go to the bottom of the page or nested panel', 'Về cuối trang hoặc khung đang chọn'),
      badge: tr(uiLang, 'Page', 'Trang'),
      payload: { kind: 'scroll', direction: 'bottom' },
    },
  ];
}

function formatVoiceModeLabel(
  voiceStatus?: VoiceStatusSnapshot,
  uiLang: UiLanguage = 'en'
): string {
  const mode = voiceStatus?.mode ?? 'intent';
  if (mode === 'intent') return tr(uiLang, 'Goal', 'Mục tiêu');
  if (mode === 'command') return tr(uiLang, 'Command', 'Lệnh');
  return tr(uiLang, 'Dictate', 'Đọc chữ');
}

export function buildHomeChoices(params: {
  priorityItems: AdaptiveActionItem[];
  groups: ActionGroup[];
  hasActiveIntent: boolean;
  activeIntentSummary?: string | null;
  voiceStatus?: VoiceStatusSnapshot;
  uiLang?: UiLanguage;
}): OverlayChoiceCard[] {
  const uiLang = params.uiLang ?? 'en';
  const choices: OverlayChoiceCard[] = [];
  const voiceOn =
    params.voiceStatus?.state === 'listening' || params.voiceStatus?.state === 'processing';

  if (params.hasActiveIntent && params.activeIntentSummary) {
    choices.push({
      id: 'home-resume-intent',
      label: tr(uiLang, `Resume: ${params.activeIntentSummary}`, `Tiếp tục: ${params.activeIntentSummary}`),
      hint: tr(uiLang, 'Reopen steps for your current goal', 'Mở lại các bước cho mục tiêu hiện tại'),
      badge: tr(uiLang, 'Active', 'Đang làm'),
      isPrimary: true,
      payload: { kind: 'open_view', view: 'intent_workspace' },
    });
  }

  choices.push({
    id: 'home-speak-goal',
    label: voiceOn
      ? tr(uiLang, 'Stop listening', 'Dừng nghe giọng nói')
      : tr(uiLang, 'Speak a goal', 'Nói mục tiêu'),
    hint: voiceOn
      ? tr(
          uiLang,
          `Currently listening in ${formatVoiceModeLabel(params.voiceStatus, uiLang)} mode`,
          `Đang nghe ở chế độ ${formatVoiceModeLabel(params.voiceStatus, uiLang)}`
        )
      : tr(
          uiLang,
          'Starts Goal mode — speak what you want to do on this page',
          'Bật chế độ Mục tiêu — nói việc bạn muốn làm trên trang'
        ),
    badge: voiceOn ? 'LIVE' : tr(uiLang, 'Goal Mic', 'Micro'),
    isPrimary: !params.hasActiveIntent,
    isActive: voiceOn,
    payload: voiceOn ? { kind: 'voice_toggle' } : { kind: 'voice_toggle', voiceMode: 'intent' },
  });

  const contentGroups = params.groups.filter((g) => g.id !== 'grp-nudge-settings');
  const totalBrowsable =
    params.priorityItems.length + contentGroups.reduce((acc, g) => acc + g.items.length, 0);

  choices.push({
    id: 'home-browse',
    label: tr(uiLang, 'Browse this page', 'Duyệt trang này'),
    hint:
      totalBrowsable > 0
        ? tr(
            uiLang,
            `${contentGroups.length} categories • compact page slices`,
            `${contentGroups.length} danh mục • chia phần gọn nhẹ`
          )
        : tr(uiLang, 'Open page categories and actions', 'Mở danh mục thao tác trên trang'),
    badge: tr(uiLang, 'Page', 'Trang'),
    payload: { kind: 'open_view', view: 'browse_groups' },
  });

  choices.push({
    id: 'home-web-search',
    label: tr(uiLang, 'Search the web', 'Tìm trên web'),
    hint: tr(
      uiLang,
      'Open gesture keyboard to search across the web',
      'Mở bàn phím cử chỉ để tìm kiếm trên mạng'
    ),
    badge: tr(uiLang, 'Web', 'Web'),
    payload: { kind: 'open_web_search' },
  });

  choices.push({
    id: 'home-settings',
    label: tr(uiLang, 'Settings', 'Cài đặt'),
    hint: tr(
      uiLang,
      'Side Panel settings, scan mode, pause, or shut down',
      'Cài đặt Side Panel, chế độ quét, tạm nghỉ hoặc tắt Nudge'
    ),
    badge: tr(uiLang, 'More', 'Thêm'),
    payload: { kind: 'open_view', view: 'utilities' },
  });

  return choices.slice(0, 5);
}

export function buildIntentPickerChoices(params: {
  presets: GoalPreset[];
  page: number;
  hasActiveIntent: boolean;
  voiceStatus?: VoiceStatusSnapshot;
  uiLang?: UiLanguage;
}): { choices: OverlayChoiceCard[]; page: number; totalPages: number } {
  const uiLang = params.uiLang ?? 'en';
  const voiceOn =
    params.voiceStatus?.state === 'listening' || params.voiceStatus?.state === 'processing';

  const pool: OverlayChoiceCard[] = params.presets.map((p) => ({
    id: `preset-${p.id}`,
    label: p.label,
    hint: p.hint,
    badge: tr(uiLang, 'Pick', 'Chọn'),
    isPrimary: true,
    payload: { kind: 'preset', goalText: p.goalText },
  }));

  pool.push({
    id: 'intent-custom-kb',
    label: tr(uiLang, 'Type another goal', 'Nhập mục tiêu khác'),
    hint: tr(uiLang, 'Open on-screen gesture keyboard', 'Mở bàn phím cử chỉ trên màn hình'),
    badge: tr(uiLang, 'Type', 'Nhập'),
    payload: { kind: 'custom_goal' },
  });

  pool.push({
    id: 'intent-voice-toggle',
    label: voiceOn
      ? tr(uiLang, 'Stop listening', 'Dừng nghe giọng nói')
      : tr(uiLang, 'Speak goal with Mic', 'Nói mục tiêu bằng Micro'),
    hint: voiceOn
      ? tr(
          uiLang,
          `Currently listening in ${formatVoiceModeLabel(params.voiceStatus, uiLang)} mode`,
          `Đang nghe ở chế độ ${formatVoiceModeLabel(params.voiceStatus, uiLang)}`
        )
      : tr(
          uiLang,
          'Starts Goal mode — speak what you want to do',
          'Bắt đầu chế độ Mục tiêu — nói việc bạn muốn làm'
        ),
    badge: voiceOn ? 'LIVE' : tr(uiLang, 'Goal Mic', 'Micro'),
    isActive: voiceOn,
    payload: voiceOn ? { kind: 'voice_toggle' } : { kind: 'voice_toggle', voiceMode: 'intent' },
  });

  pool.push({
    id: 'intent-voice-mode',
    label: tr(
      uiLang,
      `Voice mode: ${formatVoiceModeLabel(params.voiceStatus, uiLang)}`,
      `Kiểu giọng nói: ${formatVoiceModeLabel(params.voiceStatus, uiLang)}`
    ),
    hint: tr(
      uiLang,
      'Switch listening purpose: Goal • Command • Dictate',
      'Đổi mục đích nghe: Mục tiêu • Lệnh • Đọc chữ'
    ),
    badge: tr(uiLang, 'Mode', 'Đổi'),
    payload: { kind: 'voice_mode_cycle' },
  });

  if (params.hasActiveIntent) {
    pool.push({
      id: 'intent-clear',
      label: tr(uiLang, 'Finish current goal', 'Kết thúc mục tiêu hiện tại'),
      hint: tr(uiLang, 'Return to page home view', 'Trở về màn hình chính của trang'),
      badge: tr(uiLang, 'Done', 'Xong'),
      payload: { kind: 'clear_intent' },
    });
  }

  return paginateChoicePool(pool, params.page, OVERLAY_SLICE_LIMIT, tr(uiLang, 'Back', 'Quay lại'), uiLang);
}

export function buildWorkspaceChoices(params: {
  entries: WorkspaceEntry[];
  page: number;
  uiLang?: UiLanguage;
}): { choices: OverlayChoiceCard[]; page: number; totalPages: number } {
  const uiLang = params.uiLang ?? 'en';
  const rawSteps = params.entries.filter((e) => e.kind !== 'open_intent_picker');

  const hasSuggestedFill = rawSteps.some(
    (e) =>
      e.kind === 'intent_step' &&
      e.step?.type === 'fill_input' &&
      Boolean(e.step.suggestedValue?.trim())
  );
  const primarySteps = rawSteps.filter((e) => e.kind !== 'quick_chip');
  const quickChips = rawSteps.filter((e) => e.kind === 'quick_chip');
  const orderedEntries = hasSuggestedFill ? [...primarySteps, ...quickChips] : rawSteps;

  const pool: OverlayChoiceCard[] = orderedEntries.map((e) => ({
    id: e.id,
    label: e.label,
    hint: e.hint,
    badge: e.pill,
    isRisky: e.isRisky,
    isBack: e.isBack,
    targetNudgeId:
      e.targetNudgeId ??
      (e.step && e.step.type !== 'review_form' ? e.step.targetNudgeId : undefined) ??
      e.actionItem?.nudgeId,
    payload: { kind: 'workspace_entry', entry: e },
  }));

  pool.push({
    id: 'ws-switch-goal',
    label: tr(uiLang, 'Switch goal', 'Đổi mục tiêu khác'),
    hint: tr(uiLang, 'Pick another task or end current goal', 'Chọn việc khác hoặc kết thúc mục tiêu hiện tại'),
    badge: tr(uiLang, 'Switch', 'Đổi'),
    payload: { kind: 'open_view', view: 'intent_picker' },
  });

  pool.push({
    id: 'ws-utilities',
    label: tr(uiLang, 'Scroll, Mic & Hide', 'Cuộn trang, Micro & Ẩn'),
    hint: tr(uiLang, 'Scroll up/down, toggle voice, or sleep', 'Cuộn lên/xuống, bật giọng nói hoặc tạm ẩn'),
    badge: tr(uiLang, 'More', 'Thêm'),
    payload: { kind: 'open_view', view: 'utilities' },
  });

  return paginateChoicePool(pool, params.page, OVERLAY_SLICE_LIMIT, tr(uiLang, 'Home', 'Trang chính'), uiLang);
}

export function buildBrowseGroupChoices(params: {
  priorityItems: AdaptiveActionItem[];
  groups: ActionGroup[];
  page: number;
  uiLang?: UiLanguage;
}): { choices: OverlayChoiceCard[]; page: number; totalPages: number } {
  const uiLang = params.uiLang ?? 'en';
  const pool: OverlayChoiceCard[] = [];

  if (params.priorityItems.length > 0) {
    const priorityAll = params.priorityItems;
    const title = tr(uiLang, 'Suggested on this page', 'Đề xuất trên trang');
    pool.push({
      id: 'grp-priority-rest',
      label: title,
      hint: tr(
        uiLang,
        `${priorityAll.length} highlighted items on page`,
        `${priorityAll.length} mục nổi bật trên trang`
      ),
      badge: String(priorityAll.length),
      payload: {
        kind: 'open_group',
        group: {
          id: 'grp-priority-rest',
          title,
          icon: '★',
          items: priorityAll,
        },
      },
    });
  }

  for (const grp of params.groups) {
    if (grp.id === 'grp-nudge-settings') continue;
    pool.push({
      id: grp.id,
      label: grp.title,
      badge: String(grp.items.length),
      payload: { kind: 'open_group', group: grp },
    });
  }

  return paginateChoicePool(pool, params.page, OVERLAY_SLICE_LIMIT, tr(uiLang, 'Back', 'Quay lại'), uiLang);
}

export function buildGroupSliceChoices(params: {
  group: ActionGroup;
  page: number;
  rangeStart: number | null;
  rangeEnd: number | null;
  bucketMode: boolean;
  uiLang?: UiLanguage;
}): {
  choices: OverlayChoiceCard[];
  page: number;
  totalPages: number;
  subtitle: string;
} {
  const uiLang = params.uiLang ?? 'en';
  const total = params.group.items.length;

  if (total > GROUP_BUCKET_THRESHOLD && params.rangeStart === null && !params.bucketMode) {
    const topSlice = params.group.items.slice(0, OVERLAY_SLICE_LIMIT);
    const choices: OverlayChoiceCard[] = [
      {
        id: 'grp-back',
        label: tr(uiLang, '← Back to groups', '← Quay lại danh mục'),
        isBack: true,
        payload: { kind: 'back' },
      },
      ...topSlice.map((item) => ({
        id: `grp-item-${item.nudgeId}`,
        label: item.label,
        hint: item.hint,
        badge: item.isRisky ? tr(uiLang, 'Confirm', 'Xác nhận') : tr(uiLang, 'Open', 'Mở'),
        isRisky: item.isRisky,
        targetNudgeId:
          item.kind !== 'macro' && item.kind !== 'system' ? item.nudgeId : undefined,
        payload: { kind: 'action' as const, item },
      })),
      {
        id: 'grp-open-buckets',
        label: tr(
          uiLang,
          `Show more (${total - OVERLAY_SLICE_LIMIT} remaining)`,
          `Xem tiếp (${total - OVERLAY_SLICE_LIMIT} mục còn lại)`
        ),
        hint: tr(uiLang, 'Split into small slices for quick picking', 'Chia theo nhóm nhỏ để chọn nhanh'),
        badge: tr(uiLang, 'Slices', 'Phần'),
        payload: { kind: 'open_bucket_index' },
      },
    ];
    return {
      choices,
      page: 0,
      totalPages: 1,
      subtitle: tr(
        uiLang,
        `First ${topSlice.length} of ${total} items`,
        `${topSlice.length} mục đầu trong ${total} mục`
      ),
    };
  }

  if (total > GROUP_BUCKET_THRESHOLD && params.bucketMode && params.rangeStart === null) {
    const buckets: OverlayChoiceCard[] = [];
    for (let start = OVERLAY_SLICE_LIMIT; start < total; start += GROUP_BUCKET_SIZE) {
      const end = Math.min(total, start + GROUP_BUCKET_SIZE);
      const firstLabel = params.group.items[start]?.label ?? '';
      buckets.push({
        id: `bucket-${start}-${end}`,
        label: tr(uiLang, `Items ${start + 1} – ${end}`, `Mục ${start + 1} – ${end}`),
        hint: firstLabel ? tr(uiLang, `Starts with: ${firstLabel}`, `Bắt đầu: ${firstLabel}`) : undefined,
        badge: tr(uiLang, `${end - start} items`, `${end - start} mục`),
        payload: { kind: 'open_bucket', start, end },
      });
    }
    const paged = paginateChoicePool(
      buckets,
      params.page,
      OVERLAY_SLICE_LIMIT,
      tr(uiLang, 'Back to group start', 'Về đầu nhóm'),
      uiLang
    );
    return {
      ...paged,
      subtitle: tr(
        uiLang,
        `Choose slice (${paged.page + 1}/${paged.totalPages})`,
        `Chọn phần (${paged.page + 1}/${paged.totalPages})`
      ),
    };
  }

  const sliceStart = params.rangeStart ?? 0;
  const sliceEnd = params.rangeEnd ?? total;
  const activeItems = params.group.items.slice(sliceStart, sliceEnd);

  const pool: OverlayChoiceCard[] = activeItems.map((item) => ({
    id: `grp-item-${item.nudgeId}`,
    label: item.label,
    hint: item.hint,
    badge: item.isRisky ? tr(uiLang, 'Confirm', 'Xác nhận') : tr(uiLang, 'Open', 'Mở'),
    isRisky: item.isRisky,
    targetNudgeId:
      item.kind !== 'macro' && item.kind !== 'system' ? item.nudgeId : undefined,
    payload: { kind: 'action', item },
  }));

  const backLabel =
    params.rangeStart !== null ? tr(uiLang, 'Other slices', 'Chọn phần khác') : tr(uiLang, 'Back', 'Quay lại');
  const paged = paginateChoicePool(pool, params.page, OVERLAY_SLICE_LIMIT, backLabel, uiLang);
  return {
    ...paged,
    subtitle:
      params.rangeStart !== null
        ? tr(
            uiLang,
            `Items ${sliceStart + 1}–${sliceEnd} • Page ${paged.page + 1}/${paged.totalPages}`,
            `Mục ${sliceStart + 1}–${sliceEnd} • Trang ${paged.page + 1}/${paged.totalPages}`
          )
        : paged.totalPages > 1
          ? tr(uiLang, `Page ${paged.page + 1}/${paged.totalPages}`, `Trang ${paged.page + 1}/${paged.totalPages}`)
          : tr(uiLang, `${activeItems.length} items`, `${activeItems.length} mục`),
  };
}

export function buildUtilitiesChoices(params: {
  controlMode: ControlMode;
  compact: boolean;
  voiceStatus?: VoiceStatusSnapshot;
  uiLang?: UiLanguage;
}): OverlayChoiceCard[] {
  const uiLang = params.uiLang ?? 'en';
  const modeText =
    params.controlMode === 'single_switch'
      ? tr(uiLang, '1-Switch', '1 cử động')
      : tr(uiLang, '2-Switch', '2 cử động');
  const otherModeText =
    params.controlMode === 'single_switch'
      ? tr(uiLang, '2-Switch', '2 cử động')
      : tr(uiLang, '1-Switch', '1 cử động');

  return [
    {
      id: 'util-back',
      label: tr(uiLang, '← Back', '← Quay lại'),
      isBack: true,
      payload: { kind: 'back' },
    },
    {
      id: 'util-open-settings',
      label: tr(uiLang, 'Open Side Panel Settings', 'Mở Cài đặt ở Side Panel'),
      hint: tr(
        uiLang,
        'Camera, gesture setup, and voice preferences',
        'Camera, thiết lập cử chỉ và tùy chọn giọng nói'
      ),
      badge: tr(uiLang, 'Panel', 'Bảng'),
      payload: { kind: 'open_settings' },
    },
    {
      id: 'util-goals',
      label: tr(uiLang, 'Type goal & page presets', 'Nhập mục tiêu & gợi ý trang'),
      hint: tr(
        uiLang,
        `Voice: ${formatVoiceModeLabel(params.voiceStatus, uiLang)} • Keyboard & scroll`,
        `Giọng nói: ${formatVoiceModeLabel(params.voiceStatus, uiLang)} • Bàn phím & cuộn`
      ),
      badge: tr(uiLang, 'Goals', 'Mục tiêu'),
      payload: { kind: 'open_view', view: 'intent_picker' },
    },
    {
      id: 'util-mode',
      label: tr(uiLang, `Switch scan: ${modeText} ↔ ${otherModeText}`, `Đổi quét: ${modeText} ↔ ${otherModeText}`),
      hint: params.compact
        ? tr(uiLang, 'Overlay is compact', 'Đang thu gọn khung')
        : tr(uiLang, 'Overlay is expanded', 'Đang mở rộng khung'),
      badge: tr(uiLang, 'Mode', 'Chế độ'),
      payload: { kind: 'toggle_mode' },
    },
    {
      id: 'util-power',
      label: tr(uiLang, 'Pause, Hide, or Shut down Nudge', 'Tạm nghỉ, Ẩn hoặc Tắt Nudge'),
      hint: tr(
        uiLang,
        'Pause (wake by gesture), hide on this tab, or full shutdown',
        'Tạm nghỉ (giữ cử chỉ để bật), ẩn trang này, hoặc tắt toàn bộ'
      ),
      badge: tr(uiLang, 'Power', 'Nguồn'),
      payload: { kind: 'open_view', view: 'power_menu' },
    },
  ];
}

export function buildPowerMenuChoices(params: {
  compact: boolean;
  uiLang?: UiLanguage;
}): OverlayChoiceCard[] {
  const uiLang = params.uiLang ?? 'en';
  return [
    {
      id: 'pwr-back',
      label: tr(uiLang, '← Back', '← Quay lại'),
      isBack: true,
      payload: { kind: 'back' },
    },
    {
      id: 'pwr-sleep',
      label: tr(uiLang, 'Pause Nudge', 'Tạm nghỉ Nudge'),
      hint: tr(uiLang, 'Collapse to a tiny pill; hold gesture 4s to wake', 'Thu thành nút nhỏ, giữ cử động 4s để mở lại'),
      badge: tr(uiLang, 'Pause', 'Nghỉ'),
      payload: { kind: 'sleep' },
    },
    {
      id: 'pwr-hide-local',
      label: tr(uiLang, 'Hide on this page', 'Ẩn tạm trên trang này'),
      hint: tr(uiLang, 'Other tabs still show Nudge automatically', 'Trang khác vẫn tự động bật Nudge bình thường'),
      badge: tr(uiLang, 'Hide', 'Ẩn'),
      payload: { kind: 'hide_local' },
    },
    {
      id: 'pwr-disable-global',
      label: tr(uiLang, 'Shut down Nudge everywhere', 'Tắt hẳn Nudge trên tất cả trang'),
      hint: tr(uiLang, 'Turns off Nudge across tabs and stops listening', 'Tắt Nudge trên mọi tab và dừng nghe micro'),
      badge: tr(uiLang, 'Shut down', 'Tắt hẳn'),
      isRisky: true,
      payload: { kind: 'disable_global' },
    },
    {
      id: 'pwr-compact',
      label: params.compact
        ? tr(uiLang, 'Show detailed hints', 'Mở rộng gợi ý chi tiết')
        : tr(uiLang, 'Compact overlay hints', 'Thu gọn gợi ý hiển thị'),
      badge: tr(uiLang, 'Layout', 'Khung'),
      payload: { kind: 'toggle_compact' },
    },
  ];
}

export function buildOptionPickerChoices(params: {
  options: Array<{ index: number; value: string; label: string; selected: boolean; disabled: boolean }>;
  page: number;
  uiLang?: UiLanguage;
}): { choices: OverlayChoiceCard[]; page: number; totalPages: number } {
  const uiLang = params.uiLang ?? 'en';
  const pool: OverlayChoiceCard[] = params.options
    .filter((o) => !o.disabled)
    .map((o) => ({
      id: `opt-${o.index}`,
      label: o.selected ? `✓ ${o.label}` : o.label,
      badge: o.selected ? tr(uiLang, 'Selected', 'Đang chọn') : tr(uiLang, 'Pick', 'Chọn'),
      isActive: o.selected,
      payload: {
        kind: 'select_option',
        optionIndex: o.index,
        optionValue: o.value,
        optionLabel: o.label,
      },
    }));

  return paginateChoicePool(
    pool,
    params.page,
    OVERLAY_SLICE_LIMIT,
    tr(uiLang, 'Cancel & Back', 'Hủy & Quay lại'),
    uiLang
  );
}

function paginateChoicePool(
  pool: OverlayChoiceCard[],
  requestedPage: number,
  sliceLimit: number,
  backLabel: string,
  uiLang: UiLanguage = 'en'
): { choices: OverlayChoiceCard[]; page: number; totalPages: number } {
  if (pool.length <= sliceLimit + 1 && requestedPage === 0) {
    return {
      choices: [
        {
          id: 'nav-back',
          label: `← ${backLabel}`,
          isBack: true,
          payload: { kind: 'back' },
        },
        ...pool,
      ],
      page: 0,
      totalPages: 1,
    };
  }

  const totalPages = Math.max(1, Math.ceil(pool.length / sliceLimit));
  const page = Math.max(0, Math.min(totalPages - 1, requestedPage));
  const start = page * sliceLimit;
  const slice = pool.slice(start, start + sliceLimit);

  const choices: OverlayChoiceCard[] = [];
  if (page === 0) {
    choices.push({
      id: 'nav-back',
      label: `← ${backLabel}`,
      isBack: true,
      payload: { kind: 'back' },
    });
  } else {
    choices.push({
      id: 'nav-page-prev',
      label: tr(uiLang, `◀ Prev (${page}/${totalPages})`, `◀ Trước (${page}/${totalPages})`),
      isBack: true,
      payload: { kind: 'page_nav', targetPage: page - 1 },
    });
  }

  choices.push(...slice);

  if (page + 1 < totalPages) {
    choices.push({
      id: 'nav-page-next',
      label: tr(uiLang, `▶ More (${page + 2}/${totalPages})`, `▶ Xem thêm (${page + 2}/${totalPages})`),
      badge: tr(
        uiLang,
        `${pool.length - (start + slice.length)} left`,
        `${pool.length - (start + slice.length)} nữa`
      ),
      payload: { kind: 'page_nav', targetPage: page + 1 },
    });
  } else if (page > 0) {
    choices.push({
      id: 'nav-back-end',
      label: `← ${backLabel}`,
      isBack: true,
      payload: { kind: 'back' },
    });
  }

  return { choices, page, totalPages };
}
