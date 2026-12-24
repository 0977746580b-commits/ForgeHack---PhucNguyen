import {
  SpeechDeduplicator,
  interpretVoiceTranscript,
  parseDictationControlEscape,
  parseVoiceCommand,
} from '../shared/voiceParser';
import {
  t as tr,
  uiLanguageToVoiceLanguage,
  voiceLanguageToUiLanguage,
  type UiLanguage,
} from '../shared/i18n';
import type { MotionCommand } from '../shared/types';
import type { ToastTone } from './overlayUI';
import type {
  VoiceCommandAction,
  VoiceFreshnessPolicy,
  VoiceInterpretationCandidate,
  VoiceManualRepairAction,
  VoiceMode,
  VoiceProcessOutcome,
  VoiceTranscriptEnvelope,
  VoiceTranscriptTimingTrace,
} from '../shared/voiceTypes';

export interface VoiceExecutionContext {
  enabled: boolean;
  sleeping: boolean;
  tabScopeId: string;
  currentUrl: string;
  activeSessionId: string | null;
  activeVoiceMode: VoiceMode;
  uiLang?: UiLanguage;
  viewMode: string;
  focusIndex: number;
  confirmGateOpenedAt: number;
  hasSelectedDictationTarget: boolean;
  selectedDictationTargetConnected: boolean;
  selectedDictationTargetSensitive: boolean;
  selectedDictationTargetReadOnly: boolean;
  selectedDictationTargetNudgeId?: string | null;
  selectedDictationTargetSnapshotId?: string;
  currentSnapshotId: string;
  hasPendingExternalConfirmation?: boolean;
  hasPendingGoalProposal?: boolean;
}

export interface PendingVoiceClarification {
  rawTranscript: string;
  interpretedLabel: string;
  fuzzyMatched: boolean;
  blockedFuzzyConsequential?: boolean;
  candidates: VoiceInterpretationCandidate[];
  createdAt: number;
}

export interface VoiceCoordinatorActions {
  onSetIntentGoal: (goalText: string) => Promise<void> | void;
  onUnclearIntentGoal?: (rawTranscript: string) => Promise<void> | void;
  onMotionCommand: (cmd: MotionCommand) => void;
  onOpenIntentPicker: () => void;
  onClearIntent: () => void;
  onConfirmRisky: () => Promise<boolean | void> | boolean | void;
  onConfirmGoalProposal?: () => Promise<boolean | void> | boolean | void;
  onConfirmPendingVoice?: (pending: PendingVoiceClarification) => Promise<void> | void;
  onCancelPendingVoice?: () => void;
  onCorrectLastVoice?: () => void;
  onRepeatLastVoice?: () => Promise<void> | void;
  onInterpretationUpdated?: (info: {
    rawTranscript: string;
    interpretedLabel: string;
    fuzzyMatched: boolean;
    requiresConfirmation: boolean;
    tone?: ToastTone;
    clarificationPrompt?: string;
    candidates?: VoiceInterpretationCandidate[];
  }) => void;
  onStopListening: () => void;
  onSwitchVoiceMode: (mode: VoiceMode) => void;
  onDictateText: (text: string) => Promise<boolean> | boolean;
  onNotify: (message: string, tone?: ToastTone) => void;
}

export class VoiceInteractionCoordinator {
  private readonly dedup: SpeechDeduplicator;
  private pendingClarification: PendingVoiceClarification | null = null;
  private lastExecutableAction: VoiceCommandAction | null = null;
  private lastGoalText: string | null = null;

  constructor(
    private readonly actions: VoiceCoordinatorActions,
    private readonly maxTranscriptAgeMs = 8000,
    dedupWindowMs = 2200,
    private readonly minConsequentialConfidence = 0.72,
    private readonly maxUtteranceDurationMs = 45_000
  ) {
    this.dedup = new SpeechDeduplicator(dedupWindowMs);
  }

  private computeTimingBreakdown(
    envelope: VoiceTranscriptEnvelope,
    receivedAt: number,
    freshnessPolicy: VoiceFreshnessPolicy
  ): {
    hasValidFinalizedAt: boolean;
    timing: VoiceTranscriptTimingTrace;
  } {
    const hasValidFinalizedAt =
      typeof envelope.finalizedAt === 'number' &&
      Number.isFinite(envelope.finalizedAt) &&
      envelope.finalizedAt >= envelope.capturedAt;
    const speechEndedAt =
      typeof envelope.speechEndedAt === 'number' &&
      Number.isFinite(envelope.speechEndedAt) &&
      envelope.speechEndedAt >= envelope.capturedAt
        ? envelope.speechEndedAt
        : undefined;
    const deliveryReferenceAt = hasValidFinalizedAt ? envelope.finalizedAt! : envelope.capturedAt;
    const deliveryDelayMs = receivedAt - deliveryReferenceAt;
    const totalAgeMs = receivedAt - envelope.capturedAt;
    const utteranceDurationMs = hasValidFinalizedAt ? envelope.finalizedAt! - envelope.capturedAt : 0;
    const asrTailMs =
      hasValidFinalizedAt && speechEndedAt !== undefined
        ? Math.max(0, envelope.finalizedAt! - speechEndedAt)
        : undefined;

    return {
      hasValidFinalizedAt,
      timing: {
        capturedAt: envelope.capturedAt,
        speechEndedAt,
        finalizedAt: hasValidFinalizedAt ? envelope.finalizedAt : undefined,
        receivedAt,
        utteranceDurationMs,
        asrTailMs,
        deliveryDelayMs,
        totalAgeMs,
        freshnessPolicy,
      },
    };
  }

  private isConsequentialCommandAction(action: VoiceCommandAction | null): boolean {
    if (!action) return false;
    return (
      action.type === 'confirm_risky' ||
      (action.type === 'route_goal' && Boolean(action.isConsequential))
    );
  }

  private resolveUiLang(
    ctx: VoiceExecutionContext,
    envelope?: VoiceTranscriptEnvelope
  ): UiLanguage {
    return ctx.uiLang ?? (envelope ? voiceLanguageToUiLanguage(envelope.language) : 'en');
  }

  private isLowConfidence(envelope: VoiceTranscriptEnvelope): boolean {
    return (
      Boolean(envelope.confidenceMissing) ||
      typeof envelope.confidence !== 'number' ||
      !Number.isFinite(envelope.confidence) ||
      envelope.confidence < this.minConsequentialConfidence
    );
  }

  public async handleManualRepairAction(
    action: VoiceManualRepairAction,
    ctx: VoiceExecutionContext
  ): Promise<VoiceProcessOutcome> {
    if (!ctx.enabled) {
      return { accepted: false, reason: 'companion_disabled', mode: ctx.activeVoiceMode };
    }
    if (ctx.sleeping) {
      return { accepted: false, reason: 'companion_sleeping', mode: ctx.activeVoiceMode };
    }
    const uiLang = this.resolveUiLang(ctx);

    if (action === 'cancel') {
      this.pendingClarification = null;
      this.actions.onCancelPendingVoice?.();
      this.actions.onNotify(
        tr(uiLang, '❎ Cancelled pending voice request.', '❎ Đã hủy yêu cầu đang chờ.'),
        'info'
      );
      return {
        accepted: true,
        reason: 'cancelled_pending',
        mode: ctx.activeVoiceMode,
        actionTaken: 'CANCEL_PENDING',
      };
    }

    if (action === 'correct') {
      this.pendingClarification = null;
      this.actions.onCorrectLastVoice?.();
      this.actions.onOpenIntentPicker();
      this.actions.onNotify(
        tr(
          uiLang,
          '✏️ Opened command / goal correction panel.',
          '✏️ Đã mở bảng sửa lại câu lệnh / mục tiêu.'
        )
      );
      return {
        accepted: true,
        reason: 'requested_correction',
        mode: ctx.activeVoiceMode,
        actionTaken: 'CORRECT_LAST',
      };
    }

    if (action === 'repeat') {
      if (this.actions.onRepeatLastVoice) {
        await this.actions.onRepeatLastVoice();
        return {
          accepted: true,
          reason: 'repeated_last',
          mode: ctx.activeVoiceMode,
          actionTaken: 'REPEAT_LAST',
        };
      }
      if (
        this.lastExecutableAction &&
        this.lastExecutableAction.type === 'motion'
      ) {
        this.actions.onMotionCommand(this.lastExecutableAction.command);
        return {
          accepted: true,
          reason: 'repeated_last',
          mode: ctx.activeVoiceMode,
          actionTaken: this.lastExecutableAction.command,
        };
      }
      if (this.lastGoalText) {
        await this.actions.onSetIntentGoal(this.lastGoalText);
        return {
          accepted: true,
          reason: 'repeated_last',
          mode: ctx.activeVoiceMode,
          actionTaken: this.lastGoalText,
        };
      }
      this.actions.onNotify(
        tr(uiLang, 'ℹ️ No previous action to repeat yet.', 'ℹ️ Chưa có thao tác trước đó để lặp lại.')
      );
      return {
        accepted: false,
        reason: 'nothing_to_repeat',
        mode: ctx.activeVoiceMode,
      };
    }

    // action === 'confirm' (explicit manual UI click)
    const isRiskView =
      ctx.viewMode === 'confirm_risk' || ctx.viewMode === 'confirm_autofill';
    if (isRiskView) {
      await this.actions.onConfirmRisky();
      return {
        accepted: true,
        reason: 'confirmed_risk_gate',
        mode: ctx.activeVoiceMode,
        actionTaken: 'CONFIRM_RISKY',
      };
    }
    if (this.pendingClarification && !this.pendingClarification.blockedFuzzyConsequential) {
      const chosen = this.pendingClarification.candidates[0];
      if (chosen?.action) {
        const pending = this.pendingClarification;
        this.pendingClarification = null;
        if (this.actions.onConfirmPendingVoice) {
          await this.actions.onConfirmPendingVoice(pending);
        }
        const repairNow = Date.now();
        const syntheticSafeEnvelope: VoiceTranscriptEnvelope = {
          utteranceId: `manual-repair-${repairNow}`,
          transcript: pending.rawTranscript,
          confidence: 1,
          isFinal: true,
          language: uiLanguageToVoiceLanguage(uiLang),
          mode: 'command',
          sessionId: ctx.activeSessionId || 'manual-ui',
          targetTabScopeId: ctx.tabScopeId,
          targetUrl: ctx.currentUrl,
          capturedAt: repairNow,
          finalizedAt: repairNow,
        };
        const manualTiming = this.computeTimingBreakdown(
          syntheticSafeEnvelope,
          repairNow,
          'consequential_strict'
        ).timing;
        return this.executeCommandAction(
          chosen.action,
          syntheticSafeEnvelope,
          ctx,
          pending.rawTranscript,
          chosen.label,
          true,
          manualTiming
        );
      }
    }
    if (ctx.hasPendingExternalConfirmation) {
      await this.actions.onConfirmRisky();
      return {
        accepted: true,
        reason: 'confirmed_pending_proposal',
        mode: ctx.activeVoiceMode,
        actionTaken: 'CONFIRM_PENDING',
      };
    }
    if (ctx.hasPendingGoalProposal) {
      const confirmed = this.actions.onConfirmGoalProposal
        ? await this.actions.onConfirmGoalProposal()
        : await this.actions.onConfirmRisky();
      if (confirmed !== false) {
        return {
          accepted: true,
          reason: 'confirmed_goal_proposal',
          mode: ctx.activeVoiceMode,
          actionTaken: 'CONFIRM_GOAL_PROPOSAL',
        };
      }
    }
    this.actions.onNotify(
      tr(uiLang, '⚠️ No confirmation dialog is currently open', '⚠️ Hiện không có hộp thoại xác nhận nào đang mở'),
      'warning'
    );
    return {
      accepted: false,
      reason: 'no_active_confirmation',
      mode: ctx.activeVoiceMode,
    };
  }

  public resetDedup(): void {
    this.dedup.reset();
    this.pendingClarification = null;
  }

  public getPendingClarification(): PendingVoiceClarification | null {
    return this.pendingClarification;
  }

  public clearPendingClarification(): void {
    this.pendingClarification = null;
  }

  private async executeCommandAction(
    cmdAction: VoiceCommandAction,
    envelope: VoiceTranscriptEnvelope,
    ctx: VoiceExecutionContext,
    rawTranscript: string,
    interpretedLabel: string,
    fuzzyMatched: boolean,
    timing: VoiceTranscriptTimingTrace
  ): Promise<VoiceProcessOutcome> {
    const uiLang = this.resolveUiLang(ctx, envelope);

    const effectiveTiming: VoiceTranscriptTimingTrace = this.isConsequentialCommandAction(cmdAction)
      ? { ...timing, freshnessPolicy: 'consequential_strict' }
      : timing;

    if (
      this.isConsequentialCommandAction(cmdAction) &&
      effectiveTiming.totalAgeMs > this.maxTranscriptAgeMs
    ) {
      this.actions.onNotify(
        tr(uiLang, '⚠️ Ignored expired speech (stale transcript)', '⚠️ Bỏ qua câu thoại quá hạn (stale transcript)'),
        'warning'
      );
      return {
        accepted: false,
        reason: 'stale_timestamp',
        mode: 'command',
        rawTranscript,
        interpretedLabel,
        fuzzyMatched,
        timing: effectiveTiming,
      };
    }

    if (cmdAction.type === 'motion') {
      const isConfirmView =
        ctx.viewMode === 'confirm_risk' || ctx.viewMode === 'confirm_autofill';
      if (isConfirmView && cmdAction.command === 'SELECT' && ctx.focusIndex === 1) {
        this.actions.onNotify(
          tr(
            uiLang,
            '⚠️ Say "Confirm" or use a gesture to confirm',
            '⚠️ Hãy nói "Xác nhận" / "Confirm" hoặc dùng cử chỉ để xác nhận'
          ),
          'warning'
        );
        return {
          accepted: false,
          reason: 'risk_requires_explicit_confirm',
          mode: 'command',
          rawTranscript,
          interpretedLabel,
          fuzzyMatched,
          timing: effectiveTiming,
        };
      }
      this.dedup.record(envelope);
      this.lastExecutableAction = cmdAction;
      this.actions.onMotionCommand(cmdAction.command);
      return {
        accepted: true,
        reason: 'motion_command',
        mode: 'command',
        actionTaken: cmdAction.command,
        rawTranscript,
        interpretedLabel,
        fuzzyMatched,
        timing: effectiveTiming,
      };
    }

    if (cmdAction.type === 'confirm_risky') {
      if (this.isLowConfidence(envelope)) {
        this.actions.onNotify(
          tr(
            uiLang,
            '🔒 Low speech confidence — consequential actions cannot auto-confirm. Please speak clearly or use a gesture.',
            '🔒 Độ tin cậy giọng nói thấp — không tự động xác nhận thao tác quan trọng. Hãy nói rõ hoặc dùng cử chỉ.'
          ),
          'warning'
        );
        return {
          accepted: false,
          reason: 'low_confidence_consequential_blocked',
          mode: 'command',
          rawTranscript,
          interpretedLabel,
          fuzzyMatched,
          requiresConfirmation: true,
          timing: effectiveTiming,
        };
      }

      const isRiskView =
        ctx.viewMode === 'confirm_risk' || ctx.viewMode === 'confirm_autofill';

      if (isRiskView) {
        if (envelope.capturedAt < ctx.confirmGateOpenedAt) {
          this.actions.onNotify(
            tr(
              uiLang,
              '⚠️ Rejected confirmation from an older utterance spoken before the dialog opened',
              '⚠️ Từ chối xác nhận từ câu thoại cũ trước khi hộp thoại mở'
            ),
            'warning'
          );
          return {
            accepted: false,
            reason: 'stale_before_confirm_gate',
            mode: 'command',
            rawTranscript,
            interpretedLabel,
            fuzzyMatched,
            timing: effectiveTiming,
          };
        }
        this.dedup.record(envelope);
        await this.actions.onConfirmRisky();
        return {
          accepted: true,
          reason: 'confirmed_risk_gate',
          mode: 'command',
          actionTaken: 'CONFIRM_RISKY',
          rawTranscript,
          interpretedLabel,
          fuzzyMatched,
          timing: effectiveTiming,
        };
      }

      if (this.pendingClarification && !this.pendingClarification.blockedFuzzyConsequential) {
        if (envelope.capturedAt < this.pendingClarification.createdAt) {
          this.actions.onNotify(
            tr(
              uiLang,
              '⚠️ Rejected confirmation from an older utterance spoken before clarification opened',
              '⚠️ Từ chối xác nhận từ câu thoại cũ trước khi hộp thoại làm rõ mở'
            ),
            'warning'
          );
          return {
            accepted: false,
            reason: 'stale_before_confirm_gate',
            mode: 'command',
            rawTranscript,
            interpretedLabel,
            fuzzyMatched,
            timing: effectiveTiming,
          };
        }
        const chosen = this.pendingClarification.candidates[0];
        if (chosen?.action) {
          const pending = this.pendingClarification;
          this.pendingClarification = null;
          if (this.actions.onConfirmPendingVoice) {
            await this.actions.onConfirmPendingVoice(pending);
          }
          return this.executeCommandAction(
            chosen.action,
            envelope,
            ctx,
            pending.rawTranscript,
            chosen.label,
            true,
            effectiveTiming
          );
        }
      }

      if (ctx.hasPendingExternalConfirmation) {
        if (ctx.confirmGateOpenedAt > 0 && envelope.capturedAt < ctx.confirmGateOpenedAt) {
          this.actions.onNotify(
            tr(
              uiLang,
              '⚠️ Rejected confirmation from an older utterance spoken before the dialog opened',
              '⚠️ Từ chối xác nhận từ câu thoại cũ trước khi hộp thoại mở'
            ),
            'warning'
          );
          return {
            accepted: false,
            reason: 'stale_before_confirm_gate',
            mode: 'command',
            rawTranscript,
            interpretedLabel,
            fuzzyMatched,
            timing: effectiveTiming,
          };
        }
        this.dedup.record(envelope);
        await this.actions.onConfirmRisky();
        return {
          accepted: true,
          reason: 'confirmed_pending_proposal',
          mode: 'command',
          actionTaken: 'CONFIRM_PENDING',
          rawTranscript,
          interpretedLabel,
          fuzzyMatched,
          timing: effectiveTiming,
        };
      }

      if (ctx.hasPendingGoalProposal) {
        this.dedup.record(envelope);
        const confirmed = this.actions.onConfirmGoalProposal
          ? await this.actions.onConfirmGoalProposal()
          : await this.actions.onConfirmRisky();
        if (confirmed !== false) {
          return {
            accepted: true,
            reason: 'confirmed_goal_proposal',
            mode: 'command',
            actionTaken: 'CONFIRM_GOAL_PROPOSAL',
            rawTranscript,
            interpretedLabel,
            fuzzyMatched,
            timing: effectiveTiming,
          };
        }
      }

      this.actions.onNotify(
        tr(uiLang, '⚠️ No confirmation dialog is currently open', '⚠️ Hiện không có hộp thoại xác nhận nào đang mở'),
        'warning'
      );
      return {
        accepted: false,
        reason: 'no_active_confirmation',
        mode: 'command',
        rawTranscript,
        interpretedLabel,
        timing: effectiveTiming,
      };
    }

    if (cmdAction.type === 'cancel_pending') {
      this.dedup.record(envelope);
      this.pendingClarification = null;
      this.actions.onCancelPendingVoice?.();
      this.actions.onNotify(
        tr(uiLang, '❎ Cancelled pending voice request.', '❎ Đã hủy yêu cầu đang chờ.'),
        'info'
      );
      return {
        accepted: true,
        reason: 'cancelled_pending',
        mode: 'command',
        actionTaken: 'CANCEL_PENDING',
        rawTranscript,
        interpretedLabel,
        timing: effectiveTiming,
      };
    }

    if (cmdAction.type === 'correct_last') {
      this.dedup.record(envelope);
      this.pendingClarification = null;
      this.actions.onCorrectLastVoice?.();
      this.actions.onOpenIntentPicker();
      this.actions.onNotify(
        tr(
          uiLang,
          '✏️ Opened command / goal correction panel.',
          '✏️ Đã mở bảng sửa lại câu lệnh / mục tiêu.'
        )
      );
      return {
        accepted: true,
        reason: 'requested_correction',
        mode: 'command',
        actionTaken: 'CORRECT_LAST',
        rawTranscript,
        interpretedLabel,
        timing: effectiveTiming,
      };
    }

    if (cmdAction.type === 'repeat_last') {
      this.dedup.record(envelope);
      if (this.actions.onRepeatLastVoice) {
        await this.actions.onRepeatLastVoice();
        return {
          accepted: true,
          reason: 'repeated_last',
          mode: 'command',
          actionTaken: 'REPEAT_LAST',
          rawTranscript,
          interpretedLabel,
          timing: effectiveTiming,
        };
      }
      if (this.lastExecutableAction && this.lastExecutableAction.type === 'motion') {
        this.actions.onMotionCommand(this.lastExecutableAction.command);
        return {
          accepted: true,
          reason: 'repeated_last',
          mode: 'command',
          actionTaken: this.lastExecutableAction.command,
          rawTranscript,
          interpretedLabel,
          timing: effectiveTiming,
        };
      }
      if (this.lastGoalText) {
        await this.actions.onSetIntentGoal(this.lastGoalText);
        return {
          accepted: true,
          reason: 'repeated_last',
          mode: 'command',
          actionTaken: this.lastGoalText,
          rawTranscript,
          interpretedLabel,
          timing: effectiveTiming,
        };
      }
      this.actions.onNotify(
        tr(uiLang, 'ℹ️ No previous action to repeat yet.', 'ℹ️ Chưa có thao tác trước đó để lặp lại.')
      );
      return {
        accepted: false,
        reason: 'nothing_to_repeat',
        mode: 'command',
        rawTranscript,
        interpretedLabel,
        timing: effectiveTiming,
      };
    }

    if (cmdAction.type === 'route_goal') {
      if (cmdAction.isConsequential && this.isLowConfidence(envelope)) {
        this.actions.onNotify(
          tr(
            uiLang,
            '🔒 Low speech confidence — consequential actions will not run automatically.',
            '🔒 Độ tin cậy giọng nói thấp — không tự động thực thi thao tác quan trọng.'
          ),
          'warning'
        );
        return {
          accepted: false,
          reason: 'low_confidence_consequential_blocked',
          mode: 'command',
          rawTranscript,
          interpretedLabel,
          fuzzyMatched,
          requiresConfirmation: true,
          timing: effectiveTiming,
        };
      }
      this.dedup.record(envelope);
      this.lastGoalText = cmdAction.goalText;
      await this.actions.onSetIntentGoal(cmdAction.goalText);
      return {
        accepted: true,
        reason: 'routed_command_goal',
        mode: 'command',
        actionTaken: cmdAction.goalText,
        rawTranscript,
        interpretedLabel,
        fuzzyMatched,
        timing: effectiveTiming,
      };
    }

    if (cmdAction.type === 'intent_picker') {
      this.dedup.record(envelope);
      this.actions.onOpenIntentPicker();
      return {
        accepted: true,
        reason: 'opened_intent_picker',
        mode: 'command',
        actionTaken: 'OPEN_INTENT_PICKER',
        rawTranscript,
        interpretedLabel,
        fuzzyMatched,
        timing: effectiveTiming,
      };
    }

    if (cmdAction.type === 'clear_intent') {
      this.dedup.record(envelope);
      this.actions.onClearIntent();
      return {
        accepted: true,
        reason: 'cleared_intent',
        mode: 'command',
        actionTaken: 'CLEAR_INTENT',
        rawTranscript,
        interpretedLabel,
        fuzzyMatched,
        timing: effectiveTiming,
      };
    }

    if (cmdAction.type === 'stop_listening') {
      this.dedup.record(envelope);
      this.actions.onStopListening();
      return {
        accepted: true,
        reason: 'stopped_listening',
        mode: 'command',
        actionTaken: 'STOP_LISTENING',
        rawTranscript,
        interpretedLabel,
        fuzzyMatched,
        timing: effectiveTiming,
      };
    }

    this.dedup.record(envelope);
    this.actions.onSwitchVoiceMode(cmdAction.mode);
    return {
      accepted: true,
      reason: 'switched_voice_mode',
      mode: 'command',
      actionTaken: cmdAction.mode,
      rawTranscript,
      interpretedLabel,
      fuzzyMatched,
      timing: effectiveTiming,
    };
  }

  public async processEnvelope(
    envelope: VoiceTranscriptEnvelope,
    ctx: VoiceExecutionContext,
    now = Date.now()
  ): Promise<VoiceProcessOutcome> {
    if (!ctx.enabled) {
      return { accepted: false, reason: 'companion_disabled', mode: envelope.mode };
    }
    if (ctx.sleeping) {
      return { accepted: false, reason: 'companion_sleeping', mode: envelope.mode };
    }
    if (!envelope.isFinal) {
      return { accepted: false, reason: 'interim_only', mode: envelope.mode };
    }
    const uiLang = this.resolveUiLang(ctx, envelope);

    const hasValidFinalizedAtCheck =
      typeof envelope.finalizedAt === 'number' &&
      Number.isFinite(envelope.finalizedAt) &&
      envelope.finalizedAt >= envelope.capturedAt;
    const basePolicy: VoiceFreshnessPolicy = hasValidFinalizedAtCheck
      ? 'utterance_and_delivery'
      : 'legacy_capture_age';
    const { hasValidFinalizedAt, timing } = this.computeTimingBreakdown(envelope, now, basePolicy);

    const finalizeOutcome = (outcome: VoiceProcessOutcome): VoiceProcessOutcome =>
      outcome.timing ? outcome : { ...outcome, timing };

    if (!ctx.activeSessionId || !envelope.sessionId || envelope.sessionId !== ctx.activeSessionId) {
      this.actions.onNotify(
        tr(uiLang, '⚠️ Voice session is invalid or has ended', '⚠️ Phiên giọng nói không hợp lệ hoặc đã kết thúc'),
        'warning'
      );
      return finalizeOutcome({ accepted: false, reason: 'session_mismatch', mode: envelope.mode });
    }
    if (envelope.mode !== ctx.activeVoiceMode) {
      this.actions.onNotify(
        tr(
          uiLang,
          '⚠️ Voice mode changed — ignored earlier speech',
          '⚠️ Chế độ giọng nói đã thay đổi — bỏ qua câu thoại trước đó'
        ),
        'warning'
      );
      return finalizeOutcome({ accepted: false, reason: 'mode_mismatch', mode: envelope.mode });
    }

    // Distinguish delivery delay (now - finalizedAt) from utterance speaking duration (finalizedAt - capturedAt).
    // Envelopes without finalizedAt (legacy/synthetic) still enforce now - capturedAt <= maxTranscriptAgeMs.
    if (
      timing.deliveryDelayMs > this.maxTranscriptAgeMs ||
      (hasValidFinalizedAt &&
        (timing.utteranceDurationMs > this.maxUtteranceDurationMs ||
          timing.totalAgeMs > this.maxUtteranceDurationMs + this.maxTranscriptAgeMs))
    ) {
      this.actions.onNotify(
        tr(uiLang, '⚠️ Ignored expired speech (stale transcript)', '⚠️ Bỏ qua câu thoại quá hạn (stale transcript)'),
        'warning'
      );
      return finalizeOutcome({ accepted: false, reason: 'stale_timestamp', mode: envelope.mode });
    }
    if (ctx.tabScopeId && (!envelope.targetTabScopeId || envelope.targetTabScopeId !== ctx.tabScopeId)) {
      this.actions.onNotify(
        tr(uiLang, '⚠️ Ignored speech from another tab or session', '⚠️ Bỏ qua giọng nói từ tab/phiên khác'),
        'warning'
      );
      return finalizeOutcome({ accepted: false, reason: 'tab_scope_mismatch', mode: envelope.mode });
    }
    if (ctx.currentUrl && (!envelope.targetUrl || envelope.targetUrl !== ctx.currentUrl)) {
      this.actions.onNotify(
        tr(uiLang, '⚠️ Page changed — ignored previous speech', '⚠️ Trang đã chuyển đổi, bỏ qua câu thoại cũ'),
        'warning'
      );
      return finalizeOutcome({ accepted: false, reason: 'url_mismatch', mode: envelope.mode });
    }

    const dedupCheck = this.dedup.check(envelope);
    if (!dedupCheck.ok) {
      return finalizeOutcome({ accepted: false, reason: dedupCheck.reason, mode: envelope.mode });
    }

    // Exact page-scroll commands are safe utility actions in Goal mode too.
    // They must not become a natural-language goal, AI request, or web search.
    if (envelope.mode === 'intent') {
      const exactMotion = parseVoiceCommand(envelope.transcript, envelope.language);
      if (
        exactMotion?.type === 'motion' &&
        (exactMotion.command === 'SCROLL_UP' ||
          exactMotion.command === 'SCROLL_DOWN' ||
          exactMotion.command === 'SCROLL_TOP' ||
          exactMotion.command === 'SCROLL_BOTTOM')
      ) {
        this.dedup.record(envelope);
        this.lastExecutableAction = exactMotion;
        this.actions.onInterpretationUpdated?.({
          rawTranscript: envelope.transcript,
          interpretedLabel: exactMotion.label,
          fuzzyMatched: false,
          requiresConfirmation: false,
          tone: 'info',
        });
        this.actions.onMotionCommand(exactMotion.command);
        return finalizeOutcome({
          accepted: true,
          reason: 'scroll_command',
          mode: 'intent',
          actionTaken: exactMotion.command,
          rawTranscript: envelope.transcript,
          interpretedLabel: exactMotion.label,
          fuzzyMatched: false,
        });
      }

      const maybeConsequentialCmd = parseVoiceCommand(envelope.transcript, envelope.language);
      if (this.isConsequentialCommandAction(maybeConsequentialCmd)) {
        const strictTiming: VoiceTranscriptTimingTrace = {
          ...timing,
          freshnessPolicy: 'consequential_strict',
        };
        if (strictTiming.totalAgeMs > this.maxTranscriptAgeMs) {
          this.actions.onNotify(
            tr(uiLang, '⚠️ Ignored expired speech (stale transcript)', '⚠️ Bỏ qua câu thoại quá hạn (stale transcript)'),
            'warning'
          );
          return {
            accepted: false,
            reason: 'stale_timestamp',
            mode: 'intent',
            rawTranscript: envelope.transcript,
            timing: strictTiming,
          };
        }
        if (this.isLowConfidence(envelope)) {
          this.actions.onNotify(
            tr(
              uiLang,
              '🔒 Low speech confidence — consequential actions cannot run automatically.',
              '🔒 Độ tin cậy giọng nói thấp — không tự động xử lý lệnh có tác động quan trọng.'
            ),
            'warning'
          );
          return {
            accepted: false,
            reason: 'low_confidence_consequential_blocked',
            mode: 'intent',
            rawTranscript: envelope.transcript,
            requiresConfirmation: true,
            timing: strictTiming,
          };
        }
      }

      const interp = interpretVoiceTranscript(envelope.transcript, 'intent', envelope.language);
      this.actions.onInterpretationUpdated?.({
        rawTranscript: interp.rawTranscript,
        interpretedLabel: interp.interpretedLabel,
        fuzzyMatched: false,
        requiresConfirmation: false,
        tone: interp.matchType === 'unrecognized' ? 'warning' : 'info',
      });

      if (interp.matchType === 'unrecognized') {
        await this.actions.onUnclearIntentGoal?.(envelope.transcript);
        this.actions.onNotify(
          tr(
            uiLang,
            `⚠️ Goal unclear from "${envelope.transcript}" — choose an option in the overlay or speak clearly.`,
            `⚠️ Chưa rõ mục tiêu từ "${envelope.transcript}" — chọn hướng trong lớp phủ hoặc nói rõ hơn.`
          ),
          'warning'
        );
        return finalizeOutcome({
          accepted: false,
          reason: 'ambiguous_intent_utterance',
          mode: 'intent',
          rawTranscript: interp.rawTranscript,
          interpretedLabel: interp.interpretedLabel,
          clarificationPrompt: tr(
            uiLang,
            'What would you like to search for or open?',
            'Bạn muốn tìm gì hoặc mở trang nào?'
          ),
        });
      }

      this.dedup.record(envelope);
      this.lastGoalText = envelope.transcript;
      await this.actions.onSetIntentGoal(envelope.transcript);
      return finalizeOutcome({
        accepted: true,
        reason: 'intent_compiled',
        mode: 'intent',
        actionTaken: envelope.transcript,
        rawTranscript: interp.rawTranscript,
        interpretedLabel: interp.interpretedLabel,
        fuzzyMatched: false,
      });
    }

    if (envelope.mode === 'command') {
      const interp = interpretVoiceTranscript(envelope.transcript, 'command', envelope.language);
      const isCommandWarning =
        interp.requiresConfirmation || interp.matchType === 'unrecognized';
      const unrecognizedHint =
        interp.matchType === 'unrecognized'
          ? tr(
              uiLang,
              'Command mode expects phrases like "down", "select", "back" — choose "Speak a goal" for natural requests.',
              'Chế độ Lệnh nhận "xuống", "chọn", "quay lại" — hãy chọn "Nói mục tiêu" để nói yêu cầu tự nhiên.'
            )
          : undefined;
      this.actions.onInterpretationUpdated?.({
        rawTranscript: interp.rawTranscript,
        interpretedLabel: interp.interpretedLabel,
        fuzzyMatched: interp.fuzzyMatched,
        requiresConfirmation: interp.requiresConfirmation,
        tone: isCommandWarning ? 'warning' : 'info',
        clarificationPrompt: unrecognizedHint,
        candidates: interp.ambiguousCandidates,
      });

      if (interp.matchType === 'exact_alias' && interp.action) {
        return this.executeCommandAction(
          interp.action,
          envelope,
          ctx,
          interp.rawTranscript,
          interp.interpretedLabel,
          false,
          timing
        );
      }

      if (interp.blockedFuzzyConsequential) {
        this.pendingClarification = null;
        this.actions.onNotify(
          tr(
            uiLang,
            `🔒 Blocked fuzzy auto-confirm for "${envelope.transcript}". Speak clearly or use a gesture.`,
            `🔒 Không tự động xác nhận mờ cho "${envelope.transcript}". Vui lòng nói rõ lệnh hoặc dùng cử chỉ.`
          ),
          'warning'
        );
        return finalizeOutcome({
          accepted: false,
          reason: 'fuzzy_consequential_blocked',
          mode: 'command',
          rawTranscript: interp.rawTranscript,
          interpretedLabel: interp.interpretedLabel,
          fuzzyMatched: true,
          requiresConfirmation: true,
          clarificationPrompt: tr(
            uiLang,
            'Fuzzy matching is disabled for consequential actions — speak clearly or use a gesture.',
            'Không dùng khớp mờ cho thao tác quan trọng — hãy nói rõ hoặc dùng cử chỉ.'
          ),
          candidates: interp.ambiguousCandidates,
        });
      }

      if (
        (interp.matchType === 'fuzzy_alias' || interp.matchType === 'ambiguous') &&
        interp.ambiguousCandidates &&
        interp.ambiguousCandidates.length > 0
      ) {
        this.dedup.record(envelope);
        this.pendingClarification = {
          rawTranscript: interp.rawTranscript,
          interpretedLabel: interp.interpretedLabel,
          fuzzyMatched: true,
          candidates: interp.ambiguousCandidates,
          createdAt: now,
        };
        const prompt =
          interp.matchType === 'fuzzy_alias'
            ? tr(
                uiLang,
                `Did you mean "${interp.ambiguousCandidates[0].label}"? Say "Confirm", "Correct", or "Cancel".`,
                `Có phải bạn muốn "${interp.ambiguousCandidates[0].label}"? Nói "Xác nhận", "Sửa lại" hoặc "Hủy lệnh".`
              )
            : tr(
                uiLang,
                `Unclear speech ("${interp.rawTranscript}"). Pick the right command or say "Correct":`,
                `Nghe chưa rõ ("${interp.rawTranscript}"). Chọn lệnh đúng hoặc nói "Sửa lại":`
              );
        this.actions.onNotify(`⚠️ ${prompt}`, 'warning');
        return finalizeOutcome({
          accepted: false,
          reason:
            interp.matchType === 'fuzzy_alias'
              ? 'fuzzy_confirmation_required'
              : 'ambiguous_command',
          mode: 'command',
          rawTranscript: interp.rawTranscript,
          interpretedLabel: interp.interpretedLabel,
          fuzzyMatched: true,
          requiresConfirmation: true,
          clarificationPrompt: prompt,
          candidates: interp.ambiguousCandidates,
        });
      }

      this.actions.onNotify(
        tr(
          uiLang,
          `⚠️ Unrecognized command: "${envelope.transcript}"`,
          `⚠️ Không khớp lệnh: "${envelope.transcript}"`
        ),
        'warning'
      );
      return finalizeOutcome({
        accepted: false,
        reason: 'unknown_command',
        mode: 'command',
        rawTranscript: interp.rawTranscript,
        interpretedLabel: interp.interpretedLabel,
        fuzzyMatched: false,
      });
    }

    // Dictation mode: only explicit "nudge ..." escape phrases exit; all other words dictate strictly
    const escape = parseDictationControlEscape(envelope.transcript);
    if (escape === 'stop_listening') {
      this.dedup.record(envelope);
      this.actions.onStopListening();
      return finalizeOutcome({
        accepted: true,
        reason: 'dictation_escape_stop',
        mode: 'dictation',
        actionTaken: 'STOP_LISTENING',
        rawTranscript: envelope.transcript,
        interpretedLabel: tr(uiLang, 'Stop Mic (nudge escape)', 'Tắt Micro (nudge escape)'),
      });
    }
    if (escape === 'switch_command') {
      this.dedup.record(envelope);
      this.actions.onSwitchVoiceMode('command');
      return finalizeOutcome({
        accepted: true,
        reason: 'dictation_escape_command',
        mode: 'dictation',
        actionTaken: 'command',
        rawTranscript: envelope.transcript,
        interpretedLabel: tr(uiLang, 'Command mode (nudge escape)', 'Chế độ Lệnh (nudge escape)'),
      });
    }

    if (ctx.viewMode === 'confirm_risk' || ctx.viewMode === 'confirm_autofill') {
      this.actions.onNotify(
        tr(
          uiLang,
          '⚠️ Safety confirmation dialog is open — dictation paused',
          '⚠️ Đang mở xác nhận an toàn — không thể nhập liệu'
        ),
        'warning'
      );
      return finalizeOutcome({
        accepted: false,
        reason: 'blocked_during_risk_confirm',
        mode: 'dictation',
        rawTranscript: envelope.transcript,
      });
    }
    if (!ctx.hasSelectedDictationTarget || !ctx.selectedDictationTargetConnected) {
      this.actions.onNotify(
        tr(
          uiLang,
          '⚠️ Select a valid input field before dictating',
          '⚠️ Hãy chọn một ô nhập liệu hợp lệ trước khi đọc chính tả'
        ),
        'warning'
      );
      return finalizeOutcome({
        accepted: false,
        reason: 'no_selected_target',
        mode: 'dictation',
        rawTranscript: envelope.transcript,
      });
    }
    if (ctx.selectedDictationTargetSensitive) {
      this.actions.onNotify(
        tr(
          uiLang,
          '🔒 Sensitive field is protected from dictation',
          '🔒 Trường nhạy cảm được bảo vệ khỏi đọc chính tả'
        ),
        'warning'
      );
      return finalizeOutcome({
        accepted: false,
        reason: 'sensitive_target_blocked',
        mode: 'dictation',
        rawTranscript: envelope.transcript,
      });
    }
    if (ctx.selectedDictationTargetReadOnly) {
      this.actions.onNotify(
        tr(
          uiLang,
          '⚠️ Read-only input field — cannot insert text',
          '⚠️ Ô nhập liệu chỉ đọc — không thể chèn văn bản'
        ),
        'warning'
      );
      return finalizeOutcome({
        accepted: false,
        reason: 'readonly_target_blocked',
        mode: 'dictation',
      });
    }
    if (
      envelope.capturedDictationTargetNudgeId !== undefined &&
      envelope.capturedDictationTargetNudgeId !== (ctx.selectedDictationTargetNudgeId ?? null)
    ) {
      this.actions.onNotify(
        tr(
          uiLang,
          '⚠️ Input field changed since speech started — select it again and dictate',
          '⚠️ Ô nhập liệu đã đổi từ lúc bắt đầu nói — hãy chọn lại và đọc'
        ),
        'warning'
      );
      return finalizeOutcome({
        accepted: false,
        reason: 'dictation_target_changed',
        mode: 'dictation',
        rawTranscript: envelope.transcript,
      });
    }
    if (
      envelope.capturedDictationTargetSnapshotId !== undefined &&
      envelope.capturedDictationTargetSnapshotId !== (ctx.selectedDictationTargetSnapshotId ?? null)
    ) {
      this.actions.onNotify(
        tr(
          uiLang,
          '⚠️ Input field state changed — please re-select the field',
          '⚠️ Trạng thái ô nhập liệu đã thay đổi, hãy chọn lại trường'
        )
      );
      return finalizeOutcome({
        accepted: false,
        reason: 'stale_target_snapshot',
        mode: 'dictation',
        rawTranscript: envelope.transcript,
      });
    }
    if (
      ctx.selectedDictationTargetSnapshotId &&
      ctx.selectedDictationTargetSnapshotId !== ctx.currentSnapshotId
    ) {
      this.actions.onNotify(
        tr(
          uiLang,
          '⚠️ Input field changed — please re-select the field',
          '⚠️ Ô nhập liệu đã thay đổi, hãy chọn lại trường'
        )
      );
      return finalizeOutcome({
        accepted: false,
        reason: 'stale_target_snapshot',
        mode: 'dictation',
      });
    }

    const inserted = await this.actions.onDictateText(envelope.transcript);
    if (!inserted) {
      return finalizeOutcome({
        accepted: false,
        reason: 'dictation_target_revalidation_failed',
        mode: 'dictation',
        rawTranscript: envelope.transcript,
      });
    }
    this.dedup.record(envelope);
    const dictLabel = tr(
      uiLang,
      `Verbatim dictation: "${envelope.transcript}"`,
      `Chính tả nguyên văn: "${envelope.transcript}"`
    );
    this.actions.onInterpretationUpdated?.({
      rawTranscript: envelope.transcript,
      interpretedLabel: dictLabel,
      fuzzyMatched: false,
      requiresConfirmation: false,
    });
    return finalizeOutcome({
      accepted: true,
      reason: 'dictated_text',
      mode: 'dictation',
      actionTaken: envelope.transcript,
      rawTranscript: envelope.transcript,
      interpretedLabel: dictLabel,
      fuzzyMatched: false,
    });
  }
}
