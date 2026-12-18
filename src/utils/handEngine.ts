import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { HAND_MODEL_URL, resolveAppAssetUrl } from './offlineStatus';

/** MediaPipe hand landmark index of the index-finger base knuckle */
export const INDEX_FINGER_MCP = 5;

let handPromise: Promise<HandLandmarker | null> | null = null;

function loadHandLandmarker(): Promise<HandLandmarker | null> {
  if (handPromise) return handPromise;
  handPromise = (async () => {
    try {
      const vision = await FilesetResolver.forVisionTasks(
        resolveAppAssetUrl('mediapipe/wasm', window.location.href)
      );
      const options = (delegate: 'GPU' | 'CPU') => ({
        baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate },
        runningMode: 'IMAGE' as const,
        numHands: 1,
        minHandDetectionConfidence: 0.3,
        minHandPresenceConfidence: 0.3,
      });
      try {
        return await HandLandmarker.createFromOptions(vision, options('GPU'));
      } catch {
        return await HandLandmarker.createFromOptions(vision, options('CPU'));
      }
    } catch {
      handPromise = null;
      return null;
    }
  })();
  return handPromise;
}

/**
 * Finds the index-finger base knuckle in a photo. Returns pixel coordinates, or null when no
 * hand is found (the user can then tap it by hand).
 */
export async function detectIndexKnuckle(
  image: HTMLImageElement
): Promise<{ x: number; y: number } | null> {
  const landmarker = await loadHandLandmarker();
  if (!landmarker) return null;
  try {
    const result = landmarker.detect(image);
    const hand = result.landmarks?.[0];
    const knuckle = hand?.[INDEX_FINGER_MCP];
    if (!knuckle) return null;
    return { x: knuckle.x * image.naturalWidth, y: knuckle.y * image.naturalHeight };
  } catch {
    return null;
  }
}
