import type { NormalizedLandmark } from '../types/padel';
import { POSE_LANDMARK as P } from '../utils/biomechanics';
import { sockShare, type Look, type Rgb } from './follow';

let canvas: HTMLCanvasElement | null = null;

/** Reads clothing colours at the shirt and three heights of the lower leg. */
export function readLook(frame: HTMLCanvasElement, lm: NormalizedLandmark[]): Look | null {
  const vw = frame.width;
  const vh = frame.height;
  canvas ??= document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const at = (a: number, b: number, k: number) => ({
    x: (lm[a].x + (lm[b].x - lm[a].x) * k) * vw,
    y: (lm[a].y + (lm[b].y - lm[a].y) * k) * vh,
  });
  const torso = Math.hypot((lm[P.LEFT_SHOULDER].x - lm[P.LEFT_HIP].x) * vw, (lm[P.LEFT_SHOULDER].y - lm[P.LEFT_HIP].y) * vh);
  if (torso < 6) return null;
  const patch = (p: { x: number; y: number }, r: number): Rgb => {
    const n = Math.max(1, Math.round(r));
    canvas!.width = 4;
    canvas!.height = 4;
    ctx.drawImage(frame, p.x - n, p.y - n, n * 2, n * 2, 0, 0, 4, 4);
    const d = ctx.getImageData(0, 0, 4, 4).data;
    const v: number[][] = [[], [], []];
    for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) v[c].push(d[i + c]);
    return v.map((q) => q.sort((a, b) => a - b)[8]) as Rgb;
  };
  const mix = (a: Rgb, b: Rgb): Rgb => a.map((x, i) => (x + b[i]) / 2) as Rgb;
  const a = at(P.LEFT_SHOULDER, P.RIGHT_HIP, 0.45);
  const b = at(P.RIGHT_SHOULDER, P.LEFT_HIP, 0.45);
  const shin = (k: number) =>
    mix(patch(at(P.LEFT_KNEE, P.LEFT_ANKLE, k), torso * 0.05), patch(at(P.RIGHT_KNEE, P.RIGHT_ANKLE, k), torso * 0.05));
  // Starts well below the knee: a dark knee brace is no sock.
  const calf = [0.35, 0.45, 0.55, 0.65, 0.72].flatMap((k) => [
    patch(at(P.LEFT_KNEE, P.LEFT_ANKLE, k), torso * 0.04),
    patch(at(P.RIGHT_KNEE, P.RIGHT_ANKLE, k), torso * 0.04),
  ]);
  return { socks: sockShare(calf), shirt: mix(patch(a, torso * 0.1), patch(b, torso * 0.1)), shin: [shin(0.35), shin(0.55), shin(0.8)] };
}
