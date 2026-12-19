import { useState } from 'react';
import { countPairs, RESULTS, type PairResult } from '../utils/practice';
import type { VerifiedEntry } from '../utils/progress';

export type RecordPractice = (id: string, pairs: PairResult[]) => boolean;

export function PracticeTest({ entry, record }: { entry: VerifiedEntry; record: RecordPractice }) {
  const [failed, setFailed] = useState(false);
  if (!entry.pairs) return null;
  const pairs = entry.pairs;
  const update = (v: PairResult[]) => setFailed(!record(entry.id, v));
  const sets = [countPairs(pairs.slice(0, 10)), countPairs(pairs.slice(10))];
  const finished = pairs.length >= 20;
  const delta = sets[1].inPlay - sets[0].inPlay;
  return (
    <details className="bg-[#0b111c] rounded-xl px-3 py-3 my-2" data-testid="practice">
      <summary className="cursor-pointer text-sm font-bold text-[#c6f135]">
        Zwei-Ball-Test · {pairs.length}/20
      </summary>
      <p className="helper mt-2">
        Gleiches Zuspiel in beiden Serien. Nach jedem Ballpaar markieren, ob du bei der Antwort bereit warst
        und der zweite Volley im Feld war. Ein Fehler beim ersten Volley zählt als Versuch.
      </p>
      <table className="my-3 w-full text-xs text-right tabular-nums">
        <thead>
          <tr className="text-slate-400">
            <th className="text-left">Serie</th>
            <th>Bereit</th>
            <th>2. drin</th>
            <th>1. Fehler</th>
          </tr>
        </thead>
        <tbody>
          {sets.map((s, i) => (
            <tr key={i} className="border-t border-slate-800">
              <th className="text-left py-2">{i === 0 ? 'Normal' : 'Mit Fokus'}</th>
              <td>{s.replies ? s.ready + '/' + s.replies : '–'}</td>
              <td>{s.attempts ? s.inPlay + '/' + s.attempts : '–'}</td>
              <td>{s.attempts ? s.firstErrors : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!finished ? (
        <>
          <p className="text-sm mb-2">
            {pairs.length < 10 ? 'Wie gewohnt spielen' : entry.cues[0]} · {(pairs.length % 10) + 1}/10
          </p>
          <div className="grid grid-cols-2 gap-1">
            {(Object.keys(RESULTS) as PairResult[]).map((k) => (
              <button
                type="button"
                className={'tool ' + (k === 'first-error' ? 'col-span-2' : '')}
                key={k}
                data-testid={'pair-' + k}
                onClick={() => update([...pairs, k])}
              >
                {RESULTS[k]}
              </button>
            ))}
          </div>
        </>
      ) : (
        <p className="text-sm text-slate-200" role="status">
          Zweite Volleys im Feld · {sets[0].inPlay} ohne Fokus, {sets[1].inPlay} mit Fokus (
          {delta > 0 ? '+' : ''}
          {delta}). Prüfe den Fokus im nächsten Match.
        </p>
      )}
      <button
        className="tool w-full mt-2"
        disabled={!pairs.length}
        onClick={() => update(pairs.slice(0, -1))}
      >
        Letzten Versuch zurücknehmen
      </button>
      {failed && <p role="alert">Speichern fehlgeschlagen. Prüfe den Gerätespeicher.</p>}
    </details>
  );
}
