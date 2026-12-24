import { t, type UiLanguage } from '../shared/i18n';
import {
  loadUiLanguage,
  loadVoiceSettings,
  saveCameraConsentGranted,
  saveVoiceSettings,
} from '../shared/storage';

const params = new URLSearchParams(window.location.search);
const mode = params.get('mode') === 'mic' ? 'mic' : 'camera';

const titleEl = document.getElementById('perm-title') as HTMLHeadingElement | null;
const descEl = document.getElementById('perm-desc') as HTMLParagraphElement | null;
const btn = document.getElementById('btn-grant') as HTMLButtonElement;
const statusEl = document.getElementById('perm-status') as HTMLDivElement;

let uiLang: UiLanguage = 'en';

function applyPermissionCopy(): void {
  document.documentElement.lang = uiLang;
  if (mode === 'mic') {
    document.title = t(uiLang, 'Microphone Permission — Nudge Companion', 'Cấp quyền Micro — Nudge Companion');
    if (titleEl) {
      titleEl.textContent = t(uiLang, 'Grant Microphone Access for Nudge', 'Cấp quyền Micro cho Nudge');
    }
    if (descEl) {
      descEl.innerHTML = t(
        uiLang,
        'Chrome cannot display the microphone prompt directly inside the Side Panel. Click below and choose <strong>Allow</strong>. Note: the browser Web Speech API may send audio to the browser speech recognition service.',
        'Chrome không cho hiện popup hỏi quyền micro trực tiếp trong Side Panel. Hãy bấm nút bên dưới và chọn <strong>Cho phép (Allow)</strong>. Lưu ý: Web Speech API của trình duyệt có thể gửi âm thanh tới dịch vụ nhận diện của trình duyệt.'
      );
    }
    btn.textContent = t(uiLang, '🎤 Allow Microphone Access', '🎤 Cho phép sử dụng Micro');
  } else {
    document.title = t(uiLang, 'Camera Permission — Nudge Companion', 'Cấp quyền Camera — Nudge Companion');
    if (titleEl) {
      titleEl.textContent = t(uiLang, 'Grant Camera Access for Nudge', 'Cấp quyền Webcam cho Nudge');
    }
    if (descEl) {
      descEl.innerHTML = t(
        uiLang,
        'Chrome cannot display the camera prompt directly inside the Side Panel. Click below and choose <strong>Allow</strong> once — all gesture processing runs locally on your device.',
        'Chrome không cho hiện popup hỏi quyền camera trực tiếp trong Side Panel. Hãy bấm nút bên dưới và chọn <strong>Cho phép (Allow)</strong> một lần duy nhất — toàn bộ xử lý chạy local trên máy bạn.'
      );
    }
    btn.textContent = t(uiLang, '📷 Allow Camera Access', '📷 Cho phép sử dụng Camera');
  }
}

async function requestPermission(): Promise<void> {
  statusEl.className = 'status';
  statusEl.textContent =
    mode === 'mic'
      ? t(uiLang, 'Opening Microphone permission dialog…', 'Đang mở hộp thoại xin quyền Micro…')
      : t(uiLang, 'Opening Camera permission dialog…', 'Đang mở hộp thoại xin quyền Camera…');
  try {
    const stream = await navigator.mediaDevices.getUserMedia(
      mode === 'mic' ? { audio: true, video: false } : { video: true, audio: false }
    );
    stream.getTracks().forEach((t) => t.stop());
    if (mode === 'mic') {
      const curVoice = await loadVoiceSettings();
      await saveVoiceSettings({ ...curVoice, micPermissionGranted: true });
    } else {
      await saveCameraConsentGranted(true);
    }
    statusEl.className = 'status ok';
    statusEl.textContent = t(
      uiLang,
      '✅ Permission granted! This tab will close in 1 second…',
      '✅ Đã cấp quyền thành công! Tab này sẽ tự đóng sau 1 giây…'
    );

    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      chrome.runtime
        .sendMessage({ type: mode === 'mic' ? 'MIC_GRANTED' : 'CAMERA_GRANTED' })
        .catch(() => {});
    }

    setTimeout(() => {
      window.close();
    }, 900);
  } catch (err) {
    const msg = err instanceof Error ? err.message : t(uiLang, 'Permission denied', 'Bị từ chối quyền');
    statusEl.className = 'status err';
    statusEl.textContent = t(
      uiLang,
      `❌ Permission not granted (${msg}). Click the lock icon in Chrome's address bar to Allow and retry.`,
      `❌ Chưa cấp quyền được (${msg}). Hãy bấm biểu tượng khóa trên thanh địa chỉ Chrome để Cho phép rồi thử lại.`
    );
  }
}

btn.onclick = () => void requestPermission();

async function initPermissionPage(): Promise<void> {
  uiLang = await loadUiLanguage();
  applyPermissionCopy();
  void requestPermission();
}

void initPermissionPage();
