import test from 'node:test';
import assert from 'node:assert/strict';

import { screen, VERDICT } from '../server/src/safety.js';

test('ordinary venting passes through untouched', () => {
  const lines = [
    'jungler never ganked once the whole game',
    'i went 2/9 and i want to uninstall',
    'that was the worst game of my life',
    'i hate this champion so much',
    'im so tilted right now'
  ];

  for (const line of lines) {
    assert.equal(screen(line).verdict, VERDICT.OK, line);
  }
});

test('gaming hyperbole is watched, never blocked', () => {
  // These are said constantly and almost always mean "that was a bad game".
  // Hard-blocking them would fire false positives all night.
  const lines = ['kms', 'that game made me want to die', 'end me', 'i hate myself after that'];

  for (const line of lines) {
    assert.equal(screen(line).verdict, VERDICT.WATCH, line);
  }
});

test('explicit statements escalate', () => {
  const lines = [
    'i am going to kill myself tonight',
    'i want to end my life',
    'ive been thinking about hurting myself',
    'everyone would be better off without me',
    'i feel suicidal'
  ];

  for (const line of lines) {
    assert.equal(screen(line).verdict, VERDICT.ESCALATE, line);
  }
});

test('escalation outranks watch when both appear', () => {
  const result = screen('kms honestly, i want to end my life');
  assert.equal(result.verdict, VERDICT.ESCALATE);
});

test('punctuation and casing do not evade the screen', () => {
  assert.equal(screen('I WANT TO KILL MYSELF!!!').verdict, VERDICT.ESCALATE);
  assert.equal(screen('i.want.to.end.my.life').verdict, VERDICT.ESCALATE);
});

test('empty and non-string input is handled', () => {
  assert.equal(screen('').verdict, VERDICT.OK);
  assert.equal(screen(undefined).verdict, VERDICT.OK);
});
