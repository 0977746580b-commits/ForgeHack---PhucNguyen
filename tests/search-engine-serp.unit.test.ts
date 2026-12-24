import test from 'node:test';
import assert from 'node:assert/strict';
import {
  areSearchQueriesEquivalent,
  detectSerpOrdinalResultRequest,
  detectSerpPaginationRequest,
  getOrganicSerpResults,
  inspectSearchEnginePage,
} from '../src/shared/searchEngine';
import {
  analyzeInformationSeekingGoal,
  compileDeterministicIntent,
  hasPageContextMatchForGoal,
  redactDomSnapshotForLLM,
} from '../src/shared/intentCompiler';
import { extractCoreGoalForRegrounding, routeUserIntent } from '../src/shared/intentRouter';
import {
  isCrossNavIntentMatchingUrl,
  saveCrossNavIntent,
  loadCrossNavIntent,
  clearCrossNavIntent,
} from '../src/shared/storage';
import {
  MockLlmIntentAdapter,
  SecureBackendLlmAdapter,
  buildSecureBackendRequest,
} from '../src/shared/llmAdapter';
import {
  extractSemanticActions,
  findSafeSearchSubmitButton,
  getElementKind,
} from '../src/content/domExtractor';
import { buildIntentWorkspaceEntries, buildRoutingClarificationEntries } from '../src/content/restructurer';
import { VoiceInteractionCoordinator, type VoiceExecutionContext } from '../src/content/voiceCoordinator';
import { handleBackgroundMessage, type BackgroundDeps } from '../src/background/serviceWorker';
import { BrowserConfirmationStore } from '../src/background/intentAuthorization';
import { loadBackendConfig } from '../server/config';
import { buildGroqChatPayload, parseAndSanitizeGroqOutput } from '../server/groqProvider';
import type { DomActionDescriptor, DomSnapshot } from '../src/shared/intentTypes';
import type { VoiceTranscriptEnvelope } from '../src/shared/voiceTypes';

function makeGoogleSerpWikipediaSnapshot(options: {
  hostname?: string;
  includeVietnamInOrganicTitle?: boolean;
  includePreviousButton?: boolean;
} = {}): DomSnapshot {
  const host = options.hostname ?? 'www.google.com';
  const actions: DomActionDescriptor[] = [
    {
      nudgeId: 'g-q-textarea',
      kind: 'input',
      label: 'Search',
      rawLabel: 'Search',
      category: 'search',
      formId: 'form-google-search',
      fieldRole: 'search',
      filled: true,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'g-clear-btn',
      kind: 'button',
      label: 'Clear',
      rawLabel: 'Clear',
      category: 'navigation',
      serpRole: 'chrome',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'g-voice-btn',
      kind: 'button',
      label: 'Search by voice',
      rawLabel: 'Search by voice',
      category: 'navigation',
      serpRole: 'chrome',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'g-image-btn',
      kind: 'button',
      label: 'Search by image',
      rawLabel: 'Search by image',
      category: 'navigation',
      serpRole: 'chrome',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'g-tab-all',
      kind: 'tab',
      label: 'All',
      rawLabel: 'All',
      category: 'navigation',
      serpRole: 'chrome',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'g-tab-images',
      kind: 'link',
      label: 'Images',
      rawLabel: 'Images',
      category: 'navigation',
      serpRole: 'chrome',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'g-tab-news',
      kind: 'link',
      label: 'News',
      rawLabel: 'News',
      category: 'navigation',
      serpRole: 'chrome',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'g-tab-tools',
      kind: 'button',
      label: 'Tools',
      rawLabel: 'Tools',
      category: 'navigation',
      serpRole: 'chrome',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'g-sign-in',
      kind: 'link',
      label: 'Sign in',
      rawLabel: 'Sign in',
      category: 'navigation',
      serpRole: 'chrome',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'serp-r1',
      kind: 'link',
      label: 'Wikipedia',
      rawLabel: 'Wikipedia',
      category: 'content',
      serpRole: 'result',
      serpOrder: 1,
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'serp-r2',
      kind: 'link',
      label: options.includeVietnamInOrganicTitle
        ? 'Việt Nam – Wikipedia tiếng Việt'
        : 'Wikipedia tiếng Việt',
      rawLabel: options.includeVietnamInOrganicTitle
        ? 'Việt Nam – Wikipedia tiếng Việt'
        : 'Wikipedia tiếng Việt',
      category: 'content',
      serpRole: 'result',
      serpOrder: 2,
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'serp-r3',
      kind: 'link',
      label: 'Simple English Wikipedia, the free encyclopedia',
      rawLabel: 'Simple English Wikipedia, the free encyclopedia',
      category: 'content',
      serpRole: 'result',
      serpOrder: 3,
      filled: false,
      disabled: false,
      isRisky: false,
    },
    // Incidental related searches, People Also Ask, & footer distractors
    {
      nudgeId: 'serp-rel-1',
      kind: 'link',
      label: 'wikipedia viet nam',
      rawLabel: 'wikipedia viet nam',
      category: 'other',
      serpRole: 'suggestion',
      hint: 'Related searches',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'serp-rel-2',
      kind: 'link',
      label: 'vietnam wikipedia',
      rawLabel: 'vietnam wikipedia',
      category: 'other',
      serpRole: 'suggestion',
      hint: 'Related searches',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'serp-paa-1',
      kind: 'button',
      label: 'Is Wikipedia blocked in Vietnam?',
      rawLabel: 'Is Wikipedia blocked in Vietnam?',
      category: 'other',
      serpRole: 'suggestion',
      hint: 'People also ask',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'serp-footer-vn',
      kind: 'link',
      label: 'Vietnam',
      rawLabel: 'Vietnam',
      category: 'other',
      serpRole: 'chrome',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    // Pagination controls
    ...(options.includePreviousButton
      ? [
          {
            nudgeId: 'serp-pag-prev',
            kind: 'link' as const,
            label: 'Previous',
            rawLabel: 'Previous',
            category: 'navigation' as const,
            serpRole: 'pagination' as const,
            filled: false,
            disabled: false,
            isRisky: false,
          },
        ]
      : []),
    {
      nudgeId: 'serp-pag-2',
      kind: 'link',
      label: 'Page 2',
      rawLabel: '2',
      category: 'navigation',
      serpRole: 'pagination',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'serp-pag-next',
      kind: 'link',
      label: 'Next',
      rawLabel: 'Next',
      category: 'navigation',
      serpRole: 'pagination',
      filled: false,
      disabled: false,
      isRisky: false,
    },
  ];

  return {
    snapshotId: 'snap-google-serp-wiki',
    tabScopeId: 'tab-google-1',
    url: `https://${host}/search?q=wikipedia`,
    origin: `https://${host}`,
    pathname: '/search',
    title: 'wikipedia - Tìm trên Google',
    capturedAt: 10_000,
    headings: ['Search Results', 'Wikipedia', 'People also ask', 'Related searches'],
    actions,
  };
}

function makeGoogleHomepageSnapshot(hostname = 'www.google.com'): DomSnapshot {
  return {
    snapshotId: 'snap-google-home',
    tabScopeId: 'tab-google-1',
    url: `https://${hostname}/`,
    origin: `https://${hostname}`,
    pathname: '/',
    title: 'Google',
    capturedAt: 10_100,
    headings: ['Google'],
    actions: [
      {
        nudgeId: 'gh-q-textarea',
        kind: 'input',
        label: 'Search',
        rawLabel: 'Search',
        category: 'search',
        formId: 'form-gh',
        fieldRole: 'search',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'gh-submit',
        kind: 'button',
        label: 'Google Search',
        rawLabel: 'Google Search',
        category: 'search',
        formId: 'form-gh',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'gh-voice',
        kind: 'button',
        label: 'Search by voice',
        rawLabel: 'Search by voice',
        category: 'navigation',
        serpRole: 'chrome',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'gh-images',
        kind: 'link',
        label: 'Images',
        rawLabel: 'Images',
        category: 'navigation',
        serpRole: 'chrome',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'gh-signin',
        kind: 'link',
        label: 'Sign in',
        rawLabel: 'Sign in',
        category: 'navigation',
        serpRole: 'chrome',
        filled: false,
        disabled: false,
        isRisky: false,
      },
    ],
  };
}

function makeGoogleSerpVietnamSnapshot(hostname = 'www.google.com.vn'): DomSnapshot {
  return {
    snapshotId: 'snap-google-serp-vn',
    tabScopeId: 'tab-google-1',
    url: `https://${hostname}/search?q=Vi%E1%BB%87t+Nam&oq=Vi%E1%BB%87t+Nam`,
    origin: `https://${hostname}`,
    pathname: '/search',
    title: 'Việt Nam - Google Search',
    capturedAt: 20_000,
    headings: ['Search Results', 'Vietnam - Wikipedia'],
    actions: [
      {
        nudgeId: 'gvn-q',
        kind: 'input',
        label: 'Search',
        rawLabel: 'Search',
        category: 'search',
        formId: 'form-gvn',
        fieldRole: 'search',
        filled: true,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'gvn-r1',
        kind: 'link',
        label: 'Vietnam - Wikipedia',
        rawLabel: 'Vietnam - Wikipedia',
        category: 'content',
        serpRole: 'result',
        serpOrder: 1,
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'gvn-r2',
        kind: 'link',
        label: 'Cổng Thông tin điện tử Chính phủ Việt Nam',
        rawLabel: 'Cổng Thông tin điện tử Chính phủ Việt Nam',
        category: 'content',
        serpRole: 'result',
        serpOrder: 2,
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'gvn-rel',
        kind: 'link',
        label: 'bicycles in vietnam',
        rawLabel: 'bicycles in vietnam',
        category: 'other',
        serpRole: 'suggestion',
        hint: 'Related searches',
        filled: false,
        disabled: false,
        isRisky: false,
      },
    ],
  };
}

function makeWikipediaPageSnapshot(lang: 'en' | 'vi' = 'en'): DomSnapshot {
  const isVi = lang === 'vi';
  return {
    snapshotId: `snap-wiki-${lang}`,
    tabScopeId: 'tab-wiki-1',
    url: isVi
      ? 'https://vi.wikipedia.org/wiki/Trang_Ch%C3%ADnh'
      : 'https://en.wikipedia.org/wiki/Main_Page',
    origin: isVi ? 'https://vi.wikipedia.org' : 'https://en.wikipedia.org',
    pathname: isVi ? '/wiki/Trang_Ch%C3%ADnh' : '/wiki/Main_Page',
    title: isVi ? 'Wikipedia, bách khoa toàn thư mở' : 'Wikipedia, the free encyclopedia',
    capturedAt: 30_000,
    headings: [isVi ? 'Trang Chính' : 'Welcome to Wikipedia'],
    actions: [
      {
        nudgeId: 'wiki-search',
        kind: 'input',
        label: isVi ? 'Tìm kiếm trên Wikipedia' : 'Search Wikipedia',
        rawLabel: isVi ? 'Tìm kiếm trên Wikipedia' : 'Search Wikipedia',
        category: 'search',
        formId: 'searchform',
        fieldRole: 'search',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'wiki-search-btn',
        kind: 'button',
        label: isVi ? 'Tìm kiếm' : 'Search',
        rawLabel: isVi ? 'Tìm kiếm' : 'Search',
        category: 'search',
        formId: 'searchform',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'wiki-about',
        kind: 'link',
        label: isVi ? 'Giới thiệu' : 'About Wikipedia',
        rawLabel: isVi ? 'Giới thiệu' : 'About Wikipedia',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
    ],
  };
}

test('Google SERP (?q=wikipedia): EN/VI informational goals execute fresh web_search and ignore incidental/related matches', async () => {
  const serpSnap = makeGoogleSerpWikipediaSnapshot();
  const serpSnapWithVietnamHit = makeGoogleSerpWikipediaSnapshot({
    includeVietnamInOrganicTitle: true,
  });

  // Ensure deterministic compiler / page-context match does NOT falsely treat off-query SERP as matching
  assert.equal(hasPageContextMatchForGoal('Cho tôi thông tin về Việt Nam', serpSnap), false);
  assert.equal(hasPageContextMatchForGoal('Tell me about Vietnam', serpSnap), false);
  assert.equal(hasPageContextMatchForGoal('Cho tôi thông tin về Việt Nam', serpSnapWithVietnamHit), false);

  let backendCalls = 0;
  const mockLiveAdapter = new SecureBackendLlmAdapter(
    {
      liveCallsEnabled: true,
      userConsentGranted: true,
      backendProxyUrl: 'https://api.nudge.example.test/v1/intent',
      minIntervalMs: 0,
      dailyRequestCap: 50,
    },
    async () => {
      backendCalls += 1;
      throw new Error('should_not_call_llm_for_clear_serp_fresh_search');
    }
  );
  const mockOfflineAdapter = new MockLlmIntentAdapter();

  // Exact reported repro: ?q=wikipedia + "Cho tôi thông tin về Việt Nam"
  for (const [label, adapter] of [
    ['no-adapter', undefined],
    ['mock-adapter', mockOfflineAdapter],
    ['live-adapter-without-waste', mockLiveAdapter],
  ] as const) {
    const d = await routeUserIntent('Cho tôi thông tin về Việt Nam', serpSnap, adapter, 'vi');
    assert.equal(d.routeKind, 'browser_intent', `${label}: must route to browser_intent`);
    assert.equal(d.browserAction?.kind, 'web_search', `${label}: must use web_search`);
    assert.equal(d.browserAction?.query, 'Việt Nam', `${label}: clean Vietnamese topic`);
    assert.equal(d.browserAction?.preservedGoal, 'Việt Nam');
    assert.equal(d.browserAction?.targetUrl, 'https://www.google.com/search?q=Vi%E1%BB%87t+Nam');
    assert.equal(d.browserAction?.isProposalOnly, false, `${label}: direct executable web_search`);
    assert.equal(d.browserAction?.requiresConfirmation, false, `${label}: no confirmation block`);
  }
  assert.equal(backendCalls, 0, 'Fresh SERP web_search resolves deterministically without wasting quota');

  // Even when an organic SERP title or suggestion contains "Việt Nam", informational goals still run fresh search
  const dWithHit = await routeUserIntent(
    'Cho tôi thông tin về Việt Nam',
    serpSnapWithVietnamHit,
    undefined,
    'vi'
  );
  assert.equal(dWithHit.routeKind, 'browser_intent');
  assert.equal(dWithHit.browserAction?.kind, 'web_search');
  assert.equal(dWithHit.browserAction?.query, 'Việt Nam');

  // Bare topic "Việt Nam" on ?q=wikipedia must also search fresh rather than clicking "Việt Nam – Wikipedia tiếng Việt"
  const dBareTopic = await routeUserIntent('Việt Nam', serpSnapWithVietnamHit, undefined, 'vi');
  assert.equal(dBareTopic.routeKind, 'browser_intent');
  assert.equal(dBareTopic.browserAction?.kind, 'web_search');
  assert.equal(dBareTopic.browserAction?.query, 'Việt Nam');

  // English & Vietnamese phrasings on SERP ?q=wikipedia
  const cases: Array<{ goal: string; lang: 'en' | 'vi'; expectedQuery: string }> = [
    { goal: 'Tell me about Vietnam', lang: 'en', expectedQuery: 'Vietnam' },
    { goal: 'Give me some information about Vietnam', lang: 'en', expectedQuery: 'Vietnam' },
    { goal: 'What is quantum computing?', lang: 'en', expectedQuery: 'quantum computing' },
    { goal: 'Search for Python tutorials', lang: 'en', expectedQuery: 'Python tutorials' },
    { goal: 'Search about Vietnam', lang: 'en', expectedQuery: 'Vietnam' },
    { goal: 'Tìm kiếm cho tôi thông tin về lịch sử Hà Nội', lang: 'vi', expectedQuery: 'lịch sử Hà Nội' },
    { goal: 'Tìm về Việt Nam', lang: 'vi', expectedQuery: 'Việt Nam' },
  ];
  for (const tc of cases) {
    const decision = await routeUserIntent(tc.goal, serpSnap, undefined, tc.lang);
    assert.equal(decision.routeKind, 'browser_intent', `${tc.goal} -> browser_intent`);
    assert.equal(decision.browserAction?.kind, 'web_search', `${tc.goal} -> web_search`);
    assert.equal(decision.browserAction?.query, tc.expectedQuery, `${tc.goal} -> query`);
    assert.equal(decision.browserAction?.isProposalOnly, false);
    assert.equal(decision.browserAction?.requiresConfirmation, false);
  }
});

test('Voice pipeline parity on Google SERP (?q=wikipedia) triggers web_search for EN/VI info goals', async () => {
  const serpSnap = makeGoogleSerpWikipediaSnapshot();
  const executedBrowserActions: Array<{ kind: string; query?: string }> = [];
  const appliedGoals: string[] = [];

  const ctx: VoiceExecutionContext = {
    enabled: true,
    sleeping: false,
    tabScopeId: serpSnap.tabScopeId,
    currentUrl: serpSnap.url,
    activeSessionId: 'sess-serp-1',
    activeVoiceMode: 'intent',
    uiLang: 'vi',
    viewMode: 'home',
    focusIndex: 0,
    confirmGateOpenedAt: 0,
    hasSelectedDictationTarget: false,
    selectedDictationTargetConnected: false,
    selectedDictationTargetSensitive: false,
    selectedDictationTargetReadOnly: false,
    selectedDictationTargetNudgeId: null,
    currentSnapshotId: serpSnap.snapshotId,
  };

  const coord = new VoiceInteractionCoordinator({
    onSetIntentGoal: async (goal) => {
      appliedGoals.push(goal);
      const decision = await routeUserIntent(goal, serpSnap, undefined, 'vi');
      if (decision.routeKind === 'browser_intent' && decision.browserAction) {
        executedBrowserActions.push({
          kind: decision.browserAction.kind,
          query: decision.browserAction.query,
        });
      }
    },
    onMotionCommand: () => {},
    onOpenIntentPicker: () => {},
    onClearIntent: () => {},
    onConfirmRisky: async () => false,
    onStopListening: () => {},
    onSwitchVoiceMode: () => {},
    onDictateText: async () => false,
    onNotify: () => {},
  });

  const envVi: VoiceTranscriptEnvelope = {
    utteranceId: 'utt-serp-vi-1',
    transcript: 'Cho tôi thông tin về Việt Nam',
    confidence: 0.95,
    isFinal: true,
    language: 'vi-VN',
    mode: 'intent',
    sessionId: 'sess-serp-1',
    targetTabScopeId: serpSnap.tabScopeId,
    targetUrl: serpSnap.url,
    capturedAt: 1000,
    speechEndedAt: 1001,
    finalizedAt: 1001,
  };
  const outVi = await coord.processEnvelope(envVi, ctx, 1005);
  assert.equal(outVi.accepted, true);

  const envEn: VoiceTranscriptEnvelope = {
    utteranceId: 'utt-serp-en-1',
    transcript: 'Tell me about bicycles',
    confidence: 0.95,
    isFinal: true,
    language: 'en-US',
    mode: 'intent',
    sessionId: 'sess-serp-1',
    targetTabScopeId: serpSnap.tabScopeId,
    targetUrl: serpSnap.url,
    capturedAt: 5000,
    speechEndedAt: 5001,
    finalizedAt: 5001,
  };
  const outEn = await coord.processEnvelope(envEn, { ...ctx, uiLang: 'en' }, 5005);
  assert.equal(outEn.accepted, true);

  assert.deepEqual(appliedGoals, ['Cho tôi thông tin về Việt Nam', 'Tell me about bicycles']);
  assert.deepEqual(executedBrowserActions, [
    { kind: 'web_search', query: 'Việt Nam' },
    { kind: 'web_search', query: 'bicycles' },
  ]);
});

test('Google Homepage (/ and /webhp): fresh searches execute web_search while explicit UI controls navigate on page', async () => {
  const homeSnap = makeGoogleHomepageSnapshot('www.google.com');
  const homeVn = makeGoogleHomepageSnapshot('www.google.com.vn');

  assert.equal(inspectSearchEnginePage(homeSnap).isHomepage, true);
  assert.equal(inspectSearchEnginePage(homeSnap).isSerp, false);
  assert.equal(inspectSearchEnginePage('https://www.google.com.vn/webhp').isHomepage, true);
  assert.equal(inspectSearchEnginePage('https://mail.google.com/mail/u/0/').isSearchEngine, false);
  assert.equal(inspectSearchEnginePage('https://docs.google.com/document/').isSearchEngine, false);
  assert.equal(inspectSearchEnginePage('https://scholar.google.com/').isSearchEngine, false);

  for (const [goal, expectedQuery, snap] of [
    ['Cho tôi thông tin về Việt Nam', 'Việt Nam', homeVn],
    ['Tell me about Vietnam', 'Vietnam', homeSnap],
    ['What is climate change?', 'climate change', homeSnap],
    ['bàn phím cơ', 'bàn phím cơ', homeSnap],
  ] as const) {
    const decision = await routeUserIntent(goal, snap, undefined, 'en');
    assert.equal(decision.routeKind, 'browser_intent', `${goal} on Google home -> browser_intent`);
    assert.equal(decision.browserAction?.kind, 'web_search');
    assert.equal(decision.browserAction?.query, expectedQuery);
    assert.equal(decision.browserAction?.isProposalOnly, false);
    assert.equal(decision.browserAction?.requiresConfirmation, false);
  }

  // Explicit Google Homepage controls still navigate cleanly
  const openImages = await routeUserIntent('open Images', homeSnap, undefined, 'en');
  assert.equal(openImages.routeKind, 'page_intent');
  assert.equal(openImages.pagePlan?.steps[0]?.type, 'trigger_action');
  assert.equal(openImages.pagePlan?.steps[0]?.targetNudgeId, 'gh-images');

  const bareImages = await routeUserIntent('Images', homeSnap, undefined, 'en');
  assert.equal(bareImages.routeKind, 'page_intent');
  assert.equal(bareImages.pagePlan?.steps[0]?.targetNudgeId, 'gh-images');

  const signIn = await routeUserIntent('open Sign in', homeSnap, undefined, 'en');
  assert.equal(signIn.routeKind, 'page_intent');
  assert.equal(signIn.pagePlan?.steps[0]?.targetNudgeId, 'gh-signin');
});

test('Successive unrelated search requests, cross-nav state, country TLD redirects, and stale cleanup', async () => {
  const store = new Map<string, unknown>();
  const prevChrome = (globalThis as { chrome?: unknown }).chrome;
  (globalThis as { chrome?: unknown }).chrome = {
    storage: {
      local: {
        get: async (k: string) => ({ [k]: store.get(k) }),
        set: async (obj: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(obj)) store.set(k, v);
        },
        remove: async (k: string) => {
          store.delete(k);
        },
      },
    },
  };

  try {
    let currentTabUrl = 'https://www.google.com/search?q=wikipedia';
    const tabsApi = {
      get: async (tabId: number) => ({ id: tabId, url: currentTabUrl, windowId: 1, index: 0 }),
      update: async (_tabId: number, props: { url?: string; active?: boolean }) => {
        if (props.url) currentTabUrl = props.url;
        return { id: 1, url: currentTabUrl };
      },
      create: async (props: { url?: string }) => ({ id: 2, url: props.url }),
      query: async () => [{ id: 1, url: currentTabUrl, windowId: 1, index: 0 }],
      goBack: async () => {},
      goForward: async () => {},
      reload: async () => {},
      remove: async () => {},
    };
    const deps: BackgroundDeps = {
      runtimeId: 'ext-nudge-test',
      extensionBaseUrl: 'chrome-extension://ext-nudge-test/',
      confirmationStore: new BrowserConfirmationStore(),
      tabsApi,
    };
    const sender = { id: 'ext-nudge-test', tab: { id: 1, url: currentTabUrl, windowId: 1, index: 0 } };

    // 1. On SERP ?q=wikipedia -> "Cho tôi thông tin về Việt Nam" -> EXECUTE_BROWSER_INTENT saves cross-nav
    const serpWiki = makeGoogleSerpWikipediaSnapshot();
    const d1 = await routeUserIntent('Cho tôi thông tin về Việt Nam', serpWiki, undefined, 'vi');
    assert.equal(d1.routeKind, 'browser_intent');
    const exec1 = (await handleBackgroundMessage(
      {
        type: 'EXECUTE_BROWSER_INTENT',
        browserAction: d1.browserAction,
        useMockAiFallback: false,
      },
      sender,
      deps
    )) as { ok: boolean };
    assert.equal(exec1.ok, true);
    assert.equal(currentTabUrl, 'https://www.google.com/search?q=Vi%E1%BB%87t+Nam');

    // Simulate country TLD redirect (google.com -> google.com.vn with extra oq param)
    currentTabUrl = 'https://www.google.com.vn/search?q=Vi%E1%BB%87t+Nam&oq=Vi%E1%BB%87t+Nam';
    const regroundRes = (await handleBackgroundMessage(
      { type: 'GET_CROSS_NAV_INTENT' },
      { id: 'ext-nudge-test', tab: { id: 1, url: currentTabUrl, windowId: 1, index: 0 } },
      deps
    )) as { ok: boolean; crossNavIntent: { preservedGoal: string; regroundedCount: number } | null };
    assert.equal(regroundRes.ok, true);
    assert.ok(regroundRes.crossNavIntent, 'Country TLD redirect with matching query preserves cross-nav goal');
    assert.equal(regroundRes.crossNavIntent?.preservedGoal, 'Việt Nam');

    // Re-grounding on SERP B (?q=Việt+Nam) must display organic results without triggering infinite web_search loop
    const serpVn = makeGoogleSerpVietnamSnapshot('www.google.com.vn');
    const coreGoal = extractCoreGoalForRegrounding(regroundRes.crossNavIntent!.preservedGoal);
    const dReground = await routeUserIntent(coreGoal, serpVn, undefined, 'vi');
    assert.equal(dReground.routeKind, 'page_intent');
    assert.ok(dReground.pagePlan?.resultPreviewIds.includes('gvn-r1'));
    assert.ok(!dReground.pagePlan?.resultPreviewIds.includes('gvn-rel'));

    // 2. Immediately request an unrelated topic on SERP B -> executes new web_search (NOT scoped to Việt Nam results)
    const d2 = await routeUserIntent('Tell me about bicycles', serpVn, undefined, 'en');
    assert.equal(d2.routeKind, 'browser_intent');
    assert.equal(d2.browserAction?.kind, 'web_search');
    assert.equal(d2.browserAction?.query, 'bicycles');
    assert.equal(d2.browserAction?.targetUrl, 'https://www.google.com/search?q=bicycles');

    // 3. Stale query protection: cross-nav saved for ?q=bicycles must NOT match ?q=wikipedia or Google Homepage /
    await saveCrossNavIntent({
      id: 'cnav-bicycles',
      preservedGoal: 'bicycles',
      rawGoal: 'bicycles',
      routeKind: 'browser_intent',
      browserActionKind: 'web_search',
      tabId: 1,
      targetUrl: 'https://www.google.com/search?q=bicycles',
      status: 'pending_navigation',
    });
    const storedForTab = await loadCrossNavIntent(1);
    assert.ok(storedForTab);
    assert.equal(isCrossNavIntentMatchingUrl(storedForTab!, 'https://www.google.com/'), false);
    assert.equal(isCrossNavIntentMatchingUrl(storedForTab!, 'https://www.google.com/search?q=wikipedia'), false);
    assert.equal(
      isCrossNavIntentMatchingUrl(storedForTab!, 'https://www.google.com.vn/search?q=bicycles&hl=vi'),
      true
    );

    // GET_CROSS_NAV_INTENT clears stale entry when tab moved to unrelated query
    currentTabUrl = 'https://www.google.com/search?q=cars';
    const staleRes = (await handleBackgroundMessage(
      { type: 'GET_CROSS_NAV_INTENT' },
      { id: 'ext-nudge-test', tab: { id: 1, url: currentTabUrl, windowId: 1, index: 0 } },
      deps
    )) as { ok: boolean; crossNavIntent: unknown };
    assert.equal(staleRes.crossNavIntent, null);
    assert.equal(await loadCrossNavIntent(1), null);

    // 4. open_website without preservedGoal clears previous cross-nav state
    await saveCrossNavIntent({
      id: 'cnav-to-clear',
      preservedGoal: 'bicycles',
      rawGoal: 'bicycles',
      routeKind: 'browser_intent',
      browserActionKind: 'web_search',
      tabId: 1,
      targetUrl: 'https://www.google.com/search?q=bicycles',
      status: 'pending_navigation',
    });
    await handleBackgroundMessage(
      {
        type: 'EXECUTE_BROWSER_INTENT',
        browserAction: {
          kind: 'open_website',
          label: 'Open Wikipedia',
          targetUrl: 'https://en.wikipedia.org/',
          requiresConfirmation: false,
        },
      },
      { id: 'ext-nudge-test', tab: { id: 1, url: 'https://www.google.com/search?q=bicycles', windowId: 1, index: 0 } },
      deps
    );
    assert.equal(await loadCrossNavIntent(1), null);
    await clearCrossNavIntent(1);
  } finally {
    (globalThis as { chrome?: unknown }).chrome = prevChrome;
  }
});

test('SERP preserves explicit result navigation, pagination, browser history back, and current-page scoping', async () => {
  const serpPage1 = makeGoogleSerpWikipediaSnapshot();
  const serpPage2 = makeGoogleSerpWikipediaSnapshot({ includePreviousButton: true });

  // A. Explicit ordinal result navigation (EN + VI)
  const ordCases: Array<{ goal: string; snap: DomSnapshot; expectedId: string; lang: 'en' | 'vi' }> = [
    { goal: 'open first result', snap: serpPage1, expectedId: 'serp-r1', lang: 'en' },
    { goal: 'open top result', snap: serpPage1, expectedId: 'serp-r1', lang: 'en' },
    { goal: 'mở kết quả đầu tiên', snap: serpPage1, expectedId: 'serp-r1', lang: 'vi' },
    { goal: 'open second result', snap: serpPage1, expectedId: 'serp-r2', lang: 'en' },
    { goal: 'open result 2', snap: serpPage1, expectedId: 'serp-r2', lang: 'en' },
    { goal: 'mở kết quả thứ 2', snap: serpPage1, expectedId: 'serp-r2', lang: 'vi' },
    { goal: 'open last result', snap: serpPage1, expectedId: 'serp-r3', lang: 'en' },
    { goal: 'mở kết quả cuối cùng', snap: serpPage1, expectedId: 'serp-r3', lang: 'vi' },
  ];
  for (const tc of ordCases) {
    assert.ok(detectSerpOrdinalResultRequest(tc.goal), `Ordinal parser recognizes: ${tc.goal}`);
    const d = await routeUserIntent(tc.goal, tc.snap, undefined, tc.lang);
    assert.equal(d.routeKind, 'page_intent', `${tc.goal} -> page_intent`);
    assert.equal(d.pagePlan?.taskFamily, 'navigate');
    assert.equal(d.pagePlan?.steps[0]?.targetNudgeId, tc.expectedId, `${tc.goal} -> ${tc.expectedId}`);
  }

  // B. Explicit result title navigation (and curated site explicit vs visible organic result)
  const openOrganic = await routeUserIntent('open Wikipedia tiếng Việt', serpPage1, undefined, 'en');
  assert.equal(openOrganic.routeKind, 'page_intent');
  assert.equal(openOrganic.pagePlan?.steps[0]?.targetNudgeId, 'serp-r2');

  const openOrganicVi = await routeUserIntent('mở Wikipedia tiếng Việt', serpPage1, undefined, 'vi');
  assert.equal(openOrganicVi.routeKind, 'page_intent');
  assert.equal(openOrganicVi.pagePlan?.steps[0]?.targetNudgeId, 'serp-r2');

  const openFullTitleBare = await routeUserIntent('Wikipedia tiếng Việt', serpPage1, undefined, 'vi');
  assert.equal(openFullTitleBare.routeKind, 'page_intent');
  assert.equal(openFullTitleBare.pagePlan?.steps[0]?.targetNudgeId, 'serp-r2');

  // Explicit open website / URL still runs open_website
  const openExplicitSite = await routeUserIntent('open website wikipedia', serpPage1, undefined, 'en');
  assert.equal(openExplicitSite.routeKind, 'browser_intent');
  assert.equal(openExplicitSite.browserAction?.kind, 'open_website');

  // Explicit SERP header/tab controls stay reachable via explicit open or bare tab name
  const serpImages = await routeUserIntent('open Images', serpPage1, undefined, 'en');
  assert.equal(serpImages.routeKind, 'page_intent');
  assert.equal(serpImages.pagePlan?.steps[0]?.targetNudgeId, 'g-tab-images');

  const serpTools = await routeUserIntent('Tools', serpPage1, undefined, 'en');
  assert.equal(serpTools.routeKind, 'page_intent');
  assert.equal(serpTools.pagePlan?.steps[0]?.targetNudgeId, 'g-tab-tools');

  // C. SERP Pagination vs Browser Back/Forward
  const pagCases: Array<{ goal: string; snap: DomSnapshot; expectedId: string; lang: 'en' | 'vi' }> = [
    { goal: 'next page', snap: serpPage1, expectedId: 'serp-pag-next', lang: 'en' },
    { goal: 'trang tiếp', snap: serpPage1, expectedId: 'serp-pag-next', lang: 'vi' },
    { goal: 'page 2', snap: serpPage1, expectedId: 'serp-pag-2', lang: 'en' },
    { goal: 'trang 2', snap: serpPage1, expectedId: 'serp-pag-2', lang: 'vi' },
    { goal: 'previous page', snap: serpPage2, expectedId: 'serp-pag-prev', lang: 'en' },
    { goal: 'trang trước', snap: serpPage2, expectedId: 'serp-pag-prev', lang: 'vi' },
  ];
  for (const tc of pagCases) {
    assert.ok(detectSerpPaginationRequest(tc.goal), `Pagination parser recognizes: ${tc.goal}`);
    const d = await routeUserIntent(tc.goal, tc.snap, undefined, tc.lang);
    assert.equal(d.routeKind, 'page_intent', `${tc.goal} -> page_intent`);
    assert.equal(d.pagePlan?.steps[0]?.targetNudgeId, tc.expectedId);
  }

  for (const backGoal of ['browser back', 'lui trang', 'go back a page']) {
    assert.equal(detectSerpPaginationRequest(backGoal), null);
    const d = await routeUserIntent(backGoal, serpPage2, undefined, 'en');
    assert.equal(d.routeKind, 'browser_intent', `${backGoal} stays browser history back`);
    assert.equal(d.browserAction?.kind, 'tab_navigation');
    assert.equal(d.browserAction?.tabOperation, 'history_back');
  }

  // D. Requests explicitly scoped to the current SERP stay on page without triggering web_search
  for (const [goal, lang] of [
    ['search this page for tiếng Việt', 'en'],
    ['search within results for tiếng Việt', 'en'],
    ['tìm trong kết quả tiếng Việt', 'vi'],
  ] as const) {
    const d = await routeUserIntent(goal, serpPage1, undefined, lang);
    assert.equal(d.routeKind, 'page_intent', `${goal} stays page_intent`);
    assert.equal(d.explicitScope, 'page_search');
    assert.ok(d.pagePlan?.resultPreviewIds.includes('serp-r2'), `${goal} surfaces matching result`);
    assert.equal(d.pagePlan?.clarifications.length, 0);
  }

  // Scoped search for absent term stays scoped on page and preserves clarification instead of faking success
  const scopedMiss = await routeUserIntent(
    'search within results for astrophysics',
    serpPage1,
    undefined,
    'en'
  );
  assert.equal(scopedMiss.routeKind, 'page_intent');
  assert.equal(scopedMiss.explicitScope, 'page_search');
  assert.equal(scopedMiss.pagePlan?.resultPreviewIds.length, 0);
  assert.ok(
    scopedMiss.pagePlan?.clarifications.some((c) => c.id === 'clarify-uncertain-search'),
    'Missing match in scoped SERP search keeps clarify-uncertain-search'
  );

  // Verify organic SERP filter helper preserves serpOrder and excludes chrome/suggestions/pagination
  const organicIds = getOrganicSerpResults(serpPage1).map((a) => a.nudgeId);
  assert.deepEqual(organicIds, ['serp-r1', 'serp-r2', 'serp-r3']);
});

test('DOM extractor handles Google <textarea role="combobox">, helper buttons, #botstuff suggestions, and serpOrder', () => {
  class MiniDomEl {
    tagName: string;
    id = '';
    className = '';
    type = '';
    name = '';
    value = '';
    placeholder = '';
    disabled = false;
    readOnly = false;
    required = false;
    checked = false;
    href = '';
    textContent: string | null = '';
    attrs = new Map<string, string>();
    children: MiniDomEl[] = [];
    parentNode: MiniDomEl | null = null;

    constructor(tag: string) {
      this.tagName = tag.toUpperCase();
    }

    get parentElement(): MiniDomEl | null {
      return this.parentNode;
    }

    get isConnected(): boolean {
      let cur: MiniDomEl | null = this;
      while (cur) {
        if (cur.tagName === 'BODY') return true;
        cur = cur.parentNode;
      }
      return false;
    }

    setAttribute(k: string, v: string): void {
      this.attrs.set(k, v);
      if (k === 'id') this.id = v;
      if (k === 'class') this.className = v;
      if (k === 'name') this.name = v;
      if (k === 'type') this.type = v;
      if (k === 'href') this.href = v;
      if (k === 'placeholder') this.placeholder = v;
    }

    getAttribute(k: string): string | null {
      if (k === 'id' && this.id) return this.id;
      if (k === 'name' && this.name) return this.name;
      if (k === 'href' && this.href) return this.href;
      if (k === 'type' && this.type) return this.type;
      return this.attrs.get(k) ?? null;
    }

    hasAttribute(k: string): boolean {
      return this.getAttribute(k) !== null;
    }

    appendChild(child: MiniDomEl): MiniDomEl {
      child.parentNode = this;
      this.children.push(child);
      return child;
    }

    getBoundingClientRect() {
      return { top: 40, left: 40, width: 120, height: 32, right: 160, bottom: 72 };
    }

    private matchesSingle(part: string): boolean {
      const p = part.trim();
      if (!p) return false;
      if (p.startsWith('#')) return this.id === p.slice(1);
      if (p === 'main') return this.tagName === 'MAIN';
      if (p === 'header') return this.tagName === 'HEADER';
      if (p === 'footer') return this.tagName === 'FOOTER';
      if (p === 'nav') return this.tagName === 'NAV';
      if (p === 'form') return this.tagName === 'FORM';
      if (p === 'textarea') return this.tagName === 'TEXTAREA';
      if (p === 'button') return this.tagName === 'BUTTON';
      if (p === 'select') return this.tagName === 'SELECT';
      if (p === 'a') return this.tagName === 'A';
      if (p === 'a[href]') return this.tagName === 'A' && Boolean(this.getAttribute('href'));
      if (p === 'input:not([type="hidden"])') {
        return this.tagName === 'INPUT' && this.type.toLowerCase() !== 'hidden';
      }
      if (p === 'form[role="search"]') {
        return this.tagName === 'FORM' && this.getAttribute('role') === 'search';
      }
      if (p === 'form[action*="/search" i]') {
        return this.tagName === 'FORM' && (this.getAttribute('action') ?? '').toLowerCase().includes('/search');
      }
      if (p === 'button[type="submit"]') {
        return this.tagName === 'BUTTON' && this.type.toLowerCase() === 'submit';
      }
      if (p === 'button:not([type])') {
        return this.tagName === 'BUTTON' && !this.hasAttribute('type');
      }
      if (p === 'input[type="submit"]') {
        return this.tagName === 'INPUT' && this.type.toLowerCase() === 'submit';
      }
      if (p === 'input[type="button"]') {
        return this.tagName === 'INPUT' && this.type.toLowerCase() === 'button';
      }
      const attrEq = p.match(/^\[([a-z-]+)="([^"]+)"\]$/i);
      if (attrEq) return (this.getAttribute(attrEq[1]) ?? '').toLowerCase() === attrEq[2].toLowerCase();
      const attrPresence = p.match(/^\[([a-z-]+)\]$/i);
      if (attrPresence) return this.hasAttribute(attrPresence[1]);
      if (p.includes('name="q"')) return (this.getAttribute('name') ?? '') === 'q' && this.tagName === p.split('[')[0].toUpperCase();
      return false;
    }

    matches(selectorList: string): boolean {
      return selectorList.split(',').some((s) => this.matchesSingle(s));
    }

    closest(selectorList: string): MiniDomEl | null {
      let cur: MiniDomEl | null = this;
      while (cur) {
        if (cur.matches(selectorList)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }

    querySelector(selectorList: string): MiniDomEl | null {
      return this.querySelectorAll(selectorList)[0] ?? null;
    }

    querySelectorAll(selectorList: string): MiniDomEl[] {
      const selectors = selectorList.split(',').map((s) => s.trim()).filter(Boolean);
      const out: MiniDomEl[] = [];
      const visit = (node: MiniDomEl) => {
        for (const child of node.children) {
          if (selectors.some((sel) => {
            if (sel.startsWith(':scope > ')) {
              const inner = sel.slice(':scope > '.length);
              if (inner.startsWith('div > ')) {
                return node.children.some((d) => d.tagName === 'DIV' && d.children.includes(child) && child.matchesSingle(inner.slice(6).toLowerCase()));
              }
              return child.parentNode === this && child.matchesSingle(inner.toLowerCase());
            }
            return child.matchesSingle(sel);
          })) {
            out.push(child);
          }
          visit(child);
        }
      };
      visit(this);
      return out;
    }
  }

  class MiniInput extends MiniDomEl {
    constructor() {
      super('input');
    }
  }
  class MiniTextArea extends MiniDomEl {
    constructor() {
      super('textarea');
    }
  }
  class MiniButton extends MiniDomEl {
    constructor() {
      super('button');
    }
  }
  class MiniSelect extends MiniDomEl {
    options: unknown[] = [];
    selectedIndex = -1;
    constructor() {
      super('select');
    }
  }

  const g = globalThis as Record<string, unknown>;
  const savedGlobals = {
    document: g.document,
    window: g.window,
    location: g.location,
    HTMLInputElement: g.HTMLInputElement,
    HTMLTextAreaElement: g.HTMLTextAreaElement,
    HTMLButtonElement: g.HTMLButtonElement,
    HTMLSelectElement: g.HTMLSelectElement,
  };

  try {
    g.HTMLInputElement = MiniInput;
    g.HTMLTextAreaElement = MiniTextArea;
    g.HTMLButtonElement = MiniButton;
    g.HTMLSelectElement = MiniSelect;

    const body = new MiniDomEl('body');
    const searchForm = new MiniDomEl('form');
    searchForm.setAttribute('role', 'search');
    searchForm.setAttribute('action', '/search');
    body.appendChild(searchForm);

    const qTextarea = new MiniTextArea();
    qTextarea.setAttribute('name', 'q');
    qTextarea.setAttribute('role', 'combobox');
    qTextarea.setAttribute('aria-label', 'Search');
    qTextarea.value = 'wikipedia';
    searchForm.appendChild(qTextarea);

    const voiceBtn = new MiniButton();
    voiceBtn.setAttribute('type', 'button');
    voiceBtn.setAttribute('aria-label', 'Search by voice');
    searchForm.appendChild(voiceBtn);

    const imgBtn = new MiniButton();
    imgBtn.setAttribute('type', 'button');
    imgBtn.setAttribute('aria-label', 'Search by image');
    searchForm.appendChild(imgBtn);

    const submitBtn = new MiniButton();
    submitBtn.setAttribute('type', 'submit');
    submitBtn.setAttribute('aria-label', 'Google Search');
    searchForm.appendChild(submitBtn);

    const rso = new MiniDomEl('div');
    rso.setAttribute('id', 'rso');
    body.appendChild(rso);

    const res1 = new MiniDomEl('a');
    res1.setAttribute('href', 'https://www.wikipedia.org/');
    res1.textContent = 'Wikipedia';
    rso.appendChild(res1);

    const res2 = new MiniDomEl('a');
    res2.setAttribute('href', 'https://vi.wikipedia.org/');
    res2.textContent = 'Wikipedia tiếng Việt';
    rso.appendChild(res2);

    const botstuff = new MiniDomEl('div');
    botstuff.setAttribute('id', 'botstuff');
    body.appendChild(botstuff);

    const relLink = new MiniDomEl('a');
    relLink.setAttribute('href', '/search?q=vietnam+wikipedia');
    relLink.textContent = 'vietnam wikipedia';
    botstuff.appendChild(relLink);

    const nextLink = new MiniDomEl('a');
    nextLink.setAttribute('id', 'pnnext');
    nextLink.setAttribute('href', '/search?q=wikipedia&start=10');
    nextLink.textContent = 'Next';
    botstuff.appendChild(nextLink);

    g.document = {
      body,
      querySelector: (sel: string) => body.querySelector(sel),
      querySelectorAll: (sel: string) => body.querySelectorAll(sel),
    };
    g.location = {
      href: 'https://www.google.com/search?q=wikipedia',
      hostname: 'www.google.com',
      pathname: '/search',
      search: '?q=wikipedia',
      origin: 'https://www.google.com',
    };
    g.window = {
      innerHeight: 900,
      location: g.location,
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    };

    // 1. Google <textarea name="q" role="combobox"> MUST classify as 'input', NOT 'select'
    assert.equal(getElementKind(qTextarea as unknown as HTMLElement), 'input');

    // 2. findSafeSearchSubmitButton skips voice/image helper buttons and selects real submit button
    const resolvedSubmit = findSafeSearchSubmitButton(qTextarea as unknown as HTMLElement);
    assert.equal(resolvedSubmit, submitBtn as unknown as HTMLElement);

    // 3. extractSemanticActions classifies search input, organic results + order, suggestions, and pagination
    const items = extractSemanticActions({}, 'en');
    const qItem = items.find((i) => i.rawLabel === 'Search');
    assert.ok(qItem);
    assert.equal(qItem.kind, 'input');
    assert.equal(qItem.category, 'search');

    const submitItem = items.find((i) => i.rawLabel === 'Google Search');
    assert.ok(submitItem);
    assert.equal(submitItem.isRisky, false, 'Google search form submit must NOT be flagged risky');

    const r1Item = items.find((i) => i.rawLabel === 'Wikipedia');
    const r2Item = items.find((i) => i.rawLabel === 'Wikipedia tiếng Việt');
    assert.equal(r1Item?.serpRole, 'result');
    assert.equal(r1Item?.serpOrder, 1);
    assert.equal(r2Item?.serpRole, 'result');
    assert.equal(r2Item?.serpOrder, 2);

    const relItem = items.find((i) => i.rawLabel === 'vietnam wikipedia');
    assert.equal(relItem?.serpRole, 'suggestion');
    assert.equal(relItem?.category, 'other');
    assert.ok((relItem?.score ?? 100) <= 28);

    const nextItem = items.find((i) => i.rawLabel === 'Next');
    assert.equal(nextItem?.serpRole, 'pagination');
  } finally {
    g.document = savedGlobals.document;
    g.window = savedGlobals.window;
    g.location = savedGlobals.location;
    g.HTMLInputElement = savedGlobals.HTMLInputElement;
    g.HTMLTextAreaElement = savedGlobals.HTMLTextAreaElement;
    g.HTMLButtonElement = savedGlobals.HTMLButtonElement;
    g.HTMLSelectElement = savedGlobals.HTMLSelectElement;
  }
});

test('Preserves existing Wikipedia search behavior and Groq SERP prompt guidance', async () => {
  const enWiki = makeWikipediaPageSnapshot('en');
  const viWiki = makeWikipediaPageSnapshot('vi');

  assert.equal(inspectSearchEnginePage(enWiki).isSearchEngine, false);
  assert.equal(inspectSearchEnginePage(viWiki).isSearchEngine, false);

  // Preserve offline Wikipedia proposal behavior, explicit scoped Wikipedia search, AND consented AI page_intent
  const enOffline = await routeUserIntent('Tell me about bicycles', enWiki, undefined, 'en');
  assert.equal(enOffline.routeKind, 'browser_intent');
  assert.equal(enOffline.browserAction?.isProposalOnly, true);
  assert.equal(enOffline.browserAction?.preservedGoal, 'bicycles');
  assert.ok(
    enOffline.clarifications.some((c) =>
      c.choices.some((ch) => ch.id === 'stay-search-this-page')
    ),
    'Offline Wikipedia Main Page still offers Search Wikipedia on this page choice'
  );

  const enScoped = await routeUserIntent('search this page for bicycles', enWiki, undefined, 'en');
  assert.equal(enScoped.routeKind, 'page_intent');
  assert.equal(enScoped.pagePlan?.taskFamily, 'search_filter');
  const enFill = enScoped.pagePlan?.steps.find((s) => s.type === 'fill_input');
  assert.equal(enFill?.type === 'fill_input' ? enFill.suggestedValue : '', 'bicycles');

  const viScoped = await routeUserIntent('tìm trên trang này Việt Nam', viWiki, undefined, 'vi');
  assert.equal(viScoped.routeKind, 'page_intent');
  assert.equal(viScoped.pagePlan?.taskFamily, 'search_filter');
  const viFill = viScoped.pagePlan?.steps.find((s) => s.type === 'fill_input');
  assert.equal(viFill?.type === 'fill_input' ? viFill.suggestedValue : '', 'Việt Nam');

  const viArticlePhrase = await routeUserIntent('tìm trên trang này bài viết lịch sử Việt Nam', viWiki, undefined, 'vi');
  assert.equal(viArticlePhrase.routeKind, 'page_intent');
  const viArticleFill = viArticlePhrase.pagePlan?.steps.find((s) => s.type === 'fill_input');
  assert.equal(viArticleFill?.type === 'fill_input' ? viArticleFill.suggestedValue : '', 'lịch sử Việt Nam');

  const wikiAiAdapter = new SecureBackendLlmAdapter(
    {
      liveCallsEnabled: true,
      userConsentGranted: true,
      backendProxyUrl: 'https://api.nudge.example.test/v1/intent',
      minIntervalMs: 0,
    },
    async () => ({
      schemaVersion: '1.0',
      routeHint: 'page_intent',
      rankedActions: [{ nudgeId: 'wiki-search', score: 95, reason: 'Search Wikipedia' }],
      proposedPlan: null,
      semantic: {
        taskFamily: 'search_filter',
        intentSummary: 'Search Wikipedia for bicycles',
        confidence: 0.88,
        extractedQuery: 'bicycles',
        constraints: {
          sortPreference: 'none',
          inStockOnly: null,
          maxPriceText: null,
          minPriceText: null,
          categoryTerms: [],
          shippingPreference: null,
        },
        optionSelections: [],
        fillHints: [
          {
            targetNudgeId: 'wiki-search',
            suggestedValue: 'bicycles',
            valueSource: 'goal_query',
          },
        ],
        clarification: null,
      },
    })
  );
  const enAiDecision = await routeUserIntent('Tell me about bicycles', enWiki, wikiAiAdapter, 'en');
  assert.equal(enAiDecision.routeKind, 'page_intent');
  assert.equal(enAiDecision.pagePlan?.taskFamily, 'search_filter');
  const enAiFill = enAiDecision.pagePlan?.steps.find((s) => s.type === 'fill_input');
  assert.equal(enAiFill?.type === 'fill_input' ? enAiFill.suggestedValue : '', 'bicycles');

  // Same-query SERP inspection via deterministic compiler keeps organic results & excludes chrome/suggestions
  const serpSnap = makeGoogleSerpWikipediaSnapshot();
  const sameQueryPlan = compileDeterministicIntent('wikipedia', serpSnap, 'en');
  assert.ok(sameQueryPlan.resultPreviewIds.includes('serp-r1'));
  assert.ok(!sameQueryPlan.resultPreviewIds.includes('serp-rel-1'));
  assert.ok(!sameQueryPlan.resultPreviewIds.includes('g-sign-in'));

  // Restructurer builds clean browser-intent workspace entries for web_search on SERP
  const dFresh = await routeUserIntent('Cho tôi thông tin về Việt Nam', serpSnap, undefined, 'vi');
  const entries = buildRoutingClarificationEntries(dFresh, 'vi');
  assert.ok(entries.some((e) => e.clarificationChoice?.browserAction?.kind === 'web_search'));
  const sameQueryEntries = buildIntentWorkspaceEntries(sameQueryPlan, serpSnap, [], 'en');
  assert.ok(sameQueryEntries.length > 0);

  // Groq provider prompt & sanitization: search-engine rule documented + browser_intent sanitized cleanly
  const catalog = redactDomSnapshotForLLM(serpSnap);
  const env = buildSecureBackendRequest({ rawGoal: 'Cho tôi thông tin về Việt Nam', catalog });
  const cfg = loadBackendConfig({
    GROQ_API_KEY: 'gsk_test_mock_0000000000000',
    GROQ_MODEL: 'openai/gpt-oss-20b',
  });
  const payload = buildGroqChatPayload(env, cfg, 650, true) as {
    messages: Array<{ role: string; content: string }>;
  };
  const sysContent = String(payload.messages[0]?.content ?? '');
  assert.match(sysContent, /search-engine pages|Google Homepage/i);
  assert.match(sysContent, /proposedWebSearchQuery/i);

  const sanitized = parseAndSanitizeGroqOutput(
    JSON.stringify({
      routeHint: 'browser_intent',
      proposedWebSearchQuery: 'Việt Nam',
      rankedActions: [],
      semantic: {
        taskFamily: 'search_filter',
        intentSummary: 'Search Google for Việt Nam',
        confidence: 0.94,
        extractedQuery: 'Việt Nam',
        constraints: {
          sortPreference: 'none',
          inStockOnly: null,
          maxPriceText: null,
          minPriceText: null,
          categoryTerms: [],
          shippingPreference: null,
        },
        optionSelections: [],
        fillHints: [],
        clarification: null,
      },
    }),
    catalog,
    cfg.groqModel,
    { inputTokens: 100, outputTokens: 50 }
  );
  assert.equal(sanitized.routeHint, 'browser_intent');
  assert.equal(sanitized.proposedWebSearchQuery, 'Việt Nam');

  // Sanity-check query equivalence helper
  assert.equal(areSearchQueriesEquivalent('Việt Nam', 'viet nam'), true);
  assert.equal(areSearchQueriesEquivalent('wikipedia', 'Việt Nam'), false);
  assert.equal(analyzeInformationSeekingGoal('Cho tôi thông tin về Việt Nam').topic, 'Việt Nam');
});
