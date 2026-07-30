/**
 * Client for the chat relay. Consumes the SSE stream via fetch + ReadableStream
 * rather than EventSource, because EventSource cannot issue a POST.
 */

import { getApiBase, FALLBACK_PERSONA } from './config.js';

export async function fetchPersona() {
  try {
    const response = await fetch(`${getApiBase()}/persona`);
    if (!response.ok) throw new Error(String(response.status));
    return await response.json();
  } catch {
    return FALLBACK_PERSONA;
  }
}

/**
 * @param {object}   args
 * @param {Array}    args.messages
 * @param {object}   args.context
 * @param {string[]} args.usedTechniques
 * @param {(text: string) => void} args.onDelta
 * @param {(meta: object) => void} [args.onMeta]
 * @param {AbortSignal} [args.signal]
 * @returns {Promise<{techniques: string[], escalated: boolean}>}
 */
export async function streamChat({
  messages,
  context,
  usedTechniques = [],
  onDelta,
  onMeta = () => {},
  signal
}) {
  const response = await fetch(`${getApiBase()}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, context, usedTechniques }),
    signal
  });

  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.error || `Relay returned ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let result = { techniques: [], escalated: false };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';

    for (const frame of frames) {
      const line = frame.split('\n').find((l) => l.startsWith('data:'));
      if (!line) continue;

      let event;
      try {
        event = JSON.parse(line.slice(5).trim());
      } catch {
        continue;
      }

      if (event.type === 'delta') onDelta(event.text);
      else if (event.type === 'meta') onMeta(event);
      else if (event.type === 'done') {
        result = { techniques: event.techniques ?? [], escalated: Boolean(event.escalated) };
      } else if (event.type === 'error') {
        throw new Error(event.message);
      }
    }
  }

  return result;
}
