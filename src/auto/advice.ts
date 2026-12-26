import type { Handedness } from '../types/padel';
import type { Shot, ShotKind, ShotMeasures, Side } from './shots';

/** Turns measured shots into one thing to work on, against pro clips when there are any. */

/** The groups a shot can belong to, named as in Maximus. */
export type Group =
  | 'fhVolley'
  | 'bhVolley'
  | 'forehand'
  | 'backhand'
  | 'lob'
  | 'bandeja'
  | 'vibora'
  | 'smash'
  | 'overhead'
  | 'serve';

export const GROUPS: { id: Group; label: string; plural: string; kind: ShotKind; side?: Side }[] = [
  { id: 'fhVolley', label: 'Forehand volley', plural: 'Forehand volleys', kind: 'volley', side: 'forehand' },
  { id: 'bhVolley', label: 'Backhand volley', plural: 'Backhand volleys', kind: 'volley', side: 'backhand' },
  { id: 'forehand', label: 'Forehand groundstroke', plural: 'Forehand groundstrokes', kind: 'groundstroke', side: 'forehand' },
  { id: 'backhand', label: 'Backhand groundstroke', plural: 'Backhand groundstrokes', kind: 'groundstroke', side: 'backhand' },
  { id: 'lob', label: 'Lob', plural: 'Lobs', kind: 'lob' },
  { id: 'bandeja', label: 'Bandeja', plural: 'Bandejas', kind: 'bandeja' },
  { id: 'vibora', label: 'Víbora', plural: 'Víboras', kind: 'vibora' },
  { id: 'smash', label: 'Smash', plural: 'Smashes', kind: 'smash' },
  { id: 'overhead', label: 'Overhead, not sure which', plural: 'Overheads', kind: 'overhead' },
  { id: 'serve', label: 'Serve', plural: 'Serves', kind: 'serve' },
];

export const groupOf = (s: Pick<Shot, 'kind' | 'side'>): Group =>
  GROUPS.find((g) => g.kind === s.kind && (!g.side || g.side === s.side))!.id;

/** What a shot has to be to belong to a group. */
export const asGroup = (id: Group): Partial<Shot> => {
  const g = groupInfo(id);
  return g.side ? { kind: g.kind, side: g.side } : { kind: g.kind };
};

export const groupInfo = (id: Group) => GROUPS.find((g) => g.id === id)!;

const OVERHEADS: ShotKind[] = ['overhead', 'bandeja', 'vibora', 'smash'];

export type Measure = keyof ShotMeasures;

interface Rule {
  measure: Measure;
  kinds: ShotKind[];
  /** Which way is a problem when I differ from the example */
  worse: 'higher' | 'lower';
  /** Difference that is worth mentioning; smaller ones are measuring noise */
  margin: number;
  /** Depth from one camera is a rougher estimate, so it needs to stand out more */
  weight: number;
  cue: string;
  good: string;
  drill: string;
  /** Rule of thumb per shot, used until there is a pro clip */
  usual: Partial<Record<ShotKind, number>>;
  /** Holds for everyone, so a pro clip does not change it */
  fixed?: boolean;
}

export const RULES: Rule[] = [
  {
    measure: 'turn',
    kinds: ['volley', 'groundstroke', 'overhead', 'bandeja', 'vibora', 'smash'],
    worse: 'lower',
    margin: 20,
    weight: 1.2,
    cue: 'Turn your shoulders before you hit',
    good: 'You turn your shoulders in time',
    drill: '3 × 10 fed balls. Show your chest to the side fence before the ball crosses the net, then hit.',
    usual: { volley: 40, groundstroke: 45, overhead: 45, bandeja: 50, vibora: 50, smash: 40 },
    fixed: true,
  },
  {
    measure: 'step',
    kinds: ['volley'],
    worse: 'lower',
    margin: 0.75,
    weight: 1.3,
    cue: 'Step in with the other foot',
    good: 'The correct foot is in front',
    drill: '3 × 10 slow fed volleys. Step first, then hit, and freeze: check which foot is in front.',
    usual: { volley: 0.4 },
    fixed: true,
  },
  {
    measure: 'knee',
    kinds: ['groundstroke', 'lob', 'volley', 'serve'],
    worse: 'higher',
    margin: 12,
    weight: 1,
    cue: 'Bend your knees more before you hit',
    good: 'You get low enough with your legs',
    drill: '3 × 10 fed balls. Touch your knee with your free hand before every hit.',
    usual: { groundstroke: 140, lob: 135, volley: 145, serve: 155 },
  },
  {
    measure: 'stance',
    kinds: ['groundstroke', 'volley'],
    worse: 'lower',
    margin: 0.35,
    weight: 0.9,
    cue: 'Take a wider base when you hit',
    good: 'Your feet are wide enough',
    drill: '3 × 10 balls. Step into the ball and freeze after the hit: are your feet wider than your shoulders?',
    usual: { groundstroke: 1.6, volley: 1.5 },
  },
  {
    measure: 'elbow',
    kinds: OVERHEADS,
    worse: 'lower',
    margin: 18,
    weight: 1,
    cue: 'Reach up with a longer arm',
    good: 'Your arm is long at contact',
    drill: '3 × 10 shadow swings with your arm fully up, then 20 easy lobs. No jumping.',
    usual: { overhead: 145, bandeja: 135, vibora: 135, smash: 145 },
  },
  {
    measure: 'elbow',
    kinds: ['groundstroke'],
    worse: 'lower',
    margin: 20,
    weight: 0.8,
    cue: 'Make more space between your arm and your body',
    good: 'You keep good distance to the ball',
    drill: '20 fed balls. Move your feet early so you hit with your arm away from your body.',
    usual: { groundstroke: 135 },
  },
  {
    measure: 'height',
    kinds: OVERHEADS,
    worse: 'lower',
    margin: 0.2,
    weight: 1,
    cue: 'Hit the ball higher',
    good: 'You hit the ball high',
    drill: '20 easy lobs, no jumping. Point at the ball with your free hand and hit it at the highest point you can reach.',
    usual: { overhead: 0.7, bandeja: 0.6, vibora: 0.6, smash: 0.7 },
  },
  {
    measure: 'swing',
    kinds: ['volley'],
    worse: 'higher',
    margin: 0.6,
    weight: 1,
    cue: 'Make your volley swing shorter',
    good: 'Your volley is short and compact',
    drill: 'Stand with your back 1 m from the glass and block 30 balls without a backswing.',
    usual: { volley: 1.5 },
  },
  {
    measure: 'ready',
    kinds: ['volley'],
    worse: 'lower',
    margin: 0.25,
    weight: 1,
    cue: 'Bring your racket back up right after the volley',
    good: 'Your racket is up again quickly',
    drill: '3 × 10 pairs of volleys. Racket back in front of your chest before the second ball comes.',
    usual: { volley: 0.55 },
  },
  {
    measure: 'front',
    kinds: ['groundstroke', 'volley'],
    worse: 'lower',
    margin: 14,
    weight: 0.7,
    cue: 'Hit the ball earlier, further in front of you',
    good: 'You meet the ball in front of you',
    drill: '3 × 20 balls. Say “now” when you hit, and check that your hand is in front of your body.',
    usual: { groundstroke: 15, volley: 25 },
  },
];

export interface Finding {
  rule: Rule;
  mine: number;
  target: number;
  /** 1 = exactly at the margin; from 1 on it is worth working on */
  size: number;
  /** Compared with a pro clip, not with a rule of thumb */
  pro: boolean;
}

export interface Verdict {
  fix: Finding[];
  good: Finding[];
  /** What could not be seen in these shots */
  unseen: Rule[];
}

export interface Advice extends Verdict {
  group: Group;
  shots: number;
}

export function middle(shots: Shot[], m: Measure): number | null {
  const v = shots
    .map((s) => s.measures[m])
    .filter((x): x is number => x !== null && Number.isFinite(x))
    .sort((a, b) => a - b);
  if (!v.length) return null;
  const i = v.length >> 1;
  return v.length % 2 ? v[i] : (v[i - 1] + v[i]) / 2;
}

/** Only the same shot from the same side is a fair example. Overheads look alike enough to share. */
export function examplesFor(group: Group, pros: Shot[]): Shot[] {
  const same = pros.filter((p) => groupOf(p) === group);
  const high = OVERHEADS.includes(groupInfo(group).kind);
  return same.length || !high ? same : pros.filter((p) => OVERHEADS.includes(p.kind));
}

/** Judges one shot, or several of one group by their middle value. */
export function judge(group: Group, mine: Shot[], examples: Shot[]): Verdict {
  const { kind } = groupInfo(group);
  const out: Verdict = { fix: [], good: [], unseen: [] };
  for (const rule of RULES) {
    if (!rule.kinds.includes(kind)) continue;
    const me = middle(mine, rule.measure);
    const shown = rule.fixed ? null : middle(examples, rule.measure);
    const target = shown ?? rule.usual[kind];
    if (target === undefined) continue;
    if (me === null) {
      out.unseen.push(rule);
      continue;
    }
    const diff = rule.worse === 'higher' ? me - target : target - me;
    const f: Finding = { rule, mine: me, target, size: (diff / rule.margin) * rule.weight, pro: shown !== null };
    if (f.size >= 1) out.fix.push(f);
    else if (f.size < 0.5) out.good.push(f);
  }
  out.fix.sort((a, b) => b.size - a.size);
  out.good.sort((a, b) => a.size - b.size);
  return out;
}

/** Most important first: a clear difference that shows in several shots beats one odd swing. */
export function advise(mine: Shot[], pros: Shot[]): Advice[] {
  const weight = (a: Advice) => (a.fix[0]?.size ?? 0) * Math.min(1, 0.4 + a.shots * 0.2);
  return GROUPS.flatMap((g) => {
    const own = mine.filter((s) => groupOf(s) === g.id);
    return own.length ? [{ group: g.id, shots: own.length, ...judge(g.id, own, examplesFor(g.id, pros)) }] : [];
  }).sort((a, b) => weight(b) - weight(a));
}

/** Names the leading foot, so nobody has to think about "the other foot". */
export function cueFor(rule: Rule, group: Group, hand: Handedness): string {
  if (rule.measure !== 'step') return rule.cue;
  return `Step in with your ${(hand === 'right') === (groupInfo(group).side !== 'backhand') ? 'left' : 'right'} foot`;
}

/** What a missing measure means, in words. */
export const UNSEEN: Record<Measure, string> = {
  turn: 'body turn',
  step: 'which foot is in front',
  knee: 'knees',
  stance: 'distance between your feet',
  elbow: 'arm',
  height: 'height of the hit',
  swing: 'length of the swing',
  ready: 'racket after the shot',
  front: 'distance in front of you',
};

export function describe(m: Measure, v: number): string {
  switch (m) {
    case 'turn':
      return `shoulders turned ${Math.max(0, Math.round(v))}°`;
    case 'step':
      return v < -0.2 ? 'wrong foot in front' : v > 0.2 ? 'correct foot in front' : 'feet level';
    case 'knee':
      return `knees ${Math.round(v)}°`;
    case 'elbow':
      return `arm ${Math.round(v)}°`;
    case 'stance':
      return `feet ${v.toFixed(1)}× shoulder width`;
    case 'height':
      return v >= 0 ? `hand ${v.toFixed(1)} torso above shoulders` : `hand ${(-v).toFixed(1)} torso below shoulders`;
    case 'front':
      return `hand ${Math.round(v)} cm in front`;
    case 'ready':
      return `hand at your ${v < 0.25 ? 'hips' : v < 0.45 ? 'belly' : 'chest'} after the shot`;
    case 'swing':
      return `swing ${v.toFixed(1)}× torso length`;
  }
}
