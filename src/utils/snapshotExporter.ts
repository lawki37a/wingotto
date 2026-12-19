import type {
  BiomechanicsMetrics,
  CoachingCue,
  Handedness,
  NormalizedLandmark,
  PlaybackSpeed,
  RoiBox,
} from '../types/padel';
import { drawCourtFrame } from './demoClips';
import { computeContainedRect, drawPoseOverlay } from './skeletonRenderer';
import { formatTimestamp } from './timeSync';

export interface SnapshotExportParams {
  myVideo: HTMLVideoElement | null;
  proVideo: HTMLVideoElement | null;
  myIsDemo: boolean;
  proIsDemo: boolean;
  myFileName: string | null;
  proFileName: string | null;
  myTime: number;
  proTime: number;
  myLandmarks: NormalizedLandmark[] | null;
  proLandmarks: NormalizedLandmark[] | null;
  myMetrics: BiomechanicsMetrics;
  proMetrics: BiomechanicsMetrics;
  myRoi: RoiBox | null;
  proRoi: RoiBox | null;
  cues: CoachingCue[];
  myHandedness: Handedness;
  proHandedness: Handedness;
  speed: PlaybackSpeed;
  showSkeleton: boolean;
}

/**
 * Renders a combined 1920x1040 side-by-side analysis PNG with both video frames,
 * skeletons, timestamps, angle readouts, and comparison deltas stamped onto it,
 * then downloads it locally without any network call.
 */
export async function exportComparisonSnapshot(params: SnapshotExportParams): Promise<boolean> {
  const width = 1920;
  const height = 1040;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  // Base canvas background
  ctx.fillStyle = '#0B0F17';
  ctx.fillRect(0, 0, width, height);

  // Header strip
  ctx.fillStyle = '#121824';
  ctx.fillRect(0, 0, width, 76);
  ctx.fillStyle = '#1F2937';
  ctx.fillRect(0, 75, width, 1);

  ctx.fillStyle = '#F3F5F8';
  ctx.font = '700 32px "Barlow Condensed", "Plus Jakarta Sans", sans-serif';
  ctx.fillText('WINGOTTO · BALLKONTAKT', 36, 48);

  const handLabel = (h: Handedness) => (h === 'right' ? 'rechts' : 'links');
  const reference = params.proVideo ? ' · Vergleich ' + handLabel(params.proHandedness) : '';
  const metaText = 'Schlaghand ' + handLabel(params.myHandedness) + reference + ' · ' + new Date().toLocaleDateString('de-DE');
  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 16px "Plus Jakarta Sans", sans-serif';
  const metaW = ctx.measureText(metaText).width;
  ctx.fillText(metaText, width - metaW - 36, 46);

  // Video panels layout
  const pad = 32;
  const gap = 24;
  const panelW = params.proVideo ? (width - pad * 2 - gap) / 2 : width - pad * 2;
  const panelTop = 100;
  const panelHeaderH = 48;
  const frameH = 660;

  const drawPanel = (
    slot: 'my' | 'pro',
    x: number,
    title: string,
    fileName: string | null,
    isDemo: boolean,
    timeSec: number,
    accent: string,
    video: HTMLVideoElement | null,
    landmarks: NormalizedLandmark[] | null,
    metrics: BiomechanicsMetrics,
    roi: RoiBox | null
  ) => {
    // Panel container
    ctx.fillStyle = '#121824';
    ctx.fillRect(x, panelTop, panelW, panelHeaderH + frameH + 64);
    ctx.strokeStyle = '#1F2937';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x, panelTop, panelW, panelHeaderH + frameH + 64);

    // Panel header (dynamic measurement so title, filename, and timestamp never overlap)
    ctx.fillStyle = accent;
    ctx.font = '700 22px "Barlow Condensed", "Plus Jakarta Sans", sans-serif';
    ctx.fillText(title, x + 18, panelTop + 31);
    const titleWidth = ctx.measureText(title).width;

    const ts = formatTimestamp(timeSec, true);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '600 18px "JetBrains Mono", monospace';
    const tsW = ctx.measureText(ts).width;
    const tsX = x + panelW - tsW - 18;
    ctx.fillText(ts, tsX, panelTop + 31);

    const fileStartX = x + 18 + titleWidth + 18;
    const maxFileWidth = Math.max(0, tsX - fileStartX - 20);
    if (maxFileWidth > 40) {
      ctx.fillStyle = '#94A3B8';
      ctx.font = '500 14px "Plus Jakarta Sans", sans-serif';
      let label = fileName ?? 'No video loaded';
      while (label.length > 4 && ctx.measureText(label).width > maxFileWidth) {
        label = `${label.slice(0, -2)}…`;
      }
      ctx.fillText(label, fileStartX, panelTop + 30);
    }

    // Video frame matte
    const fx = x + 1;
    const fy = panelTop + panelHeaderH;
    const fw = panelW - 2;
    ctx.fillStyle = '#070A10';
    ctx.fillRect(fx, fy, fw, frameH);

    if (isDemo) {
      const rect = computeContainedRect(fw, frameH, 640, 400);
      const drawRect = {
        x: fx + rect.x,
        y: fy + rect.y,
        width: rect.width,
        height: rect.height,
      };
      ctx.save();
      ctx.translate(drawRect.x, drawRect.y);
      drawCourtFrame(ctx, drawRect.width, drawRect.height, slot, timeSec);
      ctx.restore();

      drawPoseOverlay({
        ctx,
        rect: drawRect,
        landmarks,
        metrics,
        handedness: slot === 'my' ? params.myHandedness : params.proHandedness,
        accentColor: accent,
        showSkeleton: params.showSkeleton,
        roi,
        scaleFactor: 1.35,
      });
    } else if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      const rect = computeContainedRect(fw, frameH, video.videoWidth, video.videoHeight);
      const drawRect = {
        x: fx + rect.x,
        y: fy + rect.y,
        width: rect.width,
        height: rect.height,
      };
      ctx.drawImage(video, drawRect.x, drawRect.y, drawRect.width, drawRect.height);

      drawPoseOverlay({
        ctx,
        rect: drawRect,
        landmarks,
        metrics,
        handedness: slot === 'my' ? params.myHandedness : params.proHandedness,
        accentColor: accent,
        showSkeleton: params.showSkeleton,
        roi,
        scaleFactor: 1.35,
      });
    } else {
      ctx.fillStyle = '#475569';
      ctx.font = '500 18px "Plus Jakarta Sans", sans-serif';
      const emptyMsg = 'No video frame available';
      const ew = ctx.measureText(emptyMsg).width;
      ctx.fillText(emptyMsg, fx + (fw - ew) / 2, fy + frameH / 2);
    }

    // Per-player metrics footer strip (4 automatic metrics)
    const myY = fy + frameH;
    ctx.fillStyle = '#101622';
    ctx.fillRect(fx, myY, fw, 63);
    ctx.fillStyle = '#1F2937';
    ctx.fillRect(fx, myY, fw, 1);

    const metricItems = [
      { label: 'Kniewinkel', val: metrics.kneeBend !== null ? `${metrics.kneeBend}°` : '--' },
      {
        label: 'Ellbogen',
        val: metrics.racketElbowAngle !== null ? `${metrics.racketElbowAngle}°` : '--',
      },
      {
        label: 'Schulterneigung',
        val: metrics.shoulderTilt===null?'–':metrics.shoulderTilt+'°',
      },
      {
        label: 'Handgelenk vor Schulter ≈',
        val:
          metrics.contactPointCm !== null
            ? `${metrics.contactPointCm >= 0 ? '+' : ''}${metrics.contactPointCm} cm`
            : '--',
      },
    ];
    const colW = fw / 4;
    metricItems.forEach((m, idx) => {
      const mx = fx + idx * colW + 18;
      ctx.fillStyle = '#94A3B8';
      ctx.font = '500 13px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(m.label, mx, myY + 24);

      ctx.fillStyle = '#F8FAFC';
      ctx.font = '600 20px "JetBrains Mono", monospace';
      ctx.fillText(m.val, mx, myY + 50);
    });
  };

  drawPanel(
    'my',
    pad,
    'MEIN CLIP',
    params.myFileName,
    params.myIsDemo,
    params.myTime,
    '#C6F135',
    params.myVideo,
    params.myLandmarks,
    params.myMetrics,
    params.myRoi
  );

  if (params.proVideo) drawPanel(
    'pro',
    pad + panelW + gap,
    'VERGLEICH',
    params.proFileName,
    params.proIsDemo,
    params.proTime,
    '#38BDF8',
    params.proVideo,
    params.proLandmarks,
    params.proMetrics,
    params.proRoi
  );

  // Bottom Automatic Coaching Cues Strip
  const footerY = panelTop + panelHeaderH + frameH + 86;
  ctx.fillStyle = '#121824';
  ctx.fillRect(pad, footerY, width - pad * 2, 118);
  ctx.strokeStyle = '#1F2937';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(pad, footerY, width - pad * 2, 118);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
  ctx.fillText('DEIN TRAININGSFOKUS', pad + 24, footerY + 32);

  const dColW = (width - pad * 2 - 48) / Math.max(1, params.cues.length);

  params.cues.slice(0, 3).forEach((cue, idx) => {
    const dx = pad + 24 + idx * dColW;
    ctx.fillStyle =
      cue.tone === 'good' ? '#4ADE80' : cue.tone === 'adjust' ? '#FBBF24' : '#CBD5E1';
    ctx.font = '600 18px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(cue.headline, dx, footerY + 76, dColW - 24);
  });

  return new Promise<boolean>((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        resolve(false);
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      a.href = url;
      a.download = `padel-compare-${stamp}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      resolve(true);
    }, 'image/png');
  });
}
