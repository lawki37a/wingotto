import { FilesetResolver, ObjectDetector } from '@mediapipe/tasks-vision';
import type { RoiBox } from '../types/padel';
import { PERSON_MODEL_URL, resolveAppAssetUrl } from '../utils/offlineStatus';
import { mergeBoxes, type ScoredBox } from './follow';

/** Finds people anywhere in the frame, also small ones on the far side of the net. */

let detector: Promise<ObjectDetector> | null = null;
let canvas: HTMLCanvasElement | null = null;

export function loadPersonFinder(): Promise<ObjectDetector> {
  detector ??= (async () => {
    const vision = await FilesetResolver.forVisionTasks(
      resolveAppAssetUrl('mediapipe/wasm', window.location.href)
    );
    const create = (delegate: 'GPU' | 'CPU') =>
      ObjectDetector.createFromOptions(vision, {
        baseOptions: { modelAssetPath: PERSON_MODEL_URL, delegate },
        runningMode: 'IMAGE',
        categoryAllowlist: ['person'],
        scoreThreshold: 0.3,
        maxResults: 12,
      });
    return create('GPU').catch(() => create('CPU'));
  })();
  detector.catch(() => {
    detector = null;
  });
  return detector;
}

/**
 * The model shrinks its input to 320 px, so a far player would vanish in a full frame. The frame is
 * therefore also read in overlapping square tiles of half the frame height.
 */
export async function findPeople(frame: HTMLCanvasElement, area?: RoiBox, tiled = true): Promise<ScoredBox[]> {
  const model = await loadPersonFinder();
  const vw = frame.width;
  const vh = frame.height;
  const ax = (area?.x ?? 0) * vw;
  const ay = (area?.y ?? 0) * vh;
  const aw = (area?.width ?? 1) * vw;
  const ah = (area?.height ?? 1) * vh;
  const tiles = [{ x: ax, y: ay, w: aw, h: ah }];
  const side = Math.min(Math.max(vh, vw / 2) * 0.5, aw, ah);
  const cols = Math.max(1, Math.ceil((aw - side) / (side * 0.7)) + 1);
  const rows = Math.max(1, Math.ceil((ah - side) / (side * 0.7)) + 1);
  for (let r = 0; tiled && r < rows; r++)
    for (let c = 0; c < cols; c++)
      tiles.push({
        x: ax + (cols > 1 ? ((aw - side) * c) / (cols - 1) : 0),
        y: ay + (rows > 1 ? ((ah - side) * r) / (rows - 1) : 0),
        w: side,
        h: side,
      });

  canvas ??= document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  const found: ScoredBox[] = [];
  tiles.forEach((t, i) => {
    const scale = Math.min(1, 512 / Math.max(t.w, t.h));
    canvas!.width = Math.round(t.w * scale);
    canvas!.height = Math.round(t.h * scale);
    ctx.drawImage(frame, t.x, t.y, t.w, t.h, 0, 0, canvas!.width, canvas!.height);
    for (const d of model.detect(canvas!).detections) {
      const b = d.boundingBox;
      if (!b) continue;
      const x = t.x + b.originX / scale;
      const y = t.y + b.originY / scale;
      const w = b.width / scale;
      const h = b.height / scale;
      // A body cut by a tile border is seen whole in the next tile.
      const m = side * 0.015;
      const cut =
        i > 0 &&
        ((x < t.x + m && t.x > m) ||
          (x + w > t.x + t.w - m && t.x + t.w < vw - m) ||
          (y < t.y + m && t.y > m) ||
          (y + h > t.y + t.h - m && t.y + t.h < vh - m));
      if (cut) continue;
      found.push({ x: x / vw, y: y / vh, width: w / vw, height: h / vh, score: d.categories[0]?.score ?? 0 });
    }
  });
  return mergeBoxes(found);
}
