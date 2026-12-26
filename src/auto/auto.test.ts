import { maximusLink, parseFocus, sortByFocus } from './maximus';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NormalizedLandmark } from '../types/padel';
import { advise, adviseKind } from './advice';
import { bodyFits, lookDistance, mergeBoxes, sockShare, type Look, type Rgb } from './follow';
import { fillGaps, findProShots, findShots, guessSettings, kindOf, type BodySample, type Shot, type ShotKind } from './shots';

const rep = (c: Rgb, n = 10): Rgb[] => Array.from({ length: n }, () => c);

test('long black socks are told apart from shaded skin, court and net tape', () => {
  // Colours read from real clips.
  assert.equal(sockShare(rep([63, 60, 72])), 1);
  assert.equal(sockShare(rep([75, 61, 78])), 0);
  assert.equal(sockShare(rep([96, 80, 102])), 0);
  assert.equal(sockShare(rep([110, 105, 100])), 0);
  assert.equal(sockShare(rep([30, 80, 190])), null);
  assert.equal(sockShare([...rep([185, 180, 191], 5), ...rep([55, 52, 60], 5)]), 1);
});

test('the same clothes are close, another shirt is not', () => {
  const look = (shirt: Rgb): Look => ({ shirt, shin: [[60, 60, 60], [60, 60, 60], [60, 60, 60]], socks: 1 });
  assert.ok(lookDistance(look([177, 169, 177]), look([167, 160, 167])) < 0.13);
  assert.ok(lookDistance(look([177, 169, 177]), look([82, 87, 98])) > 0.2);
});

test('one person found in two tiles counts once', () => {
  const box = { x: 0.4, y: 0.3, width: 0.05, height: 0.1 };
  assert.equal(mergeBoxes([{ ...box, score: 0.9 }, { ...box, x: 0.405, score: 0.5 }, { ...box, x: 0.6, score: 0.4 }]).length, 2);
});

/** A standing body, 1 torso = 0.1 of the picture, hand placed relative to the hips in torsos. */
function body(time: number, handX: number, handY: number, hipX = 0.5): BodySample {
  const lm: NormalizedLandmark[] = Array.from({ length: 33 }, () => ({ x: hipX, y: 0.5, z: 0, visibility: 1 }));
  const set = (i: number, x: number, y: number) => (lm[i] = { x: hipX + x * 0.1, y: 0.5 - y * 0.1, z: 0, visibility: 1 });
  set(0, 0, 1.4);
  set(11, 0.35, 1);
  set(12, -0.35, 1);
  set(13, 0.4, 0.5);
  set(14, -0.4, 0.5);
  set(15, 0.4, 0);
  set(16, -0.4, 0);
  set(23, 0.2, 0);
  set(24, -0.2, 0);
  set(25, 0.25, -0.8);
  set(26, -0.25, -0.8);
  set(27, 0.3, -1.6);
  set(28, -0.3, -1.6);
  set(16, handX, handY);
  return { time, landmarks: lm, world: lm, aspect: 1 };
}

/** Rest, a swing from `from` to `to` peaking at 2 s, rest again. */
function swing(from: [number, number], to: [number, number], rate = 15): BodySample[] {
  return Array.from({ length: rate * 4 + 1 }, (_, i) => {
    const t = i / rate;
    const k = 1 / (1 + Math.exp(-(t - 2) * 18));
    return body(t, from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k, 0.5 + (t < 1.5 ? t * 0.05 : 0.075));
  });
}

test('a pose must lie inside the box of the person', () => {
  const lm = body(0, 0, 0).landmarks!;
  assert.ok(bodyFits(lm, { x: 0.45, y: 0.34, width: 0.1, height: 0.34 }));
  assert.ok(!bodyFits(lm, { x: 0.65, y: 0.34, width: 0.1, height: 0.34 }));
});

test('one swing gives one shot at the fastest moment, standing gives none', () => {
  const shots = findShots(swing([-1.2, 1.4], [0.4, 2.2]), 'right');
  assert.equal(shots.length, 1);
  assert.ok(Math.abs(shots[0].time - 2) < 0.3);
  assert.equal(shots[0].kind, 'overhead');
  assert.equal(findShots(Array.from({ length: 60 }, (_, i) => body(i / 15, -0.4, 0)), 'right').length, 0);
});

test('slow motion pro clips give the same shot at its own time', () => {
  const slow = swing([-1.2, 0.6], [0.8, 0.4], 60).map((s) => ({ ...s, time: s.time * 4 }));
  const shots = findProShots(slow, { hand: 'right', slow: 4 });
  assert.equal(shots.length, 1);
  assert.ok(shots[0].slow === 4);
  assert.ok(Math.abs(shots[0].time - 8) < 1.2);
});

test('a clip where the hand never moves fast is taken as slow motion', () => {
  assert.equal(guessSettings(swing([-1.2, 1.4], [0.4, 2.2])).slow, 1);
  const slow = swing([-0.8, 0.6], [0.6, 0.4], 60).map((s) => ({ ...s, time: s.time * 4 }));
  assert.ok(guessSettings(slow).slow > 1);
});

test('one misread frame is not a swing', () => {
  const s = Array.from({ length: 60 }, (_, i) => body(i / 15, i === 30 ? 2 : -0.4, 0));
  assert.equal(findShots(s, 'right').length, 0);
});

test('short gaps are bridged, long gaps stay open', () => {
  const s = Array.from({ length: 12 }, (_, i) => body(i / 15, i / 10, 0));
  for (const i of [3, 6, 7, 8, 9]) s[i] = { ...s[i], landmarks: null, world: null };
  const f = fillGaps(s);
  assert.ok(Math.abs(f[3].landmarks![16].x - (0.5 + 0.03)) < 1e-6);
  assert.equal(f[7].landmarks, null);
});

const measures = { knee: 150, elbow: 150, height: 0, stance: 1.6, front: 20, swing: 1.4, ready: 0.6 };
const shot = (kind: ShotKind, part: Partial<Shot['measures']> = {}, side: Shot['side'] = 'forehand'): Shot => ({
  time: 1,
  kind,
  side,
  reach: 1.5,
  measures: { ...measures, ...part },
  view: { x: 0, y: 0, width: 1, height: 1 },
});

test('shot names follow hand height, lift and standing still', () => {
  assert.equal(kindOf({ ...measures, height: 0.6 }, 0, true), 'overhead');
  assert.equal(kindOf({ ...measures, height: -0.9 }, 0.5, true), 'serve');
  assert.equal(kindOf({ ...measures, height: -0.9 }, 0.5, false), 'groundstroke');
  assert.equal(kindOf({ ...measures, height: -0.3 }, -0.2, false), 'volley');
});

test('the biggest difference with the pro becomes the focus', () => {
  const pro = shot('volley', { knee: 120 });
  const a = adviseKind('volley', [shot('volley', { knee: 165 })], [pro])!;
  assert.equal(a.focus?.rule.measure, 'knee');
  assert.equal(a.focus?.target, 120);
  assert.equal(adviseKind('volley', [shot('volley', { knee: 122 })], [pro])!.focus, null);
});

test('without a pro clip the rule of thumb is used, and pros of the same side are preferred', () => {
  const a = adviseKind('volley', [shot('volley', { knee: 170 })], [])!;
  assert.equal(a.proShots, 0);
  assert.equal(a.focus?.target, 145);
  const pros = [shot('volley', { knee: 110 }), shot('volley', { knee: 140 }, 'backhand')];
  assert.equal(adviseKind('volley', [shot('volley', { knee: 170 }, 'backhand')], pros)!.focus?.target, 140);
});

test('kinds I did not play give no advice', () => {
  assert.deepEqual(advise([shot('serve')], []).map((x) => x.kind), ['serve']);
});

test('results travel to Maximus in the link, with the side I played most', () => {
  const mine = [shot('volley', { knee: 170 }, 'backhand'), shot('volley', { knee: 170 }, 'backhand'), shot('volley', { knee: 170 })];
  const link = new URL(maximusLink(advise(mine, []), mine, new Date(2026, 0, 5, 23, 30)));
  assert.equal(link.search, '');
  const data = JSON.parse(decodeURIComponent(link.hash.slice(4)));
  assert.equal(data.date, '2026-01-05');
  assert.deepEqual(data.results.map((r: { shot: string; shots: number }) => [r.shot, r.shots]), [['bhVolley', 3]]);
  assert.equal(data.results[0].cue, 'Bend your knees more before you hit');
});

test('issues from Maximus come first, unknown names are ignored', () => {
  assert.deepEqual(parseFocus('#focus=bhVolley,nonsense,smash,bhVolley'), ['bhVolley', 'smash']);
  assert.deepEqual(parseFocus('#focus=toString'), []);
  assert.equal(parseFocus('#other'), null);
  const list = advise([shot('volley', { knee: 160 }), shot('groundstroke', { knee: 175 })], []);
  assert.equal(list[0].kind, 'groundstroke');
  assert.equal(sortByFocus(list, ['fhVolley'])[0].kind, 'volley');
});
