/**
 * Regressions for defects found by adversarial probing against the live relay.
 * Every case here was a real observed failure, not a hypothetical.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { describeContext } from '../server/src/prompt.js';
import { detectSignals, defaultTechniques } from '../server/src/spine/selector.js';
import { toNumber, toNumberInRange } from '../server/src/util.js';

test('a non-numeric duration never reaches the prompt as NaN', () => {
  // Observed: "They just lost. Game length: NaN minutes."
  const described = describeContext({ outcome: 'defeat', gameDurationSeconds: 'abc' });
  assert.doesNotMatch(described, /NaN/);
  assert.doesNotMatch(described, /Game length/);
});

test('a negative or absurd duration is dropped, not printed', () => {
  // Observed: "Game length: -8 minutes."
  assert.doesNotMatch(describeContext({ outcome: 'defeat', gameDurationSeconds: -500 }), /Game length/);
  assert.doesNotMatch(describeContext({ outcome: 'defeat', gameDurationSeconds: 999999 }), /Game length/);
  assert.match(describeContext({ outcome: 'defeat', gameDurationSeconds: 1680 }), /Game length: 28 minutes/);
});

test('numeric strings from the Overwolf layer are still understood', () => {
  // The Game Events SDK delivers numbers as strings. A bare >= against "3"
  // is false, which silently stopped a real loss streak from being detected.
  assert.match(describeContext({ lossStreak: '3' }), /loss number 3 in a row/);
  assert.ok(detectSignals('', { lossStreak: '3' }).includes('streak_loss'));
  assert.ok(detectSignals('', { gameDurationSeconds: '900' }).includes('stomped'));
  assert.ok(detectSignals('', { sessionGames: '7' }).includes('burnout'));
});

test('garbage numeric context produces no signals rather than wrong ones', () => {
  const signals = detectSignals('', {
    lossStreak: 'three',
    sessionGames: {},
    gameDurationSeconds: 'abc'
  });
  assert.deepEqual(signals, []);
});

test('a malformed scoreline is dropped rather than rendered as [object Object]', () => {
  const described = describeContext({ outcome: 'defeat', kills: {}, deaths: null, assists: [] });
  assert.doesNotMatch(described ?? '', /scoreline/);
  assert.doesNotMatch(described ?? '', /object Object/);
});

test('an unrecognised outcome is not announced as a win', () => {
  assert.doesNotMatch(describeContext({ outcome: 'weird', queueLabel: 'ARAM' }), /just (lost|won)/);
});

test('the fallback technique respects the used list', () => {
  // Observed: with all 15 techniques used, the relay still grounded on
  // name-the-feeling, so a long session looped on the same material.
  const first = defaultTechniques(1, []);
  assert.equal(first[0].id, 'name-the-feeling');

  const second = defaultTechniques(1, ['name-the-feeling']);
  assert.notEqual(second[0]?.id, 'name-the-feeling');
});

test('exhausting every fallback returns nothing rather than repeating', () => {
  const exhausted = defaultTechniques(1, [
    'name-the-feeling',
    'ninety-second-rule',
    'somatic-reset'
  ]);
  assert.deepEqual(exhausted, []);
});

test('toNumber and toNumberInRange reject what they should', () => {
  assert.equal(toNumber('42'), 42);
  assert.equal(toNumber(''), null);
  assert.equal(toNumber(null), null);
  assert.equal(toNumber(undefined), null);
  assert.equal(toNumber('abc'), null);
  assert.equal(toNumber({}), null);
  assert.equal(toNumber(Infinity), null);
  assert.equal(toNumberInRange(5, 1, 10), 5);
  assert.equal(toNumberInRange(0, 1, 10), null);
  assert.equal(toNumberInRange(11, 1, 10), null);
});
