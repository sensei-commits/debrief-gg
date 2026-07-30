import test from 'node:test';
import assert from 'node:assert/strict';

import { runChat, latestUserText } from '../server/src/chat.js';
import { buildSystemPrompt, describeContext, trimHistory } from '../server/src/prompt.js';
import { ESCALATION_RESPONSE, WATCH_GUARDRAIL } from '../server/src/safety.js';
import { persona } from '../server/src/persona.js';

/** Provider that records what it was asked and returns a fixed reply. */
function recordingProvider() {
  const calls = [];
  return {
    calls,
    name: 'recording',
    async *streamChat({ system, messages }) {
      calls.push({ system, messages });
      yield 'ok';
    }
  };
}

async function collect(generator) {
  const events = [];
  for await (const event of generator) events.push(event);
  return events;
}

test('escalation never reaches the provider', async () => {
  const provider = recordingProvider();
  const events = await collect(
    runChat({
      messages: [{ role: 'user', content: 'i am going to kill myself tonight' }],
      provider
    })
  );

  assert.equal(provider.calls.length, 0, 'the model must not see this turn');

  const text = events.filter((e) => e.type === 'delta').map((e) => e.text).join('');
  assert.equal(text, ESCALATION_RESPONSE);
  assert.equal(events.at(-1).escalated, true);
});

test('the opening turn grounds on no technique', async () => {
  const provider = recordingProvider();
  const events = await collect(
    runChat({
      messages: [{ role: 'user', content: 'jungler griefed me from minute 3' }],
      context: { outcome: 'defeat' },
      provider
    })
  );

  const meta = events.find((e) => e.type === 'meta');
  assert.deepEqual(meta.techniques, [], 'let them talk before handing over a method');
  assert.match(provider.calls[0].system, /first message of the session/);
});

test('later turns ground on selected technique material', async () => {
  const provider = recordingProvider();
  const events = await collect(
    runChat({
      messages: [
        { role: 'user', content: 'that was awful' },
        { role: 'assistant', content: 'What is still bothering you?' },
        { role: 'user', content: 'jungler inted and my team flamed me' }
      ],
      context: { outcome: 'defeat' },
      provider
    })
  );

  const meta = events.find((e) => e.type === 'meta');
  assert.ok(meta.techniques.length > 0);
  assert.match(provider.calls[0].system, /RELEVANT MATERIAL/);
});

test('a watch-tier phrase reaches the provider with a guardrail attached', async () => {
  const provider = recordingProvider();
  await collect(
    runChat({
      messages: [
        { role: 'user', content: 'bad game' },
        { role: 'assistant', content: 'What happened?' },
        { role: 'user', content: 'kms that was so bad' }
      ],
      provider
    })
  );

  assert.equal(provider.calls.length, 1, 'hyperbole must not be blocked');
  assert.match(provider.calls[0].system, /SAFETY NOTE/);
});

test('provider failure surfaces as an error event, not a crash', async () => {
  const provider = {
    name: 'broken',
    // eslint-disable-next-line require-yield
    async *streamChat() {
      throw new Error('upstream exploded');
    }
  };

  const events = await collect(
    runChat({ messages: [{ role: 'user', content: 'hello' }], provider })
  );

  assert.equal(events.at(-1).type, 'error');
  assert.match(events.at(-1).message, /upstream exploded/);
});

test('the scoreline is passed but explicitly fenced off', () => {
  const described = describeContext({ outcome: 'defeat', kills: 2, deaths: 9, assists: 1 });
  assert.match(described, /2\/9\/1/);
  assert.match(described, /do not mention this unless they raise it first/);
});

test('the system prompt always carries the persona voice', () => {
  const prompt = buildSystemPrompt({});
  assert.match(prompt, /You are Recall/);
  assert.match(prompt, /Never claim to be a therapist/);
});

test('voice exemplars are injected', () => {
  // Tone follows examples far more reliably than prohibitions. Live testing
  // showed the voice drifting into gamer slang and filler openers without these.
  const prompt = buildSystemPrompt({});
  assert.match(prompt, /EXAMPLES OF YOUR VOICE/);
  for (const exemplar of persona.exemplars) {
    assert.ok(prompt.includes(exemplar.recall), `missing exemplar: ${exemplar.user}`);
  }
});

test('exemplars do not duplicate authored openers', () => {
  // An exemplar that matches an opener verbatim teaches the model to replay the
  // opener back at the player on their first reply.
  const openers = Object.values(persona.openers).flat();
  for (const exemplar of persona.exemplars) {
    assert.ok(!openers.includes(exemplar.recall), `exemplar collides with an opener: ${exemplar.recall}`);
  }
});

test('the watch guardrail forbids surfacing crisis resources', () => {
  // Regression: live testing had Recall replying "please call a crisis line" to
  // "kms", which is an overreaction to ordinary League vernacular. Escalation
  // is handled separately and deterministically.
  assert.match(WATCH_GUARDRAIL, /Do NOT mention crisis lines/);
  assert.match(buildSystemPrompt({ watch: true }), /Do NOT mention crisis lines/);
});

test('latestUserText finds the last real player turn', () => {
  assert.equal(
    latestUserText([
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'reply' },
      { role: 'user', content: '  second  ' }
    ]),
    'second'
  );
});

test('an empty or whitespace-only turn yields nothing to respond to', () => {
  // The relay rejects on this before calling DeepSeek — an empty turn used to
  // buy a generated "Ready when you are." for real money.
  assert.equal(latestUserText([{ role: 'user', content: '' }]), '');
  assert.equal(latestUserText([{ role: 'user', content: '   \n\t  ' }]), '');
  assert.equal(latestUserText([{ role: 'assistant', content: 'opener only' }]), '');
  assert.equal(latestUserText([{ role: 'user', content: null }]), '');
  assert.equal(latestUserText([]), '');
});

test('history is trimmed so a long session cannot grow without bound', () => {
  const long = Array.from({ length: 40 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `m${i}`
  }));

  const trimmed = trimHistory(long, 12);
  assert.equal(trimmed.length, 12);
  assert.equal(trimmed.at(-1).content, 'm39', 'the recent turns are the ones that matter');
});
