/**
 * DeepSeek provider. OpenAI-compatible chat completions endpoint.
 *
 * Streaming matters here more than it usually does: the product is a person
 * venting at 1am, and a four second wait on a blank panel reads as "nobody is
 * there". Tokens arriving as they generate is most of the felt quality.
 */

const DEFAULT_BASE_URL = 'https://api.deepseek.com';
const DEFAULT_MODEL = 'deepseek-chat';

export function createDeepSeekProvider({
  apiKey = process.env.DEEPSEEK_API_KEY,
  baseUrl = process.env.DEEPSEEK_BASE_URL || DEFAULT_BASE_URL,
  model = process.env.DEEPSEEK_MODEL || DEFAULT_MODEL
} = {}) {
  if (!apiKey) {
    throw new Error(
      'DEEPSEEK_API_KEY is not set. Set it, or run with DEBRIEF_PROVIDER=stub for offline development.'
    );
  }

  return {
    name: 'deepseek',

    /**
     * @returns {AsyncGenerator<string>} text deltas
     */
    async *streamChat({ system, messages, signal }) {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          stream: true,
          // Warm but not florid. Too low and Recall repeats phrasings across a
          // session, which reads as scripted in exactly the wrong product.
          temperature: 0.8,
          max_tokens: 400,
          messages: [{ role: 'system', content: system }, ...messages]
        })
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`DeepSeek ${response.status}: ${detail.slice(0, 300)}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        // SSE frames are newline delimited; the final partial line stays buffered.
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;

          const payload = trimmed.slice(5).trim();
          if (payload === '[DONE]') return;

          try {
            const delta = JSON.parse(payload)?.choices?.[0]?.delta?.content;
            if (delta) yield delta;
          } catch {
            // A malformed frame mid-stream is not worth killing the session over.
          }
        }
      }
    }
  };
}
