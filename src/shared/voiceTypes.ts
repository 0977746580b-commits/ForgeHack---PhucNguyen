import type { MotionCommand } from './types';

export type VoiceMode = 'intent' | 'command' | 'dictation';

export type VoiceLanguage = 'vi-VN' | 'en-US';

export type VoiceState = 'stopped' | 'listening' | 'processing' | 'error';

export type VoiceManualRepairAction = 'confirm' | 'correct' | 'repeat' | 'cancel';

export type VoiceCommandAction =
  | { type: 'motion'; command: MotionCommand; label: string }
  | { type: 'intent_picker'; label: string }
  | { type: 'clear_intent'; label: string }
  | { type: 'confirm_risky'; label: string }
  | { type: 'cancel_pending'; label: string }
  | { type: 'correct_last'; label: string }
  | { type: 'repeat_last'; label: string }
  | { type: 'stop_listening'; label: string }
  | { type: 'switch_mode'; mode: VoiceMode; label: string }
  | { type: 'route_goal'; goalText: string; label: string; isConsequential?: boolean };

export interface VoiceInterpretationCandidate {
  id: string;
  label: string;
  action?: VoiceCommandAction;
  goalText?: string;
}

export interface VoiceInterpretationResult {
  rawTranscript: string;
  normalizedTranscript: string;
  interpretedLabel: string;
  matchType:
    | 'exact_alias'
    | 'fuzzy_alias'
    | 'intent_utterance'
    | 'literal_dictation'
    | 'ambiguous'
    | 'unrecognized';
  fuzzyMatched: boolean;
  similarityScore?: number;
  requiresConfirmation: boolean;
  blockedFuzzyConsequential?: boolean;
  action: VoiceCommandAction | null;
  ambiguousCandidates?: VoiceInterpretationCandidate[];
}

export interface VoiceTranscriptEnvelope {
  utteranceId: string;
  transcript: string;
  confidence: number;
  confidenceMissing?: boolean;
  isFinal: boolean;
  language: VoiceLanguage;
  mode: VoiceMode;
  sessionId: string;
  targetTabId?: number;
  targetTabScopeId?: string;
  targetUrl?: string;
  capturedDictationTargetNudgeId?: string | null;
  capturedDictationTargetSnapshotId?: string | null;
  capturedAt: number;
  speechEndedAt?: number;
  finalizedAt?: number;
}

export type VoiceFreshnessPolicy =
  | 'legacy_capture_age'
  | 'utterance_and_delivery'
  | 'consequential_strict';

export interface VoiceTranscriptTimingTrace {
  capturedAt: number;
  speechEndedAt?: number;
  finalizedAt?: number;
  receivedAt: number;
  utteranceDurationMs: number;
  asrTailMs?: number;
  deliveryDelayMs: number;
  totalAgeMs: number;
  freshnessPolicy: VoiceFreshnessPolicy;
}

export interface VoiceStatusSnapshot {
  state: VoiceState;
  mode: VoiceMode;
  language: VoiceLanguage;
  permissionGranted: boolean;
  supported: boolean;
  sessionId: string | null;
  interimText: string;
  speechActive: boolean;
  errorMessage?: string;
}

export interface VoiceSettings {
  mode: VoiceMode;
  language: VoiceLanguage;
  micPermissionGranted: boolean;
}

export interface VoiceGestureConflictStatus {
  suppressMouthGestures: boolean;
  suppressReason?: string;
  allowNonMouthGestures: boolean;
}

export interface VoiceProcessOutcome {
  accepted: boolean;
  reason: string;
  mode: VoiceMode;
  actionTaken?: string;
  rawTranscript?: string;
  interpretedLabel?: string;
  fuzzyMatched?: boolean;
  requiresConfirmation?: boolean;
  clarificationPrompt?: string;
  candidates?: VoiceInterpretationCandidate[];
  timing?: VoiceTranscriptTimingTrace;
}
