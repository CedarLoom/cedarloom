import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CLI, parses, PLUGINS, VERSION } from './fixtures.mts';
import { testFolder } from '../../packages/shared/test/temp.mts';

test('cli run: parses show, list and artifact and refuses anything else', async () => {
  await parses([
    [['run', 'show', 'j1'], { name: 'run', args: ['show', 'j1'] }],
    [['run', 'show', 'j1', '--json'], { name: 'run', args: ['show', 'j1', '--json'] }],
    [['run', 'list'], { name: 'run', args: ['list'] }],
    [['run', 'list', '--since', '1h', '--json'], { name: 'run', args: ['list', '--since', '1h', '--json'] }],
    [['run', 'artifact', 'j1', 'art-1'], { name: 'run', args: ['artifact', 'j1', 'art-1'] }],
    [['run', '--help'], { name: 'run help' }],
  ], [['run'], ['run', 'show'], ['run', 'show', '--json'], ['run', 'show', 'j1', '--yaml'], ['run', 'show', 'j1', '--json', '--json'], ['run', 'list', '--since'], ['run', 'list', '--json', '--json'], ['run', 'list', '--since', '1h', '--since', '2h'], ['run', 'list', 'j1'], ['run', 'artifact', 'j1'], ['run', 'artifact', 'j1', 'a', 'b'], ['run', 'artifact', '--json', 'a']]);
});

const at = '2026-12-16T10:00:00.000Z';
// A home with the plugin installed and run j1's journal of events (runs): its folder and a function that runs the CLI in it.
const withRun = (events: object[]) => runs({ j1: events.map((e) => ({ at, ...e })) });
const STARTED = { event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'medium', issue: 5, pr: null, branch: 'feat/5-x', taskKeys: ['o/r#5'], jobId: 'j1', sessionProvider: 'plain' };

test('cli run show: prints the reduced run and its events from the run journal; an unknown or invalid run id fails', () => {
  const { home, cli } = withRun([STARTED, { event: 'step.started', step: 'build', kind: 'skill' }, { event: 'question.asked', questionId: 'q1', prompt: 'ok?\u009b\u202e' }]);

  const json = cli('run', 'show', 'j1', '--json');
  assert.equal(json.status, 0, json.stderr);
  const out = JSON.parse(json.stdout);
  assert.deepEqual([out.state.runId, out.state.status, out.state.template, out.state.issue, out.state.steps.map((s: { step: unknown; status: unknown }) => [s.step, s.status])], ['j1', 'open', 'builtin/implement-review', 5, [['build', 'running']]]);
  assert.deepEqual([out.events.map((e: { seq: unknown; event: unknown }) => [e.seq, e.event]), out.recoveredTail], [[[1, 'run.started'], [2, 'step.started'], [3, 'question.asked']], false]);

  assert.equal(out.events[2].prompt, 'ok?\u009b\u202e');
  assert.doesNotMatch(json.stdout, /[\u007f-\u009f\u202e]/);

  const text = cli('run', 'show', 'j1');
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^run j1: open\n/);

  const unknown = cli('run', 'show', 'nope', '--json');
  assert.deepEqual([unknown.status, unknown.stdout], [1, '{"error":{"code":"run.unknown","params":{"run":"nope"}}}\n']);
  assert.match(unknown.stderr, /not found/);
  const invalid = cli('run', 'show', 'a b', '--json');
  assert.deepEqual([invalid.status, JSON.parse(invalid.stdout).error.code], [2, 'usage']);
  const noLog = cli('run', 'log', 'nope', '--json');
  assert.deepEqual([noLog.status, noLog.stdout], [1, '{"error":{"code":"run.unknown","params":{"run":"nope"}}}\n']);
  const badLog = cli('run', 'log', 'j1', '--from', 'x', '--json');
  assert.deepEqual([badLog.status, JSON.parse(badLog.stdout).error.code], [2, 'usage']);
  const torn = join(home, 'state', 'cedarloom', 'watcher', 'runs', 'j2');
  mkdirSync(torn, { mode: 0o700 });
  writeFileSync(join(torn, 'journal.jsonl'), '{"seq":1,"at":"2026', { mode: 0o600 });
  const tornOnly = cli('run', 'show', 'j2');
  assert.equal(tornOnly.status, 1);
  assert.match(tornOnly.stderr, /torn/);
  assert.equal(cli('run', 'show', '..').status, 2);
});

test('cli run show: lists the other issues of a batch run, as text and in state.batch', () => {
  const { cli } = withRun([{ ...STARTED, taskKeys: ['o/r#5', 'o/r#7', 'o/r#9'], batch: { issues: [7, 9], hardFiles: 100 } }]);
  assert.deepEqual(JSON.parse(cli('run', 'show', 'j1', '--json').stdout).state.batch, { issues: [7, 9], hardFiles: 100 });
  assert.match(cli('run', 'show', 'j1').stdout, /\nbatch: with #7, #9, at most 100 changed files\n/);
  assert.equal(JSON.parse(withRun([STARTED]).cli('run', 'show', 'j1', '--json').stdout).state.batch, null);
});

test('cli run show: names the default branch\'s commits on the run\'s files as its newest stale check found them, and says so where they cannot be read', () => {
  const commits = (id: string, text: string) => {
    const sha = createHash('sha256').update(text).digest('hex');
    return { text, file: `${sha}-${id}.txt`, event: { at, event: 'artifact.recorded', id, name: `${id}.txt`, kind: 'base-commits', sha256: sha, bytes: text.length, path: `artifacts/${sha}-${id}.txt` } };
  };
  const old = commits('old', 'aaaaaaa Old one\n'), newest = commits('new', 'bbbbbbb Fix a\nccccccc Fix b\n');
  const { root, cli } = runs({ j1: [{ at, ...STARTED }, old.event, newest.event] });
  const shown = () => { const out = cli('run', 'show', 'j1'); assert.equal(out.status, 0, out.stderr); return out.stdout; };
  assert.match(shown(), /\ndefault branch commits on its files: not read: .+\nartifacts: 2\n/);
  mkdirSync(join(root, 'j1', 'artifacts'), { mode: 0o700 });
  for (const { file, text } of [old, newest]) writeFileSync(join(root, 'j1', 'artifacts', file), text, { mode: 0o400 });
  assert.match(shown(), /\ndefault branch commits on its files, 2026-12-16T10:00:00\.000Z:\n {2}bbbbbbb Fix a\n {2}ccccccc Fix b\nartifacts: 2\n/);
});

// A home whose plugin install is this checkout and whose watcher state holds the given runs, each journal as the watcher writes it
// (packages/flow/src/journal.mts), and the CLI run there.
function runs(journals: Record<string, object[]>) {
  const home = testFolder('cli-run-');
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_DATA_HOME: join(home, 'data') };
  delete env['CLAUDE_CODE_PLUGIN_CACHE_DIR'];
  const root = join(home, 'state', 'cedarloom', 'watcher', 'runs');
  const journal = (id: string, events: object[]) => {
    mkdirSync(join(root, id), { recursive: true, mode: 0o700 });
    writeFileSync(join(root, id, 'journal.jsonl'), events.map((e, i) => `${JSON.stringify({ seq: i + 1, ...e })}\n`).join(''), { mode: 0o600 });
  };
  for (const [id, events] of Object.entries(journals)) journal(id, events);
  return { home, root, journal, cli: (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: home, env, encoding: 'utf8' }) };
}

test('cli run list json: prints the reduced state of each open run, and with --since each run that ended since then', () => {
  const [old, now] = ['2026-01-01T10:00:00.000Z', new Date().toISOString()];
  const head = 'a'.repeat(40);
  const started = (jobId: string, at: string) => ({ at, event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'high', issue: 5, pr: 9, branch: 'feat/5-x', taskKeys: ['o/r#5'], jobId });
  const { cli } = runs({
    j1: [started('j1', old), { at: old, event: 'step.started', step: 'build', kind: 'skill' }, { at: old, event: 'claim.acquired', holder: 'owner', generation: 1 }, { at: old, event: 'verdict.recorded', step: 'review', reviewer: 'claude opus high', verdict: 'pass', treeSha: 'b'.repeat(40), baseSha: 'c'.repeat(40), headSha: head, ruleHash: 'r1' }, { at: old, event: 'gate.opened', gateId: `owner-${head}`, kind: 'owner', headSha: head }],
    j2: [started('j2', old), { at: old, event: 'run.ended', outcome: 'done' }],
    j3: [started('j3', now), { at: now, event: 'run.ended', outcome: 'failed' }],
    // A run folder whose run.started was never written.
    j4: [],
  });
  const open = cli('run', 'list', '--json');
  assert.equal(open.status, 0, open.stderr);
  assert.deepEqual(JSON.parse(open.stdout), {
    runs: [{
      runId: 'j1', repo: 'o/r', tracker: null, issue: 5, pr: 9, template: 'builtin/implement-review', risk: 'high', step: 'build', status: 'open',
      outcome: null, startedAt: old, endedAt: null, trigger: null, parentRunId: null, chainOf: null, next: [], agent: null, headSha: null, waiting: null, steps: [{ step: 'build', kind: 'skill', status: 'running', startedAt: old, endedAt: null }],
      claim: { active: true, holder: 'owner', generation: 1, acquiredAt: old, releasedAt: null, state: 'taking', stage: null, taskKeys: [] },
      verdicts: [{ step: 'review', reviewer: 'claude opus high', verdict: 'pass', treeSha: 'b'.repeat(40), baseSha: 'c'.repeat(40), headSha: head, ruleHash: 'r1', recordedAt: old, current: null }],
      gates: { [`owner-${head}`]: { gateId: `owner-${head}`, kind: 'owner', status: 'open', headSha: head, openedAt: old, resolvedAt: null } },
      gateRefusal: null,
    }],
    unreadable: [],
  });
  const since = cli('run', 'list', '--since', '1h', '--json');
  assert.equal(since.status, 0, since.stderr);
  assert.deepEqual(JSON.parse(since.stdout).runs.map((r: { runId: unknown; status: unknown; step: unknown }) => [r.runId, r.status, r.step]), [['j1', 'open', 'build'], ['j3', 'ended', null]]);
  assert.equal(cli('run', 'list', '--since', 'soon').status, 2);
});

test('cli run list waiting: an open run lists its running step\'s open gate, its worker\'s question or the watcher\'s hold of its step, else null', () => {
  const head = 'a'.repeat(40);
  const started = (jobId: string, pr = 9) => ({ at, event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'high', issue: 5, pr, branch: 'feat/5-x', taskKeys: ['o/r#5'], jobId });
  const step = (id: string, kind: string) => ({ at, event: 'step.started', step: id, kind });
  const { home, cli } = runs({
    gate: [started('gate'), step('approve', 'gate'), { at, event: 'gate.opened', gateId: 'approve.1', kind: 'owner', headSha: head, step: 'approve' }],
    question: [started('question'), step('build', 'skill')],
    held: [started('held'), step('build', 'skill')],
    stale: [started('stale'), step('build', 'skill')],
    working: [started('working'), step('build', 'skill')],
    // An owner gate, of no step, opened while the merge gate step runs, at the head the watcher saw.
    owner: [started('owner', 10), step('merge', 'gate'), { at, event: 'gate.opened', gateId: `owner-${head}`, kind: 'owner', headSha: head }],
    // An owner gate between steps on a head the watcher has not seen: no pull request head to match it to.
    between: [started('between'), step('build', 'skill'), { at, event: 'step.ended', step: 'build', outcome: 'ok' }, { at, event: 'gate.opened', gateId: `owner-${head}`, kind: 'owner', headSha: head }],
    // A parallel step ended after the other's start was held: the hold stands.
    sibling: [started('sibling'), step('a', 'skill'), { at: '2026-12-16T10:10:00.000Z', event: 'step.ended', step: 'a', outcome: 'ok' }],
    // The worker's answer was taken, and its continue is held since.
    answered: [started('answered'), step('build', 'skill')],
    // A sibling script step started after the other's start was held: a script takes no worker, so the hold stands.
    script: [started('script'), step('a', 'skill'), { at: '2026-12-16T10:10:00.000Z', event: 'step.started', step: 'lint', kind: 'script' }],
  });
  const state = join(home, 'state', 'cedarloom', 'watcher');
  writeFileSync(join(state, 'pulls.json'), JSON.stringify({ pulls: { 'o/r#10': { headRefOid: head } } }));
  writeFileSync(join(state, 'jobs.json'), JSON.stringify([
    { job: 'w1', sessionProvider: 'plain', repo: 'o/r', asked: true, flow: { run: 'question' } },
    { job: 'w2', sessionProvider: 'plain', repo: 'o/r', asked: true, waited: [{ cause: 'owner', from: '2026-12-16T10:01:00.000Z' }, { cause: 'unwatched', from: '2026-12-16T10:07:00.000Z', to: '2026-12-16T10:08:00.000Z' }], flow: { run: 'answered' } },
  ]));
  writeFileSync(join(state, 'notes.json'), JSON.stringify([
    { at: '2026-12-16T10:05:00.000Z', key: 'o/r flow run held', text: 'held: no slot free', hold: 'start' },
    { at: '2026-12-16T09:00:00.000Z', key: 'o/r flow run stale', text: 'held: no slot free', hold: 'start' },
    { at: '2026-12-16T10:05:00.000Z', key: 'o/r flow run working', text: 'its steps were not read, tried again next poll', hold: null },
    { at: '2026-12-16T10:05:00.000Z', key: 'o/r flow run sibling', text: 'step b waits for its worker: skip: taken', hold: 'start' },
    { at: '2026-12-16T10:05:00.000Z', key: 'o/r flow run answered', text: 'step build waits for its worker: o/r is not watched, or has no clone', hold: 'start' },
    { at: '2026-12-16T10:05:00.000Z', key: 'o/r flow run script', text: 'step b waits for its worker: skip: taken', hold: 'start' },
  ]));
  const out = cli('run', 'list', '--json');
  assert.equal(out.status, 0, out.stderr);
  const waiting = Object.fromEntries(JSON.parse(out.stdout).runs.map((r: { runId: unknown; waiting: unknown }) => [r.runId, r.waiting]));
  assert.deepEqual(Object.fromEntries(Object.entries(waiting).map(([id, w]) => [id, w === null ? null : w.kind])), { gate: 'gate', question: 'question', held: 'hold', stale: null, working: null, owner: 'gate', between: null, sibling: 'hold', answered: 'hold', script: 'hold' });
  assert.equal(waiting['held'].reason, 'held: no slot free');
});

test('cli run json: normalizes numeric-offset journal timestamps to UTC Z in reduced state', () => {
  const head = 'a'.repeat(40);
  const { cli } = runs({
    j1: [
      { ...STARTED, at: '2026-12-16T11:00:00+02:00' },
      { at: '2026-12-16T11:05:00.5+02:00', event: 'step.started', step: 'build', kind: 'skill' },
      { at: '2026-12-16T04:10:00-05:00', event: 'step.ended', step: 'build', outcome: 'ok' },
      { at: '2026-12-16T11:15:00+02:00', event: 'gate.opened', gateId: `owner-${head}`, kind: 'owner', headSha: head },
      { at: '2026-12-16T09:20:00+00:00', event: 'claim.acquired', holder: 'owner', generation: 1 },
      { at: '2026-12-16T11:25:00+02:00', event: 'verdict.recorded', step: 'review', reviewer: 'claude', verdict: 'pass', treeSha: 'b'.repeat(40), baseSha: 'c'.repeat(40), ruleHash: 'r1' },
    ],
  });
  const show = cli('run', 'show', 'j1', '--json');
  assert.equal(show.status, 0, show.stderr);
  const shown = JSON.parse(show.stdout);
  assert.equal(shown.state.startedAt, '2026-12-16T09:00:00.000Z');
  assert.equal(shown.state.steps[0].startedAt, '2026-12-16T09:05:00.500Z');
  assert.equal(shown.state.steps[0].endedAt, '2026-12-16T09:10:00.000Z');
  assert.equal(shown.state.gates[`owner-${head}`].openedAt, '2026-12-16T09:15:00.000Z');
  assert.equal(shown.events[0].at, '2026-12-16T11:00:00+02:00');
  const list = cli('run', 'list', '--json');
  assert.equal(list.status, 0, list.stderr);
  const [run] = JSON.parse(list.stdout).runs;
  assert.equal(run.gates[`owner-${head}`].openedAt, '2026-12-16T09:15:00.000Z');
  assert.equal(run.claim.acquiredAt, '2026-12-16T09:20:00.000Z');
  assert.equal(run.verdicts[0].recordedAt, '2026-12-16T09:25:00.000Z');
  assert.equal(run.startedAt, '2026-12-16T09:00:00.000Z');
  assert.equal(run.endedAt, null);
  assert.deepEqual(run.steps, [{ step: 'build', kind: 'skill', status: 'ok', startedAt: '2026-12-16T09:05:00.500Z', endedAt: '2026-12-16T09:10:00.000Z' }]);
  assert.deepEqual([run.trigger, run.agent, run.headSha, run.outcome], [null, null, null, null]);
});

test('cli run artifact: writes the bytes of a recorded artifact, found by its ID; refuses an unknown ID, a link and a changed file', () => {
  const at = '2026-12-16T10:00:00.000Z';
  const body = '{"outcome":"done"}\n';
  const sha = createHash('sha256').update(body).digest('hex');
  const { root, cli } = runs({ j1: [
    { at, event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'medium', jobId: 'j1' },
    { at, event: 'artifact.recorded', id: 'art-1', name: 'result.json', kind: 'result', sha256: sha, bytes: body.length, path: `artifacts/${sha}-result.json` },
  ] });
  const file = join(root, 'j1', 'artifacts', `${sha}-result.json`);
  mkdirSync(join(root, 'j1', 'artifacts'), { mode: 0o700 });
  writeFileSync(file, body, { mode: 0o400 });
  const read = cli('run', 'artifact', 'j1', 'art-1');
  assert.deepEqual([read.status, read.stdout], [0, body], read.stderr);
  const refused = (r: SpawnSyncReturns<string>) => assert.deepEqual([r.status, r.stdout], [2, ''], r.stderr);
  refused(cli('run', 'artifact', 'j1', 'art-2'));
  refused(cli('run', 'artifact', '..', 'art-1'));
  chmodSync(file, 0o600);
  writeFileSync(file, '{"outcome":"fake"}\n');
  refused(cli('run', 'artifact', 'j1', 'art-1'));
  rmSync(file);
  const elsewhere = join(root, 'elsewhere.json');
  writeFileSync(elsewhere, body);
  symlinkSync(elsewhere, file);
  refused(cli('run', 'artifact', 'j1', 'art-1'));
});

// The watcher's clone of o/r in home, with main and feat/5-x, and origin's branches under refs/remotes/origin as its fetch keeps them;
// commit writes a file on the checked-out branch and gives the new commit.
function clone(home: string) {
  const dir = join(home, 'data', 'cedarloom', 'clones', 'o', 'r');
  mkdirSync(dir, { recursive: true });
  const git = (...args: string[]) => {
    const r = spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', env: { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: '1' } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', 'https://github.com/o/r.git');
  const commit = (file: string, text: string) => { writeFileSync(join(dir, file), text); git('add', file); git('commit', '-qm', file); return git('rev-parse', 'HEAD'); };
  return { git, commit };
}

test('cli run verdict current: a verdict on the head the watcher last saw, or carried over a clean merge of the default branch, is current; after a new commit it is not', () => {
  const at = '2026-12-16T10:00:00.000Z';
  const { home, journal, cli } = runs({});
  const { git, commit } = clone(home);
  const base = commit('a.txt', '1\n');
  git('update-ref', 'refs/remotes/origin/main', base);
  git('checkout', '-q', '-b', 'feat/5-x');
  const reviewed = commit('b.txt', '1\n');
  journal('j1', [
    { at, event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'high', issue: 5, pr: 9, branch: 'feat/5-x', jobId: 'j1' },
    { at, event: 'verdict.recorded', step: 'review', reviewer: 'claude opus high', verdict: 'pass', treeSha: git('rev-parse', `${reviewed}^{tree}`), baseSha: base, headSha: reviewed, ruleHash: 'r1' },
  ]);
  const seen = (head: string) => writeFileSync(join(home, 'state', 'cedarloom', 'watcher', 'pulls.json'), JSON.stringify({ owners: {}, repos: {}, pulls: { 'o/r#9': { number: 9, headRefName: 'feat/5-x', headRefOid: head, baseRefName: 'main' } } }));
  const current = () => {
    const show = cli('run', 'show', 'j1', '--json'), list = cli('run', 'list', '--json');
    assert.equal(show.status, 0, show.stderr);
    assert.equal(list.status, 0, list.stderr);
    return [JSON.parse(show.stdout).state.verdicts.map((v: { current: unknown }) => v.current), JSON.parse(list.stdout).runs.flatMap((r: { verdicts: { current: unknown }[] }) => r.verdicts.map((v: { current: unknown }) => v.current))];
  };
  seen(reviewed);
  assert.deepEqual(current(), [[true], [true]]);
  // main moves on another file, and the head merges it in without a conflict.
  git('checkout', '-q', 'main');
  git('update-ref', 'refs/remotes/origin/main', commit('c.txt', '1\n'));
  // A head that keeps the reviewed tree on the new base undoes main's move: it is not current.
  git('checkout', '-q', '-b', 'feat/5-ours', reviewed);
  git('merge', '-q', '--no-edit', '-s', 'ours', 'main');
  seen(git('rev-parse', 'HEAD'));
  assert.deepEqual(current(), [[false], [false]]);
  git('checkout', '-q', 'feat/5-x');
  git('merge', '-q', '--no-edit', 'main');
  seen(git('rev-parse', 'HEAD'));
  assert.deepEqual(current(), [[true], [true]]);
  seen(commit('b.txt', '2\n'));
  assert.deepEqual(current(), [[false], [false]]);
});

test('cli run verdict current null: a run without a pull request, or one whose head the watcher has not seen, gives null', () => {
  const at = '2026-12-16T10:00:00.000Z';
  const verdict = { at, event: 'verdict.recorded', step: 'review', reviewer: 'claude opus high', verdict: 'pass', treeSha: 'b'.repeat(40), baseSha: 'c'.repeat(40), headSha: 'd'.repeat(40), ruleHash: 'r1' };
  const { cli } = runs({
    j1: [{ at, event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'high', issue: 5, branch: 'feat/5-x', jobId: 'j1' }, verdict],
    j2: [{ at, event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'high', issue: 6, pr: 10, branch: 'feat/6-x', jobId: 'j2' }, verdict],
  });
  for (const id of ['j1', 'j2']) {
    const show = cli('run', 'show', id, '--json');
    assert.equal(show.status, 0, show.stderr);
    assert.deepEqual(JSON.parse(show.stdout).state.verdicts.map((v: { current: unknown }) => v.current), [null]);
  }
});

test('cli run show: run show gates lists each gate by its kind, status and head', () => {
  const [a, b] = ['a'.repeat(40), 'b'.repeat(40)];
  const { cli } = withRun([STARTED, { event: 'gate.opened', gateId: `owner-${a}`, kind: 'owner', headSha: a }, { event: 'gate.opened', gateId: `owner-${b}`, kind: 'owner', headSha: b }]);
  const text = cli('run', 'show', 'j1');
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, new RegExp(`^gates: owner open at ${a}, owner open at ${b}$`, 'm'));
});
