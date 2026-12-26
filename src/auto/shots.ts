import type { Handedness, NormalizedLandmark, RoiBox } from '../types/padel';
import { calculateContactPointCm3D, calculateJointAngle3D, POSE_LANDMARK as P } from '../utils/biomechanics';

/** Finds swings in the followed body, names the shot and measures it. The ball itself is not seen. */

export interface BodySample {
  time: number;
  landmarks: NormalizedLandmark[] | null;
  /** 3D joints in metres, independent of where the camera stands */
  world: NormalizedLandmark[] | null;
  aspect: number;
}

export type ShotKind = 'groundstroke' | 'volley' | 'overhead' | 'serve';
export type Side = 'forehand' | 'backhand';

export interface ShotMeasures {
  /** Deepest average knee angle in the half second up to contact; lower = deeper */
  knee: number | null;
  /** Arm angle at contact; 180 = straight */
  elbow: number | null;
  /** Hand height at contact in torso lengths above the shoulders */
  height: number | null;
  /** Distance between the feet at contact, in shoulder widths */
  stance: number | null;
  /** Hand in front of the hitting shoulder at contact, in cm */
  front: number | null;
  /** Path of the hand in the half second up to contact, in torso lengths */
  swing: number | null;
  /** Racket hand height shortly after the shot, in torso lengths above the hips */
  ready: number | null;
}

export interface Shot {
  time: number;
  kind: ShotKind;
  side: Side;
  /** Hand travel around contact in torso lengths: how clear the swing was */
  reach: number;
  measures: ShotMeasures;
  /** Set when the clip runs in slow motion: this many times slower than real */
  slow?: number;
  /** Part of the picture with the player during this shot, for the zoomed replay */
  view: RoiBox;
}

interface Point {
  time: number;
  /** Racket hand relative to the hips, in torso lengths. y up. */
  x: number;
  y: number;
  hipX: number;
  torso: number;
}

/** Bridges short gaps, such as another player crossing in front, with a straight line. */
export function fillGaps(samples: BodySample[], maxGap = 0.28): BodySample[] {
  const mix = (a: NormalizedLandmark[], b: NormalizedLandmark[], k: number) =>
    a.map((p, i) => ({
      x: p.x + (b[i].x - p.x) * k,
      y: p.y + (b[i].y - p.y) * k,
      z: (p.z ?? 0) + ((b[i].z ?? 0) - (p.z ?? 0)) * k,
      visibility: Math.min(p.visibility ?? 1, b[i].visibility ?? 1),
    }));
  return samples.map((s, i) => {
    if (s.landmarks) return s;
    const a = samples.slice(0, i).reverse().find((q) => q.landmarks);
    const b = samples.slice(i + 1).find((q) => q.landmarks);
    if (!a || !b || b.time - a.time > maxGap) return s;
    const k = (s.time - a.time) / (b.time - a.time);
    return {
      ...s,
      landmarks: mix(a.landmarks!, b.landmarks!, k),
      world: a.world && b.world ? mix(a.world, b.world, k) : null,
    };
  });
}

const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];

/** Body size on screen barely changes within a second, while a bent torso looks short. */
function handPath(samples: BodySample[], hand: Handedness): Point[] {
  const wrist = hand === 'right' ? P.RIGHT_WRIST : P.LEFT_WRIST;
  const raw = samples.flatMap((s) => {
    const lm = s.landmarks;
    if (!lm) return [];
    const mid = (a: number, b: number) => ({
      x: ((lm[a].x + lm[b].x) / 2) * s.aspect,
      y: (lm[a].y + lm[b].y) / 2,
    });
    const hip = mid(P.LEFT_HIP, P.RIGHT_HIP);
    const sh = mid(P.LEFT_SHOULDER, P.RIGHT_SHOULDER);
    return [
      {
        time: s.time,
        x: lm[wrist].x * s.aspect - hip.x,
        y: hip.y - lm[wrist].y,
        hipX: hip.x,
        torso: Math.hypot(sh.x - hip.x, sh.y - hip.y),
      },
    ];
  });
  // Median of five: misread frames disappear, a real swing keeps its shape.
  const calm = raw.map((p, i) => {
    const near = raw.slice(Math.max(0, i - 2), i + 3).filter((q) => Math.abs(q.time - p.time) < 0.2);
    return near.length < 3 ? p : { ...p, x: median(near.map((q) => q.x)), y: median(near.map((q) => q.y)) };
  });
  return calm.map((p) => {
    const torso = Math.max(0.01, median(raw.filter((q) => Math.abs(q.time - p.time) < 0.5).map((q) => q.torso)));
    return { ...p, x: p.x / torso, y: p.y / torso, hipX: p.hipX / torso, torso };
  });
}

/**
 * How far the hand travels within 0.4 s. Blocked volleys and soft lobs are slow, so speed alone
 * misses them, but in every real shot the hand covers a good part of a torso length.
 */
function reaches(path: Point[]): number[] {
  return path.map((p) => {
    const near = path.filter((q) => Math.abs(q.time - p.time) <= 0.21);
    if (near.length < 4) return 0;
    let far = 0;
    for (const a of near) for (const b of near) far = Math.max(far, Math.hypot(a.x - b.x, a.y - b.y));
    return far;
  });
}

const MIN_REACH = 0.85;
/** Nobody hits two shots within this time. */
const MIN_GAP = 1.2;

/**
 * The hand moves most just after the ball has left. A high ball is hit where the hand is highest;
 * for the others the middle of the movement is close enough.
 */
function contactTime(path: Point[], centre: number): number {
  const near = path.filter((p) => p.time >= centre - 0.5 && p.time <= centre + 0.07);
  const top = Math.max(...near.map((p) => p.y));
  // The hand often waits up high for the ball: the last high moment is the hit.
  const high = near.filter((p) => p.y > top - 0.12);
  if (top >= 1.15) return high[high.length - 1].time;
  return near.reduce((a, b) => (Math.abs(b.time - centre + 0.07) < Math.abs(a.time - centre + 0.07) ? b : a)).time;
}

export interface ProSettings {
  hand: Handedness;
  /** How many times slower than real the clip runs */
  slow: number;
}

export const SLOW_MOTION = 3;

/**
 * In a real-time pro shot the hand covers well over a torso length in 0.4 s; in slow motion it cannot.
 * The hand is not guessed: the free arm moves as much as the racket arm, so most players' hand is used.
 */
export function guessSettings(samples: BodySample[]): ProSettings {
  const hand: Handedness = 'right';
  const top = Math.max(0, ...reaches(handPath(fillGaps(samples), hand)));
  return { hand, slow: top < 1.2 ? SLOW_MOTION : 1 };
}

/** Shots of a clip that may be slowed down, with times in the clip itself. */
export function findProShots(samples: BodySample[], { hand, slow }: ProSettings): Shot[] {
  if (slow === 1) return findShots(samples, hand);
  // Gaps are bridged in clip time first: a gap does not get shorter by slowing the clip.
  const live = fillGaps(samples).map((s) => ({ ...s, time: s.time / slow }));
  return findShots(live, hand).map((s) => ({ ...s, time: s.time * slow, slow }));
}

export function findShots(read: BodySample[], hand: Handedness): Shot[] {
  const samples = fillGaps(read);
  const path = handPath(samples, hand);
  const reach = reaches(path);
  const peaks = path
    .map((p, i) => ({ p, reach: reach[i] }))
    .filter((k) => k.reach >= MIN_REACH)
    .sort((a, b) => b.reach - a.reach);
  const kept: typeof peaks = [];
  for (const k of peaks) if (!kept.some((o) => Math.abs(o.p.time - k.p.time) < MIN_GAP)) kept.push(k);
  kept.sort((a, b) => a.p.time - b.p.time);

  const shots: Shot[] = [];
  for (const k of kept) {
    const t = contactTime(path, k.p.time);
    const at = samples.find((s) => s.time === t);
    if (!at?.landmarks) continue;
    // Too many gaps around the swing: a wrong measurement is worse than a missed shot.
    const around = samples.filter((s) => Math.abs(s.time - t) <= 0.5);
    if (around.filter((s) => s.landmarks).length < around.length * 0.6) continue;
    const before = path.filter((p) => p.time <= t && p.time >= t - 0.5);
    const swing = before.slice(1).reduce((n, p, i) => n + Math.hypot(p.x - before[i].x, p.y - before[i].y), 0);
    const after = path.filter((p) => p.time > k.p.time + 0.5 && p.time < k.p.time + 1.2).map((p) => p.y);
    const measures = {
      ...measure(samples, at, t, hand, swing),
      ready: after.length >= 5 ? median(after) : null,
    };
    const still = path.filter((p) => p.time < t - 0.7 && p.time > t - 1.7);
    const stood =
      still.length > 8 && Math.max(...still.map((p) => p.hipX)) - Math.min(...still.map((p) => p.hipX)) < 0.45;
    const last = shots[shots.length - 1];
    // Lowering the arm after a big swing is not a second shot.
    if (last && t - last.time < MIN_GAP && last.reach > k.reach) continue;
    shots.push({
      time: t,
      reach: k.reach,
      side: sideOf(samples, t, hand),
      kind: kindOf(measures, rise(path, t), stood && (!last || t - last.time > 4)),
      measures,
      view: viewOf(samples, t),
    });
  }
  return shots;
}

/** How much higher the hand ends than it started, in torso lengths. */
function rise(path: Point[], t: number): number {
  const mean = (from: number, to: number) => {
    const v = path.filter((p) => p.time >= from && p.time <= to).map((p) => p.y);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  const start = mean(t - 0.4, t - 0.15);
  const end = mean(t + 0.15, t + 0.4);
  return start === null || end === null ? 0 : end - start;
}

/** Groundstrokes and lobs lift the ball, volleys go forward and down. */
export function kindOf(m: Pick<ShotMeasures, 'height' | 'swing'>, lift: number, fresh: boolean): ShotKind {
  const h = m.height ?? -0.5;
  if (h > 0.25) return 'overhead';
  // Padel serve: hit at or below the waist after standing still, first swing of the rally.
  if (fresh && h < -0.75) return 'serve';
  return lift > 0.35 || (m.swing ?? 0) > 3 ? 'groundstroke' : 'volley';
}

/**
 * Before a forehand the hand goes well out on its own side; before a backhand it never does. Hand
 * distance from the middle of the chest along the shoulder line, in metres.
 */
function sideOf(samples: BodySample[], t: number, hand: Handedness): Side {
  const out: number[] = [];
  for (const s of samples) {
    const w = s.world;
    if (!w || s.time > t + 0.07 || s.time < t - 0.45) continue;
    const l = w[P.LEFT_SHOULDER];
    const r = w[P.RIGHT_SHOULDER];
    const wrist = w[hand === 'right' ? P.RIGHT_WRIST : P.LEFT_WRIST];
    const ax = r.x - l.x;
    const az = (r.z ?? 0) - (l.z ?? 0);
    const side =
      ((wrist.x - (l.x + r.x) / 2) * ax + ((wrist.z ?? 0) - ((l.z ?? 0) + (r.z ?? 0)) / 2) * az) /
      (Math.hypot(ax, az) || 1);
    out.push(hand === 'right' ? side : -side);
  }
  out.sort((a, b) => b - a);
  // Second furthest, so one misread frame does not decide.
  return (out[1] ?? out[0] ?? 1) >= 0.27 ? 'forehand' : 'backhand';
}

function measure(all: BodySample[], at: BodySample, t: number, hand: Handedness, swing: number): Omit<ShotMeasures, 'ready'> {
  const lm = at.landmarks!;
  const w = at.world;
  const right = hand === 'right';
  const kneeOf = (s: BodySample) => {
    if (!s.world) return null;
    const k = [
      calculateJointAngle3D(s.world[P.LEFT_HIP], s.world[P.LEFT_KNEE], s.world[P.LEFT_ANKLE]),
      calculateJointAngle3D(s.world[P.RIGHT_HIP], s.world[P.RIGHT_KNEE], s.world[P.RIGHT_ANKLE]),
    ].filter((v): v is number => v !== null);
    return k.length ? k.reduce((a, b) => a + b, 0) / k.length : null;
  };
  const knees = all
    .filter((s) => s.time <= t + 0.02 && s.time >= t - 0.5)
    .map(kneeOf)
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  const dist = (a: number, b: number) =>
    w ? Math.hypot(w[a].x - w[b].x, w[a].y - w[b].y, (w[a].z ?? 0) - (w[b].z ?? 0)) : 0;
  const shoulders = dist(P.LEFT_SHOULDER, P.RIGHT_SHOULDER);
  const shoulderY = (lm[P.LEFT_SHOULDER].y + lm[P.RIGHT_SHOULDER].y) / 2;
  const hipY = (lm[P.LEFT_HIP].y + lm[P.RIGHT_HIP].y) / 2;
  const hipX = (lm[P.LEFT_HIP].x + lm[P.RIGHT_HIP].x) / 2;
  const shoulderX = (lm[P.LEFT_SHOULDER].x + lm[P.RIGHT_SHOULDER].x) / 2;
  const torso = Math.hypot((shoulderX - hipX) * at.aspect, shoulderY - hipY);
  const wrist = lm[right ? P.RIGHT_WRIST : P.LEFT_WRIST];
  return {
    // Second lowest: one misread frame does not count as a deep knee bend.
    knee: knees.length > 2 ? Math.round(knees[1]) : null,
    elbow: w
      ? right
        ? calculateJointAngle3D(w[P.RIGHT_SHOULDER], w[P.RIGHT_ELBOW], w[P.RIGHT_WRIST])
        : calculateJointAngle3D(w[P.LEFT_SHOULDER], w[P.LEFT_ELBOW], w[P.LEFT_WRIST])
      : null,
    height: torso > 0.005 ? (shoulderY - wrist.y) / torso : null,
    stance: shoulders > 0.05 ? dist(P.LEFT_ANKLE, P.RIGHT_ANKLE) / shoulders : null,
    front: w ? calculateContactPointCm3D(w, hand) : null,
    swing,
  };
}

function viewOf(samples: BodySample[], t: number): RoiBox {
  const near = samples.filter((s) => s.landmarks && s.time > t - 0.7 && s.time < t + 0.5);
  const pts = near.flatMap((s) => s.landmarks!);
  const aspect = near[0].aspect;
  const xs = pts.map((p) => p.x).sort((a, b) => a - b);
  const ys = pts.map((p) => p.y).sort((a, b) => a - b);
  // Leave out the outer 1%: single misread points would zoom out for nothing.
  const cut = Math.floor(pts.length * 0.01);
  const x0 = xs[cut];
  const x1 = xs[xs.length - 1 - cut];
  const y0 = ys[cut];
  const y1 = ys[ys.length - 1 - cut];
  // 3:4 frame with room for the racket
  const h = Math.min(1, Math.max((y1 - y0) * 1.35, ((x1 - x0) * aspect * 1.35 * 4) / 3));
  const w = Math.min(1, (h * 3) / 4 / aspect);
  return {
    x: Math.min(Math.max(0, (x0 + x1) / 2 - w / 2), 1 - w),
    y: Math.min(Math.max(0, (y0 + y1) / 2 - h / 2), 1 - h),
    width: w,
    height: h,
  };
}
