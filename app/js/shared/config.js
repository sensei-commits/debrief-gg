/**
 * Runtime config. Overwolf apps have no build step, so this is edited directly
 * rather than injected at compile time.
 */

const STORAGE_KEY = 'debrief.apiBase';

/** Change this to the Railway URL once deployed. */
export const DEFAULT_API_BASE = 'http://localhost:8787';

export function getApiBase() {
  try {
    return localStorage.getItem(STORAGE_KEY) || DEFAULT_API_BASE;
  } catch {
    return DEFAULT_API_BASE;
  }
}

export function setApiBase(url) {
  try {
    localStorage.setItem(STORAGE_KEY, url.replace(/\/+$/, ''));
  } catch {
    /* storage unavailable; fall back to the default for this run */
  }
}

/**
 * Embedded fallback so the window still renders something coherent when the
 * relay is unreachable. The server is the source of truth via GET /persona.
 */
export const FALLBACK_PERSONA = {
  id: 'recall',
  name: 'Recall',
  tagline: 'Someone to talk to after a bad one.',
  blurb: "Recall isn't a coach and won't review your gameplay unless you ask.",
  disclaimer:
    'Debrief GG is a peer-support companion, not therapy, counselling, or mental health treatment.',
  openers: {
    defeat: ["That one stung. You don't have to explain it."],
    defeat_streak: ["That's a few in a row now. Long night."],
    defeat_stomp: ['That was over early. Not much you could do with it.'],
    defeat_close: ['That was close enough to hurt more than a stomp does.'],
    manual: ['You flagged that one. What happened?']
  },
  closers: ['Next one, or done for tonight? Both fine.']
};
