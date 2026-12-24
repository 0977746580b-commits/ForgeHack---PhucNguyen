import { t, type UiLanguage } from './i18n';

export type TabEligibilityReason =
  | 'ok'
  | 'sandbox'
  | 'file_url'
  | 'pending_or_unreadable'
  | 'browser_internal'
  | 'extension_store'
  | 'extension_page'
  | 'unsupported_scheme';

export interface TabEligibilityResult {
  supported: boolean;
  reasonCode: TabEligibilityReason;
  userMessage: string;
}

const RESTRICTED_STORE_HOSTS = new Set([
  'chromewebstore.google.com',
  'microsoftedge.microsoft.com',
]);

export function evaluateTabEligibility(
  rawUrl?: string | null,
  ownExtensionOrigin?: string,
  uiLang: UiLanguage = 'en'
): TabEligibilityResult {
  const url = (rawUrl ?? '').trim();
  if (!url) {
    return {
      supported: false,
      reasonCode: 'pending_or_unreadable',
      userMessage: t(
        uiLang,
        'Waiting for page to load or current tab URL cannot be read.',
        'Đang chờ trang tải hoặc tab hiện tại không cho phép đọc địa chỉ.'
      ),
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return {
      supported: false,
      reasonCode: 'unsupported_scheme',
      userMessage: t(
        uiLang,
        'Invalid URL or page does not support the Nudge overlay.',
        'Địa chỉ trang không hợp lệ hoặc không hỗ trợ lớp phủ Nudge.'
      ),
    };
  }

  const protocol = parsed.protocol.toLowerCase();

  if (
    protocol === 'chrome:' ||
    protocol === 'edge:' ||
    protocol === 'brave:' ||
    protocol === 'opera:' ||
    protocol === 'vivaldi:' ||
    protocol === 'devtools:' ||
    protocol === 'about:' ||
    protocol === 'view-source:'
  ) {
    return {
      supported: false,
      reasonCode: 'browser_internal',
      userMessage: t(
        uiLang,
        'Browser internal pages do not allow extensions to render overlays. Switch to a regular web page (http/https).',
        'Trang nội bộ của trình duyệt không cho phép tiện ích hiển thị trên trang. Hãy chuyển sang một trang web thường (http/https).'
      ),
    };
  }

  if (protocol === 'chrome-extension:' || protocol === 'moz-extension:') {
    const parsedHost = parsed.host.toLowerCase();
    let ownHost = '';
    let ownProtocol = '';
    if (ownExtensionOrigin) {
      try {
        const ownParsed = new URL(ownExtensionOrigin);
        ownProtocol = ownParsed.protocol.toLowerCase();
        ownHost = ownParsed.host.toLowerCase();
      } catch {
        ownHost = ownExtensionOrigin
          .replace(/^[a-z-]+:\/\//i, '')
          .replace(/\/.*$/, '')
          .toLowerCase();
      }
    }
    const protocolMatches = !ownProtocol || ownProtocol === protocol;
    const isOwnSandbox =
      Boolean(ownHost) &&
      protocolMatches &&
      parsedHost === ownHost &&
      parsed.pathname.endsWith('/sandbox.html');
    if (isOwnSandbox) {
      return {
        supported: true,
        reasonCode: 'sandbox',
        userMessage: t(uiLang, 'Demo Sandbox is ready.', 'Trang Demo Sandbox sẵn sàng.'),
      };
    }
    return {
      supported: false,
      reasonCode: 'extension_page',
      userMessage: t(
        uiLang,
        'Extension pages do not support displaying the Nudge overlay.',
        'Trang của tiện ích mở rộng không hỗ trợ hiển thị lớp phủ Nudge.'
      ),
    };
  }

  if (protocol === 'https:' || protocol === 'http:') {
    const host = parsed.hostname.toLowerCase();
    if (
      RESTRICTED_STORE_HOSTS.has(host) ||
      (host === 'chrome.google.com' && parsed.pathname.startsWith('/webstore'))
    ) {
      return {
        supported: false,
        reasonCode: 'extension_store',
        userMessage: t(
          uiLang,
          'Chrome Web Store blocks all extensions from injecting into store pages for security.',
          'Chrome Web Store chặn mọi tiện ích can thiệp vào trang để bảo mật.'
        ),
      };
    }
    return {
      supported: true,
      reasonCode: 'ok',
      userMessage: t(uiLang, 'Web page supported.', 'Trang web được hỗ trợ.'),
    };
  }

  if (protocol === 'file:') {
    return {
      supported: true,
      reasonCode: 'file_url',
      userMessage: t(
        uiLang,
        'Local file (file://). If the overlay does not appear, enable "Allow access to file URLs" in extension settings.',
        'Tệp cục bộ (file://). Nếu lớp phủ không hiện, hãy bật "Cho phép truy cập URL tệp" trong cài đặt tiện ích.'
      ),
    };
  }

  return {
    supported: false,
    reasonCode: 'unsupported_scheme',
    userMessage: t(
      uiLang,
      'This page does not support the Nudge overlay.',
      'Trang này không hỗ trợ hiển thị lớp phủ Nudge.'
    ),
  };
}

export function classifyInjectionError(
  err: unknown,
  rawUrl?: string | null,
  uiLang: UiLanguage = 'en'
): { reasonCode: string; userMessage: string } {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const lower = msg.toLowerCase();
  const isFile = (rawUrl ?? '').trim().toLowerCase().startsWith('file:');

  if (isFile || lower.includes('file url') || lower.includes('cannot access contents of url "file:')) {
    return {
      reasonCode: 'file_access_denied',
      userMessage: t(
        uiLang,
        'Browser permission for local files (file://) is not enabled. Turn on "Allow access to file URLs" on the extension details page.',
        'Trình duyệt chưa cấp quyền cho tệp cục bộ (file://). Hãy bật "Cho phép truy cập URL tệp" trong trang chi tiết tiện ích.'
      ),
    };
  }

  if (
    lower.includes('cannot access a chrome://') ||
    lower.includes('extensions gallery cannot be scripted') ||
    lower.includes('cannot access contents of the page') ||
    lower.includes('frame was removed')
  ) {
    return {
      reasonCode: 'script_blocked',
      userMessage: t(
        uiLang,
        'This page blocks extension overlays due to browser or security policy.',
        'Trang này bị trình duyệt hoặc chính sách bảo mật chặn chạy lớp phủ.'
      ),
    };
  }

  return {
    reasonCode: 'injection_failed',
    userMessage: t(
      uiLang,
      'Could not connect to the page content. Reload the page and try again.',
      'Không kết nối được với nội dung trang. Hãy tải lại trang web rồi thử lại.'
    ),
  };
}
