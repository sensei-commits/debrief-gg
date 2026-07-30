/**
 * Thin wrapper over overwolf.games.events.
 *
 * Two things this exists to handle:
 *
 * 1. setRequiredFeatures routinely fails on the first few attempts while the
 *    game is still spinning up. Overwolf's own guidance is to retry. Without
 *    the retry loop the app silently receives no events at all, which is the
 *    single most common way an Overwolf integration appears to "just not work".
 *
 * 2. It normalises Overwolf's two delivery channels (discrete `events` and
 *    `info_update` snapshots) into the flat event shape match-machine expects.
 */

/* global overwolf */

// gameMode is documented by Overwolf as currently incorrect; queueId off
// matchState is the reliable source, so gameMode is deliberately not requested.
export const REQUIRED_FEATURES = [
  'matchState',
  'announcer',
  'live_client_data',
  'summoner_info',
  'kill',
  'death',
  'assist'
];

const RETRY_DELAY_MS = 3000;
const MAX_RETRIES = 12;

export function setRequiredFeatures(onResult = () => {}) {
  let attempts = 0;

  const tryOnce = () => {
    overwolf.games.events.setRequiredFeatures(REQUIRED_FEATURES, (result) => {
      if (result.success) {
        console.log('[debrief] game events registered', result.supportedFeatures);
        return onResult(true, result);
      }

      attempts += 1;
      if (attempts >= MAX_RETRIES) {
        console.error('[debrief] gave up registering game events', result);
        return onResult(false, result);
      }

      setTimeout(tryOnce, RETRY_DELAY_MS);
    });
  };

  tryOnce();
}

/**
 * Translate a raw Overwolf discrete event into a machine event, or null.
 * @param {{name: string, data: any}} raw
 */
export function translateEvent(raw) {
  switch (raw?.name) {
    case 'matchStart':
      return { type: 'match_start', at: Date.now() };

    case 'matchEnd':
      return { type: 'match_end', at: Date.now() };

    // League has no matchOutcome event. Win and loss arrive here.
    case 'victory':
      return { type: 'outcome', outcome: 'victory' };

    case 'defeat':
      return { type: 'outcome', outcome: 'defeat' };

    default:
      return null;
  }
}

/**
 * Translate an info_update payload into machine events. Returns an array
 * because one snapshot can carry several relevant fields at once.
 * @param {{info: object, feature: string}} update
 */
export function translateInfoUpdate(update) {
  const events = [];
  const info = update?.info ?? {};

  if (info.game_info?.matchStarted === 'true') {
    events.push({ type: 'match_start', at: Date.now() });
  }
  if (info.game_info?.matchStarted === 'false') {
    events.push({ type: 'match_end', at: Date.now() });
  }

  const queueId = info.match_info?.queueId ?? info.matchState?.queueId;
  if (queueId != null) {
    events.push({ type: 'queue_info', queueId: Number(queueId) });
  }

  // live_client_data delivers the active player's own scoreline as JSON strings.
  const scores = safeParse(info.live_client_data?.active_player)?.scores
    ?? safeParse(info.live_client_data?.scores);

  if (scores) {
    events.push({
      type: 'stats',
      kills: Number(scores.kills ?? 0),
      deaths: Number(scores.deaths ?? 0),
      assists: Number(scores.assists ?? 0)
    });
  }

  return events;
}

function safeParse(value) {
  if (!value) return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}
