import type { Handedness, RoiBox } from '../types/padel';
import { asGroup, groupOf, type Group } from './advice';
import type { MaximusKey } from './maximus';
import { findShots, isOverhead, shotAt, type BodySample, type Shot, type ShotKind, type Side } from './shots';

/**
 * A pack from Padel Shot Cutter: small clips with one shot of mine each, and shots.json, which says
 * where I am in the picture, when I hit the ball and which shot it was. So nobody has to be tapped.
 */

const FORMAT = 'padel-shot-pack';
export const LIST = 'shots.json';

/** What the cutter calls a shot. A missing side is for Wingotto to find out; 'unknown' is so altogether. */
const TYPES: Record<string, { kind: ShotKind; side?: Side } | null> = {
  forehand: { kind: 'groundstroke', side: 'forehand' },
  backhand: { kind: 'groundstroke', side: 'backhand' },
  'forehand-volley': { kind: 'volley', side: 'forehand' },
  'backhand-volley': { kind: 'volley', side: 'backhand' },
  volley: { kind: 'volley' },
  'forehand-lob': { kind: 'lob', side: 'forehand' },
  'backhand-lob': { kind: 'lob', side: 'backhand' },
  lob: { kind: 'lob' },
  overhead: { kind: 'overhead' },
  unknown: null,
};

export interface PackShot {
  /** The same for all clips of one pack */
  pack: string;
  file: string;
  type: string;
  /** Moment of the hit in the clip, in seconds */
  hit: number;
  /** Me at the hit, as parts of the picture; null when the cutter lost me there */
  me: RoiBox | null;
  /** Me a few times per second */
  track: { time: number; box: RoiBox }[];
  /** Moment in the whole video, such as 12:30 */
  at: string;
}

export interface Pack {
  id: string;
  video: string;
  shots: PackShot[];
}

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function toBox(v: unknown): RoiBox | null {
  if (!Array.isArray(v) || v.length !== 4 || !v.every(isNumber)) return null;
  const [x, y, width, height] = v as number[];
  const inside = x >= -0.01 && y >= -0.01 && x + width <= 1.01 && y + height <= 1.01;
  return inside && width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** Null when this is no list of a pack. A single unreadable shot is left out. */
export function parsePack(text: string): Pack | null {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (data?.format !== FORMAT || !isNumber(data.version) || !Array.isArray(data.shots)) return null;
  const video = typeof data.video === 'string' ? data.video.slice(0, 200) : '';
  const id = JSON.stringify([video, data.made, data.chosen]);
  const shots = data.shots.flatMap((s: Record<string, unknown> | null): PackShot[] => {
    if (!s || typeof s.file !== 'string' || !isNumber(s.hit) || s.hit < 0) return [];
    const track = (Array.isArray(s.track) ? s.track : []).flatMap((row: unknown) => {
      const box = Array.isArray(row) && isNumber(row[0]) ? toBox(row.slice(1)) : null;
      return box ? [{ time: (row as number[])[0], box }] : [];
    });
    const type = typeof s.type === 'string' && Object.hasOwn(TYPES, s.type) ? s.type : 'unknown';
    const at = typeof s.at === 'string' ? s.at.slice(0, 12) : '';
    return [{ pack: id, file: s.file, type, hit: s.hit, me: toBox(s.me), track, at }];
  });
  return shots.length ? { id, video, shots } : null;
}

/** Phones and Drive add " (1)" or "Copy of" when a name is taken. The number, type and time stay. */
const NAME = /(\d{2}_[a-z-]+_\d+m\d{2}s)[^/]*\.mp4$/i;
const plain = (name: string) => (NAME.exec(name)?.[1] ?? name).toLowerCase();

/** The clips of a pack among the selected files, in the pack's order. */
export function matchFiles<F extends { name: string }>(pack: Pack, files: F[]): { shot: PackShot; file: F }[] {
  const byName = new Map(files.map((f) => [plain(f.name), f]));
  return pack.shots.flatMap((shot) => {
    const file = byName.get(plain(shot.file));
    return file ? [{ shot, file }] : [];
  });
}

/** Whether this can be a shot I work on in Maximus. The cutter does not tell overheads apart. */
export function isWanted(type: string, wanted: readonly MaximusKey[]): boolean {
  const t = TYPES[type];
  if (!t) return false;
  if (isOverhead(t.kind)) return wanted.some((k) => k === 'bandeja' || k === 'vibora' || k === 'smash');
  const sides: Side[] = t.side ? [t.side] : ['forehand', 'backhand'];
  return sides.some((side) => (wanted as readonly Group[]).includes(groupOf({ kind: t.kind, side })));
}

/** Shots I work on first; the rest keeps its order. */
export const focusFirst = <T extends { shot: PackShot }>(clips: T[], wanted: readonly MaximusKey[]): T[] =>
  [...clips].sort((a, b) => Number(isWanted(b.shot.type, wanted)) - Number(isWanted(a.shot.type, wanted)));

const LABELS: Record<string, string> = { unknown: 'Shot' };
export const packName = ({ type, at }: PackShot) => {
  const name = LABELS[type] ?? type.replace('-', ' ');
  return name[0].toUpperCase() + name.slice(1) + (at ? ` at ${at}` : '');
};

/** The part of the clip that is read: the feet and shoulders before the hit, the hand after it. */
export const around = ({ hit }: PackShot) => ({ from: Math.max(0, hit - 2.4), to: hit + 1.5 });

/** Where the cutter saw me at a moment, between two places when needed. */
export function placeAt({ track, hit, me }: PackShot, time: number): RoiBox | null {
  const known = me ? [...track, { time: hit, box: me }] : track;
  const before = known.filter((p) => p.time <= time).sort((a, b) => b.time - a.time)[0];
  const after = known.filter((p) => p.time >= time).sort((a, b) => a.time - b.time)[0];
  const nearest = [before, after].filter((p) => p && Math.abs(p.time - time) <= 0.4);
  if (nearest.length < 2) return nearest[0]?.box ?? null;
  const k = after.time === before.time ? 0 : (time - before.time) / (after.time - before.time);
  const mix = (key: keyof RoiBox) => before.box[key] + (after.box[key] - before.box[key]) * k;
  return { x: mix('x'), y: mix('y'), width: mix('width'), height: mix('height') };
}

/**
 * The one shot of this clip. The cutter says which one it was; Wingotto refines the moment, tells
 * overheads apart where it can, and names it when the cutter could not. Other shots in the clip have
 * a clip of their own.
 */
export function packShots(samples: BodySample[], hand: Handedness, { type, hit }: PackShot): Shot[] {
  const told = TYPES[type];
  const found = findShots(samples, hand)
    .filter((s) => Math.abs(s.time - hit) <= 0.6)
    .sort((a, b) => Math.abs(a.time - hit) - Math.abs(b.time - hit))[0];
  if (found && !told) return [found];
  if (found && told) {
    const finer = isOverhead(told.kind) && isOverhead(found.kind);
    // Measured for the right side again when the cutter says the other one.
    const side = told.side ?? found.side;
    if (finer || side === found.side) return [finer ? found : { ...found, kind: told.kind }];
  }
  const shot = shotAt(samples, found?.time ?? hit, hand, told ?? undefined);
  return shot ? [{ ...shot, added: false }] : [];
}
