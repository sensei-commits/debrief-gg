/**
 * Companion window.
 *
 * Runs in two environments: inside Overwolf, and inside the sim harness in a
 * plain browser. The `env` adapter below is the only place that knows which,
 * so the entire conversation flow can be exercised without League running.
 */

/* global overwolf */

import { fetchPersona, streamChat } from '../../shared/api-client.js';
import { openerKey } from '../../shared/match-machine.js';
import { saveSession } from '../../shared/history.js';

const IS_OVERWOLF = typeof overwolf !== 'undefined' && Boolean(overwolf.windows);

/** Show the closing nudge once the conversation has actually gone somewhere. */
const CLOSER_AFTER_TURNS = 3;

const el = {
  panel: document.getElementById('panel'),
  drag: document.getElementById('drag'),
  close: document.getElementById('close'),
  name: document.getElementById('name'),
  tagline: document.getElementById('tagline'),
  thread: document.getElementById('thread'),
  closer: document.getElementById('closer'),
  closerText: document.getElementById('closer-text'),
  input: document.getElementById('input'),
  send: document.getElementById('send'),
  error: document.getElementById('error'),
  disclaimer: document.getElementById('disclaimer')
};

const session = {
  id: `s_${Date.now()}`,
  startedAt: Date.now(),
  context: {},
  messages: [],
  usedTechniques: [],
  streaming: false,
  closerShown: false
};

let persona = null;

/* ------------------------------------------------------------------ *
 * Environment adapter
 * ------------------------------------------------------------------ */

const env = {
  async getContext() {
    if (IS_OVERWOLF) {
      return new Promise((resolve) => {
        overwolf.windows.getMainWindow((main) => {
          const context = main?.debrief?.getPendingContext?.() ?? {};
          main?.debrief?.clearPendingContext?.();
          resolve(context);
        });
      });
    }

    // Sim: context arrives base64-encoded on the query string.
    const raw = new URLSearchParams(location.search).get('context');
    if (!raw) return { trigger: 'manual' };
    try {
      return JSON.parse(atob(raw));
    } catch {
      return { trigger: 'manual' };
    }
  },

  dragMove() {
    if (IS_OVERWOLF) overwolf.windows.getCurrentWindow((r) => overwolf.windows.dragMove(r.window.id));
  },

  close() {
    if (IS_OVERWOLF) overwolf.windows.getCurrentWindow((r) => overwolf.windows.close(r.window.id));
    else document.body.classList.add('closed');
  }
};

/* ------------------------------------------------------------------ *
 * Rendering
 * ------------------------------------------------------------------ */

/**
 * Render text into a node, supporting **bold** and nothing else.
 *
 * Builds DOM nodes instead of assigning innerHTML. An escape-then-regex version
 * was safe, but it rested the whole render path on one regex staying correct —
 * and this path renders both raw player input and model output. Constructing
 * text nodes removes the class of bug rather than defending against it.
 */
function renderText(node, text) {
  node.textContent = '';

  // Splitting on a capturing group alternates plain / captured / plain / ...
  const parts = String(text).split(/\*\*(.+?)\*\*/g);

  parts.forEach((part, index) => {
    if (!part) return;
    if (index % 2 === 1) {
      const strong = document.createElement('strong');
      strong.textContent = part;
      node.appendChild(strong);
    } else {
      node.appendChild(document.createTextNode(part));
    }
  });
}

function addMessage(role, text = '') {
  const node = document.createElement('div');
  node.className = `msg ${role}`;
  renderText(node, text);
  el.thread.appendChild(node);
  scrollToEnd();
  return node;
}

function scrollToEnd() {
  el.thread.scrollTop = el.thread.scrollHeight;
}

function showError(message) {
  el.error.textContent = message;
  el.error.classList.add('visible');
}

function clearError() {
  el.error.classList.remove('visible');
}

function maybeShowCloser() {
  const recallTurns = session.messages.filter((m) => m.role === 'assistant').length;
  if (session.closerShown || recallTurns < CLOSER_AFTER_TURNS) return;

  session.closerShown = true;
  const closers = persona?.closers ?? [];
  el.closerText.textContent = closers[Math.floor(Math.random() * closers.length)] ?? '';
  el.closer.classList.add('visible');
  scrollToEnd();
}

/* ------------------------------------------------------------------ *
 * Conversation
 * ------------------------------------------------------------------ */

function setBusy(busy) {
  session.streaming = busy;
  el.send.disabled = busy || el.input.value.trim().length === 0;
  el.input.disabled = busy;
}

async function send() {
  const text = el.input.value.trim();
  if (!text || session.streaming) return;

  clearError();
  el.input.value = '';
  el.input.style.height = 'auto';

  const playerNode = addMessage('player', text);
  session.messages.push({ role: 'user', content: text });
  setBusy(true);

  const node = addMessage('recall', '');
  const cursor = document.createElement('span');
  cursor.className = 'typing';
  node.appendChild(cursor);

  let reply = '';

  try {
    const result = await streamChat({
      messages: session.messages,
      context: session.context,
      usedTechniques: session.usedTechniques,
      onDelta: (delta) => {
        reply += delta;
        renderText(node, reply);
        // Re-attach after the rebuild so the pulse trails the text as it lands.
        node.appendChild(cursor);
        scrollToEnd();
      }
    });

    for (const id of result.techniques) {
      if (!session.usedTechniques.includes(id)) session.usedTechniques.push(id);
    }
  } catch (error) {
    // Roll the turn back completely. Removing only the reply left the player's
    // own message on screen while dropping it from history, so a retry produced
    // a duplicate bubble and a transcript that disagreed with what was sent.
    node.remove();
    playerNode.remove();
    session.messages.pop();

    showError(
      error.message?.includes('fetch') || error.message?.includes('Failed')
        ? "Can't reach the relay right now. Your message wasn't sent."
        : error.message
    );

    // Restore the text BEFORE setBusy, which derives the send button's disabled
    // state from the input's current value.
    el.input.value = text;
    el.input.style.height = 'auto';
    el.input.style.height = `${Math.min(el.input.scrollHeight, 120)}px`;
    setBusy(false);
    el.input.focus();
    return;
  }

  cursor.remove();
  renderText(node, reply);

  session.messages.push({ role: 'assistant', content: reply });
  saveSession(session);
  setBusy(false);
  el.input.focus();
  maybeShowCloser();
}

/* ------------------------------------------------------------------ *
 * Wiring
 * ------------------------------------------------------------------ */

function bind() {
  el.drag.addEventListener('mousedown', (e) => {
    if (e.target.closest('.iconbtn')) return;
    env.dragMove();
  });

  el.close.addEventListener('click', () => {
    saveSession(session);
    env.close();
  });

  el.input.addEventListener('input', () => {
    el.input.style.height = 'auto';
    el.input.style.height = `${Math.min(el.input.scrollHeight, 120)}px`;
    el.send.disabled = session.streaming || el.input.value.trim().length === 0;
  });

  el.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });

  el.send.addEventListener('click', send);

  el.closer.querySelectorAll('.choice').forEach((button) => {
    button.addEventListener('click', () => {
      // No congratulation, no streak, no "see you tomorrow". Just close.
      saveSession(session);
      env.close();
    });
  });
}

async function init() {
  session.context = await env.getContext();
  persona = await fetchPersona();

  el.name.textContent = persona.name;
  el.tagline.textContent = persona.tagline;
  el.disclaimer.textContent = persona.disclaimer;

  // The opening line is authored, never generated. It is the moment that
  // decides whether the player engages at all, and it must not cost a request.
  const key = openerKey(session.context);
  const bucket = persona.openers?.[key] ?? persona.openers?.defeat ?? [];
  const opener = bucket[Math.floor(Math.random() * bucket.length)];

  if (opener) {
    addMessage('recall', opener);
    session.messages.push({ role: 'assistant', content: opener });
  }

  bind();
  el.input.focus();
}

init();
