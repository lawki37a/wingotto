import type {
  BiomechanicsMetrics,
  CoachingCue,
  Handedness,
  NormalizedLandmark,
  RacketOrientation,
  RoiBox,
} from '../types/padel';

// MediaPipe Pose 33-landmark indices (including hand landmarks for automatic orientation)
export const POSE_LANDMARK = {
  NOSE: 0,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_PINKY: 17,
  RIGHT_PINKY: 18,
  LEFT_INDEX: 19,
  RIGHT_INDEX: 20,
  LEFT_THUMB: 21,
  RIGHT_THUMB: 22,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
} as const;

export const MIN_VISIBILITY = 0.35;
export const MIN_HAND_VISIBILITY = 0.25;
const AVG_SHOULDER_WIDTH_CM = 42;

export const EMPTY_METRICS: BiomechanicsMetrics = {
  kneeBend: null,
  leftKneeBend: null,
  rightKneeBend: null,
  racketElbowAngle: null,
  shoulderTilt: null,
  shoulderTiltSigned: null,
  racketOrientation: null,
  racketOrientationDeg: null,
  contactPointCm: null,
};

function isLandmarkVisible(
  lm: NormalizedLandmark | undefined,
  minVis = MIN_VISIBILITY
): lm is NormalizedLandmark {
  if (!lm) return false;
  if (!Number.isFinite(lm.x) || !Number.isFinite(lm.y)) return false;
  if (typeof lm.visibility === 'number' && lm.visibility < minVis) return false;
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
  const dy = rightShoulder.y - leftShoulder.y;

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
 * Automatically estimates racket-hand orientation (Open / Flat / Closed) from MediaPipe
 * wrist, index, and pinky landmarks without any manual line drawing.
 *
 * Uses the loft of the hand plane:
 * - Positive tilt (index edge & fingertips angled upward above wrist/pinky) -> 'Open'
 * - Neutral tilt (-10° to +10°) -> 'Flat'
 * - Negative tilt (index/blade rolled downward below wrist/pinky) -> 'Closed'
 */
export function calculateRacketOrientation(
  wrist: NormalizedLandmark | undefined,
  index: NormalizedLandmark | undefined,
  pinky: NormalizedLandmark | undefined,
  handedness: Handedness
): { orientation: RacketOrientation | null; tiltDeg: number | null } {
  if (
    !isLandmarkVisible(wrist, MIN_HAND_VISIBILITY) ||
    !isLandmarkVisible(index, MIN_HAND_VISIBILITY) ||
    !isLandmarkVisible(pinky, MIN_HAND_VISIBILITY)
  ) {
    return { orientation: null, tiltDeg: null };
  }

  // Hand centerline from wrist to midpoint of index & pinky
  const midX = (index.x + pinky.x) / 2;
  const midY = (index.y + pinky.y) / 2;
  const handDx = midX - wrist.x;
  const handDy = wrist.y - midY; // positive when hand/racket head rises upward
  const handLen = Math.hypot(handDx, handDy);
  if (handLen < 1e-5) {
    return { orientation: null, tiltDeg: null };
  }

  // Cross-blade edge from pinky to index (vertical loft component)
  const edgeDx = handedness === 'right' ? index.x - pinky.x : pinky.x - index.x;
  const edgeDy = pinky.y - index.y; // positive when index edge sits higher than pinky (open face)
  const edgeLen = Math.hypot(edgeDx, edgeDy);

  // Combine forearm-to-hand elevation pitch with index-over-pinky blade loft
  const pitchDeg = (Math.atan2(handDy, Math.max(Math.abs(handDx), 1e-4)) * 180) / Math.PI;
  const edgeLoftDeg =
    edgeLen > 1e-5
      ? (Math.atan2(edgeDy, Math.max(Math.abs(edgeDx), edgeLen * 0.45)) * 180) / Math.PI
      : 0;

  const tiltDeg = Math.round(pitchDeg * 0.45 + edgeLoftDeg * 0.55);

  let orientation: RacketOrientation = 'Flat';
  if (tiltDeg >= 11) {
    orientation = 'Open';
  } else if (tiltDeg <= -11) {
    orientation = 'Closed';
  }

  return { orientation, tiltDeg };
}

/**
 * Estimates how far the racket wrist sits in front of the lead shoulder,
 * normalized by body scale (shoulder width / torso height) and expressed in centimeters.
 * Positive values mean the wrist is cleanly out in front; low/negative values mean late/jammed.
 */
export function calculateContactPointCm(
  landmarks: NormalizedLandmark[],
  handedness: Handedness
): number | null {
  const ls = landmarks[POSE_LANDMARK.LEFT_SHOULDER];
  const rs = landmarks[POSE_LANDMARK.RIGHT_SHOULDER];
  const lh = landmarks[POSE_LANDMARK.LEFT_HIP];
  const rh = landmarks[POSE_LANDMARK.RIGHT_HIP];

  const leadShoulder = handedness === 'right' ? ls : rs;
  const racketWrist =
    handedness === 'right'
      ? landmarks[POSE_LANDMARK.RIGHT_WRIST]
      : landmarks[POSE_LANDMARK.LEFT_WRIST];

  if (!isLandmarkVisible(ls) || !isLandmarkVisible(rs) || !isLandmarkVisible(racketWrist)) {
    return null;
  }

  const shoulderWidth = Math.hypot(rs.x - ls.x, rs.y - ls.y);
  let torsoHeight = 0;
  if (isLandmarkVisible(lh) && isLandmarkVisible(rh)) {
    const midShoulderY = (ls.y + rs.y) / 2;
    const midHipY = (lh.y + rh.y) / 2;
    torsoHeight = Math.abs(midHipY - midShoulderY);
  }

  // Body scale floor prevents side-angle foreshortening from inflating cm values
  const bodyScale = Math.max(shoulderWidth, torsoHeight * 0.72, 0.05);

  // Horizontal forward extension from lead shoulder toward the hitting side
  const signedHorizontal =
    handedness === 'right'
      ? racketWrist.x - leadShoulder.x
      : leadShoulder.x - racketWrist.x;

  // Optional 3D depth boost when MediaPipe z is populated (negative z = closer toward net/front)
  const hasDepth =
    typeof racketWrist.z === 'number' &&
    typeof leadShoulder.z === 'number' &&
    Number.isFinite(racketWrist.z) &&
    Number.isFinite(leadShoulder.z);
  const depthLead = hasDepth ? Math.max(-0.35, Math.min(0.45, (leadShoulder.z! - racketWrist.z!) * 0.45)) : 0;

  // Subtract 1.0 shoulder-width baseline so 0 cm = aligned with hitting shoulder, +cm = out in front
  const normalizedForward = signedHorizontal / bodyScale - 1.0 + depthLead;
  return Math.round(normalizedForward * AVG_SHOULDER_WIDTH_CM);
}

/**
 * Extracts padel biomechanical metrics from a MediaPipe 33-landmark pose array.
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

  const hand =
    handedness === 'right'
      ? calculateRacketOrientation(
          landmarks[POSE_LANDMARK.RIGHT_WRIST],
          landmarks[POSE_LANDMARK.RIGHT_INDEX],
          landmarks[POSE_LANDMARK.RIGHT_PINKY],
          'right'
        )
      : calculateRacketOrientation(
          landmarks[POSE_LANDMARK.LEFT_WRIST],
          landmarks[POSE_LANDMARK.LEFT_INDEX],
          landmarks[POSE_LANDMARK.LEFT_PINKY],
          'left'
        );

  const contactPointCm = calculateContactPointCm(landmarks, handedness);

  return {
    kneeBend,
    leftKneeBend,
    rightKneeBend,
    racketElbowAngle,
    shoulderTilt: tilt.absDeg,
    shoulderTiltSigned: tilt.signedDeg,
    racketOrientation: hand.orientation,
    racketOrientationDeg: hand.tiltDeg,
    contactPointCm,
  };
}

/**
 * Translates biomechanical differences between My Video and Pro Reference (Chingotto)
 * into 3 simple, plain-language coaching cues with zero raw delta jargon.
 */
export function generateCoachingCues(
  my: BiomechanicsMetrics,
  pro: BiomechanicsMetrics
): CoachingCue[] {
  // 1. Stance Cue (knee depth & torso balance)
  let stanceCue: CoachingCue = {
    id: 'stance',
    category: 'Stance',
    headline: 'Stance: Load both videos to compare stance depth',
    tone: 'neutral',
  };

  if (my.kneeBend !== null && pro.kneeBend !== null) {
    const kneeDiff = my.kneeBend - pro.kneeBend;
    const tiltDiff =
      my.shoulderTilt !== null && pro.shoulderTilt !== null
        ? my.shoulderTilt - pro.shoulderTilt
        : 0;

    if (kneeDiff > 9) {
      stanceCue = {
        id: 'stance',
        category: 'Stance',
        headline: 'Stance: Too upright — sink lower into your knees',
        tone: 'adjust',
      };
    } else if (tiltDiff > 6 && (my.shoulderTilt ?? 0) > 9) {
      stanceCue = {
        id: 'stance',
        category: 'Stance',
        headline: 'Stance: Leaning sideways — keep shoulders level',
        tone: 'adjust',
      };
    } else {
      stanceCue = {
        id: 'stance',
        category: 'Stance',
        headline: 'Stance: Good depth',
        tone: 'good',
      };
    }
  }

  // 2. Prep Cue (racket-arm compactness)
  let prepCue: CoachingCue = {
    id: 'prep',
    category: 'Prep',
    headline: 'Prep: Load both videos to check backswing compactness',
    tone: 'neutral',
  };

  if (my.racketElbowAngle !== null && pro.racketElbowAngle !== null) {
    const elbowDiff = my.racketElbowAngle - pro.racketElbowAngle;
    if (elbowDiff > 12) {
      prepCue = {
        id: 'prep',
        category: 'Prep',
        headline: 'Prep: Swing too big — keep elbow tighter',
        tone: 'adjust',
      };
    } else if (elbowDiff < -16) {
      prepCue = {
        id: 'prep',
        category: 'Prep',
        headline: 'Prep: Arm too cramped — create space from body',
        tone: 'adjust',
      };
    } else {
      prepCue = {
        id: 'prep',
        category: 'Prep',
        headline: 'Prep: Compact and controlled',
        tone: 'good',
      };
    }
  }

  // 3. Contact Cue (wrist forward contact point + automatic racket-hand orientation)
  let contactCue: CoachingCue = {
    id: 'contact',
    category: 'Contact',
    headline: 'Contact: Load both videos to check contact point',
    tone: 'neutral',
  };

  if (my.contactPointCm !== null && pro.contactPointCm !== null) {
    const reachDiff = my.contactPointCm - pro.contactPointCm;
    if (reachDiff < -7 || my.contactPointCm < 12) {
      contactCue = {
        id: 'contact',
        category: 'Contact',
        headline: 'Contact: Hitting too late — meet the ball further in front',
        tone: 'adjust',
      };
    } else if (my.racketOrientation === 'Closed' && pro.racketOrientation === 'Open') {
      contactCue = {
        id: 'contact',
        category: 'Contact',
        headline: 'Contact: Face too closed — open racket hand like Chingotto',
        tone: 'adjust',
      };
    } else if (my.racketOrientation === 'Open' && pro.racketOrientation === 'Closed') {
      contactCue = {
        id: 'contact',
        category: 'Contact',
        headline: 'Contact: Face too open — flatten racket angle through impact',
        tone: 'adjust',
      };
    } else {
      const faceNote = my.racketOrientation ? ` (${my.racketOrientation.toLowerCase()} face)` : '';
      contactCue = {
        id: 'contact',
        category: 'Contact',
        headline: `Contact: Clean contact out in front${faceNote}`,
        tone: 'good',
      };
    }
  }

  return [stanceCue, prepCue, contactCue];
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
