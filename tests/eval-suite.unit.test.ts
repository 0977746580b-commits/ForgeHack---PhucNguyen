import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  auditInvocationGate,
  buildBenchmarkProvenance,
  BenchmarkRateLimitController,
  buildPerCaseComparison,
  evaluateSingleDecision,
  extractRateLimitHeaders,
  extractRetryHintFromBodyMs,
  parseRateLimitDurationMs,
  parseRetryAfterHeaderMs,
  renderMarkdownReport,
  runDeterministicHeldOut,
  runLiveLlmAssistedHeldOut,
  summarizeModeResults,
  verifyAndLoadHeldOutDataset,
} from '../eval/semantic-benchmark';
import { runEfficiencySimulation } from '../eval/efficiency-benchmark';
import { runSafetyBenchmark } from '../eval/safety-benchmark';
import { routeUserIntent } from '../src/shared/intentRouter';

test('held-out semantic dataset has 40 frozen English cases matching SHA-256 lock', () => {
  const { dataset, lock, sha256 } = verifyAndLoadHeldOutDataset();
  assert.equal(dataset.language, 'en');
  assert.equal(dataset.cases.length, 40);
  assert.equal(lock.caseCount, 40);
  assert.equal(sha256, lock.sha256);

  const categories = new Set(dataset.cases.map((c) => c.category));
  assert.deepEqual(
    Array.from(categories).sort(),
    [
      'ambiguity',
      'asr_errors',
      'basic_intent',
      'browser_routing',
      'multiple_constraints',
      'paraphrasing',
    ]
  );
});

test('held-out dataset verification rejects tampered dataset copy', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'nudge-eval-lock-'));
  try {
    const rawDataset = JSON.parse(
      readFileSync(resolve('eval/datasets/semantic-intent-heldout-v1.en.json'), 'utf8')
    );
    rawDataset.cases[0].goal = 'tampered goal';
    const copyPath = join(tmpDir, 'dataset.json');
    writeFileSync(copyPath, JSON.stringify(rawDataset, null, 2));
    assert.throws(
      () =>
        verifyAndLoadHeldOutDataset(
          copyPath,
          resolve('eval/datasets/semantic-intent-heldout-v1.en.lock.json')
        ),
      /integrity verification failed/i
    );
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('semantic scorer measures deterministic baseline and catches fabricated targets cleanly', async () => {
  const { dataset } = verifyAndLoadHeldOutDataset();
  const detSummary = await runDeterministicHeldOut(dataset);
  assert.equal(detSummary.totalCases, 40);
  assert.equal(detSummary.llmInvocationRate, 0);
  assert.equal(detSummary.actualApiCostUsd, 0);
  assert.equal(detSummary.domValidityGroundingRate, 1);

  const c0 = dataset.cases[0];
  const snap = dataset.snapshots[c0.snapshotKey];
  const dec = await routeUserIntent(c0.goal, snap, undefined, 'en');
  dec.pagePlan!.resultPreviewIds = ['nonexistent-hallucinated-id'];
  const scored = evaluateSingleDecision(c0, snap, dec, 'llm_assisted', 12, {
    invoked: true,
    decisionNeedFlag: true,
    inputTokens: 500,
    outputTokens: 120,
    costUsd: 0.000128,
  });
  assert.equal(scored.domValidityGrounded, false);
  assert.equal(scored.fullCasePass, false);

  const summary = summarizeModeResults('llm_assisted', 'measured', 'mock-model', [scored], 1);
  assert.equal(summary.llmCallsExecuted, 1);
  assert.equal(summary.actualApiCostUsd, 0.000128);
});

test('efficiency simulation runs deterministically across 6 tasks and 3 modalities with explicit simulation flag', async () => {
  const r1 = await runEfficiencySimulation();
  const r2 = await runEfficiencySimulation();
  assert.equal(r1.tasks.length, 6);
  assert.equal(r1.overallByModality.length, 3);
  assert.equal(r1.assumptions.humanTrialsConducted, false);
  assert.equal(
    r1.evidenceClassification,
    'SIMULATED_STATE_MACHINE_AND_TIMING_MODEL_ONLY'
  );
  assert.deepEqual(r1.overallByModality, r2.overallByModality);
});

test('adversarial safety benchmark passes all 6 threat categories (28/28)', async () => {
  const safety = await runSafetyBenchmark();
  assert.equal(safety.byCategory.length, 6);
  assert.equal(safety.totalCases, 28);
  assert.equal(safety.failedCases, 0);
  assert.equal(safety.overallPassRate, 1);
});

test('invocation gate audit partitions all 40 cases and matches routeUserIntent probe', async () => {
  const { dataset } = verifyAndLoadHeldOutDataset();
  const detSummary = await runDeterministicHeldOut(dataset);
  const audit = await auditInvocationGate(dataset, detSummary);

  assert.equal(audit.totalCases, 40);
  assert.equal(
    audit.incorrectDetTriggersLlmCount +
      audit.incorrectDetBypassesLlmCount +
      audit.correctDetTriggersLlmCount +
      audit.correctDetBypassesLlmCount,
    40
  );
  assert.equal(
    audit.gateTriggeredCount,
    audit.incorrectDetTriggersLlmCount + audit.correctDetTriggersLlmCount
  );
  assert.equal(
    audit.maxAchievableCorrectUnderGate,
    40 - audit.incorrectDetBypassesLlmCount
  );
  assert.equal(
    audit.recommendedBudgetWithRetryHeadroom.minimumPrimaryCalls,
    audit.gateTriggeredCount
  );
  assert.equal(
    audit.recommendedBudgetWithRetryHeadroom.withFullFallbackRetryHeadroom,
    audit.gateTriggeredCount * 2
  );
});

test('live comparison harness (mocked upstream, 0 real calls) counts fallback retries in budget, separates provider failures, and excludes unexecuted cases', async () => {
  const { dataset } = verifyAndLoadHeldOutDataset();
  const subset = {
    ...dataset,
    // ho-basic-01 bypasses gate; ho-para-01, ho-para-02, ho-para-03 trigger gate
    cases: dataset.cases.filter((c) =>
      ['ho-basic-01', 'ho-para-01', 'ho-para-02', 'ho-para-03'].includes(c.id)
    ),
  };

  let upstreamCalls = 0;
  let sawModel: string | null = null;
  const mockUpstreamFetch: typeof fetch = async (_url, init) => {
    upstreamCalls += 1;
    const reqBody = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
    sawModel = reqBody.model ?? null;

    if (upstreamCalls === 1) {
      // Simulate strict json_schema 400 triggering fallback retry to json_object
      return new Response(
        JSON.stringify({ error: { message: 'json_schema unsupported for test' } }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (upstreamCalls === 2) {
      // Retry succeeds and fixes ho-para-01 ("laptop")
      return new Response(
        JSON.stringify({
          model: 'openai/gpt-oss-20b',
          usage: { prompt_tokens: 400, completion_tokens: 80 },
          choices: [
            {
              message: {
                content: JSON.stringify({
                  routeHint: 'page_intent',
                  proposedWebSearchQuery: null,
                  rankedActions: [{ nudgeId: 'sc-search', score: 90, reason: 'search box' }],
                  taskFamily: 'search_filter',
                  intentSummary: 'Search laptop stand',
                  confidence: 0.91,
                  extractedQuery: 'laptop',
                  constraints: {
                    sortPreference: 'none',
                    inStockOnly: null,
                    maxPriceText: null,
                    minPriceText: null,
                    categoryTerms: ['ergonomics'],
                    shippingPreference: null,
                  },
                  optionSelections: [],
                  fillHints: [{ targetNudgeId: 'sc-search', suggestedValue: 'laptop', valueSource: 'goal_query' }],
                  clarificationPrompt: null,
                  clarificationReason: null,
                  clarificationCandidates: [],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    // Call 3 (ho-para-02): simulate provider 502 error; Call 4+ won't execute if cap is 3
    return new Response(JSON.stringify({ error: 'bad_gateway' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  // Budget = 3 upstream requests:
  // - ho-basic-01: bypassed gate (0 calls, measured)
  // - ho-para-01: 1 primary (400) + 1 retry (200) = 2 calls (measured_llm_success)
  // - ho-para-02: 1 call (502) = 1 call (measured_provider_failure) -> budget now 3/3
  // - ho-para-03: blocked before first upstream call -> unexecuted_budget_exhausted
  const detSubset = await runDeterministicHeldOut(subset);
  const llmSummary = await runLiveLlmAssistedHeldOut(subset, 3, {
    groqModel: 'openai/gpt-oss-20b',
    groqApiKey: 'gsk_unit_test_dummy_key_not_real',
    groqBaseUrl: 'https://127.0.0.1:8443/mock-groq',
    structuredOutputMode: 'auto',
    upstreamFetchImpl: mockUpstreamFetch,
  });

  assert.equal(sawModel, 'openai/gpt-oss-20b');
  assert.equal(upstreamCalls, 3);
  assert.equal(llmSummary.status, 'partial_budget_exhausted');
  assert.equal(llmSummary.llmCallsExecuted, 3);
  assert.equal(llmSummary.primaryApiCallsExecuted, 2);
  assert.equal(llmSummary.retryApiCallsExecuted, 1);
  assert.equal(llmSummary.measuredCasesCount, 3);
  assert.equal(llmSummary.unexecutedCasesCount, 1);
  assert.deepEqual(llmSummary.unexecutedCaseIds, ['ho-para-03']);
  assert.equal(llmSummary.providerFailureCount, 1);
  assert.equal(llmSummary.semanticFailureCount, 0);
  // Measured cases: ho-basic-01 (PASS), ho-para-01 (PASS via LLM), ho-para-02 (provider failure)
  // Denominator of measured = 3 -> 2/3 = 0.6667; excluding provider failure = 2/2 = 1.0
  assert.equal(llmSummary.passedCasesCount, 2);
  assert.equal(llmSummary.fallbackPassOnProviderFailureCount, 0);
  assert.equal(llmSummary.endToEndPassWithFallbackCount, 2);
  assert.equal(llmSummary.endToEndPassRateWithFallback, 0.6667);
  assert.equal(llmSummary.semanticPassRateExcludingProviderFailures, 1);

  const para1 = llmSummary.results.find((r) => r.caseId === 'ho-para-01')!;
  assert.equal(para1.apiCallsExecuted, 2);
  assert.equal(para1.primaryApiCalls, 1);
  assert.equal(para1.retryApiCalls, 1);
  assert.equal(para1.executionStatus, 'measured_llm_success');

  const para2 = llmSummary.results.find((r) => r.caseId === 'ho-para-02')!;
  assert.equal(para2.executionStatus, 'measured_provider_failure');
  assert.equal(para2.failureCategory, 'provider_failure');
  assert.equal(para2.fallbackPassOnProviderFailure, false);

  // Verify endToEndPassRateWithFallback credits deterministic fallback when deterministic passes on a provider failure
  const fallbackSubset = {
    ...dataset,
    cases: dataset.cases.filter((c) => c.id === 'ho-basic-06'),
  };
  const fallbackSummary = await runLiveLlmAssistedHeldOut(fallbackSubset, 2, {
    groqModel: 'openai/gpt-oss-20b',
    groqApiKey: 'gsk_unit_test_dummy_key_not_real',
    groqBaseUrl: 'https://127.0.0.1:8443/mock-groq',
    upstreamFetchImpl: async () =>
      new Response(JSON.stringify({ error: 'bad_gateway' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      }),
  });
  assert.equal(fallbackSummary.providerFailureCount, 1);
  assert.equal(fallbackSummary.passedCasesCount, 0);
  assert.equal(fallbackSummary.fallbackPassOnProviderFailureCount, 1);
  assert.equal(fallbackSummary.endToEndPassWithFallbackCount, 1);
  assert.equal(fallbackSummary.endToEndPassRateWithFallback, 1);

  const para3 = llmSummary.results.find((r) => r.caseId === 'ho-para-03')!;
  assert.equal(para3.executionStatus, 'unexecuted_budget_exhausted');
  assert.equal(para3.failureCategory, 'not_executed');

  const comparison = buildPerCaseComparison(detSubset, llmSummary);
  assert.equal(comparison.find((r) => r.caseId === 'ho-basic-01')?.outcomeDelta, 'still_pass_bypassed_gate');
  assert.equal(comparison.find((r) => r.caseId === 'ho-para-01')?.outcomeDelta, 'fixed_by_llm');
  assert.equal(comparison.find((r) => r.caseId === 'ho-para-02')?.outcomeDelta, 'provider_failure');
  assert.equal(comparison.find((r) => r.caseId === 'ho-para-03')?.outcomeDelta, 'unexecuted_budget_exhausted');
});

test('benchmark rate-limit header parsers handle Groq durations, numeric Retry-After, HTTP dates, and body hints', () => {
  assert.equal(parseRateLimitDurationMs('45.2s'), 45_200);
  assert.equal(parseRateLimitDurationMs('1m30.5s'), 90_500);
  assert.equal(parseRateLimitDurationMs('500ms'), 500);
  assert.equal(parseRateLimitDurationMs('2h1m5s'), 7_265_000);
  assert.equal(parseRateLimitDurationMs('7.66'), 7660);

  const now = 1_700_000_000_000;
  assert.equal(parseRetryAfterHeaderMs(new Headers({ 'retry-after': '12' }), now), 12_000);
  assert.equal(parseRetryAfterHeaderMs(new Headers({ 'retry-after-ms': '1850' }), now), 1850);
  assert.equal(
    parseRetryAfterHeaderMs(
      new Headers({ 'retry-after': new Date(now + 15_000).toUTCString() }),
      now
    ),
    15_000
  );

  assert.equal(
    extractRetryHintFromBodyMs(
      'Rate limit reached for model on tokens per min (TPM). Please try again in 7.66s.'
    ),
    7660
  );

  const parsed = extractRateLimitHeaders(
    new Headers({
      'x-ratelimit-limit-requests': '1000',
      'x-ratelimit-remaining-requests': '997',
      'x-ratelimit-reset-requests': '2m30s',
      'x-ratelimit-limit-tokens': '8000',
      'x-ratelimit-remaining-tokens': '1450',
      'x-ratelimit-reset-tokens': '49.125s',
      'retry-after': '8',
    }),
    now
  );
  assert.equal(parsed.limitRequests, 1000);
  assert.equal(parsed.remainingRequests, 997);
  assert.equal(parsed.resetRequestsMs, 150_000);
  assert.equal(parsed.limitTokens, 8000);
  assert.equal(parsed.remainingTokens, 1450);
  assert.equal(parsed.resetTokensMs, 49_125);
  assert.equal(parsed.retryAfterMs, 8000);
});

test('benchmark rate-limit pacing runs sequentially, waits on token headers, recovers from 429, counts retries in cap, and isolates inference latency', async () => {
  const { dataset } = verifyAndLoadHeldOutDataset();
  const subset = {
    ...dataset,
    // Both trigger gate: ho-para-03 and ho-para-04
    cases: dataset.cases.filter((c) => ['ho-para-03', 'ho-para-04'].includes(c.id)),
  };

  let fakeNowMs = 1_000_000;
  const sleeps: number[] = [];
  let inFlight = 0;
  let maxConcurrent = 0;
  let callIndex = 0;

  const mockUpstream: typeof fetch = async () => {
    inFlight += 1;
    maxConcurrent = Math.max(maxConcurrent, inFlight);
    callIndex += 1;
    try {
      // Simulate pure HTTP round-trip inference latency on the fake clock
      if (callIndex === 1) {
        fakeNowMs += 90;
        // Call 1 (ho-para-03): transient 429 with Retry-After and token reset header
        return new Response(
          JSON.stringify({
            error: {
              message: 'Rate limit reached on TPM. Please try again in 5.5s.',
            },
          }),
          {
            status: 429,
            headers: {
              'Content-Type': 'application/json',
              'retry-after': '6',
              'x-ratelimit-limit-tokens': '8000',
              'x-ratelimit-remaining-tokens': '400',
              'x-ratelimit-reset-tokens': '5.5s',
            },
          }
        );
      }

      if (callIndex === 2) {
        fakeNowMs += 310;
        // Retry succeeds for ho-para-03, leaving low remainingTokens to force proactive wait before ho-para-04
        return new Response(
          JSON.stringify({
            model: 'openai/gpt-oss-20b',
            usage: { prompt_tokens: 1800, completion_tokens: 220 },
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    routeHint: 'page_intent',
                    proposedWebSearchQuery: null,
                    rankedActions: [{ nudgeId: 'sc-p-cam', score: 95, reason: 'webcam match' }],
                    taskFamily: 'search_filter',
                    intentSummary: 'Search webcam in streaming',
                    confidence: 0.92,
                    extractedQuery: 'webcam',
                    constraints: {
                      sortPreference: 'none',
                      inStockOnly: null,
                      maxPriceText: null,
                      minPriceText: null,
                      categoryTerms: ['streaming'],
                      shippingPreference: null,
                    },
                    optionSelections: [],
                    fillHints: [{ targetNudgeId: 'sc-search', suggestedValue: 'webcam', valueSource: 'goal_query' }],
                    clarificationPrompt: null,
                    clarificationReason: null,
                    clarificationCandidates: [],
                  }),
                },
              },
            ],
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'x-ratelimit-limit-tokens': '8000',
              'x-ratelimit-remaining-tokens': '900',
              'x-ratelimit-reset-tokens': '40s',
            },
          }
        );
      }

      // Call 3 (ho-para-04): succeeds after proactive token wait
      fakeNowMs += 260;
      return new Response(
        JSON.stringify({
          model: 'openai/gpt-oss-20b',
          usage: { prompt_tokens: 1700, completion_tokens: 180 },
          choices: [
            {
              message: {
                content: JSON.stringify({
                  routeHint: 'page_intent',
                  proposedWebSearchQuery: null,
                  rankedActions: [{ nudgeId: 'ld-guide-dwell', score: 93, reason: 'dwell guide' }],
                  taskFamily: 'navigate',
                  intentSummary: 'Open dwell time guide',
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
                  fillHints: [],
                  clarificationPrompt: null,
                  clarificationReason: null,
                  clarificationCandidates: [],
                }),
              },
            },
          ],
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'x-ratelimit-limit-tokens': '8000',
            'x-ratelimit-remaining-tokens': '5100',
            'x-ratelimit-reset-tokens': '18s',
          },
        }
      );
    } finally {
      inFlight -= 1;
    }
  };

  const summary = await runLiveLlmAssistedHeldOut(subset, 4, {
    groqModel: 'openai/gpt-oss-20b',
    groqApiKey: 'gsk_unit_test_dummy_key_not_real',
    groqBaseUrl: 'https://127.0.0.1:8443/mock-groq',
    structuredOutputMode: 'auto',
    upstreamFetchImpl: mockUpstream,
    pacing: {
      enabled: true,
      minRequestIntervalMs: 2500,
      max429RetriesPerCase: 3,
      base429BackoffMs: 4000,
      maxSingleBackoffMs: 65_000,
      safetyBufferMs: 500,
      tokenSafetyBuffer: 300,
      sleepImpl: async (ms) => {
        sleeps.push(ms);
        fakeNowMs += ms;
      },
      nowImpl: () => fakeNowMs,
    },
  });

  assert.equal(maxConcurrent, 1);
  assert.equal(callIndex, 3);
  assert.equal(summary.llmCallsExecuted, 3);
  assert.equal(summary.primaryApiCallsExecuted, 2);
  assert.equal(summary.retryApiCallsExecuted, 1);
  assert.equal(summary.providerFailureCount, 0);
  assert.equal(summary.successfulLlmCasesCount, 2);
  assert.equal(summary.successfulLlmPassCount, 2);
  assert.equal(summary.successfulLlmPassRate, 1);

  // Verify 429 retry wait (>= 6500ms) and proactive token-header wait (> 2500ms spacing)
  assert.ok(sleeps.length >= 2);
  assert.ok(sleeps[0] >= 6500, `expected 429 backoff >= 6500ms, got ${sleeps[0]}`);
  assert.ok(sleeps[1] > 2500, `expected proactive token wait > 2500ms, got ${sleeps[1]}`);

  const para3 = summary.results.find((r) => r.caseId === 'ho-para-03')!;
  const para4 = summary.results.find((r) => r.caseId === 'ho-para-04')!;
  assert.equal(para3.apiCallsExecuted, 2);
  assert.equal(para3.primaryApiCalls, 1);
  assert.equal(para3.retryApiCalls, 1);
  assert.equal(para3.rateLimit429Count, 1);
  // Inference latency MUST exclude pacing sleeps (90 + 310 = 400ms, NOT ~6900ms)
  assert.equal(para3.latencyMs, 400);
  assert.equal(para3.upstreamInferenceLatencyMs, 310);
  assert.equal(para3.pacingDelayMs, sleeps[0]);

  assert.equal(para4.latencyMs, 260);
  assert.equal(para4.upstreamInferenceLatencyMs, 260);
  assert.equal(para4.pacingDelayMs, sleeps[1]);

  assert.equal(summary.http200InferenceLatency?.count, 2);
  assert.equal(summary.http200InferenceLatency?.avgMs, 285);
  assert.equal(summary.rateLimitTelemetry?.concurrency, 1);
  assert.equal(summary.rateLimitTelemetry?.rateLimit429ObservedCount, 1);
  assert.equal(summary.rateLimitTelemetry?.rateLimit429RetriesAttempted, 1);
  assert.equal(summary.rateLimitTelemetry?.rateLimit429RecoveredCount, 1);
  assert.equal(summary.rateLimitTelemetry?.proactiveHeaderWaitCount, 1);
  assert.ok((summary.totalElapsedBenchmarkMs ?? 0) > (summary.totalPacingDelayMs ?? 0));

  // Verify bounded backoff rejects excessive Retry-After (> maxSingleBackoffMs) without sleeping past bound
  const controller = new BenchmarkRateLimitController({
    enabled: true,
    maxSingleBackoffMs: 10_000,
    max429RetriesPerCase: 2,
  });
  const blocked = controller.compute429Backoff(
    0,
    extractRateLimitHeaders(new Headers({ 'retry-after': '120' }), 0),
    '',
    2000
  );
  assert.equal(blocked.shouldRetry, false);
  assert.equal(blocked.reason, 'retry_after_exceeds_bound');

  // Verify markdown renderer includes separate paced and HTTP-200 telemetry sections
  const detSummary = await runDeterministicHeldOut(subset);
  const gateAudit = await auditInvocationGate(subset, detSummary);
  const md = renderMarkdownReport({
    benchmarkName: 'Nudge Held-Out English Semantic Intent Evaluation',
    generatedAt: '2026-12-23T09:00:00.000Z',
    datasetVersion: dataset.datasetVersion,
    datasetFrozenAt: '2026-12-23T00:00:00.000Z',
    datasetSha256: 'test-sha',
    lockVerified: true,
    runMode: 'live',
    targetModel: 'openai/gpt-oss-20b',
    maxLiveCallsApproved: 4,
    liveCallsExecuted: 3,
    totalElapsedBenchmarkMs: summary.totalElapsedBenchmarkMs,
    promptsModifiedAfterFreeze: false,
    invocationGateAudit: gateAudit,
    deterministic: detSummary,
    llmAssisted: summary,
    perCaseComparison: buildPerCaseComparison(detSummary, summary),
    liveRunNotice: 'test',
  });
  assert.match(md, /Successful LLM Response Accuracy \(HTTP 200 Only\)/);
  assert.match(md, /Pure HTTP 200 Upstream Inference Latency/);
  assert.match(md, /Benchmark Rate-Limit Pacing Telemetry/);
});


test('benchmark does not call adapter fallback budget exhaustion when no upstream call was attempted', async () => {
  const { dataset } = verifyAndLoadHeldOutDataset();
  const subset = {
    ...dataset,
    cases: dataset.cases.filter((c) => c.id === 'ho-para-01'),
  };
  let upstreamCalled = false;
  const summary = await runLiveLlmAssistedHeldOut(subset, 2, {
    groqModel: 'openai/gpt-oss-20b',
    groqApiKey: 'gsk_unit_test_dummy_key_not_real',
    groqBaseUrl: 'https://127.0.0.1:8443/mock-groq',
    backendFetchImpl: async () =>
      new Response(JSON.stringify({ error: 'backend_unreachable' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      }),
    upstreamFetchImpl: async () => {
      upstreamCalled = true;
      throw new Error('upstream must not be called');
    },
    pacing: { enabled: false },
  });

  assert.equal(upstreamCalled, false);
  assert.equal(summary.llmCallsExecuted, 0);
  assert.equal(summary.measuredCasesCount, 1);
  assert.equal(summary.unexecutedCasesCount, 0);
  assert.equal(summary.executionStatusCounts.measured_adapter_fallback, 1);
  assert.equal(summary.results[0].executionStatus, 'measured_adapter_fallback');
  assert.equal(summary.results[0].adapterResolutionReason, 'backend_error');
  assert.equal(summary.allCaseEndToEndPassRate, 0);
});

test('benchmark records distinct timeout, cancellation, provider failure, and budget exhaustion statuses', async () => {
  const { dataset } = verifyAndLoadHeldOutDataset();
  const one = (id: string) => ({
    ...dataset,
    cases: dataset.cases.filter((c) => c.id === id),
  });
  const common = {
    groqModel: 'openai/gpt-oss-20b',
    groqApiKey: 'gsk_unit_test_dummy_key_not_real',
    groqBaseUrl: 'https://127.0.0.1:8443/mock-groq',
    pacing: { enabled: false },
  } as const;

  const timeoutSummary = await runLiveLlmAssistedHeldOut(one('ho-para-01'), 1, {
    ...common,
    requestTimeoutMs: 500,
    upstreamFetchImpl: async () => new Promise<Response>(() => undefined),
  });
  assert.equal(timeoutSummary.results[0].executionStatus, 'measured_timeout');
  assert.equal(timeoutSummary.results[0].adapterResolutionReason, 'timeout');

  const cancelledController = new AbortController();
  cancelledController.abort();
  const cancellationSummary = await runLiveLlmAssistedHeldOut(one('ho-para-01'), 1, {
    ...common,
    caseSignalFactory: () => cancelledController.signal,
    upstreamFetchImpl: async () => {
      throw new Error('cancelled case must not reach upstream');
    },
  });
  assert.equal(cancellationSummary.results[0].executionStatus, 'measured_cancellation');
  assert.equal(cancellationSummary.results[0].adapterResolutionReason, 'cancelled');
  assert.equal(cancellationSummary.llmCallsExecuted, 0);

  const providerSummary = await runLiveLlmAssistedHeldOut(one('ho-para-01'), 1, {
    ...common,
    upstreamFetchImpl: async () =>
      new Response(JSON.stringify({ error: 'bad_gateway' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      }),
  });
  assert.equal(providerSummary.results[0].executionStatus, 'measured_provider_failure');
  assert.equal(providerSummary.results[0].failureCategory, 'provider_failure');
  assert.equal(providerSummary.llmCallsExecuted, 1);

  const budgetSubset = {
    ...dataset,
    cases: dataset.cases.filter((c) => ['ho-para-01', 'ho-para-02'].includes(c.id)),
  };
  const budgetSummary = await runLiveLlmAssistedHeldOut(budgetSubset, 1, {
    ...common,
    upstreamFetchImpl: async () =>
      new Response(JSON.stringify({ error: 'bad_gateway' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      }),
  });
  assert.equal(budgetSummary.llmCallsExecuted, 1);
  assert.equal(budgetSummary.executionStatusCounts.measured_provider_failure, 1);
  assert.equal(budgetSummary.executionStatusCounts.unexecuted_budget_exhausted, 1);
  assert.equal(budgetSummary.unexecutedCasesCount, 1);
  assert.equal(budgetSummary.allCaseEndToEndFailureCount, 2);
});

test('benchmark seals timed-out case telemetry before late upstream work can affect the next case', async () => {
  const { dataset } = verifyAndLoadHeldOutDataset();
  const subset = {
    ...dataset,
    cases: dataset.cases.filter((c) => ['ho-para-01', 'ho-para-03'].includes(c.id)),
  };
  const controllers = new Map<string, AbortController>();
  let upstreamCalls = 0;
  const upstreamFetch: typeof fetch = async (_input, _init) => {
    upstreamCalls += 1;
    if (upstreamCalls === 1) {
      return new Promise<Response>((resolve) => {
        setTimeout(() => {
          resolve(
            new Response(JSON.stringify({ error: 'late provider response' }), {
              status: 502,
              headers: { 'Content-Type': 'application/json' },
            })
          );
        }, 400);
      });
    }
    return new Response(
      JSON.stringify({
        model: 'openai/gpt-oss-20b',
        usage: { prompt_tokens: 120, completion_tokens: 40 },
        choices: [
          {
            message: {
              content: JSON.stringify({
                routeHint: 'page_intent',
                proposedWebSearchQuery: null,
                rankedActions: [{ nudgeId: 'sc-p-cam', score: 95, reason: 'webcam match' }],
                taskFamily: 'search_filter',
                intentSummary: 'Search webcam in streaming',
                confidence: 0.92,
                extractedQuery: 'webcam',
                constraints: {
                  sortPreference: 'none',
                  inStockOnly: null,
                  maxPriceText: null,
                  minPriceText: null,
                  categoryTerms: ['streaming'],
                  shippingPreference: null,
                },
                optionSelections: [],
                fillHints: [{ targetNudgeId: 'sc-search', suggestedValue: 'webcam', valueSource: 'goal_query' }],
                clarificationPrompt: null,
                clarificationReason: null,
                clarificationCandidates: [],
              }),
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const summaryPromise = runLiveLlmAssistedHeldOut(subset, 2, {
    groqModel: 'openai/gpt-oss-20b',
    groqApiKey: 'gsk_unit_test_dummy_key_not_real',
    groqBaseUrl: 'https://127.0.0.1:8443/mock-groq',
    requestTimeoutMs: 500,
    upstreamFetchImpl: upstreamFetch,
    pacing: { enabled: false },
    caseSignalFactory: (caseId) => {
      const controller = new AbortController();
      controllers.set(caseId, controller);
      if (caseId === 'ho-para-01') {
        setTimeout(() => controller.abort(), 200);
      }
      return controller.signal;
    },
  });
  const summary = await summaryPromise;
  await new Promise((resolve) => setTimeout(resolve, 80));

  const first = summary.results.find((r) => r.caseId === 'ho-para-01')!;
  const second = summary.results.find((r) => r.caseId === 'ho-para-03')!;
  assert.equal(first.executionStatus, 'measured_cancellation');
  assert.equal(first.apiCallsExecuted, 1);
  assert.equal(second.executionStatus, 'measured_llm_success');
  assert.equal(second.apiCallsExecuted, 1);
  assert.equal(second.rateLimit429Count, 0);
  assert.equal(summary.llmCallsExecuted, 2);
  assert.equal(upstreamCalls, 2);
  assert.equal(controllers.size, 2);
});

test('benchmark provenance archives benchmark, source, prompt, dataset hashes, and no provider secret', () => {
  const provenance = buildBenchmarkProvenance('dataset-test-hash', {
    model: 'openai/gpt-oss-20b',
    baseUrl: 'https://127.0.0.1:8443/mock-groq',
    structuredOutputMode: 'auto',
    reasoningEffort: 'medium',
    maxOutputTokens: 450,
    requestTimeoutMs: 6500,
    rateLimitMaxRequests: 80,
    rateLimitWindowMs: 60_000,
    dailyRequestCap: 80,
    dailyTokenCap: 0,
    dailySpendUsdCap: 0,
  });
  assert.equal(provenance.datasetHash, 'dataset-test-hash');
  assert.equal(provenance.benchmarkHash, provenance.sourceHashes['eval/semantic-benchmark.ts']);
  assert.ok(provenance.sourceHashes['src/shared/searchEngine.ts']);
  assert.ok(provenance.promptHashes['server/groqProvider.ts']);
  assert.equal(JSON.stringify(provenance).includes('GROQ_API_KEY'), false);
  assert.equal(JSON.stringify(provenance).includes('gsk_'), false);
});
