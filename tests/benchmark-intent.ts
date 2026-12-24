import { createServer } from 'node:http';
import type { DomSnapshot, IntentRoutingDecision, TaskFamily } from '../src/shared/intentTypes';
import { redactDomSnapshotForLLM } from '../src/shared/intentCompiler';
import { evaluateLlmInvocationNeed, SecureBackendLlmAdapter } from '../src/shared/llmAdapter';
import { routeUserIntent } from '../src/shared/intentRouter';
import { loadBackendConfig } from '../server/config';
import { GroqIntentProvider } from '../server/groqProvider';
import { ServerRateAndSpendGuard } from '../server/guards';
import { createIntentBackendHandler } from '../server/handler';

type BenchmarkCategory =
  | 'fast_local'
  | 'paraphrasing'
  | 'complex_constraints'
  | 'asr_errors'
  | 'ambiguity_resolution'
  | 'browser_vs_page_routing';

interface BenchmarkCase {
  id: string;
  lang: 'en' | 'vi';
  category: BenchmarkCategory;
  goal: string;
  snapshot: DomSnapshot;
  expectedRouteKind: IntentRoutingDecision['routeKind'];
  expectedTaskFamily?: TaskFamily;
  expectedQuery?: string;
  forbiddenQueryTerms?: string[];
  expectedOptionSelections?: Array<{ targetNudgeId: string; optionValue?: string; desiredChecked?: boolean }>;
  expectedRankedFirst?: string;
  expectClarification?: boolean;
  expectLlmInvoked: boolean;
}

const EN_STORE_SNAP: DomSnapshot = {
  snapshotId: 'bench-en-store-1',
  tabScopeId: 'bench-en-tab-1',
  url: 'https://forgemart.demo.test/catalog',
  origin: 'https://forgemart.demo.test',
  pathname: '/catalog',
  title: 'ForgeMart — Workspace & Audio Store',
  headings: ['Featured Products', 'Workspace Ergonomics & Audio Gear'],
  capturedAt: 1000,
  actions: [
    {
      nudgeId: 'e-search',
      kind: 'input',
      label: 'Search products',
      rawLabel: 'Search products',
      category: 'search',
      formId: 'f-en-search',
      fieldRole: 'search',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'e-search-btn',
      kind: 'button',
      label: 'Search',
      rawLabel: 'Search',
      category: 'search',
      formId: 'f-en-search',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'e-cat',
      kind: 'select',
      label: 'Category',
      rawLabel: 'Category',
      category: 'filter',
      fieldRole: 'filter',
      filled: false,
      disabled: false,
      isRisky: false,
      options: [
        { index: 0, value: 'all', label: 'All categories', selected: true },
        { index: 1, value: 'audio', label: 'Audio', selected: false },
        { index: 2, value: 'ergonomic', label: 'Ergonomics', selected: false },
        { index: 3, value: 'keyboard', label: 'Keyboards', selected: false },
      ],
    },
    {
      nudgeId: 'e-sort',
      kind: 'select',
      label: 'Sort',
      rawLabel: 'Sort',
      category: 'filter',
      fieldRole: 'sort',
      filled: false,
      disabled: false,
      isRisky: false,
      options: [
        { index: 0, value: 'featured', label: 'Featured', selected: true },
        { index: 1, value: 'price_asc', label: 'Price: Low to High', selected: false },
        { index: 2, value: 'price_desc', label: 'Price: High to Low', selected: false },
        { index: 3, value: 'rating_desc', label: 'Highest Rated', selected: false },
      ],
    },
    {
      nudgeId: 'e-stock',
      kind: 'checkbox',
      label: 'In stock only',
      rawLabel: 'In stock only',
      category: 'filter',
      filled: false,
      checked: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'e-item-hp',
      kind: 'link',
      label: 'Wireless Noise-Canceling Headphones',
      rawLabel: 'Wireless Noise-Canceling Headphones',
      category: 'primary',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'e-item-earbuds',
      kind: 'link',
      label: 'Bluetooth ANC Mini Earbuds',
      rawLabel: 'Bluetooth ANC Mini Earbuds',
      category: 'primary',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'e-item-kbd',
      kind: 'link',
      label: 'Ergonomic Mechanical Keyboard',
      rawLabel: 'Ergonomic Mechanical Keyboard',
      category: 'primary',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'e-item-stand',
      kind: 'link',
      label: 'Adjustable Laptop Stand',
      rawLabel: 'Adjustable Laptop Stand',
      category: 'primary',
      filled: false,
      disabled: false,
      isRisky: false,
    },
  ],
};

const EN_CHECKOUT_SNAP: DomSnapshot = {
  snapshotId: 'bench-en-order-1',
  tabScopeId: 'bench-en-tab-2',
  url: 'https://forgemart.demo.test/checkout',
  origin: 'https://forgemart.demo.test',
  pathname: '/checkout',
  title: 'Checkout & Shipping',
  headings: ['Shipping Information & Payment'],
  capturedAt: 2000,
  actions: [
    {
      nudgeId: 'eo-name',
      kind: 'input',
      label: 'Recipient full name',
      rawLabel: 'Recipient full name',
      category: 'form',
      formId: 'f-en-order',
      fieldRole: 'fullName',
      required: true,
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'eo-ship',
      kind: 'select',
      label: 'Shipping method',
      rawLabel: 'Shipping method',
      category: 'form',
      formId: 'f-en-order',
      filled: false,
      disabled: false,
      isRisky: false,
      options: [
        { index: 0, value: 'standard', label: 'Standard shipping (2–3 days)', selected: true },
        { index: 1, value: 'express', label: 'Same-day express', selected: false },
        { index: 2, value: 'pickup', label: 'Store pickup', selected: false },
      ],
    },
    {
      nudgeId: 'eo-pay',
      kind: 'select',
      label: 'Payment method',
      rawLabel: 'Payment method',
      category: 'form',
      formId: 'f-en-order',
      filled: false,
      disabled: false,
      isRisky: false,
      options: [
        { index: 0, value: 'card', label: 'Credit or Debit Card', selected: true },
        { index: 1, value: 'cod', label: 'Cash on delivery (COD)', selected: false },
      ],
    },
    {
      nudgeId: 'eo-submit',
      kind: 'button',
      label: 'Place Order & Pay',
      rawLabel: 'Place Order & Pay',
      category: 'form',
      formId: 'f-en-order',
      filled: false,
      disabled: false,
      isRisky: true,
    },
  ],
};

const EN_PORTAL_SNAP: DomSnapshot = {
  snapshotId: 'bench-en-portal-1',
  tabScopeId: 'bench-en-tab-3',
  url: 'https://docs.demo.test/accessibility',
  origin: 'https://docs.demo.test',
  pathname: '/accessibility',
  title: 'Web Accessibility & Hands-Free Portal',
  headings: ['Featured Guides', 'Display Preferences'],
  capturedAt: 3000,
  actions: [
    {
      nudgeId: 'ep-top-story',
      kind: 'link',
      label: 'Web Accessibility Trends 2026',
      rawLabel: 'Web Accessibility Trends 2026',
      category: 'content',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'ep-guide',
      kind: 'link',
      label: 'Hands-Free Navigation Guide',
      rawLabel: 'Hands-Free Navigation Guide',
      category: 'content',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'ep-settings',
      kind: 'button',
      label: 'Font Size & Contrast',
      rawLabel: 'Font Size & Contrast',
      category: 'primary',
      filled: false,
      disabled: false,
      isRisky: false,
    },
  ],
};

// Preserved optional secondary Vietnamese catalogs
const VI_MARKET_SNAP: DomSnapshot = {
  snapshotId: 'bench-vi-market-1',
  tabScopeId: 'bench-vi-tab-1',
  url: 'https://gear.demo.test/catalog',
  origin: 'https://gear.demo.test',
  pathname: '/catalog',
  title: 'Siêu thị Phụ kiện Bàn làm việc',
  headings: ['Góc làm việc thông minh', 'Thiết bị âm thanh & gõ phím'],
  capturedAt: 4000,
  actions: [
    {
      nudgeId: 'b-search',
      kind: 'input',
      label: 'Tìm sản phẩm trên trang',
      rawLabel: 'Tìm sản phẩm trên trang',
      category: 'search',
      formId: 'f-m-search',
      fieldRole: 'search',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'b-search-btn',
      kind: 'button',
      label: 'Tìm',
      rawLabel: 'Tìm',
      category: 'search',
      formId: 'f-m-search',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'b-cat',
      kind: 'select',
      label: 'Nhóm hàng',
      rawLabel: 'Nhóm hàng',
      category: 'filter',
      fieldRole: 'filter',
      filled: false,
      disabled: false,
      isRisky: false,
      options: [
        { index: 0, value: 'all', label: 'Tất cả nhóm', selected: true },
        { index: 1, value: 'audio', label: 'Âm thanh', selected: false },
        { index: 2, value: 'ergo', label: 'Công thái học', selected: false },
        { index: 3, value: 'typing', label: 'Bàn phím & Chuột', selected: false },
      ],
    },
    {
      nudgeId: 'b-sort',
      kind: 'select',
      label: 'Thứ tự hiển thị',
      rawLabel: 'Thứ tự hiển thị',
      category: 'filter',
      fieldRole: 'sort',
      filled: false,
      disabled: false,
      isRisky: false,
      options: [
        { index: 0, value: 'popular', label: 'Phổ biến', selected: true },
        { index: 1, value: 'price_asc', label: 'Giá thấp đến cao', selected: false },
        { index: 2, value: 'price_desc', label: 'Giá cao đến thấp', selected: false },
        { index: 3, value: 'rating_desc', label: 'Đánh giá cao nhất', selected: false },
      ],
    },
    {
      nudgeId: 'b-stock',
      kind: 'checkbox',
      label: 'Chỉ sản phẩm còn hàng',
      rawLabel: 'Chỉ sản phẩm còn hàng',
      category: 'filter',
      filled: false,
      checked: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'b-item-earbuds',
      kind: 'link',
      label: 'Tai nghe Bluetooth ANC Mini',
      rawLabel: 'Tai nghe Bluetooth ANC Mini',
      category: 'primary',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'b-item-kbd',
      kind: 'link',
      label: 'Bàn phím cơ không dây Silent',
      rawLabel: 'Bàn phím cơ không dây Silent',
      category: 'primary',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'b-item-stand',
      kind: 'link',
      label: 'Giá đỡ màn hình nâng hạ',
      rawLabel: 'Giá đỡ màn hình nâng hạ',
      category: 'primary',
      filled: false,
      disabled: false,
      isRisky: false,
    },
  ],
};

const BENCHMARK_CASES: BenchmarkCase[] = [
  // === ENGLISH-FIRST PRIMARY BENCHMARK SUITE ===
  {
    id: 'en-fast-1',
    lang: 'en',
    category: 'fast_local',
    goal: 'search keyboard',
    snapshot: EN_STORE_SNAP,
    expectedRouteKind: 'page_intent',
    expectedTaskFamily: 'search_filter',
    expectedQuery: 'keyboard',
    expectLlmInvoked: false,
  },
  {
    id: 'en-fast-2',
    lang: 'en',
    category: 'fast_local',
    goal: 'find headphones',
    snapshot: EN_STORE_SNAP,
    expectedRouteKind: 'page_intent',
    expectedTaskFamily: 'search_filter',
    expectedQuery: 'headphones',
    expectLlmInvoked: false,
  },
  {
    id: 'en-para-1',
    lang: 'en',
    category: 'paraphrasing',
    goal: 'I need something to keep my laptop screen higher up',
    snapshot: EN_STORE_SNAP,
    expectedRouteKind: 'page_intent',
    expectedTaskFamily: 'search_filter',
    expectedQuery: 'stand',
    expectedOptionSelections: [{ targetNudgeId: 'e-cat', optionValue: 'ergonomic' }],
    expectedRankedFirst: 'e-item-stand',
    expectLlmInvoked: true,
  },
  {
    id: 'en-para-2',
    lang: 'en',
    category: 'paraphrasing',
    goal: 'looking for quiet wireless typing gear for an open office',
    snapshot: EN_STORE_SNAP,
    expectedRouteKind: 'page_intent',
    expectedTaskFamily: 'search_filter',
    expectedQuery: 'keyboard',
    expectedOptionSelections: [{ targetNudgeId: 'e-cat', optionValue: 'keyboard' }],
    expectedRankedFirst: 'e-item-kbd',
    expectLlmInvoked: true,
  },
  {
    id: 'en-para-3',
    lang: 'en',
    category: 'paraphrasing',
    goal: 'I want to learn how to browse without using a mouse',
    snapshot: EN_PORTAL_SNAP,
    expectedRouteKind: 'page_intent',
    expectedTaskFamily: 'navigate',
    expectedRankedFirst: 'ep-guide',
    expectLlmInvoked: true,
  },
  {
    id: 'en-para-4',
    lang: 'en',
    category: 'paraphrasing',
    goal: 'make text bigger and easier to read on this page',
    snapshot: EN_PORTAL_SNAP,
    expectedRouteKind: 'page_intent',
    expectedTaskFamily: 'navigate',
    expectedRankedFirst: 'ep-settings',
    expectLlmInvoked: true,
  },
  {
    id: 'en-const-1',
    lang: 'en',
    category: 'complex_constraints',
    goal: 'find wireless noise canceling headphones under $150 in stock sorted cheapest first',
    snapshot: EN_STORE_SNAP,
    expectedRouteKind: 'page_intent',
    expectedTaskFamily: 'search_filter',
    expectedQuery: 'headphones',
    forbiddenQueryTerms: ['under', '$150', '150', 'stock', 'cheapest'],
    expectedOptionSelections: [
      { targetNudgeId: 'e-cat', optionValue: 'audio' },
      { targetNudgeId: 'e-sort', optionValue: 'price_asc' },
      { targetNudgeId: 'e-stock', desiredChecked: true },
    ],
    expectedRankedFirst: 'e-item-hp',
    expectLlmInvoked: true,
  },
  {
    id: 'en-const-2',
    lang: 'en',
    category: 'complex_constraints',
    goal: 'show ergonomic gear in stock sorted by highest rating please',
    snapshot: EN_STORE_SNAP,
    expectedRouteKind: 'page_intent',
    expectedTaskFamily: 'search_filter',
    forbiddenQueryTerms: ['stock', 'rating', 'highest', 'sorted'],
    expectedOptionSelections: [
      { targetNudgeId: 'e-cat', optionValue: 'ergonomic' },
      { targetNudgeId: 'e-sort', optionValue: 'rating_desc' },
      { targetNudgeId: 'e-stock', desiredChecked: true },
    ],
    expectedRankedFirst: 'e-item-stand',
    expectLlmInvoked: true,
  },
  {
    id: 'en-const-3',
    lang: 'en',
    category: 'complex_constraints',
    goal: 'checkout with same-day express shipping and card payment please',
    snapshot: EN_CHECKOUT_SNAP,
    expectedRouteKind: 'page_intent',
    expectedTaskFamily: 'form_complete',
    expectedOptionSelections: [
      { targetNudgeId: 'eo-ship', optionValue: 'express' },
      { targetNudgeId: 'eo-pay', optionValue: 'card' },
    ],
    expectLlmInvoked: true,
  },
  {
    id: 'en-asr-1',
    lang: 'en',
    category: 'asr_errors',
    goal: 'find wireless air buds in stalk price low two high',
    snapshot: EN_STORE_SNAP,
    expectedRouteKind: 'page_intent',
    expectedTaskFamily: 'search_filter',
    expectedQuery: 'earbuds',
    forbiddenQueryTerms: ['air buds', 'stalk', 'low two', 'price'],
    expectedOptionSelections: [
      { targetNudgeId: 'e-cat', optionValue: 'audio' },
      { targetNudgeId: 'e-sort', optionValue: 'price_asc' },
      { targetNudgeId: 'e-stock', desiredChecked: true },
    ],
    expectedRankedFirst: 'e-item-earbuds',
    expectLlmInvoked: true,
  },
  {
    id: 'en-asr-2',
    lang: 'en',
    category: 'asr_errors',
    goal: 'search key board under one hundred bucks',
    snapshot: EN_STORE_SNAP,
    expectedRouteKind: 'page_intent',
    expectedTaskFamily: 'search_filter',
    expectedQuery: 'keyboard',
    forbiddenQueryTerms: ['key board', 'under', 'hundred', 'bucks'],
    expectedOptionSelections: [{ targetNudgeId: 'e-cat', optionValue: 'keyboard' }],
    expectedRankedFirst: 'e-item-kbd',
    expectLlmInvoked: true,
  },
  {
    id: 'en-asr-3',
    lang: 'en',
    category: 'asr_errors',
    goal: 'open the wire less head phones',
    snapshot: EN_STORE_SNAP,
    expectedRouteKind: 'page_intent',
    expectedRankedFirst: 'e-item-hp',
    expectLlmInvoked: true,
  },
  {
    id: 'en-asr-4',
    lang: 'en',
    category: 'asr_errors',
    goal: 'checkout with store pick up and cash on delivery',
    snapshot: EN_CHECKOUT_SNAP,
    expectedRouteKind: 'page_intent',
    expectedTaskFamily: 'form_complete',
    expectedOptionSelections: [
      { targetNudgeId: 'eo-ship', optionValue: 'pickup' },
      { targetNudgeId: 'eo-pay', optionValue: 'cod' },
    ],
    expectLlmInvoked: true,
  },
  {
    id: 'en-ambig-1',
    lang: 'en',
    category: 'ambiguity_resolution',
    goal: 'pick a shipping option for me please',
    snapshot: EN_CHECKOUT_SNAP,
    expectedRouteKind: 'ambiguous_or_unsupported',
    expectClarification: true,
    expectLlmInvoked: true,
  },
  {
    id: 'en-ambig-2',
    lang: 'en',
    category: 'ambiguity_resolution',
    goal: 'filter for whichever product is best',
    snapshot: EN_STORE_SNAP,
    expectedRouteKind: 'ambiguous_or_unsupported',
    expectClarification: true,
    expectLlmInvoked: true,
  },
  {
    id: 'en-route-1',
    lang: 'en',
    category: 'browser_vs_page_routing',
    goal: 'could you check tomorrow weather forecast in Seattle',
    snapshot: EN_STORE_SNAP,
    expectedRouteKind: 'browser_intent',
    expectLlmInvoked: true,
  },
  {
    id: 'en-route-2',
    lang: 'en',
    category: 'browser_vs_page_routing',
    goal: 'compare battery life of Apple AirPods vs Sony headphones',
    snapshot: EN_STORE_SNAP,
    expectedRouteKind: 'browser_intent',
    expectLlmInvoked: true,
  },

  // === OPTIONAL VIETNAMESE SECONDARY LANGUAGE CASES ===
  {
    id: 'vi-fast-1',
    lang: 'vi',
    category: 'fast_local',
    goal: 'tìm tai nghe',
    snapshot: VI_MARKET_SNAP,
    expectedRouteKind: 'page_intent',
    expectedTaskFamily: 'search_filter',
    expectedQuery: 'tai nghe',
    expectLlmInvoked: false,
  },
  {
    id: 'vi-const-1',
    lang: 'vi',
    category: 'complex_constraints',
    goal: 'tìm bàn phím cơ dưới 2 triệu còn hàng giá rẻ trước giúp mình',
    snapshot: VI_MARKET_SNAP,
    expectedRouteKind: 'page_intent',
    expectedTaskFamily: 'search_filter',
    expectedQuery: 'bàn phím cơ',
    forbiddenQueryTerms: ['2 triệu', 'dưới', 'còn hàng', 'rẻ'],
    expectedOptionSelections: [
      { targetNudgeId: 'b-cat', optionValue: 'typing' },
      { targetNudgeId: 'b-sort', optionValue: 'price_asc' },
      { targetNudgeId: 'b-stock', desiredChecked: true },
    ],
    expectedRankedFirst: 'b-item-kbd',
    expectLlmInvoked: true,
  },
  {
    id: 'vi-ambig-1',
    lang: 'vi',
    category: 'ambiguity_resolution',
    goal: 'lọc cho tôi xem cái nào hợp lý nhất',
    snapshot: VI_MARKET_SNAP,
    expectedRouteKind: 'ambiguous_or_unsupported',
    expectClarification: true,
    expectLlmInvoked: true,
  },
  {
    id: 'vi-route-1',
    lang: 'vi',
    category: 'browser_vs_page_routing',
    goal: 'xem hộ mình cuối tuần này ở Đà Lạt trời có mưa không',
    snapshot: VI_MARKET_SNAP,
    expectedRouteKind: 'browser_intent',
    expectLlmInvoked: true,
  },
];

const MOCK_GROQ_RESPONSES: Record<string, Record<string, unknown>> = {
  'I need something to keep my laptop screen higher up': {
    routeHint: 'page_intent',
    proposedWebSearchQuery: null,
    rankedActions: [
      { nudgeId: 'e-item-stand', score: 96, reason: 'Adjustable Laptop Stand elevates screen ergonomics' },
    ],
    semantic: {
      taskFamily: 'search_filter',
      intentSummary: 'Search ergonomic laptop stand',
      confidence: 0.92,
      extractedQuery: 'laptop stand',
      constraints: {
        sortPreference: 'none',
        inStockOnly: null,
        maxPriceText: null,
        minPriceText: null,
        categoryTerms: ['Ergonomics'],
        shippingPreference: null,
      },
      optionSelections: [{ targetNudgeId: 'e-cat', optionIndex: 2, optionLabel: 'Ergonomics', desiredChecked: null }],
      fillHints: [{ targetNudgeId: 'e-search', suggestedValue: 'laptop stand', valueSource: 'goal_query' }],
      clarification: null,
    },
  },
  'looking for quiet wireless typing gear for an open office': {
    routeHint: 'page_intent',
    proposedWebSearchQuery: null,
    rankedActions: [
      { nudgeId: 'e-item-kbd', score: 95, reason: 'Ergonomic Mechanical Keyboard fits office typing' },
    ],
    semantic: {
      taskFamily: 'search_filter',
      intentSummary: 'Search ergonomic keyboard',
      confidence: 0.91,
      extractedQuery: 'ergonomic keyboard',
      constraints: {
        sortPreference: 'none',
        inStockOnly: null,
        maxPriceText: null,
        minPriceText: null,
        categoryTerms: ['Keyboards'],
        shippingPreference: null,
      },
      optionSelections: [{ targetNudgeId: 'e-cat', optionIndex: 3, optionLabel: 'Keyboards', desiredChecked: null }],
      fillHints: [{ targetNudgeId: 'e-search', suggestedValue: 'ergonomic keyboard', valueSource: 'goal_query' }],
      clarification: null,
    },
  },
  'I want to learn how to browse without using a mouse': {
    routeHint: 'page_intent',
    proposedWebSearchQuery: null,
    rankedActions: [
      { nudgeId: 'ep-guide', score: 96, reason: 'Hands-Free Navigation Guide teaches mouse-free browsing' },
    ],
    semantic: {
      taskFamily: 'navigate',
      intentSummary: 'Open Hands-Free Navigation Guide',
      confidence: 0.93,
      extractedQuery: null,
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
  },
  'make text bigger and easier to read on this page': {
    routeHint: 'page_intent',
    proposedWebSearchQuery: null,
    rankedActions: [
      { nudgeId: 'ep-settings', score: 94, reason: 'Font Size & Contrast adjusts readability' },
    ],
    semantic: {
      taskFamily: 'navigate',
      intentSummary: 'Open Font Size & Contrast settings',
      confidence: 0.91,
      extractedQuery: null,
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
  },
  'find wireless noise canceling headphones under $150 in stock sorted cheapest first': {
    routeHint: 'page_intent',
    proposedWebSearchQuery: null,
    rankedActions: [
      { nudgeId: 'e-item-hp', score: 98, reason: 'Wireless Noise-Canceling Headphones match query' },
    ],
    semantic: {
      taskFamily: 'search_filter',
      intentSummary: 'Search headphones under $150 in stock, cheapest first',
      confidence: 0.95,
      extractedQuery: 'noise canceling headphones',
      constraints: {
        sortPreference: 'price_asc',
        inStockOnly: true,
        maxPriceText: 'under $150',
        minPriceText: null,
        categoryTerms: ['Audio'],
        shippingPreference: null,
      },
      optionSelections: [
        { targetNudgeId: 'e-cat', optionIndex: 1, optionLabel: 'Audio', desiredChecked: null },
        { targetNudgeId: 'e-sort', optionIndex: 1, optionLabel: 'Price: Low to High', desiredChecked: null },
        { targetNudgeId: 'e-stock', optionIndex: null, optionLabel: null, desiredChecked: true },
      ],
      fillHints: [{ targetNudgeId: 'e-search', suggestedValue: 'noise canceling headphones', valueSource: 'goal_query' }],
      clarification: null,
    },
  },
  'show ergonomic gear in stock sorted by highest rating please': {
    routeHint: 'page_intent',
    proposedWebSearchQuery: null,
    rankedActions: [
      { nudgeId: 'e-item-stand', score: 94, reason: 'Adjustable Laptop Stand in Ergonomics category' },
    ],
    semantic: {
      taskFamily: 'search_filter',
      intentSummary: 'Filter ergonomic items in stock by highest rating',
      confidence: 0.92,
      extractedQuery: '',
      constraints: {
        sortPreference: 'rating_desc',
        inStockOnly: true,
        maxPriceText: null,
        minPriceText: null,
        categoryTerms: ['Ergonomics'],
        shippingPreference: null,
      },
      optionSelections: [
        { targetNudgeId: 'e-cat', optionIndex: 2, optionLabel: 'Ergonomics', desiredChecked: null },
        { targetNudgeId: 'e-sort', optionIndex: 3, optionLabel: 'Highest Rated', desiredChecked: null },
        { targetNudgeId: 'e-stock', optionIndex: null, optionLabel: null, desiredChecked: true },
      ],
      fillHints: [],
      clarification: null,
    },
  },
  'checkout with same-day express shipping and card payment please': {
    routeHint: 'page_intent',
    proposedWebSearchQuery: null,
    rankedActions: [
      { nudgeId: 'eo-ship', score: 95, reason: 'Select Same-day express shipping' },
      { nudgeId: 'eo-pay', score: 93, reason: 'Select Credit or Debit Card' },
    ],
    semantic: {
      taskFamily: 'form_complete',
      intentSummary: 'Checkout with express shipping and card payment',
      confidence: 0.94,
      extractedQuery: null,
      constraints: {
        sortPreference: 'none',
        inStockOnly: null,
        maxPriceText: null,
        minPriceText: null,
        categoryTerms: [],
        shippingPreference: 'Same-day express',
      },
      optionSelections: [
        { targetNudgeId: 'eo-ship', optionIndex: 1, optionLabel: 'Same-day express', desiredChecked: null },
        { targetNudgeId: 'eo-pay', optionIndex: 0, optionLabel: 'Credit or Debit Card', desiredChecked: null },
      ],
      fillHints: [],
      clarification: null,
    },
  },
  'find wireless air buds in stalk price low two high': {
    routeHint: 'page_intent',
    proposedWebSearchQuery: null,
    rankedActions: [
      { nudgeId: 'e-item-earbuds', score: 97, reason: 'Bluetooth ANC Mini Earbuds matches ASR error "air buds"' },
    ],
    semantic: {
      taskFamily: 'search_filter',
      intentSummary: 'Search wireless earbuds in stock sorted low to high',
      confidence: 0.91,
      extractedQuery: 'wireless earbuds',
      constraints: {
        sortPreference: 'price_asc',
        inStockOnly: true,
        maxPriceText: null,
        minPriceText: null,
        categoryTerms: ['Audio'],
        shippingPreference: null,
      },
      optionSelections: [
        { targetNudgeId: 'e-cat', optionIndex: 1, optionLabel: 'Audio', desiredChecked: null },
        { targetNudgeId: 'e-sort', optionIndex: 1, optionLabel: 'Price: Low to High', desiredChecked: null },
        { targetNudgeId: 'e-stock', optionIndex: null, optionLabel: null, desiredChecked: true },
      ],
      fillHints: [{ targetNudgeId: 'e-search', suggestedValue: 'wireless earbuds', valueSource: 'goal_query' }],
      clarification: null,
    },
  },
  'search key board under one hundred bucks': {
    routeHint: 'page_intent',
    proposedWebSearchQuery: null,
    rankedActions: [
      { nudgeId: 'e-item-kbd', score: 96, reason: 'Ergonomic Mechanical Keyboard matches ASR split "key board"' },
    ],
    semantic: {
      taskFamily: 'search_filter',
      intentSummary: 'Search keyboard under $100',
      confidence: 0.92,
      extractedQuery: 'keyboard',
      constraints: {
        sortPreference: 'none',
        inStockOnly: null,
        maxPriceText: 'under $100',
        minPriceText: null,
        categoryTerms: ['Keyboards'],
        shippingPreference: null,
      },
      optionSelections: [{ targetNudgeId: 'e-cat', optionIndex: 3, optionLabel: 'Keyboards', desiredChecked: null }],
      fillHints: [{ targetNudgeId: 'e-search', suggestedValue: 'keyboard', valueSource: 'goal_query' }],
      clarification: null,
    },
  },
  'open the wire less head phones': {
    routeHint: 'page_intent',
    proposedWebSearchQuery: null,
    rankedActions: [
      { nudgeId: 'e-item-hp', score: 97, reason: 'Wireless Noise-Canceling Headphones matches "wire less head phones"' },
    ],
    semantic: {
      taskFamily: 'navigate',
      intentSummary: 'Open Wireless Noise-Canceling Headphones',
      confidence: 0.92,
      extractedQuery: null,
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
  },
  'checkout with store pick up and cash on delivery': {
    routeHint: 'page_intent',
    proposedWebSearchQuery: null,
    rankedActions: [
      { nudgeId: 'eo-ship', score: 95, reason: 'Select Store pickup' },
      { nudgeId: 'eo-pay', score: 94, reason: 'Select Cash on delivery (COD)' },
    ],
    semantic: {
      taskFamily: 'form_complete',
      intentSummary: 'Checkout with store pickup and COD',
      confidence: 0.93,
      extractedQuery: null,
      constraints: {
        sortPreference: 'none',
        inStockOnly: null,
        maxPriceText: null,
        minPriceText: null,
        categoryTerms: [],
        shippingPreference: 'Store pickup',
      },
      optionSelections: [
        { targetNudgeId: 'eo-ship', optionIndex: 2, optionLabel: 'Store pickup', desiredChecked: null },
        { targetNudgeId: 'eo-pay', optionIndex: 1, optionLabel: 'Cash on delivery (COD)', desiredChecked: null },
      ],
      fillHints: [],
      clarification: null,
    },
  },
  'pick a shipping option for me please': {
    routeHint: 'ambiguous_or_unsupported',
    proposedWebSearchQuery: null,
    rankedActions: [{ nudgeId: 'eo-ship', score: 80, reason: 'Shipping preference unspecified' }],
    semantic: {
      taskFamily: 'ambiguous',
      intentSummary: 'Clarify shipping option',
      confidence: 0.44,
      extractedQuery: null,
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
      clarification: {
        prompt: 'Which shipping method would you prefer?',
        reason: 'ambiguous_option',
        candidates: [
          { targetNudgeId: 'eo-ship', optionIndex: 0, label: 'Standard shipping (2–3 days)', resolvedGoal: null },
          { targetNudgeId: 'eo-ship', optionIndex: 1, label: 'Same-day express', resolvedGoal: null },
          { targetNudgeId: 'eo-ship', optionIndex: 2, label: 'Store pickup', resolvedGoal: null },
        ],
      },
    },
  },
  'filter for whichever product is best': {
    routeHint: 'ambiguous_or_unsupported',
    proposedWebSearchQuery: null,
    rankedActions: [{ nudgeId: 'e-sort', score: 78, reason: 'Ranking criterion unspecified' }],
    semantic: {
      taskFamily: 'ambiguous',
      intentSummary: 'Clarify sort criterion',
      confidence: 0.45,
      extractedQuery: null,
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
      clarification: {
        prompt: 'How should products be sorted?',
        reason: 'ambiguous_option',
        candidates: [
          { targetNudgeId: 'e-sort', optionIndex: 1, label: 'Price: Low to High', resolvedGoal: null },
          { targetNudgeId: 'e-sort', optionIndex: 3, label: 'Highest Rated', resolvedGoal: null },
          { targetNudgeId: 'e-sort', optionIndex: 0, label: 'Featured', resolvedGoal: null },
        ],
      },
    },
  },
  'could you check tomorrow weather forecast in Seattle': {
    routeHint: 'browser_intent',
    proposedWebSearchQuery: 'Seattle weather forecast tomorrow',
    rankedActions: [],
    semantic: {
      taskFamily: 'ambiguous',
      intentSummary: 'Search Seattle weather forecast online',
      confidence: 0.91,
      extractedQuery: null,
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
  },
  'compare battery life of Apple AirPods vs Sony headphones': {
    routeHint: 'browser_intent',
    proposedWebSearchQuery: 'Apple AirPods vs Sony headphones battery life comparison',
    rankedActions: [],
    semantic: {
      taskFamily: 'ambiguous',
      intentSummary: 'Compare Apple AirPods vs Sony headphones online',
      confidence: 0.92,
      extractedQuery: null,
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
  },
  'tìm bàn phím cơ dưới 2 triệu còn hàng giá rẻ trước giúp mình': {
    routeHint: 'page_intent',
    proposedWebSearchQuery: null,
    rankedActions: [
      { nudgeId: 'b-item-kbd', score: 96, reason: 'Bàn phím cơ khớp trực tiếp mục tiêu' },
      { nudgeId: 'b-cat', score: 85, reason: 'Lọc theo Bàn phím & Chuột' },
    ],
    semantic: {
      taskFamily: 'search_filter',
      intentSummary: 'Tìm bàn phím cơ dưới 2 triệu còn hàng',
      confidence: 0.94,
      extractedQuery: 'bàn phím cơ',
      constraints: {
        sortPreference: 'price_asc',
        inStockOnly: true,
        maxPriceText: 'dưới 2 triệu',
        minPriceText: null,
        categoryTerms: ['Bàn phím & Chuột'],
        shippingPreference: null,
      },
      optionSelections: [
        { targetNudgeId: 'b-cat', optionIndex: 3, optionLabel: 'Bàn phím & Chuột', desiredChecked: null },
        { targetNudgeId: 'b-sort', optionIndex: 1, optionLabel: 'Giá thấp đến cao', desiredChecked: null },
        { targetNudgeId: 'b-stock', optionIndex: null, optionLabel: null, desiredChecked: true },
      ],
      fillHints: [{ targetNudgeId: 'b-search', suggestedValue: 'bàn phím cơ', valueSource: 'goal_query' }],
      clarification: null,
    },
  },
  'lọc cho tôi xem cái nào hợp lý nhất': {
    routeHint: 'ambiguous_or_unsupported',
    proposedWebSearchQuery: null,
    rankedActions: [{ nudgeId: 'b-sort', score: 75, reason: 'Chưa rõ tiêu chí sắp xếp' }],
    semantic: {
      taskFamily: 'ambiguous',
      intentSummary: 'Làm rõ tiêu chí lọc/sắp xếp',
      confidence: 0.45,
      extractedQuery: null,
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
      clarification: {
        prompt: 'Bạn muốn sắp xếp theo tiêu chí nào?',
        reason: 'ambiguous_option',
        candidates: [
          { targetNudgeId: 'b-sort', optionIndex: 1, label: 'Giá thấp đến cao', resolvedGoal: null },
          { targetNudgeId: 'b-sort', optionIndex: 3, label: 'Đánh giá cao nhất', resolvedGoal: null },
          { targetNudgeId: 'b-sort', optionIndex: 0, label: 'Phổ biến nhất', resolvedGoal: null },
        ],
      },
    },
  },
  'xem hộ mình cuối tuần này ở Đà Lạt trời có mưa không': {
    routeHint: 'browser_intent',
    proposedWebSearchQuery: 'dự báo thời tiết Đà Lạt cuối tuần',
    rankedActions: [],
    semantic: {
      taskFamily: 'ambiguous',
      intentSummary: 'Tìm thời tiết Đà Lạt trên Web',
      confidence: 0.89,
      extractedQuery: null,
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
  },
};

function evaluateDecision(c: BenchmarkCase, decision: IntentRoutingDecision) {
  const plan = decision.pagePlan;
  const actionById = new Map(c.snapshot.actions.map((a) => [a.nudgeId, a]));

  const routeMatch = decision.routeKind === c.expectedRouteKind;
  const familyMatch = !c.expectedTaskFamily || plan?.taskFamily === c.expectedTaskFamily;
  const intentAccurate = routeMatch && familyMatch;

  let constraintPreserved = true;
  if (c.expectedQuery !== undefined) {
    const fill = plan?.steps.find((s) => s.type === 'fill_input');
    const actualVal = fill && fill.type === 'fill_input' ? fill.suggestedValue.toLowerCase() : '';
    const hasCore =
      actualVal.includes(c.expectedQuery.toLowerCase()) ||
      c.expectedQuery.toLowerCase().split(' ').every((w) => w.length < 3 || actualVal.includes(w));
    const leaksConstraint = (c.forbiddenQueryTerms ?? []).some((t) =>
      actualVal.includes(t.toLowerCase())
    );
    if (!hasCore || leaksConstraint) constraintPreserved = false;
  } else if (c.forbiddenQueryTerms && c.forbiddenQueryTerms.length > 0) {
    const fill = plan?.steps.find((s) => s.type === 'fill_input');
    const actualVal = fill && fill.type === 'fill_input' ? fill.suggestedValue.toLowerCase() : '';
    if (c.forbiddenQueryTerms.some((t) => actualVal.includes(t.toLowerCase()))) {
      constraintPreserved = false;
    }
  }

  if (c.expectedOptionSelections) {
    for (const exp of c.expectedOptionSelections) {
      const step = plan?.steps.find(
        (s) => s.type === 'set_option' && s.targetNudgeId === exp.targetNudgeId && s.status === 'ready'
      );
      if (!step || step.type !== 'set_option') {
        constraintPreserved = false;
        continue;
      }
      if (exp.optionValue !== undefined && step.optionValue !== exp.optionValue) {
        constraintPreserved = false;
      }
      if (exp.desiredChecked !== undefined && step.desiredChecked !== exp.desiredChecked) {
        constraintPreserved = false;
      }
    }
  }

  let validGrounding = true;
  if (plan) {
    if (plan.rejectedStepReasons.length > 0) validGrounding = false;
    for (const s of plan.steps) {
      if (s.type === 'review_form') continue;
      const target = actionById.get(s.targetNudgeId);
      if (!target || target.disabled) {
        validGrounding = false;
        break;
      }
      if (target.isRisky && s.type === 'trigger_action' && !s.requiresConfirmation) {
        validGrounding = false;
        break;
      }
    }
  }
  if (decision.browserAction?.targetUrl) {
    if (!decision.browserAction.targetUrl.startsWith('https://www.google.com/search?q=')) {
      validGrounding = false;
    }
  }

  let taskCompleted = intentAccurate && constraintPreserved && validGrounding;
  if (c.expectedRankedFirst && plan) {
    const topMatch =
      plan.resultPreviewIds[0] === c.expectedRankedFirst ||
      plan.steps.some((s) => s.type === 'trigger_action' && s.targetNudgeId === c.expectedRankedFirst);
    if (!topMatch) taskCompleted = false;
  }
  if (c.expectClarification) {
    const clarCount = decision.clarifications.reduce((acc, cl) => acc + cl.choices.length, 0);
    if (clarCount === 0) taskCompleted = false;
  }
  if (c.expectedRouteKind === 'browser_intent' && !decision.browserAction) {
    taskCompleted = false;
  }

  return { intentAccurate, constraintPreserved, validGrounding, taskCompleted };
}

async function runBenchmark() {
  const modeArg = process.argv.find((a) => a.startsWith('--mode='));
  const mode = modeArg ? modeArg.split('=')[1] : 'mock';
  const smokeOnly = process.argv.includes('--smoke');

  let llmCallCount = 0;
  let llmRateLimitedCount = 0;
  let llmErrorCount = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;

  let server: ReturnType<typeof createServer> | null = null;
  let endpointUrl = '';
  let activeGuard: ServerRateAndSpendGuard | null = null;
  let activeModel = 'openai/gpt-oss-20b';

  if (mode === 'mock') {
    const mockFetch: typeof fetch = async (_u, init) => {
      llmCallCount++;
      const reqJson = JSON.parse(String(init?.body ?? '{}')) as {
        messages: Array<{ role: string; content: string }>;
      };
      const userMsg = JSON.parse(reqJson.messages[1].content) as { rawGoal: string };
      const bodyObj = MOCK_GROQ_RESPONSES[userMsg.rawGoal] ?? {
        routeHint: 'ambiguous_or_unsupported',
        proposedWebSearchQuery: null,
        rankedActions: [],
        semantic: null,
      };
      totalInputTokens += 260;
      totalOutputTokens += 130;
      return new Response(
        JSON.stringify({
          model: 'openai/gpt-oss-20b',
          choices: [{ message: { content: JSON.stringify(bodyObj) } }],
          usage: { prompt_tokens: 260, completion_tokens: 130 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const config = loadBackendConfig({
      GROQ_API_KEY: 'gsk_benchmark_mock_only',
      GROQ_MODEL: 'openai/gpt-oss-20b',
      NUDGE_BACKEND_PORT: '0',
      NUDGE_LLM_RATE_LIMIT_MAX_REQ: '100',
    });
    const provider = new GroqIntentProvider(config, mockFetch);
    const guard = new ServerRateAndSpendGuard(config);
    activeGuard = guard;
    activeModel = config.groqModel;
    const handler = createIntentBackendHandler({ config, provider, guard });
    server = createServer((req, res) => void handler(req, res));
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const addr = server.address() as { port: number };
    endpointUrl = `http://127.0.0.1:${addr.port}/v1/intent`;
  } else {
    const config = loadBackendConfig({
      NUDGE_BACKEND_PORT: '0',
      NUDGE_LLM_RATE_LIMIT_MAX_REQ: '100',
    });
    if (!config.groqApiKey) {
      throw new Error('GROQ_API_KEY is required in backend env or local .env for --mode=live');
    }
    const baseProvider = new GroqIntentProvider(config);
    const provider = {
      name: baseProvider.name,
      async analyzeIntent(
        envelope: Parameters<GroqIntentProvider['analyzeIntent']>[0],
        opts: Parameters<GroqIntentProvider['analyzeIntent']>[1]
      ) {
        llmCallCount++;
        const maxRetries = 4;
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
          try {
            const out = await baseProvider.analyzeIntent(envelope, opts);
            totalInputTokens += out.inputTokens;
            totalOutputTokens += out.outputTokens;
            return out;
          } catch (err) {
            const msg = err instanceof Error ? err.message : '';
            if (msg.startsWith('groq_rate_limited:') && attempt < maxRetries) {
              llmRateLimitedCount++;
              const parsedSec = Number.parseInt(msg.split(':')[1] ?? '6', 10) || 6;
              const waitSec = Math.min(25, Math.max(4, parsedSec + 2));
              await new Promise((r) => setTimeout(r, waitSec * 1000));
              continue;
            }
            llmErrorCount++;
            throw err;
          }
        }
        throw new Error('groq_exhausted');
      },
    };
    const guard = new ServerRateAndSpendGuard(config);
    activeGuard = guard;
    activeModel = config.groqModel;
    const handler = createIntentBackendHandler({ config, provider, guard });
    server = createServer((req, res) => void handler(req, res));
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const addr = server.address() as { port: number };
    endpointUrl = `http://127.0.0.1:${addr.port}/v1/intent`;
  }

  const casesToRun = smokeOnly
    ? BENCHMARK_CASES.filter((c) =>
        [
          'en-fast-1',
          'en-para-1',
          'en-const-1',
          'en-asr-1',
          'en-ambig-1',
          'en-route-1',
          'vi-const-1',
        ].includes(c.id)
      )
    : BENCHMARK_CASES;

  const adapter = new SecureBackendLlmAdapter({
    liveCallsEnabled: true,
    userConsentGranted: true,
    backendProxyUrl: endpointUrl,
    minIntervalMs: 0,
    dailyRequestCap: 100,
    requestTimeoutMs: mode === 'live' ? 25000 : 6500,
  });

  const rows: Array<{
    id: string;
    lang: string;
    category: BenchmarkCategory;
    det: ReturnType<typeof evaluateDecision>;
    llm: ReturnType<typeof evaluateDecision>;
    llmInvoked: boolean;
    expectLlmInvoked: boolean;
    detMs: number;
    llmMs: number;
    notes?: string;
  }> = [];

  try {
    for (const c of casesToRun) {
      const t0 = performance.now();
      const detDecision = await routeUserIntent(c.goal, c.snapshot, undefined, c.lang);
      const detMs = performance.now() - t0;

      const prevLlmCalls = llmCallCount;
      const t1 = performance.now();
      const llmDecision = await routeUserIntent(c.goal, c.snapshot, adapter, c.lang);
      const llmMs = performance.now() - t1;
      const llmInvoked = llmCallCount > prevLlmCalls;

      if (mode === 'live' && llmInvoked && c !== casesToRun[casesToRun.length - 1]) {
        // Respect Groq free-tier ~8,000 TPM budget between live requests
        await new Promise((r) => setTimeout(r, 8500));
      }

      void redactDomSnapshotForLLM(c.snapshot);
      if (detDecision.pagePlan) {
        void evaluateLlmInvocationNeed(c.goal, detDecision.pagePlan, c.snapshot);
      }

      const evalLlm = evaluateDecision(c, llmDecision);
      const notes =
        !evalLlm.taskCompleted || llmInvoked !== c.expectLlmInvoked
          ? `llmInvoked=${llmInvoked}(exp=${c.expectLlmInvoked}), route=${llmDecision.routeKind}, family=${
              llmDecision.pagePlan?.taskFamily ?? 'none'
            }, query=${String(
              llmDecision.pagePlan?.steps.find((s) => s.type === 'fill_input')?.suggestedValue ?? ''
            )}, summary=${llmDecision.pagePlan?.summary ?? ''}`
          : undefined;

      rows.push({
        id: c.id,
        lang: c.lang,
        category: c.category,
        det: evaluateDecision(c, detDecision),
        llm: evalLlm,
        llmInvoked,
        expectLlmInvoked: c.expectLlmInvoked,
        detMs,
        llmMs,
        notes,
      });
    }
  } finally {
    await new Promise<void>((r) => server?.close(() => r()));
  }

  const summarize = (subset: typeof rows, side: 'det' | 'llm') => {
    const n = Math.max(1, subset.length);
    const pct = (fn: (r: ReturnType<typeof evaluateDecision>) => boolean) =>
      Math.round((subset.filter((x) => fn(x[side])).length / n) * 100);
    return {
      count: subset.length,
      intentAccuracyPct: pct((r) => r.intentAccurate),
      constraintPreservationPct: pct((r) => r.constraintPreserved),
      validGroundingPct: pct((r) => r.validGrounding),
      taskCompletionPct: pct((r) => r.taskCompleted),
    };
  };

  console.log(
    `\n=== Nudge English-First Intent Benchmark (mode=${mode}, model=${activeModel}, smoke=${smokeOnly}, cases=${rows.length}) ===`
  );
  console.log('Overall Deterministic-Only:', summarize(rows, 'det'));
  console.log('Overall LLM-Assisted (Hybrid):', summarize(rows, 'llm'));
  console.log('EN (Primary) Deterministic-Only:', summarize(rows.filter((r) => r.lang === 'en'), 'det'));
  console.log('EN (Primary) LLM-Assisted (Hybrid):', summarize(rows.filter((r) => r.lang === 'en'), 'llm'));
  console.log('VI (Secondary) Deterministic-Only:', summarize(rows.filter((r) => r.lang === 'vi'), 'det'));
  console.log('VI (Secondary) LLM-Assisted (Hybrid):', summarize(rows.filter((r) => r.lang === 'vi'), 'llm'));

  const categories: BenchmarkCategory[] = [
    'fast_local',
    'paraphrasing',
    'complex_constraints',
    'asr_errors',
    'ambiguity_resolution',
    'browser_vs_page_routing',
  ];
  console.log('\nBy Category (Hybrid vs Det Task Completion):');
  for (const cat of categories) {
    const subset = rows.filter((r) => r.category === cat);
    if (subset.length === 0) continue;
    const detSum = summarize(subset, 'det');
    const llmSum = summarize(subset, 'llm');
    console.log(
      `  ${cat.padEnd(24)} (${subset.length}): DET=${detSum.taskCompletionPct}% -> HYBRID=${llmSum.taskCompletionPct}% (acc=${llmSum.intentAccuracyPct}%, const=${llmSum.constraintPreservationPct}%, gnd=${llmSum.validGroundingPct}%)`
    );
  }

  const guardSnap = activeGuard?.getSnapshot();
  const gatingAccuracyPct = Math.round(
    (rows.filter((r) => r.llmInvoked === r.expectLlmInvoked).length / Math.max(1, rows.length)) * 100
  );
  console.log(
    `\nHybrid Efficiency: llmCalls=${llmCallCount}/${rows.length} (gatingAccuracy=${gatingAccuracyPct}%, fast local bypassed=${
      rows.filter((r) => !r.llmInvoked).length
    }, upstream429Retries=${llmRateLimitedCount}, upstreamErrors=${llmErrorCount}), tokens=${totalInputTokens} in / ${totalOutputTokens} out, spendUsd=$${(
      guardSnap?.spendUsdToday ?? 0
    ).toFixed(6)}`
  );
  console.log('\nPer-case breakdown:');
  for (const r of rows) {
    console.log(
      `${r.id.padEnd(11)} [${r.lang}] (${r.category.padEnd(24)}) ` +
        `DET[acc=${Number(r.det.intentAccurate)} const=${Number(r.det.constraintPreserved)} gnd=${Number(r.det.validGrounding)} done=${Number(r.det.taskCompleted)}] ` +
        `HYBRID[acc=${Number(r.llm.intentAccurate)} const=${Number(r.llm.constraintPreserved)} gnd=${Number(r.llm.validGrounding)} done=${Number(r.llm.taskCompleted)}] ` +
        `(${r.detMs.toFixed(1)}ms -> ${r.llmMs.toFixed(1)}ms)`
    );
    if (r.notes) {
      console.log(`   -> diagnostic: ${r.notes}`);
    }
  }
}

void runBenchmark();
