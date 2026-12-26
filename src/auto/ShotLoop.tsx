import { useEffect, useRef } from 'react';
import type { Shot } from './shots';

/** Plays one shot in slow motion, over and over, zoomed in on the player. */
export function ShotLoop({ url, shot, label }: { url: string; shot: Shot; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = url;
    // A clip that is already slow motion covers the same movement at a matching pace.
    const slow = shot.slow ?? 1;
    const from = Math.max(0, shot.time - 0.9 * slow);
    const to = shot.time + 0.6 * slow;
    let frame = 0;
    let hold = 0;
    let held = false;
    let ended = false;
    const start = () => {
      held = false;
      video.currentTime = from;
      video.playbackRate = Math.min(1.5, 0.35 * slow);
      void video.play().catch(() => undefined);
    };
    const draw = (now: number) => {
      const c = canvas.current;
      const ctx = c?.getContext('2d');
      if (c && ctx && video.readyState >= 2) {
        const v = shot.view;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(
          video,
          v.x * video.videoWidth,
          v.y * video.videoHeight,
          v.width * video.videoWidth,
          v.height * video.videoHeight,
          0,
          0,
          c.width,
          c.height
        );
        // Short stop at contact: that is the moment the advice is about.
        if (!held && !video.seeking && video.currentTime >= shot.time) {
          held = true;
          hold = now + 900;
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
    video.addEventListener('loadedmetadata', start, { once: true });
    frame = requestAnimationFrame(draw);
    return () => {
      ended = true;
      cancelAnimationFrame(frame);
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
  }, [url, shot]);

  return (
    <figure className="min-w-0 flex-1 max-w-[320px]">
      <canvas
        ref={canvas}
        width={480}
        height={640}
        role="img"
        aria-label={label + ', slow motion'}
        className="w-full rounded-xl bg-[#0E1420]"
      />
      <figcaption className="pt-1.5 text-sm font-semibold text-[#CBD5E1]">{label}</figcaption>
    </figure>
  );
}
