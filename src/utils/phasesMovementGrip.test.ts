import test from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_METRICS, POSE_LANDMARK } from './biomechanics';
import { readGrip } from './gripCheck';
import { analyzeMovement, compareMovement } from './movement';
import { comparePhase } from './strokePhases';
import type { NormalizedLandmark } from '../types/padel';

test('readGrip names the grip from the bevel under the index knuckle', () => {
  const c = { x: 100, y: 100 };
  // Right-hander, knuckle up and to the right (45° clockwise) = bevel 2 = continental
  const cont = readGrip(c, { x: 150, y: 50 }, 'right');
  assert.equal(cont?.bevel, 2);
  assert.equal(cont?.gripName, 'Continental');
  assert.ok(cont?.isContinental);
  // Straight right (90°) = bevel 3 = eastern forehand
  assert.equal(readGrip(c, { x: 160, y: 100 }, 'right')?.gripName, 'Eastern forehand');
  // Straight up = bevel 1
  assert.equal(readGrip(c, { x: 100, y: 40 }, 'right')?.bevel, 1);
  // Left-hander counts the other way: up-left is continental
  assert.equal(readGrip(c, { x: 50, y: 50 }, 'left')?.gripName, 'Continental');
  // A mirrored selfie flips it back
  assert.equal(readGrip(c, { x: 50, y: 50 }, 'right', true)?.gripName, 'Continental');
  assert.equal(readGrip(c, c, 'right'), null);
});

test('comparePhase reports differences without a diagnosis', () => {
  const mark = (m: Partial<typeof EMPTY_METRICS>) => ({ timeSec: 0, metrics: { ...EMPTY_METRICS, ...m } });
  assert.equal(comparePhase('ready', null, null).tone, 'neutral');
  assert.equal(comparePhase('ready', mark({ kneeBend: 160 }), mark({ kneeBend: 135 })).tone, 'neutral');
  assert.equal(comparePhase('ready', mark({ kneeBend: 138 }), mark({ kneeBend: 135 })).tone, 'neutral');
  const late = comparePhase('contact', mark({ contactPointCm: 5 }), mark({ contactPointCm: 35 }));
  assert.equal(late.tone, 'neutral');
  assert.match(late.headline, /30 cm/);
  assert.equal(comparePhase('backswing', mark({ racketElbowAngle: 150 }), mark({ racketElbowAngle: 100 })).tone, 'neutral');
});

function standingPose(t: number, hopAt: number[], hipShift = 0, feetApart = 0.06): NormalizedLandmark[] {
  const hop = hopAt.some((h) => Math.abs(t - h) < 0.06) ? 0.04 : 0;
  const pts: Record<number, [number, number]> = {
    [POSE_LANDMARK.NOSE]: [0.5, 0.2],
    [POSE_LANDMARK.LEFT_SHOULDER]: [0.46, 0.3],
    [POSE_LANDMARK.RIGHT_SHOULDER]: [0.54, 0.3],
    [POSE_LANDMARK.LEFT_ELBOW]: [0.44, 0.4],
    [POSE_LANDMARK.RIGHT_ELBOW]: [0.56, 0.4],
    [POSE_LANDMARK.LEFT_WRIST]: [0.44, 0.48],
    [POSE_LANDMARK.RIGHT_WRIST]: [0.6, 0.45],
    [POSE_LANDMARK.LEFT_HIP]: [0.47, 0.5],
    [POSE_LANDMARK.RIGHT_HIP]: [0.53, 0.5],
    [POSE_LANDMARK.LEFT_KNEE]: [0.47 - feetApart / 2, 0.62],
    [POSE_LANDMARK.RIGHT_KNEE]: [0.53 + feetApart / 2, 0.62],
    [POSE_LANDMARK.LEFT_ANKLE]: [0.47 - feetApart, 0.75],
    [POSE_LANDMARK.RIGHT_ANKLE]: [0.53 + feetApart, 0.75],
  };
  return Array.from({ length: 33 }, (_, i) => {
    const p = pts[i];
    return p
      ? { x: p[0] + hipShift, y: p[1] - hop, visibility: 0.9 }
      : { x: 0, y: 0, visibility: 0 };
  });
}

test('analyzeMovement finds split steps, stance width and footwork activity', () => {
  const times = Array.from({ length: 46 }, (_, i) => i / 15);
  const pro = analyzeMovement(
    times.map((t) => ({ timeSec: t, landmarks: standingPose(t, [1, 2], Math.sin(t * 4) * 0.05, 0.08) })),
    'right'
  );
  const me = analyzeMovement(
    times.map((t) => ({ timeSec: t, landmarks: standingPose(t, [], 0, 0.02) })),
    'right'
  );
  assert.deepEqual(pro.splitStepTimes, [1, 2]);
  assert.deepEqual(me.splitStepTimes, []);
  assert.ok((pro.footworkActivity ?? 0) > (me.footworkActivity ?? 0));
  assert.ok((pro.avgStanceWidth ?? 0) > (me.avgStanceWidth ?? 0));

  const cues = compareMovement(me, pro);
  const byId = Object.fromEntries(cues.map((c) => [c.id, c.tone]));
  assert.equal(byId.split, 'neutral');
  assert.equal(byId.stance, 'neutral');
  assert.equal(byId.feet, 'neutral');
  const unequal = compareMovement({...me,durationSec:2,splitStepTimes:[1]}, {...pro,durationSec:6,splitStepTimes:[1,3,5]});
  assert.equal(unequal.length,1);
  assert.match(unequal[0].headline,/Zeitfenster/);
  assert.equal(unequal[0].tone,'neutral');
});

test('walking toward the camera is not a split step', () => {
  const times = Array.from({ length: 46 }, (_, i) => i / 15);
  const walk = analyzeMovement(
    times.map((t) => {
      const lm = standingPose(t, []);
      return { timeSec: t, landmarks: lm.map((p) => ({ ...p, y: p.y + t * 0.05 })) };
    }),
    'right'
  );
  assert.deepEqual(walk.splitStepTimes, []);
});
