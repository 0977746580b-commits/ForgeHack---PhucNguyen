import type { ActionGroup, AdaptiveActionItem, ImpactMetrics } from '../shared/types';
import type {
  DomSnapshot,
  IntentClarificationChoice,
  IntentPlan,
  IntentRoutingDecision,
  IntentStep,
} from '../shared/intentTypes';
import { t as tr, type UiLanguage } from '../shared/i18n';

export interface RestructuredModel {
  pageIntent: string;
  priorityItems: AdaptiveActionItem[];
  groups: ActionGroup[];
  hasFormFields: boolean;
  metricsBase: {
    rawInteractiveCount: number;
    adaptivePrimaryCount: number;
    rawStepsEstimate: number;
  };
}

export type WorkspaceEntry =
  | {
      id: string;
      section: string;
      label: string;
      hint?: string;
      pill?: string;
      isBack?: boolean;
      isRisky?: boolean;
      targetNudgeId?: string;
      kind: 'back_home' | 'open_intent_picker' | 'open_custom_goal_kb' | 'preset_goal' | 'clarification_choice' | 'quick_chip' | 'intent_step' | 'preview_action' | 'autofill_macro' | 'review_form_summary';
      goalText?: string;
      chipValue?: string;
      clarificationChoice?: IntentClarificationChoice;
      step?: IntentStep;
      actionItem?: AdaptiveActionItem;
    };

export function detectPageIntent(
  items: AdaptiveActionItem[],
  uiLang: UiLanguage = 'en'
): string {
  const host = typeof location !== 'undefined' ? location.hostname.toLowerCase() : '';
  const title = typeof document !== 'undefined' ? document.title.toLowerCase() : '';
  const heading =
    typeof document !== 'undefined'
      ? (document.querySelector('h1')?.textContent ?? '').toLowerCase()
      : '';
  const identityText = `${host} ${title} ${heading}`;

  // Classify strong page-level identity signals before scanning body links,
  // so encyclopedic articles (e.g. Wikipedia with words like "phát sinh", "tập đoàn")
  // are never mislabeled as video pages.
  if (/wikipedia|wiktionary|wiki|bách khoa|docs\.|documentation|tin tức|news|blog/.test(identityText)) {
    return tr(uiLang, 'Reading & Lookup', 'Đọc tin & Tra cứu');
  }
  if (/youtube|vimeo|tiktok|twitch|netflix|xem phim|video/.test(identityText)) {
    return tr(uiLang, 'Video & Entertainment', 'Xem Video / Giải trí');
  }
  if (/forgemart|shop|store|mart|giỏ hàng|mua sắm|thanh toán|cart|checkout/.test(identityText)) {
    return tr(uiLang, 'Shopping & Orders', 'Mua sắm & Đơn hàng');
  }

  // Fallback to high-signal items only (priority / search / form / nav, capped to avoid body-link noise)
  const sampleText = items
    .slice(0, 24)
    .map((i) => i.label)
    .join(' ')
    .toLowerCase();

  if (/(giỏ hàng|thanh toán|đặt hàng|checkout|add to cart|mua ngay)/i.test(sampleText)) {
    return tr(uiLang, 'Shopping & Orders', 'Mua sắm & Đơn hàng');
  }
  if (/(youtube|subscribe|tạm dừng video|phát video|watch video|playlist)/i.test(sampleText)) {
    return tr(uiLang, 'Video & Entertainment', 'Xem Video / Giải trí');
  }
  if (/(bài viết|thảo luận|mục lục|tin tức|article|chapter|wiki)/i.test(sampleText)) {
    return tr(uiLang, 'Reading & Lookup', 'Đọc tin & Tra cứu');
  }
  if (items.filter((i) => i.category === 'form').length >= 3) {
    return tr(uiLang, 'Forms & Services', 'Điền biểu mẫu / Dịch vụ');
  }
  return tr(uiLang, 'Web Navigation', 'Điều hướng trang web');
}

export function buildRestructuredView(
  items: AdaptiveActionItem[],
  uiLang: UiLanguage = 'en'
): RestructuredModel {
  const pageIntent = detectPageIntent(items, uiLang);

  const searchItems = items.filter((i) => i.category === 'search');
  const primaryItemsRaw = items.filter((i) => i.category === 'primary');
  const formItems = items.filter((i) => i.category === 'form');
  const contentItems = items.filter((i) => i.category === 'content');
  const navItems = items.filter((i) => i.category === 'navigation');
  const otherItems = items.filter((i) => i.category === 'other');

  const priorityItems: AdaptiveActionItem[] = [];
  if (searchItems.length > 0) {
    priorityItems.push(searchItems[0]);
  }
  for (const p of primaryItemsRaw) {
    if (priorityItems.length >= 4) break;
    priorityItems.push(p);
  }

  // If page has 2+ fillable form inputs, add a 1-Motion Smart Auto-Fill macro!
  const fillableInputs = formItems.filter((i) => i.kind === 'input');
  const hasFormFields = fillableInputs.length >= 2;
  if (hasFormFields) {
    priorityItems.push({
      id: 'macro-autofill',
      label: tr(uiLang, 'Quick Auto-Fill Profile (1 tap)', 'Tự điền nhanh hồ sơ cá nhân (1 chạm)'),
      category: 'form',
      kind: 'macro',
      nudgeId: 'macro-autofill',
      score: 99,
      isRisky: false,
      hint: tr(
        uiLang,
        `Preview & confirm filling ${fillableInputs.length} fields`,
        `Xem trước & xác nhận điền ${fillableInputs.length} ô`
      ),
      usageCount: 0,
    });
  }

  // If still fewer than 3 priority items, promote top content/nav items
  for (const c of [...contentItems, ...navItems]) {
    if (priorityItems.length >= 4) break;
    if (!priorityItems.some((x) => x.id === c.id)) {
      priorityItems.push(c);
    }
  }

  // Preserve 100% of extracted actions across groups (no .slice() truncation!)
  const promotedIds = new Set(priorityItems.map((i) => i.id));
  const restContent = contentItems.filter((i) => !promotedIds.has(i.id));
  const restSearchAndForm = [...searchItems.filter((i) => !promotedIds.has(i.id)), ...formItems.filter((i) => !promotedIds.has(i.id))];
  const restNavAndPrimary = [...primaryItemsRaw.filter((i) => !promotedIds.has(i.id)), ...navItems.filter((i) => !promotedIds.has(i.id))];
  const restOther = otherItems.filter((i) => !promotedIds.has(i.id));

  const groups: ActionGroup[] = [];

  if (restContent.length > 0) {
    groups.push({
      id: 'grp-content',
      title: tr(uiLang, 'Main Content & Links', 'Nội dung & Liên kết chính'),
      icon: '📄',
      items: restContent,
    });
  }

  if (restSearchAndForm.length > 0) {
    groups.push({
      id: 'grp-form',
      title: tr(uiLang, 'Forms & Inputs', 'Biểu mẫu & Nhập liệu'),
      icon: '📝',
      items: restSearchAndForm,
    });
  }

  if (restNavAndPrimary.length > 0) {
    groups.push({
      id: 'grp-nav',
      title: tr(uiLang, 'Navigation & Categories', 'Điều hướng & Danh mục'),
      icon: '🧭',
      items: restNavAndPrimary,
    });
  }

  if (restOther.length > 0) {
    groups.push({
      id: 'grp-other',
      title: tr(uiLang, 'Other Controls (Page)', 'Các chức năng khác (Trang gốc)'),
      icon: '⋯',
      items: restOther,
    });
  }

  // Hands-free Nudge Control group so users without hands can switch modes / sleep / exit
  groups.push({
    id: 'grp-nudge-settings',
    title: tr(uiLang, 'Nudge Controls (Hands-Free)', 'Chế độ Nudge (Không cần tay)'),
    icon: '⚙️',
    items: [
      {
        id: 'sys-toggle-mode',
        label: tr(uiLang, '🔄 Switch mode: 1-Switch ↔ 2-Switch', '🔄 Đổi chế độ: 1 cử động ↔ 2 cử động'),
        category: 'navigation',
        kind: 'system',
        nudgeId: 'sys-toggle-mode',
        score: 100,
        isRisky: false,
        hint: tr(
          uiLang,
          'Select a 3rd signal or hold 4s to switch mode hands-free',
          'Chọn cử động thứ 3 và giữ 4s để đổi mode hands-free'
        ),
        usageCount: 0,
      },
      {
        id: 'sys-toggle-compact',
        label: tr(uiLang, '📐 Compact / Expand Panel', '📐 Thu gọn / Mở rộng khung điều khiển'),
        category: 'navigation',
        kind: 'system',
        nudgeId: 'sys-toggle-compact',
        score: 99,
        isRisky: false,
        usageCount: 0,
      },
      {
        id: 'sys-calibrate',
        label: tr(uiLang, '🎯 Re-run Personal Calibration (10s)', '🎯 Chạy lại Calibration cá nhân (10s)'),
        category: 'navigation',
        kind: 'system',
        nudgeId: 'sys-calibrate',
        score: 98,
        isRisky: false,
        usageCount: 0,
      },
      {
        id: 'sys-sleep',
        label: tr(uiLang, '⏸️ Sleep Mode', '⏸️ Tạm nghỉ (Sleep Mode)'),
        category: 'navigation',
        kind: 'system',
        nudgeId: 'sys-sleep',
        score: 97,
        isRisky: false,
        hint: tr(uiLang, 'Hold gesture 4s to wake anytime', 'Giữ cử động 4s để đánh thức bất kỳ lúc nào'),
        usageCount: 0,
      },
      {
        id: 'sys-exit',
        label: tr(uiLang, '❌ Hide Nudge on this page', '❌ Tắt Nudge trên trang này'),
        category: 'navigation',
        kind: 'system',
        nudgeId: 'sys-exit',
        score: 96,
        isRisky: false,
        hint: tr(uiLang, 'Close overlay here (re-enable in Side Panel)', 'Đóng lớp phủ Nudge (bật lại ở Side Panel)'),
        usageCount: 0,
      },
    ],
  });

  const rawInteractiveCount = items.length;
  // Average steps in sequential raw DOM traversal (~half of all elements, or full form typing)
  const rawStepsEstimate = Math.max(4, Math.round(rawInteractiveCount * 0.55) + (hasFormFields ? 18 : 0));

  return {
    pageIntent,
    priorityItems,
    groups,
    hasFormFields,
    metricsBase: {
      rawInteractiveCount,
      adaptivePrimaryCount: priorityItems.length + groups.length,
      rawStepsEstimate,
    },
  };
}

export function computeImpactMetrics(
  base: RestructuredModel['metricsBase'],
  motionsUsed: number,
  actionsCompleted: number
): ImpactMetrics {
  const baseline = Math.max(1, base.rawStepsEstimate * Math.max(1, actionsCompleted));
  const actual = Math.max(1, motionsUsed);
  const estItemReductionPercent = Math.max(
    0,
    Math.min(
      95,
      Math.round((1 - base.adaptivePrimaryCount / Math.max(1, base.rawInteractiveCount)) * 100)
    )
  );
  const estStepSavingsPercent =
    actionsCompleted === 0
      ? null
      : Math.max(0, Math.min(95, Math.round((1 - actual / baseline) * 100)));

  return {
    rawInteractiveCount: base.rawInteractiveCount,
    adaptivePrimaryCount: base.adaptivePrimaryCount,
    rawStepsEstimate: base.rawStepsEstimate,
    motionsUsed,
    actionsCompleted,
    estItemReductionPercent,
    estStepSavingsPercent,
    savedPercent: estStepSavingsPercent ?? estItemReductionPercent,
  };
}

export function buildIntentWorkspaceEntries(
  plan: IntentPlan,
  snapshot: DomSnapshot,
  allItems: AdaptiveActionItem[],
  uiLang: UiLanguage = 'en'
): WorkspaceEntry[] {
  const entries: WorkspaceEntry[] = [
    {
      id: 'ws-change-goal',
      section: tr(uiLang, 'Goal navigation', 'Điều hướng mục tiêu'),
      label: tr(uiLang, '🎯 Switch goal / Back to normal mode', '🎯 Đổi mục tiêu / Quay lại chế độ thường'),
      pill: '↩',
      isBack: true,
      kind: 'open_intent_picker',
    },
  ];

  const actionById = new Map(snapshot.actions.map((a) => [a.nudgeId, a]));
  const itemById = new Map(allItems.map((i) => [i.nudgeId, i]));
  const constraintTags: string[] = [];
  if (plan.semanticConstraints) {
    if (plan.semanticConstraints.maxPriceText) constraintTags.push(plan.semanticConstraints.maxPriceText);
    if (plan.semanticConstraints.minPriceText) constraintTags.push(plan.semanticConstraints.minPriceText);
    if (plan.semanticConstraints.shippingPreference) {
      constraintTags.push(plan.semanticConstraints.shippingPreference);
    }
    if (plan.semanticConstraints.inStockOnly === true) {
      constraintTags.push(tr(uiLang, 'In stock', 'Còn hàng'));
    }
  }
  const constraintHint =
    constraintTags.length > 0
      ? tr(uiLang, `Constraints: ${constraintTags.join(' • ')}`, `Ràng buộc: ${constraintTags.join(' • ')}`)
      : undefined;

  // 1. Ambiguous / clarification choices take priority so gesture users can resolve immediately
  for (const clar of plan.clarifications) {
    for (const ch of clar.choices) {
      entries.push({
        id: `ws-clar-${clar.id}-${ch.id}`,
        section: `❓ ${clar.prompt}`,
        label: ch.label,
        hint: ch.hint,
        pill: tr(uiLang, 'Pick', 'Chọn'),
        targetNudgeId: ch.targetNudgeId,
        kind: 'clarification_choice',
        clarificationChoice: ch,
      });
    }
  }

  // 2. Task-family-specific reconstruction
  if (plan.taskFamily === 'search_filter') {
    const searchStep = plan.steps.find((s) => s.type === 'fill_input');
    if (searchStep && searchStep.type === 'fill_input') {
      const desc = actionById.get(searchStep.targetNudgeId);
      const currentValHint = desc?.hint ?? constraintHint;
      entries.push({
        id: `ws-${searchStep.id}`,
        section: tr(uiLang, '🔍 Search by goal', '🔍 Tìm kiếm theo mục tiêu'),
        label: searchStep.suggestedValue
          ? tr(uiLang, `Search: "${searchStep.suggestedValue}" (${searchStep.label})`, `Tìm: "${searchStep.suggestedValue}" (${searchStep.label})`)
          : tr(uiLang, `Enter keywords: ${searchStep.label}`, `Nhập từ khóa: ${searchStep.label}`),
        hint: currentValHint,
        pill: searchStep.suggestedValue ? tr(uiLang, '⚡ Apply', '⚡ Áp dụng') : tr(uiLang, '⌨️ Type', '⌨️ Nhập'),
        targetNudgeId: searchStep.targetNudgeId,
        kind: 'intent_step',
        step: searchStep,
      });

      for (const chip of plan.quickChips) {
        entries.push({
          id: `ws-chip-${chip}`,
          section: tr(uiLang, '✨ Quick keywords (1 tap)', '✨ Từ khóa gợi ý (1 chạm)'),
          label: tr(uiLang, `Search "${chip}"`, `Tìm "${chip}"`),
          pill: '🔍',
          targetNudgeId: searchStep.targetNudgeId,
          kind: 'quick_chip',
          chipValue: chip,
        });
      }
    }

    const optionSteps = plan.steps.filter((s) => s.type === 'set_option');
    for (const step of optionSteps) {
      if (step.type !== 'set_option') continue;
      const desc = actionById.get(step.targetNudgeId);
      let label = step.label;
      let pill = '▶';
      if (step.expectedKind === 'select') {
        const currentOpt = desc?.options?.find((o) => o.selected)?.label;
        label = step.optionLabel
          ? tr(uiLang, `${step.label}: Apply "${step.optionLabel}"`, `${step.label}: Áp dụng "${step.optionLabel}"`)
          : `${step.label}: ${currentOpt ?? tr(uiLang, 'Choose option', 'Chọn mức')}`;
        pill = step.optionLabel ? tr(uiLang, '⚡ Pick', '⚡ Chọn') : tr(uiLang, 'List', 'Danh sách');
      } else if (step.expectedKind === 'checkbox' || step.expectedKind === 'radio') {
        const isOn = Boolean(desc?.checked);
        label = `${isOn ? '☑️' : '⬜'} ${step.label}`;
        pill = isOn ? tr(uiLang, 'On', 'Đang bật') : tr(uiLang, 'Off', 'Đang tắt');
      }
      entries.push({
        id: `ws-${step.id}`,
        section: tr(uiLang, '🎛️ Filters & Sort', '🎛️ Bộ lọc & Sắp xếp'),
        label,
        hint: desc?.hint,
        pill,
        targetNudgeId: step.targetNudgeId,
        kind: 'intent_step',
        step,
      });
    }

    const triggerSteps = plan.steps.filter((s) => s.type === 'trigger_action');
    for (const step of triggerSteps) {
      if (step.type !== 'trigger_action') continue;
      const desc = actionById.get(step.targetNudgeId);
      entries.push({
        id: `ws-${step.id}`,
        section: tr(uiLang, '⚡ Run search & filters', '⚡ Thực thi tìm & lọc'),
        label: step.label,
        pill: step.requiresConfirmation || desc?.isRisky ? '⚠️' : '▶',
        isRisky: step.requiresConfirmation || desc?.isRisky,
        targetNudgeId: step.targetNudgeId,
        kind: 'intent_step',
        step,
      });
    }

    for (const id of plan.resultPreviewIds) {
      const item = itemById.get(id);
      if (!item) continue;
      entries.push({
        id: `ws-res-${id}`,
        section: tr(uiLang, '📦 Matching items on page', '📦 Kết quả hiện có trên trang'),
        label: item.label,
        hint: item.hint ?? plan.rankedReasons?.[id],
        pill: item.isRisky ? '⚠️' : '▶',
        isRisky: item.isRisky,
        targetNudgeId: item.nudgeId,
        kind: 'preview_action',
        actionItem: item,
      });
    }
  } else if (plan.taskFamily === 'form_complete') {
    const hasProfileSlots = plan.steps.some(
      (s) => s.type === 'fill_input' && s.valueSource === 'profile_slot'
    );
    if (hasProfileSlots) {
      entries.push({
        id: 'ws-form-autofill',
        section: tr(uiLang, '⚡ Quick fill assist', '⚡ Hỗ trợ điền nhanh'),
        label: tr(uiLang, 'Auto-fill personal profile (preview)', 'Tự điền hồ sơ cá nhân (xem trước)'),
        hint: tr(uiLang, 'Existing field values are kept untouched', 'Giữ nguyên các ô đã có dữ liệu'),
        pill: '⚡',
        kind: 'autofill_macro',
      });
    }

    for (const step of plan.steps) {
      if (step.type === 'fill_input') {
        const desc = actionById.get(step.targetNudgeId);
        const filled = Boolean(desc?.filled);
        entries.push({
          id: `ws-${step.id}`,
          section: tr(uiLang, '📝 Form fields', '📝 Các trường biểu mẫu'),
          label: `${filled ? '✓' : '○'} ${step.label}${desc?.required ? ' *' : ''}`,
          hint: desc?.hint,
          pill: filled ? tr(uiLang, 'Filled', 'Đã điền') : tr(uiLang, 'Type', 'Nhập'),
          targetNudgeId: step.targetNudgeId,
          kind: 'intent_step',
          step,
        });
      } else if (step.type === 'set_option') {
        const desc = actionById.get(step.targetNudgeId);
        const selectedOpt = desc?.options?.find((o) => o.selected)?.label;
        const optionLabelText =
          step.expectedKind === 'select' && step.optionLabel
            ? tr(uiLang, `${step.label}: Apply "${step.optionLabel}"`, `${step.label}: Áp dụng "${step.optionLabel}"`)
            : `${step.label}: ${selectedOpt ?? (desc?.checked ? tr(uiLang, 'Selected', 'Đã chọn') : tr(uiLang, 'Pick', 'Chọn'))}`;
        entries.push({
          id: `ws-${step.id}`,
          section: tr(uiLang, '📝 Form fields', '📝 Các trường biểu mẫu'),
          label: optionLabelText,
          pill:
            step.expectedKind === 'select'
              ? step.optionLabel
                ? tr(uiLang, '⚡ Pick', '⚡ Chọn')
                : tr(uiLang, 'List', 'Danh sách')
              : tr(uiLang, 'Toggle', 'Đổi'),
          targetNudgeId: step.targetNudgeId,
          kind: 'intent_step',
          step,
        });
      } else if (step.type === 'review_form') {
        entries.push({
          id: `ws-${step.id}`,
          section: tr(uiLang, '🔒 Review & Safe Submit', '🔒 Kiểm tra & Gửi an toàn'),
          label: tr(uiLang, '📋 Review all entered form values', '📋 Kiểm tra lại toàn bộ thông tin đã điền'),
          pill: tr(uiLang, 'Review', 'Xem'),
          kind: 'review_form_summary',
          step,
        });
      } else if (step.type === 'trigger_action') {
        entries.push({
          id: `ws-${step.id}`,
          section: tr(uiLang, '🔒 Review & Safe Submit', '🔒 Kiểm tra & Gửi an toàn'),
          label: `⚠️ ${step.label}`,
          hint: tr(uiLang, 'Always requires 2-step confirmation before submitting', 'Luôn yêu cầu xác nhận 2 bước trước khi gửi'),
          pill: tr(uiLang, '⚠️ Confirm', '⚠️ Xác nhận'),
          isRisky: true,
          targetNudgeId: step.targetNudgeId,
          kind: 'intent_step',
          step,
        });
      }
    }
  } else if (plan.taskFamily === 'navigate') {
    for (const step of plan.steps) {
      if (step.type !== 'trigger_action') continue;
      const desc = actionById.get(step.targetNudgeId);
      entries.push({
        id: `ws-${step.id}`,
        section: tr(uiLang, '🧭 Matching items on page', '🧭 Mục phù hợp trên trang'),
        label: step.label,
        hint: desc?.hint ?? plan.rankedReasons?.[step.targetNudgeId] ?? constraintHint,
        pill: step.requiresConfirmation || desc?.isRisky ? '⚠️' : '▶',
        isRisky: step.requiresConfirmation || desc?.isRisky,
        targetNudgeId: step.targetNudgeId,
        kind: 'intent_step',
        step,
      });
    }
  }

  return entries;
}

/**
 * Builds gesture-selectable workspace entries for browser-level routing proposals
 * (e.g., proposed web search when the current website cannot satisfy the goal,
 * confirmation-gated tab close, or ambiguous/unsupported clarification).
 */
export function buildRoutingClarificationEntries(
  decision: IntentRoutingDecision,
  uiLang: UiLanguage = 'en'
): WorkspaceEntry[] {
  const entries: WorkspaceEntry[] = [
    {
      id: 'ws-change-goal',
      section: tr(uiLang, 'Goal navigation', 'Điều hướng mục tiêu'),
      label: tr(uiLang, '🎯 Switch goal / Back to normal mode', '🎯 Đổi mục tiêu / Quay lại chế độ thường'),
      pill: '↩',
      isBack: true,
      kind: 'open_intent_picker',
    },
  ];

  for (const clar of decision.clarifications) {
    for (const ch of clar.choices) {
      entries.push({
        id: `ws-route-${clar.id}-${ch.id}`,
        section: `🌐 ${clar.prompt}`,
        label: ch.label,
        hint: ch.hint ?? decision.reason,
        pill: ch.browserAction ? '🌐' : ch.confirmAction === 'cancel' ? '↩' : tr(uiLang, 'Pick', 'Chọn'),
        isRisky: Boolean(ch.browserAction?.tabOperation === 'close_tab'),
        isBack: ch.confirmAction === 'cancel',
        kind: 'clarification_choice',
        clarificationChoice: ch,
      });
    }
  }

  if (decision.clarifications.length === 0 && decision.browserAction) {
    entries.push({
      id: 'ws-route-direct-action',
      section: tr(uiLang, '🌐 Browser Action', '🌐 Hành động trình duyệt'),
      label: decision.browserAction.label,
      hint: decision.reason,
      pill: decision.browserAction.requiresConfirmation ? '⚠️' : '🌐',
      isRisky: decision.browserAction.requiresConfirmation,
      kind: 'clarification_choice',
      clarificationChoice: {
        id: 'direct-browser-action',
        label: decision.browserAction.label,
        browserAction: { ...decision.browserAction, requiresConfirmation: false },
      },
    });
  }

  return entries;
}

