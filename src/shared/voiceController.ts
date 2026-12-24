import { t as tr, voiceLanguageToUiLanguage, type UiLanguage } from './i18n';
import { SpeechDeduplicator } from './voiceParser';
import type {
  VoiceLanguage,
  VoiceMode,
  VoiceState,
  VoiceStatusSnapshot,
  VoiceTranscriptEnvelope,
} from './voiceTypes';

export interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

export interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

export interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onspeechstart?: (() => void) | null;
  onspeechend?: (() => void) | null;
  start(): void;
  stop(): void;
  abort?: () => void;
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export interface VoiceTargetContext {
  tabId?: number;
  tabScopeId?: string;
  url?: string;
  dictationTargetNudgeId?: string | null;
  dictationTargetSnapshotId?: string | null;
}

interface CapturedUtteranceContext {
  sessionId: string;
  mode: VoiceMode;
  language: VoiceLanguage;
  targetCtx: VoiceTargetContext;
  capturedAt: number;
  speechEndedAt?: number;
  hasInterimText?: boolean;
}

const ORPHAN_SPEECH_END_GRACE_MS = 4000;
const ORPHAN_ENDED_TURN_GRACE_MS = 6000;
const ORPHAN_SILENT_SPEECHSTART_GRACE_MS = 10_000;

export interface WebSpeechControllerCallbacks {
  onStatusChange: (status: VoiceStatusSnapshot) => void;
  onFinalTranscript: (envelope: VoiceTranscriptEnvelope) => void;
  resolveTargetContext?: () => VoiceTargetContext;
}

export function getDefaultSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function mapSpeechError(
  code: string,
  rawMessage?: string,
  uiLang: UiLanguage = 'en'
): { message: string; fatal: boolean } {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return {
        message: tr(
          uiLang,
          'Microphone permission was denied or not granted to Web Speech API.',
          'Quyền micro bị từ chối hoặc chưa được cấp cho Web Speech API.'
        ),
        fatal: true,
      };
    case 'audio-capture':
      return {
        message: tr(
          uiLang,
          'No usable microphone was found on this device.',
          'Không tìm thấy micro khả dụng trên thiết bị.'
        ),
        fatal: true,
      };
    case 'network':
      return {
        message: tr(
          uiLang,
          'Network error while connecting to the browser speech recognition service.',
          'Lỗi mạng khi kết nối dịch vụ nhận dạng giọng nói của trình duyệt.'
        ),
        fatal: true,
      };
    case 'no-speech':
      return {
        message: tr(
          uiLang,
          'No clear speech detected — keep the mic on or speak closer.',
          'Chưa nghe thấy giọng nói rõ ràng — giữ micro bật hoặc nói gần hơn.'
        ),
        fatal: false,
      };
    case 'aborted':
      return {
        message: tr(uiLang, 'Speech recognition stopped.', 'Đã dừng nhận dạng giọng nói.'),
        fatal: false,
      };
    default:
      return {
        message:
          rawMessage ||
          tr(uiLang, `Speech recognition error (${code}).`, `Lỗi nhận dạng giọng nói (${code}).`),
        fatal: true,
      };
  }
}

export class WebSpeechVoiceController {
  private recognition: SpeechRecognitionLike | null = null;
  private state: VoiceState = 'stopped';
  private mode: VoiceMode = 'intent';
  private language: VoiceLanguage = 'en-US';
  private permissionGranted = false;
  private sessionId: string | null = null;
  private utteranceSeq = 0;
  private interimText = '';
  private speechActive = false;
  private speechTailUntil = 0;
  private errorMessage: string | undefined;
  private shouldStayActive = false;
  private pendingUtteranceCapture: CapturedUtteranceContext | null = null;
  private readonly dedup = new SpeechDeduplicator();
  private readonly ctor: SpeechRecognitionCtor | null;

  constructor(
    private readonly callbacks: WebSpeechControllerCallbacks,
    ctor?: SpeechRecognitionCtor | null
  ) {
    this.ctor = ctor === undefined ? getDefaultSpeechRecognitionCtor() : ctor;
  }

  public isSupported(): boolean {
    return this.ctor !== null;
  }

  public setPermissionGranted(granted: boolean): void {
    this.permissionGranted = granted;
    if (!granted && this.state !== 'stopped') {
      this.stop();
    } else {
      this.emitStatus();
    }
  }

  public setMode(mode: VoiceMode): void {
    this.mode = mode;
    this.interimText = '';
    this.emitStatus();
  }

  public setLanguage(language: VoiceLanguage): void {
    const changed = this.language !== language;
    this.language = language;
    if (changed && this.shouldStayActive && this.recognition) {
      // Restart cleanly so Web Speech API applies the new recognition language
      this.stop(
        tr(
          voiceLanguageToUiLanguage(this.language),
          'Switching recognition language…',
          'Đang chuyển ngôn ngữ nhận dạng…'
        )
      );
      this.start();
    } else {
      this.emitStatus();
    }
  }

  public isSpeechActivityActive(now = Date.now()): boolean {
    return this.speechActive || now < this.speechTailUntil;
  }

  public getStatus(now = Date.now()): VoiceStatusSnapshot {
    return {
      state: this.state,
      mode: this.mode,
      language: this.language,
      permissionGranted: this.permissionGranted,
      supported: this.isSupported(),
      sessionId: this.sessionId,
      interimText: this.interimText,
      speechActive: this.isSpeechActivityActive(now),
      errorMessage: this.errorMessage,
    };
  }

  public start(): { ok: boolean; error?: string } {
    const uiLang = voiceLanguageToUiLanguage(this.language);
    if (!this.permissionGranted) {
      this.state = 'error';
      this.errorMessage = tr(
        uiLang,
        'Explicit microphone permission is required before starting voice.',
        'Cần cấp quyền Micro rõ ràng trước khi bật giọng nói.'
      );
      this.emitStatus();
      return { ok: false, error: this.errorMessage };
    }

    if (!this.ctor) {
      this.state = 'error';
      this.errorMessage = tr(
        uiLang,
        'This browser does not support the Web Speech API.',
        'Trình duyệt hiện tại không hỗ trợ Web Speech API.'
      );
      this.emitStatus();
      return { ok: false, error: this.errorMessage };
    }

    if (this.shouldStayActive && this.recognition && (this.state === 'listening' || this.state === 'processing')) {
      return { ok: true };
    }

    this.dedup.reset();
    this.sessionId = `voice-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    this.utteranceSeq = 0;
    this.interimText = '';
    this.speechActive = false;
    this.speechTailUntil = 0;
    this.pendingUtteranceCapture = null;
    this.errorMessage = undefined;
    this.shouldStayActive = true;

    return this.openRecognitionInstance();
  }

  private captureUtteranceContext(forceNew = false): CapturedUtteranceContext | null {
    if (!this.shouldStayActive || !this.sessionId) return null;
    if (this.pendingUtteranceCapture && !forceNew) {
      return this.pendingUtteranceCapture;
    }
    const resolved = this.callbacks.resolveTargetContext?.() ?? {};
    this.pendingUtteranceCapture = {
      sessionId: this.sessionId,
      mode: this.mode,
      language: this.language,
      targetCtx: { ...resolved },
      capturedAt: Date.now(),
    };
    return this.pendingUtteranceCapture;
  }

  private openRecognitionInstance(): { ok: boolean; error?: string } {
    if (!this.ctor) return { ok: false, error: 'Unsupported' };
    try {
      const rec = new this.ctor();
      this.recognition = rec;
      rec.lang = this.language;
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      rec.onstart = () => {
        if (this.recognition !== rec) return;
        this.state = 'listening';
        this.errorMessage = undefined;
        this.emitStatus();
      };

      rec.onspeechstart = () => {
        if (this.recognition !== rec) return;
        this.speechActive = true;
        this.captureUtteranceContext(true);
        this.emitStatus();
      };

      rec.onspeechend = () => {
        if (this.recognition !== rec) return;
        const now = Date.now();
        this.speechActive = false;
        this.speechTailUntil = now + 750;
        if (this.pendingUtteranceCapture && this.pendingUtteranceCapture.speechEndedAt === undefined) {
          this.pendingUtteranceCapture.speechEndedAt = now;
        }
        // Keep pendingUtteranceCapture briefly while Web Speech finalizes onresult
        this.emitStatus();
      };

      rec.onresult = (ev: SpeechRecognitionEventLike) => {
        if (this.recognition !== rec || !this.shouldStayActive || !this.sessionId) return;

        const startIdx = Math.max(0, ev.resultIndex ?? 0);
        const finalResults: Array<{
          index: number;
          text: string;
          alt?: SpeechRecognitionAlternativeLike;
        }> = [];
        let interimCombined = '';

        for (let i = startIdx; i < ev.results.length; i++) {
          const result = ev.results[i];
          if (!result || result.length === 0) continue;
          const alt = result[0];
          const text = (alt?.transcript ?? '').trim();
          if (!text) continue;

          if (!result.isFinal) {
            interimCombined = interimCombined ? `${interimCombined} ${text}` : text;
            continue;
          }
          finalResults.push({ index: i, text, alt });
        }

        // Do not lock in pendingUtteranceCapture on empty/whitespace recognition callbacks
        if (finalResults.length === 0 && !interimCombined) {
          return;
        }

        const now = Date.now();
        if (finalResults.length === 0 && interimCombined) {
          const existing = this.pendingUtteranceCapture;
          const isAbandonedNoiseCapture =
            existing !== null &&
            ((existing.speechEndedAt !== undefined &&
              !existing.hasInterimText &&
              now - existing.speechEndedAt > ORPHAN_SPEECH_END_GRACE_MS) ||
              (existing.speechEndedAt !== undefined &&
                !this.interimText &&
                now - existing.speechEndedAt > ORPHAN_ENDED_TURN_GRACE_MS) ||
              (existing.speechEndedAt === undefined &&
                !existing.hasInterimText &&
                now - existing.capturedAt > ORPHAN_SILENT_SPEECHSTART_GRACE_MS));
          const capture = this.captureUtteranceContext(isAbandonedNoiseCapture);
          if (!capture) return;
          capture.hasInterimText = true;
          this.speechActive = true;
          this.interimText = interimCombined;
          this.state = 'processing';
          this.emitStatus();
          return;
        }

        const capture = this.captureUtteranceContext(false);
        if (!capture) return;

        const finalizedAt = now;
        this.speechActive = false;
        this.speechTailUntil = finalizedAt + 750;
        this.interimText = '';
        this.state = 'listening';

        let emittedAny = false;
        for (const item of finalResults) {
          const hasConfidence =
            typeof item.alt?.confidence === 'number' && Number.isFinite(item.alt.confidence);
          const utteranceId = `${capture.sessionId}:r${item.index}:${++this.utteranceSeq}`;
          const speechEndedAt =
            capture.speechEndedAt !== undefined && capture.speechEndedAt >= capture.capturedAt
              ? Math.min(capture.speechEndedAt, finalizedAt)
              : finalizedAt;
          const envelope: VoiceTranscriptEnvelope = {
            utteranceId,
            transcript: item.text,
            confidence: hasConfidence ? item.alt!.confidence! : 0,
            confidenceMissing: !hasConfidence,
            isFinal: true,
            language: capture.language,
            mode: capture.mode,
            sessionId: capture.sessionId,
            targetTabId: capture.targetCtx.tabId,
            targetTabScopeId: capture.targetCtx.tabScopeId,
            targetUrl: capture.targetCtx.url,
            capturedDictationTargetNudgeId: capture.targetCtx.dictationTargetNudgeId,
            capturedDictationTargetSnapshotId: capture.targetCtx.dictationTargetSnapshotId,
            capturedAt: capture.capturedAt,
            speechEndedAt,
            finalizedAt,
          };

          const check = this.dedup.shouldAccept(envelope);
          if (check.ok) {
            emittedAny = true;
            if (typeof console !== 'undefined' && typeof console.debug === 'function') {
              console.debug('[Nudge][VoiceCapture]', {
                utteranceId: envelope.utteranceId,
                mode: envelope.mode,
                language: envelope.language,
                capturedAt: envelope.capturedAt,
                speechEndedAt: envelope.speechEndedAt,
                finalizedAt: envelope.finalizedAt,
                utteranceDurationMs: finalizedAt - capture.capturedAt,
                asrTailMs: finalizedAt - speechEndedAt,
              });
            }
            this.emitStatus();
            this.callbacks.onFinalTranscript(envelope);
          }
        }

        this.pendingUtteranceCapture = null;

        if (interimCombined) {
          const nextCapture = this.captureUtteranceContext(true);
          if (nextCapture) {
            nextCapture.hasInterimText = true;
          }
          this.speechActive = true;
          this.interimText = interimCombined;
          this.state = 'processing';
          this.emitStatus();
        } else if (!emittedAny) {
          this.emitStatus();
        }
      };

      rec.onerror = (ev: SpeechRecognitionErrorEventLike) => {
        if (this.recognition !== rec) return;
        const mapped = mapSpeechError(
          ev.error,
          ev.message,
          voiceLanguageToUiLanguage(this.language)
        );
        this.speechActive = false;
        this.interimText = '';
        this.pendingUtteranceCapture = null;
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          this.permissionGranted = false;
        }
        if (mapped.fatal) {
          this.shouldStayActive = false;
          this.state = 'error';
          this.errorMessage = mapped.message;
          this.sessionId = null;
          this.recognition = null;
        } else {
          this.errorMessage = mapped.message;
        }
        this.emitStatus();
      };

      rec.onend = () => {
        if (this.recognition !== rec) return;
        this.speechActive = false;
        this.interimText = '';
        this.pendingUtteranceCapture = null;
        if (this.shouldStayActive && this.permissionGranted) {
          // Keep continuous session alive cleanly if user has not stopped it
          const reopened = this.openRecognitionInstance();
          if (!reopened.ok) {
            this.shouldStayActive = false;
            this.state = 'error';
            this.errorMessage = reopened.error;
            this.sessionId = null;
            this.recognition = null;
            this.emitStatus();
          }
          return;
        }
        this.recognition = null;
        if (this.state !== 'error') {
          this.state = 'stopped';
        }
        this.emitStatus();
      };

      this.state = 'listening';
      this.emitStatus();
      rec.start();
      return { ok: true };
    } catch (err) {
      this.shouldStayActive = false;
      this.recognition = null;
      this.sessionId = null;
      this.state = 'error';
      this.errorMessage =
        err instanceof Error
          ? err.message
          : tr(
              voiceLanguageToUiLanguage(this.language),
              'Could not start microphone.',
              'Không thể khởi động Micro.'
            );
      this.emitStatus();
      return { ok: false, error: this.errorMessage };
    }
  }

  public stop(reason?: string): void {
    this.shouldStayActive = false;
    this.speechActive = false;
    this.speechTailUntil = 0;
    this.interimText = '';
    this.sessionId = null;
    this.pendingUtteranceCapture = null;
    const rec = this.recognition;
    this.recognition = null;
    if (rec) {
      try {
        rec.stop();
      } catch {
        // Ignore stop errors if already ended
      }
    }
    this.state = 'stopped';
    this.errorMessage = reason;
    this.emitStatus();
  }

  public invalidateSession(): void {
    this.pendingUtteranceCapture = null;
    if (this.shouldStayActive || this.state === 'listening' || this.state === 'processing') {
      this.stop();
    } else {
      this.sessionId = null;
      this.emitStatus();
    }
  }

  private emitStatus(): void {
    this.callbacks.onStatusChange(this.getStatus());
  }
}
