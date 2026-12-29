import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Group } from './advice';
import { GroupSelect } from './ShotBrowser';

export interface AddShotClip {
  id: string;
  name: string;
  url: string;
}

/** Point at a shot Wingotto missed: find the moment of the hit and say what it was. */
export function AddShot({
  clips,
  onAdd,
  defaultGroup = 'fhVolley',
  successText = 'Added. You see it above.',
}: {
  clips: AddShotClip[];
  onAdd: (clip: AddShotClip, time: number, group: Group) => boolean;
  defaultGroup?: Group;
  successText?: string;
}) {
  const [id, setId] = useState('');
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);
  const [group, setGroup] = useState<Group>(defaultGroup);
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
      <p className="text-sm text-[#CBD5E1]">Slide to the moment of ball contact.</p>
      <video
        key={clip.id}
        ref={video}
        src={clip.url}
        muted
        playsInline
        preload="auto"
        className="w-full max-h-[55dvh] rounded-xl bg-[#0E1420]"
        onLoadedMetadata={(e) => setLength(e.currentTarget.duration)}
      />
      <div className="flex items-center gap-2">
        <button type="button" className="tool min-w-[44px] justify-center" aria-label="A bit earlier" onClick={() => go(time - 1 / 15)}>
          <ChevronLeft className="w-5 h-5" aria-hidden="true" />
        </button>
        <input
          type="range"
          aria-label="Moment of the hit"
          className="flex-1 min-w-0 h-11 accent-[#C6F135]"
          min={0}
          max={length || 1}
          step={0.01}
          value={time}
          onChange={(e) => go(Number(e.target.value))}
        />
        <button type="button" className="tool min-w-[44px] justify-center" aria-label="A bit later" onClick={() => go(time + 1 / 15)}>
          <ChevronRight className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>
      <div className="flex gap-2">
        <GroupSelect value={group} onChange={setGroup} />
        <button
          type="button"
          className="tool primary shrink-0 px-4"
          onClick={() =>
            setNote(onAdd(clip, time, group) ? successText : 'Could not see the player clearly here. Try a bit earlier or later.')
          }
        >
          Add this shot
        </button>
      </div>
      {note && (
        <p role="status" className="text-sm text-[#CBD5E1]">
          {note}
        </p>
      )}
    </div>
  );
}
