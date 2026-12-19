import { countPairs, type PairResult } from './practice';
import { matchCounts, newExchange, validReview, type Exchange, type Contact, type Review } from './review';
import test from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_METRICS, POSE_LANDMARK } from './biomechanics';
import { buildCoachPlan, STROKES } from './coach';
import { scoreContactFrame } from './contactDetector';
import { buildMaximusExport, buildMaximusText, localDate } from './maximusExport';
import {
  recordPractice,
  compareWithPrevious,
  createProgressEntry,
  entriesForStroke,
  loadProgress,
  MAX_ENTRIES_PER_STROKE,
  saveProgressEntry,
  type KeyValueStore,
  type VerifiedEntry,
} from './progress';
import type { BiomechanicsMetrics, NormalizedLandmark } from '../types/padel';

const PRO: BiomechanicsMetrics = {
  ...EMPTY_METRICS,
  kneeBend: 135,
  leftKneeBend: 133,
  rightKneeBend: 137,
  racketElbowAngle: 105,
  shoulderTilt: 6,
  shoulderTiltSigned: 6,
  racketOrientation: 'Open',
  racketOrientationDeg: 18,
  contactPointCm: 32,
};

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  };
}

function attempt(
  id = 'rally',
  time = 2,
  x: Partial<Exchange> = {},
  reference: Contact | null = null
): VerifiedEntry {
  const review: Review = {
    my: { fileId: id, time, hand: 'right', crop: null, metrics: PRO },
    reference,
    referenceKind: 'personal',
    exchange: { ...newExchange(), view: 'front', pace: 'fast', height: 'net', intent: 'block', ...x },
  };
  const plan = buildCoachPlan('backhand-volley', PRO, reference?.metrics ?? null, review.exchange);
  return { ...createProgressEntry(plan, PRO, id, null, new Date(2026, 11, 19, 10, 0, time), review), review };
}

test('an empty frame or a lone elbow cannot trigger coaching or positive copy', () => {
  for (const metrics of [EMPTY_METRICS, { ...EMPTY_METRICS, racketElbowAngle: 110 }]) {
    const plan = buildCoachPlan('backhand-volley', metrics, PRO);
    assert.equal(plan.hasData, false);
    assert.equal(plan.cue, '');
    assert.equal(plan.drill, '');
    assert.doesNotMatch(buildMaximusText(createProgressEntry(plan, metrics, null, null)), /Sieht gut/);
  }
  assert.equal(buildCoachPlan('bajada', PRO, EMPTY_METRICS).hasData, false);
  assert.equal(STROKES.length, 5);
});

test('one frame never diagnoses swing length, timing or racket angle', () => {
  for (const s of STROKES) {
    const a = buildCoachPlan(s.id, PRO, PRO);
    const b = buildCoachPlan(
      s.id,
      { ...PRO, contactPointCm: -10, racketOrientationDeg: -20, racketElbowAngle: 170 },
      PRO
    );
    assert.deepEqual(a, b);
    assert.ok(a.drill && a.cue);
  }
});

test('cue follows observed preparation, recovery, low ball or fast block', () => {
  assert.match(attempt().cues[0], /Mitte/);
  assert.match(attempt('a', 2, { height: 'low' }).cues[0], /tiefen/);
  assert.match(attempt('a', 2, { before: { time: 1, ready: 'moving' } }).cues[0], /beide Seiten/);
  assert.match(attempt('a', 2, { reply: { time: 3, ready: 'moving' } }).cues[0], /Schläger/);
  assert.equal(attempt().cues.length, 1);
});

test('progress only matches separate reps under the same known conditions and reference', () => {
  const ref = attempt('reference').review.my;
  const prev = attempt('p', 2, {}, ref);
  for (const changed of [
    { ...ref, fileId: 'b' },
    { ...ref, time: 3 },
    { ...ref, hand: 'left' as const },
    { ...ref, crop: { x: 0.1, y: 0.3, width: 0.4, height: 0.3 } },
    null,
  ]) {
    assert.deepEqual(compareWithPrevious(attempt('x', 2, {}, changed), [prev]), []);
  }
  assert.equal(compareWithPrevious(attempt('x', 2, { pace: 'unknown' }, ref), [prev]), null);
  for (const x of [
    { view: 'rear' },
    { pace: 'slow' },
    { intent: 'attack' },
    { height: 'low' },
    { session: 'match' },
  ] as Partial<Exchange>[]) {
    assert.deepEqual(compareWithPrevious(attempt('x', 2, x, ref), [prev]), []);
  }
  assert.deepEqual(compareWithPrevious(attempt('x', 2, {}, ref), [prev]), [prev]);
  assert.deepEqual(compareWithPrevious(prev, [prev]), []);
});

test('same clip and time update once, separate contacts in a clip are retained', () => {
  const store = memoryStore();
  const first = saveProgressEntry(attempt(), store)![0];
  const next = saveProgressEntry(attempt('rally', 2.03, { height: 'low' }), store)!;
  assert.equal(next.length, 1);
  assert.equal(next[0].id, first.id);
  assert.equal(next[0].review!.exchange.height, 'low');
  assert.equal(saveProgressEntry(attempt('rally', 5), store)!.length, 2);
  assert.equal(saveProgressEntry(attempt('rally', 2, {}, first.review!.my), store), null);
  assert.equal(saveProgressEntry(attempt(), null), null);
});

test('legacy history stays in storage without counting as verified progress', () => {
  const store = memoryStore();
  store.setItem('wingotto.progress.v1', JSON.stringify([{ ...attempt(), review: undefined }]));
  assert.equal(entriesForStroke(loadProgress(store), 'backhand-volley').length, 0);
  assert.equal(saveProgressEntry(attempt(), store)!.length, 2);
});

test('match counts ignore unclear replies, training and duplicates, including winners only once', () => {
  const m = { session: 'match', firstVolley: true, match: 'A' } as const;
  const win = attempt('a', 1, { ...m, outcome: 'winner' }).review;
  const lost = attempt('b', 2, { ...m, outcome: 'lost', reply: { time: 3, ready: 'moving' } }).review;
  const error = attempt('c', 4, { ...m, outcome: 'error' }).review;
  const kept = attempt('d', 5, { ...m, outcome: 'held', reply: { time: 6, ready: 'ready' } }).review;
  assert.deepEqual(matchCounts([win, lost, win, error, kept, attempt().review, attempt('e', 6, m).review]), [
    { match: 'A', kept: 2, lost: 2, won: 1 },
  ]);
  assert.equal(
    matchCounts(
      Array.from({ length: 12 }, (_, i) => attempt(String(i), 1, { ...m, outcome: 'winner' }).review)
    )[0].kept,
    10
  );
  for (const x of [
    { outcome: 'held' },
    { outcome: 'lost' },
    { before: { time: 3, ready: 'ready' } },
    { reply: { time: 1, ready: 'ready' } },
    { reply: { time: 3, ready: 'ready' }, outcome: 'winner' },
  ] as Partial<Exchange>[]) {
    assert.equal(validReview(attempt('e', 2, { session: 'match', ...x }).review, 'backhand-volley'), false);
  }
});

test('progress log trims each stroke to the newest entries', () => {
  const store = memoryStore();
  for (let i = 0; i < MAX_ENTRIES_PER_STROKE + 5; i++) saveProgressEntry(attempt('c' + i, i), store);
  const kept = entriesForStroke(loadProgress(store), 'backhand-volley');
  assert.equal(kept.length, MAX_ENTRIES_PER_STROKE);
  assert.equal(kept[0].clipName, 'c' + (MAX_ENTRIES_PER_STROKE + 4));
});

test('confirmed export keeps all six original keys, metric names, types and local date', () => {
  const entry = attempt();
  const payload = JSON.parse(JSON.stringify(buildMaximusExport(entry)));
  assert.deepEqual(payload, {
    source: 'wingotto',
    date: '2026-12-19',
    stroke: 'Rückhandvolley',
    cues: entry.cues,
    drill: entry.drill,
    metrics: { kneeLeftDeg: 133, kneeRightDeg: 137, elbowDeg: 105, contactCm: 32 },
  });
  assert.equal(typeof payload.cues[0], 'string');
  assert.equal(typeof payload.drill, 'string');
  assert.match(buildMaximusText(entry), /00:02.00/);
  assert.equal(
    buildMaximusExport({ ...entry, metrics: { ...entry.metrics, kneeLeftDeg: null } }).metrics.kneeLeftDeg,
    null
  );
});

test('Maximus export has the agreed compact shape', () => {
  const my = { ...PRO, contactPointCm: 8 };
  const entry = createProgressEntry(
    buildCoachPlan('bandeja-vibora', my, PRO),
    my,
    null,
    null,
    new Date(2026, 11, 19, 9, 0)
  );
  const ex = buildMaximusExport(entry);
  assert.deepEqual(Object.keys(ex), ['source', 'date', 'stroke', 'cues', 'drill', 'metrics']);
  assert.equal(ex.source, 'wingotto');
  assert.equal(ex.date, '2026-12-19');
  assert.equal(ex.stroke, 'Bandeja / Víbora');
  assert.deepEqual(ex.metrics, { kneeLeftDeg: 133, kneeRightDeg: 137, elbowDeg: 105, contactCm: 8 });
  assert.equal(localDate(new Date(2026, 0, 5)), '2026-01-05');
  assert.match(buildMaximusText(entry), /Übung: /);
});

test('scoreContactFrame in overhead mode prefers the wrist above the head', () => {
  const pose = (wristY: number): NormalizedLandmark[] => {
    const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.95 }));
    lm[POSE_LANDMARK.LEFT_SHOULDER] = { x: 0.45, y: 0.4, visibility: 0.95 };
    lm[POSE_LANDMARK.RIGHT_SHOULDER] = { x: 0.55, y: 0.4, visibility: 0.95 };
    lm[POSE_LANDMARK.LEFT_HIP] = { x: 0.46, y: 0.6, visibility: 0.95 };
    lm[POSE_LANDMARK.RIGHT_HIP] = { x: 0.54, y: 0.6, visibility: 0.95 };
    lm[POSE_LANDMARK.RIGHT_WRIST] = { x: 0.62, y: wristY, visibility: 0.95 };
    return lm;
  };
  const high = scoreContactFrame(pose(0.15), null, 'right', { contactStyle: 'overhead' });
  const low = scoreContactFrame(pose(0.5), null, 'right', { contactStyle: 'overhead' });
  assert.ok(high > low);
  // Volley mode ignores height
  assert.equal(scoreContactFrame(pose(0.15), null, 'right'), scoreContactFrame(pose(0.5), null, 'right'));
});

test('two-ball practice counts errors and readiness separately and never alters the match or export', () => {
  const store = memoryStore();
  const entry = attempt();
  const saved = saveProgressEntry(entry, store)!;
  const before = buildMaximusExport(saved[0]);
  const pairs: PairResult[] = ['first-error', 'moving-in', 'ready-in', 'ready-out', 'moving-out'];
  assert.deepEqual(countPairs(pairs), { attempts: 5, replies: 4, ready: 2, inPlay: 2, firstErrors: 1 });
  assert.ok(recordPractice(entry.id, pairs, store));
  const result = loadProgress(store)[0];
  assert.deepEqual(result.pairs, pairs);
  assert.deepEqual(buildMaximusExport(result), before);
  assert.equal(recordPractice(entry.id, new Array(21).fill('ready-in'), store), null);
  assert.deepEqual(saveProgressEntry(attempt(), store)![0].pairs, pairs);
  assert.equal(recordPractice(entry.id, [], store)![0].pairs!.length, 0);
  assert.equal(matchCounts([result.review!]).length, 0);
  assert.ok(buildMaximusText(result).length <= 200);
});
