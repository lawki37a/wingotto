import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveOfflineReadiness, resolveAppAssetUrl } from './offlineStatus';

test('resolveAppAssetUrl works on root URLs and /wingotto/ GitHub Pages sub-paths', () => {
  assert.equal(
    resolveAppAssetUrl('mediapipe/wasm', 'http://localhost:3000/wingotto/'),
    'http://localhost:3000/wingotto/mediapipe/wasm'
  );
  assert.equal(
    resolveAppAssetUrl('mediapipe/wasm', 'https://theo.github.io/wingotto/'),
    'https://theo.github.io/wingotto/mediapipe/wasm'
  );
  assert.equal(
    resolveAppAssetUrl('./sw.js', 'https://theo.github.io/wingotto/index.html'),
    'https://theo.github.io/wingotto/sw.js'
  );
});

test('deriveOfflineReadiness returns offline-ready only when SW, WASM, and model are all cached', () => {
  assert.equal(
    deriveOfflineReadiness({ swActive: true, wasmCached: true, modelCached: true }, false),
    'offline-ready'
  );
  assert.equal(
    deriveOfflineReadiness({ swActive: true, wasmCached: true, modelCached: false }, true),
    'caching'
  );
  assert.equal(
    deriveOfflineReadiness({ swActive: true, wasmCached: true, modelCached: false }, false),
    'partial'
  );
  assert.equal(
    deriveOfflineReadiness({ swActive: false, wasmCached: false, modelCached: false }, false),
    'checking'
  );
  assert.equal(
    deriveOfflineReadiness({ swActive: false, wasmCached: false, modelCached: false }, false, false),
    'unsupported'
  );
});
