/**
 * Coerce a value to a finite number, or null.
 *
 * Match context arrives from the Overwolf layer, where the Game Events SDK
 * delivers numbers as strings, sometimes as `undefined`, and occasionally not
 * at all. Bare `??` and `>=` checks pass strings through silently: 'abc' / 60
 * becomes NaN and lands in the prompt as "Game length: NaN minutes", and
 * "three" >= 2 is false, so a real loss streak stops being detected.
 */
export function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Same, but rejects anything outside a sane range. */
export function toNumberInRange(value, min, max) {
  const n = toNumber(value);
  if (n === null || n < min || n > max) return null;
  return n;
}

/** Longest plausible League match. Anything beyond this is bad data, not a game. */
export const MAX_GAME_SECONDS = 90 * 60;
