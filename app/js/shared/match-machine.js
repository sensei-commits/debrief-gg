/**
 * Match lifecycle state machine.
 *
 * Pure reducer, no Overwolf APIs, no DOM. The background controller feeds it
 * normalised events and acts on the effects it returns. Keeping it pure is the
 * only way to test this flow at all — the Game Events SDK cannot run in CI.
 *
 * The important detail this encodes: League has no matchOutcome event. Win and
 * loss arrive as separate `victory` / `defeat` events on the `announcer`
 * feature, and they fire BEFORE the match ends. So the outcome is latched when
 * it arrives and consumed later when the match actually closes.
 */

export const PHASE = {
  IDLE: 'idle',
  IN_MATCH: 'in_match',
  /** Match lost, waiting for the client to reach a post-game screen. */
  AWAITING_LOBBY: 'awaiting_lobby',
  POST_MATCH: 'post_match'
};

export const EFFECT = {
  OPEN_COMPANION: 'open_companion',
  ARM_LOBBY_FALLBACK: 'arm_lobby_fallback'
};

/**
 * Launcher `game_flow` phases that mean the client is showing a post-game
 * surface. PreEndOfGame is the honor screen and EndOfGame the stats screen;
 * both are places the player sits with a cursor. Lobby is included because if
 * the earlier two were missed, the player is back at the party screen and has
 * still not queued again.
 */
const LOBBY_PHASES = new Set(['PreEndOfGame', 'EndOfGame', 'Lobby']);

/**
 * Phases that mean the player has already moved on to the next game. A loss
 * parked behind one of these is dropped rather than opened — interrupting
 * champ select with "that was rough" is worse than saying nothing.
 */
const MOVED_ON_PHASES = new Set(['ReadyCheck', 'ChampSelect', 'GameStart', 'InProgress']);

export const initialState = Object.freeze({
  phase: PHASE.IDLE,
  matchId: null,
  queueId: null,
  outcome: null,
  startedAt: null,
  endedAt: null,
  stats: { kills: 0, deaths: 0, assists: 0 },
  lossStreak: 0,
  sessionGames: 0
});

/** Queue ids we care to name. Anything else stays generic rather than wrong. */
const QUEUE_LABELS = {
  400: 'Normal Draft',
  420: 'Ranked Solo/Duo',
  430: 'Normal Blind',
  440: 'Ranked Flex',
  450: 'ARAM',
  490: 'Quickplay',
  700: 'Clash',
  1700: 'Arena'
};

export function queueLabel(queueId) {
  return QUEUE_LABELS[Number(queueId)] ?? null;
}

/**
 * @param {object} state
 * @param {object} event
 * @returns {{ state: object, effects: Array<{type: string, context?: object}> }}
 */
export function reduce(state = initialState, event = {}) {
  switch (event.type) {
    case 'match_start':
      return {
        state: {
          ...state,
          phase: PHASE.IN_MATCH,
          matchId: event.matchId ?? null,
          queueId: event.queueId ?? null,
          outcome: null,
          startedAt: event.at ?? Date.now(),
          endedAt: null,
          stats: { kills: 0, deaths: 0, assists: 0 }
        },
        effects: []
      };

    case 'queue_info':
      // matchState can deliver queueId after the match has already started.
      return { state: { ...state, queueId: event.queueId ?? state.queueId }, effects: [] };

    case 'stats':
      return {
        state: {
          ...state,
          stats: {
            kills: event.kills ?? state.stats.kills,
            deaths: event.deaths ?? state.stats.deaths,
            assists: event.assists ?? state.stats.assists
          }
        },
        effects: []
      };

    case 'outcome': {
      // Latched here, acted on at match_end. Ignore a duplicate announcer fire.
      if (state.outcome) return { state, effects: [] };
      return { state: { ...state, outcome: event.outcome ?? null }, effects: [] };
    }

    case 'match_end': {
      if (state.phase !== PHASE.IN_MATCH) return { state, effects: [] };

      const won = state.outcome === 'victory';
      const lost = state.outcome === 'defeat';

      const next = {
        ...state,
        phase: lost ? PHASE.AWAITING_LOBBY : PHASE.POST_MATCH,
        endedAt: event.at ?? Date.now(),
        sessionGames: state.sessionGames + 1,
        lossStreak: lost ? state.lossStreak + 1 : won ? 0 : state.lossStreak
      };

      // Only a known loss surfaces the companion unprompted. If the announcer
      // event was missed the outcome is null, and surfacing a "that was rough"
      // panel after a win is worse than staying quiet — the player can always
      // open it manually.
      //
      // A loss does not open here. The game is still in the foreground showing
      // League's own defeat screen, and talking over that is the wrong moment;
      // the companion belongs in the post-game lobby. Park until the launcher
      // says the client got there, with a timer so a launcher we never hear
      // from degrades to opening late rather than never.
      const effects = lost ? [{ type: EFFECT.ARM_LOBBY_FALLBACK }] : [];

      return { state: next, effects };
    }

    case 'lobby_phase': {
      if (state.phase !== PHASE.AWAITING_LOBBY) return { state, effects: [] };

      if (MOVED_ON_PHASES.has(event.phase)) {
        return { state: { ...state, phase: PHASE.POST_MATCH }, effects: [] };
      }
      if (!LOBBY_PHASES.has(event.phase)) return { state, effects: [] };

      return {
        state: { ...state, phase: PHASE.POST_MATCH },
        effects: [{ type: EFFECT.OPEN_COMPANION, context: buildContext(state, 'auto') }]
      };
    }

    case 'lobby_fallback': {
      // The launcher never reported a post-game screen. Open anyway.
      if (state.phase !== PHASE.AWAITING_LOBBY) return { state, effects: [] };

      return {
        state: { ...state, phase: PHASE.POST_MATCH },
        effects: [{ type: EFFECT.OPEN_COMPANION, context: buildContext(state, 'auto') }]
      };
    }

    case 'manual_flag':
      // Always honoured, in any phase. "I had a bad game" is the escape hatch
      // for wins that felt bad, missed events, and games that ended hours ago.
      return {
        // Opening by hand consumes a parked loss, so the lobby does not then
        // open a second companion on top of the one already in front of them.
        state:
          state.phase === PHASE.AWAITING_LOBBY ? { ...state, phase: PHASE.POST_MATCH } : state,
        effects: [{ type: EFFECT.OPEN_COMPANION, context: buildContext(state, 'manual') }]
      };

    case 'game_exit':
      // The game process closing is the normal handoff back to the client after
      // a match, not an abort. Clearing a parked loss here would mean the
      // companion never opens in the one place it is meant to.
      if (state.phase === PHASE.AWAITING_LOBBY) return { state, effects: [] };
      return { state: { ...state, phase: PHASE.IDLE }, effects: [] };

    case 'session_reset':
      return { state: { ...initialState }, effects: [] };

    default:
      return { state, effects: [] };
  }
}

/**
 * Shape the state into the context payload the server reasons about.
 * @param {object} state
 * @param {'auto'|'manual'} trigger
 */
export function buildContext(state, trigger = 'auto') {
  const durationMs =
    state.startedAt && state.endedAt ? state.endedAt - state.startedAt : null;

  return {
    trigger,
    outcome: state.outcome,
    queueId: state.queueId,
    queueLabel: queueLabel(state.queueId),
    gameDurationSeconds: durationMs ? Math.round(durationMs / 1000) : null,
    kills: state.stats.kills,
    deaths: state.stats.deaths,
    assists: state.stats.assists,
    lossStreak: state.lossStreak,
    sessionGames: state.sessionGames
  };
}

/** Pick the authored opener bucket that matches the situation. */
export function openerKey(context = {}) {
  if (context.trigger === 'manual') return 'manual';
  if ((context.lossStreak ?? 0) >= 3) return 'defeat_streak';
  if (context.gameDurationSeconds && context.gameDurationSeconds < 20 * 60) return 'defeat_stomp';
  if (context.gameDurationSeconds && context.gameDurationSeconds > 32 * 60) return 'defeat_close';
  return 'defeat';
}
