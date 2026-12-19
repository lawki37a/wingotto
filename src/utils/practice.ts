export const RESULTS = {
  'ready-in': 'Bereit · drin',
  'ready-out': 'Bereit · Fehler',
  'moving-in': 'Unterwegs · drin',
  'moving-out': 'Unterwegs · Fehler',
  'first-error': 'Erster Volley misslungen',
};
export type PairResult = keyof typeof RESULTS;

export function countPairs(pairs: PairResult[]) {
  const firstErrors = pairs.filter((v) => v === 'first-error').length;
  return {
    attempts: pairs.length,
    replies: pairs.length - firstErrors,
    ready: pairs.filter((v) => v === 'ready-in' || v === 'ready-out').length,
    inPlay: pairs.filter((v) => v === 'ready-in' || v === 'moving-in').length,
    firstErrors,
  };
}
