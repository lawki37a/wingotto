import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { NormalizedLandmark, PoseEngineStatus, RoiBox } from '../types/padel';
import { mapCroppedLandmarksToFullFrame } from './biomechanics';
import { POSE_MODEL_URL, resolveAppAssetUrl } from './offlineStatus';

const DEFAULT_MODEL_URL = POSE_MODEL_URL;

function getLocalWasmPath(): string {
  if (typeof window === 'undefined') return './mediapipe/wasm';
  return resolveAppAssetUrl('mediapipe/wasm', window.location.href);
}

const MAX_INFERENCE_DIM = 512;

export interface DetectedPose {
  landmarks: NormalizedLandmark[];
  worldLandmarks: NormalizedLandmark[] | null;
  aspectRatio: number;
}

class PadelPoseEngine {
  private landmarker: PoseLandmarker | null = null;
  private initPromise: Promise<PoseLandmarker | null> | null = null;
  private status: PoseEngineStatus = 'idle';
  private cropCanvas: HTMLCanvasElement | null = null;
  private cropCtx: CanvasRenderingContext2D | null = null;
  private listeners = new Set<(status: PoseEngineStatus) => void>();

  getStatus(): PoseEngineStatus {
    return this.status;
  }

  subscribe(listener: (status: PoseEngineStatus) => void): () => void {
    this.listeners.add(listener);
    listener(this.status);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setStatus(next: PoseEngineStatus) {
    this.status = next;
    for (const fn of this.listeners) {
      fn(next);
    }
  }

  async ensureLoaded(): Promise<PoseLandmarker | null> {
    if (this.landmarker) return this.landmarker;
    if (this.initPromise) return this.initPromise;

    this.setStatus('loading');
    this.initPromise = (async () => {
      try {
        const vision = await FilesetResolver.forVisionTasks(getLocalWasmPath());
        let landmarker: PoseLandmarker;
        try {
          landmarker = await PoseLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: DEFAULT_MODEL_URL,
              delegate: 'GPU',
            },
            runningMode: 'IMAGE',
            numPoses: 1,
            minPoseDetectionConfidence: 0.4,
            minPosePresenceConfidence: 0.4,
            minTrackingConfidence: 0.4,
          });
        } catch {
          // Graceful CPU fallback when WebGL/GPU delegate is unavailable (e.g., headless or older mobile)
          landmarker = await PoseLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: DEFAULT_MODEL_URL,
              delegate: 'CPU',
            },
            runningMode: 'IMAGE',
            numPoses: 1,
            minPoseDetectionConfidence: 0.4,
            minPosePresenceConfidence: 0.4,
            minTrackingConfidence: 0.4,
          });
        }
        this.landmarker = landmarker;
        this.setStatus('ready');
        return landmarker;
      } catch {
        this.setStatus('offline-fallback');
        this.initPromise = null;
        return null;
      }
    })();

    return this.initPromise;
  }

  /**
   * Runs pose detection on a single video frame, cropping strictly to the selected ROI box if set.
   * Returns normalized full-frame landmarks [0..1] or null if no pose was detected.
   */
  detectFromVideo(
    video: HTMLVideoElement,
    roi: RoiBox | null
  ): NormalizedLandmark[] | null {
    return this.detectPoseFromVideo(video, roi)?.landmarks ?? null;
  }

  /**
   * Like detectFromVideo, but also returns MediaPipe's 3D world landmarks (metres, hip-centred)
   * and the frame aspect ratio, which give camera-independent joint angles.
   */
  detectPoseFromVideo(video: HTMLVideoElement, roi: RoiBox | null): DetectedPose | null {
    if (!this.landmarker) return null;
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }

    const vw = video.videoWidth;
    const vh = video.videoHeight;

    const sx = roi ? Math.round(roi.x * vw) : 0;
    const sy = roi ? Math.round(roi.y * vh) : 0;
    const sw = roi ? Math.max(16, Math.round(roi.width * vw)) : vw;
    const sh = roi ? Math.max(16, Math.round(roi.height * vh)) : vh;

    const scale = Math.min(1, MAX_INFERENCE_DIM / Math.max(sw, sh));
    const dw = Math.max(16, Math.round(sw * scale));
    const dh = Math.max(16, Math.round(sh * scale));

    if (!this.cropCanvas) {
      this.cropCanvas = document.createElement('canvas');
      this.cropCtx = this.cropCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (!this.cropCtx) return null;

    if (this.cropCanvas.width !== dw || this.cropCanvas.height !== dh) {
      this.cropCanvas.width = dw;
      this.cropCanvas.height = dh;
    }

    this.cropCtx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);

    try {
      const result = this.landmarker.detect(this.cropCanvas);
      const pose = result.landmarks?.[0];
      if (!pose || pose.length === 0) return null;

      const normalized: NormalizedLandmark[] = pose.map((pt) => ({
        x: pt.x,
        y: pt.y,
        z: pt.z,
        visibility: pt.visibility,
      }));

      const world = result.worldLandmarks?.[0];
      const worldLandmarks: NormalizedLandmark[] | null =
        world && world.length > 0
          ? world.map((pt, i) => ({
              x: pt.x,
              y: pt.y,
              z: pt.z,
              visibility: pt.visibility ?? pose[i]?.visibility,
            }))
          : null;

      return {
        landmarks: mapCroppedLandmarksToFullFrame(normalized, roi),
        worldLandmarks,
        aspectRatio: vw / vh,
      };
    } catch {
      return null;
    }
  }
}

export const poseEngine = new PadelPoseEngine();
