import React from 'react';
import { Activity, Info, Loader2 } from 'lucide-react';
import type { MovementCue, MovementSummary } from '../utils/movement';

interface MovementPanelProps {
  hasAnyVideo: boolean;
  isAnalyzing: boolean;
  my: MovementSummary | null;
  pro: MovementSummary | null;
  cues: MovementCue[];
  onAnalyze: () => void;
}

function fmt(v: number | null | undefined, suffix = '', digits = 0): string {
  if (v === null || v === undefined) return '--';
  return `${v.toFixed(digits)}${suffix}`;
}

const ROWS: {
  label: string;
  help: string;
  value: (s: MovementSummary) => string;
}[] = [
  { label: 'Kniewinkel', help: 'Durchschnitt', value: (s) => fmt(s.avgKneeBend, '°') },
  { label: 'Tiefste Beugung', help: 'Kleinster Winkel', value: (s) => fmt(s.lowestKneeBend, '°') },
  { label: 'Standbreite', help: 'In Schulterbreiten', value: (s) => fmt(s.avgStanceWidth, '×', 2) },
  { label: 'Hüftbewegung', help: 'Rumpflängen pro Sekunde', value: (s) => fmt(s.footworkActivity, '', 2) },
  {
    label: 'Split steps',
    help: 'Kleine Sprünge, geschätzt',
    value: (s) => (s.usableSamples >= 5 ? `${s.splitStepTimes.length}` : '--'),
  },
  { label: 'Dauer', help: 'Auswertbares Zeitfenster', value: (s) => fmt(s.durationSec, ' s', 1) },
];

export const MovementPanel: React.FC<MovementPanelProps> = ({
  hasAnyVideo,
  isAnalyzing,
  my,
  pro,
  cues,
  onAnalyze,
}) => {
  return (
    <section
      aria-label="Movement analysis"
      data-testid="movement-panel"
      className="bg-[#121824] border border-[#1F2937] rounded-xl overflow-hidden"
    >
      <div className="px-2 py-3 border-b border-[#1F2937] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold tracking-wide text-[#F3F5F8]">Bewegung</h2>
          <p className="text-xs text-[#94A3B8]">
            Für deinen Clip gilt die A–B-Schleife. Sonst wird ein kurzer Clip ganz oder eine Szene rund um das aktuelle Bild analysiert.
          </p>
        </div>
        <button
          type="button"
          disabled={!hasAnyVideo || isAnalyzing}
          onClick={onAnalyze}
          className="min-h-[40px] px-2.5 rounded-lg bg-[#19283B] hover:bg-[#223650] border border-[#38BDF8]/50 text-xs font-semibold text-[#E0F2FE] flex items-center gap-1.5 disabled:opacity-40 cursor-pointer whitespace-nowrap"
        >
          {isAnalyzing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#38BDF8]" aria-hidden="true" />
          ) : (
            <Activity className="w-3.5 h-3.5 text-[#38BDF8]" aria-hidden="true" />
          )}
          <span>{isAnalyzing ? 'Prüfe …' : 'Bewegung prüfen'}</span>
        </button>
      </div>

      {(my || pro) && (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <table className="w-full text-sm" data-testid="movement-table">
            <thead>
              <tr className="text-[11px] text-[#94A3B8] text-left">
                <th className="px-2 py-2 font-medium">Wert</th>
                <th className="px-2 py-2 font-medium text-right text-[#C6F135]">Ich</th>
                <th className="px-2 py-2 font-medium text-right text-[#38BDF8]">Vergl.</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1F2937]">
              {ROWS.map((row) => (
                <tr key={row.label}>
                  <td className="px-2 py-2">
                    <div className="text-[#E2E8F0] font-medium">{row.label}</div>
                    <div className="text-[11px] text-[#64748B]">{row.help}</div>
                  </td>
                  <td className="px-2 py-2 text-right font-mono tabular-nums text-[#F3F5F8]">
                    {my ? row.value(my) : '--'}
                  </td>
                  <td className="px-2 py-2 text-right font-mono tabular-nums text-[#F3F5F8]">
                    {pro ? row.value(pro) : '--'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="border-t lg:border-t-0 lg:border-l border-[#1F2937] px-2 py-3 space-y-2.5">
            {cues.length === 0 ? (
              <p className="text-xs text-[#94A3B8]">
                Zeige den ganzen Körper für einen Vergleich.
              </p>
            ) : (
              cues.map((cue) => (
                <div key={cue.id} className="flex items-start gap-2">
                  <Info className="w-4 h-4 shrink-0 mt-0.5 text-slate-400" aria-hidden="true"/>
                  <p
                    data-testid={`movement-cue-${cue.id}`}
                    className={`text-xs sm:text-sm font-semibold leading-snug ${cue.tone === 'good' ? 'text-[#4ADE80]' : 'text-slate-300'}`}
                  >
                    {cue.headline}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </section>
  );
};
