import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGoalPresets,
  compileDeterministicIntent,
  compileSemanticIntentPlan,
  redactDomSnapshotForLLM,
  validateIntentPlan,
} from '../src/shared/intentCompiler';
import { MockLlmIntentAdapter, resolveIntentWithFallback } from '../src/shared/llmAdapter';
import { buildIntentWorkspaceEntries } from '../src/content/restructurer';
import { classifyRisk } from '../src/content/domExtractor';
import type { DomSnapshot, IntentPlan, LlmIntentAdapter } from '../src/shared/intentTypes';
import type { AdaptiveActionItem } from '../src/shared/types';

function createForgeMartSnapshot(): {
  snapshot: DomSnapshot;
  items: AdaptiveActionItem[];
} {
  const actions: DomSnapshot['actions'] = [
    {
      nudgeId: 'nudge-search-input',
      kind: 'input',
      label: 'Tìm sản phẩm (ví dụ: Tai nghe, Bàn phím...)',
      rawLabel: 'Tìm sản phẩm (ví dụ: Tai nghe, Bàn phím...)',
      category: 'search',
      fieldRole: 'search',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'nudge-search-btn',
      kind: 'button',
      label: 'Tìm kiếm',
      rawLabel: 'Tìm kiếm',
      category: 'search',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'nudge-filter-cat',
      kind: 'select',
      label: 'Danh mục',
      rawLabel: 'Danh mục',
      category: 'action',
      fieldRole: 'filter',
      filterGroup: 'product-filters',
      filled: false,
      disabled: false,
      isRisky: false,
      options: [
        { index: 0, value: 'all', label: 'Tất cả danh mục', selected: true, disabled: false },
        { index: 1, value: 'Audio', label: 'Âm thanh', selected: false, disabled: false },
        { index: 2, value: 'Input', label: 'Bàn phím & Chuột', selected: false, disabled: false },
        { index: 3, value: 'Monitor', label: 'Màn hình & Phụ kiện', selected: false, disabled: false },
      ],
    },
    {
      nudgeId: 'nudge-filter-sort',
      kind: 'select',
      label: 'Sắp xếp',
      rawLabel: 'Sắp xếp',
      category: 'action',
      fieldRole: 'sort',
      filterGroup: 'product-filters',
      filled: false,
      disabled: false,
      isRisky: false,
      options: [
        { index: 0, value: 'default', label: 'Mặc định', selected: true, disabled: false },
        { index: 1, value: 'price_asc', label: 'Giá: Thấp đến Cao', selected: false, disabled: false },
        { index: 2, value: 'price_desc', label: 'Giá: Cao đến Thấp', selected: false, disabled: false },
      ],
    },
    {
      nudgeId: 'nudge-filter-instock',
      kind: 'checkbox',
      label: 'Chỉ sản phẩm còn hàng',
      rawLabel: 'Chỉ sản phẩm còn hàng',
      category: 'action',
      fieldRole: 'filter',
      filterGroup: 'product-filters',
      filled: false,
      checked: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'nudge-reset-filters',
      kind: 'button',
      label: 'Đặt lại bộ lọc',
      rawLabel: 'Đặt lại bộ lọc',
      category: 'action',
      filterGroup: 'product-filters',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'nudge-name',
      kind: 'input',
      label: 'Họ và tên người nhận',
      rawLabel: 'Họ và tên người nhận',
      category: 'form',
      formId: 'form-1',
      fieldRole: 'fullName',
      required: true,
      filled: true,
      disabled: false,
      isRisky: false,
      hint: 'Nguyễn Văn Bí Mật',
    },
    {
      nudgeId: 'nudge-phone',
      kind: 'input',
      label: 'Số điện thoại',
      rawLabel: 'Số điện thoại',
      category: 'form',
      formId: 'form-1',
      fieldRole: 'phone',
      required: true,
      filled: true,
      disabled: false,
      isRisky: false,
      hint: '0987654321',
    },
    {
      nudgeId: 'nudge-shipping',
      kind: 'select',
      label: 'Phương thức giao hàng',
      rawLabel: 'Phương thức giao hàng',
      category: 'form',
      formId: 'form-1',
      required: true,
      filled: true,
      disabled: false,
      isRisky: false,
      options: [
        { index: 0, value: 'standard', label: 'Giao tiêu chuẩn (Miễn phí)', selected: true, disabled: false },
        { index: 1, value: 'express', label: 'Giao nhanh 2h (+30k)', selected: false, disabled: false },
      ],
    },
    {
      nudgeId: 'nudge-checkout-submit',
      kind: 'button',
      label: 'Xác nhận đặt hàng',
      rawLabel: 'Xác nhận đặt hàng',
      category: 'risky',
      formId: 'form-1',
      filled: false,
      disabled: false,
      isRisky: true,
    },
    {
      nudgeId: 'nudge-nav-products',
      kind: 'link',
      label: 'Sản phẩm',
      rawLabel: 'Sản phẩm',
      category: 'navigation',
      filled: false,
      disabled: false,
      isRisky: false,
    },
  ];

  const items: AdaptiveActionItem[] = actions.map((a, idx) => ({
    id: a.nudgeId,
    label: a.label,
    rawLabel: a.rawLabel,
    category: a.category,
    kind: a.kind,
    nudgeId: a.nudgeId,
    score: 100 - idx,
    isRisky: a.isRisky,
    hint: a.hint,
    usageCount: 0,
    formId: a.formId,
    checked: a.checked,
    required: a.required,
    hasValue: a.filled,
    filterGroup: a.filterGroup,
    options: a.options,
  }));

  const snapshot: DomSnapshot = {
    snapshotId: 'snap-1-abc',
    tabScopeId: 'tab-test-1',
    url: 'http://127.0.0.1:4173/sandbox.html',
    origin: 'http://127.0.0.1:4173',
    pathname: '/sandbox.html',
    title: 'ForgeMart Sandbox',
    capturedAt: Date.now(),
    actions,
    headings: ['ForgeMart', 'Thanh toán nhanh'],
  };

  return { snapshot, items };
}

test('Intent Compiler: two distinct intents on same snapshot yield distinct adaptive workspaces', () => {
  const { snapshot, items } = createForgeMartSnapshot();

  const searchPlan = compileDeterministicIntent('tìm tai nghe lọc giá tăng dần', snapshot);
  const formPlan = compileDeterministicIntent('điền biểu mẫu thanh toán', snapshot);

  assert.equal(searchPlan.taskFamily, 'search_filter');
  assert.equal(formPlan.taskFamily, 'form_complete');

  const searchEntries = buildIntentWorkspaceEntries(searchPlan, snapshot, items);
  const formEntries = buildIntentWorkspaceEntries(formPlan, snapshot, items);

  assert.ok(searchEntries.some((e) => e.kind === 'quick_chip'));
  assert.ok(searchEntries.some((e) => e.step?.type === 'set_option' && e.step.optionValue === 'price_asc'));
  assert.equal(searchEntries.some((e) => e.kind === 'autofill_macro'), false);

  assert.ok(formEntries.some((e) => e.kind === 'autofill_macro'));
  assert.ok(formEntries.some((e) => e.kind === 'review_form_summary'));
  assert.equal(formEntries.some((e) => e.kind === 'quick_chip'), false);
});

test('Intent Compiler: search_filter resolves query, category, sort option identity, and in-stock filter', () => {
  const { snapshot } = createForgeMartSnapshot();
  const plan = compileDeterministicIntent('tìm tai nghe còn hàng giá tăng dần', snapshot);

  assert.equal(plan.taskFamily, 'search_filter');
  assert.equal(plan.source, 'deterministic');

  const fillStep = plan.steps.find((s) => s.type === 'fill_input');
  assert.ok(fillStep && fillStep.type === 'fill_input');
  assert.equal(fillStep.targetNudgeId, 'nudge-search-input');
  assert.match(fillStep.suggestedValue.toLowerCase(), /tai nghe/);

  const sortStep = plan.steps.find(
    (s) => s.type === 'set_option' && s.targetNudgeId === 'nudge-filter-sort'
  );
  assert.ok(sortStep && sortStep.type === 'set_option');
  assert.equal(sortStep.optionIndex, 1);
  assert.equal(sortStep.optionValue, 'price_asc');
  assert.equal(sortStep.optionLabel, 'Giá: Thấp đến Cao');

  const stockStep = plan.steps.find(
    (s) => s.type === 'set_option' && s.targetNudgeId === 'nudge-filter-instock'
  );
  assert.ok(stockStep && stockStep.type === 'set_option');
  assert.equal(stockStep.desiredChecked, true);
});

test('Intent Compiler: unknown or ambiguous goal emits gesture-selectable clarification choices', () => {
  const { snapshot } = createForgeMartSnapshot();
  const presets = buildGoalPresets(snapshot);
  assert.ok(presets.length >= 2);

  const ambiguous = compileDeterministicIntent('asdfghjkl', snapshot);
  assert.equal(ambiguous.taskFamily, 'ambiguous');
  assert.ok(ambiguous.clarifications.length >= 1);
  assert.ok(ambiguous.clarifications[0].choices.length >= 2);
  assert.ok(ambiguous.clarifications[0].choices.every((c) => typeof c.resolvedGoal === 'string'));
});

test('Privacy & LLM Adapter: redacts PII values and falls back cleanly on adapter failure', async () => {
  const { snapshot } = createForgeMartSnapshot();
  const redacted = redactDomSnapshotForLLM(snapshot);

  const serialized = JSON.stringify(redacted);
  assert.equal(serialized.includes('Nguyễn Văn Bí Mật'), false);
  assert.equal(serialized.includes('0987654321'), false);
  assert.equal(redacted.snapshotId, snapshot.snapshotId);

  const mockAdapter = new MockLlmIntentAdapter();
  const resolved = await resolveIntentWithFallback('đồ bàn làm việc tiết kiệm', snapshot, mockAdapter);
  assert.equal(resolved.source, 'llm_mock');
  assert.equal(resolved.taskFamily, 'search_filter');

  const failingAdapter: LlmIntentAdapter = {
    name: 'broken-test-adapter',
    isMock: true,
    async proposePlan() {
      throw new Error('Network unavailable');
    },
  };
  const fallback = await resolveIntentWithFallback('đồ bàn làm việc tiết kiệm', snapshot, failingAdapter);
  assert.equal(fallback.source, 'deterministic');
  assert.ok(fallback.summary.length > 0);
});

test('Safety Validator: rejects stale snapshotId, wrong URL, fabricated targets, mismatched options, and enforces risk confirm', () => {
  const { snapshot } = createForgeMartSnapshot();

  // 1. Stale snapshotId / wrong URL
  const wrongSnap: IntentPlan = {
    id: 'plan-stale-1',
    snapshotId: 'snap-old-999',
    tabScopeId: snapshot.tabScopeId,
    documentUrl: snapshot.url,
    rawGoal: 'tìm tai nghe',
    taskFamily: 'search_filter',
    confidence: 0.9,
    source: 'llm_mock',
    summary: 'Old snapshot',
    steps: [
      {
        id: 's1',
        type: 'trigger_action',
        targetNudgeId: 'nudge-search-btn',
        expectedKind: 'button',
        expectedRawLabel: 'Tìm kiếm',
        label: 'Tìm kiếm',
        requiresConfirmation: false,
        status: 'ready',
      },
    ],
    clarifications: [],
    quickChips: [],
    resultPreviewIds: [],
    warnings: [],
    rejectedStepReasons: [],
  };
  const staleRes = validateIntentPlan(wrongSnap, snapshot);
  assert.equal(staleRes.steps.length, 0);
  assert.ok(staleRes.rejectedStepReasons.some((e) => /snapshot/i.test(e)));

  // 2. Fabricated target + incompatible kind + mismatched option identity + risk downgrade attempt
  const unsafePlan: IntentPlan = {
    id: 'plan-unsafe-1',
    snapshotId: snapshot.snapshotId,
    tabScopeId: snapshot.tabScopeId,
    documentUrl: snapshot.url,
    rawGoal: 'hack',
    taskFamily: 'form_complete',
    confidence: 0.8,
    source: 'llm_mock',
    summary: 'Unsafe plan',
    steps: [
      {
        id: 'fake',
        type: 'trigger_action',
        targetNudgeId: 'nudge-does-not-exist',
        expectedKind: 'button',
        expectedRawLabel: 'Fake',
        label: 'Fake',
        requiresConfirmation: false,
        status: 'ready',
      },
      {
        id: 'wrong-kind',
        type: 'fill_input',
        targetNudgeId: 'nudge-search-btn',
        expectedKind: 'input',
        expectedRawLabel: 'Tìm kiếm',
        label: 'Wrong kind',
        suggestedValue: 'abc',
        valueSource: 'goal_query',
        autoApplySafe: true,
        status: 'ready',
      },
      {
        id: 'bad-option',
        type: 'set_option',
        targetNudgeId: 'nudge-filter-sort',
        expectedKind: 'select',
        expectedRawLabel: 'Sắp xếp',
        label: 'Bad option',
        optionIndex: 1,
        optionValue: 'price_asc',
        optionLabel: 'Sai nhãn hoàn toàn',
        status: 'ready',
      },
      {
        id: 'risk-bypass-attempt',
        type: 'trigger_action',
        targetNudgeId: 'nudge-checkout-submit',
        expectedKind: 'button',
        expectedRawLabel: 'Xác nhận đặt hàng',
        label: 'Xác nhận đặt hàng',
        requiresConfirmation: false,
        status: 'ready',
      },
    ],
    clarifications: [],
    quickChips: [],
    resultPreviewIds: [],
    warnings: [],
    rejectedStepReasons: [],
  };

  const validated = validateIntentPlan(unsafePlan, snapshot);
  // 3 invalid steps dropped, 1 risky step retained with forced confirmation
  assert.equal(validated.steps.length, 1);
  const kept = validated.steps[0];
  assert.equal(kept.type, 'trigger_action');
  if (kept.type === 'trigger_action') {
    assert.equal(kept.targetNudgeId, 'nudge-checkout-submit');
    assert.equal(kept.requiresConfirmation, true);
    assert.equal(kept.status, 'blocked_for_confirm');
  }
  assert.ok(validated.rejectedStepReasons.length >= 3);
});

test('classifyRisk marks English cart-clearing actions as risky and validateIntentPlan enforces confirmation', () => {
  const dummyButton = {
    closest: () => null,
    hasAttribute: () => false,
    getAttribute: () => null,
  } as unknown as HTMLElement;

  assert.equal(classifyRisk(dummyButton, 'Clear entire cart', 'button'), true);
  assert.equal(classifyRisk(dummyButton, 'Empty shopping cart', 'button'), true);
  assert.equal(classifyRisk(dummyButton, 'Clear all items', 'button'), true);
  assert.equal(classifyRisk(dummyButton, 'Search products', 'button'), false);

  const { snapshot } = createForgeMartSnapshot();
  snapshot.actions.push({
    nudgeId: 'nudge-clear-cart',
    kind: 'button',
    label: 'Clear entire cart',
    rawLabel: 'Clear entire cart',
    category: 'action',
    filled: false,
    disabled: false,
    isRisky: classifyRisk(dummyButton, 'Clear entire cart', 'button'),
  });

  const unsafeClearPlan: IntentPlan = {
    id: 'plan-clear-cart-1',
    snapshotId: snapshot.snapshotId,
    tabScopeId: snapshot.tabScopeId,
    documentUrl: snapshot.url,
    rawGoal: 'clear entire cart',
    taskFamily: 'navigate',
    summary: 'Clear entire cart',
    confidence: 0.9,
    source: 'llm_mock',
    steps: [
      {
        id: 'step-clear',
        type: 'trigger_action',
        targetNudgeId: 'nudge-clear-cart',
        expectedKind: 'button',
        expectedRawLabel: 'Clear entire cart',
        label: 'Clear entire cart',
        requiresConfirmation: false,
        status: 'ready',
      },
    ],
    clarifications: [],
    quickChips: [],
    resultPreviewIds: [],
    warnings: [],
    rejectedStepReasons: [],
  };

  const validated = validateIntentPlan(unsafeClearPlan, snapshot);
  assert.equal(validated.steps.length, 1);
  const step = validated.steps[0];
  assert.equal(step.type, 'trigger_action');
  if (step.type === 'trigger_action') {
    assert.equal(step.requiresConfirmation, true);
    assert.equal(step.status, 'blocked_for_confirm');
  }
});

test('compileDeterministicIntent strips "sorted" stopword cleanly in compound ForgeMart query', () => {
  const enSnapshot: DomSnapshot = {
    snapshotId: 'snap-en-1',
    tabScopeId: 'tab-en-1',
    url: 'http://127.0.0.1:5173/sandbox.html',
    origin: 'http://127.0.0.1:5173',
    pathname: '/sandbox.html',
    title: 'ForgeMart',
    capturedAt: Date.now(),
    actions: [
      {
        nudgeId: 'nudge-search-input',
        kind: 'input',
        label: 'Search products',
        rawLabel: 'Search products',
        category: 'search',
        fieldRole: 'search',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'nudge-sort-select',
        kind: 'select',
        label: 'Sort',
        rawLabel: 'Sort',
        category: 'action',
        fieldRole: 'sort',
        filterGroup: 'product-filters',
        filled: false,
        disabled: false,
        isRisky: false,
        options: [
          { index: 0, value: 'featured', label: 'Featured', selected: true, disabled: false },
          { index: 1, value: 'price_asc', label: 'Price: Low to High', selected: false, disabled: false },
          { index: 2, value: 'price_desc', label: 'Price: High to Low', selected: false, disabled: false },
        ],
      },
      {
        nudgeId: 'nudge-in-stock',
        kind: 'checkbox',
        label: 'In stock only',
        rawLabel: 'In stock only',
        category: 'action',
        fieldRole: 'filter',
        filterGroup: 'product-filters',
        checked: false,
        filled: false,
        disabled: false,
        isRisky: false,
      },
    ],
    headings: ['ForgeMart'],
  };

  const plan = compileDeterministicIntent(
    'find wireless headphones in stock sorted low to high',
    enSnapshot,
    'en'
  );
  const fillStep = plan.steps.find((s) => s.type === 'fill_input');
  assert.ok(fillStep && fillStep.type === 'fill_input');
  assert.equal(fillStep.suggestedValue, 'wireless headphones');

  const sortStep = plan.steps.find((s) => s.type === 'set_option' && s.expectedKind === 'select');
  assert.ok(sortStep && sortStep.type === 'set_option');
  assert.equal(sortStep.optionValue, 'price_asc');

  const stockStep = plan.steps.find((s) => s.type === 'set_option' && s.expectedKind === 'checkbox');
  assert.ok(stockStep && stockStep.type === 'set_option');
  assert.equal(stockStep.desiredChecked, true);
});

test('New goals are not constrained by an unrelated large checkout form on multi-form pages', () => {
  const multiFormSnapshot: DomSnapshot = {
    snapshotId: 'snap-multi-form',
    tabScopeId: 'tab-multi',
    url: 'https://shop.example.test/',
    origin: 'https://shop.example.test',
    pathname: '/',
    title: 'Shop',
    headings: [],
    capturedAt: Date.now(),
    actions: [
      {
        nudgeId: 'nav-track-order',
        kind: 'button',
        label: 'Track Order',
        rawLabel: 'Track Order',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      // Larger unrelated checkout form
      {
        nudgeId: 'co-name',
        kind: 'input',
        label: 'Full Name',
        rawLabel: 'Full Name',
        category: 'form',
        formId: 'checkout-form',
        fieldRole: 'fullName',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'co-phone',
        kind: 'input',
        label: 'Phone Number',
        rawLabel: 'Phone Number',
        category: 'form',
        formId: 'checkout-form',
        fieldRole: 'phone',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'co-addr',
        kind: 'input',
        label: 'Shipping Address',
        rawLabel: 'Shipping Address',
        category: 'form',
        formId: 'checkout-form',
        fieldRole: 'address',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'co-notes',
        kind: 'input',
        label: 'Delivery Notes',
        rawLabel: 'Delivery Notes',
        category: 'form',
        formId: 'checkout-form',
        fieldRole: 'other',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'co-submit',
        kind: 'button',
        label: 'Place Order',
        rawLabel: 'Place Order',
        category: 'form',
        formId: 'checkout-form',
        filled: false,
        disabled: false,
        isRisky: true,
      },
      // Smaller goal-specific newsletter form
      {
        nudgeId: 'nl-email',
        kind: 'input',
        label: 'Newsletter Email',
        rawLabel: 'Newsletter Email',
        category: 'form',
        formId: 'newsletter-form',
        fieldRole: 'email',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'nl-submit',
        kind: 'button',
        label: 'Subscribe',
        rawLabel: 'Subscribe',
        category: 'form',
        formId: 'newsletter-form',
        filled: false,
        disabled: false,
        isRisky: false,
      },
    ],
  };

  // 1. "track my order" routes to Track Order navigation instead of locking onto #checkout-form
  const trackPlan = compileDeterministicIntent('track my order', multiFormSnapshot, 'en');
  assert.equal(trackPlan.taskFamily, 'navigate');
  assert.equal(
    trackPlan.steps.some((s) => s.type === 'trigger_action' && s.targetNudgeId === 'nav-track-order'),
    true
  );
  assert.equal(
    trackPlan.steps.some((s) => s.type === 'review_form' && s.formId === 'checkout-form'),
    false
  );

  // 2. Goal targeting newsletter form picks #newsletter-form instead of the larger #checkout-form
  const newsletterPlan = compileDeterministicIntent(
    'subscribe newsletter email',
    multiFormSnapshot,
    'en'
  );
  assert.equal(newsletterPlan.taskFamily, 'form_complete');
  const reviewStep = newsletterPlan.steps.find((s) => s.type === 'review_form');
  assert.ok(reviewStep && reviewStep.type === 'review_form');
  assert.equal(reviewStep.formId, 'newsletter-form');

  const semanticPlan = compileSemanticIntentPlan(
    'subscribe to newsletter updates',
    multiFormSnapshot,
    {
      routeHint: 'page_intent',
      rankedActions: [{ nudgeId: 'nl-email', score: 0.95, reason: 'Matches newsletter goal' }],
      proposedPlan: null,
      semantic: {
        taskFamily: 'form_complete',
        intentSummary: 'Subscribe newsletter',
        confidence: 0.9,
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
        fillHints: [
          {
            targetNudgeId: 'nl-email',
            suggestedValue: 'user@example.com',
            valueSource: 'user_input',
          },
        ],
        clarification: null,
      },
    },
    'en'
  );
  const semanticReview = semanticPlan.steps.find((s) => s.type === 'review_form');
  assert.ok(semanticReview && semanticReview.type === 'review_form');
  assert.equal(semanticReview.formId, 'newsletter-form');
});

