/**
 * Session history, stored locally and never uploaded.
 *
 * This is a deliberate product decision, not a shortcut. People say the honest
 * version of what happened when it stays on their own machine, and the whole
 * value of the app depends on the honest version. It also means v1 has no
 * database, no accounts, and no hosting cost.
 */

const KEY = 'debrief.sessions';
const MAX_SESSIONS = 50;

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function write(sessions) {
  try {
    localStorage.setItem(KEY, JSON.stringify(sessions.slice(-MAX_SESSIONS)));
  } catch {
    /* quota or storage disabled; history is a nice-to-have, never load-bearing */
  }
}

export function listSessions() {
  return read().slice().reverse();
}

export function saveSession({ id, context, messages, startedAt }) {
  // A session where the player never said anything is not worth keeping.
  if (!messages.some((m) => m.role === 'user')) return;

  const sessions = read();
  const existing = sessions.findIndex((s) => s.id === id);
  const record = {
    id,
    startedAt: startedAt ?? Date.now(),
    updatedAt: Date.now(),
    context,
    messages
  };

  if (existing === -1) sessions.push(record);
  else sessions[existing] = record;

  write(sessions);
}

export function clearHistory() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing to do */
  }
}
