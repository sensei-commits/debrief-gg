/**
 * Debrief GG chat relay.
 *
 * Zero dependencies on purpose: node:http is enough for three endpoints, and a
 * dependency-free server means no install step, no audit surface, and a Railway
 * deploy that cannot break on a transitive update.
 *
 * Stateless. No database, no accounts. Session history lives on the player's
 * own machine, which is both free to run and the reason people will actually
 * say the honest version of what happened.
 */

import http from 'node:http';
import { runChat, latestUserText } from './chat.js';
import { displayPersona } from './persona.js';
import { createDeepSeekProvider } from './providers/deepseek.js';
import { createStubProvider } from './providers/stub.js';

const PORT = process.env.PORT || 8787;
const PROVIDER_NAME = process.env.DEBRIEF_PROVIDER || (process.env.DEEPSEEK_API_KEY ? 'deepseek' : 'stub');

const provider = PROVIDER_NAME === 'stub' ? createStubProvider() : createDeepSeekProvider();

/**
 * Crude per-IP rate limit. This is not abuse prevention, it is bill protection:
 * one runaway client should not be able to spend the month's budget in an hour.
 */
const RATE = { windowMs: 60_000, max: 20 };
const buckets = new Map();

function rateLimited(ip) {
  const now = Date.now();
  const bucket = buckets.get(ip) ?? { count: 0, resetAt: now + RATE.windowMs };

  if (now > bucket.resetAt) {
    bucket.count = 0;
    bucket.resetAt = now + RATE.windowMs;
  }

  bucket.count += 1;
  buckets.set(ip, bucket);

  // Keep the map from growing forever on a long-lived process.
  if (buckets.size > 5000) {
    for (const [key, value] of buckets) {
      if (now > value.resetAt) buckets.delete(key);
    }
  }

  return bucket.count > RATE.max;
}

function cors(res) {
  // No credentials and nothing sensitive is served, and the Overwolf app's
  // origin is an overwolf-extension:// URI that varies per build.
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function json(res, status, body) {
  cors(res);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readJson(req, limitBytes = 64 * 1024) {
  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;
    if (size > limitBytes) throw new Error('Payload too large.');
    chunks.push(chunk);
  }

  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function handleChat(req, res) {
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress;
  if (rateLimited(ip)) {
    return json(res, 429, { error: 'Slow down for a moment.' });
  }

  let body;
  try {
    body = await readJson(req);
  } catch (error) {
    return json(res, 400, { error: error.message });
  }

  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (messages.length === 0) {
    return json(res, 400, { error: 'messages is required.' });
  }

  // Reject before the model is ever called. An empty or whitespace-only turn
  // has nothing to respond to, and paying DeepSeek to generate "Ready when you
  // are." is money spent on a request that should not have been made. The
  // client already blocks this; the guard is for anything hitting the API
  // directly.
  if (latestUserText(messages) === '') {
    return json(res, 400, { error: 'Nothing to respond to.' });
  }

  cors(res);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    // Railway sits behind a proxy; without this the stream can be buffered.
    'X-Accel-Buffering': 'no'
  });

  const controller = new AbortController();
  req.on('close', () => controller.abort());

  try {
    for await (const event of runChat({
      messages,
      context: body.context ?? {},
      usedTechniques: Array.isArray(body.usedTechniques) ? body.usedTechniques : [],
      provider,
      signal: controller.signal
    })) {
      if (res.writableEnded) break;
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    }
  } catch (error) {
    if (!res.writableEnded) {
      res.write(`data: ${JSON.stringify({ type: 'error', message: error.message })}\n\n`);
    }
  }

  if (!res.writableEnded) res.end();
}

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'OPTIONS') {
    cors(res);
    res.writeHead(204);
    return res.end();
  }

  if (req.method === 'GET' && pathname === '/health') {
    return json(res, 200, { ok: true, provider: provider.name });
  }

  if (req.method === 'GET' && pathname === '/persona') {
    return json(res, 200, displayPersona());
  }

  if (req.method === 'POST' && pathname === '/chat') {
    return handleChat(req, res);
  }

  return json(res, 404, { error: 'Not found.' });
});

server.listen(PORT, () => {
  console.log(`Debrief GG relay listening on :${PORT} (provider: ${provider.name})`);
});
