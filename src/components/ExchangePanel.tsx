import { useState } from 'react';
import { Bookmark, Timer } from 'lucide-react';
import type { Exchange, Review } from '../utils/review';
import { validReview } from '../utils/review';
import { localDate } from '../utils/maximusExport';
import { getStroke, type StrokeId } from '../utils/coach';
import { formatTimestamp } from '../utils/timeSync';

function Choice<T extends string>({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: T;
  options: [T, string][];
  change: (value: T) => void;
}) {
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map(([id, text]) => (
          <button
            type="button"
            className="tool"
            aria-pressed={id === value}
            key={id}
            onClick={() => change(id)}
          >
            {text}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function ExchangePanel({
  review,
  stroke,
  time,
  paused,
  update,
  seek,
  save,
  issue,
  saved,
}: {
  review: Review;
  stroke: StrokeId;
  time: number;
  paused: boolean;
  update: (x: Exchange) => void;
  seek: (t: number) => void;
  save: () => void;
  issue: string;
  saved: boolean;
}) {
  const x = review.exchange;
  const patch = (change: Partial<Exchange>) => update({ ...x, ...change });
  const impact = review.my.time;
  const volley = stroke.endsWith('-volley');
  const [showMarks, setShowMarks] = useState(false);
  const moment = (id: 'before' | 'reply') => {
    const before = id === 'before',
      m = x[id];
    const valid = paused && (before ? time < impact : time > impact);
    const clearOutcome = !before ? { outcome: 'unknown' as const, firstVolley: false } : {};
    return (
      <div className="space-y-2 border-t border-slate-700/70 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <h3 className="text-sm font-bold">{before ? 'Gegner spielt zu' : 'Gegner antwortet'}</h3>
          <button className="tool" onClick={() => seek(m?.time ?? impact + (before ? -0.6 : 0.6))}>
            <Timer size={15} />
            {m ? formatTimestamp(m.time) : before ? 'Vor Kontakt' : 'Nach Kontakt'}
          </button>
        </div>
        {m ? (
          <>
            <Choice
              label={before ? 'Konntest du zu beiden Seiten starten?' : 'Warst du wieder bereit?'}
              value={m.ready}
              options={[
                ['ready', 'Bereit'],
                ['moving', 'Noch unterwegs'],
                ['unknown', 'Unklar'],
              ]}
              change={(ready) => patch({ [id]: { ...m, ready } })}
            />
            <button
              className="text-xs text-slate-300 underline py-2"
              onClick={() => patch({ [id]: null, ...clearOutcome })}
            >
              Markierung entfernen
            </button>
          </>
        ) : (
          <>
            <p className="helper">
              Halte das Video beim {before ? 'Zuspiel' : 'Rückschlag'} an. Fehlt das Bild, lass die Markierung
              offen.
            </p>
            <button
              disabled={!valid}
              className="tool w-full"
              data-testid={'mark-' + id}
              onClick={() => patch({ [id]: { time, ready: 'unknown' }, ...clearOutcome })}
            >
              Bild bei {formatTimestamp(time)} markieren
            </button>
          </>
        )}
      </div>
    );
  };

  return (
    <section className="review-card space-y-4" data-testid="exchange">
      <div className="flex justify-between gap-2 items-center">
        <div>
          <p className="helper">{getStroke(stroke).label}</p>
          <h2>Dein Ballwechsel</h2>
        </div>
        <button className="tool" onClick={() => seek(impact)}>
          Kontakt {formatTimestamp(impact)}
        </button>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        <Choice
          label="Situation"
          value={x.session}
          options={[
            ['practice', 'Training'],
            ['match', 'Match'],
          ]}
          change={(session) => {
            if (session !== x.session)
              patch({
                session,
                outcome: 'unknown',
                firstVolley: false,
                match: x.match || localDate(new Date()) + ' · 1',
              });
          }}
        />
        <Choice
          label="Deine Platzseite"
          value={x.court}
          options={[
            ['right', 'Rechts'],
            ['left', 'Links'],
          ]}
          change={(court) => patch({ court })}
        />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <Choice
          label="Tempo des Zuspiels"
          value={x.pace}
          options={[
            ['fast', 'Schnell'],
            ['normal', 'Mittel'],
            ['slow', 'Langsam'],
            ['unknown', 'Unklar'],
          ]}
          change={(pace) => patch({ pace })}
        />
        <Choice
          label="Treffhöhe"
          value={x.height}
          options={[
            ['low', 'Tief'],
            ['net', 'Netzhöhe'],
            ['high', 'Hoch'],
            ['unknown', 'Unklar'],
          ]}
          change={(height) => patch({ height })}
        />
        <Choice
          label="Dein Plan"
          value={x.intent}
          options={[
            ['block', 'Block'],
            ['control', 'Kontrolle'],
            ['attack', 'Angriff'],
            ['unknown', 'Unklar'],
          ]}
          change={(intent) => patch({ intent })}
        />
        <Choice
          label="Kamera"
          value={x.view}
          options={[
            ['front', 'Vorne'],
            ['rear', 'Hinten'],
            ['side', 'Seitlich'],
            ['unknown', 'Unklar'],
          ]}
          change={(view) => patch({ view })}
        />
      </div>
      <button className="tool w-full" aria-expanded={showMarks} onClick={() => setShowMarks((v) => !v)}>
        {showMarks ? 'Markierungen ausblenden' : 'Zuspiel und Antwort prüfen'} ·{' '}
        {Number(!!x.before) + Number(!!x.reply)}/2
      </button>
      {showMarks && (
        <div className="grid gap-4 md:grid-cols-2">
          {moment('before')}
          {moment('reply')}
        </div>
      )}
      {x.session === 'match' && (
        <>
          <Choice
            label="Wie ging die Szene aus?"
            value={x.outcome}
            options={
              x.reply
                ? [
                    ['held', 'Netz gehalten'],
                    ['lost', 'Netz verloren'],
                    ['unknown', 'Unklar'],
                  ]
                : [
                    ['winner', 'Direkter Punkt'],
                    ['error', 'Eigener Fehler'],
                    ['unknown', 'Unklar'],
                  ]
            }
            change={(outcome) => patch({ outcome, firstVolley: x.firstVolley && outcome !== 'unknown' })}
          />
          {!x.reply && (
            <p className="helper">
              Markiere die Antwort oben für „Netz gehalten“ oder „Netz verloren“. Bei abgeschnittenen Szenen
              bleibt das Ergebnis unklar.
            </p>
          )}
          {volley && x.outcome !== 'unknown' && (
            <div>
              <label className="flex gap-2 text-sm items-center min-h-11">
                <input
                  type="checkbox"
                  className="size-5 accent-[#c6f135]"
                  checked={x.firstVolley}
                  onChange={(e) => patch({ firstVolley: e.target.checked })}
                />
                Einer der ersten 10 klaren ersten Volleys nach Netzgewinn
              </label>
              {x.firstVolley && (
                <label className="block text-xs text-slate-300 space-y-1">
                  <span>Matchkennung für alle Clips dieses Matches</span>
                  <input
                    className="w-full bg-[#0b0f17] border border-slate-700 p-3 rounded-lg text-base"
                    value={x.match}
                    maxLength={50}
                    onChange={(e) => patch({ match: e.target.value })}
                  />
                </label>
              )}
            </div>
          )}
        </>
      )}
      {issue && (
        <p role="alert" className="text-amber-300 text-sm">
          {issue}
        </p>
      )}
      <button
        data-testid="save-review"
        className="tool primary w-full"
        onClick={save}
        disabled={!validReview(review, stroke) || !paused || saved}
      >
        <Bookmark size={16} /> {saved ? 'Im Verlauf gespeichert' : 'Speichern und Fokus anzeigen'}
      </button>
    </section>
  );
}
