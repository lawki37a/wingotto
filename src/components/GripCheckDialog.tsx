import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ImagePlus, Loader2, X } from 'lucide-react';
import type { Handedness } from '../types/padel';
import { readGrip, type Point } from '../utils/gripCheck';
import { detectIndexKnuckle } from '../utils/handEngine';

interface GripCheckDialogProps {
  open: boolean;
  handedness: Handedness;
  onClose: () => void;
}

type TapTarget = 'centre' | 'knuckle';

export const GripCheckDialog: React.FC<GripCheckDialogProps> = ({ open, handedness, onClose }) => {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [centre, setCentre] = useState<Point | null>(null);
  const [knuckle, setKnuckle] = useState<Point | null>(null);
  const [tapTarget, setTapTarget] = useState<TapTarget>('centre');
  const [detecting, setDetecting] = useState(false);
  const [autoFound, setAutoFound] = useState<boolean | null>(null);
  const [mirrored, setMirrored] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    };
  }, [imageUrl]);

  const onFile = (file: File | undefined) => {
    if (!file) return;
    setImageUrl(URL.createObjectURL(file));
    setSize(null);
    setCentre(null);
    setKnuckle(null);
    setAutoFound(null);
    setTapTarget('centre');
  };

  const onImageLoad = useCallback(async () => {
    const img = imgRef.current;
    if (!img) return;
    setSize({ w: img.naturalWidth, h: img.naturalHeight });
    setDetecting(true);
    const found = await detectIndexKnuckle(img);
    setDetecting(false);
    setAutoFound(found !== null);
    if (found) setKnuckle(found);
  }, []);

  const onTap = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!size) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const p = {
      x: ((e.clientX - rect.left) / rect.width) * size.w,
      y: ((e.clientY - rect.top) / rect.height) * size.h,
    };
    if (tapTarget === 'centre') {
      setCentre(p);
      if (!knuckle) setTapTarget('knuckle');
    } else {
      setKnuckle(p);
    }
  };

  if (!open) return null;

  const reading = centre && knuckle ? readGrip(centre, knuckle, handedness, mirrored) : null;
  const unit = size ? Math.max(size.w, size.h) / 100 : 1;
  const radius = centre && knuckle ? Math.hypot(knuckle.x - centre.x, knuckle.y - centre.y) : 0;
  // Direction sign for drawing bevel numbers: clockwise for right-handers, mirrored as needed
  const dir = (handedness === 'left' ? -1 : 1) * (mirrored ? -1 : 1);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="grip-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-4"
    >
      <div className="w-full max-w-3xl max-h-[95dvh] overflow-y-auto rounded-xl bg-[#121824] border border-[#1F2937]">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1F2937]">
          <h3 id="grip-title" className="font-display text-xl font-bold tracking-wide text-[#F3F5F8]">
            Grip check
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close grip check"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#94A3B8] hover:text-white hover:bg-[#1C2536] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          <ol className="text-xs sm:text-sm text-[#CBD5E1] list-decimal pl-5 space-y-1">
            <li>Hold the racket in your playing hand the way you would for a volley, with the face upright (edge pointing up).</li>
            <li>Point the bottom of the handle (the butt cap) at the camera and take the photo straight down the handle.</li>
            <li>Tap the centre of the butt cap. The index knuckle is found automatically; tap it yourself if the dot is wrong.</li>
          </ol>

          <div className="flex flex-wrap items-center gap-2">
            <label className="min-h-[40px] px-3.5 rounded-lg bg-[#1C2638] hover:bg-[#26344C] border border-[#334155] text-xs font-semibold text-[#F3F5F8] flex items-center gap-1.5 cursor-pointer">
              <ImagePlus className="w-4 h-4 text-[#C6F135]" aria-hidden="true" />
              <span>{imageUrl ? 'Use another photo' : 'Take or choose photo'}</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                data-testid="grip-photo-input"
                onChange={(e) => onFile(e.target.files?.[0])}
              />
            </label>
            {imageUrl && (
              <>
                <div role="group" aria-label="What to tap" className="flex items-center p-1 rounded-lg bg-[#0B0F17] border border-[#1F2937]">
                  {(['centre', 'knuckle'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={tapTarget === t}
                      onClick={() => setTapTarget(t)}
                      className={`min-h-[32px] px-2.5 rounded-md text-xs font-semibold cursor-pointer ${
                        tapTarget === t ? 'bg-[#222D42] text-[#F3F5F8]' : 'text-[#94A3B8] hover:text-[#F3F5F8]'
                      }`}
                    >
                      {t === 'centre' ? 'Tap: butt cap' : 'Tap: index knuckle'}
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-1.5 text-xs text-[#CBD5E1] cursor-pointer">
                  <input type="checkbox" checked={mirrored} onChange={(e) => setMirrored(e.target.checked)} />
                  Selfie (mirrored) photo
                </label>
                <span className="text-xs text-[#94A3B8]">
                  {handedness === 'right' ? 'Right' : 'Left'}-handed (change with the You toggle)
                </span>
              </>
            )}
          </div>

          {imageUrl && (
            <div className="flex justify-center">
              <div className="relative inline-block">
                <img
                  ref={imgRef}
                  src={imageUrl}
                  alt="Your hand on the racket handle"
                  onLoad={onImageLoad}
                  className="block max-h-[55dvh] max-w-full rounded-lg"
                />
                {size && (
                  <svg
                    data-testid="grip-tap-layer"
                    viewBox={`0 0 ${size.w} ${size.h}`}
                    preserveAspectRatio="none"
                    onClick={onTap}
                    className="absolute inset-0 w-full h-full cursor-crosshair"
                  >
                    {centre && radius > 0 &&
                      Array.from({ length: 8 }, (_, i) => {
                        const a = ((i * 45) * Math.PI) / 180;
                        const x = centre.x + Math.sin(a) * radius * 1.35 * dir;
                        const y = centre.y - Math.cos(a) * radius * 1.35;
                        const active = reading?.bevel === i + 1;
                        return (
                          <g key={i}>
                            <circle
                              cx={x}
                              cy={y}
                              r={unit * 2.6}
                              fill={active ? '#C6F135' : '#0B0F17'}
                              fillOpacity={active ? 1 : 0.75}
                              stroke={i === 1 ? '#38BDF8' : '#94A3B8'}
                              strokeWidth={unit * 0.4}
                            />
                            <text
                              x={x}
                              y={y + unit * 1.1}
                              textAnchor="middle"
                              fontSize={unit * 3}
                              fontWeight={700}
                              fill={active ? '#0B0F17' : '#F3F5F8'}
                            >
                              {i + 1}
                            </text>
                          </g>
                        );
                      })}
                    {centre && knuckle && (
                      <line
                        x1={centre.x}
                        y1={centre.y}
                        x2={knuckle.x}
                        y2={knuckle.y}
                        stroke="#C6F135"
                        strokeWidth={unit * 0.6}
                      />
                    )}
                    {centre && (
                      <circle cx={centre.x} cy={centre.y} r={unit * 1.4} fill="#38BDF8" stroke="#0B0F17" strokeWidth={unit * 0.4} />
                    )}
                    {knuckle && (
                      <circle cx={knuckle.x} cy={knuckle.y} r={unit * 1.4} fill="#C6F135" stroke="#0B0F17" strokeWidth={unit * 0.4} />
                    )}
                  </svg>
                )}
              </div>
            </div>
          )}

          {imageUrl && (
            <div className="text-xs text-[#94A3B8] flex items-center gap-1.5">
              {detecting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#C6F135]" aria-hidden="true" />
                  Looking for your hand…
                </>
              ) : autoFound === false ? (
                'Hand not found automatically. Tap the base knuckle of your index finger.'
              ) : autoFound ? (
                'Index knuckle found (green dot). Tap to move it if it is off.'
              ) : null}
            </div>
          )}

          {reading && (
            <div
              data-testid="grip-result"
              className={`rounded-lg border px-4 py-3 ${
                reading.isContinental ? 'border-[#4ADE80]/50 bg-[#4ADE80]/5' : 'border-[#FBBF24]/50 bg-[#FBBF24]/5'
              }`}
            >
              <div className="flex items-start gap-2">
                {reading.isContinental ? (
                  <CheckCircle2 className="w-5 h-5 shrink-0 text-[#4ADE80]" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="w-5 h-5 shrink-0 text-[#FBBF24]" aria-hidden="true" />
                )}
                <div>
                  <p className="text-sm font-semibold text-[#F3F5F8]">
                    {reading.gripName} grip (index knuckle on bevel {reading.bevel})
                  </p>
                  <p className="mt-1 text-xs sm:text-sm text-[#CBD5E1]">{reading.advice}</p>
                  <p className="mt-2 text-[11px] text-[#64748B]">
                    Pro target: continental, index knuckle on bevel 2 (outlined in blue).
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
