export const POSE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';

export const WASM_RELATIVE_FILES = [
  'mediapipe/wasm/vision_wasm_internal.js',
  'mediapipe/wasm/vision_wasm_internal.wasm',
  'mediapipe/wasm/vision_wasm_module_internal.js',
  'mediapipe/wasm/vision_wasm_module_internal.wasm',
] as const;

export interface OfflineCacheSnapshot {
  swActive: boolean;
  wasmCached: boolean;
  modelCached: boolean;
}

export type OfflineReadinessPhase =
  | 'checking'
  | 'caching'
  | 'offline-ready'
  | 'partial'
  | 'unsupported';

/**
 * Resolves a relative public asset path cleanly against a base URL (works for both root `/`
 * and GitHub Pages sub-paths like `https://user.github.io/padel-compare/`).
 */
export function resolveAppAssetUrl(relativePath: string, baseHref: string): string {
  const cleanRel = relativePath.replace(/^\/+/, '');
  const normalizedBase = baseHref.endsWith('/') ? baseHref : `${baseHref.replace(/[^/]*$/, '')}`;
  return new URL(cleanRel, normalizedBase).href;
}

/**
 * Derives the user-facing offline readiness phase from real service worker and Cache Storage signals.
 * Only returns `'offline-ready'` when the service worker, MediaPipe WASM, AND PoseLandmarker `.task`
 * model are all verified cached.
 */
export function deriveOfflineReadiness(
  snapshot: OfflineCacheSnapshot,
  isWarming: boolean,
  swSupported = true
): OfflineReadinessPhase {
  if (!swSupported) return 'unsupported';
  if (snapshot.swActive && snapshot.wasmCached && snapshot.modelCached) {
    return 'offline-ready';
  }
  if (isWarming) {
    return 'caching';
  }
  if (snapshot.swActive || snapshot.wasmCached || snapshot.modelCached) {
    return 'partial';
  }
  return 'checking';
}

export const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export const PERSON_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';
