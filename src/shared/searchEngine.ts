import { t as tr, type UiLanguage } from './i18n';
import type { DomActionDescriptor, DomSnapshot } from './intentTypes';

export type SearchEngineBrand = 'google' | 'bing' | 'duckduckgo' | 'yahoo' | 'brave' | 'ecosia';

export interface SearchEnginePageInfo {
  isSearchEngine: boolean;
  isSerp: boolean;
  isHomepage: boolean;
  engine: SearchEngineBrand | null;
  activeQuery: string;
  normalizedQuery: string;
}

export type SerpPaginationRequest =
  | { kind: 'next' }
  | { kind: 'prev' }
  | { kind: 'page_number'; pageNumber: number };

export interface SerpOrdinalResultRequest {
  /** 1-based result index, or -1 for 'last' */
  index: number;
}

const GOOGLE_WEB_SEARCH_HOST_RE =
  /^(?:www\.)?google\.(?:com(?:\.[a-z]{2})?|co\.[a-z]{2}|[a-z]{2,3})$/i;

const BING_SEARCH_HOST_RE = /^(?:www\.)?bing\.com$/i;
const DUCKDUCKGO_SEARCH_HOST_RE = /^(?:(?:www|html)\.)?duckduckgo\.com$/i;
const BRAVE_SEARCH_HOST_RE = /^search\.brave\.com$/i;
const ECOSIA_SEARCH_HOST_RE = /^(?:www\.)?ecosia\.org$/i;
const YAHOO_SEARCH_HOST_RE = /^(?:[a-z]{2}\.)?search\.yahoo\.com$/i;

const GOOGLE_SERP_TITLE_RE =
  /^(.+?)\s*[-–—]\s*(?:Google(?:\s+Search)?|Tìm(?:\s+kiếm)?\s+trên\s+Google)\b/i;

const SERP_PAGINATION_NEXT_LABELS = new Set([
  'next',
  'next page',
  'tiep',
  'trang tiep',
  'trang tiep theo',
  'more results',
  'more search results',
  'ket qua khac',
  'xem them ket qua',
  'sau',
]);

const SERP_PAGINATION_PREV_LABELS = new Set([
  'previous',
  'prev',
  'previous page',
  'truoc',
  'trang truoc',
  'truoc do',
]);

const SERP_CHROME_EXACT_LABELS = new Set([
  'sign in',
  'log in',
  'dang nhap',
  'settings',
  'cai dat',
  'quick settings',
  'search settings',
  'cai dat tim kiem',
  'privacy',
  'chinh sach',
  'quyen rieng tu',
  'terms',
  'dieu khoan',
  'help',
  'tro giup',
  'send feedback',
  'gui phan hoi',
  'feedback',
  'phan hoi',
  'about',
  'about google',
  'gioi thieu',
  'advertising',
  'quang cao',
  'business',
  'how search works',
  'google apps',
  'cac ung dung cua google',
  'clear',
  'xoa',
  'search',
  'tim kiem',
  'google search',
  'tim tren google',
  'i m feeling lucky',
  'xem trang dau tien tim duoc',
  'search by voice',
  'tim kiem bang giong noi',
  'search by image',
  'tim kiem bang hinh anh',
  'tools',
  'cong cu',
  'all filters',
  'safe search',
  'safesearch',
  'tim kiem an toan',
  'skip to main content',
  'chuyen den noi dung chinh',
  'accessibility help',
  'tro giup ve kha nang tiep can',
  'accessibility feedback',
  'filters and topics',
  'bo loc va chu de',
  'more',
  'them',
  'about this result',
  've ket qua nay',
  'gmail',
]);

const SERP_TAB_EXACT_LABELS = new Set([
  'all',
  'tat ca',
  'images',
  'hinh anh',
  'videos',
  'video',
  'news',
  'tin tuc',
  'shopping',
  'mua sam',
  'books',
  'sach',
  'flights',
  'chuyen bay',
  'finance',
  'tai chinh',
  'maps',
  'ban do',
  'short videos',
  'video ngan',
  'forums',
  'dien dan',
  'web',
]);

const SERP_AUXILIARY_HINT_RE =
  /\b(?:related search|related searches|people also ask|people also search|tim kiem co lien quan|moi nguoi cung hoi|moi nguoi cung tim kiem|autocomplete|search suggestion|goi y tim kiem|google footer|footer)\b/;

export function normalizeSearchEngineText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeSearchEngineText(text: string): string[] {
  return normalizeSearchEngineText(text)
    .split(' ')
    .filter((token) => token.length >= 2);
}

export function isGoogleSearchHostname(hostname: string): boolean {
  return GOOGLE_WEB_SEARCH_HOST_RE.test(hostname.trim().toLowerCase());
}

export function normalizeSearchQueryKey(query: string): string {
  return normalizeSearchEngineText(query);
}

export function areSearchQueriesEquivalent(queryA: string, queryB: string): boolean {
  const a = normalizeSearchQueryKey(queryA);
  const b = normalizeSearchQueryKey(queryB);
  if (!a || !b) return false;
  return a === b;
}

function parsePageUrl(page: { url?: string; origin?: string; pathname?: string }): URL | null {
  if (page.url) {
    try {
      return new URL(page.url);
    } catch {
      // Fallback below
    }
  }
  if (page.origin) {
    try {
      return new URL(`${page.origin}${page.pathname || '/'}`);
    } catch {
      return null;
    }
  }
  return null;
}

export function inspectSearchEnginePage(
  page:
    | string
    | {
        url?: string;
        origin?: string;
        pathname?: string;
        title?: string;
      }
): SearchEnginePageInfo {
  const empty: SearchEnginePageInfo = {
    isSearchEngine: false,
    isSerp: false,
    isHomepage: false,
    engine: null,
    activeQuery: '',
    normalizedQuery: '',
  };

  const pageObj = typeof page === 'string' ? { url: page } : page;
  const parsed = parsePageUrl(pageObj);
  if (!parsed) return empty;
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return empty;

  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname.toLowerCase();
  const title = (pageObj.title ?? '').trim();

  if (GOOGLE_WEB_SEARCH_HOST_RE.test(host)) {
    const qParam = (parsed.searchParams.get('q') ?? '').trim();
    const isSearchPath = pathname === '/search' || pathname === '/search/';
    const isHomePath =
      pathname === '/' || pathname === '/webhp' || pathname === '/webhp/' || pathname === '/imghp' || pathname === '/imghp/';
    if (isSearchPath || qParam.length > 0) {
      let activeQuery = qParam;
      if (!activeQuery && title) {
        const titleMatch = title.match(GOOGLE_SERP_TITLE_RE);
        if (titleMatch?.[1]) {
          activeQuery = titleMatch[1].trim();
        }
      }
      return {
        isSearchEngine: true,
        isSerp: true,
        isHomepage: false,
        engine: 'google',
        activeQuery,
        normalizedQuery: normalizeSearchQueryKey(activeQuery),
      };
    }
    if (isHomePath) {
      return {
        isSearchEngine: true,
        isSerp: false,
        isHomepage: true,
        engine: 'google',
        activeQuery: '',
        normalizedQuery: '',
      };
    }
    return empty;
  }

  let engine: SearchEngineBrand | null = null;
  let qParam = (parsed.searchParams.get('q') ?? '').trim();
  if (BING_SEARCH_HOST_RE.test(host)) engine = 'bing';
  else if (DUCKDUCKGO_SEARCH_HOST_RE.test(host)) engine = 'duckduckgo';
  else if (BRAVE_SEARCH_HOST_RE.test(host)) engine = 'brave';
  else if (ECOSIA_SEARCH_HOST_RE.test(host)) engine = 'ecosia';
  else if (YAHOO_SEARCH_HOST_RE.test(host)) {
    engine = 'yahoo';
    qParam = (parsed.searchParams.get('p') ?? parsed.searchParams.get('q') ?? '').trim();
  }

  if (!engine) return empty;

  const isSearchPath = pathname === '/search' || pathname === '/search/' || pathname.startsWith('/html');
  const isHomePath = pathname === '/' || pathname === '';

  if (qParam.length > 0 || (isSearchPath && engine !== 'duckduckgo')) {
    return {
      isSearchEngine: true,
      isSerp: true,
      isHomepage: false,
      engine,
      activeQuery: qParam,
      normalizedQuery: normalizeSearchQueryKey(qParam),
    };
  }
  if (isHomePath || isSearchPath) {
    return {
      isSearchEngine: true,
      isSerp: false,
      isHomepage: true,
      engine,
      activeQuery: '',
      normalizedQuery: '',
    };
  }

  return empty;
}

export function normalizePaginationLabel(label: string): string {
  const cleaned = label.replace(/[‹›«»<>←→]/g, ' ');
  return normalizeSearchEngineText(cleaned);
}

export function isSerpPaginationLabel(label: string): boolean {
  const norm = normalizePaginationLabel(label);
  if (!norm) return false;
  if (SERP_PAGINATION_NEXT_LABELS.has(norm) || SERP_PAGINATION_PREV_LABELS.has(norm)) {
    return true;
  }
  if (/^(?:page\s+|trang\s+)?\d{1,2}$/.test(norm)) {
    return true;
  }
  return false;
}

export function isSerpTabOrChromeLabel(label: string): boolean {
  const norm = normalizeSearchEngineText(label);
  if (!norm) return true;
  if (SERP_CHROME_EXACT_LABELS.has(norm) || SERP_TAB_EXACT_LABELS.has(norm)) {
    return true;
  }
  if (/^(?:send feedback|privacy|terms|about this result|more options for)\b/.test(norm)) {
    return true;
  }
  return false;
}

export function isSerpSuggestionAction(action: DomActionDescriptor): boolean {
  if (action.serpRole === 'suggestion') {
    return true;
  }
  if (action.serpRole === 'result' || action.serpRole === 'pagination' || action.serpRole === 'chrome') {
    return false;
  }
  const idNorm = normalizeSearchEngineText(action.nudgeId);
  if (/\b(?:serp\s+)?(?:related|paa|suggest|suggestion|goi y)\b/.test(idNorm)) {
    return true;
  }
  const hintNorm = normalizeSearchEngineText(action.hint ?? '');
  if (hintNorm && SERP_AUXILIARY_HINT_RE.test(hintNorm) && !/\bgoogle footer\b/.test(hintNorm)) {
    return true;
  }
  const labelNorm = normalizeSearchEngineText(action.rawLabel || action.label);
  if (
    /^(?:related search|people also ask|people also search|tim kiem co lien quan|moi nguoi cung hoi)\b/.test(
      labelNorm
    )
  ) {
    return true;
  }
  return false;
}

export function isSerpAuxiliaryOrSuggestionAction(action: DomActionDescriptor): boolean {
  if (isSerpSuggestionAction(action)) {
    return true;
  }
  if (action.serpRole === 'pagination' || action.serpRole === 'chrome') {
    return true;
  }
  if (action.serpRole === 'result') {
    return false;
  }
  const idNorm = normalizeSearchEngineText(action.nudgeId);
  if (/\b(?:serp\s+)?(?:chrome|footer|header|tab|pagination|page\s+\d+)\b/.test(idNorm)) {
    return true;
  }
  const hintNorm = normalizeSearchEngineText(action.hint ?? '');
  if (hintNorm && SERP_AUXILIARY_HINT_RE.test(hintNorm)) {
    return true;
  }
  return false;
}

export function isSerpChromeOrNonResultAction(action: DomActionDescriptor): boolean {
  if (action.disabled) return true;
  if (action.kind === 'input' || action.kind === 'select' || action.kind === 'checkbox' || action.kind === 'radio' || action.kind === 'tab') {
    return true;
  }
  if (action.category === 'search' || action.fieldRole === 'search' || action.fieldRole === 'filter' || action.fieldRole === 'sort') {
    return true;
  }
  if (isSerpAuxiliaryOrSuggestionAction(action)) return true;
  if (action.serpRole === 'result') return false;

  const rawLbl = action.rawLabel || action.label;
  if (isSerpTabOrChromeLabel(rawLbl) || isSerpPaginationLabel(rawLbl)) {
    return true;
  }
  // Bare geographic footer link (e.g. "Vietnam" / "United States" with category 'other' or footer hint)
  if (action.category === 'other' && /^(?:vietnam|viet nam|united states|singapore|japan|use precise location|cap nhat vi tri)$/.test(normalizeSearchEngineText(rawLbl))) {
    return true;
  }
  return false;
}

/**
 * Returns genuine organic SERP results in visual DOM order (preserving serpOrder when available).
 */
export function getOrganicSerpResults(snapshot: DomSnapshot): DomActionDescriptor[] {
  const candidates = snapshot.actions.filter((action) => {
    if (action.disabled) return false;
    if (action.serpRole === 'result') return true;
    if (isSerpChromeOrNonResultAction(action)) return false;
    if (action.kind === 'link') return true;
    // Allow explicit main/primary content buttons only when tagged as content/navigation/primary and not chrome
    return action.category === 'content' || action.category === 'primary';
  });

  if (candidates.some((c) => typeof c.serpOrder === 'number')) {
    return [...candidates].sort(
      (a, b) => (a.serpOrder ?? Number.MAX_SAFE_INTEGER) - (b.serpOrder ?? Number.MAX_SAFE_INTEGER)
    );
  }
  return candidates;
}

export function detectSerpPaginationRequest(goalNorm: string): SerpPaginationRequest | null {
  const norm = normalizeSearchEngineText(goalNorm);
  if (!norm) return null;

  // Browser-level back/forward phrases MUST remain browser history operations, never SERP pagination
  if (/^(?:browser back|go back a page|back page|lui trang|browser forward|go forward|tien trang)$/.test(norm)) {
    return null;
  }

  if (
    /^(?:(?:go to|open|click|show|see|view|load|switch to|move to)\s+)?(?:the\s+)?(?:next(?:\s+search)?\s*(?:page|results?)|more(?:\s+search)?\s*results?|next\s+page\s+of\s+results)$/.test(
      norm
    ) ||
    /^(?:(?:mo|sang|chuyen(?:\s+sang)?|toi|xem|bam)\s+)?(?:trang\s+(?:tiep(?:\s+theo)?|sau|ke(?:\s+tiep)?)|ket qua\s+(?:tiep(?:\s+theo)?|sau|khac)|xem them(?:\s+ket qua)?)$/.test(
      norm
    )
  ) {
    return { kind: 'next' };
  }

  if (
    /^(?:(?:go to|open|click|back to|return to|show|view)\s+)?(?:the\s+)?(?:prev(?:ious)?(?:\s+search)?\s*(?:page|results?)|previous\s+page\s+of\s+results)$/.test(
      norm
    ) ||
    /^(?:(?:quay lai|ve|mo|sang|bam)\s+)?(?:trang\s+truoc(?:\s+do)?|ket qua\s+truoc(?:\s+do)?)$/.test(norm)
  ) {
    return { kind: 'prev' };
  }

  const pageMatchEn = norm.match(
    /^(?:(?:go to|open|click|switch to|jump to|show|view)\s+)?(?:the\s+)?(?:results?\s+)?(?:page|pg)\s*(?:number|no)?\s*(\d{1,2})$/
  );
  if (pageMatchEn?.[1]) {
    const n = Number.parseInt(pageMatchEn[1], 10);
    if (n >= 1 && n <= 20) return { kind: 'page_number', pageNumber: n };
  }

  const pageMatchVi = norm.match(
    /^(?:(?:mo|chuyen(?:\s+(?:sang|den))?|sang|toi|bam|xem)\s+)?trang(?:\s+so)?\s*(\d{1,2})$/
  );
  if (pageMatchVi?.[1]) {
    const n = Number.parseInt(pageMatchVi[1], 10);
    if (n >= 1 && n <= 20) return { kind: 'page_number', pageNumber: n };
  }

  return null;
}

export function findSerpPaginationTargets(
  snapshot: DomSnapshot,
  request: SerpPaginationRequest
): DomActionDescriptor[] {
  return snapshot.actions.filter((action) => {
    if (action.disabled) return false;
    if (action.kind !== 'link' && action.kind !== 'button') return false;
    if (action.serpRole === 'result' || action.serpRole === 'suggestion') return false;

    const norm = normalizePaginationLabel(action.rawLabel || action.label);
    if (!norm) return false;

    if (request.kind === 'next') {
      return SERP_PAGINATION_NEXT_LABELS.has(norm);
    }
    if (request.kind === 'prev') {
      return SERP_PAGINATION_PREV_LABELS.has(norm);
    }
    const target = String(request.pageNumber);
    return norm === target || norm === `page ${target}` || norm === `trang ${target}`;
  });
}

const ORDINAL_MAP: Record<string, number> = {
  first: 1,
  '1st': 1,
  '1': 1,
  one: 1,
  top: 1,
  dau: 1,
  'dau tien': 1,
  'tren cung': 1,
  'thu nhat': 1,
  'thu 1': 1,
  'so 1': 1,
  second: 2,
  '2nd': 2,
  '2': 2,
  two: 2,
  'thu hai': 2,
  'thu 2': 2,
  'so 2': 2,
  third: 3,
  '3rd': 3,
  '3': 3,
  three: 3,
  'thu ba': 3,
  'thu 3': 3,
  'so 3': 3,
  fourth: 4,
  '4th': 4,
  '4': 4,
  four: 4,
  'thu tu': 4,
  'thu bon': 4,
  'thu 4': 4,
  'so 4': 4,
  fifth: 5,
  '5th': 5,
  '5': 5,
  five: 5,
  'thu nam': 5,
  'thu 5': 5,
  'so 5': 5,
  sixth: 6,
  '6th': 6,
  '6': 6,
  seventh: 7,
  '7th': 7,
  '7': 7,
  eighth: 8,
  '8th': 8,
  '8': 8,
  ninth: 9,
  '9th': 9,
  '9': 9,
  tenth: 10,
  '10th': 10,
  '10': 10,
  last: -1,
  cuoi: -1,
  'cuoi cung': -1,
};

export function detectSerpOrdinalResultRequest(goalNorm: string): SerpOrdinalResultRequest | null {
  const norm = normalizeSearchEngineText(goalNorm);
  if (!norm) return null;

  const enOrd = norm.match(
    /^(?:(?:open|click|select|choose|visit|view|go to|press|tap|follow)\s+)?(?:the\s+)?(first|1st|top|second|2nd|third|3rd|fourth|4th|fifth|5th|sixth|6th|seventh|7th|eighth|8th|ninth|9th|tenth|10th|last)\s+(?:search\s+)?(?:result|link|item|entry|hit|option)$/
  );
  if (enOrd?.[1] && ORDINAL_MAP[enOrd[1]] !== undefined) {
    return { index: ORDINAL_MAP[enOrd[1]] };
  }

  const enNum = norm.match(
    /^(?:(?:open|click|select|choose|visit|view|go to|press|tap|follow)\s+)?(?:the\s+)?(?:search\s+)?(?:result|link)\s*(?:number|no)?\s*(\d{1,2})$/
  );
  if (enNum?.[1]) {
    const n = Number.parseInt(enNum[1], 10);
    if (n >= 1 && n <= 20) return { index: n };
  }

  const viMatch = norm.match(
    /^(?:(?:mo|bam|nhan|chon|vao|xem|di toi|truy cap)\s+)?ket qua(?:\s+tim kiem)?\s+(dau(?:\s+tien)?|tren\s+cung|thu\s+(?:nhat|hai|ba|tu|bon|nam|\d{1,2})|so\s+\d{1,2}|\d{1,2}|cuoi(?:\s+cung)?)$/
  );
  if (viMatch?.[1]) {
    const ord = viMatch[1].replace(/\s+/g, ' ').trim();
    if (ORDINAL_MAP[ord] !== undefined) {
      return { index: ORDINAL_MAP[ord] };
    }
    const numMatch = ord.match(/^(?:thu|so)\s+(\d{1,2})$/) ?? ord.match(/^(\d{1,2})$/);
    if (numMatch?.[1]) {
      const n = Number.parseInt(numMatch[1], 10);
      if (n >= 1 && n <= 20) return { index: n };
    }
  }

  return null;
}

export function describeSerpPageIntentSummary(
  uiLang: UiLanguage,
  label: string
): string {
  return tr(uiLang, `Open "${label}"`, `Mở "${label}"`);
}
