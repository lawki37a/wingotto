import type { NormalizedLandmark, PlayerSlot, RoiBox } from '../types/padel';
import { POSE_LANDMARK } from './biomechanics';

/**
 * Computes realistic synthetic 33-landmark padel split-step & volley motion
 * for the built-in local sample clips so users can test sync, ROI selection,
 * handedness, A-B looping, and snapshot export immediately without external media.
 */
export function getDemoPoseForTime(
  slot: PlayerSlot,
  timeSec: number,
  roi: RoiBox | null
): NormalizedLandmark[] | null {
  const duration = 3.0;
  const phase = ((timeSec % duration) + duration) % duration;
  const t = phase / duration;
  const isPro = slot === 'pro';

  // Offset peak impact timing: Pro (Chingotto) peaks around 1.45s (t=0.48), My Video peaks around 2.15s (t=0.72)
  // so tapping "Auto-Sync Contact" visibly aligns both swings to their exact peak contact frames!
  const peakT = isPro ? 0.48 : 0.72;
  const wave = Math.sin(t * Math.PI * 2);
  const strike = Math.exp(-Math.pow((t - peakT) / 0.13, 2));

  // Foreground player center on the synthetic court
  const cx = (isPro ? 0.5 : 0.46) + wave * (isPro ? 0.035 : 0.045);
  const cy = (isPro ? 0.56 : 0.54) + strike * (isPro ? 0.045 : 0.02);

  // If user drew an ROI box that excludes the foreground player center, return null (just like real crop!)
  if (roi) {
    const insideX = cx >= roi.x - 0.05 && cx <= roi.x + roi.width + 0.05;
    const insideY = cy >= roi.y - 0.08 && cy <= roi.y + roi.height + 0.08;
    if (!insideX || !insideY) {
      return null;
    }
  }

  // Pro (Chingotto): deep stance (~135°), compact elbow (~100°), open racket face, contact well out in front (+34 cm)
  // My Video: taller stance (~152°), wider elbow (~126°), flatter/late contact (+10 cm)
  const stanceDrop = isPro ? 0.068 + strike * 0.028 : 0.032 + strike * 0.012;
  const shoulderTiltOffset = isPro ? 0.006 + strike * 0.004 : 0.014 + strike * 0.007;

  const landmarks: NormalizedLandmark[] = Array.from({ length: 33 }, () => ({
    x: cx,
    y: cy,
    visibility: 0.1,
  }));

  const shoulderY = cy - 0.16 + stanceDrop * 0.45;
  const shoulderW = 0.072;

  // Nose
  landmarks[POSE_LANDMARK.NOSE] = { x: cx + strike * 0.008, y: shoulderY - 0.075, visibility: 0.96 };

  // Shoulders
  landmarks[POSE_LANDMARK.LEFT_SHOULDER] = {
    x: cx - shoulderW,
    y: shoulderY - shoulderTiltOffset,
    visibility: 0.98,
  };
  landmarks[POSE_LANDMARK.RIGHT_SHOULDER] = {
    x: cx + shoulderW,
    y: shoulderY + shoulderTiltOffset,
    visibility: 0.98,
  };

  // Right arm (racket arm for right-handed)
  const rElbowX = cx + shoulderW + (isPro ? 0.042 : 0.058) + strike * (isPro ? 0.035 : 0.018);
  const rElbowY = shoulderY + (isPro ? 0.095 : 0.088) - strike * 0.018;
  const rWristX = rElbowX + (isPro ? 0.078 : 0.046) + strike * (isPro ? 0.062 : 0.032);
  const rWristY = rElbowY + (isPro ? -0.022 : 0.036) - strike * 0.024;

  landmarks[POSE_LANDMARK.RIGHT_ELBOW] = { x: rElbowX, y: rElbowY, visibility: 0.96 };
  landmarks[POSE_LANDMARK.RIGHT_WRIST] = { x: rWristX, y: rWristY, visibility: 0.96 };

  // Right hand landmarks (index & pinky) for automatic Open / Flat / Closed racket-face estimation
  if (isPro) {
    // Open sliced volley face (index angled cleanly upward over pinky)
    landmarks[POSE_LANDMARK.RIGHT_INDEX] = {
      x: rWristX + 0.026,
      y: rWristY - 0.028 - strike * 0.008,
      visibility: 0.94,
    };
    landmarks[POSE_LANDMARK.RIGHT_PINKY] = {
      x: rWristX + 0.022,
      y: rWristY - 0.004,
      visibility: 0.93,
    };
  } else {
    // Slightly flat-to-closed late contact
    landmarks[POSE_LANDMARK.RIGHT_INDEX] = {
      x: rWristX + 0.025,
      y: rWristY + 0.006 - strike * 0.004,
      visibility: 0.94,
    };
    landmarks[POSE_LANDMARK.RIGHT_PINKY] = {
      x: rWristX + 0.022,
      y: rWristY + 0.002,
      visibility: 0.93,
    };
  }

  // Left arm (balance arm — or racket arm when Left-Handed is toggled)
  const lElbowX = cx - shoulderW - (isPro ? 0.048 : 0.056) - strike * (isPro ? 0.028 : 0.012);
  const lElbowY = shoulderY + 0.092 - strike * 0.015;
  const lWristX = lElbowX - (isPro ? 0.068 : 0.042) - strike * (isPro ? 0.048 : 0.022);
  const lWristY = lElbowY - (isPro ? 0.028 : -0.018);

  landmarks[POSE_LANDMARK.LEFT_ELBOW] = { x: lElbowX, y: lElbowY, visibility: 0.94 };
  landmarks[POSE_LANDMARK.LEFT_WRIST] = { x: lWristX, y: lWristY, visibility: 0.93 };
  landmarks[POSE_LANDMARK.LEFT_INDEX] = {
    x: lWristX - 0.024,
    y: lWristY - (isPro ? 0.026 : -0.008),
    visibility: 0.91,
  };
  landmarks[POSE_LANDMARK.LEFT_PINKY] = {
    x: lWristX - 0.02,
    y: lWristY - (isPro ? 0.004 : 0.0),
    visibility: 0.9,
  };

  // Hips
  const hipY = cy + 0.015 + stanceDrop;
  const hipW = 0.046;
  landmarks[POSE_LANDMARK.LEFT_HIP] = { x: cx - hipW, y: hipY, visibility: 0.97 };
  landmarks[POSE_LANDMARK.RIGHT_HIP] = { x: cx + hipW, y: hipY, visibility: 0.97 };

  // Knees
  const kneeOut = isPro ? 0.072 + strike * 0.016 : 0.042 + strike * 0.01;
  const kneeY = hipY + (isPro ? 0.105 : 0.128);
  landmarks[POSE_LANDMARK.LEFT_KNEE] = { x: cx - hipW - kneeOut, y: kneeY, visibility: 0.96 };
  landmarks[POSE_LANDMARK.RIGHT_KNEE] = { x: cx + hipW + kneeOut, y: kneeY, visibility: 0.96 };

  // Ankles
  const ankleSpread = isPro ? 0.056 : 0.036;
  const ankleY = kneeY + 0.145;
  landmarks[POSE_LANDMARK.LEFT_ANKLE] = {
    x: cx - hipW - ankleSpread,
    y: ankleY,
    visibility: 0.95,
  };
  landmarks[POSE_LANDMARK.RIGHT_ANKLE] = {
    x: cx + hipW + ankleSpread,
    y: ankleY,
    visibility: 0.95,
  };

  return landmarks;
}

export function drawCourtFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  slot: PlayerSlot,
  timeSec: number
) {
  const isPro = slot === 'pro';

  // Arena backdrop
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0E1729');
  bg.addColorStop(0.32, '#132038');
  bg.addColorStop(0.32, '#174A7C');
  bg.addColorStop(1, '#123A66');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle overhead stadium lighting beams
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  ctx.fillRect(w * 0.15, 0, w * 0.18, h * 0.32);
  ctx.fillRect(w * 0.67, 0, w * 0.18, h * 0.32);

  // Perspective padel court floor
  ctx.fillStyle = isPro ? '#185999' : '#1A4E82';
  ctx.beginPath();
  ctx.moveTo(w * 0.16, h * 0.34);
  ctx.lineTo(w * 0.84, h * 0.34);
  ctx.lineTo(w * 0.98, h * 0.98);
  ctx.lineTo(w * 0.02, h * 0.98);
  ctx.closePath();
  ctx.fill();

  // Glass back wall panels
  ctx.strokeStyle = 'rgba(186, 230, 253, 0.25)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(w * 0.16, h * 0.12, w * 0.68, h * 0.22);
  for (let i = 1; i < 6; i++) {
    const gx = w * (0.16 + (0.68 / 6) * i);
    ctx.beginPath();
    ctx.moveTo(gx, h * 0.12);
    ctx.lineTo(gx, h * 0.34);
    ctx.stroke();
  }

  // Court white lines
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.8)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  // Sidelines
  ctx.moveTo(w * 0.16, h * 0.34);
  ctx.lineTo(w * 0.02, h * 0.98);
  ctx.moveTo(w * 0.84, h * 0.34);
  ctx.lineTo(w * 0.98, h * 0.98);
  // Service line
  ctx.moveTo(w * 0.11, h * 0.6);
  ctx.lineTo(w * 0.89, h * 0.6);
  // Center service T
  ctx.moveTo(w * 0.5, h * 0.34);
  ctx.lineTo(w * 0.5, h * 0.82);
  ctx.stroke();

  // Padel Net
  ctx.strokeStyle = 'rgba(241, 245, 249, 0.72)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(w * 0.14, h * 0.42);
  ctx.lineTo(w * 0.86, h * 0.42);
  ctx.stroke();

  // Draw secondary background opponent silhouettes (padel has 4 players on court!)
  const drawMinorPlayer = (px: number, py: number, scale: number, jersey: string) => {
    ctx.save();
    ctx.fillStyle = jersey;
    ctx.beginPath();
    ctx.arc(px, py - 22 * scale, 7 * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(px - 8 * scale, py - 14 * scale, 16 * scale, 22 * scale);
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(px - 7 * scale, py + 8 * scale, 6 * scale, 16 * scale);
    ctx.fillRect(px + 1 * scale, py + 8 * scale, 6 * scale, 16 * scale);
    ctx.restore();
  };

  const oppDrift = Math.sin(timeSec * 1.6) * 8;
  drawMinorPlayer(w * 0.33 + oppDrift, h * 0.38, 0.75, '#475569');
  drawMinorPlayer(w * 0.66 - oppDrift, h * 0.38, 0.75, '#475569');
  // Partner on left/right side
  drawMinorPlayer(w * (isPro ? 0.24 : 0.76), h * 0.63, 1.0, '#334155');

  // Foreground primary player silhouette matching exact demo pose coordinates
  const pose = getDemoPoseForTime(slot, timeSec, null);
  if (pose) {
    const pt = (idx: number) => ({ x: pose[idx].x * w, y: pose[idx].y * h });
    const nose = pt(POSE_LANDMARK.NOSE);
    const ls = pt(POSE_LANDMARK.LEFT_SHOULDER);
    const rs = pt(POSE_LANDMARK.RIGHT_SHOULDER);
    const lh = pt(POSE_LANDMARK.LEFT_HIP);
    const rh = pt(POSE_LANDMARK.RIGHT_HIP);
    const le = pt(POSE_LANDMARK.LEFT_ELBOW);
    const lw = pt(POSE_LANDMARK.LEFT_WRIST);
    const re = pt(POSE_LANDMARK.RIGHT_ELBOW);
    const rw = pt(POSE_LANDMARK.RIGHT_WRIST);
    const lk = pt(POSE_LANDMARK.LEFT_KNEE);
    const la = pt(POSE_LANDMARK.LEFT_ANKLE);
    const rk = pt(POSE_LANDMARK.RIGHT_KNEE);
    const ra = pt(POSE_LANDMARK.RIGHT_ANKLE);

    // Ground shadow
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.beginPath();
    ctx.ellipse((la.x + ra.x) / 2, Math.max(la.y, ra.y) + 6, 46, 12, 0, 0, Math.PI * 2);
    ctx.fill();

    // Limbs helper
    const strokeLimb = (
      a: { x: number; y: number },
      b: { x: number; y: number },
      width: number,
      color: string
    ) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    };

    // Legs
    strokeLimb(lh, lk, 16, '#0F172A');
    strokeLimb(lk, la, 12, '#D6B196');
    strokeLimb(rh, rk, 16, '#0F172A');
    strokeLimb(rk, ra, 12, '#D6B196');

    // Shoes
    ctx.fillStyle = isPro ? '#E2E8F0' : '#C6F135';
    ctx.fillRect(la.x - 10, la.y - 4, 20, 9);
    ctx.fillRect(ra.x - 10, ra.y - 4, 20, 9);

    // Torso jersey
    ctx.fillStyle = isPro ? '#E2E8F0' : '#1E293B';
    ctx.beginPath();
    ctx.moveTo(ls.x - 6, ls.y);
    ctx.lineTo(rs.x + 6, rs.y);
    ctx.lineTo(rh.x + 4, rh.y + 8);
    ctx.lineTo(lh.x - 4, lh.y + 8);
    ctx.closePath();
    ctx.fill();

    // Arms
    strokeLimb(ls, le, 12, '#D6B196');
    strokeLimb(le, lw, 10, '#D6B196');
    strokeLimb(rs, re, 12, '#D6B196');
    strokeLimb(re, rw, 10, '#D6B196');

    // Padel racket in right hand
    ctx.save();
    ctx.translate(rw.x, rw.y);
    ctx.rotate(-0.45);
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(14, -14);
    ctx.stroke();
    ctx.fillStyle = isPro ? '#38BDF8' : '#C6F135';
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(26, -26, 17, 21, Math.PI / 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Head
    ctx.fillStyle = '#D6B196';
    ctx.beginPath();
    ctx.arc(nose.x, nose.y, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1E293B';
    ctx.beginPath();
    ctx.arc(nose.x, nose.y - 4, 15, Math.PI, Math.PI * 2);
    ctx.fill();

    // Moving padel ball
    const ballT = (timeSec % 4.0) / 4.0;
    const ballX = w * (0.28 + ballT * 0.44);
    const ballY = h * (0.44 - Math.sin(ballT * Math.PI) * 0.14);
    ctx.fillStyle = '#D9F93D';
    ctx.beginPath();
    ctx.arc(ballX, ballY, 6, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle camera timecode tag in top-right of synthetic clip
  ctx.fillStyle = 'rgba(11, 15, 23, 0.72)';
  ctx.fillRect(w - 156, 14, 142, 24);
  ctx.fillStyle = '#CBD5E1';
  ctx.font = '600 11px "JetBrains Mono", monospace';
  ctx.fillText(
    `${isPro ? 'PRO REF' : 'MY CLIP'} · ${timeSec.toFixed(2)}s`,
    w - 148,
    30
  );
}

/**
 * Generates a real playable local WebM blob URL for a synthetic 4-second padel volley clip.
 */
export async function generateDemoVideoBlobUrl(slot: PlayerSlot): Promise<string> {
  const width = 640;
  const height = 400;
  const fps = 24;
  const durationSec = 4.0;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize canvas for demo clip');
  }

  const stream = canvas.captureStream(fps);
  const mimeCandidates = [
    'video/webm;codecs=vp8',
    'video/webm;codecs=vp9',
    'video/webm',
  ];
  const mimeType =
    typeof MediaRecorder !== 'undefined'
      ? mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
      : '';

  return new Promise<string>((resolve, reject) => {
    try {
      const chunks: BlobPart[] = [];
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1_200_000 })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
        resolve(URL.createObjectURL(blob));
      };

      recorder.onerror = () => {
        stream.getTracks().forEach((t) => t.stop());
        reject(new Error('Demo recording failed'));
      };

      // Render frames at 2x realtime speed (~2.0s generation for 4.0s clip? Keep 1:1 timestamps accurate -> 1.8s clip or 3s!)
      // Use a snappy 2.4s clip so loading both in parallel takes ~2.4s total and feels immediate.
      const actualDuration = 3.0;
      const startMs = performance.now();
      drawCourtFrame(ctx, width, height, slot, 0);
      recorder.start();

      const tick = () => {
        const elapsedSec = (performance.now() - startMs) / 1000;
        const clamped = Math.min(elapsedSec, actualDuration);
        drawCourtFrame(ctx, width, height, slot, clamped * (durationSec / actualDuration));
        if (elapsedSec < actualDuration) {
          requestAnimationFrame(tick);
        } else {
          recorder.stop();
        }
      };
      requestAnimationFrame(tick);
    } catch (err) {
      reject(err);
    }
  });
}
