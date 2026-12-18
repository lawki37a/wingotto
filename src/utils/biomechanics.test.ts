import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateContactPointCm,
  calculateJointAngle,
  calculateRacketOrientation,
  calculateShoulderTilt,
  extractBiomechanics,
  generateCoachingCues,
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

test('generateCoachingCues outputs plain-language coaching cues without raw delta numbers', () => {
  const cues = generateCoachingCues(
    {
      kneeBend: 152,
      leftKneeBend: 152,
      rightKneeBend: 152,
      racketElbowAngle: 132,
      shoulderTilt: 10,
      shoulderTiltSigned: 10,
      racketOrientation: 'Flat',
      racketOrientationDeg: 0,
      contactPointCm: 10,
    },
    {
      kneeBend: 136,
      leftKneeBend: 136,
      rightKneeBend: 136,
      racketElbowAngle: 100,
      shoulderTilt: 4,
      shoulderTiltSigned: 4,
      racketOrientation: 'Open',
      racketOrientationDeg: 22,
      contactPointCm: 34,
    }
  );

  assert.equal(cues.length, 3);
  assert.equal(cues[0].headline, 'Stance: Too upright — sink lower into your knees');
  assert.equal(cues[1].headline, 'Prep: Swing too big — keep elbow tighter');
  assert.equal(cues[2].headline, 'Contact: Hitting too late — meet the ball further in front');
  // Ensure zero confusing raw delta degree numbers appear in coaching cues
  for (const cue of cues) {
    assert.equal(/[+-]\d+°/.test(cue.headline), false);
  }
});

test('generateCoachingCues reports positive feedback when matched with Pro', () => {
  const cues = generateCoachingCues(
    {
      kneeBend: 138,
      leftKneeBend: 138,
      rightKneeBend: 138,
      racketElbowAngle: 104,
      shoulderTilt: 5,
      shoulderTiltSigned: 5,
      racketOrientation: 'Open',
      racketOrientationDeg: 20,
      contactPointCm: 32,
    },
    {
      kneeBend: 135,
      leftKneeBend: 135,
      rightKneeBend: 135,
      racketElbowAngle: 100,
      shoulderTilt: 4,
      shoulderTiltSigned: 4,
      racketOrientation: 'Open',
      racketOrientationDeg: 22,
      contactPointCm: 35,
    }
  );

  assert.equal(cues[0].headline, 'Stance: Good depth');
  assert.equal(cues[0].tone, 'good');
  assert.equal(cues[1].headline, 'Prep: Compact and controlled');
  assert.equal(cues[1].tone, 'good');
  assert.equal(cues[2].tone, 'good');
});

test('mapCroppedLandmarksToFullFrame and normalizeRoiBox remain accurate', () => {
  const mapped = mapCroppedLandmarksToFullFrame(
    [{ x: 0.5, y: 0.5, visibility: 1 }],
    { x: 0.2, y: 0.1, width: 0.4, height: 0.6 }
  );
  assert.ok(Math.abs(mapped[0].x - 0.4) < 1e-6);
  assert.ok(Math.abs(mapped[0].y - 0.4) < 1e-6);

  const tiny = normalizeRoiBox(0.5, 0.5, 0.51, 0.51);
  assert.equal(tiny, null);
});
