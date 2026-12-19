import test from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_METRICS, POSE_LANDMARK } from './biomechanics';
import { buildCoachPlan, MAX_CUES, STROKES } from './coach';
import { scoreContactFrame } from './contactDetector';
import { buildMaximusExport, buildMaximusText, localDate } from './maximusExport';
import {
  compareWithPrevious,
  createProgressEntry,
  entriesForStroke,
  loadProgress,
  MAX_ENTRIES_PER_STROKE,
  saveProgressEntry,
  type KeyValueStore,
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

test('buildCoachPlan gives at most 3 cues, biggest mistake first, plus a matching drill', () => {
  const my: BiomechanicsMetrics = {
    ...PRO,
    kneeBend: 165, // 30° too upright (tolerance 10 → severity 2)
    racketElbowAngle: 125, // 20° bigger swing (tolerance 14 → 0.43)
    contactPointCm: 10, // 22 cm late (tolerance 8 → 1.75)
    racketOrientationDeg: -20, // 38° more closed (tolerance 14 → 1.71)
  };
  const plan = buildCoachPlan('forehand-volley', my, PRO);
  assert.equal(plan.hasData, true);
  assert.ok(plan.cues.length <= MAX_CUES);
  assert.deepEqual(
    plan.cues.map((c) => c.faultId),
    ['upright', 'late-contact', 'face-closed']
  );
  assert.match(plan.drill, /Tiefe Volleys/);
  // Plain language: no raw numbers or degree signs in the cue text
  for (const c of plan.cues) assert.doesNotMatch(c.text, /\d|°/);
});

test('buildCoachPlan returns no cues and the default drill when the player matches the pro', () => {
  const plan = buildCoachPlan('smash', PRO, PRO);
  assert.equal(plan.cues.length, 0);
  assert.match(plan.drill, /Smash-Serie/);
});

test('buildCoachPlan uses stroke-specific wording and reports missing data', () => {
  const my = { ...PRO, racketElbowAngle: 80 };
  const smash = buildCoachPlan('smash', my, PRO);
  assert.equal(smash.cues[0].faultId, 'arm-not-extended');
  assert.match(smash.cues[0].text, /höchsten Punkt/);
  assert.equal(buildCoachPlan('bajada', EMPTY_METRICS, PRO).hasData, false);
  assert.equal(STROKES.length, 5);
});

test('progress log keeps entries per stroke and spots whether the main mistake improved', () => {
  const store = memoryStore();
  const lateMy = { ...PRO, contactPointCm: 8 };
  const first = buildCoachPlan('backhand-volley', lateMy, PRO);
  const e1 = createProgressEntry(first, lateMy, 'clip1.mp4', 'pro.mp4', new Date('2026-12-10T10:00:00Z'));
  saveProgressEntry(e1, store);
  assert.equal(e1.mainFault, 'late-contact');

  const betterMy = { ...PRO, contactPointCm: 20 };
  const second = buildCoachPlan('backhand-volley', betterMy, PRO);
  const prev = entriesForStroke(loadProgress(store), 'backhand-volley')[0];
  assert.equal(compareWithPrevious(second, prev)?.verdict, 'better');

  const fixed = buildCoachPlan('backhand-volley', PRO, PRO);
  assert.equal(compareWithPrevious(fixed, prev)?.verdict, 'fixed');

  // Different stroke: no comparison
  assert.equal(compareWithPrevious(buildCoachPlan('smash', PRO, PRO), prev), null);

  // No video data stored, only small metadata
  assert.ok(store.data.get('wingotto.progress.v1')!.length < 2000);
});

test('progress log trims each stroke to the newest entries', () => {
  const store = memoryStore();
  const plan = buildCoachPlan('smash', PRO, PRO);
  for (let i = 0; i < MAX_ENTRIES_PER_STROKE + 5; i++) {
    saveProgressEntry(createProgressEntry(plan, PRO, `c${i}`, null, new Date(Date.UTC(2026, 0, 1, 0, i))), store);
  }
  const kept = entriesForStroke(loadProgress(store), 'smash');
  assert.equal(kept.length, MAX_ENTRIES_PER_STROKE);
  assert.equal(kept[0].clipName, `c${MAX_ENTRIES_PER_STROKE + 4}`);
});

test('Maximus export has the agreed compact shape', () => {
  const my = { ...PRO, contactPointCm: 8 };
  const entry = createProgressEntry(buildCoachPlan('bandeja-vibora', my, PRO), my, null, null, new Date(2026, 11, 19, 9, 0));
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
  assert.equal(
    scoreContactFrame(pose(0.15), null, 'right'),
    scoreContactFrame(pose(0.5), null, 'right')
  );
});
