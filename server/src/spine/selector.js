/**
 * Deterministic technique selection.
 *
 * This runs before the model and costs nothing. It reads the player's message
 * plus what we know about the match and decides which authored techniques are
 * relevant, so the model grounds on reviewed content instead of improvising
 * technique. Keeping this rule-based (rather than asking the model to pick)
 * is what makes the content spine auditable.
 */

import library from './library.json' with { type: 'json' };
import { toNumber, toNumberInRange, MAX_GAME_SECONDS } from '../util.js';

/**
 * Keyword sets per signal tag. Deliberately plain substring matching on a
 * lowercased message: League venting is short and blunt, and a heavier NLP
 * approach would add a dependency and a failure mode for very little gain.
 */
const SIGNAL_PATTERNS = {
  blame_external: [
    'jungler', 'jgl', 'jg diff', 'support', 'supp', 'adc', 'top diff', 'mid diff',
    'teammate', 'team mate', 'my team', 'troll', 'trolling', 'griefed', 'griefing',
    'afk', 'inted', 'inting', 'feeding', 'fed', 'flamed', 'flaming', 'no gank',
    'never ganked', 'useless', 'matchmaking', 'mmr', 'boosted'
  ],
  blame_self: [
    'i threw', 'i thew', 'my fault', 'i misplayed', 'i int', 'i fed', 'i died',
    'i keep dying', 'i suck', 'i played bad', 'i played badly', 'i should have',
    'i shouldve', 'i should of', 'i missed', 'i choked', 'i griefed'
  ],
  identity: [
    'i am bad', "i'm bad", 'im bad', 'i am trash', "i'm trash", 'im trash',
    'i am garbage', "i'm garbage", 'im garbage', 'hardstuck', 'hard stuck',
    'my ceiling', 'never improve', 'never get better', 'not good enough',
    'why do i play', 'i am washed', "i'm washed", 'im washed', 'no talent'
  ],
  streak_loss: [
    'lost again', 'three in a row', '3 in a row', 'four in a row', '4 in a row',
    'five in a row', '5 in a row', 'lose streak', 'losing streak', 'loss streak',
    'losestreak', 'demoted', 'deranked', 'lost all', 'keep losing', 'lost like'
  ],
  burnout: [
    'tired', 'exhausted', 'been playing', 'all day', 'all night', 'hours',
    'burnt out', 'burned out', 'not fun', 'no fun', 'hate this game',
    'why do i keep playing', 'sick of'
  ],
  anxiety_queue: [
    'scared to', 'nervous', 'anxious', 'anxiety', 'dont want to queue',
    "don't want to queue", 'afraid', 'promo', 'promos', 'lp', 'demote',
    'pressure', 'scared of'
  ],
  stomped: [
    'stomped', 'rolled', 'no chance', 'unwinnable', 'never had a chance',
    'over at 10', 'over by 10', 'ff15', 'ff at 15', 'surrendered', 'gg go next',
    'lost at champ select', 'lost in champ select'
  ],
  close_loss: [
    'so close', 'almost won', 'nearly won', 'one fight', 'one teamfight',
    'threw the lead', 'threw a lead', 'was winning', 'ahead the whole',
    'base race', 'last fight'
  ],
  stop: [
    'one more', 'another game', 'queue again', 'requeue', 're queue',
    'should i keep playing', 'should i stop', 'keep going', 'end on a win'
  ]
};

/**
 * Match-context conditions that imply a tag regardless of what was typed.
 * Values are coerced: the Overwolf layer delivers numbers as strings, and a
 * bare `>=` against "3" silently fails to detect a real loss streak.
 */
function contextSignals(context = {}) {
  const tags = [];
  if (context.outcome === 'defeat') tags.push('tilt_acute');

  const lossStreak = toNumber(context.lossStreak);
  if (lossStreak !== null && lossStreak >= 2) tags.push('streak_loss', 'tilt_chronic');

  const sessionGames = toNumber(context.sessionGames);
  if (sessionGames !== null && sessionGames >= 5) tags.push('burnout');

  const duration = toNumberInRange(context.gameDurationSeconds, 1, MAX_GAME_SECONDS);
  if (duration !== null && duration < 20 * 60) tags.push('stomped');

  return tags;
}

/**
 * @param {string} message   what the player typed
 * @param {object} context   match context from the Overwolf background controller
 * @returns {string[]} unique signal tags, most-specific first
 */
export function detectSignals(message = '', context = {}) {
  const text = String(message).toLowerCase();
  const found = [];

  for (const [tag, patterns] of Object.entries(SIGNAL_PATTERNS)) {
    if (patterns.some((p) => text.includes(p))) found.push(tag);
  }

  // Identity language subsumes self-blame: if someone has slid from "I played
  // badly" to "I am bad", the identity technique is the one that matters.
  if (found.includes('identity')) {
    const i = found.indexOf('blame_self');
    if (i !== -1) found.splice(i, 1);
  }

  for (const tag of contextSignals(context)) {
    if (!found.includes(tag)) found.push(tag);
  }

  return found;
}

/** A technique's first tag is its subject; the rest are secondary relevance. */
const PRIMARY_MULTIPLIER = 1.5;
/** Words the player typed are stronger evidence than what we inferred. */
const TYPED_WEIGHT = 1;
const INFERRED_WEIGHT = 0.5;

/**
 * Weighted signals for ranking. Same detection as detectSignals, but keeps the
 * distinction between what the player said and what we merely inferred from the
 * scoreboard, so an explicit complaint outranks ambient match context.
 *
 * @returns {Map<string, number>}
 */
export function weighSignals(message = '', context = {}) {
  const weights = new Map();
  for (const tag of detectSignals(message)) weights.set(tag, TYPED_WEIGHT);
  for (const tag of contextSignals(context)) {
    if (!weights.has(tag)) weights.set(tag, INFERRED_WEIGHT);
  }
  return weights;
}

/**
 * Score and rank techniques against the detected signals.
 *
 * @param {string[]|Map<string,number>} signals  plain tags (all weighted 1) or weighted
 * @param {object}   [options]
 * @param {number}   [options.limit=2]     how many techniques to ground on
 * @param {string[]} [options.exclude=[]]  ids already used this session
 * @returns {Array<object>} technique entries, best match first
 */
export function selectTechniques(signals = [], options = {}) {
  const { limit = 2, exclude = [] } = options;

  const weights =
    signals instanceof Map ? signals : new Map([...signals].map((tag) => [tag, TYPED_WEIGHT]));
  const has = (tag) => weights.has(tag);

  const scored = library.techniques
    .filter((t) => !exclude.includes(t.id))
    .map((t) => {
      let score = t.tags.reduce((total, tag, index) => {
        const weight = weights.get(tag) ?? 0;
        return total + weight * (index === 0 ? PRIMARY_MULTIPLIER : 1);
      }, 0);

      // A player who is still hot needs a reset or a reframe, not a debrief.
      // Reflection lands only once the acute spike has passed.
      if (has('tilt_acute')) {
        if (t.kind === 'reset') score += 0.25;
        if (t.kind === 'reflect') score -= 1;
      }
      // Only surface stopping advice when something actually points at it.
      if (t.kind === 'stop' && !has('stop') && !has('streak_loss')) {
        score -= 1;
      }

      return { technique: t, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.technique.id.localeCompare(b.technique.id));

  return scored.slice(0, limit).map((entry) => entry.technique);
}

/**
 * Fallback when nothing scores: a neutral opening that never feels like advice.
 *
 * Honours `exclude`, because in a long session everything eventually lands in
 * the used list and re-serving the same fallback every turn makes Recall start
 * looping. When even the fallbacks are exhausted, returning nothing is correct
 * — the prompt holds up on its own and repeating material is worse than none.
 */
export function defaultTechniques(limit = 1, exclude = []) {
  const preferred = ['name-the-feeling', 'ninety-second-rule', 'somatic-reset'];

  return preferred
    .filter((id) => !exclude.includes(id))
    .map((id) => library.techniques.find((t) => t.id === id))
    .filter(Boolean)
    .slice(0, limit);
}

export { library };
