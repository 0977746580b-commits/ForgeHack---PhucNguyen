import { formatAiUnavailableStatus, t, type UiLanguage } from '../shared/i18n';
import { getMotionTransition, getScrollBehavior } from '../shared/reducedMotion';
import type { ControlMode, GestureFeedbackSnapshot, ImpactMetrics } from '../shared/types';
import type { IntentPlan, IntentRoutingDecision, LlmResolutionStatus } from '../shared/intentTypes';
import type { VoiceInterpretationCandidate, VoiceMode, VoiceStatusSnapshot } from '../shared/voiceTypes';
import { ClusterKeyboardState, type KeyboardKeyOption } from './clusterKeyboard';
import type { OverlayChoiceCard } from './overlayViewModel';
import type { PendingRiskConfirmation } from './safetyLayer';
import type { AdaptiveActionItem } from '../shared/types';

export type OverlayViewMode =
  | 'home'
  | 'intent_picker'
  | 'intent_workspace'
  | 'browse_groups'
  | 'group'
  | 'utilities'
  | 'power_menu'
  | 'option_picker'
  | 'keyboard'
  | 'confirm_risk'
  | 'confirm_autofill'
  | 'review_form_summary';

export interface OptionPickerPending {
  targetNudgeId: string;
  targetLabel: string;
  expectedRawLabel: string;
  options: Array<{ index: number; value: string; label: string; selected: boolean; disabled: boolean }>;
  returnView: 'home' | 'group' | 'intent_workspace';
}

export interface FormReviewFieldSummary {
  label: string;
  valuePreview: string;
  filled: boolean;
  required: boolean;
}

export interface FormReviewPending {
  formId: string;
  fields: FormReviewFieldSummary[];
  submitItem: AdaptiveActionItem | null;
}

export interface AutoFillPreviewField {
  nudgeId: string;
  fieldLabel: string;
  fieldType: 'fullName' | 'phone' | 'email' | 'address';
  maskedPreview: string;
  value: string;
}

export interface PendingAutoFillPreview {
  fields: AutoFillPreviewField[];
  skippedExistingCount: number;
}

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export function inferToastTone(message: string, explicitTone?: ToastTone): ToastTone {
  if (explicitTone) return explicitTone;
  const msg = message.trim();
  if (/^(❌|🚫)/.test(msg)) return 'error';
  if (/^(⚠️|🔒|❓|⏸)|unrecognized|không khớp/i.test(msg)) return 'warning';
  if (/^(🎤|🗣️|✍️|⏳|⏹️|❎|✏️|ℹ️|←|🎯|🌐|☀️)/.test(msg)) return 'info';
  return 'success';
}

export interface VoiceInterpretationDisplay {
  rawTranscript: string;
  interpretedLabel: string;
  fuzzyMatched: boolean;
  requiresConfirmation: boolean;
  tone?: ToastTone;
  clarificationPrompt?: string;
  candidates?: VoiceInterpretationCandidate[];
}

export interface OverlayRenderState {
  enabled: boolean;
  compact: boolean;
  sleeping: boolean;
  viewMode: OverlayViewMode;
  viewHeading: string;
  viewSubtitle?: string;
  pageIntent: string;
  controlMode: ControlMode;
  scanProgress: number;
  focusIndex: number;
  activeChoices: OverlayChoiceCard[];
  keyboard: ClusterKeyboardState;
  keyboardOptions: KeyboardKeyOption[];
  riskPending: PendingRiskConfirmation | null;
  autoFillPending: PendingAutoFillPreview | null;
  activeIntentPlan: IntentPlan | null;
  activeRoutingDecision?: IntentRoutingDecision | null;
  aiStatus?: LlmResolutionStatus | null;
  crossNavRegrounded?: boolean;
  optionPickerPending: OptionPickerPending | null;
  formReviewPending: FormReviewPending | null;
  voiceStatus?: VoiceStatusSnapshot;
  lastVoiceInterpretation?: VoiceInterpretationDisplay | null;
  gestureFeedback?: GestureFeedbackSnapshot | null;
  metrics: ImpactMetrics;
  toastMessage: string;
  toastTone?: ToastTone;
  uiLang?: UiLanguage;
}

function formatVoiceModeShort(mode: VoiceMode, uiLang: UiLanguage = 'en'): string {
  if (mode === 'intent') return t(uiLang, 'Goal', 'Mục tiêu');
  if (mode === 'command') return t(uiLang, 'Command', 'Lệnh');
  return t(uiLang, 'Dictate', 'Đọc chữ');
}

export const HOST_ID = 'nudge-companion-host';
export const HIGHLIGHT_RING_ID = 'nudge-dom-highlight-ring';

const STYLES = `
  :host {
    all: initial;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  }
  .nudge-dock {
    position: fixed;
    right: 16px;
    bottom: 16px;
    width: 288px;
    max-width: calc(100vw - 32px);
    background: #0f172a;
    color: #f8fafc;
    border: 1.5px solid #334155;
    border-radius: 14px;
    box-shadow: 0 16px 36px rgba(2, 6, 23, 0.52);
    z-index: 2147483647;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .nudge-dock.is-compact {
    width: 266px;
  }
  .nudge-dock.is-compact .nudge-header {
    padding: 8px 10px;
  }
  .nudge-dock.is-compact .nudge-body {
    padding: 8px 9px;
    gap: 6px;
  }
  .nudge-dock.is-compact .nudge-card {
    padding: 7px 9px;
  }
  .nudge-dock.is-compact .nudge-card-hint {
    display: none;
  }
  .nudge-sleep-wrap {
    position: fixed;
    right: 16px;
    bottom: 16px;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 6px;
    z-index: 2147483647;
    max-width: calc(100vw - 32px);
  }
  .nudge-sleep-pill {
    position: relative;
    background: #0f172a;
    color: #e2e8f0;
    border: 1.5px solid #38bdf8;
    border-radius: 999px;
    padding: 8px 14px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    box-shadow: 0 10px 24px rgba(2, 6, 23, 0.45);
  }
  .nudge-sleep-wrap .nudge-gesture-meter {
    width: 268px;
    box-shadow: 0 10px 24px rgba(2, 6, 23, 0.45);
  }
  .nudge-sleep-pill:focus-visible {
    outline: 3px solid #facc15;
    outline-offset: 2px;
  }
  .nudge-header {
    padding: 9px 11px;
    background: #162033;
    border-bottom: 1px solid #263246;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .nudge-title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .nudge-brand-wrap {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }
  .nudge-mark {
    width: 20px;
    height: 20px;
    border-radius: 6px;
    background: #38bdf8;
    color: #082f49;
    font-weight: 800;
    font-size: 12px;
    display: grid;
    place-items: center;
    flex-shrink: 0;
  }
  .nudge-brand {
    font-weight: 700;
    font-size: 13px;
    color: #f8fafc;
    letter-spacing: 0.2px;
  }
  .nudge-context-pill {
    font-size: 11px;
    font-weight: 600;
    background: #1e293b;
    border: 1px solid #334155;
    color: #bae6fd;
    padding: 2px 8px;
    border-radius: 999px;
    max-width: 170px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .nudge-context-pill.is-intent {
    background: rgba(14, 165, 233, 0.16);
    border-color: #38bdf8;
    color: #e0f2fe;
  }
  .nudge-scan-bar {
    height: 3px;
    background: #1e293b;
    width: 100%;
    overflow: hidden;
  }
  .nudge-scan-fill {
    height: 100%;
    background: linear-gradient(90deg, #38bdf8, #facc15);
    transition: width 80ms linear;
  }
  .nudge-body {
    padding: 9px 10px;
    overflow-y: auto;
    max-height: 54vh;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .nudge-view-meta {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    padding: 0 2px 2px;
  }
  .nudge-view-title {
    font-size: 12px;
    font-weight: 700;
    color: #e2e8f0;
  }
  .nudge-view-sub {
    font-size: 11px;
    color: #94a3b8;
    white-space: nowrap;
  }
  .nudge-card {
    background: #182338;
    border: 1.5px solid #2d3c54;
    border-radius: 10px;
    padding: 8px 10px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    cursor: pointer;
    transition: border-color 90ms ease, background-color 90ms ease;
    text-align: left;
    color: #f8fafc;
    width: 100%;
    box-sizing: border-box;
  }
  .nudge-card:hover {
    border-color: #64748b;
  }
  .nudge-card.is-primary {
    border-color: #0284c7;
    background: #162a45;
  }
  .nudge-card.is-active {
    border-color: #34d399;
  }
  .nudge-card.is-focused {
    background: #1e3a8a;
    border-color: #facc15;
    box-shadow: inset 3px 0 0 #facc15, 0 0 0 2px rgba(250, 204, 21, 0.25);
  }
  .nudge-card.is-risky {
    border-color: #ef4444;
  }
  .nudge-card.is-risky.is-focused {
    background: #7f1d1d;
    border-color: #fde047;
    box-shadow: inset 3px 0 0 #fde047, 0 0 0 2px rgba(250, 204, 21, 0.25);
  }
  .nudge-card.is-back {
    background: #1e293b;
    border-color: #475569;
  }
  .nudge-card-main {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .nudge-card-label {
    font-size: 13px;
    font-weight: 600;
    line-height: 1.3;
    word-break: break-word;
    display: flex;
    align-items: baseline;
    gap: 5px;
  }
  .nudge-focus-arrow {
    color: #facc15;
    font-size: 11px;
    flex-shrink: 0;
  }
  .nudge-card-hint {
    font-size: 11px;
    color: #cbd5e1;
    line-height: 1.3;
  }
  .nudge-pill {
    font-size: 10.5px;
    font-weight: 700;
    padding: 2px 7px;
    border-radius: 6px;
    background: rgba(15, 23, 42, 0.72);
    border: 1px solid rgba(148, 163, 184, 0.22);
    color: #e2e8f0;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .nudge-card.is-focused .nudge-pill {
    background: rgba(250, 204, 21, 0.16);
    border-color: rgba(250, 204, 21, 0.5);
    color: #fef08a;
  }
  .nudge-kb-preview {
    background: #020617;
    border: 1.5px solid #38bdf8;
    border-radius: 9px;
    padding: 7px 9px;
    font-size: 13.5px;
    font-weight: 600;
    min-height: 20px;
    color: #f8fafc;
    word-break: break-word;
  }
  .nudge-kb-buffer {
    color: #facc15;
    margin-left: 5px;
    font-size: 11px;
  }
  .nudge-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 5px;
  }
  .nudge-grid .nudge-card.span-2 {
    grid-column: span 2;
  }
  .nudge-footer {
    padding: 7px 10px;
    background: #162033;
    border-top: 1px solid #263246;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: #cbd5e1;
    gap: 6px;
  }
  .nudge-footer-status {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .nudge-pos-chip {
    background: #0f172a;
    border: 1px solid #334155;
    border-radius: 5px;
    padding: 1px 6px;
    color: #facc15;
    font-weight: 700;
    font-size: 10.5px;
  }
  .nudge-hide-btn {
    background: #334155;
    color: #f8fafc;
    border: 1px solid #475569;
    border-radius: 6px;
    padding: 3px 8px;
    cursor: pointer;
    font-size: 11px;
    font-weight: 600;
    flex-shrink: 0;
  }
  .nudge-hide-btn:hover {
    background: #475569;
  }
  .nudge-toast {
    background: #064e3b;
    color: #ecfdf5;
    border-bottom: 1px solid #10b981;
    padding: 5px 10px;
    font-size: 11px;
    font-weight: 600;
    text-align: center;
  }
  .nudge-toast.is-success {
    background: #064e3b;
    color: #ecfdf5;
    border-bottom: 1px solid #10b981;
  }
  .nudge-toast.is-warning {
    background: #78350f;
    color: #fef3c7;
    border-bottom: 1px solid #f59e0b;
  }
  .nudge-toast.is-error {
    background: #7f1d1d;
    color: #fee2e2;
    border-bottom: 1px solid #ef4444;
  }
  .nudge-toast.is-info {
    background: #0c4a6e;
    color: #e0f2fe;
    border-bottom: 1px solid #38bdf8;
  }
  .nudge-voice-banner {
    padding: 5px 10px;
    font-size: 11px;
    font-weight: 600;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    border-bottom: 1px solid #263246;
    background: #0f172a;
    color: #bae6fd;
  }
  .nudge-voice-banner.is-listening {
    background: #0c4a6e;
    color: #e0f2fe;
    border-bottom-color: #38bdf8;
  }
  .nudge-voice-banner.is-listening.is-mode-command {
    background: #1e293b;
    color: #fef3c7;
    border-bottom-color: #f59e0b;
  }
  .nudge-voice-banner.is-listening.is-mode-dictation {
    background: #312e81;
    color: #e0e7ff;
    border-bottom-color: #818cf8;
  }
  .nudge-voice-banner.is-processing {
    background: #312e81;
    color: #e0e7ff;
  }
  .nudge-voice-banner.is-error {
    background: #7f1d1d;
    color: #fee2e2;
  }
  .nudge-warn-box {
    font-size: 11px;
    color: #fde68a;
    background: rgba(120, 53, 15, 0.45);
    border: 1px solid #f59e0b;
    border-radius: 8px;
    padding: 6px 8px;
    line-height: 1.35;
  }
  .nudge-ai-status {
    padding: 5px 10px;
    font-size: 11px;
    line-height: 1.35;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 3px 8px;
    border-bottom: 1px solid #263246;
    background: #131c2e;
    color: #cbd5e1;
  }
  .nudge-ai-status.is-warning {
    background: #271b0d;
    border-bottom-color: #92400e;
    color: #fde68a;
  }
  .nudge-ai-status-msg {
    min-width: 0;
    font-weight: 600;
  }
  .nudge-ai-status-eta {
    flex-shrink: 0;
    font-size: 10.5px;
    color: #94a3b8;
    white-space: nowrap;
  }
  .nudge-ai-status.is-warning .nudge-ai-status-eta {
    color: #fcd34d;
  }
  .nudge-gesture-meter {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px 8px;
    border-radius: 8px;
    background: #0b1324;
    border: 1px solid #334155;
    font-size: 11px;
    line-height: 1.3;
    color: #cbd5e1;
  }
  .nudge-gesture-meter.is-ready {
    background: #0d1628;
    border-color: #263246;
    padding: 4px 8px;
  }
  .nudge-gesture-meter.is-arming {
    border-color: #38bdf8;
    background: #0c1f38;
  }
  .nudge-gesture-meter.is-holding_short,
  .nudge-gesture-meter.is-holding_long {
    border-color: #facc15;
    background: #172554;
    color: #f8fafc;
  }
  .nudge-gesture-meter.is-triggered {
    border-color: #10b981;
    background: #064e3b;
    color: #ecfdf5;
  }
  .nudge-gesture-meter.is-cancelled,
  .nudge-gesture-meter.is-tracking_lost {
    border-color: #f59e0b;
    background: #451a03;
    color: #fde68a;
  }
  .nudge-gesture-meter.is-release_to_rearm {
    border-color: #38bdf8;
    background: #0c4a6e;
    color: #e0f2fe;
  }
  .nudge-gesture-meter-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .nudge-gesture-meter-label {
    font-weight: 700;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .nudge-gesture-meter-pct {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
    color: #93c5fd;
  }
  .nudge-gesture-meter.is-holding_short .nudge-gesture-meter-pct,
  .nudge-gesture-meter.is-holding_long .nudge-gesture-meter-pct {
    color: #fde047;
  }
  .nudge-gesture-meter.is-triggered .nudge-gesture-meter-pct {
    color: #6ee7b7;
  }
  .nudge-gesture-meter.is-cancelled .nudge-gesture-meter-pct,
  .nudge-gesture-meter.is-tracking_lost .nudge-gesture-meter-pct {
    color: #fcd34d;
  }
  .nudge-gesture-meter-track {
    width: 100%;
    height: 5px;
    border-radius: 999px;
    background: #1e293b;
    overflow: hidden;
  }
  .nudge-gesture-meter.is-ready .nudge-gesture-meter-track {
    height: 3px;
  }
  .nudge-gesture-meter-fill {
    height: 100%;
    width: 0%;
    border-radius: 999px;
    background: #38bdf8;
    transition: width 70ms linear;
  }
  .nudge-gesture-meter.is-holding_short .nudge-gesture-meter-fill,
  .nudge-gesture-meter.is-holding_long .nudge-gesture-meter-fill {
    background: linear-gradient(90deg, #38bdf8, #facc15);
  }
  .nudge-gesture-meter.is-triggered .nudge-gesture-meter-fill {
    background: #10b981;
  }
  .nudge-gesture-meter.is-cancelled .nudge-gesture-meter-fill,
  .nudge-gesture-meter.is-tracking_lost .nudge-gesture-meter-fill {
    background: #f59e0b;
  }
  .nudge-gesture-meter-detail {
    font-size: 10px;
    color: #94a3b8;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .nudge-gesture-meter.is-triggered .nudge-gesture-meter-detail {
    color: #a7f3d0;
  }
  .nudge-gesture-meter.is-cancelled .nudge-gesture-meter-detail,
  .nudge-gesture-meter.is-tracking_lost .nudge-gesture-meter-detail {
    color: #fde68a;
  }
  @media (prefers-reduced-motion: reduce) {
    .nudge-scan-fill,
    .nudge-card,
    .nudge-gesture-meter-fill {
      transition: none;
    }
  }
`;

export class OverlayUI {
  private host: HTMLElement | null = null;
  private shadow: ShadowRoot | null = null;
  private ringEl: HTMLElement | null = null;

  constructor(
    private onSelectIndex: (index: number) => void,
    private onHideRequested: () => void,
    private onWakeRequested: () => void
  ) {}

  private deduplicateDomArtifacts(): void {
    const hosts = Array.from(document.querySelectorAll(`#${HOST_ID}`));
    for (const el of hosts) {
      if (el !== this.host) el.remove();
    }
    const rings = Array.from(document.querySelectorAll(`#${HIGHLIGHT_RING_ID}`));
    for (const el of rings) {
      if (el !== this.ringEl) el.remove();
    }
  }

  private ensureMounted(): boolean {
    if (!document.body) return false;
    this.deduplicateDomArtifacts();
    if (this.host && document.body.contains(this.host) && this.shadow) return true;

    this.host = document.createElement('div');
    this.host.id = HOST_ID;
    this.host.setAttribute('data-nudge-overlay', 'active');
    this.shadow = this.host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = STYLES;
    this.shadow.appendChild(style);

    const container = document.createElement('div');
    container.id = 'nudge-root';
    this.shadow.appendChild(container);

    document.body.appendChild(this.host);
    return true;
  }

  unmount(): void {
    this.clearTargetHighlight();
    if (this.host) {
      this.host.remove();
      this.host = null;
      this.shadow = null;
    }
    this.deduplicateDomArtifacts();
  }

  highlightTarget(target: HTMLElement | null): void {
    if (!target || !document.body) {
      this.clearTargetHighlight();
      return;
    }
    const rect = target.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      this.clearTargetHighlight();
      return;
    }
    if (!this.ringEl || !document.body.contains(this.ringEl)) {
      this.ringEl = document.createElement('div');
      this.ringEl.id = HIGHLIGHT_RING_ID;
      Object.assign(this.ringEl.style, {
        position: 'fixed',
        pointerEvents: 'none',
        zIndex: '2147483645',
        border: '3px solid #facc15',
        borderRadius: '8px',
        boxShadow: '0 0 0 3px rgba(37, 99, 235, 0.45)',
        transition: getMotionTransition('all 120ms ease'),
      });
      document.body.appendChild(this.ringEl);
    }
    this.ringEl.style.transition = getMotionTransition('all 120ms ease');
    Object.assign(this.ringEl.style, {
      top: `${Math.max(0, rect.top - 3)}px`,
      left: `${Math.max(0, rect.left - 3)}px`,
      width: `${rect.width + 6}px`,
      height: `${rect.height + 6}px`,
      display: 'block',
    });

    if (rect.top < 0 || rect.bottom > window.innerHeight) {
      target.scrollIntoView({ behavior: getScrollBehavior(), block: 'center' });
    }
  }

  clearTargetHighlight(): void {
    if (this.ringEl) {
      this.ringEl.remove();
      this.ringEl = null;
    }
  }

  render(state: OverlayRenderState): void {
    if (!state.enabled) {
      this.unmount();
      return;
    }
    if (!this.ensureMounted()) return;
    const root = this.shadow?.getElementById('nudge-root');
    if (!root) return;

    root.innerHTML = '';

    const lang: UiLanguage = state.uiLang ?? 'en';

    if (state.sleeping) {
      this.clearTargetHighlight();
      const wrap = document.createElement('div');
      wrap.className = 'nudge-sleep-wrap';
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'nudge-sleep-pill';
      pill.textContent = t(
        lang,
        '⏸ Nudge is paused — hold gesture 4s or click to resume',
        '⏸ Nudge đang nghỉ — giữ cử động 4s hoặc bấm để mở lại'
      );
      pill.onclick = () => this.onWakeRequested();
      wrap.appendChild(pill);
      if (state.gestureFeedback && state.gestureFeedback.phase !== 'inactive' && state.gestureFeedback.phase !== 'ready') {
        wrap.appendChild(this.createGestureMeter(state.gestureFeedback, lang));
      }
      root.appendChild(wrap);
      return;
    }

    const dock = document.createElement('div');
    dock.className = state.compact ? 'nudge-dock is-compact' : 'nudge-dock';
    dock.setAttribute('role', 'region');
    dock.setAttribute('aria-label', t(lang, 'Nudge control overlay', 'Bảng điều khiển Nudge'));

    const header = document.createElement('div');
    header.className = 'nudge-header';

    const titleRow = document.createElement('div');
    titleRow.className = 'nudge-title-row';

    const brandWrap = document.createElement('div');
    brandWrap.className = 'nudge-brand-wrap';
    const mark = document.createElement('span');
    mark.className = 'nudge-mark';
    mark.textContent = 'N';
    const brand = document.createElement('span');
    brand.className = 'nudge-brand';
    brand.textContent = 'Nudge';
    brandWrap.append(mark, brand);

    const contextPill = document.createElement('span');
    const hasIntentContext = Boolean(
      state.activeIntentPlan ||
        (state.activeRoutingDecision && state.activeRoutingDecision.routeKind !== 'page_intent')
    );
    contextPill.className = hasIntentContext ? 'nudge-context-pill is-intent' : 'nudge-context-pill';
    if (
      state.activeRoutingDecision &&
      state.activeRoutingDecision.routeKind !== 'page_intent' &&
      state.viewMode === 'intent_workspace'
    ) {
      contextPill.textContent =
        state.activeRoutingDecision.routeKind === 'browser_intent'
          ? t(lang, 'Browser', 'Trình duyệt')
          : t(lang, 'Clarify', 'Cần làm rõ');
    } else if (state.activeIntentPlan) {
      contextPill.textContent = state.crossNavRegrounded
        ? t(lang, `Resumed: ${state.activeIntentPlan.summary}`, `Tiếp nối: ${state.activeIntentPlan.summary}`)
        : state.activeIntentPlan.summary;
    } else {
      contextPill.textContent = state.pageIntent;
    }

    titleRow.append(brandWrap, contextPill);
    header.appendChild(titleRow);
    dock.appendChild(header);

    if (state.controlMode === 'single_switch') {
      const scanBar = document.createElement('div');
      scanBar.className = 'nudge-scan-bar';
      const fill = document.createElement('div');
      fill.className = 'nudge-scan-fill';
      fill.style.width = `${Math.round(state.scanProgress * 100)}%`;
      scanBar.appendChild(fill);
      dock.appendChild(scanBar);
    }

    if (
      state.voiceStatus &&
      (state.voiceStatus.state !== 'stopped' || Boolean(state.voiceStatus.errorMessage))
    ) {
      const vBanner = document.createElement('div');
      vBanner.className = `nudge-voice-banner is-${state.voiceStatus.state} is-mode-${state.voiceStatus.mode}`;
      vBanner.setAttribute('data-voice-mode', state.voiceStatus.mode);
      const left = document.createElement('span');
      const right = document.createElement('span');
      const modeLabel = formatVoiceModeShort(state.voiceStatus.mode, lang);
      const langTag = state.voiceStatus.language === 'vi-VN' ? 'VI' : 'EN';
      if (state.voiceStatus.state === 'listening') {
        if (state.voiceStatus.mode === 'intent') {
          left.textContent = t(
            lang,
            `🎯 Listening · Goal (${langTag})`,
            `🎯 Đang nghe · Mục tiêu (${langTag})`
          );
          right.textContent = state.voiceStatus.speechActive
            ? t(lang, 'Hearing speech…', 'Đang nhận giọng…')
            : t(lang, 'Speak a goal', 'Nói mục tiêu');
        } else if (state.voiceStatus.mode === 'command') {
          left.textContent = t(
            lang,
            `🗣️ Listening · Command (${langTag})`,
            `🗣️ Đang nghe · Lệnh (${langTag})`
          );
          right.textContent = state.voiceStatus.speechActive
            ? t(lang, 'Hearing speech…', 'Đang nhận giọng…')
            : t(lang, 'Say "down", "select", "back"', 'Nói "xuống", "chọn", "lùi"');
        } else {
          left.textContent = t(
            lang,
            `✍️ Listening · Dictate (${langTag})`,
            `✍️ Đang nghe · Đọc chữ (${langTag})`
          );
          right.textContent = t(lang, 'Mouth gestures locked', 'Khóa cử chỉ miệng');
        }
      } else if (state.voiceStatus.state === 'processing') {
        left.textContent = `⏳ "${state.voiceStatus.interimText || '...'}"`;
        right.textContent = t(lang, `${modeLabel} mode`, `Chế độ ${modeLabel}`);
      } else {
        left.textContent = `⚠️ ${state.voiceStatus.errorMessage || t(lang, 'Speech recognition error', 'Lỗi nhận diện giọng nói')}`;
        right.textContent = t(lang, 'Gestures stay active', 'Cử chỉ vẫn bật');
      }
      vBanner.append(left, right);
      dock.appendChild(vBanner);
    }

    if (state.lastVoiceInterpretation) {
      const interp = state.lastVoiceInterpretation;
      const isWarningInterp = Boolean(
        interp.requiresConfirmation || interp.tone === 'warning' || interp.tone === 'error'
      );
      const interpBox = document.createElement('div');
      interpBox.className = `nudge-voice-interp${isWarningInterp ? ' is-warning' : ''}`;
      interpBox.style.padding = '5px 10px';
      interpBox.style.fontSize = '11px';
      interpBox.style.background = isWarningInterp ? '#451a03' : '#0b1220';
      interpBox.style.borderBottom = isWarningInterp
        ? '1px solid #f59e0b'
        : '1px solid #263246';
      interpBox.style.color = '#e2e8f0';
      interpBox.style.display = 'flex';
      interpBox.style.flexDirection = 'column';
      interpBox.style.gap = '2px';

      const rawLine = document.createElement('div');
      rawLine.style.color = isWarningInterp ? '#fed7aa' : '#94a3b8';
      rawLine.textContent = t(
        lang,
        `Heard: "${interp.rawTranscript}"`,
        `Nghe: "${interp.rawTranscript}"`
      );

      const understoodLine = document.createElement('div');
      understoodLine.style.fontWeight = '600';
      understoodLine.style.color = isWarningInterp ? '#fde68a' : '#bae6fd';
      understoodLine.textContent = t(
        lang,
        `Understood: ${interp.interpretedLabel}`,
        `Hiểu: ${interp.interpretedLabel}`
      );

      interpBox.append(rawLine, understoodLine);
      if (interp.clarificationPrompt) {
        const hintLine = document.createElement('div');
        hintLine.style.color = '#fef08a';
        hintLine.textContent = interp.clarificationPrompt;
        interpBox.appendChild(hintLine);
      }
      dock.appendChild(interpBox);
    }

    const aiNotice = formatAiUnavailableStatus(state.aiStatus, lang);
    if (aiNotice) {
      const aiBar = document.createElement('div');
      aiBar.className = `nudge-ai-status${aiNotice.tone === 'warning' ? ' is-warning' : ''}`;
      aiBar.setAttribute('role', 'status');
      aiBar.setAttribute('aria-live', 'polite');

      const msgSpan = document.createElement('span');
      msgSpan.className = 'nudge-ai-status-msg';
      msgSpan.textContent = aiNotice.message;
      aiBar.appendChild(msgSpan);

      if (aiNotice.retryLabel) {
        const etaSpan = document.createElement('span');
        etaSpan.className = 'nudge-ai-status-eta';
        etaSpan.textContent = aiNotice.retryLabel;
        aiBar.appendChild(etaSpan);
      }
      dock.appendChild(aiBar);
    }

    if (state.toastMessage) {
      const tone = inferToastTone(state.toastMessage, state.toastTone);
      const toast = document.createElement('div');
      toast.className = `nudge-toast is-${tone}`;
      toast.setAttribute('data-tone', tone);
      toast.setAttribute('role', tone === 'warning' || tone === 'error' ? 'alert' : 'status');
      toast.textContent = state.toastMessage;
      dock.appendChild(toast);
    }

    const body = document.createElement('div');
    body.className = 'nudge-body';

    let totalChoices = state.activeChoices.length;
    if (state.viewMode === 'keyboard') {
      totalChoices = state.keyboardOptions.length;
      this.renderKeyboard(body, state);
    } else if (state.viewMode === 'confirm_risk') {
      totalChoices = 2;
      this.renderRiskConfirm(body, state);
    } else if (state.viewMode === 'confirm_autofill') {
      totalChoices = 2;
      this.renderAutoFillConfirm(body, state);
    } else if (state.viewMode === 'review_form_summary') {
      totalChoices = state.formReviewPending?.submitItem ? 2 : 1;
      this.renderFormReviewSummary(body, state);
    } else {
      this.renderChoiceList(body, state);
    }

    if (state.gestureFeedback && state.gestureFeedback.phase !== 'inactive') {
      this.insertGestureMeterNearFocus(body, state);
    }

    dock.appendChild(body);

    const footer = document.createElement('div');
    footer.className = 'nudge-footer';

    const statusSpan = document.createElement('div');
    statusSpan.className = 'nudge-footer-status';
    const posChip = document.createElement('span');
    posChip.className = 'nudge-pos-chip';
    posChip.textContent = `${Math.min(state.focusIndex + 1, Math.max(1, totalChoices))}/${Math.max(1, totalChoices)}`;
    const modeLabel = document.createElement('span');
    modeLabel.textContent =
      state.controlMode === 'single_switch'
        ? t(lang, '1-Switch · Scan', '1 cử động · Quét')
        : t(lang, '2-Switch', '2 cử động');
    statusSpan.append(posChip, modeLabel);
    footer.appendChild(statusSpan);

    const hideBtn = document.createElement('button');
    hideBtn.type = 'button';
    hideBtn.className = 'nudge-hide-btn';
    hideBtn.textContent = t(lang, 'Hide here', 'Ẩn trang này');
    hideBtn.title = t(
      lang,
      'Temporarily hide on this page (other tabs stay active)',
      'Tạm ẩn trên trang này (các trang khác vẫn tự bật Nudge)'
    );
    hideBtn.onclick = () => this.onHideRequested();
    footer.appendChild(hideBtn);
    dock.appendChild(footer);

    root.appendChild(dock);
  }

  private renderChoiceList(body: HTMLElement, state: OverlayRenderState): void {
    const meta = document.createElement('div');
    meta.className = 'nudge-view-meta';
    const title = document.createElement('span');
    title.className = 'nudge-view-title';
    title.textContent = state.viewHeading;
    meta.appendChild(title);
    if (state.viewSubtitle) {
      const sub = document.createElement('span');
      sub.className = 'nudge-view-sub';
      sub.textContent = state.viewSubtitle;
      meta.appendChild(sub);
    }
    body.appendChild(meta);

    const clarificationPrompt =
      state.activeRoutingDecision?.clarifications[0]?.prompt ??
      state.activeIntentPlan?.clarifications[0]?.prompt;
    if (state.viewMode === 'intent_workspace' && clarificationPrompt) {
      const clarifyBox = document.createElement('div');
      clarifyBox.className = 'nudge-warn-box';
      clarifyBox.textContent = clarificationPrompt;
      body.appendChild(clarifyBox);
    }

    if (
      state.viewMode === 'intent_workspace' &&
      state.activeIntentPlan?.warnings.length &&
      state.activeIntentPlan.warnings[0] !== clarificationPrompt
    ) {
      const warnBox = document.createElement('div');
      warnBox.className = 'nudge-warn-box';
      warnBox.textContent = state.activeIntentPlan.warnings[0];
      body.appendChild(warnBox);
    }

    state.activeChoices.forEach((choice, idx) => {
      body.appendChild(
        this.makeCard({
          label: choice.label,
          hint: state.compact ? undefined : choice.hint,
          pill: choice.badge,
          focused: state.focusIndex === idx,
          risky: choice.isRisky,
          isBack: choice.isBack,
          isPrimary: choice.isPrimary,
          isActive: choice.isActive,
          onClick: () => this.onSelectIndex(idx),
        })
      );
    });
  }

  private renderKeyboard(body: HTMLElement, state: OverlayRenderState): void {
    const lang: UiLanguage = state.uiLang ?? 'en';
    const meta = document.createElement('div');
    meta.className = 'nudge-view-meta';
    const title = document.createElement('span');
    title.className = 'nudge-view-title';
    title.textContent = t(lang, `Type: ${state.keyboard.targetLabel}`, `Nhập: ${state.keyboard.targetLabel}`);
    meta.appendChild(title);
    body.appendChild(meta);

    const preview = document.createElement('div');
    preview.className = 'nudge-kb-preview';
    const textSpan = document.createElement('span');
    textSpan.textContent = state.keyboard.text || t(lang, '(No text yet)', '(Chưa nhập chữ)');
    preview.appendChild(textSpan);
    if (state.keyboard.clusterBuffer.length > 0) {
      const buf = document.createElement('span');
      buf.className = 'nudge-kb-buffer';
      buf.textContent = `[+${state.keyboard.clusterBuffer.length}]`;
      preview.appendChild(buf);
    }
    body.appendChild(preview);

    const grid = document.createElement('div');
    grid.className = 'nudge-grid';

    state.keyboardOptions.forEach((opt, idx) => {
      const spanTwo =
        opt.kind === 'back' ||
        opt.kind === 'drill_back' ||
        opt.kind === 'suggestion' ||
        opt.kind === 'submit';
      const card = this.makeCard({
        label: opt.label,
        focused: state.focusIndex === idx,
        isBack: opt.kind === 'back' || opt.kind === 'drill_back',
        onClick: () => this.onSelectIndex(idx),
      });
      if (spanTwo) card.classList.add('span-2');
      grid.appendChild(card);
    });

    body.appendChild(grid);
  }

  private renderRiskConfirm(body: HTMLElement, state: OverlayRenderState): void {
    if (!state.riskPending) return;
    const lang: UiLanguage = state.uiLang ?? 'en';
    const meta = document.createElement('div');
    meta.className = 'nudge-view-meta';
    const title = document.createElement('span');
    title.className = 'nudge-view-title';
    title.textContent = t(lang, '⚠️ Safety confirmation', '⚠️ Xác nhận an toàn');
    meta.appendChild(title);
    body.appendChild(meta);

    const msg = document.createElement('div');
    msg.style.fontSize = '12px';
    msg.style.lineHeight = '1.4';
    msg.style.padding = '2px 2px 4px';
    const strongLabel = document.createElement('strong');
    strongLabel.textContent = state.riskPending.item.label;
    msg.append(t(lang, 'Run action: ', 'Thực hiện thao tác: '), strongLabel, '?');
    body.appendChild(msg);

    body.appendChild(
      this.makeCard({
        label: t(lang, '← Cancel & Back', '← Hủy & Quay lại'),
        focused: state.focusIndex === 0,
        isBack: true,
        onClick: () => this.onSelectIndex(0),
      })
    );

    body.appendChild(
      this.makeCard({
        label: t(lang, 'Confirm action', 'Xác nhận thực hiện'),
        pill: t(lang, 'High risk', 'Có rủi ro'),
        focused: state.focusIndex === 1,
        risky: true,
        onClick: () => this.onSelectIndex(1),
      })
    );
  }

  private renderAutoFillConfirm(body: HTMLElement, state: OverlayRenderState): void {
    const preview = state.autoFillPending;
    if (!preview) return;
    const lang: UiLanguage = state.uiLang ?? 'en';

    const meta = document.createElement('div');
    meta.className = 'nudge-view-meta';
    const title = document.createElement('span');
    title.className = 'nudge-view-title';
    title.textContent = t(lang, 'Confirm auto-fill', 'Xác nhận điền thông tin');
    meta.appendChild(title);
    body.appendChild(meta);

    const info = document.createElement('div');
    info.style.fontSize = '11px';
    info.style.color = '#cbd5e1';
    info.textContent = t(
      lang,
      `Site: ${location.hostname || 'local'} • Existing values will be kept.`,
      `Trang: ${location.hostname || 'local'} • Giữ nguyên các ô đã có sẵn dữ liệu.`
    );
    body.appendChild(info);

    const listBox = document.createElement('div');
    listBox.style.background = '#020617';
    listBox.style.border = '1px solid #334155';
    listBox.style.borderRadius = '8px';
    listBox.style.padding = '6px 8px';
    listBox.style.display = 'flex';
    listBox.style.flexDirection = 'column';
    listBox.style.gap = '4px';

    for (const f of preview.fields) {
      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.justifyContent = 'space-between';
      row.style.gap = '8px';
      row.style.fontSize = '11px';

      const k = document.createElement('span');
      k.style.color = '#94a3b8';
      k.textContent = f.fieldLabel;

      const v = document.createElement('strong');
      v.style.color = '#f8fafc';
      v.textContent = f.maskedPreview;

      row.append(k, v);
      listBox.appendChild(row);
    }
    body.appendChild(listBox);

    if (preview.skippedExistingCount > 0) {
      const note = document.createElement('div');
      note.style.fontSize = '10.5px';
      note.style.color = '#94a3b8';
      note.textContent = t(
        lang,
        `Skipped ${preview.skippedExistingCount} pre-filled field(s).`,
        `Đã bỏ qua ${preview.skippedExistingCount} ô đang có dữ liệu.`
      );
      body.appendChild(note);
    }

    body.appendChild(
      this.makeCard({
        label: t(lang, '← Cancel', '← Hủy'),
        focused: state.focusIndex === 0,
        isBack: true,
        onClick: () => this.onSelectIndex(0),
      })
    );

    body.appendChild(
      this.makeCard({
        label: t(
          lang,
          `Fill ${preview.fields.length} field${preview.fields.length === 1 ? '' : 's'}`,
          `Điền ${preview.fields.length} trường thông tin`
        ),
        pill: t(lang, 'Apply', 'Áp dụng'),
        focused: state.focusIndex === 1,
        isPrimary: true,
        onClick: () => this.onSelectIndex(1),
      })
    );
  }

  private renderFormReviewSummary(body: HTMLElement, state: OverlayRenderState): void {
    const pending = state.formReviewPending;
    if (!pending) return;
    const lang: UiLanguage = state.uiLang ?? 'en';

    const meta = document.createElement('div');
    meta.className = 'nudge-view-meta';
    const title = document.createElement('span');
    title.className = 'nudge-view-title';
    title.textContent = t(lang, 'Review before submitting', 'Kiểm tra trước khi gửi');
    meta.appendChild(title);
    body.appendChild(meta);

    const box = document.createElement('div');
    box.style.background = '#020617';
    box.style.border = '1px solid #334155';
    box.style.borderRadius = '8px';
    box.style.padding = '6px 8px';
    box.style.display = 'flex';
    box.style.flexDirection = 'column';
    box.style.gap = '4px';

    for (const f of pending.fields) {
      const row = document.createElement('div');
      row.style.display = 'flex';
      row.style.justifyContent = 'space-between';
      row.style.gap = '8px';
      row.style.fontSize = '11px';

      const k = document.createElement('span');
      k.style.color = '#94a3b8';
      k.textContent = `${f.label}${f.required ? ' *' : ''}`;

      const v = document.createElement('strong');
      v.style.color = f.filled ? '#4ade80' : '#fca5a5';
      v.textContent = f.valuePreview;

      row.append(k, v);
      box.appendChild(row);
    }
    body.appendChild(box);

    body.appendChild(
      this.makeCard({
        label: t(lang, '← Back to edit', '← Quay lại chỉnh sửa'),
        focused: state.focusIndex === 0,
        isBack: true,
        onClick: () => this.onSelectIndex(0),
      })
    );

    if (pending.submitItem) {
      body.appendChild(
        this.makeCard({
          label: t(
            lang,
            `Proceed to confirm: ${pending.submitItem.label}`,
            `Tiếp tục tới xác nhận: ${pending.submitItem.label}`
          ),
          pill: t(lang, 'Confirm', 'Xác nhận'),
          focused: state.focusIndex === 1,
          risky: true,
          onClick: () => this.onSelectIndex(1),
        })
      );
    }
  }

  private makeCard(opts: {
    label: string;
    hint?: string;
    pill?: string;
    focused: boolean;
    risky?: boolean;
    isBack?: boolean;
    isPrimary?: boolean;
    isActive?: boolean;
    onClick: () => void;
  }): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nudge-card';
    if (opts.focused) btn.classList.add('is-focused');
    if (opts.risky) btn.classList.add('is-risky');
    if (opts.isBack) btn.classList.add('is-back');
    if (opts.isPrimary) btn.classList.add('is-primary');
    if (opts.isActive) btn.classList.add('is-active');
    btn.setAttribute('aria-current', opts.focused ? 'true' : 'false');

    const main = document.createElement('div');
    main.className = 'nudge-card-main';
    const labelEl = document.createElement('div');
    labelEl.className = 'nudge-card-label';
    if (opts.focused) {
      const arrow = document.createElement('span');
      arrow.className = 'nudge-focus-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '▶';
      labelEl.appendChild(arrow);
    }
    const textNode = document.createElement('span');
    textNode.textContent = opts.label;
    labelEl.appendChild(textNode);
    main.appendChild(labelEl);

    if (opts.hint) {
      const hintEl = document.createElement('div');
      hintEl.className = 'nudge-card-hint';
      hintEl.textContent = opts.hint;
      main.appendChild(hintEl);
    }

    btn.appendChild(main);

    if (opts.pill) {
      const pillEl = document.createElement('span');
      pillEl.className = 'nudge-pill';
      pillEl.textContent = opts.pill;
      btn.appendChild(pillEl);
    }

    btn.onclick = opts.onClick;
    return btn;
  }

  updateGestureFeedback(feedback: GestureFeedbackSnapshot | null, uiLang: UiLanguage = 'en'): boolean {
    if (!this.shadow || !this.host) return false;
    const meter = this.shadow.getElementById('nudge-gesture-meter');
    if (!feedback || feedback.phase === 'inactive') {
      if (meter) meter.remove();
      return true;
    }
    const sleepWrap = this.shadow.querySelector('.nudge-sleep-wrap');
    if (sleepWrap && feedback.phase === 'ready') {
      if (meter) meter.remove();
      return true;
    }
    if (!meter) {
      if (sleepWrap) {
        sleepWrap.appendChild(this.createGestureMeter(feedback, uiLang));
        return true;
      }
      return false;
    }
    this.applyGestureMeterState(meter, feedback, uiLang);
    return true;
  }

  private insertGestureMeterNearFocus(body: HTMLElement, state: OverlayRenderState): void {
    if (!state.gestureFeedback || state.gestureFeedback.phase === 'inactive') return;
    const meter = this.createGestureMeter(state.gestureFeedback, state.uiLang ?? 'en');
    if (state.viewMode === 'keyboard') {
      const grid = body.querySelector('.nudge-grid');
      if (grid) {
        body.insertBefore(meter, grid);
        return;
      }
    }
    const focusedCard = body.querySelector('.nudge-card.is-focused');
    if (focusedCard && focusedCard.parentElement === body) {
      focusedCard.after(meter);
      return;
    }
    body.appendChild(meter);
  }

  private createGestureMeter(feedback: GestureFeedbackSnapshot, uiLang: UiLanguage): HTMLElement {
    const meter = document.createElement('div');
    meter.id = 'nudge-gesture-meter';
    meter.setAttribute('role', 'status');
    meter.setAttribute('aria-live', 'polite');

    const top = document.createElement('div');
    top.className = 'nudge-gesture-meter-top';

    const labelEl = document.createElement('span');
    labelEl.id = 'nudge-gesture-meter-label';
    labelEl.className = 'nudge-gesture-meter-label';

    const pctEl = document.createElement('span');
    pctEl.id = 'nudge-gesture-meter-pct';
    pctEl.className = 'nudge-gesture-meter-pct';

    top.append(labelEl, pctEl);

    const track = document.createElement('div');
    track.className = 'nudge-gesture-meter-track';
    const fill = document.createElement('div');
    fill.id = 'nudge-gesture-meter-fill';
    fill.className = 'nudge-gesture-meter-fill';
    track.appendChild(fill);

    const detailEl = document.createElement('div');
    detailEl.id = 'nudge-gesture-meter-detail';
    detailEl.className = 'nudge-gesture-meter-detail';

    meter.append(top, track, detailEl);
    this.applyGestureMeterState(meter, feedback, uiLang);
    return meter;
  }

  private applyGestureMeterState(
    meter: HTMLElement,
    feedback: GestureFeedbackSnapshot,
    uiLang: UiLanguage
  ): void {
    meter.className = `nudge-gesture-meter is-${feedback.phase}`;
    const labelEl = meter.querySelector('#nudge-gesture-meter-label') as HTMLElement | null;
    const pctEl = meter.querySelector('#nudge-gesture-meter-pct') as HTMLElement | null;
    const fillEl = meter.querySelector('#nudge-gesture-meter-fill') as HTMLElement | null;
    const detailEl = meter.querySelector('#nudge-gesture-meter-detail') as HTMLElement | null;

    const clampedProgress = Math.max(0, Math.min(1, Number.isFinite(feedback.progress) ? feedback.progress : 0));
    const clampedRatio = Math.max(0, Math.min(1, Number.isFinite(feedback.signalRatio) ? feedback.signalRatio : 0));
    const actionSuffix = feedback.actionLabel ? ` → ${feedback.actionLabel}` : '';

    let labelText = feedback.label;
    let pctText = `${Math.round(clampedProgress * 100)}%`;
    let fillPct = Math.round(clampedProgress * 100);
    let detailText = feedback.detail ?? '';

    if (feedback.phase === 'tracking_lost') {
      labelText = `⚠ ${feedback.label || t(uiLang, 'Tracking lost', 'Mất nhận diện')}`;
      pctText = '—';
      fillPct = 0;
    } else if (feedback.phase === 'triggered') {
      labelText = `✓ ${feedback.actionLabel || feedback.label}`;
      pctText = '100%';
      fillPct = 100;
    } else if (feedback.phase === 'cancelled') {
      labelText = `✕ ${feedback.actionLabel || feedback.label}`;
      pctText = '0%';
      fillPct = 0;
    } else if (feedback.phase === 'release_to_rearm') {
      labelText = `↺ ${feedback.actionLabel || t(uiLang, 'Release', 'Thả ra')}`;
      pctText = '100%';
      fillPct = 100;
    } else if (feedback.phase === 'holding_short' || feedback.phase === 'holding_long') {
      labelText = `${feedback.label}${actionSuffix}`;
      pctText = `${fillPct}%`;
    } else if (feedback.phase === 'arming') {
      labelText = `${feedback.label}${actionSuffix}`;
      pctText = `${Math.round(clampedRatio * 100)}%`;
      fillPct = Math.round(Math.max(8, Math.min(95, Math.max(clampedProgress, clampedRatio * 0.45) * 100)));
    } else {
      labelText = feedback.label || t(uiLang, 'Ready', 'Sẵn sàng');
      pctText = t(uiLang, 'Ready', 'Sẵn sàng');
      fillPct = Math.round(clampedRatio * 35);
    }

    if (labelEl) labelEl.textContent = labelText;
    if (pctEl) pctEl.textContent = pctText;
    if (fillEl) fillEl.style.width = `${fillPct}%`;
    if (detailEl) {
      detailEl.textContent = detailText;
      detailEl.style.display = detailText ? 'block' : 'none';
    }
  }
}
