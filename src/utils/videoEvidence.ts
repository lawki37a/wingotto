import type { Handedness, NormalizedLandmark, RoiBox } from '../types/padel';
import { extractBiomechanics, POSE_LANDMARK as P } from './biomechanics';
import { poseEngine } from './poseEngine';
import { hasEvidence } from './review';

function decoded(video: HTMLVideoElement, event: 'loadeddata' | 'seeked', signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener(event, done);
      video.removeEventListener('error', fail);
      signal?.removeEventListener('abort', fail);
    };
    const fail = () => {
      cleanup();
      reject(new Error('Bild konnte nicht geladen werden.'));
    };
    const done = () => {
      if (video.readyState < 2 || video.seeking) return;
      cleanup();
      resolve();
    };
    const timer = setTimeout(fail, 7000);
    video.addEventListener(event, done);
    video.addEventListener('error', fail);
    signal?.addEventListener('abort', fail, { once: true });
    if (signal?.aborted) fail();
  });
}

export async function seekDecoded(video: HTMLVideoElement, time: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const maxTime = Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.01) : time;
  const t = Math.min(Math.max(0, time), maxTime);
  if (!video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - t) < 0.0001) return;
  const ready = decoded(video, 'seeked', signal);
  video.currentTime = t;
  await ready;
  if (Math.abs(video.currentTime - t) > 0.1) throw new Error('Andere Position gewählt.');
}

/** No background seek ever advances the player's visible video. */
export async function withReader<T>(
  url: string,
  work: (video: HTMLVideoElement) => Promise<T>,
  signal?: AbortSignal
) {
  signal?.throwIfAborted();
  const video = document.createElement('video');
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.setAttribute('muted', '');
  video.setAttribute('playsinline', '');
  video.preload = 'auto';
  try {
    const ready = decoded(video, 'loadeddata', signal);
    video.src = url;
    video.load();
    await ready;
    return await work(video);
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

export function previewFrames(url: string, time: number, crop: RoiBox | null, signal: AbortSignal) {
  return withReader(
    url,
    async (video) => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d')!;
      const { x, y, width, height } = crop ?? { x: 0, y: 0, width: 1, height: 1 };
      const w = video.videoWidth,
        h = video.videoHeight;
      const scale = 320 / Math.max(w * width, h * height);
      canvas.width = Math.round(w * width * scale);
      canvas.height = Math.round(h * height * scale);
      const frames = [];
      for (const t of [Math.max(0, time - 0.08), time, Math.min(video.duration, time + 0.08)]) {
        await seekDecoded(video, t, signal);
        ctx.drawImage(video, x * w, y * h, width * w, height * h, 0, 0, canvas.width, canvas.height);
        frames.push({ time: t, url: canvas.toDataURL('image/jpeg', 0.84) });
      }
      return frames;
    },
    signal
  );
}

// Conservative movement check. It rejects a still pose, it does not detect a ball.
export function armMoved(a: NormalizedLandmark[], b: NormalizedLandmark[], hand: Handedness, aspect: number) {
  const wrist = hand === 'right' ? P.RIGHT_WRIST : P.LEFT_WRIST;
  const shoulder = hand === 'right' ? P.RIGHT_SHOULDER : P.LEFT_SHOULDER;
  const hip = hand === 'right' ? P.RIGHT_HIP : P.LEFT_HIP;
  if ([a, b].some((lm) => [wrist, shoulder, hip].some((i) => !lm[i] || (lm[i].visibility ?? 1) < 0.3)))
    return false;
  const torso = Math.hypot((a[hip].x - a[shoulder].x) * aspect, a[hip].y - a[shoulder].y);
  const dx = a[wrist].x - a[shoulder].x - (b[wrist].x - b[shoulder].x);
  const dy = a[wrist].y - a[shoulder].y - (b[wrist].y - b[shoulder].y);
  return torso > 0.025 && Math.hypot(dx * aspect, dy) > 0.18 * torso;
}

export async function checkContact(
  video: HTMLVideoElement,
  time: number,
  crop: RoiBox | null,
  hand: Handedness,
  signal: AbortSignal
) {
  if (!(await poseEngine.ensureLoaded()))
    throw new Error('Modell fehlt. Du kannst das Video manuell prüfen.');
  signal.throwIfAborted();
  if (video.seeking || !video.paused || video.readyState < 2 || Math.abs(time - video.currentTime) > 0.005)
    throw new Error('Video pausieren und Bild erneut wählen.');
  const pose = poseEngine.detectPoseFromVideo(video, crop);
  const metrics = extractBiomechanics(pose?.landmarks, hand, pose ?? {});
  if (!pose || !hasEvidence(metrics))
    throw new Error('Schlagarm nicht klar sichtbar. Ziehe über „Spieler“ einen Rahmen um den ganzen Körper.');
  const moving = await withReader(
    video.currentSrc,
    async (reader) => {
      for (const t of [time - 0.22, time + 0.22]) {
        if (t < 0 || t >= reader.duration) continue;
        await seekDecoded(reader, t, signal);
        const near = poseEngine.detectPoseFromVideo(reader, crop);
        if (near && armMoved(pose.landmarks, near.landmarks, hand, pose.aspectRatio)) return true;
      }
      return false;
    },
    signal
  );
  if (!moving)
    throw new Error('Keine klare Armbewegung. Wähle den Ballkontakt oder prüfe die Szene manuell.');
  return metrics;
}
