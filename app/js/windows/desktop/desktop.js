/**
 * Home window: manual entry point, local history, relay settings.
 *
 * The "I had a bad game" button matters more than it looks. Automatic
 * detection only fires on a detected loss, and plenty of the games worth
 * talking about are wins that felt terrible, or losses where the announcer
 * event was missed. This is the escape hatch for all of them.
 */

/* global overwolf */

import { getApiBase, setApiBase } from '../../shared/config.js';
import { listSessions, clearHistory } from '../../shared/history.js';

const IS_OVERWOLF = typeof overwolf !== 'undefined' && Boolean(overwolf.windows);

const el = {
  open: document.getElementById('open'),
  sessions: document.getElementById('sessions'),
  apiBase: document.getElementById('api-base'),
  saveApi: document.getElementById('save-api'),
  clearHistory: document.getElementById('clear-history'),
  settingsStatus: document.getElementById('settings-status'),
  relayStatus: document.getElementById('relay-status'),
  diagnostics: document.getElementById('diagnostics'),
  simulate: document.getElementById('simulate'),
  simulateStatus: document.getElementById('simulate-status'),
  minimize: document.getElementById('minimize'),
  quit: document.getElementById('quit')
};

/** State machine phases, said the way a person would say them. */
const PHASE_LABEL = {
  idle: 'Not in a game',
  in_match: 'In a match',
  awaiting_lobby: 'Lost — waiting for the post-game screen',
  post_match: 'After a match'
};

function relativeTime(timestamp) {
  const minutes = Math.round((Date.now() - timestamp) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

function renderSessions() {
  const sessions = listSessions();

  el.sessions.textContent = '';

  if (sessions.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'Nothing here yet. That is fine — there is no streak to keep.';
    el.sessions.appendChild(empty);
    return;
  }

  // Built as nodes rather than an HTML string: the excerpt is whatever the
  // player typed while venting, and textContent cannot be escaped wrongly.
  for (const s of sessions) {
    const first = s.messages.find((m) => m.role === 'user')?.content ?? '';
    const label = s.context?.queueLabel ? ` · ${s.context.queueLabel}` : '';

    const row = document.createElement('div');
    row.className = 'session';

    const when = document.createElement('div');
    when.className = 'when';
    when.textContent = `${relativeTime(s.startedAt)}${label}`;

    const excerpt = document.createElement('div');
    excerpt.className = 'excerpt';
    excerpt.textContent = first;

    row.append(when, excerpt);
    el.sessions.appendChild(row);
  }
}

/** Ask the background page what it can see. Null outside Overwolf. */
function readDiagnostics() {
  return new Promise((resolve) => {
    if (!IS_OVERWOLF) return resolve(null);
    overwolf.windows.getMainWindow((main) => resolve(main?.debrief?.getDiagnostics?.() ?? null));
  });
}

/** false means registration gave up; null means it has not finished trying. */
function feedLabel(features) {
  if (features === false) return 'Not connected';
  if (!features) return 'Connecting…';
  return `Connected (${features.length} feeds)`;
}

function diagnosticRow(label, value) {
  const row = document.createElement('div');
  row.className = 'session';

  const when = document.createElement('div');
  when.className = 'when';
  when.textContent = label;

  const excerpt = document.createElement('div');
  excerpt.className = 'excerpt';
  excerpt.textContent = value;

  row.append(when, excerpt);
  return row;
}

async function renderDiagnostics() {
  const info = await readDiagnostics();

  el.diagnostics.textContent = '';

  if (!info) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'Only available when running inside Overwolf.';
    el.diagnostics.appendChild(empty);
    return;
  }

  const phase = info.lastLauncherPhase
    ? `${info.lastLauncherPhase} · ${relativeTime(info.lastLauncherPhaseAt)}`
    : 'Nothing yet — open League';

  el.diagnostics.append(
    diagnosticRow('Match events', feedLabel(info.gameFeatures)),
    diagnosticRow('Client events', feedLabel(info.launcherFeatures)),
    diagnosticRow('Client phase', phase),
    diagnosticRow('Right now', PHASE_LABEL[info.phase] ?? info.phase)
  );
}

async function checkRelay() {
  try {
    const response = await fetch(`${getApiBase()}/health`);
    const body = await response.json();
    el.relayStatus.textContent =
      body.provider === 'stub' ? 'Relay connected (offline stub)' : 'Relay connected';
  } catch {
    el.relayStatus.textContent = 'Relay unreachable';
  }
}

function openCompanion() {
  if (!IS_OVERWOLF) return;

  overwolf.windows.getMainWindow((main) => {
    main?.debrief?.flagBadGame?.();
  });
}

function simulateLostMatch() {
  if (!IS_OVERWOLF) return;

  overwolf.windows.getMainWindow((main) => {
    main?.debrief?.simulateLostMatch?.();
    el.simulateStatus.textContent = 'Waiting for the post-game screen.';
    renderDiagnostics();
  });
}

function bind() {
  el.open.addEventListener('click', openCompanion);
  el.simulate.addEventListener('click', simulateLostMatch);

  el.apiBase.value = getApiBase();

  el.saveApi.addEventListener('click', () => {
    setApiBase(el.apiBase.value.trim());
    el.settingsStatus.textContent = 'Saved.';
    setTimeout(() => (el.settingsStatus.textContent = ''), 2000);
    checkRelay();
  });

  el.clearHistory.addEventListener('click', () => {
    clearHistory();
    renderSessions();
    el.settingsStatus.textContent = 'History deleted.';
    setTimeout(() => (el.settingsStatus.textContent = ''), 2000);
  });

  el.minimize.addEventListener('click', () => {
    if (IS_OVERWOLF) overwolf.windows.getCurrentWindow((r) => overwolf.windows.minimize(r.window.id));
  });

  el.quit.addEventListener('click', () => {
    if (IS_OVERWOLF) overwolf.windows.getCurrentWindow((r) => overwolf.windows.close(r.window.id));
  });
}

bind();
renderSessions();
checkRelay();
renderDiagnostics();
// Polled rather than pushed: the background page has no channel back to this
// window, and a second of latency on a diagnostics panel costs nothing.
setInterval(renderDiagnostics, 1000);
