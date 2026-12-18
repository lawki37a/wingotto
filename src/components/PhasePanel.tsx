import React from 'react';
import { AlertTriangle, CheckCircle2, Minus, Play, X } from 'lucide-react';
import type { CueTone, PlayerSlot } from '../types/padel';
import { comparePhase, PHASES, type PhaseId, type PhaseMarks } from '../utils/strokePhases';
import { formatTimestamp } from '../utils/timeSync';

interface PhasePanelProps {
  myMarks: PhaseMarks;
  proMarks: PhaseMarks;
  hasMy: boolean;
  hasPro: boolean;
  onMark: (slot: PlayerSlot, phase: PhaseId) => void;
  onClear: (slot: PlayerSlot, phase: PhaseId) => void;
  onJump: (phase: PhaseId) => void;
}

const toneClass: Record<CueTone, string> = {
  good: 'text-[#4ADE80]',
  adjust: 'text-[#FBBF24]',
  neutral: 'text-[#94A3B8]',
};

function ToneIcon({ tone }: { tone: CueTone }) {
  const cls = `w-4 h-4 shrink-0 mt-0.5 ${toneClass[tone]}`;
  if (tone === 'good') return <CheckCircle2 className={cls} aria-hidden="true" />;
  if (tone === 'adjust') return <AlertTriangle className={cls} aria-hidden="true" />;
  return <Minus className={cls} aria-hidden="true" />;
}

function MarkCell({
  slot,
  phase,
  label,
  time,
  enabled,
  accent,
  onMark,
  onClear,
}: {
  slot: PlayerSlot;
  phase: PhaseId;
  label: string;
  time: number | null;
  enabled: boolean;
  accent: string;
  onMark: PhasePanelProps['onMark'];
  onClear: PhasePanelProps['onClear'];
}) {
  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        disabled={!enabled}
        onClick={() => onMark(slot, phase)}
        data-testid={`mark-${slot}-${phase}`}
        aria-label={`Mark ${phase} on ${label} video at the current frame`}
        title="Use the current frame"
        className="min-h-[36px] px-2.5 rounded-md bg-[#0B0F17] border border-[#2A364B] hover:border-[#475569] text-xs font-mono tabular-nums text-[#E2E8F0] disabled:opacity-40 cursor-pointer whitespace-nowrap"
        style={time !== null ? { borderColor: accent, color: accent } : undefined}
      >
        {time !== null ? formatTimestamp(time) : `Set ${label}`}
      </button>
      {time !== null && (
        <button
          type="button"
          onClick={() => onClear(slot, phase)}
          aria-label={`Clear ${phase} mark on ${label} video`}
          className="min-h-[28px] min-w-[28px] flex items-center justify-center rounded text-[#64748B] hover:text-[#F3F5F8] cursor-pointer"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export const PhasePanel: React.FC<PhasePanelProps> = ({
  myMarks,
  proMarks,
  hasMy,
  hasPro,
  onMark,
  onClear,
  onJump,
}) => {
  return (
    <section
      aria-label="Stroke phases"
      data-testid="phase-panel"
      className="bg-[#121824] border border-[#1F2937] rounded-xl overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-[#1F2937] flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-lg font-bold tracking-wide text-[#F3F5F8]">Stroke phases</h2>
        <p className="text-xs text-[#94A3B8]">
          Pause each video on the moment, press Set, then compare you and the pro at the same point of the stroke.
        </p>
      </div>
      <div className="divide-y divide-[#1F2937]">
        {PHASES.map((phase) => {
          const verdict = comparePhase(phase.id, myMarks[phase.id], proMarks[phase.id]);
          const both = myMarks[phase.id] !== null && proMarks[phase.id] !== null;
          return (
            <div
              key={phase.id}
              className="px-4 py-2.5 grid grid-cols-1 md:grid-cols-[150px_auto_auto_auto_1fr] items-center gap-x-4 gap-y-2"
            >
              <div>
                <div className="text-sm font-semibold text-[#F3F5F8]">{phase.label}</div>
                <div className="text-[11px] text-[#64748B]">{phase.hint}</div>
              </div>
              <MarkCell
                slot="my"
                phase={phase.id}
                label="You"
                time={myMarks[phase.id]?.timeSec ?? null}
                enabled={hasMy}
                accent="#C6F135"
                onMark={onMark}
                onClear={onClear}
              />
              <MarkCell
                slot="pro"
                phase={phase.id}
                label="Pro"
                time={proMarks[phase.id]?.timeSec ?? null}
                enabled={hasPro}
                accent="#38BDF8"
                onMark={onMark}
                onClear={onClear}
              />
              <button
                type="button"
                disabled={!myMarks[phase.id] && !proMarks[phase.id]}
                onClick={() => onJump(phase.id)}
                aria-label={`Show both videos at ${phase.label}`}
                className="min-h-[36px] px-2.5 rounded-md bg-[#19283B] hover:bg-[#223650] border border-[#38BDF8]/40 text-xs font-semibold text-[#E0F2FE] flex items-center gap-1.5 disabled:opacity-40 cursor-pointer whitespace-nowrap justify-self-start"
              >
                <Play className="w-3 h-3" aria-hidden="true" />
                <span>Show both</span>
              </button>
              <div className="flex items-start gap-2">
                <ToneIcon tone={verdict.tone} />
                <p
                  data-testid={`phase-verdict-${phase.id}`}
                  className={`text-xs sm:text-sm font-semibold leading-snug ${toneClass[verdict.tone]} ${both ? '' : 'font-medium'}`}
                >
                  {verdict.headline}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
