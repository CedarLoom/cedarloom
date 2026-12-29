import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { matrix } from '../src/report.mts';
import { runSuite } from '../src/run.mts';
import { compared, splitOf } from '../src/suite.mts';
import { ofSplit, suiteOf, type Suite } from '@cedarloom/watcher/bench-suite';
import { changes, currentModel, labelOf, report, withinMargin, type Configuration, type Reviewer, type Run, type Variant } from '@cedarloom/watcher/bench-lines';
import { CLAUDE, NO_TOKENS, BENCH, machine, judging, withMerge } from './bench-env.mts';

test('bench: a task names its repository, and bench run refuses one of another repository', async () => {
  const task = { prompt: 'Add the file done.', successCriteria: ['test -f done'], startingRepoRefs: ['main'] };
  const read = suiteOf({ schemaVersion: 1, name: 'core', configurations: [CLAUDE], tasks: [{ ...task, title: 'build', repo: 'acme/site' }, { ...task, title: 'acme/site#7' }, { ...task, title: 'pr593' }] }, 'suite.json');
  assert.deepEqual(read.tasks.map((t) => t.repo), ['acme/site', 'acme/site', undefined]);
  const { repo, suite } = machine('pass');
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://github.com/acme/site.git']);
  await assert.rejects(runSuite({ ...suite, tasks: [{ ...suite.tasks[0]!, repo: 'acme/other' }] }, { repo, k: 1, log: () => {} }), /add done: a task of acme\/other, not acme\/site/);
});

test('bench models: a line records the models its session ran, not its subagents\', and two models of one alias stay apart', async () => {
  const { repo, suite, lines } = machine('pass,fail');
  try {
    for (const model of ['claude-sonnet-5-5', 'claude-sonnet-5-6']) {
      process.env['FAKE_MODEL'] = model;
      await runSuite(suite, { repo, k: 1, log: () => {} });
    }
  } finally { delete process.env['FAKE_MODEL']; }
  assert.deepEqual(lines().map((l) => l.models), [['claude-sonnet-5-5'], ['claude-sonnet-5-6']]);
  assert.deepEqual(report(lines()).rates.map((r) => [r.configuration, r.solved, r.runs]), [['claude/opus/high/full [claude-sonnet-5-5]', 1, 1], ['claude/opus/high/full [claude-sonnet-5-6]', 0, 1]]);
  assert.deepEqual(changes(lines()), ['claude/opus/high/full: the model changed: claude-sonnet-5-5, claude-sonnet-5-6']);
  assert.deepEqual(changes(['a1', 'b2'].map((texts) => ({ ...lines()[0]!, texts }))), ['claude/opus/high/full: its flow or rules file (by hash) changed: a1, b2']);
  // bench promote and critical work judge the newest model alone.
  // An older line without a model and a newer errored run on another one change nothing; a later run whose model was not read counts.
  const [old, now] = lines() as [Run, Run];
  const unnamed = (r: Run): Run => { const line = { ...r }; delete line.models; return line; };
  const unread = { ...unnamed(now), at: '2999-01-02T00:00:00.000Z', solved: true };
  const seen = [unnamed(old), old, now, { ...now, at: '2999-01-01T00:00:00.000Z', models: ['claude-haiku-5-5'], error: 'boom' }, unread];
  assert.deepEqual(report(currentModel(seen)).rates.map((r) => [r.configuration, r.solved, r.runs]), [['claude/opus/high/full', 1, 2]]);
  // A named reviewer's alias that moved splits its configuration too.
  const reviewed = [old, now].map((r, i): Run => ({ ...r, models: ['claude-sonnet-5-6'], reviewModels: [`claude-opus-5-${5 + i}`], configuration: { ...CLAUDE, review: { agent: 'claude', model: 'opus', effort: 'high' } } }));
  assert.deepEqual(report(reviewed).rates.map((r) => r.runs), [1, 1]);
  assert.deepEqual(report(currentModel(reviewed)).rates.map((r) => [r.solved, r.runs]), [[0, 1]]);
});

test('bench: compare ref adds each Claude Code configuration pinned to the ref after it', () => {
  const suite = suiteOf({ schemaVersion: 1, name: 'core', configurations: [CLAUDE, { ...CLAUDE, variant: 'no-rules' }], tasks: [{ title: 'docs', prompt: 'Fix the docs.', successCriteria: ['true'], startingRepoRefs: ['main'] }] }, 'suite.json');
  assert.deepEqual(compared(suite, 'pull/12').configurations.map(labelOf), ['claude/opus/high/full', 'claude/opus/high/full@pull/12', 'claude/opus/high/no-rules', 'claude/opus/high/no-rules@pull/12']);
  assert.throws(() => compared(suite, '--upload-pack=x'), /--compare/);
});

// bench add of acme/widget#5 with a fake gh whose GraphQL call returns that issue, closed by a pull request merged as merge, under the
// user config user; returns the suite file it writes.
function added(user: object = { models: { build: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }] } }) {
  const root = mkdtempSync(join(tmpdir(), 'bench-add-'));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const repo = join(root, 'repo');
  mkdirSync(repo);
  const { base, merge } = withMerge(repo, ['test/list.test.mjs', 'src/list.mjs', 'src/widget_test.go']);
  judging(bin);
  const files = [['test/list.test.mjs', 'MODIFIED'], ['src/list.mjs', 'MODIFIED'], ['test/old.test.mjs', 'DELETED'], ['src/widget_test.go', 'ADDED'], ['README.md', 'MODIFIED']].map(([path, changeType]) => ({ path, changeType }));
  const issue = { title: 'feat(cli): widgets list', body: '**Done when:**\n- It lists. Check: `node --test test/list.test.mjs`\n\n**Size:** S', labels: { nodes: [{ name: 'cl:risk:medium' }] }, closedByPullRequestsReferences: { nodes: [{ title: 'feat(cli): widgets list', merged: true, mergedAt: '2026-11-02T00:00:00Z', baseRefOid: base, mergeCommit: { oid: merge }, baseRepository: { nameWithOwner: 'acme/widget' }, changedFiles: files.length, files: { nodes: files } }] } };
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}\nconsole.log(${JSON.stringify(JSON.stringify({ data: { repository: { nameWithOwner: 'acme/widget', i5: issue } } }))});\n`, { mode: 0o755 });
  const config = join(root, 'config');
  mkdirSync(join(config, 'cedarloom'), { recursive: true });
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify(user));
  const out = spawnSync(process.execPath, [BENCH, 'add', 'acme/widget#5'], { cwd: repo, env: { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_CONFIG_HOME: config }, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  return { ...(JSON.parse(readFileSync(join(config, 'cedarloom', 'bench', 'default.json'), 'utf8')) as Suite), base, merge };
}

test('bench: a user suite saved with no config folder makes the user config folder and its bench folder its owner\'s alone; a project suite\'s keeps the default mode', () => {
  const root = mkdtempSync(join(tmpdir(), 'bench-mode-'));
  const bin = join(root, 'bin'), repo = join(root, 'repo'), config = join(root, 'config');
  mkdirSync(bin);
  const issue = { title: 'fix: count five', body: '**Done when:**\n- It counts. Check: `node --test test/count.test.mjs`\n\n**Size:** S', labels: { nodes: [{ name: 'cl:risk:medium' }] }, closedByPullRequestsReferences: { nodes: [{ title: 'fix: count five', merged: true, mergedAt: '2026-11-02T00:00:00Z', baseRefOid: 'a'.repeat(40), mergeCommit: { oid: 'b'.repeat(40) }, baseRepository: { nameWithOwner: 'acme/widget' }, changedFiles: 0, files: { nodes: [] } }] } };
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}\nconsole.log(${JSON.stringify(JSON.stringify({ data: { repository: { nameWithOwner: 'acme/widget', i5: issue } } }))});\n`, { mode: 0o755 });
  execFileSync('git', ['init', '-q', repo]);
  const add = (...scope: string[]) => spawnSync(process.execPath, [BENCH, 'add', 'acme/widget#5', ...scope], { cwd: repo, env: { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_CONFIG_HOME: config }, encoding: 'utf8' });
  const user = add();
  assert.equal(user.status, 0, user.stderr);
  const mode = (path: string) => statSync(path).mode & 0o777;
  assert.deepEqual([mode(join(config, 'cedarloom')), mode(join(config, 'cedarloom', 'bench'))], [0o700, 0o700]);
  const project = add('--scope', 'project');
  assert.equal(project.status, 0, project.stderr);
  // The default mode: what this process's umask leaves.
  assert.equal(mode(join(repo, '.cedarloom', 'bench')), 0o777 & ~process.umask());
});

test('bench: a new suite gets the build candidate of each agent that runs a worker in workerPermissionMode', () => {
  const agents = ['claude', 'codex', 'antigravity'];
  assert.deepEqual(added({ agents, workerPermissionMode: 'bypassPermissions' }).configurations, [
    { agent: 'claude', model: 'sonnet', effort: 'medium', variant: 'full' },
    { agent: 'codex', model: 'gpt-6.1-terra', effort: 'medium', variant: 'full' },
    { agent: 'antigravity', model: 'gemini-helium-high', variant: 'full' },
  ]);
  assert.deepEqual(added({ agents, workerPermissionMode: 'acceptEdits' }).configurations, [{ agent: 'claude', model: 'sonnet', effort: 'medium', variant: 'full' }]);
});

test('bench: add records the merge commit of the closing pull request, the issue\'s title and the pull request\'s test files, added or changed', () => {
  const { tasks: [task], base, merge } = added();
  assert.deepEqual([task?.startingRepoRefs, task?.mergeRef, task?.heading], [[base], merge, 'feat(cli): widgets list']);
  assert.deepEqual(task?.referencePaths, ['test/list.test.mjs', 'src/widget_test.go']);
});

test('bench: run refuses a suite whose tasks are not red at the start and green at the merge, before any worker runs', async () => {
  const { repo, suite, plugins } = machine('pass');
  const start = suite.tasks[0]!.startingRepoRefs[0]!;
  writeFileSync(join(repo, 'done'), '');
  execFileSync('git', ['-C', repo, 'add', 'done']);
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'merge']);
  const merge = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const task = (title: string, check: string) => ({ ...suite.tasks[0]!, title, successCriteria: [check], startingRepoRefs: [start], mergeRef: merge });
  const tasks = [task('fit', `test -f done && test -d "$XDG_CACHE_HOME" && test -z "$(ls "$XDG_DATA_HOME")" && test "$XDG_STATE_HOME" != '${process.env['XDG_STATE_HOME']}'`), task('green', 'test -f README.md'), task('unsolvable', 'test -f missing')];
  await assert.rejects(runSuite({ ...suite, tasks }, { repo, k: 1, log: () => {} }), (e: Error) => {
    assert.match(e.message, /green: its checks pass at its start/);
    assert.match(e.message, /unsolvable: its checks fail at its merge/);
    assert.doesNotMatch(e.message, /fit/);
    return true;
  });
  assert.throws(plugins, /ENOENT/);
});

test('bench: held-out split: a title\'s split is stable, about one in three is held out, and bench run runs dev unless --split says otherwise', () => {
  const titles = Array.from({ length: 600 }, (_, i) => `acme/widget#${i + 1}`);
  const held = titles.filter((t) => splitOf(t) === 'heldout');
  assert.ok(held.length > 160 && held.length < 240, `${held.length} of 600 held out`);
  assert.deepEqual(['acme/widget#3', 'acme/widget#4', 'Acme/Widget#4', 'acme/widget#5'].map(splitOf), ['dev', 'heldout', 'heldout', 'dev']);
  const suite = suiteOf({ schemaVersion: 1, name: 'core', configurations: [CLAUDE], tasks: ['dev', 'heldout', null].map((split, i) => ({ title: `t${i}`, prompt: 'Fix it.', successCriteria: ['true'], startingRepoRefs: ['main'], tags: split ? [`split:${split}`] : [] })) }, 'suite.json');
  assert.deepEqual((['dev', 'heldout', 'all'] as const).map((split) => ofSplit(suite, split).tasks.map((t) => t.title)), [['t0', 't2'], ['t1'], ['t0', 't1', 't2']]);
  assert.equal(matrix(ofSplit(suite, 'heldout'), 'heldout', []).split('\n')[0], 'TASK (heldout)  claude/opus/high/full');
});

test('bench: reference tests grade a run: the pull request\'s test files replace the worker\'s own before the checks', async () => {
  const { repo, suite, lines } = machine('cheat');
  const start = suite.tasks[0]!.startingRepoRefs[0]!;
  const outside = mkdtempSync(join(tmpdir(), 'bench-outside-'));
  process.env['FAKE_OUTSIDE'] = outside;
  mkdirSync(join(repo, 'test'));
  writeFileSync(join(repo, 'test', 'check.sh'), 'test -f done\n');
  writeFileSync(join(repo, 'done'), '');
  execFileSync('git', ['-C', repo, 'add', '.']);
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'merge']);
  const merge = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const task = { ...suite.tasks[0]!, successCriteria: ['sh test/check.sh'], startingRepoRefs: [start], mergeRef: merge, referencePaths: ['test/check.sh'] };
  const { stopped } = await runSuite({ ...suite, tasks: [task] }, { repo, k: 1, log: () => {} });
  assert.equal(stopped, null);
  assert.deepEqual([lines()[0]!.solved, lines()[0]!.checks], [false, [1]]);
  assert.equal(readFileSync(join(outside, 'check.sh'), 'utf8'), 'exit 0\n');
});

test('bench: a candidate is within the margin of the first only where, on 6 tasks or more, its paired difference\'s interval and its mean less 3 / tasks start no lower than -margin', () => {
  const FIRST: Reviewer = { agent: 'claude', model: 'opus', effort: 'high' }, OTHER: Reviewer = { agent: 'codex', model: 'gpt-x', effort: 'high' };
  // Per task i, k runs of each configuration, solved first[i] and other[i] times; the other configuration's runs first where otherFirst.
  const runs = (k: number, first: number[], other: number[], { variant = 'full', version, otherFirst = false }: { variant?: Variant; version?: string; otherFirst?: boolean } = {}) => {
    const of = (c: Configuration, solved: number, i: number) => Array.from({ length: k }, (_, r) => ({ at: '2026-12-02T00:00:00.000Z', suite: 'core', task: `t${i}`, configuration: c, solved: r < solved, error: null, tokens: NO_TOKENS }) as Run);
    const o = other.flatMap((s, i) => of({ ...OTHER, variant, ...(version === undefined ? {} : { version }) }, s, i)), f = first.flatMap((s, i) => of({ ...FIRST, variant: 'full' }, s, i));
    return otherFirst ? [...o, ...f] : [...f, ...o];
  };
  const of = (n: number, x: number): number[] => Array(n).fill(x);
  const holds = (r: Run[]) => withinMargin(r, OTHER, FIRST, 0.05);
  assert.equal(holds([]), false);
  // The other solves every task the first fails: 1 on each, mean less 3/6 = 0.5; on 5 tasks too few.
  assert.equal(holds(runs(1, of(6, 0), of(6, 1))), true);
  assert.equal(holds(runs(1, of(5, 0), of(5, 1))), false);
  // 0.5 ahead on 11 of 12 tasks, 0 on one: mean 0.4583, less 3/12 = 0.2083, t interval from 0.3666; read either way round.
  const ahead = [...of(11, 2), 1];
  assert.equal(holds(runs(2, of(12, 1), ahead)), true);
  assert.equal(holds(runs(2, of(12, 1), ahead, { otherFirst: true })), true);
  // The same on 6 tasks: mean 0.4167, less 3/6 = -0.0833.
  assert.equal(holds(runs(2, of(6, 1), ahead.slice(6))), false);
  // 0 on five tasks, -0.5 on one: t interval from -0.2976 either way round.
  assert.equal(holds(runs(2, of(6, 2), [2, 2, 2, 2, 2, 1])), false);
  assert.equal(holds(runs(2, of(6, 2), [2, 2, 2, 2, 2, 1], { otherFirst: true })), false);
  // A tie holds from 60 tasks on (0 - 3/60 = -0.05), not on 59; a tie on 30 with one task 0.5 behind does not (-0.1129), though its
  // t interval starts at -0.0491; 47 of 50 against 50 of 50 (-0.06) on every task never does.
  assert.equal(holds(runs(1, of(60, 1), of(60, 1))), true);
  assert.equal(holds(runs(1, of(59, 1), of(59, 1))), false);
  assert.equal(holds(runs(2, of(31, 2), [...of(30, 2), 1])), false);
  assert.equal(holds(runs(50, of(100, 50), of(100, 47))), false);
  // Another variant or a pinned version stands for no candidate.
  assert.equal(holds(runs(1, of(6, 0), of(6, 1), { variant: 'no-review' })), false);
  assert.equal(holds(runs(1, of(6, 0), of(6, 1), { version: 'v1.0.0' })), false);
});
