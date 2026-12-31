import test from 'node:test';
import assert from 'node:assert/strict';
import { mayBeVideo, videoAccept } from './videoFiles';

test('Android gets no filter, so it does not open the photo picker', () => {
  assert.equal(videoAccept('Mozilla/5.0 (Linux; Android 10; K) Chrome/143.0.0.0 Mobile Safari/537.36'), undefined);
  assert.match(videoAccept('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')!, /^video\/\*/);
});

test('mayBeVideo keeps clips and drops other files', () => {
  assert.ok(mayBeVideo({ name: 'a.bin', type: 'video/mp4' }));
  assert.ok(mayBeVideo({ name: 'Clip.MP4', type: '' }));
  assert.ok(mayBeVideo({ name: '1000012345', type: 'application/octet-stream' }));
  assert.ok(!mayBeVideo({ name: 'a.jpg', type: 'image/jpeg' }));
  assert.ok(!mayBeVideo({ name: 'shots.json', type: '' }));
});
