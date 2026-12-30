import type { Handedness, NormalizedLandmark, RoiBox } from '../types/padel';
import { findHits, STRONG_HIT, type BallSpot, type Hit } from './ball';
import { calculateContactPointCm3D, calculateJointAngle3D, POSE_LANDMARK as P } from '../utils/biomechanics';

/** Finds swings in the followed body, names the shot and measures it. */

export interface BodySample {
  time: number;
  landmarks: NormalizedLandmark[] | null;
  /** 3D joints in metres, independent of where the camera stands */
  world: NormalizedLandmark[] | null;
  aspect: number;
  /** Small yellow spots around the player, mostly the ball. Missing in clips read by the first version. */
  balls?: BallSpot[];
}

/** 'overhead' = a high shot whose name is not clear from the picture */
export type ShotKind = 'groundstroke' | 'lob' | 'volley' | 'overhead' | 'bandeja' | 'vibora' | 'smash' | 'serve';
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
  /** Shoulders turned to the hitting side before contact, in degrees; 0 = chest straight to the net */
  turn: number | null;
  /** The foot that should lead (left for a right-handed forehand) ahead of the other, in shoulder widths */
  step: number | null;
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
  /** The ball was seen at the racket, so this is a real hit and its moment is right */
  ball?: boolean;
  /** I pointed at this shot myself, so its moment and name are mine */
  added?: boolean;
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
 * Also detects a clearly dominant left hand so left-handed pro clips compare accurately.
 */
export function guessSettings(samples: BodySample[]): ProSettings {
  const filled = fillGaps(samples);
  const rightTop = Math.max(0, ...reaches(handPath(filled, 'right')));
  const leftTop = Math.max(0, ...reaches(handPath(filled, 'left')));
  const hand: Handedness = leftTop > rightTop * 1.4 && leftTop > 0.45 ? 'left' : 'right';
  const top = Math.max(rightTop, leftTop);
  return { hand, slow: top < 1.2 ? SLOW_MOTION : 1 };
}

/** Shots of a clip that may be slowed down, with times in the clip itself. */
export function findProShots(samples: BodySample[], { hand, slow }: ProSettings): Shot[] {
  if (slow === 1) return findShots(samples, hand);
  // Gaps are bridged in clip time first: a gap does not get shorter by slowing the clip.
  const live = fillGaps(samples).map((s) => ({ ...s, time: s.time / slow }));
  return findShots(live, hand).map((s) => ({ ...s, time: s.time * slow, slow }));
}

/** Swings of the hand, matched with the moments the ball was at the racket. */
function findSwings(path: Point[], hits: Hit[]): { time: number; reach: number; hit: Hit | null }[] {
  const reach = reaches(path);
  const near = (t: number, from: number, to: number) =>
    Math.max(0, ...path.map((p, i) => (p.time >= t + from && p.time <= t + to ? reach[i] : 0)));
  const sure = hits.some((h) => h.score >= STRONG_HIT);
  // A weak ball sighting only counts together with a real swing.
  const found = hits
    .map((h) => ({ time: h.time, reach: near(h.time, -0.3, 0.6), hit: h, strong: h.score >= STRONG_HIT }))
    .filter((h) => h.reach >= (h.strong ? 0.6 : MIN_REACH));
  const peaks = path
    .map((p, i) => ({ time: contactTime(path, p.time), peak: p.time, reach: reach[i], hit: null }))
    .filter((k) => k.reach >= MIN_REACH && !found.some((f) => Math.abs(f.time - k.peak) < MIN_GAP))
    .sort((a, b) => b.reach - a.reach);
  const kept: typeof peaks = [];
  // Where the ball is well visible, a swing without one was not a shot.
  if (!sure) for (const k of peaks) if (!kept.some((o) => Math.abs(o.peak - k.peak) < MIN_GAP)) kept.push(k);
  return [...found, ...kept].sort((a, b) => a.time - b.time);
}

export function findShots(read: BodySample[], hand: Handedness): Shot[] {
  const samples = fillGaps(read);
  const path = handPath(samples, hand);
  const net = towardsNet(samples);
  const shots: Shot[] = [];
  for (const k of findSwings(path, findHits(samples, hand))) {
    let t = k.time;
    let at = samples.find((s) => s.time === t);
    if (!at?.landmarks) continue;
    // Too many gaps around the swing: a wrong measurement is worse than a missed shot.
    const around = samples.filter((s) => Math.abs(s.time - t) <= 0.5);
    if (around.filter((s) => s.landmarks).length < around.length * 0.6) continue;
    const before = path.filter((p) => p.time <= t && p.time >= t - 0.5);
    const swing = before.slice(1).reduce((n, p, i) => n + Math.hypot(p.x - before[i].x, p.y - before[i].y), 0);
    const after = path.filter((p) => p.time > t + 0.6 && p.time < t + 1.3).map((p) => p.y);
    const still = path.filter((p) => p.time < t - 0.7 && p.time > t - 1.7);
    const stood =
      still.length > 8 && Math.max(...still.map((p) => p.hipX)) - Math.min(...still.map((p) => p.hipX)) < 0.45;
    const last = shots[shots.length - 1];
    // Lowering the arm after a big swing is not a second shot.
    if (last && !k.hit && t - last.time < MIN_GAP && last.reach > k.reach) continue;
    let base = measure(samples, at, t, hand, swing);
    const kind = kindOf(
      base,
      { lift: rise(path, t), fresh: stood && (!last || t - last.time > 4), freeArm: freeArm(samples, t, hand), top: topHand(samples, t, hand) },
      k.hit
    );
    if (k.hit && isOverhead(kind)) {
      // The ball is small against the lights; an overhead is hit where the hand is highest.
      const near = path.filter((p) => p.time >= k.time - 0.35 && p.time <= k.time + 0.07);
      t = near.reduce((a, b) => (b.y > a.y ? b : a)).time;
      at = samples.find((s) => s.time === t)!;
      base = measure(samples, at, t, hand, swing);
    }
    const side = isOverhead(kind) ? 'forehand' : ((k.hit && sideByBall(at, k.hit, hand)) ?? sideOf(samples, t, hand));
    shots.push({
      time: t,
      reach: k.reach,
      side,
      kind,
      ball: !!k.hit,
      measures: {
        ...base,
        ...(net && k.hit ? footwork(samples, t, hand, side, net) : { turn: null, step: null }),
        ready: after.length >= 5 ? median(after) : null,
      },
      view: viewOf(samples, t),
    });
  }
  return shots;
}

/**
 * A shot I missed in the list: measured at the moment the person points at, or null when the body is
 * not readable there. Without a name, the body decides which shot it was.
 */
export function shotAt(read: BodySample[], time: number, hand: Handedness, name?: Pick<Shot, 'kind'> & Partial<Pick<Shot, 'side'>>): Shot | null {
  const samples = fillGaps(read);
  const path = handPath(samples, hand);
  const readable = samples.filter((s) => s.landmarks && Math.abs(s.time - time) <= 0.2);
  if (!readable.length || !path.length) return null;
  const at = readable.reduce((a, b) => (Math.abs(b.time - time) < Math.abs(a.time - time) ? b : a));
  const t = at.time;
  const before = path.filter((p) => p.time <= t && p.time >= t - 0.5);
  const swing = before.slice(1).reduce((n, p, i) => n + Math.hypot(p.x - before[i].x, p.y - before[i].y), 0);
  const after = path.filter((p) => p.time > t + 0.6 && p.time < t + 1.3).map((p) => p.y);
  const net = towardsNet(samples);
  const base = measure(samples, at, t, hand, swing);
  const kind =
    name?.kind ??
    kindOf(base, { lift: rise(path, t), fresh: false, freeArm: freeArm(samples, t, hand), top: topHand(samples, t, hand) }, null);
  const side = name?.side ?? (isOverhead(kind) ? 'forehand' : sideOf(samples, t, hand));
  return {
    time: t,
    kind,
    side,
    reach: Math.max(0, ...reaches(path).filter((_, i) => Math.abs(path[i].time - t) < 0.3)),
    added: true,
    measures: {
      ...base,
      ...(net ? footwork(samples, t, hand, side, net) : { turn: null, step: null }),
      ready: after.length >= 5 ? median(after) : null,
    },
    view: viewOf(samples, t),
  };
}

type Way = { x: number; z: number };

/** Direction of the chest seen from above, or null when the shoulders were not read. */
function facing(w: NormalizedLandmark[]): Way | null {
  const x = -((w[P.RIGHT_SHOULDER].z ?? 0) - (w[P.LEFT_SHOULDER].z ?? 0));
  const z = w[P.RIGHT_SHOULDER].x - w[P.LEFT_SHOULDER].x;
  const n = Math.hypot(x, z);
  return n > 0.05 ? { x: x / n, z: z / n } : null;
}

/** Players look at the net most of the time, so the usual direction of the chest is where the net is. */
function towardsNet(samples: BodySample[]): Way | null {
  const ways = samples.flatMap((s) => (s.world ? (facing(s.world) ?? []) : []));
  if (ways.length < 30) return null;
  const x = median(ways.map((w) => w.x));
  const z = median(ways.map((w) => w.z));
  const n = Math.hypot(x, z);
  // A clip that is all swing has no usual direction.
  return n > 0.6 ? { x: x / n, z: z / n } : null;
}

/** In a wide lunge it does not matter much which foot is nearer to the net. */
const LUNGE = 1.7;

function footwork(all: BodySample[], t: number, hand: Handedness, side: Side, net: Way): Pick<ShotMeasures, 'turn' | 'step'> {
  // +1 when the hitting side is the player's right
  const right = (hand === 'right') === (side === 'forehand') ? 1 : -1;
  const turns: number[] = [];
  const steps: number[] = [];
  const stances: number[] = [];
  const seen: number[] = [];
  for (const s of all) {
    const w = s.world;
    if (!w || !s.landmarks) continue;
    if (s.time > t - 0.6 && s.time <= t + 0.01) {
      const f = facing(w);
      if (f) turns.push((right * Math.atan2(f.x * net.z - f.z * net.x, f.x * net.x + f.z * net.z) * 180) / Math.PI);
    }
    // The step lands just after the hit.
    if (s.time > t + 0.05 && s.time < t + 0.36) {
      const l = w[P.LEFT_SHOULDER];
      const r = w[P.RIGHT_SHOULDER];
      const wide = Math.max(0.25, Math.hypot(l.x - r.x, l.y - r.y, (l.z ?? 0) - (r.z ?? 0)));
      const a = w[P.LEFT_ANKLE];
      const b = w[P.RIGHT_ANKLE];
      const dx = a.x - b.x;
      const dz = (a.z ?? 0) - (b.z ?? 0);
      steps.push((right * (dx * net.x + dz * net.z)) / wide);
      stances.push(Math.hypot(dx, a.y - b.y, dz) / wide);
      // Seen from the front or back, the nearer foot is also lower in the picture.
      const lm = s.landmarks;
      const torso = Math.abs(lm[P.LEFT_SHOULDER].y + lm[P.RIGHT_SHOULDER].y - lm[P.LEFT_HIP].y - lm[P.RIGHT_HIP].y) / 2;
      seen.push((-Math.sign(net.z) * right * (lm[P.LEFT_ANKLE].y - lm[P.RIGHT_ANKLE].y)) / Math.max(0.01, torso));
    }
  }
  turns.sort((a, b) => b - a);
  let step = steps.length >= 3 ? median(steps) : null;
  if (step !== null) {
    const picture = median(seen);
    // Depth is a guess of the model; without the picture agreeing it is no reason to correct someone.
    const unclear = Math.abs(net.z) > 0.7 && Math.abs(picture) > 0.1 && Math.abs(step) > 0.2 && Math.sign(picture) !== Math.sign(step);
    if (unclear || median(stances) > LUNGE) step = null;
  }
  // Third largest: one or two misread frames do not count as a turn.
  return { turn: turns.length >= 5 ? Math.round(turns[2]) : null, step };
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

export const isOverhead = (k: ShotKind) => k === 'overhead' || k === 'bandeja' || k === 'vibora' || k === 'smash';

export interface Signs {
  /** How much higher the hand ends than it started */
  lift: number;
  /** Stood still before, first swing of the rally */
  fresh: boolean;
  /** Highest the free hand came before the hit, in torso lengths above the shoulders */
  freeArm: number | null;
  /** Highest the racket hand came around the hit, same unit */
  top: number;
}

export function kindOf(m: Pick<ShotMeasures, 'height' | 'swing'>, s: Signs, hit: Pick<Hit, 'before' | 'after'> | null): ShotKind {
  const h = m.height ?? -0.5;
  // Both arms go up for an overhead; a high volley is blocked with the free hand low, but not at full stretch.
  if (s.top > 0.25 && (s.freeArm === null || s.freeArm > 0.1 || s.top > 1.05)) return hit && hit.after.y > 15 ? 'smash' : 'overhead';
  // Padel serve: hit at or below the waist after standing still, first swing of the rally.
  if (s.fresh && h < -0.75) return 'serve';
  // A low ball that leaves steeply upwards is a lob, also when the bounce was not seen.
  if (hit && h < 0 && hit.after.y < -10) return 'lob';
  // After a bounce the ball comes up to the racket; a volley is taken on its way through the air.
  if (hit) return hit.before.y < -1 ? (hit.after.y < -3 ? 'lob' : 'groundstroke') : 'volley';
  return s.lift > 0.35 || (m.swing ?? 0) > 3 ? 'groundstroke' : 'volley';
}

/** Second highest hand above the shoulders in a stretch of time, so one misread frame does not count. */
function handTop(samples: BodySample[], wrist: number, from: number, to: number): number | null {
  const up = samples
    .filter((s) => s.landmarks && s.time >= from && s.time <= to)
    .map((s) => {
      const l = s.landmarks!;
      const sh = (l[P.LEFT_SHOULDER].y + l[P.RIGHT_SHOULDER].y) / 2;
      const torso = Math.max(0.01, Math.abs((l[P.LEFT_HIP].y + l[P.RIGHT_HIP].y) / 2 - sh));
      return (sh - l[wrist].y) / torso;
    })
    .sort((a, b) => b - a);
  return up.length < 3 ? null : up[1];
}
const freeArm = (s: BodySample[], t: number, hand: Handedness) =>
  handTop(s, hand === 'right' ? P.LEFT_WRIST : P.RIGHT_WRIST, t - 1, t - 0.05);
const topHand = (s: BodySample[], t: number, hand: Handedness) =>
  handTop(s, hand === 'right' ? P.RIGHT_WRIST : P.LEFT_WRIST, t - 0.3, t + 0.15) ?? -1;

/** The ball left or right of the chest says it best, as long as the chest is not seen from the side. */
function sideByBall(at: BodySample, hit: Hit, hand: Handedness): Side | null {
  const l = at.landmarks![P.LEFT_SHOULDER];
  const r = at.landmarks![P.RIGHT_SHOULDER];
  const hipY = (at.landmarks![P.LEFT_HIP].y + at.landmarks![P.RIGHT_HIP].y) / 2;
  const torso = Math.max(0.01, Math.abs(hipY - (l.y + r.y) / 2));
  const wide = ((r.x - l.x) * at.aspect) / torso;
  const off = (((hit.at.x - (l.x + r.x) / 2) * at.aspect) / torso) * Math.sign(wide);
  if (Math.abs(wide) < 0.3 || Math.abs(off) < 0.1) return null;
  return off > 0 === (hand === 'right') ? 'forehand' : 'backhand';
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

function measure(all: BodySample[], at: BodySample, t: number, hand: Handedness, swing: number): Omit<ShotMeasures, 'ready' | 'turn' | 'step'> {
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
