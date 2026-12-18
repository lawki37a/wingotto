import type {
  BiomechanicsMetrics,
  ComparisonDelta,
  Handedness,
  NormalizedLandmark,
  RoiBox,
} from '../types/padel';

// MediaPipe Pose 33-landmark indices
export const POSE_LANDMARK = {
  NOSE: 0,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
} as const;

export const MIN_VISIBILITY = 0.35;

export const EMPTY_METRICS: BiomechanicsMetrics = {
  kneeBend: null,
  leftKneeBend: null,
  rightKneeBend: null,
  racketElbowAngle: null,
  shoulderTilt: null,
  shoulderTiltSigned: null,
};

function isLandmarkVisible(lm: NormalizedLandmark | undefined): lm is NormalizedLandmark {
  if (!lm) return false;
  if (!Number.isFinite(lm.x) || !Number.isFinite(lm.y)) return false;
  if (typeof lm.visibility === 'number' && lm.visibility < MIN_VISIBILITY) return false;
  return true;
}

/**
 * Calculates the interior angle in degrees [0..180] at vertex `b` formed by segments b->a and b->c.
 */
export function calculateJointAngle(
  a: NormalizedLandmark | undefined,
  b: NormalizedLandmark | undefined,
  c: NormalizedLandmark | undefined
): number | null {
  if (!isLandmarkVisible(a) || !isLandmarkVisible(b) || !isLandmarkVisible(c)) {
    return null;
  }

  const bax = a.x - b.x;
  const bay = a.y - b.y;
  const bcx = c.x - b.x;
  const bcy = c.y - b.y;

  const magBA = Math.hypot(bax, bay);
  const magBC = Math.hypot(bcx, bcy);
  if (magBA < 1e-6 || magBC < 1e-6) {
    return null;
  }

  const cosTheta = Math.max(-1, Math.min(1, (bax * bcx + bay * bcy) / (magBA * magBC)));
  const radians = Math.acos(cosTheta);
  return Math.round((radians * 180) / Math.PI);
}

/**
 * Calculates shoulder tilt relative to horizontal [0..90 deg].
 * Signed angle: positive means right shoulder is lower on screen than left shoulder.
 */
export function calculateShoulderTilt(
  leftShoulder: NormalizedLandmark | undefined,
  rightShoulder: NormalizedLandmark | undefined
): { absDeg: number | null; signedDeg: number | null } {
  if (!isLandmarkVisible(leftShoulder) || !isLandmarkVisible(rightShoulder)) {
    return { absDeg: null, signedDeg: null };
  }

  const dx = Math.abs(rightShoulder.x - leftShoulder.x);
  const dy = rightShoulder.y - leftShoulder.y; // y grows downward in image coordinates

  if (dx < 1e-5 && Math.abs(dy) < 1e-5) {
    return { absDeg: null, signedDeg: null };
  }

  const signedDeg = Math.round((Math.atan2(dy, Math.max(dx, 1e-5)) * 180) / Math.PI);
  return {
    absDeg: Math.abs(signedDeg),
    signedDeg,
  };
}

/**
 * Extracts padel biomechanical angles from a MediaPipe 33-landmark pose array.
 */
export function extractBiomechanics(
  landmarks: NormalizedLandmark[] | null | undefined,
  handedness: Handedness
): BiomechanicsMetrics {
  if (!landmarks || landmarks.length < 29) {
    return EMPTY_METRICS;
  }

  const leftKneeBend = calculateJointAngle(
    landmarks[POSE_LANDMARK.LEFT_HIP],
    landmarks[POSE_LANDMARK.LEFT_KNEE],
    landmarks[POSE_LANDMARK.LEFT_ANKLE]
  );

  const rightKneeBend = calculateJointAngle(
    landmarks[POSE_LANDMARK.RIGHT_HIP],
    landmarks[POSE_LANDMARK.RIGHT_KNEE],
    landmarks[POSE_LANDMARK.RIGHT_ANKLE]
  );

  let kneeBend: number | null = null;
  if (leftKneeBend !== null && rightKneeBend !== null) {
    kneeBend = Math.round((leftKneeBend + rightKneeBend) / 2);
  } else {
    kneeBend = leftKneeBend ?? rightKneeBend;
  }

  const racketElbowAngle =
    handedness === 'right'
      ? calculateJointAngle(
          landmarks[POSE_LANDMARK.RIGHT_SHOULDER],
          landmarks[POSE_LANDMARK.RIGHT_ELBOW],
          landmarks[POSE_LANDMARK.RIGHT_WRIST]
        )
      : calculateJointAngle(
          landmarks[POSE_LANDMARK.LEFT_SHOULDER],
          landmarks[POSE_LANDMARK.LEFT_ELBOW],
          landmarks[POSE_LANDMARK.LEFT_WRIST]
        );

  const tilt = calculateShoulderTilt(
    landmarks[POSE_LANDMARK.LEFT_SHOULDER],
    landmarks[POSE_LANDMARK.RIGHT_SHOULDER]
  );

  return {
    kneeBend,
    leftKneeBend,
    rightKneeBend,
    racketElbowAngle,
    shoulderTilt: tilt.absDeg,
    shoulderTiltSigned: tilt.signedDeg,
  };
}

function classifyDelta(
  absDelta: number | null,
  alignedLimit: number,
  noticeLimit: number
): 'neutral' | 'aligned' | 'notice' | 'alert' {
  if (absDelta === null) return 'neutral';
  if (absDelta <= alignedLimit) return 'aligned';
  if (absDelta <= noticeLimit) return 'notice';
  return 'alert';
}

/**
 * Computes human-readable biomechanical comparison deltas between My Video and Pro Reference.
 */
export function computeComparisonDeltas(
  my: BiomechanicsMetrics,
  pro: BiomechanicsMetrics
): ComparisonDelta {
  const kneeDelta =
    my.kneeBend !== null && pro.kneeBend !== null ? my.kneeBend - pro.kneeBend : null;
  const elbowDelta =
    my.racketElbowAngle !== null && pro.racketElbowAngle !== null
      ? my.racketElbowAngle - pro.racketElbowAngle
      : null;
  const shoulderTiltDelta =
    my.shoulderTilt !== null && pro.shoulderTilt !== null
      ? my.shoulderTilt - pro.shoulderTilt
      : null;

  let kneeSummary = 'Knee: Awaiting both poses';
  if (kneeDelta !== null) {
    if (Math.abs(kneeDelta) <= 3) {
      kneeSummary = `Knee: Matched with Pro (${kneeDelta >= 0 ? '+' : ''}${kneeDelta}°)`;
    } else if (kneeDelta > 0) {
      kneeSummary = `Knee: +${kneeDelta}° higher than Pro`;
    } else {
      kneeSummary = `Knee: ${kneeDelta}° deeper than Pro`;
    }
  }

  let elbowSummary = 'Elbow: Awaiting both poses';
  if (elbowDelta !== null) {
    if (Math.abs(elbowDelta) <= 4) {
      elbowSummary = `Elbow: Matched with Pro (${elbowDelta >= 0 ? '+' : ''}${elbowDelta}°)`;
    } else if (elbowDelta > 0) {
      elbowSummary = `Elbow: +${elbowDelta}° wider than Pro`;
    } else {
      elbowSummary = `Elbow: ${elbowDelta}° tighter than Pro`;
    }
  }

  let shoulderSummary = 'Shoulder Tilt: Awaiting both poses';
  if (shoulderTiltDelta !== null) {
    if (Math.abs(shoulderTiltDelta) <= 2) {
      shoulderSummary = `Shoulder Tilt: Level with Pro (${shoulderTiltDelta >= 0 ? '+' : ''}${shoulderTiltDelta}°)`;
    } else if (shoulderTiltDelta > 0) {
      shoulderSummary = `Shoulder Tilt: +${shoulderTiltDelta}° steeper than Pro`;
    } else {
      shoulderSummary = `Shoulder Tilt: ${shoulderTiltDelta}° flatter than Pro`;
    }
  }

  return {
    kneeDelta,
    elbowDelta,
    shoulderTiltDelta,
    kneeSummary,
    elbowSummary,
    shoulderSummary,
    kneeStatus: classifyDelta(kneeDelta !== null ? Math.abs(kneeDelta) : null, 5, 12),
    elbowStatus: classifyDelta(elbowDelta !== null ? Math.abs(elbowDelta) : null, 6, 15),
    shoulderStatus: classifyDelta(
      shoulderTiltDelta !== null ? Math.abs(shoulderTiltDelta) : null,
      3,
      8
    ),
  };
}

/**
 * Remaps MediaPipe landmarks detected inside a cropped ROI box back into full-frame [0..1] space.
 */
export function mapCroppedLandmarksToFullFrame(
  landmarks: NormalizedLandmark[],
  roi: RoiBox | null
): NormalizedLandmark[] {
  if (!roi) return landmarks;
  return landmarks.map((lm) => ({
    ...lm,
    x: roi.x + lm.x * roi.width,
    y: roi.y + lm.y * roi.height,
  }));
}

/**
 * Normalizes pointer drag coordinates into a clamped [0..1] ROI box.
 * Returns null if the box is too small to represent a valid player crop.
 */
export function normalizeRoiBox(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  minSize = 0.05
): RoiBox | null {
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  const x1 = clamp01(Math.min(startX, endX));
  const y1 = clamp01(Math.min(startY, endY));
  const x2 = clamp01(Math.max(startX, endX));
  const y2 = clamp01(Math.max(startY, endY));

  const width = x2 - x1;
  const height = y2 - y1;

  if (width < minSize || height < minSize) {
    return null;
  }

  return { x: x1, y: y1, width, height };
}
