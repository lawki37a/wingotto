import type { NormalizedLandmark, RoiBox } from '../types/padel';
import { POSE_LANDMARK as P } from '../utils/biomechanics';

/** Pure helpers to recognise one player by clothing and to keep following them. */

export interface ScoredBox extends RoiBox {
  score: number;
}

export function overlap(a: RoiBox, b: RoiBox): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  // Share of the smaller box: a half body found in a tile counts as the same person.
  return (w * h) / Math.min(a.width * a.height, b.width * b.height);
}

export function mergeBoxes(boxes: ScoredBox[]): ScoredBox[] {
  const kept: ScoredBox[] = [];
  for (const b of [...boxes].sort((p, q) => q.score - p.score))
    if (!kept.some((k) => overlap(k, b) > 0.6)) kept.push(b);
  return kept;
}

/** Square-ish crop in pixels around a body, with room for a raised or stretched arm. */
export function cropAround(b: RoiBox, aspect: number, pad = 0.45): RoiBox {
  const side = Math.max(b.width * aspect, b.height) * (1 + pad * 2);
  const w = Math.min(1, side / aspect);
  const h = Math.min(1, side);
  const x = Math.min(Math.max(0, b.x + b.width / 2 - w / 2), 1 - w);
  const y = Math.min(Math.max(0, b.y + b.height / 2 - h / 2), 1 - h);
  return { x, y, width: w, height: h };
}

export type Rgb = [number, number, number];

/** What someone looks like. Socks stay the same between sessions, shirts do not. */
export interface Look {
  shirt: Rgb;
  /** Colour just below the knee, halfway and just above the ankle */
  shin: [Rgb, Rgb, Rgb];
  /** Share of the visible calf covered by a black sock; null when the calf is hidden */
  socks: number | null;
}

export const luma = ([r, g, b]: Rgb) => 0.299 * r + 0.587 * g + 0.114 * b;

/**
 * Share of calf readings that are black sock instead of skin. Skin in shadow gets just as dark, but
 * stays redder than green. Court (blue) and net tape (white) in front of the leg are skipped.
 */
export function sockShare(calf: Rgb[]): number | null {
  let sock = 0;
  let skin = 0;
  for (const c of calf) {
    const l = Math.max(1, luma(c));
    const red = (c[0] - c[1]) / l;
    if (red > 0.11 || (l >= 82 && l < 160 && red > 0.03)) skin++;
    else if (l < 82 && red > -0.25 && c[2] - c[0] < 45) sock++;
  }
  return sock + skin < 4 ? null : sock / (sock + skin);
}

export function colorDistance(a: Rgb, b: Rgb): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 441;
}

/** 0 = same clothes. */
export function lookDistance(a: Look, b: Look): number {
  const shin = a.shin.reduce((s, c, i) => s + colorDistance(c, b.shin[i]), 0) / 3;
  return colorDistance(a.shirt, b.shirt) * 0.8 + shin * 0.2;
}

export function medianLook(looks: Look[]): Look {
  const mid = (pick: (l: Look) => Rgb): Rgb =>
    [0, 1, 2].map((i) => {
      const v = looks.map((l) => pick(l)[i]).sort((a, b) => a - b);
      return v[Math.floor(v.length / 2)];
    }) as Rgb;
  const socks = looks.map((l) => l.socks).filter((v): v is number => v !== null);
  return {
    shirt: mid((l) => l.shirt),
    shin: [mid((l) => l.shin[0]), mid((l) => l.shin[1]), mid((l) => l.shin[2])],
    socks: socks.length ? socks.sort((a, b) => a - b)[socks.length >> 1] : null,
  };
}

/** Rejects a pose that belongs to someone else or to the background. */
export function bodyFits(lm: NormalizedLandmark[], box: RoiBox): boolean {
  if (lm.length < 29) return false;
  const mid = (a: number, b: number) => ({ x: (lm[a].x + lm[b].x) / 2, y: (lm[a].y + lm[b].y) / 2 });
  const hip = mid(P.LEFT_HIP, P.RIGHT_HIP);
  const shoulder = mid(P.LEFT_SHOULDER, P.RIGHT_SHOULDER);
  const foot = mid(P.LEFT_ANKLE, P.RIGHT_ANKLE);
  const inside = (p: { x: number; y: number }, m: number) =>
    p.x > box.x - box.width * m &&
    p.x < box.x + box.width * (1 + m) &&
    p.y > box.y - box.height * m &&
    p.y < box.y + box.height * (1 + m);
  const torso = hip.y - shoulder.y;
  return (
    inside(hip, 0.1) &&
    inside(shoulder, 0.15) &&
    torso > box.height * 0.12 &&
    torso < box.height * 0.6 &&
    foot.y - hip.y > box.height * 0.18
  );
}
