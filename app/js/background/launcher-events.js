/**
 * Thin wrapper over overwolf.games.launchers.events.
 *
 * The League *client* is a separate Overwolf provider from the match itself:
 * the game is class 5426, the launcher is class 10902, and they have entirely
 * separate feature sets and listeners. The match is where the outcome comes
 * from; the launcher is the only thing that can tell us the player is back in
 * the client looking at the post-game screens, which is where Recall is supposed
 * to appear.
 *
 * Same retry discipline as game-events.js, and for the same reason: the
 * launcher provider is not ready the instant the client process exists.
 */

/* global overwolf */

export const LAUNCHER_CLASS_ID = 10902;

// game_flow carries the phase we surface on. lobby_info is requested because
// its queueId is a second chance at the field the in-game matchState feed
// sometimes delivers late or not at all.
export const REQUIRED_LAUNCHER_FEATURES = ['game_flow', 'lobby_info'];

const RETRY_DELAY_MS = 3000;
const MAX_RETRIES = 20;

/** Overwolf reports launchers as both a padded id and a classId; accept either. */
export function isLolLauncher(info) {
  const launcher = info?.launcherInfo ?? info;
  if (!launcher) return false;
  return (
    launcher.classId === LAUNCHER_CLASS_ID ||
    Math.floor(Number(launcher.id) / 10) === LAUNCHER_CLASS_ID
  );
}

export function setRequiredLauncherFeatures(onResult = () => {}) {
  let attempts = 0;

  const tryOnce = () => {
    overwolf.games.launchers.events.setRequiredFeatures(
      LAUNCHER_CLASS_ID,
      REQUIRED_LAUNCHER_FEATURES,
      (result) => {
        if (result.success) {
          console.log('[debrief] launcher events registered', result.supportedFeatures);
          return onResult(true, result);
        }

        attempts += 1;
        if (attempts >= MAX_RETRIES) {
          console.error('[debrief] gave up registering launcher events', result);
          return onResult(false, result);
        }

        setTimeout(tryOnce, RETRY_DELAY_MS);
      }
    );
  };

  tryOnce();
}

/**
 * Translate a launcher info update into machine events.
 *
 * Overwolf documents the nested `getInfo` shape ({ game_flow: { phase } }) but
 * not the payload `onInfoUpdates` actually delivers, and the feature tables
 * describe a flat {feature, key, value} record. Both are handled rather than
 * betting on one, because getting this wrong fails silently — the app simply
 * never opens in the lobby and there is nothing in the logs to say why.
 *
 * @param {object} update
 * @returns {Array<object>} machine events
 */
export function translateLauncherInfoUpdate(update) {
  const events = [];
  const info = update?.info ?? update?.res ?? update ?? {};

  const phase = info.game_flow?.phase ?? flatValue(update, 'game_flow', 'phase');
  if (phase) {
    events.push({ type: 'lobby_phase', phase: String(phase) });
  }

  const queueId = info.lobby_info?.queueId ?? flatValue(update, 'lobby_info', 'queueId');
  if (queueId != null && Number.isFinite(Number(queueId))) {
    events.push({ type: 'queue_info', queueId: Number(queueId) });
  }

  return events;
}

/** Read the flat {feature, key, value} form, if that is what arrived. */
function flatValue(update, feature, key) {
  if (update?.feature !== feature) return undefined;
  return update?.key === key ? update.value : undefined;
}
