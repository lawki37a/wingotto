import { useRef } from 'react';
import { ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import type { Handedness } from '../types/padel';
import { cueFor, describe, examplesFor, groupInfo, groupOf, GROUPS, judge, UNSEEN, type Advice, type Group } from './advice';
import { ShotLoop } from './ShotLoop';
import type { Shot } from './shots';

export interface MyShot {
  key: string;
  clipId: string;
  clipName: string;
  url: string;
  shot: Shot;
}

export interface ProShot {
  url: string;
  shot: Shot;
}

/** The two names a high shot can have when the picture does not tell. */
const HIGH: Group[] = ['bandeja', 'vibora', 'smash'];

/** All my shots of all videos in one place: pick a kind, step through them, read what to change. */
export function ShotBrowser({
  shots,
  pros,
  results,
  hand,
  group,
  selected,
  onGroup,
  onSelect,
  onRename,
  onRemove,
}: {
  shots: MyShot[];
  pros: ProShot[];
  results: Advice[];
  hand: Handedness;
  group: Group | 'all';
  selected: string;
  onGroup: (g: Group | 'all') => void;
  onSelect: (key: string) => void;
  onRename: (s: MyShot, g: Group) => void;
  onRemove: (s: MyShot) => void;
}) {
  const swipe = useRef<number | null>(null);
  const list = group === 'all' ? shots : shots.filter((s) => groupOf(s.shot) === group);
  const index = Math.max(0, list.findIndex((s) => s.key === selected));
  const now = list[index];
  if (!now) return null;

  const own = groupOf(now.shot);
  const examples = pros.filter((p) => examplesFor(own, [p.shot]).length);
  const sameGroup = examples.filter((p) => groupOf(p.shot) === own);
  const fair = sameGroup.length ? sameGroup : examples;
  const verdict = judge(own, [now.shot], fair.map((p) => p.shot));
  const info = groupInfo(own);
  const step = (by: number) => {
    onSelect(list[(index + by + list.length) % list.length].key);
  };
  const time = `${Math.floor(now.shot.time / 60)}:${String(Math.floor(now.shot.time % 60)).padStart(2, '0')}`;
  const chips: (Group | 'all')[] = ['all', ...results.map((r) => r.group)];

  return (
    <section aria-label="My shots" className="space-y-4">
      <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4" role="group" aria-label="Kind of shot">
        {chips.map((g) => (
          <button key={g} type="button" className="tool shrink-0 whitespace-nowrap" aria-pressed={g === group} onClick={() => onGroup(g)}>
            {g === 'all' ? 'All' : groupInfo(g).plural}{' '}
            <span className="tabular-nums">{g === 'all' ? shots.length : results.find((r) => r.group === g)!.shots}</span>
          </button>
        ))}
      </div>

      <div className="flex items-center gap-3">
        <button type="button" className="tool min-w-[48px] justify-center" aria-label="Previous shot" disabled={list.length < 2} onClick={() => step(-1)}>
          <ChevronLeft className="w-6 h-6" aria-hidden="true" />
        </button>
        <div className="flex-1 min-w-0 text-center" aria-live="polite">
          <h2 className="text-xl font-bold leading-tight">{own === 'overhead' ? 'Overhead' : info.label}</h2>
          <p className="text-sm text-[#94A3B8] truncate">
            Shot {index + 1} of {list.length}
            <br />
            {time} in {now.clipName}
          </p>
        </div>
        <button type="button" className="tool min-w-[48px] justify-center" aria-label="Next shot" disabled={list.length < 2} onClick={() => step(1)}>
          <ChevronRight className="w-6 h-6" aria-hidden="true" />
        </button>
      </div>

      <div
        className="flex gap-3 touch-pan-y"
        onTouchStart={(e) => (swipe.current = e.touches[0].clientX)}
        onTouchEnd={(e) => {
          const moved = swipe.current === null ? 0 : e.changedTouches[0].clientX - swipe.current;
          swipe.current = null;
          if (Math.abs(moved) > 50 && list.length > 1) step(moved < 0 ? 1 : -1);
        }}
      >
        <ShotLoop url={now.url} shot={now.shot} label="You" />
        {fair[0] && <ShotLoop url={fair[0].url} shot={fair[0].shot} label="Pro" />}
      </div>

      {own === 'overhead' && (
        <div className="space-y-2">
          <p className="font-semibold">Which one was it? The video does not show the spin.</p>
          <div className="flex flex-wrap gap-2">
            {HIGH.map((g) => (
              <button key={g} type="button" className="tool" onClick={() => onRename(now, g)}>
                {groupInfo(g).label}
              </button>
            ))}
          </div>
        </div>
      )}

      {verdict.fix.length > 0 ? (
        <div className="space-y-3">
          <h3 className="font-semibold">Work on this</h3>
          <ol className="space-y-3">
            {verdict.fix.slice(0, 3).map((f) => (
              <li key={f.rule.measure} className="border-l-4 border-[#FBBF24] pl-3">
                <p className="text-lg font-bold leading-snug">{cueFor(f.rule, own, hand)}</p>
                <p className="text-sm text-[#CBD5E1]">
                  You: {describe(f.rule.measure, f.mine)}. {f.pro ? 'Pro' : 'Goal'}: {describe(f.rule.measure, f.target)}.
                </p>
              </li>
            ))}
          </ol>
          <p>
            <strong>Practise:</strong> {verdict.fix[0].rule.drill}
          </p>
        </div>
      ) : (
        <p className="font-semibold">
          {verdict.unseen.length ? 'I could not see enough to judge this shot.' : 'No clear mistake in what I can measure.'}
        </p>
      )}
      {verdict.good.length > 0 && (
        <p className="text-[#CBD5E1]">
          <strong>Good:</strong> {verdict.good.slice(0, 2).map((f) => f.rule.good).join('. ')}.
        </p>
      )}
      <p className="text-sm text-[#94A3B8]">
        {verdict.unseen.length > 0 && `Not clear in this shot: ${verdict.unseen.map((r) => UNSEEN[r.measure]).join(', ')}. `}
        {!now.shot.ball && !now.shot.added && 'I did not see the ball here, so this may not be a real shot. '}
        I can’t see your grip, your wrist, the racket face or where the ball lands.
        {!fair.length && ' Add a pro clip of the same shot to compare.'}
      </p>

      <div className="flex gap-2">
        <GroupSelect value={own} onChange={(g) => onRename(now, g)} />
        <button type="button" className="tool" onClick={() => onRemove(now)}>
          <Trash2 className="w-4 h-4" aria-hidden="true" /> Not a shot
        </button>
      </div>
    </section>
  );
}

export function GroupSelect({ value, onChange }: { value: Group; onChange: (g: Group) => void }) {
  return (
    <select aria-label="Kind of shot" className="tool flex-1 min-w-0" value={value} onChange={(e) => onChange(e.target.value as Group)}>
      {GROUPS.map((g) => (
        <option key={g.id} value={g.id}>
          {g.label}
        </option>
      ))}
    </select>
  );
}
