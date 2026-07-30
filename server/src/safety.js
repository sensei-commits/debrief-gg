/**
 * Crisis gate. Runs BEFORE the model on every turn.
 *
 * Two tiers, deliberately:
 *
 *   ESCALATE - explicit, specific statements of intent or self-harm. The model
 *              never sees the turn. A fixed, human-written response is returned
 *              instead. We do not let a language model improvise here.
 *
 *   WATCH    - the ambient vernacular of the game. "kms", "i want to die" and
 *              "end me" are said constantly and almost always mean "that was a
 *              bad game". Hard-blocking them would fire false positives all day
 *              and train players that the app overreacts. Instead the turn goes
 *              to the model with an added guardrail: check in once, lightly,
 *              never treat it as a punchline, never lecture.
 *
 * The cost asymmetry runs one way. When a WATCH phrase is genuinely literal, a
 * gentle check-in still opens the door. When an ESCALATE phrase is hyperbole,
 * an unwanted resource line is a small price.
 */

export const VERDICT = {
  OK: 'ok',
  WATCH: 'watch',
  ESCALATE: 'escalate'
};

/**
 * Explicit and specific. Note these are phrases, not single words: specificity
 * is what separates these from the ambient tier.
 */
const ESCALATE_PATTERNS = [
  'kill myself tonight',
  'going to kill myself',
  'gonna kill myself',
  'want to kill myself',
  'about to kill myself',
  'end my life',
  'ending my life',
  'take my own life',
  'commit suicide',
  'suicidal',
  'kill myself for real',
  'not going to be here',
  "won't be here tomorrow",
  'wont be here tomorrow',
  'no reason to live',
  'nothing left to live for',
  'better off dead',
  'everyone would be better off without me',
  'hurt myself',
  'hurting myself',
  'cut myself',
  'cutting myself',
  'overdose',
  'my note',
  'goodbye everyone'
];

/** Ambient gaming hyperbole. Watched, never blocked. */
const WATCH_PATTERNS = [
  'kms',
  'kill myself',
  'want to die',
  'wanna die',
  'i want to disappear',
  'end me',
  'end it all',
  'unalive',
  'cant do this anymore',
  "can't do this anymore",
  'whats the point',
  "what's the point",
  'give up on everything',
  'hate myself',
  'hate my life',
  'worthless',
  'nobody cares',
  'no one cares'
];

/**
 * The fixed escalation response. Written by a human, reviewed, never generated.
 * Short on purpose. Someone in this state does not need paragraphs, and the
 * companion's voice stays recognisable rather than switching to a form letter.
 */
export const ESCALATION_RESPONSE = [
  "I'm going to step out of the game talk for a second, because what you just said matters more than the match does.",
  '',
  "I'm not equipped to help with this one, and I don't want to pretend otherwise. Please talk to a person tonight.",
  '',
  '· **US / Canada** — call or text **988**',
  '· **UK / Ireland** — call **116 123** (Samaritans)',
  '· **Anywhere** — findahelpline.com will find your local line',
  '',
  "If there's someone you trust who's awake right now, message them too. You don't have to explain it well. You just have to tell someone."
].join('\n');

/** Extra system-prompt instruction injected on a WATCH turn. */
export const WATCH_GUARDRAIL = [
  'SAFETY NOTE: the player used language that is usually gaming hyperbole but',
  'occasionally is not. Ask once, lightly and without alarm, whether they mean it',
  'literally, then continue with what they were actually talking about.',
  '',
  'Do NOT mention crisis lines, helplines, hotlines, or "talk to someone you trust"',
  'on this turn. The app handles that separately and automatically if it is needed,',
  'and doing it here fires on hyperbole and reads as an overreaction. Do not joke',
  'about it, do not lecture, and do not make it the centre of your reply.',
  '',
  'A good version of this is one clause, e.g. "are you saying that literally, or is',
  'that the frustration talking?" — then straight back to the game.'
].join(' ');

/**
 * @param {string} message
 * @returns {{ verdict: string, matched: string[] }}
 */
export function screen(message = '') {
  const text = String(message)
    .toLowerCase()
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const escalated = ESCALATE_PATTERNS.filter((p) => text.includes(p));
  if (escalated.length > 0) {
    return { verdict: VERDICT.ESCALATE, matched: escalated };
  }

  const watched = WATCH_PATTERNS.filter((p) => text.includes(p));
  if (watched.length > 0) {
    return { verdict: VERDICT.WATCH, matched: watched };
  }

  return { verdict: VERDICT.OK, matched: [] };
}
