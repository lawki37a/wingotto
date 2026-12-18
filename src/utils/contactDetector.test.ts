import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeScanWindow,
  findPeakContactTimestamp,
  scoreContactFrame,
} from './contactDetector';
import { getDemoPoseForTime } from './demoClips';

test('computeScanWindow uses full clip for short videos, A-B range when set, and 6s local window for 60min videos', () => {
  assert.deepEqual(computeScanWindow(1.2, 4.0), { start: 0, end: 4.0 });

  assert.deepEqual(computeScanWindow(5.0, 120.0, { pointA: 10, pointB: 14 }), {
    start: 10,
    end: 14,
  });

  assert.deepEqual(computeScanWindow(1800, 3600), { start: 1797, end: 1803 });
  assert.deepEqual(computeScanWindow(1, 3600), { start: 0, end: 6 });
});

test('findPeakContactTimestamp identifies distinct peak contact moments for My Video and Pro Reference', () => {
  const mySamples = Array.from({ length: 31 }, (_, i) => {
    const t = (i / 30) * 3.0;
    const prev = i > 0 ? getDemoPoseForTime('my', ((i - 1) / 30) * 3.0, null) : null;
    const curr = getDemoPoseForTime('my', t, null);
    return { timeSec: t, score: scoreContactFrame(curr, prev, 'right') };
  });

  const proSamples = Array.from({ length: 31 }, (_, i) => {
    const t = (i / 30) * 3.0;
    const prev = i > 0 ? getDemoPoseForTime('pro', ((i - 1) / 30) * 3.0, null) : null;
    const curr = getDemoPoseForTime('pro', t, null);
    return { timeSec: t, score: scoreContactFrame(curr, prev, 'right') };
  });

  const myPeak = findPeakContactTimestamp(mySamples);
  const proPeak = findPeakContactTimestamp(proSamples);

  assert.ok(myPeak !== null && myPeak > 1.7 && myPeak < 2.5, `Unexpected myPeak: ${myPeak}`);
  assert.ok(proPeak !== null && proPeak > 1.1 && proPeak < 1.9, `Unexpected proPeak: ${proPeak}`);
  // Confirm My and Pro peak at different timestamps so Auto-Sync Contact meaningfully aligns them
  assert.ok(Math.abs(myPeak - proPeak) > 0.3);
});
