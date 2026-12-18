import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateJointAngle,
  calculateShoulderTilt,
  computeComparisonDeltas,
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

test('calculateJointAngle returns null for low-visibility landmarks', () => {
  const angle = calculateJointAngle(
    { x: 0, y: 0, visibility: 0.1 },
    { x: 0, y: 1, visibility: 0.9 },
    { x: 1, y: 1, visibility: 0.9 }
  );
  assert.equal(angle, null);
});

test('calculateShoulderTilt measures level and tilted shoulders accurately', () => {
  const level = calculateShoulderTilt(
    { x: 0.4, y: 0.3, visibility: 0.95 },
    { x: 0.6, y: 0.3, visibility: 0.95 }
  );
  assert.equal(level.absDeg, 0);
  assert.equal(level.signedDeg, 0);

  const tilted45 = calculateShoulderTilt(
    { x: 0.4, y: 0.3, visibility: 0.95 },
    { x: 0.6, y: 0.5, visibility: 0.95 }
  );
  assert.equal(tilted45.absDeg, 45);
  assert.equal(tilted45.signedDeg, 45);
});

test('extractBiomechanics switches racket arm between right and left handedness', () => {
  const pose = makeEmptyPose();
  // Right arm: 90 deg elbow
  pose[POSE_LANDMARK.RIGHT_SHOULDER] = { x: 0.6, y: 0.3, visibility: 0.95 };
  pose[POSE_LANDMARK.RIGHT_ELBOW] = { x: 0.6, y: 0.5, visibility: 0.95 };
  pose[POSE_LANDMARK.RIGHT_WRIST] = { x: 0.8, y: 0.5, visibility: 0.95 };

  // Left arm: straight 180 deg elbow
  pose[POSE_LANDMARK.LEFT_SHOULDER] = { x: 0.4, y: 0.3, visibility: 0.95 };
  pose[POSE_LANDMARK.LEFT_ELBOW] = { x: 0.4, y: 0.5, visibility: 0.95 };
  pose[POSE_LANDMARK.LEFT_WRIST] = { x: 0.4, y: 0.7, visibility: 0.95 };

  // Knees: 135 deg
  pose[POSE_LANDMARK.RIGHT_HIP] = { x: 0.55, y: 0.55, visibility: 0.9 };
  pose[POSE_LANDMARK.RIGHT_KNEE] = { x: 0.55, y: 0.75, visibility: 0.9 };
  pose[POSE_LANDMARK.RIGHT_ANKLE] = { x: 0.65, y: 0.85, visibility: 0.9 };

  const rightMetrics = extractBiomechanics(pose, 'right');
  const leftMetrics = extractBiomechanics(pose, 'left');

  assert.equal(rightMetrics.racketElbowAngle, 90);
  assert.equal(leftMetrics.racketElbowAngle, 180);
  assert.equal(rightMetrics.kneeBend, 135);
  assert.equal(rightMetrics.shoulderTilt, 0);
});

test('computeComparisonDeltas formats clear higher/deeper knee comparison string', () => {
  const delta = computeComparisonDeltas(
    {
      kneeBend: 148,
      leftKneeBend: 148,
      rightKneeBend: 148,
      racketElbowAngle: 118,
      shoulderTilt: 9,
      shoulderTiltSigned: 9,
    },
    {
      kneeBend: 134,
      leftKneeBend: 134,
      rightKneeBend: 134,
      racketElbowAngle: 102,
      shoulderTilt: 4,
      shoulderTiltSigned: 4,
    }
  );

  assert.equal(delta.kneeDelta, 14);
  assert.equal(delta.kneeSummary, 'Knee: +14° higher than Pro');
  assert.equal(delta.elbowDelta, 16);
  assert.equal(delta.elbowSummary, 'Elbow: +16° wider than Pro');
  assert.equal(delta.shoulderTiltDelta, 5);
  assert.equal(delta.shoulderSummary, 'Shoulder Tilt: +5° steeper than Pro');
});

test('mapCroppedLandmarksToFullFrame maps ROI coordinates accurately', () => {
  const mapped = mapCroppedLandmarksToFullFrame(
    [{ x: 0.5, y: 0.5, visibility: 1 }],
    { x: 0.2, y: 0.1, width: 0.4, height: 0.6 }
  );
  assert.ok(Math.abs(mapped[0].x - 0.4) < 1e-6);
  assert.ok(Math.abs(mapped[0].y - 0.4) < 1e-6);
});

test('normalizeRoiBox handles reverse drags and rejects tiny taps', () => {
  const box = normalizeRoiBox(0.8, 0.7, 0.2, 0.1);
  assert.ok(box);
  assert.ok(Math.abs(box.x - 0.2) < 1e-6);
  assert.ok(Math.abs(box.y - 0.1) < 1e-6);
  assert.ok(Math.abs(box.width - 0.6) < 1e-6);
  assert.ok(Math.abs(box.height - 0.6) < 1e-6);

  const tiny = normalizeRoiBox(0.5, 0.5, 0.51, 0.51);
  assert.equal(tiny, null);
});
