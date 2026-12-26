import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Group } from './advice';
import type { Clip } from './analyse';
import { GroupSelect } from './ShotBrowser';

/** Point at a shot Wingotto missed: find the moment of the hit and say what it was. */
export function AddShot({ clips, onAdd }: { clips: Clip[]; onAdd: (clip: Clip, time: number, group: Group) => boolean }) {
  const [id, setId] = useState('');
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);
  const [group, setGroup] = useState<Group>('fhVolley');
  const [note, setNote] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const clip = clips.find((c) => c.id === id) ?? clips[0];
  if (!clip) return null;
  const go = (to: number) => {
    const t = Math.min(Math.max(0, to), length);
    setTime(t);
    setNote('');
    if (video.current) video.current.currentTime = t;
  };
  return (
    <div className="space-y-3 pt-2">
      {clips.length > 1 && (
        <select
          aria-label="Video"
          className="tool w-full min-w-0"
          value={clip.id}
          onChange={(e) => {
            setId(e.target.value);
            setTime(0);
            setNote('');
          }}
        >
          {clips.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      )}
      <p className="text-sm text-[#CBD5E1]">Slide to the moment you hit the ball.</p>
      <video
        key={clip.id}
        ref={video}
        src={clip.url}
        muted
        playsInline
        preload="auto"
        className="w-full max-h-[60dvh] rounded-xl bg-[#0E1420]"
        onLoadedMetadata={(e) => setLength(e.currentTarget.duration)}
      />
      <div className="flex items-center gap-2">
        <button type="button" className="tool min-w-[48px] justify-center" aria-label="A bit earlier" onClick={() => go(time - 1 / 15)}>
          <ChevronLeft className="w-6 h-6" aria-hidden="true" />
        </button>
        <input
          type="range"
          aria-label="Moment of the hit"
          className="flex-1 min-w-0 h-11 accent-[#C6F135]"
          min={0}
          max={length}
          step={0.01}
          value={time}
          onChange={(e) => go(Number(e.target.value))}
        />
        <button type="button" className="tool min-w-[48px] justify-center" aria-label="A bit later" onClick={() => go(time + 1 / 15)}>
          <ChevronRight className="w-6 h-6" aria-hidden="true" />
        </button>
      </div>
      <div className="flex gap-2">
        <GroupSelect value={group} onChange={setGroup} />
        <button
          type="button"
          className="tool"
          onClick={() =>
            setNote(onAdd(clip, time, group) ? 'Added. You see it above.' : 'I could not see you well at this moment. Try a bit earlier or later.')
          }
        >
          Add this shot
        </button>
      </div>
      <p role="status" className="text-sm text-[#CBD5E1]">
        {note}
      </p>
    </div>
  );
}
