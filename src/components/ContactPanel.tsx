import { useEffect, useRef, useState } from 'react';
import { Check, Crosshair, Pause, Play, Undo2 } from 'lucide-react';
import type { Handedness, PlayerSlot, RoiBox, PlaybackSpeed } from '../types/padel';
import type { Contact } from '../utils/review';
import { checkContact, previewFrames } from '../utils/videoEvidence';
import { formatTimestamp } from '../utils/timeSync';

interface Props {
  slot: PlayerSlot;
  fileId: string;
  url: string;
  demo: boolean;
  video: React.RefObject<HTMLVideoElement | null>;
  crop: RoiBox | null;
  time: number;
  hand: Handedness;
  playing: boolean;
  speed: PlaybackSpeed;
  busy: boolean;
  mark: Contact | null;
  onMark: (mark: Contact | null) => void;
  onSeek: (t: number) => void;
  onSearch: () => void;
  onToggle: () => void;
  onSpeed: (v: PlaybackSpeed) => void;
}

export function ContactPanel(p: Props) {
  const [images, setImages] = useState<{ time: number; url: string }[]>([]);
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState('');
  const pending = useRef<AbortController | null>(null);
  const paused = !p.playing && !p.busy;

  useEffect(() => {
    setImages([]);
    setMessage('');
    setChecking(false);
    const controller = new AbortController();
    const timer = setTimeout(() => {
      if (!paused || p.demo || p.time === 0) return;
      previewFrames(p.url, p.time, p.crop, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) setImages(result);
        })
        .catch(() => {
          /* The main video and the time controls still work. */
        });
    }, 320);
    return () => {
      clearTimeout(timer);
      controller.abort();
      pending.current?.abort();
    };
  }, [p.url, p.time, p.crop, p.hand, p.demo, paused]);

  async function confirm() {
    const video = p.video.current;
    if (!video || checking || !paused || p.demo) return;
    const controller = new AbortController();
    pending.current = controller;
    setChecking(true);
    setMessage('');
    try {
      const metrics = await checkContact(video, p.time, p.crop, p.hand, controller.signal);
      if (
        !controller.signal.aborted &&
        video.paused &&
        !video.seeking &&
        Math.abs(video.currentTime - p.time) < 0.005
      ) {
        p.onMark({ fileId: p.fileId, time: p.time, hand: p.hand, crop: p.crop, metrics });
      }
    } catch (e) {
      if (!controller.signal.aborted)
        setMessage(e instanceof Error ? e.message : 'Bitte ein anderes Bild wählen.');
    } finally {
      if (!controller.signal.aborted) setChecking(false);
    }
  }

  return (
    <div className="space-y-2.5 px-3 pb-3">
      <div className="flex items-center gap-1.5">
        <button className="tool flex-1" onClick={p.onToggle} disabled={p.busy}>
          {p.playing ? <Pause size={15} /> : <Play size={15} />} {p.playing ? 'Pause' : 'Abspielen'}
        </button>
        {([0.25, 0.5, 1] as const).map((rate) => (
          <button key={rate} className="tool" aria-pressed={p.speed === rate} onClick={() => p.onSpeed(rate)}>
            {rate}×
          </button>
        ))}
      </div>
      {!p.demo && paused && p.time > 0 && (
        <div className="grid grid-cols-3 gap-1" data-testid={'strip-' + p.slot}>
          {['−80 ms', 'Auswahl', '+80 ms'].map((label, i) => (
            <button
              key={label}
              disabled={!images[i] || i === 1}
              onClick={() => p.onSeek(images[i].time)}
              className={
                'rounded-lg border overflow-hidden bg-[#080d15] text-xs py-1 ' +
                (i === 1 ? 'border-[#c6f135] text-[#c6f135]' : 'border-slate-700 text-slate-300')
              }
            >
              <div className="aspect-video mb-1">
                {images[i] && <img className="w-full h-full object-contain" src={images[i].url} alt="" />}
              </div>
              {label}
            </button>
          ))}
        </div>
      )}
      {p.demo ? (
        <p className="helper">Demo mit simulierten Bewegungen. Kein Eintrag im Verlauf.</p>
      ) : p.mark ? (
        <div className="flex flex-wrap gap-2">
          <button className="tool flex-1" onClick={() => p.onSeek(p.mark!.time)}>
            <Check size={16} /> Kontakt {formatTimestamp(p.mark.time)}
          </button>
          <button className="tool" onClick={() => p.onMark(null)}>
            <Undo2 size={15} />
            Neu wählen
          </button>
        </div>
      ) : (
        <>
          <p className="helper">
            Pause am Treffpunkt. Prüfe Spieler und Ball im mittleren Bild. Bei mehreren Spielern zuerst
            „Spieler“ antippen und einen Rahmen ziehen.
          </p>
          <button
            className="tool primary w-full"
            data-testid={'confirm-' + p.slot}
            disabled={!paused || checking}
            onClick={confirm}
          >
            <Check size={16} />
            {checking ? 'Prüfe Bewegung …' : 'Spieler und Kontakt bestätigen'}
          </button>
          <div className="flex gap-2">
            <button
              className="tool flex-1"
              onClick={p.onSearch}
              disabled={!paused || checking || p.time === 0}
            >
              <Crosshair size={15} />
              Vorschlag ±0,65 s
            </button>
            <button
              className="tool"
              disabled={checking || !paused}
              onClick={() => {
                p.onMark(null);
                setMessage('Übersprungen. Suche den nächsten Ball im Video.');
              }}
            >
              Kein Kontakt
            </button>
          </div>
        </>
      )}
      {message && (
        <p role="status" className="text-sm text-amber-300">
          {message}
        </p>
      )}
    </div>
  );
}
