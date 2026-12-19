import type { PairResult } from './practice';
import type { BiomechanicsMetrics } from '../types/padel';
import type { CoachPlan, StrokeId } from './coach';
import { getStroke } from './coach';
import { baseline, sameRep, validReview, type Review } from './review';

export interface ProgressEntry {
  id: string;
  createdAt: string;
  stroke: StrokeId;
  clipName: string | null;
  proClipName: string | null;
  cues: string[];
  drill: string;
  metrics: {
    kneeLeftDeg: number | null;
    kneeRightDeg: number | null;
    elbowDeg: number | null;
    contactCm: number | null;
    shoulderTiltDeg: number | null;
  };
  // Older local entries stay readable, but cannot be reclassified as confirmed.
  review?: Review;
  reason?: string;
  pairs?: PairResult[];
}
export type VerifiedEntry = ProgressEntry & { review: Review };
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
export const PROGRESS_STORAGE_KEY = 'wingotto.progress.v1';
export const MAX_ENTRIES_PER_STROKE = 150;

export function createProgressEntry(
  plan: CoachPlan,
  m: BiomechanicsMetrics,
  clipName: string | null,
  proClipName: string | null,
  now = new Date(),
  review?: Review
): ProgressEntry {
  return {
    id: now.getTime().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
    createdAt: now.toISOString(),
    stroke: plan.stroke,
    clipName,
    proClipName,
    cues: plan.hasData && plan.cue ? [plan.cue] : [],
    drill: plan.drill,
    reason: plan.reason,
    review,
    pairs: plan.pairTest ? [] : undefined,
    metrics: {
      kneeLeftDeg: m.leftKneeBend,
      kneeRightDeg: m.rightKneeBend,
      elbowDeg: m.racketElbowAngle,
      contactCm: m.contactPointCm,
      shoulderTiltDeg: m.shoulderTilt,
    },
  };
}

function getDefaultStore(): KeyValueStore | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadProgress(store = getDefaultStore()): ProgressEntry[] {
  try {
    const raw = JSON.parse(store?.getItem(PROGRESS_STORAGE_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((e) => e?.id && e.stroke && e.createdAt) : [];
  } catch {
    return [];
  }
}

export function entriesForStroke(entries: ProgressEntry[], stroke: StrokeId): VerifiedEntry[] {
  return entries
    .filter((e): e is VerifiedEntry => e.stroke === stroke && !!e.review)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Explicit saves only. Re-marking a contact updates the same rep, even with a new reference. */
export function saveProgressEntry(entry: VerifiedEntry, store = getDefaultStore()): ProgressEntry[] | null {
  if (!store || !validReview(entry.review, entry.stroke) || !entry.cues.length) return null;
  const old = loadProgress(store);
  const duplicate = old.find((e) => e.review && sameRep(e.review.my, entry.review.my));
  const saved = duplicate
    ? {
        ...entry,
        id: duplicate.id,
        createdAt: duplicate.createdAt,
        pairs: entry.pairs && duplicate.cues[0] === entry.cues[0] ? (duplicate.pairs ?? []) : entry.pairs,
      }
    : entry;
  const counts = new Map<string, number>();
  const all = [saved, ...old.filter((e) => e.id !== saved.id)].filter((e) => {
    const count = counts.get(e.stroke) ?? 0;
    counts.set(e.stroke, count + 1);
    return count < MAX_ENTRIES_PER_STROKE;
  });
  try {
    store.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(all));
    return all;
  } catch {
    return null;
  }
}

export function compareWithPrevious(current: VerifiedEntry, history: VerifiedEntry[]) {
  const key = baseline(current.review);
  if (!key) return null;
  return history.filter(
    (e) =>
      e.stroke === current.stroke && !sameRep(current.review.my, e.review.my) && baseline(e.review) === key
  );
}

export function strokeLabel(stroke: StrokeId): string {
  return getStroke(stroke).label;
}

export function recordPractice(
  id: string,
  pairs: PairResult[],
  store = getDefaultStore()
): ProgressEntry[] | null {
  if (!store || pairs.length > 20) return null;
  const all = loadProgress(store);
  const target = all.find((e) => e.id === id);
  if (!target?.review || !target.pairs) return null;
  target.pairs = pairs;
  try {
    store.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(all));
    return all;
  } catch {
    return null;
  }
}
