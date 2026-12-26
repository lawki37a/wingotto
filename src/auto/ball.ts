import type { Handedness } from '../types/padel';
import { POSE_LANDMARK as P } from '../utils/biomechanics';
import type { BodySample } from './shots';

/**
 * The ball near the followed player: small, yellow-green and moving. Where its flight bends close to
 * the racket hand is the moment of the hit, which the body alone only shows roughly.
 */

/** Picture around the player: torso scaled to this many pixels, so a ball is always about six wide. */
export const BALL_TORSO = 48;
/** Size of that picture in torso lengths */
export const BALL_AREA = 7;

export interface BallSpot {
  /** Position in the whole picture, 0..1 */
  x: number;
  y: number;
}

/** Average of the square around every pixel, from running sums. */
function around(v: Float32Array, width: number, height: number, reach: number): Float32Array {
  const w = width + 1;
  const sum = new Float64Array(w * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += v[y * width + x];
      sum[(y + 1) * w + x + 1] = sum[y * w + x + 1] + row;
    }
  }
  const out = new Float32Array(v.length);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - reach);
      const x1 = Math.min(width, x + reach + 1);
      const y0 = Math.max(0, y - reach);
      const y1 = Math.min(height, y + reach + 1);
      out[y * width + x] = (sum[y1 * w + x1] - sum[y0 * w + x1] - sum[y1 * w + x0] + sum[y0 * w + x0]) / ((x1 - x0) * (y1 - y0));
    }
  return out;
}

/**
 * Centres of small spots, in pixels, that are brighter and more yellow than what is around them.
 * Far away the ball is pale, so only the difference counts; other small spots are sorted out by movement.
 */
export function findSpots(img: { data: ArrayLike<number>; width: number; height: number }): { x: number; y: number }[] {
  const { data, width, height } = img;
  const yellow = new Float32Array(width * height);
  const green = new Float32Array(width * height);
  const light = new Float32Array(width * height);
  for (let i = 0; i < yellow.length; i++) {
    yellow[i] = Math.min(data[i * 4], data[i * 4 + 1]) - data[i * 4 + 2];
    green[i] = data[i * 4 + 1] * 2 - data[i * 4] - data[i * 4 + 2];
    light[i] = data[i * 4 + 1];
  }
  const yellowNear = around(yellow, width, height, 9);
  const greenNear = around(green, width, height, 9);
  const lightNear = around(light, width, height, 9);
  const on = new Uint8Array(width * height);
  for (let i = 0; i < on.length; i++) {
    // Skin and wood are redder than they are green.
    if (light[i] < 100 || data[i * 4] > light[i] + 9) continue;
    const pale = yellow[i] > 8 && yellow[i] - yellowNear[i] > 8 && light[i] - lightNear[i] > 6;
    if (pale || (green[i] > 18 && green[i] - greenNear[i] > 14)) on[i] = 1;
  }
  const spots: { x: number; y: number }[] = [];
  const stack: number[] = [];
  for (let i = 0; i < on.length; i++) {
    if (!on[i]) continue;
    let n = 0;
    let sx = 0;
    let sy = 0;
    let x0 = width;
    let x1 = 0;
    let y0 = height;
    let y1 = 0;
    on[i] = 0;
    stack.push(i);
    while (stack.length) {
      const j = stack.pop()!;
      const x = j % width;
      const y = (j / width) | 0;
      n++;
      sx += x;
      sy += y;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const u = x + dx;
          const v = y + dy;
          if (u < 0 || v < 0 || u >= width || v >= height || !on[v * width + u]) continue;
          on[v * width + u] = 0;
          stack.push(v * width + u);
        }
    }
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    // A fast ball is a short stripe, so one side may be longer.
    if (n >= 3 && n <= 130 && Math.max(w, h) <= 22 && Math.min(w, h) <= 12 && n / (w * h) > 0.35)
      spots.push({ x: sx / n + 0.5, y: sy / n + 0.5 });
  }
  return spots;
}

export interface Hit {
  time: number;
  /** How clearly the ball came to the racket and left it again; from STRONG_HIT it needs no other proof */
  score: number;
  /** Ball in the picture, 0..1 */
  at: BallSpot;
  /** Speed of the ball before and after, in torso lengths per second. y down. */
  before: { x: number; y: number };
  after: { x: number; y: number };
}

export const STRONG_HIT = 8;
const WEAK_HIT = 4;
/** In a clip with clear hits the ball is easy to see, so a doubtful sighting there is more often something else. */
const DOUBTFUL_HIT = 4.9;

interface Dot {
  x: number;
  y: number;
  t: number;
}

const middle = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];

/** The straight flight that explains most dots before or after the hit. Distances in torso lengths, time in seconds. */
function flight(from: Dot, dots: Dot[]): { n: number; vx: number; vy: number } {
  let best = { n: 0, vx: 0, vy: 0, off: 0 };
  for (const a of dots) {
    const vx = (a.x - from.x) / (a.t - from.t);
    const vy = (a.y - from.y) / (a.t - from.t);
    const speed = Math.hypot(vx, vy);
    if (speed < 1.5 || speed > 28) continue;
    const times = new Set<number>();
    let off = 0;
    for (const b of dots) {
      const dt = b.t - from.t;
      const e = Math.hypot(from.x + vx * dt - b.x, from.y + vy * dt - b.y);
      if (e > 0.12 + 1.1 * Math.abs(dt)) continue;
      times.add(b.t);
      off += e;
    }
    if (times.size > best.n || (times.size === best.n && off < best.off)) best = { n: times.size, vx, vy, off };
  }
  return best;
}

/** Moments when the ball meets the racket: it flies in, is next to the hand and flies off in another way. */
export function findHits(samples: BodySample[], hand: Handedness): Hit[] {
  const bodies = samples.filter((s) => s.landmarks);
  if (!bodies.length) return [];
  const torso = middle(
    bodies.map((s) => {
      const l = s.landmarks!;
      return Math.hypot(
        ((l[P.LEFT_SHOULDER].x + l[P.RIGHT_SHOULDER].x - l[P.LEFT_HIP].x - l[P.RIGHT_HIP].x) / 2) * s.aspect,
        (l[P.LEFT_SHOULDER].y + l[P.RIGHT_SHOULDER].y - l[P.LEFT_HIP].y - l[P.RIGHT_HIP].y) / 2
      );
    })
  );
  const seen = samples.map((s) => (s.balls ?? []).map((b): Dot => ({ x: (b.x * s.aspect) / torso, y: b.y / torso, t: s.time })));
  // Lamps, signs and shoes in the background are at the same place again and again.
  const moving = seen.map((dots, i) =>
    dots.filter((d) => {
      let near = 0;
      let again = 0;
      for (let j = 0; j < seen.length; j++) {
        if (j === i || !samples[j].balls || Math.abs(samples[j].time - d.t) > 1) continue;
        near++;
        if (seen[j].some((o) => Math.hypot(o.x - d.x, o.y - d.y) < 0.15)) again++;
      }
      return again < near * 0.25;
    })
  );
  const [w, e] = hand === 'right' ? [P.RIGHT_WRIST, P.RIGHT_ELBOW] : [P.LEFT_WRIST, P.LEFT_ELBOW];
  const all = moving.flat();
  const hits: Hit[] = [];
  samples.forEach((s, i) => {
    if (!s.landmarks || !moving[i].length) return;
    const at = (k: number) => ({ x: (s.landmarks![k].x * s.aspect) / torso, y: s.landmarks![k].y / torso });
    const wrist = at(w);
    const elbow = at(e);
    const arm = Math.hypot(wrist.x - elbow.x, wrist.y - elbow.y) || 1;
    // The racket face is about half a torso further along the forearm.
    const racket = { x: wrist.x + ((wrist.x - elbow.x) / arm) * 0.5, y: wrist.y + ((wrist.y - elbow.y) / arm) * 0.5 };
    for (const d of moving[i]) {
      const far = Math.hypot(d.x - racket.x, d.y - racket.y);
      if (far > 1.4) continue;
      const before = flight(d, all.filter((o) => o.t < d.t && o.t > d.t - 0.42));
      const after = flight(d, all.filter((o) => o.t > d.t && o.t < d.t + 0.42));
      if (before.n + after.n < 3 || !before.n || !after.n) continue;
      const turn = Math.hypot(before.vx - after.vx, before.vy - after.vy);
      const score = before.n + after.n + Math.min(turn, 12) / 4 - far * 1.5;
      if (score >= WEAK_HIT) hits.push({
          time: s.time,
          score,
          at: { x: (d.x * torso) / s.aspect, y: d.y * torso },
          before: { x: before.vx, y: before.vy },
          after: { x: after.vx, y: after.vy },
        });
    }
  });
  hits.sort((a, b) => b.score - a.score);
  const kept: Hit[] = [];
  for (const h of hits) if (!kept.some((k) => Math.abs(k.time - h.time) < 0.8)) kept.push(h);
  const clear = kept.some((h) => h.score >= STRONG_HIT);
  return kept.filter((h) => !clear || h.score >= DOUBTFUL_HIT).sort((a, b) => a.time - b.time);
}
