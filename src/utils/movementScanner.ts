import type { ABLoopState, PlayerSlot, RoiBox } from '../types/padel';
import { computeScanWindow, seekVideoOnce } from './contactDetector';
import { getDemoPoseForTime } from './demoClips';
import type { MovementSample } from './movement';
import { poseEngine } from './poseEngine';

const SAMPLE_FPS = 15;
const MAX_SAMPLES = 120;

export interface ScanMovementParams {
  video: HTMLVideoElement | null;
  slot: PlayerSlot;
  isDemo: boolean;
  duration: number;
  currentTime: number;
  roi: RoiBox | null;
  abLoop?: Pick<ABLoopState, 'pointA' | 'pointB'>;
}

/**
 * Samples the pose through the rally window (A-B loop if set, the whole clip if short, otherwise
 * six seconds around the playhead), then puts the playhead back where it was.
 */
export async function scanMovement({
  video,
  slot,
  isDemo,
  duration,
  currentTime,
  roi,
  abLoop,
}: ScanMovementParams): Promise<MovementSample[]> {
  const effectiveDuration =
    video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
  const { start, end } = computeScanWindow(currentTime, effectiveDuration, abLoop);
  if (end <= start + 0.1) return [];

  const step = Math.max(1 / SAMPLE_FPS, (end - start) / MAX_SAMPLES);
  const times: number[] = [];
  for (let t = start; t <= end + 1e-6; t += step) times.push(Number(t.toFixed(3)));

  if (isDemo) {
    return times.map((t) => ({ timeSec: t, landmarks: getDemoPoseForTime(slot, t, roi) }));
  }

  if (!video) return [];
  const landmarker = await poseEngine.ensureLoaded();
  if (!landmarker) return [];

  const samples: MovementSample[] = [];
  for (const t of times) {
    await seekVideoOnce(video, t);
    const pose = poseEngine.detectPoseFromVideo(video, roi);
    samples.push({
      timeSec: t,
      landmarks: pose?.landmarks ?? null,
      worldLandmarks: pose?.worldLandmarks ?? null,
      aspectRatio: pose?.aspectRatio ?? null,
    });
  }
  await seekVideoOnce(video, currentTime);
  return samples;
}
