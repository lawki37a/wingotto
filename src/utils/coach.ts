import type { BiomechanicsMetrics } from '../types/padel';

/**
 * Stroke-aware coaching: turns the you-vs-pro metric differences at contact into
 * at most 3 ranked, plain-language cues plus one drill for the next session.
 */

export type StrokeId = 'forehand-volley' | 'backhand-volley' | 'bandeja-vibora' | 'bajada' | 'smash';

export type ContactStyle = 'volley' | 'overhead';

export interface StrokeInfo {
  id: StrokeId;
  label: string;
  contactStyle: ContactStyle;
}

export const STROKES: StrokeInfo[] = [
  { id: 'forehand-volley', label: 'Vorhandvolley', contactStyle: 'volley' },
  { id: 'backhand-volley', label: 'Rückhandvolley', contactStyle: 'volley' },
  { id: 'bandeja-vibora', label: 'Bandeja / Víbora', contactStyle: 'overhead' },
  { id: 'bajada', label: 'Bajada', contactStyle: 'volley' },
  { id: 'smash', label: 'Smash', contactStyle: 'overhead' },
];

export function getStroke(id: StrokeId): StrokeInfo {
  return STROKES.find((s) => s.id === id) ?? STROKES[0];
}

export type FaultId =
  | 'upright'
  | 'late-contact'
  | 'big-swing'
  | 'arm-cramped'
  | 'arm-not-extended'
  | 'face-closed'
  | 'face-open'
  | 'shoulders-flat'
  | 'leaning';

export interface CoachCue {
  faultId: FaultId;
  /** Short instruction in plain language */
  text: string;
  /** Why it matters, one sentence */
  why: string;
  /** 0..1+, how far off the pro the player is relative to the tolerance */
  severity: number;
}

export interface CoachPlan {
  stroke: StrokeId;
  /** Sorted by severity, at most 3. Empty when nothing needs fixing or data is missing. */
  cues: CoachCue[];
  /** One concrete drill / focus cue for the next training */
  drill: string;
  /** True when both clips gave enough pose data to compare */
  hasData: boolean;
  /** Severity of every checked fault, so progress can compare the same fault later */
  severities: Partial<Record<FaultId, number>>;
}

interface Check {
  faultId: FaultId;
  /** Returns how far beyond tolerance the player is (<=0 = fine), or null if not measurable */
  measure: (my: BiomechanicsMetrics, pro: BiomechanicsMetrics) => number | null;
}

const diff = (a: number | null, b: number | null) => (a === null || b === null ? null : a - b);

/** Excess beyond a tolerance, scaled so 1.0 = one tolerance-width past the limit. */
function excess(value: number | null, tolerance: number): number | null {
  if (value === null) return null;
  return (value - tolerance) / tolerance;
}

const CHECKS: Record<FaultId, Check> = {
  upright: { faultId: 'upright', measure: (m, p) => excess(diff(m.kneeBend, p.kneeBend), 10) },
  'late-contact': {
    faultId: 'late-contact',
    measure: (m, p) => {
      const d = diff(p.contactPointCm, m.contactPointCm);
      return excess(d, 8);
    },
  },
  'big-swing': {
    faultId: 'big-swing',
    measure: (m, p) => excess(diff(m.racketElbowAngle, p.racketElbowAngle), 14),
  },
  'arm-cramped': {
    faultId: 'arm-cramped',
    measure: (m, p) => excess(diff(p.racketElbowAngle, m.racketElbowAngle), 18),
  },
  'arm-not-extended': {
    faultId: 'arm-not-extended',
    measure: (m, p) => excess(diff(p.racketElbowAngle, m.racketElbowAngle), 12),
  },
  'face-closed': {
    faultId: 'face-closed',
    measure: (m, p) => excess(diff(p.racketOrientationDeg, m.racketOrientationDeg), 14),
  },
  'face-open': {
    faultId: 'face-open',
    measure: (m, p) => excess(diff(m.racketOrientationDeg, p.racketOrientationDeg), 14),
  },
  'shoulders-flat': {
    faultId: 'shoulders-flat',
    measure: (m, p) => excess(diff(p.shoulderTilt, m.shoulderTilt), 8),
  },
  leaning: {
    faultId: 'leaning',
    measure: (m, p) => excess(diff(m.shoulderTilt, p.shoulderTilt), 8),
  },
};

/** Which faults matter for each stroke, in priority order (ties keep this order). */
const STROKE_CHECKS: Record<StrokeId, FaultId[]> = {
  'forehand-volley': ['late-contact', 'big-swing', 'upright', 'face-closed', 'leaning', 'arm-cramped'],
  'backhand-volley': ['late-contact', 'big-swing', 'upright', 'face-closed', 'leaning', 'arm-cramped'],
  'bandeja-vibora': ['late-contact', 'arm-not-extended', 'shoulders-flat', 'face-open', 'upright'],
  bajada: ['late-contact', 'upright', 'big-swing', 'face-open', 'arm-cramped'],
  smash: ['arm-not-extended', 'late-contact', 'shoulders-flat', 'upright'],
};

/** Plain-language text per fault, with optional per-stroke wording. */
const CUE_TEXT: Record<FaultId, { text: string; why: string; byStroke?: Partial<Record<StrokeId, string>> }> = {
  upright: {
    text: 'Tiefer in die Knie gehen',
    why: 'Kraft und Stabilität kommen aus den Beinen, dann muss der Arm weniger arbeiten.',
    byStroke: {
      bajada: 'Vor der Bajada tiefer laden und aus den Beinen nach vorn kommen',
      smash: 'Vor dem Absprung mehr in die Knie gehen',
    },
  },
  'late-contact': {
    text: 'Ball früher treffen, weiter vor dem Körper',
    why: 'Ein Treffpunkt vor dem Körper gibt dir Kontrolle über Richtung und Tempo.',
    byStroke: {
      'bandeja-vibora': 'Ball vor der vorderen Schulter treffen, nicht über dem Kopf',
      smash: 'Ball leicht vor dem Körper treffen, nicht hinter dem Kopf',
    },
  },
  'big-swing': {
    text: 'Kürzerer Schwung, Ellbogen näher am Körper',
    why: 'Am Netz bleibt keine Zeit für Ausholen: ein kompakter Block ist sicherer.',
    byStroke: {
      'forehand-volley': 'Kürzerer Schwung beim Volley: blocken statt schlagen',
      'backhand-volley': 'Kürzerer Schwung beim Volley: blocken statt schlagen',
    },
  },
  'arm-cramped': {
    text: 'Mehr Abstand zwischen Arm und Körper',
    why: 'Mit etwas Platz kannst du den Schläger frei führen und wirst nicht eingeklemmt.',
  },
  'arm-not-extended': {
    text: 'Arm im Treffpunkt weiter strecken',
    why: 'Ein gestreckter Arm trifft den Ball am höchsten Punkt und gibt dir mehr Winkel.',
    byStroke: {
      smash: 'Arm ganz strecken und den Ball am höchsten Punkt treffen',
      'bandeja-vibora': 'Arm höher strecken, Ball über der Schulter treffen',
    },
  },
  'face-closed': {
    text: 'Schlägerfläche leicht öffnen',
    why: 'Eine leicht offene Fläche hält den Volley flach und mit Slice im Spiel.',
  },
  'face-open': {
    text: 'Schlägerfläche im Treffpunkt etwas schließen',
    why: 'Zu offen fliegt der Ball hoch und langsam zurück.',
    byStroke: { 'bandeja-vibora': 'Fläche weniger offen, mehr seitlich durch den Ball' },
  },
  'shoulders-flat': {
    text: 'Seitlich stellen, vordere Schulter zum Ball',
    why: 'Die Schulterdrehung bringt Kraft und Kontrolle in Überkopfschläge.',
  },
  leaning: {
    text: 'Schultern ruhiger halten, nicht zur Seite kippen',
    why: 'Ein stabiler Oberkörper macht den Treffpunkt wiederholbar.',
  },
};

const DRILLS: Record<StrokeId, Partial<Record<FaultId, string>> & { default: string }> = {
  'forehand-volley': {
    'late-contact': 'Wand-Volleys: 3 × 20 Volleys gegen die Wand, Schläger schon vor dem Körper bereit. Fokus: „Treffen, bevor der Ball den Körper erreicht.“',
    'big-swing': 'Rücken-an-Glas-Volleys: mit dem Rücken 1 m vor der Scheibe stehen, der Partner füttert 30 Bälle. Fokus: „Nur blocken, kein Ausholen.“',
    upright: 'Tiefe Volleys: Partner füttert 20 Bälle auf Kniehöhe. Fokus: „Knie runter, nicht den Schläger.“',
    'face-closed': 'Slice-Volleys auf Ziel: 20 Volleys ins hintere Drittel, Fläche leicht offen. Fokus: „Unter den Ball schneiden, flach halten.“',
    default: 'Volley-Ketten: 3 × 2 Minuten Volley-Volley mit dem Partner am Netz. Fokus: „Kurz, ruhig, vor dem Körper.“',
  },
  'backhand-volley': {
    'late-contact': 'Wand-Volleys Rückhand: 3 × 20, Schläger früh vor dem Körper. Fokus: „Ellbogen vor, Treffpunkt vor.“',
    'big-swing': 'Rücken-an-Glas-Volleys Rückhand: 30 Bälle, kein Ausholen. Fokus: „Blocken mit kurzem Slice.“',
    upright: 'Tiefe Rückhand-Volleys: 20 Bälle auf Kniehöhe. Fokus: „Mit den Beinen runter.“',
    'face-closed': 'Rückhand-Slice-Volleys: 20 Bälle ins hintere Drittel, Fläche leicht offen. Fokus: „Kurz unter den Ball schneiden.“',
    default: 'Volley-Ketten Rückhand: 3 × 2 Minuten. Fokus: „Kurz, ruhig, vor dem Körper.“',
  },
  'bandeja-vibora': {
    'late-contact': 'Bandeja aus dem Seitschritt: 20 Lobs, der Partner füttert. Fokus: „Ball vor der vorderen Schulter treffen.“',
    'arm-not-extended': 'Schattenschläge: 3 × 10 Bandejas ohne Ball, Arm im Treffpunkt ganz hoch. Danach 20 gefütterte Bälle.',
    'shoulders-flat': 'Seitlich zurücklaufen: 15 Lobs, nach jedem Lob mit Kreuzschritt seitlich zurück. Fokus: „Freie Hand zeigt zum Ball.“',
    default: 'Bandeja-Serien: 3 × 10 gefütterte Lobs auf die Rückhandseite. Fokus: „Seitlich, hoch, kontrolliert.“',
  },
  bajada: {
    'late-contact': 'Bajada nach Glas-Abpraller: 20 Bälle, früh hinter den Ball laufen. Fokus: „Ball vor dem Körper abholen.“',
    upright: 'Bajada mit Ausfallschritt: 15 Bälle aus dem Glas, tief laden. Fokus: „Aus den Beinen nach vorn.“',
    default: 'Bajada-Serie: 3 × 10 Bälle aus der hinteren Scheibe. Fokus: „Geduld, dann nach vorn durchziehen.“',
  },
  smash: {
    'arm-not-extended': 'Smash am höchsten Punkt: 20 hohe Lobs, Ball mit gestrecktem Arm treffen. Fokus: „Ganz lang machen.“',
    'late-contact': 'Smash-Positionierung: 15 Lobs, früh hinter den Ball laufen. Fokus: „Ball vor dem Kopf treffen.“',
    'shoulders-flat': 'Seitstellung vor dem Smash: 15 Lobs, freie Hand zeigt zum Ball. Fokus: „Erst drehen, dann schlagen.“',
    default: 'Smash-Serie: 3 × 8 Lobs, die Hälfte davon als Smash por tres. Fokus: „Seitlich, hoch, vor dem Körper.“',
  },
};

export const MAX_CUES = 3;

/**
 * Builds the coach view for one comparison: up to 3 ranked cues and one drill.
 */
export function buildCoachPlan(
  stroke: StrokeId,
  my: BiomechanicsMetrics,
  pro: BiomechanicsMetrics
): CoachPlan {
  const order = STROKE_CHECKS[stroke];
  const severities: Partial<Record<FaultId, number>> = {};
  const found: CoachCue[] = [];
  let measured = 0;

  for (const faultId of order) {
    const sev = CHECKS[faultId].measure(my, pro);
    if (sev === null) continue;
    measured += 1;
    severities[faultId] = Number(sev.toFixed(2));
    if (sev > 0) {
      const t = CUE_TEXT[faultId];
      found.push({ faultId, text: t.byStroke?.[stroke] ?? t.text, why: t.why, severity: sev });
    }
  }

  // Bigger mistakes first; equal ones keep the stroke's priority order (sort is stable)
  found.sort((a, b) => b.severity - a.severity);
  const cues = found.slice(0, MAX_CUES);
  const drills = DRILLS[stroke];
  const drill = (cues[0] && drills[cues[0].faultId]) || drills.default;

  return { stroke, cues, drill, hasData: measured >= 2, severities };
}
