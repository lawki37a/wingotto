import type { CueTone, Handedness, NormalizedLandmark } from '../types/padel';
import { extractBiomechanics, MIN_VISIBILITY, POSE_LANDMARK, toIsotropic } from './biomechanics';

export interface MovementSample {
  timeSec: number;
  landmarks: NormalizedLandmark[] | null;
  worldLandmarks?: NormalizedLandmark[] | null;
  aspectRatio?: number | null;
}

export interface MovementSummary {
  /** Seconds of video covered by usable samples */
  durationSec: number;
  usableSamples: number;
  /** Average knee angle across the clip (lower = playing lower) */
  avgKneeBend: number | null;
  /** Deepest knee angle reached */
  lowestKneeBend: number | null;
  /** Average distance between the ankles, in shoulder widths */
  avgStanceWidth: number | null;
  /** How much the hips move, in torso lengths per second (more = busier feet) */
  footworkActivity: number | null;
  /** Small two-footed hops detected (split steps), and when they happened */
  splitStepTimes: number[];
}

const vis = (lm: NormalizedLandmark | undefined): lm is NormalizedLandmark =>
  !!lm && (typeof lm.visibility !== 'number' || lm.visibility >= MIN_VISIBILITY);

function round(n: number, digits: number): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export interface FramePoints {
  t: number;
  hipX: number;
  hipY: number;
  torso: number;
  leftAnkleY: number;
  rightAnkleY: number;
}

function framePoints(sample: MovementSample): FramePoints | null {
  if (!sample.landmarks || sample.landmarks.length < 29) return null;
  const lm = toIsotropic(sample.landmarks, sample.aspectRatio);
  const ls = lm[POSE_LANDMARK.LEFT_SHOULDER];
  const rs = lm[POSE_LANDMARK.RIGHT_SHOULDER];
  const lh = lm[POSE_LANDMARK.LEFT_HIP];
  const rh = lm[POSE_LANDMARK.RIGHT_HIP];
  const la = lm[POSE_LANDMARK.LEFT_ANKLE];
  const ra = lm[POSE_LANDMARK.RIGHT_ANKLE];
  if (![ls, rs, lh, rh, la, ra].every(vis)) return null;
  const hipX = (lh.x + rh.x) / 2;
  const hipY = (lh.y + rh.y) / 2;
  const torso = Math.hypot((ls.x + rs.x) / 2 - hipX, (ls.y + rs.y) / 2 - hipY);
  if (torso < 1e-3) return null;
  return { t: sample.timeSec, hipX, hipY, torso, leftAnkleY: la.y, rightAnkleY: ra.y };
}

function stanceWidth(sample: MovementSample): number | null {
  const src =
    sample.worldLandmarks && sample.worldLandmarks.length >= 29
      ? sample.worldLandmarks
      : sample.landmarks
        ? toIsotropic(sample.landmarks, sample.aspectRatio)
        : null;
  if (!src) return null;
  const ls = src[POSE_LANDMARK.LEFT_SHOULDER];
  const rs = src[POSE_LANDMARK.RIGHT_SHOULDER];
  const la = src[POSE_LANDMARK.LEFT_ANKLE];
  const ra = src[POSE_LANDMARK.RIGHT_ANKLE];
  const imageVis = sample.landmarks;
  const ok = (i: number, p: NormalizedLandmark | undefined) =>
    !!p && vis(imageVis?.[i] ?? p);
  if (
    !ok(POSE_LANDMARK.LEFT_SHOULDER, ls) ||
    !ok(POSE_LANDMARK.RIGHT_SHOULDER, rs) ||
    !ok(POSE_LANDMARK.LEFT_ANKLE, la) ||
    !ok(POSE_LANDMARK.RIGHT_ANKLE, ra)
  ) {
    return null;
  }
  const d3 = (a: NormalizedLandmark, b: NormalizedLandmark) =>
    Math.hypot(a.x - b.x, a.y - b.y, (a.z ?? 0) - (b.z ?? 0));
  // Ignore depth for image coordinates (their z is only a rough guess)
  const d2 = (a: NormalizedLandmark, b: NormalizedLandmark) => Math.hypot(a.x - b.x, a.y - b.y);
  const dist = src === sample.worldLandmarks ? d3 : d2;
  const shoulders = dist(ls, rs);
  if (shoulders < 1e-3) return null;
  return dist(la, ra) / shoulders;
}

/**
 * Finds split steps: moments where both feet leave the ground together for a short hop.
 * A foot counts as lifted when it is above where it stood both just before and just after
 * (so walking toward or away from the camera, which shifts feet on screen, doesn't count).
 */
export function detectSplitSteps(
  frames: FramePoints[],
  liftThreshold = 0.07,
  windowSec = 0.3
): number[] {
  const events: number[] = [];
  let inHop = false;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const before = frames.filter((g) => g.t >= f.t - windowSec && g.t < f.t);
    const after = frames.filter((g) => g.t > f.t && g.t <= f.t + windowSec);
    if (before.length === 0 || after.length === 0) {
      inHop = false;
      continue;
    }
    const torso = median([...before, f, ...after].map((g) => g.torso));
    // Ground = lowest point on screen (largest y) each ankle reached on each side
    const lift = (key: 'leftAnkleY' | 'rightAnkleY') =>
      (Math.min(Math.max(...before.map((g) => g[key])), Math.max(...after.map((g) => g[key]))) -
        f[key]) /
      torso;
    const bothUp = lift('leftAnkleY') > liftThreshold && lift('rightAnkleY') > liftThreshold;
    if (bothUp && !inHop) events.push(round(f.t, 2));
    inHop = bothUp;
  }
  return events;
}

/**
 * Summarises how a player moves over a stretch of video.
 */
export function analyzeMovement(samples: MovementSample[], handedness: Handedness): MovementSummary {
  const sorted = [...samples].sort((a, b) => a.timeSec - b.timeSec);
  const frames = sorted.map(framePoints).filter((f): f is FramePoints => f !== null);

  const knees: number[] = [];
  const stances: number[] = [];
  for (const s of sorted) {
    const metrics = extractBiomechanics(s.landmarks, handedness, {
      worldLandmarks: s.worldLandmarks,
      aspectRatio: s.aspectRatio,
    });
    if (metrics.kneeBend !== null) knees.push(metrics.kneeBend);
    const w = stanceWidth(s);
    if (w !== null) stances.push(w);
  }

  let footworkActivity: number | null = null;
  if (frames.length >= 2) {
    let travel = 0;
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1];
      const b = frames[i];
      const torso = (a.torso + b.torso) / 2;
      travel += Math.hypot(b.hipX - a.hipX, b.hipY - a.hipY) / torso;
    }
    const span = frames[frames.length - 1].t - frames[0].t;
    footworkActivity = span > 0 ? round(travel / span, 2) : null;
  }

  return {
    durationSec: frames.length >= 2 ? round(frames[frames.length - 1].t - frames[0].t, 2) : 0,
    usableSamples: frames.length,
    avgKneeBend: knees.length ? Math.round(knees.reduce((a, b) => a + b, 0) / knees.length) : null,
    lowestKneeBend: knees.length ? Math.min(...knees) : null,
    avgStanceWidth: stances.length
      ? round(stances.reduce((a, b) => a + b, 0) / stances.length, 2)
      : null,
    footworkActivity,
    splitStepTimes: frames.length >= 5 ? detectSplitSteps(frames) : [],
  };
}

export interface MovementCue {
  id: 'height' | 'stance' | 'feet' | 'split';
  headline: string;
  tone: CueTone;
}

/**
 * Turns two movement summaries into plain-language footwork advice.
 */
export function compareMovement(my: MovementSummary, pro: MovementSummary): MovementCue[] {
  const cues: MovementCue[] = [];

  if (my.avgKneeBend !== null && pro.avgKneeBend !== null) {
    const d = my.avgKneeBend - pro.avgKneeBend;
    cues.push(
      d > 8
        ? { id: 'height', headline: `You play ${d}° taller on average. Stay lower between shots`, tone: 'adjust' }
        : { id: 'height', headline: 'Playing height matches the pro', tone: 'good' }
    );
  }

  if (my.avgStanceWidth !== null && pro.avgStanceWidth !== null) {
    const ratio = my.avgStanceWidth / pro.avgStanceWidth;
    cues.push(
      ratio < 0.8
        ? { id: 'stance', headline: 'Feet closer together than the pro. Widen your base for balance', tone: 'adjust' }
        : ratio > 1.3
          ? { id: 'stance', headline: 'Stance wider than the pro. It can slow your first step', tone: 'adjust' }
          : { id: 'stance', headline: 'Stance width matches the pro', tone: 'good' }
    );
  }

  if (my.footworkActivity !== null && pro.footworkActivity !== null && pro.footworkActivity > 0) {
    const ratio = my.footworkActivity / pro.footworkActivity;
    cues.push(
      ratio < 0.7
        ? { id: 'feet', headline: 'Your feet are quieter than the pro’s. Keep adjusting with small steps', tone: 'adjust' }
        : { id: 'feet', headline: 'Footwork activity matches the pro', tone: 'good' }
    );
  }

  if (pro.splitStepTimes.length > 0 || my.splitStepTimes.length > 0) {
    cues.push(
      my.splitStepTimes.length < pro.splitStepTimes.length
        ? {
            id: 'split',
            headline: `Pro split-steps ${pro.splitStepTimes.length}×, you ${my.splitStepTimes.length}×. Hop as the opponent hits`,
            tone: 'adjust',
          }
        : { id: 'split', headline: 'Split steps as often as the pro', tone: 'good' }
    );
  }

  return cues;
}
