import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LAUNCHER_CLASS_ID,
  isLolLauncher,
  translateLauncherInfoUpdate
} from '../app/js/background/launcher-events.js';

test('the nested info shape yields a lobby phase', () => {
  const events = translateLauncherInfoUpdate({
    feature: 'game_flow',
    info: { game_flow: { phase: 'EndOfGame' } }
  });

  assert.deepEqual(events, [{ type: 'lobby_phase', phase: 'EndOfGame' }]);
});

test('the flat feature/key/value shape yields the same lobby phase', () => {
  // Overwolf documents the nested getInfo shape but not what onInfoUpdates
  // delivers, and its feature tables show the flat form. Both must work: if
  // the wrong one were assumed the app would simply never open in the lobby,
  // with nothing in the logs to explain it.
  const events = translateLauncherInfoUpdate({
    feature: 'game_flow',
    category: 'game_flow',
    key: 'phase',
    value: 'EndOfGame'
  });

  assert.deepEqual(events, [{ type: 'lobby_phase', phase: 'EndOfGame' }]);
});

test('a getInfo result can be replayed through the same translation', () => {
  const events = translateLauncherInfoUpdate({
    res: { game_flow: { phase: 'ChampSelect' } }
  });

  assert.deepEqual(events, [{ type: 'lobby_phase', phase: 'ChampSelect' }]);
});

test('lobby queue ids come through as numbers in both shapes', () => {
  assert.deepEqual(translateLauncherInfoUpdate({ info: { lobby_info: { queueId: '420' } } }), [
    { type: 'queue_info', queueId: 420 }
  ]);

  assert.deepEqual(
    translateLauncherInfoUpdate({
      feature: 'lobby_info',
      category: 'lobby_info',
      key: 'queueId',
      value: 450
    }),
    [{ type: 'queue_info', queueId: 450 }]
  );
});

test('a non-numeric queue id is dropped rather than becoming NaN', () => {
  assert.deepEqual(
    translateLauncherInfoUpdate({ info: { lobby_info: { queueId: 'unranked' } } }),
    []
  );
});

test('updates carrying nothing we asked for produce no events', () => {
  assert.deepEqual(translateLauncherInfoUpdate({ info: { summoner_info: { display_name: 'x' } } }), []);
  assert.deepEqual(translateLauncherInfoUpdate(undefined), []);
  assert.deepEqual(translateLauncherInfoUpdate({}), []);
});

test('the launcher is recognised by classId or by padded id', () => {
  assert.ok(isLolLauncher({ classId: LAUNCHER_CLASS_ID }));
  assert.ok(isLolLauncher({ id: LAUNCHER_CLASS_ID * 10 }));
  assert.ok(isLolLauncher({ launcherInfo: { classId: LAUNCHER_CLASS_ID } }));

  assert.equal(isLolLauncher({ classId: 5426 }), false);
  assert.equal(isLolLauncher(null), false);
  assert.equal(isLolLauncher({}), false);
});
