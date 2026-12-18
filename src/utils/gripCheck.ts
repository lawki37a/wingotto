import type { Handedness } from '../types/padel';

export interface Point {
  x: number;
  y: number;
}

export interface GripReading {
  /** Bevel 1..8 under the index-finger base knuckle (1 = top edge of the handle) */
  bevel: number;
  /** Angle of the knuckle around the handle, clockwise from the top for right-handers */
  angleDeg: number;
  gripName: string;
  isContinental: boolean;
  advice: string;
}

const GRIP_BY_BEVEL: Record<number, string> = {
  1: 'Eastern backhand',
  2: 'Continental',
  3: 'Eastern forehand',
  4: 'Semi-western',
  5: 'Western',
  6: 'Extreme western',
  7: 'Extreme backhand',
  8: 'Extreme backhand',
};

/**
 * Reads the grip with the bevel system, from a photo taken looking straight at the butt cap
 * with the racket face vertical (edge pointing up).
 *
 * Bevel 1 is the top edge. For a right-hander the bevels count clockwise as you look at the
 * butt cap; for a left-hander they count anti-clockwise. The bevel under the base knuckle of
 * the index finger names the grip. Padel players use the continental grip (bevel 2) for almost
 * every shot.
 *
 * Coordinates are in pixels (or any unit with equal x and y scale), y pointing down.
 */
export function readGrip(
  buttCapCentre: Point,
  indexKnuckle: Point,
  handedness: Handedness,
  mirrored = false
): GripReading | null {
  let dx = indexKnuckle.x - buttCapCentre.x;
  const dy = indexKnuckle.y - buttCapCentre.y;
  if (Math.hypot(dx, dy) < 1e-6) return null;
  if (mirrored) dx = -dx;
  if (handedness === 'left') dx = -dx;

  // Clockwise angle from straight up (screen y points down)
  let angleDeg = (Math.atan2(dx, -dy) * 180) / Math.PI;
  if (angleDeg < 0) angleDeg += 360;

  const bevel = (Math.floor(((angleDeg + 22.5) % 360) / 45) % 8) + 1;
  const gripName = GRIP_BY_BEVEL[bevel];
  const isContinental = bevel === 2;

  let advice: string;
  if (isContinental) {
    advice = 'Continental, the grip pros use for volleys, bandejas, viboras and smashes. Keep it.';
  } else if (bevel === 1) {
    advice =
      'Slightly too far toward the backhand. Turn the racket a little so the knuckle sits one bevel round, on the continental.';
  } else if (bevel === 3 || bevel === 4) {
    advice =
      'A forehand grip. It closes the face on volleys and backhands. Turn the knuckle back one or two bevels toward the top edge to reach continental.';
  } else {
    advice =
      'Far from the continental grip. Start again with the racket edge up and shake hands with the handle, so the V between thumb and index sits on the top edge.';
  }

  return { bevel, angleDeg: Math.round(angleDeg), gripName, isContinental, advice };
}
