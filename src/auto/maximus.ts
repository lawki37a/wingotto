import type { Advice } from './advice';
import type { Shot, ShotKind } from './shots';

/**
 * The connection with Maximus, both ways and only through links: results go out in the part after
 * the #, which browsers do not send to a server, and Maximus opens Wingotto with my issues.
 */

const MAXIMUS_URL = 'https://maximus-27d.pages.dev/';
const FOCUS_KEY = 'wingotto.maximusFocus';

/** Maximus names of the shots Wingotto can see. */
export const MAXIMUS_FOCUS = {
  forehand: { label: 'forehand', kind: 'groundstroke' },
  backhand: { label: 'backhand', kind: 'groundstroke' },
  fhVolley: { label: 'forehand volley', kind: 'volley' },
  bhVolley: { label: 'backhand volley', kind: 'volley' },
  bandeja: { label: 'bandeja', kind: 'overhead' },
  vibora: { label: 'víbora', kind: 'overhead' },
  smash: { label: 'smash', kind: 'overhead' },
  serve: { label: 'serve', kind: 'serve' },
} as const satisfies Record<string, { label: string; kind: ShotKind }>;

export type MaximusKey = keyof typeof MAXIMUS_FOCUS;

export function parseFocus(hash: string): MaximusKey[] | null {
  const m = /^#focus=([\w,]*)$/.exec(hash);
  if (!m) return null;
  return [...new Set(m[1].split(','))].filter((k): k is MaximusKey => Object.hasOwn(MAXIMUS_FOCUS, k)).slice(0, 3);
}

/** The issues Maximus sent last, remembered for the times Wingotto is opened on its own. */
export function focusFromLink(): MaximusKey[] {
  try {
    const now = parseFocus(location.hash);
    if (now) localStorage.setItem(FOCUS_KEY, now.join(','));
    return now ?? parseFocus(`#focus=${localStorage.getItem(FOCUS_KEY) ?? ''}`) ?? [];
  } catch {
    return parseFocus(location.hash) ?? [];
  }
}

/** Shots that are an issue in Maximus come first; the rest keeps its order. */
export function sortByFocus(results: Advice[], wanted: MaximusKey[]): Advice[] {
  const kinds: ShotKind[] = wanted.map((k) => MAXIMUS_FOCUS[k].kind);
  const mine = (a: Advice) => (a.focus && kinds.includes(a.kind) ? 0 : 1);
  return [...results].sort((a, b) => mine(a) - mine(b));
}

/** "overhead" stays open: Maximus asks once whether it was a bandeja, víbora or smash. */
function shotKey(kind: ShotKind, shots: Shot[]): string {
  if (kind === 'overhead' || kind === 'serve') return kind;
  const own = shots.filter((s) => s.kind === kind);
  const back = own.filter((s) => s.side === 'backhand').length * 2 > own.length;
  return kind === 'volley' ? (back ? 'bhVolley' : 'fhVolley') : back ? 'backhand' : 'forehand';
}

export function maximusLink(results: Advice[], shots: Shot[], now = new Date()): string {
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const data = {
    source: 'wingotto',
    v: 2,
    date: day,
    results: results.map((r) => ({
      shot: shotKey(r.kind, shots),
      shots: r.shots,
      cue: r.focus?.rule.cue ?? '',
      drill: r.focus?.rule.drill ?? '',
      good: r.good?.rule.good ?? '',
    })),
  };
  return `${MAXIMUS_URL}#wg=${encodeURIComponent(JSON.stringify(data))}`;
}
