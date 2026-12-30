import type { RoiBox } from '../types/padel';
import { seekDecoded } from '../utils/videoEvidence';
import { BALL_AREA, BALL_TORSO, findSpots, type BallSpot } from './ball';
import { loadBodyReader, readBody, type Body } from './bodyReader';
import { colorDistance, lookDistance, medianLook, overlap, type Look, type ScoredBox } from './follow';
import { readLook } from './look';
import { findPeople, loadPersonFinder } from './personFinder';
import type { BodySample } from './shots';

/** Finds the players in a clip, picks one, and follows that one from start to end. */

export interface Player {
  look: Look;
  /** 0..1 how clearly long black socks were seen */
  socks: number;
  /** Seen in this many of the looked-at frames */
  seen: number;
  /** Median height as a share of the frame */
  height: number;
  thumb: string;
  at: { time: number; box: ScoredBox };
}

const middle = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];

const LOOK_FRAMES = 7;
const SAME_PLAYER = 0.13;
export const SAMPLES_PER_SEC = 15;

export async function loadModels() {
  await Promise.all([loadBodyReader(), loadPersonFinder()]);
}

/** One copy of the current picture. Caps large 4K phone frames at 1280px to save mobile RAM. */
const MAX_FRAME_DIM = 1280;

export function grabFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement): HTMLCanvasElement {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const longest = Math.max(vw, vh);
  const scale = longest > MAX_FRAME_DIM ? MAX_FRAME_DIM / longest : 1;
  const cw = Math.max(1, Math.round(vw * scale));
  const ch = Math.max(1, Math.round(vh * scale));
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  canvas.getContext('2d', { willReadFrequently: true })?.drawImage(video, 0, 0, cw, ch);
  return canvas;
}

function thumbnail(frame: HTMLCanvasElement, b: ScoredBox): string {
  const c = document.createElement('canvas');
  c.width = 120;
  c.height = 180;
  const vw = frame.width;
  const vh = frame.height;
  const h = b.height * vh * 1.15;
  const w = (h * 2) / 3;
  c.getContext('2d')?.drawImage(
    frame,
    (b.x + b.width / 2) * vw - w / 2,
    (b.y + b.height / 2) * vh - h / 2,
    w,
    h,
    0,
    0,
    120,
    180
  );
  return c.toDataURL('image/jpeg', 0.85);
}

/** The player at a known place, from the first of these moments at which the body can be read. */
export async function playerAt(
  video: HTMLVideoElement,
  places: { time: number; box: RoiBox }[],
  signal: AbortSignal
): Promise<Player | null> {
  const frame = document.createElement('canvas');
  for (const { time, box: place } of places) {
    await seekDecoded(video, time, signal);
    grabFrame(video, frame);
    const box = { ...place, score: 1 };
    const body = await readBody(frame, box, 3);
    const look = body && readLook(frame, body.landmarks);
    if (look) return { look, socks: look.socks ?? 0, seen: 1, height: box.height, thumb: thumbnail(frame, box), at: { time, box } };
  }
  return null;
}

export async function findPlayers(
  video: HTMLVideoElement,
  signal: AbortSignal,
  onProgress: (share: number) => void
): Promise<Player[]> {
  // In a long recording the first minutes are enough to learn who is who.
  const span = Math.min(video.duration, 120);
  const frame = document.createElement('canvas');
  const seen: { look: Look; time: number; box: ScoredBox; thumb: string }[] = [];
  for (let i = 0; i < LOOK_FRAMES; i++) {
    const time = (span * (i + 0.5)) / LOOK_FRAMES;
    await seekDecoded(video, time, signal);
    grabFrame(video, frame);
    for (const box of await findPeople(frame)) {
      if (box.height * frame.height < 48 || box.score < 0.4) continue;
      const body = await readBody(frame, box, 3);
      const look = body && readLook(frame, body.landmarks);
      if (look) seen.push({ look, time, box, thumb: thumbnail(frame, box) });
    }
    signal.throwIfAborted();
    onProgress((i + 1) / LOOK_FRAMES);
  }
  const groups: (typeof seen)[] = [];
  for (const s of seen) {
    const fit = groups
      .filter((g) => !g.some((o) => o.time === s.time))
      .map((g) => ({ g, d: lookDistance(medianLook(g.map((o) => o.look)), s.look) }))
      .sort((a, b) => a.d - b.d)[0];
    if (fit && fit.d < SAME_PLAYER) fit.g.push(s);
    else groups.push([s]);
  }
  return groups
    .map((g) => {
      const look = medianLook(g.map((o) => o.look));
      const best = [...g].sort((a, b) => b.box.score - a.box.score)[0];
      return {
        look,
        socks: look.socks ?? 0,
        seen: g.length,
        height: middle(g.map((o) => o.box.height)),
        thumb: best.thumb,
        at: { time: best.time, box: best.box },
      };
    })
    .sort((a, b) => b.seen - a.seen || b.height - a.height)
    .slice(0, 8);
}

/**
 * Finds me in every clip at once. Clips added together are nearly always from one session, so the
 * sock readings of everyone in the same shirt are pooled; one clip with hidden legs then still works.
 */
export function pickBySocks(clips: Player[][]): (Player | null)[] {
  const all = clips.flat();
  const same = (a: Player, b: Player) => colorDistance(a.look.shirt, b.look.shirt) < 0.11;
  const score = (p: Player) => {
    const team = all.filter((q) => same(p, q) && q.look.socks !== null);
    const seen = team.reduce((n, q) => n + q.seen, 0);
    // The extra 3 keep one lucky look at a stranger from beating many looks at me.
    return team.reduce((n, q) => n + q.socks * q.seen, 0) / (seen + 3);
  };
  const ranked = all
    .filter((p) => p.seen >= 2)
    .map((p) => ({ p, s: score(p) }))
    .sort((a, b) => b.s - a.s);
  const best = ranked[0];
  const next = best && ranked.find((r) => !same(best.p, r.p));
  // Black socks on a small far player are often only half readable, so the lead over the others decides.
  if (!best || best.s < 0.25 || best.s - (next?.s ?? 0) < 0.05) return clips.map(() => null);
  return clips.map(
    (players) =>
      players.filter((p) => same(best.p, p)).sort((a, b) => b.seen - a.seen || b.socks - a.socks)[0] ?? null
  );
}

/** Auto-picks the sole player in solo clips, and otherwise uses sock matching across clips. */
export function pickMyPlayers(clips: Player[][]): (Player | null)[] {
  const bySocks = pickBySocks(clips);
  return clips.map((players, i) => bySocks[i] ?? (players.length === 1 ? players[0] : null));
}

/** The player who wears what I wear in other clips of the same match; null when nobody is clearly the one. */
export function pickSame(mine: Look[], players: Player[]): Player | null {
  if (!mine.length) return players.length === 1 ? players[0] : null;
  const me = medianLook(mine);
  const near = players.map((p) => ({ p, d: lookDistance(me, p.look) })).sort((a, b) => a.d - b.d);
  return near[0] && near[0].d < SAME_PLAYER && (near[1]?.d ?? 1) - near[0].d > 0.04 ? near[0].p : null;
}

/** Pro clips are normally filmed around the player who shows the shot. */
export function pickMostVisible(players: Player[]): Player | null {
  return [...players].sort((a, b) => b.height * b.seen - a.height * a.seen)[0] ?? null;
}

/** Square search area: wide enough for a sprint, small enough to see a far player well. */
function around(b: RoiBox, aspect: number): RoiBox {
  const h = Math.min(1, b.height * 2.6);
  const w = Math.min(1, h / aspect);
  return {
    x: Math.min(Math.max(0, b.x + b.width / 2 - w / 2), 1 - w),
    y: Math.min(Math.max(0, b.y + b.height / 2 - h / 2), 1 - h),
    width: w,
    height: h,
  };
}

/**
 * One person of the same size at the expected place and nobody close: the same player, even when a
 * turn shows other colours, such as a white sleeve in front of a black shirt.
 */
function sameSpot(before: ScoredBox, found: ScoredBox[]): ScoredBox | null {
  const there = found.filter((p) => overlap(before, p) > 0.15);
  if (there.length !== 1 || overlap(before, there[0]) < 0.6) return null;
  return Math.abs(there[0].height / before.height - 1) < 0.25 ? there[0] : null;
}

const ballView = { canvas: null as HTMLCanvasElement | null };

/** Yellow spots around the player, from a small picture in which every ball has about the same size. */
function seeBall(frame: HTMLCanvasElement, landmarks: NonNullable<BodySample['landmarks']>, torso: number): BallSpot[] {
  const side = BALL_AREA * BALL_TORSO;
  const c = (ballView.canvas ??= document.createElement('canvas'));
  if (c.width !== side) c.width = c.height = side;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  const scale = torso / BALL_TORSO;
  const x = ((landmarks[11].x + landmarks[12].x) / 2) * frame.width - (side / 2) * scale;
  const y = ((landmarks[11].y + landmarks[12].y) / 2) * frame.height - (side / 2) * scale;
  // Enlarging softly would wash out a ball of three pixels.
  ctx.imageSmoothingEnabled = scale > 1;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, side, side);
  ctx.drawImage(frame, x, y, side * scale, side * scale, 0, 0, side, side);
  return findSpots(ctx.getImageData(0, 0, side, side)).map((p) => ({
    x: (x + p.x * scale) / frame.width,
    y: (y + p.y * scale) / frame.height,
  }));
}

export async function followPlayer(
  video: HTMLVideoElement,
  player: Player,
  signal: AbortSignal,
  onProgress: (share: number, time: number) => void,
  stopped: () => boolean = () => false,
  /** Only this part of the clip, and where the player is known to be */
  part?: { from: number; to: number; placeAt?: (time: number) => RoiBox | null }
): Promise<BodySample[]> {
  const samples: BodySample[] = [];
  const frame = document.createElement('canvas');
  const aspect = video.videoWidth / video.videoHeight;
  let last: ScoredBox | null = null;
  let lastSeen = -1;
  let nextSearch = 0;
  const torsos: number[] = [];
  let where: Body['landmarks'] | null = null;
  const from = part?.from ?? 0;
  const steps = Math.floor((Math.min(video.duration, part?.to ?? Infinity) - from) * SAMPLES_PER_SEC);
  for (let i = 0; i <= steps && !stopped(); i++) {
    const t = Math.min(video.duration - 0.01, from + i / SAMPLES_PER_SEC);
    await seekDecoded(video, t, signal);
    grabFrame(video, frame);
    let body: Body | null = null;
    const place = part?.placeAt?.(t);
    if (place) {
      const there = { ...place, score: 1 };
      const found = (await findPeople(frame, around(place, aspect), false)).filter((p) => overlap(place, p) > 0.5);
      // The person seen best at that place, or just the place itself.
      found.sort((a, b) => overlap(place, b) * b.score - overlap(place, a) * a.score);
      const whole = found.find((p) => Math.abs(p.height / place.height - 1) < 0.35);
      body = (whole && (await readBody(frame, whole))) ?? (await readBody(frame, there));
      if (body) {
        last = whole ?? there;
        lastSeen = t;
      }
    }
    const near: RoiBox | undefined = last && t - lastSeen < 1.5 ? around(last, aspect) : undefined;
    if (!place && (near || t >= nextSearch)) {
      const found: ScoredBox[] = await findPeople(frame, near, !near);
      const people: ScoredBox[] = found.filter(
        (p) =>
          p.height * frame.height >= 40 &&
          p.height < player.height * 3 &&
          (!last || !near || p.height < last.height * 1.8)
      );
      // Nearest first: in one frame step nobody gets far.
      const centre = last ? last.x + last.width / 2 : 0.5;
      const away = (p: ScoredBox) => Math.abs(p.x + p.width / 2 - centre);
      people.sort((a, b) => away(a) - away(b));
      const sure: ScoredBox | null = near && last ? sameSpot(last, found) : null;
      let best = sure ? 1.1 : 0.2;
      for (const p of sure ? [sure] : people.slice(0, near ? 2 : 6)) {
        const b = await readBody(frame, p);
        if (!b) continue;
        const look = readLook(frame, b.landmarks);
        const d = look ? lookDistance(player.look, look) : 1;
        if (d >= best) continue;
        best = d;
        body = b;
        last = p;
        lastSeen = t;
        if (d < 0.1) break;
      }
      if (!near && !body) nextSearch = t + 0.25;
    }
    let balls: BallSpot[] | undefined;
    if (body) {
      const l = body.landmarks;
      torsos.push(
        Math.hypot(
          ((l[11].x + l[12].x - l[23].x - l[24].x) / 2) * frame.width,
          ((l[11].y + l[12].y - l[23].y - l[24].y) / 2) * frame.height
        )
      );
      where = l;
    }
    // The body can be unreadable for a moment while the ball is not. A bent body looks short, so its
    // usual size in the last second is used.
    if (where && t - lastSeen < 0.5) balls = seeBall(frame, where, Math.max(12, middle(torsos.slice(-SAMPLES_PER_SEC))));
    samples.push({ time: t, landmarks: body?.landmarks ?? null, world: body?.worldLandmarks ?? null, aspect, balls });
    if (i % 5 === 0) onProgress(i / Math.max(1, steps), t);
  }
  return samples;
}
