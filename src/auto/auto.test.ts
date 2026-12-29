import { maximusLink, parseFocus, sortByFocus } from './maximus';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NormalizedLandmark } from '../types/padel';
import { advise, asGroup, cueFor, examplesFor, groupOf, judge, RULES } from './advice';
import { findHits, findSpots } from './ball';
import { bodyFits, lookDistance, mergeBoxes, sockShare, type Look, type Rgb } from './follow';
import { pickMyPlayers, type Player } from './clipReader';
import { fillGaps, findProShots, findShots, shotAt, guessSettings, kindOf, type BodySample, type Shot, type ShotKind } from './shots';
import { savedTooFar } from './library';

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

const measures = { knee: 150, elbow: 150, height: 0, stance: 1.6, front: 20, swing: 1.4, ready: 0.6, turn: 45, step: 0.5 };
const shot = (kind: ShotKind, part: Partial<Shot['measures']> = {}, side: Shot['side'] = 'forehand'): Shot => ({
  time: 1,
  kind,
  side,
  reach: 1.5,
  measures: { ...measures, ...part },
  view: { x: 0, y: 0, width: 1, height: 1 },
});

test('shot names follow the ball, both arms and standing still', () => {
  const signs = { lift: 0, fresh: false, freeArm: -0.5, top: -0.5 };
  const ball = (inY: number, outY: number) => ({ before: { x: 0, y: inY }, after: { x: 0, y: outY } });
  // Numbers read from real clips.
  assert.equal(kindOf(measures, { ...signs, freeArm: 0.41, top: 0.7 }, ball(-8, 2)), 'overhead');
  assert.equal(kindOf(measures, { ...signs, freeArm: 0.29, top: 0.5 }, ball(-8, 22)), 'smash');
  assert.equal(kindOf(measures, { ...signs, freeArm: -0.44, top: 0.95 }, ball(-0.4, 5)), 'volley');
  assert.equal(kindOf(measures, signs, ball(2.5, 3)), 'volley');
  assert.equal(kindOf(measures, signs, ball(-3.5, 2)), 'groundstroke');
  assert.equal(kindOf(measures, signs, ball(-3, -4)), 'lob');
  assert.equal(kindOf({ ...measures, height: -0.9 }, signs, ball(2.1, -14.3)), 'lob');
  assert.equal(kindOf({ ...measures, height: -0.9 }, { ...signs, lift: 0.5, fresh: true }, null), 'serve');
  assert.equal(kindOf(measures, { ...signs, lift: 0.5 }, null), 'groundstroke');
});

test('a pale ball is found, a shoe, skin and a big yellow bag are not', () => {
  const [width, height] = [80, 60];
  const data = new Uint8ClampedArray(width * height * 4);
  const paint = (x0: number, y0: number, w: number, h: number, c: Rgb) => {
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.set([...c, 255], (y * width + x) * 4);
  };
  paint(0, 0, width, height, [150, 141, 128]);
  paint(20, 20, 5, 5, [176, 172, 135]);
  paint(40, 20, 6, 4, [205, 204, 206]);
  paint(40, 40, 5, 5, [185, 150, 120]);
  paint(56, 4, 22, 30, [200, 200, 90]);
  assert.deepEqual(findSpots({ data, width, height }), [{ x: 22.5, y: 22.5 }]);
});

/** A hand that swings at 2 s and a ball that arrives there and leaves. */
function played(ball: (t: number) => [number, number] | null, lead = 0, face = 0): BodySample[] {
  return swing([-0.5, 0.2], [0.6, 0.6]).map((s) => {
    const b = ball(s.time - 2);
    const world = s.landmarks!.map((p) => ({ ...p }));
    // Chest towards the camera, except for the turn before the hit
    const a = s.time > 1.4 && s.time < 1.95 ? (face * Math.PI) / 180 : 0;
    world[11] = { ...world[11], x: 0.18 * Math.cos(a), z: -0.18 * Math.sin(a) };
    world[12] = { ...world[12], x: -0.18 * Math.cos(a), z: 0.18 * Math.sin(a) };
    world[27] = { ...world[27], x: 0.15, z: -lead };
    world[28] = { ...world[28], x: -0.15, z: 0 };
    return { ...s, world, balls: [{ x: 0.9, y: 0.9 }, ...(b ? [{ x: 0.5 + b[0] * 0.1, y: 0.5 - b[1] * 0.1 }] : [])] };
  });
}
const volleyBall = (t: number): [number, number] | null => (Math.abs(t) > 0.5 ? null : t < 0 ? [t * -8, 0.4 - t * 2] : [-t * 9, 0.4 - t * 3]);

test('the ball at the racket gives the moment of the hit', () => {
  const hits = findHits(played(volleyBall), 'right');
  assert.equal(hits.length, 1);
  assert.ok(Math.abs(hits[0].time - 2) < 0.14, String(hits[0].time));
  // Always at the same place: a lamp, not a ball.
  assert.equal(findHits(played(() => [0, 0.4]), 'right').length, 0);
});

test('a volley with a straight chest and the wrong foot is not called fine', () => {
  const bad = findShots(played(volleyBall, -0.25, 0), 'right');
  assert.equal(bad.length, 1);
  assert.equal(bad[0].ball, true);
  assert.equal(groupOf(bad[0]), 'fhVolley');
  const cues = judge('fhVolley', bad, []).fix.map((f) => cueFor(f.rule, 'fhVolley', 'right'));
  assert.ok(cues.includes('Step in with your left foot'), cues.join());
  assert.ok(cues.includes('Turn your shoulders before you hit'), cues.join());
  const good = findShots(played(volleyBall, 0.25, 50), 'right')[0];
  assert.ok(good.measures.turn! > 40 && good.measures.step! > 0.4, JSON.stringify(good.measures));
});

test('a shot I point at myself is measured there and keeps its name', () => {
  const clip = played(() => null, -0.25, 0);
  const s = shotAt(clip, 2.02, 'right', { kind: 'volley', side: 'forehand' })!;
  assert.ok(Math.abs(s.time - 2) < 0.07);
  assert.equal(groupOf(s), 'fhVolley');
  assert.equal(s.added, true);
  const cues = judge('fhVolley', [s], []).fix.map((f) => cueFor(f.rule, 'fhVolley', 'right'));
  assert.ok(cues.includes('Step in with your left foot'), cues.join());
  assert.equal(shotAt(clip.map((x) => ({ ...x, landmarks: null, world: null })), 2, 'right', { kind: 'smash' }), null);
});

test('without the ball feet and turn are left open, and that is no all-clear', () => {
  const s = findShots(swing([-0.5, 0], [0.6, 1]), 'right')[0];
  assert.equal(s.ball, false);
  const v = judge('fhVolley', [{ ...s, ...asGroup('fhVolley') }], []);
  assert.deepEqual(v.unseen.map((r) => r.measure).slice(0, 2), ['turn', 'step']);
  const link = maximusLink([{ group: 'fhVolley', shots: 1, fix: [], good: [], unseen: [RULES[0]] }], 'right');
  assert.deepEqual(JSON.parse(decodeURIComponent(new URL(link).hash.slice(4))).results, []);
});

test('the biggest difference with the pro comes first', () => {
  const v = judge('fhVolley', [shot('volley', { knee: 165 })], [shot('volley', { knee: 120 })]);
  assert.equal(v.fix[0].rule.measure, 'knee');
  assert.equal(v.fix[0].target, 120);
  assert.equal(v.fix[0].pro, true);
  assert.equal(judge('fhVolley', [shot('volley', { knee: 122 })], [shot('volley', { knee: 120 })]).fix.length, 0);
  assert.equal(judge('fhVolley', [shot('volley', { knee: 170 })], []).fix[0].target, 145);
});

test('only the same shot from the same side is an example; overheads may share', () => {
  const pros = [shot('volley'), shot('volley', {}, 'backhand'), shot('smash')];
  assert.deepEqual(examplesFor('bhVolley', pros), [pros[1]]);
  assert.deepEqual(examplesFor('backhand', pros), []);
  assert.deepEqual(examplesFor('bandeja', pros), [pros[2]]);
});

test('a pro in a whole-match picture is no example, a close one is', () => {
  const sized = (k: number) =>
    swing([-0.5, 0], [0.6, 1]).map((s) => ({ ...s, landmarks: s.landmarks!.map((p) => ({ ...p, y: 0.5 + (p.y - 0.5) * k })) }));
  // The test body is 0.3 of the picture from nose to ankle; TV match clips gave 0.12 to 0.18.
  assert.equal(savedTooFar(sized(0.5)), true);
  assert.equal(savedTooFar(sized(1.4)), false);
  assert.equal(savedTooFar([]), false);
});

test('kinds I did not play give no advice', () => {
  assert.deepEqual(advise([shot('serve')], []).map((x) => x.group), ['serve']);
});

test('results travel to Maximus in the link, one entry for every kind of shot', () => {
  const mine = [shot('volley', { knee: 170 }, 'backhand'), shot('volley', { knee: 170 }, 'backhand'), shot('volley', { knee: 170 })];
  const link = new URL(maximusLink(advise(mine, []), 'right', new Date(2026, 0, 5, 23, 30)));
  assert.equal(link.search, '');
  const data = JSON.parse(decodeURIComponent(link.hash.slice(4)));
  assert.equal(data.date, '2026-01-05');
  assert.deepEqual(data.results.map((r: { shot: string; shots: number }) => [r.shot, r.shots]), [['bhVolley', 2], ['fhVolley', 1]]);
  assert.equal(data.results[0].cue, 'Bend your knees more before you hit');
});

test('issues from Maximus come first, unknown names are ignored', () => {
  assert.deepEqual(parseFocus('#focus=bhVolley,nonsense,smash,bhVolley'), ['bhVolley', 'smash']);
  assert.deepEqual(parseFocus('#focus=toString'), []);
  assert.equal(parseFocus('#other'), null);
  const list = advise([shot('volley', { knee: 160 }), shot('groundstroke', { knee: 175 })], []);
  assert.equal(list[0].group, 'forehand');
  assert.equal(sortByFocus(list, ['fhVolley'])[0].group, 'fhVolley');
});

test('guessSettings detects left-handed pro swings at normal speed and slow motion', () => {
  const leftSwing = (from: [number, number], to: [number, number], rate = 15): BodySample[] =>
    swing([-0.4, 0], [-0.4, 0], rate).map((s) => {
      const t = s.time;
      const k = 1 / (1 + Math.exp(-(t - 2) * 18));
      const hipX = 0.5 + (t < 1.5 ? t * 0.05 : 0.075);
      const lm = s.landmarks!.map((p) => ({ ...p }));
      lm[16] = { x: hipX - 0.04, y: 0.5, z: 0, visibility: 1 };
      lm[15] = {
        x: hipX + (from[0] + (to[0] - from[0]) * k) * 0.1,
        y: 0.5 - (from[1] + (to[1] - from[1]) * k) * 0.1,
        z: 0,
        visibility: 1,
      };
      return { ...s, landmarks: lm, world: lm };
    });

  const normalLeft = guessSettings(leftSwing([1.2, 1.4], [-0.4, 2.2]));
  assert.equal(normalLeft.hand, 'left');
  assert.equal(normalLeft.slow, 1);

  const slowLeft = guessSettings(leftSwing([0.8, 0.6], [-0.6, 0.4], 60).map((s) => ({ ...s, time: s.time * 4 })));
  assert.equal(slowLeft.hand, 'left');
  assert.ok(slowLeft.slow > 1);

  const normalRight = guessSettings(swing([-1.2, 1.4], [0.4, 2.2]));
  assert.equal(normalRight.hand, 'right');
  assert.equal(normalRight.slow, 1);
});

test('pickMyPlayers auto-picks a lone player without dark socks and asks when multiple are unclear', () => {
  const player = (shirt: Rgb, socks: number): Player => ({
    look: { shirt, shin: [[120, 100, 90], [120, 100, 90], [120, 100, 90]], socks },
    socks,
    seen: 4,
    height: 0.4,
    thumb: '',
    at: { time: 1, box: { x: 0.4, y: 0.3, width: 0.2, height: 0.4, score: 0.9 } },
  });

  const solo = player([200, 200, 200], 0);
  assert.deepEqual(pickMyPlayers([[solo]]), [solo]);

  const unclearA = player([200, 200, 200], 0);
  const unclearB = player([40, 90, 200], 0.05);
  assert.deepEqual(pickMyPlayers([[unclearA, unclearB]]), [null]);
});

