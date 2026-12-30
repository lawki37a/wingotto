import type { Handedness } from '../types/padel';
import { cueFor, type Advice, type Group } from './advice';

/**
 * The connection with Maximus, both ways and only through links: results go out in the part after
 * the #, which browsers do not send to a server, and Maximus opens Wingotto with my issues.
 */

const MAXIMUS_URL = 'https://maximus-27d.pages.dev/';
const FOCUS_KEY = 'wingotto.maximusFocus';

/** Issues in Maximus that are shots Wingotto can see. */
export const MAXIMUS_FOCUS = {
  forehand: 'forehand',
  backhand: 'backhand',
  fhVolley: 'forehand volley',
  bhVolley: 'backhand volley',
  bandeja: 'bandeja',
  vibora: 'víbora',
  smash: 'smash',
  lob: 'lob',
  serve: 'serve',
} as const satisfies Partial<Record<Group, string>>;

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
  // An overhead without a clear name can be the bandeja, víbora or smash I work on.
  const high = wanted.some((k) => k === 'bandeja' || k === 'vibora' || k === 'smash');
  const mine = (a: Advice) => {
    if (!a.fix.length) return 2;
    return (wanted as Group[]).includes(a.group) ? 0 : high && a.group === 'overhead' ? 1 : 2;
  };
  return [...results].sort((a, b) => mine(a) - mine(b));
}

/** An unnamed "overhead" stays open: Maximus asks once which one it was. */
export function maximusLink(results: Advice[], hand: Handedness, now = new Date()): string {
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const data = {
    source: 'wingotto',
    v: 2,
    date: day,
    // A shot that could not be judged is no all-clear, so it is not sent.
    results: results.filter((r) => r.fix.length || !r.unseen.length).map((r) => ({
      shot: r.group,
      shots: r.shots,
      cue: r.fix[0] ? cueFor(r.fix[0].rule, r.group, hand) : '',
      drill: r.fix[0]?.rule.drill ?? '',
      good: r.good[0]?.rule.good ?? '',
    })),
  };
  return `${MAXIMUS_URL}#wg=${encodeURIComponent(JSON.stringify(data))}`;
}
