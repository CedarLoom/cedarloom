import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Risk } from '@cedarloom/shared/ranks';
import { cellOf, matrix, stepReport } from '../src/report.mts';
import { harness } from '../src/harness.mts';
import { runSuite } from '../src/run.mts';
import { compared, ofRisk } from '../src/suite.mts';
import { suiteOf, type Suite, type Task } from '@cedarloom/watcher/bench-suite';
import { DIR } from '@cedarloom/watcher/common';
import { labelOf, reportByRisk, type Configuration, type Run } from '@cedarloom/watcher/bench-lines';
import { CLAUDE, NO_TOKENS, BENCH, FAKE, machine, cedarloom, fakeCodex, judging, widget, widgetHome } from './bench-env.mts';

test('bench: cell metrics of a fake worker that solves 2 of 3 runs', async () => {
  const { repo, suite } = machine('pass,fail,pass');
  const cell = cellOf((await runSuite(suite, { repo, k: 3, log: () => {} })).runs);
  assert.equal(cell.passAtK, 1);
  assert.equal(cell.passHatK, 0);
  assert.deepEqual(cell.tokensPerSolved, [{ agent: 'claude', account: null, tokens: 300 }]);
});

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
  writeFileSync(found, JSON.stringify(n === 2 || process.env.FAKE_FINDINGS ? [{ id: 'fake-1', severity: 'Important', file: 'done', line: 1, text: 'not done', taken: true }] : []));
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

test('bench: a run whose review gave no result names the escalated step beside its passed checks', async (t) => {
  const { repo, suite } = machine('');
  writeFileSync(join(dirname(repo), 'bin', 'claude'), `#!${process.execPath}\n${FLOW_FAKE}`, { mode: 0o755 });
  process.env['REVIEW_MTS'] = fileURLToPath(new URL('../../../plugins/cedarloom/skills/workflow/scripts/review.mts', import.meta.url));
  process.env['FAKE_VOID'] = '1';
  t.after(() => { delete process.env['FAKE_VOID']; });
  const flows = { ...suite, configurations: [{ ...CLAUDE, flow: 'builtin/implement-review' }] };
  const { runs } = await runSuite(flows, { repo, k: 1, log: () => {} });
  const [run] = runs;
  assert.deepEqual([run!.error, run!.solved, run!.steps!.map((s) => s.step)], [null, true, ['build', 'review']]);
  assert.match(run!.escalated ?? '', /^review: /);
  assert.match(matrix(flows, 'dev', runs), /1\/1 \S+ \d+s 1 escalated$/);
});

test('bench: a run whose recheck has findings after the last fix round names the recheck as the escalated step', async (t) => {
  const { repo, suite } = machine('');
  writeFileSync(join(dirname(repo), 'bin', 'claude'), `#!${process.execPath}\n${FLOW_FAKE}`, { mode: 0o755 });
  process.env['REVIEW_MTS'] = fileURLToPath(new URL('../../../plugins/cedarloom/skills/workflow/scripts/review.mts', import.meta.url));
  process.env['FAKE_FINDINGS'] = '1';
  t.after(() => { delete process.env['FAKE_FINDINGS']; });
  const { runs: [run] } = await runSuite({ ...suite, configurations: [{ ...CLAUDE, flow: 'builtin/implement-review' }] }, { repo, k: 1, log: () => {} });
  assert.deepEqual([run!.error, run!.solved, run!.steps!.map((s) => s.step), run!.escalated], [null, true, ['build', 'review', 'fix', 'recheck'], 'recheck: findings left open']);
});

test('bench: a flow run of builtin/implement has its task\'s risk class in place of a ticket\'s label, so it triages no ticket and builds', async () => {
  const { repo, suite } = machine('', { risk: 'medium' });
  writeFileSync(join(dirname(repo), 'bin', 'claude'), `#!${process.execPath}\n${FLOW_FAKE}`, { mode: 0o755 });
  const { runs: [run] } = await runSuite({ ...suite, configurations: [{ ...CLAUDE, flow: 'builtin/implement' }] }, { repo, k: 1, log: () => {} });
  assert.deepEqual([run!.error, run!.solved, run!.steps!.map((s) => s.step)], [null, true, ['build']]);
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
  const codex = suiteOf({ name: 'core', configurations: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }], tasks: suite.tasks }, 'suite.json');
  try {
    await runSuite(codex, { repo, k: 1, log: () => {} });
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

test('bench otel: a Codex run sends its events to this machine and no content only with monitor.otel', async () => {
  const { repo, suite } = machine('pass');
  const user = fakeCodex();
  const codex = suiteOf({ name: 'core', configurations: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }], tasks: suite.tasks }, 'suite.json');
  const options = async () => {
    await runSuite(codex, { repo, k: 1, log: () => {} });
    const argv = JSON.parse(readFileSync(join(process.env['CODEX_HOME']!, 'argv.json'), 'utf8')) as string[];
    return argv.slice(0, argv.indexOf('exec'));
  };
  try {
    assert.deepEqual(await options(), []);
    writeFileSync(user, JSON.stringify({ workerPermissionMode: 'bypassPermissions', monitor: { otel: true } }));
    assert.deepEqual(await options(), [
      '-c', 'otel.exporter={ otlp-http = { endpoint = "http://127.0.0.1:14318/v1/logs", protocol = "binary" } }',
      '-c', 'otel.log_user_prompt=false', '-c', 'otel.log_agent_responses=false', '-c', 'otel.log_guardian_assessments=false', '-c', 'otel.log_sse_deltas=false', '-c', 'otel.tool_result.max_bytes=0',
    ]);
  } finally { rmSync(user); }
});

test('bench: a Codex or Antigravity configuration takes full, no-review or no-recheck, unpinned', () => {
  const tasks = [{ title: 'docs', prompt: 'Fix the docs.', successCriteria: ['true'], startingRepoRefs: ['main'] }];
  const gemini = { agent: 'antigravity', model: 'gemini-4-neon-high' };
  assert.deepEqual(suiteOf({ name: 'core', configurations: [gemini, { ...gemini, variant: 'no-review' }], tasks }, 'suite.json').configurations.map(labelOf), ['antigravity/gemini-4-neon-high/full', 'antigravity/gemini-4-neon-high/no-review']);
  for (const wrong of [{ ...gemini, variant: 'no-rules' }, { ...gemini, variant: 'no-plugins' }, { ...CLAUDE, variant: 'no-ponytail' }, { ...gemini, version: 'v1' }]) assert.throws(() => suiteOf({ name: 'core', configurations: [wrong], tasks }, 'suite.json'));
  const suite = suiteOf({ name: 'core', configurations: [CLAUDE, gemini], tasks }, 'suite.json');
  assert.deepEqual(compared(suite, 'v1').configurations.map(labelOf), ['claude/opus/high/full', 'claude/opus/high/full@v1', 'antigravity/gemini-4-neon-high/full']);
});

test('bench: run takes the bench key: k and the first suite of the user config, and starts no run once maxTokens is spent', () => {
  const { repo, suite, lines } = machine('pass,pass,pass,pass');
  const config = mkdtempSync(join(tmpdir(), 'bench-config-'));
  mkdirSync(join(config, 'cedarloom', 'bench'), { recursive: true });
  const task = suite.tasks[0]!;
  writeFileSync(join(config, 'cedarloom', 'bench', 'core.json'), JSON.stringify({ name: 'core', configurations: [CLAUDE], tasks: [task, { ...task, title: 'add done again' }] }));
  // Each run spends 200 tokens: the third reaches 600, past the budget of 500, so the fourth does not start.
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { bench: true }, bench: { suites: ['core', 'other'], k: 2, maxTokens: 500 } }));
  const out = spawnSync(process.execPath, [BENCH, 'run'], { cwd: repo, env: { ...process.env, XDG_CONFIG_HOME: config }, encoding: 'utf8' });
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stderr, /the bench stopped: bench\.maxTokens is spent: 600 tokens, at most 500/);
  assert.deepEqual(lines().map((l) => [l.suite, l.task, l.run, l.planned]), [['core', 'add done', 1, 4], ['core', 'add done', 2, 4], ['core', 'add done again', 1, 4]]);
});

test('bench: a variant has one layer off, extension plugins, the rules or review, and the rest as full', () => {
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
});

test('bench: the no-recheck variant runs the review and no recheck: its prompt skips the recheck alone, and the rest is as full', () => {
  const user = { features: { judge: true } };
  const full = harness({ variant: 'full' }, user, ['/ext/a/plugin'], 'Fix the parser.');
  const noRecheck = harness({ variant: 'no-recheck' }, user, ['/ext/a/plugin'], 'Fix the parser.');
  assert.deepEqual([noRecheck.user, noRecheck.plugins], [{ features: { judge: true } }, ['/ext/a/plugin']]);
  const noReview = harness({ variant: 'no-review' }, user, ['/ext/a/plugin'], 'Fix the parser.');
  assert.ok(noRecheck.prompt.startsWith(full.prompt) && noRecheck.prompt.length > full.prompt.length && noRecheck.prompt !== noReview.prompt);
});

test('bench: no-plugins fails preflight without an approved extension plugin and omits --plugin-dir when one is approved', async () => {
  const { repo, suite } = machine('pass,pass', { configurations: [CLAUDE, { ...CLAUDE, variant: 'no-plugins' }] });
  const root = join(process.env['XDG_STATE_HOME']!, '..');
  const argvLog = join(root, 'argv.jsonl');
  writeFileSync(argvLog, '');
  writeFileSync(join(root, 'bin', 'claude'), `#!${process.execPath}
if (process.argv[2] !== '--version' && !process.argv.includes('plugin') && !process.argv.includes('--no-session-persistence')) {
  require('node:fs').appendFileSync(${JSON.stringify(argvLog)}, JSON.stringify(process.argv.slice(2)) + '\\n');
}
${FAKE}`, { mode: 0o755 });

  // 1. Without any approved extension agentPlugin, preflight refuses no-plugins.
  await assert.rejects(() => runSuite(suite, { repo, k: 1, log: () => {} }), /no approved extension declares an agent plugin to switch off/);
  assert.equal(readFileSync(argvLog, 'utf8'), '');

  // 2. With an approved extension declaring an agentPlugin, full receives --plugin-dir and no-plugins omits it.
  const extStore = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'extensions');
  const extDir = join(extStore, 'bench-ext');
  mkdirSync(join(extDir, 'plugin'), { recursive: true });
  const manifest = { id: 'bench-ext', version: '1.0.0', description: 'Bench plugin.', agentPlugins: [{ name: 'p', path: 'plugin' }] };
  writeFileSync(join(extDir, 'cedarloom-extension.json'), JSON.stringify(manifest, null, 2));
  writeFileSync(join(extDir, 'plugin', 'plugin.json'), '{"name":"p"}\n');
  const gitExt = (...args: string[]) => execFileSync('git', ['-C', extDir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  gitExt('init', '-q', '-b', 'main');
  gitExt('add', '.');
  gitExt('commit', '-q', '-m', 'init');
  const commit = gitExt('rev-parse', 'HEAD');
  writeFileSync(join(extStore, 'extensions.json'), JSON.stringify({
    'bench-ext': { source: pathToFileURL(extDir).href, commit, approved: true, approvedCommit: commit, approvedAt: new Date().toISOString(), added: new Date().toISOString(), manifest },
  }));
  const expectedDir = realpathSync(join(extDir, 'plugin'));
  const origFake = readFileSync(join(root, 'bin', 'claude'), 'utf8');
  writeFileSync(join(root, 'bin', 'claude'), origFake.replace("readFileSync(process.argv[dir + 1] + '/VERSION', 'utf8')", "existsSync(process.argv[dir + 1] + '/VERSION') ? readFileSync(process.argv[dir + 1] + '/VERSION', 'utf8') : 'ext'").replace('const { appendFileSync, readdirSync', 'const { appendFileSync, existsSync, readdirSync'), { mode: 0o755 });

  await runSuite(suite, { repo, k: 1, log: () => {} });
  const calls = readFileSync(argvLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(calls.length, 2);
  assert.ok(calls[0].includes('--plugin-dir') && calls[0][calls[0].indexOf('--plugin-dir') + 1] === expectedDir, JSON.stringify(calls[0]));
  assert.equal(calls[1].includes('--plugin-dir'), false, JSON.stringify(calls[1]));
});

test('bench: a configuration reviewer is the one reviewer of its runs\' user config, and the label names it', () => {
  const tasks = [{ title: 'docs', prompt: 'Fix the docs.', successCriteria: ['true'], startingRepoRefs: ['main'] }];
  const sonnet = { agent: 'claude', model: 'sonnet', effort: 'medium' };
  const suite = suiteOf({ name: 'core', configurations: [CLAUDE, { ...CLAUDE, review: sonnet }, { ...CLAUDE, variant: 'no-recheck', review: sonnet }], tasks }, 'suite.json');
  assert.deepEqual(suite.configurations.map(labelOf), ['claude/opus/high/full', 'claude/opus/high/full+review:claude/sonnet/medium', 'claude/opus/high/no-recheck+review:claude/sonnet/medium']);
  const user = { models: { build: 'frontier', review: 'frontier' } };
  assert.deepEqual(harness(suite.configurations[1]!, user, [], 'Fix the docs.').user, { models: { build: 'frontier', review: [[sonnet]] } });
  assert.equal(harness({ variant: 'full' }, user, [], 'Fix the docs.').user, user);
  for (const [wrong, why] of [[{ ...CLAUDE, review: { agent: 'vim', model: 'x' } }, /review: must hold agent/], [{ ...CLAUDE, review: { agent: 'claude', model: 'sonnet' } }, /review: must hold agent/], [{ ...CLAUDE, variant: 'no-review', review: sonnet }, /no-review runs no reviewer/]] as const) assert.throws(() => suiteOf({ name: 'core', configurations: [wrong], tasks }, 'suite.json'), why);
});

test('bench: the matrix of two configurations on three tasks', () => {
  const rules: Configuration = { ...CLAUDE, variant: 'no-rules' };
  const run = (task: string, configuration: Configuration, solved: boolean, input_tokens: number, wallMs: number) => ({ task, configuration, solved, error: null, account: null, tokens: { input_tokens, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, wallMs }) as Run;
  const suite = { name: 'core', tokenCap: 1000, configurations: [CLAUDE, rules], tasks: ['fix parser', 'add flag', 'docs'].map((title) => ({ title }) as Task) };
  const runs = [
    run('fix parser', CLAUDE, true, 200, 10_000), run('fix parser', CLAUDE, true, 200, 20_000),
    run('fix parser', rules, false, 300, 20_000), run('fix parser', rules, true, 100, 40_000),
    run('add flag', CLAUDE, false, 500, 40_000), run('add flag', CLAUDE, false, 500, 40_000),
    run('docs', CLAUDE, true, 50, 5_000), run('docs', rules, true, 70, 6_000),
  ];
  assert.equal(matrix(suite, 'dev', runs), [
    'TASK (dev)  claude/opus/high/full  claude/opus/high/no-rules',
    'fix parser  2/2 200t 15s           1/2 400t 30s',
    'add flag    0/2 - 40s              -',
    'docs        1/1 50t 5s             1/1 70t 6s',
  ].join('\n'));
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

const suiteFile = (folder: string, name: string, titles: string[]) => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${name}.json`), JSON.stringify({ name, configurations: [CLAUDE], tasks: titles.map((title) => ({ title, prompt: 'Fix it.', successCriteria: ['true'], startingRepoRefs: ['main'] })) }));
};

test('bench: suggest picks kinds and sizes in proportion, several tries first, then the lowest score, then the newest', () => {
  const out = widgetHome(SIX).bench('suggest', '--pick', '4');
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, [
    'KIND  SIZE  TASK           WHY                                          TITLE',
    'feat  M     acme/widget#2  several tries, score 100, merged 2026-11-02  feat(cli): widget two',
    'feat  M     acme/widget#4  first try, score 93, merged 2026-11-04       feat: widget four',
    'feat  M     acme/widget#3  first try, score 100, merged 2026-11-03      feat: widget three',
    'fix   S     acme/widget#6  several tries, score 100, merged 2026-11-06  fix: count six',
    '',
  ].join('\n'));
  // feat M three times, feat S twice and fix S once: two picks take each kind and each size.
  const { bench } = widgetHome({
    issues: { 1: widget('feat: one', 'M'), 2: widget('feat: two', 'M'), 3: widget('feat: three', 'M'), 4: widget('feat: four', 'S'), 5: widget('feat: five', 'S'), 6: widget('fix: six', 'S') },
    events: ['01', '02', '03', '04', '05', '06'].flatMap((day, i) => merged(i + 1, day, 1)),
  });
  const two = bench('suggest', '--pick', '2');
  assert.equal(two.status, 0, two.stderr);
  assert.deepEqual(two.stdout.trim().split('\n').slice(1).map((l) => l.split(/ {2,}/).slice(0, 3)), [['feat', 'M', 'acme/widget#3'], ['fix', 'S', 'acme/widget#6']]);
  // feat S three times, feat M once and fix S twice: two picks still take each kind and each size, though the larger feat S comes first
  // by size.
  const { bench: uneven } = widgetHome({
    issues: { 1: widget('feat: one', 'S'), 2: widget('feat: two', 'S'), 3: widget('feat: three', 'S'), 4: widget('feat: four', 'M'), 5: widget('fix: five', 'S'), 6: widget('fix: six', 'S') },
    events: ['01', '02', '03', '04', '05', '06'].flatMap((day, i) => merged(i + 1, day, 1)),
  });
  const cover = uneven('suggest', '--pick', '2');
  assert.equal(cover.status, 0, cover.stderr);
  assert.deepEqual(cover.stdout.trim().split('\n').slice(1).map((l) => l.split(/ {2,}/).slice(0, 3)), [['feat', 'M', 'acme/widget#4'], ['fix', 'S', 'acme/widget#6']]);
});

test('bench: suggest picks a task of each risk class while there is room', () => {
  const { bench } = widgetHome({ issues: { 1: widget('fix: one', 'S', 'critical'), 2: widget('fix: two', 'S'), 3: widget('fix: three', 'S'), 4: widget('fix: four', 'S') }, events: ['01', '02', '03', '04'].flatMap((day, i) => merged(i + 1, day, 1)) });
  const out = bench('suggest', '--pick', '2', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual((JSON.parse(out.stdout) as { task: string; risk: string }[]).map((s) => [s.task, s.risk]), [['acme/widget#4', 'medium'], ['acme/widget#1', 'critical']]);
});

test('bench: suggest skips a task a suite holds and a title alike without its conventional prefix', () => {
  const { bench, suites } = widgetHome({
    issues: { 1: widget('feat: widget one', 'M'), 2: widget('feat(cli): align with the handbook', 'S'), 3: widget('docs: Align with the handbook.', 'S'), 4: widget('fix: count four', 'S') },
    events: [...merged(1, '01', 1), ...merged(2, '02', 1), ...merged(3, '03', 13), ...merged(4, '04', 1)],
  });
  suiteFile(suites, 'nightly', ['acme/widget#1']);
  const out = bench('suggest', '--repo', 'acme/widget');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(out.stdout.trim().split('\n').slice(1).map((l) => l.split(/ {2,}/)[2]), ['acme/widget#3', 'acme/widget#4']);
});

test('bench: init writes the default suite of the picked tasks in the build configuration, and refuses to replace it', () => {
  const { bench, suites } = widgetHome(SIX);
  const out = bench('init');
  assert.equal(out.status, 0, out.stderr);
  const file = join(suites, 'default.json');
  const suite = JSON.parse(readFileSync(file, 'utf8')) as Suite;
  assert.deepEqual([suite.name, suite.configurations, suite.tasks.map((t) => t.title)], ['default', [{ agent: 'claude', model: 'sonnet', effort: 'medium', variant: 'full' }], ['acme/widget#2', 'acme/widget#4', 'acme/widget#3', 'acme/widget#1', 'acme/widget#6', 'acme/widget#5']]);
  assert.match(out.stdout, /default: 6 tasks in 1 configurations, 3 runs each: 18 runs/);
  assert.match(out.stdout, /cedarloom config set features\.bench true/);
  const again = bench('init');
  assert.equal(again.status, 1);
  assert.match(again.stderr, /exists already/);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), suite);
});

test('bench: list as JSON gives every suite with its scope, file and tasks, and a refused one with why', () => {
  const { bench, repo, suites } = widgetHome(SIX);
  suiteFile(suites, 'default', ['acme/widget#1']);
  writeFileSync(join(suites, 'broken.json'), '{}');
  const project = join(realpathSync(repo), '.cedarloom', 'bench');
  suiteFile(project, 'core', ['acme/widget#2', 'acme/widget#3']);
  const out = bench('list', '--json');
  assert.equal(out.status, 1);
  const listed = JSON.parse(out.stdout) as { scope: string; file: string; name?: string; tasks?: Task[]; error: string }[];
  assert.deepEqual(listed.map((s) => [s.scope, s.file, s.name, s.tasks?.map((t) => [t.title, t.repo])]), [
    ['user', join(suites, 'broken.json'), undefined, undefined],
    ['user', join(suites, 'default.json'), 'default', [['acme/widget#1', 'acme/widget']]],
    ['project', join(project, 'core.json'), 'core', [['acme/widget#2', 'acme/widget'], ['acme/widget#3', 'acme/widget']]],
  ]);
  assert.match(listed[0]!.error, /name: must be a non-empty text/);
});

test('bench: add dry run prints the task it would add with its reason as JSON, and writes no suite', () => {
  const { bench, suites, base } = widgetHome(SIX);
  const out = bench('add', 'acme/widget#2', '--dry-run', '--json');
  assert.equal(out.status, 0, out.stderr);
  const { file, task, reason } = JSON.parse(out.stdout);
  assert.deepEqual([file, task.title, task.tags, task.successCriteria, task.startingRepoRefs, reason], [join(suites, 'default.json'), 'acme/widget#2', ['kind:feat', 'size:M', 'language:javascript', 'risk:medium', 'split:dev'], ['test -f done'], [base], 'several tries, score 100, merged 2026-11-02']);
  assert.equal(existsSync(suites), false);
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

test('bench add install uses the lock and installs browsers for Playwright', () => {
  const issue = widget('feat: browser', 'S');
  issue.body = issue.body.replace('test -f done', 'pnpm --dir app exec playwright test');
  const { bench } = widgetHome({ issues: { 1: issue }, events: [], lock: 'pnpm-lock.yaml' });
  const out = bench('add', 'acme/widget#1', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).task.install, ['pnpm install --frozen-lockfile', 'cd app && pnpm exec playwright install']);
});

const source = `test('graded', () => { assert.equal(result.status, 17); assert.match(out, /missing/); expect(args).toContain('--flag'); assert.equal(file, 'dir/file'); seed('job-a'); assert.deepEqual(rows, ['job-a']); run('--keep', '5'); assert.deepEqual(argv, ['--keep']); });
test('other', () => assert.equal(x, 'ungraded'));`;

test('bench screen graded tests and bench screen literals only refuse missing expectations', () => {
  const { bench, suites, base, merge } = widgetHome({ ...SIX, source });
  mkdirSync(suites, { recursive: true });
  const task = { title: 'acme/widget#1', prompt: 'Use --flag.', successCriteria: ["node --test --test-name-pattern '^graded$' test/w.test.mjs"], startingRepoRefs: [base], mergeRef: merge, referencePaths: ['test/w.test.mjs'] };
  writeFileSync(join(suites, 'screened.json'), JSON.stringify({ name: 'screened', configurations: [CLAUDE], tasks: [task] }));
  const out = bench('screen', 'screened');
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual([...out.stdout.matchAll(/w\.test\.mjs: ([^;\n]+)/g)].map((m) => m[1]), ['17', 'missing', 'dir/file', '--keep']);
});

test('bench screen stored advisory survives a change of reviewer answer and never refuses', () => {
  const { bench, repo } = widgetHome({ ...SIX, source: "test('works', () => assert.equal(x, 'done'));", missing: ['first opinion'] });
  const add = bench('add', 'acme/widget#1');
  assert.equal(add.status, 0, add.stderr);
  judging(join(dirname(repo), 'bin'), ['second opinion']);
  const out = bench('screen', 'default');
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stderr, /first opinion/);
});

test('bench screen asks the reviewer once one is configured, after a screen without one', () => {
  const { bench, suites } = widgetHome({ ...SIX, source: "test('works', () => assert.equal(x, 'done'));", missing: ['an unstated name'] });
  const config = join(dirname(suites), 'cedarloom.json');
  const reviewed = readFileSync(config, 'utf8');
  const { models } = JSON.parse(reviewed);
  writeFileSync(config, JSON.stringify({ models: { ...models, review: [{ command: 'true' }] } }));
  const add = bench('add', 'acme/widget#1');
  assert.equal(add.status, 0, add.stderr);
  assert.doesNotMatch(add.stderr, /an unstated name/);
  writeFileSync(config, reviewed);
  const out = bench('screen', 'default');
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stderr, /an unstated name/);
});

test('bench risk tag: add tags a task with the class of its issue\'s risk label', () => {
  const { bench } = widgetHome({ issues: { 7: widget('feat: widget seven', 'M', 'critical') }, events: [] });
  const out = bench('add', 'acme/widget#7', '--dry-run', '--json');
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual(JSON.parse(out.stdout).task.tags, ['kind:feat', 'size:M', 'language:javascript', 'risk:critical', 'split:heldout']);
});

test('bench per risk class: run keeps one class\'s tasks and report gives each class its own rows', () => {
  const task = (title: string, tags: string[]) => ({ title, prompt: 'Fix it.', successCriteria: ['true'], startingRepoRefs: ['main'], tags });
  const suite = suiteOf({ name: 'core', configurations: [CLAUDE], tasks: [task('a', ['risk:high']), task('b', []), task('c', ['risk:critical']), task('d', ['risk:high'])] }, 'suite.json');
  assert.deepEqual(ofRisk(suite, 'high').tasks.map((t) => t.title), ['a', 'd']);
  assert.deepEqual(ofRisk(suite, 'medium').tasks.map((t) => t.title), []);
  assert.deepEqual(ofRisk({ ...suite, risk: 'medium' }, 'medium').tasks.map((t) => t.title), ['b']);
  const run = (task: string, risk: Risk | undefined, solved: boolean) => ({ at: '2026-12-02T00:00:00.000Z', suite: 'core', task, configuration: CLAUDE, solved, error: null, tokens: NO_TOKENS, ...(risk ? { risk } : {}) }) as Run;
  const classes = reportByRisk([run('b', undefined, true), run('a', 'high', true), run('d', 'high', false), run('c', 'critical', false)]);
  assert.deepEqual(classes.map((c) => [c.risk, c.rates.map((r) => [r.tasks, r.rate])]), [['high', [[2, 0.5]]], ['critical', [[1, 0]]], ['unknown', [[1, 1]]]]);
});
