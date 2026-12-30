import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { matrix, stepReport } from '../src/report.mts';
import { harness } from '../src/harness.mts';
import { runSuite } from '../src/run.mts';
import { suiteOf, type Suite } from '@cedarloom/watcher/bench-suite';
import { DIR } from '@cedarloom/watcher/common';
import { labelOf } from '@cedarloom/watcher/bench-lines';
import { CLAUDE, BENCH, machine, cedarloom, fakeCodex, widget, widgetHome } from './bench-env.mts';

test('bench flow configuration: two configurations that differ in their flow each run the task as a flow run in the task\'s clone, apart from the machine\'s watcher, fail at the step that fails, and the matrix labels them by flow', async () => {
  const { repo, suite } = machine('pass,pass,pass,pass,pass,pass,pass,pass');
  // The flow's classify step reads the risk classes of the cedarloom-skills plugin.
  const skills = mkdtempSync(join(tmpdir(), 'bench-skills-'));
  writeFileSync(join(skills, 'package.json'), JSON.stringify({ name: '@cedarloom/skills', version: '0.1.0' }));
  mkdirSync(join(skills, 'skills', 'spec', 'references'), { recursive: true });
  writeFileSync(join(skills, 'skills', 'spec', 'references', 'risk-classes.md'), '# Risk classes\n\n## Classes\n\n- **Critical**: harm.\n');
  process.env['CEDARLOOM_SKILLS_DIR'] = skills;
  // The folder of the machine's watcher, as the module read it before the bench gave a run its own.
  mkdirSync(DIR, { recursive: true });
  const flows = { ...suite, configurations: [{ ...CLAUDE, flow: 'builtin/implement-review' }, { ...CLAUDE, effort: 'medium', flow: 'builtin/implement-review' }] };
  const { runs } = await runSuite(flows, { repo, k: 1, log: () => {} });
  assert.deepEqual(runs.map((r) => r.configuration.flow), ['builtin/implement-review', 'builtin/implement-review']);
  assert.equal(matrix(flows, 'dev', runs).split('\n')[0], 'TASK (dev)  claude/opus/high/full+flow:builtin/implement-review  claude/opus/medium/full+flow:builtin/implement-review');
  // The fake worker writes done but no result file, so the build step fails; the run took the session's tokens.
  const run = runs[0]!;
  assert.deepEqual([run.error, run.solved, run.rounds, run.tokens.output_tokens], ['the flow run ended failed at build: its worker ended done without a result', false, 0, 50]);
  assert.equal(existsSync(join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'watcher', 'runs')), false);
  assert.equal(existsSync(join(DIR, 'run-ends.json')), false);
});

// A fake claude for flow runs: the first session builds (commits done, writes the pull request fields), the second reviews with one
// Important finding and leaves its review command's answer, the third fixes, the fourth rechecks with none; each records its verdict with review.mts and writes a result.
const FLOW_FAKE = String.raw`
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
if (process.argv[2] === '--version') { process.stdout.write('9.1.2 (Claude Code)\n'); process.exit(0); }
if (process.argv.includes('--no-session-persistence')) { process.stdout.write(JSON.stringify({ result: '{"findings": []}', usage: {} })); process.exit(0); }
if (process.argv.includes('plugin')) { process.stdout.write(JSON.stringify([{ id: 'cedarloom@cedarloom', enabled: true, installPath: process.env.FAKE_INSTALLED }])); process.exit(0); }
let n = 0;
try { n = Number(readFileSync(process.env.FAKE_COUNT, 'utf8')); } catch {}
writeFileSync(process.env.FAKE_COUNT, String(++n));
mkdirSync('.cedarloom', { recursive: true });
require('node:fs').appendFileSync(process.env.FAKE_PLUGINS, JSON.parse(readFileSync(process.argv[process.argv.indexOf('--settings') + 1], 'utf8')).autoMemoryDirectory + '\n');
if (n === 1) {
  writeFileSync('done', 'done\n');
  execFileSync('git', ['add', 'done']);
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'add done']);
  writeFileSync('.cedarloom/pull-request.json', JSON.stringify({ title: 'Add done', fields: { summary: 'Adds done.', changes: [{ before: 'No done.', after: 'done.' }], closes: ['none'], done: [{ status: 'met', item: 'done', evidence: 'test -f done' }], risk: 'Low: one file.', merge: ['Alignment: low - as asked.', 'Impact: low - one file.', 'Verification: low - tested.', 'Door: two-way - a revert undoes it.', 'Error detection: low - the check fails.'] } }));
} else if (n !== 3) {
  // The review skill's first command, which reads the step's brief.
  if (n === 2) execFileSync(process.execPath, [process.env.REVIEW_MTS, 'before', 'origin/main', '.cedarloom/brief.md', '--risk', 'high']);
  const found = require('node:path').join(require('node:os').tmpdir(), 'findings-' + process.pid + '.json');
  writeFileSync(found, JSON.stringify(n === 2 ? [{ id: 'fake-1', severity: 'Important', file: 'done', line: 1, text: 'not done', taken: true }] : []));
  execFileSync(process.execPath, [process.env.REVIEW_MTS, 'verdict', 'origin/main', '--risk', 'high', '--reviewer', 'review', ...(process.env.FAKE_VOID ? ['--void'] : ['--findings', found])]);
  if (n === 2) writeFileSync('.cedarloom/review-command.md', 'done:1 is not done\n');
}
writeFileSync('.cedarloom/result.json', JSON.stringify({ summary: 'session ' + n }));
process.stdout.write(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'bench-' + n, plugins: [{ name: 'cedarloom' }] }) + '\n');
process.stdout.write(JSON.stringify({ type: 'assistant', message: { id: 'm' + n, model: 'claude-' + process.argv[process.argv.indexOf('--model') + 1], usage: { input_tokens: 100, output_tokens: 50, cache_creation_input_tokens: 50, cache_read_input_tokens: 1000 } } }) + '\n');
process.stdout.write(JSON.stringify({ type: 'result', is_error: false }) + '\n');
`;

test('bench: a flow run of builtin/implement-review builds, reviews, fixes and rechecks, its checks grade its end, and its line records its fix round', async () => {
  const { repo, suite } = machine('');
  writeFileSync(join(dirname(repo), 'bin', 'claude'), `#!${process.execPath}\n${FLOW_FAKE}`, { mode: 0o755 });
  process.env['REVIEW_MTS'] = fileURLToPath(new URL('../../../plugins/cedarloom/skills/workflow/scripts/review.mts', import.meta.url));
  const skills = mkdtempSync(join(tmpdir(), 'bench-skills-'));
  writeFileSync(join(skills, 'package.json'), JSON.stringify({ name: '@cedarloom/skills', version: '0.1.0' }));
  mkdirSync(join(skills, 'skills', 'spec', 'references'), { recursive: true });
  writeFileSync(join(skills, 'skills', 'spec', 'references', 'risk-classes.md'), '# Risk classes\n\n## Classes\n\n- **Critical**: harm.\n');
  process.env['CEDARLOOM_SKILLS_DIR'] = skills;
  const { runs: [run] } = await runSuite({ ...suite, configurations: [{ ...CLAUDE, model: 'sonnet', flow: 'builtin/implement-review', settings: { models: { verify: [{ agent: 'claude', model: 'haiku', effort: 'high' }] } } }] }, { repo, k: 1, log: () => {} });
  assert.ok(run);
  assert.deepEqual([run.error, run.solved, run.checks, run.rounds, run.tokens.output_tokens], [null, true, [0], 1, 200]);
  assert.deepEqual(run.steps!.map((s) => [s.step, s.model, s.tokens.output_tokens]), [['build', 'sonnet', 50], ['review', 'opus', 50], ['fix', 'sonnet', 50], ['recheck', 'haiku', 50]]);
  assert.deepEqual(stepReport([run]).map((l) => l.split(/ {2,}/).slice(1, 6)), [['STEP', 'RUNS', 'FRESH MEAN', 'MEDIAN', 'SHARE'], ...['build', 'review', 'fix', 'recheck'].map((step) => [step, '1', '200', '200', '25%'])]);
  // The reviewers' models are not the configuration's, so they name no row; the recheck ran on the one its settings name.
  assert.deepEqual([run.models, run.reviewModels], [['claude-sonnet'], ['claude-haiku', 'claude-opus']]);
  // Four sessions, each with a memory folder of its own.
  assert.equal(readFileSync(process.env['FAKE_COUNT']!, 'utf8'), '4');
  assert.equal(new Set(readFileSync(process.env['FAKE_PLUGINS']!, 'utf8').trim().split('\n')).size, 4);
});

test('bench: a Claude run\'s tokens are the result\'s modelUsage over all its models, not the partial usage streamed', async () => {
  const { repo, suite, lines } = machine('usage');
  await runSuite(suite, { repo, k: 1, log: () => {} });
  assert.deepEqual(lines()[0]!.tokens, { input_tokens: 11, output_tokens: 402, cache_creation_input_tokens: 33, cache_read_input_tokens: 5004 });
});

test('bench: a Claude Code run that did not load CedarLoom is an error, not a result', async () => {
  const { repo, suite, lines } = machine('unloaded,pass');
  await runSuite(suite, { repo, k: 2, log: () => {} });
  assert.deepEqual(lines().map((l) => [l.error, l.solved, l.checks]), [['Claude Code ran without CedarLoom: Dependency "cedarloom-skills@cedarloom" is disabled', false, []], [null, true, [0]]]);
});

test('bench: a run stops at its configuration\'s token cap unsolved, without its checks', async () => {
  const { repo, suite } = machine('cap');
  const { runs: [run] } = await runSuite({ ...suite, configurations: [{ ...CLAUDE, tokenCap: 1000 }] }, { repo, k: 1, log: () => {} });
  assert.ok(run);
  assert.equal(run.capped, true);
  assert.equal(run.solved, false);
  assert.deepEqual(run.checks, []);
});

test('bench: a Codex configuration runs codex exec, reads its tokens from its session file and stops at the token cap', async () => {
  const { repo, suite, lines } = machine('pass');
  const user = fakeCodex();
  const codex = suiteOf({ schemaVersion: 1, name: 'core', configurations: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }], tasks: suite.tasks }, 'suite.json');
  try {
    await runSuite(codex, { repo, k: 1, log: () => {} });
    // Without monitor.otel no option comes before exec.
    assert.equal(JSON.parse(readFileSync(join(process.env['CODEX_HOME']!, 'argv.json'), 'utf8'))[0], 'exec');
    process.env['FAKE_CODEX_TOKENS'] = '5000';
    await runSuite({ ...codex, tokenCap: 1000 }, { repo, k: 1, log: () => {} });
    process.env['FAKE_CODEX_TOKENS'] = 'signed out';
    await runSuite(codex, { repo, k: 1, log: () => {} });
  } finally { rmSync(user); }
  assert.equal(lines()[2]!.failure, 'bench', 'a worker that never began counts for no configuration');
  assert.deepEqual(lines().slice(0, 2).map((l) => [labelOf(l.configuration), l.solved, l.capped, l.error, l.tokens, l.agentVersion, l.models]), [
    ['codex/gpt-6.2-sol/high/full', true, false, null, { input_tokens: 300, output_tokens: 50, cache_creation_input_tokens: 0, cache_read_input_tokens: 100 }, '0.99.0', ['gpt-6.2-sol']],
    ['codex/gpt-6.2-sol/high/full', false, true, null, { input_tokens: 4900, output_tokens: 50, cache_creation_input_tokens: 0, cache_read_input_tokens: 100 }, '0.99.0', ['gpt-6.2-sol']],
  ]);
});

test('bench otel: a Codex run sends its events to this machine and no content with monitor.otel', async () => {
  const { repo, suite } = machine('pass');
  const user = fakeCodex();
  const codex = suiteOf({ schemaVersion: 1, name: 'core', configurations: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }], tasks: suite.tasks }, 'suite.json');
  try {
    writeFileSync(user, JSON.stringify({ workerPermissionMode: 'bypassPermissions', monitor: { otel: true } }));
    await runSuite(codex, { repo, k: 1, log: () => {} });
    const argv = JSON.parse(readFileSync(join(process.env['CODEX_HOME']!, 'argv.json'), 'utf8')) as string[];
    assert.deepEqual(argv.slice(0, argv.indexOf('exec')), [
      '-c', 'otel.exporter={ otlp-http = { endpoint = "http://127.0.0.1:14318/v1/logs", protocol = "binary" } }',
      '-c', 'otel.log_user_prompt=false', '-c', 'otel.log_agent_responses=false', '-c', 'otel.log_guardian_assessments=false', '-c', 'otel.log_sse_deltas=false', '-c', 'otel.tool_result.max_bytes=0',
    ]);
  } finally { rmSync(user); }
});

test('bench: run takes the bench key: k and the first suite of the user config, and starts no run once maxTokens is spent', () => {
  const { repo, suite, lines } = machine('pass,pass,pass,pass');
  const config = mkdtempSync(join(tmpdir(), 'bench-config-'));
  mkdirSync(join(config, 'cedarloom', 'bench'), { recursive: true });
  const task = suite.tasks[0]!;
  writeFileSync(join(config, 'cedarloom', 'bench', 'core.json'), JSON.stringify({ schemaVersion: 1, name: 'core', configurations: [CLAUDE], tasks: [task, { ...task, title: 'add done again' }] }));
  // Each run spends 200 tokens: the third reaches 600, past the budget of 500, so the fourth does not start.
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { bench: true }, bench: { suites: ['core', 'other'], k: 2, maxTokens: 500 } }));
  const out = spawnSync(process.execPath, [BENCH, 'run'], { cwd: repo, env: { ...process.env, XDG_CONFIG_HOME: config }, encoding: 'utf8' });
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stderr, /the bench stopped: bench\.maxTokens is spent: 600 tokens, at most 500/);
  assert.deepEqual(lines().map((l) => [l.suite, l.task, l.run, l.planned]), [['core', 'add done', 1, 4], ['core', 'add done', 2, 4], ['core', 'add done again', 1, 4]]);
});

test('bench: a variant has one layer off, extension plugins, the rules, review or its recheck, and the rest as full', () => {
  const user = { features: { judge: true } };
  const plugins = ['/ext/a/plugin', '/ext/b/plugin'];
  const full = harness({ variant: 'full' }, user, plugins, 'Fix the parser.');
  assert.deepEqual([full.user, full.plugins], [{ features: { judge: true } }, ['/ext/a/plugin', '/ext/b/plugin']]);
  const noPlugins = harness({ variant: 'no-plugins' }, user, plugins, 'Fix the parser.');
  assert.deepEqual([noPlugins.user, noPlugins.plugins, noPlugins.prompt], [{ features: { judge: true } }, [], full.prompt]);
  const noRules = harness({ variant: 'no-rules' }, user, plugins, 'Fix the parser.');
  assert.deepEqual([noRules.user, noRules.plugins, noRules.prompt], [{ features: { judge: true, rules: false } }, ['/ext/a/plugin', '/ext/b/plugin'], full.prompt]);
  const noReview = harness({ variant: 'no-review' }, user, plugins, 'Fix the parser.');
  assert.deepEqual([noReview.user, noReview.plugins], [{ features: { judge: true } }, ['/ext/a/plugin', '/ext/b/plugin']]);
  assert.ok(noReview.prompt.startsWith(full.prompt) && noReview.prompt.length > full.prompt.length);
  const noRecheck = harness({ variant: 'no-recheck' }, user, plugins, 'Fix the parser.');
  assert.deepEqual([noRecheck.user, noRecheck.plugins], [{ features: { judge: true } }, ['/ext/a/plugin', '/ext/b/plugin']]);
  assert.ok(noRecheck.prompt.startsWith(full.prompt) && noRecheck.prompt.length > full.prompt.length && noRecheck.prompt !== noReview.prompt);
});

test('bench: no-plugins fails before any run without an approved extension plugin', async () => {
  const { repo, suite, lines } = machine('pass,pass', { configurations: [CLAUDE, { ...CLAUDE, variant: 'no-plugins' }] });
  await assert.rejects(() => runSuite(suite, { repo, k: 1, log: () => {} }), /no approved extension declares an agent plugin to switch off/);
  assert.throws(lines, /ENOENT/);
});

test('bench: version columns, one per configuration pinned to a CedarLoom ref, each worker on its plugin folder', async () => {
  const { repo, suite, plugins } = machine('pass,pass');
  const pinned = { ...suite, configurations: [{ ...CLAUDE, version: 'v1' }, { ...CLAUDE, version: 'main' }, { ...CLAUDE, version: 'v3.0.0' }] };
  const { runs, stopped } = await runSuite(pinned, { repo, k: 1, log: () => {}, source: cedarloom() });
  assert.equal(stopped, null);
  assert.deepEqual(plugins(), ['one hosts', 'two hosts', 'bundle']);
  assert.equal(matrix(pinned, 'dev', runs).split('\n')[0], 'TASK (dev)  claude/opus/high/full@v1  claude/opus/high/full@main  claude/opus/high/full@v3.0.0');
});

test('bench: version refused, for its cell alone, when the ref does not resolve, Claude Code does not load it or its loader refuses the user config', async () => {
  const { repo, suite, plugins } = machine('pass');
  const pinned = { ...suite, configurations: [CLAUDE, { ...CLAUDE, version: 'nope' }, { ...CLAUDE, version: 'old' }, { ...CLAUDE, version: 'broken' }, { ...CLAUDE, version: 'ancient' }, { ...CLAUDE, version: 'v9.0.0' }] };
  const { runs, stopped, refused } = await runSuite(pinned, { repo, k: 1, log: () => {}, source: cedarloom() });
  assert.equal(stopped, null);
  assert.deepEqual(plugins(), ['installed']);
  assert.match(refused.get('claude/opus/high/full@nope')!, /nope/);
  assert.match(refused.get('claude/opus/high/full@old')!, /features\.bench: unknown key/);
  assert.match(refused.get('claude/opus/high/full@broken')!, /does not load it as cedarloom@inline/);
  assert.match(refused.get('claude/opus/high/full@ancient')!, /^ancient has no \.github\/scripts\/agent-files\.mjs/);
  assert.match(refused.get('claude/opus/high/full@v9.0.0')!, /as plugin-v9\.0\.0, its generated tag/);
  assert.match(matrix(pinned, 'dev', runs, refused).split('\n')[1]!, /^add done +1\/1 200t \d+s +refused +refused +refused +refused +refused$/);
});
// The task log's events of acme/widget#issue: its build workers from 2026-11-<day> 00:00, one per try, and its merge hours later.
function merged(issue: number, day: string, hours: number, tries = 1) {
  const start = `2026-11-${day}T00:00:00.000Z`, end = new Date(Date.parse(start) + hours * 3_600_000).toISOString(), half = `2026-11-${day}T00:30:00.000Z`;
  const ended = (job: string) => ({ event: 'ended', at: half, repo: 'acme/widget', issue, pr: null, job, kind: 'build', start, exitAt: half, outcome: null, sessionProvider: 'plain', agent: 'claude', model: 'm', effort: null, tokens: 'unreadable', sessions: [], calls: null });
  return [...Array.from({ length: tries }, (_, i) => ended(`b${issue}-${i}`)), { event: 'closed', at: end, repo: 'acme/widget', issue, pr: issue + 100, state: 'merged', pushed: half, opened: half, ci: [], reviews: [], questions: 0, owner: [] }];
}
// Six merged tasks of acme/widget: 1 to 4 feat M, 2 after two tries, 4 merged after 13 hours (task score 93, the others 100); 5 and
// 6 fix S, 6 after two tries.
const SIX = {
  issues: { 1: widget('feat(cli): widget one', 'M'), 2: widget('feat(cli): widget two', 'M'), 3: widget('feat: widget three', 'M'), 4: widget('feat: widget four', 'M'), 5: widget('fix: count five', 'S'), 6: widget('fix: count six', 'S') },
  events: [...merged(1, '01', 1), ...merged(2, '02', 1, 2), ...merged(3, '03', 1), ...merged(4, '04', 13), ...merged(5, '05', 1), ...merged(6, '06', 1, 2)],
};

test('bench: init writes the default suite of the picked tasks in the build configuration, and refuses to replace it', () => {
  const { bench, suites } = widgetHome(SIX);
  const out = bench('init');
  assert.equal(out.status, 0, out.stderr);
  const file = join(suites, 'default.json');
  const suite = JSON.parse(readFileSync(file, 'utf8')) as Suite;
  assert.deepEqual([(suite as { schemaVersion?: number }).schemaVersion, suite.name, suite.configurations, suite.tasks.map((t) => t.title)], [1, 'default', [{ agent: 'claude', model: 'sonnet', effort: 'medium', variant: 'full' }], ['acme/widget#2', 'acme/widget#4', 'acme/widget#3', 'acme/widget#1', 'acme/widget#6', 'acme/widget#5']]);
  assert.match(out.stdout, /default: 6 tasks in 1 configurations, 3 runs each: 18 runs/);
  assert.match(out.stdout, /cedarloom config set features\.bench true/);
  const again = bench('init');
  assert.equal(again.status, 1);
  assert.match(again.stderr, /exists already/);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), suite);
});

test('bench: add writes a suite of version 1, and a suite without a version or with an unknown key is refused by the key\'s name', () => {
  const { bench, suites } = widgetHome(SIX);
  const added = bench('add', 'acme/widget#1');
  assert.equal(added.status, 0, added.stderr);
  const file = join(suites, 'default.json');
  const suite = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(suite.schemaVersion, 1);
  assert.equal(bench('list').status, 0);
  const [configuration] = suite.configurations, [task] = suite.tasks;
  for (const [broken, why] of [
    [{ ...suite, schemaVersion: undefined }, 'schemaVersion: must be 1'],
    [{ ...suite, tokencap: 5 }, 'tokencap: not a key here'],
    [{ ...suite, configurations: [{ ...configuration, tokencap: 5 }] }, 'configurations[0].tokencap: not a key here'],
    [{ ...suite, configurations: [{ ...configuration, review: { agent: 'claude', model: 'opus', effort: 'high', efort: 'low' } }] }, 'configurations[0].review.efort: not a key here'],
    [{ ...suite, tasks: [{ ...task, tag: [] }] }, 'tasks[0].tag: not a key here'],
  ]) assert.throws(() => suiteOf(broken, 'suite.json'), { message: `suite.json: ${why}` });
});

test('bench install prepares fresh clones and refuses a failed command', async () => {
  const { repo, suite } = machine('pass');
  const task = suite.tasks[0]!;
  task.install = ['test ! -f done && touch ready'];
  task.successCriteria = ['test -f ready && test -f done'];
  assert.equal((await runSuite(suite, { repo, k: 1, log: () => {} })).runs[0]!.solved, true);
  task.install = ['exit 17'];
  await assert.rejects(runSuite(suite, { repo, k: 1 }), /exit 17.*exited 17/);
});

const source = `test('graded', () => { assert.equal(result.status, 17); assert.match(out, /missing/); expect(args).toContain('--flag'); assert.equal(file, 'dir/file'); seed('job-a'); assert.deepEqual(rows, ['job-a']); run('--keep', '5'); assert.deepEqual(argv, ['--keep']); });
test('other', () => assert.equal(x, 'ungraded'));`;

test('bench screen graded tests and bench screen literals only refuse missing expectations', () => {
  const { bench, suites, base, merge } = widgetHome({ ...SIX, source });
  mkdirSync(suites, { recursive: true });
  const task = { title: 'acme/widget#1', prompt: 'Use --flag.', successCriteria: ["node --test --test-name-pattern '^graded$' test/w.test.mjs"], startingRepoRefs: [base], mergeRef: merge, referencePaths: ['test/w.test.mjs'] };
  writeFileSync(join(suites, 'screened.json'), JSON.stringify({ schemaVersion: 1, name: 'screened', configurations: [CLAUDE], tasks: [task] }));
  const out = bench('screen', 'screened');
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual([...out.stdout.matchAll(/w\.test\.mjs: ([^;\n]+)/g)].map((m) => m[1]), ['17', 'missing', 'dir/file', '--keep']);
});

test('bench best: each configuration runs once, then only the best runs again, and a try that does not count ranks nothing', async () => {
  const efforts = ['high', 'medium'].map((effort) => ({ ...CLAUDE, effort }));
  const { repo, suite, lines } = machine('fail,pass,pass,pass,pass', { configurations: efforts });
  const { runs, stopped } = await runSuite(suite, { repo, k: 3, best: 1, log: () => {} });
  assert.equal(stopped, null);
  assert.deepEqual(runs.map((r) => [r.configuration.effort, r.run, r.solved]), [['high', 1, false], ['medium', 1, true], ['medium', 2, true], ['medium', 3, true]]);
  assert.deepEqual([lines().at(-1)!.planned, lines().at(-1)!.cells.map((c) => c.tries)], [4, [1, 3]]);
  // The first configuration solves its task, but read the answer, so the unsolved one is the only one ranked.
  const peeked = machine('peek,fail,fail', { configurations: efforts });
  const ranked = await runSuite(peeked.suite, { repo: peeked.repo, k: 2, best: 1, log: () => {} });
  assert.deepEqual(ranked.runs.map((r) => [r.configuration.effort, r.run]), [['high', 1], ['medium', 1], ['medium', 2]]);
});

test('bench more: added tries join their run, for the named configuration, and are refused once its task changed', () => {
  const { repo, suite } = machine('fail,pass,pass,pass', { configurations: [CLAUDE, { ...CLAUDE, effort: 'medium' }] });
  const config = mkdtempSync(join(tmpdir(), 'bench-config-'));
  mkdirSync(join(config, 'cedarloom', 'bench'), { recursive: true });
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { bench: true } }));
  const save = (tasks: object[]) => writeFileSync(join(config, 'cedarloom', 'bench', 'core.json'), JSON.stringify({ schemaVersion: 1, name: 'core', configurations: suite.configurations, tasks }));
  const bench = (...args: string[]) => spawnSync(process.execPath, [BENCH, ...args], { cwd: repo, env: { ...process.env, XDG_CONFIG_HOME: config }, encoding: 'utf8' });
  const listed = () => (JSON.parse(bench('runs', '--json').stdout) as { runs: { run: string; state: string; tries: number; planned: number; solved: number }[] }).runs;
  save(suite.tasks);
  const first = bench('run', 'core', '--k', '1');
  assert.equal(first.status, 0, first.stderr);
  const { run } = listed()[0]!;
  const would = JSON.parse(bench('run', 'core', '--k', '3', '--best', '1', '--dry-run', '--json').stdout) as { runs: number; stages: { runs: number; estimate: { tokens: number } }[] };
  assert.deepEqual([would.runs, would.stages.map((s) => [s.runs, s.estimate.tokens])], [4, [[2, 400], [2, 400]]]);
  const more = bench('run', '--more', run, '--config', 'claude:opus:medium', '--k', '2');
  assert.equal(more.status, 0, more.stderr);
  assert.match(more.stdout, /add done +0\/1 .*3\/3 /);
  const after = listed().map((r) => [r.run, r.state, r.tries, r.planned, r.solved]);
  assert.deepEqual(after, [[run, 'done', 4, 4, 3]]);
  save([{ ...suite.tasks[0]!, successCriteria: ['test -e done'] }]);
  const refused = bench('run', '--more', run);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /no more tries: add done: its prompt, commits or checks changed since the run/);
  assert.deepEqual(listed().map((r) => [r.run, r.state, r.tries, r.planned, r.solved]), after);
});
