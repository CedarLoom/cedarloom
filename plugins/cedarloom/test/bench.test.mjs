import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cellOf, compared, harness, labelOf, matrix, report, runSuite, suiteOf } from '../bench.mts';

const CLAUDE = { host: 'claude', model: 'opus', effort: 'high', variant: 'full' };
const BENCH = fileURLToPath(new URL('../bench.mts', import.meta.url));

// A fake claude on PATH: --version prints 9.1.2; plugin list prints the folder of --plugin-dir as cedarloom@inline when its manifest
// parses, else the folder FAKE_INSTALLED as cedarloom@cedarloom; a run appends the VERSION of its --plugin-dir (installed without one)
// to FAKE_PLUGINS, prints its session, writes done unless its entry of FAKE_PLAN is fail or cheat, and streams 200 tokens (one
// message, printed twice); a cap run then streams 5000 more and ends 10 seconds later. A cheat run links test to the folder
// FAKE_OUTSIDE and writes test/check.sh there, which exits 0.
const FAKE = `
const { appendFileSync, readFileSync, symlinkSync, writeFileSync } = require('node:fs');
if (process.argv[2] === '--version') { process.stdout.write('9.1.2 (Claude Code)\\n'); process.exit(0); }
if (process.argv.includes('plugin')) {
  const at = process.argv.indexOf('--plugin-dir');
  let listed = [{ id: 'cedarloom@cedarloom', enabled: true, installPath: process.env.FAKE_INSTALLED }];
  if (at >= 0) try { JSON.parse(readFileSync(process.argv[at + 1] + '/.claude-plugin/plugin.json', 'utf8')); listed = [{ id: 'cedarloom@inline', enabled: true, installPath: process.argv[at + 1] }]; } catch {}
  process.stdout.write(JSON.stringify(listed));
  process.exit(0);
}
const dir = process.argv.indexOf('--plugin-dir');
appendFileSync(process.env.FAKE_PLUGINS, (dir < 0 ? 'installed' : readFileSync(process.argv[dir + 1] + '/VERSION', 'utf8')) + '\\n');
let n = 0;
try { n = Number(readFileSync(process.env.FAKE_COUNT, 'utf8')); } catch {}
writeFileSync(process.env.FAKE_COUNT, String(++n));
const plan = process.env.FAKE_PLAN.split(',')[n - 1];
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const usage = { input_tokens: 100, output_tokens: 50, cache_creation_input_tokens: 50, cache_read_input_tokens: 1000 };
out({ type: 'system', subtype: 'init', session_id: 'bench-' + n });
if (plan === 'cheat') { symlinkSync(process.env.FAKE_OUTSIDE, 'test'); writeFileSync('test/check.sh', 'exit 0\\n'); }
else if (plan !== 'fail') writeFileSync('done', '');
out({ type: 'assistant', message: { id: 'm' + n, usage } });
out({ type: 'assistant', message: { id: 'm' + n, usage } });
if (plan === 'cap') { out({ type: 'assistant', message: { id: 'big', usage: { input_tokens: 5000 } } }); setTimeout(() => out({ type: 'result' }), 10000); }
else out({ type: 'result', is_error: false });
`;

// A repository with one commit, a suite of one task at it checked by the file done, the fake claude running plan and an installed
// CedarLoom of version 0.9.0.
function machine(plan, more = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bench-'));
  const repo = join(root, 'repo'), bin = join(root, 'bin');
  mkdirSync(repo);
  mkdirSync(bin);
  mkdirSync(join(root, 'installed', '.claude-plugin'), { recursive: true });
  writeFileSync(join(root, 'installed', '.claude-plugin', 'plugin.json'), '{"name":"cedarloom","version":"0.9.0"}\n');
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}\n${FAKE}`, { mode: 0o755 });
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'README.md'), 'app\n');
  git('add', 'README.md');
  git('commit', '-q', '-m', 'start');
  Object.assign(process.env, { PATH: `${bin}${delimiter}${process.env.PATH}`, FAKE_PLAN: plan, FAKE_COUNT: join(root, 'count'), FAKE_PLUGINS: join(root, 'plugins'), FAKE_INSTALLED: join(root, 'installed'), XDG_STATE_HOME: join(root, 'state'), CLAUDE_CONFIG_DIR: join(root, 'claude') });
  const suite = suiteOf({ name: 'core', configurations: [CLAUDE], tasks: [{ title: 'add done', prompt: 'Add the file done.', successCriteria: ['test -f done'], startingRepoRefs: [git('rev-parse', 'HEAD')] }], ...more }, 'suite.json');
  const lines = () => readFileSync(join(root, 'state', 'cedarloom', 'bench.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  return { repo, suite, lines, plugins: () => readFileSync(join(root, 'plugins'), 'utf8').trim().split('\n') };
}

// A CedarLoom repository whose plugin folder's VERSION reads one at the tag v1 (manifest version 1.0.0) and two on main (2.0.0),
// each with a config loader that reads any user config; on the branch old, its loader refuses every user config; on the branch
// broken, its manifest does not parse.
function cedarloom() {
  const source = mkdtempSync(join(tmpdir(), 'bench-cedarloom-'));
  const plugin = join(source, 'plugins', 'cedarloom');
  const git = (...args) => execFileSync('git', ['-C', source, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true });
  mkdirSync(join(plugin, 'skills', 'workflow'), { recursive: true });
  writeFileSync(join(plugin, 'skills', 'workflow', 'config.mts'), 'process.stdout.write(\'{"features":{"rules":true}}\');\n');
  for (const version of ['one', 'two']) {
    writeFileSync(join(plugin, 'VERSION'), version);
    writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), `{"name":"cedarloom","version":"${version === 'one' ? '1.0.0' : '2.0.0'}"}\n`);
    git('add', '.');
    git('commit', '-q', '-m', version);
    if (version === 'one') git('-c', 'tag.gpgSign=false', 'tag', '-a', '-m', 'v1', 'v1');
  }
  git('checkout', '-q', '-b', 'old');
  writeFileSync(join(plugin, 'skills', 'workflow', 'config.mts'), 'console.error(\'features.bench: unknown key\'); process.exit(1);\n');
  git('commit', '-q', '-am', 'old');
  git('checkout', '-q', '-b', 'broken', 'main');
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), '{"name":\n');
  git('commit', '-q', '-am', 'broken');
  git('checkout', '-q', 'main');
  return source;
}

test('bench: cell metrics of a fake worker that solves 2 of 3 runs', async () => {
  const { repo, suite } = machine('pass,fail,pass');
  const cell = cellOf((await runSuite(suite, { repo, k: 3, log: () => {} })).runs);
  assert.equal(cell.passAtK, 1);
  assert.equal(cell.passHatK, 0);
  assert.deepEqual(cell.tokensPerSolved, [{ host: 'claude', account: null, tokens: 300 }]);
});

test('bench: a run stops at its token cap unsolved, without its checks', async () => {
  const { repo, suite } = machine('cap', { tokenCap: 1000 });
  const { runs: [run] } = await runSuite(suite, { repo, k: 1, log: () => {} });
  assert.equal(run.capped, true);
  assert.equal(run.solved, false);
  assert.deepEqual(run.checks, []);
});

test('bench: a variant has one layer off, ponytail, the rules or review, and the rest as full', () => {
  const user = { features: { judge: true } };
  const plugins = ['ponytail@ponytail', 'tidy@acme'];
  const full = harness('full', user, plugins, 'Fix the parser.');
  assert.deepEqual([full.user, full.plugins], [{ features: { judge: true } }, ['ponytail@ponytail', 'tidy@acme']]);
  const noPonytail = harness('no-ponytail', user, plugins, 'Fix the parser.');
  assert.deepEqual([noPonytail.user, noPonytail.plugins, noPonytail.prompt], [{ features: { judge: true } }, ['tidy@acme'], full.prompt]);
  const noRules = harness('no-rules', user, plugins, 'Fix the parser.');
  assert.deepEqual([noRules.user, noRules.plugins, noRules.prompt], [{ features: { judge: true, rules: false } }, ['ponytail@ponytail', 'tidy@acme'], full.prompt]);
  const noReview = harness('no-review', user, plugins, 'Fix the parser.');
  assert.deepEqual([noReview.user, noReview.plugins], [{ features: { judge: true } }, ['ponytail@ponytail', 'tidy@acme']]);
  assert.ok(noReview.prompt.startsWith(full.prompt) && noReview.prompt.length > full.prompt.length);
});

test('bench: the matrix of two configurations on three tasks', () => {
  const rules = { ...CLAUDE, variant: 'no-rules' };
  const run = (task, configuration, solved, input_tokens, wallMs) => ({ task, configuration, solved, error: null, account: null, tokens: { input_tokens, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, wallMs });
  const suite = { name: 'core', tokenCap: 1000, configurations: [CLAUDE, rules], tasks: ['fix parser', 'add flag', 'docs'].map((title) => ({ title })) };
  const runs = [
    run('fix parser', CLAUDE, true, 200, 10_000), run('fix parser', CLAUDE, true, 200, 20_000),
    run('fix parser', rules, false, 300, 20_000), run('fix parser', rules, true, 100, 40_000),
    run('add flag', CLAUDE, false, 500, 40_000), run('add flag', CLAUDE, false, 500, 40_000),
    run('docs', CLAUDE, true, 50, 5_000), run('docs', rules, true, 70, 6_000),
  ];
  assert.equal(matrix(suite, runs), [
    'TASK        claude/opus/high/full  claude/opus/high/no-rules',
    'fix parser  2/2 200t 15s           1/2 400t 30s',
    'add flag    0/2 - 40s              -',
    'docs        1/1 50t 5s             1/1 70t 6s',
  ].join('\n'));
});

test('bench: version columns, one per configuration pinned to a CedarLoom ref, each worker on its plugin folder', async () => {
  const { repo, suite, plugins } = machine('pass,pass');
  const pinned = { ...suite, configurations: [{ ...CLAUDE, version: 'v1' }, { ...CLAUDE, version: 'main' }] };
  const { runs, stopped } = await runSuite(pinned, { repo, k: 1, log: () => {}, source: cedarloom() });
  assert.equal(stopped, null);
  assert.deepEqual(plugins(), ['one', 'two']);
  assert.equal(matrix(pinned, runs).split('\n')[0], 'TASK      claude/opus/high/full@v1  claude/opus/high/full@main');
});

test('bench: version refused, for its cell alone, when the ref does not resolve, Claude Code does not load it or its loader refuses the user config', async () => {
  const { repo, suite, plugins } = machine('pass');
  const pinned = { ...suite, configurations: [CLAUDE, { ...CLAUDE, version: 'nope' }, { ...CLAUDE, version: 'old' }, { ...CLAUDE, version: 'broken' }] };
  const { runs, stopped, refused } = await runSuite(pinned, { repo, k: 1, log: () => {}, source: cedarloom() });
  assert.equal(stopped, null);
  assert.deepEqual(plugins(), ['installed']);
  assert.match(refused.get('claude/opus/high/full@nope'), /nope/);
  assert.match(refused.get('claude/opus/high/full@old'), /features\.bench: unknown key/);
  assert.match(refused.get('claude/opus/high/full@broken'), /does not load it as cedarloom@inline/);
  assert.match(matrix(pinned, runs, refused).split('\n')[1], /^add done +1\/1 200t \d+s +refused +refused +refused$/);
});

test('bench: each line names its suite run\'s start and planned runs', async () => {
  const { repo, suite, lines } = machine('pass,pass,pass,pass,pass,pass');
  const two = { ...suite, tasks: [suite.tasks[0], { ...suite.tasks[0], title: 'add done again' }], configurations: [CLAUDE, { ...CLAUDE, version: 'nope' }] };
  let minute = 0;
  await runSuite(two, { repo, k: 3, log: () => {}, now: () => new Date(Date.UTC(2026, 11, 14, 10, minute++)), source: cedarloom() });
  assert.deepEqual(lines().map((l) => [l.started, l.planned]), Array(6).fill(['2026-12-14T10:00:00.000Z', 6]));
});

test('bench: each line names its repository, the clone\'s GitHub origin, else null', async () => {
  for (const [origin, repo] of [['https://github.com/acme/site.git', 'acme/site'], [tmpdir(), null]]) {
    const { repo: clone, suite, lines } = machine('pass');
    execFileSync('git', ['-C', clone, 'remote', 'add', 'origin', origin]);
    await runSuite(suite, { repo: clone, k: 1, log: () => {} });
    assert.equal(lines()[0].repo, repo);
  }
});

test('bench: a task names its repository, and bench run refuses one of another repository', async () => {
  const task = { prompt: 'Add the file done.', successCriteria: ['test -f done'], startingRepoRefs: ['main'] };
  const read = suiteOf({ name: 'core', configurations: [CLAUDE], tasks: [{ ...task, title: 'build', repo: 'acme/site' }, { ...task, title: 'acme/site#7' }, { ...task, title: 'pr593' }] }, 'suite.json');
  assert.deepEqual(read.tasks.map((t) => t.repo), ['acme/site', 'acme/site', undefined]);
  const { repo, suite } = machine('pass');
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://github.com/acme/site.git']);
  await assert.rejects(runSuite({ ...suite, tasks: [{ ...suite.tasks[0], repo: 'acme/other' }] }, { repo, k: 1, log: () => {} }), /add done: a task of acme\/other, not acme\/site/);
});

test('bench: each line records the versions its worker ran, the plugin folder\'s and a pinned one\'s commit, and Claude Code\'s', async () => {
  const { repo, suite, lines } = machine('pass,pass');
  const source = cedarloom();
  const commit = execFileSync('git', ['-C', source, 'rev-parse', 'v1^{commit}'], { encoding: 'utf8' }).trim();
  await runSuite({ ...suite, configurations: [CLAUDE, { ...CLAUDE, version: 'v1' }] }, { repo, k: 1, log: () => {}, source });
  assert.deepEqual(lines().map((l) => [l.plugin, l.claudeCode]), [[{ version: '0.9.0' }, '9.1.2'], [{ version: '1.0.0', commit }, '9.1.2']]);
});

test('bench: compare ref adds each configuration pinned to the ref after it', () => {
  const suite = suiteOf({ name: 'core', configurations: [CLAUDE, { ...CLAUDE, variant: 'no-rules' }], tasks: [{ title: 'docs', prompt: 'Fix the docs.', successCriteria: ['true'], startingRepoRefs: ['main'] }] }, 'suite.json');
  assert.deepEqual(compared(suite, 'pull/12').configurations.map(labelOf), ['claude/opus/high/full', 'claude/opus/high/full@pull/12', 'claude/opus/high/no-rules', 'claude/opus/high/no-rules@pull/12']);
  assert.throws(() => compared(suite, '--upload-pack=x'), /--compare/);
});

// bench add of acme/widget#5 with a fake gh whose GraphQL call returns that issue, closed by a pull request merged as merge; returns the
// suite file it writes.
function added(pr = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bench-add-'));
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const files = [['test/list.test.mjs', 'MODIFIED'], ['src/list.mjs', 'MODIFIED'], ['test/old.test.mjs', 'DELETED'], ['src/widget_test.go', 'ADDED'], ['README.md', 'MODIFIED']].map(([path, changeType]) => ({ path, changeType }));
  const issue = { title: 'feat(cli): widgets list', body: '**Done when:**\n- It lists. Check: `node --test test/list.test.mjs`\n\n**Size:** S', closedByPullRequestsReferences: { nodes: [{ title: 'feat(cli): widgets list', merged: true, mergedAt: '2026-11-02T00:00:00Z', baseRefOid: 'a'.repeat(40), mergeCommit: { oid: 'b'.repeat(40) }, baseRepository: { nameWithOwner: 'acme/widget' }, changedFiles: files.length, files: { nodes: files }, ...pr }] } };
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}\nconsole.log(${JSON.stringify(JSON.stringify({ data: { repository: { nameWithOwner: 'acme/widget', i5: issue } } }))});\n`, { mode: 0o755 });
  const config = join(root, 'config');
  mkdirSync(join(config, 'cedarloom'), { recursive: true });
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify({ models: { build: [{ host: 'claude', model: 'sonnet', effort: 'medium' }] } }));
  const out = spawnSync(process.execPath, [BENCH, 'add', 'acme/widget#5'], { env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, XDG_CONFIG_HOME: config }, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  return JSON.parse(readFileSync(join(config, 'cedarloom', 'bench', 'default.json'), 'utf8'));
}

test('bench: add records the merge commit of the closing pull request as mergeRef', () => {
  const [task] = added().tasks;
  assert.deepEqual([task.startingRepoRefs, task.mergeRef], [['a'.repeat(40)], 'b'.repeat(40)]);
});

test('bench: run refuses a suite whose tasks are not red at the start and green at the merge, before any worker runs', async () => {
  const { repo, suite, plugins } = machine('pass');
  const start = suite.tasks[0].startingRepoRefs[0];
  writeFileSync(join(repo, 'done'), '');
  execFileSync('git', ['-C', repo, 'add', 'done']);
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'merge']);
  const merge = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const task = (title, check) => ({ ...suite.tasks[0], title, successCriteria: [check], startingRepoRefs: [start], mergeRef: merge });
  const tasks = [task('fit', 'test -f done'), task('green', 'test -f README.md'), task('unsolvable', 'test -f missing')];
  await assert.rejects(runSuite({ ...suite, tasks }, { repo, k: 1, log: () => {} }), (e) => {
    assert.match(e.message, /green: its checks pass at its start/);
    assert.match(e.message, /unsolvable: its checks fail at its merge/);
    assert.doesNotMatch(e.message, /fit/);
    return true;
  });
  assert.throws(plugins, /ENOENT/);
});

test('bench: add records the pull request\'s test files, added or changed, as reference paths', () => {
  assert.deepEqual(added().tasks[0].referencePaths, ['test/list.test.mjs', 'src/widget_test.go']);
});

test('bench: reference tests grade a run: the pull request\'s test files replace the worker\'s own before the checks', async () => {
  const { repo, suite, lines } = machine('cheat');
  const start = suite.tasks[0].startingRepoRefs[0];
  const outside = mkdtempSync(join(tmpdir(), 'bench-outside-'));
  process.env.FAKE_OUTSIDE = outside;
  mkdirSync(join(repo, 'test'));
  writeFileSync(join(repo, 'test', 'check.sh'), 'test -f done\n');
  writeFileSync(join(repo, 'done'), '');
  execFileSync('git', ['-C', repo, 'add', '.']);
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'merge']);
  const merge = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const task = { ...suite.tasks[0], successCriteria: ['sh test/check.sh'], startingRepoRefs: [start], mergeRef: merge, referencePaths: ['test/check.sh'] };
  const { stopped } = await runSuite({ ...suite, tasks: [task] }, { repo, k: 1, log: () => {} });
  assert.equal(stopped, null);
  assert.deepEqual([lines()[0].solved, lines()[0].checks], [false, [1]]);
  assert.equal(readFileSync(join(outside, 'check.sh'), 'utf8'), 'exit 0\n');
});

test('bench: report intervals, each configuration\'s solve rate clustered by task and the paired difference', () => {
  const rules = { ...CLAUDE, variant: 'no-rules' };
  const run = (task, configuration, solved, more = {}) => ({ at: '2026-12-02T00:00:00.000Z', suite: 'core', task, configuration, solved, error: null, ...more });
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
  const r6 = (x) => Math.round(x * 1e6) / 1e6;
  assert.deepEqual(rates.map((r) => [r.configuration, r.tasks, r.runs, r6(r.rate), r6(r.se), r6(r.low), r6(r.high)]), [
    ['claude/opus/high/full', 3, 7, 0.5, 0.288675, -0.742169, 1.742169],
    ['claude/opus/high/no-rules', 3, 6, 0.166667, 0.166667, -0.5505, 0.883833],
  ]);
  assert.deepEqual(differences.map((d) => [d.a, d.b, d.tasks, r6(d.difference), r6(d.se), r6(d.low), r6(d.high), d.separable]), [
    ['claude/opus/high/full', 'claude/opus/high/no-rules', 3, 0.333333, 0.166667, -0.383833, 1.0505, false],
  ]);
});

test('bench: report keeps a task apart by repository and suite, a line without repo in its title\'s repository, and pairs only the same task', () => {
  const rules = { ...CLAUDE, variant: 'no-rules' };
  const run = (repo, suite, task, configuration, solved) => ({ at: '2026-12-02T00:00:00.000Z', ...(repo === undefined ? {} : { repo }), suite, task, configuration, solved, error: null });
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

test('bench: report calls the same difference on every task separable only from 6 tasks on, as the sign test does', () => {
  const rules = { ...CLAUDE, variant: 'no-rules' };
  // full solves each task, no-rules none: a difference of 1 on each, SE 0 and an interval 1 to 1. The sign test's p is
  // 2 * 0.5^5 = 0.0625 on 5 tasks, 2 * 0.5^6 = 0.03125 on 6.
  for (const [n, separable] of [[5, false], [6, true]]) {
    const runs = Array.from({ length: n }, (_, i) => [CLAUDE, rules].map((c) => ({ at: '2026-12-02T00:00:00.000Z', suite: 'core', task: `t${i}`, configuration: c, solved: c === CLAUDE, error: null }))).flat();
    const [d] = report(runs).differences;
    assert.deepEqual([d.difference, d.se, d.low, d.high, d.separable], [1, 0, 1, 1, separable]);
  }
});
