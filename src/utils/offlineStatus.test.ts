import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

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

test('production base stays /wingotto/ and activation preserves other apps on this origin', async () => {
  assert.match(readFileSync('vite.config.ts', 'utf8'), /base:\s*['"]\/wingotto\/['"]/);
  const manifest = JSON.parse(readFileSync('public/manifest.json', 'utf8'));
  for (const field of ['id', 'start_url', 'scope']) assert.equal(manifest[field], '/wingotto/');
  const removed: string[] = [];
  const scope = 'https://example.test/wingotto/';
  let activation: Promise<unknown> | null = null;
  type Activate = (event: { waitUntil: (work: Promise<unknown>) => void }) => void;
  const handlers: Record<string, Activate> = {};
  runInNewContext(readFileSync('public/sw.js', 'utf8'), {
    URL,
    self: {
      registration: { scope },
      clients: { claim: async () => {}, matchAll: async () => [] },
      addEventListener: (name: string, handler: Activate) => {
        handlers[name] = handler;
      },
    },
    caches: {
      keys: async () => [
        'wingotto-shell-v1',
        'wingotto-ml-v1',
        'wingotto-training',
        'other-shell-v3',
        'other-app',
      ],
      delete: async (name: string) => {
        removed.push(name);
      },
      open: async () => ({ match: async () => true }),
    },
  });
  handlers.activate({
    waitUntil(work) {
      activation = work;
    },
  });
  await activation;
  assert.deepEqual(removed.sort(), ['wingotto-ml-v1', 'wingotto-shell-v1']);
});
