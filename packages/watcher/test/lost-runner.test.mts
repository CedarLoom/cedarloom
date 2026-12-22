import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { noRules } from '@cedarloom/contracts/tracker';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import. A home that does not exist: the host check cannot
// read the machine and allows 2.
const root = mkdtempSync(join(tmpdir(), 'lost-runner-'));
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { XDG_STATE_HOME: join(root, 'state'), HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data'), GIT_CONFIG_GLOBAL: join(root, '.gitconfig') });

// o/a's origin is the bare repository o/a.git under root, through an ssh command of the global git config that runs git's command there.
// main changed b.txt since both branches left it: feat/10-x changed a.txt, which merges cleanly, feat/12-x b.txt, which does not.
const origin = join(root, 'o', 'a.git');
const ssh = join(root, 'ssh');
writeFileSync(ssh, `#!/bin/sh\nfor last; do :; done\ncd '${root}' && eval "exec git \${last#git-}"\n`, { mode: 0o755 });
writeFileSync(join(root, '.gitconfig'), `[user]\n\tname = t\n\temail = t@example.com\n[core]\n\tsshCommand = ${ssh}\n[ssh]\n\tvariant = simple\n[commit]\n\tgpgsign = false\n`);
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const work = join(root, 'work');
mkdirSync(work);
git(work, 'init', '--quiet', '-b', 'main');
const commit = (file, text) => { writeFileSync(join(work, file), text); git(work, 'add', file); git(work, 'commit', '--quiet', '-m', file); };
commit('b.txt', '1\n');
for (const [branch, file, text] of [['feat/10-x', 'a.txt', '1\n'], ['feat/12-x', 'b.txt', '3\n']]) {
  git(work, 'switch', '--quiet', '-c', branch, 'main');
  commit(file, text);
}
git(work, 'switch', '--quiet', 'main');
commit('b.txt', '2\n');
mkdirSync(origin, { recursive: true });
git(origin, 'init', '--quiet', '--bare');
git(work, 'push', '--quiet', origin, 'main', 'feat/10-x', 'feat/12-x');
const tip = (branch) => git(origin, 'rev-parse', `refs/heads/${branch}`);
const MAIN = tip('main');
const clone = join(root, 'a');
mkdirSync(clone);
git(clone, 'init', '--quiet');
git(clone, 'remote', 'add', 'origin', 'git@github.com:o/a.git');

const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
process.env.PATH = `${bin}:${process.env.PATH}`;
const starts = join(root, 'starts.log');
const session = installSessionProvider(`import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false })); process.exit(0); }
if (args[0] === 'start') appendFileSync(${JSON.stringify(starts)}, 'start\\n');
console.log(JSON.stringify(args[0] === 'start' ? { job: 'job-10' } : args[0] === 'status' ? { job: args[1], status: 'running', result: null } : { job: args[1], stopped: true }));
`);
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 2, merge: true, session, flow: { default: 'builtin/build' }, watch: { repos: { 'o/a': { path: clone } } } }));

const { cycle } = await import('../src/poll/cycle.mts');
const { logAt } = await import('../src/common.mts');

const json = (value) => JSON.stringify(value).replaceAll("'", `'\\''`);
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const LOST = 'The job was not acquired by Runner of type hosted even after multiple attempts';
const REFUSED = 'The job was not started because recent account payments have failed';
const CANCELLED = 'The run was canceled by @someone.';

// One poll of o/a with pull request n, whose run 41 ended minutes ago with the job "mac" no runner took and the job "gate" that failed
// over it. says: the annotation of "mac"; step: how many minutes ago a job "unit" failed in a step, null without one; stage: that its
// ended build job was handed back at; state and mergeable: its merge state; checks: whether it has the red checks at all; fresh:
// whether the reruns before are forgotten. A new memory each time, as after a restart of the watcher.
function poll({ n = 10, minutes = 20, says = LOST, step = null, stage = 'merge', state = 'BLOCKED', mergeable = 'MERGEABLE', checks = true, fresh = true } = {}) {
  const head = tip(`feat/${n}-x`), end = ago(minutes);
  const jobs = [
    { id: 81, name: 'mac', conclusion: 'cancelled', startedAt: end, completedAt: end, steps: [] },
    { id: 82, name: 'gate', conclusion: 'failure', startedAt: end, completedAt: end, steps: [{ name: 'needs', conclusion: 'failure', startedAt: end, completedAt: end }] },
    ...(step === null ? [] : [{ id: 83, name: 'unit', conclusion: 'failure', startedAt: ago(step), completedAt: ago(step), steps: [{ name: 'test', conclusion: 'failure', startedAt: ago(step), completedAt: ago(step) }] }]),
  ];
  const rollup = checks ? jobs.map((j) => ({ name: j.name, workflowName: 'ci', status: 'COMPLETED', conclusion: j.conclusion.toUpperCase(), startedAt: j.startedAt, completedAt: j.completedAt, detailsUrl: `https://github.com/o/a/actions/runs/41/job/${j.id}` }))
    : [{ name: 'gate', workflowName: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }];
  const pr = { number: n, url: `https://github.com/o/a/pull/${n}`, title: 'x', author: { login: 'me' }, headRefName: `feat/${n}-x`, headRefOid: head, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeable, mergeStateStatus: state, reviewDecision: '', statusCheckRollup: rollup, createdAt: '2026-12-08T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z' };
  const run = { id: 41, name: 'ci', path: 'ci.yml', workflowId: 1, event: 'pull_request', status: 'completed', conclusion: 'failure', attempt: 1, headSha: head, headRepository: 'o/a', createdAt: '2026-12-08T00:00:00Z', updatedAt: end, url: 'https://github.com/o/a/actions/runs/41' };
  const text = (...bodies) => `printf '%s\\n' ${bodies.map((b) => `'${json(b)}'`).join(' ')}`;
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
echo "$*" >> '${calls}'
case "$*" in
  "api user --jq .login") echo me ;;
  *isMergeQueueEnabled*) printf '%s\\n' false false null ;;
  *"r0: repository"*) ${text({ data: { r0: { defaultBranchRef: { target: { oid: MAIN, statusCheckRollup: { state: 'SUCCESS' } } } } } })} ;;
  *defaultBranchRef*) ${text({ data: { repository: { defaultBranchRef: { name: 'main', target: { oid: MAIN, statusCheckRollup: { state: 'SUCCESS' } } }, f0: null, f1: null, f2: null, f3: null } } })} ;;
  "pr list -R o/a --state open"*) ${text([pr])} ;;
  "pr list"*|"issue list"*|"pr view "*"closingIssuesReferences "*) echo '[]' ;;
  "api repos/o/a/actions/runs/41 "*) echo o/a ;;
  "api --paginate repos/o/a/actions/runs?head_sha="*) ${text(run)} ;;
  "api --paginate repos/o/a/actions/runs/41/jobs?"*'== "cancelled"'*) ${text({ id: 81, name: 'mac', labels: ['macos-latest'], endedAt: end, ran: false })} ;;
  "api --paginate repos/o/a/actions/runs/41/jobs?"*) ${text(...jobs)} ;;
  "api repos/o/a/check-runs/81/annotations"*) ${text(says)} ;;
  "api -i repos/o/a/"*) printf 'HTTP/2.0 200 OK\\n\\n0\\n' ;;
  "pr comment "*) echo 'https://github.com/o/a/pull/${n}#issuecomment-1' ;;
  "api repos/o/a/commits/"*) echo 2026-12-08T00:00:00Z ;;
  *) ;;
esac
`, { mode: 0o755 });
  writeFileSync(join(dir, 'branch-rules.json'), JSON.stringify({ [JSON.stringify(['https://github.com/o/a.git', 'me', 'main'])]: { at: new Date().toISOString(), rules: noRules() } }));
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: `built-${n}`, sessionProvider: session, repo: 'o/a', pr: n, branch: `feat/${n}-x`, started: '2026-12-08T10:00:00Z', handled: true, outcome: true, ...(stage ? { stage } : {}), role: { build: { candidates: [] }, risk: 'routine' } }]));
  if (fresh) rmSync(join(dir, 'reruns.json'), { force: true });
  writeFileSync(calls, '');
  writeFileSync(starts, '');
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  logAt('info');
  try {
    cycle({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } });
  } finally { console.log = log; }
  const gh = readFileSync(calls, 'utf8').split('\n');
  return {
    line: lines.filter((l) => l.startsWith(`o/a#${n}: `)).join('\n'),
    reruns: gh.filter((c) => c.startsWith('run rerun')),
    owner: gh.includes(`api -X POST repos/o/a/issues/${n}/labels -f labels[]=cl:needs-human`),
    comments: gh.filter((c) => c.startsWith('pr comment')).length,
    workers: readFileSync(starts, 'utf8'),
    stage: JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'))[0].stage,
  };
}
const RERUN = ['run rerun 41 --failed -R o/a'];
const quiet = ({ owner, comments, workers, stage }) => ({ owner, comments, workers, stage });
const UNTOUCHED = { owner: false, comments: 0, workers: '', stage: 'merge' };

test('lost runner: at stage merge the failed jobs run again 15, 30 and 60 minutes after no runner took one, then the owner gets that reason', () => {
  for (const [at, [early, due]] of [[14, 16], [29, 31], [59, 61]].entries()) {
    const wait = poll({ minutes: early, fresh: at === 0 });
    assert.deepEqual([wait.reruns, quiet(wait)], [[], UNTOUCHED], wait.line);
    const again = poll({ minutes: due, fresh: false });
    assert.deepEqual([again.reruns, quiet(again)], [RERUN, UNTOUCHED], again.line);
  }
  const last = poll({ minutes: 1, fresh: false });
  assert.deepEqual([last.reruns, last.owner, last.comments, last.workers], [[], true, 1, ''], last.line);
  assert.match(last.line, /no macos-latest runner was free \(mac\), also after 3 reruns/);
});

test('lost runner: a pull request its worker did not hand back at merge gets the rerun too, and no follow-up', () => {
  const { reruns, workers, comments, line } = poll({ stage: null });
  assert.deepEqual([reruns, workers, comments], [RERUN, '', 0], line);
});

test('lost runner: a step that failed beside the lost job at stage merge goes to the owner, with no rerun and no worker', () => {
  const { reruns, owner, workers, line } = poll({ step: 25 });
  assert.deepEqual([reruns, owner, workers], [[], true, ''], line);
  assert.match(line, /handed back at merge, it needs a follow-up for /);
});

test('lost runner: a cancel by a person and a refusal that waiting cannot fix go to the owner at once', () => {
  for (const [says, why] of [[CANCELLED, /a person cancelled it \(mac\)/], [REFUSED, /GitHub refused to start it, for billing or a policy/]]) {
    const { reruns, owner, workers, line } = poll({ says });
    assert.deepEqual([reruns, owner, workers], [[], true, ''], line);
    assert.match(line, why);
  }
});

test('stage merge: a conflict that merges cleanly in code keeps the stage and needs nobody, a real one goes to the owner', () => {
  const real = poll({ n: 12, checks: false, state: 'DIRTY', mergeable: 'CONFLICTING' });
  assert.deepEqual([real.owner, real.workers, tip('feat/12-x')], [true, '', git(work, 'rev-parse', 'feat/12-x')], real.line);
  const clean = poll({ checks: false, state: 'DIRTY', mergeable: 'CONFLICTING' });
  assert.deepEqual([clean.owner, clean.workers, clean.stage], [false, '', 'merge'], clean.line);
  assert.equal(git(origin, 'rev-parse', 'feat/10-x^2'), MAIN, clean.line);
});
