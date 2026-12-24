import type { AdaptiveActionItem, ControlMode, SelectOptionDescriptor, SemanticCategory } from './types';

export type TaskFamily = 'search_filter' | 'form_complete' | 'navigate' | 'ambiguous';

export type IntentRouteKind = 'page_intent' | 'browser_intent' | 'ambiguous_or_unsupported';

export type BrowserIntentActionKind = 'web_search' | 'open_website' | 'tab_navigation';

export type TabNavigationOperation =
  | 'new_tab'
  | 'next_tab'
  | 'prev_tab'
  | 'history_back'
  | 'history_forward'
  | 'reload_tab'
  | 'close_tab';

export interface BrowserIntentAction {
  kind: BrowserIntentActionKind;
  label: string;
  query?: string;
  /** Validated explicit or curated URL; never synthesized from arbitrary text */
  targetUrl?: string;
  siteDisplayName?: string;
  tabOperation?: TabNavigationOperation;
  requiresConfirmation: boolean;
  /** True when the current site cannot satisfy the goal and Nudge proposes searching the web */
  isProposalOnly?: boolean;
  /** User goal preserved across navigation and re-grounded on the target page */
  preservedGoal?: string;
}

export interface PersistedCrossNavIntent {
  id: string;
  preservedGoal: string;
  rawGoal: string;
  routeKind: IntentRouteKind;
  browserActionKind?: BrowserIntentActionKind;
  tabId?: number;
  targetUrl?: string;
  useMockAiFallback?: boolean;
  createdAt: number;
  expiresAt: number;
  regroundedCount: number;
  status: 'pending_navigation' | 'active_on_target';
}

export interface UserCapabilityProfile {
  controlMode: ControlMode;
  hasVoice: boolean;
  maxItemsPerScreen: number;
  requireConfirmOnSubmit: boolean;
}

export interface DomActionDescriptor {
  nudgeId: string;
  kind: AdaptiveActionItem['kind'];
  label: string;
  rawLabel: string;
  category: SemanticCategory;
  formId?: string;
  fieldRole?:
    | 'search'
    | 'filter'
    | 'sort'
    | 'fullName'
    | 'phone'
    | 'email'
    | 'address'
    | 'other';
  required?: boolean;
  filled: boolean;
  checked?: boolean;
  disabled: boolean;
  isRisky: boolean;
  filterGroup?: string;
  options?: SelectOptionDescriptor[];
  hint?: string;
  /** Semantic role within search-engine result pages (optional, DOM-derived) */
  serpRole?: 'result' | 'suggestion' | 'pagination' | 'chrome';
  /** Visual 1-based DOM order among organic SERP results */
  serpOrder?: number;
}

export interface DomSnapshot {
  snapshotId: string;
  tabScopeId: string;
  url: string;
  origin: string;
  pathname: string;
  title: string;
  capturedAt: number;
  actions: DomActionDescriptor[];
  headings: string[];
}

export interface RedactedDomAction {
  nudgeId: string;
  kind: AdaptiveActionItem['kind'];
  label: string;
  category: SemanticCategory;
  formId?: string;
  fieldRole?: DomActionDescriptor['fieldRole'];
  required?: boolean;
  filled: boolean;
  checked?: boolean;
  isRisky: boolean;
  options?: Array<{ index: number; label: string; selected: boolean }>;
}

export interface RedactedDomCatalog {
  snapshotId: string;
  origin: string;
  pathname: string;
  title: string;
  headings: string[];
  actions: RedactedDomAction[];
}

export interface IntentFillInputStep {
  id: string;
  type: 'fill_input';
  targetNudgeId: string;
  expectedKind: 'input';
  expectedRawLabel: string;
  label: string;
  suggestedValue: string;
  valueSource: 'goal_query' | 'profile_slot' | 'preset_chip' | 'user_input';
  autoApplySafe: boolean;
  status: 'pending' | 'ready' | 'applied' | 'skipped';
}

export interface IntentSetOptionStep {
  id: string;
  type: 'set_option';
  targetNudgeId: string;
  expectedKind: 'select' | 'checkbox' | 'radio';
  expectedRawLabel: string;
  label: string;
  optionIndex?: number;
  optionValue?: string;
  optionLabel?: string;
  desiredChecked?: boolean;
  status: 'pending' | 'ready' | 'applied' | 'skipped';
}

export interface IntentTriggerActionStep {
  id: string;
  type: 'trigger_action';
  targetNudgeId: string;
  expectedKind: AdaptiveActionItem['kind'];
  expectedRawLabel: string;
  label: string;
  requiresConfirmation: boolean;
  status: 'pending' | 'ready' | 'applied' | 'blocked_for_confirm';
}

export interface IntentReviewFormStep {
  id: string;
  type: 'review_form';
  formId: string;
  label: string;
  fieldNudgeIds: string[];
  submitNudgeId?: string;
  status: 'pending' | 'ready';
}

export type IntentStep =
  | IntentFillInputStep
  | IntentSetOptionStep
  | IntentTriggerActionStep
  | IntentReviewFormStep;

export interface IntentClarificationChoice {
  id: string;
  label: string;
  hint?: string;
  /** Either sets an option/value directly, resolves a page goal, or triggers a browser action */
  resolvedGoal?: string;
  browserAction?: BrowserIntentAction;
  confirmAction?: 'confirm' | 'cancel' | 'repeat' | 'correct';
  targetNudgeId?: string;
  optionIndex?: number;
  optionValue?: string;
  optionLabel?: string;
  desiredChecked?: boolean;
  suggestedValue?: string;
}

export type LlmUnavailableReason =
  | 'rate_limited'
  | 'cooldown_active'
  | 'daily_budget_exceeded'
  | 'timeout'
  | 'backend_unreachable'
  | 'backend_error'
  | 'privacy_blocked'
  | 'consent_required'
  | 'live_calls_disabled'
  | 'cancelled';

export interface LlmResolutionStatus {
  usedAi: boolean;
  fallbackActive: boolean;
  reason?: LlmUnavailableReason;
  retryAfterMs?: number;
  recordedAt: number;
}

export interface IntentClarification {
  id: string;
  prompt: string;
  reason:
    | 'unknown_goal'
    | 'ambiguous_target'
    | 'ambiguous_option'
    | 'missing_query'
    | 'unsupported_on_page'
    | 'ambiguous_scope'
    | 'fuzzy_confirmation'
    | 'unsafe_or_unknown_url'
    | 'ai_fallback';
  choices: IntentClarificationChoice[];
}

export interface IntentRoutingDecision {
  routeKind: IntentRouteKind;
  explicitScope: 'web_search' | 'page_search' | 'open_website' | 'tab_navigation' | 'auto';
  rawGoal: string;
  normalizedGoal: string;
  reason: string;
  confidence: number;
  browserAction?: BrowserIntentAction;
  pagePlan?: IntentPlan;
  clarifications: IntentClarification[];
  proposedBrowserFallback?: BrowserIntentAction;
  aiStatus?: LlmResolutionStatus | null;
}

export interface SemanticIntentConstraints {
  sortPreference: 'price_asc' | 'price_desc' | 'rating_desc' | 'newest' | 'none';
  inStockOnly: boolean | null;
  maxPriceText: string | null;
  minPriceText: string | null;
  categoryTerms: string[];
  shippingPreference: string | null;
}

export interface SemanticOptionSelection {
  targetNudgeId: string;
  optionIndex: number | null;
  optionLabel: string | null;
  desiredChecked: boolean | null;
}

export interface SemanticFillHint {
  targetNudgeId: string;
  suggestedValue: string;
  valueSource: 'goal_query' | 'profile_slot' | 'preset_chip' | 'user_input';
}

export interface SemanticClarificationCandidate {
  targetNudgeId: string | null;
  optionIndex: number | null;
  label: string;
  resolvedGoal: string | null;
}

export interface SemanticClarificationDraft {
  prompt: string;
  reason: IntentClarification['reason'];
  candidates: SemanticClarificationCandidate[];
}

export interface SemanticIntentAnalysis {
  taskFamily: TaskFamily;
  intentSummary: string;
  confidence: number;
  extractedQuery: string | null;
  constraints: SemanticIntentConstraints;
  optionSelections: SemanticOptionSelection[];
  fillHints: SemanticFillHint[];
  clarification: SemanticClarificationDraft | null;
}

export interface LlmSemanticResolution {
  routeHint: 'page_intent' | 'browser_intent' | 'ambiguous_or_unsupported';
  rankedActions: Array<{ nudgeId: string; score: number; reason: string }>;
  proposedPlan: IntentPlan | null;
  semantic?: SemanticIntentAnalysis | null;
  proposedWebSearchQuery?: string | null;
  usage?: {
    inputTokens: number;
    outputTokens: number;
  };
  model?: string;
}

export interface IntentPlan {
  id: string;
  snapshotId: string;
  tabScopeId: string;
  documentUrl: string;
  rawGoal: string;
  taskFamily: TaskFamily;
  source: 'preset' | 'deterministic' | 'llm_mock' | 'llm_adapter';
  confidence: number;
  summary: string;
  steps: IntentStep[];
  clarifications: IntentClarification[];
  quickChips: string[];
  resultPreviewIds: string[];
  warnings: string[];
  rejectedStepReasons: string[];
  rankedReasons?: Record<string, string>;
  semanticConstraints?: SemanticIntentConstraints;
  aiStatus?: LlmResolutionStatus | null;
}

export interface GoalPreset {
  id: string;
  taskFamily: TaskFamily;
  label: string;
  hint: string;
  goalText: string;
  icon: string;
}

export interface LlmIntentAdapterRequest {
  rawGoal: string;
  catalog: RedactedDomCatalog;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface LlmIntentAdapter {
  readonly name: string;
  readonly isMock: boolean;
  proposePlan(req: LlmIntentAdapterRequest): Promise<IntentPlan | null>;
  resolveSemantic?(req: LlmIntentAdapterRequest): Promise<LlmSemanticResolution | null>;
  getLastResolutionStatus?(): LlmResolutionStatus | null;
}
