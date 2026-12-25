import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import type { Judge } from '@cedarloom/watcher/judges';
import { findingsLeft } from '../src/grade.mts';
import { matrix } from '../src/report.mts';
import { runSuite } from '../src/run.mts';
import { compared, splitOf } from '../src/suite.mts';
import { ofSplit, suiteOf, type Suite } from '@cedarloom/watcher/bench-suite';
import { changes, currentModel, labelOf, report, withinMargin, type Configuration, type Reviewer, type Run, type Variant } from '@cedarloom/watcher/bench-lines';
import { CLAUDE, NO_TOKENS, BENCH, machine, cedarloom, judging, withMerge } from './bench-env.mts';

test('bench: each line names its suite run\'s start and planned runs', async () => {
  const { repo, suite, lines } = machine('pass,pass,pass,pass,pass,pass');
  const two = { ...suite, tasks: [suite.tasks[0]!, { ...suite.tasks[0]!, title: 'add done again' }], configurations: [CLAUDE, { ...CLAUDE, version: 'nope' }] };
  let minute = 0;
  await runSuite(two, { repo, k: 3, log: () => {}, now: () => new Date(Date.UTC(2026, 11, 14, 10, minute++)), source: cedarloom() });
  assert.deepEqual(lines().map((l) => [l.started, l.planned]), Array.from({ length: 6 }, () => ['2026-12-14T10:00:00.000Z', 6]));
  assert.deepEqual(lines().map((l) => [l.k, l.cells]), Array.from({ length: 6 }, () => [3, [{ task: 'add done', configuration: CLAUDE }, { task: 'add done again', configuration: CLAUDE }]]));
});

test('bench: each line names its task\'s title beside the task, the issue\'s', async () => {
  const { repo, suite, lines } = machine('pass');
  await runSuite({ ...suite, tasks: [{ ...suite.tasks[0]!, heading: 'feat: add the file done' }] }, { repo, k: 1, log: () => {} });
  assert.deepEqual([lines()[0]!.task, lines()[0]!.heading], ['add done', 'feat: add the file done']);
});

test('bench: each line names its repository, the clone\'s GitHub origin, else null', async () => {
  for (const [origin, repo] of [['https://github.com/acme/site.git', 'acme/site'], [tmpdir(), null]] as const) {
    const { repo: clone, suite, lines } = machine('pass');
    execFileSync('git', ['-C', clone, 'remote', 'add', 'origin', origin]);
    await runSuite(suite, { repo: clone, k: 1, log: () => {} });
    assert.equal(lines()[0]!.repo, repo);
  }
});

test('bench: a task names its repository, and bench run refuses one of another repository', async () => {
  const task = { prompt: 'Add the file done.', successCriteria: ['test -f done'], startingRepoRefs: ['main'] };
  const read = suiteOf({ name: 'core', configurations: [CLAUDE], tasks: [{ ...task, title: 'build', repo: 'acme/site' }, { ...task, title: 'acme/site#7' }, { ...task, title: 'pr593' }] }, 'suite.json');
  assert.deepEqual(read.tasks.map((t) => t.repo), ['acme/site', 'acme/site', undefined]);
  const { repo, suite } = machine('pass');
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://github.com/acme/site.git']);
  await assert.rejects(runSuite({ ...suite, tasks: [{ ...suite.tasks[0]!, repo: 'acme/other' }] }, { repo, k: 1, log: () => {} }), /add done: a task of acme\/other, not acme\/site/);
});

test('bench: a version Claude Code loads with an error is refused', async () => {
  const { repo, suite } = machine('pass');
  process.env['FAKE_UNMET'] = 'Dependency "cedarloom-skills@cedarloom-skills" is disabled';
  try {
    const { runs, refused } = await runSuite({ ...suite, configurations: [{ ...CLAUDE, version: 'v1' }] }, { repo, k: 1, log: () => {}, source: cedarloom() });
    assert.match(refused.get('claude/opus/high/full@v1')!, /"cedarloom-skills@cedarloom-skills" is disabled/);
    assert.deepEqual(runs, []);
  } finally { delete process.env['FAKE_UNMET']; }
});

test('bench: each line records the versions its worker ran, the plugin folder\'s and a pinned one\'s commit, and its agent\'s', async () => {
  const { repo, suite, lines } = machine('pass,pass');
  const source = cedarloom();
  const commit = execFileSync('git', ['-C', source, 'rev-parse', 'v1^{commit}'], { encoding: 'utf8' }).trim();
  await runSuite({ ...suite, configurations: [CLAUDE, { ...CLAUDE, version: 'v1' }] }, { repo, k: 1, log: () => {}, source });
  assert.deepEqual(lines().map((l) => [l.plugin, l.agentVersion]), [[{ version: '0.9.0' }, '9.1.2'], [{ version: '1.0.0', commit }, '9.1.2']]);
  // The pinned folder is active in the second run's inventory alone.
  const pinned = lines().map((l) => (JSON.parse(readFileSync(join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'inventories', `${l.inventory}.json`), 'utf8')) as { plugins: { name: string; scope: string }[] }).plugins.filter((p) => p.scope === 'session').map((p) => p.name));
  assert.deepEqual(pinned, [[], ['cedarloom']]);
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
  const suite = suiteOf({ name: 'core', configurations: [CLAUDE, { ...CLAUDE, variant: 'no-rules' }], tasks: [{ title: 'docs', prompt: 'Fix the docs.', successCriteria: ['true'], startingRepoRefs: ['main'] }] }, 'suite.json');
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

test('bench: add records the merge commit of the closing pull request as mergeRef', () => {
  const { tasks: [task], base, merge } = added();
  assert.deepEqual([task?.startingRepoRefs, task?.mergeRef], [[base], merge]);
});

test('bench: add records the issue\'s title as the task\'s heading', () => {
  assert.equal(added().tasks[0]!.heading, 'feat(cli): widgets list');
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
  assert.deepEqual(added().tasks[0]!.tags, ['kind:feat', 'size:S', 'language:javascript', 'risk:medium', 'split:dev']);
  const suite = suiteOf({ name: 'core', configurations: [CLAUDE], tasks: ['dev', 'heldout', null].map((split, i) => ({ title: `t${i}`, prompt: 'Fix it.', successCriteria: ['true'], startingRepoRefs: ['main'], tags: split ? [`split:${split}`] : [] })) }, 'suite.json');
  assert.deepEqual((['dev', 'heldout', 'all'] as const).map((split) => ofSplit(suite, split).tasks.map((t) => t.title)), [['t0', 't2'], ['t1'], ['t0', 't1', 't2']]);
  assert.equal(matrix(ofSplit(suite, 'heldout'), 'heldout', []).split('\n')[0], 'TASK (heldout)  claude/opus/high/full');
});

test('bench: add records the pull request\'s test files, added or changed, as reference paths', () => {
  assert.deepEqual(added().tasks[0]!.referencePaths, ['test/list.test.mjs', 'src/widget_test.go']);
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

test('bench: report intervals, each configuration\'s solve rate clustered by task and the paired difference', () => {
  const rules: Configuration = { ...CLAUDE, variant: 'no-rules' };
  const run = (task: string, configuration: Configuration, solved: boolean, more: Partial<Run> = {}) => ({ at: '2026-12-02T00:00:00.000Z', suite: 'core', task, configuration, solved, error: null, tokens: NO_TOKENS, ...more }) as Run;
  const runs = [
    run('t1', CLAUDE, true), run('t1', CLAUDE, true), run('t1', CLAUDE, true), run('t2', CLAUDE, true), run('t2', CLAUDE, false), run('t3', CLAUDE, false), run('t3', CLAUDE, false),
    run('t1', rules, true), run('t1', rules, false), run('t2', rules, false), run('t2', rules, false), run('t3', rules, false), run('t3', rules, false),
    // Left out: a failed run, a run of another suite and one before --since.
    run('t3', CLAUDE, true, { error: 'claude printed no result' }), run('t2', rules, true, { suite: 'other' }), run('t3', rules, true, { at: '2026-11-30T00:00:00.000Z' }),
  ];
  // Three tasks: t of 3 - 1 = 2 degrees of freedom, 4.303.
  // full: shares 3/3 = 1, 1/2 = 0.5, 0/2 = 0. Rate (1 + 0.5 + 0) / 3 = 0.5. Squared deviations 0.25 + 0 + 0.25 = 0.5; sample
  // variance 0.5 / (3 - 1) = 0.25; SE sqrt(0.25 / 3) = 0.288675; interval 0.5 -/+ 4.303 * 0.288675 = 0.5 -/+ 1.242169 = -0.742169
  // to 1.742169.
  // no-rules: shares 1/2 = 0.5, 0, 0. Rate 1/6 = 0.166667. Squared deviations (1/3)^2 + (1/6)^2 + (1/6)^2 = 1/6; variance 1/12;
  // SE sqrt(1/36) = 1/6 = 0.166667; interval 1/6 -/+ 4.303 / 6 = 0.166667 -/+ 0.717167 = -0.5505 to 0.883833.
  // full - no-rules: per task 0.5, 0.5, 0. Mean 1/3 = 0.333333. Squared deviations (1/6)^2 + (1/6)^2 + (1/3)^2 = 1/6; variance 1/12;
  // SE 1/6 = 0.166667; interval 1/3 -/+ 0.717167 = -0.383833 to 1.0505, which holds 0: not separable.
  const { rates, differences } = report(runs, 'core', '2026-12-01T00:00:00.000Z');
  const r6 = (x: number | null) => x === null ? null : Math.round(x * 1e6) / 1e6;
  assert.deepEqual(rates.map((r) => [r.configuration, r.tasks, r.runs, r6(r.rate), r6(r.se), r6(r.low), r6(r.high)]), [
    ['claude/opus/high/full', 3, 7, 0.5, 0.288675, -0.742169, 1.742169],
    ['claude/opus/high/no-rules', 3, 6, 0.166667, 0.166667, -0.5505, 0.883833],
  ]);
  assert.deepEqual(differences.map((d) => [d.a, d.b, d.tasks, r6(d.difference), r6(d.se), r6(d.low), r6(d.high), d.separable]), [
    ['claude/opus/high/full', 'claude/opus/high/no-rules', 3, 0.333333, 0.166667, -0.383833, 1.0505, false],
  ]);
});

test('bench: report --latest takes each suite\'s newest suite run alone, per repository', () => {
  const state = mkdtempSync(join(tmpdir(), 'bench-report-'));
  mkdirSync(join(state, 'cedarloom'));
  // core ran twice in acme/widget, 2 of 2 solved, then 0 of 1, and once in acme/gadget, 1 of 1, before; other once, 1 of 1.
  const line = (suite: string, started: string, solved: boolean, repo = 'acme/widget') => JSON.stringify({ at: started, repo, suite, started, planned: 1, task: 't1', configuration: CLAUDE, plugin: { version: null }, agentVersion: null, run: 1, solved, capped: false, timedOut: false, error: null, checks: [], account: null, tokens: NO_TOKENS, wallMs: 1000 });
  writeFileSync(join(state, 'cedarloom', 'bench.jsonl'), [line('core', '2026-12-01T00:00:00.000Z', true), line('core', '2026-12-01T00:00:00.000Z', true), line('core', '2026-12-02T00:00:00.000Z', false), line('other', '2026-12-01T00:00:00.000Z', true), line('core', '2026-11-30T00:00:00.000Z', true, 'acme/gadget')].join('\n'));
  const solved = (args: string[]) => spawnSync(process.execPath, [BENCH, 'report', ...args], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' }).stdout.split('\n').flatMap((l) => /^ {2}#1 .*: (\d+ of \d+) tries/.exec(l)?.[1] ?? []);
  assert.deepEqual(solved(['core']), ['3 of 4']);
  assert.deepEqual(solved(['core', '--latest']), ['1 of 2']);
  assert.deepEqual(solved(['--latest']), ['2 of 3']);
});

test('bench: findings left: the reviewer\'s findings on the diff that the judge confirms, with their severity, none found, and null without a list or a severity', () => {
  const reviewer: Reviewer = { agent: 'claude', model: 'sonnet' }, judge: Reviewer = { agent: 'codex', model: 'gpt' };
  const calls: [string, boolean][] = [];
  const answers = (review: string, confirm: string): Judge => (c, prompt) => { calls.push([c.agent, prompt.includes('Fix the parser.') && prompt.includes('+bug')]); return { text: c === reviewer ? review : confirm, tokens: null }; };
  const listed = 'Done.\n{"findings": [{"severity": "blocking", "text": "a.js:1: off by one"}, {"severity": "minor", "text": "a.js:2: null read"}, {"severity": "important", "text": "b.js:3: no test"}]}';
  assert.deepEqual(findingsLeft('Fix the parser.', '+bug', reviewer, judge, answers(listed, '{"confirmed": [1, 3, 3, 9]}')), [{ severity: 'blocking', text: 'a.js:1: off by one' }, { severity: 'important', text: 'b.js:3: no test' }]);
  assert.deepEqual(calls, [['claude', true], ['codex', true]]);
  assert.deepEqual(findingsLeft('Fix the parser.', '+bug', reviewer, judge, answers('{"findings": []}', '')), []);
  assert.equal(findingsLeft('Fix the parser.', '+bug', reviewer, judge, answers('no JSON', '')), null);
  assert.equal(findingsLeft('Fix the parser.', '+bug', reviewer, judge, answers('{"findings": ["a.js:1: off by one"]}', '{"confirmed": [1]}')), null);
  assert.equal(findingsLeft('Fix the parser.', '+bug', undefined, judge, answers(listed, '{"confirmed": [1]}')), null);
});

test('bench: report keeps a task apart by repository and suite, a line without repo in its title\'s repository, and pairs only the same task', () => {
  const rules: Configuration = { ...CLAUDE, variant: 'no-rules' };
  const run = (repo: string | undefined, suite: string, task: string, configuration: Configuration, solved: boolean) => ({ at: '2026-12-02T00:00:00.000Z', ...(repo === undefined ? {} : { repo }), suite, task, configuration, solved, error: null, tokens: NO_TOKENS }) as Run;
  const runs = [
    // full: fix of acme/a in core 1/1, of acme/b in core 0/3, of acme/a in nightly 0/1; acme/a#5 1/2, one line without repo.
    run('acme/a', 'core', 'fix', CLAUDE, true), ...Array.from({ length: 3 }, () => run('acme/b', 'core', 'fix', CLAUDE, false)), run('acme/a', 'nightly', 'fix', CLAUDE, false),
    run('acme/a', 'core', 'acme/a#5', CLAUDE, true), run(undefined, 'core', 'acme/a#5', CLAUDE, false),
    // no-rules ran only fix of acme/c, which full did not run.
    run('acme/c', 'core', 'fix', rules, true),
  ];
  // full: shares 1, 0, 0 and 0.5 over 4 tasks, rate 1.5 / 4 = 0.375.
  const { rates, differences } = report(runs);
  assert.deepEqual(rates.map((r) => [r.configuration, r.tasks, r.runs, r.rate]), [['claude/opus/high/full', 4, 7, 0.375], ['claude/opus/high/no-rules', 1, 1, 1]]);
  assert.deepEqual(differences, []);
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

test('bench: report calls the same difference on every task separable only from 6 tasks on, as the sign test does', () => {
  const rules: Configuration = { ...CLAUDE, variant: 'no-rules' };
  // full solves each task, no-rules none: a difference of 1 on each, SE 0 and an interval 1 to 1. The sign test's p is
  // 2 * 0.5^5 = 0.0625 on 5 tasks, 2 * 0.5^6 = 0.03125 on 6.
  for (const [n, separable] of [[5, false], [6, true]] as const) {
    const runs = Array.from({ length: n }, (_, i) => [CLAUDE, rules].map((c) => ({ at: '2026-12-02T00:00:00.000Z', suite: 'core', task: `t${i}`, configuration: c, solved: c === CLAUDE, error: null, tokens: NO_TOKENS }) as Run)).flat();
    const [d] = report(runs).differences;
    assert.ok(d);
    assert.deepEqual([d.difference, d.se, d.low, d.high, d.separable], [1, 0, 1, 1, separable]);
  }
});
