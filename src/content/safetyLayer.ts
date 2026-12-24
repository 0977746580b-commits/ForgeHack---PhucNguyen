import { t, type UiLanguage } from '../shared/i18n';
import type { AdaptiveActionItem } from '../shared/types';

export interface PendingRiskConfirmation {
  item: AdaptiveActionItem;
  focusedConfirm: boolean; // false = Cancel (Back) selected first for safety!
}

/**
 * Safety Layer:
 * - Never puts risky action on default focus during confirmation (Cancel is index 0).
 * - Prepends Back item at index 0 of every submenu so user can never get trapped.
 */
export function prependBackItem(
  items: AdaptiveActionItem[],
  uiLang: UiLanguage = 'en'
): AdaptiveActionItem[] {
  const backItem: AdaptiveActionItem = {
    id: '__nudge_back__',
    label: t(uiLang, '← Back to Home', '← Quay lại màn hình chính'),
    category: 'navigation',
    kind: 'back',
    nudgeId: '__nudge_back__',
    score: 999,
    isRisky: false,
    usageCount: 0,
  };
  return [backItem, ...items];
}

export function createRiskConfirmation(item: AdaptiveActionItem): PendingRiskConfirmation {
  return {
    item,
    focusedConfirm: false, // Default to SAFE cancel option!
  };
}
