import type {
  BiomechanicsMetrics,
  Handedness,
  NormalizedLandmark,
  RoiBox,
} from '../types/padel';
import { POSE_LANDMARK } from './biomechanics';

export interface VideoViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Computes the rendered letterboxed rectangle of a video inside a container using `object-contain`.
 */
export function computeContainedRect(
  containerWidth: number,
  containerHeight: number,
  mediaWidth: number,
  mediaHeight: number
): VideoViewportRect {
  if (containerWidth <= 0 || containerHeight <= 0 || mediaWidth <= 0 || mediaHeight <= 0) {
    return { x: 0, y: 0, width: containerWidth, height: containerHeight };
  }

  const containerAspect = containerWidth / containerHeight;
  const mediaAspect = mediaWidth / mediaHeight;

  if (mediaAspect > containerAspect) {
    const width = containerWidth;
    const height = containerWidth / mediaAspect;
    return { x: 0, y: (containerHeight - height) / 2, width, height };
  }

  const height = containerHeight;
  const width = containerHeight * mediaAspect;
  return { x: (containerWidth - width) / 2, y: 0, width, height };
}

const SKELETON_CONNECTIONS: ReadonlyArray<[number, number]> = [
  // Torso
  [POSE_LANDMARK.LEFT_SHOULDER, POSE_LANDMARK.RIGHT_SHOULDER],
  [POSE_LANDMARK.LEFT_SHOULDER, POSE_LANDMARK.LEFT_HIP],
  [POSE_LANDMARK.RIGHT_SHOULDER, POSE_LANDMARK.RIGHT_HIP],
  [POSE_LANDMARK.LEFT_HIP, POSE_LANDMARK.RIGHT_HIP],
  // Left Arm
  [POSE_LANDMARK.LEFT_SHOULDER, POSE_LANDMARK.LEFT_ELBOW],
  [POSE_LANDMARK.LEFT_ELBOW, POSE_LANDMARK.LEFT_WRIST],
  // Right Arm
  [POSE_LANDMARK.RIGHT_SHOULDER, POSE_LANDMARK.RIGHT_ELBOW],
  [POSE_LANDMARK.RIGHT_ELBOW, POSE_LANDMARK.RIGHT_WRIST],
  // Left Leg
  [POSE_LANDMARK.LEFT_HIP, POSE_LANDMARK.LEFT_KNEE],
  [POSE_LANDMARK.LEFT_KNEE, POSE_LANDMARK.LEFT_ANKLE],
  // Right Leg
  [POSE_LANDMARK.RIGHT_HIP, POSE_LANDMARK.RIGHT_KNEE],
  [POSE_LANDMARK.RIGHT_KNEE, POSE_LANDMARK.RIGHT_ANKLE],
];

const KEY_JOINTS: ReadonlyArray<number> = [
  POSE_LANDMARK.NOSE,
  POSE_LANDMARK.LEFT_SHOULDER,
  POSE_LANDMARK.RIGHT_SHOULDER,
  POSE_LANDMARK.LEFT_ELBOW,
  POSE_LANDMARK.RIGHT_ELBOW,
  POSE_LANDMARK.LEFT_WRIST,
  POSE_LANDMARK.RIGHT_WRIST,
  POSE_LANDMARK.LEFT_HIP,
  POSE_LANDMARK.RIGHT_HIP,
  POSE_LANDMARK.LEFT_KNEE,
  POSE_LANDMARK.RIGHT_KNEE,
  POSE_LANDMARK.LEFT_ANKLE,
  POSE_LANDMARK.RIGHT_ANKLE,
];

function isVisible(lm: NormalizedLandmark | undefined): lm is NormalizedLandmark {
  return !!lm && (lm.visibility === undefined || lm.visibility >= 0.35);
}

export interface DrawOverlayOptions {
  ctx: CanvasRenderingContext2D;
  rect: VideoViewportRect;
  landmarks: NormalizedLandmark[] | null;
  metrics: BiomechanicsMetrics;
  handedness: Handedness;
  accentColor: string;
  showSkeleton: boolean;
  roi: RoiBox | null;
  draftRoi?: RoiBox | null;
  isSelectingRoi?: boolean;
  scaleFactor?: number;
}

export function drawPoseOverlay({
  ctx,
  rect,
  landmarks,
  metrics,
  handedness,
  accentColor,
  showSkeleton,
  roi,
  draftRoi = null,
  isSelectingRoi = false,
  scaleFactor = 1,
}: DrawOverlayOptions): void {
  const s = Math.max(0.75, scaleFactor);
  const activeRoi = draftRoi ?? roi;

  // Draw ROI selection box
  if (activeRoi) {
    const rx = rect.x + activeRoi.x * rect.width;
    const ry = rect.y + activeRoi.y * rect.height;
    const rw = activeRoi.width * rect.width;
    const rh = activeRoi.height * rect.height;

    if (isSelectingRoi || draftRoi) {
      // Subtle dim mask outside the ROI only while selecting
      ctx.save();
      ctx.fillStyle = 'rgba(11, 15, 23, 0.45)';
      ctx.beginPath();
      ctx.rect(rect.x, rect.y, rect.width, rect.height);
      ctx.rect(rx, ry, rw, rh);
      ctx.fill('evenodd');
      ctx.restore();
    }

    // Crisp dashed frame + corner brackets
    ctx.save();
    ctx.strokeStyle = draftRoi ? '#F8FAFC' : accentColor;
    ctx.lineWidth = 1.5 * s;
    ctx.setLineDash([6 * s, 4 * s]);
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.setLineDash([]);

    const corner = Math.min(18 * s, rw * 0.25, rh * 0.25);
    ctx.lineWidth = 3 * s;
    ctx.beginPath();
    // Top-left
    ctx.moveTo(rx, ry + corner);
    ctx.lineTo(rx, ry);
    ctx.lineTo(rx + corner, ry);
    // Top-right
    ctx.moveTo(rx + rw - corner, ry);
    ctx.lineTo(rx + rw, ry);
    ctx.lineTo(rx + rw, ry + corner);
    // Bottom-right
    ctx.moveTo(rx + rw, ry + rh - corner);
    ctx.lineTo(rx + rw, ry + rh);
    ctx.lineTo(rx + rw - corner, ry + rh);
    // Bottom-left
    ctx.moveTo(rx + corner, ry + rh);
    ctx.lineTo(rx, ry + rh);
    ctx.lineTo(rx, ry + rh - corner);
    ctx.stroke();

    // Small technical label above ROI
    const label = draftRoi ? 'Release to lock player' : 'Tracked Player ROI';
    ctx.font = `600 ${Math.round(11 * s)}px "Plus Jakarta Sans", sans-serif`;
    const labelW = ctx.measureText(label).width + 12 * s;
    const labelH = 20 * s;
    const labelY = Math.max(rect.y + 4 * s, ry - labelH - 4 * s);
    ctx.fillStyle = 'rgba(11, 15, 23, 0.85)';
    ctx.fillRect(rx, labelY, labelW, labelH);
    ctx.fillStyle = draftRoi ? '#F8FAFC' : accentColor;
    ctx.fillText(label, rx + 6 * s, labelY + 14 * s);
    ctx.restore();
  }

  if (!showSkeleton || !landmarks || landmarks.length < 29) {
    return;
  }

  const toCanvas = (lm: NormalizedLandmark) => ({
    x: rect.x + lm.x * rect.width,
    y: rect.y + lm.y * rect.height,
  });

  ctx.save();

  // Horizontal reference line across shoulders for torso balance
  const ls = landmarks[POSE_LANDMARK.LEFT_SHOULDER];
  const rs = landmarks[POSE_LANDMARK.RIGHT_SHOULDER];
  if (isVisible(ls) && isVisible(rs)) {
    const p1 = toCanvas(ls);
    const p2 = toCanvas(rs);
    const midY = (p1.y + p2.y) / 2;
    const span = Math.max(36 * s, Math.abs(p2.x - p1.x) * 0.8);
    const midX = (p1.x + p2.x) / 2;
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.45)';
    ctx.lineWidth = 1.25 * s;
    ctx.setLineDash([4 * s, 4 * s]);
    ctx.beginPath();
    ctx.moveTo(midX - span, midY);
    ctx.lineTo(midX + span, midY);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Bone segments
  const racketArmStart =
    handedness === 'right' ? POSE_LANDMARK.RIGHT_SHOULDER : POSE_LANDMARK.LEFT_SHOULDER;
  const racketElbowIdx =
    handedness === 'right' ? POSE_LANDMARK.RIGHT_ELBOW : POSE_LANDMARK.LEFT_ELBOW;
  const racketWristIdx =
    handedness === 'right' ? POSE_LANDMARK.RIGHT_WRIST : POSE_LANDMARK.LEFT_WRIST;

  for (const [i, j] of SKELETON_CONNECTIONS) {
    const a = landmarks[i];
    const b = landmarks[j];
    if (!isVisible(a) || !isVisible(b)) continue;
    const pa = toCanvas(a);
    const pb = toCanvas(b);

    const isRacketArm =
      (i === racketArmStart && j === racketElbowIdx) ||
      (i === racketElbowIdx && j === racketWristIdx);

    // Dark casing stroke for contrast against bright outdoor/blue court
    ctx.strokeStyle = 'rgba(11, 15, 23, 0.85)';
    ctx.lineWidth = (isRacketArm ? 6 : 4.5) * s;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();

    // Primary crisp bone stroke
    ctx.strokeStyle = isRacketArm ? '#F8FAFC' : accentColor;
    ctx.lineWidth = (isRacketArm ? 3.5 : 2.4) * s;
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
  }

  // Joints
  for (const idx of KEY_JOINTS) {
    const lm = landmarks[idx];
    if (!isVisible(lm)) continue;
    const p = toCanvas(lm);
    const isKeyMetricJoint =
      idx === racketElbowIdx ||
      idx === POSE_LANDMARK.LEFT_KNEE ||
      idx === POSE_LANDMARK.RIGHT_KNEE;

    ctx.fillStyle = '#0B0F17';
    ctx.beginPath();
    ctx.arc(p.x, p.y, (isKeyMetricJoint ? 6 : 4) * s, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = isKeyMetricJoint ? '#F8FAFC' : accentColor;
    ctx.beginPath();
    ctx.arc(p.x, p.y, (isKeyMetricJoint ? 4 : 2.6) * s, 0, Math.PI * 2);
    ctx.fill();
  }

  // Automatic Racket-Hand Orientation Plane (wrist -> index/pinky) & Contact Point guide
  const racketIndexIdx =
    handedness === 'right' ? POSE_LANDMARK.RIGHT_INDEX : POSE_LANDMARK.LEFT_INDEX;
  const racketPinkyIdx =
    handedness === 'right' ? POSE_LANDMARK.RIGHT_PINKY : POSE_LANDMARK.LEFT_PINKY;
  const leadShoulderIdx =
    handedness === 'right' ? POSE_LANDMARK.LEFT_SHOULDER : POSE_LANDMARK.RIGHT_SHOULDER;

  const rWristLm = landmarks[racketWristIdx];
  const rIndexLm = landmarks[racketIndexIdx];
  const rPinkyLm = landmarks[racketPinkyIdx];
  const leadShoulderLm = landmarks[leadShoulderIdx];

  if (isVisible(rWristLm) && isVisible(leadShoulderLm)) {
    const wp = toCanvas(rWristLm);
    const sp = toCanvas(leadShoulderLm);
    // Subtle horizontal contact-point reach guide from lead shoulder to racket wrist
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.35)';
    ctx.lineWidth = 1.25 * s;
    ctx.setLineDash([3 * s, 3 * s]);
    ctx.beginPath();
    ctx.moveTo(sp.x, wp.y);
    ctx.lineTo(wp.x, wp.y);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (isVisible(rWristLm) && isVisible(rIndexLm) && isVisible(rPinkyLm)) {
    const wp = toCanvas(rWristLm);
    const ip = toCanvas(rIndexLm);
    const pp = toCanvas(rPinkyLm);
    ctx.fillStyle = `${accentColor}40`;
    ctx.strokeStyle = '#F8FAFC';
    ctx.lineWidth = 2 * s;
    ctx.beginPath();
    ctx.moveTo(wp.x, wp.y);
    ctx.lineTo(ip.x, ip.y);
    ctx.lineTo(pp.x, pp.y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // On-skeleton compact callouts for Racket Face/Contact & Knee
  const drawAngleTag = (x: number, y: number, text: string, color: string) => {
    ctx.font = `600 ${Math.round(11 * s)}px "JetBrains Mono", monospace`;
    const padX = 5 * s;
    const textW = ctx.measureText(text).width;
    const boxW = textW + padX * 2;
    const boxH = 18 * s;
    const bx = Math.min(rect.x + rect.width - boxW - 4, Math.max(rect.x + 4, x + 8 * s));
    const by = Math.min(rect.y + rect.height - boxH - 4, Math.max(rect.y + 4, y - boxH / 2));

    ctx.fillStyle = 'rgba(11, 15, 23, 0.86)';
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1 * s;
    ctx.strokeRect(bx, by, boxW, boxH);
    ctx.fillStyle = '#F8FAFC';
    ctx.fillText(text, bx + padX, by + 13 * s);
  };

  if (isVisible(rWristLm) && (metrics.racketOrientation || metrics.contactPointCm !== null)) {
    const p = toCanvas(rWristLm);
    const facePart = metrics.racketOrientation ?? '';
    const cmPart =
      metrics.contactPointCm !== null
        ? `${metrics.contactPointCm >= 0 ? '+' : ''}${metrics.contactPointCm}cm`
        : '';
    const label = [facePart, cmPart].filter(Boolean).join(' · ');
    if (label) {
      drawAngleTag(p.x, p.y - 12 * s, label, '#F8FAFC');
    }
  }

  if (metrics.kneeBend !== null) {
    const kneeLm =
      handedness === 'right'
        ? landmarks[POSE_LANDMARK.RIGHT_KNEE]
        : landmarks[POSE_LANDMARK.LEFT_KNEE];
    const fallbackKnee =
      handedness === 'right'
        ? landmarks[POSE_LANDMARK.LEFT_KNEE]
        : landmarks[POSE_LANDMARK.RIGHT_KNEE];
    const targetKnee = isVisible(kneeLm) ? kneeLm : isVisible(fallbackKnee) ? fallbackKnee : null;
    if (targetKnee) {
      const p = toCanvas(targetKnee);
      drawAngleTag(p.x, p.y, `Knee ${metrics.kneeBend}°`, accentColor);
    }
  }

  ctx.restore();
}
