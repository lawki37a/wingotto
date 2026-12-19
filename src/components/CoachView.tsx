import { PracticeTest, type RecordPractice } from './PracticeTest';
import React, { useState } from 'react';
import { Check, ClipboardCopy, FileText, History, Target } from 'lucide-react';
import { type ProgressEntry, type VerifiedEntry, compareWithPrevious, strokeLabel } from '../utils/progress';
import { matchCounts } from '../utils/review';
import { formatTimestamp } from '../utils/timeSync';
import { buildMaximusExport, buildMaximusText, copyToClipboard } from '../utils/maximusExport';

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

export function CoachView({
  entry,
  history,
  onNext,
  record,
}: {
  entry: VerifiedEntry;
  history: VerifiedEntry[];
  onNext: () => void;
  record: RecordPractice;
}) {
  const others = compareWithPrevious(entry, history);
  const comparable = others ? [entry, ...others] : [];
  const counts = matchCounts(comparable.map((e) => e.review));
  const replies = comparable.map((e) => e.review.exchange.reply?.ready).filter((x) => x && x !== 'unknown');
  const ready = replies.filter((r) => r === 'ready').length;
  return (
    <section
      data-testid="coach-view"
      className="review-card space-y-3 border-l-4 border-l-[#c6f135]"
      aria-live="polite"
    >
      <div className="flex items-center gap-2 text-[#c6f135] text-xs font-bold uppercase tracking-wide">
        <Target size={17} /> Nächster Fokus · {strokeLabel(entry.stroke)} ·{' '}
        {formatTimestamp(entry.review.my.time)}
      </div>
      <h2>{entry.cues[0]}</h2>
      <p className="helper">{entry.reason}</p>
      {entry.stroke.endsWith('-volley') && (
        <p className="text-sm text-slate-200">
          Im Match prüfen · Haltet ihr nach der Antwort noch das Netz? Notiere bis zu zehn klare erste Volleys
          nach Netzgewinn.
        </p>
      )}
      <div className="rounded-xl bg-[#0b111c] px-3 py-3 space-y-1">
        <p className="font-bold text-sm">In der nächsten Trainerstunde</p>
        <p className="text-sm leading-relaxed text-slate-200" data-testid="coach-drill">
          {entry.drill}
        </p>
      </div>
      <PracticeTest entry={entry} record={record} />
      <div data-testid="coach-progress" className="space-y-1">
        <p className="text-sm font-bold">
          {!others
            ? 'Vergleich offen'
            : !others.length
              ? 'Neue Ausgangslage'
              : comparable.length + ' vergleichbare Szenen'}
        </p>
        <p className="helper">
          {!others
            ? 'Ergänze Tempo, Höhe, Plan und Kamera für einen Vergleich.'
            : 'Gleiche Platzseite, Situation, Perspektive, Schlaghand und Referenz. Die Zahlen beziehen sich auf markierte Szenen.'}
        </p>
        {replies.length > 0 && (
          <p className="text-sm">
            Bei der Antwort bereit · {ready}/{replies.length}
          </p>
        )}
        {counts.map((c) => (
          <p key={c.match} className="text-sm break-words">
            {c.match} · Netz gehalten {c.kept}/{c.kept + c.lost} · davon {c.won} direkt
          </p>
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <CopyButton
          label="Für Maximus kopieren"
          Icon={ClipboardCopy}
          primary
          disabled={false}
          onCopy={() => copyToClipboard(JSON.stringify(buildMaximusExport(entry), null, 2))}
        />
        <CopyButton
          label="Trainingsnotiz kopieren"
          Icon={FileText}
          disabled={false}
          onCopy={() => copyToClipboard(buildMaximusText(entry))}
        />
      </div>
      <p className="helper">
        JSON oder Text in die Zwischenablage. Matchzahlen nur einmal in Maximus eintragen.
      </p>
      <button className="tool w-full" onClick={onNext}>
        Nächsten Ball prüfen
      </button>
    </section>
  );
}

export function ReviewHistory({
  history,
  all,
  fileId,
  onJump,
  record,
  currentId,
  stroke,
}: {
  record: RecordPractice;
  currentId?: string;
  stroke: string;
  history: VerifiedEntry[];
  all: ProgressEntry[];
  fileId?: string;
  onJump: (entry: VerifiedEntry) => void;
}) {
  const matches = matchCounts(
    all.flatMap((e) => (e.review && e.stroke.endsWith('-volley') ? [e.review] : []))
  );
  const legacy = all.filter((e) => !e.review && e.stroke === stroke);
  if (!history.length && !matches.length && !legacy.length) return null;
  return (
    <details className="review-card">
      <summary className="cursor-pointer font-semibold">
        <History size={17} className="inline mr-2" />
        Verlauf und Netzbilanz
      </summary>
      {matches.length > 0 && (
        <div className="mt-4 space-y-1">
          <h3 className="text-sm font-bold">Markierte erste Volleys · beide Seiten</h3>
          <p className="helper">
            Je Match bis zu 10 klare erste Volleys nach Netzgewinn. Direkte Punkte sind in „gehalten“
            enthalten. Fehlende Clips bleiben offen.
          </p>
          {matches.map((c) => (
            <div key={c.match} className="text-sm py-2 border-b border-slate-700 break-words">
              <strong>{c.match}</strong> · {c.kept}/{c.kept + c.lost} gehalten · {c.lost} verloren · {c.won}{' '}
              direkt
            </div>
          ))}
        </div>
      )}
      {history.slice(0, 20).map((e) => (
        <article key={e.id} className="mt-3 space-y-1 border-b border-slate-800 pb-2">
          <p className="text-xs text-[#c6f135]">
            {formatDay(e.createdAt)} · {strokeLabel(e.stroke)} · {formatTimestamp(e.review.my.time)}
          </p>
          <p className="text-sm">{e.cues[0]}</p>
          <p className="helper break-words">
            {e.clipName} · {e.review.exchange.session === 'practice' ? 'Training' : 'Match'}
          </p>
          {e.id !== currentId && <PracticeTest entry={e} record={record} />}
          {fileId === e.review.my.fileId && (
            <button className="tool" onClick={() => onJump(e)}>
              Szene zeigen
            </button>
          )}
        </article>
      ))}
      {legacy.length > 0 && (
        <details className="helper mt-3">
          <summary>Ältere Clips ohne bestätigten Kontakt · {legacy.length}</summary>
          {legacy.map((e) => (
            <p key={e.id} className="break-words">
              {formatDay(e.createdAt)} · {e.clipName ?? strokeLabel(e.stroke)}
            </p>
          ))}
        </details>
      )}
    </details>
  );
}
