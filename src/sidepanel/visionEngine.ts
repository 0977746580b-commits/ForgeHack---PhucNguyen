import {
  FilesetResolver,
  FaceLandmarker,
  HandLandmarker,
  type NormalizedLandmark,
} from '@mediapipe/tasks-vision';
import type {
  CalibrationProfile,
  FaceSignalType,
  HandSignalType,
  InputModality,
  SignalMetrics,
} from '../shared/types';
import { ExponentialSmoother } from '../shared/filters';
import { t, type UiLanguage } from '../shared/i18n';

function dist2D(a: NormalizedLandmark, b: NormalizedLandmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export const FACE_SIGNAL_LABELS: Record<FaceSignalType, string> = {
  head_tilt_right: 'Tilt head RIGHT',
  head_tilt_left: 'Tilt head LEFT',
  head_turn_right: 'Turn head RIGHT',
  head_turn_left: 'Turn head LEFT',
  head_nod_down: 'Nod down',
  head_nod_up: 'Tilt chin up',
  mouth_open: 'Open mouth wide',
  smile: 'Gentle smile',
  brow_raise: 'Raise eyebrows',
  blink_hold: 'Hold blink (~1s)',
};

export const FACE_SIGNAL_LABELS_VI: Record<FaceSignalType, string> = {
  head_tilt_right: 'Nghiêng đầu PHẢI',
  head_tilt_left: 'Nghiêng đầu TRÁI',
  head_turn_right: 'Quay mặt PHẢI',
  head_turn_left: 'Quay mặt TRÁI',
  head_nod_down: 'Gật đầu xuống',
  head_nod_up: 'Ngẩng nhẹ lên',
  mouth_open: 'Há miệng rõ',
  smile: 'Mỉm cười nhẹ',
  brow_raise: 'Nhướn lông mày',
  blink_hold: 'Nhắm mắt giữ ~1s',
};

export const HAND_SIGNAL_LABELS: Record<HandSignalType, string> = {
  index_lift: 'Lift index finger',
  pinch: 'Pinch thumb & index',
  fist: 'Close fist gently',
  open_palm: 'Open palm',
};

export const HAND_SIGNAL_LABELS_VI: Record<HandSignalType, string> = {
  index_lift: 'Nhấc nhẹ ngón trỏ',
  pinch: 'Chụm ngón cái + trỏ',
  fist: 'Khép nhẹ bàn tay',
  open_palm: 'Mở lòng bàn tay',
};

export function getFaceSignalLabels(uiLang: UiLanguage = 'en'): Record<FaceSignalType, string> {
  return uiLang === 'vi' ? FACE_SIGNAL_LABELS_VI : FACE_SIGNAL_LABELS;
}

export function getHandSignalLabels(uiLang: UiLanguage = 'en'): Record<HandSignalType, string> {
  return uiLang === 'vi' ? HAND_SIGNAL_LABELS_VI : HAND_SIGNAL_LABELS;
}

export class VisionEngine {
  private faceLandmarker: FaceLandmarker | null = null;
  private handLandmarker: HandLandmarker | null = null;
  private wasmResolver: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>> | null = null;

  private primarySmoother = new ExponentialSmoother(0.28);
  private prevSmoother = new ExponentialSmoother(0.28);
  private secondarySmoother = new ExponentialSmoother(0.28);
  private tertiarySmoother = new ExponentialSmoother(0.28);
  private initializedModality: InputModality | null = null;

  private getAssetUrl(path: string): string {
    if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
      return chrome.runtime.getURL(path);
    }
    return `/${path}`;
  }

  async ensureModality(modality: InputModality): Promise<{ ok: boolean; error?: string }> {
    if (modality === 'manual') {
      this.initializedModality = 'manual';
      return { ok: true };
    }

    try {
      if (!this.wasmResolver) {
        const wasmPath = this.getAssetUrl('wasm');
        this.wasmResolver = await FilesetResolver.forVisionTasks(wasmPath);
      }

      if (modality === 'face' && !this.faceLandmarker) {
        const modelPath = this.getAssetUrl('models/face_landmarker.task');
        try {
          this.faceLandmarker = await FaceLandmarker.createFromOptions(this.wasmResolver, {
            baseOptions: { modelAssetPath: modelPath, delegate: 'GPU' },
            runningMode: 'VIDEO',
            numFaces: 1,
            outputFaceBlendshapes: true,
          });
        } catch {
          this.faceLandmarker = await FaceLandmarker.createFromOptions(this.wasmResolver, {
            baseOptions: { modelAssetPath: modelPath, delegate: 'CPU' },
            runningMode: 'VIDEO',
            numFaces: 1,
            outputFaceBlendshapes: true,
          });
        }
      }

      if (modality === 'hand' && !this.handLandmarker) {
        const modelPath = this.getAssetUrl('models/hand_landmarker.task');
        try {
          this.handLandmarker = await HandLandmarker.createFromOptions(this.wasmResolver, {
            baseOptions: { modelAssetPath: modelPath, delegate: 'GPU' },
            runningMode: 'VIDEO',
            numHands: 1,
          });
        } catch {
          this.handLandmarker = await HandLandmarker.createFromOptions(this.wasmResolver, {
            baseOptions: { modelAssetPath: modelPath, delegate: 'CPU' },
            runningMode: 'VIDEO',
            numHands: 1,
          });
        }
      }

      this.initializedModality = modality;
      this.primarySmoother.reset();
      this.prevSmoother.reset();
      this.secondarySmoother.reset();
      this.tertiarySmoother.reset();
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to initialize MediaPipe',
      };
    }
  }

  resetSmoothers(): void {
    this.primarySmoother.reset();
    this.prevSmoother.reset();
    this.secondarySmoother.reset();
    this.tertiarySmoother.reset();
  }

  processFrame(
    video: HTMLVideoElement,
    canvas: HTMLCanvasElement | null,
    profile: CalibrationProfile,
    timestampMs: number,
    uiLang: UiLanguage = 'en'
  ): SignalMetrics {
    const offLabel = t(uiLang, 'Off', 'Tắt');
    const noneLabel = t(uiLang, 'None', 'Không');
    const switchModeLabel = t(uiLang, 'Switch mode', 'Đổi chế độ');
    const faceLabels = getFaceSignalLabels(uiLang);
    const handLabels = getHandSignalLabels(uiLang);

    if (
      profile.modality === 'manual' ||
      video.readyState < 2 ||
      video.videoWidth === 0 ||
      this.initializedModality !== profile.modality
    ) {
      this.resetSmoothers();
      return {
        primaryValue: 0,
        prevValue: 0,
        secondaryValue: 0,
        tertiaryValue: 0,
        primaryName: 'Manual',
        prevName: offLabel,
        secondaryName: 'Manual',
        tertiaryName: noneLabel,
        confidence: 0,
        detected: false,
      };
    }

    if (profile.modality === 'face' && this.faceLandmarker) {
      const res = this.faceLandmarker.detectForVideo(video, timestampMs);
      const landmarks = res.faceLandmarks?.[0];
      if (!landmarks) {
        this.resetSmoothers();
        this.drawClear(canvas, video);
        return {
          primaryValue: 0,
          prevValue: 0,
          secondaryValue: 0,
          tertiaryValue: 0,
          primaryName: faceLabels[profile.primarySignal as FaceSignalType] ?? t(uiLang, 'Face', 'Mặt'),
          prevName:
            profile.prevSignal !== 'none'
              ? faceLabels[profile.prevSignal as FaceSignalType] ?? t(uiLang, 'Up', 'Lên')
              : offLabel,
          secondaryName: faceLabels[profile.secondarySignal as FaceSignalType] ?? t(uiLang, 'Face', 'Mặt'),
          tertiaryName:
            profile.modeSwitchSignal !== 'none'
              ? faceLabels[profile.modeSwitchSignal as FaceSignalType] ?? switchModeLabel
              : offLabel,
          confidence: 0,
          detected: false,
        };
      }

      this.drawFaceOverlay(canvas, video, landmarks);
      const blendshapes = this.extractBlendshapeMap(res.faceBlendshapes?.[0]?.categories);
      const rawP = this.extractFaceSignal(
        landmarks,
        profile.primarySignal as FaceSignalType,
        blendshapes
      );
      const rawPrev =
        profile.controlMode === 'two_motion' && profile.prevSignal !== 'none'
          ? this.extractFaceSignal(
              landmarks,
              profile.prevSignal as FaceSignalType,
              blendshapes
            )
          : 0;
      const rawS = this.extractFaceSignal(
        landmarks,
        profile.secondarySignal as FaceSignalType,
        blendshapes
      );
      const rawT =
        profile.modeSwitchSignal !== 'none'
          ? this.extractFaceSignal(
              landmarks,
              profile.modeSwitchSignal as FaceSignalType,
              blendshapes
            )
          : 0;

      return {
        primaryValue: this.primarySmoother.update(rawP),
        prevValue: this.prevSmoother.update(rawPrev),
        secondaryValue: this.secondarySmoother.update(rawS),
        tertiaryValue: this.tertiarySmoother.update(rawT),
        primaryName: faceLabels[profile.primarySignal as FaceSignalType] ?? profile.primarySignal,
        prevName:
          profile.prevSignal !== 'none'
            ? faceLabels[profile.prevSignal as FaceSignalType] ?? profile.prevSignal
            : offLabel,
        secondaryName:
          faceLabels[profile.secondarySignal as FaceSignalType] ?? profile.secondarySignal,
        tertiaryName:
          profile.modeSwitchSignal !== 'none'
            ? faceLabels[profile.modeSwitchSignal as FaceSignalType] ?? switchModeLabel
            : offLabel,
        confidence: 0.95,
        detected: true,
      };
    }

    if (profile.modality === 'hand' && this.handLandmarker) {
      const res = this.handLandmarker.detectForVideo(video, timestampMs);
      const landmarks = res.landmarks?.[0];
      if (!landmarks) {
        this.resetSmoothers();
        this.drawClear(canvas, video);
        return {
          primaryValue: 0,
          prevValue: 0,
          secondaryValue: 0,
          tertiaryValue: 0,
          primaryName: handLabels[profile.primarySignal as HandSignalType] ?? t(uiLang, 'Hand', 'Tay'),
          prevName:
            profile.prevSignal !== 'none'
              ? handLabels[profile.prevSignal as HandSignalType] ?? t(uiLang, 'Up', 'Lên')
              : offLabel,
          secondaryName: handLabels[profile.secondarySignal as HandSignalType] ?? t(uiLang, 'Hand', 'Tay'),
          tertiaryName:
            profile.modeSwitchSignal !== 'none'
              ? handLabels[profile.modeSwitchSignal as HandSignalType] ?? switchModeLabel
              : offLabel,
          confidence: 0,
          detected: false,
        };
      }

      this.drawHandOverlay(canvas, video, landmarks);
      const rawP = this.extractHandSignal(landmarks, profile.primarySignal as HandSignalType);
      const rawPrev =
        profile.controlMode === 'two_motion' && profile.prevSignal !== 'none'
          ? this.extractHandSignal(landmarks, profile.prevSignal as HandSignalType)
          : 0;
      const rawS = this.extractHandSignal(landmarks, profile.secondarySignal as HandSignalType);
      const rawT =
        profile.modeSwitchSignal !== 'none'
          ? this.extractHandSignal(landmarks, profile.modeSwitchSignal as HandSignalType)
          : 0;

      return {
        primaryValue: this.primarySmoother.update(rawP),
        prevValue: this.prevSmoother.update(rawPrev),
        secondaryValue: this.secondarySmoother.update(rawS),
        tertiaryValue: this.tertiarySmoother.update(rawT),
        primaryName: handLabels[profile.primarySignal as HandSignalType] ?? profile.primarySignal,
        prevName:
          profile.prevSignal !== 'none'
            ? handLabels[profile.prevSignal as HandSignalType] ?? profile.prevSignal
            : offLabel,
        secondaryName:
          handLabels[profile.secondarySignal as HandSignalType] ?? profile.secondarySignal,
        tertiaryName:
          profile.modeSwitchSignal !== 'none'
            ? handLabels[profile.modeSwitchSignal as HandSignalType] ?? switchModeLabel
            : offLabel,
        confidence: res.handedness?.[0]?.[0]?.score ?? 0.9,
        detected: true,
      };
    }

    return {
      primaryValue: 0,
      prevValue: 0,
      secondaryValue: 0,
      tertiaryValue: 0,
      primaryName: '-',
      prevName: '-',
      secondaryName: '-',
      tertiaryName: '-',
      confidence: 0,
      detected: false,
    };
  }

  private extractBlendshapeMap(
    categories?: Array<{ categoryName: string; score: number }>
  ): Map<string, number> | null {
    if (!categories || categories.length === 0) return null;
    const map = new Map<string, number>();
    for (const c of categories) {
      map.set(c.categoryName, c.score);
    }
    return map;
  }

  private extractFaceSignal(
    lm: NormalizedLandmark[],
    signal: FaceSignalType,
    bs: Map<string, number> | null
  ): number {
    // lm[33] = subject's right eye outer corner; lm[263] = subject's left eye outer corner
    const rEye = lm[33];
    const lEye = lm[263];
    const dx = lEye.x - rEye.x;
    const dy = lEye.y - rEye.y;
    const eyeDist = Math.max(0.02, Math.hypot(dx, dy));

    // Face-local orthonormal basis (decouples roll/tilt from yaw/turn and pitch/nod!)
    const ux = dx / eyeDist;
    const uy = dy / eyeDist;
    const vx = -uy;
    const vy = ux;

    const eyeMidX = (rEye.x + lEye.x) / 2;
    const eyeMidY = (rEye.y + lEye.y) / 2;
    const nose = lm[1];
    const nx = nose.x - eyeMidX;
    const ny = nose.y - eyeMidY;

    // Head-local yaw & pitch projections
    const yaw = (nx * ux + ny * uy) / eyeDist;
    const pitch = (nx * vx + ny * vy) / eyeDist;

    switch (signal) {
      case 'head_tilt_right': {
        // Right ear drops down -> rEye.y > lEye.y
        return clamp(((rEye.y - lEye.y) / eyeDist - 0.06) * 2.4, 0, 1);
      }
      case 'head_tilt_left': {
        // Left ear drops down -> lEye.y > rEye.y
        return clamp(((lEye.y - rEye.y) / eyeDist - 0.06) * 2.4, 0, 1);
      }
      case 'head_turn_right': {
        // Nose moves toward subject's right eye (negative u); 0.10 deadzone ignores subtle tilts/sway
        return clamp((-yaw - 0.1) * 2.8, 0, 1);
      }
      case 'head_turn_left': {
        // Nose moves toward subject's left eye (positive u); 0.10 deadzone ignores subtle tilts/sway
        return clamp((yaw - 0.1) * 2.8, 0, 1);
      }
      case 'head_nod_down': {
        // Neutral pitch ~0.22–0.28; nod down raises pitch above 0.34
        return clamp((pitch - 0.34) * 3.8, 0, 1);
      }
      case 'head_nod_up': {
        // Look/nod slightly up reduces pitch below 0.16
        return clamp((0.16 - pitch) * 4.2, 0, 1);
      }
      case 'mouth_open': {
        if (bs) {
          const jawOpen = bs.get('jawOpen') ?? 0;
          return clamp((jawOpen - 0.08) * 1.5, 0, 1);
        }
        const mouthW = Math.max(0.02, dist2D(lm[61], lm[291]));
        const mouthH = dist2D(lm[13], lm[14]);
        // Subtract resting lip aperture so relaxed/tilted face stays at 0
        return clamp((mouthH / mouthW - 0.11) * 2.1, 0, 1);
      }
      case 'smile': {
        if (bs) {
          const smileAvg =
            ((bs.get('mouthSmileLeft') ?? 0) + (bs.get('mouthSmileRight') ?? 0)) / 2;
          return clamp((smileAvg - 0.1) * 1.45, 0, 1);
        }
        const mouthW = dist2D(lm[61], lm[291]) / eyeDist;
        return clamp((mouthW - 0.62) * 4.8, 0, 1);
      }
      case 'brow_raise': {
        if (bs) {
          const inner = bs.get('browInnerUp') ?? 0;
          const outer =
            ((bs.get('browOuterUpLeft') ?? 0) + (bs.get('browOuterUpRight') ?? 0)) / 2;
          const score = Math.max(inner, outer);
          return clamp((score - 0.12) * 1.45, 0, 1);
        }
        // Fallback: project eyelid->brow gap onto face-local vertical axis (v)
        const leftGap =
          -((lm[105].x - lm[159].x) * vx + (lm[105].y - lm[159].y) * vy) / eyeDist;
        const rightGap =
          -((lm[334].x - lm[386].x) * vx + (lm[334].y - lm[386].y) * vy) / eyeDist;
        const avg = (leftGap + rightGap) / 2;
        return clamp((avg - 0.33) * 6.5, 0, 1);
      }
      case 'blink_hold': {
        if (bs) {
          const blinkAvg =
            ((bs.get('eyeBlinkLeft') ?? 0) + (bs.get('eyeBlinkRight') ?? 0)) / 2;
          return clamp((blinkAvg - 0.22) * 1.4, 0, 1);
        }
        const leftOpen = dist2D(lm[159], lm[145]) / eyeDist;
        const rightOpen = dist2D(lm[386], lm[374]) / eyeDist;
        const avgOpen = (leftOpen + rightOpen) / 2;
        return clamp((0.085 - avgOpen) * 11.0, 0, 1);
      }
    }
  }

  private extractHandSignal(lm: NormalizedLandmark[], signal: HandSignalType): number {
    const wrist = lm[0];
    const middleMcp = lm[9];
    const palmSize = Math.max(0.03, dist2D(wrist, middleMcp));

    switch (signal) {
      case 'index_lift': {
        const lift = (lm[5].y - lm[8].y) / palmSize;
        return clamp((lift - 0.15) * 1.1, 0, 1);
      }
      case 'pinch': {
        const pinchDist = dist2D(lm[4], lm[8]) / palmSize;
        return clamp((0.75 - pinchDist) * 1.8, 0, 1);
      }
      case 'fist': {
        const avgTipDist =
          (dist2D(lm[8], wrist) +
            dist2D(lm[12], wrist) +
            dist2D(lm[16], wrist) +
            dist2D(lm[20], wrist)) /
          (4 * palmSize);
        return clamp(1 - (avgTipDist - 0.8) / 1.0, 0, 1);
      }
      case 'open_palm': {
        const avgTipDist =
          (dist2D(lm[8], wrist) +
            dist2D(lm[12], wrist) +
            dist2D(lm[16], wrist) +
            dist2D(lm[20], wrist)) /
          (4 * palmSize);
        return clamp((avgTipDist - 1.15) / 0.85, 0, 1);
      }
    }
  }

  private drawClear(canvas: HTMLCanvasElement | null, video: HTMLVideoElement): void {
    if (!canvas) return;
    if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
    }
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
  }

  private drawFaceOverlay(
    canvas: HTMLCanvasElement | null,
    video: HTMLVideoElement,
    lm: NormalizedLandmark[]
  ): void {
    if (!canvas) return;
    this.drawClear(canvas, video);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const keyIndices = [33, 263, 1, 13, 14, 61, 291, 105, 334, 159, 386];
    ctx.fillStyle = '#38bdf8';
    for (const idx of keyIndices) {
      const p = lm[idx];
      ctx.beginPath();
      ctx.arc(p.x * canvas.width, p.y * canvas.height, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(lm[33].x * canvas.width, lm[33].y * canvas.height);
    ctx.lineTo(lm[263].x * canvas.width, lm[263].y * canvas.height);
    ctx.stroke();
  }

  private drawHandOverlay(
    canvas: HTMLCanvasElement | null,
    video: HTMLVideoElement,
    lm: NormalizedLandmark[]
  ): void {
    if (!canvas) return;
    this.drawClear(canvas, video);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const connections = [
      [0, 1], [1, 2], [2, 3], [3, 4],
      [0, 5], [5, 6], [6, 7], [7, 8],
      [0, 9], [9, 10], [10, 11], [11, 12],
      [0, 13], [13, 14], [14, 15], [15, 16],
      [0, 17], [17, 18], [18, 19], [19, 20],
    ];
    ctx.strokeStyle = 'rgba(34, 197, 94, 0.8)';
    ctx.lineWidth = 2;
    for (const [a, b] of connections) {
      ctx.beginPath();
      ctx.moveTo(lm[a].x * canvas.width, lm[a].y * canvas.height);
      ctx.lineTo(lm[b].x * canvas.width, lm[b].y * canvas.height);
      ctx.stroke();
    }
    ctx.fillStyle = '#4ade80';
    for (const p of lm) {
      ctx.beginPath();
      ctx.arc(p.x * canvas.width, p.y * canvas.height, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
