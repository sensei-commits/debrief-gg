/**
 * Background controller. The only place that talks to the Game Events SDK,
 * per Overwolf's guidance that setRequiredFeatures be called from exactly one
 * background context.
 *
 * Everything decision-shaped lives in match-machine.js; this file is wiring.
 */

/* global overwolf */

import { initialState, reduce, EFFECT, buildContext } from '../shared/match-machine.js';
import { setRequiredFeatures, translateEvent, translateInfoUpdate } from './game-events.js';
import {
  isLolLauncher,
  setRequiredLauncherFeatures,
  translateLauncherInfoUpdate
} from './launcher-events.js';
import * as win from './windows.js';

const LOL_CLASS_ID = 5426;
/** A gap this long means a new sitting, so streak and session counters reset. */
const SESSION_GAP_MS = 3 * 60 * 60 * 1000;
/**
 * How long a lost match waits for the launcher to report a post-game screen
 * before the companion opens regardless. Long enough to cover League's own
 * defeat screen and the client coming back to the foreground, short enough
 * that a player whose launcher events never arrive is not left with nothing.
 */
const LOBBY_FALLBACK_MS = 90 * 1000;

let state = { ...initialState };
let pendingContext = null;
let lastActivityAt = Date.now();
let lobbyFallbackTimer = null;

/**
 * Enough to tell, from the home window, whether the two event feeds are
 * actually alive. Neither can be exercised in tests, and when a feed is dead
 * the symptom is silence — so the alternative to reporting this is guessing.
 */
const diagnostics = {
  gameFeatures: null,
  launcherFeatures: null,
  lastLauncherPhase: null,
  lastLauncherPhaseAt: null
};

/** Read by the companion window via overwolf.windows.getMainWindow(). */
window.debrief = {
  getPendingContext: () => pendingContext,
  clearPendingContext: () => {
    pendingContext = null;
  },
  getState: () => ({ ...state }),
  flagBadGame: () => dispatch({ type: 'manual_flag' }),
  getDiagnostics: () => ({ ...diagnostics, phase: state.phase }),
  /**
   * Push a synthetic lost match through the real machine. The only way to
   * check the lobby hand-off otherwise is to genuinely lose a ranked game,
   * which is a poor test loop for a product about losing ranked games.
   */
  simulateLostMatch: () => {
    const now = Date.now();
    dispatch({ type: 'match_start', at: now - 27 * 60 * 1000 });
    dispatch({ type: 'stats', kills: 3, deaths: 9, assists: 4 });
    dispatch({ type: 'outcome', outcome: 'defeat' });
    dispatch({ type: 'match_end', at: now });
  }
};

function dispatch(event) {
  const result = reduce(state, event);
  state = result.state;
  lastActivityAt = Date.now();

  for (const effect of result.effects) {
    if (effect.type === EFFECT.OPEN_COMPANION) openCompanion(effect.context);
    if (effect.type === EFFECT.ARM_LOBBY_FALLBACK) armLobbyFallback();
  }
}

function armLobbyFallback() {
  clearTimeout(lobbyFallbackTimer);
  lobbyFallbackTimer = setTimeout(
    () => dispatch({ type: 'lobby_fallback' }),
    LOBBY_FALLBACK_MS
  );
}

async function openCompanion(context) {
  // Whatever opened the companion wins; a pending fallback would only ever
  // re-open a window that is already in front of the player.
  clearTimeout(lobbyFallbackTimer);
  pendingContext = context;
  try {
    await win.restore('companion');
  } catch (error) {
    console.error('[debrief] could not open companion window', error);
  }
}

function onGameEvents(payload) {
  for (const raw of payload?.events ?? []) {
    const event = translateEvent(raw);
    if (event) dispatch(event);
  }
}

function onInfoUpdate(update) {
  for (const event of translateInfoUpdate(update)) {
    // A new match after a long break starts a fresh session.
    if (event.type === 'match_start' && Date.now() - lastActivityAt > SESSION_GAP_MS) {
      dispatch({ type: 'session_reset' });
    }
    dispatch(event);
  }
}

function attachGameEventListeners() {
  overwolf.games.events.onNewEvents.removeListener(onGameEvents);
  overwolf.games.events.onInfoUpdates2.removeListener(onInfoUpdate);
  overwolf.games.events.onNewEvents.addListener(onGameEvents);
  overwolf.games.events.onInfoUpdates2.addListener(onInfoUpdate);
}

function onLauncherInfoUpdate(update) {
  for (const event of translateLauncherInfoUpdate(update)) {
    if (event.type === 'lobby_phase') {
      diagnostics.lastLauncherPhase = event.phase;
      diagnostics.lastLauncherPhaseAt = Date.now();
    }
    dispatch(event);
  }
}

function attachLauncherEventListeners() {
  overwolf.games.launchers.events.onInfoUpdates.removeListener(onLauncherInfoUpdate);
  overwolf.games.launchers.events.onInfoUpdates.addListener(onLauncherInfoUpdate);
}

function bindGame() {
  setRequiredFeatures((ok, result) => {
    diagnostics.gameFeatures = ok ? result.supportedFeatures ?? [] : false;
  });
}

/** The League client is a separate provider from the match; register on both. */
function bindLauncher() {
  attachLauncherEventListeners();
  setRequiredLauncherFeatures((ok, result) => {
    diagnostics.launcherFeatures = ok ? result.supportedFeatures ?? [] : false;
  });
}

function onGameInfoUpdated(info) {
  const isLol = info?.gameInfo && Math.floor(info.gameInfo.id / 10) === LOL_CLASS_ID;
  if (!isLol) return;

  if (info.gameInfo.isRunning && info.runningChanged) {
    attachGameEventListeners();
    bindGame();
  }

  if (!info.gameInfo.isRunning && info.runningChanged) {
    dispatch({ type: 'game_exit' });
  }
}

function registerHotkey() {
  overwolf.settings.hotkeys.onPressed.addListener(async ({ name }) => {
    if (name !== 'debrief_toggle') return;

    if (await win.isOpen('companion')) {
      await win.close('companion');
    } else {
      // Toggling open by hand is a manual flag: the player decided this one
      // needs talking about, regardless of what the scoreboard said.
      pendingContext = buildContext(state, 'manual');
      await win.restore('companion');
    }
  });
}

function init() {
  overwolf.games.onGameInfoUpdated.addListener(onGameInfoUpdated);
  overwolf.games.launchers.onLaunched.addListener((info) => {
    if (isLolLauncher(info)) bindLauncher();
  });
  registerHotkey();

  // Cold start: the app may launch while League is already running.
  overwolf.games.getRunningGameInfo((info) => {
    if (info?.isRunning && Math.floor(info.id / 10) === LOL_CLASS_ID) {
      attachGameEventListeners();
      bindGame();
    }
  });

  // Cold start for the client, which is the common case now that the app is
  // set to launch with it.
  overwolf.games.launchers.getRunningLaunchersInfo((result) => {
    if ((result?.launchers ?? []).some(isLolLauncher)) bindLauncher();
  });

  console.log('[debrief] background controller ready');
}

init();
