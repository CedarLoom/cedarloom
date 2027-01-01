// The setup the watcher's whole-poll test files share. node --test runs each file in its own process, so each has its own state folder.
// The watcher reads XDG_STATE_HOME once, on import: nothing here imports it before watcherState ran.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitProgram } from '@cedarloom/shared/git';
import { copyPlugin } from '../../shared/test/bundled.mts';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { gitAt, initRepo } from '../../shared/test/git-repo.mts';
import { memory } from './poll-memory.mts';
import { UNEDITED } from './unedited.mts';

// A new root named after the test file, with the watcher's state, data and HOME (root/<home>) in it: the root and the watcher's folder.
export function watcherState(name: string, home = 'no-home') {
  const root = mkdtempSync(join(tmpdir(), `${name}-`));
  process.env['XDG_STATE_HOME'] = join(root, 'state');
  const dir = join(root, 'state', 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  Object.assign(process.env, { HOME: join(root, home), XDG_DATA_HOME: join(root, 'data') });
  mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
  return { root, dir };
}

// Writes the user config.
export const writeConfig = (config: object) => writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify(config));

// o/a, a clone in root whose origin names it.
export function repoA(root: string) {
  const clone = join(root, 'a');
  mkdirSync(clone);
  const git = initRepo(clone);
  git('remote', 'add', 'origin', 'https://github.com/o/a.git');
  return { clone, git };
}

// Writes the fake gh and puts its folder first on PATH.
function fakeBin(root: string, gh: string) {
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), gh, { mode: 0o755 });
  process.env['PATH'] = `${bin}:${process.env['PATH']}`;
  return bin;
}

// A copy of the plugin whose plain provider records each command line in calls and answers as a running worker; the watcher reaches it
// by its name, plain.
export function plainCopy(root: string) {
  const checkout = join(root, 'checkout');
  copyPlugin(checkout);
  const calls = join(root, 'plain.log');
  writeFileSync(calls, '');
  writeFileSync(join(checkout, 'packages', 'providers', 'src', 'session', 'plain.mts'), `import { appendFileSync } from 'node:fs';
if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false, worktree: true })); process.exit(0); }
  appendFileSync(${JSON.stringify(calls)}, args.join(' ') + '\\n');
  const [cmd, id] = args;
  console.log(JSON.stringify(cmd === 'start' || cmd === 'continue' ? { job: 'started', worktree: '/w/started' } : cmd === 'status' ? { job: id, status: 'running', result: null, worktree: '/w/' + id } : { job: id, stopped: true, removed: true, kept: [] }));
}
`);
  return { checkout, calls };
}

// A fake gh and git: o/a's default branch is red at RED while the file red exists, else green; its open pull requests are in the file
// prs, #5's comments and label events in root's comments-5 and events-5; HEAD is #5's head. An issue it writes creates root's issued.
// git is the system's, but a fetch from origin does nothing (origin is GitHub).
export function redForge(root: string, HEAD: string, RED: string) {
  const prs = join(root, 'prs');
  writeFileSync(prs, '[]');
  const red = join(root, 'red');
  const cat = (file: string) => `if [ -f '${file}' ]; then while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${file}'; fi`;
  const target = (state: string) => `"target":{"oid":"${state === 'FAILURE' ? RED : 'd'.repeat(40)}","statusCheckRollup":{"state":"${state}"}}`;
  const bin = fakeBin(root, `#!/bin/sh
cat > /dev/null
state=SUCCESS; [ -f '${red}' ] && state=FAILURE
case "$*" in
  "api user --jq .login") echo me ;;
  *"-f oid=${RED} --jq"*) echo '{"context":"ci","state":"FAILURE","createdAt":"2026-12-07T06:00:00Z"}' ;;
  *"r0: repository"*) if [ $state = FAILURE ]; then echo '{"data":{"r0":{"defaultBranchRef":{${target('FAILURE')}}}}}'; else echo '{"data":{"r0":{"defaultBranchRef":{${target('SUCCESS')}}}}}'; fi ;;
  *defaultBranchRef*) if [ $state = FAILURE ]; then echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${target('FAILURE')}},"f0":null,"f1":null,"f2":null,"f3":null}}}'; else echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${target('SUCCESS')}},"f0":null,"f1":null,"f2":null,"f3":null}}}'; fi ;;
  "issue create -R o/a"*|"issue edit "*) : > '${join(root, 'issued')}'; echo https://github.com/o/a/issues/9 ;;
  "pr list -R o/a --state open"*) ${cat(prs)} ;;
  "pr list"*|"issue list"*|"label list"*) echo '[]' ;;
  "api repos/o/a/commits/${HEAD} "*) echo 2026-12-09T00:00:00Z ;;
  "api -i repos/o/a/issues/5/comments?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; ${cat(join(root, 'comments-5'))} ;;
  "api -i repos/o/a/issues/5/events?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; ${cat(join(root, 'events-5'))} ;;
  *issueOrPullRequest*) echo '{"data":{}}' ;;
  *) ;;
esac
`);
  const GIT = ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find((p) => existsSync(p));
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" fetch "*" origin "*) exit 0 ;; esac\nexec '${GIT}' "$@"\n`, { mode: 0o755 });
  return { prs, red };
}

// Writes jobs to jobs.json and runs cycles: the plain provider's start and continue command lines in them (calls).
export async function startsIn({ root, dir, calls }: { root: string; dir: string; calls: string }, jobs: object[], cycles: () => Promise<void>) {
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify(jobs));
  writeFileSync(calls, '');
  const log = console.log;
  console.log = () => {};
  // A home that does not exist: the host check cannot read the machine's load and allows 2.
  const home = process.env['HOME']!;
  process.env['HOME'] = join(root, 'no-home');
  try { await cycles(); } finally { console.log = log; process.env['HOME'] = home; }
  return readFileSync(calls, 'utf8').split('\n').filter((l) => /^(start|continue) /.test(l));
}

// o/a's clone, a session provider whose workers run on, and a fake gh on PATH that logs each call to calls: before runs first in its
// script, cases are its own, tried after the shared reads of o/a and its green default branch and ahead of the other shared ones (me is
// admin, the rest is empty).
// withOrigin runs fn while the clone's origin, an SSH alias that names o/a, reaches a repository of one commit here through a fake ssh.
export function providerForge(root: string, cases: string, before = '') {
  const { clone } = repoA(root);
  const provider = installSessionProvider(`const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false, worktree: true })); process.exit(0); }
console.log(JSON.stringify(args[0] === 'start' ? { job: 'job-' + args[args.indexOf('--branch') + 1].split('-').pop() } : args[0] === 'status' ? { job: args[1], status: 'running', result: null } : { job: args[1], stopped: true }));
`);
  const head = '{"target":{"oid":"' + 'd'.repeat(40) + '","statusCheckRollup":{"state":"SUCCESS"},"history":{"nodes":[{"oid":"' + 'd'.repeat(40) + '","author":{"email":"me@example.com"}}]}}}';
  const calls = join(root, 'gh.log');
  const bin = fakeBin(root, `#!/bin/sh
input=$(cat)
echo "$*" >> '${calls}'
${before}
case "$*" in
  *userContentEdits*) echo '${UNEDITED}' ;;
  "api user --jq .login") echo me ;;
  "label list"*) echo '[]' ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head}}}}' ;;
  *"files(first: 100)"*) echo '{"data":{"repository":{}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${head.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
${cases}
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *--slurp*) echo '[[]]' ;;
  *matching-refs*) echo '[]' ;;
  *"/comments --jq"* | *"/comments --paginate"* | */dependencies/*) ;;
  "pr list"*) echo '[]' ;;
  *) ;;
esac
`);
  const origin = join(root, 'a-origin');
  mkdirSync(origin);
  initRepo(origin);
  const git = gitProgram();
  assert.ok(git);
  writeFileSync(join(bin, 'fake-ssh'), `#!/bin/sh\nexec '${git}' upload-pack '${origin}'\n`, { mode: 0o755 });
  const withOrigin = async (fn: () => void | Promise<void>) => {
    Object.assign(process.env, { GIT_SSH_COMMAND: join(bin, 'fake-ssh'), GIT_SSH_VARIANT: 'simple' });
    gitAt(clone)('remote', 'set-url', 'origin', 'ghalias:o/a.git');
    try { await fn(); } finally {
      delete process.env['GIT_SSH_COMMAND'];
      delete process.env['GIT_SSH_VARIANT'];
      gitAt(clone)('remote', 'set-url', 'origin', 'https://github.com/o/a.git');
    }
  };
  return { clone, provider, bin, calls, withOrigin };
}

// The log lines of one cycle with no job running, the host's room after it and the issues it started a flow run for.
export async function cycleOnce(dir: string) {
  const { cycle } = await import('../src/poll/cycle.mts');
  const { logAt } = await import('../src/common.mts');
  writeFileSync(join(dir, 'jobs.json'), '[]');
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: unknown) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  logAt('info');
  let room;
  try { room = (await cycle(memory()))?.scopes.find((s) => s.name === 'host')?.room; } finally { console.log = log; }
  return { lines, room, started: lines.flatMap((l) => /^o\/a#(\d+): flow run \S+ of \S+ (?:started on|continues) /.exec(l)?.[1] ?? []).map(Number) };
}
