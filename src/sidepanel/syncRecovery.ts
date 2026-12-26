import { t, type UiLanguage } from '../shared/i18n';
import { classifyInjectionError, evaluateTabEligibility } from '../shared/tabEligibility';
import type { ExtensionMessage } from '../shared/types';

export interface SidePanelSyncResponse {
  ok?: boolean;
  status?: ExtensionMessage['status'];
  syncResult?: {
    errorMessage?: string;
    state?: string;
    eligibility?: {
      reasonCode?: string;
      userMessage?: string;
    };
  };
}

export interface SidePanelDirectRecoveryResult {
  ok?: boolean;
  status?: ExtensionMessage['status'];
  restricted?: boolean;
  temporaryFailure?: boolean;
  errorMessage?: string;
}

export type SyncResponseDisposition = 'status' | 'idle' | 'restricted' | 'recover';

export interface SyncResponseDecision {
  disposition: SyncResponseDisposition;
  message?: string;
}

export interface SidePanelSyncResolution {
  status?: ExtensionMessage['status'];
  restrictionMessage: string | null;
  syncErrorMessage: string | null;
  recoveryAttempted: boolean;
}

const RESTRICTED_SYNC_STATES = new Set([
  'unsupported',
  'pending_url',
  'file_access_denied',
  'scripting_unavailable',
]);

const RESTRICTED_ELIGIBILITY_REASONS = new Set([
  'pending_or_unreadable',
  'browser_internal',
  'extension_store',
  'extension_page',
  'unsupported_scheme',
]);

function localizedRestrictionMessage(reasonCode: string | undefined, uiLang: UiLanguage): string {
  switch (reasonCode) {
    case 'pending_or_unreadable':
      return evaluateTabEligibility('', undefined, uiLang).userMessage;
    case 'browser_internal':
      return evaluateTabEligibility('chrome://settings', undefined, uiLang).userMessage;
    case 'extension_store':
      return evaluateTabEligibility('https://chromewebstore.google.com/', undefined, uiLang).userMessage;
    case 'extension_page':
      return evaluateTabEligibility('chrome-extension://blocked/page.html', undefined, uiLang).userMessage;
    case 'unsupported_scheme':
      return evaluateTabEligibility('data:text/html,blocked', undefined, uiLang).userMessage;
    case 'file_access_denied':
      return classifyInjectionError(new Error('Cannot access contents of url "file:"'), 'file:', uiLang)
        .userMessage;
    default:
      return t(
        uiLang,
        'This page does not allow the Nudge overlay.',
        'Trang này không cho phép hiển thị lớp phủ Nudge.'
      );
  }
}

function restrictionMessageFor(
  result: NonNullable<SidePanelSyncResponse['syncResult']>,
  uiLang: UiLanguage
): string {
  const reasonCode = result.eligibility?.reasonCode;
  if (reasonCode || result.state === 'file_access_denied') {
    return localizedRestrictionMessage(
      result.state === 'file_access_denied' ? 'file_access_denied' : reasonCode,
      uiLang
    );
  }
  return result.errorMessage || localizedRestrictionMessage(undefined, uiLang);
}

/**
 * Classifies the background result without treating a transient sync failure as
 * a permanent page restriction. Recovery is deliberately performed elsewhere,
 * once, so this function has no retry side effects.
 */
export function classifySidePanelSyncResponse(
  response: SidePanelSyncResponse | undefined,
  uiLang: UiLanguage
): SyncResponseDecision {
  if (response?.status) return { disposition: 'status' };

  const result = response?.syncResult;
  if (!result) {
    return {
      disposition: 'recover',
      message: t(
        uiLang,
        'Nudge could not read the current page state. Trying the page directly.',
        'Nudge không đọc được trạng thái trang hiện tại. Đang thử kết nối trực tiếp với trang.'
      ),
    };
  }

  if (result.state === 'disabled_idle') {
    return { disposition: 'idle' };
  }

  const reasonCode = result.eligibility?.reasonCode;
  if (
    (result.state && RESTRICTED_SYNC_STATES.has(result.state)) ||
    (reasonCode && RESTRICTED_ELIGIBILITY_REASONS.has(reasonCode))
  ) {
    return {
      disposition: 'restricted',
      message: restrictionMessageFor(result, uiLang),
    };
  }

  return {
    disposition: 'recover',
    message: t(
      uiLang,
      'Nudge lost the page connection. Trying one direct recovery without changing your enabled preference.',
      'Nudge mất kết nối với trang. Đang thử khôi phục trực tiếp một lần mà không thay đổi tùy chọn bật của bạn.'
    ),
  };
}

/**
 * Resolves a background sync response and, only for recoverable states, makes
 * exactly one direct-tab recovery attempt supplied by the caller.
 */
export async function resolveActiveTabStatusSync(
  response: SidePanelSyncResponse | undefined,
  uiLang: UiLanguage,
  recover: () => Promise<SidePanelDirectRecoveryResult | null>
): Promise<SidePanelSyncResolution> {
  const decision = classifySidePanelSyncResponse(response, uiLang);
  if (decision.disposition === 'status') {
    return {
      status: response?.status,
      restrictionMessage: null,
      syncErrorMessage: null,
      recoveryAttempted: false,
    };
  }
  if (decision.disposition === 'idle') {
    return {
      restrictionMessage: null,
      syncErrorMessage: null,
      recoveryAttempted: false,
    };
  }
  if (decision.disposition === 'restricted') {
    return {
      restrictionMessage: decision.message ?? null,
      syncErrorMessage: null,
      recoveryAttempted: false,
    };
  }

  const recovered = await recover();
  if (recovered?.ok !== false && recovered?.status) {
    return {
      status: recovered.status,
      restrictionMessage: null,
      syncErrorMessage: null,
      recoveryAttempted: true,
    };
  }
  if (recovered?.restricted && recovered.errorMessage) {
    return {
      restrictionMessage: recovered.errorMessage,
      syncErrorMessage: null,
      recoveryAttempted: true,
    };
  }
  return {
    restrictionMessage: null,
    syncErrorMessage: directRecoveryFailureMessage(uiLang),
    recoveryAttempted: true,
  };
}

/** Enable flow uses the same single-attempt recovery contract as status sync. */
export function recoverSidePanelEnableSync(
  response: SidePanelSyncResponse | undefined,
  uiLang: UiLanguage,
  recover: () => Promise<SidePanelDirectRecoveryResult | null>
): Promise<SidePanelSyncResolution> {
  return resolveActiveTabStatusSync(response, uiLang, recover);
}

export interface SidePanelRetryResolution {
  status?: ExtensionMessage['status'];
  restrictionMessage: string | null;
  syncErrorMessage: string | null;
}

/** Classifies one explicit retry result without scheduling another attempt. */
export function resolveSidePanelRetry(
  result: SidePanelDirectRecoveryResult | null | undefined,
  uiLang: UiLanguage
): SidePanelRetryResolution {
  if (result?.ok !== false && result?.status) {
    return { status: result.status, restrictionMessage: null, syncErrorMessage: null };
  }
  if (result?.restricted && result.errorMessage) {
    return { restrictionMessage: result.errorMessage, syncErrorMessage: null };
  }
  return {
    restrictionMessage: null,
    syncErrorMessage: directRecoveryFailureMessage(uiLang),
  };
}

export function directRecoveryFailureMessage(uiLang: UiLanguage): string {
  return t(
    uiLang,
    'Nudge could not reach this tab. Nudge remains enabled for supported tabs — use Retry connection (or your Select gesture), or reload the page and try again.',
    'Nudge không thể kết nối với tab này. Nudge vẫn đang bật cho các tab được hỗ trợ — hãy chọn Thử kết nối lại (hoặc dùng cử chỉ Chọn), hay tải lại trang rồi thử lại.'
  );
}
