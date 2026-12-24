import type { VoiceLanguage } from './voiceTypes';

import type { LlmResolutionStatus } from './intentTypes';

export type UiLanguage = 'en' | 'vi';

export const DEFAULT_UI_LANGUAGE: UiLanguage = 'en';

export function normalizeUiLanguage(value?: string | null): UiLanguage {
  if (typeof value === 'string' && value.trim().toLowerCase().startsWith('vi')) {
    return 'vi';
  }
  return 'en';
}

export function voiceLanguageToUiLanguage(language?: VoiceLanguage | string | null): UiLanguage {
  return normalizeUiLanguage(language);
}

export function uiLanguageToVoiceLanguage(language: UiLanguage): VoiceLanguage {
  return language === 'vi' ? 'vi-VN' : 'en-US';
}

export function t(lang: UiLanguage | undefined, en: string, vi: string): string {
  return lang === 'vi' ? vi : en;
}

export interface SidepanelStaticStrings {
  brandSub: string;
  navAriaLabel: string;
  tabHome: string;
  tabSetup: string;
  tabSettings: string;
  statusStripAria: string;
  labelSite: string;
  labelMic: string;
  labelCam: string;
  labelGesture: string;
  voiceConfirmAria: string;
  voiceHeardLabel: string;
  voiceUnderstoodLabel: string;
  btnVoiceConfirm: string;
  btnVoiceCorrect: string;
  btnVoiceRepeat: string;
  btnVoiceCancel: string;
  camPreviewHeading: string;
  camPlaceholder: string;
  calibBannerDefault: string;
  goalHeading: string;
  goalInputLabel: string;
  goalInputPlaceholder: string;
  btnApplyIntent: string;
  btnHomeBrowse: string;
  btnHomeWebSearch: string;
  btnHomeSettings: string;
  btnClearIntent: string;
  handsfreeHeading: string;
  btnPauseWakeDefault: string;
  btnShutdownAll: string;
  voiceSuggestionAria: string;
  voiceSuggestionLabel: string;
  btnApplyVoiceSuggestion: string;
  btnOpenVoiceSettings: string;
  btnGoSetupFromHome: string;
  devDrawerSummary: string;
  setupMetersSummary: string;
  setupHeading: string;
  setupStep1Title: string;
  setupStep1Desc: string;
  setupModalityAria: string;
  setupModFaceTitle: string;
  setupModFaceDesc: string;
  setupModHandTitle: string;
  setupModHandDesc: string;
  setupModManualTitle: string;
  setupModManualDesc: string;
  setupControlModeLabel: string;
  optTwoMotionSetup: string;
  optSingleSwitchSetup: string;
  setupVoiceLangLabel: string;
  setupUiLangLabel: string;
  btnSetupSkip1: string;
  btnSetupNext1: string;
  setupStep2Title: string;
  setupStep2Desc: string;
  setupCamPermLabel: string;
  setupMicPermLabel: string;
  btnCamera: string;
  btnCalibrate: string;
  btnSetupTestMic: string;
  btnSetupSafeDefaults: string;
  visionStatusReady: string;
  btnSetupBack2: string;
  btnSetupNext2: string;
  setupStep3Title: string;
  setupStep3Desc: string;
  labelFullName: string;
  setupNamePlaceholder: string;
  labelPhone: string;
  setupPhonePlaceholder: string;
  btnSetupBack3: string;
  btnSetupFinish: string;
  settingsGestureHeading: string;
  settingsModalityLabel: string;
  optModFace: string;
  optModHand: string;
  optModManual: string;
  settingsControlModeLabel: string;
  optTwoMotionSettings: string;
  optSingleSwitchSettings: string;
  settingsPrimarySigLabel: string;
  settingsPrevSigLabel: string;
  settingsSecondarySigLabel: string;
  settingsTertiarySigLabel: string;
  settingsSustainPrefix: string;
  btnCalibrateSettings: string;
  btnResetThresh: string;
  settingsVoiceHeading: string;
  settingsVoiceModeLabel: string;
  optVoiceIntent: string;
  optVoiceCommand: string;
  optVoiceDictation: string;
  settingsVoiceLangLabel: string;
  settingsUiLangLabel: string;
  settingsVoiceHelper: string;
  settingsAutofillHeading: string;
  labelAddress: string;
  profNamePlaceholder: string;
  profPhonePlaceholder: string;
  profAddressPlaceholder: string;
  btnSaveProfile: string;
  settingsGuideHeading: string;
  settingsGuideDesc: string;
  btnRestartSetup: string;
  devSimHeading: string;
  simPrev: string;
  simNext: string;
  simSelect: string;
  simBack: string;
  btnOpenSandbox: string;
  devAiHeading: string;
  chkMockAiLabel: string;
  devMetersHeading: string;
  lastCommandDefault: string;
}

export const SIDEPANEL_STRINGS: Record<UiLanguage, SidepanelStaticStrings> = {
  en: {
    brandSub: 'Navigate any website hands-free',
    navAriaLabel: 'Nudge main sections',
    tabHome: 'Home',
    tabSetup: 'Setup',
    tabSettings: 'Settings',
    statusStripAria: 'Activity and readiness status',
    labelSite: 'Page:',
    labelMic: 'Mic:',
    labelCam: 'Camera:',
    labelGesture: 'Gesture:',
    voiceConfirmAria: 'Voice command confirmation',
    voiceHeardLabel: 'Heard:',
    voiceUnderstoodLabel: 'Understood:',
    btnVoiceConfirm: 'Confirm',
    btnVoiceCorrect: 'Correct',
    btnVoiceRepeat: 'Repeat',
    btnVoiceCancel: 'Cancel',
    camPreviewHeading: 'Camera Preview',
    camPlaceholder: 'Camera is off. Video frames are processed strictly locally on your device.',
    calibBannerDefault: 'Calibrating...',
    goalHeading: 'Home actions',
    goalInputLabel: 'Or type a goal — Nudge detects page actions or web search automatically',
    goalInputPlaceholder: 'e.g., find headphones, fill my name, weather today',
    btnApplyIntent: 'Run',
    btnHomeBrowse: 'Browse this page',
    btnHomeWebSearch: 'Search the web',
    btnHomeSettings: 'Settings',
    btnClearIntent: 'Clear goal',
    handsfreeHeading: 'Sensors & lifecycle',
    btnPauseWakeDefault: 'Pause overlay',
    btnShutdownAll: 'Shut down',
    voiceSuggestionAria: 'Voice mode suggestion',
    voiceSuggestionLabel: 'Suggested voice mode:',
    btnApplyVoiceSuggestion: 'Use suggestion',
    btnOpenVoiceSettings: 'Change manually',
    btnGoSetupFromHome: 'Setup guide',
    devDrawerSummary: 'Developer & diagnostic tools',
    setupMetersSummary: 'Detailed live signal meters (optional)',
    setupHeading: 'Initial Setup',
    setupStep1Title: 'Choose control method and language',
    setupStep1Desc: 'You can change these anytime in Settings.',
    setupModalityAria: 'Control modality',
    setupModFaceTitle: 'Face gestures',
    setupModFaceDesc: 'Turn your head or hold a blink to navigate and select',
    setupModHandTitle: 'Hand gestures',
    setupModHandDesc: 'Lift your index finger or pinch in front of the camera',
    setupModManualTitle: 'Voice or keyboard',
    setupModManualDesc: 'No camera needed — use microphone or keyboard shortcuts',
    setupControlModeLabel: 'Navigation mode',
    optTwoMotionSetup: '2-gesture (Up/Down + Select)',
    optSingleSwitchSetup: '1-gesture (Auto-Scan)',
    setupVoiceLangLabel: 'Speech language',
    setupUiLangLabel: 'Interface language',
    btnSetupSkip1: 'Skip',
    btnSetupNext1: 'Continue',
    setupStep2Title: 'Permissions and quick calibration',
    setupStep2Desc:
      'Camera preview only appears during setup or when enabled. Run 10-second calibration or keep safe defaults.',
    setupCamPermLabel: 'Camera status:',
    setupMicPermLabel: 'Microphone status:',
    btnCamera: 'Enable Camera',
    btnCalibrate: 'Calibrate (10s)',
    btnSetupTestMic: 'Test Microphone',
    btnSetupSafeDefaults: 'Use safe defaults',
    visionStatusReady: 'Ready. You can keep safe defaults and continue without turning on the camera yet.',
    btnSetupBack2: 'Back',
    btnSetupNext2: 'Continue',
    setupStep3Title: 'Quick Auto-Fill profile (optional)',
    setupStep3Desc:
      'Save your name or phone number so Nudge can preview and fill forms when you confirm.',
    labelFullName: 'Full name',
    setupNamePlaceholder: 'Enter full name (optional)',
    labelPhone: 'Phone number',
    setupPhonePlaceholder: 'Enter phone number (optional)',
    btnSetupBack3: 'Back',
    btnSetupFinish: 'Finish and start',
    settingsGestureHeading: 'Gestures and sensitivity',
    settingsModalityLabel: 'Control method',
    optModFace: 'Face (Head & Eyes)',
    optModHand: 'Hand (Finger lift & Pinch)',
    optModManual: 'No camera (Voice / Keys)',
    settingsControlModeLabel: 'Scan mode',
    optTwoMotionSettings: '2-gesture (Move + Select)',
    optSingleSwitchSettings: '1-gesture (Auto-Scan)',
    settingsPrimarySigLabel: 'Move down gesture',
    settingsPrevSigLabel: 'Move up gesture',
    settingsSecondarySigLabel: 'Select gesture (hold 4s for Back)',
    settingsTertiarySigLabel: 'Mode-switch gesture (optional)',
    settingsSustainPrefix: 'Anti-twitch hold time:',
    btnCalibrateSettings: 'Calibrate (10s)',
    btnResetThresh: 'Reset safe defaults',
    settingsVoiceHeading: 'Voice and language',
    settingsVoiceModeLabel: 'Voice mode',
    optVoiceIntent: 'Page Goal (Intent)',
    optVoiceCommand: 'Commands',
    optVoiceDictation: 'Dictation (text input)',
    settingsVoiceLangLabel: 'Speech language',
    settingsUiLangLabel: 'Interface language',
    settingsVoiceHelper:
      'Speech recognition only runs when you enable the Microphone. Suggested modes adapt to context without overriding your choice.',
    settingsAutofillHeading: 'Auto-Fill profile',
    labelAddress: 'Address',
    profNamePlaceholder: 'Full name',
    profPhonePlaceholder: 'Phone number',
    profAddressPlaceholder: 'Shipping address',
    btnSaveProfile: 'Save profile',
    settingsGuideHeading: 'Setup guide',
    settingsGuideDesc: 'Re-run the 3-step guide to verify your camera or control settings.',
    btnRestartSetup: 'Reopen setup guide',
    devSimHeading: 'Control simulator and demo page',
    simPrev: 'Up',
    simNext: 'Down',
    simSelect: 'Select',
    simBack: 'Back',
    btnOpenSandbox: 'Open Demo Sandbox',
    devAiHeading: 'AI & Backend Diagnostics',
    chkMockAiLabel: 'Enable Mock AI fallback when interpreting goals',
    devMetersHeading: 'Live signal meters',
    lastCommandDefault: 'No commands yet',
  },
  vi: {
    brandSub: 'Điều khiển trang web không cần chuột',
    navAriaLabel: 'Các mục chính của Nudge',
    tabHome: 'Trang chủ',
    tabSetup: 'Thiết lập',
    tabSettings: 'Cài đặt',
    statusStripAria: 'Trạng thái trang và cảm biến',
    labelSite: 'Trang web:',
    labelMic: 'Micro:',
    labelCam: 'Camera:',
    labelGesture: 'Cử chỉ:',
    voiceConfirmAria: 'Xác nhận lệnh giọng nói',
    voiceHeardLabel: 'Nghe được:',
    voiceUnderstoodLabel: 'Hiểu là:',
    btnVoiceConfirm: 'Xác nhận',
    btnVoiceCorrect: 'Sửa',
    btnVoiceRepeat: 'Nói lại',
    btnVoiceCancel: 'Hủy',
    camPreviewHeading: 'Xem trước Camera',
    camPlaceholder: 'Camera đang tắt. Hình ảnh chỉ xử lý trực tiếp trên máy của bạn.',
    calibBannerDefault: 'Đang hiệu chỉnh...',
    goalHeading: 'Tác vụ chính',
    goalInputLabel: 'Hoặc nhập mục tiêu — Nudge tự phân loại tác vụ trên trang hoặc tìm web',
    goalInputPlaceholder: 'Ví dụ: tìm tai nghe, điền họ tên, thời tiết hôm nay',
    btnApplyIntent: 'Thực hiện',
    btnHomeBrowse: 'Duyệt trang này',
    btnHomeWebSearch: 'Tìm trên web',
    btnHomeSettings: 'Cài đặt',
    btnClearIntent: 'Xóa mục tiêu',
    handsfreeHeading: 'Cảm biến & vòng đời',
    btnPauseWakeDefault: 'Tạm nghỉ',
    btnShutdownAll: 'Tắt toàn bộ',
    voiceSuggestionAria: 'Gợi ý chế độ giọng nói',
    voiceSuggestionLabel: 'Gợi ý chế độ nói:',
    btnApplyVoiceSuggestion: 'Dùng gợi ý',
    btnOpenVoiceSettings: 'Đổi thủ công',
    btnGoSetupFromHome: 'Hướng dẫn thiết lập',
    devDrawerSummary: 'Công cụ nhà phát triển & chẩn đoán',
    setupMetersSummary: 'Thông số tín hiệu chi tiết (tùy chọn)',
    setupHeading: 'Thiết lập ban đầu',
    setupStep1Title: 'Chọn cách điều khiển và ngôn ngữ',
    setupStep1Desc: 'Bạn có thể thay đổi lại bất cứ lúc nào trong phần Cài đặt.',
    setupModalityAria: 'Phương thức điều khiển',
    setupModFaceTitle: 'Cử chỉ khuôn mặt',
    setupModFaceDesc: 'Quay đầu hoặc nháy mắt để di chuyển và chọn',
    setupModHandTitle: 'Cử chỉ bàn tay',
    setupModHandDesc: 'Giơ ngón tay hoặc chụm ngón trước camera',
    setupModManualTitle: 'Giọng nói hoặc phím tắt',
    setupModManualDesc: 'Không cần camera, dùng micro hoặc bàn phím',
    setupControlModeLabel: 'Kiểu điều hướng',
    optTwoMotionSetup: '2 cử động (Lên/Xuống + Chọn)',
    optSingleSwitchSetup: '1 cử động (Tự quét)',
    setupVoiceLangLabel: 'Ngôn ngữ giọng nói',
    setupUiLangLabel: 'Ngôn ngữ giao diện',
    btnSetupSkip1: 'Bỏ qua',
    btnSetupNext1: 'Tiếp tục',
    setupStep2Title: 'Quyền truy cập và hiệu chỉnh nhanh',
    setupStep2Desc:
      'Xem trước camera chỉ hiển thị trong bước này. Bạn có thể hiệu chỉnh 10 giây hoặc dùng mức an toàn mặc định.',
    setupCamPermLabel: 'Trạng thái camera:',
    setupMicPermLabel: 'Trạng thái micro:',
    btnCamera: 'Bật Camera',
    btnCalibrate: 'Hiệu chỉnh 10 giây',
    btnSetupTestMic: 'Bật thử Micro',
    btnSetupSafeDefaults: 'Dùng mức an toàn',
    visionStatusReady: 'Sẵn sàng. Nếu chưa muốn bật camera, bạn có thể dùng mức an toàn và tiếp tục.',
    btnSetupBack2: 'Quay lại',
    btnSetupNext2: 'Tiếp tục',
    setupStep3Title: 'Thông tin điền nhanh (tùy chọn)',
    setupStep3Desc:
      'Lưu sẵn họ tên hoặc số điện thoại để Nudge đề xuất điền vào biểu mẫu khi bạn xác nhận.',
    labelFullName: 'Họ và tên',
    setupNamePlaceholder: 'Nhập họ và tên (tùy chọn)',
    labelPhone: 'Số điện thoại',
    setupPhonePlaceholder: 'Nhập số điện thoại (tùy chọn)',
    btnSetupBack3: 'Quay lại',
    btnSetupFinish: 'Hoàn tất và bắt đầu',
    settingsGestureHeading: 'Cử chỉ và độ nhạy',
    settingsModalityLabel: 'Phương thức điều khiển',
    optModFace: 'Khuôn mặt (Đầu và Mắt)',
    optModHand: 'Bàn tay (Giơ ngón và Chụm)',
    optModManual: 'Không camera (Giọng nói / Phím)',
    settingsControlModeLabel: 'Chế độ quét',
    optTwoMotionSettings: '2 cử động (Chuyển + Chọn)',
    optSingleSwitchSettings: '1 cử động (Tự quét)',
    settingsPrimarySigLabel: 'Cử động di chuyển xuống',
    settingsPrevSigLabel: 'Cử động di chuyển lên',
    settingsSecondarySigLabel: 'Cử động chọn (giữ lâu để quay lại)',
    settingsTertiarySigLabel: 'Cử động đổi chế độ (tùy chọn)',
    settingsSustainPrefix: 'Thời gian giữ chống nhầm:',
    btnCalibrateSettings: 'Hiệu chỉnh (10s)',
    btnResetThresh: 'Đặt lại mức an toàn',
    settingsVoiceHeading: 'Giọng nói và ngôn ngữ',
    settingsVoiceModeLabel: 'Chế độ giọng nói',
    optVoiceIntent: 'Mục tiêu trang',
    optVoiceCommand: 'Lệnh điều khiển',
    optVoiceDictation: 'Đọc chữ vào ô nhập',
    settingsVoiceLangLabel: 'Ngôn ngữ giọng nói',
    settingsUiLangLabel: 'Ngôn ngữ giao diện',
    settingsVoiceHelper:
      'Chỉ bật nhận dạng giọng nói khi bạn bấm Micro. Chế độ nói có thể tự gợi ý theo ngữ cảnh nhưng không tự đổi ngoài ý muốn của bạn.',
    settingsAutofillHeading: 'Hồ sơ điền nhanh',
    labelAddress: 'Địa chỉ',
    profNamePlaceholder: 'Họ tên',
    profPhonePlaceholder: 'Số điện thoại',
    profAddressPlaceholder: 'Địa chỉ',
    btnSaveProfile: 'Lưu hồ sơ',
    settingsGuideHeading: 'Hướng dẫn thiết lập',
    settingsGuideDesc: 'Chạy lại trình hướng dẫn 3 bước nếu bạn muốn kiểm tra lại camera hoặc cách điều khiển.',
    btnRestartSetup: 'Mở lại hướng dẫn thiết lập',
    devSimHeading: 'Giả lập điều khiển và trang thử nghiệm',
    simPrev: 'Lên',
    simNext: 'Xuống',
    simSelect: 'Chọn',
    simBack: 'Quay lại',
    btnOpenSandbox: 'Mở trang Demo Sandbox',
    devAiHeading: 'Chẩn đoán AI và Backend',
    chkMockAiLabel: 'Bật Mock AI dự phòng khi cần giải thích mục tiêu',
    devMetersHeading: 'Thông số tín hiệu trực tiếp',
    lastCommandDefault: 'Chưa có lệnh nào',
  },
};

export interface FormattedAiStatusNotice {
  message: string;
  retryLabel?: string;
  tone: 'warning' | 'info';
}

export function formatAiUnavailableStatus(
  aiStatus: LlmResolutionStatus | null | undefined,
  uiLang: UiLanguage = 'en'
): FormattedAiStatusNotice | null {
  if (!aiStatus || !aiStatus.fallbackActive) {
    return null;
  }
  const retrySec =
    typeof aiStatus.retryAfterMs === 'number' && aiStatus.retryAfterMs > 0
      ? Math.max(1, Math.ceil(aiStatus.retryAfterMs / 1000))
      : undefined;
  const retryLabel = retrySec
    ? t(uiLang, `Try AI again in ~${retrySec}s`, `Thử AI lại sau ~${retrySec}s`)
    : undefined;

  switch (aiStatus.reason) {
    case 'rate_limited':
    case 'cooldown_active':
      return {
        message: t(
          uiLang,
          'AI temporarily paused — using standard matching',
          'AI tạm nghỉ — đang dùng khớp chuẩn'
        ),
        retryLabel,
        tone: 'warning',
      };
    case 'daily_budget_exceeded':
      return {
        message: t(
          uiLang,
          'Daily AI limit reached — using standard matching',
          'Đã hết hạn mức AI hôm nay — đang dùng khớp chuẩn'
        ),
        tone: 'info',
      };
    case 'timeout':
      return {
        message: t(
          uiLang,
          'AI took too long — using standard matching',
          'AI phản hồi chậm — đang dùng khớp chuẩn'
        ),
        retryLabel,
        tone: 'warning',
      };
    case 'backend_unreachable':
      return {
        message: t(
          uiLang,
          'AI service unreachable — using standard matching',
          'Không kết nối được AI — đang dùng khớp chuẩn'
        ),
        retryLabel,
        tone: 'warning',
      };
    case 'privacy_blocked':
      return {
        message: t(
          uiLang,
          'AI paused on sensitive page — using local matching',
          'AI tạm dừng trên trang nhạy cảm — đang khớp cục bộ'
        ),
        tone: 'info',
      };
    case 'consent_required':
    case 'live_calls_disabled':
      return {
        message: t(
          uiLang,
          'AI off — using local matching',
          'AI đang tắt — đang dùng khớp cục bộ'
        ),
        tone: 'info',
      };
    default:
      return {
        message: t(
          uiLang,
          'AI unavailable — using standard matching',
          'AI tạm không khả dụng — đang dùng khớp chuẩn'
        ),
        retryLabel,
        tone: 'warning',
      };
  }
}
