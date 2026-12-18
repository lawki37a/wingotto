import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateContactPointCm3D,
  calculateJointAngle,
  calculateJointAngle3D,
  extractBiomechanics,
  POSE_LANDMARK,
  toIsotropic,
} from './biomechanics';
import { MAX_SMOOTHING_GAP_SEC, smoothPose } from './poseSmoothing';
import type { NormalizedLandmark } from '../types/padel';

const V = 0.9;

function pose(points: Partial<Record<number, [number, number, number?]>>): NormalizedLandmark[] {
  return Array.from({ length: 33 }, (_, i) => {
    const p = points[i];
    return p ? { x: p[0], y: p[1], z: p[2] ?? 0, visibility: V } : { x: 0, y: 0, z: 0, visibility: 0 };
  });
}

test('toIsotropic corrects 2D angles for widescreen video', () => {
  // A true 45 degree elbow in a 16:9 frame: 1 px across = 1 px down,
  // but in normalized coords x is divided by 16 and y by 9.
  const aspect = 16 / 9;
  const raw: NormalizedLandmark[] = [
    { x: 0.5, y: 0.2, visibility: V },
    { x: 0.5, y: 0.5, visibility: V },
    { x: 0.5 + 0.3 / aspect, y: 0.2, visibility: V },
  ];
  const skewed = calculateJointAngle(raw[0], raw[1], raw[2]);
  const [a, b, c] = toIsotropic(raw, aspect);
  assert.notEqual(skewed, 45);
  assert.equal(calculateJointAngle(a, b, c), 45);
});

test('calculateJointAngle3D sees a bend that is hidden in 2D', () => {
  // Arm bent 90 degrees straight toward the camera: flat on screen, bent in 3D
  const sh = { x: 0, y: 0, z: 0, visibility: V };
  const el = { x: 0, y: 0.3, z: 0, visibility: V };
  const wr = { x: 0, y: 0.3, z: -0.3, visibility: V };
  assert.equal(calculateJointAngle3D(sh, el, wr), 90);
});

test('calculateContactPointCm3D gives the same answer whichever way the player faces', () => {
  // Right-hander, chest facing -z (toward camera), wrist 40 cm in front of right shoulder
  const facingCamera = pose({
    [POSE_LANDMARK.NOSE]: [0, -0.55, -0.1],
    [POSE_LANDMARK.LEFT_SHOULDER]: [0.2, -0.45, 0],
    [POSE_LANDMARK.RIGHT_SHOULDER]: [-0.2, -0.45, 0],
    [POSE_LANDMARK.RIGHT_WRIST]: [-0.2, -0.3, -0.4],
  });
  // Same body rotated 180 degrees (filmed from behind)
  const facingAway = facingCamera.map((p) => ({ ...p, x: -p.x, z: -(p.z ?? 0) }));
  assert.equal(calculateContactPointCm3D(facingCamera, 'right'), 40);
  assert.equal(calculateContactPointCm3D(facingAway, 'right'), 40);
});

test('extractBiomechanics prefers world landmarks for joint angles', () => {
  const image = pose({
    [POSE_LANDMARK.RIGHT_SHOULDER]: [0.5, 0.3],
    [POSE_LANDMARK.RIGHT_ELBOW]: [0.5, 0.4],
    [POSE_LANDMARK.RIGHT_WRIST]: [0.5, 0.5],
  });
  const world = pose({
    [POSE_LANDMARK.RIGHT_SHOULDER]: [0, 0, 0],
    [POSE_LANDMARK.RIGHT_ELBOW]: [0, 0.3, 0],
    [POSE_LANDMARK.RIGHT_WRIST]: [0, 0.3, -0.3],
  });
  assert.equal(extractBiomechanics(image, 'right').racketElbowAngle, 180);
  assert.equal(
    extractBiomechanics(image, 'right', { worldLandmarks: world }).racketElbowAngle,
    90
  );
});

test('smoothPose blends consecutive frames and resets on seeks', () => {
  const a: NormalizedLandmark[] = [{ x: 0, y: 0, z: 0, visibility: V }];
  const b: NormalizedLandmark[] = [{ x: 1, y: 1, z: 1, visibility: V }];
  const first = smoothPose(null, 1.0, a, null);
  assert.deepEqual(first.landmarks, a);

  const next = smoothPose(first, 1.033, b, null, 0.5);
  assert.equal(next.landmarks[0].x, 0.5);

  const afterSeek = smoothPose(first, 1.0 + MAX_SMOOTHING_GAP_SEC + 0.5, b, null, 0.5);
  assert.deepEqual(afterSeek.landmarks, b);

  const rewind = smoothPose(first, 0.5, b, null, 0.5);
  assert.deepEqual(rewind.landmarks, b);
});
