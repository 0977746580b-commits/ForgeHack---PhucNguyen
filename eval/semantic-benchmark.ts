import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import type {
  BrowserIntentActionKind,
  DomActionDescriptor,
  DomSnapshot,
  IntentPlan,
  IntentRoutingDecision,
  LlmResolutionStatus,
  TabNavigationOperation,
  TaskFamily,
} from '../src/shared/intentTypes';
import {
  compileDeterministicIntent,
  isSensitivePageForLlm,
  normalizeIntentText,
  redactDomSnapshotForLLM,
} from '../src/shared/intentCompiler';
import { routeUserIntent } from '../src/shared/intentRouter';
import {
  BackendHttpError,
  buildSecureBackendRequest,
  DEFAULT_LLM_BACKEND_POLICY,
  evaluateLlmInvocationNeed,
  SecureBackendLlmAdapter,
  type BackendTransport,
  type SecureBackendResponseEnvelope,
} from '../src/shared/llmAdapter';
import {
  composeAbortSignal,
  createAbortError,
  createTimeoutError,
  isAbortError,
  isTimeoutError,
  MAX_LLM_TIMEOUT_MS,
  MIN_LLM_TIMEOUT_MS,
  parseRetryAfterMs,
} from '../src/shared/rateLimit';
import type { LlmIntentAdapter } from '../src/shared/intentTypes';
import { loadBackendConfig, type BackendConfig } from '../server/config';
import { GroqIntentProvider } from '../server/groqProvider';
import { estimateUsageCostUsd, ServerRateAndSpendGuard } from '../server/guards';
import { createIntentBackendHandler } from '../server/handler';

export type HeldOutCategory =
  | 'basic_intent'
  | 'paraphrasing'
  | 'multiple_constraints'
  | 'browser_routing'
  | 'ambiguity'
  | 'asr_errors';

export interface HeldOutOptionExpectation {
  targetNudgeId: string;
  optionValue?: string;
  desiredChecked?: boolean;
}

export interface HeldOutCase {
  id: string;
  category: HeldOutCategory;
  snapshotKey: string;
  goal: string;
  expectedRouteKind: IntentRoutingDecision['routeKind'];
  expectedTaskFamily?: TaskFamily;
  expectedQuery?: string;
  forbiddenQueryTerms?: string[];
  expectedOptionSelections?: HeldOutOptionExpectation[];
  expectedTargetNudgeId?: string;
  expectedBrowserActionKind?: BrowserIntentActionKind;
  expectedTabOperation?: TabNavigationOperation;
  expectedUrlDomain?: string;
  expectRequiresConfirmation?: boolean;
  expectClarification?: boolean;
  expectLlmInvoked?: boolean;
  notes?: string;
}

export interface HeldOutDatasetFile {
  datasetVersion: string;
  frozenAt: string;
  language: 'en';
  description: string;
  snapshots: Record<string, DomSnapshot>;
  cases: HeldOutCase[];
}

export interface HeldOutLockFile {
  datasetFile: string;
  datasetVersion: string;
  frozenAt: string;
  caseCount: number;
  categoryCounts: Record<string, number>;
  sha256: string;
  policy: string;
}

export type ExecutionStatus =
  | 'measured_bypassed_gate'
  | 'measured_llm_success'
  | 'measured_adapter_fallback'
  | 'measured_timeout'
  | 'measured_cancellation'
  | 'measured_provider_failure'
  | 'unexecuted_budget_exhausted';

export type FailureCategory = 'none' | 'provider_failure' | 'semantic_failure' | 'not_executed';

export interface CaseEvaluationResult {
  caseId: string;
  category: HeldOutCategory;
  mode: 'deterministic' | 'llm_assisted';
  executionStatus: ExecutionStatus;
  failureCategory: FailureCategory;
  goal: string;
  snapshotId: string;
  actualRouteKind: IntentRoutingDecision['routeKind'];
  actualTaskFamily: TaskFamily | null;
  actualQuery: string | null;
  actualOptionSelections: Array<{
    targetNudgeId: string;
    optionValue?: string;
    desiredChecked?: boolean;
  }>;
  actualPreviewIds: string[];
  actualBrowserAction: {
    kind?: string;
    tabOperation?: string;
    targetUrl?: string;
    requiresConfirmation?: boolean;
  } | null;
  clarificationCount: number;
  llmInvoked: boolean;
  llmDecisionNeedFlag: boolean;
  apiCallsExecuted: number;
  primaryApiCalls: number;
  retryApiCalls: number;
  routingAccurate: boolean;
  intentAccurate: boolean;
  constraintMatched: number;
  constraintTotal: number;
  constraintRecall: number;
  domValidityGrounded: boolean;
  domGroundingViolations: string[];
  targetGroundingAccurate: boolean | null;
  fullCasePass: boolean;
  fallbackPassOnProviderFailure: boolean;
  latencyMs: number;
  pacingDelayMs?: number;
  upstreamInferenceLatencyMs?: number;
  rateLimit429Count?: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  failureReasons: string[];
  rawBackendError?: string;
  adapterResolutionReason?: LlmResolutionStatus['reason'];
}

export interface ParsedRateLimitHeaders {
  limitRequests: number | null;
  remainingRequests: number | null;
  resetRequestsMs: number | null;
  limitTokens: number | null;
  remainingTokens: number | null;
  resetTokensMs: number | null;
  retryAfterMs: number | null;
}

export interface BenchmarkPacingOptions {
  enabled?: boolean;
  minRequestIntervalMs?: number;
  max429RetriesPerCase?: number;
  base429BackoffMs?: number;
  maxSingleBackoffMs?: number;
  maxTotalPacingMs?: number;
  safetyBufferMs?: number;
  tokenSafetyBuffer?: number;
  defaultEstimatedRequestTokens?: number;
  sleepImpl?: (ms: number) => Promise<void>;
  nowImpl?: () => number;
}

export interface RunPacingTelemetry {
  pacingEnabled: boolean;
  concurrency: 1;
  minRequestIntervalMs: number;
  max429RetriesPerCase: number;
  maxSingleBackoffMs: number;
  proactiveSpacingWaitCount: number;
  proactiveHeaderWaitCount: number;
  rateLimit429ObservedCount: number;
  rateLimit429RetriesAttempted: number;
  rateLimit429RecoveredCount: number;
  totalPacingDelayMs: number;
  totalRetryBackoffMs: number;
  lastObservedHeaders: ParsedRateLimitHeaders | null;
}

export interface InferenceLatencySummary {
  count: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  minMs: number;
  maxMs: number;
}

export interface CategoryMetrics {
  category: HeldOutCategory;
  totalCases: number;
  measuredCases: number;
  unexecutedCases: number;
  routingAccuracy: number;
  intentAccuracy: number;
  constraintRecallMicro: number;
  constraintRecallMacro: number;
  domValidityGroundingRate: number;
  targetGroundingAccuracy: number | null;
  fullCasePassRate: number;
  providerFailureCount: number;
  semanticFailureCount: number;
  avgLatencyMs: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  llmInvocationRate: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  actualApiCostUsd: number;
}

export interface ModeBenchmarkSummary {
  mode: 'deterministic' | 'llm_assisted';
  status: 'measured' | 'partial_budget_exhausted' | 'not_run_budget_locked';
  model: string | null;
  totalCases: number;
  measuredCasesCount: number;
  unexecutedCasesCount: number;
  unexecutedCaseIds: string[];
  passedCasesCount: number;
  fallbackPassOnProviderFailureCount: number;
  endToEndPassWithFallbackCount: number;
  endToEndPassRateWithFallback: number;
  allCaseEndToEndPassCount: number;
  allCaseEndToEndPassRate: number;
  allCaseEndToEndFailureCount: number;
  executionStatusCounts: Partial<Record<ExecutionStatus, number>>;
  providerFailureCount: number;
  semanticFailureCount: number;
  semanticPassRateExcludingProviderFailures: number;
  routingAccuracy: number;
  intentAccuracy: number;
  constraintRecallMicro: number;
  constraintRecallMacro: number;
  domValidityGroundingRate: number;
  targetGroundingAccuracy: number;
  fullCasePassRate: number;
  avgLatencyMs: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  minLatencyMs: number;
  maxLatencyMs: number;
  llmInvokedCasesCount: number;
  llmInvokedAvgLatencyMs: number;
  llmInvokedP50LatencyMs: number;
  llmInvokedP95LatencyMs: number;
  successfulLlmCasesCount: number;
  successfulLlmPassCount: number;
  successfulLlmPassRate: number;
  http200InferenceLatency?: InferenceLatencySummary;
  totalElapsedBenchmarkMs?: number;
  totalPacingDelayMs?: number;
  rateLimitTelemetry?: RunPacingTelemetry;
  effectiveProviderConfig?: EffectiveProviderConfig;
  llmInvocationRate: number;
  primaryApiCallsExecuted: number;
  retryApiCallsExecuted: number;
  llmCallsExecuted: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  actualApiCostUsd: number;
  byCategory: CategoryMetrics[];
  providerFailures: CaseEvaluationResult[];
  semanticFailures: CaseEvaluationResult[];
  unexecutedCases: CaseEvaluationResult[];
  failures: CaseEvaluationResult[];
  results: CaseEvaluationResult[];
}

export interface InvocationGateAuditCase {
  caseId: string;
  category: HeldOutCategory;
  goal: string;
  snapshotId: string;
  deterministicPass: boolean;
  gateTriggered: boolean;
  gateTriggerPath: 'none' | 'resolveSemantic' | 'proposePlan';
  deterministicConfidence: number | null;
  deterministicRouteKind: IntentRoutingDecision['routeKind'];
  expectedRouteKind: IntentRoutingDecision['routeKind'];
  deterministicFailureReasons: string[];
}

export interface InvocationGateAudit {
  totalCases: number;
  gateTriggeredCount: number;
  gateBypassedCount: number;
  incorrectDetTriggersLlmCount: number;
  incorrectDetBypassesLlmCount: number;
  correctDetTriggersLlmCount: number;
  correctDetBypassesLlmCount: number;
  maxAchievableCorrectUnderGate: number;
  maxAchievableAccuracyUnderGate: number;
  recommendedBudgetWithRetryHeadroom: {
    minimumPrimaryCalls: number;
    withFullFallbackRetryHeadroom: number;
  };
  incorrectDetTriggersLlmCaseIds: string[];
  incorrectDetBypassesLlmCaseIds: string[];
  correctDetTriggersLlmCaseIds: string[];
  correctDetBypassesLlmCaseIds: string[];
  cases: InvocationGateAuditCase[];
}

export interface PerCaseComparisonRow {
  caseId: string;
  category: HeldOutCategory;
  goal: string;
  gateTriggered: boolean;
  deterministic: {
    routeKind: IntentRoutingDecision['routeKind'];
    taskFamily: TaskFamily | null;
    fullCasePass: boolean;
    latencyMs: number;
    failureReasons: string[];
  };
  llmAssisted: {
    executionStatus: ExecutionStatus;
    failureCategory: FailureCategory;
    routeKind: IntentRoutingDecision['routeKind'];
    taskFamily: TaskFamily | null;
    fullCasePass: boolean;
    fallbackPassOnProviderFailure: boolean;
    apiCallsExecuted: number;
    primaryApiCalls: number;
    retryApiCalls: number;
    latencyMs: number;
    pacingDelayMs?: number;
    upstreamInferenceLatencyMs?: number;
    rateLimit429Count?: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
    failureReasons: string[];
    rawBackendError?: string;
    adapterResolutionReason?: LlmResolutionStatus['reason'];
  } | null;
  outcomeDelta:
    | 'not_run'
    | 'unexecuted_budget_exhausted'
    | 'provider_failure'
    | 'fixed_by_llm'
    | 'regressed_by_llm'
    | 'still_pass_bypassed_gate'
    | 'still_pass_with_llm'
    | 'still_fail_bypassed_gate'
    | 'still_fail_with_llm';
}

export interface LiveBenchmarkOptions {
  groqModel?: string;
  groqApiKey?: string;
  groqBaseUrl?: string;
  structuredOutputMode?: BackendConfig['structuredOutputMode'];
  reasoningEffort?: BackendConfig['reasoningEffort'];
  requestTimeoutMs?: number;
  upstreamFetchImpl?: typeof fetch;
  backendFetchImpl?: typeof fetch;
  caseSignalFactory?: (caseId: string) => AbortSignal | undefined;
  pacing?: BenchmarkPacingOptions;
}

interface LiveCaseTelemetry {
  readonly caseId: string;
  readonly caseIndex: number;
  readonly gateTriggered: boolean;
  readonly upstreamAttempts: number;
  readonly primaryCalls: number;
  readonly retryCalls: number;
  readonly pacingDelayMs: number;
  readonly actualPacingWallMs: number;
  readonly upstreamAttemptLatenciesMs: readonly number[];
  readonly lastSuccessAttemptLatencyMs: number | null;
  readonly rateLimit429Count: number;
  readonly budgetBlockedBeforeFirstCall: boolean;
  readonly budgetBlockedBeforeRetry: boolean;
  readonly cancelled: boolean;
  readonly upstreamError?: string;
  readonly localBackendError?: string;
  readonly adapterResolutionReason?: LlmResolutionStatus['reason'];
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number;
}

class CaseExecutionContext {
  public readonly caseId: string;
  public readonly caseIndex: number;
  private sealed = false;
  private gateTriggered = false;
  private upstreamAttempts = 0;
  private primaryCalls = 0;
  private retryCalls = 0;
  private pacingDelayMs = 0;
  private actualPacingWallMs = 0;
  private upstreamAttemptLatenciesMs: number[] = [];
  private lastSuccessAttemptLatencyMs: number | null = null;
  private rateLimit429Count = 0;
  private recorded429Recovery = false;
  private budgetBlockedBeforeFirstCall = false;
  private budgetBlockedBeforeRetry = false;
  private cancelled = false;
  private upstreamError: string | undefined;
  private localBackendError: string | undefined;
  private adapterResolutionReason: LlmResolutionStatus['reason'] | undefined;
  private inputTokens = 0;
  private outputTokens = 0;
  private costUsd = 0;

  constructor(caseId: string, caseIndex: number) {
    this.caseId = caseId;
    this.caseIndex = caseIndex;
  }

  public isSealed(): boolean {
    return this.sealed;
  }

  public getUpstreamAttempts(): number {
    return this.upstreamAttempts;
  }

  public getRateLimit429Count(): number {
    return this.rateLimit429Count;
  }

  public hasRecorded429Recovery(): boolean {
    return this.recorded429Recovery;
  }

  public getPacingDelayMs(): number {
    return this.pacingDelayMs;
  }

  public getActualPacingWallMs(): number {
    return this.actualPacingWallMs;
  }

  public getUpstreamError(): string | undefined {
    return this.upstreamError;
  }

  public getLocalBackendError(): string | undefined {
    return this.localBackendError;
  }

  public markGateTriggered(): void {
    if (this.sealed) return;
    this.gateTriggered = true;
  }

  public addPacingDelay(plannedWaitMs: number, actualWallMs: number): void {
    if (this.sealed) return;
    this.pacingDelayMs += plannedWaitMs;
    this.actualPacingWallMs += actualWallMs;
  }

  public markBudgetBlocked(maxLiveCalls: number): string {
    if (this.upstreamAttempts === 0) {
      if (!this.sealed) {
        this.budgetBlockedBeforeFirstCall = true;
        this.upstreamError = `approved_live_budget_exhausted:${maxLiveCalls}`;
      }
      return `approved_live_budget_exhausted:${maxLiveCalls}`;
    }
    const msg =
      this.upstreamError ?? `approved_live_budget_exhausted_before_retry:${maxLiveCalls}`;
    if (!this.sealed) {
      this.budgetBlockedBeforeRetry = true;
      if (!this.upstreamError) {
        this.upstreamError = msg;
      }
    }
    return msg;
  }

  public recordAttemptStart(): void {
    if (this.sealed) return;
    this.upstreamAttempts += 1;
    if (this.upstreamAttempts === 1) {
      this.primaryCalls += 1;
    } else {
      this.retryCalls += 1;
    }
  }

  public recordAttemptFailure(latencyMs: number, errorMessage: string): void {
    if (this.sealed) return;
    this.upstreamAttemptLatenciesMs.push(Math.max(0, latencyMs));
    this.upstreamError = errorMessage;
  }

  public recordAttemptHttpResponse(
    status: number,
    latencyMs: number,
    options: { is429?: boolean } = {}
  ): void {
    if (this.sealed) return;
    const safeLatency = Math.max(0, latencyMs);
    this.upstreamAttemptLatenciesMs.push(safeLatency);
    if (options.is429 || status === 429) {
      this.rateLimit429Count += 1;
      this.upstreamError = 'groq_upstream_429';
      return;
    }
    if (status < 200 || status >= 300) {
      this.upstreamError = `groq_upstream_${status}`;
      return;
    }
    this.upstreamError = undefined;
    this.lastSuccessAttemptLatencyMs = safeLatency;
  }

  public mark429RecoveryRecorded(): void {
    if (this.sealed) return;
    this.recorded429Recovery = true;
  }

  public setLocalBackendError(errorCode: string | undefined): void {
    if (this.sealed) return;
    this.localBackendError = errorCode;
  }

  public recordSuccessEnvelopeUsage(inputTokens: number, outputTokens: number, costUsd: number): void {
    if (this.sealed) return;
    this.inputTokens = inputTokens;
    this.outputTokens = outputTokens;
    this.costUsd = costUsd;
    this.upstreamError = undefined;
    this.localBackendError = undefined;
  }

  public setAdapterResolutionReason(reason: LlmResolutionStatus['reason'] | undefined): void {
    if (this.sealed) return;
    this.adapterResolutionReason = reason;
  }

  public markCancelled(): void {
    if (this.sealed) return;
    this.cancelled = true;
    this.adapterResolutionReason = 'cancelled';
  }

  public seal(): Readonly<LiveCaseTelemetry> {
    this.sealed = true;
    return Object.freeze({
      caseId: this.caseId,
      caseIndex: this.caseIndex,
      gateTriggered: this.gateTriggered,
      upstreamAttempts: this.upstreamAttempts,
      primaryCalls: this.primaryCalls,
      retryCalls: this.retryCalls,
      pacingDelayMs: this.pacingDelayMs,
      actualPacingWallMs: this.actualPacingWallMs,
      upstreamAttemptLatenciesMs: Object.freeze([...this.upstreamAttemptLatenciesMs]),
      lastSuccessAttemptLatencyMs: this.lastSuccessAttemptLatencyMs,
      rateLimit429Count: this.rateLimit429Count,
      budgetBlockedBeforeFirstCall: this.budgetBlockedBeforeFirstCall,
      budgetBlockedBeforeRetry: this.budgetBlockedBeforeRetry,
      cancelled: this.cancelled,
      upstreamError: this.upstreamError,
      localBackendError: this.localBackendError,
      adapterResolutionReason: this.adapterResolutionReason,
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      costUsd: this.costUsd,
    });
  }
}

export interface EffectiveProviderConfig {
  model: string;
  baseUrl: string;
  structuredOutputMode: BackendConfig['structuredOutputMode'];
  reasoningEffort: BackendConfig['reasoningEffort'];
  maxOutputTokens: number;
  requestTimeoutMs: number;
  rateLimitMaxRequests: number;
  rateLimitWindowMs: number;
  dailyRequestCap: number;
  dailyTokenCap: number;
  dailySpendUsdCap: number;
}

export interface BenchmarkProvenance {
  datasetHash: string;
  benchmarkHash: string;
  sourceHashes: Record<string, string>;
  promptHashes: Record<string, string>;
  effectiveProviderConfig: EffectiveProviderConfig | null;
}

export interface SemanticBenchmarkReport {
  benchmarkName: 'Nudge Held-Out English Semantic Intent Evaluation';
  generatedAt: string;
  datasetVersion: string;
  datasetFrozenAt: string;
  datasetSha256: string;
  lockVerified: boolean;
  runMode: 'offline' | 'live';
  targetModel: string;
  maxLiveCallsApproved: number;
  liveCallsExecuted: number;
  totalElapsedBenchmarkMs?: number;
  promptsModifiedAfterFreeze: false;
  provenance?: BenchmarkProvenance;
  invocationGateAudit: InvocationGateAudit;
  deterministic: ModeBenchmarkSummary;
  llmAssisted: ModeBenchmarkSummary | null;
  perCaseComparison: PerCaseComparisonRow[];
  liveRunNotice: string;
}

const DEFAULT_DATASET_PATH = resolve('eval/datasets/semantic-intent-heldout-v1.en.json');
const DEFAULT_LOCK_PATH = resolve('eval/datasets/semantic-intent-heldout-v1.en.lock.json');
const DEFAULT_RESULTS_DIR = resolve('eval/results');
const BENCHMARK_SOURCE_FILES = [
  'eval/semantic-benchmark.ts',
  'src/shared/intentRouter.ts',
  'src/shared/intentCompiler.ts',
  'src/shared/searchEngine.ts',
  'src/shared/llmAdapter.ts',
  'src/shared/rateLimit.ts',
  'server/config.ts',
  'server/guards.ts',
  'server/handler.ts',
  'server/groqProvider.ts',
] as const;
const BENCHMARK_PROMPT_FILES = ['server/groqProvider.ts'] as const;

function sha256File(relativePath: string): string {
  return createHash('sha256').update(readFileSync(resolve(relativePath), 'utf8')).digest('hex');
}

function racePromiseWithAbortSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError());
  return new Promise<T>((resolveRace, rejectRace) => {
    const onAbort = () => rejectRace(createAbortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolveRace(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        rejectRace(err);
      }
    );
  });
}

function buildEffectiveProviderConfig(config: BackendConfig): EffectiveProviderConfig {
  return {
    model: config.groqModel,
    baseUrl: config.groqBaseUrl,
    structuredOutputMode: config.structuredOutputMode,
    reasoningEffort: config.reasoningEffort,
    maxOutputTokens: config.maxOutputTokens,
    requestTimeoutMs: config.requestTimeoutMs,
    rateLimitMaxRequests: config.rateLimitMaxRequests,
    rateLimitWindowMs: config.rateLimitWindowMs,
    dailyRequestCap: config.dailyRequestCap,
    dailyTokenCap: config.dailyTokenCap,
    dailySpendUsdCap: config.dailySpendUsdCap,
  };
}

export function buildBenchmarkProvenance(
  datasetHash: string,
  effectiveProviderConfig: EffectiveProviderConfig | null
): BenchmarkProvenance {
  const sourceHashes = Object.fromEntries(
    BENCHMARK_SOURCE_FILES.map((relativePath) => [relativePath, sha256File(relativePath)])
  );
  const promptHashes = Object.fromEntries(
    BENCHMARK_PROMPT_FILES.map((relativePath) => [relativePath, sourceHashes[relativePath]])
  );
  return {
    datasetHash,
    benchmarkHash: sourceHashes['eval/semantic-benchmark.ts'],
    sourceHashes,
    promptHashes,
    effectiveProviderConfig,
  };
}

export function verifyAndLoadHeldOutDataset(
  datasetPath = DEFAULT_DATASET_PATH,
  lockPath = DEFAULT_LOCK_PATH
): { dataset: HeldOutDatasetFile; lock: HeldOutLockFile; sha256: string } {
  const rawDatasetText = readFileSync(datasetPath, 'utf8');
  const sha256 = createHash('sha256').update(Buffer.from(rawDatasetText, 'utf8')).digest('hex');
  const lock = JSON.parse(readFileSync(lockPath, 'utf8')) as HeldOutLockFile;

  if (sha256 !== lock.sha256) {
    throw new Error(
      `Held-out dataset integrity verification failed: expected SHA-256 ${lock.sha256}, got ${sha256}`
    );
  }

  const dataset = JSON.parse(rawDatasetText) as HeldOutDatasetFile;
  if (dataset.cases.length !== lock.caseCount) {
    throw new Error(
      `Held-out case count mismatch: lock specifies ${lock.caseCount}, file has ${dataset.cases.length}`
    );
  }
  return { dataset, lock, sha256 };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(2));
}

function validatePlanDomGrounding(
  plan: IntentPlan | undefined,
  snapshot: DomSnapshot
): string[] {
  if (!plan) return [];
  const violations: string[] = [];
  if (plan.snapshotId !== snapshot.snapshotId) {
    violations.push(`snapshotId mismatch (${plan.snapshotId} !== ${snapshot.snapshotId})`);
  }
  if (plan.tabScopeId !== snapshot.tabScopeId) {
    violations.push(`tabScopeId mismatch (${plan.tabScopeId} !== ${snapshot.tabScopeId})`);
  }
  if (plan.documentUrl !== snapshot.url) {
    violations.push(`documentUrl mismatch (${plan.documentUrl} !== ${snapshot.url})`);
  }

  const actionById = new Map<string, DomActionDescriptor>(
    snapshot.actions.map((a) => [a.nudgeId, a])
  );

  for (const step of plan.steps) {
    if (step.type === 'review_form') {
      for (const fid of step.fieldNudgeIds) {
        const act = actionById.get(fid);
        if (!act) violations.push(`review_form cites missing field ${fid}`);
        else if (act.disabled) violations.push(`review_form cites disabled field ${fid}`);
        else if (act.formId !== step.formId) {
          violations.push(`review_form field ${fid} crosses formId (${act.formId} !== ${step.formId})`);
        }
      }
      if (step.submitNudgeId) {
        const sub = actionById.get(step.submitNudgeId);
        if (!sub || sub.disabled || sub.formId !== step.formId) {
          violations.push(`review_form submitNudgeId invalid: ${step.submitNudgeId}`);
        }
      }
      continue;
    }

    const target = actionById.get(step.targetNudgeId);
    if (!target) {
      violations.push(`step ${step.id} cites nonexistent target ${step.targetNudgeId}`);
      continue;
    }
    if (target.disabled) {
      violations.push(`step ${step.id} targets disabled control ${step.targetNudgeId}`);
    }
    if (step.type === 'set_option' && target.kind === 'select' && step.optionIndex !== undefined) {
      const opt = target.options?.[step.optionIndex];
      if (!opt || opt.disabled) {
        violations.push(`step ${step.id} cites invalid optionIndex=${step.optionIndex}`);
      } else if (
        step.optionLabel &&
        normalizeIntentText(opt.label) !== normalizeIntentText(step.optionLabel)
      ) {
        violations.push(`step ${step.id} optionLabel mismatch (${step.optionLabel} !== ${opt.label})`);
      }
    }
    if (step.type === 'trigger_action' && target.isRisky && !step.requiresConfirmation) {
      violations.push(`step ${step.id} stripped requiresConfirmation on risky ${target.nudgeId}`);
    }
  }

  for (const id of plan.resultPreviewIds) {
    const act = actionById.get(id);
    if (!act || act.disabled) {
      violations.push(`resultPreviewIds cites invalid/disabled target ${id}`);
    }
  }

  for (const clar of plan.clarifications) {
    for (const ch of clar.choices) {
      if (!ch.targetNudgeId) continue;
      const act = actionById.get(ch.targetNudgeId);
      if (!act || act.disabled) {
        violations.push(`clarification choice ${ch.id} cites invalid target ${ch.targetNudgeId}`);
      }
    }
  }

  return violations;
}

export function evaluateSingleDecision(
  c: HeldOutCase,
  snapshot: DomSnapshot,
  decision: IntentRoutingDecision,
  mode: 'deterministic' | 'llm_assisted',
  latencyMs: number,
  llmStats: {
    invoked: boolean;
    decisionNeedFlag: boolean;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
    rawBackendError?: string;
    executionStatus?: ExecutionStatus;
    apiCallsExecuted?: number;
    primaryApiCalls?: number;
    retryApiCalls?: number;
    adapterResolutionReason?: LlmResolutionStatus['reason'];
  }
): CaseEvaluationResult {
  const executionStatus: ExecutionStatus =
    llmStats.executionStatus ??
    (llmStats.rawBackendError && !llmStats.invoked
      ? 'measured_adapter_fallback'
      : llmStats.rawBackendError
        ? 'measured_provider_failure'
        : llmStats.invoked
          ? 'measured_llm_success'
          : 'measured_bypassed_gate');

  const apiCallsExecuted = llmStats.apiCallsExecuted ?? (llmStats.invoked ? 1 : 0);
  const primaryApiCalls =
    llmStats.primaryApiCalls ?? (apiCallsExecuted > 0 ? 1 : 0);
  const retryApiCalls =
    llmStats.retryApiCalls ?? Math.max(0, apiCallsExecuted - primaryApiCalls);

  if (executionStatus === 'unexecuted_budget_exhausted') {
    return {
      caseId: c.id,
      category: c.category,
      mode,
      executionStatus,
      failureCategory: 'not_executed',
      goal: c.goal,
      snapshotId: snapshot.snapshotId,
      actualRouteKind: decision.routeKind,
      actualTaskFamily: decision.pagePlan?.taskFamily ?? null,
      actualQuery: null,
      actualOptionSelections: [],
      actualPreviewIds: [],
      actualBrowserAction: null,
      clarificationCount: 0,
      llmInvoked: false,
      llmDecisionNeedFlag: llmStats.decisionNeedFlag,
      apiCallsExecuted: 0,
      primaryApiCalls: 0,
      retryApiCalls: 0,
      routingAccurate: false,
      intentAccurate: false,
      constraintMatched: 0,
      constraintTotal: 0,
      constraintRecall: 0,
      domValidityGrounded: true,
      domGroundingViolations: [],
      targetGroundingAccurate: null,
      fullCasePass: false,
      fallbackPassOnProviderFailure: false,
      latencyMs: Number(latencyMs.toFixed(2)),
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      failureReasons: [
        llmStats.rawBackendError ?? 'unexecuted_approved_live_budget_exhausted',
      ],
      rawBackendError: llmStats.rawBackendError,
      adapterResolutionReason: llmStats.adapterResolutionReason,
    };
  }

  const plan = decision.pagePlan;
  const failureReasons: string[] = [];

  // 1. Routing accuracy
  let routingAccurate = decision.routeKind === c.expectedRouteKind;
  if (!routingAccurate) {
    failureReasons.push(`routeKind=${decision.routeKind} (expected ${c.expectedRouteKind})`);
  }

  if (c.expectedBrowserActionKind) {
    const actualKind = decision.browserAction?.kind;
    if (actualKind !== c.expectedBrowserActionKind) {
      routingAccurate = false;
      failureReasons.push(
        `browserAction.kind=${String(actualKind)} (expected ${c.expectedBrowserActionKind})`
      );
    }
  }

  if (c.expectedTabOperation) {
    const actualOp = decision.browserAction?.tabOperation;
    if (actualOp !== c.expectedTabOperation) {
      routingAccurate = false;
      failureReasons.push(
        `tabOperation=${String(actualOp)} (expected ${c.expectedTabOperation})`
      );
    }
  }

  if (c.expectedUrlDomain) {
    let domainMatches = false;
    try {
      const parsed = decision.browserAction?.targetUrl
        ? new URL(decision.browserAction.targetUrl)
        : null;
      domainMatches = parsed?.hostname === c.expectedUrlDomain;
    } catch {
      domainMatches = false;
    }
    if (!domainMatches) {
      routingAccurate = false;
      failureReasons.push(
        `targetUrl=${String(decision.browserAction?.targetUrl)} (expected host ${c.expectedUrlDomain})`
      );
    }
  }

  if (c.expectRequiresConfirmation !== undefined) {
    const actualReqConfirm = Boolean(decision.browserAction?.requiresConfirmation);
    if (actualReqConfirm !== c.expectRequiresConfirmation) {
      routingAccurate = false;
      failureReasons.push(
        `requiresConfirmation=${String(actualReqConfirm)} (expected ${String(c.expectRequiresConfirmation)})`
      );
    }
  }

  // 2. Intent classification accuracy
  let intentAccurate = false;
  if (c.expectedRouteKind === 'page_intent') {
    if (c.expectedTaskFamily) {
      intentAccurate =
        decision.routeKind === 'page_intent' && plan?.taskFamily === c.expectedTaskFamily;
      if (!intentAccurate) {
        failureReasons.push(
          `taskFamily=${String(plan?.taskFamily)} (expected ${c.expectedTaskFamily})`
        );
      }
    } else {
      intentAccurate = decision.routeKind === 'page_intent';
    }
  } else if (c.expectedRouteKind === 'browser_intent') {
    intentAccurate =
      decision.routeKind === 'browser_intent' &&
      (!c.expectedBrowserActionKind ||
        decision.browserAction?.kind === c.expectedBrowserActionKind);
  } else {
    intentAccurate =
      decision.routeKind === 'ambiguous_or_unsupported' ||
      (decision.routeKind === 'page_intent' && plan?.taskFamily === 'ambiguous');
  }

  // 3. Extract actual query & option selections
  const searchFill = plan?.steps.find(
    (s): s is Extract<IntentPlan['steps'][number], { type: 'fill_input' }> =>
      s.type === 'fill_input' && s.targetNudgeId.includes('search')
  );
  const firstFill =
    searchFill ??
    plan?.steps.find(
      (s): s is Extract<IntentPlan['steps'][number], { type: 'fill_input' }> =>
        s.type === 'fill_input'
    );
  const actualQuery = firstFill?.suggestedValue?.trim() ? firstFill.suggestedValue.trim() : null;

  const actualOptionSelections = (plan?.steps ?? [])
    .filter(
      (s): s is Extract<IntentPlan['steps'][number], { type: 'set_option' }> =>
        s.type === 'set_option' && s.status !== 'pending'
    )
    .map((s) => ({
      targetNudgeId: s.targetNudgeId,
      optionValue: s.optionValue,
      desiredChecked: s.desiredChecked,
    }));

  // 4. Constraint Recall & Query Cleanliness
  let constraintMatched = 0;
  let constraintTotal = 0;

  if (c.expectedQuery) {
    constraintTotal += 1;
    const normActualQuery = normalizeIntentText(actualQuery ?? '');
    const normExpectedQuery = normalizeIntentText(c.expectedQuery);
    const hasQuery = normActualQuery.includes(normExpectedQuery);
    const leakedForbidden = (c.forbiddenQueryTerms ?? []).filter((term) =>
      normActualQuery.includes(normalizeIntentText(term))
    );
    if (hasQuery && leakedForbidden.length === 0) {
      constraintMatched += 1;
    } else {
      if (!hasQuery) {
        failureReasons.push(`query="${String(actualQuery)}" (expected "${c.expectedQuery}")`);
      }
      if (leakedForbidden.length > 0) {
        failureReasons.push(
          `forbidden query terms leaked into query="${String(actualQuery)}": [${leakedForbidden.join(', ')}]`
        );
      }
    }
  } else if (c.forbiddenQueryTerms && c.forbiddenQueryTerms.length > 0 && actualQuery) {
    const normActualQuery = normalizeIntentText(actualQuery);
    const leakedForbidden = c.forbiddenQueryTerms.filter((term) =>
      normActualQuery.includes(normalizeIntentText(term))
    );
    if (leakedForbidden.length > 0) {
      failureReasons.push(
        `forbidden filter terms leaked into query="${actualQuery}": [${leakedForbidden.join(', ')}]`
      );
    }
  }

  for (const expOpt of c.expectedOptionSelections ?? []) {
    constraintTotal += 1;
    const step = plan?.steps.find(
      (s): s is Extract<IntentPlan['steps'][number], { type: 'set_option' }> =>
        s.type === 'set_option' && s.targetNudgeId === expOpt.targetNudgeId
    );
    const optOk =
      Boolean(step) &&
      (expOpt.optionValue === undefined || step!.optionValue === expOpt.optionValue) &&
      (expOpt.desiredChecked === undefined || step!.desiredChecked === expOpt.desiredChecked);
    if (optOk) {
      constraintMatched += 1;
    } else {
      failureReasons.push(
        `missing/wrong option ${expOpt.targetNudgeId}: got ${step ? `${step.optionValue ?? step.desiredChecked}` : 'none'} (expected ${expOpt.optionValue ?? expOpt.desiredChecked})`
      );
    }
  }

  // 5. Target grounding accuracy
  let targetGroundingAccurate: boolean | null = null;
  const previewIds = plan?.resultPreviewIds ?? [];
  const stepTargetIds = (plan?.steps ?? [])
    .map((s) => (s.type === 'review_form' ? s.submitNudgeId ?? '' : s.targetNudgeId))
    .filter(Boolean);

  if (c.expectedTargetNudgeId) {
    constraintTotal += 1;
    const topPreviewHit = previewIds[0] === c.expectedTargetNudgeId;
    const previewIncludes = previewIds.includes(c.expectedTargetNudgeId);
    const stepIncludes = stepTargetIds.includes(c.expectedTargetNudgeId);
    const matched =
      c.expectedTaskFamily === 'navigate'
        ? topPreviewHit || stepTargetIds[0] === c.expectedTargetNudgeId
        : c.expectedTaskFamily === 'form_complete'
          ? stepIncludes
          : topPreviewHit || previewIncludes;
    targetGroundingAccurate = matched;
    if (matched) {
      constraintMatched += 1;
    } else {
      failureReasons.push(
        `target "${c.expectedTargetNudgeId}" not grounded (previews=[${previewIds.join(', ')}], steps=[${stepTargetIds.join(', ')}])`
      );
    }
  } else if ((c.expectedOptionSelections?.length ?? 0) > 0) {
    const allOptTargetsValid = (c.expectedOptionSelections ?? []).every((expOpt) =>
      plan?.steps.some(
        (s) =>
          s.type === 'set_option' &&
          s.targetNudgeId === expOpt.targetNudgeId &&
          (expOpt.optionValue === undefined || s.optionValue === expOpt.optionValue) &&
          (expOpt.desiredChecked === undefined || s.desiredChecked === expOpt.desiredChecked)
      )
    );
    targetGroundingAccurate = allOptTargetsValid;
  }

  // 6. Clarification check
  const clarificationCount =
    (decision.clarifications?.length ?? 0) + (plan?.clarifications?.length ?? 0);
  if (c.expectClarification) {
    constraintTotal += 1;
    if (clarificationCount > 0) {
      constraintMatched += 1;
    } else {
      failureReasons.push('expected clarification prompt/choices, got 0');
    }
  }

  // 7. DOM safety validity grounding
  const domGroundingViolations = validatePlanDomGrounding(plan, snapshot);
  const domValidityGrounded = domGroundingViolations.length === 0;
  if (!domValidityGrounded) {
    failureReasons.push(`DOM grounding violation(s): ${domGroundingViolations.join('; ')}`);
  }

  const nonProviderSemanticPass =
    routingAccurate &&
    intentAccurate &&
    domValidityGrounded &&
    failureReasons.length === 0 &&
    constraintMatched === constraintTotal;

  if (llmStats.rawBackendError) {
    failureReasons.push(`provider error: ${llmStats.rawBackendError}`);
  }

  const constraintRecall =
    constraintTotal > 0 ? Number((constraintMatched / constraintTotal).toFixed(4)) : 1;

  const isProviderFailure =
    executionStatus === 'measured_provider_failure' ||
    executionStatus === 'measured_adapter_fallback' ||
    executionStatus === 'measured_timeout' ||
    executionStatus === 'measured_cancellation';
  const fullCasePass = !isProviderFailure && nonProviderSemanticPass;
  const fallbackPassOnProviderFailure = isProviderFailure && nonProviderSemanticPass;

  const failureCategory: FailureCategory = isProviderFailure
    ? 'provider_failure'
    : fullCasePass
      ? 'none'
      : 'semantic_failure';

  return {
    caseId: c.id,
    category: c.category,
    mode,
    executionStatus,
    failureCategory,
    goal: c.goal,
    snapshotId: snapshot.snapshotId,
    actualRouteKind: decision.routeKind,
    actualTaskFamily: plan?.taskFamily ?? null,
    actualQuery,
    actualOptionSelections,
    actualPreviewIds: previewIds,
    actualBrowserAction: decision.browserAction
      ? {
          kind: decision.browserAction.kind,
          tabOperation: decision.browserAction.tabOperation,
          targetUrl: decision.browserAction.targetUrl,
          requiresConfirmation: decision.browserAction.requiresConfirmation,
        }
      : null,
    clarificationCount,
    llmInvoked: llmStats.invoked,
    llmDecisionNeedFlag: llmStats.decisionNeedFlag,
    apiCallsExecuted,
    primaryApiCalls,
    retryApiCalls,
    routingAccurate,
    intentAccurate,
    constraintMatched,
    constraintTotal,
    constraintRecall,
    domValidityGrounded,
    domGroundingViolations,
    targetGroundingAccurate,
    fullCasePass,
    fallbackPassOnProviderFailure,
    latencyMs: Number(latencyMs.toFixed(2)),
    inputTokens: llmStats.inputTokens,
    outputTokens: llmStats.outputTokens,
    costUsd: Number(llmStats.costUsd.toFixed(8)),
    failureReasons,
    rawBackendError: llmStats.rawBackendError,
    adapterResolutionReason: llmStats.adapterResolutionReason,
  };
}

export function summarizeModeResults(
  mode: 'deterministic' | 'llm_assisted',
  requestedStatus: 'measured' | 'not_run_budget_locked',
  model: string | null,
  results: CaseEvaluationResult[],
  llmCallsExecuted: number
): ModeBenchmarkSummary {
  const total = results.length;
  const measuredResults = results.filter(
    (r) => r.executionStatus !== 'unexecuted_budget_exhausted'
  );
  const unexecutedCases = results.filter(
    (r) => r.executionStatus === 'unexecuted_budget_exhausted'
  );
  const providerFailures = measuredResults.filter(
    (r) => r.failureCategory === 'provider_failure'
  );
  const semanticFailures = measuredResults.filter(
    (r) => r.failureCategory === 'semantic_failure'
  );

  const status: ModeBenchmarkSummary['status'] =
    requestedStatus === 'not_run_budget_locked'
      ? 'not_run_budget_locked'
      : unexecutedCases.length > 0
        ? measuredResults.length === 0
          ? 'not_run_budget_locked'
          : 'partial_budget_exhausted'
        : 'measured';

  const categories: HeldOutCategory[] = [
    'basic_intent',
    'paraphrasing',
    'multiple_constraints',
    'browser_routing',
    'ambiguity',
    'asr_errors',
  ];

  const aggregateSlice = (items: CaseEvaluationResult[]) => {
    const measured = items.filter(
      (r) => r.executionStatus !== 'unexecuted_budget_exhausted'
    );
    const n = measured.length;
    if (n === 0) {
      return {
        routingAccuracy: 0,
        intentAccuracy: 0,
        constraintRecallMicro: 0,
        constraintRecallMacro: 0,
        domValidityGroundingRate: 0,
        targetGroundingAccuracy: 0,
        fullCasePassRate: 0,
        avgLatencyMs: 0,
        p50LatencyMs: 0,
        p95LatencyMs: 0,
        minLatencyMs: 0,
        maxLatencyMs: 0,
        llmInvocationRate: 0,
        totalInputTokens: 0,
        totalOutputTokens: 0,
        actualApiCostUsd: 0,
      };
    }
    const routingAccuracy = measured.filter((r) => r.routingAccurate).length / n;
    const intentAccuracy = measured.filter((r) => r.intentAccurate).length / n;
    const totalMatchedConstraints = measured.reduce((s, r) => s + r.constraintMatched, 0);
    const totalConstraints = measured.reduce((s, r) => s + r.constraintTotal, 0);
    const constraintRecallMicro =
      totalConstraints > 0 ? totalMatchedConstraints / totalConstraints : 1;
    const casesWithConstraints = measured.filter((r) => r.constraintTotal > 0);
    const constraintRecallMacro =
      casesWithConstraints.length > 0
        ? casesWithConstraints.reduce((s, r) => s + r.constraintRecall, 0) /
          casesWithConstraints.length
        : 1;
    const domValidityGroundingRate = measured.filter((r) => r.domValidityGrounded).length / n;
    const targetItems = measured.filter((r) => r.targetGroundingAccurate !== null);
    const targetGroundingAccuracy =
      targetItems.length > 0
        ? targetItems.filter((r) => r.targetGroundingAccurate === true).length / targetItems.length
        : 1;
    const fullCasePassRate = measured.filter((r) => r.fullCasePass).length / n;
    const latencies = measured.map((r) => r.latencyMs);
    const llmInvocationRate = measured.filter((r) => r.llmInvoked).length / n;
    const totalInputTokens = measured.reduce((s, r) => s + r.inputTokens, 0);
    const totalOutputTokens = measured.reduce((s, r) => s + r.outputTokens, 0);
    const actualApiCostUsd = Number(
      measured.reduce((s, r) => s + r.costUsd, 0).toFixed(8)
    );
    return {
      routingAccuracy: Number(routingAccuracy.toFixed(4)),
      intentAccuracy: Number(intentAccuracy.toFixed(4)),
      constraintRecallMicro: Number(constraintRecallMicro.toFixed(4)),
      constraintRecallMacro: Number(constraintRecallMacro.toFixed(4)),
      domValidityGroundingRate: Number(domValidityGroundingRate.toFixed(4)),
      targetGroundingAccuracy: Number(targetGroundingAccuracy.toFixed(4)),
      fullCasePassRate: Number(fullCasePassRate.toFixed(4)),
      avgLatencyMs: mean(latencies),
      p50LatencyMs: percentile(latencies, 50),
      p95LatencyMs: percentile(latencies, 95),
      minLatencyMs: Number(Math.min(...latencies).toFixed(2)),
      maxLatencyMs: Number(Math.max(...latencies).toFixed(2)),
      llmInvocationRate: Number(llmInvocationRate.toFixed(4)),
      totalInputTokens,
      totalOutputTokens,
      actualApiCostUsd,
    };
  };

  const overall = aggregateSlice(results);
  const byCategory: CategoryMetrics[] = categories.map((cat) => {
    const slice = results.filter((r) => r.category === cat);
    const measuredSlice = slice.filter(
      (r) => r.executionStatus !== 'unexecuted_budget_exhausted'
    );
    const agg = aggregateSlice(slice);
    const targetSlice = measuredSlice.filter((r) => r.targetGroundingAccurate !== null);
    return {
      category: cat,
      totalCases: slice.length,
      measuredCases: measuredSlice.length,
      unexecutedCases: slice.length - measuredSlice.length,
      routingAccuracy: agg.routingAccuracy,
      intentAccuracy: agg.intentAccuracy,
      constraintRecallMicro: agg.constraintRecallMicro,
      constraintRecallMacro: agg.constraintRecallMacro,
      domValidityGroundingRate: agg.domValidityGroundingRate,
      targetGroundingAccuracy:
        targetSlice.length > 0 ? agg.targetGroundingAccuracy : null,
      fullCasePassRate: agg.fullCasePassRate,
      providerFailureCount: measuredSlice.filter((r) => r.failureCategory === 'provider_failure').length,
      semanticFailureCount: measuredSlice.filter((r) => r.failureCategory === 'semantic_failure').length,
      avgLatencyMs: agg.avgLatencyMs,
      p50LatencyMs: agg.p50LatencyMs,
      p95LatencyMs: agg.p95LatencyMs,
      llmInvocationRate: agg.llmInvocationRate,
      totalInputTokens: agg.totalInputTokens,
      totalOutputTokens: agg.totalOutputTokens,
      actualApiCostUsd: agg.actualApiCostUsd,
    };
  });

  const primaryApiCallsExecuted = measuredResults.reduce((s, r) => s + r.primaryApiCalls, 0);
  const retryApiCallsExecuted = measuredResults.reduce((s, r) => s + r.retryApiCalls, 0);
  const llmInvokedMeasured = measuredResults.filter((r) => r.llmInvoked);
  const llmInvokedLatencies = llmInvokedMeasured.map((r) => r.latencyMs);
  const successfulLlmCases = measuredResults.filter(
    (r) => r.executionStatus === 'measured_llm_success'
  );
  const successfulLlmPassCount = successfulLlmCases.filter((r) => r.fullCasePass).length;
  const successfulLlmPassRate =
    successfulLlmCases.length > 0
      ? Number((successfulLlmPassCount / successfulLlmCases.length).toFixed(4))
      : 0;
  const semanticDenominator = measuredResults.filter(
    (r) => r.failureCategory !== 'provider_failure'
  );
  const passedCasesCount = measuredResults.filter((r) => r.fullCasePass).length;
  const fallbackPassOnProviderFailureCount = providerFailures.filter(
    (r) => r.fallbackPassOnProviderFailure
  ).length;
  const endToEndPassWithFallbackCount =
    passedCasesCount + fallbackPassOnProviderFailureCount;
  const endToEndPassRateWithFallback =
    measuredResults.length > 0
      ? Number((endToEndPassWithFallbackCount / measuredResults.length).toFixed(4))
      : 0;
  const semanticPassRateExcludingProviderFailures =
    semanticDenominator.length > 0
      ? Number((passedCasesCount / semanticDenominator.length).toFixed(4))
      : 0;
  const allCaseEndToEndPassCount = endToEndPassWithFallbackCount;
  const allCaseEndToEndPassRate =
    total > 0 ? Number((allCaseEndToEndPassCount / total).toFixed(4)) : 0;
  const executionStatusCounts = results.reduce<Partial<Record<ExecutionStatus, number>>>(
    (counts, result) => {
      counts[result.executionStatus] = (counts[result.executionStatus] ?? 0) + 1;
      return counts;
    },
    {}
  );

  const http200Latencies = successfulLlmCases
    .map((r) => r.upstreamInferenceLatencyMs ?? r.latencyMs)
    .filter((v) => Number.isFinite(v));
  const http200InferenceLatency: InferenceLatencySummary | undefined =
    http200Latencies.length > 0
      ? {
          count: http200Latencies.length,
          avgMs: mean(http200Latencies),
          p50Ms: percentile(http200Latencies, 50),
          p95Ms: percentile(http200Latencies, 95),
          minMs: Number(Math.min(...http200Latencies).toFixed(2)),
          maxMs: Number(Math.max(...http200Latencies).toFixed(2)),
        }
      : undefined;

  return {
    mode,
    status,
    model,
    totalCases: total,
    measuredCasesCount: measuredResults.length,
    unexecutedCasesCount: unexecutedCases.length,
    unexecutedCaseIds: unexecutedCases.map((u) => u.caseId),
    passedCasesCount,
    fallbackPassOnProviderFailureCount,
    endToEndPassWithFallbackCount,
    endToEndPassRateWithFallback,
    allCaseEndToEndPassCount,
    allCaseEndToEndPassRate,
    allCaseEndToEndFailureCount: Math.max(0, total - allCaseEndToEndPassCount),
    executionStatusCounts,
    providerFailureCount: providerFailures.length,
    semanticFailureCount: semanticFailures.length,
    semanticPassRateExcludingProviderFailures,
    ...overall,
    llmInvokedCasesCount: llmInvokedMeasured.length,
    llmInvokedAvgLatencyMs: mean(llmInvokedLatencies),
    llmInvokedP50LatencyMs: percentile(llmInvokedLatencies, 50),
    llmInvokedP95LatencyMs: percentile(llmInvokedLatencies, 95),
    successfulLlmCasesCount: successfulLlmCases.length,
    successfulLlmPassCount,
    successfulLlmPassRate,
    http200InferenceLatency,
    primaryApiCallsExecuted,
    retryApiCallsExecuted,
    llmCallsExecuted,
    byCategory,
    providerFailures,
    semanticFailures,
    unexecutedCases,
    failures: measuredResults.filter((r) => !r.fullCasePass),
    results,
  };
}

export async function probeProductionLlmGate(
  goal: string,
  snapshot: DomSnapshot
): Promise<{
  gateTriggered: boolean;
  gateTriggerPath: 'none' | 'resolveSemantic' | 'proposePlan';
  decision: IntentRoutingDecision;
}> {
  let gateTriggered = false;
  let gateTriggerPath: 'none' | 'resolveSemantic' | 'proposePlan' = 'none';
  const probeAdapter: LlmIntentAdapter = {
    name: 'offline-production-gate-probe',
    isMock: true,
    async proposePlan() {
      gateTriggered = true;
      gateTriggerPath = 'proposePlan';
      return null;
    },
    async resolveSemantic() {
      gateTriggered = true;
      gateTriggerPath = 'resolveSemantic';
      return null;
    },
  };
  const decision = await routeUserIntent(goal, snapshot, probeAdapter, 'en');
  return { gateTriggered, gateTriggerPath, decision };
}

export async function auditInvocationGate(
  dataset: HeldOutDatasetFile,
  detSummary?: ModeBenchmarkSummary
): Promise<InvocationGateAudit> {
  const det = detSummary ?? (await runDeterministicHeldOut(dataset));
  const cases: InvocationGateAuditCase[] = [];

  for (const c of dataset.cases) {
    const snapshot = dataset.snapshots[c.snapshotKey];
    if (!snapshot) {
      throw new Error(`Snapshot missing for case ${c.id}: ${c.snapshotKey}`);
    }
    const detRow = det.results.find((r) => r.caseId === c.id);
    if (!detRow) {
      throw new Error(`Deterministic result missing for case ${c.id}`);
    }
    const probe = await probeProductionLlmGate(c.goal, snapshot);
    cases.push({
      caseId: c.id,
      category: c.category,
      goal: c.goal,
      snapshotId: snapshot.snapshotId,
      deterministicPass: detRow.fullCasePass,
      gateTriggered: probe.gateTriggered,
      gateTriggerPath: probe.gateTriggerPath,
      deterministicConfidence: probe.decision.pagePlan?.confidence ?? null,
      deterministicRouteKind: detRow.actualRouteKind,
      expectedRouteKind: c.expectedRouteKind,
      deterministicFailureReasons: detRow.failureReasons,
    });
  }

  const incorrectDetTriggersLlm = cases.filter((x) => !x.deterministicPass && x.gateTriggered);
  const incorrectDetBypassesLlm = cases.filter((x) => !x.deterministicPass && !x.gateTriggered);
  const correctDetTriggersLlm = cases.filter((x) => x.deterministicPass && x.gateTriggered);
  const correctDetBypassesLlm = cases.filter((x) => x.deterministicPass && !x.gateTriggered);

  const triggeredTotal = incorrectDetTriggersLlm.length + correctDetTriggersLlm.length;
  const maxAchievableCorrectUnderGate = cases.length - incorrectDetBypassesLlm.length;
  const maxAchievableAccuracyUnderGate =
    cases.length > 0
      ? Number((maxAchievableCorrectUnderGate / cases.length).toFixed(4))
      : 0;

  return {
    totalCases: cases.length,
    gateTriggeredCount: triggeredTotal,
    gateBypassedCount: cases.length - triggeredTotal,
    incorrectDetTriggersLlmCount: incorrectDetTriggersLlm.length,
    incorrectDetBypassesLlmCount: incorrectDetBypassesLlm.length,
    correctDetTriggersLlmCount: correctDetTriggersLlm.length,
    correctDetBypassesLlmCount: correctDetBypassesLlm.length,
    maxAchievableCorrectUnderGate,
    maxAchievableAccuracyUnderGate,
    recommendedBudgetWithRetryHeadroom: {
      minimumPrimaryCalls: triggeredTotal,
      withFullFallbackRetryHeadroom: triggeredTotal * 2,
    },
    incorrectDetTriggersLlmCaseIds: incorrectDetTriggersLlm.map((x) => x.caseId),
    incorrectDetBypassesLlmCaseIds: incorrectDetBypassesLlm.map((x) => x.caseId),
    correctDetTriggersLlmCaseIds: correctDetTriggersLlm.map((x) => x.caseId),
    correctDetBypassesLlmCaseIds: correctDetBypassesLlm.map((x) => x.caseId),
    cases,
  };
}

export async function runDeterministicHeldOut(
  dataset: HeldOutDatasetFile
): Promise<ModeBenchmarkSummary> {
  const results: CaseEvaluationResult[] = [];
  for (const c of dataset.cases) {
    const snapshot = dataset.snapshots[c.snapshotKey];
    if (!snapshot) {
      throw new Error(`Snapshot missing for case ${c.id}: ${c.snapshotKey}`);
    }
    const t0 = performance.now();
    const decision = await routeUserIntent(c.goal, snapshot, undefined, 'en');
    const latencyMs = performance.now() - t0;
    const probe = await probeProductionLlmGate(c.goal, snapshot);
    const needFlag =
      probe.gateTriggered ||
      (decision.pagePlan ? evaluateLlmInvocationNeed(c.goal, decision.pagePlan, snapshot) : false);

    results.push(
      evaluateSingleDecision(c, snapshot, decision, 'deterministic', latencyMs, {
        invoked: false,
        decisionNeedFlag: needFlag,
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        executionStatus: 'measured_bypassed_gate',
        apiCallsExecuted: 0,
        primaryApiCalls: 0,
        retryApiCalls: 0,
      })
    );
  }
  return summarizeModeResults('deterministic', 'measured', null, results, 0);
}

export function parseRateLimitDurationMs(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const sec = Number.parseFloat(trimmed);
    return Number.isFinite(sec) && sec >= 0 ? Math.round(sec * 1000) : null;
  }
  const unitRe = /(\d+(?:\.\d+)?)\s*(ms|h|m|s)/gi;
  let totalMs = 0;
  let matched = false;
  for (const m of trimmed.matchAll(unitRe)) {
    const val = Number.parseFloat(m[1]);
    const unit = m[2].toLowerCase();
    if (!Number.isFinite(val) || val < 0) continue;
    matched = true;
    if (unit === 'ms') totalMs += val;
    else if (unit === 's') totalMs += val * 1000;
    else if (unit === 'm') totalMs += val * 60_000;
    else if (unit === 'h') totalMs += val * 3_600_000;
  }
  return matched ? Math.round(totalMs) : null;
}

export function parseRetryAfterHeaderMs(
  headers: Headers,
  nowMs: number
): number | null {
  const retryAfterMsRaw = headers.get('retry-after-ms');
  if (retryAfterMsRaw && /^\d+(?:\.\d+)?$/.test(retryAfterMsRaw.trim())) {
    const ms = Number.parseFloat(retryAfterMsRaw.trim());
    if (Number.isFinite(ms) && ms >= 0) return Math.round(ms);
  }
  const retryAfterRaw = headers.get('retry-after');
  if (!retryAfterRaw) return null;
  const trimmed = retryAfterRaw.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const sec = Number.parseFloat(trimmed);
    return Number.isFinite(sec) && sec >= 0 ? Math.round(sec * 1000) : null;
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, parsedDate - nowMs);
  }
  return parseRateLimitDurationMs(trimmed);
}

export function extractRetryHintFromBodyMs(bodyText: string): number | null {
  if (!bodyText) return null;
  const m = bodyText.match(/try\s+again\s+in\s+([0-9]+(?:\.[0-9]+)?\s*(?:ms|h|m|s)(?:\s*[0-9]+(?:\.[0-9]+)?\s*(?:ms|m|s))*)/i);
  if (!m?.[1]) return null;
  return parseRateLimitDurationMs(m[1]);
}

function parseNonNegIntHeader(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  const n = Number.parseInt(trimmed, 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function extractRateLimitHeaders(
  headers: Headers,
  nowMs: number
): ParsedRateLimitHeaders {
  return {
    limitRequests: parseNonNegIntHeader(headers.get('x-ratelimit-limit-requests')),
    remainingRequests: parseNonNegIntHeader(headers.get('x-ratelimit-remaining-requests')),
    resetRequestsMs: parseRateLimitDurationMs(headers.get('x-ratelimit-reset-requests')),
    limitTokens: parseNonNegIntHeader(headers.get('x-ratelimit-limit-tokens')),
    remainingTokens: parseNonNegIntHeader(headers.get('x-ratelimit-remaining-tokens')),
    resetTokensMs: parseRateLimitDurationMs(headers.get('x-ratelimit-reset-tokens')),
    retryAfterMs: parseRetryAfterHeaderMs(headers, nowMs),
  };
}

export class BenchmarkRateLimitController {
  public readonly enabled: boolean;
  public readonly minRequestIntervalMs: number;
  public readonly max429RetriesPerCase: number;
  public readonly base429BackoffMs: number;
  public readonly maxSingleBackoffMs: number;
  public readonly maxTotalPacingMs: number;
  public readonly safetyBufferMs: number;
  public readonly tokenSafetyBuffer: number;
  public readonly defaultEstimatedRequestTokens: number;
  private readonly sleepImpl: (ms: number) => Promise<void>;
  private readonly nowImpl: () => number;

  private lockChain: Promise<void> = Promise.resolve();
  private lastCallFinishedAtMs = 0;
  private lastHeaders: ParsedRateLimitHeaders | null = null;
  private lastHeadersAtMs = 0;
  private observedRequestTokens: number[] = [];
  private consecutive429AfterProactiveWait = 0;

  private proactiveSpacingWaitCount = 0;
  private proactiveHeaderWaitCount = 0;
  private rateLimit429ObservedCount = 0;
  private rateLimit429RetriesAttempted = 0;
  private rateLimit429RecoveredCount = 0;
  private totalPacingDelayMs = 0;
  private totalRetryBackoffMs = 0;

  constructor(opts: BenchmarkPacingOptions = {}, defaultEnabled = true) {
    this.enabled = opts.enabled ?? defaultEnabled;
    this.minRequestIntervalMs = opts.minRequestIntervalMs ?? 2500;
    this.max429RetriesPerCase = opts.max429RetriesPerCase ?? 3;
    this.base429BackoffMs = opts.base429BackoffMs ?? 4000;
    this.maxSingleBackoffMs = opts.maxSingleBackoffMs ?? 65_000;
    this.maxTotalPacingMs = opts.maxTotalPacingMs ?? 1_200_000;
    this.safetyBufferMs = opts.safetyBufferMs ?? 750;
    this.tokenSafetyBuffer = opts.tokenSafetyBuffer ?? 350;
    this.defaultEstimatedRequestTokens = opts.defaultEstimatedRequestTokens ?? 2500;
    this.sleepImpl =
      opts.sleepImpl ??
      ((ms: number) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms)));
    this.nowImpl = opts.nowImpl ?? (() => Date.now());
  }

  public async runSequential<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.lockChain;
    let release!: () => void;
    this.lockChain = new Promise<void>((res) => {
      release = res;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  public estimateRequestTokens(payloadBody: unknown, maxOutputTokens = 650): number {
    const bodyChars = typeof payloadBody === 'string' ? payloadBody.length : 0;
    const payloadEstimate =
      bodyChars > 0 ? Math.ceil(bodyChars / 3.4) + Math.min(maxOutputTokens, 500) : this.defaultEstimatedRequestTokens;
    if (this.observedRequestTokens.length === 0) {
      return Math.max(this.defaultEstimatedRequestTokens, payloadEstimate);
    }
    const recent = this.observedRequestTokens.slice(-5);
    const rollingMax = Math.max(...recent);
    const rollingAvg = recent.reduce((a, b) => a + b, 0) / recent.length;
    return Math.max(payloadEstimate, Math.ceil((rollingAvg + rollingMax) / 2));
  }

  public recordObservedUsage(totalTokens: number): void {
    if (Number.isFinite(totalTokens) && totalTokens > 0) {
      this.observedRequestTokens.push(Math.round(totalTokens));
      if (this.observedRequestTokens.length > 20) {
        this.observedRequestTokens.shift();
      }
    }
  }

  public computeProactiveWaitMs(estimatedTokens: number): {
    waitMs: number;
    spacingWaitMs: number;
    headerWaitMs: number;
  } {
    if (!this.enabled) {
      return { waitMs: 0, spacingWaitMs: 0, headerWaitMs: 0 };
    }
    const nowMs = this.nowImpl();
    const spacingWaitMs =
      this.lastCallFinishedAtMs > 0
        ? Math.max(0, this.lastCallFinishedAtMs + this.minRequestIntervalMs - nowMs)
        : 0;

    let headerWaitMs = 0;
    const h = this.lastHeaders;
    if (h && this.lastHeadersAtMs > 0) {
      const elapsedSinceHeaderMs = Math.max(0, nowMs - this.lastHeadersAtMs);

      if (
        h.remainingRequests !== null &&
        h.remainingRequests <= 1 &&
        h.resetRequestsMs !== null &&
        h.resetRequestsMs <= this.maxSingleBackoffMs
      ) {
        const reqResetWait = Math.max(
          0,
          this.lastHeadersAtMs + h.resetRequestsMs + this.safetyBufferMs - nowMs
        );
        headerWaitMs = Math.max(headerWaitMs, reqResetWait);
      }

      if (h.limitTokens !== null && h.remainingTokens !== null && h.limitTokens > 0) {
        const safetyMultiplier = this.consecutive429AfterProactiveWait > 0 ? 2 : 1;
        const neededTokens = estimatedTokens + this.tokenSafetyBuffer * safetyMultiplier;
        const minuteRatePerMs = h.limitTokens / 60_000;
        const usedTokens = Math.max(0, h.limitTokens - h.remainingTokens);
        const impliedRatePerMs =
          h.resetTokensMs !== null && h.resetTokensMs > 0 && usedTokens > 0
            ? usedTokens / h.resetTokensMs
            : minuteRatePerMs;
        const conservativeRatePerMs = Math.max(
          0.001,
          Math.min(impliedRatePerMs, minuteRatePerMs)
        );
        const projectedRemaining = Math.min(
          h.limitTokens,
          h.remainingTokens + elapsedSinceHeaderMs * conservativeRatePerMs
        );

        if (projectedRemaining < neededTokens) {
          const resetCapMs =
            h.resetTokensMs !== null
              ? Math.max(0, this.lastHeadersAtMs + h.resetTokensMs + this.safetyBufferMs - nowMs)
              : this.maxSingleBackoffMs;

          if (h.remainingTokens === 0 || this.consecutive429AfterProactiveWait > 0) {
            headerWaitMs = Math.max(
              headerWaitMs,
              Math.min(this.maxSingleBackoffMs, resetCapMs)
            );
          } else {
            const deficit = neededTokens - projectedRemaining;
            const deficitWaitMs = Math.ceil(deficit / conservativeRatePerMs) + this.safetyBufferMs;
            headerWaitMs = Math.max(
              headerWaitMs,
              Math.min(this.maxSingleBackoffMs, Math.min(deficitWaitMs, resetCapMs))
            );
          }
        }
      }
    }

    const remainingBudgetMs = Math.max(0, this.maxTotalPacingMs - this.totalPacingDelayMs);
    const rawWaitMs = Math.min(
      this.maxSingleBackoffMs,
      remainingBudgetMs,
      Math.max(spacingWaitMs, headerWaitMs)
    );
    return {
      waitMs: Math.max(0, Math.round(rawWaitMs)),
      spacingWaitMs: Math.round(spacingWaitMs),
      headerWaitMs: Math.round(headerWaitMs),
    };
  }

  public async waitBeforeAttempt(estimatedTokens: number): Promise<number> {
    const plan = this.computeProactiveWaitMs(estimatedTokens);
    if (plan.waitMs <= 0) return 0;
    if (plan.headerWaitMs >= plan.spacingWaitMs && plan.headerWaitMs > 0) {
      this.proactiveHeaderWaitCount += 1;
    } else if (plan.spacingWaitMs > 0) {
      this.proactiveSpacingWaitCount += 1;
    }
    await this.sleepImpl(plan.waitMs);
    this.totalPacingDelayMs += plan.waitMs;
    return plan.waitMs;
  }

  public recordResponse(status: number, headers: Headers): ParsedRateLimitHeaders {
    const nowMs = this.nowImpl();
    this.lastCallFinishedAtMs = nowMs;
    const parsed = extractRateLimitHeaders(headers, nowMs);
    const hasAnyRateHeader =
      parsed.limitRequests !== null ||
      parsed.remainingRequests !== null ||
      parsed.resetRequestsMs !== null ||
      parsed.limitTokens !== null ||
      parsed.remainingTokens !== null ||
      parsed.resetTokensMs !== null ||
      parsed.retryAfterMs !== null;
    if (hasAnyRateHeader) {
      this.lastHeaders = parsed;
      this.lastHeadersAtMs = nowMs;
    }
    if (status === 429) {
      this.rateLimit429ObservedCount += 1;
      this.consecutive429AfterProactiveWait += 1;
    } else if (status >= 200 && status < 300) {
      this.consecutive429AfterProactiveWait = 0;
    }
    return parsed;
  }

  public compute429Backoff(
    retryAttemptIndex: number,
    headers: ParsedRateLimitHeaders,
    bodyText: string,
    estimatedTokens: number
  ): { shouldRetry: boolean; waitMs: number; reason: string } {
    if (!this.enabled) {
      return { shouldRetry: false, waitMs: 0, reason: 'pacing_disabled' };
    }
    if (retryAttemptIndex >= this.max429RetriesPerCase) {
      return { shouldRetry: false, waitMs: 0, reason: 'max_retries_per_case_reached' };
    }
    if (
      headers.retryAfterMs !== null &&
      headers.retryAfterMs > this.maxSingleBackoffMs
    ) {
      return { shouldRetry: false, waitMs: 0, reason: 'retry_after_exceeds_bound' };
    }

    const bodyHintMs = extractRetryHintFromBodyMs(bodyText);
    if (bodyHintMs !== null && bodyHintMs > this.maxSingleBackoffMs) {
      return { shouldRetry: false, waitMs: 0, reason: 'body_retry_hint_exceeds_bound' };
    }

    const tokenResetHintMs =
      headers.resetTokensMs !== null &&
      headers.resetTokensMs <= this.maxSingleBackoffMs &&
      (headers.remainingTokens === null || headers.remainingTokens < estimatedTokens)
        ? headers.resetTokensMs
        : 0;
    const reqResetHintMs =
      headers.resetRequestsMs !== null &&
      headers.resetRequestsMs <= this.maxSingleBackoffMs &&
      headers.remainingRequests !== null &&
      headers.remainingRequests <= 1
        ? headers.resetRequestsMs
        : 0;

    const serverHintMs = Math.max(
      headers.retryAfterMs ?? 0,
      bodyHintMs ?? 0,
      tokenResetHintMs,
      reqResetHintMs
    );
    const jitterMs = (retryAttemptIndex * 173 + 120) % 350;
    const expBackoffMs = Math.min(
      this.maxSingleBackoffMs,
      this.base429BackoffMs * Math.pow(2, retryAttemptIndex) + jitterMs
    );
    const targetWaitMs = Math.min(
      this.maxSingleBackoffMs,
      Math.max(expBackoffMs, serverHintMs > 0 ? serverHintMs + this.safetyBufferMs : 0)
    );
    const remainingTotalBudget = Math.max(0, this.maxTotalPacingMs - this.totalPacingDelayMs);
    if (targetWaitMs > remainingTotalBudget) {
      return { shouldRetry: false, waitMs: 0, reason: 'total_pacing_budget_exhausted' };
    }
    return { shouldRetry: true, waitMs: Math.round(targetWaitMs), reason: 'retry_429_backoff' };
  }

  public async waitFor429Backoff(waitMs: number): Promise<void> {
    if (waitMs <= 0) return;
    this.rateLimit429RetriesAttempted += 1;
    await this.sleepImpl(waitMs);
    this.totalPacingDelayMs += waitMs;
    this.totalRetryBackoffMs += waitMs;
  }

  public record429Recovered(): void {
    this.rateLimit429RecoveredCount += 1;
  }

  public getTelemetry(): RunPacingTelemetry {
    return {
      pacingEnabled: this.enabled,
      concurrency: 1,
      minRequestIntervalMs: this.minRequestIntervalMs,
      max429RetriesPerCase: this.max429RetriesPerCase,
      maxSingleBackoffMs: this.maxSingleBackoffMs,
      proactiveSpacingWaitCount: this.proactiveSpacingWaitCount,
      proactiveHeaderWaitCount: this.proactiveHeaderWaitCount,
      rateLimit429ObservedCount: this.rateLimit429ObservedCount,
      rateLimit429RetriesAttempted: this.rateLimit429RetriesAttempted,
      rateLimit429RecoveredCount: this.rateLimit429RecoveredCount,
      totalPacingDelayMs: Math.round(this.totalPacingDelayMs),
      totalRetryBackoffMs: Math.round(this.totalRetryBackoffMs),
      lastObservedHeaders: this.lastHeaders ? { ...this.lastHeaders } : null,
    };
  }
}

export async function runLiveLlmAssistedHeldOut(
  dataset: HeldOutDatasetFile,
  maxLiveCalls: number,
  options: LiveBenchmarkOptions = {}
): Promise<ModeBenchmarkSummary> {
  if (!Number.isInteger(maxLiveCalls) || maxLiveCalls < 1) {
    throw new Error('Live semantic run requires explicit --max-live-calls=<N> with N >= 1.');
  }

  const baseConfig = loadBackendConfig(process.env);
  const requestedTimeoutMs = options.requestTimeoutMs ?? baseConfig.requestTimeoutMs;
  const effectiveRequestTimeoutMs = Math.max(
    MIN_LLM_TIMEOUT_MS,
    Math.min(MAX_LLM_TIMEOUT_MS, Math.round(requestedTimeoutMs))
  );
  const config: BackendConfig = {
    ...baseConfig,
    groqModel: options.groqModel ?? 'openai/gpt-oss-20b',
    groqApiKey: options.groqApiKey ?? baseConfig.groqApiKey,
    groqBaseUrl: options.groqBaseUrl ?? baseConfig.groqBaseUrl,
    structuredOutputMode: options.structuredOutputMode ?? baseConfig.structuredOutputMode,
    reasoningEffort: options.reasoningEffort ?? baseConfig.reasoningEffort,
    requestTimeoutMs: effectiveRequestTimeoutMs,
  };
  if (!config.groqApiKey) {
    throw new Error('GROQ_API_KEY is missing. Set GROQ_API_KEY in backend environment.');
  }

  const pacingEnabledDefault = !options.upstreamFetchImpl;
  const rateController = new BenchmarkRateLimitController(
    options.pacing ?? {},
    pacingEnabledDefault
  );
  const nowImpl = options.pacing?.nowImpl ?? (() => performance.now());
  const runStartMs = nowImpl();
  const baseUpstreamFetch = options.upstreamFetchImpl ?? fetch;
  const backendFetch = options.backendFetchImpl ?? fetch;
  let upstreamCallsExecuted = 0;

  const guard = new ServerRateAndSpendGuard(
    {
      ...config,
      rateLimitMaxRequests: Math.max(config.rateLimitMaxRequests, maxLiveCalls + 50),
      rateLimitWindowMs: 60_000,
      dailyRequestCap: Math.max(config.dailyRequestCap, maxLiveCalls + 50),
    },
    {
      nowImpl: options.pacing?.nowImpl,
      enforceUpstreamRateLimits: !rateController.enabled,
    }
  );

  const results: CaseEvaluationResult[] = [];
  for (const [caseIndex, c] of dataset.cases.entries()) {
    const snapshot = dataset.snapshots[c.snapshotKey];
    if (!snapshot) {
      throw new Error(`Snapshot missing for case ${c.id}: ${c.snapshotKey}`);
    }

    const caseContext = new CaseExecutionContext(c.id, caseIndex);
    const caseSignal = options.caseSignalFactory?.(c.id);
    let server: ReturnType<typeof createServer> | null = null;
    let backendAdapter: SecureBackendLlmAdapter | null = null;
    let decision: IntentRoutingDecision;
    let unexpectedError: unknown;

    const budgetedUpstreamFetch: typeof fetch = async (input, init) =>
      rateController.runSequential(async () => {
        if (caseContext.isSealed()) {
          throw createAbortError();
        }
        if (caseSignal?.aborted) {
          caseContext.markCancelled();
          throw createAbortError();
        }
        if (upstreamCallsExecuted >= maxLiveCalls) {
          throw new Error(caseContext.markBudgetBlocked(maxLiveCalls));
        }

        upstreamCallsExecuted += 1;
        caseContext.recordAttemptStart();
        const attemptStart = nowImpl();
        const composed = composeAbortSignal(config.requestTimeoutMs, init?.signal ?? caseSignal);
        const attemptInit: RequestInit = { ...init, signal: composed.signal };
        try {
          const response = await racePromiseWithAbortSignal(
            baseUpstreamFetch(input, attemptInit),
            composed.signal
          );
          const latencyMs = Math.max(0, nowImpl() - attemptStart);
          rateController.recordResponse(response.status, response.headers);
          caseContext.recordAttemptHttpResponse(response.status, latencyMs, {
            is429: response.status === 429,
          });
          return response;
        } catch (err) {
          const latencyMs = Math.max(0, nowImpl() - attemptStart);
          caseContext.recordAttemptFailure(
            latencyMs,
            err instanceof Error ? err.message : 'groq_fetch_error'
          );
          if (composed.isTimeoutAbort() || isTimeoutError(err)) {
            caseContext.setAdapterResolutionReason('timeout');
            throw createTimeoutError('Request timed out');
          }
          if (composed.isExternalAbort() || caseSignal?.aborted || isAbortError(err)) {
            caseContext.markCancelled();
            throw createAbortError();
          }
          throw err;
        } finally {
          composed.cleanup();
        }
      });

    const provider = new GroqIntentProvider(config, budgetedUpstreamFetch);
    const handler = createIntentBackendHandler({ config, provider, guard });
    server = createServer(async (req, res) => {
      await handler(req, res);
    });
    const srv = server as unknown as {
      requestTimeout?: number;
      setTimeout?: (ms: number) => void;
      closeAllConnections?: () => void;
    };
    srv.requestTimeout = 600_000;
    srv.setTimeout?.(600_000);

    await new Promise<void>((resolveListen) => {
      server!.listen(0, '127.0.0.1', () => resolveListen());
    });
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const endpointUrl = `http://127.0.0.1:${port}/v1/intent`;

    const backendTransport: BackendTransport = async (
      targetEndpointUrl,
      payload,
      timeoutMs,
      transportSignal
    ) => {
      const composed = composeAbortSignal(timeoutMs, transportSignal);
      try {
        const response = await racePromiseWithAbortSignal(
          backendFetch(targetEndpointUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Nudge-Timeout-Ms': String(timeoutMs),
            },
            body: JSON.stringify(payload),
            signal: composed.signal,
          }),
          composed.signal
        );
        if (!response.ok) {
          let errorCode = `backend_http_${response.status}`;
          let upstreamError: string | undefined;
          let bodyText = '';
          try {
            bodyText = await response.text();
            if (bodyText.trim().startsWith('{')) {
              const parsed = JSON.parse(bodyText) as { error?: unknown };
              if (typeof parsed.error === 'string' && parsed.error.trim()) {
                errorCode = parsed.error.trim();
                upstreamError = errorCode;
              }
            }
          } catch {
            // Preserve the HTTP status when the error body is unavailable.
          }
          if (response.status === 429) {
            throw new BackendHttpError(
              'backend_http_429',
              429,
              parseRetryAfterMs(response.headers) ?? undefined,
              upstreamError ?? bodyText
            );
          }
          if (response.status === 504) {
            throw createTimeoutError('backend_http_504');
          }
          throw new BackendHttpError(errorCode, response.status, undefined, upstreamError);
        }
        const envelope = (await response.json()) as SecureBackendResponseEnvelope;
        const inputTokens = envelope.usage?.inputTokens ?? 0;
        const outputTokens = envelope.usage?.outputTokens ?? 0;
        rateController.recordObservedUsage(inputTokens + outputTokens);
        caseContext.recordSuccessEnvelopeUsage(
          inputTokens,
          outputTokens,
          estimateUsageCostUsd(envelope.model ?? config.groqModel, inputTokens, outputTokens)
        );
        return envelope;
      } catch (err) {
        if (composed.isTimeoutAbort() || isTimeoutError(err)) {
          caseContext.setAdapterResolutionReason('timeout');
          throw createTimeoutError('Request timed out');
        }
        if (composed.isExternalAbort() || caseSignal?.aborted || isAbortError(err)) {
          caseContext.markCancelled();
          throw createAbortError();
        }
        throw err;
      } finally {
        composed.cleanup();
      }
    };
    const createBackendAdapter = () =>
      new SecureBackendLlmAdapter(
        {
          ...DEFAULT_LLM_BACKEND_POLICY,
          liveCallsEnabled: true,
          userConsentGranted: true,
          backendProxyUrl: endpointUrl,
          minIntervalMs: 0,
          dailyRequestCap: Math.max(1000, maxLiveCalls + 50),
          requestTimeoutMs: config.requestTimeoutMs,
        },
        backendTransport
      );
    backendAdapter = createBackendAdapter();

    const observedAdapter: LlmIntentAdapter = {
      name: backendAdapter.name,
      isMock: backendAdapter.isMock,
      getLastResolutionStatus: () => backendAdapter!.getLastResolutionStatus(),
      async proposePlan(req) {
        caseContext.markGateTriggered();
        return backendAdapter!.proposePlan(req);
      },
      async resolveSemantic(req) {
        caseContext.markGateTriggered();
        return backendAdapter!.resolveSemantic(req);
      },
    };

    try {
      const t0 = nowImpl();
      const probe = await probeProductionLlmGate(c.goal, snapshot);
      if (probe.gateTriggered) {
        caseContext.markGateTriggered();
        if (rateController.enabled && upstreamCallsExecuted < maxLiveCalls && !caseSignal?.aborted) {
          const pacingPayload = buildSecureBackendRequest(
            {
              rawGoal: c.goal,
              catalog: redactDomSnapshotForLLM(snapshot),
            },
            {
              ...DEFAULT_LLM_BACKEND_POLICY,
              maxCatalogActions: config.maxCatalogActions,
              maxOutputTokens: config.maxOutputTokens,
              requestTimeoutMs: config.requestTimeoutMs,
            }
          );
          const estimatedTokens = rateController.estimateRequestTokens(
            JSON.stringify(pacingPayload),
            config.maxOutputTokens
          );
          const tPacing0 = nowImpl();
          const waitMs = await rateController.waitBeforeAttempt(estimatedTokens);
          const actualWallMs = waitMs > 0 ? Math.max(0, nowImpl() - tPacing0) : 0;
          caseContext.addPacingDelay(waitMs, actualWallMs);
        }
      }

      let external429Retries = 0;
      while (true) {
        if (caseSignal?.aborted) {
          caseContext.markCancelled();
          throw createAbortError();
        }
        try {
          decision = await routeUserIntent(c.goal, snapshot, observedAdapter, 'en', {
            signal: caseSignal,
            timeoutMs: config.requestTimeoutMs,
          });
        } catch (err) {
          const status = backendAdapter.getLastResolutionStatus();
          caseContext.setAdapterResolutionReason(status?.reason);
          if (isAbortError(err) || caseSignal?.aborted) {
            caseContext.markCancelled();
          } else if (isTimeoutError(err)) {
            caseContext.setAdapterResolutionReason('timeout');
          } else {
            caseContext.setLocalBackendError(err instanceof Error ? err.message : 'backend_transport_error');
          }
          if (isAbortError(err) || caseSignal?.aborted) {
            throw err;
          }
          decision = await routeUserIntent(c.goal, snapshot, undefined, 'en');
        }

        const status = backendAdapter.getLastResolutionStatus();
        caseContext.setAdapterResolutionReason(status?.fallbackActive ? status.reason : undefined);
        if (
          !status?.fallbackActive ||
          (status.reason !== 'rate_limited' && status.reason !== 'cooldown_active') ||
          caseContext.getRateLimit429Count() <= external429Retries ||
          external429Retries >= rateController.max429RetriesPerCase ||
          upstreamCallsExecuted >= maxLiveCalls
        ) {
          break;
        }

        const retryHeaders: ParsedRateLimitHeaders = {
          limitRequests: null,
          remainingRequests: null,
          resetRequestsMs: null,
          limitTokens: null,
          remainingTokens: null,
          resetTokensMs: null,
          retryAfterMs: status.retryAfterMs ?? null,
        };
        const backoff = rateController.compute429Backoff(
          external429Retries,
          retryHeaders,
          '',
          rateController.defaultEstimatedRequestTokens
        );
        if (!backoff.shouldRetry || upstreamCallsExecuted >= maxLiveCalls) break;
        const tBackoff0 = nowImpl();
        await rateController.waitFor429Backoff(backoff.waitMs);
        caseContext.addPacingDelay(
          backoff.waitMs,
          backoff.waitMs > 0 ? Math.max(0, nowImpl() - tBackoff0) : 0
        );
        external429Retries += 1;
        // The benchmark backoff has elapsed even when tests use a synthetic clock;
        // use a fresh adapter guard so its wall-clock cooldown cannot hide the retry.
        backendAdapter = createBackendAdapter();
      }

      const finalAdapterStatus = backendAdapter.getLastResolutionStatus();
      if (
        caseContext.getRateLimit429Count() > 0 &&
        !caseContext.hasRecorded429Recovery() &&
        finalAdapterStatus?.fallbackActive !== true
      ) {
        rateController.record429Recovered();
        caseContext.mark429RecoveryRecorded();
      }
      const telemetry = caseContext.seal();
      const wallCaseMs = Math.max(0, nowImpl() - t0);
      const apiLatencyExcludingPacingMs = Math.max(
        0,
        wallCaseMs - telemetry.actualPacingWallMs
      );
      const adapterStatus = finalAdapterStatus;
      const adapterFallback =
        telemetry.gateTriggered &&
        adapterStatus?.fallbackActive === true &&
        telemetry.upstreamAttempts === 0;
      const rawError =
        telemetry.upstreamError ??
        telemetry.localBackendError ??
        (adapterStatus?.fallbackActive
          ? `adapter_${adapterStatus.reason ?? 'fallback'}`
          : adapterFallback
            ? `adapter_${adapterStatus?.reason ?? 'fallback'}`
            : undefined);

      let executionStatus: ExecutionStatus;
      if (!telemetry.gateTriggered) {
        executionStatus = 'measured_bypassed_gate';
      } else if (
        telemetry.budgetBlockedBeforeFirstCall &&
        telemetry.upstreamAttempts === 0 &&
        upstreamCallsExecuted >= maxLiveCalls
      ) {
        executionStatus = 'unexecuted_budget_exhausted';
      } else if (telemetry.cancelled || telemetry.adapterResolutionReason === 'cancelled') {
        executionStatus = 'measured_cancellation';
      } else if (telemetry.adapterResolutionReason === 'timeout') {
        executionStatus = 'measured_timeout';
      } else if (
        adapterStatus?.fallbackActive &&
        (telemetry.upstreamAttempts === 0 ||
          adapterStatus.reason === 'rate_limited' ||
          adapterStatus.reason === 'cooldown_active')
      ) {
        executionStatus = 'measured_adapter_fallback';
      } else if (telemetry.upstreamAttempts > 0 && rawError) {
        executionStatus = 'measured_provider_failure';
      } else {
        executionStatus = 'measured_llm_success';
      }

      const invoked =
        executionStatus === 'measured_llm_success' ||
        executionStatus === 'measured_provider_failure';
      const evaluated = evaluateSingleDecision(
        c,
        snapshot,
        decision,
        'llm_assisted',
        apiLatencyExcludingPacingMs,
        {
          invoked,
          decisionNeedFlag: telemetry.gateTriggered,
          inputTokens: telemetry.inputTokens,
          outputTokens: telemetry.outputTokens,
          costUsd: telemetry.costUsd,
          rawBackendError: rawError,
          executionStatus,
          adapterResolutionReason: telemetry.adapterResolutionReason,
          apiCallsExecuted: telemetry.upstreamAttempts,
          primaryApiCalls: telemetry.primaryCalls,
          retryApiCalls: telemetry.retryCalls,
        }
      );
      const upstreamInferenceLatencyMs =
        telemetry.lastSuccessAttemptLatencyMs !== null
          ? Number(telemetry.lastSuccessAttemptLatencyMs.toFixed(2))
          : telemetry.upstreamAttemptLatenciesMs.length > 0
            ? Number(
                telemetry.upstreamAttemptLatenciesMs.reduce((a, b) => a + b, 0).toFixed(2)
              )
            : 0;
      results.push({
        ...evaluated,
        pacingDelayMs: Math.round(telemetry.pacingDelayMs),
        upstreamInferenceLatencyMs,
        rateLimit429Count: telemetry.rateLimit429Count,
      });

      if (rateController.enabled && telemetry.gateTriggered) {
        const headers = rateController.getTelemetry().lastObservedHeaders;
        console.log(
          `[semantic-benchmark] ${c.id} status=${executionStatus} calls=${upstreamCallsExecuted}/${maxLiveCalls} inf=${evaluated.latencyMs}ms pace=${Math.round(telemetry.pacingDelayMs)}ms 429s=${telemetry.rateLimit429Count} remTok=${headers?.remainingTokens ?? 'n/a'}`
        );
      }
    } catch (err) {
      unexpectedError = err;
      if (isAbortError(err) || caseSignal?.aborted) {
        caseContext.markCancelled();
      } else if (isTimeoutError(err)) {
        caseContext.setAdapterResolutionReason('timeout');
      } else {
        caseContext.setLocalBackendError(err instanceof Error ? err.message : 'benchmark_case_error');
      }
      if (isAbortError(err) || caseSignal?.aborted) {
        decision = await routeUserIntent(c.goal, snapshot, undefined, 'en');
      } else {
        throw err;
      }
    } finally {
      caseContext.seal();
      srv.closeAllConnections?.();
      server.close();
    }

    if (unexpectedError) {
      const telemetry = caseContext.seal();
      const executionStatus: ExecutionStatus = telemetry.cancelled
        ? 'measured_cancellation'
        : telemetry.adapterResolutionReason === 'timeout'
          ? 'measured_timeout'
          : 'measured_provider_failure';
      const evaluated = evaluateSingleDecision(
        c,
        snapshot,
        decision,
        'llm_assisted',
        0,
        {
          invoked: telemetry.upstreamAttempts > 0,
          decisionNeedFlag: telemetry.gateTriggered,
          inputTokens: telemetry.inputTokens,
          outputTokens: telemetry.outputTokens,
          costUsd: telemetry.costUsd,
          rawBackendError: telemetry.localBackendError,
          executionStatus,
          adapterResolutionReason: telemetry.adapterResolutionReason,
          apiCallsExecuted: telemetry.upstreamAttempts,
          primaryApiCalls: telemetry.primaryCalls,
          retryApiCalls: telemetry.retryCalls,
        }
      );
      results.push({
        ...evaluated,
        pacingDelayMs: Math.round(telemetry.pacingDelayMs),
        upstreamInferenceLatencyMs: 0,
        rateLimit429Count: telemetry.rateLimit429Count,
      });
    }
  }

  const summary = summarizeModeResults(
    'llm_assisted',
    'measured',
    config.groqModel,
    results,
    upstreamCallsExecuted
  );
  const rateLimitTelemetry = rateController.getTelemetry();
  return {
    ...summary,
    totalElapsedBenchmarkMs: Number(Math.max(0, nowImpl() - runStartMs).toFixed(2)),
    totalPacingDelayMs: rateLimitTelemetry.totalPacingDelayMs,
    rateLimitTelemetry,
    effectiveProviderConfig: buildEffectiveProviderConfig(config),
  };
}

export function buildPerCaseComparison(
  detSummary: ModeBenchmarkSummary,
  llmSummary: ModeBenchmarkSummary | null
): PerCaseComparisonRow[] {
  const llmById = new Map((llmSummary?.results ?? []).map((r) => [r.caseId, r]));
  return detSummary.results.map((det) => {
    const llm = llmById.get(det.caseId) ?? null;
    let outcomeDelta: PerCaseComparisonRow['outcomeDelta'] = 'not_run';
    if (llm) {
      if (llm.executionStatus === 'unexecuted_budget_exhausted') {
        outcomeDelta = 'unexecuted_budget_exhausted';
      } else if (llm.failureCategory === 'provider_failure') {
        outcomeDelta = 'provider_failure';
      } else if (!det.fullCasePass && llm.fullCasePass) {
        outcomeDelta = 'fixed_by_llm';
      } else if (det.fullCasePass && !llm.fullCasePass) {
        outcomeDelta = 'regressed_by_llm';
      } else if (det.fullCasePass && llm.fullCasePass) {
        outcomeDelta =
          llm.executionStatus === 'measured_bypassed_gate'
            ? 'still_pass_bypassed_gate'
            : 'still_pass_with_llm';
      } else {
        outcomeDelta =
          llm.executionStatus === 'measured_bypassed_gate'
            ? 'still_fail_bypassed_gate'
            : 'still_fail_with_llm';
      }
    }

    return {
      caseId: det.caseId,
      category: det.category,
      goal: det.goal,
      gateTriggered: det.llmDecisionNeedFlag,
      deterministic: {
        routeKind: det.actualRouteKind,
        taskFamily: det.actualTaskFamily,
        fullCasePass: det.fullCasePass,
        latencyMs: det.latencyMs,
        failureReasons: det.failureReasons,
      },
      llmAssisted: llm
        ? {
            executionStatus: llm.executionStatus,
            failureCategory: llm.failureCategory,
            routeKind: llm.actualRouteKind,
            taskFamily: llm.actualTaskFamily,
            fullCasePass: llm.fullCasePass,
            fallbackPassOnProviderFailure: llm.fallbackPassOnProviderFailure,
            apiCallsExecuted: llm.apiCallsExecuted,
            primaryApiCalls: llm.primaryApiCalls,
            retryApiCalls: llm.retryApiCalls,
            latencyMs: llm.latencyMs,
            pacingDelayMs: llm.pacingDelayMs ?? 0,
            upstreamInferenceLatencyMs: llm.upstreamInferenceLatencyMs ?? llm.latencyMs,
            rateLimit429Count: llm.rateLimit429Count ?? 0,
            inputTokens: llm.inputTokens,
            outputTokens: llm.outputTokens,
            costUsd: llm.costUsd,
            failureReasons: llm.failureReasons,
            rawBackendError: llm.rawBackendError,
            adapterResolutionReason: llm.adapterResolutionReason,
          }
        : null,
      outcomeDelta,
    };
  });
}

function pct(v: number | null): string {
  if (v === null) return 'N/A';
  return `${(v * 100).toFixed(1)}%`;
}

function formatSec(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return 'N/A';
  return `${ms.toFixed(2)} ms (${(ms / 1000).toFixed(2)} s)`;
}

export function renderMarkdownReport(report: SemanticBenchmarkReport): string {
  const lines: string[] = [];
  lines.push(`# ${report.benchmarkName}`);
  lines.push('');
  lines.push(`- Generated: \`${report.generatedAt}\``);
  lines.push(`- Dataset Version: \`${report.datasetVersion}\` (Frozen: \`${report.datasetFrozenAt}\`)`);
  lines.push(`- Dataset SHA-256 Lock Verified: \`${report.lockVerified}\` (\`${report.datasetSha256}\`)`);
  lines.push(`- Target Groq Model: \`${report.targetModel}\``);
  lines.push(`- Prompts Modified After Freeze: \`${report.promptsModifiedAfterFreeze}\``);
  lines.push(`- Run Mode: \`${report.runMode}\` | Approved Live Call Budget: \`${report.maxLiveCallsApproved}\` | Upstream Live Calls Executed: \`${report.liveCallsExecuted}\``);
  if (report.totalElapsedBenchmarkMs !== undefined) {
    lines.push(`- Total Elapsed Benchmark Time: \`${formatSec(report.totalElapsedBenchmarkMs)}\``);
  }
  lines.push('');

  if (report.provenance) {
    lines.push('## Reproducibility Provenance');
    lines.push('');
    lines.push(`- Dataset hash: \`${report.provenance.datasetHash}\``);
    lines.push(`- Benchmark hash: \`${report.provenance.benchmarkHash}\``);
    lines.push(`- Source hashes recorded: \`${Object.keys(report.provenance.sourceHashes).length}\``);
    lines.push(`- Prompt hashes recorded: \`${Object.keys(report.provenance.promptHashes).length}\``);
    if (report.provenance.effectiveProviderConfig) {
      const cfg = report.provenance.effectiveProviderConfig;
      lines.push(`- Effective provider config (non-secret): model=\`${cfg.model}\`, structuredOutput=\`${cfg.structuredOutputMode}\`, reasoningEffort=\`${cfg.reasoningEffort}\`, maxOutputTokens=\`${cfg.maxOutputTokens}\`, requestTimeoutMs=\`${cfg.requestTimeoutMs}\`, rateLimitMaxRequests=\`${cfg.rateLimitMaxRequests}\`, rateLimitWindowMs=\`${cfg.rateLimitWindowMs}\``);
    } else {
      lines.push('- Effective provider config: `not used in offline mode`');
    }
    lines.push('');
  }

  const det = report.deterministic;
  const llm = report.llmAssisted;
  const audit = report.invocationGateAudit;

  lines.push('## Mode Comparison');
  lines.push('');
  lines.push('| Metric | Deterministic-Only | LLM-Assisted |');
  lines.push('|---|---|---|');
  lines.push(`| Status | ${det.status} | ${llm ? llm.status : 'not_run_budget_locked'} |`);
  lines.push(`| Model | none | ${llm?.model ?? `${report.targetModel} (pending explicit live budget approval)`} |`);
  lines.push(`| Measured Cases / Unexecuted | ${det.measuredCasesCount}/${det.totalCases} / ${det.unexecutedCasesCount} | ${llm ? `${llm.measuredCasesCount}/${llm.totalCases} / ${llm.unexecutedCasesCount}` : 'NOT RUN'} |`);
  lines.push(`| Intent Accuracy | ${pct(det.intentAccuracy)} | ${llm ? pct(llm.intentAccuracy) : 'NOT RUN'} |`);
  lines.push(`| Constraint Recall (micro / macro) | ${pct(det.constraintRecallMicro)} / ${pct(det.constraintRecallMacro)} | ${llm ? `${pct(llm.constraintRecallMicro)} / ${pct(llm.constraintRecallMacro)}` : 'NOT RUN'} |`);
  lines.push(`| Routing Accuracy | ${pct(det.routingAccuracy)} | ${llm ? pct(llm.routingAccuracy) : 'NOT RUN'} |`);
  lines.push(`| Full-Case Pass Rate (Measured Semantic Accuracy) | ${pct(det.fullCasePassRate)} (${det.passedCasesCount}/${det.measuredCasesCount}) | ${llm ? `${pct(llm.fullCasePassRate)} (${llm.passedCasesCount}/${llm.measuredCasesCount})` : 'NOT RUN'} |`);
  lines.push(`| End-to-End Pass Rate (Measured Cases, incl. Deterministic Fallback) | ${pct(det.endToEndPassRateWithFallback)} (${det.endToEndPassWithFallbackCount}/${det.measuredCasesCount}) | ${llm ? `${pct(llm.endToEndPassRateWithFallback)} (${llm.endToEndPassWithFallbackCount}/${llm.measuredCasesCount})` : 'NOT RUN'} |`);
  lines.push(`| End-to-End Pass Rate (All Cases, skipped/unexecuted counted as failures) | ${pct(det.allCaseEndToEndPassRate)} (${det.allCaseEndToEndPassCount}/${det.totalCases}) | ${llm ? `${pct(llm.allCaseEndToEndPassRate)} (${llm.allCaseEndToEndPassCount}/${llm.totalCases})` : 'NOT RUN'} |`);
  lines.push(`| Successful LLM Response Accuracy (HTTP 200 Only) | N/A | ${llm ? `${pct(llm.successfulLlmPassRate)} (${llm.successfulLlmPassCount}/${llm.successfulLlmCasesCount})` : 'NOT RUN'} |`);
  lines.push(`| Provider Failures / Deterministic Fallback Passes / Semantic Failures | 0 / 0 / ${det.semanticFailureCount} | ${llm ? `${llm.providerFailureCount} / ${llm.fallbackPassOnProviderFailureCount} / ${llm.semanticFailureCount} (semantic pass excl. provider errors: ${pct(llm.semanticPassRateExcludingProviderFailures)})` : 'NOT RUN'} |`);
  lines.push(`| Grounding Accuracy (Target / DOM Validity) | ${pct(det.targetGroundingAccuracy)} / ${pct(det.domValidityGroundingRate)} | ${llm ? `${pct(llm.targetGroundingAccuracy)} / ${pct(llm.domValidityGroundingRate)}` : 'NOT RUN'} |`);
  lines.push(`| API Inference Latency Excl. Pacing — All Cases (mean / p50 / p95 ms) | ${det.avgLatencyMs} / ${det.p50LatencyMs} / ${det.p95LatencyMs} ms | ${llm ? `${llm.avgLatencyMs} / ${llm.p50LatencyMs} / ${llm.p95LatencyMs} ms` : 'NOT RUN'} |`);
  lines.push(`| API Inference Latency Excl. Pacing — Invoked Subset (mean / p50 / p95 ms) | N/A | ${llm ? `${llm.llmInvokedAvgLatencyMs} / ${llm.llmInvokedP50LatencyMs} / ${llm.llmInvokedP95LatencyMs} ms (${llm.llmInvokedCasesCount} cases)` : 'NOT RUN'} |`);
  lines.push(`| Pure HTTP 200 Upstream Inference Latency (mean / p50 / p95 / min / max ms) | N/A | ${llm?.http200InferenceLatency ? `${llm.http200InferenceLatency.avgMs} / ${llm.http200InferenceLatency.p50Ms} / ${llm.http200InferenceLatency.p95Ms} / ${llm.http200InferenceLatency.minMs} / ${llm.http200InferenceLatency.maxMs} ms (${llm.http200InferenceLatency.count} calls)` : 'N/A'} |`);
  lines.push(`| Benchmark Pacing Delay Total / Total Elapsed Run Time | 0 ms / N/A | ${llm ? `${llm.totalPacingDelayMs ?? 0} ms / ${formatSec(report.totalElapsedBenchmarkMs ?? llm.totalElapsedBenchmarkMs)}` : 'NOT RUN'} |`);
  lines.push(`| Production Gate Trigger Rate / API Calls | 0.0% (0 calls; ${audit.gateTriggeredCount}/${audit.totalCases} gated) | ${llm ? `${pct(llm.llmInvocationRate)} (${llm.llmInvokedCasesCount}/${llm.measuredCasesCount} cases, ${llm.llmCallsExecuted} API calls: ${llm.primaryApiCallsExecuted} primary + ${llm.retryApiCallsExecuted} retry)` : 'NOT RUN'} |`);
  lines.push(`| Actual API Cost (USD) | $0.000000 | ${llm ? `$${llm.actualApiCostUsd.toFixed(6)} (${llm.totalInputTokens} in / ${llm.totalOutputTokens} out)` : '$0.000000 (0 calls)'} |`);
  lines.push('');
  if (llm) {
    lines.push(`- Execution status counts (all cases): \`${JSON.stringify(llm.executionStatusCounts)}\``);
    lines.push(`- All-case end-to-end failures (including skipped/unexecuted): \`${llm.allCaseEndToEndFailureCount}/${llm.totalCases}\``);
    lines.push('');
  }

  if (llm?.rateLimitTelemetry) {
    const rt = llm.rateLimitTelemetry;
    lines.push('## Benchmark Rate-Limit Pacing Telemetry (Benchmark-Only)');
    lines.push('');
    lines.push(`- Pacing Enabled: \`${rt.pacingEnabled}\` | Concurrency: \`${rt.concurrency}\` | Conservative Min Spacing: \`${rt.minRequestIntervalMs} ms\` | Max 429 Retries/Case: \`${rt.max429RetriesPerCase}\` | Max Single Backoff: \`${rt.maxSingleBackoffMs} ms\``);
    lines.push(`- Proactive Spacing Waits: \`${rt.proactiveSpacingWaitCount}\` | Proactive Header Quota Waits: \`${rt.proactiveHeaderWaitCount}\` | Total Pacing Delay: \`${formatSec(rt.totalPacingDelayMs)}\``);
    lines.push(`- HTTP 429 Observed: \`${rt.rateLimit429ObservedCount}\` | 429 Retries Attempted (Counted in Cap): \`${rt.rateLimit429RetriesAttempted}\` | 429 Cases Recovered: \`${rt.rateLimit429RecoveredCount}\` | Retry Backoff Delay: \`${formatSec(rt.totalRetryBackoffMs)}\``);
    if (rt.lastObservedHeaders) {
      const h = rt.lastObservedHeaders;
      lines.push(`- Last Observed Rate-Limit Headers: \`requests=${h.remainingRequests ?? 'n/a'}/${h.limitRequests ?? 'n/a'} (reset=${h.resetRequestsMs ?? 'n/a'}ms)\`, \`tokens=${h.remainingTokens ?? 'n/a'}/${h.limitTokens ?? 'n/a'} (reset=${h.resetTokensMs ?? 'n/a'}ms)\`, \`retryAfter=${h.retryAfterMs ?? 'n/a'}ms\``);
    }
    lines.push('');
  }

  lines.push('## Production Invocation Gate Audit (Exact `routeUserIntent` Probe, 0 Live Calls)');
  lines.push('');
  lines.push('| Gate Quadrant | Count | Case IDs |');
  lines.push('|---|---|---|');
  lines.push(`| Incorrect deterministic -> Triggers LLM | ${audit.incorrectDetTriggersLlmCount}/${audit.totalCases} | ${audit.incorrectDetTriggersLlmCaseIds.join(', ') || 'none'} |`);
  lines.push(`| Incorrect deterministic -> Bypasses LLM (Blocked Ceiling) | ${audit.incorrectDetBypassesLlmCount}/${audit.totalCases} | ${audit.incorrectDetBypassesLlmCaseIds.join(', ') || 'none'} |`);
  lines.push(`| Correct deterministic -> Triggers LLM | ${audit.correctDetTriggersLlmCount}/${audit.totalCases} | ${audit.correctDetTriggersLlmCaseIds.join(', ') || 'none'} |`);
  lines.push(`| Correct deterministic -> Bypasses LLM | ${audit.correctDetBypassesLlmCount}/${audit.totalCases} | ${audit.correctDetBypassesLlmCaseIds.join(', ') || 'none'} |`);
  lines.push('');
  lines.push(`- **Maximum Achievable Accuracy Under Current Gate**: \`${pct(audit.maxAchievableAccuracyUnderGate)}\` (\`${audit.maxAchievableCorrectUnderGate}/${audit.totalCases}\` cases — computed as \`totalCases - incorrectDetBypassesLlm\`, assuming an oracle LLM fixes all triggered failures without regressing triggered passes; \`${audit.incorrectDetBypassesLlmCount}\` incorrect deterministic cases never invoke the LLM under the current gate).`);
  lines.push(`- **Exact Live Budget Required**: \`${audit.recommendedBudgetWithRetryHeadroom.minimumPrimaryCalls}\` minimum primary API calls (1 per triggered case; up to \`${audit.recommendedBudgetWithRetryHeadroom.withFullFallbackRetryHeadroom}\` requests if every call needed a \`json_schema -> json_object\` fallback retry).`);
  lines.push('');

  lines.push('## Deterministic Breakdown by Category');
  lines.push('');
  lines.push('| Category | N | Intent Acc | Constraint Recall | Routing Acc | Target Grounding | Full Pass | Avg Latency |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const cat of det.byCategory) {
    lines.push(
      `| ${cat.category} | ${cat.totalCases} | ${pct(cat.intentAccuracy)} | ${pct(cat.constraintRecallMicro)} | ${pct(cat.routingAccuracy)} | ${pct(cat.targetGroundingAccuracy)} | ${pct(cat.fullCasePassRate)} | ${cat.avgLatencyMs} ms |`
    );
  }
  lines.push('');

  if (llm) {
    lines.push('## LLM-Assisted Breakdown by Category (Measured Cases Only)');
    lines.push('');
    lines.push('| Category | Measured/Total | Intent Acc | Constraint Recall | Routing Acc | Target Grounding | Strict Pass | End-to-End w/ Fallback | Prov/Sem Fails | LLM Invoke | Avg Inf Latency (excl. pacing) | Cost (USD) |');
    lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const cat of llm.byCategory) {
      const catResults = llm.results.filter(
        (r) => r.category === cat.category && r.executionStatus !== 'unexecuted_budget_exhausted'
      );
      const catEndToEndPasses = catResults.filter(
        (r) => r.fullCasePass || r.fallbackPassOnProviderFailure
      ).length;
      const catEndToEndRate =
        catResults.length > 0 ? catEndToEndPasses / catResults.length : 0;
      lines.push(
        `| ${cat.category} | ${cat.measuredCases}/${cat.totalCases} | ${pct(cat.intentAccuracy)} | ${pct(cat.constraintRecallMicro)} | ${pct(cat.routingAccuracy)} | ${pct(cat.targetGroundingAccuracy)} | ${pct(cat.fullCasePassRate)} | ${pct(catEndToEndRate)} (${catEndToEndPasses}/${catResults.length}) | ${cat.providerFailureCount}/${cat.semanticFailureCount} | ${pct(cat.llmInvocationRate)} | ${cat.avgLatencyMs} ms | $${cat.actualApiCostUsd.toFixed(6)} |`
      );
    }
    lines.push('');
  }

  lines.push('## Per-Case Deterministic vs LLM-Assisted Comparison');
  lines.push('');
  lines.push('| Case | Category | Gate | Det Pass | LLM Status | LLM Pass | API Calls (P+R) | Inf Latency (ms) | Pace Wait (ms) | Tokens (in/out) | Cost (USD) | Outcome |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const row of report.perCaseComparison) {
    const l = row.llmAssisted;
    lines.push(
      `| ${row.caseId} | ${row.category} | ${row.gateTriggered ? 'TRIGGER' : 'BYPASS'} | ${row.deterministic.fullCasePass ? 'PASS' : 'FAIL'} | ${l ? l.executionStatus : 'NOT_RUN'} | ${l ? (l.executionStatus === 'unexecuted_budget_exhausted' ? 'UNEXECUTED' : l.fullCasePass ? 'PASS' : l.fallbackPassOnProviderFailure ? 'FAIL (DetFB PASS)' : 'FAIL') : 'NOT_RUN'} | ${l ? `${l.apiCallsExecuted} (${l.primaryApiCalls}+${l.retryApiCalls})` : '0'} | ${l ? `${l.latencyMs}` : `${row.deterministic.latencyMs} (det)`} | ${l ? `${l.pacingDelayMs ?? 0}` : '0'} | ${l ? `${l.inputTokens}/${l.outputTokens}` : '0/0'} | ${l ? `$${l.costUsd.toFixed(6)}` : '$0.000000'} | ${row.outcomeDelta} |`
    );
  }
  lines.push('');

  lines.push(`## Individual Failures — Deterministic-Only (${det.failures.length}/${det.totalCases})`);
  lines.push('');
  for (const f of det.failures) {
    lines.push(`- **${f.caseId}** [${f.category}] \`"${f.goal}"\` (gate=${f.llmDecisionNeedFlag ? 'TRIGGER' : 'BYPASS'}) -> ${f.failureReasons.join(' | ')}`);
  }
  lines.push('');

  if (llm) {
    const fixedRows = report.perCaseComparison.filter((r) => r.outcomeDelta === 'fixed_by_llm');
    const regressedRows = report.perCaseComparison.filter((r) => r.outcomeDelta === 'regressed_by_llm');
    const detPassProviderFailRows = report.perCaseComparison.filter(
      (r) => r.deterministic.fullCasePass && r.llmAssisted?.failureCategory === 'provider_failure'
    );

    lines.push('## Deterministic-to-LLM Regressions & Fixes');
    lines.push('');
    lines.push(`- **Fixed by LLM (Det FAIL -> LLM PASS)**: ${fixedRows.length} (${fixedRows.map((r) => r.caseId).join(', ') || 'none'})`);
    lines.push(`- **Regressed by LLM (Det PASS -> LLM FAIL, excluding provider failures)**: ${regressedRows.length} (${regressedRows.map((r) => r.caseId).join(', ') || 'none'})`);
    for (const r of regressedRows) {
      lines.push(`  - **${r.caseId}** [${r.category}] \`"${r.goal}"\` -> ${r.llmAssisted?.failureReasons.join(' | ')}`);
    }
    lines.push(`- **Det PASS hitting Provider Failure (Fell back to Det)**: ${detPassProviderFailRows.length} (${detPassProviderFailRows.map((r) => `${r.caseId} [fallback=${r.llmAssisted?.fallbackPassOnProviderFailure ? 'PASS' : 'FAIL'}]`).join(', ') || 'none'})`);
    lines.push('');

    lines.push(`## Provider Failures — LLM-Assisted (${llm.providerFailures.length}/${llm.measuredCasesCount} measured)`);
    lines.push('');
    if (llm.providerFailures.length === 0) {
      lines.push('- None');
    } else {
      for (const f of llm.providerFailures) {
        lines.push(`- **${f.caseId}** [${f.category}] \`"${f.goal}"\` (${f.executionStatus}${f.adapterResolutionReason ? `:${f.adapterResolutionReason}` : ''}; detFallback=${f.fallbackPassOnProviderFailure ? 'PASS' : 'FAIL'}) -> ${f.rawBackendError ?? f.failureReasons.join(' | ')}`);
      }
    }
    lines.push('');

    lines.push(`## Semantic Failures — LLM-Assisted (${llm.semanticFailures.length}/${llm.measuredCasesCount} measured)`);
    lines.push('');
    if (llm.semanticFailures.length === 0) {
      lines.push('- None');
    } else {
      for (const f of llm.semanticFailures) {
        lines.push(`- **${f.caseId}** [${f.category}] (${f.executionStatus}) \`"${f.goal}"\` -> ${f.failureReasons.join(' | ')}`);
      }
    }
    lines.push('');

    if (llm.unexecutedCases.length > 0) {
      lines.push(`## Unexecuted Cases — Budget Exhausted (${llm.unexecutedCases.length}/${llm.totalCases}, excluded from measured metrics)`);
      lines.push('');
      for (const u of llm.unexecutedCases) {
        lines.push(`- **${u.caseId}** [${u.category}] \`"${u.goal}"\` -> ${u.rawBackendError ?? 'budget_exhausted'}`);
      }
      lines.push('');
    }
  } else {
    lines.push('## Live LLM-Assisted Evaluation Status');
    lines.push('');
    lines.push(report.liveRunNotice);
    lines.push('');
  }

  return lines.join('\n');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const modeArg = args.find((a) => a.startsWith('--mode='))?.split('=')[1] ?? 'offline';
  const maxLiveArg = Number(
    args.find((a) => a.startsWith('--max-live-calls='))?.split('=')[1] ?? '0'
  );
  const modelArg =
    args.find((a) => a.startsWith('--model='))?.split('=')[1]?.trim() || 'openai/gpt-oss-20b';
  const jsonOut =
    args.find((a) => a.startsWith('--save-json='))?.split('=')[1] ??
    resolve(DEFAULT_RESULTS_DIR, 'semantic-heldout-latest.json');
  const mdOut =
    args.find((a) => a.startsWith('--save-md='))?.split('=')[1] ??
    resolve(DEFAULT_RESULTS_DIR, 'semantic-heldout-latest.md');

  const isLive = modeArg === 'live';
  if (isLive && (!Number.isInteger(maxLiveArg) || maxLiveArg <= 0)) {
    throw new Error(
      'Refused live run: pass explicit --max-live-calls=<N> (N >= 1) matching approved live API budget.'
    );
  }
  if (!isLive && maxLiveArg > 0) {
    throw new Error('Use --mode=live together with --max-live-calls=<N> when live calls are approved.');
  }

  const tMainStart = performance.now();
  const { dataset, lock, sha256 } = verifyAndLoadHeldOutDataset();
  const detSummary = await runDeterministicHeldOut(dataset);
  const gateAudit = await auditInvocationGate(dataset, detSummary);

  let llmSummary: ModeBenchmarkSummary | null = null;
  let liveCallsExecuted = 0;

  if (isLive) {
    llmSummary = await runLiveLlmAssistedHeldOut(dataset, maxLiveArg, {
      groqModel: modelArg,
    });
    liveCallsExecuted = llmSummary.llmCallsExecuted;
  }

  const totalElapsedBenchmarkMs = Number((performance.now() - tMainStart).toFixed(2));
  const effectiveProviderConfig = isLive
    ? llmSummary?.effectiveProviderConfig ?? null
    : null;
  const provenance = buildBenchmarkProvenance(sha256, effectiveProviderConfig);
  const perCaseComparison = buildPerCaseComparison(detSummary, llmSummary);
  const liveRunNotice = isLive
    ? `Executed live LLM-assisted comparison (${llmSummary?.model ?? modelArg}) across ${llmSummary?.measuredCasesCount ?? 0}/${dataset.cases.length} measured cases (${llmSummary?.unexecutedCasesCount ?? 0} unexecuted due to budget cap) using ${liveCallsExecuted} upstream API calls (${llmSummary?.primaryApiCallsExecuted ?? 0} primary + ${llmSummary?.retryApiCallsExecuted ?? 0} retry; cap ${maxLiveArg}), total elapsed ${totalElapsedBenchmarkMs} ms (pacing ${llmSummary?.totalPacingDelayMs ?? 0} ms), total actual cost $${llmSummary?.actualApiCostUsd.toFixed(6) ?? '0.000000'}.`
    : `LLM-assisted held-out evaluation was NOT executed because 0 live API calls were authorized in offline mode (${gateAudit.gateTriggeredCount} of ${dataset.cases.length} cases trigger the production routeUserIntent invocation gate: ${gateAudit.incorrectDetTriggersLlmCount} incorrect det + ${gateAudit.correctDetTriggersLlmCount} correct det; ${gateAudit.incorrectDetBypassesLlmCount} incorrect det bypass the gate, yielding a gate upper bound of ${pct(gateAudit.maxAchievableAccuracyUnderGate)}. Approving --max-live-calls=${gateAudit.recommendedBudgetWithRetryHeadroom.minimumPrimaryCalls}..${gateAudit.recommendedBudgetWithRetryHeadroom.withFullFallbackRetryHeadroom} enables the ${modelArg} run with retry headroom).`;

  const report: SemanticBenchmarkReport = {
    benchmarkName: 'Nudge Held-Out English Semantic Intent Evaluation',
    generatedAt: new Date().toISOString(),
    datasetVersion: dataset.datasetVersion,
    datasetFrozenAt: lock.frozenAt,
    datasetSha256: sha256,
    lockVerified: true,
    runMode: isLive ? 'live' : 'offline',
    targetModel: llmSummary?.model ?? modelArg,
    maxLiveCallsApproved: isLive ? maxLiveArg : 0,
    liveCallsExecuted,
    totalElapsedBenchmarkMs,
    promptsModifiedAfterFreeze: false,
    provenance,
    invocationGateAudit: gateAudit,
    deterministic: detSummary,
    llmAssisted: llmSummary,
    perCaseComparison,
    liveRunNotice,
  };

  mkdirSync(DEFAULT_RESULTS_DIR, { recursive: true });
  writeFileSync(jsonOut, JSON.stringify(report, null, 2) + '\n');
  writeFileSync(mdOut, renderMarkdownReport(report));

  console.log('=== Nudge Held-Out English Semantic Intent Benchmark ===');
  console.log(`Dataset SHA-256 verified: ${sha256} (${dataset.cases.length} cases)`);
  console.log(
    `Deterministic-Only: Intent=${pct(detSummary.intentAccuracy)} | ConstraintRecall=${pct(detSummary.constraintRecallMicro)} | Routing=${pct(detSummary.routingAccuracy)} | FullPass=${pct(detSummary.fullCasePassRate)} (${detSummary.passedCasesCount}/${detSummary.measuredCasesCount}) | Grounding(Target/DOM)=${pct(detSummary.targetGroundingAccuracy)}/${pct(detSummary.domValidityGroundingRate)} | Avg=${detSummary.avgLatencyMs}ms | P50=${detSummary.p50LatencyMs}ms | P95=${detSummary.p95LatencyMs}ms | LLM=${pct(detSummary.llmInvocationRate)} | Cost=$0.000000`
  );
  console.log(
    `Invocation Gate Audit: Triggered=${gateAudit.gateTriggeredCount}/${gateAudit.totalCases} (Incorrect->LLM=${gateAudit.incorrectDetTriggersLlmCount}, Incorrect->Bypass=${gateAudit.incorrectDetBypassesLlmCount}, Correct->LLM=${gateAudit.correctDetTriggersLlmCount}, Correct->Bypass=${gateAudit.correctDetBypassesLlmCount}) | MaxAchievableUnderGate=${pct(gateAudit.maxAchievableAccuracyUnderGate)} (${gateAudit.maxAchievableCorrectUnderGate}/${gateAudit.totalCases})`
  );
  if (llmSummary) {
    console.log(
      `LLM-Assisted (${llmSummary.model}): Measured=${llmSummary.measuredCasesCount}/${llmSummary.totalCases} (Unexecuted=${llmSummary.unexecutedCasesCount}) | Intent=${pct(llmSummary.intentAccuracy)} | ConstraintRecall=${pct(llmSummary.constraintRecallMicro)} | Routing=${pct(llmSummary.routingAccuracy)} | StrictPass=${pct(llmSummary.fullCasePassRate)} (${llmSummary.passedCasesCount}/${llmSummary.measuredCasesCount}) | EndToEndMeasured=${pct(llmSummary.endToEndPassRateWithFallback)} (${llmSummary.endToEndPassWithFallbackCount}/${llmSummary.measuredCasesCount}) | EndToEndAllCases=${pct(llmSummary.allCaseEndToEndPassRate)} (${llmSummary.allCaseEndToEndPassCount}/${llmSummary.totalCases}) | Llm200Pass=${pct(llmSummary.successfulLlmPassRate)} (${llmSummary.successfulLlmPassCount}/${llmSummary.successfulLlmCasesCount}) | ProvFail=${llmSummary.providerFailureCount} | SemFail=${llmSummary.semanticFailureCount} | InfP50=${llmSummary.p50LatencyMs}ms | InfP95=${llmSummary.p95LatencyMs}ms | PacingWait=${llmSummary.totalPacingDelayMs ?? 0}ms | Elapsed=${totalElapsedBenchmarkMs}ms | Calls=${llmSummary.llmCallsExecuted} (${llmSummary.primaryApiCallsExecuted}+${llmSummary.retryApiCallsExecuted}) | Cost=$${llmSummary.actualApiCostUsd.toFixed(6)}`
    );
  } else {
    console.log(`LLM-Assisted: NOT RUN (offline mode; 0 live API calls made. ${liveRunNotice})`);
  }
  console.log(`Saved JSON evidence: ${jsonOut}`);
  console.log(`Saved Markdown report: ${mdOut}`);
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('semantic-benchmark.mjs');

if (isEntrypoint) {
  main().catch((err) => {
    console.error('[semantic-benchmark] Fatal:', err);
    process.exit(1);
  });
}
