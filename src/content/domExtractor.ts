import type { AdaptiveActionItem, SelectOptionDescriptor, SemanticCategory } from '../shared/types';
import type { DomActionDescriptor, DomSnapshot } from '../shared/intentTypes';
import { t, type UiLanguage } from '../shared/i18n';
import {
  inspectSearchEnginePage,
  isSerpPaginationLabel,
  isSerpTabOrChromeLabel,
} from '../shared/searchEngine';

const NUDGE_HOST_ID = 'nudge-companion-host';

const SEARCH_REGEX = /tìm|search|query|keyword|tra cứu|sản phẩm cần tìm/i;
const FILTER_REGEX = /lọc|filter|danh mục|category|loại|còn hàng|in.?stock|brand|hãng|khoảng giá/i;
const SORT_REGEX = /sắp xếp|sort|thứ tự|giá tăng|giá giảm|mới nhất|phổ biến/i;
const PRIMARY_REGEX =
  /giỏ hàng|cart|đơn hàng|order|theo dõi|track|mua|buy|phát|play|tạm dừng|pause|đăng ký|submit|gửi|tiếp tục|continue|xem ngay|bài viết|nội dung|tin chính/i;
const RISKY_REGEX =
  /xóa|delete|remove|destroy|erase|clear\s+(?:(?:entire|shopping|my|the|full)\s+)*(?:cart|bag|basket|order|items|all|data|history)|empty\s+(?:(?:entire|shopping|my|the|full)\s+)*(?:cart|bag|basket)|hủy|cancel|thanh toán|pay|checkout|purchase|đặt hàng|place order|chuyển khoản|transfer|send money|wire|xác nhận|confirm|approve|authorize|đăng xuất|logout|sign out|revoke|reset/i;
const SENSITIVE_FIELD_REGEX =
  /password|passcode|mật khẩu|mat khau|pin\b|otp|verification.?code|mã xác nhận|cvv|cvc|card.?number|credit.?card|số thẻ|iban|routing|ssn|secret|token/i;
const NOISE_REGEX =
  /cookie|privacy|chính sách|điều khoản|terms|facebook|twitter|share|quảng cáo|ads|footer/i;

// Session-monotonic ID registry so dynamic DOM insertions never collide with older IDs
let sessionSeq = 0;
let snapshotSeq = 0;
let formSeq = 0;
const elementToId = new WeakMap<HTMLElement, string>();
const idToElement = new Map<string, WeakRef<HTMLElement>>();
const formToId = new WeakMap<HTMLFormElement, string>();

function getOrAssignFormId(form: HTMLFormElement | null): string | undefined {
  if (!form) return undefined;
  const existing = formToId.get(form);
  if (existing) return existing;
  const next = `form-${++formSeq}`;
  formToId.set(form, next);
  return next;
}

export function getOrAssignStableNudgeId(el: HTMLElement): string {
  const existing = elementToId.get(el);
  if (existing) {
    el.setAttribute('data-nudge-id', existing);
    idToElement.set(existing, new WeakRef(el));
    return existing;
  }
  const nextId = `nudge-${++sessionSeq}`;
  elementToId.set(el, nextId);
  idToElement.set(nextId, new WeakRef(el));
  el.setAttribute('data-nudge-id', nextId);
  return nextId;
}

export function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  if (el.closest('[hidden], [aria-hidden="true"]')) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width >= 6 && rect.height >= 6;
}

export function isElementDisabled(el: HTMLElement): boolean {
  if (
    el instanceof HTMLButtonElement ||
    el instanceof HTMLInputElement ||
    el instanceof HTMLSelectElement ||
    el instanceof HTMLTextAreaElement
  ) {
    if (el.disabled) return true;
  }
  return el.getAttribute('aria-disabled') === 'true';
}

export function isSensitiveInput(el: HTMLElement): boolean {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
  if (el instanceof HTMLInputElement && el.type.toLowerCase() === 'password') {
    return true;
  }
  const autocomplete = (el.getAttribute('autocomplete') || '').toLowerCase();
  if (
    autocomplete.includes('password') ||
    autocomplete.includes('one-time-code') ||
    autocomplete.startsWith('cc-')
  ) {
    return true;
  }
  const descriptor = `${el.name} ${el.id} ${el.placeholder} ${el.getAttribute('aria-label') ?? ''}`;
  return SENSITIVE_FIELD_REGEX.test(descriptor);
}

export function getElementLabel(el: HTMLElement, uiLang: UiLanguage = 'en'): string {
  const aria = el.getAttribute('aria-label')?.trim();
  if (aria) return aria.slice(0, 65);

  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const id = el.id;
    if (id) {
      const labelEl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      if (labelEl?.textContent?.trim()) return labelEl.textContent.trim().slice(0, 65);
    }
    const parentLabel = el.closest('label');
    if (parentLabel?.textContent?.trim()) return parentLabel.textContent.trim().slice(0, 65);
    if (el.placeholder?.trim()) return el.placeholder.trim().slice(0, 65);
    if (el.value?.trim() && (el.type === 'submit' || el.type === 'button')) {
      return el.value.trim().slice(0, 65);
    }
    return (el.name || el.type || t(uiLang, 'Input field', 'Ô nhập liệu')).slice(0, 65);
  }

  if (el instanceof HTMLSelectElement) {
    const extractCleanLabel = (labelNode: Element): string => {
      const cloned = labelNode.cloneNode(true) as HTMLElement;
      cloned.querySelectorAll('select, input, textarea').forEach((s) => s.remove());
      return (cloned.textContent || '').replace(/\s+/g, ' ').trim();
    };
    const id = el.id;
    if (id) {
      const labelEl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      if (labelEl) {
        const lblText = extractCleanLabel(labelEl);
        if (lblText) return lblText.slice(0, 65);
      }
    }
    const parentLabel = el.closest('label');
    if (parentLabel) {
      const lblText = extractCleanLabel(parentLabel);
      if (lblText) return lblText.slice(0, 65);
    }
    return (el.name || t(uiLang, 'Select list', 'Danh sách chọn')).slice(0, 65);
  }

  const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
  if (text) return text.slice(0, 65);

  const title = el.getAttribute('title')?.trim();
  if (title) return title.slice(0, 65);

  const imgAlt = el.querySelector('img')?.getAttribute('alt')?.trim();
  if (imgAlt) return imgAlt.slice(0, 65);

  return '';
}

export function getElementKind(el: HTMLElement): AdaptiveActionItem['kind'] {
  const tag = el.tagName.toLowerCase();
  const role = (el.getAttribute('role') || '').toLowerCase();
  if (tag === 'a') return 'link';
  if (tag === 'select') return 'select';
  if (tag === 'textarea' || role === 'searchbox') return 'input';
  if (role === 'radio') return 'radio';
  if (role === 'checkbox' || role === 'switch') return 'checkbox';
  if (role === 'tab') return 'tab';
  if (tag === 'input') {
    const type = (el as HTMLInputElement).type.toLowerCase();
    if (type === 'radio') return 'radio';
    if (type === 'checkbox') return 'checkbox';
    if (type === 'submit' || type === 'button') return 'button';
    return 'input';
  }
  if (role === 'combobox') return 'select';
  return 'button';
}

export function classifyRisk(el: HTMLElement, label: string, kind: AdaptiveActionItem['kind']): boolean {
  if (RISKY_REGEX.test(label)) return true;

  if (kind === 'button') {
    const form = el.closest('form');
    const hasFormTarget = !!form || el.hasAttribute('form');
    const isSubmit =
      hasFormTarget &&
      ((el instanceof HTMLButtonElement && el.type === 'submit') ||
        (el instanceof HTMLInputElement && el.type === 'submit'));
    const actionUrl = (form?.getAttribute('action') || el.getAttribute('formaction') || '').toLowerCase();
    const method = (form?.getAttribute('method') || el.getAttribute('formmethod') || '').toLowerCase();
    const isSearchContext =
      SEARCH_REGEX.test(label) ||
      !!form?.querySelector(
        'input[type="search"], input[name*="search" i], input[name*="query" i], input[name="q"], textarea[name="q"], textarea[name*="search" i], textarea[name*="query" i], [role="searchbox"]'
      );

    if (/pay|checkout|transfer|delete|remove|order|payment|purchase|withdraw|confirm|approve/.test(actionUrl)) {
      return true;
    }

    // Fail-closed: non-search POST/submit actions or ambiguous form submits require confirmation
    if (isSubmit && !isSearchContext) {
      return true;
    }
    if (method === 'post' && !isSearchContext) {
      return true;
    }
  }

  return false;
}

function getNearbyContextLabel(el: HTMLElement): string {
  const containerSelectors = [
    'article',
    'tr',
    'li',
    '[class*="card" i]',
    '[class*="product" i]',
    '[class*="item" i]',
    'section',
    'fieldset',
  ];

  let container: HTMLElement | null = null;
  for (const sel of containerSelectors) {
    const found = el.closest<HTMLElement>(sel);
    if (found && found !== document.body && found !== el) {
      container = found;
      break;
    }
  }
  if (!container) return '';

  const titleEl = container.querySelector<HTMLElement>(
    'h1, h2, h3, h4, h5, h6, strong, [class*="title" i], [class*="name" i], th, td'
  );
  if (titleEl && !el.contains(titleEl) && titleEl !== el) {
    const txt = (titleEl.innerText || titleEl.textContent || '').replace(/\s+/g, ' ').trim();
    if (txt && txt.length >= 2) {
      return txt.slice(0, 28);
    }
  }

  return '';
}

export function extractSelectOptions(el: HTMLElement): SelectOptionDescriptor[] | undefined {
  if (!(el instanceof HTMLSelectElement)) return undefined;
  return Array.from(el.options).map((opt, index) => ({
    index,
    value: opt.value,
    label: (opt.textContent || opt.label || opt.value || '').replace(/\s+/g, ' ').trim().slice(0, 65),
    selected: opt.selected,
    disabled: opt.disabled,
  }));
}

const SERP_AUX_HEADING_RE =
  /^(?:related searches|people also (?:ask|search for)|searches related to|more to ask|tìm kiếm có liên quan|mọi người cũng (?:hỏi|tìm kiếm))/i;

function classifyDomSerpRole(
  el: HTMLElement,
  rawLabel: string,
  kind: AdaptiveActionItem['kind'],
  category: SemanticCategory
): DomActionDescriptor['serpRole'] {
  if (category === 'search') return undefined;

  if (
    el.id === 'pnnext' ||
    el.id === 'pnprev' ||
    (isSerpPaginationLabel(rawLabel) &&
      (kind === 'link' || kind === 'button') &&
      (Boolean(el.closest('nav, [role="navigation"], #botstuff, [aria-label*="page" i]')) ||
        /^(?:next|previous|prev|tiếp|trước|trang \d+)$/i.test(rawLabel.trim())))
  ) {
    return 'pagination';
  }

  if (
    el.closest('#bres, [data-related-searches], [data-people-also-ask], [data-initq]') ||
    (el.closest('#botstuff') && !el.closest('#rso'))
  ) {
    return 'suggestion';
  }

  let ancestor: HTMLElement | null = el.parentElement;
  for (let depth = 0; ancestor && depth < 5; depth++, ancestor = ancestor.parentElement) {
    if (
      ancestor === document.body ||
      ancestor.id === 'rso' ||
      ancestor.id === 'search' ||
      ancestor.id === 'center_col' ||
      ancestor.matches('main, [role="main"]')
    ) {
      break;
    }
    const heading = ancestor.querySelector<HTMLElement>(
      ':scope > h2, :scope > h3, :scope > [role="heading"], :scope > div > h2, :scope > div > h3, :scope > div > [role="heading"]'
    );
    const headingText = (heading?.innerText || heading?.textContent || '').replace(/\s+/g, ' ').trim();
    if (headingText && SERP_AUX_HEADING_RE.test(headingText) && !heading?.closest('a')) {
      return 'suggestion';
    }
  }

  if (
    kind === 'tab' ||
    el.closest('header, footer, nav, [role="navigation"], [role="tablist"], #hdtb, #top_nav') ||
    isSerpTabOrChromeLabel(rawLabel)
  ) {
    return 'chrome';
  }

  const href = el.getAttribute('href') ?? '';
  if (
    kind === 'link' &&
    !href.startsWith('#') &&
    el.closest('main, [role="main"], #search, #rso')
  ) {
    return 'result';
  }

  return undefined;
}

export function extractSemanticActions(
  domainFreq: Record<string, number>,
  uiLang: UiLanguage = 'en'
): AdaptiveActionItem[] {
  const candidates = document.querySelectorAll<HTMLElement>(
    'a[href], button, input:not([type="hidden"]), textarea, select, [role="button"], [role="link"], [role="searchbox"], [role="combobox"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"]'
  );

  const isSerpPage =
    typeof location !== 'undefined' ? inspectSearchEnginePage(location.href).isSerp : false;
  let serpResultCounter = 0;

  const rawEntries: Array<{ el: HTMLElement; item: AdaptiveActionItem; rawLabel: string }> = [];

  for (const el of Array.from(candidates)) {
    if (el.closest(`#${NUDGE_HOST_ID}`) || el.closest('#sandbox-sim-bar')) continue;
    if (!isElementVisible(el)) continue;

    // Exclude password / OTP / payment-card inputs from extraction & keyboard prediction (P0.5)
    if (isSensitiveInput(el)) continue;

    const rawLabel = getElementLabel(el, uiLang);
    if (!rawLabel || rawLabel.length < 1) continue;

    const nudgeId = getOrAssignStableNudgeId(el);
    const kind = getElementKind(el);
    const disabled = isElementDisabled(el);
    const inFooter = !!el.closest('footer');
    const inNav = !!el.closest('nav, header, [role="navigation"]');
    const inMain = !!el.closest('main, [role="main"], article, form');
    const rect = el.getBoundingClientRect();
    const isNearTop = rect.top >= 0 && rect.top <= window.innerHeight * 1.1;

    let category: SemanticCategory = 'other';
    let score = 10;

    const elName = el.getAttribute('name') ?? '';
    const elTitle = el.getAttribute('title') ?? '';
    const inSearchForm = Boolean(el.closest('form[role="search"], form[action*="/search" i]'));
    const searchContext = `${rawLabel} ${(el as HTMLInputElement).placeholder ?? ''} ${el.id} ${el.className} ${elName} ${elTitle}`;
    const isLongBadgeSentence =
      rawLabel.length > 38 && /^(đây là|this is|nhấn vào|click here|bạn có thể)/i.test(rawLabel);

    if (
      kind === 'input' &&
      (SEARCH_REGEX.test(searchContext) ||
        (el as HTMLInputElement).type === 'search' ||
        el.getAttribute('role') === 'searchbox' ||
        (inSearchForm && /^(?:q|s|query|search|k|kw)$/i.test(elName.trim())))
    ) {
      category = 'search';
      score = 95;
    } else if (kind === 'input' || kind === 'select' || kind === 'checkbox' || kind === 'radio') {
      category = 'form';
      score = inMain ? 74 : 50;
    } else if (PRIMARY_REGEX.test(rawLabel) && !inFooter && !isLongBadgeSentence) {
      category = 'primary';
      score = 86;
    } else if (inMain && !NOISE_REGEX.test(rawLabel)) {
      category = kind === 'button' ? 'primary' : 'content';
      score = kind === 'button' ? 76 : isLongBadgeSentence ? 32 : 62;
    } else if (inNav && !NOISE_REGEX.test(rawLabel)) {
      category = 'navigation';
      score = 48;
    } else {
      category = 'other';
      score = inFooter || NOISE_REGEX.test(rawLabel) ? 12 : 30;
    }

    const serpRole = isSerpPage ? classifyDomSerpRole(el, rawLabel, kind, category) : undefined;
    let serpOrder: number | undefined;
    if (serpRole === 'suggestion') {
      category = 'other';
      score = Math.min(score, 20);
    } else if (serpRole === 'chrome') {
      if (category === 'primary' || category === 'content') {
        category = 'navigation';
      }
      score = Math.min(score, 46);
    } else if (serpRole === 'result') {
      serpOrder = ++serpResultCounter;
      if (category === 'other') category = 'content';
    }

    if (isNearTop) score += 8;
    if (disabled) score -= 25;

    // Personal frequency boost
    const usageCount = domainFreq[rawLabel.toLowerCase()] ?? 0;
    score += Math.min(40, usageCount * 12);

    const isRisky = classifyRisk(el, rawLabel, kind);
    const formId = getOrAssignFormId(el.closest('form'));
    const options = extractSelectOptions(el);
    const checked =
      el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')
        ? el.checked
        : el.getAttribute('aria-checked') === 'true'
          ? true
          : el.getAttribute('aria-checked') === 'false'
            ? false
            : undefined;
    const required =
      (el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement) &&
      (el.required || el.getAttribute('aria-required') === 'true');
    const hasValue =
      el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        ? el.value.trim().length > 0
        : el instanceof HTMLSelectElement
          ? el.selectedIndex >= 0 && el.value.trim().length > 0
          : false;
    const filterGroup = el.closest('[data-filter-group], fieldset')?.getAttribute('data-filter-group') ?? undefined;

    let hint: string | undefined;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (kind === 'checkbox' || kind === 'radio') {
        hint = checked ? t(uiLang, 'Enabled', 'Đang bật') : t(uiLang, 'Unchecked', 'Chưa chọn');
      } else {
        hint = el.value
          ? t(uiLang, `Value: "${el.value.slice(0, 20)}"`, `Đang có: "${el.value.slice(0, 20)}"`)
          : el.placeholder || t(uiLang, 'Type with 6-key keyboard', 'Nhập bằng bàn phím 6 ô');
      }
    } else if (el instanceof HTMLSelectElement) {
      const selectedOpt = el.options[el.selectedIndex];
      hint = selectedOpt
        ? t(uiLang, `Selected: ${selectedOpt.text}`, `Đang chọn: ${selectedOpt.text}`)
        : t(uiLang, 'Choose an option', 'Chọn mục trong danh sách');
    } else if (disabled) {
      hint = t(uiLang, 'Disabled', 'Đang bị vô hiệu hóa');
    }

    rawEntries.push({
      el,
      rawLabel,
      item: {
        id: nudgeId,
        label: rawLabel,
        rawLabel,
        category,
        kind,
        nudgeId,
        score,
        isRisky,
        hint,
        usageCount,
        formId,
        checked,
        required,
        hasValue,
        filterGroup,
        options,
        serpRole,
        serpOrder,
      },
    });
  }

  // Disambiguate duplicate labels with nearby DOM context instead of dropping elements (P1)
  const labelGroups = new Map<string, typeof rawEntries>();
  for (const entry of rawEntries) {
    const key = `${entry.item.kind}:${entry.rawLabel.toLowerCase()}`;
    const list = labelGroups.get(key) ?? [];
    list.push(entry);
    labelGroups.set(key, list);
  }

  for (const group of labelGroups.values()) {
    if (group.length <= 1) continue;
    const usedDisambiguated = new Map<string, number>();
    for (let i = 0; i < group.length; i++) {
      const entry = group[i];
      const ctx = getNearbyContextLabel(entry.el);
      const baseCandidate =
        ctx && ctx.toLowerCase() !== entry.rawLabel.toLowerCase()
          ? `${entry.rawLabel} — ${ctx}`
          : entry.rawLabel;
      const seenCount = (usedDisambiguated.get(baseCandidate.toLowerCase()) ?? 0) + 1;
      usedDisambiguated.set(baseCandidate.toLowerCase(), seenCount);

      if (baseCandidate !== entry.rawLabel && seenCount === 1) {
        entry.item.label = baseCandidate;
      } else {
        entry.item.label = `${baseCandidate} (#${seenCount === 1 && baseCandidate === entry.rawLabel ? i + 1 : seenCount})`;
      }
    }
  }

  const items = rawEntries.map((e) => e.item);
  items.sort((a, b) => b.score - a.score);
  return items;
}

export function findElementByNudgeId(nudgeId: string): HTMLElement | null {
  const fromRef = idToElement.get(nudgeId)?.deref() ?? null;
  if (fromRef && fromRef.isConnected) {
    return fromRef;
  }
  return document.querySelector<HTMLElement>(`[data-nudge-id="${CSS.escape(nudgeId)}"]`);
}

export function revalidateActionTarget(
  item: AdaptiveActionItem,
  uiLang: UiLanguage = 'en'
): { ok: true; element: HTMLElement } | { ok: false; reason: string } {
  const el = findElementByNudgeId(item.nudgeId);
  if (!el || !el.isConnected) {
    return {
      ok: false,
      reason: t(uiLang, 'Element is no longer on the page', 'Phần tử không còn tồn tại trên trang'),
    };
  }
  if (!isElementVisible(el)) {
    return {
      ok: false,
      reason: t(uiLang, 'Element is currently hidden', 'Phần tử hiện đang bị ẩn'),
    };
  }
  if (isElementDisabled(el)) {
    return {
      ok: false,
      reason: t(uiLang, 'Element is disabled', 'Phần tử đang bị vô hiệu hóa'),
    };
  }
  if (isSensitiveInput(el)) {
    return {
      ok: false,
      reason: t(uiLang, 'Sensitive field is protected', 'Trường nhạy cảm được bảo vệ'),
    };
  }

  const currentKind = getElementKind(el);
  const currentLabel = getElementLabel(el, uiLang);
  const expectedRawLabel = item.rawLabel ?? item.label;
  if (currentKind !== item.kind || currentLabel !== expectedRawLabel) {
    return {
      ok: false,
      reason: t(
        uiLang,
        'Control label or role has changed',
        'Nội dung hoặc chức năng nút đã thay đổi'
      ),
    };
  }

  return { ok: true, element: el };
}

export function evaluateLiveRisk(el: HTMLElement): boolean {
  const liveLabel = getElementLabel(el);
  const liveKind = getElementKind(el);
  return classifyRisk(el, liveLabel, liveKind);
}

export function revalidateSelectOptionTarget(
  item: AdaptiveActionItem,
  expected: { optionIndex?: number; optionValue?: string; optionLabel?: string },
  uiLang: UiLanguage = 'en'
):
  | { ok: true; element: HTMLSelectElement; resolvedIndex: number; resolvedLabel: string }
  | { ok: false; reason: string } {
  const base = revalidateActionTarget(item, uiLang);
  if (!base.ok) return base;
  if (!(base.element instanceof HTMLSelectElement)) {
    return {
      ok: false,
      reason: t(uiLang, 'Element is no longer a select list', 'Phần tử không còn là danh sách chọn'),
    };
  }
  const select = base.element;
  const norm = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const expLabel = norm(expected.optionLabel);
  const expValue = expected.optionValue;

  if (typeof expected.optionIndex === 'number') {
    const opt = select.options[expected.optionIndex];
    if (opt && !opt.disabled) {
      const optLabel = norm(opt.textContent || opt.label || opt.value);
      const labelOk = !expLabel || optLabel === expLabel;
      const valueOk = expValue === undefined || opt.value === expValue;
      if (labelOk && valueOk) {
        return {
          ok: true,
          element: select,
          resolvedIndex: expected.optionIndex,
          resolvedLabel: (opt.textContent || opt.label || opt.value).trim(),
        };
      }
    }
  }

  // Only allow re-grounding inside the same select if value + label uniquely identify an enabled option
  if (expLabel || expValue !== undefined) {
    const matches = Array.from(select.options)
      .map((opt, idx) => ({ opt, idx }))
      .filter(({ opt }) => {
        if (opt.disabled) return false;
        const optLabel = norm(opt.textContent || opt.label || opt.value);
        const labelMatches = !expLabel || optLabel === expLabel;
        const valueMatches = expValue === undefined || opt.value === expValue;
        return labelMatches && valueMatches;
      });
    if (matches.length === 1) {
      const m = matches[0];
      return {
        ok: true,
        element: select,
        resolvedIndex: m.idx,
        resolvedLabel: (m.opt.textContent || m.opt.label || m.opt.value).trim(),
      };
    }
  }

  return {
    ok: false,
    reason: t(
      uiLang,
      'Selected option changed or is no longer available',
      'Lựa chọn trong danh sách đã thay đổi hoặc không còn khả dụng'
    ),
  };
}

function inferFieldRole(el: HTMLElement | null, item: AdaptiveActionItem): DomActionDescriptor['fieldRole'] {
  if (item.category === 'search') return 'search';
  const raw = `${item.rawLabel ?? item.label} ${el?.id ?? ''} ${(el as HTMLInputElement | null)?.name ?? ''} ${item.filterGroup ?? ''}`;
  if (item.kind === 'select' || item.kind === 'checkbox' || item.kind === 'radio') {
    if (SORT_REGEX.test(raw)) return 'sort';
    if (FILTER_REGEX.test(raw) || !item.formId) return 'filter';
  }
  if (/e-?mail/i.test(raw)) return 'email';
  if (/phone|sđt|điện.?thoại|tel\b/i.test(raw)) return 'phone';
  if (/address|địa.?chỉ|giao hàng|street/i.test(raw)) return 'address';
  if (/full.?name|họ.?tên|người nhận|your.?name/i.test(raw)) return 'fullName';
  if (SORT_REGEX.test(raw)) return 'sort';
  if (FILTER_REGEX.test(raw)) return 'filter';
  return 'other';
}

export function captureDomSnapshot(items: AdaptiveActionItem[], tabScopeId: string): DomSnapshot {
  const snapshotId = `snap-${++snapshotSeq}-${Date.now()}`;
  const url = typeof location !== 'undefined' ? location.href : '';
  const origin = typeof location !== 'undefined' ? location.origin : '';
  const pathname = typeof location !== 'undefined' ? location.pathname : '';
  const title = typeof document !== 'undefined' ? document.title : '';

  const headings: string[] = [];
  if (typeof document !== 'undefined') {
    const hEls = document.querySelectorAll<HTMLElement>(
      'main h1, main h2, main h3, h1, h2, [role="heading"], .product-card strong, .product-title, article h3'
    );
    for (const h of Array.from(hEls)) {
      if (h.closest(`#${NUDGE_HOST_ID}`) || h.closest('#sandbox-sim-bar')) continue;
      const txt = (h.innerText || h.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt.length >= 2 && txt.length <= 80 && !headings.includes(txt)) {
        headings.push(txt);
        if (headings.length >= 12) break;
      }
    }
  }

  const actions: DomActionDescriptor[] = items.map((item) => {
    const el = findElementByNudgeId(item.nudgeId);
    const disabled = el ? isElementDisabled(el) : false;
    return {
      nudgeId: item.nudgeId,
      kind: item.kind,
      label: item.label,
      rawLabel: item.rawLabel ?? item.label,
      category: item.category,
      formId: item.formId,
      fieldRole: inferFieldRole(el, item),
      required: item.required,
      filled: Boolean(item.hasValue),
      checked: item.checked,
      disabled,
      isRisky: item.isRisky,
      filterGroup: item.filterGroup,
      options: item.options,
      hint: item.hint,
      serpRole: item.serpRole,
      serpOrder: item.serpOrder,
    };
  });

  return {
    snapshotId,
    tabScopeId,
    url,
    origin,
    pathname,
    title,
    capturedAt: Date.now(),
    actions,
    headings,
  };
}

/**
 * Find the safe search submit button for a search input, never clicking unrelated Delete/Clear buttons.
 */
export function findSafeSearchSubmitButton(searchInput: HTMLElement): HTMLElement | null {
  const form = searchInput.closest('form');
  if (!form) return null;

  const buttons = Array.from(
    form.querySelectorAll<HTMLElement>(
      'button[type="submit"], input[type="submit"], button:not([type])'
    )
  ).filter((btn) => isElementVisible(btn) && !isElementDisabled(btn) && !RISKY_REGEX.test(getElementLabel(btn)));

  // First pass: prefer explicit search-labeled submit button, excluding voice/image/clear helper controls
  const isHelperButton = (btn: HTMLElement): boolean => {
    const lbl = getElementLabel(btn)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd');
    return /\b(?:voice|image|camera|lens|clear|reset|giong noi|hinh anh|xoa|mic)\b/i.test(lbl);
  };
  const explicitSubmitSearchBtn = buttons.find(
    (btn) =>
      btn.getAttribute('type') === 'submit' &&
      !isHelperButton(btn) &&
      SEARCH_REGEX.test(getElementLabel(btn))
  );
  if (explicitSubmitSearchBtn) return explicitSubmitSearchBtn;

  const explicitSearchBtn = buttons.find(
    (btn) => !isHelperButton(btn) && SEARCH_REGEX.test(getElementLabel(btn))
  );
  if (explicitSearchBtn) return explicitSearchBtn;

  // Second pass: only accept an explicit type="submit" button if there's a single safe submit button
  const explicitSubmits = buttons.filter(
    (btn) => btn.getAttribute('type') === 'submit' && !isHelperButton(btn)
  );
  if (explicitSubmits.length === 1) return explicitSubmits[0];

  return null;
}
