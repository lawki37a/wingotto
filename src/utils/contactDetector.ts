import type { ABLoopState, Handedness, NormalizedLandmark, PlayerSlot, RoiBox } from '../types/padel';
import { extractBiomechanics, POSE_LANDMARK, type ExtractOptions } from './biomechanics';
import { getDemoPoseForTime } from './demoClips';
import { poseEngine } from './poseEngine';

export interface ContactSample {
  timeSec: number;
  score: number;
}

/**
 * Computes the optimal time window to scan for peak swing/contact without stalling on 60+ min videos.
 */
export function computeScanWindow(
  currentTime: number,
  duration: number,
  abLoop?: Pick<ABLoopState, 'pointA' | 'pointB'>
): { start: number; end: number } {
  const safeDur = Number.isFinite(duration) && duration > 0 ? duration : 0;
  if (safeDur <= 0) return { start: 0, end: 0 };

  if (
    abLoop &&
    abLoop.pointA !== null &&
    abLoop.pointB !== null &&
    abLoop.pointB > abLoop.pointA + 0.1
  ) {
    return {
      start: Math.max(0, Math.min(safeDur, abLoop.pointA)),
      end: Math.max(0, Math.min(safeDur, abLoop.pointB)),
    };
  }

  if (safeDur <= 12) {
    return { start: 0, end: safeDur };
  }

  // For long match recordings, scan a focused 6-second rally window around the current timestamp
  const start = Math.max(0, currentTime - 3);
  const end = Math.min(safeDur, Math.max(start + 6, currentTime + 3));
  return { start, end };
}

/**
 * Pure biomechanical contact-frame scorer: peaks where the racket wrist extends furthest
 * in front of the lead shoulder during active swing motion and athletic stance loading.
 */
export function scoreContactFrame(
  landmarks: NormalizedLandmark[] | null,
  prevLandmarks: NormalizedLandmark[] | null,
  handedness: Handedness,
  options: ExtractOptions = {}
): number {
  if (!landmarks || landmarks.length < 29) return Number.NEGATIVE_INFINITY;

  const metrics = extractBiomechanics(landmarks, handedness, options);
  const contactCm = metrics.contactPointCm;
  if (contactCm === null) return Number.NEGATIVE_INFINITY;

  const wristIdx =
    handedness === 'right' ? POSE_LANDMARK.RIGHT_WRIST : POSE_LANDMARK.LEFT_WRIST;

  let swingVelocityBonus = 0;
  if (prevLandmarks && prevLandmarks[wristIdx] && landmarks[wristIdx]) {
    const aspect = options.aspectRatio && options.aspectRatio > 0 ? options.aspectRatio : 1;
    const dx = (landmarks[wristIdx].x - prevLandmarks[wristIdx].x) * aspect;
    const dy = landmarks[wristIdx].y - prevLandmarks[wristIdx].y;
    swingVelocityBonus = Math.min(18, Math.hypot(dx, dy) * 140);
  }

  // Deeper knee flexion slightly rewards athletic impact moments over upright standing frames
  const stanceBonus =
    metrics.kneeBend !== null ? Math.max(0, (175 - metrics.kneeBend) * 0.12) : 0;

  return contactCm * 1.35 + swingVelocityBonus + stanceBonus;
}

/**
 * Picks the highest-scoring contact timestamp from a sequence of evaluated samples.
 */
export function findPeakContactTimestamp(samples: ContactSample[]): number | null {
  let best: ContactSample | null = null;
  for (const s of samples) {
    if (!Number.isFinite(s.score)) continue;
    if (!best || s.score > best.score) {
      best = s;
    }
  }
  return best ? Number(best.timeSec.toFixed(3)) : null;
}

export function seekVideoOnce(video: HTMLVideoElement, targetSec: number): Promise<void> {
  return new Promise((resolve) => {
    if (Math.abs(video.currentTime - targetSec) < 0.005) {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      video.removeEventListener('seeked', finish);
      resolve();
    };
    video.addEventListener('seeked', finish, { once: true });
    video.currentTime = targetSec;
    setTimeout(finish, 350);
  });
}

export interface DetectPeakContactParams {
  video: HTMLVideoElement | null;
  slot: PlayerSlot;
  isDemo: boolean;
  duration: number;
  currentTime: number;
  roi: RoiBox | null;
  handedness: Handedness;
  abLoop?: Pick<ABLoopState, 'pointA' | 'pointB'>;
}

/**
 * Scans the active rally window of a video to automatically locate the peak swing/contact frame.
 */
export async function detectPeakContactInVideo({
  video,
  slot,
  isDemo,
  duration,
  currentTime,
  roi,
  handedness,
  abLoop,
}: DetectPeakContactParams): Promise<number | null> {
  const effectiveDuration =
    video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;

  const { start, end } = computeScanWindow(currentTime, effectiveDuration, abLoop);
  if (end <= start + 0.05) return currentTime;

  const samples: ContactSample[] = [];
  let prevLandmarks: NormalizedLandmark[] | null = null;

  if (isDemo) {
    const steps = 36;
    for (let i = 0; i <= steps; i++) {
      const t = start + ((end - start) * i) / steps;
      const lm = getDemoPoseForTime(slot, t, roi);
      const score = scoreContactFrame(lm, prevLandmarks, handedness);
      samples.push({ timeSec: t, score });
      prevLandmarks = lm;
    }
    return findPeakContactTimestamp(samples);
  }

  if (!video) return null;
  const landmarker = await poseEngine.ensureLoaded();
  if (!landmarker) return null;

  const steps = 20;
  for (let i = 0; i <= steps; i++) {
    const t = start + ((end - start) * i) / steps;
    await seekVideoOnce(video, t);
    const pose = poseEngine.detectPoseFromVideo(video, roi);
    const lm = pose?.landmarks ?? null;
    const score = scoreContactFrame(lm, prevLandmarks, handedness, {
      worldLandmarks: pose?.worldLandmarks ?? null,
      aspectRatio: pose?.aspectRatio ?? null,
    });
    samples.push({ timeSec: t, score });
    prevLandmarks = lm;
  }

  return findPeakContactTimestamp(samples);
}
