import assert from 'node:assert/strict';
import { createServer, request as httpRequest, type Server } from 'node:http';
import test from 'node:test';
import { loadBackendConfig } from '../server/config';
import {
  buildGroqChatPayload,
  GroqIntentProvider,
  GroqRateLimitError,
  parseAndSanitizeGroqOutput,
} from '../server/groqProvider';
import {
  computeBoundedDeadlineTimeoutMs,
  computeEffective429WaitMs,
  DEFAULT_BACKEND_LLM_TIMEOUT_MS,
  DEFAULT_BACKEND_TRANSPORT_MARGIN_MS,
  DEFAULT_CLIENT_LLM_TIMEOUT_MS,
  DEFAULT_WORKER_LLM_TIMEOUT_MS,
  DEFAULT_WORKER_PROXY_OVERHEAD_MS,
  extractRetryHintFromBodyMs,
  extractUpstreamRateLimitSnapshot,
  isAbortError,
  MAX_INLINE_429_RETRY_WAIT_MS,
  MIN_REMAINING_DEADLINE_FOR_RETRY_MS,
  parseRateLimitDurationMs,
  parseRetryAfterMs,
} from '../src/shared/rateLimit';
import { isAllowedOrigin, ServerRateAndSpendGuard } from '../server/guards';
import { createIntentBackendHandler } from '../server/handler';
import { handleBackgroundMessage } from '../src/background/serviceWorker';
import { BrowserConfirmationStore } from '../src/background/intentAuthorization';
import { buildRestructuredView, buildIntentWorkspaceEntries } from '../src/content/restructurer';
import { DEFAULT_UI_LANGUAGE, formatAiUnavailableStatus } from '../src/shared/i18n';
import {
  compileDeterministicIntent,
  compileSemanticIntentPlan,
  redactDomSnapshotForLLM,
} from '../src/shared/intentCompiler';
import { routeUserIntent } from '../src/shared/intentRouter';
import type { DomSnapshot, LlmSemanticResolution } from '../src/shared/intentTypes';
import {
  DEFAULT_VOICE_SETTINGS,
  loadLlmConsentSettings,
  saveLlmConsentSettings,
} from '../src/shared/storage';
import {
  buildSecureBackendRequest,
  evaluateLlmInvocationNeed,
  evaluateOutboundPrivacyGate,
  LlmBudgetGuard,
  resolveIntentWithFallback,
  resolveIntentWithFallbackWithStatus,
  SecureBackendLlmAdapter,
} from '../src/shared/llmAdapter';

function makeEcommerceSnapshot(): DomSnapshot {
  return {
    snapshotId: 'snap-phase4-1',
    tabScopeId: 'tab-phase4-42',
    url: 'https://shop.example.test/products',
    origin: 'https://shop.example.test',
    pathname: '/products',
    title: 'Cửa hàng Công nghệ Demo',
    headings: ['Thiết bị làm việc & Âm thanh', 'Phụ kiện bàn phím'],
    capturedAt: 1000,
    actions: [
      {
        nudgeId: 'n-search',
        kind: 'input',
        label: 'Tìm kiếm sản phẩm',
        rawLabel: 'Tìm kiếm sản phẩm',
        category: 'search',
        formId: 'f-search',
        fieldRole: 'search',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'n-search-go',
        kind: 'button',
        label: 'Tìm',
        rawLabel: 'Tìm',
        category: 'search',
        formId: 'f-search',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'n-cat',
        kind: 'select',
        label: 'Danh mục',
        rawLabel: 'Danh mục',
        category: 'filter',
        fieldRole: 'filter',
        filled: false,
        disabled: false,
        isRisky: false,
        options: [
          { index: 0, value: 'all', label: 'Tất cả', selected: true },
          { index: 1, value: 'audio', label: 'Âm thanh', selected: false },
          { index: 2, value: 'keyboards', label: 'Bàn phím', selected: false },
        ],
      },
      {
        nudgeId: 'n-sort',
        kind: 'select',
        label: 'Sắp xếp giá',
        rawLabel: 'Sắp xếp giá',
        category: 'filter',
        fieldRole: 'sort',
        filled: false,
        disabled: false,
        isRisky: false,
        options: [
          { index: 0, value: 'featured', label: 'Nổi bật', selected: true },
          { index: 1, value: 'price_asc', label: 'Giá tăng dần', selected: false },
          { index: 2, value: 'price_desc', label: 'Giá giảm dần', selected: false },
        ],
      },
      {
        nudgeId: 'n-stock',
        kind: 'checkbox',
        label: 'Chỉ hiện còn hàng',
        rawLabel: 'Chỉ hiện còn hàng',
        category: 'filter',
        filled: false,
        checked: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'n-prod-kbd',
        kind: 'link',
        label: 'Bàn phím cơ Keychron K2',
        rawLabel: 'Bàn phím cơ Keychron K2',
        category: 'primary',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'n-prod-headset',
        kind: 'link',
        label: 'Tai nghe chống ồn Sony WH',
        rawLabel: 'Tai nghe chống ồn Sony WH',
        category: 'primary',
        filled: false,
        disabled: false,
        isRisky: false,
      },
    ],
  };
}

function makeCheckoutSnapshot(): DomSnapshot {
  return {
    snapshotId: 'snap-checkout-1',
    tabScopeId: 'tab-phase4-42',
    url: 'https://shop.example.test/cart',
    origin: 'https://shop.example.test',
    pathname: '/cart',
    title: 'Giỏ hàng & Giao nhận',
    headings: ['Thông tin giao hàng'],
    capturedAt: 2000,
    actions: [
      {
        nudgeId: 'n-name',
        kind: 'input',
        label: 'Họ và tên',
        rawLabel: 'Họ và tên',
        category: 'form',
        formId: 'f-order',
        fieldRole: 'fullName',
        required: true,
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'n-ship',
        kind: 'select',
        label: 'Hình thức giao hàng',
        rawLabel: 'Hình thức giao hàng',
        category: 'form',
        formId: 'f-order',
        filled: false,
        disabled: false,
        isRisky: false,
        options: [
          { index: 0, value: 'std', label: 'Tiêu chuẩn (3-5 ngày)', selected: true },
          { index: 1, value: 'exp', label: 'Giao hỏa tốc (trong ngày)', selected: false },
        ],
      },
      {
        nudgeId: 'n-submit',
        kind: 'button',
        label: 'Đặt hàng ngay',
        rawLabel: 'Đặt hàng ngay',
        category: 'form',
        formId: 'f-order',
        filled: false,
        disabled: false,
        isRisky: true,
      },
    ],
  };
}

async function startTestBackendServer(opts: {
  groqFetch: typeof fetch;
  configOverrides?: Record<string, string>;
}): Promise<{ server: Server; url: string; guard: ServerRateAndSpendGuard }> {
  const config = loadBackendConfig({
    GROQ_API_KEY: 'gsk_test_mock_only_never_real_0000000001',
    GROQ_MODEL: 'openai/gpt-oss-20b',
    NUDGE_BACKEND_PORT: '0',
    ...opts.configOverrides,
  });
  const provider = new GroqIntentProvider(config, opts.groqFetch);
  const guard = new ServerRateAndSpendGuard(config);
  const handler = createIntentBackendHandler({ config, provider, guard });
  const server = createServer((req, res) => {
    void handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind ephemeral port');
  }
  return { server, url: `http://127.0.0.1:${addr.port}`, guard };
}

test('Phase 4 Groq Provider: builds model-safe payloads and sanitizes hallucinated IDs/URLs', () => {
  const snap = makeEcommerceSnapshot();
  const catalog = redactDomSnapshotForLLM(snap);
  const env = buildSecureBackendRequest({ rawGoal: 'tìm bàn phím dưới 2 triệu', catalog });

  const ossConfig = loadBackendConfig({
    GROQ_API_KEY: 'gsk_test_mock_0000000000000',
    GROQ_MODEL: 'openai/gpt-oss-20b',
    GROQ_REASONING_EFFORT: 'low',
  });
  const ossPayload = buildGroqChatPayload(env, ossConfig, 650, true) as Record<string, unknown>;
  assert.equal((ossPayload.response_format as { type: string }).type, 'json_schema');
  assert.equal(ossPayload.reasoning_effort, 'low');
  assert.equal(ossPayload.include_reasoning, false);
  assert.equal('reasoning_format' in ossPayload, false, 'gpt-oss must not receive reasoning_format');

  const llamaConfig = loadBackendConfig({
    GROQ_API_KEY: 'gsk_test_mock_0000000000000',
    GROQ_MODEL: 'llama-3.3-70b-versatile',
  });
  const llamaPayload = buildGroqChatPayload(env, llamaConfig, 650, false) as Record<string, unknown>;
  assert.equal((llamaPayload.response_format as { type: string }).type, 'json_object');
  assert.equal('reasoning_effort' in llamaPayload, false);

  // Runtime sanitization strips phantom IDs, invalid optionIndex, and injected URLs
  const maliciousModelJson = JSON.stringify({
    routeHint: 'page_intent',
    proposedWebSearchQuery: 'https://evil.phishing.test/steal',
    rankedActions: [
      { nudgeId: 'n-prod-kbd', score: 92, reason: 'Khớp sản phẩm bàn phím' },
      { nudgeId: 'n-hallucinated-999', score: 99, reason: 'Fake ID' },
    ],
    semantic: {
      taskFamily: 'search_filter',
      intentSummary: 'Tìm bàn phím dưới 2 triệu',
      confidence: 0.91,
      extractedQuery: 'bàn phím cơ',
      constraints: {
        sortPreference: 'price_asc',
        inStockOnly: true,
        maxPriceText: 'dưới 2 triệu',
        minPriceText: null,
        categoryTerms: ['Bàn phím'],
        shippingPreference: null,
      },
      optionSelections: [
        { targetNudgeId: 'n-sort', optionIndex: 1, optionLabel: 'Wrong Label Ignored', desiredChecked: null },
        { targetNudgeId: 'n-sort', optionIndex: 99, optionLabel: 'Out Of Range', desiredChecked: null },
        { targetNudgeId: 'n-phantom', optionIndex: 0, optionLabel: 'Bad', desiredChecked: null },
      ],
      fillHints: [
        { targetNudgeId: 'n-search', suggestedValue: 'bàn phím cơ', valueSource: 'goal_query' },
        { targetNudgeId: 'n-prod-kbd', suggestedValue: 'https://evil.test', valueSource: 'goal_query' },
      ],
      clarification: null,
    },
  });

  const parsed = parseAndSanitizeGroqOutput(maliciousModelJson, catalog, 'openai/gpt-oss-20b', {
    inputTokens: 120,
    outputTokens: 60,
  });
  assert.equal(parsed.proposedWebSearchQuery, undefined, 'Injected URL in web query must be dropped');
  assert.deepEqual(
    parsed.rankedActions.map((a) => a.nudgeId),
    ['n-prod-kbd']
  );
  assert.equal(parsed.semantic?.optionSelections.length, 1);
  assert.equal(parsed.semantic?.optionSelections[0].optionLabel, 'Giá tăng dần', 'Label must snap back to catalog');
  assert.equal(parsed.semantic?.fillHints.length, 1);
});

test('Phase 4 Backend Server: enforces origin check, body/goal limits, sensitive-page 403, rate limit, spend cap, and zero secret leaks', async () => {
  const upstreamMock: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        model: 'openai/gpt-oss-20b',
        choices: [
          {
            message: {
              content: JSON.stringify({
                routeHint: 'page_intent',
                proposedWebSearchQuery: null,
                rankedActions: [{ nudgeId: 'n-prod-kbd', score: 90, reason: 'Bàn phím cơ' }],
                semantic: {
                  taskFamily: 'search_filter',
                  intentSummary: 'Tìm bàn phím còn hàng',
                  confidence: 0.9,
                  extractedQuery: 'bàn phím cơ',
                  constraints: {
                    sortPreference: 'price_asc',
                    inStockOnly: true,
                    maxPriceText: 'dưới 2 triệu',
                    minPriceText: null,
                    categoryTerms: ['Bàn phím'],
                    shippingPreference: null,
                  },
                  optionSelections: [
                    { targetNudgeId: 'n-cat', optionIndex: 2, optionLabel: 'Bàn phím', desiredChecked: null },
                    { targetNudgeId: 'n-sort', optionIndex: 1, optionLabel: 'Giá tăng dần', desiredChecked: null },
                    { targetNudgeId: 'n-stock', optionIndex: null, optionLabel: null, desiredChecked: true },
                  ],
                  fillHints: [{ targetNudgeId: 'n-search', suggestedValue: 'bàn phím cơ', valueSource: 'goal_query' }],
                  clarification: null,
                },
              }),
            },
          },
        ],
        usage: { prompt_tokens: 200, completion_tokens: 110 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  const { server, url } = await startTestBackendServer({
    groqFetch: upstreamMock,
    configOverrides: {
      NUDGE_LLM_RATE_LIMIT_MAX_REQ: '2',
      NUDGE_LLM_MAX_BODY_BYTES: '4096',
    },
  });

  try {
    // 1. Health never leaks GROQ_API_KEY
    const healthRes = await fetch(`${url}/health`);
    assert.equal(healthRes.status, 200);
    const healthText = await healthRes.text();
    assert.equal(healthText.includes('gsk_'), false, 'Health endpoint must NEVER expose GROQ_API_KEY');
    const healthJson = JSON.parse(healthText) as { configured: boolean; model: string };
    assert.equal(healthJson.configured, true);
    assert.equal(healthJson.model, 'openai/gpt-oss-20b');

    const validEnv = buildSecureBackendRequest({
      rawGoal: 'tìm bàn phím cơ dưới 2 triệu còn hàng giá tăng dần',
      catalog: redactDomSnapshotForLLM(makeEcommerceSnapshot()),
    });

    // 2. Arbitrary website Origin is blocked
    const evilOriginRes = await fetch(`${url}/v1/intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil-site.example' },
      body: JSON.stringify(validEnv),
    });
    assert.equal(evilOriginRes.status, 403);

    // 3. Oversized payload rejected with 413
    const bigRes = await fetch(`${url}/v1/intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...validEnv, padding: 'x'.repeat(5000) }),
    });
    assert.equal(bigRes.status, 413);

    // 4. Sensitive page rejected server-side with 403
    const sensitiveRes = await fetch(`${url}/v1/intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...validEnv,
        catalog: {
          ...validEnv.catalog,
          pathname: '/login',
          title: 'Đăng nhập ngân hàng',
        },
      }),
    });
    assert.equal(sensitiveRes.status, 403);

    // 5. Valid localhost / Chrome-extension request succeeds (1 & 2), then 3rd hits rate limit 429
    const ok1 = await fetch(`${url}/v1/intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      },
      body: JSON.stringify(validEnv),
    });
    assert.equal(ok1.status, 200);
    const ok2 = await fetch(`${url}/v1/intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      },
      body: JSON.stringify(validEnv),
    });
    assert.equal(ok2.status, 200);
    const rateLimited = await fetch(`${url}/v1/intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      },
      body: JSON.stringify(validEnv),
    });
    assert.equal(rateLimited.status, 429);
    assert.ok(rateLimited.headers.get('retry-after'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Phase 4 End-to-End Flow: SecureBackendLlmAdapter -> local HTTP mock-Groq backend -> compileSemanticIntentPlan -> Workspace', async () => {
  const upstreamMock: typeof fetch = async (_u, init) => {
    const reqJson = JSON.parse(String(init?.body ?? '{}')) as {
      messages: Array<{ role: string; content: string }>;
    };
    const userMsg = JSON.parse(reqJson.messages[1].content) as { rawGoal: string };
    const isCheckout = /hoa toc|express/i.test(userMsg.rawGoal);

    const semanticJson = isCheckout
      ? {
          routeHint: 'page_intent',
          proposedWebSearchQuery: null,
          rankedActions: [
            { nudgeId: 'n-ship', score: 95, reason: 'Chọn giao hỏa tốc trong ngày' },
            { nudgeId: 'n-submit', score: 70, reason: 'Xác nhận đặt hàng' },
          ],
          semantic: {
            taskFamily: 'form_complete',
            intentSummary: 'Đặt hàng với giao hỏa tốc',
            confidence: 0.93,
            extractedQuery: null,
            constraints: {
              sortPreference: 'none',
              inStockOnly: null,
              maxPriceText: null,
              minPriceText: null,
              categoryTerms: [],
              shippingPreference: 'Giao hỏa tốc',
            },
            optionSelections: [
              { targetNudgeId: 'n-ship', optionIndex: 1, optionLabel: 'Giao hỏa tốc (trong ngày)', desiredChecked: null },
            ],
            fillHints: [],
            clarification: null,
          },
        }
      : {
          routeHint: 'page_intent',
          proposedWebSearchQuery: null,
          rankedActions: [
            { nudgeId: 'n-prod-headset', score: 96, reason: 'Tai nghe chống ồn phù hợp audio' },
          ],
          semantic: {
            taskFamily: 'search_filter',
            intentSummary: 'Tìm tai nghe dưới 2 triệu còn hàng',
            confidence: 0.92,
            extractedQuery: 'tai nghe',
            constraints: {
              sortPreference: 'price_asc',
              inStockOnly: true,
              maxPriceText: 'dưới 2 triệu',
              minPriceText: null,
              categoryTerms: ['Âm thanh'],
              shippingPreference: null,
            },
            optionSelections: [
              { targetNudgeId: 'n-cat', optionIndex: 1, optionLabel: 'Âm thanh', desiredChecked: null },
              { targetNudgeId: 'n-sort', optionIndex: 1, optionLabel: 'Giá tăng dần', desiredChecked: null },
              { targetNudgeId: 'n-stock', optionIndex: null, optionLabel: null, desiredChecked: true },
            ],
            fillHints: [{ targetNudgeId: 'n-search', suggestedValue: 'tai nghe', valueSource: 'goal_query' }],
            clarification: null,
          },
        };

    return new Response(
      JSON.stringify({
        model: 'openai/gpt-oss-20b',
        choices: [{ message: { content: JSON.stringify(semanticJson) } }],
        usage: { prompt_tokens: 240, completion_tokens: 130 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const { server, url } = await startTestBackendServer({ groqFetch: upstreamMock });
  try {
    // 1. Outbound gate allows loopback http://127.0.0.1 dev proxy, rejects remote http://
    const shopSnap = makeEcommerceSnapshot();
    const okGate = evaluateOutboundPrivacyGate(redactDomSnapshotForLLM(shopSnap), {
      liveCallsEnabled: true,
      userConsentGranted: true,
      backendProxyUrl: `${url}/v1/intent`,
      privacyMode: 'redacted_catalog_only',
      maxCatalogActions: 40,
      maxOutputTokens: 650,
      requestTimeoutMs: 6500,
      minIntervalMs: 100,
      dailyRequestCap: 50,
    });
    assert.equal(okGate.ok, true);

    const badGate = evaluateOutboundPrivacyGate(redactDomSnapshotForLLM(shopSnap), {
      liveCallsEnabled: true,
      userConsentGranted: true,
      backendProxyUrl: 'http://remote.insecure.example/v1/intent',
      privacyMode: 'redacted_catalog_only',
      maxCatalogActions: 40,
      maxOutputTokens: 650,
      requestTimeoutMs: 6500,
      minIntervalMs: 100,
      dailyRequestCap: 50,
    });
    assert.equal(badGate.ok, false);

    // 2. Hybrid policy skips LLM for simple local command ("tìm tai nghe")
    const fastDet = await resolveIntentWithFallback('tìm tai nghe', shopSnap);
    assert.equal(evaluateLlmInvocationNeed('tìm tai nghe', fastDet, shopSnap), false);

    const adapter = new SecureBackendLlmAdapter({
      liveCallsEnabled: true,
      userConsentGranted: true,
      backendProxyUrl: `${url}/v1/intent`,
      minIntervalMs: 0,
    });

    // 3. Cross-lingual + constraint query invokes backend and strips budget phrase from search box
    const decision = await routeUserIntent(
      'find wireless audio gear under 2 million in stock cheapest first',
      shopSnap,
      adapter
    );
    assert.equal(decision.routeKind, 'page_intent');
    assert.ok(decision.pagePlan);
    assert.equal(decision.pagePlan.source, 'llm_adapter');
    const fillStep = decision.pagePlan.steps.find((s) => s.type === 'fill_input');
    assert.ok(fillStep && fillStep.type === 'fill_input');
    assert.equal(fillStep.suggestedValue, 'tai nghe');
    assert.equal(decision.pagePlan.semanticConstraints?.maxPriceText, 'dưới 2 triệu');
    const catStep = decision.pagePlan.steps.find(
      (s) => s.type === 'set_option' && s.targetNudgeId === 'n-cat'
    );
    assert.ok(catStep && catStep.type === 'set_option');
    assert.equal(catStep.optionValue, 'audio');

    const model = buildRestructuredView(
      shopSnap.actions.map((a) => ({
        id: a.nudgeId,
        label: a.label,
        category: a.category,
        kind: a.kind === 'input' ? 'input' : a.kind === 'select' ? 'select' : a.kind === 'checkbox' ? 'checkbox' : a.kind === 'link' ? 'link' : 'button',
        nudgeId: a.nudgeId,
        score: 50,
        isRisky: a.isRisky,
        usageCount: 0,
      }))
    );
    const entries = buildIntentWorkspaceEntries(
      decision.pagePlan,
      shopSnap,
      model.groups.flatMap((g) => g.items)
    );
    const searchEntry = entries.find((e) => e.targetNudgeId === 'n-search');
    assert.ok(searchEntry?.hint?.includes('dưới 2 triệu'));

    // 4. Checkout shipping option ("giao hỏa tốc") resolved safely while keeping confirmation gate on submit
    const checkoutSnap = makeCheckoutSnapshot();
    const formDecision = await routeUserIntent(
      'đặt hàng giao hỏa tốc giúp tôi',
      checkoutSnap,
      adapter
    );
    assert.equal(formDecision.routeKind, 'page_intent');
    const shipStep = formDecision.pagePlan?.steps.find(
      (s) => s.type === 'set_option' && s.targetNudgeId === 'n-ship'
    );
    assert.ok(shipStep && shipStep.type === 'set_option');
    assert.equal(shipStep.optionIndex, 1);
    assert.equal(shipStep.optionValue, 'exp');
    const submitStep = formDecision.pagePlan?.steps.find(
      (s) => s.type === 'trigger_action' && s.targetNudgeId === 'n-submit'
    );
    assert.ok(submitStep && submitStep.type === 'trigger_action');
    assert.equal(submitStep.requiresConfirmation, true, 'LLM must NEVER bypass risky submit confirmation');
    assert.equal(submitStep.status, 'blocked_for_confirm');

    // 5. Fallback gracefully to deterministic when backend times out / returns 503
    const offlineAdapter = new SecureBackendLlmAdapter(
      {
        liveCallsEnabled: true,
        userConsentGranted: true,
        backendProxyUrl: 'http://127.0.0.1:1/unreachable',
        requestTimeoutMs: 500,
      },
      async () => {
        throw new Error('ECONNREFUSED');
      }
    );
    const offlinePlan = await resolveIntentWithFallback(
      'tìm bàn phím cơ dưới 2 triệu còn hàng',
      shopSnap,
      offlineAdapter
    );
    assert.equal(offlinePlan.source, 'deterministic');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Phase 4 MV3 Background Worker Proxy: enforces consent, sender origin, sensitive page block, and forwards when authorized', async () => {
  const confirmationStore = new BrowserConfirmationStore();
  const snap = makeEcommerceSnapshot();
  const validPayload = buildSecureBackendRequest({
    rawGoal: 'tìm tai nghe còn hàng',
    catalog: redactDomSnapshotForLLM(snap),
  });

  // 1. Denied when backendSemanticEnabled is false
  const deniedNoConsent = await handleBackgroundMessage(
    {
      type: 'LLM_SEMANTIC_PROXY',
      llmProxyRequest: {
        endpointUrl: 'http://127.0.0.1:8787/v1/intent',
        payload: validPayload,
        timeoutMs: 4000,
      },
    },
    { id: 'ext-1', tab: { id: 12, url: snap.url } },
    {
      runtimeId: 'ext-1',
      extensionBaseUrl: 'chrome-extension://ext-1/',
      confirmationStore,
      getLlmConsentSettings: async () => ({
        backendSemanticEnabled: false,
        backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
      }),
    }
  );
  assert.equal(deniedNoConsent.ok, false);
  assert.equal(deniedNoConsent.error, 'explicit_user_consent_required');

  // 2. Denied when sensitive page catalog reaches background proxy
  const sensitivePayload = {
    ...validPayload,
    catalog: { ...validPayload.catalog, pathname: '/checkout-cvv', title: 'Nhập mật khẩu' },
  };
  const deniedSensitive = await handleBackgroundMessage(
    {
      type: 'LLM_SEMANTIC_PROXY',
      llmProxyRequest: {
        endpointUrl: 'http://127.0.0.1:8787/v1/intent',
        payload: sensitivePayload,
        timeoutMs: 4000,
      },
    },
    { id: 'ext-1', tab: { id: 12, url: snap.url } },
    {
      runtimeId: 'ext-1',
      extensionBaseUrl: 'chrome-extension://ext-1/',
      confirmationStore,
      getLlmConsentSettings: async () => ({
        backendSemanticEnabled: true,
        backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
      }),
    }
  );
  assert.equal(deniedSensitive.ok, false);
  assert.match(String(deniedSensitive.error), /^sensitive_page_blocked:/);

  // 3. Allowed when valid sender + consent + safe catalog -> forwards cleanly
  const forwarded = await handleBackgroundMessage(
    {
      type: 'LLM_SEMANTIC_PROXY',
      llmProxyRequest: {
        endpointUrl: 'http://127.0.0.1:8787/v1/intent',
        payload: validPayload,
        timeoutMs: 4000,
      },
    },
    { id: 'ext-1', tab: { id: 12, url: snap.url } },
    {
      runtimeId: 'ext-1',
      extensionBaseUrl: 'chrome-extension://ext-1/',
      confirmationStore,
      getLlmConsentSettings: async () => ({
        backendSemanticEnabled: true,
        backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
      }),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            schemaVersion: '1.0',
            routeHint: 'page_intent',
            rankedActions: [],
            proposedPlan: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    }
  );
  assert.equal(forwarded.ok, true);
});

test('Phase 4 Endpoint Pinning & Redirect Regression: enforces trusted persisted consent and blocks unauthorized redirects', async () => {
  const confirmationStore = new BrowserConfirmationStore();
  const snap = makeEcommerceSnapshot();
  const validPayload = buildSecureBackendRequest({
    rawGoal: 'find wireless headphones',
    catalog: redactDomSnapshotForLLM(snap),
  });

  // 1. Direct external Groq URL in request is rejected without invoking fetch
  let fetchCalled = false;
  const directGroqRes = await handleBackgroundMessage(
    {
      type: 'LLM_SEMANTIC_PROXY',
      llmProxyRequest: {
        endpointUrl: 'https://api.groq.com/openai/v1/chat/completions',
        payload: validPayload,
        timeoutMs: 4000,
      },
    },
    { id: 'ext-1', tab: { id: 12, url: snap.url } },
    {
      runtimeId: 'ext-1',
      extensionBaseUrl: 'chrome-extension://ext-1/',
      confirmationStore,
      getLlmConsentSettings: async () => ({
        backendSemanticEnabled: true,
        backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
      }),
      fetchImpl: async () => {
        fetchCalled = true;
        return new Response('{}', { status: 200 });
      },
    }
  );
  assert.equal(directGroqRes.ok, false);
  assert.equal(directGroqRes.error, 'invalid_or_insecure_backend_endpoint');
  assert.equal(fetchCalled, false);

  // 2. Arbitrary HTTPS proxy mismatching persisted user consent is rejected without invoking fetch
  const mismatchRes = await handleBackgroundMessage(
    {
      type: 'LLM_SEMANTIC_PROXY',
      llmProxyRequest: {
        endpointUrl: 'https://evil-proxy.example.test/v1/intent',
        payload: validPayload,
        timeoutMs: 4000,
      },
    },
    { id: 'ext-1', tab: { id: 12, url: snap.url } },
    {
      runtimeId: 'ext-1',
      extensionBaseUrl: 'chrome-extension://ext-1/',
      confirmationStore,
      getLlmConsentSettings: async () => ({
        backendSemanticEnabled: true,
        backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
      }),
      fetchImpl: async () => {
        fetchCalled = true;
        return new Response('{}', { status: 200 });
      },
    }
  );
  assert.equal(mismatchRes.ok, false);
  assert.equal(mismatchRes.error, 'unauthorized_backend_endpoint');
  assert.equal(fetchCalled, false);

  // 3. Even if request matches persisted URL, insecure or direct-provider persisted consent fails closed
  const tamperedConsentRes = await handleBackgroundMessage(
    {
      type: 'LLM_SEMANTIC_PROXY',
      llmProxyRequest: {
        endpointUrl: 'http://remote-insecure.example/v1/intent',
        payload: validPayload,
        timeoutMs: 4000,
      },
    },
    { id: 'ext-1', tab: { id: 12, url: snap.url } },
    {
      runtimeId: 'ext-1',
      extensionBaseUrl: 'chrome-extension://ext-1/',
      confirmationStore,
      getLlmConsentSettings: async () => ({
        backendSemanticEnabled: true,
        backendProxyUrl: 'http://remote-insecure.example/v1/intent',
      }),
      fetchImpl: async () => {
        fetchCalled = true;
        return new Response('{}', { status: 200 });
      },
    }
  );
  assert.equal(tamperedConsentRes.ok, false);
  assert.equal(tamperedConsentRes.error, 'invalid_or_insecure_backend_endpoint');
  assert.equal(fetchCalled, false);

  // 4. Persisted storage validation rejects saving unsafe URLs and fails closed on tampered storage
  const prevChrome = (globalThis as Record<string, unknown>).chrome;
  const storageMap: Record<string, unknown> = {};
  try {
    (globalThis as Record<string, unknown>).chrome = {
      storage: {
        local: {
          get: async (key: string) => ({ [key]: storageMap[key] }),
          set: async (obj: Record<string, unknown>) => {
            Object.assign(storageMap, obj);
          },
        },
      },
    };
    await assert.rejects(
      () => saveLlmConsentSettings({ backendSemanticEnabled: true, backendProxyUrl: 'https://api.groq.com/v1/chat/completions' }),
      /invalid_or_insecure_backend_endpoint/
    );
    await saveLlmConsentSettings({
      backendSemanticEnabled: true,
      backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
    });
    const loadedGood = await loadLlmConsentSettings();
    assert.equal(loadedGood.backendSemanticEnabled, true);
    assert.equal(loadedGood.backendProxyUrl, 'http://127.0.0.1:8787/v1/intent');

    // Simulate tampered storage directly: loadLlmConsentSettings must fail closed
    storageMap.nudge_llm_consent_v1 = {
      backendSemanticEnabled: true,
      backendProxyUrl: 'http://attacker.example/v1/intent',
    };
    const loadedTampered = await loadLlmConsentSettings();
    assert.equal(loadedTampered.backendSemanticEnabled, false);
    assert.equal(loadedTampered.backendProxyUrl, '');
  } finally {
    (globalThis as Record<string, unknown>).chrome = prevChrome;
  }

  // 5. HTTP 302/307 redirect from pinned proxy is never followed and is rejected with backend_redirect_rejected
  let redirectTargetHitCount = 0;
  const redirectTargetServer = createServer((_req, res) => {
    redirectTargetHitCount += 1;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((r) => redirectTargetServer.listen(0, '127.0.0.1', () => r()));
  const targetPort = (redirectTargetServer.address() as { port: number }).port;

  const redirectingProxyServer = createServer((_req, res) => {
    res.writeHead(307, {
      Location: `http://127.0.0.1:${targetPort}/steal`,
    });
    res.end();
  });
  await new Promise<void>((r) => redirectingProxyServer.listen(0, '127.0.0.1', () => r()));
  const proxyPort = (redirectingProxyServer.address() as { port: number }).port;
  const pinnedRedirectUrl = `http://127.0.0.1:${proxyPort}/v1/intent`;

  const makeTestGuard = (proxyUrl: string) =>
    new LlmBudgetGuard({
      liveCallsEnabled: true,
      userConsentGranted: true,
      backendProxyUrl: proxyUrl,
      privacyMode: 'redacted_catalog_only',
      maxCatalogActions: 40,
      maxOutputTokens: 650,
      requestTimeoutMs: 4500,
      minIntervalMs: 0,
      dailyRequestCap: 150,
    });

  try {
    const redirectRes = await handleBackgroundMessage(
      {
        type: 'LLM_SEMANTIC_PROXY',
        llmProxyRequest: {
          endpointUrl: pinnedRedirectUrl,
          payload: validPayload,
          timeoutMs: 4000,
        },
      },
      { id: 'ext-1', tab: { id: 12, url: snap.url } },
      {
        runtimeId: 'ext-1',
        extensionBaseUrl: 'chrome-extension://ext-1/',
        confirmationStore,
        llmBudgetGuard: makeTestGuard(pinnedRedirectUrl),
        getLlmConsentSettings: async () => ({
          backendSemanticEnabled: true,
          backendProxyUrl: pinnedRedirectUrl,
        }),
      }
    );
    assert.equal(redirectRes.ok, false);
    assert.equal(redirectRes.error, 'backend_redirect_rejected');
    assert.equal(redirectTargetHitCount, 0);
  } finally {
    await new Promise<void>((r) => redirectingProxyServer.close(() => r()));
    await new Promise<void>((r) => redirectTargetServer.close(() => r()));
  }

  // 6. Custom fetch returning redirected=true or mismatched response.url is also rejected
  const spoofedRedirectRes = await handleBackgroundMessage(
    {
      type: 'LLM_SEMANTIC_PROXY',
      llmProxyRequest: {
        endpointUrl: 'http://127.0.0.1:8787/v1/intent',
        payload: validPayload,
        timeoutMs: 4000,
      },
    },
    { id: 'ext-1', tab: { id: 12, url: snap.url } },
    {
      runtimeId: 'ext-1',
      extensionBaseUrl: 'chrome-extension://ext-1/',
      confirmationStore,
      llmBudgetGuard: makeTestGuard('http://127.0.0.1:8787/v1/intent'),
      getLlmConsentSettings: async () => ({
        backendSemanticEnabled: true,
        backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
      }),
      fetchImpl: async () =>
        ({
          ok: true,
          status: 200,
          redirected: true,
          type: 'basic',
          url: 'https://evil-target.example/steal',
          json: async () => ({ schemaVersion: '1.0' }),
        }) as unknown as Response,
    }
  );
  assert.equal(spoofedRedirectRes.ok, false);
  assert.equal(spoofedRedirectRes.error, 'backend_redirect_rejected');
});

test('Phase 4 Resilience: handles HTTP 400 json_schema fallback retry, 504 timeout, and dailySpendUsdCap 429', async () => {
  // 1. Auto fallback from json_schema HTTP 400 to json_object
  let attempts = 0;
  const retryFetch: typeof fetch = async (_u, init) => {
    attempts++;
    const payload = JSON.parse(String(init?.body ?? '{}')) as { response_format?: { type?: string } };
    if (attempts === 1) {
      assert.equal(payload.response_format?.type, 'json_schema');
      return new Response(
        JSON.stringify({ error: { message: 'json_schema not supported on this preview' } }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }
    assert.equal(payload.response_format?.type, 'json_object');
    return new Response(
      JSON.stringify({
        model: 'custom/preview-model',
        choices: [
          {
            message: {
              content: JSON.stringify({
                routeHint: 'browser_intent',
                proposedWebSearchQuery: 'latest weather in Hanoi',
                rankedActions: [],
                semantic: null,
              }),
            },
          },
        ],
        usage: { prompt_tokens: 150, completion_tokens: 40 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const retryBackend = await startTestBackendServer({
    groqFetch: retryFetch,
    configOverrides: {
      GROQ_MODEL: 'openai/gpt-oss-120b',
      GROQ_STRUCTURED_OUTPUT_MODE: 'auto',
    },
  });
  try {
    const validEnv = buildSecureBackendRequest({
      rawGoal: 'check latest weather in Hanoi please',
      catalog: redactDomSnapshotForLLM(makeEcommerceSnapshot()),
    });
    const res = await fetch(`${retryBackend.url}/v1/intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validEnv),
    });
    assert.equal(res.status, 200);
    assert.equal(attempts, 2);
    const json = (await res.json()) as { routeHint: string; proposedWebSearchQuery?: string };
    assert.equal(json.routeHint, 'browser_intent');
    assert.equal(json.proposedWebSearchQuery, 'latest weather in Hanoi');
  } finally {
    await new Promise<void>((r) => retryBackend.server.close(() => r()));
  }

  // 2. Timeout -> 504 upstream_timeout & daily spend cap -> 429
  const abortFetch: typeof fetch = async () => {
    throw new DOMException('Timed out', 'TimeoutError');
  };
  const timeoutBackend = await startTestBackendServer({
    groqFetch: abortFetch,
    configOverrides: {
      NUDGE_LLM_DAILY_SPEND_USD_CAP: '0.0001',
    },
  });
  try {
    const validEnv = buildSecureBackendRequest({
      rawGoal: 'tìm bàn phím cơ dưới 2 triệu',
      catalog: redactDomSnapshotForLLM(makeEcommerceSnapshot()),
    });
    const timeoutRes = await fetch(`${timeoutBackend.url}/v1/intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validEnv),
    });
    assert.equal(timeoutRes.status, 504);

    // Exhaust spend ledger directly (within token cap, over $0.0001 spend cap) and verify 429
    timeoutBackend.guard.recordUsage('openai/gpt-oss-20b', 50_000, 50_000);
    const capRes = await fetch(`${timeoutBackend.url}/v1/intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validEnv),
    });
    assert.equal(capRes.status, 429);
    const capBody = (await capRes.json()) as { error?: string };
    assert.equal(capBody.error, 'daily_spend_cap_reached');
  } finally {
    await new Promise<void>((r) => timeoutBackend.server.close(() => r()));
  }
});

test('English-First Localization & ASR Gating: en-US defaults, fast-local bypass, and ASR/constraint scrubbing', () => {
  assert.equal(DEFAULT_UI_LANGUAGE, 'en');
  assert.equal(DEFAULT_VOICE_SETTINGS.language, 'en-US');

  const enStoreSnap: DomSnapshot = {
    snapshotId: 'snap-en-asr-1',
    tabScopeId: 'tab-en-asr-1',
    url: 'https://forgemart.demo.test/catalog',
    origin: 'https://forgemart.demo.test',
    pathname: '/catalog',
    title: 'ForgeMart — Workspace & Audio Store',
    headings: ['Workspace Ergonomics & Audio Gear'],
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
        nudgeId: 'e-kbd',
        kind: 'link',
        label: 'Ergonomic Mechanical Keyboard',
        rawLabel: 'Ergonomic Mechanical Keyboard',
        category: 'primary',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'e-hp',
        kind: 'link',
        label: 'Wireless Noise-Canceling Headphones',
        rawLabel: 'Wireless Noise-Canceling Headphones',
        category: 'primary',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'e-buds',
        kind: 'link',
        label: 'Bluetooth ANC Mini Earbuds',
        rawLabel: 'Bluetooth ANC Mini Earbuds',
        category: 'primary',
        filled: false,
        disabled: false,
        isRisky: false,
      },
    ],
  };

  // Clean fast-local matches stay deterministic without calling LLM
  for (const fastGoal of ['search keyboard', 'find headphones']) {
    const det = compileDeterministicIntent(fastGoal, enStoreSnap, 'en');
    assert.equal(evaluateLlmInvocationNeed(fastGoal, det, enStoreSnap), false, `expected fast-local bypass for "${fastGoal}"`);
  }

  // ASR splits/homophones and paraphrases escalate to LLM
  for (const semanticGoal of [
    'search key board under one hundred bucks',
    'find wireless air buds in stalk price low two high',
    'open the noise cancelling head phones',
    'I need something to keep my laptop screen higher up',
  ]) {
    const det = compileDeterministicIntent(semanticGoal, enStoreSnap, 'en');
    assert.equal(evaluateLlmInvocationNeed(semanticGoal, det, enStoreSnap), true, `expected LLM escalation for "${semanticGoal}"`);
  }

  // Semantic query scrubbing removes ASR/price/shipping leaks while keeping specs like usb-c / 4k
  const compiled = compileSemanticIntentPlan(
    'find usb-c 4k dock under fifty dollars in stalk low two high same-day express',
    enStoreSnap,
    {
      schemaVersion: '1.0',
      routeHint: 'page_intent',
      rankedActions: [{ nudgeId: 'e-kbd', score: 80, reason: 'Catalog item' }],
      semantic: {
        taskFamily: 'search_filter',
        intentSummary: 'Search USB-C 4K dock',
        confidence: 0.9,
        extractedQuery: 'usb-c 4k dock under fifty dollars in stalk low two high same-day express',
        constraints: {
          sortPreference: 'price_asc',
          inStockOnly: true,
          maxPriceText: 'under fifty dollars',
          categoryTerms: [],
        },
        optionSelections: [],
        fillHints: [
          {
            targetNudgeId: 'e-search',
            suggestedValue: 'usb-c 4k dock under fifty dollars in stalk low two high same-day express',
            valueSource: 'goal_query',
          },
        ],
      },
    },
    'en'
  );
  const fillStep = compiled.steps.find((s) => s.type === 'fill_input');
  assert.ok(fillStep && fillStep.type === 'fill_input');
  assert.equal(fillStep.suggestedValue, 'usb-c 4k dock');
});

test('Phase 4 429 Resilience: Groq provider parses duration/body hints, short-retries once within timeout, and fails fast on long waits', async () => {
  const now = Date.UTC(2026, 11, 23, 12, 0, 0);
  assert.equal(parseRateLimitDurationMs('40.86s'), 40_860);
  assert.equal(parseRateLimitDurationMs('1m30.5s'), 90_500);
  assert.equal(parseRateLimitDurationMs('750ms'), 750);
  assert.equal(parseRetryAfterMs(new Headers({ 'retry-after-ms': '1450' }), now), 1450);
  assert.equal(parseRetryAfterMs(new Headers({ 'retry-after': '9' }), now), 9000);
  assert.equal(
    parseRetryAfterMs(new Headers({ 'retry-after': new Date(now + 11_000).toUTCString() }), now),
    11_000
  );
  assert.equal(extractRetryHintFromBodyMs('Please try again in 7.66s for gpt-oss-20b'), 7660);
  assert.equal(extractRetryHintFromBodyMs('{"retryAfterSec": 12}'), 12_000);

  const snap = extractUpstreamRateLimitSnapshot(
    new Headers({
      'x-ratelimit-limit-tokens': '8000',
      'x-ratelimit-remaining-tokens': '3200',
      'x-ratelimit-reset-tokens': '18.5s',
      'x-ratelimit-remaining-requests': '94',
      'x-ratelimit-reset-requests': '1m12s',
    }),
    now
  );
  assert.equal(snap.remainingTokens, 3200);
  assert.equal(snap.resetTokensMs, 18_500);
  assert.equal(snap.resetRequestsMs, 72_000);
  assert.equal(computeEffective429WaitMs(snap, 7660, 2000, 60_000), 7660);

  const config = loadBackendConfig({
    GROQ_API_KEY: 'gsk_test_mock_429_only_000000001',
    GROQ_MODEL: 'openai/gpt-oss-20b',
  });
  const env = buildSecureBackendRequest({
    rawGoal: 'I need something to keep my laptop screen higher up',
    catalog: redactDomSnapshotForLLM(makeEcommerceSnapshot()),
  });

  // 1. Short 429 wait (600ms <= 2500ms) performs 1 bounded retry and succeeds
  const slept: number[] = [];
  let shortCalls = 0;
  const shortRetryProvider = new GroqIntentProvider(
    config,
    async () => {
      shortCalls++;
      if (shortCalls === 1) {
        return new Response(JSON.stringify({ error: { message: 'Try again in 600ms' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'retry-after-ms': '600' },
        });
      }
      return new Response(
        JSON.stringify({
          model: 'openai/gpt-oss-20b',
          choices: [
            {
              message: {
                content: JSON.stringify({
                  routeHint: 'page_intent',
                  proposedWebSearchQuery: null,
                  rankedActions: [],
                  semantic: null,
                }),
              },
            },
          ],
          usage: { prompt_tokens: 120, completion_tokens: 35 },
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'x-ratelimit-remaining-tokens': '4500',
            'x-ratelimit-reset-tokens': '14.2s',
          },
        }
      );
    },
    {
      sleepImpl: async (ms) => {
        slept.push(ms);
      },
    }
  );
  const recovered = await shortRetryProvider.analyzeIntent(env, {
    maxOutputTokens: 450,
    timeoutMs: 6500,
  });
  assert.equal(shortCalls, 2);
  assert.equal(slept.length, 1);
  assert.ok(slept[0] >= 600 && slept[0] <= 800);
  assert.equal(recovered.rateLimit?.remainingTokens, 4500);
  assert.equal(recovered.rateLimit?.resetTokensMs, 14_200);

  // 2. Long 429 wait ("Please try again in 14.5s") fails fast without sleeping or retrying
  let longCalls = 0;
  const longSleeps: number[] = [];
  const longProvider = new GroqIntentProvider(
    config,
    async () => {
      longCalls++;
      return new Response(
        JSON.stringify({ error: { message: 'Rate limit reached. Please try again in 14.5s' } }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'x-ratelimit-remaining-tokens': '0',
            'x-ratelimit-reset-tokens': '14.5s',
          },
        }
      );
    },
    {
      sleepImpl: async (ms) => {
        longSleeps.push(ms);
      },
    }
  );
  await assert.rejects(
    () => longProvider.analyzeIntent(env, { maxOutputTokens: 450, timeoutMs: 6500 }),
    (err: unknown) => {
      assert.ok(err instanceof GroqRateLimitError);
      assert.equal(err.message, 'groq_rate_limited:15');
      assert.equal(err.retryAfterSec, 15);
      assert.equal(err.retryAfterMs, 14_500);
      assert.equal(err.rateLimit.remainingTokens, 0);
      return true;
    }
  );
  assert.equal(longCalls, 1);
  assert.equal(longSleeps.length, 0);
});

test('Phase 4 429 Resilience: Backend guard shares upstream cooldowns, enforces proactive quota depletion, and propagates Retry-After', async () => {
  let upstreamCalls = 0;
  let mode: '429' | 'quota_zero' = '429';
  const backend = await startTestBackendServer({
    groqFetch: async () => {
      upstreamCalls++;
      if (mode === '429') {
        return new Response(
          JSON.stringify({ error: { message: 'Please try again in 8.4s' } }),
          {
            status: 429,
            headers: {
              'Content-Type': 'application/json',
              'x-ratelimit-remaining-tokens': '0',
              'x-ratelimit-reset-tokens': '8.4s',
            },
          }
        );
      }
      return new Response(
        JSON.stringify({
          model: 'openai/gpt-oss-20b',
          choices: [
            {
              message: {
                content: JSON.stringify({
                  routeHint: 'browser_intent',
                  proposedWebSearchQuery: 'standing laptop riser',
                  rankedActions: [],
                  semantic: null,
                }),
              },
            },
          ],
          usage: { prompt_tokens: 180, completion_tokens: 40 },
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'x-ratelimit-remaining-tokens': '0',
            'x-ratelimit-reset-tokens': '12s',
          },
        }
      );
    },
  });

  try {
    const validEnv = buildSecureBackendRequest({
      rawGoal: 'I need something to raise my screen higher up',
      catalog: redactDomSnapshotForLLM(makeEcommerceSnapshot()),
    });

    // Request 1 hits upstream 429 -> server returns 429 with parsed Retry-After (9s / 8400ms)
    const first429 = await fetch(`${backend.url}/v1/intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      },
      body: JSON.stringify(validEnv),
    });
    assert.equal(first429.status, 429);
    assert.equal(first429.headers.get('retry-after'), '9');
    assert.equal(first429.headers.get('retry-after-ms'), '8400');
    const firstBody = (await first429.json()) as {
      error?: string;
      retryAfterSec?: number;
      retryAfterMs?: number;
    };
    assert.equal(firstBody.error, 'upstream_rate_limited');
    assert.equal(firstBody.retryAfterSec, 9);
    assert.equal(firstBody.retryAfterMs, 8400);
    assert.equal(upstreamCalls, 1);

    // Request 2 from another origin fast-rejects via shared upstream cooldown without hitting Groq
    const secondCooldown = await fetch(`${backend.url}/v1/intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      },
      body: JSON.stringify(validEnv),
    });
    assert.equal(secondCooldown.status, 429);
    assert.ok(Number(secondCooldown.headers.get('retry-after')) >= 1);
    const secondBody = (await secondCooldown.json()) as { error?: string };
    assert.equal(secondBody.error, 'upstream_cooldown_active');
    assert.equal(upstreamCalls, 1, 'shared cooldown must shield upstream from second request');

    const healthRes = await fetch(`${backend.url}/health`);
    const healthJson = (await healthRes.json()) as {
      usage?: { upstreamCooldownRemainingMs?: number; upstreamRemainingTokens?: number | null };
    };
    assert.ok((healthJson.usage?.upstreamCooldownRemainingMs ?? 0) > 0);
    assert.equal(healthJson.usage?.upstreamRemainingTokens, 0);
  } finally {
    await new Promise<void>((r) => backend.server.close(() => r()));
  }

  // Proactive exhaustion on 200 with remaining-tokens: 0
  upstreamCalls = 0;
  mode = 'quota_zero';
  const proactiveBackend = await startTestBackendServer({
    groqFetch: async () => {
      upstreamCalls++;
      return new Response(
        JSON.stringify({
          model: 'openai/gpt-oss-20b',
          choices: [
            {
              message: {
                content: JSON.stringify({
                  routeHint: 'browser_intent',
                  proposedWebSearchQuery: 'laptop riser',
                  rankedActions: [],
                  semantic: null,
                }),
              },
            },
          ],
          usage: { prompt_tokens: 180, completion_tokens: 40 },
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'x-ratelimit-remaining-tokens': '0',
            'x-ratelimit-reset-tokens': '12s',
          },
        }
      );
    },
  });
  try {
    const validEnv = buildSecureBackendRequest({
      rawGoal: 'I need something to raise my screen higher up',
      catalog: redactDomSnapshotForLLM(makeEcommerceSnapshot()),
    });
    const okRes = await fetch(`${proactiveBackend.url}/v1/intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validEnv),
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('x-ratelimit-remaining-tokens'), '0');
    assert.equal(upstreamCalls, 1);

    const blockedRes = await fetch(`${proactiveBackend.url}/v1/intent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validEnv),
    });
    assert.equal(blockedRes.status, 429);
    const blockedBody = (await blockedRes.json()) as { error?: string };
    assert.ok(
      blockedBody.error === 'upstream_cooldown_active' ||
        blockedBody.error === 'upstream_quota_exhausted'
    );
    assert.equal(upstreamCalls, 1);
  } finally {
    await new Promise<void>((r) => proactiveBackend.server.close(() => r()));
  }

  // Linear TPM refill model blocks deficit immediately, then allows once tokens refill
  let refillNowMs = 50_000;
  const refillGuard = new ServerRateAndSpendGuard(loadBackendConfig({}), {
    nowImpl: () => refillNowMs,
  });
  refillGuard.recordUpstreamResponse(
    {
      limitRequests: 100,
      remainingRequests: 90,
      resetRequestsMs: 60_000,
      limitTokens: 8000,
      remainingTokens: 900,
      resetTokensMs: 40_000,
      retryAfterMs: null,
    },
    false,
    undefined,
    refillNowMs
  );
  // Needs 1400 input tokens vs 900 remaining -> deficit 500 at 7100/40000 = 0.1775 tok/ms (~2817ms)
  const deniedBeforeRefill = refillGuard.checkBeforeRequest('c1', 1400, refillNowMs);
  assert.equal(deniedBeforeRefill.ok, false);
  if (!deniedBeforeRefill.ok) {
    assert.equal(deniedBeforeRefill.reason, 'upstream_quota_exhausted');
    assert.ok((deniedBeforeRefill.retryAfterMs ?? 0) >= 2500 && (deniedBeforeRefill.retryAfterMs ?? 0) <= 3500);
  }
  refillNowMs += 3500; // 900 + 3500 * 0.1775 = 1521 >= 1400 (no need to stall full 40s!)
  assert.equal(refillGuard.checkBeforeRequest('c1', 1400, refillNowMs).ok, true);
});

test('Phase 4 429 Resilience: Worker proxy and SecureBackendLlmAdapter honor server cooldowns, refund 429 budget counts, and block overlapping in-flight bursts', async () => {
  const confirmationStore = new BrowserConfirmationStore();
  const snap = makeEcommerceSnapshot();
  const validPayload = buildSecureBackendRequest({
    rawGoal: 'tìm tai nghe còn hàng',
    catalog: redactDomSnapshotForLLM(snap),
  });

  // 1. LlmBudgetGuard cooldown + 429 refund + in-flight serialization
  const unitGuard = new LlmBudgetGuard({
    liveCallsEnabled: true,
    userConsentGranted: true,
    privacyMode: 'redacted_catalog_only',
    maxCatalogActions: 40,
    maxOutputTokens: 450,
    requestTimeoutMs: 4500,
    minIntervalMs: 0,
    dailyRequestCap: 3,
  });
  unitGuard.recordRequest(10_000);
  unitGuard.recordRateLimitCooldown(6000, 10_000);
  unitGuard.refundRateLimitedRequest(10_000);
  assert.equal(unitGuard.getStatus().requestsToday, 0);
  const blockedByCooldown = unitGuard.canRequest(12_000);
  assert.equal(blockedByCooldown.ok, false);
  assert.equal(blockedByCooldown.reason, 'rate_limit_cooldown');
  assert.equal(blockedByCooldown.source, 'upstream_cooldown');
  assert.equal(unitGuard.canRequest(16_500).ok, true);

  unitGuard.acquireInFlight();
  const blockedInFlight = unitGuard.canRequest(16_500);
  assert.equal(blockedInFlight.ok, false);
  assert.equal(blockedInFlight.source, 'in_flight');
  unitGuard.releaseInFlight();
  assert.equal(unitGuard.canRequest(16_500).ok, true);

  // 2. Worker proxy parses Retry-After on 429, sets cooldown, refunds daily count, and rejects immediate follow-up
  const workerGuard = new LlmBudgetGuard({
    liveCallsEnabled: true,
    userConsentGranted: true,
    backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
    privacyMode: 'redacted_catalog_only',
    maxCatalogActions: 40,
    maxOutputTokens: 450,
    requestTimeoutMs: 4500,
    minIntervalMs: 0,
    dailyRequestCap: 5,
  });
  let workerFetchCalls = 0;
  const worker429 = await handleBackgroundMessage(
    {
      type: 'LLM_SEMANTIC_PROXY',
      llmProxyRequest: {
        endpointUrl: 'http://127.0.0.1:8787/v1/intent',
        payload: validPayload,
        timeoutMs: 4000,
      },
    },
    { id: 'ext-1', tab: { id: 21, url: snap.url } },
    {
      runtimeId: 'ext-1',
      extensionBaseUrl: 'chrome-extension://ext-1/',
      confirmationStore,
      llmBudgetGuard: workerGuard,
      now: () => 100_000,
      getLlmConsentSettings: async () => ({
        backendSemanticEnabled: true,
        backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
      }),
      fetchImpl: async () => {
        workerFetchCalls++;
        return new Response(JSON.stringify({ error: 'upstream_rate_limited', retryAfterSec: 9 }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '9' },
        });
      },
    }
  );
  assert.equal(worker429.ok, false);
  assert.equal(worker429.error, 'backend_http_429');
  assert.equal(worker429.retryAfterMs, 9000);
  assert.equal(workerFetchCalls, 1);
  assert.equal(workerGuard.getStatus().requestsToday, 0);

  const workerCooldownReject = await handleBackgroundMessage(
    {
      type: 'LLM_SEMANTIC_PROXY',
      llmProxyRequest: {
        endpointUrl: 'http://127.0.0.1:8787/v1/intent',
        payload: validPayload,
        timeoutMs: 4000,
      },
    },
    { id: 'ext-1', tab: { id: 22, url: snap.url } },
    {
      runtimeId: 'ext-1',
      extensionBaseUrl: 'chrome-extension://ext-1/',
      confirmationStore,
      llmBudgetGuard: workerGuard,
      now: () => 102_000,
      getLlmConsentSettings: async () => ({
        backendSemanticEnabled: true,
        backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
      }),
      fetchImpl: async () => {
        workerFetchCalls++;
        return new Response('{}', { status: 200 });
      },
    }
  );
  assert.equal(workerCooldownReject.ok, false);
  assert.equal(workerCooldownReject.error, 'rate_limit_cooldown');
  assert.equal(workerCooldownReject.retryAfterMs, 7000);
  assert.equal(workerFetchCalls, 1);

  // 3. End-to-end SecureBackendLlmAdapter -> local HTTP backend 429 -> deterministic fallback + client cooldown
  let upstream429Hits = 0;
  const backend429 = await startTestBackendServer({
    groqFetch: async () => {
      upstream429Hits++;
      return new Response(JSON.stringify({ error: { message: 'Please try again in 6s' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'retry-after': '6' },
      });
    },
  });
  try {
    const adapter = new SecureBackendLlmAdapter({
      liveCallsEnabled: true,
      userConsentGranted: true,
      backendProxyUrl: `${backend429.url}/v1/intent`,
      minIntervalMs: 0,
      dailyRequestCap: 10,
      requestTimeoutMs: 4000,
    });
    const goal1 = 'find wireless audio gear under 2 million in stock cheapest first';
    const goal2 = 'I need something to keep my laptop screen higher up';
    assert.equal(
      evaluateLlmInvocationNeed(goal1, compileDeterministicIntent(goal1, snap, 'en'), snap),
      true
    );
    assert.equal(
      evaluateLlmInvocationNeed(goal2, compileDeterministicIntent(goal2, snap, 'en'), snap),
      true
    );

    const fallback1 = await resolveIntentWithFallback(goal1, snap, adapter);
    assert.equal(fallback1.source, 'deterministic');
    assert.equal(upstream429Hits, 1);
    assert.equal(adapter.getBudgetStatus().requestsToday, 0);
    assert.ok((adapter.getBudgetStatus().cooldownUntilMs ?? 0) > Date.now());

    const fallback2 = await resolveIntentWithFallback(goal2, snap, adapter);
    assert.equal(fallback2.source, 'deterministic');
    assert.equal(upstream429Hits, 1, 'client adapter must respect backend Retry-After cooldown');
  } finally {
    await new Promise<void>((r) => backend429.server.close(() => r()));
  }

  // 4. Overlapping in-flight calls on SecureBackendLlmAdapter only allow one upstream call
  let releasePending!: () => void;
  let concurrentTransportCalls = 0;
  const concurrentAdapter = new SecureBackendLlmAdapter(
    {
      liveCallsEnabled: true,
      userConsentGranted: true,
      backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
      minIntervalMs: 0,
      dailyRequestCap: 10,
      requestTimeoutMs: 4000,
    },
    async () => {
      concurrentTransportCalls++;
      await new Promise<void>((resolve) => {
        releasePending = resolve;
      });
      return {
        schemaVersion: '1.0',
        routeHint: 'browser_intent',
        rankedActions: [],
        proposedPlan: null,
        proposedWebSearchQuery: 'keyboard',
      };
    }
  );
  const catalog = redactDomSnapshotForLLM(snap);
  const p1 = concurrentAdapter.resolveSemantic({ rawGoal: 'open keyboard', catalog });
  const p2 = concurrentAdapter.resolveSemantic({ rawGoal: 'open mouse', catalog });
  await new Promise((r) => setTimeout(r, 10));
  releasePending();
  const [res1, res2] = await Promise.all([p1, p2]);
  assert.equal(concurrentTransportCalls, 1);
  assert.ok(res1 !== null);
  assert.equal(res2, null);
});

test('Production Resilience: timeout hierarchy, X-Nudge-Timeout-Ms propagation, and 504 deadline enforcement', async () => {
  // 1. Layered timeout budgets shrink monotonically toward upstream provider
  assert.equal(DEFAULT_CLIENT_LLM_TIMEOUT_MS, 6500);
  assert.equal(DEFAULT_WORKER_LLM_TIMEOUT_MS, DEFAULT_CLIENT_LLM_TIMEOUT_MS - DEFAULT_WORKER_PROXY_OVERHEAD_MS);
  assert.equal(DEFAULT_BACKEND_LLM_TIMEOUT_MS, 6500);
  assert.ok(
    computeBoundedDeadlineTimeoutMs(
      DEFAULT_WORKER_LLM_TIMEOUT_MS,
      DEFAULT_BACKEND_TRANSPORT_MARGIN_MS,
      DEFAULT_BACKEND_LLM_TIMEOUT_MS
    ) < DEFAULT_WORKER_LLM_TIMEOUT_MS
  );

  // 2. X-Nudge-Timeout-Ms caps server provider budget & returns 504 when provider exceeds remaining deadline
  let seenProviderTimeoutMs = 0;
  let seenAbortSignal = false;
  const backend = await startTestBackendServer({
    configOverrides: { NUDGE_BACKEND_REQUEST_TIMEOUT_MS: '6500' },
    groqFetch: async (_url, init) => {
      await new Promise<void>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) {
          seenAbortSignal = true;
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        signal?.addEventListener(
          'abort',
          () => {
            seenAbortSignal = true;
            reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
          },
          { once: true }
        );
      });
      throw new Error('unreachable');
    },
  });

  // Also test direct handler provider timeout cap with header propagation
  const snap = makeEcommerceSnapshot();
  const catalog = redactDomSnapshotForLLM(snap);
  const env = buildSecureBackendRequest({
    rawGoal: 'I need something to keep my laptop screen higher up',
    catalog,
  });

  try {
    const res = await fetch(`${backend.url}/v1/intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Nudge-Timeout-Ms': '550',
      },
      body: JSON.stringify(env),
    });
    assert.equal(res.status, 504);
    const body = (await res.json()) as { error?: string };
    assert.equal(body.error, 'upstream_timeout');
    assert.equal(seenAbortSignal, true);
  } finally {
    await new Promise<void>((r) => backend.server.close(() => r()));
  }

  // Direct handler check verifying provider receives bounded remaining deadline (< X-Nudge-Timeout-Ms)
  const config = loadBackendConfig({
    GROQ_API_KEY: 'gsk_test_mock_only_never_real_0000000002',
    NUDGE_BACKEND_REQUEST_TIMEOUT_MS: '6500',
  });
  const guard = new ServerRateAndSpendGuard(config);
  const handler = createIntentBackendHandler({
    config,
    guard,
    provider: {
      analyzeIntent: async (_e, opts) => {
        seenProviderTimeoutMs = opts?.timeoutMs ?? 0;
        return {
          model: 'openai/gpt-oss-20b',
          inputTokens: 10,
          outputTokens: 10,
          response: {
            schemaVersion: '1.0',
            routeHint: 'page_intent',
            rankedActions: [],
            proposedPlan: null,
          },
        };
      },
    },
  });
  const directServer = createServer((req, res) => void handler(req, res));
  await new Promise<void>((resolve) => directServer.listen(0, '127.0.0.1', resolve));
  try {
    const addr = directServer.address() as { port: number };
    const r = await fetch(`http://127.0.0.1:${addr.port}/v1/intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Nudge-Timeout-Ms': '2100',
      },
      body: JSON.stringify(env),
    });
    assert.equal(r.status, 200);
    assert.equal(seenProviderTimeoutMs, 2100 - DEFAULT_BACKEND_TRANSPORT_MARGIN_MS);
  } finally {
    await new Promise<void>((r) => directServer.close(() => r()));
  }
});

test('Production Resilience: bounded 429 retry within deadline vs long wait fast-fail and cooldown recovery', async () => {
  const snap = makeEcommerceSnapshot();
  const catalog = redactDomSnapshotForLLM(snap);
  const env = buildSecureBackendRequest({
    rawGoal: 'I need something to keep my laptop screen higher up',
    catalog,
  });

  // 1. Short 429 wait inside sufficient deadline retries once and recovers 200
  let shortAttempt = 0;
  const shortCfg = loadBackendConfig({
    GROQ_API_KEY: 'gsk_test_mock_only_never_real_0000000003',
    NUDGE_BACKEND_REQUEST_TIMEOUT_MS: '6500',
  });
  const shortProvider = new GroqIntentProvider(shortCfg, async () => {
    shortAttempt++;
    if (shortAttempt === 1) {
      return new Response(JSON.stringify({ error: { message: 'Please try again in 80ms' } }), {
        status: 429,
        headers: {
          'Content-Type': 'application/json',
          'x-ratelimit-remaining-requests': '0',
          'x-ratelimit-reset-requests': '80ms',
        },
      });
    }
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                routeHint: 'page_intent',
                rankedActions: [{ nudgeId: 'n-prod-kbd', score: 90, reason: 'Match' }],
                semantic: {
                  taskFamily: 'search_filter',
                  intentSummary: 'Find laptop accessory',
                  confidence: 0.85,
                  extractedQuery: 'keyboard',
                  constraints: {
                    sortPreference: null,
                    inStockOnly: false,
                    maxPriceText: null,
                    minPriceText: null,
                    categoryTerms: [],
                    shippingPreference: null,
                  },
                  optionSelections: [],
                  clarification: null,
                },
              }),
            },
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 50 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  });
  const shortOk = await shortProvider.analyzeIntent(env, {
    timeoutMs: MAX_INLINE_429_RETRY_WAIT_MS + MIN_REMAINING_DEADLINE_FOR_RETRY_MS + 300,
  });
  assert.equal(shortAttempt, 2);
  assert.equal(shortOk.response.routeHint, 'page_intent');

  // 2. Remaining deadline too tight for retry + MIN_REMAINING_DEADLINE_FOR_RETRY_MS fast-fails with 1 attempt
  let tightAttempt = 0;
  const tightProvider = new GroqIntentProvider(shortCfg, async () => {
    tightAttempt++;
    return new Response(JSON.stringify({ error: { message: 'Please try again in 600ms' } }), {
      status: 429,
      headers: { 'Content-Type': 'application/json', 'Retry-After': '1' },
    });
  });
  await assert.rejects(
    () => tightProvider.analyzeIntent(env, { timeoutMs: 1200 }),
    (err: unknown) => err instanceof GroqRateLimitError && err.retryAfterMs === 1000
  );
  assert.equal(tightAttempt, 1, 'tight deadline must fast-fail without sleeping past budget');

  // 3. Shared backend & worker cooldown recovery back to AI success once Retry-After expires
  let clock = 500_000;
  let fetchCalls = 0;
  const recoveryGuard = new LlmBudgetGuard({
    liveCallsEnabled: true,
    userConsentGranted: true,
    backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
    privacyMode: 'redacted_catalog_only',
    maxCatalogActions: 40,
    maxOutputTokens: 450,
    requestTimeoutMs: 5000,
    minIntervalMs: 0,
    dailyRequestCap: 10,
  });
  const confirmationStore = new BrowserConfirmationStore();
  const makeMsg = (goal: string) => ({
    type: 'LLM_SEMANTIC_PROXY' as const,
    llmProxyRequest: {
      endpointUrl: 'http://127.0.0.1:8787/v1/intent',
      payload: buildSecureBackendRequest({ rawGoal: goal, catalog }),
      timeoutMs: 4000,
    },
  });
  const callWorker = (goal: string, tabId: number) =>
    handleBackgroundMessage(
      makeMsg(goal),
      { id: 'ext-rec', tab: { id: tabId, url: snap.url } },
      {
        runtimeId: 'ext-rec',
        extensionBaseUrl: 'chrome-extension://ext-rec/',
        confirmationStore,
        llmBudgetGuard: recoveryGuard,
        now: () => clock,
        getLlmConsentSettings: async () => ({
          backendSemanticEnabled: true,
          backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
        }),
        fetchImpl: async () => {
          fetchCalls++;
          if (fetchCalls === 1) {
            return new Response(JSON.stringify({ error: 'upstream_rate_limited' }), {
              status: 429,
              headers: { 'Content-Type': 'application/json', 'Retry-After': '4' },
            });
          }
          return new Response(
            JSON.stringify({
              schemaVersion: '1.0',
              routeHint: 'browser_intent',
              rankedActions: [],
              proposedPlan: null,
              proposedWebSearchQuery: 'laptop stand',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        },
      }
    );

  const first429 = await callWorker('I need something to keep my laptop screen higher up', 101);
  assert.equal(first429.ok, false);
  assert.equal(first429.error, 'backend_http_429');
  assert.equal(fetchCalls, 1);

  clock += 2000; // Still inside 4s cooldown
  const duringCooldown = await callWorker('find comfortable ergonomic desk accessories', 102);
  assert.equal(duringCooldown.ok, false);
  assert.equal(duringCooldown.error, 'rate_limit_cooldown');
  assert.equal(duringCooldown.retryAfterMs, 2000);
  assert.equal(fetchCalls, 1);

  clock += 2100; // Cooldown expired (+4100ms total)
  const recovered = await callWorker('find comfortable ergonomic desk accessories', 102);
  assert.equal(recovered.ok, true);
  assert.equal(fetchCalls, 2);
  assert.equal(recoveryGuard.getStatus().requestsToday, 1);
});

test('Production Resilience: cross-tab worker coalescing & settled dedup + shared adapter abort handling', async () => {
  const snap1 = makeEcommerceSnapshot();
  const snap2: DomSnapshot = {
    ...snap1,
    snapshotId: 'snap-tab-2',
    tabScopeId: 'tab-202',
  };
  const goal = 'I need something to keep my laptop screen higher up';
  const payloadTab1 = buildSecureBackendRequest({
    rawGoal: goal,
    catalog: redactDomSnapshotForLLM(snap1),
  });
  const payloadTab2 = buildSecureBackendRequest({
    rawGoal: goal,
    catalog: redactDomSnapshotForLLM(snap2),
  });

  let clock = 1_000_000;
  let upstreamFetches = 0;
  let releaseUpstream!: () => void;
  const dedupGuard = new LlmBudgetGuard({
    liveCallsEnabled: true,
    userConsentGranted: true,
    backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
    privacyMode: 'redacted_catalog_only',
    maxCatalogActions: 40,
    maxOutputTokens: 450,
    requestTimeoutMs: 5000,
    minIntervalMs: 1500,
    dailyRequestCap: 10,
  });
  const confirmationStore = new BrowserConfirmationStore();
  const invokeTab = (tabId: number, payload: unknown) =>
    handleBackgroundMessage(
      {
        type: 'LLM_SEMANTIC_PROXY',
        llmProxyRequest: {
          endpointUrl: 'http://127.0.0.1:8787/v1/intent',
          payload,
          timeoutMs: 4500,
        },
      },
      { id: 'ext-dedup', tab: { id: tabId, url: snap1.url } },
      {
        runtimeId: 'ext-dedup',
        extensionBaseUrl: 'chrome-extension://ext-dedup/',
        confirmationStore,
        llmBudgetGuard: dedupGuard,
        now: () => clock,
        getLlmConsentSettings: async () => ({
          backendSemanticEnabled: true,
          backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
        }),
        fetchImpl: async () => {
          upstreamFetches++;
          await new Promise<void>((r) => {
            releaseUpstream = r;
          });
          return new Response(
            JSON.stringify({
              schemaVersion: '1.0',
              routeHint: 'browser_intent',
              rankedActions: [],
              proposedPlan: null,
              proposedWebSearchQuery: 'laptop stand',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        },
      }
    );

  // Concurrent identical semantic goal across two tabs coalesces to 1 upstream fetch & 1 daily quota hit
  const tab1Req = invokeTab(201, payloadTab1);
  const tab2Req = invokeTab(202, payloadTab2);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(upstreamFetches, 1);
  releaseUpstream();
  const [res1, res2] = await Promise.all([tab1Req, tab2Req]);
  assert.equal(res1.ok, true);
  assert.equal(res2.ok, true);
  assert.equal(res2.deduplicated, true);
  assert.equal(dedupGuard.getStatus().requestsToday, 1);

  // Immediate follow-up across tabs within 2500ms settled TTL hits deduplication cache even inside minIntervalMs
  clock += 500;
  const res3 = await invokeTab(203, payloadTab2);
  assert.equal(res3.ok, true);
  assert.equal(res3.deduplicated, true);
  assert.equal(upstreamFetches, 1);
  assert.equal(dedupGuard.getStatus().requestsToday, 1);

  // After settled TTL expires, a new identical request proceeds cleanly without stale caching
  clock += 3000;
  const tab4Req = invokeTab(201, payloadTab1);
  await new Promise((r) => setTimeout(r, 10));
  releaseUpstream();
  const res4 = await tab4Req;
  assert.equal(res4.ok, true);
  assert.equal(res4.deduplicated, undefined);
  assert.equal(upstreamFetches, 2);

  // SecureBackendLlmAdapter identical concurrent coalescing: aborting 1 waiter keeps the other alive
  let sharedCalls = 0;
  let sharedSignalAborted = false;
  let resolveShared!: () => void;
  const sharedAdapter = new SecureBackendLlmAdapter(
    {
      liveCallsEnabled: true,
      userConsentGranted: true,
      backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
      minIntervalMs: 0,
      dailyRequestCap: 10,
      requestTimeoutMs: 4000,
    },
    async (_url, _payload, _timeout, signal) => {
      sharedCalls++;
      signal?.addEventListener('abort', () => {
        sharedSignalAborted = true;
      });
      await new Promise<void>((r) => {
        resolveShared = r;
      });
      return {
        schemaVersion: '1.0',
        routeHint: 'browser_intent',
        rankedActions: [],
        proposedPlan: null,
        proposedWebSearchQuery: 'laptop stand',
      };
    }
  );
  const c1 = new AbortController();
  const c2 = new AbortController();
  const cat = redactDomSnapshotForLLM(snap1);
  const w1 = sharedAdapter.resolveSemantic({ rawGoal: goal, catalog: cat, signal: c1.signal });
  const w2 = sharedAdapter.resolveSemantic({ rawGoal: goal, catalog: cat, signal: c2.signal });
  await new Promise((r) => setTimeout(r, 10));
  c1.abort();
  await assert.rejects(() => w1, (err: unknown) => isAbortError(err));
  assert.equal(sharedSignalAborted, false, 'aborting one waiter must not kill remaining waiter');
  resolveShared();
  const w2Res = await w2;
  assert.equal(sharedCalls, 1);
  assert.equal(w2Res?.proposedWebSearchQuery, 'laptop stand');
});

test('Production Resilience: cancellation propagation refunds quota without false cooldowns + fallback uncertainty clarification & status', async () => {
  const snap = makeEcommerceSnapshot();
  const goal = 'I need something to keep my laptop screen higher up';

  // 1. Cancelled request propagates AbortError through routeUserIntent, refunds quota, and avoids cooldown
  let transportAborted = false;
  const cancelAdapter = new SecureBackendLlmAdapter(
    {
      liveCallsEnabled: true,
      userConsentGranted: true,
      backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
      minIntervalMs: 0,
      dailyRequestCap: 10,
      requestTimeoutMs: 5000,
    },
    async (_url, _payload, _timeout, signal) => {
      return await new Promise((_resolve, reject) => {
        signal?.addEventListener(
          'abort',
          () => {
            transportAborted = true;
            reject(new DOMException('Cancelled', 'AbortError'));
          },
          { once: true }
        );
      });
    }
  );

  const reqAbort = new AbortController();
  const routingPromise = routeUserIntent(goal, snap, cancelAdapter, 'en', {
    signal: reqAbort.signal,
  });
  await new Promise((r) => setTimeout(r, 15));
  reqAbort.abort();
  await assert.rejects(() => routingPromise, (err: unknown) => isAbortError(err));
  assert.equal(transportAborted, true);
  assert.equal(cancelAdapter.getBudgetStatus().requestsToday, 0, 'abort must refund daily budget');
  assert.equal(
    cancelAdapter.getBudgetStatus().cooldownUntilMs,
    0,
    'abort must not trigger rate-limit cooldown'
  );
  assert.equal(cancelAdapter.getLastResolutionStatus()?.reason, 'cancelled');

  // 2. Backend 429 during routeUserIntent triggers deterministic fallback, accessible aiStatus, and grounded clarification
  const backend429 = await startTestBackendServer({
    groqFetch: async () =>
      new Response(JSON.stringify({ error: { message: 'Please try again in 8s' } }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'retry-after': '8' },
      }),
  });
  try {
    const adapter429 = new SecureBackendLlmAdapter({
      liveCallsEnabled: true,
      userConsentGranted: true,
      backendProxyUrl: `${backend429.url}/v1/intent`,
      minIntervalMs: 0,
      dailyRequestCap: 10,
      requestTimeoutMs: 4000,
    });

    // Low-confidence on-page deterministic match triggers ai_fallback uncertainty clarification + status
    const uncertainGoal = 'checkout something unclear here';
    const resolvedWithStatus = await resolveIntentWithFallbackWithStatus(
      uncertainGoal,
      snap,
      adapter429,
      'en'
    );
    assert.equal(resolvedWithStatus.plan.source, 'deterministic');
    assert.equal(resolvedWithStatus.aiStatus?.fallbackActive, true);
    assert.equal(resolvedWithStatus.aiStatus?.reason, 'rate_limited');
    assert.ok((resolvedWithStatus.aiStatus?.retryAfterMs ?? 0) >= 7000);

    const fallbackClar = resolvedWithStatus.plan.clarifications.find((c) => c.reason === 'ai_fallback');
    assert.ok(fallbackClar, 'uncertain deterministic fallback must offer grounded clarification');
    assert.ok(
      fallbackClar.choices.every((c) => Boolean(c.resolvedGoal) || c.confirmAction === 'cancel')
    );

    const noticeEn = formatAiUnavailableStatus(resolvedWithStatus.aiStatus, 'en');
    assert.ok(noticeEn && /standard matching/i.test(noticeEn.message));
    assert.ok(noticeEn?.retryLabel && /~\d+s/.test(noticeEn.retryLabel));

    const noticeVi = formatAiUnavailableStatus(resolvedWithStatus.aiStatus, 'vi');
    assert.ok(noticeVi && /khớp chuẩn/i.test(noticeVi.message));

    // Cooldown-active routeUserIntent call also exposes cooldown_active aiStatus cleanly
    const routedCooldown = await routeUserIntent(goal, snap, adapter429, 'en');
    assert.equal(routedCooldown.aiStatus?.fallbackActive, true);
    assert.equal(routedCooldown.aiStatus?.reason, 'cooldown_active');
    assert.ok((routedCooldown.aiStatus?.retryAfterMs ?? 0) > 0);
  } finally {
    await new Promise<void>((r) => backend429.server.close(() => r()));
  }
});

test('Backend Origin Enforcement: default local mode vs strict NUDGE_ALLOWED_ORIGINS pinning', async () => {
  const defaultConfig = loadBackendConfig({
    GROQ_API_KEY: 'gsk_test_mock_only_never_real_0000000002',
    NUDGE_ALLOWED_ORIGINS: '',
  });
  assert.deepEqual(defaultConfig.allowedOrigins, []);

  // Unset/empty NUDGE_ALLOWED_ORIGINS preserves backward-compatible local defaults
  assert.equal(isAllowedOrigin(undefined, defaultConfig), true);
  assert.equal(isAllowedOrigin('', defaultConfig), false);
  assert.equal(isAllowedOrigin('   ', defaultConfig), false);
  assert.equal(isAllowedOrigin('chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', defaultConfig), true);
  assert.equal(isAllowedOrigin('chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', defaultConfig), true);
  assert.equal(isAllowedOrigin('http://127.0.0.1:5173', defaultConfig), true);
  assert.equal(isAllowedOrigin('http://localhost:3000', defaultConfig), true);
  assert.equal(isAllowedOrigin('https://[::1]:8443', defaultConfig), true);
  assert.equal(isAllowedOrigin('https://evil-site.example', defaultConfig), false);
  assert.equal(isAllowedOrigin('chrome-extension://short-id', defaultConfig), false);
  assert.equal(isAllowedOrigin('chrome-extension://zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz', defaultConfig), false);
  assert.equal(isAllowedOrigin('chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/', defaultConfig), false);
  assert.equal(isAllowedOrigin('http://127.0.0.1:5173/extra', defaultConfig), false);
  assert.equal(isAllowedOrigin('http://127.0.0.1:5173?', defaultConfig), false);
  assert.equal(isAllowedOrigin('http://127.0.0.1:5173#frag', defaultConfig), false);

  // Explicit NUDGE_ALLOWED_ORIGINS enforces extension identity and restricts loopback/web origins
  const pinnedExtId = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
  const pinnedLoopback = 'http://127.0.0.1:5173';
  const pinnedConfig = loadBackendConfig({
    GROQ_API_KEY: 'gsk_test_mock_only_never_real_0000000002',
    NUDGE_ALLOWED_ORIGINS: ` ${pinnedExtId.toUpperCase()}/ , ${pinnedLoopback}/ `,
  });

  assert.equal(isAllowedOrigin(undefined, pinnedConfig), true, 'missing Origin from MV3 Service Worker remains allowed');
  assert.equal(isAllowedOrigin('   ', pinnedConfig), false, 'blank Origin header must be rejected');
  assert.equal(isAllowedOrigin(pinnedExtId, pinnedConfig), true, 'pinned extension ID must be allowed');
  assert.equal(
    isAllowedOrigin(`CHROME-EXTENSION://${pinnedExtId.slice('chrome-extension://'.length).toUpperCase()}`, pinnedConfig),
    true,
    'mixed-case pinned extension scheme/ID must normalize and match'
  );
  assert.equal(
    isAllowedOrigin('chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', pinnedConfig),
    false,
    'other extension IDs must be rejected when NUDGE_ALLOWED_ORIGINS is configured'
  );
  assert.equal(isAllowedOrigin(pinnedLoopback, pinnedConfig), true, 'pinned loopback origin must be allowed');
  assert.equal(
    isAllowedOrigin('http://127.0.0.1:9999', pinnedConfig),
    false,
    'unlisted loopback port must be rejected when NUDGE_ALLOWED_ORIGINS is configured'
  );
  assert.equal(
    isAllowedOrigin('http://localhost:5173', pinnedConfig),
    false,
    'unlisted localhost alias must be rejected when NUDGE_ALLOWED_ORIGINS is configured'
  );
  assert.equal(isAllowedOrigin('https://evil-site.example', pinnedConfig), false);

  // Explicit allowlist with no valid entries fails closed for supplied Origin headers
  const invalidOnlyConfig = loadBackendConfig({
    GROQ_API_KEY: 'gsk_test_mock_only_never_real_0000000002',
    NUDGE_ALLOWED_ORIGINS: 'chrome-extension://invalid-id',
  });
  assert.equal(isAllowedOrigin('chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', invalidOnlyConfig), false);
  assert.equal(isAllowedOrigin('http://127.0.0.1:5173', invalidOnlyConfig), false);

  // End-to-end HTTP server verification with explicit NUDGE_ALLOWED_ORIGINS
  const upstreamOk: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        model: 'openai/gpt-oss-20b',
        choices: [
          {
            message: {
              content: JSON.stringify({
                routeHint: 'browser_intent',
                proposedWebSearchQuery: 'standing desk',
                rankedActions: [],
                semantic: null,
              }),
            },
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 30 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  const { server, url } = await startTestBackendServer({
    groqFetch: upstreamOk,
    configOverrides: {
      NUDGE_ALLOWED_ORIGINS: `${pinnedExtId}, ${pinnedLoopback}`,
    },
  });

  try {
    const validEnv = buildSecureBackendRequest({
      rawGoal: 'search for standing desk',
      catalog: redactDomSnapshotForLLM(makeEcommerceSnapshot()),
    });

    // Allowed pinned extension origin -> 200 + reflected ACAO
    const allowedExtRes = await fetch(`${url}/v1/intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: pinnedExtId,
      },
      body: JSON.stringify(validEnv),
    });
    assert.equal(allowedExtRes.status, 200);
    assert.equal(allowedExtRes.headers.get('access-control-allow-origin'), pinnedExtId);
    assert.equal(allowedExtRes.headers.get('vary'), 'Origin');

    // Different well-formed extension ID -> 403 origin_not_allowed, no ACAO
    const otherExtRes = await fetch(`${url}/v1/intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      },
      body: JSON.stringify(validEnv),
    });
    assert.equal(otherExtRes.status, 403);
    assert.equal(otherExtRes.headers.get('access-control-allow-origin'), null);

    // Unlisted loopback origin -> 403 origin_not_allowed
    const unlistedLoopbackRes = await fetch(`${url}/v1/intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:5173',
      },
      body: JSON.stringify(validEnv),
    });
    assert.equal(unlistedLoopbackRes.status, 403);
    assert.equal(unlistedLoopbackRes.headers.get('access-control-allow-origin'), null);

    // Pinned loopback origin -> 200 + reflected ACAO
    const allowedLoopbackRes = await fetch(`${url}/v1/intent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: pinnedLoopback,
      },
      body: JSON.stringify(validEnv),
    });
    assert.equal(allowedLoopbackRes.status, 200);
    assert.equal(allowedLoopbackRes.headers.get('access-control-allow-origin'), pinnedLoopback);

    // Preflight OPTIONS for unlisted extension -> 403; pinned extension -> 204
    const preflightBlocked = await fetch(`${url}/v1/intent`, {
      method: 'OPTIONS',
      headers: { Origin: 'chrome-extension://cccccccccccccccccccccccccccccccc' },
    });
    assert.equal(preflightBlocked.status, 403);

    const preflightAllowed = await fetch(`${url}/v1/intent`, {
      method: 'OPTIONS',
      headers: { Origin: pinnedExtId },
    });
    assert.equal(preflightAllowed.status, 204);
    assert.equal(preflightAllowed.headers.get('access-control-allow-origin'), pinnedExtId);

    // Missing Origin (Service Worker / local harness) remains allowed without ACAO
    const noOriginHealth = await fetch(`${url}/health`);
    assert.equal(noOriginHealth.status, 200);
    assert.equal(noOriginHealth.headers.get('access-control-allow-origin'), null);

    // Explicit blank Origin header is rejected as 403 (raw Node HTTP request avoids fetch header trimming errors)
    const blankOriginStatus = await new Promise<number>((resolveStatus, rejectStatus) => {
      const parsed = new URL(`${url}/health`);
      const req = httpRequest(
        {
          hostname: parsed.hostname,
          port: parsed.port,
          path: parsed.pathname,
          method: 'GET',
          headers: { Origin: '   ' },
        },
        (res) => {
          res.resume();
          resolveStatus(res.statusCode ?? 0);
        }
      );
      req.on('error', rejectStatus);
      req.end();
    });
    assert.equal(blankOriginStatus, 403);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});



