import { useCallback, useEffect, useState } from 'react';
import {
  deriveOfflineReadiness,
  POSE_MODEL_URL,
  resolveAppAssetUrl,
  WASM_RELATIVE_FILES,
  type OfflineCacheSnapshot,
  type OfflineReadinessPhase,
} from '../utils/offlineStatus';

async function readCacheSnapshot(): Promise<OfflineCacheSnapshot> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('caches' in window)) {
    return { swActive: false, wasmCached: false, modelCached: false };
  }

  let swActive = false;
  let scopeHref = window.location.href;
  try {
    const reg = await navigator.serviceWorker.getRegistration('./');
    if (reg?.active) {
      swActive = true;
      scopeHref = reg.scope;
    } else if (navigator.serviceWorker.controller) {
      swActive = true;
    }
  } catch {
    swActive = false;
  }

  let wasmCached = false;
  let modelCached = false;

  try {
    const wasmResults = await Promise.all(
      WASM_RELATIVE_FILES.map((rel) => caches.match(resolveAppAssetUrl(rel, scopeHref)))
    );
    wasmCached = wasmResults.every(Boolean);
    const modelMatch = await caches.match(POSE_MODEL_URL);
    modelCached = Boolean(modelMatch);
  } catch {
    wasmCached = false;
    modelCached = false;
  }

  return { swActive, wasmCached, modelCached };
}

export function useOfflineReadiness(): {
  phase: OfflineReadinessPhase;
  snapshot: OfflineCacheSnapshot;
  warmNow: () => void;
} {
  const swSupported =
    typeof window !== 'undefined' && 'serviceWorker' in navigator && 'caches' in window;

  const [snapshot, setSnapshot] = useState<OfflineCacheSnapshot>({
    swActive: false,
    wasmCached: false,
    modelCached: false,
  });
  const [isWarming, setIsWarming] = useState<boolean>(swSupported);

  const sendWarmMessage = useCallback(async () => {
    if (!swSupported) return;
    setIsWarming(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const worker = reg.active ?? navigator.serviceWorker.controller;
      if (worker) {
        worker.postMessage({ type: 'WARM_OFFLINE_CACHE' });
      }
      const next = await readCacheSnapshot();
      setSnapshot(next);
      if (next.swActive && next.wasmCached && next.modelCached) {
        setIsWarming(false);
      }
    } catch {
      setIsWarming(false);
    }
  }, [swSupported]);

  useEffect(() => {
    if (!swSupported) return;

    let cancelled = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const handleMessage = (event: MessageEvent) => {
      const data = event.data;
      if (data?.type === 'OFFLINE_STATUS' && data.payload && !cancelled) {
        const next: OfflineCacheSnapshot = {
          swActive: Boolean(data.payload.swActive),
          wasmCached: Boolean(data.payload.wasmCached),
          modelCached: Boolean(data.payload.modelCached),
        };
        setSnapshot(next);
        setIsWarming(false);
      }
    };

    navigator.serviceWorker.addEventListener('message', handleMessage);

    (async () => {
      const initial = await readCacheSnapshot();
      if (cancelled) return;
      setSnapshot(initial);

      if (initial.swActive && initial.wasmCached && initial.modelCached) {
        setIsWarming(false);
        return;
      }

      try {
        const reg = await navigator.serviceWorker.ready;
        if (cancelled) return;
        const worker = reg.active ?? navigator.serviceWorker.controller;
        if (worker) {
          worker.postMessage({ type: 'WARM_OFFLINE_CACHE' });
        }
        // Re-verify Cache Storage cleanly even if postMessage was missed
        fallbackTimer = setTimeout(async () => {
          if (cancelled) return;
          const verified = await readCacheSnapshot();
          if (!cancelled) {
            setSnapshot(verified);
            setIsWarming(false);
          }
        }, 4500);
      } catch {
        if (!cancelled) setIsWarming(false);
      }
    })();

    return () => {
      cancelled = true;
      if (fallbackTimer) clearTimeout(fallbackTimer);
      navigator.serviceWorker.removeEventListener('message', handleMessage);
    };
  }, [swSupported]);

  const phase = deriveOfflineReadiness(snapshot, isWarming, swSupported);
  return { phase, snapshot, warmNow: sendWarmMessage };
}
