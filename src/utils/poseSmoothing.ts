import type { NormalizedLandmark } from '../types/padel';

/** Largest time gap (seconds) still treated as continuous playback. Bigger jumps reset smoothing. */
export const MAX_SMOOTHING_GAP_SEC = 0.25;
/** Weight of the newest frame. Lower = smoother but laggier. */
export const DEFAULT_SMOOTHING_ALPHA = 0.55;

export interface SmoothingState {
  timeSec: number;
  landmarks: NormalizedLandmark[];
  worldLandmarks: NormalizedLandmark[] | null;
}

function blend(
  prev: NormalizedLandmark[],
  next: NormalizedLandmark[],
  alpha: number
): NormalizedLandmark[] {
  if (prev.length !== next.length) return next;
  return next.map((n, i) => {
    const p = prev[i];
    const mix = (a: number | undefined, b: number | undefined) =>
      typeof a === 'number' && typeof b === 'number' ? a + (b - a) * alpha : b;
    return {
      x: p.x + (n.x - p.x) * alpha,
      y: p.y + (n.y - p.y) * alpha,
      z: mix(p.z, n.z),
      visibility: n.visibility,
    };
  });
}

/**
 * Exponentially smooths joint positions between consecutive frames so the angles stop jumping
 * several degrees frame to frame. Seeks, rewinds and long gaps reset to the raw detection.
 */
export function smoothPose(
  prev: SmoothingState | null,
  timeSec: number,
  landmarks: NormalizedLandmark[],
  worldLandmarks: NormalizedLandmark[] | null,
  alpha = DEFAULT_SMOOTHING_ALPHA
): SmoothingState {
  const dt = prev ? timeSec - prev.timeSec : Number.POSITIVE_INFINITY;
  if (!prev || dt <= 0 || dt > MAX_SMOOTHING_GAP_SEC) {
    return { timeSec, landmarks, worldLandmarks };
  }
  return {
    timeSec,
    landmarks: blend(prev.landmarks, landmarks, alpha),
    worldLandmarks:
      prev.worldLandmarks && worldLandmarks
        ? blend(prev.worldLandmarks, worldLandmarks, alpha)
        : worldLandmarks,
  };
}
