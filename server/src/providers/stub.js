/**
 * Offline provider. No network, no key, no cost.
 *
 * Exists so the whole Overwolf flow — window spawning, streaming render,
 * history, closers — can be driven end to end without spending anything and
 * without League running. Replies are deliberately Recall-shaped so UI work
 * against the stub does not mislead about line lengths and pacing.
 */

const REPLIES = [
  "That's a rough way for it to end. What's the part that's still bothering you?",
  'Understandable. Is it this game specifically, or has tonight been building to it?',
  "Okay. You don't have to have a tidy explanation for it.",
  'Before you decide anything about queueing again — how long have you been playing?',
  'That tracks. What would you want to be different about the next one?'
];

export function createStubProvider() {
  let turn = 0;

  return {
    name: 'stub',

    async *streamChat({ messages }) {
      const reply = REPLIES[turn % REPLIES.length];
      turn += 1;

      // Emit word by word so the client's streaming path is genuinely exercised.
      for (const word of reply.split(' ')) {
        await new Promise((resolve) => setTimeout(resolve, 45));
        yield `${word} `;
      }

      void messages;
    }
  };
}
