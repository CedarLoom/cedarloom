import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { initRepo } from '../../shared/test/git-repo.mts';
import { copyPlugin } from '../../shared/test/bundled.mts';
import { buildFirst } from './flow-start.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-sandbox-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: join(root, 'home'), XDG_DATA_HOME: join(root, 'data'), CLAUDE_CONFIG_DIR: join(root, 'claude') });
mkdirSync(process.env.HOME, { recursive: true });
// The sandbox the user config names, which the plain provider requires as well.
const SANDBOX = 'srt';

// A copy of the plugin whose plain provider records each command line and answers as a running worker; the watcher reaches it by its
// name, plain, and imports the real provider's exports through it.
const checkout = join(root, 'checkout');
copyPlugin(checkout);
const session = join(checkout, 'packages', 'providers', 'src', 'session');
renameSync(join(session, 'plain.mts'), join(session, 'plain-real.mts'));
const calls = join(root, 'plain.log');
writeFileSync(calls, '');
writeFileSync(join(session, 'plain.mts'), `export * from './plain-real.mts';
import { appendFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
if (realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false, worktree: true })); process.exit(0); }
  appendFileSync(${JSON.stringify(calls)}, args.join(' ') + '\\n');
  const [cmd, id] = args;
  console.log(JSON.stringify(cmd === 'start' || cmd === 'continue' ? { job: 'started', worktree: '/w/started' } : cmd === 'status' ? { job: id, status: 'running', result: null, worktree: '/w/' + id } : { job: id, stopped: true, removed: true, kept: [] }));
}
`);
const WATCHER = join(checkout, 'packages', 'watcher', 'src', 'cedarloom.mts');

const clone = join(root, 'a');
mkdirSync(clone);
// o/a's clone, whose default branch is red at its head: origin/main, as a fetch would leave it (git below).
const git = initRepo(clone);
git('remote', 'add', 'origin', 'https://github.com/o/a.git');
git('update-ref', 'refs/remotes/origin/main', 'HEAD');
const HEAD = 'c'.repeat(40), RED = git('rev-parse', 'HEAD').toString().trim();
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
  "issue create -R o/a"*|"issue edit "*) : > '${join(root, 'issued')}'; echo https://github.com/o/a/issues/9 ;;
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
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ session: 'plain', sandbox: SANDBOX, merge: false, flow: { select: [{ when: {}, template: 'build-first' }] }, caps: { minutes: false }, models: { build: [{ agent: 'claude', model: 'opus', effort: 'high' }] }, watch: { repos: { 'o/a': { path: clone } } } }));

const { cycle } = await import(join(checkout, 'packages', 'watcher', 'src', 'poll', 'cycle.mts'));
const { listRuns } = await import(join(checkout, 'packages', 'flow', 'src', 'journal.mts'));
const { advanceFlowRun } = await import(join(checkout, 'packages', 'watcher', 'src', 'flow-runner.mts'));
const { redOf } = await import(join(checkout, 'packages', 'watcher', 'src', 'runs', 'facts.mts'));
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } });
// One poll over jobs, then rounds times the flow runs advanced and a poll, the first of which starts a new run's build step; the plain
// provider's start and continue command lines in them.
const poll = async (jobs, rounds = 0) => {
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify(jobs));
  writeFileSync(calls, '');
  const log = console.log;
  console.log = () => {};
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

test('watcher sandbox: the plain provider gets the configured --sandbox on a start, a capped run\'s continue and a limited run\'s continue', async () => {
  // A red default branch: its fix's flow run starts its build step.
  writeFileSync(red, '');
  const [started, ...more] = await poll([], 1);
  assert.match(started, new RegExp(`^start --repo .* --sandbox ${SANDBOX}$`));
  assert.deepEqual(more, []);
  // The run's start names the red commit, which makes it a red fix's, and no issue was written for it.
  assert.deepEqual(listRuns().runs.map(redOf), [{ oid: RED }]);
  assert.ok(!existsSync(join(root, 'issued')));
  rmSync(red);
  rmSync(join(dir, 'runs'), { recursive: true, force: true });

  // A follow-up on #5, whose worker the watcher stopped past its cap, continues in that worker's worktree once the owner raised the cap.
  const capped = { job: 'k5', sessionProvider: 'plain', repo: 'o/a', pr: 5, branch: 'feat/5-x', started: '2026-12-08T23:00:00Z', agent: 'claude', handled: true, outOfTime: true, capped: { metric: 'tokens', cap: 1000 }, caps: { tokens: 1000 }, used: { tokens: 1500 }, outcome: true };
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([capped]));
  writeFileSync(join(root, 'comments-5'), `${JSON.stringify(capStop)}\n`);
  writeFileSync(join(root, 'events-5'), `${JSON.stringify({ event: 'labeled', label: 'cl:needs-human', at: '2026-12-09T00:00:01Z' })}\n`);
  assert.equal(spawnSync(process.execPath, [WATCHER, 'cap', 'o/a#5', '3000'], { encoding: 'utf8', env: process.env }).status, 0);
  writeFileSync(prs, JSON.stringify([{ number: 5, url: 'https://github.com/o/a/pull/5', title: 'x', author: { login: 'me' }, headRefName: 'feat/5-x', headRefOid: HEAD, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [{ name: 'checks', workflowName: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }], updatedAt: '2026-12-09T00:00:00Z' }]));
  const [continued, ...others] = await poll(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')));
  assert.match(continued, new RegExp(`^continue k5 --brief-file .* --sandbox ${SANDBOX}$`));
  assert.deepEqual(others, []);
  writeFileSync(prs, '[]');

  // A worker that stopped at its usage limit continues on the next poll.
  const limited = { job: 'old', sessionProvider: 'plain', repo: 'o/a', pr: 7, followUp: true, branch: 'feat/7-x', agent: 'claude', role: { build: { candidates: [{ agent: 'claude', model: 'opus', effort: 'high' }] } }, limited: true, outcome: true, started: new Date().toISOString() };
  assert.deepEqual(await poll([limited]), [`continue old --agent claude --permission-mode auto --model opus --effort high --sandbox ${SANDBOX}`]);
});
