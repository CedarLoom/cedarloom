import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from '../../shared/test/git-repo.mts';
import { linkBundled } from '../../shared/test/bundled.mts';
import { buildFirst } from './flow-start.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-experimental-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: join(root, 'home'), XDG_DATA_HOME: join(root, 'data'), CLAUDE_CONFIG_DIR: join(root, 'claude') });
mkdirSync(process.env.HOME, { recursive: true });

// A copy of the plugin whose plain provider records each command line and answers as a running worker; the watcher reaches it by its
// name, plain, and imports the real provider's exports through it.
const plugin = join(root, 'plugin');
const source = fileURLToPath(new URL('..', import.meta.url));
cpSync(source, plugin, { recursive: true, filter: (path) => path !== join(source, 'test') });
linkBundled(plugin);
const session = join(plugin, 'providers', 'session');
renameSync(join(session, 'plain.mts'), join(session, 'plain-real.mts'));
const calls = join(root, 'plain.log');
writeFileSync(calls, '');
writeFileSync(join(session, 'plain.mts'), `export * from './plain-real.mts';
import { appendFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
if (realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  appendFileSync(${JSON.stringify(calls)}, args.join(' ') + '\\n');
  const [cmd, id] = args;
  console.log(JSON.stringify(cmd === 'capabilities' ? { permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: false, account: false, worktree: true } : cmd === 'start' || cmd === 'continue' ? { job: 'started', worktree: '/w/started' } : cmd === 'status' ? { job: id, status: 'running', result: null, worktree: '/w/' + id } : { job: id, stopped: true, removed: true, kept: [] }));
}
`);
// The copy's GitHub issue provider is experimental.
const contract = join(plugin, 'providers', 'tracker', 'contract.mts');
const text = readFileSync(contract, 'utf8'), issues = text.indexOf('export const ISSUE_PROVIDERS');
writeFileSync(contract, text.slice(0, issues) + text.slice(issues).replace('github: { experimental: false, guarded: true,', 'github: { experimental: true, guarded: true,'));
assert.match(readFileSync(contract, 'utf8'), /experimental: true/);
const WATCHER = join(plugin, 'watcher', 'cedarloom.mts');

const clone = join(root, 'a');
mkdirSync(clone);
// o/a's clone, whose default branch is red at its head: origin/main, as a fetch would leave it (git below).
const git = initRepo(clone);
git('remote', 'add', 'origin', 'https://github.com/o/a.git');
git('update-ref', 'refs/remotes/origin/main', 'HEAD');
const HEAD = 'c'.repeat(40), RED = git('rev-parse', 'HEAD').toString().trim();
// gh: o/a's default branch is red at RED while the file red exists, else green; its open pull requests are in the file prs, #5's
// comments and label events in comments-5 and events-5.
const bin = join(root, 'bin');
mkdirSync(bin);
const prs = join(root, 'prs');
writeFileSync(prs, '[]');
const red = join(root, 'red');
const cat = (file) => `if [ -f '${file}' ]; then while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${file}'; fi`;
const target = (state) => `"target":{"oid":"${state === 'FAILURE' ? RED : 'd'.repeat(40)}","statusCheckRollup":{"state":"${state}"}}`;
writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
state=SUCCESS; [ -f '${red}' ] && state=FAILURE
case "$*" in
  "api user --jq .login") echo me ;;
  *"-f oid=${RED} --jq"*) echo '{"context":"ci","state":"FAILURE","createdAt":"2026-12-07T06:00:00Z"}' ;;
  *"r0: repository"*) if [ $state = FAILURE ]; then echo '{"data":{"r0":{"defaultBranchRef":{${target('FAILURE')}}}}}'; else echo '{"data":{"r0":{"defaultBranchRef":{${target('SUCCESS')}}}}}'; fi ;;
  *defaultBranchRef*) if [ $state = FAILURE ]; then echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${target('FAILURE')}},"f0":null,"f1":null,"f2":null,"f3":null}}}'; else echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${target('SUCCESS')}},"f0":null,"f1":null,"f2":null,"f3":null}}}'; fi ;;
  "issue create -R o/a"*) echo https://github.com/o/a/issues/9 ;;
  "pr list -R o/a --state open"*) ${cat(prs)} ;;
  "pr list"*|"issue list"*) echo '[]' ;;
  "api repos/o/a/commits/${HEAD} "*) echo 2026-12-09T00:00:00Z ;;
  "api -i repos/o/a/issues/5/comments?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; ${cat(join(root, 'comments-5'))} ;;
  "api -i repos/o/a/issues/5/events?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; ${cat(join(root, 'events-5'))} ;;
  *issueOrPullRequest*) echo '{"data":{}}' ;;
  *) ;;
esac
`, { mode: 0o755 });
// git: the system's, but a fetch from origin does nothing (origin is GitHub).
const GIT = ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find((p) => existsSync(p));
writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" fetch "*" origin "*) exit 0 ;; esac\nexec '${GIT}' "$@"\n`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
buildFirst(process.env.XDG_CONFIG_HOME);
const userConfig = join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json');
const settings = { session: 'plain', merge: false, flow: { select: [{ when: {}, template: 'build-first' }] }, caps: { minutes: false }, models: { build: [{ agent: 'claude', model: 'opus', effort: 'high' }] } };
writeFileSync(userConfig, JSON.stringify({ ...settings, watch: { repos: { 'o/a': { path: clone } } } }));

const { cycle } = await import(WATCHER);
const { listRuns } = await import(join(plugin, 'core', 'journal.mts'));
const { advanceFlowRun } = await import(join(plugin, 'watcher', 'flow-runner.mts'));
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } });
// The watcher's log lines.
const lines = [];
// One poll over jobs, then rounds times the flow runs advanced and a poll, the first of which starts a new run's build step; the plain
// provider's start and continue command lines in them.
const poll = async (jobs, rounds = 0) => {
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify(jobs));
  writeFileSync(calls, '');
  const log = console.log;
  console.log = (line) => lines.push(String(line));
  // A home that does not exist: the host check cannot read the machine's load and allows 2.
  const home = process.env.HOME;
  process.env.HOME = join(root, 'no-home');
  const m = memory();
  try {
    cycle(m);
    for (let i = 0; i < rounds; i++) {
      for (const r of listRuns().runs) await advanceFlowRun(r.runId);
      cycle(m);
    }
  } finally { console.log = log; process.env.HOME = home; }
  return readFileSync(calls, 'utf8').split('\n').filter((l) => /^(start|continue) /.test(l));
};

test('watcher experimental: a repository with an experimental provider is logged once per watcher process, naming the provider', async () => {
  await poll([]);
  await poll([]);
  const marked = lines.filter((l) => l.includes('o/a') && l.includes('experimental'));
  assert.equal(marked.length, 1, lines.join('\n'));
  assert.match(marked[0], /issues github/);
});

test('watcher experimental: starting an Antigravity worker in a container sandbox logs once per watcher process', async () => {
  writeFileSync(red, '1');
  writeFileSync(userConfig, JSON.stringify({
    ...settings,
    sandbox: 'podman',
    workerPermissionMode: 'auto',
    models: { build: [{ agent: 'antigravity', model: 'gemini-4-neon-high' }] },
    watch: { repos: { 'o/a': { path: clone } } },
  }));
  const first = await poll([], 1);
  rmSync(join(dir, 'runs'), { recursive: true, force: true });
  const second = await poll([], 1);
  assert.equal(first.length, 1, lines.join('\n'));
  assert.equal(second.length, 1, lines.join('\n'));
  const marked = lines.filter((l) => l.includes('podman:') && l.includes('antigravity') && l.includes('experimental'));
  assert.equal(marked.length, 1, lines.join('\n'));
  assert.match(marked[0], /\bwarn\b.*podman: antigravity workers in a container sandbox are experimental, untested live to a commit/);
});
