// npm's view and global installs of the cedarloom command and the app.
import { lstatSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { PACKAGE } from './plugin.mts';
import { run } from './process.mts';
import { complain } from './update-log.mts';
import { LIMITS, printable, readJson } from './values.mts';

export const NPM_LIMITS = { timeout: 300_000, killSignal: 'SIGKILL' } as const;

// Reads the latest published version of @cedarloom/cli from npm; returns null when npm has no version yet (E404/ETARGET).
export function npmPublishedVersion(npm: string): string | null {
  const viewed = run(npm, ['view', PACKAGE, 'version'], NPM_LIMITS);
  if (viewed.status !== 0) {
    if (/\b(?:E404|ETARGET)\b/.test(viewed.stderr)) return null;
    throw new Error(`npm view ${PACKAGE} version failed: ${printable(viewed.stderr.trim())}`);
  }
  const version = viewed.stdout.trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`npm view ${PACKAGE} version returned no release version: ${printable(version)}`);
  return version;
}

// npm's global folder, empty when npm does not name one.
export function npmGlobalFolder(npm: string) {
  const root = run(npm, ['root', '--global'], LIMITS);
  const folder = root.stdout.trim();
  return root.status === 0 && isAbsolute(folder) ? folder : '';
}

// The CedarLoom app's npm package, which update keeps current where it is installed globally.
const APP = '@cedarloom/app';

// The app's version on npm that equals command, the cedarloom version whose documents the app reads; null while npm does not serve
// it, as for a few minutes after a release.
function appAt(npm: string, command: string): string | null {
  const out = run(npm, ['view', `${APP}@${command}`, 'version'], NPM_LIMITS);
  if (out.status !== 0) {
    if (/\bE(404|TARGET)\b/.test(out.stderr)) return null;
    throw new Error(`npm view ${APP} failed: ${printable(out.stderr.split('\n')[0] ?? '')}`);
  }
  return out.stdout.trim() === command ? command : null;
}
// A failed step of the app's update: the update goes on and exits 1.
function warn(text: string) {
  process.exitCode = 1;
  complain(`warning: ${text}`);
}
// Installs, where npm's global folder holds a registry install of the CedarLoom app, the app at command, the cedarloom version installed
// after this update: the app reads the documents of its own version.
// A linked app is named with its npm command and stays; a missing one is not installed. A failure warns, and the update goes on.
export function updateApp(npm: string, global: string, command: string) {
  const folder = global && join(global, APP);
  const found = folder === '' ? undefined : lstatSync(folder, { throwIfNoEntry: false });
  if (!found) return;
  if (!found.isDirectory()) return console.log(`${APP} in npm's global folder is a link and stays as it is`);
  let target: string | null;
  try { target = appAt(npm, command); } catch (e) { return warn(`${APP} stays as it is: ${(e as Error).message}`); }
  if (target === null) return console.log(`${APP} stays as it is: npm does not serve ${APP}@${command} yet; run cedarloom update again later`);
  const install = ['install', '--global', `${APP}@${target}`];
  const version = () => (readJson(join(folder, 'package.json')) as { version?: unknown } | undefined)?.version;
  const before = version();
  if (before === target) return console.log(`${APP}: ${target}, the version of cedarloom`);
  const out = run(npm, install, NPM_LIMITS);
  if (out.status !== 0) return warn(`${APP} stays at ${String(before)}: npm ${install.join(' ')} failed:\n${out.stderr.split('\n').map(printable).join('\n')}`);
  console.log(`${APP}: ${String(before)} to ${String(version())}, the version of cedarloom; restart a running app to use it`);
}
