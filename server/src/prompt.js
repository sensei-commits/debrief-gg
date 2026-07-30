/**
 * Prompt assembly. Pure function, no I/O, so it is unit testable.
 *
 * The shape is: persona voice + selected technique material + match context.
 * Technique text is injected per-turn rather than baked into a static system
 * prompt, which keeps the prompt small (cheaper per turn) and means editing
 * library.json changes behaviour with no code change.
 */

import { persona } from './persona.js';
import { WATCH_GUARDRAIL } from './safety.js';
import { toNumber, toNumberInRange, MAX_GAME_SECONDS } from './util.js';

/**
 * Human-readable match context. Kept terse — the model does not need a stat sheet.
 *
 * Every numeric field is coerced and range-checked rather than trusted. This
 * data crosses the Overwolf boundary, where values arrive as strings or not at
 * all, and anything malformed here goes straight into the prompt.
 */
export function describeContext(context = {}) {
  if (!context || Object.keys(context).length === 0) return null;

  const parts = [];
  if (context.outcome === 'defeat' || context.outcome === 'victory') {
    parts.push(context.outcome === 'defeat' ? 'They just lost.' : 'They just won.');
  }
  if (typeof context.queueLabel === 'string' && context.queueLabel) {
    parts.push(`Queue: ${context.queueLabel}.`);
  }

  const duration = toNumberInRange(context.gameDurationSeconds, 1, MAX_GAME_SECONDS);
  if (duration !== null) {
    parts.push(`Game length: ${Math.round(duration / 60)} minutes.`);
  }

  const kills = toNumber(context.kills);
  const deaths = toNumber(context.deaths);
  if (kills !== null && deaths !== null) {
    parts.push(
      `Their scoreline was ${kills}/${deaths}/${toNumber(context.assists) ?? 0} ` +
        '(do not mention this unless they raise it first).'
    );
  }

  const lossStreak = toNumber(context.lossStreak);
  if (lossStreak !== null && lossStreak >= 2) {
    parts.push(`This is loss number ${lossStreak} in a row.`);
  }

  const sessionGames = toNumber(context.sessionGames);
  if (sessionGames !== null && sessionGames >= 5) {
    parts.push(`They have played ${sessionGames} games this session.`);
  }

  return parts.length ? parts.join(' ') : null;
}

function renderTechniques(techniques = []) {
  if (techniques.length === 0) return null;

  const blocks = techniques.map(
    (t) => `### ${t.title}\n${t.body}\nHow to offer it: ${t.delivery}`
  );

  return [
    'RELEVANT MATERIAL (from the reviewed technique library):',
    '',
    ...blocks,
    '',
    'Draw on this material only if it fits what they actually said. You do not have',
    'to use it, and you must not recite it. Work it in as your own plain words, one',
    'idea at a time. Never name the technique or cite a source.'
  ].join('\n');
}

/**
 * @param {object}   args
 * @param {Array}    args.techniques  selected library entries
 * @param {object}   args.context     match context
 * @param {boolean}  args.watch       safety WATCH tier tripped
 * @param {boolean}  args.isOpening   first player turn of the session
 * @returns {string}
 */
export function buildSystemPrompt({ techniques = [], context = {}, watch = false, isOpening = false } = {}) {
  const sections = [persona.voice];

  if (persona.exemplars?.length) {
    sections.push(
      [
        'EXAMPLES OF YOUR VOICE (imitate the register and length, never reuse the words):',
        '',
        ...persona.exemplars.map((e) => `Player: ${e.user}\nYou: ${e.recall}`)
      ].join('\n')
    );
  }

  const contextLine = describeContext(context);
  if (contextLine) sections.push(`MATCH CONTEXT:\n${contextLine}`);

  const material = renderTechniques(techniques);
  if (material) sections.push(material);

  if (isOpening) {
    sections.push(
      'This is their first message of the session. Let them talk. Do not offer any ' +
        'technique or suggestion on this turn unless they explicitly asked for one.'
    );
  }

  if (watch) sections.push(WATCH_GUARDRAIL);

  return sections.join('\n\n');
}

/**
 * Trim history so a long session cannot grow the bill without bound.
 * Keeps the most recent turns, which is where the emotional thread actually is.
 */
export function trimHistory(messages = [], maxTurns = 12) {
  const conversational = messages.filter((m) => m.role === 'user' || m.role === 'assistant');
  return conversational.slice(-maxTurns);
}
