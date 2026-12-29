const APP_CACHE = 'wingotto-shell-v7';
const ML_CACHE = 'wingotto-ml-v4';
const VALID_CACHES = [APP_CACHE, ML_CACHE];

const POSE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';

const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

const PERSON_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';

const SHELL_RELATIVE_PATHS = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg',
  './pwa-192x192.png',
  './pwa-512x512.png',
  './pwa-maskable-512x512.png',
  './apple-touch-icon.png',
];

const WASM_RELATIVE_PATHS = [
  './mediapipe/wasm/vision_wasm_internal.js',
  './mediapipe/wasm/vision_wasm_internal.wasm',
  './mediapipe/wasm/vision_wasm_module_internal.js',
  './mediapipe/wasm/vision_wasm_module_internal.wasm',
];

function resolveInScope(relPath) {
  return new URL(relPath, self.registration.scope).href;
}

async function cacheAssetIfMissing(cache, url, options) {
  const existing = await cache.match(url);
  if (existing) return true;
  try {
    const response = await fetch(url, options);
    if (response && (response.ok || response.type === 'opaque')) {
      await cache.put(url, response.clone());
      return true;
    }
  } catch {
    // Offline or network blocked; caller inspects readiness state
  }
  return false;
}

async function precacheShellAndDiscoveredBundles() {
  const cache = await caches.open(APP_CACHE);
  const shellUrls = SHELL_RELATIVE_PATHS.map(resolveInScope);
  await Promise.allSettled(shellUrls.map((url) => cacheAssetIfMissing(cache, url)));

  // Discover hashed Vite production assets referenced by index.html
  try {
    const htmlResp = await cache.match(resolveInScope('./index.html'));
    if (htmlResp) {
      const html = await htmlResp.text();
      const assetUrls = new Set();
      const attrRegex = /(?:src|href)=["']([^"']*\/assets\/[^"']+)["']/g;
      let match;
      while ((match = attrRegex.exec(html)) !== null) {
        assetUrls.add(new URL(match[1], self.registration.scope).href);
      }
      await Promise.allSettled(
        Array.from(assetUrls).map((url) => cacheAssetIfMissing(cache, url))
      );
    }
  } catch {
    // Non-fatal in dev mode
  }
}

async function checkOfflineAssetsStatus() {
  const mlCache = await caches.open(ML_CACHE);
  const wasmChecks = await Promise.all(
    WASM_RELATIVE_PATHS.map((p) => mlCache.match(resolveInScope(p)))
  );
  const wasmCached = wasmChecks.every(Boolean);
  const modelMatch = await mlCache.match(POSE_MODEL_URL);
  const modelCached = Boolean(modelMatch);

  return {
    swActive: true,
    wasmCached,
    modelCached,
  };
}

let warmInFlight = null;

async function warmMediaPipeCache() {
  if (warmInFlight) return warmInFlight;

  warmInFlight = (async () => {
    const mlCache = await caches.open(ML_CACHE);

    // Cache local MediaPipe WASM files
    await Promise.allSettled(
      WASM_RELATIVE_PATHS.map((p) => cacheAssetIfMissing(mlCache, resolveInScope(p)))
    );

    // Cache PoseLandmarker .task and Person ObjectDetector .tflite models (CORS first so MediaPipe fetch/XHR can read bytes)
    const warmModel = async (modelUrl) => {
      const corsOk = await cacheAssetIfMissing(mlCache, modelUrl, {
        mode: 'cors',
        credentials: 'omit',
      });
      if (!corsOk) {
        await cacheAssetIfMissing(mlCache, modelUrl);
      }
    };
    await Promise.allSettled([warmModel(POSE_MODEL_URL), warmModel(PERSON_MODEL_URL)]);

    const status = await checkOfflineAssetsStatus();
    await broadcastStatus(status);
    return status;
  })().finally(() => {
    warmInFlight = null;
  });

  return warmInFlight;
}

async function broadcastStatus(status) {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of clients) {
    client.postMessage({ type: 'OFFLINE_STATUS', payload: status });
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    precacheShellAndDiscoveredBundles().then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => /^wingotto-(shell|ml)-v[0-9]+$/.test(k) && !VALID_CACHES.includes(k)).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
      .then(() => warmMediaPipeCache())
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'WARM_OFFLINE_CACHE') {
    event.waitUntil(warmMediaPipeCache());
  } else if (data.type === 'CHECK_OFFLINE_STATUS') {
    event.waitUntil(
      checkOfflineAssetsStatus().then((status) => broadcastStatus(status))
    );
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  const isPoseModel = request.url === POSE_MODEL_URL || request.url === HAND_MODEL_URL || request.url === PERSON_MODEL_URL;
  const isWasmAsset = url.origin === self.location.origin && url.pathname.includes('/mediapipe/wasm/');
  const isFontAsset =
    url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';

  // Cache-first for MediaPipe WASM and PoseLandmarker .task model
  if (isPoseModel || isWasmAsset) {
    event.respondWith(
      caches.open(ML_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response && (response.ok || response.type === 'opaque')) {
          await cache.put(request, response.clone());
          checkOfflineAssetsStatus().then(broadcastStatus);
        }
        return response;
      })
    );
    return;
  }

  // Cache-first for Google Fonts
  if (isFontAsset) {
    event.respondWith(
      caches.open(APP_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response && (response.ok || response.type === 'opaque')) {
          cache.put(request, response.clone());
        }
        return response;
      })
    );
    return;
  }

  // Same-origin app shell & bundles: Network-first with offline Cache fallback
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(APP_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(async () => {
          const cache = await caches.open(APP_CACHE);
          const cached = await cache.match(request);
          if (cached) return cached;
          if (request.mode === 'navigate') {
            return cache.match(resolveInScope('./index.html'));
          }
          return Response.error();
        })
    );
  }
});
