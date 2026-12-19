import type { BiomechanicsMetrics, CueTone } from '../types/padel';

export type PhaseId = 'ready' | 'backswing' | 'contact' | 'finish';

export const PHASES: { id: PhaseId; label: string; hint: string }[] = [
  { id: 'ready', label: 'Bereit', hint: 'Vor dem Zuspiel' },
  { id: 'backswing', label: 'Ausholen', hint: 'Schläger am weitesten hinten' },
  { id: 'contact', label: 'Kontakt', hint: 'Ball am Schläger' },
  { id: 'finish', label: 'Ende', hint: 'Nach dem Ausschwingen' },
];

export interface PhaseMark {
  timeSec: number;
  metrics: BiomechanicsMetrics;
}

export type PhaseMarks = Record<PhaseId, PhaseMark | null>;

export const EMPTY_PHASE_MARKS: PhaseMarks = {
  ready: null,
  backswing: null,
  contact: null,
  finish: null,
};

export interface PhaseVerdict {
  headline: string;
  tone: CueTone;
}

function diff(a: number | null, b: number | null): number | null {
  return a !== null && b !== null ? a - b : null;
}

// A phase marker supports a descriptive comparison, not a technical diagnosis.
export function comparePhase(phase: PhaseId, my: PhaseMark | null, pro: PhaseMark | null): PhaseVerdict {
  if (!my || !pro) return { headline: 'Markiere dieselbe Phase in beiden Videos.', tone: 'neutral' };
  const features = {
    ready: ['Kniewinkel', 'kneeBend', '°'],
    backswing: ['Ellbogenwinkel', 'racketElbowAngle', '°'],
    contact: ['Handgelenk vor Schulter (geschätzt)', 'contactPointCm', ' cm'],
    finish: ['Schulterneigung', 'shoulderTilt', '°'],
  } as const;
  const [label, key, unit] = features[phase];
  const delta = diff(my.metrics[key], pro.metrics[key]);
  return {
    headline:
      delta === null ? 'Nicht sichtbar' : label + ' · Differenz ' + (delta > 0 ? '+' : '') + delta + unit,
    tone: 'neutral',
  };
}

/**
 * Picks the phase marks that are set on both clips, so you can step through them together.
 */
export function phasesMarkedOnBoth(my: PhaseMarks, pro: PhaseMarks): PhaseId[] {
  return PHASES.map((p) => p.id).filter((id) => my[id] !== null && pro[id] !== null);
}
