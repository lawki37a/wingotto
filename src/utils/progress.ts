import type { BiomechanicsMetrics } from '../types/padel';
import type { CoachPlan, FaultId, StrokeId } from './coach';
import { getStroke } from './coach';

/**
 * Offline progress log: one small entry per analysed clip (no video), kept per stroke in
 * localStorage so the coach view can answer "was my main mistake last time fixed this time?".
 */

export interface ProgressMetrics {
  kneeLeftDeg: number | null;
  kneeRightDeg: number | null;
  elbowDeg: number | null;
  contactCm: number | null;
  shoulderTiltDeg: number | null;
}

export interface ProgressEntry {
  id: string;
  /** ISO timestamp of the analysis */
  createdAt: string;
  stroke: StrokeId;
  clipName: string | null;
  proClipName: string | null;
  mainFault: FaultId | null;
  mainFaultText: string | null;
  cues: string[];
  drill: string;
  severities: Partial<Record<FaultId, number>>;
  metrics: ProgressMetrics;
}

export type ProgressVerdict = 'fixed' | 'better' | 'same' | 'worse' | 'unknown';

export interface ProgressComparison {
  previous: ProgressEntry;
  fault: FaultId;
  faultText: string;
  verdict: ProgressVerdict;
}

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const PROGRESS_STORAGE_KEY = 'wingotto.progress.v1';
export const MAX_ENTRIES_PER_STROKE = 30;

export function toProgressMetrics(m: BiomechanicsMetrics): ProgressMetrics {
  return {
    kneeLeftDeg: m.leftKneeBend,
    kneeRightDeg: m.rightKneeBend,
    elbowDeg: m.racketElbowAngle,
    contactCm: m.contactPointCm,
    shoulderTiltDeg: m.shoulderTilt,
  };
}

export function createProgressEntry(
  plan: CoachPlan,
  metrics: BiomechanicsMetrics,
  clipName: string | null,
  proClipName: string | null,
  now: Date = new Date()
): ProgressEntry {
  const main = plan.cues[0] ?? null;
  return {
    id: `${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: now.toISOString(),
    stroke: plan.stroke,
    clipName,
    proClipName,
    mainFault: main?.faultId ?? null,
    mainFaultText: main?.text ?? null,
    cues: plan.cues.map((c) => c.text),
    drill: plan.drill,
    severities: plan.severities,
    metrics: toProgressMetrics(metrics),
  };
}

function getDefaultStore(): KeyValueStore | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadProgress(store: KeyValueStore | null = getDefaultStore()): ProgressEntry[] {
  if (!store) return [];
  try {
    const raw = store.getItem(PROGRESS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as ProgressEntry[]) : [];
  } catch {
    return [];
  }
}

/** Newest first, for one stroke. */
export function entriesForStroke(entries: ProgressEntry[], stroke: StrokeId): ProgressEntry[] {
  return entries
    .filter((e) => e.stroke === stroke)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Adds an entry and trims each stroke to its newest MAX_ENTRIES_PER_STROKE. Returns the new list. */
export function saveProgressEntry(
  entry: ProgressEntry,
  store: KeyValueStore | null = getDefaultStore()
): ProgressEntry[] {
  const all = [entry, ...loadProgress(store).filter((e) => e.id !== entry.id)];
  const kept: ProgressEntry[] = [];
  const counts = new Map<StrokeId, number>();
  for (const e of all.sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    const n = counts.get(e.stroke) ?? 0;
    if (n >= MAX_ENTRIES_PER_STROKE) continue;
    counts.set(e.stroke, n + 1);
    kept.push(e);
  }
  if (store) {
    try {
      store.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(kept));
    } catch {
      // Storage full or blocked (private mode): progress just isn't kept
    }
  }
  return kept;
}

/**
 * Compares the current analysis with the previous one of the same stroke, on the previous
 * clip's main mistake. Severity <= 0 means within the pro's range.
 */
export function compareWithPrevious(
  current: CoachPlan,
  previous: ProgressEntry | undefined
): ProgressComparison | null {
  if (!previous || !previous.mainFault || previous.stroke !== current.stroke) return null;
  const fault = previous.mainFault;
  const before = previous.severities[fault];
  const now = current.severities[fault];
  let verdict: ProgressVerdict = 'unknown';
  if (typeof before === 'number' && typeof now === 'number') {
    if (now <= 0) verdict = 'fixed';
    else if (now < before - 0.15) verdict = 'better';
    else if (now > before + 0.15) verdict = 'worse';
    else verdict = 'same';
  }
  return { previous, fault, faultText: previous.mainFaultText ?? fault, verdict };
}

export function strokeLabel(stroke: StrokeId): string {
  return getStroke(stroke).label;
}
