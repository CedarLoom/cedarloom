import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { noRules } from '@cedarloom/contracts/tracker';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import type { Memory } from '../src/common.mts';
import { memory as memoryAtStart } from './poll-memory.mts';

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
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const work = join(root, 'work');
mkdirSync(work);
git(work, 'init', '--quiet', '-b', 'main');
const commit = (file: string, text: string) => { writeFileSync(join(work, file), text); git(work, 'add', file); git(work, 'commit', '--quiet', '-m', file); };
commit('b.txt', '1\n');
for (const [branch, file, text] of [['feat/10-x', 'a.txt', '1\n'], ['feat/12-x', 'b.txt', '3\n'], ['release-please--main', 'c.txt', '1\n']] as const) {
  git(work, 'switch', '--quiet', '-c', branch, 'main');
  commit(file, text);
}
git(work, 'switch', '--quiet', 'main');
commit('b.txt', '2\n');
mkdirSync(origin, { recursive: true });
git(origin, 'init', '--quiet', '--bare');
git(work, 'push', '--quiet', origin, 'main', 'feat/10-x', 'feat/12-x', 'release-please--main');
const tip = (branch: string) => git(origin, 'rev-parse', `refs/heads/${branch}`);
const MAIN = tip('main');
const clone = join(root, 'a');
mkdirSync(clone);
git(clone, 'init', '--quiet');
git(clone, 'remote', 'add', 'origin', 'git@github.com:o/a.git');

const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
process.env['PATH'] = `${bin}:${process.env['PATH']}`;
const starts = join(root, 'starts.log');
const session = installSessionProvider(`import { appendFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false })); process.exit(0); }
if (args[0] === 'start') appendFileSync(${JSON.stringify(starts)}, 'start\\n');
console.log(JSON.stringify(args[0] === 'start' ? { job: 'job-10' } : args[0] === 'status' ? { job: args[1], status: 'running', result: null } : { job: args[1], stopped: true }));
`);
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
// The user config, with these fields of the trigger pull-requests.
const configure = (care: object) => writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 2, merge: true, reviewBots: { logins: ['coderabbitai[bot]'] }, session, flow: { triggers: { 'pull-requests': care } }, watch: { repos: { 'o/a': { path: clone } } } }));
configure({});

const { cycle } = await import('../src/poll/cycle.mts');
const { logAt } = await import('../src/common.mts');

const json = (value: unknown) => JSON.stringify(value).replaceAll("'", `'\\''`);
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const LOST = 'The job was not acquired by Runner of type hosted even after multiple attempts';
const REFUSED = 'The job was not started because recent account payments have failed';
const CANCELLED = 'The run was canceled by @someone.';

// One poll of o/a with pull request n, whose run 41 ended minutes ago with the job "mac" no runner took and the job "gate" that failed
// over it. branch: its head branch; end: when "mac" ended, by minutes; says: its annotation; unread: the host's error on that read; beside: that of a job "linux", cancelled while it ran; step:
// how many minutes ago a job "unit" failed in a step; lint: how many a job "lint", begun before all others, passed; bot: whether a review bot's status is red;
// refuses: the host's error on a rerun; labels: its labels; stage: that its ended build job was handed back at; state and mergeable: its
// merge state; checks: whether it has the red checks at all; fresh: whether the reruns before are forgotten; memory: the watcher's, a new
// one as after its restart.
type PollOptions = { n?: number; branch?: string; minutes?: number; end?: string; says?: string; unread?: string | null; memory?: Memory; beside?: string | null; step?: number | null; lint?: number | null; bot?: boolean; refuses?: string | null; labels?: string[]; stage?: string | null; state?: string; mergeable?: string; checks?: boolean; fresh?: boolean };
async function poll({ n = 10, branch = `feat/${n}-x`, minutes = 20, end = ago(minutes), says = LOST, unread = null, memory = memoryAtStart(), beside = null, step = null, lint = null, bot = false, refuses = null, labels = [], stage = 'merge', state = 'BLOCKED', mergeable = 'MERGEABLE', checks = true, fresh = true }: PollOptions = {}) {
  const head = tip(branch);
  const job = (id: number, name: string, conclusion: string, at: string, step?: string) => ({ id, name, conclusion, startedAt: at, completedAt: at, steps: step ? [{ name: step, conclusion, startedAt: at, completedAt: at }] : [] });
  const others = [
    job(81, 'mac', 'cancelled', end),
    ...(beside === null ? [] : [job(84, 'linux', 'cancelled', end, 'test')]),
    ...(step === null ? [] : [job(83, 'unit', 'failure', ago(step), 'test')]),
    ...(lint === null ? [] : [{ ...job(85, 'lint', 'success', ago(lint), 'lint'), startedAt: ago(minutes + 30) }]),
  ];
  const jobs = [...others, job(82, 'gate', 'failure', others.map((j): string => j.completedAt).sort().at(-1)!, 'needs')];
  const status = { __typename: 'StatusContext', context: 'CodeRabbit', state: 'FAILURE', targetUrl: 'https://example.com' };
  const rollup = checks ? [...(bot ? [{ ...status, startedAt: end }] : []), ...jobs.map((j) => ({ name: j.name, workflowName: 'ci', status: 'COMPLETED', conclusion: j.conclusion.toUpperCase(), startedAt: j.startedAt, completedAt: j.completedAt, detailsUrl: `https://github.com/o/a/actions/runs/41/job/${j.id}` }))]
    : [{ name: 'gate', workflowName: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }];
  const pr = { number: n, url: `https://github.com/o/a/pull/${n}`, title: 'x', author: { login: 'me' }, headRefName: branch, headRefOid: head, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: labels.map((name) => ({ name })), mergeable, mergeStateStatus: state, reviewDecision: '', statusCheckRollup: rollup, createdAt: '2026-12-08T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z' };
  const run = { id: 41, name: 'ci', path: 'ci.yml', workflowId: 1, event: 'pull_request', status: 'completed', conclusion: 'failure', attempt: 1, headSha: head, headRepository: 'o/a', createdAt: '2026-12-08T00:00:00Z', updatedAt: end, url: 'https://github.com/o/a/actions/runs/41' };
  const text = (...bodies: unknown[]) => `printf '%s\\n' ${bodies.map((b) => `'${json(b)}'`).join(' ')}`;
  writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
echo "$*" >> '${calls}'
case "$*" in
  "api user --jq .login") echo me ;;
  *isMergeQueueEnabled*) printf '%s\\n' false false null ;;
  *"r0: repository"*) ${text({ data: { r0: { defaultBranchRef: { target: { oid: MAIN, statusCheckRollup: { state: 'SUCCESS' } } } } } })} ;;
  *defaultBranchRef*) ${text({ data: { repository: { defaultBranchRef: { name: 'main', target: { oid: MAIN, statusCheckRollup: { state: 'SUCCESS' } } }, f0: null, f1: null, f2: null, f3: null } } })} ;;
  "pr list -R o/a --state open"*) ${text([pr])} ;;
  "pr list"*|"issue list"*|"label list"*|"pr view "*"closingIssuesReferences "*) echo '[]' ;;
  "api repos/o/a/actions/runs/41 "*) echo o/a ;;
  "api --paginate repos/o/a/actions/runs?head_sha="*) ${text(run)} ;;
  "api --paginate repos/o/a/actions/runs/41/jobs?"*'== "cancelled"'*) ${text(...others.filter((j) => j.conclusion === 'cancelled').map((j) => ({ id: j.id, name: j.name, labels: ['macos-latest'], endedAt: end, ran: j.steps.length > 0 })))} ;;
  "api --paginate repos/o/a/actions/runs/41/jobs?"*) ${text(...jobs)} ;;
  "api repos/o/a/check-runs/81/annotations"*) ${unread ? `echo '${String(unread)}' >&2; exit 1` : text(says)} ;;
  "api repos/o/a/check-runs/84/annotations"*) ${text(beside)} ;;
  *"-f name=a -f oid="*) ${text({ ...status, createdAt: end, creator: { kind: 'Bot', login: 'coderabbitai' } })} ;;
  "run rerun "*) ${refuses ? `echo '${String(refuses)}' >&2; exit 1` : ''} ;;
  "api -i repos/o/a/"*) printf 'HTTP/2.0 200 OK\\n\\n0\\n' ;;
  "pr comment "*) echo 'https://github.com/o/a/pull/${n}#issuecomment-1' ;;
  "api repos/o/a/commits/"*) echo 2026-12-08T00:00:00Z ;;
  *) ;;
esac
`, { mode: 0o755 });
  writeFileSync(join(dir, 'branch-rules.json'), JSON.stringify({ [JSON.stringify(['https://github.com/o/a.git', 'me', 'main'])]: { at: new Date().toISOString(), rules: noRules() } }));
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: `built-${n}`, sessionProvider: session, repo: 'o/a', pr: n, branch, started: '2026-12-08T10:00:00Z', handled: true, outcome: true, ...(stage ? { stage } : {}), role: { build: { candidates: [] }, risk: 'medium' } }]));
  if (fresh) rmSync(join(dir, 'reruns.json'), { force: true });
  writeFileSync(calls, '');
  writeFileSync(starts, '');
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: unknown) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  logAt('info');
  try {
    await cycle(memory);
  } finally { console.log = log; }
  const gh = readFileSync(calls, 'utf8').split('\n');
  return {
    line: lines.filter((l) => l.startsWith(`o/a#${n}: `)).join('\n'),
    reruns: gh.filter((c) => c.startsWith('run rerun')),
    owner: gh.includes(`api -X POST repos/o/a/issues/${n}/labels -f labels[]=cl:needs-human`),
    comments: gh.filter((c) => c.startsWith('pr comment')).length,
    workers: readFileSync(starts, 'utf8'),
    stage: JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'))[0].stage,
    lines,
  };
}
// Dates the reruns before two hours back.
const aged = () => {
  const reruns = JSON.parse(readFileSync(join(dir, 'reruns.json'), 'utf8'));
  for (const list of Object.values<{ at: string }[]>(reruns)) for (const r of list) r.at = ago(120);
  writeFileSync(join(dir, 'reruns.json'), JSON.stringify(reruns));
};
const RERUN = ['run rerun 41 --failed -R o/a'];
const quiet = ({ owner, comments, workers, stage }: Awaited<ReturnType<typeof poll>>) => ({ owner, comments, workers, stage });
const UNTOUCHED = { owner: false, comments: 0, workers: '', stage: 'merge' };

test('lost runner: at stage merge the failed jobs run again 15, 30 and 60 minutes after no runner took one, then the owner gets that reason', async () => {
  for (const [at, [early, due]] of ([[14, 16], [29, 31], [59, 61]] as const).entries()) {
    const wait = await poll({ minutes: early, fresh: at === 0 });
    assert.deepEqual([wait.reruns, quiet(wait)], [[], UNTOUCHED], wait.line);
    const again = await poll({ minutes: due, fresh: false });
    assert.deepEqual([again.reruns, quiet(again)], [RERUN, UNTOUCHED], again.line);
    aged();
  }
  const last = await poll({ minutes: 1, fresh: false });
  assert.deepEqual([last.reruns, last.owner, last.comments, last.workers], [[], true, 1, ''], last.line);
  assert.match(last.line, /no macos-latest runner was free \(mac\), and gate failed after it, also after 3 tries to start it again/);
});

test('lost runner: a pull request its worker did not hand back at merge gets the rerun too, and no follow-up', async () => {
  const { reruns, workers, comments, line } = await poll({ stage: null });
  assert.deepEqual([reruns, workers, comments], [RERUN, '', 0], line);
});

test('lost runner: a step that failed at stage merge before or after the lost job goes to the owner, with no rerun and no worker', async () => {
  for (const failed of [{ step: 25 }, { step: 10, lint: 5 }]) {
    const { reruns, owner, workers, line } = await poll(failed);
    assert.deepEqual([reruns, owner, workers], [[], true, ''], line);
    assert.match(line, /handed back at merge, it needs a follow-up for /);
  }
});

test('lost runner: jobs the host cancelled with their matrix and a review bot\'s red status hold no rerun', async () => {
  for (const beside of [{ beside: 'The strategy configuration was canceled because "mac" failed' }, { bot: true }]) {
    const { reruns, owner, workers, comments, line } = await poll(beside);
    assert.deepEqual([reruns, owner, workers, comments], [RERUN, false, '', 0], line);
  }
});

test('lost runner: a rerun the host refuses goes to the owner with that reason, one it fails to answer waits for the next', async () => {
  assert.equal((await poll({ refuses: 'HTTP 403' })).owner, false);
  const refused = await poll({ fresh: false });
  assert.deepEqual([refused.reruns, refused.owner], [[], true], refused.line);
  assert.match(refused.line, /no macos-latest runner was free \(mac\), and gate failed after it, and the host refused to start it again/);
  for (const refuses of ['HTTP 502', 'dial tcp: lookup api.github.com: no such host']) {
    await poll({ refuses });
    const failed = await poll({ fresh: false });
    assert.deepEqual([failed.reruns, quiet(failed)], [[], UNTOUCHED], failed.line);
  }
});

test('lost runner: the owner\'s label holds no rerun, also where an earlier poll of the same watcher found it not due', async () => {
  const memory = memoryAtStart(), end = ago(5), now = Date.now;
  const early = await poll({ end, memory, labels: ['cl:needs-human'] });
  assert.deepEqual(early.reruns, [], early.line);
  Date.now = () => now() + 30 * 60_000;
  try {
    const due = await poll({ end, memory, labels: ['cl:needs-human'], fresh: false });
    assert.deepEqual([due.reruns, due.comments, due.workers], [RERUN, 0, ''], due.line);
  } finally { Date.now = now; }
});

test('lost runner: a release pull request the owner merges is not rerun, and its red checks stay the owner\'s step', async () => {
  const { reruns, lines } = await poll({ n: 14, branch: 'release-please--main' });
  assert.deepEqual(reruns, []);
  assert.ok(lines.some((l) => /^o\/a#14 release: release pull request .*, red: gate, mac/.test(l)), lines.join('\n'));
});

test('lost runner: where the host refuses to say why a job ended, the rules for a red check hold; a read that fails holds the pull request', async () => {
  const { reruns, workers, comments, line } = await poll({ unread: 'HTTP 403', stage: null });
  assert.deepEqual([reruns, workers, comments], [RERUN, '', 1], line);
  const failed = await poll({ unread: 'HTTP 502' });
  assert.deepEqual([failed.reruns, quiet(failed)], [[], UNTOUCHED], failed.line);
});

test('lost runner: while the trigger pull-requests is off, or names a flow that reviews, a failure outside the code still runs again first', async () => {
  try {
    for (const care of [{ enabled: false }, { flow: 'builtin/implement-review' }]) {
      configure(care);
      const lost = await poll({ stage: null });
      assert.deepEqual([lost.reruns, lost.workers], [RERUN, ''], lost.line);
      // The follow-up's own rerun, counted by its comment.
      const { reruns, workers, comments, line } = await poll({ unread: 'HTTP 403', stage: null });
      assert.deepEqual([reruns, workers, comments], [RERUN, '', 1], line);
    }
  } finally { configure({}); }
});

test('lost runner: a cancel by a person and a refusal that waiting cannot fix go to the owner at once', async () => {
  for (const [ended, why] of [[{ says: CANCELLED, beside: CANCELLED }, /its run was cancelled on request \(linux, mac\)/], [{ says: REFUSED }, /GitHub refused to start it, for billing or a policy/]] as const) {
    const { reruns, owner, workers, line } = await poll(ended);
    assert.deepEqual([reruns, owner, workers], [[], true, ''], line);
    assert.match(line, why);
  }
  // A real failure beside the cancel gets its follow-up, never a rerun.
  assert.deepEqual((await poll({ says: CANCELLED, step: 25, stage: null })).reruns, []);
});

test('stage merge: a conflict that merges cleanly in code keeps the stage and needs nobody, a real one goes to the owner', async () => {
  const real = await poll({ n: 12, checks: false, state: 'DIRTY', mergeable: 'CONFLICTING' });
  assert.deepEqual([real.owner, real.workers, tip('feat/12-x')], [true, '', git(work, 'rev-parse', 'feat/12-x')], real.line);
  const clean = await poll({ checks: false, state: 'DIRTY', mergeable: 'CONFLICTING' });
  assert.deepEqual([clean.owner, clean.workers, clean.stage], [false, '', 'merge'], clean.line);
  assert.equal(git(origin, 'rev-parse', 'feat/10-x^2'), MAIN, clean.line);
});
