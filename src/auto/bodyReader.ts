import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { NormalizedLandmark, RoiBox } from '../types/padel';
import { mapCroppedLandmarksToFullFrame } from '../utils/biomechanics';
import { POSE_MODEL_URL, resolveAppAssetUrl } from '../utils/offlineStatus';
import { bodyFits, cropAround } from './follow';

/** Reads the body of one chosen person, also when that person is small or stands near others. */

export interface Body {
  landmarks: NormalizedLandmark[];
  worldLandmarks: NormalizedLandmark[];
}

let reader: Promise<PoseLandmarker> | null = null;
let canvas: HTMLCanvasElement | null = null;
const SIZE = 384;
/**
 * Room around the person, and how much picture is left at the sides; the rest is painted grey. The
 * first view keeps a stretched arm, the narrow ones cut away a neighbour who would be read instead.
 */
const VIEWS = [
  [0.8, 0.25],
  [0.35, 0.12],
  [0.8, 0.12],
] as const;

export function loadBodyReader(): Promise<PoseLandmarker> {
  reader ??= (async () => {
    const vision = await FilesetResolver.forVisionTasks(
      resolveAppAssetUrl('mediapipe/wasm', window.location.href)
    );
    const create = (delegate: 'GPU' | 'CPU') =>
      PoseLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: POSE_MODEL_URL, delegate },
        runningMode: 'IMAGE',
        numPoses: 1,
        minPoseDetectionConfidence: 0.15,
        minPosePresenceConfidence: 0.15,
      });
    return create('GPU').catch(() => create('CPU'));
  })();
  reader.catch(() => {
    reader = null;
  });
  return reader;
}

/** Low confidence limits find far players; bodyFits then rejects poses that are not this person. */
export async function readBody(frame: HTMLCanvasElement, box: RoiBox, tries = 2): Promise<Body | null> {
  const model = await loadBodyReader();
  const vw = frame.width;
  const vh = frame.height;
  canvas ??= document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  canvas.width = canvas.height = SIZE;
  ctx.imageSmoothingQuality = 'high';
  for (const [pad, side] of VIEWS.slice(0, tries)) {
    const r = cropAround(box, vw / vh, pad);
    // Square on screen even at the frame edge, so angles are not skewed.
    const k = SIZE / Math.max(r.width * vw, r.height * vh);
    const w = r.width * vw * k;
    const h = r.height * vh * k;
    ctx.fillStyle = '#777';
    ctx.fillRect(0, 0, SIZE, SIZE);
    const reach = box.height * side;
    const x0 = Math.max(r.x, box.x - (reach * vh) / vw);
    const x1 = Math.min(r.x + r.width, box.x + box.width + (reach * vh) / vw);
    const y0 = Math.max(r.y, box.y - Math.max(reach, box.height * 0.15));
    const y1 = Math.min(r.y + r.height, box.y + box.height * 1.15);
    ctx.drawImage(
      frame,
      x0 * vw,
      y0 * vh,
      (x1 - x0) * vw,
      (y1 - y0) * vh,
      (x0 - r.x) * vw * k,
      (y0 - r.y) * vh * k,
      (x1 - x0) * vw * k,
      (y1 - y0) * vh * k
    );
    const result = model.detect(canvas);
    for (let i = 0; i < result.landmarks.length; i++) {
      const lm = mapCroppedLandmarksToFullFrame(
        result.landmarks[i].map((p) => ({ x: (p.x * SIZE) / w, y: (p.y * SIZE) / h, z: p.z, visibility: p.visibility })),
        r
      );
      if (bodyFits(lm, box)) return { landmarks: lm, worldLandmarks: result.worldLandmarks[i] };
    }
  }
  return null;
}
