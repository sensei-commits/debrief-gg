/**
 * Chat orchestration: safety gate -> spine selection -> prompt -> provider.
 *
 * Yields structured events rather than raw text so the transport layer stays
 * dumb and the same generator can be driven from a test.
 */

import { screen, VERDICT, ESCALATION_RESPONSE } from './safety.js';
import {
  detectSignals,
  weighSignals,
  selectTechniques,
  defaultTechniques
} from './spine/selector.js';
import { buildSystemPrompt, trimHistory } from './prompt.js';

/**
 * The most recent thing the player actually said, trimmed. Returns '' when
 * there is nothing to respond to.
 *
 * Shared with the transport layer so the request guard and the generator agree
 * on what counts as a message — two separate implementations of "latest user
 * turn" would drift.
 */
export function latestUserText(messages = []) {
  const latest = [...messages].reverse().find((m) => m?.role === 'user');
  return typeof latest?.content === 'string' ? latest.content.trim() : '';
}

/**
 * @param {object} args
 * @param {Array}  args.messages          [{role, content}] full client history
 * @param {object} args.context           match context from the background controller
 * @param {string[]} args.usedTechniques  technique ids already grounded on this session
 * @param {object} args.provider
 * @param {AbortSignal} [args.signal]
 */
export async function* runChat({
  messages = [],
  context = {},
  usedTechniques = [],
  provider,
  signal
}) {
  const history = trimHistory(messages);
  const latestText = latestUserText(history);

  // 1. Safety gate. Escalation never reaches the model.
  const verdict = screen(latestText);
  if (verdict.verdict === VERDICT.ESCALATE) {
    yield { type: 'meta', escalated: true, techniques: [] };
    yield { type: 'delta', text: ESCALATION_RESPONSE };
    yield { type: 'done', escalated: true, techniques: [] };
    return;
  }

  // 2. Deterministic technique selection. Costs nothing.
  const signals = detectSignals(latestText, context);
  const isOpening = history.filter((m) => m.role === 'user').length <= 1;

  // On the opening turn the player gets to talk without being handed a method,
  // so we select nothing to ground on and let the prompt hold Recall back.
  let techniques = [];
  if (!isOpening) {
    techniques = selectTechniques(weighSignals(latestText, context), {
      limit: 2,
      exclude: usedTechniques
    });
    if (techniques.length === 0) techniques = defaultTechniques(1, usedTechniques);
  }

  const system = buildSystemPrompt({
    techniques,
    context,
    watch: verdict.verdict === VERDICT.WATCH,
    isOpening
  });

  const techniqueIds = techniques.map((t) => t.id);
  yield { type: 'meta', escalated: false, techniques: techniqueIds, signals };

  // 3. Generate.
  try {
    for await (const delta of provider.streamChat({ system, messages: history, signal })) {
      yield { type: 'delta', text: delta };
    }
    yield { type: 'done', escalated: false, techniques: techniqueIds };
  } catch (error) {
    if (error?.name === 'AbortError') return;
    yield { type: 'error', message: error?.message ?? 'Generation failed.' };
  }
}
