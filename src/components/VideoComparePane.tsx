import React, { useEffect, useRef, useState } from 'react';
import { Crosshair, FolderOpen, RotateCcw, Upload } from 'lucide-react';
import type {
  ABLoopState,
  BiomechanicsMetrics,
  Handedness,
  NormalizedLandmark,
  PlayerSlot,
  RoiBox,
} from '../types/padel';
import { normalizeRoiBox } from '../utils/biomechanics';
import { drawCourtFrame } from '../utils/demoClips';
import { computeContainedRect, drawPoseOverlay } from '../utils/skeletonRenderer';
import { formatTimestamp, parseTimestampInput } from '../utils/timeSync';
import { mayBeVideo, videoAccept } from '../utils/videoFiles';

interface VideoComparePaneProps {
  slot: PlayerSlot;
  title: string;
  accentColor: string;
  fileName: string | null;
  videoUrl: string | null;
  isDemo: boolean;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  currentTime: number;
  duration: number;
  landmarks: NormalizedLandmark[] | null;
  metrics: BiomechanicsMetrics;
  handedness: Handedness;
  showSkeleton: boolean;
  roi: RoiBox | null;
  isSelectingRoi: boolean;
  abLoop?: ABLoopState;
  onSelectFile: (file: File) => void;
  onSeek: (timeSec: number) => void;
  onStepFrames: (frames: number) => void;
  onNudgeSeconds: (seconds: number) => void;
  onToggleSelectRoi: () => void;
  onCommitRoi: (roi: RoiBox | null) => void;
  onTimeUpdate: (timeSec: number) => void;
  onLoadedMetadata: (durationSec: number) => void;
  onEnded: () => void;
  /** Player box, timestamp jump and nudge buttons (hidden in the simple mobile flow) */
  showFineControls?: boolean;
  /** Per-video metric readouts strip */
  showMetrics?: boolean;
}

export const VideoComparePane: React.FC<VideoComparePaneProps> = ({
  slot,
  title,
  accentColor,
  fileName,
  videoUrl,
  isDemo,
  videoRef,
  currentTime,
  duration,
  landmarks,
  metrics,
  handedness,
  showSkeleton,
  roi,
  isSelectingRoi,
  abLoop,
  onSelectFile,
  onSeek,
  onStepFrames,
  onNudgeSeconds,
  onToggleSelectRoi,
  onCommitRoi,
  onTimeUpdate,
  onLoadedMetadata,
  onEnded,
  showFineControls = true,
  showMetrics = true,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [decodeError,setDecodeError]=useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [jumpInput, setJumpInput] = useState('');
  const [jumpError, setJumpError] = useState<string | null>(null);
  const [draftRoi, setDraftRoi] = useState<RoiBox | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  const slotLabel = slot === 'my' ? 'My Video' : 'Pro Reference';
  const nudgeKeys = slot === 'my' ? 'A / D' : 'J / L';

  // Redraw overlay canvas whenever landmarks, ROI, skeleton toggle, handedness, or size changes
  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    const video = videoRef.current;
    if (!canvas || !stage) return;

    const renderCanvas = () => {
      const bounds = stage.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.max(1, Math.round(bounds.width * dpr));
      const targetH = Math.max(1, Math.round(bounds.height * dpr));

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, bounds.width, bounds.height);

      const mediaW = isDemo ? 640 : video && video.videoWidth > 0 ? video.videoWidth : 16;
      const mediaH = isDemo ? 400 : video && video.videoHeight > 0 ? video.videoHeight : 9;
      const rect = computeContainedRect(bounds.width, bounds.height, mediaW, mediaH);

      // In demo mode, render the exact frame for currentTime so single-frame seeks & jumps match the skeleton 1:1
      if (isDemo && videoUrl) {
        ctx.save();
        ctx.translate(rect.x, rect.y);
        drawCourtFrame(ctx, rect.width, rect.height, slot, currentTime);
        ctx.restore();
      }

      drawPoseOverlay({
        ctx,
        rect,
        landmarks,
        metrics,
        handedness,
        accentColor,
        showSkeleton,
        roi,
        draftRoi,
        isSelectingRoi,
        scaleFactor: bounds.width < 420 ? 0.85 : 1,
      });

      ctx.restore();
    };

    renderCanvas();

    const observer = new ResizeObserver(renderCanvas);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [
    slot,
    isDemo,
    currentTime,
    videoRef,
    landmarks,
    metrics,
    handedness,
    accentColor,
    showSkeleton,
    roi,
    draftRoi,
    isSelectingRoi,
    videoUrl,
  ]);

  const getNormalizedVideoCoords = (clientX: number, clientY: number) => {
    const stage = stageRef.current;
    const video = videoRef.current;
    if (!stage) return null;
    const bounds = stage.getBoundingClientRect();
    const mediaW = video && video.videoWidth > 0 ? video.videoWidth : 16;
    const mediaH = video && video.videoHeight > 0 ? video.videoHeight : 9;
    const rect = computeContainedRect(bounds.width, bounds.height, mediaW, mediaH);
    if (rect.width <= 0 || rect.height <= 0) return null;

    const localX = clientX - bounds.left - rect.x;
    const localY = clientY - bounds.top - rect.y;
    return {
      x: Math.max(0, Math.min(1, localX / rect.width)),
      y: Math.max(0, Math.min(1, localY / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isSelectingRoi || !videoUrl) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getNormalizedVideoCoords(e.clientX, e.clientY);
    if (!pt) return;
    dragStartRef.current = pt;
    setDraftRoi({ x: pt.x, y: pt.y, width: 0.01, height: 0.01 });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isSelectingRoi || !dragStartRef.current) return;
    e.preventDefault();
    const pt = getNormalizedVideoCoords(e.clientX, e.clientY);
    if (!pt) return;
    const start = dragStartRef.current;
    const x = Math.min(start.x, pt.x);
    const y = Math.min(start.y, pt.y);
    const width = Math.abs(pt.x - start.x);
    const height = Math.abs(pt.y - start.y);
    setDraftRoi({ x, y, width, height });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isSelectingRoi || !dragStartRef.current) return;
    e.preventDefault();
    const pt = getNormalizedVideoCoords(e.clientX, e.clientY);
    const start = dragStartRef.current;
    dragStartRef.current = null;
    setDraftRoi(null);

    if (!pt) return;
    const finalized = normalizeRoiBox(start.x, start.y, pt.x, pt.y);
    if (finalized) {
      onCommitRoi(finalized);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && mayBeVideo(file)) onSelectFile(file);
    else if (file) window.alert('Das ist kein Video. Bitte eine Videodatei wählen.');
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file && (file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(file.name))) {
      onSelectFile(file);
    }
  };

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseTimestampInput(jumpInput.replace(',', '.'));
    if (parsed === null) {
      setJumpError('Zeit prüfen');
      return;
    }
    setJumpError(null);
    onSeek(parsed);
    setJumpInput('');
  };

  const pointAPercent =
    slot === 'my' && abLoop?.pointA !== null && abLoop?.pointA !== undefined && duration > 0
      ? Math.min(100, Math.max(0, (abLoop.pointA / duration) * 100))
      : null;
  const pointBPercent =
    slot === 'my' && abLoop?.pointB !== null && abLoop?.pointB !== undefined && duration > 0
      ? Math.min(100, Math.max(0, (abLoop.pointB / duration) * 100))
      : null;

  return (
    <section
      aria-label={title}
      data-testid={`video-pane-${slot}`}
      className="flex flex-col bg-[#121824] border border-[#1F2937] rounded-xl overflow-hidden"
    >
      {/* Pane Header */}
      <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-2.5 border-b border-[#1F2937]">
        <div className="min-w-0 flex-1 flex items-baseline gap-2.5">
          <h2
            className="font-display text-base sm:text-lg font-bold tracking-wide uppercase truncate"
            style={{ color: accentColor }}
          >
            {title}
          </h2>
          {fileName && (
            <span className="hidden sm:inline text-xs text-[#94A3B8] truncate" title={fileName}>
              {isDemo ? `Sample · ${fileName}` : fileName}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {videoUrl && showFineControls && (
            <>
              <button
                type="button"
                onClick={onToggleSelectRoi}
                aria-pressed={isSelectingRoi}
                aria-label={`Select player box on ${slotLabel}`}
                className={`min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C6F135] ${
                  isSelectingRoi
                    ? 'bg-[#F3F5F8] text-[#0B0F17]'
                    : roi
                      ? 'bg-[#1B2538] text-[#F3F5F8] border border-[#334155]'
                      : 'bg-[#182030] text-[#CBD5E1] hover:bg-[#1F2A3E] hover:text-white'
                }`}
              >
                <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">
                  {isSelectingRoi ? 'Markieren' : roi ? 'Rahmen' : 'Spieler wählen'}
                </span>
                <span className="sm:hidden">
                  {isSelectingRoi ? 'Ziehen' : roi ? 'Box' : 'Spieler'}
                </span>
              </button>

              {roi && (
                <button
                  type="button"
                  onClick={() => onCommitRoi(null)}
                  aria-label={`Clear player box on ${slotLabel}`}
                  title="Clear player crop box"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-[#182030] text-[#94A3B8] hover:text-white hover:bg-[#1F2A3E] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C6F135]"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            aria-label={`Load local video for ${slotLabel}`}
            className="min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-lg bg-[#182030] hover:bg-[#1F2A3E] text-[#E2E8F0] text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C6F135]"
          >
            <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{videoUrl ? 'Wechseln' : 'Laden'}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept={videoAccept()}
            onChange={handleFileChange}
            className="hidden"
            aria-label={`Choose video file for ${slotLabel}`}
          />
        </div>
      </div>

      {/* Video & Pose Canvas Stage */}
      <div
        ref={stageRef}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={() => setIsDragOver(false)}
        onDrop={handleDrop}
        className={`relative w-full aspect-[16/10] bg-[#070A10] select-none overflow-hidden ${
          isDragOver ? 'ring-2 ring-inset ring-[#C6F135]' : ''
        }`}
      >
        {videoUrl ? (
          <>
            <video
              ref={videoRef}
              src={videoUrl}
              playsInline
              muted
              preload="auto"
              onError={()=>setDecodeError(true)}
              onLoadedMetadata={(e) => onLoadedMetadata(e.currentTarget.duration || 0)}
              onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
              onLoadedData={e=>onTimeUpdate(e.currentTarget.currentTime)}
              onPause={e=>onTimeUpdate(e.currentTarget.currentTime)}
              onSeeked={(e) => onTimeUpdate(e.currentTarget.currentTime)}
              onEnded={onEnded}
              className="w-full h-full object-contain block"
            />
            <canvas
              ref={canvasRef}
              data-testid={`pose-canvas-${slot}`}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={() => {
                dragStartRef.current = null;
                setDraftRoi(null);
              }}
              className={`absolute inset-0 w-full h-full ${
                isSelectingRoi ? 'cursor-crosshair touch-none' : 'pointer-events-none'
              }`}
            />

            {isSelectingRoi && (
              <div className="absolute bottom-3 left-3 right-3 pointer-events-none flex justify-center">
                <span className="px-3 py-1.5 rounded-lg bg-[#0B0F17]/90 border border-[#334155] text-xs font-medium text-[#F3F5F8]">
                  Rahmen um den ganzen Spieler ziehen
                </span>
              </div>
            )}
          </>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center">
            <div className="w-12 h-12 rounded-xl bg-[#121824] border border-[#1F2937] flex items-center justify-center mb-3">
              <Upload className="w-5 h-5 text-[#94A3B8]" aria-hidden="true" />
            </div>
            <p className="text-sm font-semibold text-[#F3F5F8]">
              {slot === 'my' ? 'Load your match or practice video' : 'Vergleich laden'}
            </p>
            <p className="mt-1 text-xs text-[#94A3B8] max-w-xs">
              Supports local .mp4 and .mov files of any length — stays 100% on your device.
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-4 min-h-[44px] px-4 py-2 rounded-lg bg-[#1C2536] hover:bg-[#253147] border border-[#334155] text-sm font-semibold text-[#F3F5F8] transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#C6F135]"
            >
              Choose Local Video
            </button>
          </div>
        )}
      </div>

      {decodeError && <p role="alert" className="p-3 text-sm text-amber-300">Video kann nicht gelesen werden. Probiere einen MP4-Clip mit H.264.</p>}
      {/* Timeline Scrubber + Independent Sync Controls */}
      <div className="px-4 py-3 border-t border-[#1F2937] space-y-2.5 bg-[#101622]">
        {/* Scrubber row */}
        <div className="flex items-center gap-3">
          <span
            data-testid={`timestamp-${slot}`}
            className="font-mono tabular-nums text-xs sm:text-sm font-semibold text-[#F3F5F8] min-w-[58px]"
          >
            {formatTimestamp(currentTime, true)}
          </span>

          <div className="relative flex-1 flex items-center h-9">
            {pointAPercent !== null && pointBPercent !== null && pointBPercent > pointAPercent && (
              <div
                aria-hidden="true"
                className="absolute h-1.5 rounded bg-[#C6F135]/40 pointer-events-none"
                style={{
                  left: `${pointAPercent}%`,
                  width: `${pointBPercent - pointAPercent}%`,
                }}
              />
            )}
            <input
              type="range"
              min={0}
              max={duration > 0 ? duration : 1}
              step={0.001}
              value={Math.min(currentTime, duration > 0 ? duration : 1)}
              disabled={!videoUrl || duration <= 0}
              onChange={(e) => onSeek(Number(e.target.value))}
              aria-label={`${slotLabel} timeline scrubber`}
              className={`video-scrubber w-full ${slot === 'my' ? 'scrubber-my' : 'scrubber-pro'} disabled:opacity-40`}
            />
          </div>

          <span className="font-mono tabular-nums text-xs text-[#94A3B8] min-w-[36px] text-right">
            {formatTimestamp(duration, false)}
          </span>
        </div>

        {/* Jump & Fine Nudge row */}
        {showFineControls && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <form onSubmit={handleJumpSubmit} className="flex items-center gap-1.5">
            <label htmlFor={`jump-${slot}`} className="sr-only">
              Jump {slotLabel} to timestamp (mm:ss)
            </label>
            <input
              id={`jump-${slot}`}
              type="text"
              inputMode="decimal"
              value={jumpInput}
              onChange={(e) => {
                setJumpInput(e.target.value);
                if (jumpError) setJumpError(null);
              }}
              placeholder="mm:ss"
              disabled={!videoUrl}
              className="w-[74px] min-h-[40px] px-2.5 rounded-lg bg-[#0B0F17] border border-[#263245] text-xs font-mono tabular-nums text-[#F3F5F8] placeholder:text-[#64748B] focus:outline-none focus:border-[#C6F135] disabled:opacity-40"
            />
            <button
              type="submit"
              disabled={!videoUrl}
              aria-label={`Jump ${slotLabel} to entered timestamp`}
              className="min-h-[44px] px-3 rounded-lg bg-[#182030] hover:bg-[#222D42] text-xs font-semibold text-[#E2E8F0] transition-colors disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
            >
              Los
            </button>
            {jumpError && (
              <span className="text-[11px] text-[#FB7185] font-medium" role="alert">
                {jumpError}
              </span>
            )}
          </form>

          <div
            className="flex items-center gap-1"
            role="group"
            aria-label={`${slotLabel} independent nudge controls (${nudgeKeys})`}
          >
            <button
              type="button"
              disabled={!videoUrl}
              onClick={() => onNudgeSeconds(-0.5)}
              aria-label={`Nudge ${slotLabel} back 0.5 seconds`}
              className="min-h-[44px] min-w-[46px] px-2 rounded-lg bg-[#182030] hover:bg-[#222D42] active:scale-95 text-xs font-mono font-medium text-[#CBD5E1] transition disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              -0.5s
            </button>
            <button
              type="button"
              disabled={!videoUrl}
              onClick={() => onStepFrames(-1)}
              aria-label={`Nudge ${slotLabel} back 17 ms`}
              className="min-h-[44px] min-w-[46px] px-2 rounded-lg bg-[#182030] hover:bg-[#222D42] active:scale-95 text-xs font-mono font-semibold text-[#F3F5F8] transition disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              -17 ms
            </button>
            <button
              type="button"
              disabled={!videoUrl}
              onClick={() => onStepFrames(1)}
              aria-label={`Nudge ${slotLabel} forward 17 ms`}
              className="min-h-[44px] min-w-[46px] px-2 rounded-lg bg-[#182030] hover:bg-[#222D42] active:scale-95 text-xs font-mono font-semibold text-[#F3F5F8] transition disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              +17 ms
            </button>
            <button
              type="button"
              disabled={!videoUrl}
              onClick={() => onNudgeSeconds(0.5)}
              aria-label={`Nudge ${slotLabel} forward 0.5 seconds`}
              className="min-h-[44px] min-w-[46px] px-2 rounded-lg bg-[#182030] hover:bg-[#222D42] active:scale-95 text-xs font-mono font-medium text-[#CBD5E1] transition disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              +0.5s
            </button>
          </div>
        </div>
        )}
      </div>

      {/* Live Automatic Biomechanical Readouts Strip */}
      {showMetrics && (
      <div className="grid grid-cols-2 sm:grid-cols-4 border-t border-[#1F2937] bg-[#0E1420]">
        <div className="px-3.5 py-2.5 border-b sm:border-b-0 border-r border-[#1F2937]">
          <div className="text-[11px] font-medium text-[#94A3B8] truncate">Knee Bend</div>
          <div
            data-testid={`metric-knee-${slot}`}
            className="mt-0.5 font-mono tabular-nums text-base sm:text-lg font-semibold text-[#F3F5F8]"
          >
            {metrics.kneeBend !== null ? `${metrics.kneeBend}°` : '--'}
          </div>
        </div>
        <div className="px-3.5 py-2.5 border-b sm:border-b-0 sm:border-r border-[#1F2937]">
          <div className="text-[11px] font-medium text-[#94A3B8] truncate">
            {handedness === 'right' ? 'Racket Elbow (R)' : 'Racket Elbow (L)'}
          </div>
          <div
            data-testid={`metric-elbow-${slot}`}
            className="mt-0.5 font-mono tabular-nums text-base sm:text-lg font-semibold text-[#F3F5F8]"
          >
            {metrics.racketElbowAngle !== null ? `${metrics.racketElbowAngle}°` : '--'}
          </div>
        </div>
        <div className="px-3.5 py-2.5 border-r border-[#1F2937]">
          <div className="text-[11px] font-medium text-[#94A3B8] truncate">Schulterneigung</div>
          <div>{metrics.shoulderTilt===null ? '–' : metrics.shoulderTilt+'°'}</div>
        </div>
        <div>
          <div className="text-[11px] font-medium text-[#94A3B8] truncate">Handgelenk vor Schulter</div>
          <div
            data-testid={`metric-contact-${slot}`}
            className="mt-0.5 font-mono tabular-nums text-base sm:text-lg font-semibold text-[#F3F5F8]"
          >
            {metrics.contactPointCm !== null
              ? `${metrics.contactPointCm >= 0 ? '+' : ''}${metrics.contactPointCm} cm`
              : '--'}
          </div>
        </div>
      </div>
      )}
    </section>
  );
};
