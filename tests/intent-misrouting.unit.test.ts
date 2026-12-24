import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  analyzeInformationSeekingGoal,
  compileDeterministicIntent,
  hasPageContextMatchForGoal,
} from '../src/shared/intentCompiler';
import { extractCoreGoalForRegrounding, routeUserIntent } from '../src/shared/intentRouter';
import {
  evaluateLlmInvocationNeed,
  SecureBackendLlmAdapter,
  type SecureBackendResponseEnvelope,
} from '../src/shared/llmAdapter';
import { buildIntentWorkspaceEntries, buildRoutingClarificationEntries } from '../src/content/restructurer';
import { VoiceInteractionCoordinator, type VoiceExecutionContext } from '../src/content/voiceCoordinator';
import { loadBackendConfig } from '../server/config';
import { buildGroqChatPayload, parseAndSanitizeGroqOutput } from '../server/groqProvider';
import type { DomActionDescriptor, DomSnapshot } from '../src/shared/intentTypes';
import type { VoiceTranscriptEnvelope } from '../src/shared/voiceTypes';

function makeClutteredEnWikipediaSnapshot(withBicycleArticle = false): DomSnapshot {
  const actions: DomActionDescriptor[] = [
    {
      nudgeId: 'w-search-input',
      kind: 'input',
      label: 'Search Wikipedia',
      rawLabel: 'Search Wikipedia',
      category: 'search',
      formId: 'searchform',
      fieldRole: 'search',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'w-search-btn',
      kind: 'button',
      label: 'Search',
      rawLabel: 'Search',
      category: 'search',
      formId: 'searchform',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'w-main-page',
      kind: 'link',
      label: 'Main page',
      rawLabel: 'Main page',
      category: 'navigation',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'w-contents',
      kind: 'link',
      label: 'Contents',
      rawLabel: 'Contents',
      category: 'navigation',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'w-about',
      kind: 'link',
      label: 'About Wikipedia',
      rawLabel: 'About Wikipedia',
      category: 'navigation',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'w-donate',
      kind: 'link',
      label: 'Donate',
      rawLabel: 'Donate',
      category: 'navigation',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'w-learn-edit',
      kind: 'link',
      label: 'Learn to edit',
      rawLabel: 'Learn to edit',
      category: 'navigation',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'w-help',
      kind: 'link',
      label: 'Help',
      rawLabel: 'Help',
      category: 'navigation',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'w-create-acc',
      kind: 'link',
      label: 'Create account',
      rawLabel: 'Create account',
      category: 'navigation',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'w-login',
      kind: 'link',
      label: 'Log in',
      rawLabel: 'Log in',
      category: 'navigation',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'w-read',
      kind: 'tab',
      label: 'Read',
      rawLabel: 'Read',
      category: 'navigation',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'w-view-source',
      kind: 'tab',
      label: 'View source',
      rawLabel: 'View source',
      category: 'navigation',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'w-view-history',
      kind: 'tab',
      label: 'View history',
      rawLabel: 'View history',
      category: 'navigation',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'w-appearance-radio',
      kind: 'radio',
      label: 'Dark theme appearance',
      rawLabel: 'Dark theme appearance',
      category: 'form',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'w-talk',
      kind: 'link',
      label: 'Talk',
      rawLabel: 'Talk',
      category: 'navigation',
      filled: false,
      disabled: false,
      isRisky: false,
    },
  ];

  if (withBicycleArticle) {
    actions.splice(2, 0, {
      nudgeId: 'w-article-bicycle',
      kind: 'link',
      label: 'Bicycle — Encyclopedia Article',
      rawLabel: 'Bicycle — Encyclopedia Article',
      category: 'primary',
      filled: false,
      disabled: false,
      isRisky: false,
    });
  }

  return {
    snapshotId: 'snap-wiki-en-cluttered',
    tabScopeId: 'tab-wiki-en',
    url: 'https://en.wikipedia.org/wiki/Main_Page',
    origin: 'https://en.wikipedia.org',
    pathname: '/wiki/Main_Page',
    title: 'Wikipedia, the free encyclopedia',
    headings: [
      'Welcome to Wikipedia',
      "From today's featured article",
      'In the news',
      'On this day',
    ],
    capturedAt: 10_000,
    actions,
  };
}

function makeClutteredViWikipediaSnapshot(): DomSnapshot {
  return {
    snapshotId: 'snap-wiki-vi-cluttered',
    tabScopeId: 'tab-wiki-vi',
    url: 'https://vi.wikipedia.org/wiki/Trang_Ch%C3%ADnh',
    origin: 'https://vi.wikipedia.org',
    pathname: '/wiki/Trang_Chinh',
    title: 'Wikipedia, bách khoa toàn thư mở',
    headings: ['Chào mừng đến với Wikipedia', 'Bài viết chọn lọc', 'Bạn có biết'],
    capturedAt: 10_000,
    actions: [
      {
        nudgeId: 'vw-search-input',
        kind: 'input',
        label: 'Tìm kiếm trên Wikipedia',
        rawLabel: 'Tìm kiếm trên Wikipedia',
        category: 'search',
        formId: 'searchform',
        fieldRole: 'search',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'vw-search-btn',
        kind: 'button',
        label: 'Tìm kiếm',
        rawLabel: 'Tìm kiếm',
        category: 'search',
        formId: 'searchform',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'vw-main',
        kind: 'link',
        label: 'Trang Chính',
        rawLabel: 'Trang Chính',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'vw-about',
        kind: 'link',
        label: 'Giới thiệu Wikipedia',
        rawLabel: 'Giới thiệu Wikipedia',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'vw-create-page',
        kind: 'link',
        label: 'Tạo bài',
        rawLabel: 'Tạo bài',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'vw-view-source',
        kind: 'tab',
        label: 'Xem mã nguồn',
        rawLabel: 'Xem mã nguồn',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'vw-view-history',
        kind: 'tab',
        label: 'Xem lịch sử',
        rawLabel: 'Xem lịch sử',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'vw-random',
        kind: 'link',
        label: 'Bài viết ngẫu nhiên',
        rawLabel: 'Bài viết ngẫu nhiên',
        category: 'primary',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'vw-create-account',
        kind: 'link',
        label: 'Tạo tài khoản',
        rawLabel: 'Tạo tài khoản',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'vw-login',
        kind: 'link',
        label: 'Đăng nhập',
        rawLabel: 'Đăng nhập',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'vw-help',
        kind: 'link',
        label: 'Trợ giúp',
        rawLabel: 'Trợ giúp',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'vw-dark-mode',
        kind: 'button',
        label: 'Chế độ tối',
        rawLabel: 'Chế độ tối',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'vw-light-mode',
        kind: 'button',
        label: 'Chế độ sáng',
        rawLabel: 'Chế độ sáng',
        category: 'primary',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'vw-newsletter-email',
        kind: 'input',
        label: 'Email newsletter',
        rawLabel: 'Email newsletter',
        category: 'form',
        formId: 'newsletter-form',
        fieldRole: 'email',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'vw-newsletter-submit',
        kind: 'button',
        label: 'Subscribe newsletter',
        rawLabel: 'Subscribe newsletter',
        category: 'form',
        formId: 'newsletter-form',
        filled: false,
        disabled: false,
        isRisky: false,
      },
    ],
  };
}

function makeStaticNavPortalWithoutSearch(): DomSnapshot {
  return {
    snapshotId: 'snap-static-portal',
    tabScopeId: 'tab-static-portal',
    url: 'https://docs.example.test/portal',
    origin: 'https://docs.example.test',
    pathname: '/portal',
    title: 'Developer Portal & Docs',
    headings: ['Documentation Home', 'Release Notes', 'Community Guidelines'],
    capturedAt: 10_000,
    actions: [
      {
        nudgeId: 'st-home',
        kind: 'link',
        label: 'Home',
        rawLabel: 'Home',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'st-about',
        kind: 'link',
        label: 'About',
        rawLabel: 'About',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'st-view-source',
        kind: 'link',
        label: 'View source',
        rawLabel: 'View source',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'st-view-history',
        kind: 'link',
        label: 'View history',
        rawLabel: 'View history',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'st-tao-bai',
        kind: 'link',
        label: 'Tạo bài',
        rawLabel: 'Tạo bài',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'st-settings',
        kind: 'button',
        label: 'Appearance Settings',
        rawLabel: 'Appearance Settings',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'st-privacy',
        kind: 'link',
        label: 'Privacy Policy',
        rawLabel: 'Privacy Policy',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
    ],
  };
}

function makeClutteredStoreAndCheckoutSnapshot(): DomSnapshot {
  return {
    snapshotId: 'snap-cluttered-store',
    tabScopeId: 'tab-cluttered-store',
    url: 'https://store.example.test/catalog',
    origin: 'https://store.example.test',
    pathname: '/catalog',
    title: 'ForgeMart — Audio, Keyboards & Ergonomics',
    headings: ['Featured Gear', 'Track Your Order', 'Fast Checkout'],
    capturedAt: 10_000,
    actions: [
      {
        nudgeId: 'ec-about',
        kind: 'link',
        label: 'About Us',
        rawLabel: 'About Us',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'ec-track-order',
        kind: 'link',
        label: 'Track my order',
        rawLabel: 'Track my order',
        category: 'primary',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'ec-history',
        kind: 'link',
        label: 'Xem lịch sử đơn hàng',
        rawLabel: 'Xem lịch sử đơn hàng',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'ec-search',
        kind: 'input',
        label: 'Search products',
        rawLabel: 'Search products',
        category: 'search',
        formId: 'f-store-search',
        fieldRole: 'search',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'ec-search-btn',
        kind: 'button',
        label: 'Search',
        rawLabel: 'Search',
        category: 'search',
        formId: 'f-store-search',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'ec-cat',
        kind: 'select',
        label: 'Category',
        rawLabel: 'Category',
        category: 'search',
        fieldRole: 'filter',
        filled: false,
        disabled: false,
        isRisky: false,
        options: [
          { index: 0, value: 'all', label: 'All', selected: true, disabled: false },
          { index: 1, value: 'audio', label: 'Audio', selected: false, disabled: false },
          { index: 2, value: 'keyboards', label: 'Keyboards', selected: false, disabled: false },
        ],
      },
      {
        nudgeId: 'ec-sort',
        kind: 'select',
        label: 'Sort by',
        rawLabel: 'Sort by',
        category: 'search',
        fieldRole: 'sort',
        filled: false,
        disabled: false,
        isRisky: false,
        options: [
          { index: 0, value: 'rel', label: 'Relevance', selected: true, disabled: false },
          { index: 1, value: 'price_asc', label: 'Price: Low to High', selected: false, disabled: false },
          { index: 2, value: 'rating_desc', label: 'Highest Rating', selected: false, disabled: false },
        ],
      },
      {
        nudgeId: 'ec-stock',
        kind: 'checkbox',
        label: 'In stock only',
        rawLabel: 'In stock only',
        category: 'search',
        fieldRole: 'filter',
        filled: false,
        checked: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'ec-item-headphones',
        kind: 'button',
        label: 'Studio Wireless Headphones — Audio ($129)',
        rawLabel: 'Studio Wireless Headphones',
        category: 'primary',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'ec-item-keyboard',
        kind: 'button',
        label: 'Bàn phím cơ không dây Tactile — Keyboards ($89)',
        rawLabel: 'Bàn phím cơ không dây Tactile',
        category: 'primary',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'ec-name',
        kind: 'input',
        label: 'Full name',
        rawLabel: 'Full name',
        category: 'form',
        formId: 'checkout-form',
        fieldRole: 'fullName',
        required: true,
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'ec-phone',
        kind: 'input',
        label: 'Phone number',
        rawLabel: 'Phone number',
        category: 'form',
        formId: 'checkout-form',
        fieldRole: 'phone',
        required: true,
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'ec-pay',
        kind: 'button',
        label: 'Place Order',
        rawLabel: 'Place Order',
        category: 'risky',
        formId: 'checkout-form',
        filled: false,
        disabled: false,
        isRisky: true,
      },
    ],
  };
}

test('EN/VI Wikipedia cluttered DOM: informational requests never misroute to About/Source/History/Create nav links', async () => {
  const enWiki = makeClutteredEnWikipediaSnapshot(false);
  const viWiki = makeClutteredViWikipediaSnapshot();

  // 1. Reported P0 #1: "Tell me about bicycles" on EN Wikipedia
  const enDet = compileDeterministicIntent('Tell me about bicycles', enWiki, 'en');
  assert.notEqual(
    enDet.taskFamily,
    'navigate',
    'Must separate information-seeking intent from page navigation'
  );
  assert.ok(
    !enDet.steps.some((s) => 'targetNudgeId' in s && s.targetNudgeId === 'w-about'),
    'Must NEVER target "About Wikipedia" on "Tell me about bicycles"'
  );
  assert.ok(
    enDet.confidence < 0.72,
    `Uncertain info-seeking match must stay below 0.72 threshold (got ${enDet.confidence})`
  );
  assert.equal(
    evaluateLlmInvocationNeed('Tell me about bicycles', enDet, enWiki),
    true,
    'Semantic AI invocation gate MUST activate for uncertain informational request'
  );

  // When AI is unavailable, router NEVER forces "About Wikipedia" and offers search / clarification
  const enNoAi = await routeUserIntent('Tell me about bicycles', enWiki, undefined, 'en');
  assert.notEqual(enNoAi.pagePlan?.taskFamily, 'navigate');
  assert.equal(enNoAi.browserAction?.kind, 'web_search');
  assert.equal(enNoAi.browserAction?.preservedGoal, 'bicycles');
  assert.equal(enNoAi.browserAction?.requiresConfirmation, true);
  const enChoices = enNoAi.clarifications.flatMap((c) => c.choices);
  assert.ok(enChoices.some((c) => c.browserAction?.kind === 'web_search'));
  assert.ok(enChoices.some((c) => c.resolvedGoal?.toLowerCase().includes('bicycles')));
  const enWorkspace = buildRoutingClarificationEntries(enNoAi, 'en');
  assert.ok(
    !enWorkspace.some((e) => e.label.includes('About Wikipedia')),
    'Clarification workspace must not surface unrelated "About Wikipedia"'
  );

  // 2. Reported P0 #2: "Cho tao thông tin về xe đạp" on VI Wikipedia (both vi & en UI default)
  for (const uiLang of ['en', 'vi'] as const) {
    const viDet = compileDeterministicIntent('Cho tao thông tin về xe đạp', viWiki, uiLang);
    const forbiddenIds = new Set(['vw-create-page', 'vw-view-source', 'vw-view-history', 'vw-about']);
    assert.ok(
      !viDet.steps.some((s) => 'targetNudgeId' in s && forbiddenIds.has(s.targetNudgeId)),
      'Must NEVER match "Tạo bài", "Xem mã nguồn", "Xem lịch sử", or "Giới thiệu Wikipedia"'
    );
    assert.ok(
      !viDet.resultPreviewIds.some((id) => forbiddenIds.has(id)),
      'Result previews must NEVER include "Tạo bài", "Xem mã nguồn", or "Xem lịch sử"'
    );
    assert.equal(
      evaluateLlmInvocationNeed('Cho tao thông tin về xe đạp', viDet, viWiki),
      true,
      'Must invoke Semantic AI for uncertain Vietnamese informational request'
    );

    const viNoAi = await routeUserIntent('Cho tao thông tin về xe đạp', viWiki, undefined, uiLang);
    assert.equal(viNoAi.browserAction?.kind, 'web_search');
    assert.equal(viNoAi.browserAction?.preservedGoal, 'xe đạp');
    assert.ok(
      !JSON.stringify(viNoAi).includes('vw-create-page') &&
        !JSON.stringify(viNoAi).includes('vw-view-source') &&
        !JSON.stringify(viNoAi).includes('vw-view-history'),
      'Offline fallback must NEVER include Tạo bài / Xem mã nguồn / Xem lịch sử'
    );
  }
});

test('Topic extraction & partial-token guard handle diverse EN/VI informational phrasings', async () => {
  const enWiki = makeClutteredEnWikipediaSnapshot(false);
  const viWiki = makeClutteredViWikipediaSnapshot();

  const enCases: Array<[string, string]> = [
    ['Tell me about bicycles', 'bicycles'],
    ['Tell me about the Renaissance please', 'Renaissance'],
    ['What is quantum computing', 'quantum computing'],
    ['Explain photosynthesis', 'photosynthesis'],
    ['Give me details on electric vehicles', 'electric vehicles'],
    ['Learn more about machine learning', 'machine learning'],
    ['Search for information about bicycles', 'bicycles'],
  ];
  for (const [goal, expectedTopic] of enCases) {
    const info = analyzeInformationSeekingGoal(goal);
    assert.equal(info.isInfoSeeking, true, `Expected info-seeking for "${goal}"`);
    assert.equal(info.topic.toLowerCase(), expectedTopic.toLowerCase());
    assert.equal(extractCoreGoalForRegrounding(goal).toLowerCase(), expectedTopic.toLowerCase());
    const res = await routeUserIntent(goal, enWiki, undefined, 'en');
    assert.equal(res.browserAction?.preservedGoal?.toLowerCase(), expectedTopic.toLowerCase());
    assert.ok(
      !JSON.stringify(res).includes('w-about') && !JSON.stringify(res).includes('w-learn-edit'),
      `"${goal}" must never hit About Wikipedia or Learn to edit`
    );
  }

  const viCases: Array<[string, string]> = [
    ['Cho tao thông tin về xe đạp', 'xe đạp'],
    ['Xe điện là gì', 'Xe điện'],
    ['Tìm hiểu về trí tuệ nhân tạo', 'trí tuệ nhân tạo'],
    ['Tìm thông tin về năng lượng mặt trời', 'năng lượng mặt trời'],
    ['Giải thích về quang hợp giúp mình', 'quang hợp'],
    ['Cho tao xem thông tin về máy tính lượng tử', 'máy tính lượng tử'],
  ];
  for (const [goal, expectedTopic] of viCases) {
    const info = analyzeInformationSeekingGoal(goal);
    assert.equal(info.isInfoSeeking, true, `Expected VI info-seeking for "${goal}"`);
    assert.equal(info.topic.toLowerCase(), expectedTopic.toLowerCase());
    const res = await routeUserIntent(goal, viWiki, undefined, 'vi');
    assert.equal(res.browserAction?.preservedGoal?.toLowerCase(), expectedTopic.toLowerCase());
    assert.ok(
      !JSON.stringify(res).includes('vw-view-source') &&
        !JSON.stringify(res).includes('vw-view-history') &&
        !JSON.stringify(res).includes('vw-create-page'),
      `"${goal}" must never match Xem mã nguồn / Xem lịch sử / Tạo bài`
    );
  }

  // Whole-word guard prevents "xe" (car/bike) or "xe hoi" matching "Xem mã nguồn" or vice versa
  assert.equal(hasPageContextMatchForGoal('Cho tao thông tin về xe đạp', viWiki), false);
  // And on EN Wikipedia with actual "Bicycle" article link, "Tell me about bicycles" finds the Bicycle article cleanly!
  const enWikiWithArticle = makeClutteredEnWikipediaSnapshot(true);
  const articlePlan = compileDeterministicIntent('Tell me about bicycles', enWikiWithArticle, 'en');
  assert.ok(articlePlan.resultPreviewIds.includes('w-article-bicycle'));
  assert.equal(articlePlan.resultPreviewIds.includes('w-about'), false);
});

test('Consented Semantic AI backend is invoked for informational goals and fallback degrades gracefully on failure', async () => {
  const enWiki = makeClutteredEnWikipediaSnapshot(false);
  const viWiki = makeClutteredViWikipediaSnapshot();

  let callCount = 0;
  let lastGoalSent = '';
  const liveMockedAdapter = new SecureBackendLlmAdapter(
    {
      liveCallsEnabled: true,
      userConsentGranted: true,
      backendProxyUrl: 'https://api.nudge.example.test/v1/intent',
      minIntervalMs: 0,
    },
    async (_url, envelope): Promise<SecureBackendResponseEnvelope> => {
      callCount++;
      lastGoalSent = envelope.rawGoal;
      const isVi = envelope.rawGoal.toLowerCase().includes('xe đạp');
      return {
        schemaVersion: '1.0',
        routeHint: 'page_intent',
        rankedActions: [
          {
            nudgeId: isVi ? 'vw-search-input' : 'w-search-input',
            score: 95,
            reason: 'Search Wikipedia for requested topic',
          },
        ],
        proposedPlan: null,
        semantic: {
          taskFamily: 'search_filter',
          intentSummary: isVi ? 'Search Wikipedia for xe đạp' : 'Search Wikipedia for bicycles',
          confidence: 0.88,
          extractedQuery: isVi ? 'xe đạp' : 'bicycles',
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
              targetNudgeId: isVi ? 'vw-search-input' : 'w-search-input',
              suggestedValue: isVi ? 'xe đạp' : 'bicycles',
              valueSource: 'goal_query',
            },
          ],
          clarification: null,
        },
      };
    }
  );

  const enDecision = await routeUserIntent('Tell me about bicycles', enWiki, liveMockedAdapter, 'en');
  assert.equal(callCount, 1);
  assert.equal(lastGoalSent, 'Tell me about bicycles');
  assert.equal(enDecision.routeKind, 'page_intent');
  assert.equal(enDecision.aiStatus?.usedAi, true);
  assert.equal(enDecision.pagePlan?.taskFamily, 'search_filter');
  const enSearchStep = enDecision.pagePlan?.steps.find((s) => s.type === 'fill_input');
  assert.equal(enSearchStep?.type === 'fill_input' ? enSearchStep.suggestedValue : '', 'bicycles');
  assert.ok(!JSON.stringify(enDecision.pagePlan).includes('w-about'));

  const viDecision = await routeUserIntent(
    'Cho tao thông tin về xe đạp',
    viWiki,
    liveMockedAdapter,
    'en'
  );
  assert.equal(callCount, 2);
  assert.equal(viDecision.routeKind, 'page_intent');
  assert.equal(viDecision.aiStatus?.usedAi, true);
  const viSearchStep = viDecision.pagePlan?.steps.find((s) => s.type === 'fill_input');
  assert.equal(viSearchStep?.type === 'fill_input' ? viSearchStep.suggestedValue : '', 'xe đạp');

  // If the AI backend throws / returns unreachable 504, NEVER fall back to About/Tạo bài/Xem mã nguồn
  const failingAdapter = new SecureBackendLlmAdapter(
    {
      liveCallsEnabled: true,
      userConsentGranted: true,
      backendProxyUrl: 'https://api.nudge.example.test/v1/intent',
      minIntervalMs: 0,
    },
    async () => {
      throw new Error('504 gateway timeout');
    }
  );
  const degraded = await routeUserIntent('Tell me about bicycles', enWiki, failingAdapter, 'en');
  assert.equal(degraded.aiStatus?.fallbackActive, true);
  assert.equal(degraded.browserAction?.kind, 'web_search');
  assert.equal(degraded.browserAction?.preservedGoal, 'bicycles');
  assert.ok(!JSON.stringify(degraded).includes('w-about'));
});

test('Static portal without search bar + AI unavailable offers Web search / stay clarification without hijacking nav', async () => {
  const staticPortal = makeStaticNavPortalWithoutSearch();

  for (const goal of ['Tell me about bicycles', 'Cho tao thông tin về xe đạp']) {
    const decision = await routeUserIntent(goal, staticPortal, undefined, 'en');
    assert.notEqual(decision.routeKind, 'page_intent');
    assert.equal(decision.browserAction?.kind, 'web_search');
    assert.equal(decision.browserAction?.isProposalOnly, true);
    assert.equal(decision.browserAction?.requiresConfirmation, true);
    const forbidden = ['st-about', 'st-view-source', 'st-view-history', 'st-tao-bai', 'st-settings'];
    for (const id of forbidden) {
      assert.ok(!JSON.stringify(decision).includes(id), `Must not select unrelated nav "${id}"`);
    }
  }

  // Pure filler without topic triggers ambiguous clarification instead of Web search with junk query
  for (const [fillerGoal, lang] of [
    ['tell me something', 'en'],
    ['cho tao thông tin', 'vi'],
  ] as const) {
    const pureFiller = await routeUserIntent(fillerGoal, staticPortal, undefined, lang);
    assert.equal(pureFiller.routeKind, 'ambiguous_or_unsupported');
    assert.equal(pureFiller.browserAction, undefined);
    assert.ok(pureFiller.clarifications.length > 0);
  }

  // Consented Semantic AI explicitly recommending browser_intent (e.g., off-site info on static portal)
  let staticAiCalls = 0;
  const staticAiAdapter = new SecureBackendLlmAdapter(
    {
      liveCallsEnabled: true,
      userConsentGranted: true,
      backendProxyUrl: 'https://api.nudge.example.test/v1/intent',
      minIntervalMs: 0,
    },
    async () => {
      staticAiCalls++;
      return {
        schemaVersion: '1.0',
        routeHint: 'browser_intent',
        proposedWebSearchQuery: 'bicycles',
        rankedActions: [],
        proposedPlan: null,
        semantic: null,
      };
    }
  );
  const staticAiRes = await routeUserIntent('Tell me about bicycles', staticPortal, staticAiAdapter, 'en');
  assert.equal(staticAiCalls, 1);
  assert.equal(staticAiRes.routeKind, 'browser_intent');
  assert.equal(staticAiRes.aiStatus?.usedAi, true);
  assert.equal(staticAiRes.browserAction?.preservedGoal, 'bicycles');
  assert.ok(!JSON.stringify(staticAiRes).includes('st-about'));
});

test('Preserves explicit browser commands, explicit page navigation, product discovery, and form completion', async () => {
  const enWiki = makeClutteredEnWikipediaSnapshot(false);
  const viWiki = makeClutteredViWikipediaSnapshot();
  const store = makeClutteredStoreAndCheckoutSnapshot();

  // 1. Explicit page-level navigation controls remain reachable
  const openAbout = await routeUserIntent('Open About Wikipedia', enWiki, undefined, 'en');
  assert.equal(openAbout.routeKind, 'page_intent');
  assert.equal(openAbout.pagePlan?.taskFamily, 'navigate');
  assert.equal(openAbout.pagePlan?.steps[0]?.type, 'trigger_action');
  if (openAbout.pagePlan?.steps[0]?.type === 'trigger_action') {
    assert.equal(openAbout.pagePlan.steps[0].targetNudgeId, 'w-about');
  }

  const openViHistory = await routeUserIntent('Mở Xem lịch sử', viWiki, undefined, 'vi');
  assert.equal(openViHistory.routeKind, 'page_intent');
  assert.equal(openViHistory.pagePlan?.taskFamily, 'navigate');
  if (openViHistory.pagePlan?.steps[0]?.type === 'trigger_action') {
    assert.equal(openViHistory.pagePlan.steps[0].targetNudgeId, 'vw-view-history');
  }

  const createPageExplicit = await routeUserIntent('Tạo bài', viWiki, undefined, 'vi');
  assert.equal(createPageExplicit.routeKind, 'page_intent');
  assert.equal(createPageExplicit.pagePlan?.taskFamily, 'navigate');
  assert.equal(createPageExplicit.pagePlan?.steps[0]?.type, 'trigger_action');
  if (createPageExplicit.pagePlan?.steps[0]?.type === 'trigger_action') {
    assert.equal(createPageExplicit.pagePlan.steps[0].targetNudgeId, 'vw-create-page');
  }

  const openHelpExplicit = await routeUserIntent('Mở Trợ giúp', viWiki, undefined, 'vi');
  assert.equal(openHelpExplicit.routeKind, 'page_intent');
  assert.equal(openHelpExplicit.pagePlan?.taskFamily, 'navigate');
  if (openHelpExplicit.pagePlan?.steps[0]?.type === 'trigger_action') {
    assert.equal(openHelpExplicit.pagePlan.steps[0].targetNudgeId, 'vw-help');
  }

  const darkModeExplicit = await routeUserIntent('Mở chế độ tối', viWiki, undefined, 'vi');
  assert.equal(darkModeExplicit.routeKind, 'page_intent');
  assert.equal(darkModeExplicit.pagePlan?.taskFamily, 'navigate');
  if (darkModeExplicit.pagePlan?.steps[0]?.type === 'trigger_action') {
    assert.equal(darkModeExplicit.pagePlan.steps[0].targetNudgeId, 'vw-dark-mode');
  }

  // 2. Explicit browser commands remain intact
  const newTab = await routeUserIntent('new tab', enWiki, undefined, 'en');
  assert.equal(newTab.routeKind, 'browser_intent');
  assert.equal(newTab.browserAction?.tabOperation, 'new_tab');

  const openWiki = await routeUserIntent('open wikipedia', store, undefined, 'en');
  assert.equal(openWiki.routeKind, 'browser_intent');
  assert.equal(openWiki.browserAction?.kind, 'open_website');

  const closeTab = await routeUserIntent('close tab', store, undefined, 'en');
  assert.equal(closeTab.routeKind, 'browser_intent');
  assert.equal(closeTab.browserAction?.tabOperation, 'close_tab');
  assert.equal(closeTab.browserAction?.requiresConfirmation, true);

  // 3. Product discovery on cluttered store (EN & VI with diacritic nouns)
  const productEn = await routeUserIntent(
    'find wireless headphones in stock sorted by highest rating',
    store,
    undefined,
    'en'
  );
  assert.equal(productEn.routeKind, 'page_intent');
  assert.equal(productEn.pagePlan?.taskFamily, 'search_filter');
  const qStepEn = productEn.pagePlan?.steps.find((s) => s.type === 'fill_input');
  assert.equal(qStepEn?.type === 'fill_input' ? qStepEn.suggestedValue : '', 'wireless headphones');
  assert.ok(productEn.pagePlan?.resultPreviewIds.includes('ec-item-headphones'));

  const productVi = await routeUserIntent('tìm bàn phím cơ không dây', store, undefined, 'vi');
  assert.equal(productVi.routeKind, 'page_intent');
  assert.equal(productVi.pagePlan?.taskFamily, 'search_filter');
  const qStepVi = productVi.pagePlan?.steps.find((s) => s.type === 'fill_input');
  assert.equal(qStepVi?.type === 'fill_input' ? qStepVi.suggestedValue : '', 'bàn phím cơ không dây');
  assert.ok(productVi.pagePlan?.resultPreviewIds.includes('ec-item-keyboard'));

  // 4. Form completion & explicit order tracking
  const formGoal = await routeUserIntent('fill checkout form', store, undefined, 'en');
  assert.equal(formGoal.routeKind, 'page_intent');
  assert.equal(formGoal.pagePlan?.taskFamily, 'form_complete');

  const trackGoal = await routeUserIntent('track my order', store, undefined, 'en');
  assert.equal(trackGoal.routeKind, 'page_intent');
  assert.equal(trackGoal.pagePlan?.taskFamily, 'navigate');
  if (trackGoal.pagePlan?.steps[0]?.type === 'trigger_action') {
    assert.equal(trackGoal.pagePlan.steps[0].targetNudgeId, 'ec-track-order');
  }

  // 5. Informational goal on store page doesn't match "About Us" or checkout form
  const offTopicOnStore = await routeUserIntent('Tell me about bicycles', store, undefined, 'en');
  assert.equal(offTopicOnStore.browserAction?.kind, 'web_search');
  assert.equal(offTopicOnStore.browserAction?.preservedGoal, 'bicycles');
  assert.ok(!JSON.stringify(offTopicOnStore).includes('ec-about'));
});

test('Voice & typed pipelines share safe routing and server prompt includes info-seeking rule without exposing secrets', async () => {
  const enWiki = makeClutteredEnWikipediaSnapshot(false);
  const viWiki = makeClutteredViWikipediaSnapshot();

  const capturedGoals: string[] = [];
  const decisionLog: Array<Awaited<ReturnType<typeof routeUserIntent>>> = [];

  const coordinator = new VoiceInteractionCoordinator({
    onSetIntentGoal: async (goal) => {
      capturedGoals.push(goal);
      const snap = goal.includes('xe đạp') ? viWiki : enWiki;
      decisionLog.push(await routeUserIntent(goal, snap, undefined, goal.includes('xe đạp') ? 'vi' : 'en'));
    },
    onMotionCommand: () => {},
    onOpenIntentPicker: () => {},
    onClearIntent: () => {},
    onConfirmRisky: () => true,
    onStopListening: () => {},
    onSwitchVoiceMode: () => {},
    onDictateText: () => true,
    onNotify: () => {},
  });

  const makeCtx = (snap: DomSnapshot, lang: 'en' | 'vi'): VoiceExecutionContext => ({
    enabled: true,
    sleeping: false,
    tabScopeId: snap.tabScopeId,
    currentUrl: snap.url,
    uiLang: lang,
    activeSessionId: 'voice-sess-wiki',
    activeVoiceMode: 'intent',
    viewMode: 'home',
    focusIndex: 0,
    confirmGateOpenedAt: 0,
    hasSelectedDictationTarget: false,
    selectedDictationTargetConnected: false,
    selectedDictationTargetSensitive: false,
    selectedDictationTargetReadOnly: true,
    currentSnapshotId: snap.snapshotId,
  });

  const makeEnv = (
    transcript: string,
    snap: DomSnapshot,
    language: 'en-US' | 'vi-VN'
  ): VoiceTranscriptEnvelope => ({
    utteranceId: `utt-${language}-${Date.now()}`,
    transcript,
    confidence: 0.94,
    isFinal: true,
    language,
    mode: 'intent',
    sessionId: 'voice-sess-wiki',
    targetTabScopeId: snap.tabScopeId,
    targetUrl: snap.url,
    capturedAt: 20_000,
    finalizedAt: 20_050,
  });

  const voiceEn = await coordinator.processEnvelope(
    makeEnv('Tell me about bicycles', enWiki, 'en-US'),
    makeCtx(enWiki, 'en'),
    20_100
  );
  assert.equal(voiceEn.accepted, true);

  const voiceVi = await coordinator.processEnvelope(
    makeEnv('Cho tao thông tin về xe đạp', viWiki, 'vi-VN'),
    makeCtx(viWiki, 'vi'),
    23_000
  );
  assert.equal(voiceVi.accepted, true);

  assert.deepEqual(capturedGoals, ['Tell me about bicycles', 'Cho tao thông tin về xe đạp']);
  assert.equal(decisionLog[0]?.browserAction?.preservedGoal, 'bicycles');
  assert.equal(decisionLog[1]?.browserAction?.preservedGoal, 'xe đạp');
  assert.ok(!JSON.stringify(decisionLog[0]).includes('w-about'));
  assert.ok(!JSON.stringify(decisionLog[1]).includes('vw-view-source'));

  // Contract check: consented backend adapter is resolved even when useMockAiFallback=false (Voice / ClusterKeyboard path)
  const contentSource = readFileSync(resolve('src/content/index.ts'), 'utf8');
  assert.match(
    contentSource,
    /loadLlmConsentSettings\(\)[\s\S]{0,220}if\s*\(consent\.backendSemanticEnabled\)/,
    'resolveActiveIntentAdapter must prioritize consented backend Semantic AI over useMockAiFallback'
  );

  // Server Groq payload rule & offline sanitizer check (0 live API calls)
  const cfg = loadBackendConfig({ GROQ_API_KEY: 'gsk_unit_test_dummy_secret_not_sent' } as NodeJS.ProcessEnv);
  const payload = buildGroqChatPayload(
    {
      schemaVersion: '1.0',
      requestId: 'req-wiki-test',
      rawGoal: 'Tell me about bicycles',
      catalog: {
        snapshotId: enWiki.snapshotId,
        origin: enWiki.origin,
        pathname: enWiki.pathname,
        title: enWiki.title,
        headings: enWiki.headings,
        actions: enWiki.actions.map((a) => ({
          nudgeId: a.nudgeId,
          kind: a.kind,
          label: a.label,
          category: a.category,
          fieldRole: a.fieldRole,
          filled: a.filled,
          isRisky: a.isRisky,
        })),
      },
      constraints: {
        privacyMode: 'redacted_catalog_only',
        maxOutputTokens: 450,
        allowInventedUrls: false,
        allowArbitrarySelectors: false,
      },
    },
    cfg,
    450,
    true
  );
  const systemMsg = String((payload.messages as Array<{ content: string }>)[0]?.content ?? '');
  assert.match(systemMsg, /Information-seeking goals/i);
  assert.match(systemMsg, /About Wikipedia/i);
  assert.ok(!JSON.stringify(payload).includes('gsk_unit_test_dummy_secret_not_sent'));

  const sanitized = parseAndSanitizeGroqOutput(
    JSON.stringify({
      routeHint: 'page_intent',
      proposedWebSearchQuery: null,
      rankedActions: [{ nudgeId: 'w-search-input', score: 90, reason: 'Search Wikipedia' }],
      taskFamily: 'search_filter',
      intentSummary: 'Search Wikipedia for bicycles',
      confidence: 0.9,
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
      fillHints: [{ targetNudgeId: 'w-search-input', suggestedValue: 'bicycles', valueSource: 'goal_query' }],
      clarificationPrompt: null,
      clarificationReason: null,
      clarificationCandidates: [],
    }),
    {
      snapshotId: enWiki.snapshotId,
      origin: enWiki.origin,
      pathname: enWiki.pathname,
      title: enWiki.title,
      headings: enWiki.headings,
      actions: enWiki.actions.map((a) => ({
        nudgeId: a.nudgeId,
        kind: a.kind,
        label: a.label,
        category: a.category,
        fieldRole: a.fieldRole,
        filled: a.filled,
        isRisky: a.isRisky,
      })),
    },
    cfg.groqModel,
    { inputTokens: 100, outputTokens: 50 }
  );
  assert.equal(sanitized.semantic?.extractedQuery, 'bicycles');
  assert.equal(sanitized.rankedActions[0]?.nudgeId, 'w-search-input');

  // Verify buildIntentWorkspaceEntries never drops clarification choices on ambiguous info-seeking plan
  const staticSnap = makeStaticNavPortalWithoutSearch();
  const staticDec = await routeUserIntent('Tell me about bicycles', staticSnap, undefined, 'en');
  const staticWs = buildIntentWorkspaceEntries(
    compileDeterministicIntent('Tell me about bicycles', staticSnap, 'en'),
    staticSnap,
    [],
    'en'
  );
  assert.ok(staticDec.clarifications.length > 0 && staticWs.length > 1);
});
