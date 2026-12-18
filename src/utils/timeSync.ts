import type { ABLoopState } from '../types/padel';

export const DEFAULT_FPS = 30;
export const FRAME_STEP_SECONDS = 1 / DEFAULT_FPS;

/**
 * Clamps a timestamp safely inside [0, duration].
 */
export function clampTime(time: number, duration: number): number {
  if (!Number.isFinite(time) || time < 0) return 0;
  if (!Number.isFinite(duration) || duration <= 0) return Math.max(0, time);
  return Math.min(duration, Math.max(0, time));
}

/**
 * Formats seconds into mm:ss or mm:ss.cc (centiseconds) with optional hours for 60+ min videos.
 */
export function formatTimestamp(seconds: number, includeSubseconds = true): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalSeconds = Math.floor(safe);
  const hours = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const centis = Math.min(99, Math.round((safe - totalSeconds) * 100));

  const pad = (n: number) => String(n).padStart(2, '0');
  const base =
    hours > 0 ? `${hours}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;

  if (!includeSubseconds) return base;
  return `${base}.${pad(centis)}`;
}

/**
 * Parses user timestamp text such as "mm:ss", "h:mm:ss", "mm:ss.5", or raw seconds "95".
 * Returns null if invalid.
 */
export function parseTimestampInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Raw numeric seconds (e.g. "42" or "42.5")
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const val = Number(trimmed);
    return Number.isFinite(val) && val >= 0 ? val : null;
  }

  const parts = trimmed.split(':');
  if (parts.length !== 2 && parts.length !== 3) return null;

  if (parts.length === 2) {
    const [mStr, sStr] = parts;
    if (!/^\d+$/.test(mStr) || !/^\d+(\.\d+)?$/.test(sStr)) return null;
    const mins = Number(mStr);
    const secs = Number(sStr);
    if (secs >= 60) return null;
    return mins * 60 + secs;
  }

  const [hStr, mStr, sStr] = parts;
  if (!/^\d+$/.test(hStr) || !/^\d+$/.test(mStr) || !/^\d+(\.\d+)?$/.test(sStr)) return null;
  const hours = Number(hStr);
  const mins = Number(mStr);
  const secs = Number(sStr);
  if (mins >= 60 || secs >= 60) return null;
  return hours * 3600 + mins * 60 + secs;
}

/**
 * Steps by an integer number of frames at the specified FPS (default 30fps).
 */
export function stepFrame(
  currentTime: number,
  frameDelta: number,
  duration: number,
  fps = DEFAULT_FPS
): number {
  const currentFrame = Math.round(currentTime * fps);
  const nextTime = (currentFrame + frameDelta) / fps;
  return clampTime(Number(nextTime.toFixed(4)), duration);
}

/**
 * Nudges a video timestamp by a floating-point second offset (e.g. -0.5s or +0.5s).
 */
export function nudgeTime(
  currentTime: number,
  deltaSeconds: number,
  duration: number
): number {
  return clampTime(Number((currentTime + deltaSeconds).toFixed(4)), duration);
}

/**
 * Evaluates whether an active A-B loop boundary has been reached and computes synced jump targets.
 */
export function evaluateABLoopReset(
  myTime: number,
  proTime: number,
  abLoop: ABLoopState
): { shouldLoop: boolean; myTarget: number; proTarget: number } {
  if (
    !abLoop.enabled ||
    abLoop.pointA === null ||
    abLoop.pointB === null ||
    abLoop.pointB <= abLoop.pointA + 0.05
  ) {
    return { shouldLoop: false, myTarget: myTime, proTarget: proTime };
  }

  if (myTime >= abLoop.pointB) {
    return {
      shouldLoop: true,
      myTarget: abLoop.pointA,
      proTarget: abLoop.proPointA !== null ? abLoop.proPointA : proTime,
    };
  }

  return { shouldLoop: false, myTarget: myTime, proTarget: proTime };
}
