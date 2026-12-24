import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractCoreGoalForRegrounding,
  resolveCuratedOrExplicitSite,
  routeUserIntent,
  validateExplicitHttpUrl,
} from '../src/shared/intentRouter';
import { compileDeterministicIntent } from '../src/shared/intentCompiler';
import { buildIntentWorkspaceEntries, buildRoutingClarificationEntries } from '../src/content/restructurer';
import {
  clearCrossNavIntent,
  loadCrossNavIntent,
  saveCrossNavIntent,
  touchCrossNavIntentReground,
} from '../src/shared/storage';
import { interpretVoiceTranscript } from '../src/shared/voiceParser';
import { VoiceInteractionCoordinator } from '../src/content/voiceCoordinator';
import {
  LlmBudgetGuard,
  SecureBackendLlmAdapter,
  assertNoClientSideSecrets,
  buildSecureBackendRequest,
  resolveIntentWithFallback,
} from '../src/shared/llmAdapter';
import type { DomSnapshot } from '../src/shared/intentTypes';
import type { AdaptiveActionItem, MotionCommand } from '../src/shared/types';
import type { VoiceTranscriptEnvelope } from '../src/shared/voiceTypes';

function makeStaticInfoPageSnapshot(): DomSnapshot {
  return {
    snapshotId: 'snap-static-1',
    tabScopeId: 'tab-static-1',
    url: 'https://info.example.test/about',
    origin: 'https://info.example.test',
    pathname: '/about',
    title: 'Giới thiệu công ty',
    capturedAt: 1000,
    headings: ['Về chúng tôi', 'Liên hệ'],
    actions: [
      {
        nudgeId: 'n-nav-home',
        kind: 'link',
        label: 'Trang chủ',
        rawLabel: 'Trang chủ',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'n-nav-privacy',
        kind: 'link',
        label: 'Chính sách bảo mật',
        rawLabel: 'Chính sách bảo mật',
        category: 'navigation',
        filled: false,
        disabled: false,
        isRisky: false,
      },
    ],
  };
}

function makeShopSnapshotWithSearch(): DomSnapshot {
  return {
    snapshotId: 'snap-shop-1',
    tabScopeId: 'tab-shop-1',
    url: 'https://shop.example.test/',
    origin: 'https://shop.example.test',
    pathname: '/',
    title: 'TechShop',
    capturedAt: 2000,
    headings: ['TechShop'],
    actions: [
      {
        nudgeId: 'n-search-box',
        kind: 'input',
        label: 'Tìm sản phẩm',
        rawLabel: 'Tìm sản phẩm',
        category: 'search',
        fieldRole: 'search',
        filled: false,
        disabled: false,
        isRisky: false,
      },
      {
        nudgeId: 'n-search-btn',
        kind: 'button',
        label: 'Tìm kiếm',
        rawLabel: 'Tìm kiếm',
        category: 'search',
        filled: false,
        disabled: false,
        isRisky: false,
      },
    ],
  };
}

function makeSerpSnapshotForKeyboard(): { snapshot: DomSnapshot; items: AdaptiveActionItem[] } {
  const actions: DomSnapshot['actions'] = [
    {
      nudgeId: 'serp-q-input',
      kind: 'input',
      label: 'Tìm kiếm trên Google',
      rawLabel: 'Tìm kiếm trên Google',
      category: 'search',
      fieldRole: 'search',
      filled: true,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'serp-res-1',
      kind: 'link',
      label: 'Đánh giá bàn phím cơ không dây 2026 - Tinh Tế',
      rawLabel: 'Đánh giá bàn phím cơ không dây 2026 - Tinh Tế',
      category: 'navigation',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'serp-res-2',
      kind: 'link',
      label: 'Top bàn phím cơ giá rẻ đáng mua',
      rawLabel: 'Top bàn phím cơ giá rẻ đáng mua',
      category: 'navigation',
      filled: false,
      disabled: false,
      isRisky: false,
    },
    {
      nudgeId: 'serp-chrome-login',
      kind: 'link',
      label: 'Sign in',
      rawLabel: 'Sign in',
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
    usageCount: 0,
  }));
  return {
    snapshot: {
      snapshotId: 'snap-serp-99',
      tabScopeId: 'tab-serp-99',
      url: 'https://www.google.com/search?q=b%C3%A0n+ph%C3%ADm+c%C6%A1',
      origin: 'https://www.google.com',
      pathname: '/search',
      title: 'bàn phím cơ - Tìm trên Google',
      capturedAt: 5000,
      headings: ['Kết quả tìm kiếm'],
      actions,
    },
    items,
  };
}

test('Router: separates explicit web_search and page_search and proposes web_search when page cannot satisfy', async () => {
  const shopSnap = makeShopSnapshotWithSearch();
  const staticSnap = makeStaticInfoPageSnapshot();

  // 1. Explicit web search stays browser_intent even on a page that has its own search bar
  const explicitWeb = await routeUserIntent('tìm trên mạng bàn phím cơ', shopSnap);
  assert.equal(explicitWeb.routeKind, 'browser_intent');
  assert.equal(explicitWeb.explicitScope, 'web_search');
  assert.equal(explicitWeb.browserAction?.kind, 'web_search');
  assert.equal(explicitWeb.browserAction?.requiresConfirmation, false);
  assert.match(explicitWeb.browserAction?.targetUrl || '', /^https:\/\/www\.google\.com\/search\?q=/);
  assert.equal(explicitWeb.browserAction?.preservedGoal, 'bàn phím cơ');

  // 2. Explicit page search works on page with search bar
  const explicitPageOk = await routeUserIntent('search this page for tai nghe', shopSnap);
  assert.equal(explicitPageOk.routeKind, 'page_intent');
  assert.equal(explicitPageOk.explicitScope, 'page_search');
  assert.ok(explicitPageOk.pagePlan && explicitPageOk.pagePlan.steps.length > 0);

  // 3. Explicit page search on a page WITHOUT search controls refuses to force unrelated DOM action
  const explicitPageUnsupported = await routeUserIntent('tìm trên trang bàn phím cơ', staticSnap);
  assert.equal(explicitPageUnsupported.routeKind, 'ambiguous_or_unsupported');
  assert.equal(explicitPageUnsupported.pagePlan, undefined);
  assert.equal(explicitPageUnsupported.proposedBrowserFallback?.kind, 'web_search');
  assert.ok(explicitPageUnsupported.clarifications[0]?.choices.some((c) => c.browserAction?.kind === 'web_search'));

  // 4. Unscoped goal that current site cannot satisfy proposes web_search with confirmation rather than forcing DOM click
  const proposedWeb = await routeUserIntent('tìm vé máy bay đi Đà Nẵng', staticSnap);
  assert.equal(proposedWeb.routeKind, 'browser_intent');
  assert.equal(proposedWeb.browserAction?.kind, 'web_search');
  assert.equal(proposedWeb.browserAction?.isProposalOnly, true);
  assert.equal(proposedWeb.browserAction?.requiresConfirmation, true);
  const routingEntries = buildRoutingClarificationEntries(proposedWeb);
  assert.ok(routingEntries.some((e) => e.clarificationChoice?.browserAction?.kind === 'web_search'));
});

test('Router: never invents URLs for unknown sites and requires confirmation on close_tab', async () => {
  const shopSnap = makeShopSnapshotWithSearch();

  // Curated & explicit URLs resolve cleanly; javascript: rejected
  assert.equal(resolveCuratedOrExplicitSite('youtube')?.url, 'https://www.youtube.com/');
  assert.equal(
    resolveCuratedOrExplicitSite('https://developer.mozilla.org/en-US/')?.url,
    'https://developer.mozilla.org/en-US/'
  );
  assert.equal(validateExplicitHttpUrl('javascript:alert(1)'), null);

  // Unknown site name NEVER synthesizes https://sieuthiaaa.com
  const unknownSite = await routeUserIntent('mở trang sieuthiaaa', shopSnap);
  assert.equal(unknownSite.routeKind, 'ambiguous_or_unsupported');
  assert.equal(unknownSite.browserAction, undefined);
  assert.equal(unknownSite.proposedBrowserFallback?.kind, 'web_search');
  assert.ok(
    !JSON.stringify(unknownSite).includes('sieuthiaaa.com'),
    'Must NEVER fabricate a .com domain for an unknown website'
  );

  // Consequential close_tab requires confirmation; safe new_tab does not
  const closeTab = await routeUserIntent('close tab', shopSnap);
  assert.equal(closeTab.routeKind, 'browser_intent');
  assert.equal(closeTab.browserAction?.tabOperation, 'close_tab');
  assert.equal(closeTab.browserAction?.requiresConfirmation, true);

  const newTab = await routeUserIntent('mở tab mới', shopSnap);
  assert.equal(newTab.routeKind, 'browser_intent');
  assert.equal(newTab.browserAction?.tabOperation, 'new_tab');
  assert.equal(newTab.browserAction?.requiresConfirmation, false);
});

test('Cross-navigation intent state persists per tab with TTL and re-grounds cleanly on SERP', async () => {
  const previousChrome = (globalThis as { chrome?: unknown }).chrome;
  const store: Record<string, unknown> = {};
  (globalThis as { chrome?: unknown }).chrome = {
    storage: {
      local: {
        get: async (key: string) => ({ [key]: store[key] }),
        set: async (values: Record<string, unknown>) => Object.assign(store, values),
      },
    },
  };

  try {
    const saved = await saveCrossNavIntent(
      {
        id: 'cnav-1',
        preservedGoal: 'tìm trên mạng bàn phím cơ',
        rawGoal: 'tìm trên mạng bàn phím cơ',
        routeKind: 'browser_intent',
        browserActionKind: 'web_search',
        tabId: 42,
        targetUrl: 'https://www.google.com/search?q=b%C3%A0n+ph%C3%ADm+c%C6%A1',
        status: 'pending_navigation',
      },
      10_000,
      60_000
    );
    assert.equal(saved.regroundedCount, 0);

    const loaded = await loadCrossNavIntent(42, 20_000);
    assert.ok(loaded);
    assert.equal(loaded.preservedGoal, 'tìm trên mạng bàn phím cơ');

    const touched = await touchCrossNavIntentReground(42, 25_000);
    assert.equal(touched?.status, 'active_on_target');
    assert.equal(touched?.regroundedCount, 1);

    // Core goal strips web-search wrapper and re-grounds on destination SERP snapshot
    const coreGoal = extractCoreGoalForRegrounding(touched!.preservedGoal);
    assert.equal(coreGoal, 'bàn phím cơ');

    const { snapshot: serpSnap, items: serpItems } = makeSerpSnapshotForKeyboard();
    const serpPlan = compileDeterministicIntent(coreGoal, serpSnap);
    assert.equal(serpPlan.snapshotId, 'snap-serp-99');
    assert.ok(serpPlan.resultPreviewIds.includes('serp-res-1'));
    assert.ok(serpPlan.resultPreviewIds.includes('serp-res-2'));
    assert.equal(serpPlan.resultPreviewIds.includes('serp-chrome-login'), false);

    const wsEntries = buildIntentWorkspaceEntries(serpPlan, serpSnap, serpItems);
    assert.ok(wsEntries.some((e) => e.kind === 'preview_action' && e.targetNudgeId === 'serp-res-1'));

    // Expired intent is automatically purged
    const expired = await loadCrossNavIntent(42, 999_999);
    assert.equal(expired, null);

    await clearCrossNavIntent(42);
  } finally {
    if (previousChrome === undefined) delete (globalThis as { chrome?: unknown }).chrome;
    else (globalThis as { chrome?: unknown }).chrome = previousChrome;
  }
});

test('Speech-to-Intent: fuzzy match preserves raw transcript, supports repair, and NEVER authorizes consequential actions', async () => {
  // 1. Fuzzy match on safe command preserves rawTranscript separately and requires confirmation
  const fuzzyNext = interpretVoiceTranscript('xuongg', 'command', 'vi-VN');
  assert.equal(fuzzyNext.rawTranscript, 'xuongg');
  assert.equal(fuzzyNext.fuzzyMatched, true);
  assert.equal(fuzzyNext.matchType, 'fuzzy_alias');
  assert.equal(fuzzyNext.requiresConfirmation, true);
  assert.equal(fuzzyNext.action?.type, 'motion');

  // 2. Fuzzy match near consequential command ("confrm" / "xac nhann" / "clse tab") MUST NEVER authorize
  const fuzzyConfirm = interpretVoiceTranscript('confrm', 'command', 'en-US');
  assert.equal(fuzzyConfirm.blockedFuzzyConsequential, true);
  assert.equal(fuzzyConfirm.action, null);

  const fuzzyCloseTab = interpretVoiceTranscript('clse tab', 'command', 'en-US');
  assert.equal(fuzzyCloseTab.blockedFuzzyConsequential, true);
  assert.equal(fuzzyCloseTab.action, null);

  // 3. Literal dictation NEVER rewrites fuzzy command-like words
  const literalDict = interpretVoiceTranscript('xuongg confrm', 'dictation', 'vi-VN');
  assert.equal(literalDict.matchType, 'literal_dictation');
  assert.equal(literalDict.fuzzyMatched, false);
  assert.equal(literalDict.rawTranscript, 'xuongg confrm');

  // 4. Coordinator: fuzzy command requires hands-free confirm; confirm executes, cancel clears, repeat repeats
  const calls = {
    motions: [] as MotionCommand[],
    riskConfirmed: 0,
    cancelled: 0,
    corrected: 0,
    dictated: [] as string[],
    interpretations: [] as Array<{ raw: string; interp: string }>,
  };
  const coordinator = new VoiceInteractionCoordinator({
    onSetIntentGoal: async () => {},
    onMotionCommand: (c) => calls.motions.push(c),
    onOpenIntentPicker: () => {},
    onClearIntent: () => {},
    onConfirmRisky: async () => {
      calls.riskConfirmed++;
    },
    onCancelPendingVoice: () => {
      calls.cancelled++;
    },
    onCorrectLastVoice: () => {
      calls.corrected++;
    },
    onInterpretationUpdated: (info) =>
      calls.interpretations.push({ raw: info.rawTranscript, interp: info.interpretedLabel }),
    onStopListening: () => {},
    onSwitchVoiceMode: () => {},
    onDictateText: async (t) => {
      calls.dictated.push(t);
      return true;
    },
    onNotify: () => {},
  });

  const baseCtx = {
    enabled: true,
    sleeping: false,
    tabScopeId: 'tab-1',
    currentUrl: 'https://shop.example.test/',
    activeSessionId: 'sess-1',
    activeVoiceMode: 'command' as const,
    viewMode: 'home',
    focusIndex: 0,
    confirmGateOpenedAt: 0,
    hasSelectedDictationTarget: true,
    selectedDictationTargetConnected: true,
    selectedDictationTargetSensitive: false,
    selectedDictationTargetReadOnly: false,
    currentSnapshotId: 'snap-1',
  };
  const makeEnv = (overrides: Partial<VoiceTranscriptEnvelope>): VoiceTranscriptEnvelope => ({
    utteranceId: `u-${Math.random().toString(36).slice(2)}`,
    transcript: '',
    confidence: 0.9,
    isFinal: true,
    language: 'vi-VN',
    mode: 'command',
    sessionId: 'sess-1',
    targetTabScopeId: 'tab-1',
    targetUrl: 'https://shop.example.test/',
    capturedAt: 10_000,
    ...overrides,
  });

  // Fuzzy "xuongg" holds for confirmation instead of firing immediately
  const fuzzyOut = await coordinator.processEnvelope(makeEnv({ transcript: 'xuongg' }), baseCtx, 10_100);
  assert.equal(fuzzyOut.accepted, false);
  assert.equal(fuzzyOut.reason, 'fuzzy_confirmation_required');
  assert.equal(fuzzyOut.rawTranscript, 'xuongg');
  assert.equal(calls.motions.length, 0);

  // Hands-free "xác nhận" executes the pending safe motion
  const confirmFuzzyOut = await coordinator.processEnvelope(
    makeEnv({ transcript: 'xác nhận', capturedAt: 11_000 }),
    baseCtx,
    11_100
  );
  assert.equal(confirmFuzzyOut.accepted, true);
  assert.deepEqual(calls.motions, ['NEXT']);

  // Hands-free "lặp lại" repeats last safe motion
  const repeatOut = await coordinator.processEnvelope(
    makeEnv({ transcript: 'lặp lại', capturedAt: 13_500 }),
    baseCtx,
    13_600
  );
  assert.equal(repeatOut.accepted, true);
  assert.deepEqual(calls.motions, ['NEXT', 'NEXT']);

  // Fuzzy "confrm" on open confirm_risk gate MUST be blocked (never authorizes risky gate)
  const blockedFuzzyRisk = await coordinator.processEnvelope(
    makeEnv({ transcript: 'confrm', language: 'en-US', capturedAt: 16_000 }),
    { ...baseCtx, viewMode: 'confirm_risk', confirmGateOpenedAt: 15_000 },
    16_100
  );
  assert.equal(blockedFuzzyRisk.accepted, false);
  assert.equal(blockedFuzzyRisk.reason, 'fuzzy_consequential_blocked');
  assert.equal(calls.riskConfirmed, 0);

  // Dictation preserves raw literal words
  const dictOut = await coordinator.processEnvelope(
    makeEnv({ mode: 'dictation', transcript: 'xuongg confrm', capturedAt: 18_500 }),
    { ...baseCtx, activeVoiceMode: 'dictation' },
    18_600
  );
  assert.equal(dictOut.accepted, true);
  assert.deepEqual(calls.dictated, ['xuongg confrm']);
});

test('Secure LLM Backend Contract: live calls disabled by default, no client secrets, and deterministic fallback', async () => {
  let transportCalled = 0;
  const adapter = new SecureBackendLlmAdapter(
    {
      backendProxyUrl: 'https://api.nudge.example.test/v1/intent',
      // liveCallsEnabled intentionally omitted -> defaults to false!
    },
    async () => {
      transportCalled++;
      return {
        schemaVersion: '1.0',
        routeHint: 'page_intent',
        rankedActions: [],
        proposedPlan: null,
      };
    }
  );

  assert.equal(adapter.getDiagnosticState().liveCallsEnabled, false);
  const snap = makeShopSnapshotWithSearch();
  const plan = await resolveIntentWithFallback('tìm sản phẩm đặc biệt hiếm', snap, adapter);
  assert.equal(transportCalled, 0, 'Must make ZERO live LLM calls when liveCallsEnabled is false');
  assert.equal(plan.source, 'deterministic');

  const ranked = await adapter.rankActions({
    rawGoal: 'tìm sản phẩm',
    catalog: buildSecureBackendRequest({
      rawGoal: 'tìm sản phẩm',
      catalog: {
        snapshotId: snap.snapshotId,
        origin: snap.origin,
        pathname: snap.pathname,
        title: snap.title,
        headings: snap.headings,
        actions: snap.actions.map((a) => ({
          nudgeId: a.nudgeId,
          kind: a.kind,
          label: a.label,
          category: a.category,
          fieldRole: a.fieldRole,
          filled: a.filled,
          isRisky: a.isRisky,
        })),
      },
    }).catalog,
  });
  assert.equal(transportCalled, 0);
  assert.ok(ranked.length > 0 && ranked[0].nudgeId === 'n-search-box');

  // Client-side secret detection & budget guard
  assert.equal(assertNoClientSideSecrets('https://api.nudge.example.test/v1/intent'), true);
  assert.equal(assertNoClientSideSecrets('sk-proj-1234567890abcdef'), false);

  const unconsentedGuard = new LlmBudgetGuard({
    liveCallsEnabled: true,
    privacyMode: 'redacted_catalog_only',
    maxCatalogActions: 40,
    maxOutputTokens: 450,
    requestTimeoutMs: 4500,
    minIntervalMs: 1000,
    dailyRequestCap: 2,
  });
  assert.equal(unconsentedGuard.canRequest(10_000).ok, false);

  const guard = new LlmBudgetGuard({
    liveCallsEnabled: true,
    userConsentGranted: true,
    privacyMode: 'redacted_catalog_only',
    maxCatalogActions: 40,
    maxOutputTokens: 450,
    requestTimeoutMs: 4500,
    minIntervalMs: 1000,
    dailyRequestCap: 2,
  });
  assert.equal(guard.canRequest(10_000).ok, true);
  guard.recordRequest(10_000);
  assert.equal(guard.canRequest(10_200).ok, false); // cooldown
  assert.equal(guard.canRequest(12_000).ok, true);
  guard.recordRequest(12_000);
  assert.equal(guard.canRequest(20_000).ok, false); // daily cap reached
});
