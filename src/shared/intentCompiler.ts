import { t as tr, type UiLanguage } from './i18n';
import type {
  DomActionDescriptor,
  DomSnapshot,
  GoalPreset,
  IntentClarification,
  IntentPlan,
  IntentStep,
  LlmSemanticResolution,
  RedactedDomCatalog,
  TaskFamily,
} from './intentTypes';
import {
  areSearchQueriesEquivalent,
  getOrganicSerpResults,
  inspectSearchEnginePage,
  isSerpChromeOrNonResultAction,
  isSerpSuggestionAction,
} from './searchEngine';

export function normalizeIntentText(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(input: string): string[] {
  const norm = normalizeIntentText(input);
  if (!norm) return [];
  return norm.split(' ').filter((t) => t.length >= 2);
}

export function buildNormalizedWordSet(normText: string): Set<string> {
  const words = new Set<string>();
  if (!normText) return words;
  for (const tok of normText.split(' ')) {
    if (!tok) continue;
    words.add(tok);
    if (tok.includes('-')) {
      for (const part of tok.split('-')) {
        if (part.length >= 2) words.add(part);
      }
    }
  }
  return words;
}

export function tokenMatchesWords(lblWords: Set<string>, token: string): boolean {
  if (!token) return false;
  if (lblWords.has(token)) return true;
  // Safe English plural/singular inflection without matching arbitrary mid-word substrings (e.g. "xe" != "xem").
  if (token.length >= 4) {
    if (lblWords.has(`${token}s`) || lblWords.has(`${token}es`)) return true;
    if (token.endsWith('es') && token.length >= 5 && lblWords.has(token.slice(0, -2))) return true;
    if (token.endsWith('s') && lblWords.has(token.slice(0, -1))) return true;
  }
  return false;
}

export function extractRawSegmentMatchingNorm(rawText: string, normSegment: string): string {
  const rawTokens = rawText.trim().split(/\s+/).filter(Boolean);
  const normSegmentTokens = normSegment.trim().split(/\s+/).filter(Boolean);
  if (normSegmentTokens.length === 0) return '';
  const normalizedRawTokens = rawTokens.map((t) => normalizeIntentText(t));
  for (let i = 0; i <= normalizedRawTokens.length - normSegmentTokens.length; i++) {
    let allMatch = true;
    for (let j = 0; j < normSegmentTokens.length; j++) {
      if (normalizedRawTokens[i + j] !== normSegmentTokens[j]) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      return rawTokens.slice(i, i + normSegmentTokens.length).join(' ');
    }
  }
  return normSegment;
}

const STOP_WORDS = new Set([
  'tim', 'kiem', 'search', 'for', 'find', 'loc', 'filter', 'sap', 'xep', 'sort', 'sorted', 'ordered',
  'by', 'theo', 'san', 'pham', 'bai', 'trang', 'nay', 'giup', 'toi',
  'muon', 'can', 'xem', 'chi', 'hien', 'con', 'hang', 'trong', 'cua', 'cac',
  'va', 'voi', 'cho', 'the', 'and', 'with', 'only', 'show', 'me', 'please',
  'gia', 'tang', 'dan', 'giam', 're', 'nhat', 'dat', 'cao', 'thap', 'danh', 'muc',
  'price', 'high', 'low', 'to', 'asc', 'desc', 'ascending', 'descending',
  'form', 'bieu', 'mau', 'thong', 'tin', 'dat', 'mua', 'thanh', 'toan',
]);

// Conversational / info-seeking fillers excluded from DOM label matching & topic extraction.
// Kept separate from accent-folded STOP_WORDS so Vietnamese product nouns ("bàn", "cơ", "vé") stay intact.
export const CONVERSATIONAL_STOP_WORDS_EN = new Set([
  'tell', 'about', 'explain', 'describe', 'summarize', 'summarise', 'overview',
  'summary', 'detail', 'details', 'info', 'information', 'know', 'learn',
  'understand', 'what', 'who', 'how', 'why', 'where', 'when', 'which',
  'could', 'would', 'can', 'may', 'might', 'should',
  'more', 'something', 'anything', 'everything', 'someone', 'anyone',
  'need', 'want', 'give', 'send', 'get', 'regarding', 'concerning',
  'please', 'thanks', 'thank', 'hello', 'hey', 'hi',
  'is', 'are', 'was', 'were', 'do', 'does', 'did', 'be', 'been',
  'me', 'my', 'mine', 'you', 'your', 'yours', 'it', 'its', 'this', 'that', 'these', 'those',
  'an', 'the', 'of', 'on', 'in', 'at', 'as', 'from', 'or', 'if',
]);

// Diacritic-sensitive Vietnamese conversational fillers (prevents colliding "tạo" vs "tao", "về" vs "vé", "bàn" vs "bạn").
const VI_ACCENTED_CONVERSATIONAL_FILLERS = new Set([
  'tôi', 'tao', 'mình', 'bạn', 'em', 'anh', 'chị', 'cậu', 'tớ',
  'về', 'của', 'cho', 'với', 'giúp', 'hộ', 'giùm', 'dùm',
  'nhé', 'nha', 'nào', 'vậy', 'thế', 'nhỉ', 'ơi', 'ạ', 'đi',
  'biết', 'hiểu', 'nghe', 'nói', 'kể', 'hỏi', 'điền', 'viết',
  'giải', 'thích', 'mô', 'tả', 'giới', 'thiệu', 'tóm', 'tắt',
  'thông', 'tin', 'chi', 'tiết', 'khái', 'niệm', 'định', 'nghĩa',
  'tại', 'sao', 'vì', 'gì', 'ai', 'đâu', 'là', 'được', 'không',
  'muốn', 'cần', 'xin', 'hãy', 'vui', 'lòng', 'làm', 'ơn', 'thêm', 'nữa',
  'những', 'các', 'một', 'này', 'kia', 'đó', 'nọ', 'ấy',
]);

const VI_UNACCENTED_SAFE_FILLERS = new Set([
  'toi', 'minh', 'giup', 'nhe', 'nha', 'vay', 'nhi',
  'giai', 'thich', 'gioi', 'thieu', 'tom', 'tat',
  'thong', 'tin', 'chi', 'tiet', 'khai', 'niem', 'dinh', 'nghia',
  'muon', 'xin', 'hay', 'vui', 'long', 'them', 'nua',
]);

const NAV_ACTION_VERBS_RE = /^(?:open|click|press|tap|go|visit|view|read|edit|create|mo|bam|nhan|xem|doc|sua|tao|chuyen|vao)\b/;
const GENERIC_NAV_CONNECTOR_WORDS = new Set([
  'open', 'click', 'press', 'tap', 'visit', 'view', 'read', 'edit', 'create',
  'mo', 'bam', 'nhan', 'doc', 'sua', 'chuyen', 'vao',
  'page', 'link', 'button', 'tab', 'menu', 'section', 'article',
]);

export function isConversationalFillerToken(rawToken: string, normToken?: string): boolean {
  const norm = normToken ?? normalizeIntentText(rawToken);
  if (!norm) return true;
  if (STOP_WORDS.has(norm) || CONVERSATIONAL_STOP_WORDS_EN.has(norm)) return true;
  const rawLower = rawToken
    .trim()
    .toLowerCase()
    .replace(/^[,.;:!?()"'«»]+|[,.;:!?()"'«»]+$/g, '');
  if (VI_ACCENTED_CONVERSATIONAL_FILLERS.has(rawLower)) return true;
  if (VI_UNACCENTED_SAFE_FILLERS.has(norm)) return true;
  return false;
}

export function extractGoalContentTokens(rawGoal: string, includeNavVerbs = false): string[] {
  const rawTokens = rawGoal
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/^[,.;:!?()"'«»]+|[,.;:!?()"'«»]+$/g, ''))
    .filter(Boolean);
  const out: string[] = [];
  const rawTokenNorms = rawTokens.map((raw) => ({ raw, norm: normalizeIntentText(raw) }));
  for (let i = 0; i < rawTokenNorms.length; i++) {
    const { raw, norm } = rawTokenNorms[i];
    if (!norm || norm.length < 2) continue;
    const prevNorm = i > 0 ? rawTokenNorms[i - 1].norm : '';
    if (norm === 'viet' && prevNorm === 'bai') continue;
    if (isConversationalFillerToken(raw, norm)) continue;
    if (!includeNavVerbs && GENERIC_NAV_CONNECTOR_WORDS.has(norm)) continue;
    out.push(norm);
  }
  return out;
}

export interface InformationSeekingAnalysis {
  isInfoSeeking: boolean;
  topic: string;
  topicNorm: string;
  topicTokens: string[];
  lang: 'en' | 'vi';
}

const INFO_TRAILING_FILLER_EN_RE = /\s+(?:please|thanks|thank you|for me|to me)$/i;
const INFO_TRAILING_FILLER_VI_RE =
  /\s+(?:duoc khong|giup toi|giup minh|giup tao|giup em|cam on|nhe|nha|voi|giup|ho|dum|gium|oi|a|di)$/i;

const EN_INFO_PREFIX_PATTERNS: RegExp[] = [
  /^(?:can you |could you |would you |will you |please )?(?:tell me|let me know|teach me|inform me)(?:\s+(?:more|a bit|all|everything|something))?\s+(?:about|regarding|concerning|on)\s+(.+)$/,
  /^(?:can you |could you |would you |please )?(?:give|send|show|find|get|search(?:\s+for)?|look\s+up)\s+(?:me\s+)?(?:(?:some|more|basic|general)\s+)?(?:info|information|details|an overview|overview|a summary|summary|facts|articles?|docs|documentation|background)\s+(?:about|on|for|regarding|of)\s+(.+)$/,
  /^(?:i\s+(?:want|would like|need|d like)\s+(?:to\s+(?:know|learn|read|hear|understand)\s+(?:more\s+)?(?:about|on)|(?:some|more\s+)?(?:info|information|details|facts)\s+(?:about|on|regarding))|(?:i am |im )?(?:curious|interested in learning)\s+about|looking for\s+(?:some|more\s+)?(?:info|information|details|facts|articles?)\s+(?:about|on|regarding))\s+(.+)$/,
  /^(?:info|information|details|overview|summary|introduction|intro|basics|guide)\s+(?:about|on|to|for|of|regarding)\s+(.+)$/,
  /^(?:can you |could you |would you |please )?(?:explain|describe|summarize|summarise|define|elaborate on|break down)\s+(.+)$/,
  /^(?:find out|learn)\s+(?:more\s+)?about\s+(.+)$/,
  /^(?:what|who)\s+(?:is|are|was|were)\s+(?:a |an |the )?(.+)$/,
  /^how\s+(?:does|do|did|is|are|can)\s+(?:a |an |the )?(.+?)(?:\s+(?:work|function|operate))?$/,
];

const VI_INFO_PREFIX_PATTERNS: RegExp[] = [
  /^(?:hay |xin |lam on |vui long |giup )?(?:cho (?:toi|tao|minh|em|anh|chi)(?: xin| xem)?|gui (?:toi|tao|minh)|cung cap|tim(?:\s+kiem)?(?:\s+(?:cho|giup)\s+(?:toi|tao|minh|em))?|tra cuu|xem|doc)(?:\s+them)?\s+(?:thong tin|chi tiet|tai lieu|kien thuc|bai viet|gioi thieu|tom tat)(?:\s+(?:ve|cua|lien quan den|cho))?\s+(.+)$/,
  /^(?:hay |xin |giup )?(?:cho (?:toi|tao|minh|em|anh|chi)\s+biet|noi cho (?:toi|tao|minh|em|anh|chi)(?: nghe| biet)?|ke cho (?:toi|tao|minh|em|anh|chi)(?: nghe)?|chia se|(?:ban |co )?biet gi)(?:\s+(?:them|ro hon))?\s+(?:ve\s+)(.+)$/,
  /^(?:hay |xin |giup )?(?:cho (?:toi|tao|minh|em|anh|chi)\s+biet|noi cho (?:toi|tao|minh|em|anh|chi)(?: nghe| biet)?|ke cho (?:toi|tao|minh|em|anh|chi)(?: nghe)?|chia se)(?:\s+(?:them|ro hon))?\s+(.+)$/,
  /^(?:toi |tao |minh |em )?(?:muon|can|muon duoc)\s+(?:tim hieu|biet|xem|doc|nghe|hieu)(?:\s+(?:them|ro))?\s+ve\s+(.+)$/,
  /^(?:thong tin|tim hieu|gioi thieu|giai thich|mo ta|tom tat|chi tiet|khai niem|dinh nghia)(?:\s+(?:them|chi tiet|so luoc|tong quan))?\s+(?:ve|cua)\s+(.+)$/,
  /^(?:hay |giup (?:toi|tao|minh) )?(?:giai thich|mo ta|tom tat)\s+(?:ve\s+)?(.+)$/,
  /^(?:tai sao|vi sao)\s+(.+)$/,
  /^(?:cach hoat dong cua|nguyen ly cua|lich su cua)\s+(.+)$/,
];

const VI_INFO_SUFFIX_WHAT_IS_RE = /^(.+?)\s+la\s+(?:gi|ai|nhu the nao|cai gi|gi vay|gi the|gi nhi)(?:\s+(?:vay|the|nhi|a))?$/;

const NAV_BEFORE_FORM_REGEX =
  /\b(?:track|theo doi|view|xem|open|mo|check|kiem tra)\b.*\b(?:order|don hang|cart|gio hang)\b|\b(?:order|don hang)\s+(?:status|history|tracking|tinh trang)\b/;
const EXPLICIT_FORM_INTENT_REGEX =
  /\b(?:dien\s+(?:form|bieu mau|thong tin|ho so|don|vao|tu dong)|hoan thanh\s+(?:form|bieu mau|don|checkout)|dat hang|thanh toan|bieu mau|form|checkout|(?:place|submit|complete|finish|confirm|pay)\s+(?:my\s+|an?\s+|the\s+)?order|gui don|autofill|auto fill|nhap thong tin|dang ky\s+nhan\s+tin)\b/;

function matchesExplicitFormIntent(rawGoal: string, norm: string): boolean {
  return EXPLICIT_FORM_INTENT_REGEX.test(norm) || /\bđiền\b/i.test(rawGoal);
}
const LOOSE_FORM_INTENT_REGEX = /\b(?:fill|submit|register|subscribe)\b/;
const SEARCH_FILTER_REGEX =
  /\b(tim(?!\s+hieu\b)|search|find(?!\s+out\b)|query|tra cuu|loc|filter|sap xep|sort|danh muc|category|con hang|in stock|gia tang|gia giam|re nhat|dat nhat|cheapest|lowest|highest|low to high|high to low|ascending|descending|audio|am thanh|ban phim|keyboard|tai nghe|headphone|headphones|earbud|earbuds|speaker|loa|lamp|den|stand|gia do|cong thai hoc|ergonomic)\b/;
const NAV_INTENT_REGEX =
  /\b(doc|muc luc|chuong|phan|section|article|gio hang|cart|theo doi|track|mo|open|go to)\b/;

function cleanExtractedTopicCandidate(
  rawGoal: string,
  normTopic: string,
  lang: 'en' | 'vi'
): { topic: string; topicNorm: string } {
  let cleanedNorm = normTopic.trim();
  const trailingRe = lang === 'vi' ? INFO_TRAILING_FILLER_VI_RE : INFO_TRAILING_FILLER_EN_RE;
  for (let i = 0; i < 3; i++) {
    const next = cleanedNorm.replace(trailingRe, '').trim();
    if (next === cleanedNorm) break;
    cleanedNorm = next;
  }
  const leadingPrepRe =
    lang === 'vi' ? /^(?:ve|cua|lien quan den)\s+(.{2,})$/ : /^(?:about|regarding|concerning|on)\s+(.{2,})$/;
  const strippedLeading = cleanedNorm.match(leadingPrepRe);
  if (strippedLeading?.[1]) {
    cleanedNorm = strippedLeading[1].trim();
  }
  if (lang === 'en') {
    const strippedArticle = cleanedNorm.match(/^(?:a|an|the)\s+(.{2,})$/);
    if (strippedArticle?.[1]) {
      cleanedNorm = strippedArticle[1].trim();
    }
  }
  const rawMatch = extractRawSegmentMatchingNorm(rawGoal, cleanedNorm)
    .replace(/^[,.;:!?()"'«»]+|[,.;:!?()"'«»]+$/g, '')
    .trim();
  return {
    topic: rawMatch || cleanedNorm,
    topicNorm: cleanedNorm,
  };
}

export function analyzeInformationSeekingGoal(rawGoal: string): InformationSeekingAnalysis {
  const trimmed = rawGoal.trim();
  const norm = normalizeIntentText(trimmed);
  const empty: InformationSeekingAnalysis = {
    isInfoSeeking: false,
    topic: '',
    topicNorm: '',
    topicTokens: [],
    lang: 'en',
  };
  if (!norm || trimmed.startsWith('__preset_')) return empty;
  if (NAV_BEFORE_FORM_REGEX.test(norm) || matchesExplicitFormIntent(trimmed, norm)) {
    return empty;
  }
  if (/^https?:\/\//i.test(trimmed)) return empty;
  if (
    NAV_ACTION_VERBS_RE.test(norm) &&
    !/^(?:tell|explain|describe|(?:show|give|send)\s+(?:me\s+)?(?:more\s+)?(?:info|information|details)|(?:view|read)\s+(?:more\s+)?(?:info|information|details)\s+(?:about|on)|(?:cho\s+)?(?:xem|doc)\s+(?:them\s+)?(?:thong tin|chi tiet|gioi thieu)\s+(?:ve|cua))\b/.test(
      norm
    )
  ) {
    return empty;
  }

  for (const re of VI_INFO_PREFIX_PATTERNS) {
    const m = norm.match(re);
    if (m?.[1]) {
      const { topic, topicNorm } = cleanExtractedTopicCandidate(trimmed, m[1], 'vi');
      const topicTokens = tokenize(topicNorm);
      if (topicNorm.length >= 2 && topicTokens.length > 0) {
        return { isInfoSeeking: true, topic, topicNorm, topicTokens, lang: 'vi' };
      }
    }
  }

  const viWhatMatch = norm.match(VI_INFO_SUFFIX_WHAT_IS_RE);
  if (viWhatMatch?.[1]) {
    const { topic, topicNorm } = cleanExtractedTopicCandidate(trimmed, viWhatMatch[1], 'vi');
    const topicTokens = tokenize(topicNorm);
    if (topicNorm.length >= 2 && topicTokens.length > 0) {
      return { isInfoSeeking: true, topic, topicNorm, topicTokens, lang: 'vi' };
    }
  }

  for (const re of EN_INFO_PREFIX_PATTERNS) {
    const m = norm.match(re);
    if (m?.[1]) {
      const { topic, topicNorm } = cleanExtractedTopicCandidate(trimmed, m[1], 'en');
      const topicTokens = tokenize(topicNorm).filter((t) => !CONVERSATIONAL_STOP_WORDS_EN.has(t));
      if (topicNorm.length >= 2 && topicTokens.length > 0) {
        return { isInfoSeeking: true, topic, topicNorm, topicTokens, lang: 'en' };
      }
    }
  }

  return empty;
}

const PII_EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PII_URL_CREDENTIAL_RE = /\b(https?:\/\/)[^/\s@]+@/gi;
const PII_LOCAL_USER_PATH_RE = /(?:[A-Za-z]:)?[\\/]+(?:Users|home)[\\/]+[^\\/\s?#]+/gi;
const PII_TOKEN_RE =
  /\b(?:gsk_[0-9A-Za-z_-]{10,}|sk-[a-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{15,}|bearer\s+[a-z0-9._-]{12,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/gi;
const PII_CARD_RE = /(?<!\d)(?:\d[ -]?){13,19}(?!\d)/g;
const PII_PHONE_PREFIXED_RE =
  /(?:\+\d{1,3}[\s.-]*)?(?:\(0?\d{1,4}\)[\s.-]*|(?<!\d)0\d{1,3}[\s.-]*)\d{2,4}(?:[\s.-]*\d{2,4}){1,3}(?!\s*(?:đ|vnd|usd|eur|k\b))/gi;
const PII_PHONE_DASHED_RE = /(?<!\d)\d{3}[\s.-]\d{3,4}[\s.-]\d{3,4}(?!\s*(?:đ|vnd|usd|eur|k\b))/g;

const PERSONAL_FIELD_ROLES = new Set(['fullName', 'phone', 'email', 'address']);

const SENSITIVE_ROUTE_OR_TITLE_RE =
  /\b(login|log-in|signin|sign-in|signup|sign-up|dang nhap|dang ky|password|mat khau|reset-password|forgot-password|auth|oauth|sso|2fa|mfa|otp|verify-code|banking|bank|ngan hang|wallet|vi dien tu|credit-card|debit-card|cvv|billing|payment-method|ssn|tax-id|patient|medical|health-record|ho so benh an|admin|console)\b/;
const SENSITIVE_ACTION_RE =
  /\b(password|mat khau|passcode|pin code|ma pin|otp|cvv|cvc|credit card|debit card|so the|bank account|tai khoan ngan hang|routing number|ssn|cccd|cmnd)\b/;

export function scrubOutboundPii(input: string): string {
  if (!input) return '';
  return input
    .replace(PII_URL_CREDENTIAL_RE, '$1')
    .replace(PII_EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(PII_TOKEN_RE, '[REDACTED_TOKEN]')
    .replace(PII_CARD_RE, '[REDACTED_CARD]')
    .replace(PII_PHONE_PREFIXED_RE, '[REDACTED_PHONE]')
    .replace(PII_PHONE_DASHED_RE, '[REDACTED_PHONE]')
    .replace(PII_LOCAL_USER_PATH_RE, '/[USER_PATH]')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeOriginForLlm(origin: string): string {
  const trimmed = (origin ?? '').trim();
  if (!trimmed) return '[UNKNOWN_ORIGIN]';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '[NON_HTTP_ORIGIN]';
    }
    return scrubOutboundPii(`${parsed.protocol}//${parsed.host}`);
  } catch {
    if (!/^https?:\/\//i.test(trimmed)) return '[NON_HTTP_ORIGIN]';
    return scrubOutboundPii(trimmed);
  }
}

export function sanitizePathnameForLlm(pathname: string): string {
  const withoutQueryOrHash = (pathname ?? '').split(/[?#]/)[0] ?? '/';
  const scrubbed = scrubOutboundPii(withoutQueryOrHash)
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[UUID]')
    .replace(/\b\d{6,}\b/g, '[ID]');
  return (scrubbed || '/').slice(0, 80);
}

export function isSensitivePageForLlm(
  page:
    | Pick<DomSnapshot, 'origin' | 'pathname' | 'title' | 'headings' | 'actions'>
    | Pick<RedactedDomCatalog, 'origin' | 'pathname' | 'title' | 'headings' | 'actions'>
): { sensitive: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const origin = (page.origin ?? '').trim().toLowerCase();
  if (!origin.startsWith('http://') && !origin.startsWith('https://')) {
    reasons.push('non_http_origin');
  }
  const routeNorm = normalizeIntentText(`${page.pathname} ${page.title} ${page.headings.join(' ')}`);
  if (SENSITIVE_ROUTE_OR_TITLE_RE.test(routeNorm)) {
    reasons.push('sensitive_route_or_heading');
  }
  const hasSensitiveAction = page.actions.some((a) => {
    const raw = 'rawLabel' in a && typeof a.rawLabel === 'string' ? a.rawLabel : '';
    const actionNorm = normalizeIntentText(`${a.label} ${raw}`);
    return SENSITIVE_ACTION_RE.test(actionNorm);
  });
  if (hasSensitiveAction) {
    reasons.push('sensitive_form_or_credential_field');
  }
  return { sensitive: reasons.length > 0, reasons };
}

export function redactDomSnapshotForLLM(snapshot: DomSnapshot): RedactedDomCatalog {
  return {
    snapshotId: snapshot.snapshotId,
    origin: sanitizeOriginForLlm(snapshot.origin),
    pathname: sanitizePathnameForLlm(snapshot.pathname),
    title: scrubOutboundPii(snapshot.title).slice(0, 80),
    headings: snapshot.headings
      .slice(0, 8)
      .map((h) => scrubOutboundPii(h).slice(0, 70))
      .filter(Boolean),
    actions: snapshot.actions.slice(0, 45).map((a) => {
      const isPersonalOrSensitive =
        (a.fieldRole !== undefined && PERSONAL_FIELD_ROLES.has(a.fieldRole)) ||
        SENSITIVE_ACTION_RE.test(normalizeIntentText(`${a.label} ${a.rawLabel}`));
      const safeLabel = isPersonalOrSensitive
        ? `[${a.fieldRole ?? 'sensitive_field'}]`
        : scrubOutboundPii(a.label).slice(0, 60);
      return {
        nudgeId: a.nudgeId,
        kind: a.kind,
        label: safeLabel,
        category: a.category,
        formId: a.formId,
        fieldRole: a.fieldRole,
        required: a.required,
        filled: a.filled,
        checked: a.checked,
        isRisky: a.isRisky,
        options:
          a.kind === 'select' && !isPersonalOrSensitive && a.options
            ? a.options.slice(0, 12).map((o) => ({
                index: o.index,
                label: scrubOutboundPii(o.label).slice(0, 45),
                selected: o.selected,
              }))
            : undefined,
      };
    }),
  };
}

export function buildGoalPresets(
  snapshot: DomSnapshot,
  uiLang: UiLanguage = 'en'
): GoalPreset[] {
  const presets: GoalPreset[] = [];
  const hasSearch = snapshot.actions.some(
    (a) => !a.disabled && (a.category === 'search' || a.fieldRole === 'search')
  );
  const filterControls = snapshot.actions.filter(
    (a) =>
      !a.disabled &&
      (a.fieldRole === 'filter' ||
        a.fieldRole === 'sort' ||
        (a.kind === 'select' && !a.formId) ||
        (a.kind === 'checkbox' && !a.formId))
  );

  if (hasSearch || filterControls.length > 0) {
    presets.push({
      id: 'preset-search-filter',
      taskFamily: 'search_filter',
      icon: '🔍',
      label:
        filterControls.length > 0
          ? tr(uiLang, 'Search & Filter items', 'Tìm kiếm & Lọc sản phẩm')
          : tr(uiLang, 'Search this page', 'Tìm kiếm trên trang'),
      hint:
        filterControls.length > 0
          ? tr(
              uiLang,
              `Search input + ${filterControls.length} filter/sort controls`,
              `Ô tìm kiếm + ${filterControls.length} bộ lọc/sắp xếp`
            )
          : tr(
              uiLang,
              'Enter keywords via quick chips or gesture keyboard',
              'Nhập từ khóa nhanh bằng chip hoặc bàn phím cử chỉ'
            ),
      goalText: '__preset_search_filter__',
    });
  }

  const nonSearchForms = new Map<string, DomActionDescriptor[]>();
  for (const a of snapshot.actions) {
    if (
      !a.disabled &&
      a.formId &&
      a.fieldRole !== 'search' &&
      (a.kind === 'input' || a.kind === 'select' || a.kind === 'checkbox' || a.kind === 'radio')
    ) {
      const list = nonSearchForms.get(a.formId) ?? [];
      list.push(a);
      nonSearchForms.set(a.formId, list);
    }
  }
  const hasForm = Array.from(nonSearchForms.values()).some((f) => f.length >= 2);
  if (hasForm) {
    const largest = Array.from(nonSearchForms.values()).sort((a, b) => b.length - a.length)[0];
    presets.push({
      id: 'preset-form-complete',
      taskFamily: 'form_complete',
      icon: '📝',
      label: tr(uiLang, 'Fill & Review Form', 'Điền & Kiểm tra biểu mẫu'),
      hint: tr(
        uiLang,
        `${largest.length} fields • Preview & safe confirmation`,
        `${largest.length} trường • Xem trước & xác nhận an toàn`
      ),
      goalText: '__preset_form_complete__',
    });
  }

  presets.push({
    id: 'preset-navigate',
    taskFamily: 'navigate',
    icon: '🧭',
    label: tr(uiLang, 'Read & Go to Key Actions', 'Đọc & Đi tới mục chính'),
    hint: tr(
      uiLang,
      'Summary of important links & buttons on this page',
      'Tóm tắt liên kết & nút quan trọng trên trang'
    ),
    goalText: '__preset_navigate__',
  });

  return presets;
}

const OFF_SITE_GOAL_RE =
  /\b(ve may bay|ve tau|ve xe|chuyen bay|dat phong|khach san|thoi tiet|du bao thoi tiet|chi duong|duong di|ban do|gan day|ty gia|gia vang|chung khoan|cach lam|cong thuc|huong dan nau|nha hang|quan an|flight|hotel|weather|forecast|directions|near me|exchange rate|stock price|recipe)\b/;

const BILINGUAL_PRODUCT_SYNONYMS: ReadonlyArray<[string, string[]]> = [
  ['tai nghe', ['headphone', 'headphones', 'earbud', 'earbuds', 'audio']],
  ['ban phim', ['keyboard', 'keyboards']],
  ['cong thai hoc', ['ergonomic', 'ergonomics']],
  ['khong day', ['wireless']],
  ['chong on', ['noise', 'canceling']],
  ['am thanh', ['audio', 'speaker', 'headphones']],
  ['gia do', ['stand', 'riser', 'laptop']],
  ['den ban', ['lamp', 'desk']],
  ['loa', ['speaker', 'audio']],
  ['chuot', ['mouse']],
  ['man hinh', ['monitor', 'screen']],
  ['don hang', ['order']],
  ['gio hang', ['cart']],
  ['viet nam', ['vietnam']],
];

function expandBilingualContextTokens(goalNorm: string, rawTokens: string[]): string[] {
  const expanded = new Set(rawTokens);
  const wordSet = buildNormalizedWordSet(goalNorm);
  for (const [viPhrase, enTerms] of BILINGUAL_PRODUCT_SYNONYMS) {
    if (new RegExp(`(?:^|\\s)${viPhrase}(?:\\s|$)`).test(goalNorm)) {
      enTerms.forEach((t) => expanded.add(t));
    }
    if (enTerms.some((t) => (t.includes(' ') ? goalNorm.includes(t) : wordSet.has(t)))) {
      expanded.add(viPhrase);
      viPhrase.split(' ').forEach((part) => {
        if (part.length >= 2) expanded.add(part);
      });
    }
  }
  return Array.from(expanded);
}

export function hasPageContextMatchForGoal(rawGoal: string, snapshot: DomSnapshot): boolean {
  const info = analyzeInformationSeekingGoal(rawGoal);
  const effectiveGoal = info.isInfoSeeking && info.topic ? info.topic : rawGoal;
  const goalNorm = normalizeIntentText(effectiveGoal);
  if (!goalNorm) return false;

  const searchInfo = inspectSearchEnginePage(snapshot);
  if (searchInfo.isHomepage) {
    return false;
  }
  if (
    searchInfo.isSerp &&
    info.isInfoSeeking &&
    info.topic &&
    searchInfo.activeQuery &&
    !areSearchQueriesEquivalent(info.topic, searchInfo.activeQuery)
  ) {
    return false;
  }

  const contextActions = searchInfo.isSerp
    ? getOrganicSerpResults(snapshot)
    : snapshot.actions;
  const contextHeadings = searchInfo.isSerp
    ? snapshot.headings.filter(
        (h) => !/^(?:related searches|people also (?:ask|search)|tim kiem co lien quan|moi nguoi cung)/i.test(normalizeIntentText(h))
      )
    : snapshot.headings;

  const pageText = normalizeIntentText(
    [
      snapshot.title,
      ...contextHeadings,
      ...contextActions.map((a) => `${a.label} ${(a.options ?? []).map((o) => o.label).join(' ')}`),
    ].join(' ')
  );
  if (!pageText) return false;

  const contentTokens = extractGoalContentTokens(effectiveGoal, false);
  const fallbackTokens = tokenize(goalNorm).filter(
    (t) => !['tim', 'kiem', 'search', 'for', 'find', 'tra', 'cuu', 'loc', 'filter', 'tren', 'trang'].includes(t)
  );
  const baseTokens = contentTokens.length > 0 ? contentTokens : fallbackTokens;
  if (baseTokens.length === 0) return false;

  const candidateTokens = expandBilingualContextTokens(goalNorm, baseTokens);
  const pageWords = buildNormalizedWordSet(pageText);
  const hasWholeTopicPhrase =
    baseTokens.length >= 2 && new RegExp(`(?:^|\\s)${baseTokens.join('\\s+')}(?:\\s|$)`).test(pageText);
  const matchedCandidates = candidateTokens.filter((t) =>
    t.includes(' ')
      ? new RegExp(`(?:^|\\s)${t}(?:\\s|$)`).test(pageText)
      : tokenMatchesWords(pageWords, t)
  );
  if (!hasWholeTopicPhrase) {
    if (matchedCandidates.length === 0) return false;
    // Prevent a lone 2-char token (e.g. "xe" in "xe hoi") from claiming a match for a multi-word topic ("xe dap").
    const hasSubstantiveMatch = matchedCandidates.some((t) => t.includes(' ') || t.length >= 3);
    if (!hasSubstantiveMatch && baseTokens.length >= 2) {
      const baseHits = baseTokens.filter((t) => tokenMatchesWords(pageWords, t)).length;
      if (baseHits < baseTokens.length) return false;
    }
  }

  // Even if one incidental word matches, explicit off-site domains (flights, weather, maps, recipes)
  // should not match unless the page itself actually covers that domain.
  if (isOffSiteSearchGoal(rawGoal, snapshot)) {
    return false;
  }
  return true;
}

export function isOffSiteSearchGoal(rawGoal: string, snapshot: DomSnapshot): boolean {
  const info = analyzeInformationSeekingGoal(rawGoal);
  const effectiveText =
    info.isInfoSeeking && info.topicNorm ? info.topicNorm : normalizeIntentText(rawGoal);
  const offSiteMatch = effectiveText.match(OFF_SITE_GOAL_RE);
  if (!offSiteMatch?.[0]) return false;
  const matchedPhrase = offSiteMatch[0];
  if (
    (matchedPhrase === 've xe' || matchedPhrase === 've tau' || matchedPhrase === 've may bay') &&
    /\bvề\s+(?:xe|tàu|máy bay)\b/i.test(rawGoal) &&
    !/\bvé\b/i.test(rawGoal)
  ) {
    return false;
  }
  const pageText = normalizeIntentText(
    [snapshot.title, ...snapshot.headings, ...snapshot.actions.map((a) => a.label)].join(' ')
  );
  return !pageText.includes(matchedPhrase);
}

function extractSearchQueryFromGoal(rawGoal: string, snapshot: DomSnapshot): string {
  if (rawGoal.startsWith('__preset_')) return '';
  const info = analyzeInformationSeekingGoal(rawGoal);
  const effectiveSource = info.isInfoSeeking && info.topic ? info.topic : rawGoal;
  const rawTokens = effectiveSource
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/^[,.;:!?()"'«»]+|[,.;:!?()"'«»]+$/g, ''))
    .filter(Boolean);
  if (rawTokens.length === 0) return '';

  const normTokens = rawTokens.map((t) => normalizeIntentText(t));
  const keep = rawTokens.map(() => true);

  const maskNormPhrase = (phrase: string) => {
    const phraseTokens = normalizeIntentText(phrase).split(' ').filter(Boolean);
    if (phraseTokens.length === 0 || phraseTokens.length > normTokens.length) return;
    for (let i = 0; i <= normTokens.length - phraseTokens.length; i++) {
      let matched = true;
      for (let j = 0; j < phraseTokens.length; j++) {
        if (normTokens[i + j] !== phraseTokens[j]) {
          matched = false;
          break;
        }
      }
      if (matched) {
        for (let j = 0; j < phraseTokens.length; j++) {
          keep[i + j] = false;
        }
      }
    }
  };

  // Remove known filter/sort phrases while keeping diacritics intact on remaining search words
  const filterPhrases = [
    'gia tang dan', 'gia giam dan', 'thap den cao', 'cao den thap', 're nhat', 'dat nhat',
    'chi hien con hang', 'con hang', 'in stock', 'sap xep', 'sort by',
    'price low to high', 'price high to low', 'low to high', 'high to low',
    'danh muc', 'category', 'bo loc', 'filter', 'bai viet',
  ];
  for (const phrase of filterPhrases) {
    maskNormPhrase(phrase);
  }

  // Only strip sort options or explicitly prefixed category options ("danh mục ...", "category ...")
  // so product nouns like "bàn phím cơ" are never truncated down to "cơ".
  const fullNorm = normTokens.filter(Boolean).join(' ');
  for (const action of snapshot.actions) {
    if ((action.fieldRole === 'filter' || action.fieldRole === 'sort') && action.options) {
      for (const opt of action.options) {
        if (opt.index === 0) continue;
        const optNorm = normalizeIntentText(opt.label);
        if (optNorm.length < 3 || !fullNorm.includes(optNorm)) continue;
        if (action.fieldRole === 'sort') {
          maskNormPhrase(optNorm);
        } else {
          maskNormPhrase(`danh muc ${optNorm}`);
          maskNormPhrase(`category ${optNorm}`);
          maskNormPhrase(`loai ${optNorm}`);
        }
      }
    }
  }

  const remaining: string[] = [];
  for (let i = 0; i < rawTokens.length; i++) {
    if (!keep[i]) continue;
    const nt = normTokens[i];
    if (!nt || nt.length < 2 || STOP_WORDS.has(nt)) continue;
    if (info.isInfoSeeking && (nt === 'an' || nt === 'about' || nt === 'regarding')) continue;
    remaining.push(rawTokens[i]);
  }
  if (info.isInfoSeeking && remaining.length > 0) {
    return remaining.join(' ').trim();
  }
  if (!info.isInfoSeeking && remaining.length === 0 && info.topic) {
    return info.topic;
  }
  return remaining.join(' ').trim();
}

function buildQuickChips(snapshot: DomSnapshot): string[] {
  const chips: string[] = [];
  const skipChipRegex = /\b(gio hang|cart|theo doi don|track|dang nhap|login|tai khoan|ho tro|cai dat)\b/;
  const pushChip = (text: string) => {
    const clean = text.replace(/\(\d+\)/g, '').trim();
    if (clean.length < 2 || clean.length > 26) return;
    if (skipChipRegex.test(normalizeIntentText(clean))) return;
    if (!chips.some((c) => normalizeIntentText(c) === normalizeIntentText(clean))) {
      chips.push(clean);
    }
  };

  for (const a of snapshot.actions) {
    if (a.category === 'primary' && !a.isRisky && !a.disabled) {
      const stripped = a.rawLabel.replace(/^(mua|xem|doc|open|buy)\s+/i, '').trim();
      pushChip(stripped);
    }
    if (chips.length >= 4) break;
  }

  for (const h of snapshot.headings) {
    const short = h.split(/[–—\-:|]/)[0].trim();
    pushChip(short);
    if (chips.length >= 6) break;
  }

  return chips.slice(0, 6);
}

function findBestSelectOption(
  action: DomActionDescriptor,
  normGoal: string
): { optionIndex: number; optionValue: string; optionLabel: string; score: number } | null {
  if (!action.options || action.options.length === 0) return null;

  // Handle semantic sort cues (rating_desc vs price_asc / price_desc)
  const wantsRating = /\b(rating|rated|danh gia|top rated|best rated|highest rated)\b/.test(normGoal);
  const wantsAsc =
    !wantsRating &&
    /\b(gia tang|re nhat|thap den cao|cheapest|lowest|low to high|ascending|price asc)\b/.test(normGoal);
  const wantsDesc =
    !wantsRating &&
    /\b(gia giam|dat nhat|cao den thap|most expensive|high to low|descending|price desc)\b/.test(normGoal);

  let best: { optionIndex: number; optionValue: string; optionLabel: string; score: number } | null = null;
  const goalTokens = new Set(tokenize(normGoal));

  for (const opt of action.options) {
    if (opt.disabled) continue;
    const optNorm = normalizeIntentText(opt.label);
    const valNorm = normalizeIntentText(opt.value);
    let score = 0;

    if (wantsRating && (/\b(rating|rated|danh gia)\b/.test(optNorm) || valNorm.includes('rating'))) {
      score += 14;
    }
    if (wantsAsc && (/\b(tang dan|low|asc)\b/.test(optNorm) || valNorm.includes('asc'))) {
      score += 10;
    }
    if (wantsDesc && (/\b(giam dan|high|desc)\b/.test(optNorm) || valNorm.includes('desc'))) {
      score += 10;
    }
    if (optNorm.length >= 3 && normGoal.includes(optNorm)) {
      score += 8;
    } else if (opt.index > 0 && valNorm.length >= 4 && goalTokens.has(valNorm)) {
      score += 7;
    } else {
      const optTokens = tokenize(opt.label);
      const overlap = optTokens.filter(
        (t) => t.length >= 4 && !STOP_WORDS.has(t) && goalTokens.has(t)
      ).length;
      if (overlap > 0 && opt.index > 0) {
        score += overlap * 3;
      }
    }

    if (score > 0 && (!best || score > best.score)) {
      best = {
        optionIndex: opt.index,
        optionValue: opt.value,
        optionLabel: opt.label,
        score,
      };
    }
  }
  return best;
}

function findSafeSearchSubmitInSnapshot(
  searchAction: DomActionDescriptor | undefined,
  snapshot: DomSnapshot
): DomActionDescriptor | undefined {
  const isHelperAction = (label: string): boolean =>
    /\b(?:voice|image|camera|lens|clear|reset|giong noi|hinh anh|xoa|mic)\b/.test(
      normalizeIntentText(label)
    );
  const candidates = snapshot.actions.filter(
    (a) =>
      !a.disabled &&
      !a.isRisky &&
      a.kind === 'button' &&
      !isHelperAction(a.rawLabel) &&
      (!searchAction?.formId || a.formId === searchAction.formId)
  );
  return (
    candidates.find((b) => /\b(tim|search|go|tra cuu)\b/.test(normalizeIntentText(b.rawLabel))) ??
    (searchAction?.formId && candidates.length === 1 ? candidates[0] : undefined)
  );
}

interface LabelMatchScore {
  matchedTokens: string[];
  goalCoverage: number;
  labelCoverage: number;
  score: number;
}

const EN_NAV_WRAPPER_STOP_WORDS = new Set([
  'me', 'my', 'to', 'the', 'a', 'an', 'this', 'page', 'please',
  'open', 'go', 'click', 'press', 'tap', 'visit',
]);

// Unambiguously Vietnamese nav wrappers / pronouns when written with diacritics
// (prevents stripping distinct words like "tạo" = create, "tối" = dark, "nhận" = receive).
const VI_ACCENTED_NAV_WRAPPER_WORDS = new Set([
  'trang', 'này', 'tôi', 'mình', 'vui', 'lòng',
  'mở', 'bấm', 'nhấn', 'vào', 'chuyển', 'đến', 'tới',
]);

// Safe unaccented equivalents when a phrase omits diacritics (e.g. "mo xem lich su").
const VI_UNACCENTED_SAFE_NAV_WRAPPER_WORDS = new Set([
  'trang', 'nay', 'minh', 'vui', 'long',
  'mo', 'bam', 'nhan', 'vao', 'chuyen', 'den',
]);

function extractExplicitNavMatchTokens(rawGoal: string): string[] {
  const rawParts = rawGoal
    .trim()
    .split(/[\s,.;:!?'"()[\]{}/\\+\-]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const pairs: Array<{ rawLower: string; norm: string }> = [];
  for (const part of rawParts) {
    const norm = normalizeIntentText(part);
    if (norm.length >= 2) {
      pairs.push({ rawLower: part.toLowerCase(), norm });
    }
  }
  if (pairs.length === 0) return tokenize(rawGoal);

  const hasDiacritics = /[\u0300-\u036f]/.test(rawGoal.normalize('NFD')) || /[đĐ]/.test(rawGoal);
  const hasOtherNavVerb = pairs.some((p) =>
    /^(?:open|go|click|press|tap|visit|mo|bam|nhan|vao|chuyen|den|xem|tim)$/.test(p.norm)
  );

  const filtered: string[] = [];
  for (let i = 0; i < pairs.length; i++) {
    const { rawLower, norm } = pairs[i];
    const prevNorm = i > 0 ? pairs[i - 1].norm : '';
    const nextNorm = i + 1 < pairs.length ? pairs[i + 1].norm : '';

    if (EN_NAV_WRAPPER_STOP_WORDS.has(norm)) continue;
    if (VI_ACCENTED_NAV_WRAPPER_WORDS.has(rawLower)) continue;
    if (!hasDiacritics && VI_UNACCENTED_SAFE_NAV_WRAPPER_WORDS.has(norm)) continue;

    // Strip "giúp" only as a request prefix/polite helper ("giúp tôi..."), keeping "Trợ giúp".
    if (norm === 'giup' && (i === 0 || nextNorm === 'toi' || nextNorm === 'minh' || nextNorm === 'tao')) {
      continue;
    }

    // Strip unaccented pronoun "tao" ("me") only in wrapper context, keeping "Tạo bài".
    if (rawLower === 'tao' && (prevNorm === 'cho' || prevNorm === 'giup' || hasOtherNavVerb)) {
      continue;
    }

    // Strip "cho" ("for me" / "let me") only as an unaccented wrapper, keeping "Chờ xác nhận" / "Cho phép".
    if (
      rawLower === 'cho' &&
      (nextNorm === 'tao' || nextNorm === 'toi' || nextNorm === 'minh' || prevNorm === 'mo' || prevNorm === 'bam')
    ) {
      continue;
    }

    // Strip unaccented "toi" ("I/me" / "to") only in pronoun/preposition position, keeping "che do toi".
    if (
      rawLower === 'toi' &&
      (i === 0 ||
        prevNorm === 'cho' ||
        prevNorm === 'giup' ||
        prevNorm === 'chuyen' ||
        prevNorm === 'di' ||
        nextNorm === 'muon' ||
        nextNorm === 'can')
    ) {
      continue;
    }

    filtered.push(norm);
  }
  return filtered.length > 0 ? filtered : pairs.map((p) => p.norm);
}

function scoreLabelAgainstTokens(
  rawLabel: string,
  targetTokens: string[],
  options: { rejectSingleFiller: boolean; category?: string }
): LabelMatchScore | null {
  if (targetTokens.length === 0) return null;
  const cleanLbl = rawLabel.replace(/\(.*?\)/g, ' ');
  const lblNorm = normalizeIntentText(cleanLbl);
  const lblWords = buildNormalizedWordSet(lblNorm);
  const lblTokList = tokenize(lblNorm);
  const matchedTokens = targetTokens.filter((t) => tokenMatchesWords(lblWords, t));
  if (matchedTokens.length === 0) return null;

  const goalCoverage = matchedTokens.length / targetTokens.length;
  const labelCoverage = matchedTokens.length / Math.max(1, lblTokList.length);

  // Reject incidental 1-word hits when a multi-token goal leaves most of the topic unmatched
  // (e.g. "tell me about bicycles" matching "About Wikipedia" on "about", or "open wireless mouse" matching "Wireless Headphones").
  if (targetTokens.length >= 2 && matchedTokens.length === 1) {
    const lone = matchedTokens[0];
    if (
      goalCoverage < 0.5 ||
      labelCoverage < 0.5 ||
      lone.length < 4 ||
      GENERIC_NAV_CONNECTOR_WORDS.has(lone) ||
      (options.rejectSingleFiller && isConversationalFillerToken(lone, lone))
    ) {
      return null;
    }
  }

  if (targetTokens.length === 1) {
    const lone = matchedTokens[0];
    if (options.rejectSingleFiller && isConversationalFillerToken(lone, lone)) {
      return null;
    }
    if (lone.length <= 2 && lblTokList.length > 2) {
      return null;
    }
  }

  const base = options.category === 'primary' ? 2 : options.category === 'content' ? 1 : 0;
  const exactBonus = goalCoverage === 1 && labelCoverage === 1 ? 8 : 0;
  const coverageBonus = Math.round(goalCoverage * 4) + Math.round(labelCoverage * 4);
  return {
    matchedTokens,
    goalCoverage,
    labelCoverage,
    score: matchedTokens.length * 10 + exactBonus + coverageBonus + base,
  };
}

function classifyGoalFamily(rawGoal: string, snapshot: DomSnapshot): TaskFamily {
  if (rawGoal === '__preset_search_filter__') return 'search_filter';
  if (rawGoal === '__preset_form_complete__') return 'form_complete';
  if (rawGoal === '__preset_navigate__') return 'navigate';

  const norm = normalizeIntentText(rawGoal);
  if (!norm) return 'ambiguous';

  if (NAV_BEFORE_FORM_REGEX.test(norm)) return 'navigate';
  if (matchesExplicitFormIntent(rawGoal, norm)) return 'form_complete';

  // Separate conversational information-seeking goals BEFORE DOM nav/search keyword heuristics
  // so fillers like "about", "tao", "về", "thông tin" never hijack page navigation.
  const info = analyzeInformationSeekingGoal(rawGoal);
  const hasSearch = snapshot.actions.some(
    (a) => !a.disabled && (a.fieldRole === 'search' || a.category === 'search')
  );

  if (info.isInfoSeeking) {
    const searchInfo = inspectSearchEnginePage(snapshot);
    const hasFilterOptMatch = snapshot.actions.some(
      (a) =>
        !a.disabled &&
        (a.fieldRole === 'filter' || a.fieldRole === 'sort' || !a.formId) &&
        a.options &&
        findBestSelectOption(a, info.topicNorm) !== null
    );
    if (hasFilterOptMatch) return 'search_filter';
    if (hasSearch) return 'search_filter';

    const strongContentMatch = snapshot.actions.some((a) => {
      if (a.disabled || a.kind === 'input' || a.formId) return false;
      if (searchInfo.isSerp && isSerpChromeOrNonResultAction(a)) return false;
      if (a.category !== 'primary' && a.category !== 'content') return false;
      const hit = scoreLabelAgainstTokens(a.rawLabel, info.topicTokens, {
        rejectSingleFiller: true,
        category: a.category,
      });
      return Boolean(hit && hit.goalCoverage >= 0.75);
    });
    return strongContentMatch ? 'navigate' : 'ambiguous';
  }

  if (SEARCH_FILTER_REGEX.test(norm)) return 'search_filter';
  if (LOOSE_FORM_INTENT_REGEX.test(norm)) return 'form_complete';
  if (NAV_INTENT_REGEX.test(norm)) return 'navigate';

  const isExplicitNav = NAV_ACTION_VERBS_RE.test(norm);
  const searchInfo = inspectSearchEnginePage(snapshot);
  if (
    !isExplicitNav &&
    searchInfo.isSerp &&
    searchInfo.activeQuery &&
    areSearchQueriesEquivalent(rawGoal, searchInfo.activeQuery)
  ) {
    return 'search_filter';
  }
  const matchTokens = isExplicitNav
    ? extractExplicitNavMatchTokens(rawGoal)
    : extractGoalContentTokens(rawGoal, false);
  if (matchTokens.length === 0) return 'ambiguous';

  const hasFilterOptMatch = snapshot.actions.some(
    (a) =>
      !a.disabled &&
      (a.fieldRole === 'filter' || a.fieldRole === 'sort' || !a.formId) &&
      a.options &&
      findBestSelectOption(a, norm) !== null
  );
  if (hasFilterOptMatch) return 'search_filter';

  const hasFormOptMatch = snapshot.actions.some(
    (a) =>
      !a.disabled &&
      Boolean(a.formId) &&
      a.fieldRole !== 'filter' &&
      a.fieldRole !== 'sort' &&
      a.options &&
      (findBestSelectOption(a, norm)?.score ?? 0) >= 7
  );
  if (hasFormOptMatch) return 'form_complete';

  const formBucketSize = new Map<string, number>();
  for (const a of snapshot.actions) {
    if (!a.disabled && a.formId && a.fieldRole !== 'search' && (a.kind === 'input' || a.kind === 'select')) {
      formBucketSize.set(a.formId, (formBucketSize.get(a.formId) ?? 0) + 1);
    }
  }

  const nonFormMatches: DomActionDescriptor[] = [];
  const formMatchTokens = new Map<string, Set<string>>();

  for (const a of snapshot.actions) {
    if (a.disabled) continue;
    if (searchInfo.isSerp) {
      if (isSerpSuggestionAction(a) || a.serpRole === 'pagination') continue;
      if (!isExplicitNav && isSerpChromeOrNonResultAction(a)) continue;
    }
    const hit = scoreLabelAgainstTokens(a.rawLabel, matchTokens, {
      rejectSingleFiller: !isExplicitNav,
      category: a.category,
    });
    if (!hit) continue;

    if (a.formId && (a.kind === 'input' || a.kind === 'select')) {
      if (a.fieldRole === 'search') {
        return 'search_filter';
      }
      const set = formMatchTokens.get(a.formId) ?? new Set<string>();
      hit.matchedTokens.forEach((h) => set.add(h));
      formMatchTokens.set(a.formId, set);
    } else {
      nonFormMatches.push(a);
    }
  }

  if (nonFormMatches.length > 0) {
    const firstNonForm = nonFormMatches[0];
    if (firstNonForm.category === 'search' || firstNonForm.fieldRole === 'search') {
      return 'search_filter';
    }
    return 'navigate';
  }

  for (const [formId, matchedToks] of formMatchTokens.entries()) {
    const fieldCount = formBucketSize.get(formId) ?? 0;
    if (matchedToks.size >= 2 || (fieldCount <= 1 && !hasSearch)) {
      return 'form_complete';
    }
  }

  if (hasSearch && matchTokens.length <= 4) {
    return 'ambiguous';
  }

  return 'ambiguous';
}

function selectTargetFormBucket(
  formBuckets: Map<string, DomActionDescriptor[]>,
  allActions: DomActionDescriptor[],
  rawGoal: string,
  semanticHints?: {
    rankedNudgeIds?: string[];
    fillHintIds?: Set<string>;
    selectionHintIds?: Set<string>;
  }
): [string, DomActionDescriptor[]] | undefined {
  const entries = Array.from(formBuckets.entries());
  if (entries.length === 0) return undefined;
  if (entries.length === 1) return entries[0];

  const goalTokens = extractGoalContentTokens(rawGoal, true);
  const rankedOrder = new Map<string, number>();
  semanticHints?.rankedNudgeIds?.forEach((id, idx) => {
    if (!rankedOrder.has(id)) rankedOrder.set(id, idx);
  });

  let bestEntry: [string, DomActionDescriptor[]] | undefined;
  let bestScore = -1;

  for (const [formId, fields] of entries) {
    const formActions = allActions.filter((a) => !a.disabled && a.formId === formId);
    const formText = normalizeIntentText(
      [
        formId,
        ...formActions.flatMap((a) => [
          a.label,
          a.rawLabel,
          a.fieldRole ?? '',
          a.hint ?? '',
          ...(a.options?.map((o) => o.label) ?? []),
        ]),
      ].join(' ')
    );
    const formWords = buildNormalizedWordSet(formText);

    let score = fields.length * 0.1;

    for (const tok of goalTokens) {
      if (tokenMatchesWords(formWords, tok)) {
        score += 20;
      }
    }

    for (const a of formActions) {
      if (semanticHints?.fillHintIds?.has(a.nudgeId)) score += 60;
      if (semanticHints?.selectionHintIds?.has(a.nudgeId)) score += 60;
      const rankIdx = rankedOrder.get(a.nudgeId);
      if (rankIdx !== undefined) {
        score += Math.max(25, 100 - rankIdx * 15);
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestEntry = [formId, fields];
    }
  }

  return bestEntry;
}

export function compileDeterministicIntent(
  rawGoal: string,
  snapshot: DomSnapshot,
  uiLang: UiLanguage = 'en'
): IntentPlan {
  const isPreset = rawGoal.startsWith('__preset_');
  const norm = normalizeIntentText(rawGoal);
  const goalInfo = analyzeInformationSeekingGoal(rawGoal);
  const taskFamily = classifyGoalFamily(rawGoal, snapshot);
  const steps: IntentStep[] = [];
  const clarifications: IntentClarification[] = [];
  const warnings: string[] = [];
  const quickChips = buildQuickChips(snapshot);
  const resultPreviewIds: string[] = [];

  let confidence = 0.85;
  let summary = '';

  if (taskFamily === 'search_filter') {
    const searchInput = snapshot.actions.find(
      (a) => !a.disabled && (a.fieldRole === 'search' || a.category === 'search')
    );
    const filterSelects = snapshot.actions.filter(
      (a) => !a.disabled && a.kind === 'select' && (a.fieldRole === 'filter' || a.fieldRole === 'sort' || !a.formId)
    );
    const filterChecks = snapshot.actions.filter(
      (a) => !a.disabled && (a.kind === 'checkbox' || a.kind === 'radio') && !a.formId
    );
    const resetBtn = snapshot.actions.find(
      (a) => !a.disabled && a.kind === 'button' && /\b(dat lai|reset|clear filter|xoa bo loc)\b/.test(normalizeIntentText(a.rawLabel))
    );

    const query = extractSearchQueryFromGoal(rawGoal, snapshot);

    if (searchInput) {
      steps.push({
        id: 'step-search-input',
        type: 'fill_input',
        targetNudgeId: searchInput.nudgeId,
        expectedKind: 'input',
        expectedRawLabel: searchInput.rawLabel,
        label: searchInput.label,
        suggestedValue: query,
        valueSource: query ? 'goal_query' : 'user_input',
        autoApplySafe: false,
        status: query ? 'ready' : 'pending',
      });
    }

    for (const sel of filterSelects) {
      const matchedOpt = !isPreset ? findBestSelectOption(sel, norm) : null;
      steps.push({
        id: `step-opt-${sel.nudgeId}`,
        type: 'set_option',
        targetNudgeId: sel.nudgeId,
        expectedKind: 'select',
        expectedRawLabel: sel.rawLabel,
        label: sel.label,
        optionIndex: matchedOpt?.optionIndex,
        optionValue: matchedOpt?.optionValue,
        optionLabel: matchedOpt?.optionLabel,
        status: matchedOpt ? 'ready' : 'pending',
      });
    }

    const wantsInStock = /\b(con hang|in stock|available)\b/.test(norm);
    for (const chk of filterChecks) {
      const chkNorm = normalizeIntentText(chk.rawLabel);
      const explicitToggle = wantsInStock && /\b(con hang|stock)\b/.test(chkNorm);
      steps.push({
        id: `step-chk-${chk.nudgeId}`,
        type: 'set_option',
        targetNudgeId: chk.nudgeId,
        expectedKind: chk.kind === 'radio' ? 'radio' : 'checkbox',
        expectedRawLabel: chk.rawLabel,
        label: chk.label,
        desiredChecked: explicitToggle ? true : !chk.checked,
        status: explicitToggle ? 'ready' : 'pending',
      });
    }

    const submitBtn = findSafeSearchSubmitInSnapshot(searchInput, snapshot);
    if (submitBtn) {
      steps.push({
        id: 'step-search-submit',
        type: 'trigger_action',
        targetNudgeId: submitBtn.nudgeId,
        expectedKind: submitBtn.kind,
        expectedRawLabel: submitBtn.rawLabel,
        label: submitBtn.label,
        requiresConfirmation: submitBtn.isRisky,
        status: 'ready',
      });
    }

    if (resetBtn) {
      steps.push({
        id: 'step-filter-reset',
        type: 'trigger_action',
        targetNudgeId: resetBtn.nudgeId,
        expectedKind: resetBtn.kind,
        expectedRawLabel: resetBtn.rawLabel,
        label: resetBtn.label,
        requiresConfirmation: resetBtn.isRisky,
        status: 'pending',
      });
    }

    // Surface current main/primary result actions & query-matching links (for SERP & product pages)
    const searchInfo = inspectSearchEnginePage(snapshot);
    const serpOffQueryInfoGoal =
      searchInfo.isSerp &&
      goalInfo.isInfoSeeking &&
      Boolean(query) &&
      Boolean(searchInfo.activeQuery) &&
      !areSearchQueriesEquivalent(query, searchInfo.activeQuery);
    const rawQueryTokens = tokenize(query).filter((t) => !STOP_WORDS.has(t));
    const queryTokens = expandBilingualContextTokens(normalizeIntentText(query), rawQueryTokens);
    const nonResultRegex =
      /\b(gio hang|cart|theo doi don|track|sign in|dang nhap|log in|create account|tao tai khoan|privacy|chinh sach|terms|dieu khoan|cookie|about wikipedia|ve chung toi|main page|trang chu|trang chinh|random article|bai viet ngau nhien|view history|xem lich su|view source|xem ma nguon|create page|tao bai|donate|quyen gop|help|tro giup)\b/;
    const tokenMatchesLabel = (lblWords: Set<string>, lblNorm: string, t: string): boolean =>
      t.includes(' ')
        ? new RegExp(`(?:^|\\s)${t}(?:\\s|$)`).test(lblNorm)
        : tokenMatchesWords(lblWords, t);
    const isActiveSameQuerySerp =
      searchInfo.isSerp &&
      (!query || (Boolean(searchInfo.activeQuery) && areSearchQueriesEquivalent(query, searchInfo.activeQuery)));
    const matchingPrimary =
      searchInfo.isHomepage || serpOffQueryInfoGoal
        ? []
        : isActiveSameQuerySerp
          ? getOrganicSerpResults(snapshot).slice(0, 6)
          : snapshot.actions
            .filter((a) => {
              if (a.disabled || a.kind === 'input') return false;
              if (searchInfo.isSerp && isSerpChromeOrNonResultAction(a)) return false;
              const lblNorm = normalizeIntentText(a.label);
              const lblWords = buildNormalizedWordSet(lblNorm);
              if (a.category === 'primary' || a.category === 'content') {
                if (queryTokens.length === 0) return true;
                const hits = queryTokens.filter((t) => tokenMatchesLabel(lblWords, lblNorm, t));
                if (hits.length === 0) return false;
                if (rawQueryTokens.length >= 2 && hits.every((h) => !h.includes(' ') && h.length <= 2)) {
                  return false;
                }
                if (
                  searchInfo.isSerp &&
                  rawQueryTokens.length >= 2 &&
                  (!searchInfo.activeQuery || !areSearchQueriesEquivalent(query, searchInfo.activeQuery)) &&
                  hits.filter((h) => h.includes(' ') || rawQueryTokens.includes(h)).length < Math.min(rawQueryTokens.length, 2)
                ) {
                  return false;
                }
                return true;
              }
              if (queryTokens.length > 0 && (a.kind === 'link' || a.kind === 'button')) {
                if (nonResultRegex.test(lblNorm)) return false;
                const hits = queryTokens.filter((t) => tokenMatchesLabel(lblWords, lblNorm, t));
                if (hits.length === 0) return false;
                if (rawQueryTokens.length >= 2 && hits.every((h) => !h.includes(' ') && h.length <= 2)) {
                  return false;
                }
                if (
                  searchInfo.isSerp &&
                  rawQueryTokens.length >= 2 &&
                  (!searchInfo.activeQuery || !areSearchQueriesEquivalent(query, searchInfo.activeQuery)) &&
                  hits.filter((h) => h.includes(' ') || rawQueryTokens.includes(h)).length < Math.min(rawQueryTokens.length, 2)
                ) {
                  return false;
                }
                return true;
              }
              return false;
            })
            .sort((a, b) => {
              const aNorm = normalizeIntentText(a.label);
              const bNorm = normalizeIntentText(b.label);
              const aWords = buildNormalizedWordSet(aNorm);
              const bWords = buildNormalizedWordSet(bNorm);
              const aScore =
                queryTokens.filter((t) => tokenMatchesLabel(aWords, aNorm, t)).length * 5 +
                (a.category === 'primary' || a.category === 'content' ? 2 : 0) -
                (nonResultRegex.test(aNorm) ? 4 : 0);
              const bScore =
                queryTokens.filter((t) => tokenMatchesLabel(bWords, bNorm, t)).length * 5 +
                (b.category === 'primary' || b.category === 'content' ? 2 : 0) -
                (nonResultRegex.test(bNorm) ? 4 : 0);
              if (bScore !== aScore) return bScore - aScore;
              return (a.serpOrder ?? Number.MAX_SAFE_INTEGER) - (b.serpOrder ?? Number.MAX_SAFE_INTEGER);
            })
            .slice(0, 6);
    for (const m of matchingPrimary) {
      resultPreviewIds.push(m.nudgeId);
    }

    if (
      !isPreset &&
      /\b(loc|filter|sap xep|sort)\b/.test(norm) &&
      steps.every((s) => s.type !== 'set_option' || s.status !== 'ready') &&
      filterSelects.length > 0
    ) {
      // User asked to filter/sort without naming which option -> provide gesture clarification!
      const targetSel = filterSelects[0];
      clarifications.push({
        id: 'clarify-filter-option',
        prompt: tr(
          uiLang,
          `Choose an option for "${targetSel.label}":`,
          `Chọn mức cho "${targetSel.label}":`
        ),
        reason: 'ambiguous_option',
        choices: (targetSel.options ?? [])
          .filter((o) => !o.disabled)
          .slice(0, 5)
          .map((o) => ({
            id: `opt-${targetSel.nudgeId}-${o.index}`,
            label: o.label,
            targetNudgeId: targetSel.nudgeId,
            optionIndex: o.index,
            optionValue: o.value,
            optionLabel: o.label,
          })),
      });
      confidence = 0.68;
    } else if (!searchInput && filterSelects.length === 0) {
      warnings.push(
        tr(
          uiLang,
          'This page has no visible search input or filter controls.',
          'Trang này chưa có ô tìm kiếm hoặc bộ lọc hiển thị.'
        )
      );
      confidence = resultPreviewIds.length > 0 ? 0.5 : 0.25;
    } else if (!isPreset && isOffSiteSearchGoal(rawGoal, snapshot)) {
      warnings.push(
        tr(
          uiLang,
          'Goal looks like an off-site search — confirm or search on the Web.',
          'Mục tiêu mang tính tìm kiếm ngoài phạm vi trang này — nên xác nhận hoặc tìm trên Web.'
        )
      );
      confidence = 0.35;
    } else if (
      !isPreset &&
      query &&
      steps.every((s) => s.type !== 'set_option' || s.status !== 'ready') &&
      resultPreviewIds.length === 0 &&
      !hasPageContextMatchForGoal(rawGoal, snapshot)
    ) {
      warnings.push(
        tr(
          uiLang,
          'Page has a search box, but no direct match for this goal was found.',
          'Trang có ô tìm kiếm nhưng chưa có dấu hiệu liên quan trực tiếp đến mục tiêu.'
        )
      );
      clarifications.push({
        id: 'clarify-uncertain-search',
        prompt: tr(
          uiLang,
          `No direct catalog match for "${query}". Choose where to search:`,
          `Chưa thấy kết quả khớp trực tiếp cho "${query}". Hãy chọn nơi tìm:`
        ),
        reason: 'unsupported_on_page',
        choices: [
          ...(searchInput
            ? [
                {
                  id: 'search-current-page',
                  label: tr(uiLang, `🔍 Search "${query}" on this page`, `🔍 Tìm "${query}" trên trang này`),
                  hint: tr(uiLang, 'Enter keywords into this page search box', 'Điền từ khóa vào ô tìm kiếm của trang'),
                  resolvedGoal:
                    uiLang === 'vi' ? `tìm trên trang này ${query}` : `search on this page for ${query}`,
                },
              ]
            : []),
          {
            id: 'search-web-fallback',
            label: tr(uiLang, `🌐 Search "${query}" on Web`, `🌐 Tìm "${query}" trên Web`),
            hint: tr(uiLang, 'Open Web search with this goal preserved', 'Mở tìm kiếm Web và giữ nguyên mục tiêu'),
            resolvedGoal: uiLang === 'vi' ? `tìm trên mạng ${query}` : `web search for ${query}`,
          },
        ],
      });
      confidence = 0.42;
    } else if (
      !isPreset &&
      goalInfo.isInfoSeeking &&
      query &&
      resultPreviewIds.length === 0 &&
      steps.every((s) => s.type !== 'set_option' || s.status !== 'ready')
    ) {
      // Info-seeking goal where page context mentions topic weakly/in headings, but no direct result link exists:
      // keep confidence < 0.72 so Semantic AI evaluates before auto-executing search.
      confidence = 0.64;
    } else {
      confidence = isPreset || query || steps.some((s) => s.status === 'ready') ? 0.9 : 0.72;
    }

    summary = query
      ? tr(uiLang, `Search: "${query}"`, `Tìm: "${query}"`)
      : filterSelects.length > 0
        ? tr(uiLang, 'Search & Filter', 'Tìm kiếm & Lọc')
        : tr(uiLang, 'Search this page', 'Tìm kiếm trên trang');
  } else if (taskFamily === 'form_complete') {
    const formBuckets = new Map<string, DomActionDescriptor[]>();
    for (const a of snapshot.actions) {
      if (
        !a.disabled &&
        a.formId &&
        a.fieldRole !== 'search' &&
        (a.kind === 'input' || a.kind === 'select' || a.kind === 'checkbox' || a.kind === 'radio')
      ) {
        const list = formBuckets.get(a.formId) ?? [];
        list.push(a);
        formBuckets.set(a.formId, list);
      }
    }

    const chosenForm = selectTargetFormBucket(formBuckets, snapshot.actions, rawGoal);

    if (!chosenForm) {
      warnings.push(
        tr(
          uiLang,
          'No usable form was found on this page.',
          'Không tìm thấy biểu mẫu khả dụng trên trang này.'
        )
      );
      confidence = 0.35;
      summary = tr(uiLang, 'No form found', 'Không thấy biểu mẫu');
    } else {
      const [formId, fields] = chosenForm;
      for (const f of fields) {
        if (f.kind === 'input') {
          steps.push({
            id: `step-form-${f.nudgeId}`,
            type: 'fill_input',
            targetNudgeId: f.nudgeId,
            expectedKind: 'input',
            expectedRawLabel: f.rawLabel,
            label: f.label,
            suggestedValue: '',
            valueSource:
              f.fieldRole === 'fullName' ||
              f.fieldRole === 'phone' ||
              f.fieldRole === 'email' ||
              f.fieldRole === 'address'
                ? 'profile_slot'
                : 'user_input',
            autoApplySafe: false,
            status: f.filled ? 'applied' : 'pending',
          });
        } else if (f.kind === 'select' || f.kind === 'checkbox' || f.kind === 'radio') {
          const matchedOpt = !isPreset && f.kind === 'select' ? findBestSelectOption(f, norm) : null;
          steps.push({
            id: `step-form-${f.nudgeId}`,
            type: 'set_option',
            targetNudgeId: f.nudgeId,
            expectedKind: f.kind,
            expectedRawLabel: f.rawLabel,
            label: f.label,
            optionIndex: matchedOpt?.optionIndex,
            optionValue: matchedOpt?.optionValue,
            optionLabel: matchedOpt?.optionLabel,
            desiredChecked: f.kind === 'checkbox' ? !f.checked : undefined,
            status: matchedOpt ? 'ready' : 'pending',
          });
        }
      }

      const formButtons = snapshot.actions.filter(
        (a) => !a.disabled && a.formId === formId && a.kind === 'button'
      );
      const nonDestructiveButtons = formButtons.filter(
        (a) => !/\b(xoa|clear|reset|delete|remove|huy|cancel)\b/.test(normalizeIntentText(a.rawLabel))
      );
      const submitBtn =
        nonDestructiveButtons.find((a) =>
          /\b(dat hang|thanh toan|submit|gui|hoan tat|xac nhan|continue|next|save|luu)\b/.test(
            normalizeIntentText(a.rawLabel)
          )
        ) ?? nonDestructiveButtons[0];

      steps.push({
        id: `step-review-${formId}`,
        type: 'review_form',
        formId,
        label: tr(
          uiLang,
          'Review form details before submitting',
          'Kiểm tra lại thông tin trước khi gửi'
        ),
        fieldNudgeIds: fields.map((f) => f.nudgeId),
        submitNudgeId: submitBtn?.nudgeId,
        status: 'ready',
      });

      if (submitBtn) {
        steps.push({
          id: `step-submit-${submitBtn.nudgeId}`,
          type: 'trigger_action',
          targetNudgeId: submitBtn.nudgeId,
          expectedKind: submitBtn.kind,
          expectedRawLabel: submitBtn.rawLabel,
          label: submitBtn.label,
          requiresConfirmation: true, // Always confirm form submission!
          status: 'blocked_for_confirm',
        });
      }

      confidence = 0.88;
      summary = tr(uiLang, `Form (${fields.length} fields)`, `Biểu mẫu (${fields.length} trường)`);
    }
  } else if (taskFamily === 'navigate') {
    const isExplicitNav =
      NAV_INTENT_REGEX.test(norm) || NAV_ACTION_VERBS_RE.test(norm) || NAV_BEFORE_FORM_REGEX.test(norm);
    const tokens = isPreset
      ? []
      : goalInfo.isInfoSeeking
        ? goalInfo.topicTokens
        : isExplicitNav
          ? extractExplicitNavMatchTokens(rawGoal)
          : extractGoalContentTokens(rawGoal, false);

    const navSearchInfo = inspectSearchEnginePage(snapshot);
    const scored = (
      isPreset
        ? snapshot.actions
            .filter((a) => {
              if (a.disabled || a.kind === 'input') return false;
              if (navSearchInfo.isSerp && isSerpChromeOrNonResultAction(a)) return false;
              return true;
            })
            .map((a) => ({
              action: a,
              score: a.category === 'primary' ? 2 : a.category === 'content' ? 1 : 0,
              goalCoverage: 1,
            }))
            .filter((x) => x.score >= 1)
        : snapshot.actions
            .filter((a) => {
              if (a.disabled || a.kind === 'input') return false;
              if (navSearchInfo.isSerp && isSerpSuggestionAction(a)) return false;
              return true;
            })
            .map((a) => {
              const hit = scoreLabelAgainstTokens(a.label, tokens, {
                rejectSingleFiller: !isExplicitNav || goalInfo.isInfoSeeking,
                category: a.category,
              });
              if (!hit) return null;
              return { action: a, score: hit.score, goalCoverage: hit.goalCoverage };
            })
            .filter((x): x is { action: DomActionDescriptor; score: number; goalCoverage: number } => Boolean(x))
    )
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);

    for (const { action } of scored) {
      resultPreviewIds.push(action.nudgeId);
      steps.push({
        id: `step-nav-${action.nudgeId}`,
        type: 'trigger_action',
        targetNudgeId: action.nudgeId,
        expectedKind: action.kind,
        expectedRawLabel: action.rawLabel,
        label: action.label,
        requiresConfirmation: action.isRisky,
        status: 'ready',
      });
    }

    if (scored.length === 0) {
      confidence = 0.35;
      warnings.push(
        tr(
          uiLang,
          'No matching page navigation control found for this goal.',
          'Không tìm thấy mục điều hướng phù hợp trên trang cho mục tiêu này.'
        )
      );
    } else if (!isPreset && scored.length > 1 && scored[0].score === scored[1].score) {
      clarifications.push({
        id: 'clarify-nav-target',
        prompt: tr(
          uiLang,
          'Multiple matches found — choose the item to open:',
          'Có nhiều mục phù hợp — chọn mục bạn muốn mở:'
        ),
        reason: 'ambiguous_target',
        choices: scored.slice(0, 4).map(({ action }) => ({
          id: `nav-${action.nudgeId}`,
          label: action.label,
          targetNudgeId: action.nudgeId,
        })),
      });
      confidence = 0.6;
    } else if (!isPreset && scored[0].goalCoverage < 0.75) {
      confidence = 0.62;
    } else {
      confidence = 0.85;
    }

    summary = isPreset
      ? tr(uiLang, 'Key page actions', 'Mục chính trên trang')
      : tr(uiLang, `Go to: "${rawGoal.slice(0, 24)}"`, `Đi tới: "${rawGoal.slice(0, 24)}"`);
  } else {
    // Ambiguous / Unknown intent -> reject blind execution and offer gesture-selectable presets
    confidence = 0.22;
    summary = tr(uiLang, 'Goal needs clarification', 'Cần làm rõ mục tiêu');
    warnings.push(
      tr(
        uiLang,
        'Goal is unclear — choose an option below with gestures.',
        'Chưa rõ mục tiêu cụ thể — hãy chọn một hướng bên dưới bằng cử chỉ.'
      )
    );
    const presets = buildGoalPresets(snapshot, uiLang);
    clarifications.push({
      id: 'clarify-unknown-goal',
      prompt: rawGoal.trim()
        ? tr(
            uiLang,
            `No confident match for "${rawGoal.slice(0, 28)}". What would you like to do?`,
            `Chưa khớp chắc chắn với "${rawGoal.slice(0, 28)}". Bạn muốn làm gì?`
          )
        : tr(
            uiLang,
            'Choose what you want to do on this page:',
            'Chọn mục tiêu bạn muốn thực hiện trên trang:'
          ),
      reason: 'unknown_goal',
      choices: presets.map((p) => ({
        id: p.id,
        label: `${p.icon} ${p.label}`,
        hint: p.hint,
        resolvedGoal: p.goalText,
      })),
    });
  }

  const rawPlan: IntentPlan = {
    id: `plan-${Date.now()}`,
    snapshotId: snapshot.snapshotId,
    tabScopeId: snapshot.tabScopeId,
    documentUrl: snapshot.url,
    rawGoal,
    taskFamily,
    source: isPreset ? 'preset' : 'deterministic',
    confidence,
    summary,
    steps,
    clarifications,
    quickChips,
    resultPreviewIds,
    warnings,
    rejectedStepReasons: [],
  };

  return validateIntentPlan(rawPlan, snapshot, uiLang);
}

const VALID_TASK_FAMILIES = new Set<TaskFamily>([
  'search_filter',
  'form_complete',
  'navigate',
  'ambiguous',
]);
const VALID_PLAN_SOURCES = new Set<IntentPlan['source']>([
  'preset',
  'deterministic',
  'llm_mock',
  'llm_adapter',
]);
const VALID_VALUE_SOURCES = new Set([
  'goal_query',
  'profile_slot',
  'preset_chip',
  'user_input',
]);
const VALID_TRIGGER_KINDS = new Set([
  'button',
  'link',
  'tab',
  'checkbox',
  'radio',
  'back',
  'system',
  'page',
]);

export function validateIntentPlan(
  plan: IntentPlan,
  snapshot: DomSnapshot,
  uiLang: UiLanguage = 'en'
): IntentPlan {
  if (!plan || typeof plan !== 'object') {
    return {
      id: `plan-invalid-${Date.now()}`,
      snapshotId: snapshot.snapshotId,
      tabScopeId: snapshot.tabScopeId,
      documentUrl: snapshot.url,
      rawGoal: '',
      taskFamily: 'ambiguous',
      source: 'deterministic',
      confidence: 0,
      summary: tr(uiLang, 'Invalid plan', 'Kế hoạch không hợp lệ'),
      steps: [],
      clarifications: [],
      quickChips: [],
      resultPreviewIds: [],
      warnings: [
        tr(
          uiLang,
          'Plan was malformed and rejected.',
          'Kế hoạch không đúng định dạng và đã bị từ chối.'
        ),
      ],
      rejectedStepReasons: [
        tr(
          uiLang,
          'Invalid plan schema (null/non-object).',
          'Schema kế hoạch không hợp lệ (null/non-object).'
        ),
      ],
    };
  }

  const rejectedStepReasons: string[] = Array.isArray(plan.rejectedStepReasons)
    ? plan.rejectedStepReasons.filter((r): r is string => typeof r === 'string')
    : [];
  const warnings = Array.isArray(plan.warnings)
    ? plan.warnings.filter((w): w is string => typeof w === 'string')
    : [];

  if (!VALID_TASK_FAMILIES.has(plan.taskFamily) || !VALID_PLAN_SOURCES.has(plan.source)) {
    rejectedStepReasons.push(
      tr(
        uiLang,
        'Plan has invalid taskFamily or source.',
        'Kế hoạch có taskFamily hoặc source không hợp lệ.'
      )
    );
    return {
      ...plan,
      taskFamily: VALID_TASK_FAMILIES.has(plan.taskFamily) ? plan.taskFamily : 'ambiguous',
      source: VALID_PLAN_SOURCES.has(plan.source) ? plan.source : 'deterministic',
      confidence: 0,
      steps: [],
      clarifications: [],
      quickChips: Array.isArray(plan.quickChips) ? plan.quickChips : [],
      resultPreviewIds: [],
      warnings: [
        ...warnings,
        tr(
          uiLang,
          'Plan failed schema validation and was rejected.',
          'Kế hoạch sai schema nên đã bị từ chối.'
        ),
      ],
      rejectedStepReasons,
    };
  }

  // Enforce tab + snapshot + document scoping
  if (
    typeof plan.snapshotId !== 'string' ||
    typeof plan.tabScopeId !== 'string' ||
    typeof plan.documentUrl !== 'string' ||
    plan.snapshotId !== snapshot.snapshotId ||
    plan.tabScopeId !== snapshot.tabScopeId ||
    plan.documentUrl !== snapshot.url
  ) {
    rejectedStepReasons.push(
      tr(
        uiLang,
        'Plan belongs to a different tabScopeId, snapshot, or page and was discarded.',
        'Kế hoạch thuộc tabScopeId, snapshot hoặc trang khác nên đã bị hủy.'
      )
    );
    return {
      ...plan,
      confidence: 0,
      steps: [],
      clarifications: [],
      quickChips: Array.isArray(plan.quickChips) ? plan.quickChips : [],
      resultPreviewIds: [],
      warnings: [
        ...warnings,
        tr(
          uiLang,
          'Tab or page context changed — re-planning from the latest DOM.',
          'Ngữ cảnh tab hoặc trang đã thay đổi — cần lập lại kế hoạch theo DOM mới.'
        ),
      ],
      rejectedStepReasons,
    };
  }

  const rawSteps = Array.isArray(plan.steps) ? plan.steps : [];
  if (!Array.isArray(plan.steps)) {
    rejectedStepReasons.push(
      tr(uiLang, 'steps field is not a valid array.', 'Trường steps không phải mảng hợp lệ.')
    );
  }

  const actionById = new Map(snapshot.actions.map((a) => [a.nudgeId, a]));
  const validSteps: IntentStep[] = [];

  for (const step of rawSteps) {
    if (!step || typeof step !== 'object' || typeof step.id !== 'string' || typeof step.type !== 'string') {
      rejectedStepReasons.push(
        tr(uiLang, 'Dropped malformed step schema.', 'Loại bỏ step sai cấu trúc schema.')
      );
      continue;
    }

    if (step.type === 'review_form') {
      if (typeof step.formId !== 'string' || !step.formId.trim() || !Array.isArray(step.fieldNudgeIds)) {
        rejectedStepReasons.push(
          tr(
            uiLang,
            'Dropped review_form missing valid formId or fieldNudgeIds.',
            'Loại bỏ review_form thiếu formId hoặc fieldNudgeIds hợp lệ.'
          )
        );
        continue;
      }
      const validFields: string[] = [];
      for (const fieldId of step.fieldNudgeIds) {
        if (typeof fieldId !== 'string') continue;
        const fieldAction = actionById.get(fieldId);
        if (!fieldAction || fieldAction.disabled) continue;
        if (fieldAction.formId !== step.formId) {
          rejectedStepReasons.push(
            tr(
              uiLang,
              `Removed "${fieldAction.label}" from review_form (${step.formId}) because it belongs to another form.`,
              `Loại bỏ trường "${fieldAction.label}" khỏi review_form (${step.formId}) do không thuộc form này.`
            )
          );
          continue;
        }
        validFields.push(fieldId);
      }
      if (validFields.length === 0) {
        rejectedStepReasons.push(
          tr(
            uiLang,
            `Dropped review_form (${step.formId}): no valid form fields remain.`,
            `Loại bỏ review_form (${step.formId}): không còn trường hợp lệ thuộc form.`
          )
        );
        continue;
      }
      let validSubmit: string | undefined;
      if (step.submitNudgeId !== undefined) {
        if (typeof step.submitNudgeId === 'string') {
          const submitAction = actionById.get(step.submitNudgeId);
          if (
            submitAction &&
            !submitAction.disabled &&
            submitAction.kind === 'button' &&
            submitAction.formId === step.formId
          ) {
            validSubmit = step.submitNudgeId;
          } else {
            rejectedStepReasons.push(
              tr(
                uiLang,
                `Removed submitNudgeId "${step.submitNudgeId}" from review_form (${step.formId}): not a valid button in this form.`,
                `Loại bỏ submitNudgeId "${step.submitNudgeId}" khỏi review_form (${step.formId}) do không thuộc form hoặc không phải nút hợp lệ.`
              )
            );
          }
        }
      }
      validSteps.push({
        ...step,
        label:
          typeof step.label === 'string' ? step.label : tr(uiLang, 'Review form', 'Kiểm tra biểu mẫu'),
        fieldNudgeIds: validFields,
        submitNudgeId: validSubmit,
        status: step.status === 'pending' || step.status === 'ready' ? step.status : 'ready',
      });
      continue;
    }

    if (typeof step.targetNudgeId !== 'string' || !step.targetNudgeId) {
      rejectedStepReasons.push(
        tr(uiLang, 'Rejected step missing targetNudgeId.', 'Từ chối step thiếu targetNudgeId hợp lệ.')
      );
      continue;
    }

    const target = actionById.get(step.targetNudgeId);
    if (!target) {
      rejectedStepReasons.push(
        tr(
          uiLang,
          `Rejected target not found in DOM snapshot: ${step.targetNudgeId}`,
          `Từ chối mục tiêu không tồn tại trong DOM snapshot: ${step.targetNudgeId}`
        )
      );
      continue;
    }
    if (target.disabled) {
      rejectedStepReasons.push(
        tr(
          uiLang,
          `Skipped disabled element: ${target.label}`,
          `Bỏ qua phần tử đang bị vô hiệu hóa: ${target.label}`
        )
      );
      continue;
    }

    if (step.type === 'fill_input') {
      if (target.kind !== 'input' || step.expectedKind !== 'input') {
        rejectedStepReasons.push(
          tr(
            uiLang,
            `Rejected fill_input on "${target.label}" (invalid kind ${target.kind}).`,
            `Từ chối fill_input trên "${target.label}" (loại ${target.kind} không hợp lệ).`
          )
        );
        continue;
      }
      if (typeof step.suggestedValue !== 'string') {
        rejectedStepReasons.push(
          tr(
            uiLang,
            `Rejected fill_input on "${target.label}": suggestedValue is not a string.`,
            `Từ chối fill_input trên "${target.label}" do suggestedValue không phải chuỗi.`
          )
        );
        continue;
      }
      const valueSource = VALID_VALUE_SOURCES.has(step.valueSource) ? step.valueSource : 'user_input';
      const sanitizedValue = step.suggestedValue.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 240);
      const validStatus =
        step.status === 'pending' || step.status === 'ready' || step.status === 'applied' || step.status === 'skipped'
          ? step.status
          : 'pending';
      validSteps.push({
        ...step,
        expectedKind: 'input',
        expectedRawLabel: target.rawLabel,
        suggestedValue: sanitizedValue,
        valueSource,
        autoApplySafe: Boolean(step.autoApplySafe),
        status: validStatus,
      });
      continue;
    }

    if (step.type === 'set_option') {
      if (target.kind !== 'select' && target.kind !== 'checkbox' && target.kind !== 'radio') {
        rejectedStepReasons.push(
          tr(
            uiLang,
            `Rejected set_option on "${target.label}" (invalid kind ${target.kind}).`,
            `Từ chối set_option trên "${target.label}" (loại ${target.kind} không hợp lệ).`
          )
        );
        continue;
      }
      if (step.expectedKind !== target.kind) {
        rejectedStepReasons.push(
          tr(
            uiLang,
            `Rejected set_option on "${target.label}" due to expectedKind mismatch (${String(step.expectedKind)} ≠ ${target.kind}).`,
            `Từ chối set_option trên "${target.label}" do lệch expectedKind (${String(step.expectedKind)} ≠ ${target.kind}).`
          )
        );
        continue;
      }
      if (target.kind === 'select') {
        if (step.optionIndex !== undefined) {
          if (!Number.isInteger(step.optionIndex) || step.optionIndex < 0) {
            rejectedStepReasons.push(
              tr(
                uiLang,
                `Rejected invalid optionIndex on "${target.label}".`,
                `Từ chối optionIndex không hợp lệ trên "${target.label}".`
              )
            );
            continue;
          }
          const opt = target.options?.[step.optionIndex];
          if (!opt || opt.disabled) {
            rejectedStepReasons.push(
              tr(
                uiLang,
                `Rejected invalid optionIndex=${step.optionIndex} on "${target.label}".`,
                `Từ chối optionIndex=${step.optionIndex} không hợp lệ trên "${target.label}".`
              )
            );
            continue;
          }
          if (
            step.optionLabel &&
            normalizeIntentText(opt.label) !== normalizeIntentText(step.optionLabel)
          ) {
            rejectedStepReasons.push(
              tr(
                uiLang,
                `Rejected optionIndex=${step.optionIndex} on "${target.label}" due to label mismatch ("${opt.label}" ≠ "${step.optionLabel}").`,
                `Từ chối optionIndex=${step.optionIndex} trên "${target.label}" do lệch nhãn ("${opt.label}" ≠ "${step.optionLabel}").`
              )
            );
            continue;
          }
          if (step.optionValue !== undefined && opt.value !== step.optionValue) {
            rejectedStepReasons.push(
              tr(
                uiLang,
                `Rejected optionIndex=${step.optionIndex} on "${target.label}" due to value mismatch.`,
                `Từ chối optionIndex=${step.optionIndex} trên "${target.label}" do lệch value.`
              )
            );
            continue;
          }
        } else if (step.optionLabel !== undefined || step.optionValue !== undefined) {
          const matchedOpt = (target.options ?? []).find(
            (o) =>
              !o.disabled &&
              (step.optionValue === undefined || o.value === step.optionValue) &&
              (step.optionLabel === undefined ||
                normalizeIntentText(o.label) === normalizeIntentText(step.optionLabel))
          );
          if (!matchedOpt) {
            rejectedStepReasons.push(
              tr(
                uiLang,
                `Rejected nonexistent option on "${target.label}".`,
                `Từ chối lựa chọn không tồn tại trên "${target.label}".`
              )
            );
            continue;
          }
        }
      } else if (step.desiredChecked !== undefined && typeof step.desiredChecked !== 'boolean') {
        rejectedStepReasons.push(
          tr(
            uiLang,
            `Rejected set_option on "${target.label}": desiredChecked is not boolean.`,
            `Từ chối set_option trên "${target.label}" do desiredChecked không phải boolean.`
          )
        );
        continue;
      }
      const validStatus =
        step.status === 'pending' || step.status === 'ready' || step.status === 'applied' || step.status === 'skipped'
          ? step.status
          : 'pending';
      validSteps.push({
        ...step,
        expectedKind: target.kind,
        expectedRawLabel: target.rawLabel,
        status: validStatus,
      });
      continue;
    }

    if (step.type === 'trigger_action') {
      if (!VALID_TRIGGER_KINDS.has(target.kind) || (step.expectedKind && step.expectedKind !== target.kind)) {
        rejectedStepReasons.push(
          tr(
            uiLang,
            `Rejected trigger_action on "${target.label}" (kind mismatch: ${target.kind}).`,
            `Từ chối trigger_action trên "${target.label}" (loại ${target.kind} không khớp).`
          )
        );
        continue;
      }
      // Never allow AI or plan to bypass confirmation on risky/consequential actions
      const mustConfirm = target.isRisky || Boolean(step.requiresConfirmation);
      const validStatus =
        mustConfirm
          ? 'blocked_for_confirm'
          : step.status === 'pending' ||
              step.status === 'ready' ||
              step.status === 'applied' ||
              step.status === 'blocked_for_confirm'
            ? step.status
            : 'ready';
      validSteps.push({
        ...step,
        expectedKind: target.kind,
        expectedRawLabel: target.rawLabel,
        requiresConfirmation: mustConfirm,
        status: validStatus,
      });
      continue;
    }

    rejectedStepReasons.push(
      tr(
        uiLang,
        `Rejected unsupported step type: ${String((step as { type?: unknown }).type)}`,
        `Từ chối loại step không hỗ trợ: ${String((step as { type?: unknown }).type)}`
      )
    );
  }

  const rawClarifications = Array.isArray(plan.clarifications) ? plan.clarifications : [];
  const validClarifications: IntentClarification[] = rawClarifications
    .filter((c): c is IntentClarification => Boolean(c && typeof c === 'object' && Array.isArray(c.choices)))
    .map((c) => ({
      ...c,
      choices: c.choices.filter((ch) => {
        if (!ch || typeof ch !== 'object' || typeof ch.id !== 'string' || typeof ch.label !== 'string') {
          return false;
        }
        if (ch.resolvedGoal) return typeof ch.resolvedGoal === 'string';
        if (ch.confirmAction === 'cancel' || ch.confirmAction === 'repeat' || ch.confirmAction === 'correct') {
          return true;
        }
        if (!ch.targetNudgeId) return false;
        const target = actionById.get(ch.targetNudgeId);
        if (!target || target.disabled) return false;
        if (ch.optionIndex !== undefined && target.kind === 'select') {
          if (!Number.isInteger(ch.optionIndex) || ch.optionIndex < 0) return false;
          const opt = target.options?.[ch.optionIndex];
          if (!opt || opt.disabled) return false;
          if (ch.optionLabel && normalizeIntentText(opt.label) !== normalizeIntentText(ch.optionLabel)) {
            return false;
          }
        }
        return true;
      }),
    }))
    .filter((c) => c.choices.length > 0);

  const rawPreviews = Array.isArray(plan.resultPreviewIds) ? plan.resultPreviewIds : [];
  const validPreviewIds = rawPreviews.filter((id): id is string => {
    if (typeof id !== 'string') return false;
    const t = actionById.get(id);
    return Boolean(t && !t.disabled);
  });

  const safeConfidence =
    typeof plan.confidence === 'number' && Number.isFinite(plan.confidence)
      ? Math.max(0, Math.min(1, plan.confidence))
      : 0;

  let validRankedReasons: Record<string, string> | undefined;
  if (plan.rankedReasons && typeof plan.rankedReasons === 'object') {
    const entries: Array<[string, string]> = [];
    for (const [id, reason] of Object.entries(plan.rankedReasons)) {
      const target = actionById.get(id);
      if (!target || target.disabled || typeof reason !== 'string' || !reason.trim()) continue;
      entries.push([id, reason.slice(0, 72)]);
    }
    if (entries.length > 0) {
      validRankedReasons = Object.fromEntries(entries);
    }
  }

  return {
    ...plan,
    confidence: safeConfidence,
    steps: validSteps,
    clarifications: validClarifications,
    quickChips: Array.isArray(plan.quickChips)
      ? plan.quickChips.filter((q): q is string => typeof q === 'string').slice(0, 8)
      : [],
    resultPreviewIds: validPreviewIds,
    warnings,
    rejectedStepReasons,
    rankedReasons: validRankedReasons,
  };
}

function matchSortPreferenceOption(
  action: DomActionDescriptor,
  sortPreference: NonNullable<LlmSemanticResolution['semantic']>['constraints']['sortPreference']
): { optionIndex: number; optionValue: string; optionLabel: string } | null {
  if (sortPreference === 'none' || !action.options) return null;
  for (const opt of action.options) {
    if (opt.disabled) continue;
    const lbl = normalizeIntentText(opt.label);
    const val = normalizeIntentText(opt.value);
    if (
      sortPreference === 'price_asc' &&
      (/\b(tang dan|thap den cao|low to high|lowest|cheapest|asc)\b/.test(lbl) || val.includes('asc'))
    ) {
      return { optionIndex: opt.index, optionValue: opt.value, optionLabel: opt.label };
    }
    if (
      sortPreference === 'price_desc' &&
      (/\b(giam dan|cao den thap|high to low|highest|expensive|desc)\b/.test(lbl) || val.includes('desc'))
    ) {
      return { optionIndex: opt.index, optionValue: opt.value, optionLabel: opt.label };
    }
    if (
      sortPreference === 'rating_desc' &&
      (/\b(danh gia|rating|top rated|best rated|highest rated|sao|pho bien|popular|ban chay)\b/.test(lbl) ||
        /rating|popular/.test(val))
    ) {
      return { optionIndex: opt.index, optionValue: opt.value, optionLabel: opt.label };
    }
    if (
      sortPreference === 'newest' &&
      (/\b(moi nhat|newest|latest|recent)\b/.test(lbl) || /newest|latest/.test(val))
    ) {
      return { optionIndex: opt.index, optionValue: opt.value, optionLabel: opt.label };
    }
  }
  return null;
}

export function scrubSemanticSearchQuery(rawQuery: string): string {
  if (!rawQuery) return '';
  return rawQuery
    .trim()
    .replace(
      /\b(?:under|below|less\s+than|cheaper\s+than|max(?:imum)?|up\s+to|within|budget(?:\s+of)?|around|over|above|at\s+least|dưới|duoi|trên|tren|khoảng|khoang|tầm|tam)\s*(?:[$€£¥₫]?\s*\d+(?:[.,]\d+)?\s*(?:k|m|b|tr|triệu|trieu|nghìn|nghin|ngàn|ngan|dollars?|bucks?|usd|vnd|đ|d)?|[$€£¥₫]\s*\d+(?:[.,]\d+)?|(?:one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)(?:\s+(?:hundred|thousand|dollars?|bucks?|usd))*)\b/gi,
      ' '
    )
    .replace(/[$€£¥₫]\s*\d+(?:[.,]\d+)?(?:\s*(?:k|m|usd|vnd))?\b/gi, ' ')
    .replace(
      /\b\d+(?:[.,]\d+)?\s*(?:tr|triệu|trieu|nghìn|nghin|ngàn|ngan|dollars?|bucks?|usd|vnd)\b/gi,
      ' '
    )
    .replace(
      /\b(?:only\s+)?(?:in[\s-]*(?:stock|stalk)|available\s+(?:now|only)|ready\s+to\s+ship|chỉ\s+(?:hiện\s+)?còn\s+hàng|chi\s+(?:hien\s+)?con\s+hang|còn\s+hàng|con\s+hang)\b/gi,
      ' '
    )
    .replace(
      /\b(?:with\s+)?(?:free\s+shipping|same[- ]day\s+(?:express|delivery)|express\s+shipping|store\s+pick\s*up)\b/gi,
      ' '
    )
    .replace(
      /\b(?:sorted?\s+(?:by|buy|bye|from)\s+|order\s+by\s+|sắp\s+xếp\s+(?:theo\s+)?|sap\s+xep\s+(?:theo\s+)?)?(?:highest\s+rating|highest\s+rated|top\s+rated|best\s+rated|best\s+reviewed|most\s+popular|newest\s+first|cheapest(?:\s+first)?|most\s+affordable|lowest\s+price|highest\s+price|price\s+low(?:est)?\s+(?:to|two|2)\s+high(?:est)?|price\s+high(?:est)?\s+(?:to|two|2)\s+low(?:est)?|low(?:est)?\s+(?:to|two|2)\s+high(?:est)?|high(?:est)?\s+(?:to|two|2)\s+low(?:est)?|giá\s+rẻ\s+trước|gia\s+re\s+truoc|giá\s+rẻ\s+nhất|gia\s+re\s+nhat|giá\s+tăng\s+dần|gia\s+tang\s+dan|giá\s+giảm\s+dần|gia\s+giam\s+dan|thấp\s+đến\s+cao|thap\s+den\s+cao|cao\s+đến\s+thấp|cao\s+den\s+thap|đánh\s+giá\s+cao(?:\s+nhất)?|danh\s+gia\s+cao(?:\s+nhat)?)\b/gi,
      ' '
    )
    .replace(/\b(?:sorted?\s+(?:by|buy|bye)|order\s+by)\b/gi, ' ')
    .replace(/^[\s,;:\-–—]+|[\s,;:\-–—]+$/g, '')
    .replace(/\b(?:and|or|with|that\s+are|for\s+me|please|pls|giúp\s+mình|giup\s+minh|nhé|nhe)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Compiles validated local IntentPlan from an untrusted backend LlmSemanticResolution.
 * Every targetNudgeId, expectedRawLabel, select optionValue/optionLabel, form boundary,
 * and risky confirmation flag is bound strictly from the authoritative local DomSnapshot.
 */
export function compileSemanticIntentPlan(
  rawGoal: string,
  snapshot: DomSnapshot,
  resolution: LlmSemanticResolution,
  uiLang: UiLanguage = 'en'
): IntentPlan {
  const deterministic = compileDeterministicIntent(rawGoal, snapshot, uiLang);
  const actionById = new Map(snapshot.actions.map((a) => [a.nudgeId, a]));

  const rankedReasons: Record<string, string> = {};
  const rankedActionIds: string[] = [];
  for (const r of resolution.rankedActions ?? []) {
    const act = actionById.get(r.nudgeId);
    if (!act || act.disabled) continue;
    rankedReasons[r.nudgeId] = r.reason;
    if (act.kind !== 'input' && !rankedActionIds.includes(r.nudgeId)) {
      rankedActionIds.push(r.nudgeId);
    }
  }

  if (resolution.routeHint === 'browser_intent') {
    const rawPlan: IntentPlan = {
      id: `sem-browser-${Date.now()}`,
      snapshotId: snapshot.snapshotId,
      tabScopeId: snapshot.tabScopeId,
      documentUrl: snapshot.url,
      rawGoal,
      taskFamily: 'ambiguous',
      source: 'llm_adapter',
      confidence: 0.25,
      summary: tr(
        uiLang,
        'Browser / off-page goal',
        'Mục tiêu thuộc trình duyệt / ngoài trang hiện tại'
      ),
      steps: [],
      clarifications: [],
      quickChips: deterministic.quickChips,
      resultPreviewIds: rankedActionIds.slice(0, 4),
      warnings: [
        tr(
          uiLang,
          'This goal fits web search or browser navigation rather than a DOM action on this page.',
          'Mục tiêu phù hợp tìm kiếm Web hoặc điều hướng trình duyệt thay vì thao tác DOM tại trang này.'
        ),
      ],
      rejectedStepReasons: [],
      rankedReasons,
      semanticConstraints: resolution.semantic?.constraints,
    };
    return validateIntentPlan(rawPlan, snapshot, uiLang);
  }

  const sem = resolution.semantic;
  if (!sem) {
    if (rankedActionIds.length > 0) {
      return validateIntentPlan(
        {
          ...deterministic,
          resultPreviewIds: Array.from(new Set([...rankedActionIds, ...deterministic.resultPreviewIds])).slice(0, 6),
          rankedReasons,
        },
        snapshot,
        uiLang
      );
    }
    return deterministic;
  }

  const effectiveTaskFamily: TaskFamily =
    resolution.routeHint === 'ambiguous_or_unsupported' ? 'ambiguous' : sem.taskFamily;

  const norm = normalizeIntentText(rawGoal);
  const steps: IntentStep[] = [];
  const clarifications: IntentClarification[] = [];
  const warnings: string[] = [];
  const quickChips = [...deterministic.quickChips];
  const resultPreviewIds: string[] = [];

  const selectionByNudgeId = new Map(sem.optionSelections.map((s) => [s.targetNudgeId, s]));
  const fillHintByNudgeId = new Map(sem.fillHints.map((f) => [f.targetNudgeId, f]));

  if (effectiveTaskFamily === 'search_filter') {
    const searchInput = snapshot.actions.find(
      (a) => !a.disabled && (a.fieldRole === 'search' || a.category === 'search')
    );
    const filterSelects = snapshot.actions.filter(
      (a) => !a.disabled && a.kind === 'select' && (a.fieldRole === 'filter' || a.fieldRole === 'sort' || !a.formId)
    );
    const filterChecks = snapshot.actions.filter(
      (a) => !a.disabled && (a.kind === 'checkbox' || a.kind === 'radio') && !a.formId
    );
    const resetBtn = snapshot.actions.find(
      (a) => !a.disabled && a.kind === 'button' && /\b(dat lai|reset|clear filter|xoa bo loc)\b/.test(normalizeIntentText(a.rawLabel))
    );

    const searchHint = searchInput ? fillHintByNudgeId.get(searchInput.nudgeId) : undefined;
    const extractedQuery = scrubSemanticSearchQuery(
      (searchHint?.suggestedValue ?? sem.extractedQuery ?? '').trim()
    );

    if (searchInput) {
      steps.push({
        id: 'step-sem-search-input',
        type: 'fill_input',
        targetNudgeId: searchInput.nudgeId,
        expectedKind: 'input',
        expectedRawLabel: searchInput.rawLabel,
        label: searchInput.label,
        suggestedValue: extractedQuery,
        valueSource: extractedQuery ? 'goal_query' : 'user_input',
        autoApplySafe: false,
        status: extractedQuery ? 'ready' : 'pending',
      });
    }

    for (const sel of filterSelects) {
      const selHint = selectionByNudgeId.get(sel.nudgeId);
      let matchedOpt: { optionIndex: number; optionValue: string; optionLabel: string } | null = null;
      if (selHint && selHint.optionIndex !== null && sel.options) {
        const opt = sel.options.find((o) => !o.disabled && o.index === selHint.optionIndex);
        if (opt) {
          matchedOpt = { optionIndex: opt.index, optionValue: opt.value, optionLabel: opt.label };
        }
      } else if (selHint && selHint.optionLabel && sel.options) {
        const opt = sel.options.find(
          (o) => !o.disabled && normalizeIntentText(o.label) === normalizeIntentText(selHint.optionLabel!)
        );
        if (opt) {
          matchedOpt = { optionIndex: opt.index, optionValue: opt.value, optionLabel: opt.label };
        }
      }
      if (!matchedOpt && sel.fieldRole === 'sort') {
        matchedOpt = matchSortPreferenceOption(sel, sem.constraints.sortPreference);
      }
      if (!matchedOpt && sel.fieldRole !== 'sort') {
        const semanticCategoryContext = normalizeIntentText(
          `${sem.constraints.categoryTerms.join(' ')} ${extractedQuery} ${sem.intentSummary}`
        );
        if (semanticCategoryContext) {
          const catOpt = findBestSelectOption(sel, semanticCategoryContext);
          if (catOpt) {
            matchedOpt = {
              optionIndex: catOpt.optionIndex,
              optionValue: catOpt.optionValue,
              optionLabel: catOpt.optionLabel,
            };
          } else if (sel.options) {
            const domainMatched = sel.options.find((o) => {
              if (o.disabled || o.index === 0) return false;
              const optNorm = normalizeIntentText(`${o.label} ${o.value}`);
              if (
                /\b(ergonomic|cong thai hoc)\b/.test(optNorm) &&
                /\b(stand|riser|chair|desk|posture|mount|arm|gia do|nang ha)\b/.test(semanticCategoryContext)
              ) {
                return true;
              }
              if (
                /\b(audio|am thanh)\b/.test(optNorm) &&
                /\b(headphone|headphones|earbud|earbuds|speaker|mic|tai nghe|loa)\b/.test(semanticCategoryContext)
              ) {
                return true;
              }
              if (
                /\b(keyboard|ban phim|typing)\b/.test(optNorm) &&
                /\b(keyboard|keyboards|mouse|typing|ban phim|chuot)\b/.test(semanticCategoryContext)
              ) {
                return true;
              }
              return false;
            });
            if (domainMatched) {
              matchedOpt = {
                optionIndex: domainMatched.index,
                optionValue: domainMatched.value,
                optionLabel: domainMatched.label,
              };
            }
          }
        }
      }
      if (!matchedOpt) {
        const detOpt = findBestSelectOption(sel, norm);
        if (detOpt) {
          matchedOpt = {
            optionIndex: detOpt.optionIndex,
            optionValue: detOpt.optionValue,
            optionLabel: detOpt.optionLabel,
          };
        }
      }

      steps.push({
        id: `step-sem-opt-${sel.nudgeId}`,
        type: 'set_option',
        targetNudgeId: sel.nudgeId,
        expectedKind: 'select',
        expectedRawLabel: sel.rawLabel,
        label: sel.label,
        optionIndex: matchedOpt?.optionIndex,
        optionValue: matchedOpt?.optionValue,
        optionLabel: matchedOpt?.optionLabel,
        status: matchedOpt ? 'ready' : 'pending',
      });
    }

    for (const chk of filterChecks) {
      const chkHint = selectionByNudgeId.get(chk.nudgeId);
      const isStockChk = /\b(con hang|stock)\b/.test(normalizeIntentText(chk.rawLabel));
      const explicitDesired =
        chkHint && typeof chkHint.desiredChecked === 'boolean'
          ? chkHint.desiredChecked
          : sem.constraints.inStockOnly === true && isStockChk
            ? true
            : undefined;
      steps.push({
        id: `step-sem-chk-${chk.nudgeId}`,
        type: 'set_option',
        targetNudgeId: chk.nudgeId,
        expectedKind: chk.kind === 'radio' ? 'radio' : 'checkbox',
        expectedRawLabel: chk.rawLabel,
        label: chk.label,
        desiredChecked: explicitDesired !== undefined ? explicitDesired : !chk.checked,
        status: explicitDesired !== undefined ? 'ready' : 'pending',
      });
    }

    const submitBtn = findSafeSearchSubmitInSnapshot(searchInput, snapshot);
    if (submitBtn) {
      steps.push({
        id: 'step-sem-search-submit',
        type: 'trigger_action',
        targetNudgeId: submitBtn.nudgeId,
        expectedKind: submitBtn.kind,
        expectedRawLabel: submitBtn.rawLabel,
        label: submitBtn.label,
        requiresConfirmation: submitBtn.isRisky,
        status: 'ready',
      });
    }

    if (resetBtn) {
      steps.push({
        id: 'step-sem-filter-reset',
        type: 'trigger_action',
        targetNudgeId: resetBtn.nudgeId,
        expectedKind: resetBtn.kind,
        expectedRawLabel: resetBtn.rawLabel,
        label: resetBtn.label,
        requiresConfirmation: resetBtn.isRisky,
        status: 'pending',
      });
    }

    const stepTargetIds = new Set(
      steps
        .map((s) => ('targetNudgeId' in s ? s.targetNudgeId : ''))
        .filter(Boolean)
    );
    for (const id of rankedActionIds) {
      const act = actionById.get(id);
      if (
        act &&
        !stepTargetIds.has(id) &&
        act.category !== 'search' &&
        act.kind !== 'select' &&
        act.kind !== 'checkbox' &&
        act.kind !== 'radio' &&
        !resultPreviewIds.includes(id)
      ) {
        resultPreviewIds.push(id);
      }
    }
    // Ground primary/content catalog items against the LLM's normalized query & category terms
    const semRawQuery = [
      extractedQuery,
      ...(sem.constraints?.categoryTerms ?? []),
      sem.intentSummary ?? '',
    ]
      .join(' ')
      .trim();
    const semBaseTokens = extractGoalContentTokens(semRawQuery, false);
    const semTokens = expandBilingualContextTokens(normalizeIntentText(semRawQuery), semBaseTokens);
    const semTokenMatches = (lblWords: Set<string>, lblNorm: string, t: string): boolean =>
      t.includes(' ')
        ? new RegExp(`(?:^|\\s)${t}(?:\\s|$)`).test(lblNorm)
        : tokenMatchesWords(lblWords, t);
    if (semTokens.length > 0) {
      const semMatches = snapshot.actions
        .filter((a) => {
          if (a.disabled || a.kind === 'input' || stepTargetIds.has(a.nudgeId)) return false;
          if (a.category !== 'primary' && a.category !== 'content') return false;
          const lblNorm = normalizeIntentText(a.label);
          const lblWords = buildNormalizedWordSet(lblNorm);
          return semTokens.some((t) => semTokenMatches(lblWords, lblNorm, t));
        })
        .sort((a, b) => {
          const aNorm = normalizeIntentText(a.label);
          const bNorm = normalizeIntentText(b.label);
          const aWords = buildNormalizedWordSet(aNorm);
          const bWords = buildNormalizedWordSet(bNorm);
          const aHits = semTokens.filter((t) => semTokenMatches(aWords, aNorm, t)).length;
          const bHits = semTokens.filter((t) => semTokenMatches(bWords, bNorm, t)).length;
          return bHits - aHits;
        });
      for (const m of semMatches) {
        if (!resultPreviewIds.includes(m.nudgeId)) {
          resultPreviewIds.push(m.nudgeId);
        }
      }
    }
    for (const detPreview of deterministic.resultPreviewIds) {
      if (!stepTargetIds.has(detPreview) && !resultPreviewIds.includes(detPreview)) {
        resultPreviewIds.push(detPreview);
      }
    }
    if (resultPreviewIds.length === 0) {
      for (const id of rankedActionIds) {
        if (!resultPreviewIds.includes(id)) resultPreviewIds.push(id);
      }
    }
  } else if (effectiveTaskFamily === 'form_complete') {
    const formBuckets = new Map<string, DomActionDescriptor[]>();
    for (const a of snapshot.actions) {
      if (
        !a.disabled &&
        a.formId &&
        a.fieldRole !== 'search' &&
        (a.kind === 'input' || a.kind === 'select' || a.kind === 'checkbox' || a.kind === 'radio')
      ) {
        const list = formBuckets.get(a.formId) ?? [];
        list.push(a);
        formBuckets.set(a.formId, list);
      }
    }
    const chosenForm = selectTargetFormBucket(formBuckets, snapshot.actions, rawGoal, {
      rankedNudgeIds: (resolution.rankedActions ?? []).map((r) => r.nudgeId),
      fillHintIds: new Set(fillHintByNudgeId.keys()),
      selectionHintIds: new Set(selectionByNudgeId.keys()),
    });
    if (!chosenForm) {
      warnings.push(
        tr(
          uiLang,
          'No usable form was found on this page.',
          'Không tìm thấy biểu mẫu khả dụng trên trang này.'
        )
      );
    } else {
      const [formId, fields] = chosenForm;
      for (const f of fields) {
        if (f.kind === 'input') {
          const isPersonal =
            f.fieldRole === 'fullName' ||
            f.fieldRole === 'phone' ||
            f.fieldRole === 'email' ||
            f.fieldRole === 'address';
          const hint = !isPersonal ? fillHintByNudgeId.get(f.nudgeId) : undefined;
          const suggested = hint?.suggestedValue ?? '';
          steps.push({
            id: `step-sem-form-${f.nudgeId}`,
            type: 'fill_input',
            targetNudgeId: f.nudgeId,
            expectedKind: 'input',
            expectedRawLabel: f.rawLabel,
            label: f.label,
            suggestedValue: suggested,
            valueSource: isPersonal ? 'profile_slot' : hint ? hint.valueSource : 'user_input',
            autoApplySafe: false,
            status: f.filled ? 'applied' : suggested ? 'ready' : 'pending',
          });
        } else if (f.kind === 'select' || f.kind === 'checkbox' || f.kind === 'radio') {
          const selHint = selectionByNudgeId.get(f.nudgeId);
          let matchedOpt: { optionIndex: number; optionValue: string; optionLabel: string } | null = null;
          if (f.kind === 'select' && f.options) {
            if (selHint && selHint.optionIndex !== null) {
              const opt = f.options.find((o) => !o.disabled && o.index === selHint.optionIndex);
              if (opt) matchedOpt = { optionIndex: opt.index, optionValue: opt.value, optionLabel: opt.label };
            } else if (selHint && selHint.optionLabel) {
              const opt = f.options.find(
                (o) => !o.disabled && normalizeIntentText(o.label) === normalizeIntentText(selHint.optionLabel!)
              );
              if (opt) matchedOpt = { optionIndex: opt.index, optionValue: opt.value, optionLabel: opt.label };
            }
            if (!matchedOpt) {
              const detOpt = findBestSelectOption(f, norm);
              if (detOpt) {
                matchedOpt = {
                  optionIndex: detOpt.optionIndex,
                  optionValue: detOpt.optionValue,
                  optionLabel: detOpt.optionLabel,
                };
              }
            }
          }
          const desiredChecked =
            f.kind !== 'select'
              ? typeof selHint?.desiredChecked === 'boolean'
                ? selHint.desiredChecked
                : !f.checked
              : undefined;
          steps.push({
            id: `step-sem-form-${f.nudgeId}`,
            type: 'set_option',
            targetNudgeId: f.nudgeId,
            expectedKind: f.kind,
            expectedRawLabel: f.rawLabel,
            label: f.label,
            optionIndex: matchedOpt?.optionIndex,
            optionValue: matchedOpt?.optionValue,
            optionLabel: matchedOpt?.optionLabel,
            desiredChecked,
            status: matchedOpt || typeof selHint?.desiredChecked === 'boolean' ? 'ready' : 'pending',
          });
        }
      }

      const formButtons = snapshot.actions.filter(
        (a) => !a.disabled && a.formId === formId && a.kind === 'button'
      );
      const nonDestructiveButtons = formButtons.filter(
        (a) => !/\b(xoa|clear|reset|delete|remove|huy|cancel)\b/.test(normalizeIntentText(a.rawLabel))
      );
      const submitBtn =
        nonDestructiveButtons.find((a) =>
          /\b(dat hang|thanh toan|submit|gui|hoan tat|xac nhan|continue|next|save|luu)\b/.test(
            normalizeIntentText(a.rawLabel)
          )
        ) ?? nonDestructiveButtons[0];

      steps.push({
        id: `step-sem-review-${formId}`,
        type: 'review_form',
        formId,
        label: tr(
          uiLang,
          'Review form details before submitting',
          'Kiểm tra lại thông tin trước khi gửi'
        ),
        fieldNudgeIds: fields.map((f) => f.nudgeId),
        submitNudgeId: submitBtn?.nudgeId,
        status: 'ready',
      });

      if (submitBtn) {
        steps.push({
          id: `step-sem-submit-${submitBtn.nudgeId}`,
          type: 'trigger_action',
          targetNudgeId: submitBtn.nudgeId,
          expectedKind: submitBtn.kind,
          expectedRawLabel: submitBtn.rawLabel,
          label: submitBtn.label,
          requiresConfirmation: true,
          status: 'blocked_for_confirm',
        });
      }
    }
  } else if (effectiveTaskFamily === 'navigate') {
    const candidateIds =
      rankedActionIds.length > 0 ? rankedActionIds.slice(0, 6) : deterministic.resultPreviewIds;
    for (const id of candidateIds) {
      const target = actionById.get(id);
      if (!target || target.disabled || target.kind === 'input') continue;
      if (!resultPreviewIds.includes(id)) resultPreviewIds.push(id);
      steps.push({
        id: `step-sem-nav-${target.nudgeId}`,
        type: 'trigger_action',
        targetNudgeId: target.nudgeId,
        expectedKind: target.kind,
        expectedRawLabel: target.rawLabel,
        label: target.label,
        requiresConfirmation: target.isRisky,
        status: 'ready',
      });
    }
  } else {
    for (const id of rankedActionIds) {
      if (!resultPreviewIds.includes(id)) resultPreviewIds.push(id);
    }
  }

  if (sem.clarification && sem.clarification.candidates.length > 0) {
    const choices: IntentClarification['choices'] = [];
    for (let i = 0; i < sem.clarification.candidates.length; i++) {
      const cand = sem.clarification.candidates[i];
      if (cand.targetNudgeId) {
        const target = actionById.get(cand.targetNudgeId);
        if (!target || target.disabled) continue;
        if (target.kind === 'select' && cand.optionIndex !== null) {
          const opt = target.options?.find((o) => !o.disabled && o.index === cand.optionIndex);
          if (!opt) continue;
          choices.push({
            id: `sem-clar-${i}-${target.nudgeId}-${opt.index}`,
            label: `${target.label}: ${opt.label}`,
            targetNudgeId: target.nudgeId,
            optionIndex: opt.index,
            optionValue: opt.value,
            optionLabel: opt.label,
          });
        } else {
          choices.push({
            id: `sem-clar-${i}-${target.nudgeId}`,
            label: cand.label || target.label,
            targetNudgeId: target.nudgeId,
          });
        }
      } else if (cand.resolvedGoal) {
        choices.push({
          id: `sem-clar-goal-${i}`,
          label: cand.label,
          resolvedGoal: cand.resolvedGoal,
        });
      }
    }
    if (choices.length > 0) {
      clarifications.push({
        id: 'clarify-semantic',
        prompt: sem.clarification.prompt,
        reason: sem.clarification.reason,
        choices,
      });
    }
  }

  if (effectiveTaskFamily === 'ambiguous' && clarifications.length === 0) {
    const presets = buildGoalPresets(snapshot, uiLang);
    clarifications.push({
      id: 'clarify-sem-presets',
      prompt: tr(
        uiLang,
        'No confident match — which direction would you like?',
        'Chưa khớp chắc chắn — bạn muốn thực hiện hướng nào?'
      ),
      reason: 'unknown_goal',
      choices: presets.map((p) => ({
        id: p.id,
        label: `${p.icon} ${p.label}`,
        hint: p.hint,
        resolvedGoal: p.goalText,
      })),
    });
  }

  const rawPlan: IntentPlan = {
    id: `plan-sem-${Date.now()}`,
    snapshotId: snapshot.snapshotId,
    tabScopeId: snapshot.tabScopeId,
    documentUrl: snapshot.url,
    rawGoal,
    taskFamily: effectiveTaskFamily,
    source: 'llm_adapter',
    confidence: sem.confidence,
    summary: sem.intentSummary || deterministic.summary,
    steps,
    clarifications,
    quickChips: quickChips.slice(0, 6),
    resultPreviewIds: resultPreviewIds.slice(0, 6),
    warnings,
    rejectedStepReasons: [],
    rankedReasons,
    semanticConstraints: sem.constraints,
  };

  return validateIntentPlan(rawPlan, snapshot, uiLang);
}

