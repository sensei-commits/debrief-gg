/**
 * Starts the relay pinned to the offline stub provider.
 *
 * A wrapper rather than `DEBRIEF_PROVIDER=stub node ...` in the npm script,
 * because that env-var prefix syntax is a shell-ism that does not work in
 * PowerShell, and adding cross-env for one line is not worth a dependency.
 */

process.env.DEBRIEF_PROVIDER = 'stub';
await import('./index.js');
