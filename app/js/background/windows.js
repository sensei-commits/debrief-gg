/**
 * Promise wrappers around overwolf.windows. The native API is callback-based
 * with a {status, window} envelope; everything downstream is async/await.
 */

/* global overwolf */

export function obtain(name) {
  return new Promise((resolve, reject) => {
    overwolf.windows.obtainDeclaredWindow(name, (result) => {
      if (result.success) resolve(result.window);
      else reject(new Error(`Could not obtain window "${name}": ${result.error}`));
    });
  });
}

export async function restore(name) {
  const win = await obtain(name);
  return new Promise((resolve) => overwolf.windows.restore(win.id, () => resolve(win)));
}

export async function close(name) {
  const win = await obtain(name);
  return new Promise((resolve) => overwolf.windows.close(win.id, () => resolve()));
}

export async function isOpen(name) {
  const win = await obtain(name);
  return win.stateEx === 'normal' || win.stateEx === 'maximized';
}

/** Is League currently the running game? */
export function runningGameIsLol() {
  return new Promise((resolve) => {
    overwolf.games.getRunningGameInfo((info) => {
      resolve(Boolean(info?.isRunning && Math.floor(info.id / 10) === 5426));
    });
  });
}
