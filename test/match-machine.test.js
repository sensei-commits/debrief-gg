import test from 'node:test';
import assert from 'node:assert/strict';

import {
  initialState,
  reduce,
  PHASE,
  EFFECT,
  openerKey,
  queueLabel
} from '../app/js/shared/match-machine.js';

/** Feed a sequence of events and return the final {state, effects-so-far}. */
function run(events, start = initialState) {
  let state = start;
  const effects = [];
  for (const event of events) {
    const result = reduce(state, event);
    state = result.state;
    effects.push(...result.effects);
  }
  return { state, effects };
}

/** A full lost match, up to the point where it is waiting on the client. */
const LOST_MATCH = [
  { type: 'match_start', at: 1000 },
  { type: 'stats', kills: 2, deaths: 8, assists: 3 },
  { type: 'outcome', outcome: 'defeat' },
  { type: 'match_end', at: 1000 + 25 * 60 * 1000 }
];

test('a loss waits for the lobby instead of opening over the defeat screen', () => {
  const { state, effects } = run(LOST_MATCH);

  assert.equal(state.phase, PHASE.AWAITING_LOBBY);
  assert.equal(state.lossStreak, 1);
  assert.deepEqual(effects, [{ type: EFFECT.ARM_LOBBY_FALLBACK }]);
});

test('the post-game screen opens the companion with the match context', () => {
  const { state, effects } = run([...LOST_MATCH, { type: 'lobby_phase', phase: 'EndOfGame' }]);

  assert.equal(state.phase, PHASE.POST_MATCH);

  const opens = effects.filter((e) => e.type === EFFECT.OPEN_COMPANION);
  assert.equal(opens.length, 1);
  assert.equal(opens[0].context.outcome, 'defeat');
  assert.equal(opens[0].context.gameDurationSeconds, 25 * 60);
  assert.equal(opens[0].context.deaths, 8);
  assert.equal(opens[0].context.lossStreak, 1);
});

test('the honor screen and the party lobby also count as post-game', () => {
  for (const phase of ['PreEndOfGame', 'Lobby']) {
    const { effects } = run([...LOST_MATCH, { type: 'lobby_phase', phase }]);
    assert.equal(
      effects.filter((e) => e.type === EFFECT.OPEN_COMPANION).length,
      1,
      `${phase} should open the companion`
    );
  }
});

test('the game process exiting does not cancel a waiting loss', () => {
  // League's game process closes when the player leaves the end-of-game screen.
  // That is the handoff to the client, not an abort — treating it as one would
  // mean the companion never opens in the lobby at all.
  const { state, effects } = run([
    ...LOST_MATCH,
    { type: 'game_exit' },
    { type: 'lobby_phase', phase: 'EndOfGame' }
  ]);

  assert.equal(state.phase, PHASE.POST_MATCH);
  assert.equal(effects.filter((e) => e.type === EFFECT.OPEN_COMPANION).length, 1);
});

test('a launcher that never reports still opens the companion on the fallback', () => {
  const { state, effects } = run([...LOST_MATCH, { type: 'lobby_fallback' }]);

  assert.equal(state.phase, PHASE.POST_MATCH);
  assert.equal(effects.filter((e) => e.type === EFFECT.OPEN_COMPANION).length, 1);
});

test('the fallback firing after the lobby already opened does nothing', () => {
  const { effects } = run([
    ...LOST_MATCH,
    { type: 'lobby_phase', phase: 'EndOfGame' },
    { type: 'lobby_fallback' }
  ]);

  assert.equal(effects.filter((e) => e.type === EFFECT.OPEN_COMPANION).length, 1);
});

test('a player already in champ select is left alone', () => {
  const { state, effects } = run([...LOST_MATCH, { type: 'lobby_phase', phase: 'ChampSelect' }]);

  assert.equal(state.phase, PHASE.POST_MATCH);
  assert.deepEqual(effects.filter((e) => e.type === EFFECT.OPEN_COMPANION), []);
});

test('phases in the middle of the flow keep the loss parked', () => {
  const { state, effects } = run([...LOST_MATCH, { type: 'lobby_phase', phase: 'WaitingForStats' }]);

  assert.equal(state.phase, PHASE.AWAITING_LOBBY);
  assert.deepEqual(effects.filter((e) => e.type === EFFECT.OPEN_COMPANION), []);
});

test('opening by hand consumes the parked loss so the lobby does not double up', () => {
  const { effects } = run([
    ...LOST_MATCH,
    { type: 'manual_flag' },
    { type: 'lobby_phase', phase: 'EndOfGame' }
  ]);

  const opens = effects.filter((e) => e.type === EFFECT.OPEN_COMPANION);
  assert.equal(opens.length, 1);
  assert.equal(opens[0].context.trigger, 'manual');
});

test('starting another match drops a loss that was never surfaced', () => {
  const { state, effects } = run([...LOST_MATCH, { type: 'match_start', at: 9_000_000 }]);

  assert.equal(state.phase, PHASE.IN_MATCH);
  assert.deepEqual(effects.filter((e) => e.type === EFFECT.OPEN_COMPANION), []);
});

test('a lobby phase outside a waiting loss is ignored', () => {
  const { state, effects } = run([{ type: 'lobby_phase', phase: 'EndOfGame' }]);

  assert.equal(state.phase, PHASE.IDLE);
  assert.deepEqual(effects, []);
});

test('a win opens nothing and clears the loss streak', () => {
  const start = { ...initialState, lossStreak: 3 };
  const { state, effects } = run(
    [
      { type: 'match_start' },
      { type: 'outcome', outcome: 'victory' },
      { type: 'match_end' }
    ],
    start
  );

  assert.deepEqual(effects, []);
  assert.equal(state.lossStreak, 0);
  assert.equal(state.sessionGames, 1);
});

test('a missed announcer event does not open the companion', () => {
  // League has no matchOutcome event, so if the announcer fire is missed the
  // outcome is unknown. Staying quiet beats opening "that was rough" after a win.
  const { state, effects } = run([{ type: 'match_start' }, { type: 'match_end' }]);

  assert.deepEqual(effects, []);
  assert.equal(state.outcome, null);
  assert.equal(state.sessionGames, 1);
});

test('losses accumulate into a streak across matches', () => {
  let state = initialState;
  for (let i = 0; i < 3; i += 1) {
    state = run(
      [
        { type: 'match_start' },
        { type: 'outcome', outcome: 'defeat' },
        { type: 'match_end' }
      ],
      state
    ).state;
  }

  assert.equal(state.lossStreak, 3);
  assert.equal(state.sessionGames, 3);
});

test('a duplicate announcer fire does not overwrite the latched outcome', () => {
  const { state } = run([
    { type: 'match_start' },
    { type: 'outcome', outcome: 'defeat' },
    { type: 'outcome', outcome: 'victory' }
  ]);

  assert.equal(state.outcome, 'defeat');
});

test('match_end outside a match is ignored', () => {
  const { state, effects } = run([{ type: 'match_end' }]);
  assert.equal(state.phase, PHASE.IDLE);
  assert.equal(state.sessionGames, 0);
  assert.deepEqual(effects, []);
});

test('a manual flag always opens the companion, even from idle', () => {
  const { effects } = run([{ type: 'manual_flag' }]);
  assert.equal(effects.length, 1);
  assert.equal(effects[0].context.trigger, 'manual');
});

test('queue info arriving late still lands on the context', () => {
  const { effects } = run([
    { type: 'match_start' },
    { type: 'queue_info', queueId: 450 },
    { type: 'outcome', outcome: 'defeat' },
    { type: 'match_end' },
    { type: 'lobby_phase', phase: 'EndOfGame' }
  ]);

  const open = effects.find((e) => e.type === EFFECT.OPEN_COMPANION);
  assert.equal(open.context.queueId, 450);
  assert.equal(open.context.queueLabel, 'ARAM');
});

test('session_reset clears streak and session counters', () => {
  const { state } = run([{ type: 'session_reset' }], {
    ...initialState,
    lossStreak: 4,
    sessionGames: 9
  });

  assert.equal(state.lossStreak, 0);
  assert.equal(state.sessionGames, 0);
});

test('openerKey picks the authored bucket that matches the situation', () => {
  assert.equal(openerKey({ trigger: 'manual' }), 'manual');
  assert.equal(openerKey({ trigger: 'auto', lossStreak: 3 }), 'defeat_streak');
  assert.equal(
    openerKey({ trigger: 'auto', lossStreak: 1, gameDurationSeconds: 16 * 60 }),
    'defeat_stomp'
  );
  assert.equal(
    openerKey({ trigger: 'auto', lossStreak: 1, gameDurationSeconds: 40 * 60 }),
    'defeat_close'
  );
  assert.equal(
    openerKey({ trigger: 'auto', lossStreak: 1, gameDurationSeconds: 27 * 60 }),
    'defeat'
  );
});

test('unknown queue ids stay unlabelled rather than guessing', () => {
  assert.equal(queueLabel(420), 'Ranked Solo/Duo');
  assert.equal(queueLabel(9999), null);
});
