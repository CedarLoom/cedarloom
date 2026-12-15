import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from './git-repo.mjs';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-guarded-'));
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
  console.log(JSON.stringify(cmd === 'start' || cmd === 'continue' ? { job: 'started', worktree: '/w/started' } : cmd === 'status' ? { job: id, status: 'running', result: null, worktree: '/w/' + id } : { job: id, stopped: true, removed: true, kept: [] }));
}
`);
// The copy's GitHub repository provider is one the guard does not cover.
const contract = join(plugin, 'providers', 'repository', 'contract.mts');
writeFileSync(contract, readFileSync(contract, 'utf8').replace('github: { experimental: false, guarded: true }', 'github: { experimental: false, guarded: false }'));
assert.match(readFileSync(contract, 'utf8'), /guarded: false/);
const WATCHER = join(plugin, 'watcher', 'cedarloom.mts');

const clone = join(root, 'a');
mkdirSync(clone);
initRepo(clone)('remote', 'add', 'origin', 'https://github.com/o/a.git');
const HEAD = 'c'.repeat(40), RED = 'b'.repeat(40);
const agent = (body, at) => ({ author: 'me', association: 'OWNER', body: `${body}\n\n<!-- cedarloom: agent -->`, at });
const capStop = agent('The CedarLoom worker on this pull request ran out of time (its usage cap of 1000 tokens) and was stopped, so it waits for you.', '2026-12-09T00:00:02Z');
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
// git: the system's, but a fetch does nothing (origin is GitHub).
const GIT = ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find((p) => existsSync(p));
writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" fetch "*) exit 0 ;; esac\nexec '${GIT}' "$@"\n`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ session: 'plain', merge: false, caps: { minutes: false }, models: { build: [{ agent: 'claude', model: 'opus', effort: 'high' }] }, watch: { repos: { 'o/a': { path: clone } } } }));

const { cycle } = await import(WATCHER);
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } });
const lines = [];
// One poll over jobs, its log in lines; the plain provider's start and continue command lines in it.
const poll = (jobs) => {
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify(jobs));
  writeFileSync(calls, '');
  const log = console.log;
  lines.length = 0;
  console.log = (line) => lines.push(String(line));
  // A home that does not exist: the host check cannot read the machine's load and allows 2.
  const home = process.env.HOME;
  process.env.HOME = join(root, 'no-home');
  try { cycle(memory()); } finally { console.log = log; process.env.HOME = home; }
  return readFileSync(calls, 'utf8').split('\n').filter((l) => /^(start|continue) /.test(l));
};

test('watcher guarded: a repository whose provider the guard does not cover starts no worker and continues none, and the log says why', () => {
  // A red default branch: its fix would start.
  writeFileSync(red, '');
  assert.deepEqual(poll([]), []);
  assert.ok(lines.some((l) => l.includes('no worker starts: the guard does not cover the repository provider github')), lines.join('\n'));
  rmSync(red);

  // A worker that stopped at its usage limit waits instead of continuing.
  const limited = { job: 'old', sessionProvider: 'plain', repo: 'o/a', pr: 7, followUp: true, branch: 'feat/7-x', agent: 'claude', role: { build: { candidates: [{ agent: 'claude', model: 'opus', effort: 'high' }] } }, limited: true, outcome: true, started: new Date().toISOString() };
  assert.deepEqual(poll([limited]), []);
  assert.ok(lines.some((l) => l.includes('worker old waits to continue after its usage limit: no worker starts: the guard does not cover the repository provider github')), lines.join('\n'));
});
