import { SignalTriggerDetector, type DetectorTelemetry, type TriggerEvent } from '../shared/filters';
import {
  formatAiUnavailableStatus,
  normalizeUiLanguage,
  SIDEPANEL_STRINGS,
  t as tr,
  type SidepanelStaticStrings,
  type UiLanguage,
} from '../shared/i18n';
import {
  consumeRequestedSidepanelView,
  DEFAULT_CALIBRATION,
  DEFAULT_VOICE_SETTINGS,
  loadAutoFillProfile,
  loadCalibration,
  loadCameraConsentGranted,
  loadCompanionEnabled,
  loadLlmConsentSettings,
  loadOnboardingState,
  loadUiLanguage,
  loadVoiceSettings,
  saveAutoFillProfile,
  saveCalibration,
  saveCameraConsentGranted,
  saveCompanionEnabled,
  saveOnboardingState,
  saveUiLanguage,
  saveVoiceSettings,
} from '../shared/storage';
import { classifyInjectionError, evaluateTabEligibility } from '../shared/tabEligibility';
import type {
  CalibrationProfile,
  ControlMode,
  ExtensionMessage,
  FaceSignalType,
  GestureFeedbackSnapshot,
  HandSignalType,
  InputModality,
  MotionCommand,
  OnboardingState,
  SensorReadinessSnapshot,
} from '../shared/types';
import type {
  VoiceLanguage,
  VoiceManualRepairAction,
  VoiceMode,
  VoiceSettings,
  VoiceStatusSnapshot,
} from '../shared/voiceTypes';
import { WebSpeechVoiceController } from '../shared/voiceController';
import {
  evaluateVoiceGestureConflict,
  suggestVoiceModeForContext,
  type VoiceModeSuggestion,
} from '../shared/voiceParser';
import { SecureBackendLlmAdapter } from '../shared/llmAdapter';
import { CalibrationSession } from './calibration';
import { getOppositeNavSignal, getSecondaryGestureTiming } from '../shared/gestureTiming';
import { arbitrateFrameWinner, evaluateGestureConflicts } from './gesturePolicy';
import { getFaceSignalLabels, getHandSignalLabels, VisionEngine } from './visionEngine';
import {
  directRecoveryFailureMessage,
  recoverSidePanelEnableSync,
  resolveActiveTabStatusSync,
  resolveSidePanelRetry,
  type SidePanelSyncResponse,
} from './syncRecovery';

declare const __NUDGE_DEV__: boolean | undefined;

type SidepanelView = 'home' | 'setup' | 'settings';
type GestureChannel = 'primary' | 'prev' | 'secondary' | 'tertiary';

const videoEl = document.getElementById('webcam') as HTMLVideoElement;
const canvasEl = document.getElementById('overlay-canvas') as HTMLCanvasElement;
const placeholderEl = document.getElementById('camera-placeholder') as HTMLDivElement;

const cameraPreviewDefaultSlot = document.getElementById('camera-preview-slot-default') as HTMLDivElement;
const cameraPreviewPanel = document.getElementById('camera-preview-panel') as HTMLElement;
const cameraPermBadge = document.getElementById('camera-perm-badge') as HTMLSpanElement;
const homeCameraSlot = document.getElementById('home-camera-slot') as HTMLDivElement;
const setupCameraSlot = document.getElementById('setup-camera-slot') as HTMLDivElement;
const settingsCameraSlot = document.getElementById('settings-camera-slot') as HTMLDivElement;

const signalMetersDefaultSlot = document.getElementById('signal-meters-slot-default') as HTMLDivElement;
const signalMetersPanel = document.getElementById('signal-meters-panel') as HTMLDivElement;
const setupMetersSlot = document.getElementById('setup-meters-slot') as HTMLDivElement;
const settingsMetersSlot = document.getElementById('settings-meters-slot') as HTMLDivElement;

const btnToggleCamPreviewHome = document.getElementById('btn-toggle-cam-preview-home') as HTMLButtonElement;
const btnToggleCamPreviewSettings = document.getElementById('btn-toggle-cam-preview-settings') as HTMLButtonElement;

const navTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.nav-tab'));
const viewPanels: Record<SidepanelView, HTMLElement> = {
  home: document.getElementById('view-home') as HTMLElement,
  setup: document.getElementById('view-setup') as HTMLElement,
  settings: document.getElementById('view-settings') as HTMLElement,
};

const setupStageBadge = document.getElementById('setup-stage-badge') as HTMLSpanElement;
const dotOverlay = document.getElementById('dot-overlay') as HTMLSpanElement;
const txtOverlayState = document.getElementById('txt-overlay-state') as HTMLElement;
const tabSyncBanner = document.getElementById('tab-sync-banner') as HTMLDivElement;
const tabSyncText = document.getElementById('tab-sync-text') as HTMLSpanElement;
const btnTabLocalAction = document.getElementById('btn-tab-local-action') as HTMLButtonElement;
const dotMic = document.getElementById('dot-mic') as HTMLSpanElement;
const txtMicState = document.getElementById('txt-mic-state') as HTMLElement;
const dotCam = document.getElementById('dot-cam') as HTMLSpanElement;
const txtCamState = document.getElementById('txt-cam-state') as HTMLElement;
const dotGesture = document.getElementById('dot-gesture') as HTMLSpanElement;
const txtGestureState = document.getElementById('txt-gesture-state') as HTMLElement;

const btnToggleOverlay = document.getElementById('btn-toggle-overlay') as HTMLButtonElement;
const btnCamera = document.getElementById('btn-camera') as HTMLButtonElement;
const btnCameraHome = document.getElementById('btn-camera-home') as HTMLButtonElement;
const btnPauseWake = document.getElementById('btn-pause-wake') as HTMLButtonElement;
const btnShutdownAll = document.getElementById('btn-shutdown-all') as HTMLButtonElement;
const btnCalibrate = document.getElementById('btn-calibrate') as HTMLButtonElement;
const btnCalibrateSettings = document.getElementById('btn-calibrate-settings') as HTMLButtonElement;
const btnResetThresh = document.getElementById('btn-reset-thresh') as HTMLButtonElement;
const btnOpenSandbox = document.getElementById('btn-open-sandbox') as HTMLButtonElement;
const btnSaveProfile = document.getElementById('btn-save-profile') as HTMLButtonElement;
const settingsSaveNote = document.getElementById('settings-save-note') as HTMLParagraphElement;

const calibBanner = document.getElementById('calib-banner') as HTMLDivElement;
const calibText = document.getElementById('calib-text') as HTMLDivElement;
const calibFill = document.getElementById('calib-fill') as HTMLDivElement;
const visionStatus = document.getElementById('vision-status') as HTMLDivElement;
const modePill = document.getElementById('mode-pill') as HTMLSpanElement;
const homeControlModeLabel = document.getElementById('home-control-mode-label') as HTMLSpanElement;

const lblPrimary = document.getElementById('lbl-primary') as HTMLSpanElement;
const valPrimary = document.getElementById('val-primary') as HTMLSpanElement;
const barPrimary = document.getElementById('bar-primary') as HTMLDivElement;
const threshPrimary = document.getElementById('thresh-primary') as HTMLDivElement;

const prevMeterWrap = document.getElementById('prev-meter-wrap') as HTMLDivElement;
const lblPrev = document.getElementById('lbl-prev') as HTMLSpanElement;
const valPrev = document.getElementById('val-prev') as HTMLSpanElement;
const barPrev = document.getElementById('bar-prev') as HTMLDivElement;
const threshPrev = document.getElementById('thresh-prev') as HTMLDivElement;

const secondaryMeterWrap = document.getElementById('secondary-meter-wrap') as HTMLDivElement;
const lblSecondary = document.getElementById('lbl-secondary') as HTMLSpanElement;
const valSecondary = document.getElementById('val-secondary') as HTMLSpanElement;
const barSecondary = document.getElementById('bar-secondary') as HTMLDivElement;
const threshSecondary = document.getElementById('thresh-secondary') as HTMLDivElement;

const tertiaryMeterWrap = document.getElementById('tertiary-meter-wrap') as HTMLDivElement;
const lblTertiary = document.getElementById('lbl-tertiary') as HTMLSpanElement;
const valTertiary = document.getElementById('val-tertiary') as HTMLSpanElement;
const barTertiary = document.getElementById('bar-tertiary') as HTMLDivElement;
const threshTertiary = document.getElementById('thresh-tertiary') as HTMLDivElement;

const lastCommandEl = document.getElementById('last-command') as HTMLDivElement;

const selModality = document.getElementById('sel-modality') as HTMLSelectElement;
const selControlMode = document.getElementById('sel-control-mode') as HTMLSelectElement;
const selPrimarySig = document.getElementById('sel-primary-sig') as HTMLSelectElement;
const selPrevSig = document.getElementById('sel-prev-sig') as HTMLSelectElement;
const selSecondarySig = document.getElementById('sel-secondary-sig') as HTMLSelectElement;
const selTertiarySig = document.getElementById('sel-tertiary-sig') as HTMLSelectElement;
const wrapPrimarySig = document.getElementById('wrap-primary-sig') as HTMLLabelElement;
const wrapPrevSig = document.getElementById('wrap-prev-sig') as HTMLLabelElement;
const wrapSecondarySig = document.getElementById('wrap-secondary-sig') as HTMLLabelElement;
const wrapTertiarySig = document.getElementById('wrap-tertiary-sig') as HTMLLabelElement;
const rngSustain = document.getElementById('rng-sustain') as HTMLInputElement;
const lblSustain = document.getElementById('lbl-sustain') as HTMLElement;
const gestureWarningEl = document.getElementById('gesture-warning') as HTMLDivElement;

const simPrev = document.getElementById('sim-prev') as HTMLButtonElement;
const simNext = document.getElementById('sim-next') as HTMLButtonElement;
const simSelect = document.getElementById('sim-select') as HTMLButtonElement;
const simBack = document.getElementById('sim-back') as HTMLButtonElement;

const profName = document.getElementById('prof-name') as HTMLInputElement;
const profPhone = document.getElementById('prof-phone') as HTMLInputElement;
const profAddress = document.getElementById('prof-address') as HTMLInputElement;

const intentGoalInput = document.getElementById('intent-goal-input') as HTMLInputElement;
const btnApplyIntent = document.getElementById('btn-apply-intent') as HTMLButtonElement;
const btnClearIntent = document.getElementById('btn-clear-intent') as HTMLButtonElement;
const btnHomeBrowse = document.getElementById('btn-home-browse') as HTMLButtonElement;
const btnHomeWebSearch = document.getElementById('btn-home-web-search') as HTMLButtonElement;
const btnHomeSettings = document.getElementById('btn-home-settings') as HTMLButtonElement;
const chkMockAi = document.getElementById('chk-mock-ai') as HTMLInputElement;
const intentBadge = document.getElementById('intent-badge') as HTMLSpanElement;
const intentStatus = document.getElementById('intent-status') as HTMLDivElement;
const aiStatusBanner = document.getElementById('ai-status-banner') as HTMLDivElement | null;
const llmPolicyNote = document.getElementById('llm-policy-note') as HTMLDivElement;

const voiceStatePill = document.getElementById('voice-state-pill') as HTMLSpanElement;
const selVoiceMode = document.getElementById('sel-voice-mode') as HTMLSelectElement;
const selUiLang = document.getElementById('sel-ui-lang') as HTMLSelectElement;
const selVoiceLang = document.getElementById('sel-voice-lang') as HTMLSelectElement;
const btnVoiceMic = document.getElementById('btn-voice-mic') as HTMLButtonElement;
const voiceStatusEl = document.getElementById('voice-status') as HTMLDivElement;
const voiceTranscriptBox = document.getElementById('voice-transcript-box') as HTMLDivElement;
const voiceRawText = document.getElementById('voice-raw-text') as HTMLSpanElement;
const voiceInterpretedText = document.getElementById('voice-interpreted-text') as HTMLElement;
const btnVoiceConfirm = document.getElementById('btn-voice-confirm') as HTMLButtonElement;
const btnVoiceCorrect = document.getElementById('btn-voice-correct') as HTMLButtonElement;
const btnVoiceRepeat = document.getElementById('btn-voice-repeat') as HTMLButtonElement;
const btnVoiceCancel = document.getElementById('btn-voice-cancel') as HTMLButtonElement;
const voiceConflictNoteEl = document.getElementById('voice-conflict-note') as HTMLDivElement;

const voiceSuggestionModeEl = document.getElementById('voice-suggestion-mode') as HTMLElement;
const voiceSuggestionReasonEl = document.getElementById('voice-suggestion-reason') as HTMLParagraphElement;
const btnApplyVoiceSuggestion = document.getElementById('btn-apply-voice-suggestion') as HTMLButtonElement;
const btnOpenVoiceSettings = document.getElementById('btn-open-voice-settings') as HTMLButtonElement;
const btnGoSetupFromHome = document.getElementById('btn-go-setup-from-home') as HTMLButtonElement;
const btnRestartSetup = document.getElementById('btn-restart-setup') as HTMLButtonElement;

// Setup wizard elements
const setupStepLabel = document.getElementById('setup-step-label') as HTMLSpanElement;
const setupProgressFill = document.getElementById('setup-progress-fill') as HTMLDivElement;
const setupSteps = [
  document.getElementById('setup-step-1') as HTMLDivElement,
  document.getElementById('setup-step-2') as HTMLDivElement,
  document.getElementById('setup-step-3') as HTMLDivElement,
];
const setupModalityBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-setup-modality]'));
const setupControlMode = document.getElementById('setup-control-mode') as HTMLSelectElement;
const setupUiLang = document.getElementById('setup-ui-lang') as HTMLSelectElement;
const setupVoiceLang = document.getElementById('setup-voice-lang') as HTMLSelectElement;
const btnSetupSkip1 = document.getElementById('btn-setup-skip-1') as HTMLButtonElement;
const btnSetupNext1 = document.getElementById('btn-setup-next-1') as HTMLButtonElement;
const setupCamPermText = document.getElementById('setup-cam-perm-text') as HTMLElement;
const setupMicPermText = document.getElementById('setup-mic-perm-text') as HTMLElement;
const btnSetupTestMic = document.getElementById('btn-setup-test-mic') as HTMLButtonElement;
const btnSetupSafeDefaults = document.getElementById('btn-setup-safe-defaults') as HTMLButtonElement;
const btnSetupBack2 = document.getElementById('btn-setup-back-2') as HTMLButtonElement;
const btnSetupNext2 = document.getElementById('btn-setup-next-2') as HTMLButtonElement;
const setupProfName = document.getElementById('setup-prof-name') as HTMLInputElement;
const setupProfPhone = document.getElementById('setup-prof-phone') as HTMLInputElement;
const btnSetupBack3 = document.getElementById('btn-setup-back-3') as HTMLButtonElement;
const btnSetupFinish = document.getElementById('btn-setup-finish') as HTMLButtonElement;

const secureBackendPreview = new SecureBackendLlmAdapter();

const visionEngine = new VisionEngine();
const calibSession = new CalibrationSession();
const primaryDetector = new SignalTriggerDetector();
const prevDetector = new SignalTriggerDetector();
const secondaryDetector = new SignalTriggerDetector();
const tertiaryDetector = new SignalTriggerDetector();

let profile: CalibrationProfile;
let uiLang: UiLanguage = 'en';
let llmConsentCache = {
  backendSemanticEnabled: false,
  backendProxyUrl: 'http://127.0.0.1:8787/v1/intent',
};
let voiceSettings: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS };
let onboardingState: OnboardingState = { completed: false, skipped: false };
let currentView: SidepanelView = 'home';
let currentSetupStep = 1;
let explicitCameraPreviewVisible = false;
let cameraConsentGranted = false;
let cameraBlocked = false;

let voiceController: WebSpeechVoiceController;
let activeTabTarget: {
  tabId: number | null;
  tabScopeId: string | null;
  url: string;
  dictationTargetNudgeId: string | null;
  dictationTargetSnapshotId: string | null;
  dictationTargetValid: boolean;
  activeViewKind: 'home' | 'intent_workspace' | 'group' | 'keyboard' | 'confirm' | 'more';
  hasActiveGoal: boolean;
} = {
  tabId: null,
  tabScopeId: null,
  url: '',
  dictationTargetNudgeId: null,
  dictationTargetSnapshotId: null,
  dictationTargetValid: false,
  activeViewKind: 'home',
  hasActiveGoal: false,
};
let currentVoiceSuggestion: VoiceModeSuggestion = {
  suggestedMode: 'intent',
  shortLabel: 'Page Goal',
  reason: 'Speak what you want to do on this page.',
};

let stream: MediaStream | null = null;
let rafId: number | null = null;
let globalCompanionEnabled = false;
let overlayActive = false;
let overlayHiddenLocally = false;
let overlaySleeping = false;
let tabRestrictionMessage: string | null = null;
let tabSyncFailureMessage: string | null = null;
let tabRetryInFlight = false;
let tabRetryGeneration = 0;
let cameraInitToken = 0;
let cameraStarting = false;
let wasTrackingDetected = false;
let hasSeenTrackingOnce = false;
let temporaryStatusUntil = 0;
let lastTabStatusSnapshot: ExtensionMessage['status'] | undefined;
let lastSyncedActiveGoal = '';

interface TransientGestureLatch {
  phase: 'triggered' | 'cancelled';
  channel?: GestureChannel;
  command?: MotionCommand;
  actionLabel: string;
  detail: string;
  expiresAt: number;
}

let transientGestureLatch: TransientGestureLatch | null = null;
let currentGestureFeedback: GestureFeedbackSnapshot = {
  phase: 'inactive',
  controlMode: 'two_motion',
  progress: 0,
  signalRatio: 0,
  label: 'Inactive',
  timestamp: 0,
};
let lastSentGestureFeedback: GestureFeedbackSnapshot | null = null;
let lastGestureSentAt = 0;

// Cross-talk lockout timestamps (prevents head turn/tilt rebound from triggering opposite or blink simultaneously)
let primaryLockedUntil = 0;
let prevLockedUntil = 0;
let secondaryLockedUntil = 0;

interface TabCommandResponse {
  ok?: boolean;
  sleeping?: boolean;
  wokeFromSleep?: boolean;
  planSummary?: string;
  planSource?: string;
  errorMessage?: string;
  restricted?: boolean;
  temporaryFailure?: boolean;
  status?: ExtensionMessage['status'];
}

function getOwnExtensionOrigin(): string | undefined {
  if (typeof chrome === 'undefined' || !chrome.runtime?.getURL) return undefined;
  try {
    const parsed = new URL(chrome.runtime.getURL(''));
    return parsed.origin && parsed.origin !== 'null'
      ? parsed.origin
      : `${parsed.protocol}//${parsed.host}`;
  } catch {
    return undefined;
  }
}

async function sendToActiveTab(
  message: ExtensionMessage,
  injectIfMissing = true
): Promise<TabCommandResponse | null> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.query) return null;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return null;

    const elig = evaluateTabEligibility(tab.url, getOwnExtensionOrigin(), uiLang);
    if (!elig.supported) {
      return {
        ok: false,
        restricted: true,
        errorMessage: elig.userMessage,
      };
    }

    try {
      const res = (await chrome.tabs.sendMessage(tab.id, message)) as TabCommandResponse | undefined;
      return res ?? null;
    } catch {
      if (injectIfMissing && chrome.scripting?.executeScript) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['content.js'],
          });
          const res = (await chrome.tabs.sendMessage(tab.id, message)) as
            | TabCommandResponse
            | undefined;
          return res ?? null;
        } catch (err) {
          const classified = classifyInjectionError(err, tab.url, uiLang);
          const isPermanentRestriction = classified.reasonCode !== 'injection_failed';
          return {
            ok: false,
            restricted: isPermanentRestriction,
            temporaryFailure: !isPermanentRestriction,
            errorMessage: classified.userMessage,
          };
        }
      }
      return null;
    }
  } catch {
    return null;
  }
}

function updateCameraPreviewVisibility(): void {
  const showInSetup = currentView === 'setup' && currentSetupStep === 2;
  const shouldShow = showInSetup || explicitCameraPreviewVisible;

  let targetSlot = cameraPreviewDefaultSlot;
  if (showInSetup) {
    targetSlot = setupCameraSlot;
  } else if (explicitCameraPreviewVisible) {
    if (currentView === 'home') targetSlot = homeCameraSlot;
    else if (currentView === 'settings') targetSlot = settingsCameraSlot;
  }

  if (cameraPreviewPanel.parentElement !== targetSlot) {
    targetSlot.appendChild(cameraPreviewPanel);
  }
  cameraPreviewPanel.classList.toggle('hidden', !shouldShow);

  const labelHome = explicitCameraPreviewVisible
    ? tr(uiLang, 'Hide camera preview', 'Ẩn xem trước camera')
    : tr(uiLang, 'Show camera preview', 'Hiện xem trước camera');
  const labelCompact = explicitCameraPreviewVisible
    ? tr(uiLang, 'Hide camera', 'Ẩn camera')
    : tr(uiLang, 'Show camera', 'Hiện camera');
  btnToggleCamPreviewHome.textContent = labelHome;
  btnToggleCamPreviewSettings.textContent = labelCompact;
}

function updateSignalMetersPlacement(): void {
  const inSetupStep2 = currentView === 'setup' && currentSetupStep === 2;
  const targetSlot = inSetupStep2
    ? setupMetersSlot
    : currentView === 'settings'
      ? settingsMetersSlot
      : signalMetersDefaultSlot;
  if (signalMetersPanel.parentElement !== targetSlot) {
    targetSlot.appendChild(signalMetersPanel);
  }
}

function setView(view: SidepanelView): void {
  currentView = view;
  for (const tab of navTabs) {
    const isMatch = tab.dataset.view === view;
    tab.classList.toggle('is-active', isMatch);
    tab.setAttribute('aria-selected', isMatch ? 'true' : 'false');
  }
  (Object.keys(viewPanels) as SidepanelView[]).forEach((key) => {
    viewPanels[key].classList.toggle('hidden', key !== view);
  });
  updateCameraPreviewVisibility();
  updateSignalMetersPlacement();
}

function setSetupStep(step: number): void {
  currentSetupStep = Math.max(1, Math.min(3, step));
  setupStepLabel.textContent = tr(
    uiLang,
    `Step ${currentSetupStep} / 3`,
    `Bước ${currentSetupStep} / 3`
  );
  setupProgressFill.style.width = `${Math.round((currentSetupStep / 3) * 100)}%`;
  setupSteps.forEach((el, idx) => {
    el.classList.toggle('hidden', idx + 1 !== currentSetupStep);
  });
  updateCameraPreviewVisibility();
  updateSignalMetersPlacement();
}

function buildSensorReadinessSnapshot(): SensorReadinessSnapshot {
  const vStatus = voiceController?.getStatus();
  const pageState: SensorReadinessSnapshot['pageState'] = tabRestrictionMessage
    ? 'restricted'
    : !globalCompanionEnabled
      ? 'off'
      : overlayHiddenLocally
        ? 'hidden_here'
        : overlaySleeping
          ? 'paused'
          : overlayActive
            ? 'active'
            : 'waiting';

  const cameraState: SensorReadinessSnapshot['cameraState'] =
    profile?.modality === 'manual'
      ? 'manual'
      : cameraBlocked
        ? 'blocked'
        : cameraStarting
          ? 'starting'
          : stream
            ? !wasTrackingDetected && hasSeenTrackingOnce && !calibSession.isRunning()
              ? 'tracking_lost'
              : profile?.calibrated
                ? 'calibrated'
                : 'safe_defaults'
            : cameraConsentGranted
              ? 'ready'
              : 'off';

  const micState: SensorReadinessSnapshot['micState'] =
    vStatus?.state === 'listening'
      ? 'listening'
      : vStatus?.state === 'processing'
        ? 'processing'
        : vStatus?.state === 'error'
          ? 'blocked'
          : voiceSettings.micPermissionGranted
            ? 'ready'
            : 'needs_consent';

  return {
    setupStage: onboardingState.completed
      ? 'hands_free_ready'
      : onboardingState.skipped
        ? 'skipped'
        : 'first_time',
    pageState,
    cameraState,
    micState,
  };
}

function syncGestureChip(): void {
  const fb = currentGestureFeedback;
  switch (fb.phase) {
    case 'inactive':
      dotGesture.className = 'status-dot';
      txtGestureState.textContent = tr(uiLang, 'Inactive', 'Chưa bật');
      break;
    case 'tracking_lost':
      dotGesture.className = 'status-dot is-warn';
      txtGestureState.textContent = tr(uiLang, 'Tracking lost', 'Mất nhận diện');
      break;
    case 'cancelled':
      dotGesture.className = 'status-dot is-warn';
      txtGestureState.textContent = fb.detail || tr(uiLang, 'Cancelled', 'Đã hủy');
      break;
    case 'release_to_rearm':
      dotGesture.className = 'status-dot is-warn';
      txtGestureState.textContent = tr(uiLang, 'Release', 'Thả ra');
      break;
    case 'triggered':
      dotGesture.className = 'status-dot is-on';
      txtGestureState.textContent = `${fb.actionLabel || fb.label}`;
      break;
    case 'holding_short':
    case 'holding_long': {
      dotGesture.className = 'status-dot is-on';
      const pct = Math.round(Math.max(0, Math.min(1, fb.progress)) * 100);
      txtGestureState.textContent = `${fb.actionLabel || fb.label} ${pct}%`;
      break;
    }
    case 'arming':
      dotGesture.className = 'status-dot is-warn';
      txtGestureState.textContent = `${fb.actionLabel || tr(uiLang, 'Arming', 'Đang nhận')}…`;
      break;
    case 'ready':
    default:
      dotGesture.className = 'status-dot is-on';
      txtGestureState.textContent = tr(uiLang, 'Ready', 'Sẵn sàng');
      break;
  }
}

function syncActivityStrip(): void {
  const readiness = buildSensorReadinessSnapshot();

  if (readiness.setupStage === 'hands_free_ready') {
    setupStageBadge.textContent = tr(uiLang, 'Hands-free ready', 'Sẵn sàng rảnh tay');
    setupStageBadge.className = 'stage-pill is-ready';
  } else if (readiness.setupStage === 'skipped') {
    setupStageBadge.textContent = tr(uiLang, 'Setup skipped', 'Đã bỏ qua thiết lập');
    setupStageBadge.className = 'stage-pill';
  } else {
    setupStageBadge.textContent = tr(uiLang, 'First-time setup', 'Thiết lập lần đầu');
    setupStageBadge.className = 'stage-pill';
  }

  if (readiness.pageState === 'restricted') {
    dotOverlay.className = 'status-dot is-warn';
    txtOverlayState.textContent = tr(uiLang, 'Restricted', 'Hạn chế');
  } else if (readiness.pageState === 'off') {
    dotOverlay.className = 'status-dot';
    txtOverlayState.textContent = tr(uiLang, 'Off', 'Tắt');
  } else if (readiness.pageState === 'hidden_here') {
    dotOverlay.className = 'status-dot is-warn';
    txtOverlayState.textContent = tr(uiLang, 'Hidden here', 'Tạm ẩn trang này');
  } else if (readiness.pageState === 'paused') {
    dotOverlay.className = 'status-dot is-warn';
    txtOverlayState.textContent = tr(uiLang, 'Paused', 'Đang nghỉ');
  } else if (readiness.pageState === 'active') {
    dotOverlay.className = 'status-dot is-on';
    txtOverlayState.textContent = tr(uiLang, 'Active', 'Đang bật');
  } else if (tabSyncFailureMessage) {
    dotOverlay.className = 'status-dot is-warn';
    txtOverlayState.textContent = tr(uiLang, 'Try again', 'Thử lại');
  } else {
    dotOverlay.className = 'status-dot is-warn';
    txtOverlayState.textContent = tr(uiLang, 'Waiting for page', 'Chờ tải trang');
  }

  btnTabLocalAction.title = '';
  btnTabLocalAction.removeAttribute('aria-busy');
  if (tabRestrictionMessage) {
    tabSyncBanner.className = 'tab-sync-banner is-warning';
    tabSyncText.textContent = tabRestrictionMessage;
    btnTabLocalAction.disabled = false;
    btnTabLocalAction.classList.add('hidden');
  } else if (tabSyncFailureMessage) {
    tabSyncBanner.className = 'tab-sync-banner is-warning';
    tabSyncText.textContent = tabSyncFailureMessage;
    btnTabLocalAction.textContent = tabRetryInFlight
      ? tr(uiLang, 'Retrying...', 'Đang thử lại...')
      : tr(uiLang, 'Retry connection', 'Thử kết nối lại');
    btnTabLocalAction.title = tr(
      uiLang,
      'Activate or use your Select gesture to try reconnecting once.',
      'Bấm nút hoặc dùng cử chỉ Chọn để thử kết nối lại một lần.'
    );
    btnTabLocalAction.setAttribute('aria-busy', tabRetryInFlight ? 'true' : 'false');
    btnTabLocalAction.disabled = tabRetryInFlight;
    btnTabLocalAction.classList.remove('hidden');
  } else if (globalCompanionEnabled && overlayHiddenLocally) {
    tabSyncBanner.className = 'tab-sync-banner is-warning';
    tabSyncText.textContent = tr(
      uiLang,
      'Hidden on this page only (other tabs remain active).',
      'Đang ẩn riêng trên trang này (các tab khác vẫn bật).'
    );
    btnTabLocalAction.disabled = false;
    btnTabLocalAction.textContent = tr(uiLang, 'Show on this page', 'Hiện lại trang này');
    btnTabLocalAction.classList.remove('hidden');
  } else if (globalCompanionEnabled && overlaySleeping) {
    tabSyncBanner.className = 'tab-sync-banner is-warning';
    tabSyncText.textContent = tr(
      uiLang,
      'Paused — camera keeps listening so a 4s gesture hold wakes Nudge.',
      'Đang tạm nghỉ — camera vẫn chờ để giữ cử chỉ 4s đánh thức Nudge.'
    );
    btnTabLocalAction.disabled = false;
    btnTabLocalAction.textContent = tr(uiLang, 'Hide on this page', 'Ẩn trang này');
    btnTabLocalAction.classList.remove('hidden');
  } else if (globalCompanionEnabled && overlayActive) {
    tabSyncBanner.className = 'tab-sync-banner is-info';
    tabSyncText.textContent =
      readiness.cameraState === 'calibrated' || readiness.cameraState === 'safe_defaults'
        ? tr(
            uiLang,
            'Overlay active across sites with gesture control ready.',
            'Lớp phủ đang bật trên các trang và cử chỉ đã sẵn sàng.'
          )
        : readiness.cameraState === 'manual'
          ? tr(
              uiLang,
              'Overlay active in camera-free mode (voice or keyboard).',
              'Lớp phủ đang bật ở chế độ không camera (giọng nói hoặc phím).'
            )
          : tr(
              uiLang,
              'Overlay active on page — enable Camera or Mic to control hands-free.',
              'Lớp phủ đã hiện — hãy bật Camera hoặc Micro để điều khiển rảnh tay.'
            );
    btnTabLocalAction.disabled = false;
    btnTabLocalAction.textContent = tr(uiLang, 'Hide on this page', 'Ẩn trang này');
    btnTabLocalAction.classList.remove('hidden');
  } else {
    tabSyncBanner.className = 'tab-sync-banner hidden';
    tabSyncText.textContent = '';
    btnTabLocalAction.disabled = false;
    btnTabLocalAction.classList.add('hidden');
  }

  if (readiness.cameraState === 'blocked') {
    dotCam.className = 'status-dot is-error';
    txtCamState.textContent = tr(uiLang, 'Blocked', 'Bị chặn');
    cameraPermBadge.textContent = tr(uiLang, 'Blocked', 'Bị chặn');
    setupCamPermText.textContent = tr(
      uiLang,
      'Camera blocked — allow Camera in permission tab or browser settings',
      'Camera bị chặn — hãy cho phép Camera trong tab cấp quyền hoặc cài đặt trình duyệt'
    );
  } else if (readiness.cameraState === 'starting') {
    dotCam.className = 'status-dot is-warn';
    txtCamState.textContent = tr(uiLang, 'Starting', 'Đang mở');
    cameraPermBadge.textContent = tr(uiLang, 'Starting', 'Đang mở');
    setupCamPermText.textContent = tr(
      uiLang,
      'Requesting permission / starting camera',
      'Đang xin quyền / mở camera'
    );
  } else if (readiness.cameraState === 'tracking_lost') {
    dotCam.className = 'status-dot is-warn';
    txtCamState.textContent = tr(uiLang, 'Tracking lost', 'Mất nhận diện');
    cameraPermBadge.textContent = tr(uiLang, 'Tracking lost', 'Mất nhận diện');
    setupCamPermText.textContent = tr(
      uiLang,
      'Camera open — center face or hand in frame',
      'Camera đang mở — đưa khuôn mặt hoặc bàn tay vào khung hình'
    );
  } else if (readiness.cameraState === 'calibrated') {
    dotCam.className = 'status-dot is-on';
    txtCamState.textContent = tr(uiLang, 'Calibrated', 'Đã hiệu chỉnh');
    cameraPermBadge.textContent = tr(uiLang, 'Calibrated', 'Đã hiệu chỉnh');
    setupCamPermText.textContent = tr(
      uiLang,
      'Granted, calibrated, and tracking locally',
      'Đã cấp quyền, đã hiệu chỉnh và theo dõi cục bộ'
    );
  } else if (readiness.cameraState === 'safe_defaults') {
    dotCam.className = 'status-dot is-on';
    txtCamState.textContent = tr(uiLang, 'Safe defaults', 'Ngưỡng mặc định');
    cameraPermBadge.textContent = tr(uiLang, 'Active', 'Đang bật');
    setupCamPermText.textContent = tr(
      uiLang,
      'Tracking locally with safe default thresholds',
      'Đang theo dõi cục bộ với ngưỡng an toàn mặc định'
    );
  } else if (readiness.cameraState === 'manual') {
    dotCam.className = 'status-dot';
    txtCamState.textContent = tr(uiLang, 'Camera-free', 'Không dùng camera');
    cameraPermBadge.textContent = tr(uiLang, 'Camera-free', 'Không dùng camera');
    setupCamPermText.textContent = tr(uiLang, 'Camera-free mode', 'Chế độ không dùng camera');
  } else if (readiness.cameraState === 'ready') {
    dotCam.className = 'status-dot';
    txtCamState.textContent = tr(uiLang, 'Ready (off)', 'Sẵn sàng (tắt)');
    cameraPermBadge.textContent = tr(uiLang, 'Off', 'Tắt');
    setupCamPermText.textContent = tr(
      uiLang,
      'Permission granted (camera currently off)',
      'Đã cấp quyền (camera đang tắt)'
    );
  } else {
    dotCam.className = 'status-dot';
    txtCamState.textContent = tr(uiLang, 'Off', 'Tắt');
    cameraPermBadge.textContent = tr(uiLang, 'Off', 'Tắt');
    setupCamPermText.textContent = tr(uiLang, 'Not enabled', 'Chưa bật');
  }

  const camBtnLabel = stream
    ? tr(uiLang, 'Disable Camera', 'Tắt Camera')
    : tr(uiLang, 'Enable Camera', 'Bật Camera');
  btnCamera.textContent = camBtnLabel;
  btnCameraHome.textContent = camBtnLabel;
  btnCalibrate.disabled = !stream || profile?.modality === 'manual';
  btnCalibrateSettings.disabled = !stream || profile?.modality === 'manual';

  // Pause vs Wake vs Shut down controls
  const canPauseOrWake =
    globalCompanionEnabled && !tabRestrictionMessage && !overlayHiddenLocally && (overlayActive || overlaySleeping);
  btnPauseWake.disabled = !canPauseOrWake;
  btnPauseWake.textContent = overlaySleeping
    ? tr(uiLang, 'Wake overlay', 'Đánh thức')
    : tr(uiLang, 'Pause overlay', 'Tạm nghỉ');
  btnPauseWake.classList.toggle('active', overlaySleeping);

  syncGestureChip();
}

function updateOverlayToggleButton(): void {
  btnToggleOverlay.textContent = globalCompanionEnabled
    ? tr(uiLang, 'Shut down Nudge', 'Tắt Nudge')
    : tr(uiLang, 'Enable Nudge', 'Bật Nudge');
  btnToggleOverlay.classList.toggle('active', globalCompanionEnabled);
  btnToggleOverlay.setAttribute('aria-pressed', globalCompanionEnabled ? 'true' : 'false');
  syncActivityStrip();
}

function updateVoiceSuggestionUi(): void {
  const status = voiceController?.getStatus();
  currentVoiceSuggestion = suggestVoiceModeForContext(
    {
      activeView: activeTabTarget.activeViewKind,
      hasActiveGoal: activeTabTarget.hasActiveGoal,
      hasValidDictationTarget: activeTabTarget.dictationTargetValid,
      dictationTargetSensitive: false,
    },
    uiLang
  );

  const activeMode = status?.mode ?? voiceSettings.mode;
  const matches = activeMode === currentVoiceSuggestion.suggestedMode;
  voiceSuggestionModeEl.textContent = matches
    ? tr(
        uiLang,
        `${currentVoiceSuggestion.shortLabel} (Active)`,
        `${currentVoiceSuggestion.shortLabel} (Đang dùng)`
      )
    : tr(
        uiLang,
        `${currentVoiceSuggestion.shortLabel} (Suggested)`,
        `${currentVoiceSuggestion.shortLabel} (Gợi ý)`
      );
  voiceSuggestionReasonEl.textContent = currentVoiceSuggestion.reason;
  btnApplyVoiceSuggestion.classList.toggle('hidden', matches);
}

function renderAiStatusBanner(status?: ExtensionMessage['status']): void {
  if (!aiStatusBanner) return;
  const notice = formatAiUnavailableStatus(status?.aiStatus, uiLang);
  if (!notice) {
    aiStatusBanner.classList.add('hidden');
    aiStatusBanner.classList.remove('is-warning');
    aiStatusBanner.textContent = '';
    return;
  }
  aiStatusBanner.classList.remove('hidden');
  aiStatusBanner.classList.toggle('is-warning', notice.tone === 'warning');
  aiStatusBanner.replaceChildren();
  const msgEl = document.createElement('span');
  msgEl.textContent = notice.message;
  aiStatusBanner.appendChild(msgEl);
  if (notice.retryLabel) {
    const etaEl = document.createElement('span');
    etaEl.className = 'ai-status-note-eta';
    etaEl.textContent = notice.retryLabel;
    aiStatusBanner.appendChild(etaEl);
  }
}

function syncIntentUiFromStatus(status?: ExtensionMessage['status']): void {
  const hasTranscript = Boolean(status?.lastTranscriptRaw || status?.lastInterpretedLabel);
  const pendingKind =
    status?.pendingVoiceConfirmationKind ??
    (status?.pendingVoiceConfirmation ? 'command_repair' : null);
  const showConfirmBtn = Boolean(status?.pendingVoiceConfirmation && pendingKind);

  if (hasTranscript || showConfirmBtn) {
    voiceTranscriptBox.classList.remove('hidden');
    voiceTranscriptBox.classList.toggle('is-pending', Boolean(status?.pendingVoiceConfirmation));
    voiceRawText.textContent = status?.lastTranscriptRaw || status?.activeGoal || '—';
    voiceInterpretedText.textContent =
      status?.lastInterpretedLabel || status?.intentSummary || '—';
    btnVoiceConfirm.classList.toggle('hidden', !showConfirmBtn);
    if (pendingKind === 'goal_proposal') {
      btnVoiceConfirm.textContent = tr(uiLang, 'Search Web', 'Tìm trên Web');
    } else {
      btnVoiceConfirm.textContent = tr(uiLang, 'Confirm', 'Xác nhận');
    }
    btnVoiceCorrect.textContent =
      !showConfirmBtn && status?.activeGoal
        ? tr(uiLang, 'Edit goal', 'Sửa mục tiêu')
        : tr(uiLang, 'Correct', 'Sửa');
  } else {
    voiceTranscriptBox.classList.add('hidden');
    voiceTranscriptBox.classList.remove('is-pending');
    btnVoiceConfirm.classList.add('hidden');
    btnVoiceConfirm.textContent = tr(uiLang, 'Confirm', 'Xác nhận');
    btnVoiceCorrect.textContent = tr(uiLang, 'Correct', 'Sửa');
  }

  activeTabTarget.hasActiveGoal = Boolean(status?.activeGoal);
  activeTabTarget.dictationTargetValid = Boolean(status?.dictationTargetValid);
  if (status?.pendingVoiceConfirmation) {
    activeTabTarget.activeViewKind = 'confirm';
  } else if (status?.activeGoal) {
    activeTabTarget.activeViewKind = 'intent_workspace';
  } else {
    activeTabTarget.activeViewKind = 'home';
  }

  renderAiStatusBanner(status);

  if (!status?.activeGoal) {
    if (intentGoalInput.value === lastSyncedActiveGoal) {
      intentGoalInput.value = '';
    }
    lastSyncedActiveGoal = '';
    intentBadge.textContent = tr(uiLang, 'Ready', 'Sẵn sàng');
    intentStatus.textContent = tr(
      uiLang,
      'Speak a goal, browse this page, or type what you want to do.',
      'Nói mục tiêu, duyệt trang này, hoặc nhập điều bạn muốn làm.'
    );
    updateVoiceSuggestionUi();
    return;
  }
  const familyMap: Record<string, string> = {
    search_filter: tr(uiLang, 'Search & Filter', 'Tìm và Lọc'),
    form_complete: tr(uiLang, 'Form', 'Biểu mẫu'),
    navigate: tr(uiLang, 'Navigate', 'Điều hướng'),
    ambiguous: tr(uiLang, 'Clarify', 'Làm rõ'),
  };
  if (status.activeRouteKind === 'browser_intent') {
    intentBadge.textContent = tr(uiLang, 'Browser', 'Trình duyệt');
  } else if (status.activeRouteKind === 'ambiguous_or_unsupported') {
    intentBadge.textContent = tr(uiLang, 'Needs clarity', 'Cần làm rõ');
  } else {
    intentBadge.textContent = familyMap[status.activeTaskFamily || ''] || tr(uiLang, 'Active', 'Đang chạy');
  }
  if (!intentGoalInput.value.trim() || intentGoalInput.value === lastSyncedActiveGoal) {
    intentGoalInput.value = status.activeGoal;
  }
  lastSyncedActiveGoal = status.activeGoal;
  intentStatus.textContent =
    status.intentSummary || tr(uiLang, `Goal: ${status.activeGoal}`, `Mục tiêu: ${status.activeGoal}`);
  updateVoiceSuggestionUi();
}

function applyTabStatusSnapshot(status?: ExtensionMessage['status']): void {
  lastTabStatusSnapshot = status;
  if (!status) {
    overlayActive = false;
    overlayHiddenLocally = false;
    overlaySleeping = false;
    activeTabTarget.tabScopeId = null;
    activeTabTarget.dictationTargetNudgeId = null;
    activeTabTarget.dictationTargetSnapshotId = null;
    activeTabTarget.dictationTargetValid = false;
    syncIntentUiFromStatus(undefined);
    return;
  }

  if (typeof status.globalEnabled === 'boolean') {
    globalCompanionEnabled = status.globalEnabled;
  }
  overlayHiddenLocally = Boolean(status.hiddenLocally);
  overlayActive = Boolean(status.enabled);
  overlaySleeping = Boolean(status.sleeping);
  activeTabTarget.tabScopeId = status.tabScopeId ?? null;
  activeTabTarget.url = status.url || activeTabTarget.url;
  activeTabTarget.dictationTargetNudgeId = status.dictationTargetNudgeId ?? null;
  activeTabTarget.dictationTargetSnapshotId = status.dictationTargetSnapshotId ?? null;
  activeTabTarget.dictationTargetValid = Boolean(status.dictationTargetValid);
  syncIntentUiFromStatus(status);
  if (overlaySleeping || !overlayActive) {
    stopVoiceSafe(
      tr(uiLang, 'Paused Mic while Nudge is off or sleeping', 'Tạm dừng Micro khi Nudge tắt hoặc đang nghỉ')
    );
  }
}

async function syncActiveTabStatus(): Promise<void> {
  tabRetryGeneration++;
  tabRetryInFlight = false;
  globalCompanionEnabled = await loadCompanionEnabled();
  tabRestrictionMessage = null;
  tabSyncFailureMessage = null;

  let activeTab: chrome.tabs.Tab | undefined;
  if (typeof chrome !== 'undefined' && chrome.tabs?.query) {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      activeTab = tab;
      activeTabTarget = {
        ...activeTabTarget,
        tabId: tab?.id ?? null,
        url: tab?.url ?? '',
      };
    } catch {
      // Ignore query errors
    }
  }

  if (activeTab) {
    const elig = evaluateTabEligibility(activeTab.url, getOwnExtensionOrigin(), uiLang);
    if (!elig.supported) {
      tabRestrictionMessage = elig.userMessage;
      applyTabStatusSnapshot(undefined);
      stopVoiceSafe(
        tr(uiLang, 'Current page does not support Nudge — pausing Mic', 'Trang hiện tại không hỗ trợ Nudge — tạm dừng Micro')
      );
      updateOverlayToggleButton();
      updateVoiceUi();
      return;
    }
  }

  let syncRes: SidePanelSyncResponse | undefined;
  if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.runtime?.sendMessage) {
    try {
      syncRes = (await chrome.runtime.sendMessage({
        type: 'SYNC_GLOBAL_COMPANION',
        tabId: activeTab?.id,
      })) as SidePanelSyncResponse | undefined;
    } catch {
      syncRes = undefined;
    }
  }

  const resolved = await resolveActiveTabStatusSync(syncRes, uiLang, () =>
    sendToActiveTab({ type: 'GET_PAGE_STATUS' }, globalCompanionEnabled)
  );
  let status = resolved.status;
  tabRestrictionMessage = resolved.restrictionMessage;
  // Report a temporary sync failure only when Nudge is expected active on this tab;
  // when globally disabled, disabled_idle returns no error and keeps pageState = 'off'.
  tabSyncFailureMessage = globalCompanionEnabled ? resolved.syncErrorMessage : null;
  if (!status && tabSyncFailureMessage && !tabRestrictionMessage) {
    intentStatus.textContent = tabSyncFailureMessage;
  }

  applyTabStatusSnapshot(status);
  updateOverlayToggleButton();
  updateVoiceUi();
  if (stream && profile && profile.modality !== 'manual') {
    void sendToActiveTab({ type: 'GESTURE_FEEDBACK', gestureFeedback: currentGestureFeedback }, false);
  }
}

function updateVoiceConflictUi(status: VoiceStatusSnapshot): void {
  if (!profile) return;
  const conflict = evaluateVoiceGestureConflict({
    voiceState: status.state,
    voiceMode: status.mode,
    speechActive: status.speechActive,
    uiLang,
    profile,
  });
  if (conflict.suppressMouthGestures && conflict.suppressReason) {
    voiceConflictNoteEl.textContent = conflict.suppressReason;
    voiceConflictNoteEl.classList.remove('hidden');
  } else {
    voiceConflictNoteEl.textContent = '';
    voiceConflictNoteEl.classList.add('hidden');
  }
}

function updateVoiceUi(overrideStatus?: VoiceStatusSnapshot): void {
  if (!voiceController) return;
  const status = overrideStatus ?? voiceController.getStatus();
  selVoiceMode.value = status.mode;
  selVoiceLang.value = status.language;
  setupVoiceLang.value = status.language;

  if (status.state === 'listening') {
    const listeningLabel =
      status.mode === 'intent'
        ? tr(uiLang, 'Listening · Goal', 'Đang nghe · Mục tiêu')
        : status.mode === 'command'
          ? tr(uiLang, 'Listening · Command', 'Đang nghe · Lệnh')
          : tr(uiLang, 'Listening · Dictate', 'Đang nghe · Đọc chữ');
    voiceStatePill.textContent = listeningLabel;
    dotMic.className = 'status-dot is-on';
    txtMicState.textContent = listeningLabel;
    btnVoiceMic.textContent = tr(uiLang, 'Stop Mic', 'Dừng Micro');
    btnVoiceMic.classList.add('active');
    setupMicPermText.textContent = tr(
      uiLang,
      'Listening and working normally',
      'Đang nghe và hoạt động bình thường'
    );
    voiceStatusEl.textContent =
      status.mode === 'dictation'
        ? tr(
            uiLang,
            'Dictation mode — speak text for the selected field (say "nudge command" or "nudge stop" to exit)',
            'Chế độ Đọc chữ — đọc văn bản vào ô đang chọn (nói "nudge command" hoặc "nudge stop" để thoát)'
          )
        : status.mode === 'command'
          ? tr(
              uiLang,
              'Command mode — say "down", "select", "back" (switch to Goal mode for requests)',
              'Chế độ Lệnh — nói "xuống", "chọn", "quay lại" (chuyển sang Mục tiêu nếu muốn nói yêu cầu)'
            )
          : tr(
              uiLang,
              'Goal mode — speak what you want to do (e.g., "find headphones", "track my order")',
              'Chế độ Mục tiêu — nói việc bạn muốn làm (ví dụ: "tìm tai nghe", "theo dõi đơn hàng")'
            );
  } else if (status.state === 'processing') {
    const procLabel =
      status.mode === 'intent'
        ? tr(uiLang, 'Hearing Goal', 'Đang xử lý Mục tiêu')
        : status.mode === 'command'
          ? tr(uiLang, 'Hearing Command', 'Đang xử lý Lệnh')
          : tr(uiLang, 'Dictating', 'Đang đọc chữ');
    voiceStatePill.textContent = procLabel;
    dotMic.className = 'status-dot is-warn';
    txtMicState.textContent = procLabel;
    btnVoiceMic.textContent = tr(uiLang, 'Stop Mic', 'Dừng Micro');
    btnVoiceMic.classList.add('active');
    voiceStatusEl.textContent = status.interimText
      ? tr(uiLang, `Hearing (${status.mode}): "${status.interimText}"`, `Đang nghe (${status.mode}): "${status.interimText}"`)
      : tr(uiLang, 'Processing speech…', 'Đang xử lý câu nói…');
  } else if (status.state === 'error') {
    voiceStatePill.textContent = tr(uiLang, 'Error', 'Lỗi');
    dotMic.className = 'status-dot is-error';
    txtMicState.textContent = tr(uiLang, 'Blocked', 'Bị chặn');
    btnVoiceMic.textContent = tr(uiLang, 'Retry Mic', 'Bật lại Micro');
    btnVoiceMic.classList.remove('active');
    setupMicPermText.textContent =
      status.errorMessage || tr(uiLang, 'Microphone permission required', 'Cần cấp lại quyền Micro');
    voiceStatusEl.textContent = tr(
      uiLang,
      `${status.errorMessage || 'Speech recognition error'}. Gesture control continues normally.`,
      `${status.errorMessage || 'Lỗi nhận diện giọng nói'}. Cử chỉ vẫn hoạt động bình thường.`
    );
  } else {
    const armedModeLabel =
      status.mode === 'intent'
        ? tr(uiLang, 'Goal', 'Mục tiêu')
        : status.mode === 'command'
          ? tr(uiLang, 'Command', 'Lệnh')
          : tr(uiLang, 'Dictate', 'Đọc chữ');
    voiceStatePill.textContent = tr(uiLang, `Off (${armedModeLabel})`, `Đã tắt (${armedModeLabel})`);
    if (voiceSettings.micPermissionGranted) {
      dotMic.className = 'status-dot';
      txtMicState.textContent = tr(uiLang, `Ready (${armedModeLabel})`, `Sẵn sàng (${armedModeLabel})`);
    } else {
      dotMic.className = 'status-dot is-warn';
      txtMicState.textContent = tr(uiLang, 'Needs consent', 'Cần cấp quyền');
    }
    btnVoiceMic.textContent = tr(uiLang, 'Speak a goal', 'Nói mục tiêu');
    btnVoiceMic.classList.remove('active');
    setupMicPermText.textContent = voiceSettings.micPermissionGranted
      ? tr(uiLang, 'Granted (ready when enabled)', 'Đã cấp quyền (sẵn sàng khi bật)')
      : tr(uiLang, 'Needs consent when first enabled', 'Cần cấp quyền khi bật lần đầu');
    voiceStatusEl.textContent = status.supported
      ? status.errorMessage ||
        (status.mode === 'intent'
          ? tr(
              uiLang,
              'Mic is off (Goal mode ready). Click "Speak a goal" to start listening.',
              'Micro đang tắt (Chế độ Mục tiêu sẵn sàng). Bấm "Nói mục tiêu" để bắt đầu nghe.'
            )
          : tr(
              uiLang,
              `Mic is off (Settings mode: ${armedModeLabel}). "Speak a goal" starts Goal mode.`,
              `Micro đang tắt (Cài đặt hiện tại: ${armedModeLabel}). Bấm "Nói mục tiêu" sẽ bật chế độ Mục tiêu.`
            ))
      : tr(
          uiLang,
          'Web Speech API is not supported in this browser. Gestures still work.',
          'Trình duyệt không hỗ trợ Web Speech API. Cử chỉ vẫn hoạt động.'
        );
  }
  updateVoiceConflictUi(status);
  updateVoiceSuggestionUi();
}

function stopVoiceSafe(reason?: string): void {
  if (!voiceController) return;
  const st = voiceController.getStatus();
  if (st.state === 'listening' || st.state === 'processing') {
    voiceController.invalidateSession();
    if (reason) {
      voiceController.stop(reason);
    }
  }
  updateVoiceUi();
}

function openMicPermissionTab(): void {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL && chrome.tabs?.create) {
    chrome.tabs.create({ url: chrome.runtime.getURL('permission.html?mode=mic') });
  }
}

async function toggleVoiceListening(
  explicitEnable?: boolean,
  requestedMode?: VoiceMode
): Promise<void> {
  if (!voiceController) return;
  const current = voiceController.getStatus();
  const isRunning = current.state === 'listening' || current.state === 'processing';
  const wantEnable =
    explicitEnable !== undefined
      ? explicitEnable
      : requestedMode && isRunning && current.mode !== requestedMode
        ? true
        : !isRunning;

  if (!wantEnable) {
    stopVoiceSafe();
    await sendToActiveTab({ type: 'VOICE_STATUS', voiceStatus: voiceController.getStatus() }, false);
    return;
  }

  if (requestedMode) {
    voiceSettings = { ...voiceSettings, mode: requestedMode };
    voiceController.setMode(requestedMode);
    await saveVoiceSettings(voiceSettings);
    updateVoiceUi();
  }

  if (!current.supported) {
    updateVoiceUi();
    await sendToActiveTab({ type: 'VOICE_STATUS', voiceStatus: voiceController.getStatus() }, false);
    return;
  }

  if (typeof chrome !== 'undefined' && chrome.runtime?.id && navigator.permissions?.query) {
    try {
      const perm = await navigator.permissions.query({ name: 'microphone' as PermissionName });
      if (perm.state === 'granted') {
        voiceSettings = { ...voiceSettings, micPermissionGranted: true };
        voiceController.setPermissionGranted(true);
      } else if (perm.state === 'prompt' && !voiceSettings.micPermissionGranted) {
        voiceStatusEl.textContent = tr(
          uiLang,
          'Opened Microphone permission tab — click Allow there.',
          'Đã mở tab cấp quyền Micro — hãy bấm Cho phép ở tab vừa mở.'
        );
        openMicPermissionTab();
        return;
      } else if (perm.state === 'denied') {
        voiceSettings = { ...voiceSettings, micPermissionGranted: false };
        voiceController.setPermissionGranted(false);
        await saveVoiceSettings(voiceSettings);
        voiceController.start();
        updateVoiceUi();
        await sendToActiveTab({ type: 'VOICE_STATUS', voiceStatus: voiceController.getStatus() }, false);
        return;
      }
    } catch {
      // Ignore unsupported permission query for microphone
    }
  }

  if (!voiceSettings.micPermissionGranted && typeof chrome !== 'undefined' && chrome.runtime?.id) {
    voiceStatusEl.textContent = tr(
      uiLang,
      'First-time Microphone permission needed — opened permission tab.',
      'Cần cấp quyền Micro lần đầu — đã mở tab cấp quyền.'
    );
    openMicPermissionTab();
    return;
  }

  await syncActiveTabStatus();
  if (tabRestrictionMessage) {
    voiceStatusEl.textContent = tabRestrictionMessage;
    return;
  }
  if (!overlayActive && !overlaySleeping) {
    if (tabSyncFailureMessage) {
      voiceStatusEl.textContent = tabSyncFailureMessage;
      return;
    }
    const scope = globalCompanionEnabled && overlayHiddenLocally ? 'local' : 'global';
    if (scope === 'global') {
      await saveCompanionEnabled(true);
      globalCompanionEnabled = true;
    }
    const res = await sendToActiveTab({ type: 'TOGGLE_COMPANION', enabled: true, scope }, true);
    if (res?.ok) {
      overlayActive = true;
      overlayHiddenLocally = false;
      tabSyncFailureMessage = null;
      if (scope === 'global' && typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        chrome.runtime
          .sendMessage({ type: 'SYNC_GLOBAL_COMPANION', enabled: true })
          .catch(() => {});
      }
      updateOverlayToggleButton();
      await syncActiveTabStatus();
    } else {
      if (res?.restricted && res.errorMessage) {
        tabRestrictionMessage = res.errorMessage;
      } else if (res?.temporaryFailure) {
        tabSyncFailureMessage = res.errorMessage || directRecoveryFailureMessage(uiLang);
      }
      updateOverlayToggleButton();
      voiceStatusEl.textContent =
        res?.errorMessage ||
        directRecoveryFailureMessage(uiLang);
      return;
    }
  }

  if (overlaySleeping) {
    voiceStatusEl.textContent = tr(
      uiLang,
      'Nudge is paused — wake Nudge before enabling the Mic.',
      'Nudge đang nghỉ — đánh thức Nudge trước khi bật Micro.'
    );
    return;
  }

  await saveVoiceSettings(voiceSettings);
  voiceController.setPermissionGranted(true);
  voiceController.start();
  updateVoiceUi();
  await sendToActiveTab({ type: 'VOICE_STATUS', voiceStatus: voiceController.getStatus() }, false);
}

async function setVoiceModeExplicit(nextMode: VoiceMode): Promise<void> {
  voiceSettings = { ...voiceSettings, mode: nextMode };
  voiceController.setMode(nextMode);
  await saveVoiceSettings(voiceSettings);
  updateVoiceUi();
  await sendToActiveTab({ type: 'VOICE_STATUS', voiceStatus: voiceController.getStatus() }, false);
}

async function applyIntentFromSidepanel(goalText: string): Promise<void> {
  const trimmed = goalText.trim();
  if (!trimmed) {
    intentStatus.textContent = tr(
      uiLang,
      'Enter or select a goal before running.',
      'Hãy nhập hoặc chọn một mục tiêu trước khi áp dụng.'
    );
    return;
  }
  intentGoalInput.value = trimmed;
  const res = await sendToActiveTab({
    type: 'SET_INTENT_GOAL',
    goalText: trimmed,
    useMockAiFallback: chkMockAi.checked,
  });
  if (res?.ok && res.status) {
    globalCompanionEnabled = true;
    overlayHiddenLocally = false;
    tabRestrictionMessage = null;
    tabSyncFailureMessage = null;
    await saveCompanionEnabled(true);
    applyTabStatusSnapshot(res.status);
    updateOverlayToggleButton();
  } else {
    intentStatus.textContent =
      res?.errorMessage ||
      tr(
        uiLang,
        'Could not connect to the current tab (open a webpage or Demo Sandbox).',
        'Không kết nối được tab hiện tại (hãy mở một trang web hoặc Demo Sandbox).'
      );
  }
}

async function performFullShutdown(): Promise<void> {
  tabRetryGeneration++;
  tabRetryInFlight = false;
  stopVoiceSafe(tr(uiLang, 'Nudge shut down everywhere', 'Đã tắt toàn bộ Nudge'));
  stopCamera();
  globalCompanionEnabled = false;
  overlayActive = false;
  overlayHiddenLocally = false;
  overlaySleeping = false;
  tabRestrictionMessage = null;
  tabSyncFailureMessage = null;
  await saveCompanionEnabled(false);

  let handledByBackground = false;
  if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.runtime?.sendMessage) {
    try {
      await chrome.runtime.sendMessage({ type: 'FULL_SHUTDOWN' });
      handledByBackground = true;
    } catch {
      // Fallback below
    }
  }
  if (!handledByBackground) {
    await sendToActiveTab({ type: 'FULL_SHUTDOWN' }, false);
  }
  applyTabStatusSnapshot(undefined);
  pushGestureFeedbackSnapshot(
    {
      phase: 'inactive',
      controlMode: profile?.controlMode ?? 'two_motion',
      progress: 0,
      signalRatio: 0,
      label: tr(uiLang, 'Gestures off', 'Cử chỉ đã tắt'),
      timestamp: performance.now(),
    },
    true
  );
  updateOverlayToggleButton();
  updateVoiceUi();
}

async function retryActiveTabConnection(): Promise<void> {
  if (tabRestrictionMessage || !tabSyncFailureMessage || !globalCompanionEnabled || tabRetryInFlight) {
    return;
  }

  const retryGen = ++tabRetryGeneration;
  tabRetryInFlight = true;
  syncActivityStrip();
  try {
    // This is the only direct attempt for one explicit retry activation.
    const result = await sendToActiveTab(
      { type: 'SYNC_GLOBAL_COMPANION', enabled: true },
      true
    );
    if (retryGen !== tabRetryGeneration) return;
    const resolved = resolveSidePanelRetry(result, uiLang);
    tabRestrictionMessage = resolved.restrictionMessage;
    tabSyncFailureMessage = resolved.syncErrorMessage;
    applyTabStatusSnapshot(resolved.status);
    if (!resolved.status && !resolved.restrictionMessage && resolved.syncErrorMessage) {
      intentStatus.textContent = resolved.syncErrorMessage;
    }
  } finally {
    if (retryGen === tabRetryGeneration) {
      tabRetryInFlight = false;
      updateOverlayToggleButton();
      updateVoiceUi();
    }
  }
}

async function emitCommand(cmd: MotionCommand): Promise<void> {
  if (cmd === 'SELECT' && tabSyncFailureMessage) {
    lastCommandEl.textContent = tr(
      uiLang,
      `Latest command: RETRY_CONNECTION (${new Date().toLocaleTimeString()})`,
      `Lệnh gần nhất: THU_KET_NOI_LAI (${new Date().toLocaleTimeString()})`
    );
    await retryActiveTabConnection();
    return;
  }

  lastCommandEl.textContent = tr(
    uiLang,
    `Latest command: ${cmd} (${new Date().toLocaleTimeString()})`,
    `Lệnh gần nhất: ${cmd} (${new Date().toLocaleTimeString()})`
  );
  const res = await sendToActiveTab({ type: 'COMMAND', command: cmd });
  if (res && typeof res.sleeping === 'boolean') {
    overlaySleeping = res.sleeping;
  } else if (cmd === 'TOGGLE_SLEEP') {
    overlaySleeping = !overlaySleeping;
  }
  if (overlaySleeping) {
    stopVoiceSafe(
      tr(uiLang, 'Paused Mic while Nudge is sleeping', 'Tạm dừng Micro khi Nudge đang nghỉ')
    );
  }
  syncActivityStrip();
}

function pushGestureFeedbackSnapshot(next: GestureFeedbackSnapshot, force = false): void {
  currentGestureFeedback = next;
  syncGestureChip();

  const now = next.timestamp || performance.now();
  const prev = lastSentGestureFeedback;
  const changedDiscrete =
    !prev ||
    prev.phase !== next.phase ||
    prev.channel !== next.channel ||
    prev.actionLabel !== next.actionLabel ||
    prev.detail !== next.detail ||
    prev.command !== next.command;
  const progressDelta = prev ? Math.abs(next.progress - prev.progress) : 1;
  const elapsedSinceSend = now - lastGestureSentAt;

  if (!force && !changedDiscrete) {
    if (next.phase === 'ready' || next.phase === 'inactive' || next.phase === 'tracking_lost') {
      return;
    }
    if (elapsedSinceSend < 80 && progressDelta < 0.04) {
      return;
    }
  }

  lastSentGestureFeedback = next;
  lastGestureSentAt = now;
  void sendToActiveTab({ type: 'GESTURE_FEEDBACK', gestureFeedback: next }, false);
}

function getChannelActionLabel(channel: GestureChannel, kind: 'short' | 'long'): string {
  if (channel === 'primary') {
    if (kind === 'long') {
      return overlaySleeping ? tr(uiLang, 'Wake', 'Đánh thức') : tr(uiLang, 'Hold', 'Giữ');
    }
    return profile.controlMode === 'single_switch'
      ? tr(uiLang, 'Select', 'Chọn')
      : tr(uiLang, 'Down', 'Xuống');
  }
  if (channel === 'prev') {
    return kind === 'long' ? tr(uiLang, 'Wake', 'Đánh thức') : tr(uiLang, 'Up', 'Lên');
  }
  if (channel === 'secondary') {
    return kind === 'long' ? tr(uiLang, 'Back', 'Quay lại') : tr(uiLang, 'Select', 'Chọn');
  }
  return overlaySleeping ? tr(uiLang, 'Wake', 'Đánh thức') : tr(uiLang, 'Mode', 'Đổi chế độ');
}

function buildGestureFeedbackSnapshot(
  now: number,
  channels: Array<{ channel: GestureChannel; signalLabel: string; telemetry: DetectorTelemetry }>
): GestureFeedbackSnapshot {
  if (transientGestureLatch && now >= transientGestureLatch.expiresAt) {
    transientGestureLatch = null;
  }

  // Prioritize active holds / arming / re-arming over transient past latches
  const scorePhase = (phase: DetectorTelemetry['phase']): number => {
    switch (phase) {
      case 'holding_long':
        return 5;
      case 'holding_short':
        return 4;
      case 'arming':
        return 3;
      case 'release_to_rearm':
        return 2;
      default:
        return 0;
    }
  };

  let best: { channel: GestureChannel; signalLabel: string; telemetry: DetectorTelemetry } | null = null;
  for (const item of channels) {
    const curScore = scorePhase(item.telemetry.phase);
    if (curScore === 0) continue;
    if (!best) {
      best = item;
      continue;
    }
    const bestScore = scorePhase(best.telemetry.phase);
    if (curScore > bestScore || (curScore === bestScore && item.telemetry.signalRatio > best.telemetry.signalRatio)) {
      best = item;
    }
  }

  if (best) {
    const t = best.telemetry;
    // Clear past cancellation/trigger latch once user begins a fresh active hold
    if (t.phase === 'arming' || t.phase === 'holding_short' || t.phase === 'holding_long') {
      transientGestureLatch = null;
    }

    // While awake, holding primary long does not emit a command; show clear release-to-rearm guidance
    if (best.channel === 'primary' && !overlaySleeping && t.phase === 'holding_long') {
      return {
        phase: 'release_to_rearm',
        channel: best.channel,
        controlMode: profile.controlMode,
        progress: 1,
        signalRatio: t.signalRatio,
        label: best.signalLabel,
        actionLabel: tr(uiLang, 'Release', 'Thả ra'),
        detail: tr(uiLang, 'Release to re-arm', 'Thả ra để sẵn sàng'),
        timestamp: now,
      };
    }

    // For tertiary (mode-switch), only long hold activates while awake/sleeping
    const targetKind: 'short' | 'long' =
      best.channel === 'tertiary' || t.phase === 'holding_long' ? 'long' : 'short';
    const actionLabel = getChannelActionLabel(best.channel, targetKind);

    if (t.phase === 'release_to_rearm') {
      if (transientGestureLatch?.phase === 'triggered') {
        return {
          phase: 'triggered',
          channel: transientGestureLatch.channel,
          command: transientGestureLatch.command,
          controlMode: profile.controlMode,
          progress: 1,
          signalRatio: t.signalRatio,
          label: best.signalLabel,
          actionLabel: transientGestureLatch.actionLabel,
          detail: transientGestureLatch.detail,
          timestamp: now,
        };
      }
      return {
        phase: 'release_to_rearm',
        channel: best.channel,
        controlMode: profile.controlMode,
        progress: 1,
        signalRatio: t.signalRatio,
        label: best.signalLabel,
        actionLabel: tr(uiLang, 'Release', 'Thả ra'),
        detail: tr(uiLang, 'Release to re-arm', 'Thả ra để sẵn sàng'),
        timestamp: now,
      };
    }

    const detail =
      t.phase === 'holding_long'
        ? tr(
            uiLang,
            `Hold ${(Math.max(0, t.targetMs - t.elapsedMs) / 1000).toFixed(1)}s for ${actionLabel}`,
            `Giữ ${(Math.max(0, t.targetMs - t.elapsedMs) / 1000).toFixed(1)}s để ${actionLabel}`
          )
        : t.phase === 'holding_short'
          ? tr(uiLang, `Holding for ${actionLabel}`, `Đang giữ cho ${actionLabel}`)
          : tr(uiLang, `Detecting ${best.signalLabel}…`, `Đang nhận ${best.signalLabel}…`);

    return {
      phase: t.phase,
      channel: best.channel,
      controlMode: profile.controlMode,
      progress: t.progress,
      signalRatio: t.signalRatio,
      elapsedMs: t.elapsedMs,
      targetMs: t.targetMs,
      label: best.signalLabel,
      actionLabel,
      detail,
      timestamp: now,
    };
  }

  if (transientGestureLatch) {
    return {
      phase: transientGestureLatch.phase,
      channel: transientGestureLatch.channel,
      command: transientGestureLatch.command,
      controlMode: profile.controlMode,
      progress: transientGestureLatch.phase === 'triggered' ? 1 : 0,
      signalRatio: 0,
      label: transientGestureLatch.actionLabel,
      actionLabel: transientGestureLatch.actionLabel,
      detail: transientGestureLatch.detail,
      timestamp: now,
    };
  }

  return {
    phase: 'ready',
    controlMode: profile.controlMode,
    progress: 0,
    signalRatio: 0,
    label: tr(uiLang, 'Ready', 'Sẵn sàng'),
    actionLabel: tr(uiLang, 'Ready', 'Sẵn sàng'),
    detail: overlaySleeping
      ? tr(uiLang, 'Hold gesture 4s to wake', 'Giữ cử chỉ 4s để đánh thức')
      : tr(uiLang, 'Neutral pose — ready', 'Tư thế nghỉ — sẵn sàng'),
    timestamp: now,
  };
}

function getTrackingReadyStatus(): string {
  if (!stream) return tr(uiLang, 'Camera is off', 'Camera đã tắt');
  if (profile.modality === 'manual') {
    return tr(
      uiLang,
      'Camera-free mode active (voice / keyboard)',
      'Đang ở chế độ không dùng camera (giọng nói / phím)'
    );
  }
  const modLabel =
    profile.modality === 'face'
      ? tr(uiLang, 'Face', 'Khuôn mặt')
      : tr(uiLang, 'Hand', 'Bàn tay');
  return tr(
    uiLang,
    `Tracking: ${modLabel} (Anti-twitch ${profile.sustainMs}ms)`,
    `Đang theo dõi: ${modLabel} (Chống nhầm ${profile.sustainMs}ms)`
  );
}

function resetDetectorsForChange(
  resetCalibScope: 'all' | 'primary' | 'prev' | 'secondary' | 'tertiary' | 'none'
): void {
  primaryDetector.reset(true);
  prevDetector.reset(true);
  secondaryDetector.reset(true);
  tertiaryDetector.reset(true);
  visionEngine.resetSmoothers();
  primaryLockedUntil = 0;
  prevLockedUntil = 0;
  secondaryLockedUntil = 0;
  wasTrackingDetected = false;
  temporaryStatusUntil = 0;
  transientGestureLatch = null;

  if (resetCalibScope !== 'none') {
    profile.calibrated = false;
    if (resetCalibScope === 'all' || resetCalibScope === 'primary') {
      profile.primaryThreshold = DEFAULT_CALIBRATION.primaryThreshold;
      profile.primaryBaseline = DEFAULT_CALIBRATION.primaryBaseline;
      profile.primaryNoise = DEFAULT_CALIBRATION.primaryNoise;
    }
    if (resetCalibScope === 'all' || resetCalibScope === 'prev') {
      profile.prevThreshold = DEFAULT_CALIBRATION.prevThreshold;
      profile.prevBaseline = DEFAULT_CALIBRATION.prevBaseline;
      profile.prevNoise = DEFAULT_CALIBRATION.prevNoise;
    }
    if (resetCalibScope === 'all' || resetCalibScope === 'secondary') {
      profile.secondaryThreshold = DEFAULT_CALIBRATION.secondaryThreshold;
      profile.secondaryBaseline = DEFAULT_CALIBRATION.secondaryBaseline;
      profile.secondaryNoise = DEFAULT_CALIBRATION.secondaryNoise;
    }
    if (resetCalibScope === 'all' || resetCalibScope === 'tertiary') {
      profile.modeSwitchThreshold = DEFAULT_CALIBRATION.modeSwitchThreshold;
    }
    updateThresholdMarkers();
    if (calibSession.isRunning()) {
      calibSession.cancel();
      calibBanner.classList.add('hidden');
    }
    visionStatus.textContent = tr(
      uiLang,
      'Reset to safe default thresholds.',
      'Đã đặt lại ngưỡng an toàn mặc định.'
    );
  }
}

function updateGestureWarning(): void {
  const conflict = evaluateGestureConflicts(profile, uiLang);
  if (conflict.level === 'none') {
    gestureWarningEl.textContent = '';
    gestureWarningEl.classList.add('hidden');
    gestureWarningEl.classList.remove('is-error');
  } else {
    gestureWarningEl.textContent = conflict.message;
    gestureWarningEl.classList.remove('hidden');
    gestureWarningEl.classList.toggle('is-error', conflict.level === 'error');
  }
}

function syncSetupCardsFromProfile(): void {
  setupModalityBtns.forEach((btn) => {
    btn.classList.toggle('is-selected', btn.dataset.setupModality === profile.modality);
  });
  setupControlMode.value = profile.controlMode;
  const modeLabel =
    profile.controlMode === 'single_switch'
      ? tr(uiLang, '1-gesture', '1 cử động')
      : tr(uiLang, '2-gesture', '2 cử động');
  modePill.textContent = modeLabel;
  homeControlModeLabel.textContent = modeLabel;
}

async function switchControlModeHandsFree(nextMode?: ControlMode): Promise<void> {
  const target: ControlMode =
    nextMode ?? (profile.controlMode === 'two_motion' ? 'single_switch' : 'two_motion');
  profile.controlMode = target;
  selControlMode.value = target;
  populateSignalSelectors();
  await saveCalibration(profile);
  await sendToActiveTab({
    type: 'SET_SCAN_MODE',
    controlMode: profile.controlMode,
    scanIntervalMs: profile.scanIntervalMs,
  });
  visionStatus.textContent =
    target === 'single_switch'
      ? tr(uiLang, 'Switched to 1-gesture mode (Auto-Scan)', 'Đã chuyển sang chế độ 1 cử động (Tự quét)')
      : tr(uiLang, 'Switched to 2-gesture mode (Move + Select)', 'Đã chuyển sang chế độ 2 cử động (Chuyển + Chọn)');
}

function populateSignalSelectors(): void {
  const isManual = profile.modality === 'manual';
  const twoMotion = profile.controlMode === 'two_motion';
  wrapPrimarySig.style.display = isManual ? 'none' : 'flex';
  wrapPrevSig.style.display = isManual || !twoMotion ? 'none' : 'flex';
  wrapSecondarySig.style.display = isManual || !twoMotion ? 'none' : 'flex';
  wrapTertiarySig.style.display = isManual ? 'none' : 'flex';

  prevMeterWrap.classList.toggle('hidden', isManual || !twoMotion || profile.prevSignal === 'none');
  secondaryMeterWrap.classList.toggle('hidden', !twoMotion);
  tertiaryMeterWrap.classList.toggle('hidden', isManual || profile.modeSwitchSignal === 'none');
  syncSetupCardsFromProfile();

  const dict =
    profile.modality === 'hand' ? getHandSignalLabels(uiLang) : getFaceSignalLabels(uiLang);
  const entries = Object.entries(dict);
  const optionsHtml = entries.map(([k, label]) => `<option value="${k}">${label}</option>`).join('');

  selPrimarySig.innerHTML = optionsHtml;
  selPrevSig.innerHTML = `<option value="none">${tr(uiLang, 'Off (Move down only)', 'Tắt (Chỉ đi xuống)')}</option>${optionsHtml}`;
  selSecondarySig.innerHTML = optionsHtml;
  selTertiarySig.innerHTML = `<option value="none">${tr(uiLang, 'Off (No auto mode-switch)', 'Tắt (Không tự đổi chế độ)')}</option>${optionsHtml}`;

  if (!dict[profile.primarySignal as keyof typeof dict]) {
    profile.primarySignal =
      profile.modality === 'hand' ? ('index_lift' as HandSignalType) : ('head_turn_right' as FaceSignalType);
  }
  if (profile.prevSignal !== 'none' && !dict[profile.prevSignal as keyof typeof dict]) {
    profile.prevSignal = getOppositeNavSignal(profile.primarySignal);
  }
  if (!dict[profile.secondarySignal as keyof typeof dict]) {
    profile.secondarySignal =
      profile.modality === 'hand' ? ('pinch' as HandSignalType) : ('blink_hold' as FaceSignalType);
  }
  const primaryLabel = wrapPrimarySig.querySelector('span');
  if (primaryLabel) {
    primaryLabel.textContent = twoMotion
      ? tr(uiLang, 'Move down gesture (Hold 4s to wake)', 'Cử động di chuyển xuống (Giữ 4s để đánh thức)')
      : tr(uiLang, 'Select gesture (Hold 4s to wake)', 'Cử động chọn (Giữ 4s để đánh thức)');
  }
  const secondaryLabel = wrapSecondarySig.querySelector('span');
  if (secondaryLabel) {
    secondaryLabel.textContent =
      profile.secondarySignal === 'blink_hold'
        ? tr(uiLang, 'Confirm gesture (Hold eyes closed ~1s = Select)', 'Cử động xác nhận (Nhắm mắt giữ ~1s = Chọn)')
        : tr(uiLang, 'Confirm gesture (Hold 4s = Back)', 'Cử động xác nhận (Giữ 4s = Quay lại)');
  }
  if (profile.modeSwitchSignal !== 'none' && !dict[profile.modeSwitchSignal as keyof typeof dict]) {
    profile.modeSwitchSignal = 'none';
  }

  selPrimarySig.value = profile.primarySignal;
  selPrevSig.value = profile.prevSignal;
  selSecondarySig.value = profile.secondarySignal;
  selTertiarySig.value = profile.modeSwitchSignal;
  updateThresholdMarkers();
  updateGestureWarning();
  syncActivityStrip();
}

function updateThresholdMarkers(): void {
  threshPrimary.style.left = `${Math.min(98, Math.round(profile.primaryThreshold * 100))}%`;
  threshPrev.style.left = `${Math.min(98, Math.round(profile.prevThreshold * 100))}%`;
  threshSecondary.style.left = `${Math.min(98, Math.round(profile.secondaryThreshold * 100))}%`;
  threshTertiary.style.left = `${Math.min(98, Math.round(profile.modeSwitchThreshold * 100))}%`;
}

function openCameraPermissionTab(): void {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL && chrome.tabs?.create) {
    chrome.tabs.create({ url: chrome.runtime.getURL('permission.html') });
  }
}

async function startCamera(): Promise<void> {
  if (stream || cameraStarting) {
    stopCamera();
    return;
  }

  const myToken = ++cameraInitToken;
  cameraStarting = true;
  cameraBlocked = false;
  syncActivityStrip();

  if (typeof chrome !== 'undefined' && chrome.runtime?.id && navigator.permissions?.query) {
    try {
      const perm = await navigator.permissions.query({ name: 'camera' as PermissionName });
      if (myToken !== cameraInitToken) return;
      if (perm.state === 'granted') {
        cameraConsentGranted = true;
        void saveCameraConsentGranted(true);
      } else if (perm.state === 'denied') {
        cameraStarting = false;
        cameraBlocked = true;
        cameraConsentGranted = false;
        void saveCameraConsentGranted(false);
        visionStatus.textContent = tr(
          uiLang,
          'Camera permission is blocked — grant Camera access in the permission tab or Chrome settings.',
          'Quyền Camera đang bị chặn — hãy cấp quyền Camera trong tab cấp quyền hoặc cài đặt Chrome.'
        );
        syncActivityStrip();
        return;
      } else if (perm.state === 'prompt') {
        cameraStarting = false;
        syncActivityStrip();
        visionStatus.textContent = tr(
          uiLang,
          'Opened Camera permission tab — click Allow there.',
          'Đã mở tab cấp quyền Camera — hãy bấm Cho phép ở tab vừa mở.'
        );
        openCameraPermissionTab();
        return;
      }
    } catch {
      // Ignore unsupported permission query
    }
  }

  let acquiredStream: MediaStream | null = null;
  try {
    visionStatus.textContent = tr(
      uiLang,
      'Opening webcam and loading local vision model…',
      'Đang mở webcam và tải mô hình xử lý trên máy…'
    );
    acquiredStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      audio: false,
    });

    if (myToken !== cameraInitToken) {
      acquiredStream.getTracks().forEach((t) => t.stop());
      return;
    }

    cameraConsentGranted = true;
    cameraBlocked = false;
    void saveCameraConsentGranted(true);
    stream = acquiredStream;
    videoEl.srcObject = stream;
    await videoEl.play();

    if (myToken !== cameraInitToken) {
      stopCamera();
      return;
    }

    placeholderEl.classList.add('hidden');
    cameraStarting = false;
    syncActivityStrip();

    const initRes = await visionEngine.ensureModality(profile.modality);
    if (myToken !== cameraInitToken) {
      stopCamera();
      return;
    }

    if (!initRes.ok) {
      visionStatus.textContent = tr(
        uiLang,
        `Vision model error (${initRes.error}). You can use voice or keyboard controls.`,
        `Lỗi mô hình (${initRes.error}). Bạn có thể dùng giọng nói hoặc bàn phím.`
      );
    } else {
      visionStatus.textContent = getTrackingReadyStatus();
    }

    loopVision();
  } catch (err) {
    acquiredStream?.getTracks().forEach((t) => t.stop());
    if (myToken !== cameraInitToken) return;
    cameraStarting = false;
    const msg =
      err instanceof Error
        ? err.message
        : tr(uiLang, 'Unable to access camera', 'Không truy cập được camera');
    const isPermIssue =
      (err instanceof DOMException && err.name === 'NotAllowedError') ||
      /dismissed|denied|permission/i.test(msg);

    if (isPermIssue) {
      cameraBlocked = true;
      cameraConsentGranted = false;
      void saveCameraConsentGranted(false);
      syncActivityStrip();
      if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
        visionStatus.textContent = tr(
          uiLang,
          'Camera consent needed — opened permission tab. Click Allow and try again.',
          'Cần cấp quyền Camera — đã mở tab cấp quyền. Hãy bấm Cho phép rồi thử lại.'
        );
        openCameraPermissionTab();
      }
    } else {
      syncActivityStrip();
      visionStatus.textContent = tr(
        uiLang,
        `Could not open webcam (${msg}). You can still use voice or camera-free mode.`,
        `Không mở được webcam (${msg}). Bạn vẫn có thể dùng giọng nói hoặc chế độ không camera.`
      );
    }
    placeholderEl.classList.remove('hidden');
  }
}

function stopCamera(): void {
  cameraInitToken++;
  cameraStarting = false;
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  if (stream) {
    stream.getTracks().forEach((t) => t.stop());
    stream = null;
  }
  videoEl.srcObject = null;
  placeholderEl.classList.remove('hidden');
  calibSession.cancel();
  calibBanner.classList.add('hidden');
  primaryDetector.reset(true);
  prevDetector.reset(true);
  secondaryDetector.reset(true);
  tertiaryDetector.reset(true);
  visionEngine.resetSmoothers();
  wasTrackingDetected = false;
  hasSeenTrackingOnce = false;
  temporaryStatusUntil = 0;
  transientGestureLatch = null;
  visionStatus.textContent = tr(uiLang, 'Camera is off', 'Camera đã tắt');
  pushGestureFeedbackSnapshot(
    {
      phase: 'inactive',
      controlMode: profile?.controlMode ?? 'two_motion',
      progress: 0,
      signalRatio: 0,
      label: tr(uiLang, 'Inactive', 'Chưa bật'),
      timestamp: performance.now(),
    },
    true
  );
  syncActivityStrip();
}

function triggerCalibrationHandsFree(): void {
  if (!stream || profile.modality === 'manual') {
    visionStatus.textContent = tr(
      uiLang,
      'Enable the Camera before calibrating.',
      'Cần bật Camera trước khi hiệu chỉnh.'
    );
    return;
  }
  if (currentView !== 'setup') {
    explicitCameraPreviewVisible = true;
    updateCameraPreviewVisibility();
  }
  calibBanner.classList.remove('hidden');
  calibSession.start();
}

function loopVision(): void {
  const now = performance.now();
  const metrics = visionEngine.processFrame(videoEl, canvasEl, profile, now, uiLang);

  lblPrimary.textContent =
    profile.controlMode === 'single_switch'
      ? `${tr(uiLang, 'Select', 'Chọn')} (${metrics.primaryName})`
      : `${tr(uiLang, 'Down', 'Xuống')} (${metrics.primaryName})`;
  lblPrev.textContent = `${tr(uiLang, 'Up', 'Lên')} (${metrics.prevName})`;
  lblSecondary.textContent = `${tr(uiLang, 'Select', 'Chọn')} (${metrics.secondaryName})`;
  lblTertiary.textContent = `${tr(uiLang, 'Switch mode', 'Đổi chế độ')} (${metrics.tertiaryName})`;

  valPrimary.textContent = metrics.primaryValue.toFixed(2);
  valPrev.textContent = metrics.prevValue.toFixed(2);
  valSecondary.textContent = metrics.secondaryValue.toFixed(2);
  valTertiary.textContent = metrics.tertiaryValue.toFixed(2);

  barPrimary.style.width = `${Math.min(100, Math.round(metrics.primaryValue * 100))}%`;
  barPrev.style.width = `${Math.min(100, Math.round(metrics.prevValue * 100))}%`;
  barSecondary.style.width = `${Math.min(100, Math.round(metrics.secondaryValue * 100))}%`;
  barTertiary.style.width = `${Math.min(100, Math.round(metrics.tertiaryValue * 100))}%`;

  if (calibSession.isRunning()) {
    const res = calibSession.step(
      metrics.primaryValue,
      metrics.secondaryValue,
      profile,
      now,
      metrics.tertiaryValue,
      metrics.detected,
      metrics.prevValue,
      uiLang
    );
    calibText.textContent =
      res.status.phase === 'failed'
        ? res.status.errorReason || tr(uiLang, 'Calibration failed.', 'Hiệu chỉnh thất bại.')
        : `${res.status.instruction} (${res.status.secondsLeft}s)`;
    calibFill.style.width = `${Math.round(res.status.progress * 100)}%`;

    pushGestureFeedbackSnapshot({
      phase: metrics.detected ? 'arming' : 'tracking_lost',
      controlMode: profile.controlMode,
      progress: res.status.progress,
      signalRatio: metrics.primaryValue / Math.max(0.05, profile.primaryThreshold),
      label: tr(uiLang, 'Calibrating', 'Đang hiệu chỉnh'),
      actionLabel: tr(uiLang, 'Calibrating', 'Hiệu chỉnh'),
      detail: calibText.textContent,
      timestamp: now,
    });

    if (res.status.phase === 'failed') {
      calibBanner.classList.add('hidden');
      visionStatus.textContent =
        res.status.errorReason ||
        tr(uiLang, 'Calibration failed — keeping previous thresholds.', 'Hiệu chỉnh thất bại — giữ nguyên cấu hình cũ.');
      primaryDetector.reset();
      prevDetector.reset();
      secondaryDetector.reset();
      tertiaryDetector.reset();
    } else if (res.updatedProfile) {
      profile = res.updatedProfile;
      saveCalibration(profile);
      updateThresholdMarkers();
      calibBanner.classList.add('hidden');
      visionStatus.textContent = tr(
        uiLang,
        profile.controlMode === 'two_motion'
          ? `Calibration complete. Thresholds NEXT / PREV / SELECT: ${profile.primaryThreshold.toFixed(2)} / ${profile.prevThreshold.toFixed(2)} / ${profile.secondaryThreshold.toFixed(2)}`
          : `Calibration complete. SELECT threshold: ${profile.primaryThreshold.toFixed(2)}`,
        profile.controlMode === 'two_motion'
          ? `Hiệu chỉnh xong. Ngưỡng XUỐNG / LÊN / CHỌN: ${profile.primaryThreshold.toFixed(2)} / ${profile.prevThreshold.toFixed(2)} / ${profile.secondaryThreshold.toFixed(2)}`
          : `Hiệu chỉnh xong. Ngưỡng CHỌN: ${profile.primaryThreshold.toFixed(2)}`
      );
      temporaryStatusUntil = now + 3500;
      primaryDetector.reset();
      prevDetector.reset();
      secondaryDetector.reset();
      tertiaryDetector.reset();
      syncActivityStrip();
    }
  } else if (metrics.detected && profile.modality !== 'manual') {
    const firstDetectedNow = !wasTrackingDetected;
    hasSeenTrackingOnce = true;
    if (firstDetectedNow || (temporaryStatusUntil > 0 && now >= temporaryStatusUntil)) {
      temporaryStatusUntil = 0;
      visionStatus.textContent = getTrackingReadyStatus();
    }
    wasTrackingDetected = true;
    if (firstDetectedNow) {
      syncActivityStrip();
    }

    const conflicts = evaluateGestureConflicts(profile, uiLang);
    const vStatus = voiceController?.getStatus();
    const voiceConflict = evaluateVoiceGestureConflict({
      voiceState: vStatus?.state ?? 'stopped',
      voiceMode: vStatus?.mode ?? 'intent',
      speechActive: Boolean(vStatus?.speechActive),
      uiLang,
      profile,
    });
    const isMouthSignal = (sig: string) => sig === 'mouth_open' || sig === 'smile';
    const noEvent: TriggerEvent = { fired: false, heldLong: false, progress: 0 };

    const activeChannels: Array<{
      channel: GestureChannel;
      signalLabel: string;
      telemetry: DetectorTelemetry;
    }> = [];
    const cancelledChannels: Array<{ channel: GestureChannel; actionLabel: string }> = [];

    let pEv: TriggerEvent = noEvent;
    if (!(voiceConflict.suppressMouthGestures && isMouthSignal(profile.primarySignal))) {
      pEv = primaryDetector.update(
        metrics.primaryValue,
        profile.primaryThreshold,
        profile.sustainMs,
        profile.cooldownMs,
        profile.holdActionMs,
        primaryLockedUntil,
        now
      );
      const pTel = primaryDetector.getTelemetry();
      activeChannels.push({ channel: 'primary', signalLabel: metrics.primaryName, telemetry: pTel });
      if (pTel.phase === 'cancelled') {
        cancelledChannels.push({ channel: 'primary', actionLabel: getChannelActionLabel('primary', 'short') });
      }
    } else {
      primaryDetector.reset(true);
    }

    let prevEv: TriggerEvent = noEvent;
    if (
      profile.controlMode === 'two_motion' &&
      profile.prevSignal !== 'none' &&
      !conflicts.prevConflictsWithNav &&
      !(voiceConflict.suppressMouthGestures && isMouthSignal(profile.prevSignal))
    ) {
      prevEv = prevDetector.update(
        metrics.prevValue,
        profile.prevThreshold,
        profile.sustainMs,
        profile.cooldownMs,
        profile.holdActionMs,
        prevLockedUntil,
        now
      );
      const prevTel = prevDetector.getTelemetry();
      activeChannels.push({ channel: 'prev', signalLabel: metrics.prevName, telemetry: prevTel });
      if (prevTel.phase === 'cancelled') {
        cancelledChannels.push({ channel: 'prev', actionLabel: getChannelActionLabel('prev', 'short') });
      }
    } else {
      prevDetector.reset(true);
    }

    let sEv: TriggerEvent = noEvent;
    if (
      profile.controlMode === 'two_motion' &&
      !conflicts.secondaryConflictsWithPrimary &&
      !(voiceConflict.suppressMouthGestures && isMouthSignal(profile.secondarySignal))
    ) {
      const secondaryTiming = getSecondaryGestureTiming(
        profile.secondarySignal,
        profile.sustainMs,
        profile.holdActionMs
      );
      sEv = secondaryDetector.update(
        metrics.secondaryValue,
        profile.secondaryThreshold,
        secondaryTiming.sustainMs,
        profile.cooldownMs,
        secondaryTiming.holdMs,
        secondaryLockedUntil,
        now
      );
      const sTel = secondaryDetector.getTelemetry();
      activeChannels.push({ channel: 'secondary', signalLabel: metrics.secondaryName, telemetry: sTel });
      if (sTel.phase === 'cancelled') {
        cancelledChannels.push({
          channel: 'secondary',
          actionLabel: getChannelActionLabel('secondary', 'short'),
        });
      }
    } else {
      secondaryDetector.reset(true);
    }

    let tEv: TriggerEvent = noEvent;
    if (
      profile.modeSwitchConfigured !== false &&
      profile.modeSwitchSignal !== 'none' &&
      !conflicts.tertiaryConflictsWithNav &&
      !(voiceConflict.suppressMouthGestures && isMouthSignal(profile.modeSwitchSignal))
    ) {
      tEv = tertiaryDetector.update(
        metrics.tertiaryValue,
        profile.modeSwitchThreshold,
        profile.sustainMs + 100,
        900,
        profile.holdActionMs,
        Math.max(primaryLockedUntil, prevLockedUntil, secondaryLockedUntil),
        now
      );
      const tTel = tertiaryDetector.getTelemetry();
      activeChannels.push({ channel: 'tertiary', signalLabel: metrics.tertiaryName, telemetry: tTel });
      if (tTel.phase === 'cancelled') {
        cancelledChannels.push({ channel: 'tertiary', actionLabel: getChannelActionLabel('tertiary', 'long') });
      }
    } else {
      tertiaryDetector.reset(true);
    }

    const winner = arbitrateFrameWinner({
      pEv,
      prevEv,
      sEv,
      tEv,
      primaryRatio: metrics.primaryValue / Math.max(0.05, profile.primaryThreshold),
      prevRatio: metrics.prevValue / Math.max(0.05, profile.prevThreshold),
      secondaryRatio: metrics.secondaryValue / Math.max(0.05, profile.secondaryThreshold),
      tertiaryRatio: metrics.tertiaryValue / Math.max(0.05, profile.modeSwitchThreshold),
    });

    if (winner.channel === 'primary') {
      prevLockedUntil = now + 450;
      secondaryLockedUntil = now + 450;
      prevDetector.reset(true);
      secondaryDetector.reset(true);
      tertiaryDetector.reset(true);
      if (winner.kind === 'short') {
        temporaryStatusUntil = 0;
        visionStatus.textContent = getTrackingReadyStatus();
        const cmd: MotionCommand = profile.controlMode === 'single_switch' ? 'SELECT' : 'NEXT';
        transientGestureLatch = {
          phase: 'triggered',
          channel: 'primary',
          command: cmd,
          actionLabel: getChannelActionLabel('primary', 'short'),
          detail: tr(uiLang, 'Triggered', 'Đã kích hoạt'),
          expiresAt: now + 700,
        };
        emitCommand(cmd);
      } else {
        if (overlaySleeping) {
          transientGestureLatch = {
            phase: 'triggered',
            channel: 'primary',
            command: 'TOGGLE_SLEEP',
            actionLabel: tr(uiLang, 'Wake', 'Đánh thức'),
            detail: tr(uiLang, 'Waking Nudge', 'Đang đánh thức Nudge'),
            expiresAt: now + 700,
          };
          emitCommand('TOGGLE_SLEEP');
        } else {
          visionStatus.textContent = tr(
            uiLang,
            'Primary gesture hold detected — mode was not changed automatically.',
            'Giữ cử động chính đã được nhận — chế độ không tự thay đổi.'
          );
          temporaryStatusUntil = now + 2600;
        }
      }
    } else if (winner.channel === 'prev') {
      primaryLockedUntil = now + 450;
      secondaryLockedUntil = now + 450;
      primaryDetector.reset(true);
      secondaryDetector.reset(true);
      tertiaryDetector.reset(true);
      if (winner.kind === 'short') {
        temporaryStatusUntil = 0;
        visionStatus.textContent = getTrackingReadyStatus();
        transientGestureLatch = {
          phase: 'triggered',
          channel: 'prev',
          command: 'PREV',
          actionLabel: getChannelActionLabel('prev', 'short'),
          detail: tr(uiLang, 'Triggered', 'Đã kích hoạt'),
          expiresAt: now + 700,
        };
        emitCommand('PREV');
      } else if (overlaySleeping) {
        transientGestureLatch = {
          phase: 'triggered',
          channel: 'prev',
          command: 'TOGGLE_SLEEP',
          actionLabel: tr(uiLang, 'Wake', 'Đánh thức'),
          detail: tr(uiLang, 'Waking Nudge', 'Đang đánh thức Nudge'),
          expiresAt: now + 700,
        };
        emitCommand('TOGGLE_SLEEP');
      }
    } else if (winner.channel === 'secondary') {
      primaryLockedUntil = now + 380;
      prevLockedUntil = now + 380;
      primaryDetector.reset(true);
      prevDetector.reset(true);
      tertiaryDetector.reset(true);
      temporaryStatusUntil = 0;
      visionStatus.textContent = getTrackingReadyStatus();
      const cmd: MotionCommand = winner.kind === 'short' ? 'SELECT' : 'BACK';
      transientGestureLatch = {
        phase: 'triggered',
        channel: 'secondary',
        command: cmd,
        actionLabel: getChannelActionLabel('secondary', winner.kind),
        detail: tr(uiLang, 'Triggered', 'Đã kích hoạt'),
        expiresAt: now + 700,
      };
      emitCommand(cmd);
    } else if (winner.channel === 'tertiary') {
      primaryLockedUntil = now + 380;
      prevLockedUntil = now + 380;
      secondaryLockedUntil = now + 450;
      primaryDetector.reset(true);
      prevDetector.reset(true);
      secondaryDetector.reset(true);
      if (winner.kind === 'long') {
        transientGestureLatch = {
          phase: 'triggered',
          channel: 'tertiary',
          command: overlaySleeping ? 'TOGGLE_SLEEP' : undefined,
          actionLabel: getChannelActionLabel('tertiary', 'long'),
          detail: tr(uiLang, 'Triggered', 'Đã kích hoạt'),
          expiresAt: now + 700,
        };
        if (overlaySleeping) {
          emitCommand('TOGGLE_SLEEP');
        } else {
          switchControlModeHandsFree();
        }
      }
    } else if (cancelledChannels.length > 0) {
      const cancelled = cancelledChannels[0];
      transientGestureLatch = {
        phase: 'cancelled',
        channel: cancelled.channel,
        actionLabel: cancelled.actionLabel,
        detail: tr(uiLang, 'Cancelled (released early)', 'Đã hủy (thả sớm)'),
        expiresAt: now + 650,
      };
    }

    pushGestureFeedbackSnapshot(buildGestureFeedbackSnapshot(now, activeChannels));
  } else {
    if (wasTrackingDetected) {
      visionStatus.textContent = tr(
        uiLang,
        'Tracking lost temporarily — return to a neutral resting pose.',
        'Mất nhận diện tạm thời — hãy trở về tư thế nghỉ.'
      );
      wasTrackingDetected = false;
      temporaryStatusUntil = 0;
      syncActivityStrip();
    }
    primaryDetector.reset(true);
    prevDetector.reset(true);
    secondaryDetector.reset(true);
    tertiaryDetector.reset(true);
    transientGestureLatch = null;
    pushGestureFeedbackSnapshot({
      phase: 'tracking_lost',
      controlMode: profile.controlMode,
      progress: 0,
      signalRatio: 0,
      label: tr(uiLang, 'Tracking lost', 'Mất nhận diện'),
      actionLabel: tr(uiLang, 'Tracking lost', 'Mất nhận diện'),
      detail: tr(
        uiLang,
        'Center face or hand to resume gestures',
        'Đưa khuôn mặt hoặc bàn tay vào khung hình'
      ),
      timestamp: now,
    });
  }

  rafId = requestAnimationFrame(loopVision);
}

function updateLlmPolicyNote(): void {
  const llmDiag = secureBackendPreview.getDiagnosticState();
  llmPolicyNote.textContent = llmConsentCache.backendSemanticEnabled
    ? tr(
        uiLang,
        `LLM Backend Proxy: Authorized (${llmConsentCache.backendProxyUrl}, ${llmDiag.privacyMode}, no client-side API key)`,
        `LLM Backend Proxy: Đã cấp quyền (${llmConsentCache.backendProxyUrl}, ${llmDiag.privacyMode}, không lưu API key ở client)`
      )
    : tr(
        uiLang,
        `LLM Backend Proxy: Live calls off (${llmDiag.privacyMode}, up to ${llmDiag.dailyCap} requests/day, local + Mock fallback)`,
        `LLM Backend Proxy: Tắt live calls (${llmDiag.privacyMode}, tối đa ${llmDiag.dailyCap} lượt/ngày, dùng cục bộ + Mock dự phòng)`
      );
}

function applySidepanelLanguage(nextLang: UiLanguage): void {
  uiLang = normalizeUiLanguage(nextLang);
  document.documentElement.lang = uiLang;
  setupUiLang.value = uiLang;
  selUiLang.value = uiLang;

  const strings = SIDEPANEL_STRINGS[uiLang];
  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n as keyof SidepanelStaticStrings | undefined;
    if (key && key in strings) {
      el.textContent = strings[key];
    }
  });
  document.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]').forEach((el) => {
    const key = el.dataset.i18nPlaceholder as keyof SidepanelStaticStrings | undefined;
    if (key && key in strings) {
      el.placeholder = strings[key];
    }
  });
  document.querySelectorAll<HTMLElement>('[data-i18n-aria]').forEach((el) => {
    const key = el.dataset.i18nAria as keyof SidepanelStaticStrings | undefined;
    if (key && key in strings) {
      el.setAttribute('aria-label', strings[key]);
    }
  });

  setupStepLabel.textContent = tr(
    uiLang,
    `Step ${currentSetupStep} / 3`,
    `Bước ${currentSetupStep} / 3`
  );
  if (profile) {
    populateSignalSelectors();
  }
  updateCameraPreviewVisibility();
  updateOverlayToggleButton();
  updateVoiceUi();
  updateLlmPolicyNote();
  renderAiStatusBanner(lastTabStatusSnapshot);
  if (!activeTabTarget.hasActiveGoal) {
    intentBadge.textContent = tr(uiLang, 'Ready', 'Sẵn sàng');
    intentStatus.textContent = tr(
      uiLang,
      'Speak a goal, browse this page, or type what you want to do.',
      'Nói mục tiêu, duyệt trang này, hoặc nhập điều bạn muốn làm.'
    );
  }
}

async function applyModalityChange(nextModality: InputModality): Promise<void> {
  profile.modality = nextModality;
  selModality.value = nextModality;
  resetDetectorsForChange('all');
  populateSignalSelectors();
  await saveCalibration(profile);
  if (stream) {
    const res = await visionEngine.ensureModality(profile.modality);
    if (!res.ok) {
      visionStatus.textContent = tr(
        uiLang,
        `Model switch error: ${res.error}`,
        `Lỗi đổi mô hình: ${res.error}`
      );
    }
  }
}

async function completeOnboarding(skipped: boolean): Promise<void> {
  onboardingState = {
    completed: !skipped,
    skipped,
    completedAt: Date.now(),
  };
  await saveOnboardingState(onboardingState);
  explicitCameraPreviewVisible = false;
  setView('home');
  syncActivityStrip();
}

async function init(): Promise<void> {
  uiLang = await loadUiLanguage();
  voiceSettings = await loadVoiceSettings();
  cameraConsentGranted = await loadCameraConsentGranted();

  voiceController = new WebSpeechVoiceController({
    onStatusChange: (status) => {
      updateVoiceUi(status);
      void sendToActiveTab({ type: 'VOICE_STATUS', voiceStatus: status }, false);
    },
    onFinalTranscript: async (envelope) => {
      const res = await sendToActiveTab(
        {
          type: 'VOICE_TRANSCRIPT',
          voiceEnvelope: envelope,
          useMockAiFallback: chkMockAi.checked,
        },
        false
      );
      if (res?.status) {
        if (res.status.enabled && !globalCompanionEnabled) {
          globalCompanionEnabled = true;
          await saveCompanionEnabled(true);
        }
        applyTabStatusSnapshot(res.status);
        updateOverlayToggleButton();
      }
    },
    resolveTargetContext: () => ({
      tabId: activeTabTarget.tabId ?? undefined,
      tabScopeId: activeTabTarget.tabScopeId ?? undefined,
      url: activeTabTarget.url || undefined,
      dictationTargetNudgeId: activeTabTarget.dictationTargetNudgeId,
      dictationTargetSnapshotId: activeTabTarget.dictationTargetSnapshotId,
    }),
  });
  voiceController.setMode(voiceSettings.mode);
  voiceController.setLanguage(voiceSettings.language);
  voiceController.setPermissionGranted(voiceSettings.micPermissionGranted);

  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((msg: ExtensionMessage, sender) => {
      if (msg?.type === 'CAMERA_GRANTED') {
        cameraConsentGranted = true;
        cameraBlocked = false;
        void saveCameraConsentGranted(true);
        if (!stream) {
          startCamera();
        } else {
          syncActivityStrip();
        }
      } else if (msg?.type === 'MIC_GRANTED') {
        void (async () => {
          const latest = await loadVoiceSettings();
          voiceSettings = { ...latest, micPermissionGranted: true };
          voiceController.setMode(voiceSettings.mode);
          voiceController.setLanguage(voiceSettings.language);
          voiceController.setPermissionGranted(true);
          await saveVoiceSettings(voiceSettings);
          await toggleVoiceListening(true, voiceSettings.mode);
        })();
      } else if (msg?.type === 'REQUEST_MODE_CHANGE') {
        switchControlModeHandsFree(msg.controlMode);
      } else if (msg?.type === 'REQUEST_CALIBRATION') {
        setSetupStep(2);
        setView('setup');
        triggerCalibrationHandsFree();
      } else if (msg?.type === 'REQUEST_OPEN_SETTINGS') {
        setView('settings');
      } else if (msg?.type === 'REQUEST_VOICE_TOGGLE') {
        void toggleVoiceListening(msg.enabled, msg.voiceMode);
      } else if (msg?.type === 'REQUEST_VOICE_MODE' && msg.voiceMode) {
        void setVoiceModeExplicit(msg.voiceMode);
      } else if (msg?.type === 'COMPANION_STATUS_CHANGED' && msg.status) {
        const senderTabId = (sender as { tab?: { id?: number } } | undefined)?.tab?.id;
        if (
          senderTabId === undefined ||
          activeTabTarget.tabId === null ||
          senderTabId === activeTabTarget.tabId
        ) {
          tabRetryGeneration++;
          tabRetryInFlight = false;
          tabRestrictionMessage = null;
          tabSyncFailureMessage = null;
          applyTabStatusSnapshot(msg.status);
          updateOverlayToggleButton();
          updateVoiceUi();
        }
      }
    });
  }

  const storageEvents =
    typeof chrome !== 'undefined'
      ? (chrome.storage as unknown as {
          onChanged?: {
            addListener(
              listener: (
                changes: Record<string, { oldValue?: unknown; newValue?: unknown }>,
                areaName: string
              ) => void
            ): void;
          };
        })
      : null;
  storageEvents?.onChanged?.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if ('nudge_companion_enabled_v1' in changes) {
      const nextEnabled = Boolean(changes.nudge_companion_enabled_v1?.newValue);
      const wasEnabled = Boolean(changes.nudge_companion_enabled_v1?.oldValue);
      globalCompanionEnabled = nextEnabled;
      if (wasEnabled && !nextEnabled) {
        stopVoiceSafe(tr(uiLang, 'Nudge shut down everywhere', 'Đã tắt toàn bộ Nudge'));
        if (stream || cameraStarting) stopCamera();
      }
      void syncActiveTabStatus();
    }
    if ('nudge_camera_consent_v1' in changes) {
      cameraConsentGranted = Boolean(changes.nudge_camera_consent_v1?.newValue);
      if (cameraConsentGranted) cameraBlocked = false;
      syncActivityStrip();
    }
    if ('nudge_ui_language_v1' in changes) {
      applySidepanelLanguage(
        normalizeUiLanguage(changes.nudge_ui_language_v1?.newValue as string | undefined)
      );
    }
  });

  const tabEvents =
    typeof chrome !== 'undefined'
      ? (chrome.tabs as unknown as {
          onActivated?: { addListener(listener: () => void): void };
          onUpdated?: {
            addListener(listener: (tabId: number, changeInfo: { status?: string; url?: string }) => void): void;
          };
        })
      : null;
  tabEvents?.onActivated?.addListener(() => {
    tabRetryGeneration++;
    tabRetryInFlight = false;
    overlayHiddenLocally = false;
    tabRestrictionMessage = null;
    tabSyncFailureMessage = null;
    stopVoiceSafe(
      tr(
        uiLang,
        'Switched tab — paused Mic to avoid targeting the wrong page',
        'Đã chuyển tab — tạm dừng Micro để tránh nhầm trang'
      )
    );
    void syncActiveTabStatus();
  });
  tabEvents?.onUpdated?.addListener((_tabId: number, changeInfo: { status?: string; url?: string }) => {
    if (changeInfo.url) {
      tabRetryGeneration++;
      tabRetryInFlight = false;
      overlayHiddenLocally = false;
      tabRestrictionMessage = null;
      tabSyncFailureMessage = null;
      stopVoiceSafe(
        tr(
          uiLang,
          'Page URL changed — paused Mic to re-verify context',
          'Trang đã đổi URL — tạm dừng Micro để xác thực lại'
        )
      );
    }
    if (changeInfo.status === 'complete') {
      void syncActiveTabStatus();
    }
  });

  window.addEventListener('pagehide', () => {
    stopVoiceSafe();
  });

  profile = await loadCalibration();
  onboardingState = await loadOnboardingState();
  llmConsentCache = await loadLlmConsentSettings();

  selModality.value = profile.modality;
  selControlMode.value = profile.controlMode;
  rngSustain.value = String(profile.sustainMs ?? 200);
  lblSustain.textContent = `${profile.sustainMs ?? 200}ms`;
  applySidepanelLanguage(uiLang);
  await syncActiveTabStatus();

  const autoFill = await loadAutoFillProfile();
  profName.value = autoFill.fullName;
  profPhone.value = autoFill.phone;
  profAddress.value = autoFill.address;
  setupProfName.value = autoFill.fullName;
  setupProfPhone.value = autoFill.phone;

  // Navigation tabs (with keyboard arrow support)
  navTabs.forEach((tab, idx) => {
    tab.onclick = () => {
      const view = (tab.dataset.view as SidepanelView) || 'home';
      if (view === 'setup') setSetupStep(1);
      setView(view);
    };
    tab.onkeydown = (ev) => {
      if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
        ev.preventDefault();
        const nextIdx =
          ev.key === 'ArrowRight'
            ? (idx + 1) % navTabs.length
            : (idx - 1 + navTabs.length) % navTabs.length;
        const targetTab = navTabs[nextIdx];
        targetTab.focus();
        targetTab.click();
      }
    };
  });

  const requestedView = await consumeRequestedSidepanelView();
  if (requestedView === 'settings') {
    setView('settings');
  } else if (requestedView === 'setup') {
    setSetupStep(2);
    setView('setup');
  } else if (!onboardingState.completed && !onboardingState.skipped) {
    setSetupStep(1);
    setView('setup');
  } else {
    setView('home');
  }

  const toggleCameraPreview = () => {
    explicitCameraPreviewVisible = !explicitCameraPreviewVisible;
    updateCameraPreviewVisibility();
  };
  btnToggleCamPreviewHome.onclick = toggleCameraPreview;
  btnToggleCamPreviewSettings.onclick = toggleCameraPreview;

  btnGoSetupFromHome.onclick = () => {
    setSetupStep(1);
    setView('setup');
  };
  btnRestartSetup.onclick = () => {
    setSetupStep(1);
    setView('setup');
  };

  // Setup wizard controls
  setupModalityBtns.forEach((btn) => {
    btn.onclick = async () => {
      const mod = (btn.dataset.setupModality as InputModality) || 'face';
      await applyModalityChange(mod);
    };
  });

  setupControlMode.onchange = async () => {
    resetDetectorsForChange('none');
    await switchControlModeHandsFree(setupControlMode.value as ControlMode);
  };

  const handleUiLanguageChange = async (rawValue: string) => {
    const nextUiLang = normalizeUiLanguage(rawValue);
    await saveUiLanguage(nextUiLang);
    applySidepanelLanguage(nextUiLang);
    if (!stream) {
      visionStatus.textContent = SIDEPANEL_STRINGS[nextUiLang].visionStatusReady;
    }
    await syncActiveTabStatus();
  };
  setupUiLang.onchange = () => void handleUiLanguageChange(setupUiLang.value);
  selUiLang.onchange = () => void handleUiLanguageChange(selUiLang.value);

  setupVoiceLang.onchange = async () => {
    const nextLang = setupVoiceLang.value as VoiceLanguage;
    voiceSettings = { ...voiceSettings, language: nextLang };
    voiceController.setLanguage(nextLang);
    await saveVoiceSettings(voiceSettings);
    updateVoiceUi();
    await sendToActiveTab({ type: 'VOICE_STATUS', voiceStatus: voiceController.getStatus() }, false);
  };

  btnSetupSkip1.onclick = () => void completeOnboarding(true);
  btnSetupNext1.onclick = () => setSetupStep(2);
  btnSetupBack2.onclick = () => setSetupStep(1);
  btnSetupNext2.onclick = () => setSetupStep(3);
  btnSetupBack3.onclick = () => setSetupStep(2);
  btnSetupTestMic.onclick = () => void toggleVoiceListening();
  btnSetupSafeDefaults.onclick = async () => {
    resetDetectorsForChange('all');
    profile.thresholdFloorMigrated = true;
    await saveCalibration(profile);
    visionStatus.textContent = tr(
      uiLang,
      'Safe default thresholds applied. You may continue.',
      'Đã chọn ngưỡng an toàn mặc định. Bạn có thể tiếp tục.'
    );
  };
  btnSetupFinish.onclick = async () => {
    const existing = await loadAutoFillProfile();
    const fullName = setupProfName.value.trim();
    const phone = setupProfPhone.value.trim();
    profName.value = fullName;
    profPhone.value = phone;
    await saveAutoFillProfile({
      fullName,
      phone,
      email: existing.email.trim(),
      address: profAddress.value.trim(),
    });
    await completeOnboarding(false);
  };

  btnToggleOverlay.onclick = async () => {
    if (globalCompanionEnabled) {
      await performFullShutdown();
      return;
    }

    globalCompanionEnabled = true;
    overlayHiddenLocally = false;
    tabRestrictionMessage = null;
    tabSyncFailureMessage = null;
    await saveCompanionEnabled(true);

    let syncRes: SidePanelSyncResponse | undefined;
    if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.runtime?.sendMessage) {
      try {
        syncRes = (await chrome.runtime.sendMessage({
          type: 'SYNC_GLOBAL_COMPANION',
          enabled: true,
          tabId: activeTabTarget.tabId ?? undefined,
        })) as SidePanelSyncResponse | undefined;
      } catch {
        syncRes = undefined;
      }
    }

    const resolved = await recoverSidePanelEnableSync(syncRes, uiLang, () =>
      sendToActiveTab({ type: 'TOGGLE_COMPANION', enabled: true, scope: 'global' }, true)
    );
    tabRestrictionMessage = resolved.restrictionMessage;
    tabSyncFailureMessage = resolved.syncErrorMessage;
    applyTabStatusSnapshot(resolved.status);

    if (!resolved.status && resolved.syncErrorMessage && !resolved.restrictionMessage) {
      overlayActive = false;
      overlaySleeping = false;
      intentStatus.textContent = resolved.syncErrorMessage || directRecoveryFailureMessage(uiLang);
    }

    if (overlayActive) {
      await sendToActiveTab(
        {
          type: 'SET_SCAN_MODE',
          controlMode: profile.controlMode,
          scanIntervalMs: profile.scanIntervalMs,
        },
        false
      );
      if (stream && profile.modality !== 'manual') {
        void sendToActiveTab({ type: 'GESTURE_FEEDBACK', gestureFeedback: currentGestureFeedback }, false);
      }
    }
    updateOverlayToggleButton();
    updateVoiceUi();
  };

  btnPauseWake.onclick = async () => {
    const nextSleeping = !overlaySleeping;
    if (nextSleeping) {
      stopVoiceSafe(tr(uiLang, 'Paused Mic while Nudge is sleeping', 'Tạm dừng Micro khi Nudge đang nghỉ'));
    }
    const res = await sendToActiveTab({ type: 'SET_SLEEP', sleeping: nextSleeping }, false);
    if (res?.status) {
      applyTabStatusSnapshot(res.status);
    } else if (typeof res?.sleeping === 'boolean') {
      overlaySleeping = res.sleeping;
    } else {
      overlaySleeping = nextSleeping;
    }
    syncActivityStrip();
  };

  btnShutdownAll.onclick = () => {
    void performFullShutdown();
  };

  btnTabLocalAction.onclick = async () => {
    if (tabRestrictionMessage || !globalCompanionEnabled) return;
    if (tabSyncFailureMessage) {
      await retryActiveTabConnection();
      return;
    }
    const showLocally = overlayHiddenLocally;
    if (!showLocally) {
      stopVoiceSafe(tr(uiLang, 'Hidden Nudge on this page', 'Đã tạm ẩn Nudge trên trang này'));
    }
    const res = await sendToActiveTab(
      { type: 'TOGGLE_COMPANION', enabled: showLocally, scope: 'local' },
      showLocally
    );
    if (res?.status) {
      tabSyncFailureMessage = null;
      applyTabStatusSnapshot(res.status);
    } else if (res?.restricted && res.errorMessage) {
      tabSyncFailureMessage = null;
      tabRestrictionMessage = res.errorMessage;
      applyTabStatusSnapshot(undefined);
    } else if (res?.temporaryFailure) {
      tabSyncFailureMessage = res.errorMessage || directRecoveryFailureMessage(uiLang);
      applyTabStatusSnapshot(undefined);
    } else if (res?.ok) {
      tabSyncFailureMessage = null;
      overlayActive = showLocally;
      overlayHiddenLocally = !showLocally;
    }
    updateOverlayToggleButton();
    updateVoiceUi();
  };

  btnApplyVoiceSuggestion.onclick = () => {
    void setVoiceModeExplicit(currentVoiceSuggestion.suggestedMode);
  };
  btnOpenVoiceSettings.onclick = () => {
    setView('settings');
    selVoiceMode.focus();
  };

  selVoiceMode.onchange = async () => {
    await setVoiceModeExplicit(selVoiceMode.value as VoiceMode);
  };

  selVoiceLang.onchange = async () => {
    const nextLang = selVoiceLang.value as VoiceLanguage;
    voiceSettings = { ...voiceSettings, language: nextLang };
    voiceController.setLanguage(nextLang);
    await saveVoiceSettings(voiceSettings);
    updateVoiceUi();
    await sendToActiveTab({ type: 'VOICE_STATUS', voiceStatus: voiceController.getStatus() }, false);
  };

  btnVoiceMic.onclick = () => {
    const st = voiceController?.getStatus();
    const isRunning = st?.state === 'listening' || st?.state === 'processing';
    void toggleVoiceListening(undefined, isRunning ? undefined : 'intent');
  };

  btnHomeBrowse.onclick = async () => {
    const res = await sendToActiveTab({ type: 'OPEN_OVERLAY_VIEW', overlayView: 'browse_groups' }, true);
    if (res?.status) {
      globalCompanionEnabled = true;
      await saveCompanionEnabled(true);
      applyTabStatusSnapshot(res.status);
      updateOverlayToggleButton();
      intentStatus.textContent = tr(
        uiLang,
        'Opened page categories on the active tab.',
        'Đã mở danh mục thao tác trên trang đang xem.'
      );
      return;
    }
    void applyIntentFromSidepanel(tr(uiLang, 'browse page', 'điều hướng trang'));
  };

  btnHomeWebSearch.onclick = async () => {
    const q = intentGoalInput.value.trim();
    if (q) {
      void applyIntentFromSidepanel(uiLang === 'vi' ? `tìm trên mạng ${q}` : `web search ${q}`);
      return;
    }
    const res = await sendToActiveTab({ type: 'OPEN_OVERLAY_VIEW', overlayView: 'web_search' }, true);
    if (res?.status) {
      globalCompanionEnabled = true;
      await saveCompanionEnabled(true);
      applyTabStatusSnapshot(res.status);
      updateOverlayToggleButton();
      intentStatus.textContent = tr(
        uiLang,
        'Opened hands-free web search keyboard on the page, or type keywords above.',
        'Đã mở bàn phím tìm web rảnh tay trên trang, hoặc nhập từ khóa ở trên.'
      );
    } else {
      intentGoalInput.focus();
      intentStatus.textContent = tr(
        uiLang,
        'Type keywords above and press Run, or open a webpage for hands-free web search.',
        'Nhập từ khóa ở trên rồi bấm Thực hiện, hoặc mở trang web để tìm web rảnh tay.'
      );
    }
  };

  btnHomeSettings.onclick = () => {
    setView('settings');
  };

  btnCamera.onclick = () => void startCamera();
  btnCameraHome.onclick = () => void startCamera();
  btnCalibrate.onclick = () => triggerCalibrationHandsFree();
  btnCalibrateSettings.onclick = () => triggerCalibrationHandsFree();
  btnResetThresh.onclick = async () => {
    resetDetectorsForChange('all');
    profile.thresholdFloorMigrated = true;
    await saveCalibration(profile);
    visionStatus.textContent = tr(
      uiLang,
      `Safe thresholds restored (${profile.primaryThreshold.toFixed(2)} / ${profile.prevThreshold.toFixed(2)} / ${profile.secondaryThreshold.toFixed(2)}).`,
      `Đã đặt lại ngưỡng an toàn (${profile.primaryThreshold.toFixed(2)} / ${profile.prevThreshold.toFixed(2)} / ${profile.secondaryThreshold.toFixed(2)}).`
    );
    temporaryStatusUntil = performance.now() + 2600;
    syncActivityStrip();
  };

  selModality.onchange = () => void applyModalityChange(selModality.value as InputModality);

  selControlMode.onchange = async () => {
    resetDetectorsForChange('none');
    await switchControlModeHandsFree(selControlMode.value as ControlMode);
  };

  selPrimarySig.onchange = async () => {
    profile.primarySignal = selPrimarySig.value as FaceSignalType | HandSignalType;
    const suggestedOpposite = getOppositeNavSignal(profile.primarySignal);
    if (profile.prevSignal !== 'none' && suggestedOpposite !== 'none') {
      profile.prevSignal = suggestedOpposite;
      selPrevSig.value = suggestedOpposite;
      resetDetectorsForChange('prev');
    }
    resetDetectorsForChange('primary');
    populateSignalSelectors();
    await saveCalibration(profile);
  };

  selPrevSig.onchange = async () => {
    profile.prevSignal = selPrevSig.value as FaceSignalType | HandSignalType | 'none';
    resetDetectorsForChange('prev');
    populateSignalSelectors();
    await saveCalibration(profile);
  };

  selSecondarySig.onchange = async () => {
    profile.secondarySignal = selSecondarySig.value as FaceSignalType | HandSignalType;
    resetDetectorsForChange('secondary');
    populateSignalSelectors();
    await saveCalibration(profile);
  };

  selTertiarySig.onchange = async () => {
    profile.modeSwitchSignal = selTertiarySig.value as FaceSignalType | HandSignalType | 'none';
    profile.modeSwitchConfigured = profile.modeSwitchSignal !== 'none';
    resetDetectorsForChange('tertiary');
    populateSignalSelectors();
    await saveCalibration(profile);
  };

  rngSustain.oninput = async () => {
    profile.sustainMs = Number(rngSustain.value);
    lblSustain.textContent = `${profile.sustainMs}ms`;
    await saveCalibration(profile);
  };

  simPrev.onclick = () => emitCommand('PREV');
  simNext.onclick = () => emitCommand('NEXT');
  simSelect.onclick = () => emitCommand('SELECT');
  simBack.onclick = () => emitCommand('BACK');

  btnOpenSandbox.onclick = () => {
    const url =
      typeof chrome !== 'undefined' && chrome.runtime?.getURL
        ? chrome.runtime.getURL('sandbox.html')
        : '/sandbox.html';
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      chrome.tabs.create({ url });
    } else {
      window.open(url, '_blank');
    }
  };

  btnSaveProfile.onclick = async () => {
    const existing = await loadAutoFillProfile();
    const fullName = profName.value.trim();
    const phone = profPhone.value.trim();
    setupProfName.value = fullName;
    setupProfPhone.value = phone;
    await saveAutoFillProfile({
      fullName,
      phone,
      email: existing.email.trim(),
      address: profAddress.value.trim(),
    });
    settingsSaveNote.textContent = tr(
      uiLang,
      'Auto-Fill profile saved.',
      'Đã lưu hồ sơ điền nhanh.'
    );
    settingsSaveNote.classList.remove('hidden');
  };

  btnApplyIntent.onclick = () => applyIntentFromSidepanel(intentGoalInput.value);

  const sendVoiceRepairAction = async (action: VoiceManualRepairAction) => {
    const preStatus = lastTabStatusSnapshot;
    const res = (await sendToActiveTab(
      { type: 'VOICE_REPAIR_ACTION', voiceRepairAction: action },
      false
    )) as { ok?: boolean; outcome?: { message?: string }; status?: ExtensionMessage['status'] } | undefined;
    if (res?.status) syncIntentUiFromStatus(res.status);
    if (res && res.ok === false && res.outcome?.message) {
      intentStatus.textContent = res.outcome.message;
    }
    if (action === 'correct') {
      const seed = preStatus?.lastTranscriptRaw || preStatus?.activeGoal || '';
      if (seed && !intentGoalInput.value.trim()) {
        intentGoalInput.value = seed;
      }
      if (preStatus?.voice?.mode === 'intent' || preStatus?.activeGoal) {
        intentGoalInput.focus();
        intentGoalInput.select();
      }
    }
  };
  btnVoiceConfirm.onclick = () => void sendVoiceRepairAction('confirm');
  btnVoiceCorrect.onclick = () => void sendVoiceRepairAction('correct');
  btnVoiceRepeat.onclick = () => void sendVoiceRepairAction('repeat');
  btnVoiceCancel.onclick = () => void sendVoiceRepairAction('cancel');

  updateLlmPolicyNote();

  intentGoalInput.onkeydown = (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      applyIntentFromSidepanel(intentGoalInput.value);
    }
  };
  btnClearIntent.onclick = async () => {
    intentGoalInput.value = '';
    lastSyncedActiveGoal = '';
    const res = await sendToActiveTab({ type: 'CLEAR_INTENT' }, false);
    syncIntentUiFromStatus(res?.status);
  };

  [selModality, selPrimarySig, selPrevSig, selSecondarySig, selTertiarySig].forEach((sel) => {
    sel.addEventListener('change', () => {
      updateVoiceConflictUi(voiceController.getStatus());
    });
  });

  syncActivityStrip();

  if (typeof __NUDGE_DEV__ !== 'undefined' && __NUDGE_DEV__ === true) {
    (window as unknown as { __nudgeSidepanel?: unknown }).__nudgeSidepanel = {
      getVoiceStatus: () => voiceController.getStatus(),
      getReadiness: () => buildSensorReadinessSnapshot(),
      getGestureFeedback: () => currentGestureFeedback,
      setVoiceMode: async (m: VoiceMode) => {
        await setVoiceModeExplicit(m);
      },
      setVoiceLang: async (l: VoiceLanguage) => {
        selVoiceLang.value = l;
        await selVoiceLang.onchange?.(new Event('change'));
      },
      getUiLang: () => uiLang,
      setUiLang: async (l: UiLanguage) => {
        selUiLang.value = l;
        await handleUiLanguageChange(l);
      },
      getView: () => currentView,
      setView: (v: SidepanelView) => setView(v),
      getOnboardingState: () => onboardingState,
      resetOnboarding: async () => {
        onboardingState = { completed: false, skipped: false };
        await saveOnboardingState(onboardingState);
        setSetupStep(1);
        setView('setup');
      },
    };
  }
}

init();
