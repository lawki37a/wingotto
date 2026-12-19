import { armMoved } from './videoEvidence';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateContactPointCm,
  calculateJointAngle,
  calculateRacketOrientation,
  calculateShoulderTilt,
  extractBiomechanics,
  mapCroppedLandmarksToFullFrame,
  normalizeRoiBox,
  POSE_LANDMARK,
} from './biomechanics';
import type { NormalizedLandmark } from '../types/padel';

function makeEmptyPose(): NormalizedLandmark[] {
  return Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0 }));
}

test('calculateJointAngle computes exact 90 and 180 degree angles', () => {
  const rightAngle = calculateJointAngle(
    { x: 0, y: 0, visibility: 0.9 },
    { x: 0, y: 1, visibility: 0.9 },
    { x: 1, y: 1, visibility: 0.9 }
  );
  assert.equal(rightAngle, 90);

  const straightLine = calculateJointAngle(
    { x: 0, y: 0, visibility: 0.9 },
    { x: 0, y: 0.5, visibility: 0.9 },
    { x: 0, y: 1, visibility: 0.9 }
  );
  assert.equal(straightLine, 180);
});

test('calculateRacketOrientation classifies Open, Flat, and Closed faces from wrist, index, and pinky', () => {
  const openFace = calculateRacketOrientation(
    { x: 0.6, y: 0.5, visibility: 0.95 },
    { x: 0.65, y: 0.44, visibility: 0.95 }, // index elevated above pinky & wrist
    { x: 0.64, y: 0.49, visibility: 0.95 },
    'right'
  );
  assert.equal(openFace.orientation, 'Open');

  const flatFace = calculateRacketOrientation(
    { x: 0.6, y: 0.5, visibility: 0.95 },
    { x: 0.65, y: 0.5, visibility: 0.95 },
    { x: 0.65, y: 0.5, visibility: 0.95 },
    'right'
  );
  assert.equal(flatFace.orientation, 'Flat');

  const closedFace = calculateRacketOrientation(
    { x: 0.6, y: 0.5, visibility: 0.95 },
    { x: 0.65, y: 0.57, visibility: 0.95 }, // index rolled downward below pinky & wrist
    { x: 0.64, y: 0.51, visibility: 0.95 },
    'right'
  );
  assert.equal(closedFace.orientation, 'Closed');
});

test('calculateContactPointCm measures forward wrist extension relative to lead shoulder', () => {
  const pose = makeEmptyPose();
  pose[POSE_LANDMARK.LEFT_SHOULDER] = { x: 0.43, y: 0.35, visibility: 0.95 };
  pose[POSE_LANDMARK.RIGHT_SHOULDER] = { x: 0.57, y: 0.35, visibility: 0.95 };
  pose[POSE_LANDMARK.LEFT_HIP] = { x: 0.45, y: 0.55, visibility: 0.95 };
  pose[POSE_LANDMARK.RIGHT_HIP] = { x: 0.55, y: 0.55, visibility: 0.95 };

  // Wrist far out in front of hitting side
  pose[POSE_LANDMARK.RIGHT_WRIST] = { x: 0.72, y: 0.42, visibility: 0.95 };
  const earlyCm = calculateContactPointCm(pose, 'right');
  assert.ok(earlyCm !== null && earlyCm > 25, `Expected >25cm, got ${earlyCm}`);

  // Wrist jammed close to hitting shoulder (late)
  pose[POSE_LANDMARK.RIGHT_WRIST] = { x: 0.59, y: 0.45, visibility: 0.95 };
  const lateCm = calculateContactPointCm(pose, 'right');
  assert.ok(lateCm !== null && lateCm < 10, `Expected <10cm, got ${lateCm}`);
});

test('calculateShoulderTilt measures level and tilted shoulders accurately', () => {
  const level = calculateShoulderTilt(
    { x: 0.4, y: 0.3, visibility: 0.95 },
    { x: 0.6, y: 0.3, visibility: 0.95 }
  );
  assert.equal(level.absDeg, 0);

  const tilted45 = calculateShoulderTilt(
    { x: 0.4, y: 0.3, visibility: 0.95 },
    { x: 0.6, y: 0.5, visibility: 0.95 }
  );
  assert.equal(tilted45.absDeg, 45);
});

test('extractBiomechanics switches racket arm and hand between right and left handedness', () => {
  const pose = makeEmptyPose();
  pose[POSE_LANDMARK.RIGHT_SHOULDER] = { x: 0.6, y: 0.3, visibility: 0.95 };
  pose[POSE_LANDMARK.RIGHT_ELBOW] = { x: 0.6, y: 0.5, visibility: 0.95 };
  pose[POSE_LANDMARK.RIGHT_WRIST] = { x: 0.8, y: 0.5, visibility: 0.95 };
  pose[POSE_LANDMARK.RIGHT_INDEX] = { x: 0.85, y: 0.44, visibility: 0.95 };
  pose[POSE_LANDMARK.RIGHT_PINKY] = { x: 0.84, y: 0.5, visibility: 0.95 };

  pose[POSE_LANDMARK.LEFT_SHOULDER] = { x: 0.4, y: 0.3, visibility: 0.95 };
  pose[POSE_LANDMARK.LEFT_ELBOW] = { x: 0.4, y: 0.5, visibility: 0.95 };
  pose[POSE_LANDMARK.LEFT_WRIST] = { x: 0.4, y: 0.7, visibility: 0.95 };
  pose[POSE_LANDMARK.LEFT_INDEX] = { x: 0.36, y: 0.76, visibility: 0.95 };
  pose[POSE_LANDMARK.LEFT_PINKY] = { x: 0.37, y: 0.71, visibility: 0.95 };

  const rightMetrics = extractBiomechanics(pose, 'right');
  const leftMetrics = extractBiomechanics(pose, 'left');

  assert.equal(rightMetrics.racketElbowAngle, 90);
  assert.equal(rightMetrics.racketOrientation, 'Open');
  assert.equal(leftMetrics.racketElbowAngle, 180);
  assert.equal(leftMetrics.racketOrientation, 'Closed');
});

test('a motionless pose cannot verify contact, even when translated', () => {
  const pose = makeEmptyPose();
  for (const id of [POSE_LANDMARK.RIGHT_SHOULDER, POSE_LANDMARK.RIGHT_HIP, POSE_LANDMARK.RIGHT_WRIST])
    pose[id].visibility = 1;
  pose[POSE_LANDMARK.RIGHT_HIP].y = 0.76;
  assert.equal(armMoved(pose, pose, 'right', 1.8), false);
  assert.equal(
    armMoved(
      pose,
      pose.map((p) => ({ ...p, x: p.x + 0.3 })),
      'right',
      1.8
    ),
    false
  );
});

test('motion must belong to the selected, visible hitting arm', () => {
  const pose = makeEmptyPose();
  for (const id of [POSE_LANDMARK.RIGHT_SHOULDER, POSE_LANDMARK.RIGHT_HIP, POSE_LANDMARK.RIGHT_WRIST])
    pose[id].visibility = 1;
  pose[POSE_LANDMARK.RIGHT_HIP].y = 0.76;
  const next = pose.map((p) => ({ ...p }));
  next[POSE_LANDMARK.RIGHT_WRIST].x = 0.62;
  assert.equal(armMoved(pose, next, 'right', 1.8), true);
  assert.equal(armMoved(pose, next, 'left', 1.8), false);
  next[POSE_LANDMARK.RIGHT_WRIST].visibility = 0.05;
  assert.equal(armMoved(pose, next, 'right', 1.8), false);
});

test('mapCroppedLandmarksToFullFrame and normalizeRoiBox remain accurate', () => {
  const mapped = mapCroppedLandmarksToFullFrame([{ x: 0.5, y: 0.5, visibility: 1 }], {
    x: 0.2,
    y: 0.1,
    width: 0.4,
    height: 0.6,
  });
  assert.ok(Math.abs(mapped[0].x - 0.4) < 1e-6);
  assert.ok(Math.abs(mapped[0].y - 0.4) < 1e-6);

  const tiny = normalizeRoiBox(0.5, 0.5, 0.51, 0.51);
  assert.equal(tiny, null);
});
