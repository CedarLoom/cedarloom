import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider, linkGit } from '../../shared/test/ext-provider.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-retire-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { repos: { 'o/r': { path: join(root, 'clone') } } } }));

// gh: the repository's config query fails as a refused config does. Of o/r's branches run/open has an open pull request, run/fork one of a fork; o/gone is no repository to the login, and o/down cannot be read.
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$1 $2 $3" >> "${join(root, 'gh.log')}"
case "$*" in
  "api user --jq .login") echo me ;;
  "pr view 7 "*) echo '{"state":"MERGED","labels":[]}' ;;
  "pr list -R o/r "*"--head run/open "*) echo '[{"number":8,"headRefName":"run/open","isCrossRepository":false,"labels":[]}]' ;;
  "pr list -R o/r "*"--head run/fork "*) echo '[{"number":9,"headRefName":"run/fork","isCrossRepository":true,"labels":[]}]' ;;
  "pr list -R o/r "*"--head run/"*) echo '[]' ;;
  *" o/gone "*) echo "GraphQL: Could not resolve to a Repository with the name 'o/gone'. (repository)" >&2; exit 1 ;;
  "pr list -R o/r --head feat/9-x "*) /bin/cat "${join(root, 'pulls.json')}" ;;
  "pr list -R o/r "*) echo '[]' ;;
  "issue view 6 "*) echo '{"number":6,"state":"CLOSED","labels":[]}' ;;
  "issue view 9 "*) echo "{\\"number\\":9,\\"state\\":\\"$(/bin/cat "${join(root, 'issue-9')}")\\",\\"labels\\":[]}" ;;
  "pr view 8 "*) echo '{"state":"OPEN","labels":[]}' ;;
  *) echo "cedarloom.json: refused" >&2; exit 1 ;;
esac
`, { mode: 0o755 });
// Only gh and git (for extension verification) are on PATH, so no lsof or container engine of this machine runs; home, data and scratch folders are temporary.
linkGit(bin);
process.env['PATH'] = bin;
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data'), CLAUDE_CODE_TMPDIR: join(root, 'scratch') });

// A session provider that logs each call: every job has ended, and each cleanup removes its job.
const calls = join(root, 'calls.log');
const providerScript = installSessionProvider(`import { appendFileSync } from 'node:fs';
const [cmd, id] = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, cmd + ' ' + id + '\\n');
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: 'done', result: null } : cmd === 'stop' ? { job: id, stopped: true } : id === 'held' ? { job: id, removed: false, reason: 'uncommitted changes in 1 paths' } : { job: id, removed: true }));
`);

const jobs = (list: object[]) => writeFileSync(join(dir, 'jobs.json'), JSON.stringify(list));
const left = () => JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
// The jobs the provider was asked to clean up.
const asked = (cmd: string) => readFileSync(calls, 'utf8').trim().split('\n').filter((line) => line.startsWith(`${cmd} `)).map((line) => line.slice(cmd.length + 1)).sort();
const { cleanup } = await import('../src/poll/daily-cleanup.mts');
const { retireClosed } = await import('../src/records/closed.mts');
const { memory, pollOf } = await import('./poll-memory.mts');
const { acquireClaim, appendEvent, readJournal, reduceRun } = await import('@cedarloom/flow/journal');
const { readActiveTakes } = await import('../src/records/takes.mts');
const { stopMoved } = await import('../src/poll/pull.mts');
const { pollJobs } = await import('../src/poll/job-poll.mts');
const { holdRunSlots } = await import('../src/issues.mts');
const { list } = await import('../src/commands/read.mts');
const { scopesNow } = await import('../src/starts.mts');

// A job of pull request pr of o/r, for issue #5, that a person took, its worker stopped.
const takenJob = (job: string, pr: number) => {
  acquireClaim(`${job}.take`, { holder: 'owner', taskKeys: ['o/r#5', `o/r#${pr}`], repo: 'o/r', pr, jobId: job });
  appendEvent(`${job}.take`, { event: 'claim.taken', generation: 1 });
  return { job, sessionProvider: providerScript, repo: 'o/r', issue: 5, pr, followUp: true, branch: `feat/${pr}-x`, started: '2026-12-21T10:00:00Z', takenAt: '2026-12-21T11:00:00Z', closed: true as const };
};

test('watcher daily cleanup: a refused repository config still retires an ended worker older than daysKept, but not one whose merged pull request has no closed event yet', async () => {
  writeFileSync(calls, '');
  const merged = { job: 'pr7', sessionProvider: providerScript, repo: 'o/r', branch: 'feat/5-x', issue: 5, pr: 7, started: '2026-11-01T00:00:00Z', handled: true };
  jobs([{ job: 'old', sessionProvider: providerScript, repo: 'o/r', branch: 'fix/1-x', issue: 1, started: '2026-11-01T00:00:00Z', handled: true }, merged]);
  await cleanup([['o/r', undefined]], 7, false, null, 'daily');
  assert.deepEqual(asked('cleanup'), ['old']);
  assert.deepEqual(left(), [merged]);
});

test('watcher: a closed job whose cleanup was refused is not read or cleaned again on the next rounds', () => {
  writeFileSync(calls, '');
  writeFileSync(join(root, 'gh.log'), '');
  const poll = pollOf({ watch: { logDays: 30 } } as never, { jobs: [{ job: 'held', sessionProvider: providerScript, repo: 'o/r', pr: 7, closed: true, handled: true, branch: 'held', started: new Date().toISOString() }] });
  for (let round = 0; round < 3; round += 1) retireClosed('o/r', [], poll);
  assert.deepEqual(asked('cleanup'), ['held']);
  assert.equal(readFileSync(join(root, 'gh.log'), 'utf8').split('\n').filter((line) => line.startsWith('pr view')).length, 1);
  assert.equal(poll.jobs.length, 1);
});

test('watcher: a worker out of time whose pull request merged ends without a comment or label there', () => {
  writeFileSync(join(root, 'gh.log'), '');
  const poll = pollOf({ watch: { logDays: 30 }, caps: {} } as never, { jobs: [{ job: 'held', sessionProvider: providerScript, repo: 'o/r', pr: 7, followUp: true, closed: true, outOfTime: true, branch: 'held', started: new Date().toISOString() }], running: new Set(['o/r#7']) });
  retireClosed('o/r', [], poll);
  pollJobs({ ...poll, memory: memory(), on: [], wall: Date.now(), before: Date.now(), dropped: new Set(), ends: new Map() });
  assert.deepEqual([poll.jobs[0]!.cleanupKept, poll.jobs[0]!.handled], [true, true]);
  assert.deepEqual(readFileSync(join(root, 'gh.log'), 'utf8').trim().split('\n'), ['pr view 7']);
});

test('watcher daily cleanup: the journal of an ended flow run without a recorded pull request stays while its branch has an open one or that cannot be read, and goes where its repository is gone', async () => {
  writeFileSync(calls, '');
  jobs([]);
  for (const [run, repo] of [['open', 'o/r'], ['fork', 'o/r'], ['none', 'o/r'], ['gone', 'o/gone'], ['down', 'o/down']] as const) {
    appendEvent(`flow-${run}`, { event: 'run.started', repo, template: 't', risk: 'medium', issue: 1, branch: `run/${run}`, taskKeys: [`${repo}#1`] }, { at: '2026-11-01T00:00:00.000Z' });
    appendEvent(`flow-${run}`, { event: 'run.ended', outcome: 'failed' }, { at: '2026-11-01T00:00:00.000Z' });
  }
  await cleanup([], 7, false, null, 'daily');
  assert.deepEqual(readdirSync(join(dir, 'runs')).filter((run) => run.startsWith('flow-')).sort(), ['flow-down', 'flow-open']);
});

test('watcher: the take of a merged pull request ends by itself, its worktree goes to the cleanup, and that of an open one stays', () => {
  writeFileSync(calls, '');
  // An earlier follow-up of the merged one ended before the take. The provider keeps the worktree of `held`, which has unsaved work.
  const first = { job: 'first', sessionProvider: providerScript, repo: 'o/r', issue: 5, pr: 7, followUp: true, branch: 'feat/7-x', started: '2026-12-20T10:00:00Z', handled: true, closed: true as const };
  const poll = pollOf({ watch: { logDays: 30 } } as never, { jobs: [first, takenJob('held', 7), takenJob('open', 8)], running: new Set(['o/r#7', 'o/r#8']) });
  poll.takes = readActiveTakes();
  retireClosed('o/r', [], poll);
  assert.deepEqual(poll.jobs.map((j) => [j.job, j.handled, j.released !== undefined, j.cleanupKept]), [['held', true, true, true], ['open', undefined, false, undefined]]);
  // The other pull request's take holds the issue too.
  assert.deepEqual(Object.keys(readActiveTakes().claims).sort(), ['o/r#5', 'o/r#8']);
  // The take stopped its worker already.
  assert.deepEqual([asked('stop'), asked('cleanup')], [[], ['first', 'held']]);
});

test('watcher: a taken job whose pull request merged counts no more toward the worker cap in the same poll', () => {
  const poll = pollOf({ watch: { logDays: 30, repos: {} } } as never, { jobs: [takenJob('merged', 7)], running: new Set(['o/r#7']) });
  poll.takes = readActiveTakes();
  retireClosed('o/r', [], poll);
  assert.deepEqual([[...poll.running], scopesNow(poll).filter((s) => s.workers > 0)], [[], []]);
});

test('watcher: a paused follow-up stops once its branch moved or a session works on it, not for its own push', () => {
  writeFileSync(calls, '');
  const tree = join(root, 'tree');
  const git = (...args: string[]) => execFileSync('git', ['-C', tree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  mkdirSync(tree);
  git('init', '--quiet');
  git('commit', '--quiet', '--allow-empty', '-m', 'pushed by the worker');
  const own = git('rev-parse', 'HEAD'), start = 'a'.repeat(40), other = 'b'.repeat(40);
  const stopped = (head: string, lead: string | null, paused = true) => {
    const job = { job: 'f', sessionProvider: providerScript, repo: 'o/r', pr: 9, followUp: true, head: start, branch: 'feat/9-x', worktree: realpathSync(tree), started: '2026-12-24T19:00:00Z', ...(paused ? { paused: true as const } : {}) };
    const poll = pollOf({} as never, { jobs: [job] });
    stopMoved({ r: { repo: 'o/r', poll, leadAt: () => lead }, pr: { number: 9, headRefName: 'feat/9-x', headRefOid: head }, at: 'o/r#9' } as never);
    const [after] = poll.jobs;
    return [after!.stopped, after!.paused, after!.moved];
  };
  assert.deepEqual(stopped(other, null), [true, undefined, `its head moved to ${other}`]);
  assert.deepEqual(stopped(start, '/w'), [true, undefined, 'a session works on its branch']);
  assert.deepEqual(stopped(start, null), [undefined, true, undefined]);
  assert.deepEqual(stopped(own, null), [undefined, true, undefined]);
  // Its own push stays its own while it rewrites the commit; a git read that fails for another reason stops nothing.
  git('commit', '--quiet', '--amend', '--allow-empty', '-m', 'rewritten');
  assert.deepEqual(stopped(own, null), [undefined, true, undefined]);
  git('config', 'filter.lfs.clean', 'git-lfs clean -- %f');
  assert.deepEqual(stopped(other, null), [undefined, true, undefined]);
  git('config', '--unset', 'filter.lfs.clean');
  // One that runs goes on: it reads the branch itself before its push.
  assert.deepEqual(stopped(other, '/w', false), [undefined, undefined, undefined]);
  assert.deepEqual(asked('stop'), ['f', 'f']);
});

test('watcher list: a job handed back since the last poll is taken until the next one, not running', () => {
  jobs([{ job: 'back', sessionProvider: providerScript, repo: 'o/r', pr: 9, branch: 'feat/9-x', started: '2026-12-24T19:00:00Z', takenAt: '2026-12-24T19:10:00Z' }]);
  assert.deepEqual(list().map((j) => [j.job, j.status]), [['back', 'taken']]);
});

// The slots a poll holds before it reads any ready issue, with a step job of a flow run of issue #issue that a person took by that issue.
const takenStep = (job: string, issue: number) => {
  const run = `flow-${job}`, branch = `feat/${issue}-x`;
  appendEvent(run, { event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'medium', issue, pr: null, branch, taskKeys: [`o/r#${issue}`] });
  acquireClaim(`${job}.take`, { holder: 'owner', taskKeys: [`o/r#${issue}`], repo: 'o/r', issue, jobId: job });
  appendEvent(`${job}.take`, { event: 'claim.taken', generation: 1 });
  const taken = { job, sessionProvider: providerScript, repo: 'o/r', issue, branch, started: '2026-12-21T10:00:00Z', takenAt: '2026-12-21T11:00:00Z', flow: { run, step: 'build', occurrence: 1, kind: 'build' as const } };
  return () => {
    const poll = pollOf({ watch: { logDays: 30 } } as never, { jobs: [taken] });
    poll.takes = readActiveTakes();
    pollJobs({ ...poll, memory: memory(), on: [], wall: Date.now(), before: Date.now(), dropped: new Set(), ends: new Map() });
    holdRunSlots(poll, [['o/r', undefined]]);
    return { slots: [...poll.running].filter((k) => k === `o/r@${branch}`), take: `o/r#${issue}` in readActiveTakes().claims, run: reduceRun(run, readJournal(run).events).status };
  };
};

test('watcher: a taken step job holds no slot once its issue closed, and its take and run stay', () => {
  assert.deepEqual(takenStep('step', 6)(), { slots: [], take: true, run: 'open' });
});

test('watcher: a taken step job holds its slot while a pull request of its branch is open, and none once each merged or closed', () => {
  const slots = takenStep('opened', 9);
  const pulls = (...closed: (string | null)[]) => writeFileSync(join(root, 'pulls.json'), JSON.stringify(closed.map((closedAt, i) => ({ number: 20 + i, title: 'x', url: '', headRefName: 'feat/9-x', headRefOid: 'a'.repeat(40), isCrossRepository: false, labels: [], createdAt: '2099-01-01T00:00:00Z', closedAt }))));
  writeFileSync(join(root, 'issue-9'), 'OPEN');
  pulls();
  assert.deepEqual(slots().slots, ['o/r@feat/9-x']);
  // The run's own merged and closed the issue, and a person opened another one.
  writeFileSync(join(root, 'issue-9'), 'CLOSED');
  pulls(null, '2099-01-02T00:00:00Z');
  assert.deepEqual(slots().slots, ['o/r@feat/9-x']);
  pulls('2099-01-03T00:00:00Z', '2099-01-02T00:00:00Z');
  assert.deepEqual(slots(), { slots: [], take: true, run: 'open' });
});

test('watcher: a flow run holds no slot while its only step job is set aside, and one while another works', () => {
  appendEvent('flow-aside', { event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'medium', issue: 11, pr: null, branch: 'feat/11-x', taskKeys: ['o/r#11'] });
  const step = (job: string, extra: object = {}) => ({ job, sessionProvider: providerScript, repo: 'o/r', issue: 11, branch: 'feat/11-x', started: '2026-12-21T10:00:00Z', flow: { run: 'flow-aside', step: job, occurrence: 1, kind: 'build' as const }, ...extra });
  const slots = (...list: ReturnType<typeof step>[]) => {
    const poll = pollOf({} as never, { jobs: list });
    holdRunSlots(poll, [['o/r', undefined]]);
    return [...poll.running].filter((k) => k === 'o/r@feat/11-x');
  };
  const aside = step('aside', { limited: true, waitedOut: true });
  assert.deepEqual([slots(aside), slots(step('ended', { handled: true }), aside), slots(aside, step('works')), slots()], [[], [], ['o/r@feat/11-x'], ['o/r@feat/11-x']]);
});
