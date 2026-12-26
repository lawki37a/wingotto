import type { Shot, ShotKind, ShotMeasures } from './shots';

/** Turns measured shots into one thing to work on, against pro clips when there are any. */

export const KINDS: { id: ShotKind; label: string; plural: string }[] = [
  { id: 'groundstroke', label: 'Groundstroke', plural: 'Groundstrokes' },
  { id: 'volley', label: 'Volley', plural: 'Volleys' },
  { id: 'overhead', label: 'Overhead', plural: 'Overheads' },
  { id: 'serve', label: 'Serve', plural: 'Serves' },
];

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
}

export const RULES: Rule[] = [
  {
    measure: 'knee',
    kinds: ['groundstroke', 'volley', 'serve'],
    worse: 'higher',
    margin: 12,
    weight: 1,
    cue: 'Bend your knees more before you hit',
    good: 'You get low enough with your legs',
    drill: '3 × 10 fed balls. Touch your knee with your free hand before every hit.',
    usual: { groundstroke: 140, volley: 145, serve: 155 },
  },
  {
    measure: 'stance',
    kinds: ['groundstroke', 'volley', 'overhead'],
    worse: 'lower',
    margin: 0.35,
    weight: 0.9,
    cue: 'Take a wider base when you hit',
    good: 'Your feet are wide enough',
    drill: '3 × 10 balls. Step into the ball and freeze after the hit: are your feet wider than your shoulders?',
    usual: { groundstroke: 1.6, volley: 1.5, overhead: 1.3 },
  },
  {
    measure: 'elbow',
    kinds: ['overhead'],
    worse: 'lower',
    margin: 18,
    weight: 1,
    cue: 'Reach up with a longer arm',
    good: 'Your arm is long at contact',
    drill: '3 × 10 shadow swings with your arm fully up, then 20 lobs.',
    usual: { overhead: 150 },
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
    kinds: ['overhead'],
    worse: 'lower',
    margin: 0.2,
    weight: 1,
    cue: 'Hit the ball higher',
    good: 'You hit the ball high',
    drill: '20 lobs. Point at the ball with your free hand and hit it at the highest point you can reach.',
    usual: { overhead: 0.7 },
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
  /** 1 = exactly at the margin; above 1 is worth working on */
  size: number;
}

export interface Advice {
  kind: ShotKind;
  shots: number;
  proShots: number;
  focus: Finding | null;
  good: Finding | null;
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

/** Pro shots of the same side count; the other side is only used when there is nothing better. */
export function examplesFor(mine: Shot[], pros: Shot[], kind: ShotKind): Shot[] {
  const same = pros.filter((p) => p.kind === kind);
  const backhands = mine.filter((s) => s.side === 'backhand').length;
  const side = backhands * 2 > mine.length ? 'backhand' : 'forehand';
  const sided = same.filter((p) => p.side === side);
  return sided.length ? sided : same;
}

export function adviseKind(kind: ShotKind, all: Shot[], pros: Shot[]): Advice | null {
  const mine = all.filter((s) => s.kind === kind);
  if (!mine.length) return null;
  const examples = examplesFor(mine, pros, kind);
  const found: Finding[] = [];
  for (const rule of RULES) {
    if (!rule.kinds.includes(kind)) continue;
    const me = middle(mine, rule.measure);
    const target = examples.length ? middle(examples, rule.measure) : (rule.usual[kind] ?? null);
    if (me === null || target === null) continue;
    const diff = rule.worse === 'higher' ? me - target : target - me;
    found.push({ rule, mine: me, target, size: (diff / rule.margin) * rule.weight });
  }
  found.sort((a, b) => b.size - a.size);
  const last = found[found.length - 1];
  return {
    kind,
    shots: mine.length,
    proShots: examples.length,
    focus: found[0]?.size >= 1 ? found[0] : null,
    good: last && last.size < 0.5 ? last : null,
  };
}

/** Most important first: a clear difference that shows in several shots beats one odd swing. */
export function advise(mine: Shot[], pros: Shot[]): Advice[] {
  const weight = (a: Advice) => (a.focus?.size ?? 0) * Math.min(1, 0.4 + a.shots * 0.2);
  return KINDS.map((k) => adviseKind(k.id, mine, pros))
    .filter((a): a is Advice => a !== null)
    .sort((a, b) => weight(b) - weight(a));
}

export function describe(m: Measure, v: number): string {
  switch (m) {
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
      return `hand ${v.toFixed(1)} torso above your hips after the shot`;
    case 'swing':
      return `swing ${v.toFixed(1)}× torso length`;
  }
}
