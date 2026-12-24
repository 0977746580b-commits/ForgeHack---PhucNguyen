import type {
  BrowserIntentAction,
  IntentRouteKind,
  LlmResolutionStatus,
  PersistedCrossNavIntent,
} from './intentTypes';
import type {
  VoiceLanguage,
  VoiceManualRepairAction,
  VoiceMode,
  VoiceStatusSnapshot,
  VoiceTranscriptEnvelope,
} from './voiceTypes';

export type InputModality = 'face' | 'hand' | 'manual';

export type ControlMode = 'two_motion' | 'single_switch';

export type MotionCommand =
  | 'NEXT'
  | 'PREV'
  | 'SELECT'
  | 'BACK'
  | 'TOGGLE_MODE'
  | 'TOGGLE_COMPACT'
  | 'TOGGLE_SLEEP'
  | 'TOGGLE_OVERLAY'
  | 'SCROLL_DOWN'
  | 'SCROLL_UP'
  | 'SCROLL_TOP'
  | 'SCROLL_BOTTOM';

export type FaceSignalType =
  | 'head_tilt_right'
  | 'head_tilt_left'
  | 'head_turn_right'
  | 'head_turn_left'
  | 'head_nod_down'
  | 'head_nod_up'
  | 'mouth_open'
  | 'smile'
  | 'brow_raise'
  | 'blink_hold';

export type HandSignalType = 'index_lift' | 'pinch' | 'fist' | 'open_palm';

export type GestureFeedbackPhase =
  | 'inactive'
  | 'ready'
  | 'arming'
  | 'holding_short'
  | 'holding_long'
  | 'triggered'
  | 'cancelled'
  | 'release_to_rearm'
  | 'tracking_lost';

export interface GestureFeedbackSnapshot {
  phase: GestureFeedbackPhase;
  controlMode: ControlMode;
  channel?: 'primary' | 'prev' | 'secondary' | 'tertiary';
  command?: MotionCommand;
  /** Exact progress [0..1] matching SignalTriggerDetector's current threshold/hold stage */
  progress: number;
  /** Normalized signal elevation [0..1+] relative to enterThreshold */
  signalRatio: number;
  elapsedMs?: number;
  targetMs?: number;
  /** Detected gesture or state label (e.g., "Head turn right", "Ready") */
  label: string;
  /** Target command action label (e.g., "Select", "Back", "Down", "Wake") */
  actionLabel?: string;
  /** Short user-facing status/instruction detail */
  detail?: string;
  timestamp: number;
}

export interface SensorReadinessSnapshot {
  setupStage: 'first_time' | 'skipped' | 'hands_free_ready';
  pageState: 'off' | 'waiting' | 'active' | 'paused' | 'hidden_here' | 'restricted';
  cameraState:
    | 'off'
    | 'ready'
    | 'starting'
    | 'calibrated'
    | 'safe_defaults'
    | 'tracking_lost'
    | 'blocked'
    | 'manual';
  micState: 'needs_consent' | 'ready' | 'listening' | 'processing' | 'blocked';
}

export interface SignalMetrics {
  /** Normalized primary signal strength [0..1+] */
  primaryValue: number;
  /** Normalized reverse/up navigation signal strength [0..1+] */
  prevValue: number;
  /** Normalized secondary signal strength [0..1+] */
  secondaryValue: number;
  /** Normalized optional 3rd mode-switch signal strength [0..1+] */
  tertiaryValue: number;
  primaryName: string;
  prevName: string;
  secondaryName: string;
  tertiaryName: string;
  confidence: number;
  detected: boolean;
}

export interface CalibrationProfile {
  modality: InputModality;
  controlMode: ControlMode;
  primarySignal: FaceSignalType | HandSignalType;
  /** Optional opposite gesture in two_motion mode to move focus UP / PREV */
  prevSignal: FaceSignalType | HandSignalType | 'none';
  secondarySignal: FaceSignalType | HandSignalType;
  /** Optional 3rd gesture specifically to toggle mode / wake hands-free */
  modeSwitchSignal: FaceSignalType | HandSignalType | 'none';
  /** True only after the user explicitly chooses a mode-switch gesture. */
  modeSwitchConfigured?: boolean;
  /** Marks one-time upgrade from downward-only tilt default to bidirectional turn */
  bidirectionalMigrated?: boolean;
  /** Marks one-time cleanup of hair-trigger (<0.25) calibrated thresholds */
  thresholdFloorMigrated?: boolean;
  primaryBaseline: number;
  primaryNoise: number;
  primaryThreshold: number;
  prevBaseline: number;
  prevNoise: number;
  prevThreshold: number;
  secondaryBaseline: number;
  secondaryNoise: number;
  secondaryThreshold: number;
  modeSwitchThreshold: number;
  /** Minimum sustain duration before trigger fires (prevents accidental twitches) */
  sustainMs: number;
  /** Cooldown between triggers in ms */
  cooldownMs: number;
  /** Hold time to trigger BACK or TOGGLE_MODE (ms) */
  holdActionMs: number;
  /** Auto-scan interval in single_switch mode (ms) */
  scanIntervalMs: number;
  calibrated: boolean;
  updatedAt: number;
}

export type SemanticCategory =
  | 'search'
  | 'primary'
  | 'navigation'
  | 'form'
  | 'content'
  | 'other';

export interface SelectOptionDescriptor {
  index: number;
  value: string;
  label: string;
  selected: boolean;
  disabled: boolean;
}

export interface AdaptiveActionItem {
  id: string;
  label: string;
  /** Original un-disambiguated DOM label used for strict target revalidation */
  rawLabel?: string;
  category: SemanticCategory;
  kind:
    | 'button'
    | 'link'
    | 'input'
    | 'select'
    | 'checkbox'
    | 'radio'
    | 'tab'
    | 'macro'
    | 'back'
    | 'system'
    | 'page';
  nudgeId: string;
  score: number;
  isRisky: boolean;
  hint?: string;
  usageCount: number;
  formId?: string;
  checked?: boolean;
  required?: boolean;
  hasValue?: boolean;
  filterGroup?: string;
  options?: SelectOptionDescriptor[];
  serpRole?: 'result' | 'suggestion' | 'pagination' | 'chrome';
  serpOrder?: number;
}

export interface ActionGroup {
  id: string;
  title: string;
  icon: string;
  items: AdaptiveActionItem[];
}

export interface ImpactMetrics {
  rawInteractiveCount: number;
  adaptivePrimaryCount: number;
  rawStepsEstimate: number;
  motionsUsed: number;
  actionsCompleted: number;
  /** Structural item reduction shown in the dock vs total interactive DOM nodes (not user timing). */
  estItemReductionPercent: number;
  /** Heuristic step reduction vs sequential DOM traversal once actions run (null before first action). */
  estStepSavingsPercent: number | null;
  /** Backward-compatible alias for estItemReductionPercent / estStepSavingsPercent. */
  savedPercent: number;
}

export interface OnboardingState {
  completed: boolean;
  skipped: boolean;
  completedAt?: number;
}

export interface UserAutoFillProfile {
  fullName: string;
  phone: string;
  email: string;
  address: string;
}

export interface ExtensionMessage {
  type:
    | 'COMMAND'
    | 'TOGGLE_COMPANION'
    | 'SYNC_GLOBAL_COMPANION'
    | 'COMPANION_STATUS_CHANGED'
    | 'SET_SCAN_MODE'
    | 'REQUEST_MODE_CHANGE'
    | 'REQUEST_CALIBRATION'
    | 'GET_PAGE_STATUS'
    | 'PAGE_STATUS'
    | 'CAMERA_GRANTED'
    | 'MIC_GRANTED'
    | 'SET_INTENT_GOAL'
    | 'CLEAR_INTENT'
    | 'EXECUTE_BROWSER_INTENT'
    | 'PREPARE_BROWSER_ACTION_CONFIRMATION'
    | 'GET_CROSS_NAV_INTENT'
    | 'CLEAR_CROSS_NAV_INTENT'
    | 'VOICE_TRANSCRIPT'
    | 'VOICE_REPAIR_ACTION'
    | 'VOICE_STATUS'
    | 'REQUEST_VOICE_TOGGLE'
    | 'REQUEST_VOICE_MODE'
    | 'REQUEST_VOICE_PERMISSION'
    | 'GESTURE_FEEDBACK'
    | 'OPEN_OVERLAY_VIEW'
    | 'REQUEST_OPEN_SETTINGS'
    | 'FULL_SHUTDOWN'
    | 'SET_SLEEP'
    | 'LLM_SEMANTIC_PROXY'
    | 'PING';
  command?: MotionCommand;
  enabled?: boolean;
  sleeping?: boolean;
  overlayView?: 'home' | 'browse_groups' | 'intent_picker' | 'utilities' | 'web_search';
  scope?: 'global' | 'local';
  controlMode?: ControlMode;
  scanIntervalMs?: number;
  goalText?: string;
  useMockAiFallback?: boolean;
  llmProxyRequest?: {
    endpointUrl: string;
    payload: unknown;
    timeoutMs: number;
  };
  browserAction?: BrowserIntentAction;
  crossNavIntent?: PersistedCrossNavIntent | null;
  tabId?: number;
  voiceEnvelope?: VoiceTranscriptEnvelope;
  voiceRepairAction?: VoiceManualRepairAction;
  voiceStatus?: VoiceStatusSnapshot;
  voiceMode?: VoiceMode;
  voiceLanguage?: VoiceLanguage;
  gestureFeedback?: GestureFeedbackSnapshot;
  confirmationToken?: string;
  status?: {
    enabled: boolean;
    globalEnabled?: boolean;
    hiddenLocally?: boolean;
    sleeping?: boolean;
    url: string;
    title: string;
    metrics: ImpactMetrics;
    activeView: string;
    activeGoal?: string;
    activeTaskFamily?: string;
    activeRouteKind?: IntentRouteKind;
    intentSummary?: string;
    aiStatus?: LlmResolutionStatus | null;
    tabScopeId?: string;
    dictationTargetNudgeId?: string | null;
    dictationTargetSnapshotId?: string | null;
    dictationTargetValid?: boolean;
    cameraActive?: boolean;
    voice?: VoiceStatusSnapshot;
    gestureFeedback?: GestureFeedbackSnapshot;
    sensorReadiness?: SensorReadinessSnapshot;
    lastTranscriptRaw?: string;
    lastInterpretedLabel?: string;
    pendingVoiceConfirmation?: boolean;
    pendingVoiceConfirmationKind?:
      | 'command_repair'
      | 'risk_gate'
      | 'autofill_gate'
      | 'browser_confirm'
      | 'goal_proposal'
      | null;
    hasClarificationChoices?: boolean;
  };
}
