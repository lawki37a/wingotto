import type { BiomechanicsMetrics, Handedness, RoiBox } from '../types/padel';
import type { StrokeId } from './coach';

export interface Contact {
  fileId: string;
  time: number;
  hand: Handedness;
  crop: RoiBox | null;
  metrics: BiomechanicsMetrics;
}

export type Ready = 'ready' | 'moving' | 'unknown';
export type Outcome = 'held' | 'lost' | 'winner' | 'error' | 'unknown';
export type Moment = { time: number; ready: Ready };
export interface Exchange {
  session: 'practice' | 'match';
  court: 'right' | 'left';
  view: 'side' | 'front' | 'rear' | 'unknown';
  pace: 'fast' | 'normal' | 'slow' | 'unknown';
  height: 'low' | 'high' | 'net' | 'unknown';
  intent: 'block' | 'attack' | 'control' | 'unknown';
  before: Moment | null;
  reply: Moment | null;
  outcome: Outcome;
  firstVolley: boolean;
  match: string;
}
export interface Review {
  my: Contact;
  reference: Contact | null;
  referenceKind: 'personal' | 'example';
  exchange: Exchange;
}

export const newExchange = (): Exchange => ({
  session: 'practice',
  court: 'right',
  view: 'unknown',
  pace: 'unknown',
  height: 'unknown',
  intent: 'unknown',
  before: null,
  reply: null,
  outcome: 'unknown',
  firstVolley: false,
  match: '',
});

export function hasEvidence(m: BiomechanicsMetrics) {
  // A wrist estimate is mandatory. Counting two thresholds on one elbow is not two signals.
  return (
    Number.isFinite(m.contactPointCm) &&
    [m.racketElbowAngle, m.kneeBend, m.shoulderTilt].some(Number.isFinite)
  );
}

export function sameRep(a: Contact, b: Contact) {
  return a.fileId === b.fileId && Math.abs(a.time - b.time) < 0.3;
}

export function validReview(review: Review, stroke: StrokeId) {
  const { my, reference, exchange: x } = review;
  if (!hasEvidence(my.metrics) || !Number.isFinite(my.time)) return false;
  if (reference && (!hasEvidence(reference.metrics) || sameRep(my, reference))) return false;
  if (x.before && !(x.before.time >= 0 && x.before.time < my.time)) return false;
  if (x.reply && !(x.reply.time > my.time)) return false;
  if ((x.outcome === 'held' || x.outcome === 'lost') && !x.reply) return false;
  if ((x.outcome === 'winner' || x.outcome === 'error') && x.reply) return false;
  if (x.session === 'practice' && (x.outcome !== 'unknown' || x.firstVolley)) return false;
  if (x.firstVolley && (!stroke.endsWith('-volley') || !x.match.trim() || x.outcome === 'unknown'))
    return false;
  return true;
}

/** Never compare two different feeds, camera views or reference selections. */
export function baseline(r: Review): string | null {
  const x = r.exchange;
  if ([x.view, x.pace, x.height, x.intent].includes('unknown')) return null;
  const ref = r.reference;
  return JSON.stringify([
    r.my.hand,
    x.court,
    x.session,
    x.view,
    x.pace,
    x.height,
    x.intent,
    x.firstVolley,
    ref && [ref.fileId, ref.time, ref.crop, ref.hand, r.referenceKind],
  ]);
}

export function matchCounts(reviews: Review[]) {
  const matches = new Map<string, { match: string; kept: number; lost: number; won: number }>();
  const seen: Contact[] = [];
  for (const { my, exchange: x } of reviews) {
    const id = x.match.trim();
    if (
      !id ||
      x.session !== 'match' ||
      !x.firstVolley ||
      x.outcome === 'unknown' ||
      seen.some((c) => sameRep(c, my))
    )
      continue;
    const tally = matches.get(id) ?? { match: id, kept: 0, lost: 0, won: 0 };
    if (tally.kept + tally.lost >= 10) continue;
    seen.push(my);
    if (x.outcome === 'winner') tally.won++;
    if (x.outcome === 'held' || x.outcome === 'winner') tally.kept++;
    else tally.lost++;
    matches.set(id, tally);
  }
  return [...matches.values()];
}
