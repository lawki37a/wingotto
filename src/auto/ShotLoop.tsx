import { useCallback, useEffect, useRef, useState } from 'react';
import { Crosshair, Pause, Play } from 'lucide-react';
import type { Shot } from './shots';

export interface LoopItem {
  url: string;
  shot: Shot;
  label?: string;
}

interface TrackState {
  video: HTMLVideoElement;
  canvas: HTMLCanvasElement | null;
  shot: Shot;
  from: number;
  to: number;
  slow: number;
  ready: boolean;
  atContact: boolean;
  atEnd: boolean;
}

function makeVideo(url: string): HTMLVideoElement {
  const video = document.createElement('video');
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.setAttribute('muted', '');
  video.setAttribute('playsinline', '');
  video.preload = 'auto';
  video.src = url;
  video.load();
  return video;
}

function drawFrame(track: TrackState) {
  const { video, canvas, shot } = track;
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
  const v = shot.view;
  const sx = Math.max(0, v.x * video.videoWidth);
  const sy = Math.max(0, v.y * video.videoHeight);
  const sw = Math.max(1, Math.min(video.videoWidth - sx, v.width * video.videoWidth));
  const sh = Math.max(1, Math.min(video.videoHeight - sy, v.height * video.videoHeight));
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
}

/** Plays one shot in slow motion, over and over, zoomed in on the player. */
export function ShotLoop({ url, shot, label }: { url: string; shot: Shot; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const video = makeVideo(url);
    const slow = shot.slow ?? 1;
    const from = Math.max(0, shot.time - 0.85 * slow);
    const to = shot.time + 0.55 * slow;
    const track: TrackState = {
      video,
      canvas: canvas.current,
      shot,
      from,
      to,
      slow,
      ready: false,
      atContact: false,
      atEnd: false,
    };
    let frame = 0;
    let hold = 0;
    let held = false;
    let ended = false;

    const start = () => {
      held = false;
      video.currentTime = from;
      video.playbackRate = Math.min(1.5, 0.3 * slow);
      void video.play().catch(() => {
        video.currentTime = shot.time;
      });
    };
    const onLoaded = () => {
      track.ready = true;
      video.currentTime = shot.time;
    };
    const onSeeked = () => {
      if (ended) return;
      drawFrame(track);
      if (track.ready && !held && Math.abs(video.currentTime - shot.time) < 0.08 && video.paused) {
        start();
      }
    };
    const draw = (now: number) => {
      track.canvas = canvas.current;
      if (video.readyState >= 2) {
        drawFrame(track);
        if (!held && !video.seeking && video.currentTime >= shot.time) {
          held = true;
          hold = now + 1000;
          video.pause();
        }
        if (hold && now > hold) {
          hold = 0;
          void video.play().catch(() => undefined);
        }
        if (!video.seeking && (video.currentTime >= to || video.ended)) start();
      }
      if (!ended) frame = requestAnimationFrame(draw);
    };

    video.addEventListener('loadeddata', onLoaded, { once: true });
    video.addEventListener('seeked', onSeeked);
    frame = requestAnimationFrame(draw);
    return () => {
      ended = true;
      cancelAnimationFrame(frame);
      video.removeEventListener('seeked', onSeeked);
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [url, shot]);

  return (
    <figure className="min-w-0 flex-1 max-w-[260px] mx-auto">
      <div className="relative rounded-xl overflow-hidden bg-[#0E1420] aspect-[3/4]">
        <canvas ref={canvas} width={480} height={640} role="img" aria-label={label + ', slow motion'} className="w-full h-full block" />
      </div>
      <figcaption className="pt-1.5 text-sm font-semibold text-[#CBD5E1]">{label}</figcaption>
    </figure>
  );
}

/**
 * Contact-synced side-by-side comparison player.
 * Shows the contact frame immediately, pauses both clips together at hit, and plays nicely on mobile Safari.
 */
export function ShotCompare({ mine, pro }: { mine: LoopItem; pro?: LoopItem }) {
  const mineCanvas = useRef<HTMLCanvasElement>(null);
  const proCanvas = useRef<HTMLCanvasElement>(null);

  const [playing, setPlaying] = useState(true);
  const [frozen, setFrozen] = useState(false);
  const [atContact, setAtContact] = useState(true);
  const [speed, setSpeed] = useState<0.3 | 0.6>(0.3);

  const playingRef = useRef(true);
  const frozenRef = useRef(false);
  const speedRef = useRef<0.3 | 0.6>(0.3);
  const contactShownRef = useRef(true);
  const restartRef = useRef<() => void>(() => undefined);
  const freezeRef = useRef<() => void>(() => undefined);
  const resumeRef = useRef<() => void>(() => undefined);

  playingRef.current = playing;
  frozenRef.current = frozen;
  speedRef.current = speed;

  const setContactBadge = useCallback((show: boolean) => {
    if (contactShownRef.current === show) return;
    contactShownRef.current = show;
    setAtContact(show);
  }, []);

  useEffect(() => {
    const createTrack = (item: LoopItem, canvasRef: { current: HTMLCanvasElement | null }): TrackState => {
      const slow = item.shot.slow ?? 1;
      const from = Math.max(0, item.shot.time - 0.85 * slow);
      const to = item.shot.time + 0.55 * slow;
      return {
        video: makeVideo(item.url),
        canvas: canvasRef.current,
        shot: item.shot,
        from,
        to,
        slow,
        ready: false,
        atContact: false,
        atEnd: false,
      };
    };

    const tracks: TrackState[] = [createTrack(mine, mineCanvas)];
    if (pro) tracks.push(createTrack(pro, proCanvas));

    let ended = false;
    let raf = 0;
    let phase: 'loading' | 'toContact' | 'holding' | 'toEnd' | 'paused' | 'frozen' = 'loading';
    let contactWaitSince = 0;
    let holdUntil = 0;
    let endWaitSince = 0;
    let initialPlayTried = false;

    const applyRates = () => {
      for (const t of tracks) {
        t.video.playbackRate = Math.min(1.5, speedRef.current * t.slow);
      }
    };

    const seekAllTo = (pick: (t: TrackState) => number) => {
      for (const t of tracks) {
        const target = pick(t);
        const max = Number.isFinite(t.video.duration) ? Math.max(0, t.video.duration - 0.01) : target;
        t.video.currentTime = Math.min(Math.max(0, target), max);
      }
    };

    const playTrack = (t: TrackState) => {
      t.video.playbackRate = Math.min(1.5, speedRef.current * t.slow);
      const p = t.video.play();
      if (p) {
        p.catch(() => {
          if (ended) return;
          // Autoplay blocked (e.g. iOS Low Power Mode): stay crisp on contact frame.
          playingRef.current = false;
          setPlaying(false);
          phase = 'frozen';
          seekAllTo((tr) => tr.shot.time);
          setContactBadge(true);
        });
      }
    };

    const restartLoop = () => {
      if (ended) return;
      phase = 'toContact';
      contactWaitSince = 0;
      holdUntil = 0;
      endWaitSince = 0;
      setContactBadge(false);
      for (const t of tracks) {
        t.atContact = false;
        t.atEnd = false;
        t.video.pause();
        const max = Number.isFinite(t.video.duration) ? Math.max(0, t.video.duration - 0.01) : t.from;
        t.video.currentTime = Math.min(Math.max(0, t.from), max);
        playTrack(t);
      }
    };

    const freezeAtContact = () => {
      if (ended) return;
      phase = 'frozen';
      holdUntil = 0;
      contactWaitSince = 0;
      endWaitSince = 0;
      for (const t of tracks) {
        t.video.pause();
      }
      seekAllTo((tr) => tr.shot.time);
      setContactBadge(true);
    };

    const resumePlayback = () => {
      if (ended) return;
      if (phase === 'loading') {
        if (tracks.every((t) => t.ready)) restartLoop();
        return;
      }
      if (phase === 'frozen') {
        restartLoop();
        return;
      }
      if (phase === 'paused') {
        phase = tracks.some((t) => t.atContact) ? 'toEnd' : 'toContact';
        setContactBadge(false);
        for (const t of tracks) playTrack(t);
      }
    };

    restartRef.current = () => {
      applyRates();
      if (playingRef.current && !frozenRef.current) restartLoop();
    };
    freezeRef.current = freezeAtContact;
    resumeRef.current = resumePlayback;

    const cleanups: (() => void)[] = [];
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      const onLoaded = () => {
        if (ended) return;
        t.ready = true;
        const max = Number.isFinite(t.video.duration) ? Math.max(0, t.video.duration - 0.01) : t.shot.time;
        t.video.currentTime = Math.min(Math.max(0, t.shot.time), max);
        setContactBadge(true);
      };
      const onSeeked = () => {
        if (ended) return;
        t.canvas = i === 0 ? mineCanvas.current : proCanvas.current;
        drawFrame(t);
        if (!initialPlayTried && tracks.every((tr) => tr.ready)) {
          initialPlayTried = true;
          if (playingRef.current && !frozenRef.current) {
            restartLoop();
          } else {
            phase = 'frozen';
          }
        }
      };
      t.video.addEventListener('loadeddata', onLoaded, { once: true });
      t.video.addEventListener('seeked', onSeeked);
      cleanups.push(() => {
        t.video.removeEventListener('loadeddata', onLoaded);
        t.video.removeEventListener('seeked', onSeeked);
      });
    }

    const tick = (now: number) => {
      if (ended) return;
      tracks[0].canvas = mineCanvas.current;
      if (tracks[1]) tracks[1].canvas = proCanvas.current;

      for (const t of tracks) {
        if (t.video.readyState >= 2) drawFrame(t);
      }

      if (playingRef.current && !frozenRef.current) {
        if (phase === 'toContact') {
          let arrivedCount = 0;
          for (const t of tracks) {
            if (!t.atContact && !t.video.seeking && t.video.readyState >= 2 && (t.video.currentTime >= t.shot.time || t.video.ended)) {
              t.atContact = true;
              t.video.pause();
              if (t.video.currentTime > t.shot.time + 0.05) {
                t.video.currentTime = t.shot.time;
              }
            }
            if (t.atContact) arrivedCount++;
          }
          if (arrivedCount > 0 && !contactWaitSince) contactWaitSince = now;
          const allArrived = arrivedCount === tracks.length;
          const timedOut = contactWaitSince > 0 && now - contactWaitSince > 1600;
          if (allArrived || timedOut) {
            for (const t of tracks) {
              if (!t.atContact) {
                t.atContact = true;
                t.video.pause();
                t.video.currentTime = t.shot.time;
              }
            }
            phase = 'holding';
            holdUntil = now + 1000;
            contactWaitSince = 0;
            setContactBadge(true);
          }
        } else if (phase === 'holding') {
          if (now >= holdUntil) {
            phase = 'toEnd';
            endWaitSince = 0;
            setContactBadge(false);
            for (const t of tracks) {
              t.atEnd = false;
              playTrack(t);
            }
          }
        } else if (phase === 'toEnd') {
          let endedCount = 0;
          for (const t of tracks) {
            if (!t.atEnd && !t.video.seeking && (t.video.currentTime >= t.to || t.video.ended)) {
              t.atEnd = true;
              t.video.pause();
            }
            if (t.atEnd) endedCount++;
          }
          if (endedCount > 0 && !endWaitSince) endWaitSince = now;
          if (endedCount === tracks.length || (endWaitSince > 0 && now - endWaitSince > 1600)) {
            restartLoop();
          }
        }
      } else if (phase !== 'loading' && phase !== 'frozen' && phase !== 'paused') {
        for (const t of tracks) t.video.pause();
        phase = frozenRef.current ? 'frozen' : 'paused';
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      ended = true;
      cancelAnimationFrame(raf);
      for (const fn of cleanups) fn();
      for (const t of tracks) {
        t.video.pause();
        t.video.removeAttribute('src');
        t.video.load();
      }
    };
  }, [mine.url, mine.shot, pro?.url, pro?.shot, setContactBadge]);

  const togglePlay = () => {
    if (frozen || !playing) {
      setFrozen(false);
      frozenRef.current = false;
      setPlaying(true);
      playingRef.current = true;
      resumeRef.current();
    } else {
      setPlaying(false);
      playingRef.current = false;
    }
  };

  const toggleFreeze = () => {
    if (frozen) {
      setFrozen(false);
      frozenRef.current = false;
      setPlaying(true);
      playingRef.current = true;
      resumeRef.current();
    } else {
      setFrozen(true);
      frozenRef.current = true;
      setPlaying(false);
      playingRef.current = false;
      freezeRef.current();
    }
  };

  const toggleSpeed = () => {
    const next: 0.3 | 0.6 = speed === 0.3 ? 0.6 : 0.3;
    speedRef.current = next;
    setSpeed(next);
    if (!frozen && playing) {
      restartRef.current();
    }
  };

  const proLabel = pro?.label ?? 'Pro';
  const isPaused = !playing || frozen;

  return (
    <div className="space-y-2.5">
      <div className={pro ? 'grid grid-cols-2 gap-2' : 'max-w-[260px] mx-auto'}>
        <button
          type="button"
          onClick={togglePlay}
          aria-label={isPaused ? 'Play slow motion comparison' : 'Pause comparison'}
          className="relative block w-full rounded-xl overflow-hidden bg-[#0E1420] aspect-[3/4] cursor-pointer focus-visible:outline-2 focus-visible:outline-[#38BDF8] focus-visible:outline-offset-2"
        >
          <canvas ref={mineCanvas} width={480} height={640} className="w-full h-full block" />
          <span className="absolute top-2 left-2 inline-flex items-center gap-1.5 rounded-full bg-[#0B0F17]/80 px-2.5 py-0.5 text-xs font-semibold text-[#F3F5F8] backdrop-blur-sm">
            <span className="w-2 h-2 rounded-full bg-[#C6F135]" aria-hidden="true" />
            {mine.label ?? 'You'}
          </span>
          {atContact && (
            <span className="absolute bottom-2 left-2 rounded-full bg-[#FBBF24]/90 px-2 py-0.5 text-[11px] font-bold text-[#0B0F17]">
              Contact
            </span>
          )}
          {isPaused && (
            <span className="absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-[#0B0F17]/80 text-[#F3F5F8] backdrop-blur-sm">
              <Play className="w-4 h-4 fill-current ml-0.5" aria-hidden="true" />
            </span>
          )}
        </button>

        {pro && (
          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPaused ? 'Play slow motion comparison' : 'Pause comparison'}
            className="relative block w-full rounded-xl overflow-hidden bg-[#0E1420] aspect-[3/4] cursor-pointer focus-visible:outline-2 focus-visible:outline-[#38BDF8] focus-visible:outline-offset-2"
          >
            <canvas ref={proCanvas} width={480} height={640} className="w-full h-full block" />
            <span className="absolute top-2 left-2 max-w-[calc(100%-1rem)] inline-flex items-center gap-1.5 rounded-full bg-[#0B0F17]/80 px-2.5 py-0.5 text-xs font-semibold text-[#F3F5F8] backdrop-blur-sm">
              <span className="w-2 h-2 shrink-0 rounded-full bg-[#38BDF8]" aria-hidden="true" />
              <span className="truncate">{proLabel}</span>
            </span>
            {atContact && (
              <span className="absolute bottom-2 left-2 rounded-full bg-[#FBBF24]/90 px-2 py-0.5 text-[11px] font-bold text-[#0B0F17]">
                Contact
              </span>
            )}
            {isPaused && (
              <span className="absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-[#0B0F17]/80 text-[#F3F5F8] backdrop-blur-sm">
                <Play className="w-4 h-4 fill-current ml-0.5" aria-hidden="true" />
              </span>
            )}
          </button>
        )}
      </div>

      <div className="flex items-center justify-center gap-2">
        <button type="button" className="tool px-3" onClick={togglePlay}>
          {isPaused ? <Play className="w-4 h-4" aria-hidden="true" /> : <Pause className="w-4 h-4" aria-hidden="true" />}
          {isPaused ? 'Play' : 'Pause'}
        </button>
        <button type="button" className="tool px-3" aria-pressed={frozen} onClick={toggleFreeze}>
          <Crosshair className="w-4 h-4" aria-hidden="true" />
          Freeze at hit
        </button>
        <button type="button" className="tool px-3 tabular-nums" aria-label={`Playback speed ${speed}x, tap to switch`} onClick={toggleSpeed}>
          {speed}×
        </button>
      </div>
    </div>
  );
}
