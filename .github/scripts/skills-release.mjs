// The skills range of plugins/cedarloom/core/skills-version.json (`constraint`, the plugin manifest's dependency on
// cedarloom-skills) takes the latest release of the skills repository. A skills marketplace that follows that release, as the
// README's install does, then still loads the plugin. A skills release outside the range only warns, as the workflow Skills pin moves
// the pin by a pull request that merges itself (docs/development.md#checks); a pin whose own version lies outside its range fails.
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

/** How a pin stands against the latest release: fail when its own version lies outside its range, warn when only the latest does. */
export const judge = (pin, latest) => (!takes(pin.constraint, pin.version) ? 'fail' : !takes(pin.constraint, latest) ? 'warn' : 'ok');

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
  // A pin whose range excludes the release it was tested with (the installed @cedarloom/skills) is a mistake of the pull request.
  const verdict = judge(pin, latest);
  if (verdict === 'fail') {
    console.error(`::error::skills-version.json pins ${pin.version} outside its own range ${pin.constraint}.`);
    process.exit(1);
  }
  if (verdict === 'warn') {
    const branch = `skills-pin/${latest}`;
    const open = spawnSync('/usr/bin/git', ['ls-remote', '--heads', `https://github.com/${process.env['GITHUB_REPOSITORY'] ?? 'CedarLoom/cedarloom'}.git`, branch], { encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL', env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' } });
    const where = open.status === 0 && open.stdout.trim() !== '' ? `the branch ${branch} holds its pin pull request` : `the workflow Skills pin opens the pin pull request ${branch}`;
    console.warn(`::warning::${pin.repo} released ${latest}, outside the skills range ${pin.constraint} of plugins/cedarloom/core/skills-version.json: ${where}. A skills marketplace at that release refuses to load the plugin until it merges.`);
    process.exit(0);
  }
  console.log(`${pin.repo} ${latest} is inside the skills range ${pin.constraint}`);
}
