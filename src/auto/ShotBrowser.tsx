import { useRef } from 'react';
import { ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import type { Handedness } from '../types/padel';
import { cueFor, describe, examplesFor, groupInfo, groupOf, GROUPS, judge, UNSEEN, type Advice, type Group } from './advice';
import { ShotCompare } from './ShotLoop';
import type { Shot } from './shots';

export interface MyShot {
  key: string;
  clipId: string;
  clipName: string;
  url: string;
  shot: Shot;
}

export interface ProShot {
  clipId: string;
  clipName: string;
  hand: Handedness;
  url: string;
  shot: Shot;
}

/** The three names a high shot can have when the picture does not tell. */
const HIGH: Group[] = ['bandeja', 'vibora', 'smash'];

/** All my shots of all videos in one place: pick a kind, step through them, read what to improve. */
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
  onMatchProShot,
  onToggleProHand,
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
  onMatchProShot?: (clipId: string, shotTime: number, group: Group) => void;
  onToggleProHand?: (clipId: string) => void;
}) {
  const swipe = useRef<number | null>(null);
  const list = group === 'all' ? shots : shots.filter((s) => groupOf(s.shot) === group);
  const index = Math.max(0, list.findIndex((s) => s.key === selected));
  const now = list[index];
  if (!now) return null;

  const own = groupOf(now.shot);
  const info = groupInfo(own);
  const examples = pros.filter((p) => examplesFor(own, [p.shot]).length);
  const sameGroup = examples.filter((p) => groupOf(p.shot) === own);
  const fair = sameGroup.length ? sameGroup : examples;

  // Fallback when user has uploaded a pro clip that was classified differently
  const oppositeSide =
    !fair.length && info.side ? pros.find((p) => p.shot.kind === info.kind && p.shot.side !== info.side) : undefined;
  const fallback = !fair.length && pros.length ? (oppositeSide ?? pros[pros.length - 1]) : undefined;
  const displayedPro = fair[0] ?? fallback;

  // Never judge against a mismatched fallback pro shot
  const verdict = judge(own, [now.shot], fair.map((p) => p.shot));
  const usesPro = verdict.fix.slice(0, 3).some((f) => f.pro);
  const step = (by: number) => {
    onSelect(list[(index + by + list.length) % list.length].key);
  };
  const time = `${Math.floor(now.shot.time / 60)}:${String(Math.floor(now.shot.time % 60)).padStart(2, '0')}`;
  const chips: (Group | 'all')[] = ['all', ...results.map((r) => r.group)];

  return (
    <section aria-label="My shots" className="space-y-3.5">
      {results.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4" role="group" aria-label="Kind of shot">
          {chips.map((g) => (
            <button
              key={g}
              type="button"
              className="tool shrink-0 whitespace-nowrap"
              aria-pressed={g === group}
              onClick={() => onGroup(g)}
            >
              {g === 'all' ? 'All' : groupInfo(g).plural}{' '}
              <span className="tabular-nums">{g === 'all' ? shots.length : results.find((r) => r.group === g)!.shots}</span>
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center gap-2">
        <button
          type="button"
          className="tool min-w-[44px] justify-center"
          aria-label="Previous shot"
          disabled={list.length < 2}
          onClick={() => step(-1)}
        >
          <ChevronLeft className="w-5 h-5" aria-hidden="true" />
        </button>
        <div className="flex-1 min-w-0 text-center" aria-live="polite">
          <h2 className="text-lg font-bold leading-tight truncate">
            {own === 'overhead' ? 'Overhead' : info.label}
            {list.length > 1 && (
              <span className="font-normal text-[#94A3B8] text-sm"> · Shot {index + 1} of {list.length}</span>
            )}
          </h2>
          <p className="text-xs text-[#94A3B8] truncate">
            {time} · {now.clipName}
          </p>
        </div>
        <button
          type="button"
          className="tool min-w-[44px] justify-center"
          aria-label="Next shot"
          disabled={list.length < 2}
          onClick={() => step(1)}
        >
          <ChevronRight className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      <div
        className="touch-pan-y"
        onTouchStart={(e) => (swipe.current = e.touches[0].clientX)}
        onTouchEnd={(e) => {
          const moved = swipe.current === null ? 0 : e.changedTouches[0].clientX - swipe.current;
          swipe.current = null;
          if (Math.abs(moved) > 50 && list.length > 1) step(moved < 0 ? 1 : -1);
        }}
      >
        <ShotCompare
          mine={{ url: now.url, shot: now.shot, label: 'You' }}
          pro={
            displayedPro
              ? {
                  url: displayedPro.url,
                  shot: displayedPro.shot,
                  label: fair[0] ? 'Pro' : 'Pro (different shot)',
                }
              : undefined
          }
        />
      </div>

      {own === 'overhead' && (
        <div className="rounded-xl border border-[#233046] bg-[#121824] p-3 space-y-2">
          <p className="text-sm font-semibold">Which overhead was it? Spin isn’t visible.</p>
          <div className="flex flex-wrap gap-2">
            {HIGH.map((g) => (
              <button key={g} type="button" className="tool" onClick={() => onRename(now, g)}>
                {groupInfo(g).label}
              </button>
            ))}
          </div>
        </div>
      )}

      {fallback && (
        <div className="rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/10 p-3 space-y-2.5">
          <p className="text-sm text-[#E2E8F0]">
            Pro clip was read as <strong>{groupInfo(groupOf(fallback.shot)).label}</strong>. Same shot?
          </p>
          <div className="flex flex-wrap gap-2">
            {onMatchProShot && (
              <button
                type="button"
                className="tool border-[#38BDF8]/50 text-[#BAE6FD]"
                onClick={() => onMatchProShot(fallback.clipId, fallback.shot.time, own)}
              >
                Compare as {info.label.toLowerCase()}
              </button>
            )}
            {oppositeSide && onToggleProHand && (
              <button
                type="button"
                className="tool"
                onClick={() => onToggleProHand(fallback.clipId)}
              >
                Pro is {fallback.hand === 'right' ? 'left-handed' : 'right-handed'}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="review-card space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-bold">What to improve</h3>
          <span
            className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              usesPro
                ? 'bg-[#38BDF8]/15 text-[#7DD3FC] border border-[#38BDF8]/30'
                : 'bg-[#1F2937] text-[#CBD5E1] border border-[#334155]'
            }`}
          >
            {usesPro ? 'vs Pro clip' : 'Coach targets'}
          </span>
        </div>

        {verdict.fix.length > 0 ? (
          <>
            <ol className="space-y-3">
              {verdict.fix.slice(0, 3).map((f, i) => (
                <li key={f.rule.measure} className="border-l-4 border-[#FBBF24] pl-3 space-y-0.5">
                  <p className="text-[15px] font-bold leading-snug text-[#F8FAFC]">
                    <span className="text-[#FBBF24] mr-1.5 tabular-nums">{i + 1}.</span>
                    {cueFor(f.rule, own, hand)}
                  </p>
                  <p className="text-xs text-[#CBD5E1]">
                    You: {describe(f.rule.measure, f.mine)} · {f.pro ? 'Pro' : 'Target'}: {describe(f.rule.measure, f.target)}
                  </p>
                </li>
              ))}
            </ol>

            <div className="rounded-lg bg-[#0E1420] border border-[#1F2937] px-3 py-2.5 text-sm text-[#E2E8F0]">
              <span className="font-semibold text-[#C6F135]">Drill: </span>
              {verdict.fix[0].rule.drill}
            </div>
          </>
        ) : (
          <p className="text-sm font-semibold text-[#E2E8F0]">
            {verdict.unseen.length ? 'Not enough visible body points to judge this shot yet.' : 'No clear mistake in what I can measure.'}
          </p>
        )}

        {verdict.good.length > 0 && (
          <p className="text-sm text-[#CBD5E1] border-l-2 border-[#4ADE80] pl-2.5">
            <span className="font-semibold text-[#86EFAC]">Good: </span>
            {verdict.good.slice(0, 2).map((f) => f.rule.good).join('. ')}.
          </p>
        )}

        <div className="flex items-center gap-2 pt-2 border-t border-[#1F2937]">
          <span className="text-xs text-[#94A3B8] shrink-0">Wrong shot?</span>
          <GroupSelect value={own} onChange={(g) => onRename(now, g)} />
          <button
            type="button"
            className="tool shrink-0 px-2.5 text-[#CBD5E1]"
            aria-label="Not a shot, remove it"
            onClick={() => onRemove(now)}
          >
            <Trash2 className="w-4 h-4" aria-hidden="true" />
            Remove
          </button>
        </div>

        <details className="text-xs text-[#94A3B8]">
          <summary className="min-h-[36px] flex items-center cursor-pointer font-medium text-[#94A3B8]">
            Notes &amp; limits
          </summary>
          <p className="pb-1 leading-relaxed">
            {verdict.unseen.length > 0 && `Not clear in this shot: ${verdict.unseen.map((r) => UNSEEN[r.measure]).join(', ')}. `}
            {!now.shot.ball && !now.shot.added && 'Ball was not clearly seen here, so double-check this is a real hit. '}
            Grip, wrist snap, racket face angle, and landing spot cannot be seen from phone video.
            {!fair.length && !fallback && ' Upload any pro clip of this shot to compare side-by-side.'}
          </p>
        </details>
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
