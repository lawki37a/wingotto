import type { BiomechanicsMetrics, CueTone } from '../types/padel';

export type PhaseId = 'ready' | 'backswing' | 'contact' | 'finish';

export const PHASES: { id: PhaseId; label: string; hint: string }[] = [
  { id: 'ready', label: 'Ready', hint: 'Split step / waiting for the ball' },
  { id: 'backswing', label: 'Backswing', hint: 'Racket furthest back' },
  { id: 'contact', label: 'Contact', hint: 'Racket meets the ball' },
  { id: 'finish', label: 'Finish', hint: 'End of the follow-through' },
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

/**
 * Plain-language comparison of you vs the pro at one stroke phase. Each phase looks at the
 * measurement that matters most at that moment.
 */
export function comparePhase(
  phase: PhaseId,
  my: PhaseMark | null,
  pro: PhaseMark | null
): PhaseVerdict {
  if (!my || !pro) {
    return {
      headline: !my && !pro ? 'Mark this moment on both videos' : `Mark this moment on ${my ? 'the pro' : 'your'} video`,
      tone: 'neutral',
    };
  }
  const m = my.metrics;
  const p = pro.metrics;

  switch (phase) {
    case 'ready': {
      const knee = diff(m.kneeBend, p.kneeBend);
      if (knee === null) return { headline: 'Legs not visible', tone: 'neutral' };
      if (knee > 10) return { headline: `${knee}° more upright than the pro. Get lower before the ball comes`, tone: 'adjust' };
      if (knee < -15) return { headline: `${-knee}° lower than the pro. You may be too deep to push off quickly`, tone: 'adjust' };
      return { headline: 'Ready height matches the pro', tone: 'good' };
    }
    case 'backswing': {
      const elbow = diff(m.racketElbowAngle, p.racketElbowAngle);
      if (elbow === null) return { headline: 'Racket arm not visible', tone: 'neutral' };
      if (elbow > 15) return { headline: `Arm ${elbow}° straighter than the pro. Shorten the backswing`, tone: 'adjust' };
      if (elbow < -20) return { headline: `Arm ${-elbow}° more bent than the pro. Give yourself more room`, tone: 'adjust' };
      return { headline: 'Backswing size matches the pro', tone: 'good' };
    }
    case 'contact': {
      const reach = diff(m.contactPointCm, p.contactPointCm);
      if (reach !== null && reach < -10) {
        return { headline: `Contact ${-reach} cm further back than the pro. Meet the ball earlier`, tone: 'adjust' };
      }
      if (m.racketOrientation && p.racketOrientation && m.racketOrientation !== p.racketOrientation) {
        return {
          headline: `Racket face ${m.racketOrientation.toLowerCase()}, pro is ${p.racketOrientation.toLowerCase()}`,
          tone: 'adjust',
        };
      }
      const knee = diff(m.kneeBend, p.kneeBend);
      if (knee !== null && knee > 12) {
        return { headline: `Standing ${knee}° taller than the pro at contact. Stay down through the ball`, tone: 'adjust' };
      }
      if (reach === null && knee === null) return { headline: 'Body not visible', tone: 'neutral' };
      return { headline: 'Contact position matches the pro', tone: 'good' };
    }
    case 'finish': {
      const tilt = diff(m.shoulderTilt, p.shoulderTilt);
      const knee = diff(m.kneeBend, p.kneeBend);
      if (tilt !== null && tilt > 8) {
        return { headline: `Shoulders ${tilt}° more tilted than the pro. You may be losing balance`, tone: 'adjust' };
      }
      if (knee !== null && knee > 12) {
        return { headline: 'Popping up early. Stay low until the finish', tone: 'adjust' };
      }
      if (tilt === null && knee === null) return { headline: 'Body not visible', tone: 'neutral' };
      return { headline: 'Balanced finish like the pro', tone: 'good' };
    }
  }
}

/**
 * Picks the phase marks that are set on both clips, so you can step through them together.
 */
export function phasesMarkedOnBoth(my: PhaseMarks, pro: PhaseMarks): PhaseId[] {
  return PHASES.map((p) => p.id).filter((id) => my[id] !== null && pro[id] !== null);
}
