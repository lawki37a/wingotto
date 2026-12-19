import type { ProgressEntry } from './progress';
import { formatTimestamp } from './timeSync';
import { strokeLabel } from './progress';

/**
 * Compact hand-off to the Maximus padel app: copied to the clipboard, no network.
 */
export interface MaximusExport {
  source: 'wingotto';
  date: string;
  stroke: string;
  cues: string[];
  drill: string;
  metrics: {
    kneeLeftDeg: number | null;
    kneeRightDeg: number | null;
    elbowDeg: number | null;
    contactCm: number | null;
  };
}

/** Local calendar date as YYYY-MM-DD. */
export function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function buildMaximusExport(entry: ProgressEntry): MaximusExport {
  return {
    source: 'wingotto',
    date: localDate(new Date(entry.createdAt)),
    stroke: strokeLabel(entry.stroke),
    cues: entry.cues,
    drill: entry.drill,
    metrics: {
      kneeLeftDeg: entry.metrics.kneeLeftDeg,
      kneeRightDeg: entry.metrics.kneeRightDeg,
      elbowDeg: entry.metrics.elbowDeg,
      contactCm: entry.metrics.contactCm,
    },
  };
}

export function buildMaximusText(entry: ProgressEntry): string {
  const ex = buildMaximusExport(entry);
  if (entry.review) {
    const when = formatTimestamp(entry.review.my.time);
    const note = ex.stroke + ' · ' + when + ' · ' + (ex.cues[0] ?? 'Unklar');
    const exercise = entry.pairs
      ? '2 × 10 Ballpaare. Zweiter Ball frei. Bereit und im Feld zählen.'
      : ex.drill;
    const text = note + '\nÜbung: ' + exercise;
    // The short note also fits a Maximus clip. Keep the full drill in JSON.
    return text.length <= 200 ? text : text.slice(0, 199).replace(/\s+\S*$/, '') + '…';
  }
  const lines = [`Wingotto ${ex.date} · ${ex.stroke}`];
  if (ex.cues.length === 0) lines.push('Keine bestätigte Auswertung.');
  ex.cues.forEach((c, i) => lines.push(`${i + 1}. ${c}`));
  lines.push(`Übung: ${ex.drill}`);
  const m = ex.metrics;
  const fmt = (v: number | null, unit: string) => (v === null ? '–' : `${v}${unit}`);
  lines.push(
    `Werte: Knie L ${fmt(m.kneeLeftDeg, '°')} / R ${fmt(m.kneeRightDeg, '°')}, Ellbogen ${fmt(m.elbowDeg, '°')}, Handgelenk vor Schulter (geschätzt) ${fmt(m.contactCm, ' cm')}`
  );
  return lines.join('\n');
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the textarea fallback
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
