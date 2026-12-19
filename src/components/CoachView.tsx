import React, { useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Dumbbell,
  Equal,
  FileText,
  History,
  Loader2,
  Sparkles,
  Target,
} from 'lucide-react';
import type { CoachPlan } from '../utils/coach';
import type { ProgressComparison, ProgressEntry } from '../utils/progress';
import { strokeLabel } from '../utils/progress';

export type AnalysisStatus = 'waiting' | 'analyzing' | 'done';

interface CoachViewProps {
  status: AnalysisStatus;
  plan: CoachPlan | null;
  comparison: ProgressComparison | null;
  history: ProgressEntry[];
  currentEntryId: string | null;
  canExport: boolean;
  onCopyJson: () => Promise<boolean>;
  onCopyText: () => Promise<boolean>;
}

const VERDICT: Record<
  ProgressComparison['verdict'],
  { label: string; className: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  fixed: { label: 'behoben', className: 'text-[#4ADE80]', Icon: CheckCircle2 },
  better: { label: 'besser', className: 'text-[#4ADE80]', Icon: ArrowUpRight },
  same: { label: 'noch gleich', className: 'text-[#FBBF24]', Icon: Equal },
  worse: { label: 'diesmal schlechter', className: 'text-[#FB7185]', Icon: ArrowDownRight },
  unknown: { label: 'diesmal nicht messbar', className: 'text-[#94A3B8]', Icon: Equal },
};

function formatDay(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  } catch {
    return iso.slice(0, 10);
  }
}

function CopyButton({
  label,
  Icon,
  onCopy,
  disabled,
  primary,
}: {
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
  onCopy: () => Promise<boolean>;
  disabled: boolean;
  primary?: boolean;
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={async () => {
        const ok = await onCopy();
        setState(ok ? 'copied' : 'failed');
        setTimeout(() => setState('idle'), 2000);
      }}
      className={`min-h-[44px] px-3.5 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-40 cursor-pointer ${
        primary
          ? 'bg-[#C6F135] text-[#0B0F17] hover:bg-[#D4F75C]'
          : 'bg-[#182030] text-[#E2E8F0] border border-[#334155] hover:bg-[#222D42]'
      }`}
    >
      {state === 'copied' ? (
        <Check className="w-4 h-4" aria-hidden="true" />
      ) : (
        <Icon className="w-4 h-4" aria-hidden="true" />
      )}
      <span>{state === 'copied' ? 'Kopiert' : state === 'failed' ? 'Kopieren fehlgeschlagen' : label}</span>
    </button>
  );
}

export const CoachView: React.FC<CoachViewProps> = ({
  status,
  plan,
  comparison,
  history,
  currentEntryId,
  canExport,
  onCopyJson,
  onCopyText,
}) => {
  if (status === 'waiting') {
    return null;
  }

  if (status === 'analyzing' || !plan) {
    return (
      <section
        aria-label="Coach"
        data-testid="coach-view"
        className="bg-[#121824] border border-[#1F2937] rounded-xl px-4 py-5 flex items-center gap-3"
      >
        <Loader2 className="w-5 h-5 animate-spin text-[#C6F135]" aria-hidden="true" />
        <div>
          <p className="text-sm font-semibold text-[#F3F5F8]">Suche den Treffpunkt in beiden Clips…</p>
          <p className="text-xs text-[#94A3B8]">Dauert ein paar Sekunden. Du musst nichts einstellen.</p>
        </div>
      </section>
    );
  }

  const earlier = history.filter((e) => e.id !== currentEntryId).slice(0, 4);

  return (
    <section
      aria-label="Coach"
      data-testid="coach-view"
      className="bg-[#121824] border border-[#1F2937] rounded-xl overflow-hidden"
    >
      <div className="px-4 pt-4 pb-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-lg font-bold tracking-wide uppercase text-[#F3F5F8]">
            Dein Coach · {strokeLabel(plan.stroke)}
          </h2>
        </div>

        {!plan.hasData ? (
          <p className="text-sm text-[#FBBF24] leading-snug">
            Ich sehe dich im Treffpunkt nicht gut genug. Filme von der Seite, mit dem ganzen Körper im Bild,
            oder markiere dich unter „Feinjustieren“ mit der Spieler-Box.
          </p>
        ) : plan.cues.length === 0 ? (
          <div className="flex items-start gap-2.5">
            <Sparkles className="w-5 h-5 shrink-0 text-[#4ADE80] mt-0.5" aria-hidden="true" />
            <p className="text-base font-semibold text-[#4ADE80] leading-snug">
              Sieht gut aus: Im Treffpunkt bist du nah an der Pro-Referenz.
            </p>
          </div>
        ) : (
          <ol className="space-y-2.5" data-testid="coach-cues">
            {plan.cues.map((cue, i) => (
              <li key={cue.faultId} className="flex items-start gap-3">
                <span
                  className={`shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-sm font-bold ${
                    i === 0 ? 'bg-[#C6F135] text-[#0B0F17]' : 'bg-[#1F2A3E] text-[#E2E8F0]'
                  }`}
                  aria-hidden="true"
                >
                  {i + 1}
                </span>
                <div className="min-w-0">
                  <p className={`font-semibold leading-snug ${i === 0 ? 'text-base text-[#F3F5F8]' : 'text-sm text-[#E2E8F0]'}`}>
                    {cue.text}
                  </p>
                  <p className="text-xs text-[#94A3B8] leading-snug mt-0.5">{cue.why}</p>
                </div>
              </li>
            ))}
          </ol>
        )}

        {comparison && (
          <div
            data-testid="coach-progress"
            className="flex items-start gap-2 rounded-lg bg-[#0E1420] border border-[#1F2937] px-3 py-2.5"
          >
            <Target className="w-4 h-4 shrink-0 text-[#38BDF8] mt-0.5" aria-hidden="true" />
            <p className="text-sm text-[#CBD5E1] leading-snug">
              Letztes Mal ({formatDay(comparison.previous.createdAt)}) war dein Hauptfehler:{' '}
              <span className="font-semibold text-[#F3F5F8]">„{comparison.faultText}“</span>. Diesmal:{' '}
              <span className={`font-semibold inline-flex items-center gap-1 ${VERDICT[comparison.verdict].className}`}>
                {VERDICT[comparison.verdict].label}
              </span>
            </p>
          </div>
        )}
      </div>

      <div className="px-4 py-3 bg-[#0E1420] border-t border-[#1F2937] flex items-start gap-3">
        <Dumbbell className="w-5 h-5 shrink-0 text-[#C6F135] mt-0.5" aria-hidden="true" />
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8]">Nächstes Training</p>
          <p data-testid="coach-drill" className="text-sm text-[#F3F5F8] leading-snug mt-0.5">
            {plan.drill}
          </p>
        </div>
      </div>

      <div className="px-4 py-3 border-t border-[#1F2937] grid grid-cols-1 sm:grid-cols-2 gap-2">
        <CopyButton label="Export to Maximus" Icon={ClipboardCopy} onCopy={onCopyJson} disabled={!canExport} primary />
        <CopyButton label="Als Text kopieren" Icon={FileText} onCopy={onCopyText} disabled={!canExport} />
      </div>

      {earlier.length > 0 && (
        <div className="px-4 py-3 border-t border-[#1F2937]">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8] flex items-center gap-1.5">
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            Frühere Clips · {strokeLabel(plan.stroke)}
          </p>
          <ul className="mt-1.5 space-y-1" data-testid="coach-history">
            {earlier.map((e) => (
              <li key={e.id} className="text-xs text-[#CBD5E1] flex gap-2">
                <span className="font-mono tabular-nums text-[#94A3B8] shrink-0">{formatDay(e.createdAt)}</span>
                <span className="truncate">{e.mainFaultText ?? 'Nichts Großes zu korrigieren'}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};
