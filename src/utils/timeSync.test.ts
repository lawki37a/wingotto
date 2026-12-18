import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampTime,
  evaluateABLoopReset,
  formatTimestamp,
  nudgeTime,
  parseTimestampInput,
  stepFrame,
} from './timeSync';

test('formatTimestamp handles mm:ss, subseconds, and 60+ minute videos', () => {
  assert.equal(formatTimestamp(0, true), '00:00.00');
  assert.equal(formatTimestamp(65.5, true), '01:05.50');
  assert.equal(formatTimestamp(65.5, false), '01:05');
  assert.equal(formatTimestamp(3661.25, false), '1:01:01');
});

test('parseTimestampInput parses mm:ss, h:mm:ss, and raw seconds while rejecting invalid input', () => {
  assert.equal(parseTimestampInput('01:30'), 90);
  assert.equal(parseTimestampInput('0:05.5'), 5.5);
  assert.equal(parseTimestampInput('1:02:03'), 3723);
  assert.equal(parseTimestampInput('45'), 45);
  assert.equal(parseTimestampInput('01:75'), null);
  assert.equal(parseTimestampInput('abc'), null);
  assert.equal(parseTimestampInput(''), null);
});

test('stepFrame advances and rewinds cleanly at 30fps without drift', () => {
  const t1 = stepFrame(0, 1, 100);
  assert.ok(Math.abs(t1 - 1 / 30) < 0.001);

  const t2 = stepFrame(t1, 29, 100);
  assert.equal(t2, 1);

  const clampedZero = stepFrame(0, -1, 100);
  assert.equal(clampedZero, 0);
});

test('nudgeTime respects duration bounds', () => {
  assert.equal(nudgeTime(2.0, -0.5, 10), 1.5);
  assert.equal(nudgeTime(0.2, -0.5, 10), 0);
  assert.equal(nudgeTime(9.8, 0.5, 10), 10);
  assert.equal(clampTime(-5, 10), 0);
});

test('evaluateABLoopReset triggers synced reset at Point B', () => {
  const beforeB = evaluateABLoopReset(3.5, 10.5, {
    enabled: true,
    pointA: 2.0,
    pointB: 4.0,
    proPointA: 9.0,
  });
  assert.equal(beforeB.shouldLoop, false);

  const atB = evaluateABLoopReset(4.02, 11.02, {
    enabled: true,
    pointA: 2.0,
    pointB: 4.0,
    proPointA: 9.0,
  });
  assert.equal(atB.shouldLoop, true);
  assert.equal(atB.myTarget, 2.0);
  assert.equal(atB.proTarget, 9.0);
});
