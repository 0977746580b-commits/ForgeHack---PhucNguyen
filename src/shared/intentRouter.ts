import { t as tr, type UiLanguage } from './i18n';
import type {
  BrowserIntentAction,
  DomActionDescriptor,
  DomSnapshot,
  IntentClarification,
  IntentClarificationChoice,
  IntentPlan,
  IntentRoutingDecision,
  LlmIntentAdapter,
  LlmResolutionStatus,
  TabNavigationOperation,
} from './intentTypes';
import {
  analyzeInformationSeekingGoal,
  buildGoalPresets,
  compileDeterministicIntent,
  compileSemanticIntentPlan,
  extractGoalContentTokens,
  hasPageContextMatchForGoal,
  isOffSiteSearchGoal,
  isSensitivePageForLlm,
  normalizeIntentText,
  redactDomSnapshotForLLM,
  scrubOutboundPii,
} from './intentCompiler';
import {
  attachFallbackUncertaintyClarification,
  classifyBackendErrorToResolutionStatus,
  evaluateLlmInvocationNeed,
  resolveIntentWithFallback,
  resolveIntentWithFallbackWithStatus,
} from './llmAdapter';
import { createAbortError, isAbortError } from './rateLimit';
import {
  areSearchQueriesEquivalent,
  describeSerpPageIntentSummary,
  detectSerpOrdinalResultRequest,
  detectSerpPaginationRequest,
  findSerpPaginationTargets,
  getOrganicSerpResults,
  inspectSearchEnginePage,
  isSerpPaginationLabel,
  isSerpSuggestionAction,
  isSerpTabOrChromeLabel,
  type SearchEnginePageInfo,
} from './searchEngine';

/**
 * Curated directory of well-known destinations.
 * Nudge NEVER fabricates URLs for arbitrary domain names that are not in this directory
 * or explicitly supplied as a valid http(s):// URL by the user.
 */
const CURATED_SITES: Array<{ aliases: string[]; displayName: string; url: string; urlVi?: string }> = [
  { aliases: ['google', 'gugo', 'trang tim kiem'], displayName: 'Google', url: 'https://www.google.com/' },
  { aliases: ['youtube', 'du tup', 'yt'], displayName: 'YouTube', url: 'https://www.youtube.com/' },
  {
    aliases: ['wikipedia', 'wiki'],
    displayName: 'Wikipedia',
    url: 'https://en.wikipedia.org/',
    urlVi: 'https://vi.wikipedia.org/',
  },
  { aliases: ['github', 'git hub'], displayName: 'GitHub', url: 'https://github.com/' },
  { aliases: ['google scholar', 'scholar'], displayName: 'Google Scholar', url: 'https://scholar.google.com/' },
  { aliases: ['mdn', 'mozilla docs'], displayName: 'MDN Web Docs', url: 'https://developer.mozilla.org/' },
  { aliases: ['vnexpress', 'vn express'], displayName: 'VnExpress', url: 'https://vnexpress.net/' },
  { aliases: ['tiki'], displayName: 'Tiki', url: 'https://tiki.vn/' },
  { aliases: ['shopee'], displayName: 'Shopee', url: 'https://shopee.vn/' },
];

const WEB_SEARCH_PREFIX_RE =
  /^(?:tim(?: kiem)? (?:o )?tren (?:mang|web|internet|google)|tra cuu (?:tren )?(?:mang|web|google)|google(?: search)?|search (?:the )?(?:web|internet|online)(?: for)?|web search(?: for)?|look up online(?: for)?)\b[:\s-]*(.*)$/i;
const WEB_SEARCH_SUFFIX_RE =
  /^(?:tim(?: kiem)?|tra cuu|search|find|look up)\s+(.+?)\s+(?:tren (?:mang|web|internet|google)|on (?:the )?(?:web|internet|google)|online)$/i;

const PAGE_SEARCH_PREFIX_RE =
  /^(?:tim(?: kiem)? (?:o )?(?:tren|trong) trang(?: nay)?|tim(?: kiem)? (?:o )?trong (?:cac )?ket qua(?: nay| hien tai)?|tim o day|loc (?:tren|trong) trang(?: nay)?|loc (?:trong )?(?:cac )?ket qua(?: nay| hien tai)?|search (?:this |on (?:this )?)?page(?: for)?|search (?:within|inside|in) (?:these |the |existing |current )?results?(?: for)?|filter (?:this |these |the |existing |current )?(?:page|results?)(?: for| by)?|page search(?: for)?|find (?:this |on (?:this )?)?page(?: for)?|find (?:within|inside|in) (?:these |the |existing |current )?results?(?: for)?)\b[:\s-]*(.*)$/i;
const PAGE_SEARCH_SUFFIX_RE =
  /^(?:tim(?: kiem)?|loc|search|find|filter)\s+(.+?)\s+(?:tren trang(?: nay)?|trong trang(?: nay)?|(?:o )?trong (?:cac )?ket qua(?: nay| hien tai)?|o day|on (?:this )?page|(?:within|inside|in) (?:these |the |existing |current )?results?)$/i;

function extractRawSegmentMatchingNorm(rawText: string, normSegment: string): string {
  const rawTokens = rawText.trim().split(/\s+/).filter(Boolean);
  const normSegmentTokens = normSegment.trim().split(/\s+/).filter(Boolean);
  if (normSegmentTokens.length === 0) return '';
  // Walk rawTokens and locate the contiguous slice whose normalized text matches normSegmentTokens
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

const OPEN_SITE_EXPLICIT_PREFIX_RE =
  /^(?:mo trang(?: web)?|truy cap(?: trang)?|di toi(?: trang)?|vao trang|open\s+(?:site|website|url)|visit|navigate to)\b[:\s-]*(.+)$/i;
const OPEN_BARE_PREFIX_RE = /^(?:mo|open|go to)\b[:\s-]*(.+)$/i;

const TAB_NAV_PATTERNS: Array<{
  op: TabNavigationOperation;
  labelEn: string;
  labelVi: string;
  requiresConfirmation: boolean;
  re: RegExp;
}> = [
  {
    op: 'new_tab',
    labelEn: 'Open new tab',
    labelVi: 'Mở tab mới',
    requiresConfirmation: false,
    re: /^(?:mo )?tab moi|new tab|open new tab$/i,
  },
  {
    op: 'next_tab',
    labelEn: 'Switch to next tab',
    labelVi: 'Chuyển sang tab tiếp theo',
    requiresConfirmation: false,
    re: /^(?:chuyen |qua |sang )?tab (?:tiep|sau|ke)|next tab|switch tab$/i,
  },
  {
    op: 'prev_tab',
    labelEn: 'Switch to previous tab',
    labelVi: 'Quay lại tab trước',
    requiresConfirmation: false,
    re: /^(?:chuyen |quay lai |ve )?tab truoc|prev(?:ious)? tab$/i,
  },
  {
    op: 'history_back',
    labelEn: 'Browser Back',
    labelVi: 'Quay lại trang trước (Browser Back)',
    requiresConfirmation: false,
    re: /^(?:lui trang|trang truoc|browser back|go back a page|back page)$/i,
  },
  {
    op: 'history_forward',
    labelEn: 'Browser Forward',
    labelVi: 'Tiến tới trang sau (Browser Forward)',
    requiresConfirmation: false,
    re: /^(?:tien trang|trang sau|browser forward|go forward)$/i,
  },
  {
    op: 'reload_tab',
    labelEn: 'Reload current page',
    labelVi: 'Tải lại trang hiện tại',
    requiresConfirmation: false,
    re: /^(?:tai lai|lam moi)(?: trang)?|reload(?: page| tab)?|refresh(?: page| tab)?$/i,
  },
  {
    op: 'close_tab',
    labelEn: 'Close current tab',
    labelVi: 'Đóng tab hiện tại',
    requiresConfirmation: true, // Consequential action — NEVER auto-execute!
    re: /^(?:dong|tat) tab(?: nay| hien tai)?|close(?: this| current)? tab$/i,
  },
];

const SEARCH_VERB_STRIP_RE =
  /^(?:(?:tim(?: kiem)?|tra cuu)(?:\s+(?:ve|cho\s+(?:toi|tao|minh|em)|thong\s+tin(?:\s+ve)?))?|(?:search|find|look up)(?:\s+(?:for|about))?)\b[:\s-]*/i;
const VAGUE_GOAL_RE =
  /^(?:lam gi do|giup toi|khong biet|thu xem|something|anything|help|test|abc|xyz|asdf\w*)$/i;
const UNSPECIFIED_OPTION_GOAL_RE =
  /\b(?:(?:pick|choose|select|recommend)\s+(?:a|an|one|any|some)\b.*\b(?:for me|please)\b|(?:pick|choose|select)\s+(?:one|for me)\b|\bwhichever\b|\bwhich\s+(?:one|option|product|shipping|payment|sort)\b|\b(?:hop ly nhat|cai nao|chon ho)\b)/i;

export function buildGoogleSearchUrl(query: string): string {
  const cleaned = query.trim();
  const params = new URLSearchParams({ q: cleaned });
  return `https://www.google.com/search?${params.toString()}`;
}

export function validateExplicitHttpUrl(candidate: string): string | null {
  const trimmed = candidate.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function resolveCuratedOrExplicitSite(
  targetText: string,
  uiLang: UiLanguage = 'en'
): { url: string; displayName: string; isExplicitUrl: boolean } | null {
  const trimmed = targetText.trim();
  if (!trimmed) return null;

  const explicitUrl = validateExplicitHttpUrl(trimmed);
  if (explicitUrl) {
    try {
      const host = new URL(explicitUrl).hostname;
      return { url: explicitUrl, displayName: host, isExplicitUrl: true };
    } catch {
      return null;
    }
  }

  const norm = normalizeIntentText(trimmed);
  for (const entry of CURATED_SITES) {
    if (entry.aliases.some((alias) => norm === alias || norm === `${alias} com` || norm === `${alias} vn`)) {
      return {
        url: uiLang === 'vi' && entry.urlVi ? entry.urlVi : entry.url,
        displayName: entry.displayName,
        isExplicitUrl: false,
      };
    }
  }
  return null;
}

/**
 * Strips explicit "search on web" / "search on page" wrappers so the underlying topic
 * can be preserved across navigation and re-grounded cleanly on the destination page.
 */
export function extractCoreGoalForRegrounding(rawGoal: string): string {
  const norm = normalizeIntentText(rawGoal);
  const webPrefix = norm.match(WEB_SEARCH_PREFIX_RE);
  if (webPrefix?.[1]) return extractRawSegmentMatchingNorm(rawGoal, webPrefix[1]);
  const webSuffix = norm.match(WEB_SEARCH_SUFFIX_RE);
  if (webSuffix?.[1]) return extractRawSegmentMatchingNorm(rawGoal, webSuffix[1]);
  const pagePrefix = norm.match(PAGE_SEARCH_PREFIX_RE);
  if (pagePrefix?.[1]) return extractRawSegmentMatchingNorm(rawGoal, pagePrefix[1]);
  const pageSuffix = norm.match(PAGE_SEARCH_SUFFIX_RE);
  if (pageSuffix?.[1]) return extractRawSegmentMatchingNorm(rawGoal, pageSuffix[1]);
  const info = analyzeInformationSeekingGoal(rawGoal);
  if (info.isInfoSeeking && info.topic) return info.topic;
  return rawGoal.trim();
}

function pageCanSatisfyPlan(
  plan: IntentPlan,
  snapshot: DomSnapshot,
  explicitPageScope = false
): boolean {
  if (plan.taskFamily === 'ambiguous') return false;
  if (plan.steps.length === 0 && plan.resultPreviewIds.length === 0) return false;

  if (plan.taskFamily === 'search_filter') {
    const hasSearchOrFilter = snapshot.actions.some(
      (a) =>
        !a.disabled &&
        (a.fieldRole === 'search' ||
          a.category === 'search' ||
          a.fieldRole === 'filter' ||
          a.fieldRole === 'sort')
    );
    if (!hasSearchOrFilter && plan.resultPreviewIds.length === 0) return false;
    if (explicitPageScope || plan.source === 'preset' || plan.source === 'llm_mock') {
      return true;
    }
    if (isOffSiteSearchGoal(plan.rawGoal, snapshot)) {
      return false;
    }
    if (plan.source === 'llm_adapter') {
      const hasGroundedReadyStep = plan.steps.some(
        (s) =>
          (s.type === 'fill_input' && s.status === 'ready' && Boolean(s.suggestedValue)) ||
          (s.type === 'set_option' && s.status === 'ready') ||
          (s.type === 'trigger_action' && s.status === 'ready')
      );
      return (hasGroundedReadyStep || plan.resultPreviewIds.length > 0) && plan.confidence >= 0.55;
    }
    const hasReadyFilterOrPreview =
      plan.resultPreviewIds.length > 0 ||
      plan.steps.some((s) => s.type === 'set_option' && s.status === 'ready');
    return hasReadyFilterOrPreview || (plan.confidence >= 0.65 && hasPageContextMatchForGoal(plan.rawGoal, snapshot));
  }

  if (plan.taskFamily === 'navigate') {
    if (plan.steps.length === 0) return false;
    if (!explicitPageScope && plan.source === 'deterministic') {
      const info = analyzeInformationSeekingGoal(plan.rawGoal);
      if (info.isInfoSeeking && plan.confidence < 0.72) return false;
      return plan.confidence >= 0.55;
    }
    return plan.confidence >= 0.55;
  }

  return plan.steps.length > 0 && plan.confidence >= 0.45;
}

function buildFallbackStayChoices(
  query: string,
  snapshot: DomSnapshot,
  uiLang: UiLanguage,
  avoidFormForSearchGoal = true
): IntentClarificationChoice[] {
  const hasSearch = snapshot.actions.some(
    (a) => !a.disabled && (a.fieldRole === 'search' || a.category === 'search')
  );
  const choices: IntentClarificationChoice[] = [];
  const cleanQuery = query.trim();
  if (hasSearch && cleanQuery.length >= 2) {
    choices.push({
      id: 'stay-search-this-page',
      label: tr(uiLang, `🔍 Search "${cleanQuery}" on this page`, `🔍 Tìm "${cleanQuery}" trên trang này`),
      hint: tr(uiLang, 'Use this page’s search bar', 'Dùng ô tìm kiếm trên trang hiện tại'),
      resolvedGoal:
        uiLang === 'vi'
          ? `tìm trên trang này ${cleanQuery}`
          : `search on this page for ${cleanQuery}`,
    });
  }
  const allPresets = buildGoalPresets(snapshot, uiLang);
  const filteredPresets = avoidFormForSearchGoal
    ? allPresets.filter((p) => p.taskFamily !== 'form_complete')
    : allPresets;
  const presetsToUse = filteredPresets.length > 0 ? filteredPresets : allPresets;
  for (const p of presetsToUse.slice(0, hasSearch ? 1 : 2)) {
    choices.push({
      id: `stay-${p.id}`,
      label: tr(uiLang, `📄 Stay here: ${p.label}`, `📄 Ở lại trang: ${p.label}`),
      hint: p.hint,
      resolvedGoal: p.goalText,
    });
  }
  return choices;
}

function buildWebSearchAction(
  query: string,
  options: {
    isProposalOnly: boolean;
    requiresConfirmation: boolean;
    preservedGoal?: string;
    uiLang?: UiLanguage;
  }
): BrowserIntentAction {
  const cleanQuery = query.trim();
  const uiLang = options.uiLang ?? 'en';
  return {
    kind: 'web_search',
    label: options.isProposalOnly
      ? tr(uiLang, `Suggest Web Search: "${cleanQuery}"`, `Đề xuất tìm trên Web: "${cleanQuery}"`)
      : tr(uiLang, `Search on Web: "${cleanQuery}"`, `Tìm trên Web: "${cleanQuery}"`),
    query: cleanQuery,
    targetUrl: buildGoogleSearchUrl(cleanQuery),
    requiresConfirmation: options.requiresConfirmation,
    isProposalOnly: options.isProposalOnly,
    preservedGoal: options.preservedGoal ?? cleanQuery,
  };
}

function isActionableWebQuery(rawGoal: string): { actionable: boolean; query: string } {
  const norm = normalizeIntentText(rawGoal);
  if (!norm || norm.length < 3 || VAGUE_GOAL_RE.test(norm)) {
    return { actionable: false, query: '' };
  }
  const info = analyzeInformationSeekingGoal(rawGoal);
  const stripped =
    info.isInfoSeeking && info.topic
      ? info.topic
      : rawGoal.trim().replace(SEARCH_VERB_STRIP_RE, '').trim();
  const normStrippedCandidate =
    !info.isInfoSeeking && SEARCH_VERB_STRIP_RE.test(norm)
      ? extractRawSegmentMatchingNorm(rawGoal, norm.replace(SEARCH_VERB_STRIP_RE, '').trim())
      : stripped;
  const finalQuery = normStrippedCandidate.trim() || stripped;
  const strippedNorm = normalizeIntentText(finalQuery);
  if (!strippedNorm || strippedNorm.length < 2 || VAGUE_GOAL_RE.test(strippedNorm)) {
    return { actionable: false, query: '' };
  }
  // Reject pure conversational filler shells with no topic tokens (e.g. "tell me something", "cho tao thong tin")
  const contentTokens = extractGoalContentTokens(finalQuery, false);
  if (contentTokens.length === 0 && strippedNorm.split(/\s+/).filter(Boolean).length >= 2) {
    return { actionable: false, query: '' };
  }
  // Single random non-word or consonant-only token like "asdfghjkl" should ask for clarification
  const tokens = strippedNorm.split(/\s+/).filter(Boolean);
  if (tokens.length === 1 && tokens[0].length >= 7 && !/[aeiouy]/.test(tokens[0])) {
    return { actionable: false, query: '' };
  }
  return { actionable: true, query: finalQuery };
}

const EXPLICIT_SERP_NAV_PREFIX_RE =
  /^(?:open|click|press|tap|visit|view|select|choose|go to|follow|switch to|mo|bam|nhan|chon|vao|xem|truy cap|di toi|chuyen sang)\b\s+(.+)$/i;

const SERP_NAV_STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'this',
  'that',
  'result',
  'results',
  'search',
  'link',
  'item',
  'tab',
  'button',
  'page',
  'ket',
  'qua',
  'muc',
  'nut',
  'trang',
  'lien',
]);

function buildSerpNavigateDecision(
  trimmed: string,
  norm: string,
  snapshot: DomSnapshot,
  primaryTarget: DomActionDescriptor,
  previewTargets: DomActionDescriptor[],
  uiLang: UiLanguage,
  reason: string
): IntentRoutingDecision {
  const pagePlan: IntentPlan = {
    id: `plan-serp-nav-${Date.now().toString(36)}`,
    snapshotId: snapshot.snapshotId,
    tabScopeId: snapshot.tabScopeId,
    documentUrl: snapshot.url,
    rawGoal: trimmed,
    taskFamily: 'navigate',
    source: 'deterministic',
    confidence: 0.93,
    summary: describeSerpPageIntentSummary(uiLang, primaryTarget.label),
    steps: [
      {
        id: 'step-serp-nav-1',
        type: 'trigger_action',
        targetNudgeId: primaryTarget.nudgeId,
        expectedKind: primaryTarget.kind,
        expectedRawLabel: primaryTarget.rawLabel,
        label: primaryTarget.label,
        requiresConfirmation: primaryTarget.isRisky,
        status: 'ready',
      },
    ],
    resultPreviewIds: previewTargets.map((t) => t.nudgeId),
    quickChips: [],
    clarifications: [],
    warnings: [],
    rejectedStepReasons: [],
  };
  return {
    routeKind: 'page_intent',
    explicitScope: 'auto',
    rawGoal: trimmed,
    normalizedGoal: norm,
    reason,
    confidence: 0.93,
    pagePlan,
    clarifications: [],
  };
}

function findMatchingSerpNavAction(
  targetPhraseNorm: string,
  candidates: DomSnapshot['actions'],
  options: { strictExactTitle?: boolean } = {}
): DomSnapshot['actions'][number] | null {
  const rawTokens = targetPhraseNorm.split(' ').filter((t) => t.length >= 2);
  const meaningfulTokens = rawTokens.filter((t) => !SERP_NAV_STOP_WORDS.has(t));
  const targetTokens = meaningfulTokens.length > 0 ? meaningfulTokens : rawTokens;
  if (targetTokens.length === 0) return null;

  let bestAction: DomSnapshot['actions'][number] | null = null;
  let bestScore = -1;

  for (const action of candidates) {
    if (action.disabled || action.kind === 'input') continue;
    const lblNorm = normalizeIntentText(action.rawLabel || action.label);
    if (!lblNorm) continue;
    const lblWords = new Set(lblNorm.split(' ').filter((t) => t.length >= 2));

    const matchedTokens = targetTokens.filter(
      (tok) =>
        lblWords.has(tok) ||
        Array.from(lblWords).some(
          (w) =>
            w.length >= 3 &&
            tok.length >= 3 &&
            (w.startsWith(tok) || tok.startsWith(w))
        )
    );
    if (matchedTokens.length === 0) continue;

    const goalCoverage = matchedTokens.length / targetTokens.length;
    const lblMeaningfulCount = Math.max(
      1,
      Array.from(lblWords).filter((t) => !SERP_NAV_STOP_WORDS.has(t)).length
    );
    const labelCoverage = matchedTokens.length / lblMeaningfulCount;
    const hasExactPhrase = lblNorm === targetTokens.join(' ') || lblNorm.includes(targetTokens.join(' '));

    if (options.strictExactTitle) {
      if (goalCoverage < 1) continue;
      if (labelCoverage < 0.75) continue;
    } else {
      if (targetTokens.length >= 2 && matchedTokens.length < Math.ceil(targetTokens.length * 0.65) && !hasExactPhrase) {
        continue;
      }
      if (goalCoverage < 0.6 && !hasExactPhrase) continue;
    }

    const score =
      matchedTokens.length * 10 +
      (lblNorm === targetPhraseNorm ? 25 : hasExactPhrase ? 12 : 0) +
      Math.round(labelCoverage * 8) -
      (action.serpRole === 'chrome' ? 6 : 0);

    if (score > bestScore) {
      bestScore = score;
      bestAction = action;
    }
  }

  return bestAction;
}

function routeSearchEngineGoal(
  trimmed: string,
  norm: string,
  snapshot: DomSnapshot,
  searchInfo: SearchEnginePageInfo,
  uiLang: UiLanguage
): IntentRoutingDecision | null {
  const organicResults = searchInfo.isSerp ? getOrganicSerpResults(snapshot) : [];

  // A. Explicit SERP pagination (next page, previous page, page 2, trang tiếp, trang 2...)
  if (searchInfo.isSerp) {
    const pagReq = detectSerpPaginationRequest(norm);
    if (pagReq) {
      const pagTargets = findSerpPaginationTargets(snapshot, pagReq);
      if (pagTargets.length > 0) {
        const target = pagTargets[0];
        return buildSerpNavigateDecision(
          trimmed,
          norm,
          snapshot,
          target,
          pagTargets,
          uiLang,
          tr(
            uiLang,
            `Navigate search results pagination: "${target.label}".`,
            `Chuyển trang kết quả tìm kiếm: "${target.label}".`
          )
        );
      }
      const anyPagTargets = snapshot.actions
        .filter(
          (a) =>
            !a.disabled &&
            (a.kind === 'link' || a.kind === 'button') &&
            a.serpRole !== 'result' &&
            isSerpPaginationLabel(a.rawLabel || a.label)
        )
        .slice(0, 4);
      return {
        routeKind: 'ambiguous_or_unsupported',
        explicitScope: 'auto',
        rawGoal: trimmed,
        normalizedGoal: norm,
        reason: tr(
          uiLang,
          'Requested results page control is not available on this SERP.',
          'Không thấy nút chuyển trang kết quả được yêu cầu trên trang hiện tại.'
        ),
        confidence: 0.35,
        clarifications: [
          {
            id: 'clarify-serp-pagination-missing',
            prompt: tr(
              uiLang,
              'That results page control is unavailable here. Choose an option:',
              'Không có nút chuyển trang này ở đây. Hãy chọn:'
            ),
            reason: 'unsupported_on_page',
            choices: [
              ...anyPagTargets.map((p) => ({
                id: `pag-${p.nudgeId}`,
                label: p.label,
                resolvedGoal: p.kind === 'link' || p.kind === 'button' ? `open ${p.rawLabel}` : undefined,
              })),
              {
                id: 'stay-on-serp',
                label: tr(uiLang, '📄 Stay on current results', '📄 Ở lại trang kết quả'),
                confirmAction: 'cancel' as const,
              },
            ],
          },
        ],
      };
    }

    // B. Explicit ordinal result navigation ("open first result", "mở kết quả đầu tiên", "open result 2")
    const ordinalReq = detectSerpOrdinalResultRequest(norm);
    if (ordinalReq) {
      const idx = ordinalReq.index === -1 ? organicResults.length - 1 : ordinalReq.index - 1;
      if (idx >= 0 && idx < organicResults.length) {
        const target = organicResults[idx];
        return buildSerpNavigateDecision(
          trimmed,
          norm,
          snapshot,
          target,
          [target],
          uiLang,
          tr(
            uiLang,
            `Open search result #${idx + 1}: "${target.label}".`,
            `Mở kết quả tìm kiếm số ${idx + 1}: "${target.label}".`
          )
        );
      }
      return {
        routeKind: 'ambiguous_or_unsupported',
        explicitScope: 'auto',
        rawGoal: trimmed,
        normalizedGoal: norm,
        reason: tr(
          uiLang,
          `Requested result #${ordinalReq.index} was not found among ${organicResults.length} visible results.`,
          `Không tìm thấy kết quả số ${ordinalReq.index} trong ${organicResults.length} kết quả đang hiển thị.`
        ),
        confidence: 0.35,
        clarifications: [
          {
            id: 'clarify-serp-ordinal-missing',
            prompt: tr(
              uiLang,
              'Choose one of the visible search results:',
              'Chọn một kết quả đang hiển thị trên trang:'
            ),
            reason: 'unsupported_on_page',
            choices: [
              ...organicResults.slice(0, 4).map((r, i) => ({
                id: `ord-res-${r.nudgeId}`,
                label: `${i + 1}. ${r.label.slice(0, 42)}`,
                resolvedGoal: `open result ${i + 1}`,
              })),
              {
                id: 'stay-on-serp',
                label: tr(uiLang, '📄 Stay on current results', '📄 Ở lại trang kết quả'),
                confirmAction: 'cancel' as const,
              },
            ],
          },
        ],
      };
    }
  }

  const info = analyzeInformationSeekingGoal(trimmed);
  const isSearchPrefixed = SEARCH_VERB_STRIP_RE.test(norm);

  // C. Explicit result / tab / Google UI control navigation
  if (!info.isInfoSeeking && !isSearchPrefixed) {
    const navMatch = norm.match(EXPLICIT_SERP_NAV_PREFIX_RE);
    if (navMatch?.[1]) {
      const targetPhrase = navMatch[1].trim();
      const nonAuxControls = snapshot.actions.filter(
        (a) =>
          !a.disabled &&
          a.kind !== 'input' &&
          !isSerpSuggestionAction(a) &&
          a.serpRole !== 'pagination' &&
          !isSerpPaginationLabel(a.rawLabel || a.label)
      );
      const organicMatch = searchInfo.isSerp
        ? findMatchingSerpNavAction(targetPhrase, organicResults)
        : null;
      const controlMatch = organicMatch ?? findMatchingSerpNavAction(targetPhrase, nonAuxControls);

      if (controlMatch) {
        return buildSerpNavigateDecision(
          trimmed,
          norm,
          snapshot,
          controlMatch,
          [controlMatch],
          uiLang,
          tr(
            uiLang,
            `Navigate to visible search page target "${controlMatch.label}".`,
            `Mở mục hiển thị trên trang tìm kiếm: "${controlMatch.label}".`
          )
        );
      }

      const rawTargetQuery = trimmed.replace(/^(?:open|click|press|tap|visit|view|select|choose|go to|follow|switch to|mở|bấm|nhấn|chọn|vào|xem|truy cập|đi tới|chuyển sang)\b\s*/i, '').trim();
      const fallbackAction =
        rawTargetQuery.length >= 2
          ? buildWebSearchAction(rawTargetQuery, {
              isProposalOnly: true,
              requiresConfirmation: true,
              preservedGoal: rawTargetQuery,
              uiLang,
            })
          : undefined;
      return {
        routeKind: 'ambiguous_or_unsupported',
        explicitScope: 'auto',
        rawGoal: trimmed,
        normalizedGoal: norm,
        reason: tr(
          uiLang,
          `No visible search result or control matched "${targetPhrase}".`,
          `Không tìm thấy kết quả hay nút nào trên trang khớp với "${targetPhrase}".`
        ),
        confidence: 0.38,
        proposedBrowserFallback: fallbackAction,
        clarifications: [
          {
            id: 'clarify-serp-nav-missing',
            prompt: tr(
              uiLang,
              `Could not find "${rawTargetQuery || targetPhrase}" on this page. Choose an action:`,
              `Không thấy "${rawTargetQuery || targetPhrase}" trên trang này. Bạn muốn:`
            ),
            reason: 'unsupported_on_page',
            choices: [
              ...organicResults.slice(0, 3).map((r, i) => ({
                id: `pick-res-${r.nudgeId}`,
                label: `${i + 1}. ${r.label.slice(0, 40)}`,
                resolvedGoal: `open result ${i + 1}`,
              })),
              ...(fallbackAction
                ? [
                    {
                      id: 'search-nav-target-web',
                      label: tr(uiLang, `🌐 Search "${rawTargetQuery}" on Google`, `🌐 Tìm "${rawTargetQuery}" trên Google`),
                      browserAction: { ...fallbackAction, requiresConfirmation: false },
                    },
                  ]
                : []),
            ],
          },
        ],
      };
    }

    // Bare exact tab / Google control name (e.g. "Images", "News", "Tools", "Sign in", "Hình ảnh", "Tin tức")
    const exactTabOrChrome = snapshot.actions.find((a) => {
      if (
        a.disabled ||
        a.kind === 'input' ||
        isSerpSuggestionAction(a) ||
        a.serpRole === 'pagination' ||
        isSerpPaginationLabel(a.rawLabel || a.label)
      ) {
        return false;
      }
      const aRawNorm = normalizeIntentText(a.rawLabel);
      const aLblNorm = normalizeIntentText(a.label);
      if (aRawNorm !== norm && aLblNorm !== norm) return false;
      return (
        isSerpTabOrChromeLabel(a.rawLabel) ||
        a.kind === 'tab' ||
        a.kind === 'button' ||
        a.serpRole === 'chrome'
      );
    });
    if (exactTabOrChrome) {
      return buildSerpNavigateDecision(
        trimmed,
        norm,
        snapshot,
        exactTabOrChrome,
        [exactTabOrChrome],
        uiLang,
        tr(
          uiLang,
          `Select search page control "${exactTabOrChrome.label}".`,
          `Chọn mục điều khiển trên trang tìm kiếm: "${exactTabOrChrome.label}".`
        )
      );
    }

    // Bare utterance matching an exact organic SERP result title (excluding active query re-grounding & suggestions)
    if (
      searchInfo.isSerp &&
      organicResults.length > 0 &&
      (!searchInfo.activeQuery || !areSearchQueriesEquivalent(trimmed, searchInfo.activeQuery))
    ) {
      const exactResult = findMatchingSerpNavAction(norm, organicResults, {
        strictExactTitle: true,
      });
      if (exactResult) {
        return buildSerpNavigateDecision(
          trimmed,
          norm,
          snapshot,
          exactResult,
          [exactResult],
          uiLang,
          tr(
            uiLang,
            `Open matching organic search result "${exactResult.label}".`,
            `Mở kết quả tìm kiếm khớp trực tiếp: "${exactResult.label}".`
          )
        );
      }
    }
  }

  // D. Explicit filter/sort/reset on SERP (only when actual non-search filter/sort controls exist)
  if (/\b(?:filter|sort|loc|sap xep|xoa bo loc|reset)\b/.test(norm)) {
    const hasFilterOrSort = snapshot.actions.some(
      (a) =>
        !a.disabled &&
        (a.fieldRole === 'filter' ||
          a.fieldRole === 'sort' ||
          a.kind === 'select' ||
          a.kind === 'checkbox' ||
          a.kind === 'radio')
    );
    if (hasFilterOrSort) {
      return null;
    }
  }

  // E. Fresh informational goal or new search query on Google Homepage / SERP
  const queryCheck = isActionableWebQuery(trimmed);
  if (!queryCheck.actionable) {
    return {
      routeKind: 'ambiguous_or_unsupported',
      explicitScope: 'auto',
      rawGoal: trimmed,
      normalizedGoal: norm,
      reason: tr(
        uiLang,
        'Search request is missing a specific topic or keyword.',
        'Yêu cầu tìm kiếm chưa nêu rõ chủ đề hoặc từ khóa cụ thể.'
      ),
      confidence: 0.3,
      clarifications: [
        {
          id: 'clarify-missing-serp-query',
          prompt: tr(
            uiLang,
            'What topic would you like to search on Google?',
            'Bạn muốn tìm thông tin về chủ đề nào trên Google?'
          ),
          reason: 'missing_query',
          choices: organicResults.slice(0, 3).map((r, i) => ({
            id: `pick-serp-${r.nudgeId}`,
            label: `${i + 1}. ${r.label.slice(0, 42)}`,
            resolvedGoal: `open result ${i + 1}`,
          })),
        },
      ],
    };
  }

  const cleanTopic = queryCheck.query;

  // Preserve cross-nav re-grounding & same-query SERP inspection (avoid infinite web_search reload loop)
  const sameActiveSerpQuery =
    searchInfo.isSerp &&
    Boolean(searchInfo.activeQuery) &&
    !isSearchPrefixed &&
    areSearchQueriesEquivalent(cleanTopic, searchInfo.activeQuery);

  if (sameActiveSerpQuery && organicResults.length > 0) {
    const compiled = compileDeterministicIntent(cleanTopic, snapshot, uiLang);
    const previewIds =
      compiled.resultPreviewIds.length > 0
        ? compiled.resultPreviewIds
        : organicResults.slice(0, 6).map((r) => r.nudgeId);
    const regroundedPlan: IntentPlan = {
      ...compiled,
      confidence: Math.max(compiled.confidence, 0.9),
      resultPreviewIds: previewIds,
      clarifications: compiled.clarifications.filter((c) => c.id !== 'clarify-uncertain-search'),
      warnings: [],
    };
    return {
      routeKind: 'page_intent',
      explicitScope: 'auto',
      rawGoal: trimmed,
      normalizedGoal: norm,
      reason: tr(
        uiLang,
        `Showing organic Google search results for "${cleanTopic}".`,
        `Đang hiển thị các kết quả tìm kiếm Google cho "${cleanTopic}".`
      ),
      confidence: regroundedPlan.confidence,
      pagePlan: regroundedPlan,
      clarifications: regroundedPlan.clarifications,
    };
  }

  const freshSearchAction = buildWebSearchAction(cleanTopic, {
    isProposalOnly: false,
    requiresConfirmation: false,
    preservedGoal: cleanTopic,
    uiLang,
  });
  return {
    routeKind: 'browser_intent',
    explicitScope: 'auto',
    rawGoal: trimmed,
    normalizedGoal: norm,
    reason: searchInfo.isSerp
      ? tr(
          uiLang,
          `Detected new search topic "${cleanTopic}" on SERP ("${searchInfo.activeQuery}"); executing a fresh Google search.`,
          `Nhận diện chủ đề mới "${cleanTopic}" trên trang kết quả ("${searchInfo.activeQuery}"); thực hiện tìm kiếm Google mới.`
        )
      : tr(
          uiLang,
          `Detected search topic "${cleanTopic}" on search engine homepage; executing Google search.`,
          `Nhận diện chủ đề "${cleanTopic}" trên trang chủ tìm kiếm; thực hiện tìm kiếm Google.`
        ),
    confidence: 0.94,
    browserAction: freshSearchAction,
    clarifications: [],
  };
}

/**
 * Browser-level Intent Router:
 * Separates page-level intent, browser-level intent (web search / open website / tab navigation),
 * and ambiguous/unsupported goals without ever inventing URLs, fabricating selectors, or
 * auto-executing consequential actions.
 */
export async function routeUserIntent(
  rawGoal: string,
  snapshot: DomSnapshot,
  adapter?: LlmIntentAdapter,
  uiLang: UiLanguage = 'en',
  options?: { signal?: AbortSignal; timeoutMs?: number }
): Promise<IntentRoutingDecision> {
  if (options?.signal?.aborted) {
    throw createAbortError();
  }
  const trimmed = rawGoal.trim();
  const norm = normalizeIntentText(trimmed);

  if (!trimmed || !norm) {
    const presets = buildGoalPresets(snapshot, uiLang);
    return {
      routeKind: 'ambiguous_or_unsupported',
      explicitScope: 'auto',
      rawGoal,
      normalizedGoal: '',
      reason: tr(
        uiLang,
        'Goal is empty — select a direction or describe what you want.',
        'Mục tiêu trống — cần chọn hướng thao tác hoặc nói rõ hơn.'
      ),
      confidence: 0,
      clarifications: [
        {
          id: 'clarify-empty-goal',
          prompt: tr(
            uiLang,
            'Do you want to act on this page or search with the browser?',
            'Bạn muốn thao tác trên trang này hay tìm kiếm trên trình duyệt?'
          ),
          reason: 'unknown_goal',
          choices: presets.map((p) => ({
            id: p.id,
            label: `${p.icon} ${p.label}`,
            hint: p.hint,
            resolvedGoal: p.goalText,
          })),
        },
      ],
    };
  }

  // Presets always stay on-page unless explicit
  if (trimmed.startsWith('__preset_')) {
    const pagePlan = await resolveIntentWithFallback(trimmed, snapshot, adapter, uiLang, options);
    return {
      routeKind: 'page_intent',
      explicitScope: 'auto',
      rawGoal: trimmed,
      normalizedGoal: norm,
      reason: tr(uiLang, 'Preset goal on the current page.', 'Preset mục tiêu trên trang hiện tại.'),
      confidence: pagePlan.confidence,
      pagePlan,
      clarifications: pagePlan.clarifications,
      aiStatus: pagePlan.aiStatus ?? null,
    };
  }

  const searchInfo = inspectSearchEnginePage(snapshot);
  const serpPagReqForTabCheck = searchInfo.isSerp ? detectSerpPaginationRequest(norm) : null;
  const serpHasMatchingPagination =
    serpPagReqForTabCheck !== null &&
    findSerpPaginationTargets(snapshot, serpPagReqForTabCheck).length > 0;

  // 1. Tab navigation commands (explicit browser-level control; allow SERP pagination to take priority when present)
  if (!serpHasMatchingPagination) {
    for (const tabCmd of TAB_NAV_PATTERNS) {
    if (tabCmd.re.test(norm)) {
      const label = tr(uiLang, tabCmd.labelEn, tabCmd.labelVi);
      const action: BrowserIntentAction = {
        kind: 'tab_navigation',
        label,
        tabOperation: tabCmd.op,
        requiresConfirmation: tabCmd.requiresConfirmation,
        isProposalOnly: false,
      };
      const clarifications: IntentClarification[] = tabCmd.requiresConfirmation
        ? [
            {
              id: 'clarify-tab-confirm',
              prompt: tr(
                uiLang,
                `Confirm browser action: "${label}"?`,
                `Xác nhận thao tác trình duyệt: "${label}"?`
              ),
              reason: 'ambiguous_scope',
              choices: [
                {
                  id: 'confirm-tab-op',
                  label: tr(uiLang, `✅ Confirm: ${label}`, `✅ Xác nhận: ${label}`),
                  browserAction: { ...action, requiresConfirmation: false },
                  confirmAction: 'confirm',
                },
                {
                  id: 'cancel-tab-op',
                  label: tr(uiLang, '❌ Cancel', '❌ Hủy bỏ'),
                  confirmAction: 'cancel',
                },
              ],
            },
          ]
        : [];
      return {
        routeKind: 'browser_intent',
        explicitScope: 'tab_navigation',
        rawGoal: trimmed,
        normalizedGoal: norm,
        reason: tabCmd.requiresConfirmation
          ? tr(
              uiLang,
              'Closing this tab may discard unsaved data — confirmation required.',
              'Thao tác đóng tab có thể làm mất dữ liệu — cần xác nhận.'
            )
          : tr(uiLang, 'Tab / browser navigation command.', 'Lệnh điều hướng tab/trình duyệt.'),
        confidence: 0.96,
        browserAction: action,
        clarifications,
      };
    }
  }
  }

  // 2. Explicit Web Search (ALWAYS routes to browser_intent, never hijacked by page search box)
  const webMatchPrefix = norm.match(WEB_SEARCH_PREFIX_RE);
  const webMatchSuffix = !webMatchPrefix ? norm.match(WEB_SEARCH_SUFFIX_RE) : null;
  if (webMatchPrefix || webMatchSuffix) {
    const normQuery = (webMatchPrefix?.[1] ?? webMatchSuffix?.[1] ?? '').trim();
    const query = extractRawSegmentMatchingNorm(trimmed, normQuery);
    if (!query || query.length < 2) {
      return {
        routeKind: 'ambiguous_or_unsupported',
        explicitScope: 'web_search',
        rawGoal: trimmed,
        normalizedGoal: norm,
        reason: tr(
          uiLang,
          'Web search requested without specific keywords.',
          'Đã nhận yêu cầu tìm trên Web nhưng thiếu từ khóa cụ thể.'
        ),
        confidence: 0.35,
        clarifications: [
          {
            id: 'clarify-missing-web-query',
            prompt: tr(
              uiLang,
              'What would you like to search on the Web?',
              'Bạn muốn tìm nội dung gì trên Web?'
            ),
            reason: 'missing_query',
            choices: [
              {
                id: 'open-google-home',
                label: tr(uiLang, '🌐 Open Google Search', '🌐 Mở trang tìm kiếm Google'),
                browserAction: {
                  kind: 'open_website',
                  label: tr(uiLang, 'Open Google', 'Mở Google'),
                  targetUrl: 'https://www.google.com/',
                  siteDisplayName: 'Google',
                  requiresConfirmation: false,
                },
              },
              {
                id: 'stay-on-page',
                label: tr(uiLang, '📄 Stay on current page', '📄 Ở lại trang hiện tại'),
                confirmAction: 'cancel',
              },
            ],
          },
        ],
      };
    }

    const action = buildWebSearchAction(query, {
      isProposalOnly: false,
      requiresConfirmation: false,
      preservedGoal: query,
      uiLang,
    });
    return {
      routeKind: 'browser_intent',
      explicitScope: 'web_search',
      rawGoal: trimmed,
      normalizedGoal: norm,
      reason: tr(
        uiLang,
        `Explicit web search for "${query}" with goal preserved for results page.`,
        `Tìm kiếm web rõ ràng cho "${query}" và lưu mục tiêu để tái cấu trúc trang kết quả.`
      ),
      confidence: 0.95,
      browserAction: action,
      clarifications: [],
    };
  }

  // 3. Explicit Open Website (curated directory or explicit http(s) URL; NEVER invent URLs)
  const explicitOpenMatch =
    trimmed.match(OPEN_SITE_EXPLICIT_PREFIX_RE) ?? norm.match(OPEN_SITE_EXPLICIT_PREFIX_RE);
  const bareOpenMatch =
    !explicitOpenMatch ? trimmed.match(OPEN_BARE_PREFIX_RE) ?? norm.match(OPEN_BARE_PREFIX_RE) : null;
  const candidateOpenTarget = ((explicitOpenMatch?.[1] ?? bareOpenMatch?.[1]) ?? '').trim();
  const resolvedOpenSite = candidateOpenTarget
    ? resolveCuratedOrExplicitSite(candidateOpenTarget, uiLang)
    : null;
  const looksLikeDomainOrUrl =
    /^(?:https?:\/\/|www\.|[a-z0-9-]+\.[a-z]{2,}(?:\/|$))/i.test(candidateOpenTarget);
  const bareOpenMatchesSerpOrganicResult =
    Boolean(bareOpenMatch) &&
    searchInfo.isSerp &&
    Boolean(
      findMatchingSerpNavAction(
        normalizeIntentText(candidateOpenTarget),
        getOrganicSerpResults(snapshot)
      )
    );
  if (
    explicitOpenMatch ||
    (bareOpenMatch && !bareOpenMatchesSerpOrganicResult && (resolvedOpenSite || looksLikeDomainOrUrl))
  ) {
    const rawTarget = candidateOpenTarget;
    const resolvedSite = resolvedOpenSite;
    if (resolvedSite) {
      const action: BrowserIntentAction = {
        kind: 'open_website',
        label: tr(uiLang, `Open ${resolvedSite.displayName}`, `Mở ${resolvedSite.displayName}`),
        targetUrl: resolvedSite.url,
        siteDisplayName: resolvedSite.displayName,
        requiresConfirmation: false,
        isProposalOnly: false,
      };
      return {
        routeKind: 'browser_intent',
        explicitScope: 'open_website',
        rawGoal: trimmed,
        normalizedGoal: norm,
        reason: resolvedSite.isExplicitUrl
          ? tr(
              uiLang,
              `Open user-provided valid URL: ${resolvedSite.displayName}`,
              `Mở URL hợp lệ do người dùng cung cấp: ${resolvedSite.displayName}`
            )
          : tr(
              uiLang,
              `Open verified site from directory: ${resolvedSite.displayName}`,
              `Mở trang web đã xác thực trong danh mục: ${resolvedSite.displayName}`
            ),
        confidence: 0.94,
        browserAction: action,
        clarifications: [],
      };
    }

    // Do NOT invent https://<unknown>.com — offer web search or clarification instead!
    const fallbackSearch = buildWebSearchAction(rawTarget, {
      isProposalOnly: true,
      requiresConfirmation: true,
      preservedGoal: rawTarget,
      uiLang,
    });
    return {
      routeKind: 'ambiguous_or_unsupported',
      explicitScope: 'open_website',
      rawGoal: trimmed,
      normalizedGoal: norm,
      reason: tr(
        uiLang,
        `Never guesses URLs for "${rawTarget}". Suggest searching the Web to choose the official site.`,
        `Không tự đoán URL cho "${rawTarget}". Đề xuất tìm trên Web để chọn đúng trang chính thức.`
      ),
      confidence: 0.4,
      proposedBrowserFallback: fallbackSearch,
      clarifications: [
        {
          id: 'clarify-unknown-site',
          prompt: tr(
            uiLang,
            `Nudge will not invent a URL for "${rawTarget}". Would you like to:`,
            `Nudge không tự bịa URL cho "${rawTarget}". Bạn muốn:`
          ),
          reason: 'unsafe_or_unknown_url',
          choices: [
            {
              id: 'search-site-on-web',
              label: tr(uiLang, `🌐 Search "${rawTarget}" on Google`, `🌐 Tìm "${rawTarget}" trên Google`),
              hint: tr(
                uiLang,
                'Open search results and pick the official link',
                'Mở trang kết quả và chọn đúng liên kết chính thức'
              ),
              browserAction: { ...fallbackSearch, requiresConfirmation: false },
            },
            {
              id: 'cancel-open-site',
              label: tr(uiLang, '📄 Stay on current page', '📄 Ở lại trang hiện tại'),
              confirmAction: 'cancel',
            },
          ],
        },
      ],
    };
  }

  // 4. Explicit Page Search (must stay scoped to current DOM; never force unrelated DOM click)
  const pageMatchPrefix = norm.match(PAGE_SEARCH_PREFIX_RE);
  const pageMatchSuffix = !pageMatchPrefix ? norm.match(PAGE_SEARCH_SUFFIX_RE) : null;
  if (pageMatchPrefix || pageMatchSuffix) {
    const normQuery = (pageMatchPrefix?.[1] ?? pageMatchSuffix?.[1] ?? '').trim();
    const query = extractRawSegmentMatchingNorm(trimmed, normQuery);
    const scopedGoal = query
      ? uiLang === 'vi'
        ? `tìm ${query}`
        : `search ${query}`
      : '__preset_search_filter__';
    const { plan: pagePlan, aiStatus: scopedAiStatus } = await resolveIntentWithFallbackWithStatus(
      scopedGoal,
      snapshot,
      adapter,
      uiLang,
      options
    );
    if (pageCanSatisfyPlan(pagePlan, snapshot, true)) {
      const hasReadyPageSearchStep = pagePlan.steps.some(
        (s) =>
          s.status === 'ready' &&
          (s.type === 'set_option' ||
            (s.type === 'fill_input' && Boolean(s.suggestedValue?.trim())))
      );
      const shouldStripUncertainClarification =
        (hasReadyPageSearchStep || pagePlan.resultPreviewIds.length > 0) &&
        !(searchInfo.isSerp && pagePlan.resultPreviewIds.length === 0) &&
        pagePlan.clarifications.some((c) => c.id === 'clarify-uncertain-search');
      const resolvedPagePlan = shouldStripUncertainClarification
        ? {
            ...pagePlan,
            confidence: Math.max(pagePlan.confidence, 0.85),
            clarifications: pagePlan.clarifications.filter(
              (c) => c.id !== 'clarify-uncertain-search'
            ),
          }
        : pagePlan;
      return {
        routeKind: 'page_intent',
        explicitScope: 'page_search',
        rawGoal: trimmed,
        normalizedGoal: norm,
        reason: tr(
          uiLang,
          'Search / filter on the current page.',
          'Tìm kiếm/lọc ngay trên trang hiện tại.'
        ),
        confidence: resolvedPagePlan.confidence,
        pagePlan: resolvedPagePlan,
        clarifications: resolvedPagePlan.clarifications,
        aiStatus: scopedAiStatus ?? resolvedPagePlan.aiStatus ?? null,
      };
    }

    const fallbackAction = query
      ? buildWebSearchAction(query, {
          isProposalOnly: true,
          requiresConfirmation: true,
          preservedGoal: query,
          uiLang,
        })
      : undefined;

    return {
      routeKind: 'ambiguous_or_unsupported',
      explicitScope: 'page_search',
      rawGoal: trimmed,
      normalizedGoal: norm,
      reason: tr(
        uiLang,
        'This page has no suitable search box or filter controls.',
        'Trang hiện tại không có ô tìm kiếm hoặc bộ lọc phù hợp.'
      ),
      confidence: 0.3,
      proposedBrowserFallback: fallbackAction,
      aiStatus: scopedAiStatus ?? null,
      clarifications: [
        {
          id: 'clarify-no-page-search',
          prompt: tr(
            uiLang,
            'This page has no built-in search input. What would you like to do?',
            'Trang này không có ô tìm kiếm nội bộ. Bạn muốn:'
          ),
          reason: 'unsupported_on_page',
          choices: [
            ...(fallbackAction
              ? [
                  {
                    id: 'propose-web-search',
                    label: tr(
                      uiLang,
                      `🌐 Search "${query}" on Web`,
                      `🌐 Tìm "${query}" trên Web`
                    ),
                    hint: tr(
                      uiLang,
                      'Switch to browser search and preserve your goal',
                      'Chuyển sang tìm kiếm trên trình duyệt và giữ nguyên mục tiêu'
                    ),
                    browserAction: { ...fallbackAction, requiresConfirmation: false },
                  },
                ]
              : []),
            ...buildGoalPresets(snapshot, uiLang)
              .slice(0, 2)
              .map((p) => ({
                id: `fallback-${p.id}`,
                label: `${p.icon} ${p.label}`,
                hint: p.hint,
                resolvedGoal: p.goalText,
              })),
          ],
        },
      ],
    };
  }

  // 4.5 Search-engine homepage & SERP dedicated routing (fresh search vs pagination/result-nav)
  if (searchInfo.isSearchEngine) {
    const searchEngineDecision = routeSearchEngineGoal(
      trimmed,
      norm,
      snapshot,
      searchInfo,
      uiLang
    );
    if (searchEngineDecision) {
      return searchEngineDecision;
    }
  }

  // 5. Auto scope: evaluate deterministic first; invoke hybrid semantic adapter only when beneficial
  const deterministicPlan = compileDeterministicIntent(trimmed, snapshot, uiLang);
  let pagePlan = deterministicPlan;
  let aiStatus: LlmResolutionStatus | undefined;
  const isUnspecifiedChoiceAsk = UNSPECIFIED_OPTION_GOAL_RE.test(norm);

  if (adapter && evaluateLlmInvocationNeed(trimmed, deterministicPlan, snapshot)) {
    if (isSensitivePageForLlm(snapshot).sensitive) {
      if (!adapter.isMock) {
        aiStatus = {
          usedAi: false,
          fallbackActive: true,
          reason: 'privacy_blocked',
          recordedAt: Date.now(),
        };
      }
    } else if (typeof adapter.resolveSemantic === 'function') {
      try {
        const semRes = await adapter.resolveSemantic({
          rawGoal: scrubOutboundPii(trimmed),
          catalog: redactDomSnapshotForLLM(snapshot),
          signal: options?.signal,
          timeoutMs: options?.timeoutMs,
        });
        if (options?.signal?.aborted) {
          throw createAbortError();
        }
        const adapterStatus = adapter.getLastResolutionStatus?.() ?? undefined;
        if (semRes) {
          const successStatus: LlmResolutionStatus =
            adapterStatus && !adapterStatus.fallbackActive
              ? adapterStatus
              : {
                  usedAi: true,
                  fallbackActive: false,
                  recordedAt: Date.now(),
                };
          const explicitCrossBrandOrOffsite =
            isOffSiteSearchGoal(trimmed, snapshot) ||
            /\b(vs\.?|versus|compare|so sanh|review|danh gia)\b/.test(norm);
          const verifiedOnPageCatalogMatch =
            deterministicPlan.taskFamily === 'search_filter' &&
            hasPageContextMatchForGoal(trimmed, snapshot) &&
            !explicitCrossBrandOrOffsite;

          if (semRes.routeHint === 'browser_intent' && !verifiedOnPageCatalogMatch) {
            const semQueryCheck = isActionableWebQuery(semRes.proposedWebSearchQuery ?? trimmed);
            if (semQueryCheck.actionable) {
              const proposedSearch = buildWebSearchAction(semQueryCheck.query, {
                isProposalOnly: true,
                requiresConfirmation: true,
                preservedGoal: semQueryCheck.query,
                uiLang,
              });
              return {
                routeKind: 'browser_intent',
                explicitScope: 'auto',
                rawGoal: trimmed,
                normalizedGoal: norm,
                reason: tr(
                  uiLang,
                  `Semantic analysis indicates "${semQueryCheck.query}" is outside this page. Suggesting Web search.`,
                  `Phân tích ngữ nghĩa cho thấy "${semQueryCheck.query}" là tìm kiếm ngoài phạm vi trang. Đề xuất tìm trên Web.`
                ),
                confidence: Math.max(0.75, semRes.semantic?.confidence ?? 0.78),
                browserAction: proposedSearch,
                proposedBrowserFallback: proposedSearch,
                aiStatus: successStatus,
                clarifications: [
                  {
                    id: 'clarify-propose-web-search',
                    prompt: tr(
                      uiLang,
                      `This page cannot satisfy "${semQueryCheck.query}". Search on the Web?`,
                      `Trang này không đáp ứng "${semQueryCheck.query}". Bạn muốn tìm trên Web?`
                    ),
                    reason: 'unsupported_on_page',
                    choices: [
                      {
                        id: 'confirm-proposed-web-search',
                        label: tr(
                          uiLang,
                          `🌐 Search Web: "${semQueryCheck.query}"`,
                          `🌐 Tìm trên Web: "${semQueryCheck.query}"`
                        ),
                        hint: tr(
                          uiLang,
                          'Open Google search and keep goal for results page',
                          'Mở tìm kiếm Google và giữ mục tiêu cho trang kết quả'
                        ),
                        browserAction: { ...proposedSearch, requiresConfirmation: false },
                        confirmAction: 'confirm',
                      },
                      ...buildFallbackStayChoices(semQueryCheck.query, snapshot, uiLang, true),
                    ],
                  },
                ],
              };
            }
          }

          if (semRes.routeHint === 'browser_intent' && verifiedOnPageCatalogMatch && semRes.semantic) {
            const coercedOnPage = {
              ...semRes,
              routeHint: 'page_intent' as const,
            };
            const compiled = compileSemanticIntentPlan(trimmed, snapshot, coercedOnPage, uiLang);
            if (compiled.steps.length > 0 || compiled.clarifications.length > 0) {
              aiStatus = successStatus;
              pagePlan = { ...compiled, aiStatus: successStatus };
            }
          }

          if (
            semRes.routeHint !== 'browser_intent' &&
            (semRes.semantic || semRes.rankedActions.length > 0)
          ) {
            const isUnsupportedOffSite =
              semRes.routeHint === 'ambiguous_or_unsupported' &&
              ((explicitCrossBrandOrOffsite &&
                (semRes.semantic?.clarification?.reason === 'unsupported_on_page' ||
                  !hasPageContextMatchForGoal(trimmed, snapshot))) ||
                (semRes.semantic?.clarification?.reason === 'unsupported_on_page' &&
                  !hasPageContextMatchForGoal(trimmed, snapshot)));
            if (isUnsupportedOffSite) {
              const candidateQuery =
                semRes.proposedWebSearchQuery ?? extractCoreGoalForRegrounding(trimmed);
              const offSiteCheck = isActionableWebQuery(candidateQuery);
              if (offSiteCheck.actionable) {
                const proposedSearch = buildWebSearchAction(offSiteCheck.query, {
                  isProposalOnly: true,
                  requiresConfirmation: true,
                  preservedGoal: offSiteCheck.query,
                  uiLang,
                });
                return {
                  routeKind: 'browser_intent',
                  explicitScope: 'auto',
                  rawGoal: trimmed,
                  normalizedGoal: norm,
                  reason: tr(
                    uiLang,
                    `This page cannot satisfy "${offSiteCheck.query}". Suggesting Web search.`,
                    `Trang này không đáp ứng "${offSiteCheck.query}". Đề xuất tìm trên Web.`
                  ),
                  confidence: Math.max(0.75, semRes.semantic?.confidence ?? 0.78),
                  browserAction: proposedSearch,
                  proposedBrowserFallback: proposedSearch,
                  aiStatus: successStatus,
                  clarifications: [
                    {
                      id: 'clarify-propose-web-search',
                      prompt: tr(
                        uiLang,
                        `This page cannot satisfy "${offSiteCheck.query}". Search on the Web?`,
                        `Trang này không đáp ứng "${offSiteCheck.query}". Bạn muốn tìm trên Web?`
                      ),
                      reason: 'unsupported_on_page',
                      choices: [
                        {
                          id: 'confirm-proposed-web-search',
                          label: tr(
                            uiLang,
                            `🌐 Search Web: "${offSiteCheck.query}"`,
                            `🌐 Tìm trên Web: "${offSiteCheck.query}"`
                          ),
                          hint: tr(
                            uiLang,
                            'Open Google search and keep goal for results page',
                            'Mở tìm kiếm Google và giữ mục tiêu cho trang kết quả'
                          ),
                          browserAction: { ...proposedSearch, requiresConfirmation: false },
                          confirmAction: 'confirm',
                        },
                        ...buildFallbackStayChoices(offSiteCheck.query, snapshot, uiLang, true),
                      ],
                    },
                  ],
                };
              }
            }

            const compiled = compileSemanticIntentPlan(trimmed, snapshot, semRes, uiLang);
            if (compiled.steps.length > 0 || compiled.clarifications.length > 0) {
              aiStatus = successStatus;
              pagePlan = { ...compiled, aiStatus: successStatus };
            }
            if (isUnspecifiedChoiceAsk && semRes.routeHint !== 'ambiguous_or_unsupported') {
              const goalWords = new Set(norm.split(/\s+/).filter((w) => w.length >= 3));
              const selects = snapshot.actions.filter(
                (a) => !a.disabled && a.kind === 'select' && a.options && a.options.length > 0
              );
              const targetSelect =
                selects.find((sel) =>
                  normalizeIntentText(sel.label)
                    .split(/\s+/)
                    .some((w) => w.length >= 4 && goalWords.has(w))
                ) ??
                selects.find((sel) => sel.fieldRole === 'sort') ??
                selects[0];
              const hasExplicitOptionMatch = targetSelect?.options?.some((o) => {
                if (o.disabled || o.index === 0) return false;
                const optWords = normalizeIntentText(o.label)
                  .split(/\s+/)
                  .filter((w) => w.length >= 4);
                return optWords.some((w) => goalWords.has(w));
              });
              if (targetSelect && targetSelect.options && !hasExplicitOptionMatch) {
                const choices = targetSelect.options
                  .filter((o) => !o.disabled)
                  .slice(0, 4)
                  .map((o, idx) => ({
                    id: `clar-unspec-${idx}-${targetSelect.nudgeId}-${o.index}`,
                    label: `${targetSelect.label}: ${o.label}`,
                    targetNudgeId: targetSelect.nudgeId,
                    optionIndex: o.index,
                    optionValue: o.value,
                    optionLabel: o.label,
                  }));
                if (choices.length > 0) {
                  return {
                    routeKind: 'ambiguous_or_unsupported',
                    explicitScope: 'auto',
                    rawGoal: trimmed,
                    normalizedGoal: norm,
                    reason: tr(
                      uiLang,
                      `Multiple options exist for "${targetSelect.label}". Choose which option you prefer.`,
                      `Có nhiều lựa chọn cho "${targetSelect.label}". Vui lòng chọn phương án bạn muốn.`
                    ),
                    confidence: 0.45,
                    aiStatus: successStatus,
                    clarifications: [
                      {
                        id: 'clarify-unspecified-option',
                        prompt: tr(
                          uiLang,
                          `Which "${targetSelect.label}" option would you like?`,
                          `Bạn muốn chọn phương án nào cho "${targetSelect.label}"?`
                        ),
                        reason: 'ambiguous_option',
                        choices,
                      },
                    ],
                  };
                }
              }
            }
            if (
              semRes.routeHint === 'ambiguous_or_unsupported' &&
              compiled.clarifications.length > 0
            ) {
              const fallbackCheck = isActionableWebQuery(trimmed);
              const fallbackAction = fallbackCheck.actionable
                ? buildWebSearchAction(fallbackCheck.query, {
                    isProposalOnly: true,
                    requiresConfirmation: true,
                    preservedGoal: fallbackCheck.query,
                    uiLang,
                  })
                : undefined;
              return {
                routeKind: 'ambiguous_or_unsupported',
                explicitScope: 'auto',
                rawGoal: trimmed,
                normalizedGoal: norm,
                reason:
                  compiled.summary ||
                  tr(uiLang, 'Choose an option on this page.', 'Cần làm rõ lựa chọn trên trang.'),
                confidence: compiled.confidence,
                proposedBrowserFallback: fallbackAction,
                aiStatus: successStatus,
                clarifications: compiled.clarifications,
              };
            }
          }
        }
        if (!aiStatus) {
          aiStatus =
            adapterStatus && adapterStatus.fallbackActive
              ? adapterStatus
              : !adapter.isMock
                ? {
                    usedAi: false,
                    fallbackActive: true,
                    reason: 'backend_error',
                    recordedAt: Date.now(),
                  }
                : undefined;
        }
      } catch (err) {
        if (isAbortError(err) || options?.signal?.aborted) {
          throw createAbortError();
        }
        aiStatus = classifyBackendErrorToResolutionStatus(err).status;
      }
    } else {
      const resolved = await resolveIntentWithFallbackWithStatus(
        trimmed,
        snapshot,
        adapter,
        uiLang,
        options
      );
      pagePlan = resolved.plan;
      aiStatus = resolved.aiStatus;
    }
  }

  if (pageCanSatisfyPlan(pagePlan, snapshot)) {
    const finalPlan = aiStatus
      ? attachFallbackUncertaintyClarification(pagePlan, snapshot, aiStatus, uiLang)
      : pagePlan;
    return {
      routeKind: 'page_intent',
      explicitScope: 'auto',
      rawGoal: trimmed,
      normalizedGoal: norm,
      reason: tr(
        uiLang,
        'Current page has DOM controls matching this goal.',
        'Trang hiện tại có thành phần DOM phù hợp với mục tiêu.'
      ),
      confidence: finalPlan.confidence,
      pagePlan: finalPlan,
      clarifications: finalPlan.clarifications,
      aiStatus: aiStatus ?? finalPlan.aiStatus ?? null,
    };
  }

  // Current website CANNOT satisfy the user's goal -> check if we can propose a clear browser search
  const queryCheck = isActionableWebQuery(trimmed);
  if (queryCheck.actionable) {
    const proposedSearch = buildWebSearchAction(queryCheck.query, {
      isProposalOnly: true,
      requiresConfirmation: true,
      preservedGoal: queryCheck.query,
      uiLang,
    });
    return {
      routeKind: 'browser_intent',
      explicitScope: 'auto',
      rawGoal: trimmed,
      normalizedGoal: norm,
      reason: tr(
        uiLang,
        `Page "${snapshot.title || snapshot.origin}" does not support "${queryCheck.query}". Suggesting Web search instead of forcing an unrelated DOM action.`,
        `Trang "${snapshot.title || snapshot.origin}" không đáp ứng được mục tiêu "${queryCheck.query}". Đề xuất tìm trên Web thay vì ép thao tác DOM không liên quan.`
      ),
      confidence: 0.72,
      browserAction: proposedSearch,
      proposedBrowserFallback: proposedSearch,
      aiStatus: aiStatus ?? null,
      clarifications: [
        {
          id: 'clarify-propose-web-search',
          prompt: tr(
            uiLang,
            `This page has no controls for "${queryCheck.query}". Search on the Web?`,
            `Trang này không có chức năng cho "${queryCheck.query}". Bạn muốn tìm trên Web?`
          ),
          reason: 'unsupported_on_page',
          choices: [
            {
              id: 'confirm-proposed-web-search',
              label: tr(
                uiLang,
                `🌐 Search Web: "${queryCheck.query}"`,
                `🌐 Tìm trên Web: "${queryCheck.query}"`
              ),
              hint: tr(
                uiLang,
                'Open Google search and preserve goal for results page',
                'Mở tìm kiếm Google và giữ mục tiêu cho trang kết quả'
              ),
              browserAction: { ...proposedSearch, requiresConfirmation: false },
              confirmAction: 'confirm',
            },
            ...buildFallbackStayChoices(queryCheck.query, snapshot, uiLang, true),
          ],
        },
      ],
    };
  }

  // Truly ambiguous / gibberish goal -> ask for clarification without forcing any action
  const presets = buildGoalPresets(snapshot, uiLang);
  return {
    routeKind: 'ambiguous_or_unsupported',
    explicitScope: 'auto',
    rawGoal: trimmed,
    normalizedGoal: norm,
    reason: tr(
      uiLang,
      'Goal is not clear enough for a page action or web search.',
      'Mục tiêu chưa đủ rõ để thực thi trên trang hoặc tìm kiếm web.'
    ),
    confidence: 0.22,
    aiStatus: aiStatus ?? null,
    clarifications: [
      {
        id: 'clarify-ambiguous-goal',
        prompt: tr(
          uiLang,
          `Unclear goal "${trimmed.slice(0, 32)}". Pick an option below:`,
          `Chưa hiểu rõ "${trimmed.slice(0, 32)}". Chọn hướng bên dưới:`
        ),
        reason: 'unknown_goal',
        choices: presets.map((p) => ({
          id: p.id,
          label: `${p.icon} ${p.label}`,
          hint: p.hint,
          resolvedGoal: p.goalText,
        })),
      },
    ],
  };
}
