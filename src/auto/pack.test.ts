import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NormalizedLandmark } from '../types/padel';
import { around, focusFirst, isWanted, matchFiles, packName, packShots, parsePack, placeAt, type PackShot } from './pack';
import type { BodySample } from './shots';

/** As app/pack.py in padel-shot-cutter writes it. */
const list = (shots: (object | null)[], more = {}) =>
  JSON.stringify({ format: 'padel-shot-pack', version: 1, video: 'Set 1', made: '2026-12-30', chosen: [3, 7], shots, ...more });
const row = (file: string, type: string, more = {}) => ({ file, type, hit: 4, me: [0.4, 0.3, 0.1, 0.3], track: [[3.5, 0.38, 0.3, 0.1, 0.3]], sure: 0.9, at: '12:30', ...more });
const shot = (type: string, more: Partial<PackShot> = {}): PackShot => ({ pack: 'p', file: 'a.mp4', type, hit: 2, me: null, track: [], at: '', ...more });

test('the list of a pack is read, other files are not', () => {
  const pack = parsePack(list([row('01_forehand_12m30s.mp4', 'forehand')]))!;
  assert.equal(pack.video, 'Set 1');
  assert.deepEqual(pack.shots[0].me, { x: 0.4, y: 0.3, width: 0.1, height: 0.3 });
  assert.deepEqual(pack.shots[0].track, [{ time: 3.5, box: { x: 0.38, y: 0.3, width: 0.1, height: 0.3 } }]);
  assert.equal(packName(pack.shots[0]), 'Forehand at 12:30');
  assert.equal(parsePack('{"a":1}'), null);
  assert.equal(parsePack('not json'), null);
  assert.equal(parsePack('null'), null);
  assert.equal(parsePack(list([])), null);
});

test('broken or new parts of the list do no harm', () => {
  const pack = parsePack(
    list([row('1.mp4', 'forehand', { me: [0.9, 0, 5, 1], track: 'x' }), row('2.mp4', 'around-the-post', { track: [[1, 2], null] }), { file: 3 }, null, row('4.mp4', 'lob', { hit: 'x' })])
  )!;
  assert.equal(pack.shots.length, 2);
  assert.equal(pack.shots[0].me, null);
  assert.deepEqual(pack.shots[0].track, []);
  assert.equal(pack.shots[1].type, 'unknown');
});

test('two packs of the same video are told apart by their clips', () => {
  const a = parsePack(list([row('1.mp4', 'lob')]))!;
  assert.equal(a.id, parsePack(list([row('1.mp4', 'lob')]))!.id);
  assert.notEqual(a.id, parsePack(list([row('1.mp4', 'lob')], { chosen: [3, 8] }))!.id);
});

test('clips are found in any order and with the names a phone gives them', () => {
  const pack = parsePack(list([row('01_forehand_12m30s.mp4', 'forehand'), row('02_backhand-volley_02m05s.mp4', 'backhand-volley'), row('03_lob_03m00s.mp4', 'lob')]))!;
  const files = [{ name: 'Copy of 02_backhand-volley_02m05s.mp4' }, { name: 'shots.json' }, { name: '01_forehand_12m30s (1).mp4' }, { name: 'holiday.mp4' }];
  assert.deepEqual(matchFiles(pack, files).map((m) => m.file), [files[2], files[0]]);
});

test('shots I work on in Maximus come first, the rest keeps its order', () => {
  const clips = ['forehand', 'overhead', 'unknown', 'backhand-volley', 'volley'].map((type) => ({ shot: shot(type) }));
  assert.deepEqual(focusFirst(clips, ['bhVolley']).map((c) => c.shot.type), ['backhand-volley', 'volley', 'forehand', 'overhead', 'unknown']);
  assert.deepEqual(focusFirst(clips, ['bandeja']).map((c) => c.shot.type)[0], 'overhead');
  assert.deepEqual(focusFirst(clips, []), clips);
  assert.ok(isWanted('forehand-lob', ['lob']) && !isWanted('forehand-lob', ['forehand']) && !isWanted('unknown', ['forehand']));
});

test('my place is known between two notes, but not far from them', () => {
  const box = (x: number) => ({ x, y: 0.3, width: 0.1, height: 0.3 });
  const s = shot('lob', { hit: 2, me: box(0.4), track: [{ time: 1.8, box: box(0.2) }, { time: 0, box: box(0) }] });
  assert.ok(Math.abs(placeAt(s, 1.9)!.x - 0.3) < 1e-9);
  assert.equal(placeAt(s, 2)!.x, 0.4);
  assert.equal(placeAt(s, 1)?.x, undefined);
  assert.deepEqual(around(s), { from: 0, to: 3.5 });
});

/** The body from auto.test.ts: 1 torso = 0.1 of the picture, hand placed relative to the hips. */
function body(time: number, handX: number, handY: number): BodySample {
  const lm: NormalizedLandmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));
  const set = (i: number, x: number, y: number) => (lm[i] = { x: 0.5 + x * 0.1, y: 0.5 - y * 0.1, z: 0, visibility: 1 });
  for (const [i, x, y] of [[0, 0, 1.4], [11, 0.35, 1], [12, -0.35, 1], [13, 0.4, 0.5], [14, -0.4, 0.5], [15, 0.4, 0], [23, 0.2, 0], [24, -0.2, 0], [25, 0.25, -0.8], [26, -0.25, -0.8], [27, 0.3, -1.6], [28, -0.3, -1.6], [16, handX, handY]])
    set(i, x, y);
  return { time, landmarks: lm, world: lm, aspect: 1 };
}
const swing = (from: [number, number], to: [number, number], at = 2) =>
  Array.from({ length: 61 }, (_, i) => {
    const k = 1 / (1 + Math.exp(-(i / 15 - at) * 18));
    return body(i / 15, from[0] + (to[0] - from[0]) * k, from[1] + (to[1] - from[1]) * k);
  });
const high = swing([-1.2, 1.4], [0.4, 2.2]);
const low = swing([-1.2, 0.1], [0.8, 0.9]);

test('the cutter names the shot, Wingotto measures it', () => {
  for (const [type, kind, side] of [['backhand', 'groundstroke', 'backhand'], ['forehand-volley', 'volley', 'forehand'], ['backhand-lob', 'lob', 'backhand']]) {
    const shots = packShots(low, 'right', shot(type));
    assert.equal(shots.length, 1);
    assert.deepEqual([shots[0].kind, shots[0].side], [kind, side]);
    assert.ok(Math.abs(shots[0].time - 2) < 0.4 && shots[0].measures.knee !== null);
  }
});

test('Wingotto decides about an unknown shot', () => {
  assert.equal(packShots(high, 'right', shot('unknown'))[0].kind, 'overhead');
  // Nothing found by itself, such as a soft touch: the body at the hit decides.
  const calm = Array.from({ length: 60 }, (_, i) => body(i / 15, -0.4, 0));
  const [soft] = packShots(calm, 'right', shot('unknown'));
  assert.equal(soft.kind, 'volley');
  assert.equal(soft.time, 2);
});

test('only the shot at the hit counts, and none when I am not readable there', () => {
  const two = [...low, ...swing([-1.2, 1.4], [0.4, 2.2]).map((s) => ({ ...s, time: s.time + 4.1 }))];
  assert.equal(packShots(two, 'right', shot('forehand')).length, 1);
  assert.deepEqual(packShots(low.map((s) => ({ ...s, landmarks: null, world: null })), 'right', shot('forehand')), []);
});
