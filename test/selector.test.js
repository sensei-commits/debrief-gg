import test from 'node:test';
import assert from 'node:assert/strict';

import { detectSignals, selectTechniques, library } from '../server/src/spine/selector.js';

const ids = (techniques) => techniques.map((t) => t.id);

test('every technique tag is reachable from at least one signal', () => {
  // Guards against a library entry that can never be selected because its tags
  // do not correspond to anything detectSignals can produce.
  const producible = new Set();
  const samples = [
    ['jungler griefed me', {}],
    ['i threw that lead', {}],
    ['i am trash at this game', {}],
    ['lost four in a row', {}],
    ['been playing for six hours', {}],
    ['scared to queue ranked', {}],
    ['we got stomped', {}],
    ['so close, threw the lead', {}],
    ['should i queue again', {}],
    ['', { outcome: 'defeat' }],
    ['', { lossStreak: 3 }],
    ['', { gameDurationSeconds: 15 * 60 }]
  ];

  for (const [message, context] of samples) {
    for (const tag of detectSignals(message, context)) producible.add(tag);
  }

  const unreachable = library.techniques.filter(
    (t) => !t.tags.some((tag) => producible.has(tag))
  );

  assert.deepEqual(unreachable.map((t) => t.id), []);
});

test('teammate blame selects the controllables reframe', () => {
  const signals = detectSignals('jungler inted and my adc was afk', { outcome: 'defeat' });
  assert.ok(signals.includes('blame_external'));
  assert.ok(ids(selectTechniques(signals)).includes('controllables'));
});

test('identity language outranks self-blame', () => {
  // "I played badly" and "I am bad" need different responses, and the slide
  // from the first to the second is the thing worth catching.
  const signals = detectSignals("i threw it again, i'm bad at this game", {});
  assert.ok(signals.includes('identity'));
  assert.ok(!signals.includes('blame_self'));
  assert.ok(ids(selectTechniques(signals)).includes('played-badly-vs-am-bad'));
});

test('an acute loss favours a reset and suppresses the debrief', () => {
  const signals = detectSignals('that was awful', { outcome: 'defeat' });
  const selected = ids(selectTechniques(signals, { limit: 3 }));

  assert.ok(selected.includes('physiological-sigh'));
  assert.ok(!selected.includes('two-question-debrief'), 'reflection should wait until they cool');
});

test('stopping advice stays out of the way unless something points at it', () => {
  const calm = detectSignals('the enemy mid was just better than me', {});
  assert.ok(!ids(selectTechniques(calm, { limit: 4 })).includes('stop-rule'));

  const streak = detectSignals('lost four in a row, should i queue again', {});
  assert.ok(ids(selectTechniques(streak, { limit: 4 })).some((id) =>
    ['stop-rule', 'delay-the-queue', 'tilt-tax', 'one-more-game-trap'].includes(id)
  ));
});

test('context alone produces signals with no keywords typed', () => {
  const signals = detectSignals('', { outcome: 'defeat', lossStreak: 3, sessionGames: 7 });
  assert.ok(signals.includes('tilt_acute'));
  assert.ok(signals.includes('streak_loss'));
  assert.ok(signals.includes('burnout'));
});

test('already-used techniques are excluded so a session does not repeat itself', () => {
  const signals = detectSignals('jungler griefed me', { outcome: 'defeat' });
  const first = ids(selectTechniques(signals, { limit: 1 }));
  const second = ids(selectTechniques(signals, { limit: 1, exclude: first }));

  assert.equal(first.length, 1);
  assert.notDeepEqual(first, second);
});

test('selection is deterministic for identical input', () => {
  const signals = detectSignals('lost three in a row and i am tired', { outcome: 'defeat' });
  assert.deepEqual(ids(selectTechniques(signals)), ids(selectTechniques(signals)));
});

test('nothing is selected when no signal scores', () => {
  assert.deepEqual(selectTechniques([]), []);
});
