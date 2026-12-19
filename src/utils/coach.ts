import { hasEvidence, type Exchange, newExchange } from './review';
import type { BiomechanicsMetrics } from '../types/padel';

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

export interface CoachPlan {
  stroke: StrokeId;
  hasData: boolean;
  cue: string;
  reason: string;
  drill: string;
  pairTest: boolean;
}

/** Coach a decision reported in the rally. A pose alone cannot diagnose timing or racket angle. */
export function buildCoachPlan(
  stroke: StrokeId,
  my: BiomechanicsMetrics,
  reference: BiomechanicsMetrics | null,
  x: Exchange = newExchange()
): CoachPlan {
  const hasData = hasEvidence(my) && (!reference || hasEvidence(reference));
  const plan = (cue: string, reason: string, drill: string, pairTest = false) => ({
    stroke,
    hasData,
    cue,
    reason,
    drill,
    pairTest,
  });
  if (!hasData) return plan('', '', '');
  const volley = stroke.endsWith('-volley');
  const side = stroke === 'backhand-volley' ? 'Rückhand' : 'Vorhand';
  const drill =
    '2 × 10 Ballpaare. Erst wie gewohnt, dann mit dem Fokus. Zweiter Ball frei auf beide Seiten. Zähle, wie oft du bei der Antwort bereit bist und den zweiten Volley ins Feld spielst.';
  if (x.before?.ready === 'moving') {
    return plan(
      'Beim gegnerischen Schlag für beide Seiten bereit sein.',
      'Du hast markiert, dass du beim Zuspiel noch unterwegs warst.',
      'Lass dir zehn Bälle in wechselnde Richtungen spielen. Stoppe das Video beim gegnerischen Kontakt. Wie oft kannst du in beide Richtungen starten?'
    );
  }
  if (volley && x.reply?.ready === 'moving') {
    return plan(
      'Nach dem Volley den Schläger wieder vor den Körper bringen.',
      'Du warst laut deiner Markierung bei der Antwort noch in Bewegung.',
      drill,
      true
    );
  }
  if (volley && x.height === 'low') {
    return plan(
      'Gib dem tiefen Volley Höhe über dem Netz.',
      x.intent === 'attack'
        ? 'Du hast unter Netzhöhe angegriffen. Probiere einen kontrollierten Ball.'
        : 'Du hast einen tiefen Ball markiert. Prüfe, wie oft die Gegner danach nach oben spielen.',
      '10 tiefe Zuspiele auf die ' +
        side +
        '. Spiele mit Reserve über das Netz und zähle, wie oft ihr nach der Antwort vorne bleibt.'
    );
  }
  if (volley && x.pace === 'fast') {
    return plan(
      'Wenn die Mitte frei ist, blocke dorthin. Schläger wieder nach vorn.',
      'Du hast einen schnellen Ball auf die ' +
        side +
        ' markiert. Teste, ob du das Tempo für die Platzierung nutzen kannst.',
      drill,
      true
    );
  }
  if (volley && x.height === 'high') {
    return plan(
      'Prüfe vor dem Angriff, wo die Lücke ist.',
      'Bei diesem höheren Ball kannst du Platzierung und Kontrolle vergleichen.',
      '10 hohe Zuspiele auf die ' +
        side +
        '. Wähle vor dem Schlag eine freie Zone. Zähle Treffer mit kontrollierter Anschlussposition.'
    );
  }
  if (volley)
    return plan(
      'Achte auf deine Bereitschaft beim nächsten gegnerischen Kontakt.',
      'Vergleiche zwei erste Volleys auf der ' + side + '. Bei welchem bleibst du vorne?',
      drill,
      true
    );
  if (stroke === 'bajada')
    return plan(
      'Schaffe nach der Scheibe Platz zum Ball.',
      'Vergleiche deinen Abstand bei zwei ähnlichen Abprallern.',
      'Spiele 10 Bälle nach der Rückwand auf ein tiefes Ziel. Zähle Treffer, nach denen du wieder bereit bist.'
    );
  if (stroke === 'smash')
    return plan(
      'Entscheide vor dem Schlag, ob der Lob kurz genug für den Angriff ist.',
      'Vergleiche kurze und tiefe Lobs getrennt.',
      'Lass dir 10 unterschiedliche Lobs spielen. Sage Angriff oder Kontrolle an und prüfe das Ergebnis mit dem Trainer.'
    );
  return plan(
    'Nach dem Überkopfball gemeinsam wieder nach vorne.',
    'Prüfe, wo ihr beide beim nächsten gegnerischen Schlag steht.',
    '10 Lobs, danach jeweils eine freie Antwort. Zähle, wie oft ihr eure Netzposition behaltet.'
  );
}
