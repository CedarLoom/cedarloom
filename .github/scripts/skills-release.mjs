// The skills range of plugins/cedarloom/core/skills-version.json (`constraint`, the plugin manifest's dependency on
// cedarloom-skills) takes the latest release of the skills repository. A skills marketplace that follows that release, as the
// README's install does, then still loads the plugin; a skills release outside the range fails this check until the pin moves.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './main.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const RELEASE = /^v(\d+)\.(\d+)\.(\d+)$/;

/** Whether the tilde range `constraint` (`~X.Y.Z`: at least X.Y.Z, below X.(Y+1).0) takes `version` (`X.Y.Z`). */
export function takes(constraint, version) {
  const range = /^~(\d+)\.(\d+)\.(\d+)$/.exec(constraint);
  if (!range) throw new Error(`skills constraint ${JSON.stringify(constraint)} is not ~X.Y.Z`);
  const release = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!release) throw new Error(`skills release ${JSON.stringify(version)} is not X.Y.Z`);
  const [, major, minor, patch] = range.map(Number);
  const [, vMajor, vMinor, vPatch] = release.map(Number);
  return vMajor === major && vMinor === minor && vPatch >= patch;
}

/** The highest release `vX.Y.Z` among the tags `git ls-remote --tags --refs` printed, as `X.Y.Z`; null for none. */
export function latestRelease(lsRemote) {
  const versions = lsRemote
    .split('\n')
    .map((line) => RELEASE.exec(line.split('\trefs/tags/')[1] ?? ''))
    .filter((match) => match !== null)
    .map((match) => match.slice(1).map(Number));
  versions.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const top = versions.at(-1);
  return top === undefined ? null : top.join('.');
}

if (isMain(import.meta.url)) {
  const pin = JSON.parse(readFileSync(join(root, 'plugins/cedarloom/core/skills-version.json'), 'utf8'));
  const listed = spawnSync('/usr/bin/git', ['ls-remote', '--tags', '--refs', `https://github.com/${pin.repo}.git`], {
    encoding: 'utf8',
    timeout: 60_000,
    killSignal: 'SIGKILL',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' },
  });
  if (listed.status !== 0) throw new Error(`git ls-remote ${pin.repo} failed: ${listed.error?.message ?? listed.stderr.trim()}`);
  const latest = latestRelease(listed.stdout);
  if (latest === null) throw new Error(`${pin.repo} has no vX.Y.Z release tag`);
  if (!takes(pin.constraint, latest)) {
    console.error(`::error::${pin.repo} released ${latest}, outside the skills range ${pin.constraint} of plugins/cedarloom/core/skills-version.json: a skills marketplace at that release refuses to load the plugin. Move the pin to ${latest} by the steps of docs/development.md#checks.`);
    process.exit(1);
  }
  console.log(`${pin.repo} ${latest} is inside the skills range ${pin.constraint}`);
}
