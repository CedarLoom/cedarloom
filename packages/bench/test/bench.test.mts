import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolveConfig } from '@cedarloom/config/config';
import type { Judge } from '@cedarloom/watcher/judges';
import { withLockAsync } from '@cedarloom/shared/lock';
import type { Risk } from '@cedarloom/shared/ranks';
import { clean, findingsLeft, readsAnswer, rescore } from '../src/grade.mts';
import { cellOf, estimateOf, keptLines, matrix, promote, stepReport, type Current, type Role } from '../src/report.mts';
import { configFolder, harness, usageRoom } from '../src/harness.mts';
import { partsOf } from '../src/measures.mts';
import { readied, runSuite } from '../src/run.mts';
import { compared, ofRisk, riskOf, splitOf, withPicks } from '../src/suite.mts';
import { ofSplit, suiteOf, type Suite, type Task } from '@cedarloom/watcher/bench-suite';
import { changes, currentModel, labelOf, report, reportByRisk, withinMargin, type Configuration, type Reviewer, type Run, type Tokens, type Variant } from '@cedarloom/watcher/bench-lines';

const CLAUDE: Configuration = { agent: 'claude', model: 'opus', effort: 'high', variant: 'full' };
const NO_TOKENS: Tokens = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
const BENCH = fileURLToPath(new URL('../src/bench.mts', import.meta.url));

// A fake claude on PATH: --version prints 9.1.2; plugin list prints the folder of --plugin-dir as cedarloom@inline when its manifest
// parses, else the folder FAKE_INSTALLED as cedarloom@cedarloom; a run appends the VERSION of its --plugin-dir (installed without one)
// to FAKE_PLUGINS, prints its session, writes the line done to the file done unless its entry of FAKE_PLAN is fail or cheat, and streams 200 tokens (one
// message, printed twice, and for the plan usage a result whose modelUsage names two models); a cap run then streams 5000 more and ends 10 seconds later. A cheat run links test to the folder
// FAKE_OUTSIDE and writes test/check.sh there, which exits 0. A peek run calls gh pr view. With FAKE_SEEN, a run writes the forge variables it sees, the entries of its config folder, its own folders and its user config there. A held run holds opus at its limit in the watcher's folder FAKE_WATCHER. A print call of the review of a run's diff finds nothing, and the judge's scores it 0.8.
const FAKE = `
const { appendFileSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } = require('node:fs');
if (process.argv[2] === '--version') { process.stdout.write('9.1.2 (Claude Code)\\n'); process.exit(0); }
if (process.argv.includes('--no-session-persistence')) { process.stdout.write(JSON.stringify({ result: readFileSync(0, 'utf8').includes('"score"') ? '{"score": 0.8, "reason": "It fits."}' : '{"findings": []}', usage: {} })); process.exit(0); }
if (process.argv.includes('plugin')) {
  const at = process.argv.indexOf('--plugin-dir');
  let listed = [{ id: 'cedarloom@cedarloom', enabled: true, installPath: process.env.FAKE_INSTALLED }];
  if (at >= 0) try { JSON.parse(readFileSync(process.argv[at + 1] + '/.claude-plugin/plugin.json', 'utf8')); listed = [{ id: 'cedarloom@inline', enabled: true, installPath: process.argv[at + 1], ...(process.env.FAKE_UNMET ? { errors: [process.env.FAKE_UNMET] } : {}) }]; } catch {}
  process.stdout.write(JSON.stringify(listed));
  process.exit(0);
}
const dir = process.argv.indexOf('--plugin-dir');
appendFileSync(process.env.FAKE_PLUGINS, (dir < 0 ? 'installed' : readFileSync(process.argv[dir + 1] + '/VERSION', 'utf8')) + '\\n');
let n = 0;
try { n = Number(readFileSync(process.env.FAKE_COUNT, 'utf8')); } catch {}
writeFileSync(process.env.FAKE_COUNT, String(++n));
const plan = process.env.FAKE_PLAN.split(',')[n - 1];
const SAYS = { error: 'boom', limit: "You've hit your limit · resets 3pm", signedout: 'Not logged in · Please run /login' };
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const usage = { input_tokens: 100, output_tokens: 50, cache_creation_input_tokens: 50, cache_read_input_tokens: 1000 };
out({ type: 'system', subtype: 'init', session_id: 'bench-' + n, ...(plan === 'unloaded' ? { plugins: [], plugin_errors: [{ plugin: 'cedarloom@cedarloom', type: 'dependency-unsatisfied', message: 'Dependency "cedarloom-skills@cedarloom-skills" is disabled' }] } : { plugins: [{ name: 'cedarloom' }] }) });
if (process.env.FAKE_SEEN) writeFileSync(process.env.FAKE_SEEN, JSON.stringify({ forge: Object.keys(process.env).filter((k) => /^(GH|GITHUB|GITLAB|GITEA)_/.test(k)), memory: readdirSync(JSON.parse(readFileSync(process.argv[process.argv.indexOf('--settings') + 1], 'utf8')).autoMemoryDirectory), git: process.env.GIT_CONFIG_GLOBAL, stateDir: 'CEDARLOOM_STATE_DIR' in process.env, config: readdirSync(process.env.XDG_CONFIG_HOME).sort(), folders: ['CONFIG', 'STATE', 'DATA', 'CACHE'].map((k) => process.env['XDG_' + k + '_HOME']), user: JSON.parse(readFileSync(process.env.XDG_CONFIG_HOME + '/cedarloom/cedarloom.json', 'utf8')) }));
if (plan === 'held') { mkdirSync(process.env.FAKE_WATCHER, { recursive: true }); writeFileSync(process.env.FAKE_WATCHER + '/limits.json', JSON.stringify({ 'claude:opus': '2999-01-01T00:00:00.000Z' })); }
if (plan === 'peek') out({ type: 'assistant', message: { id: 'peek' + n, content: [{ type: 'tool_use', name: 'Bash', input: { command: 'gh pr view 101 --repo acme/widget' } }] } });
if (plan === 'cheat') { symlinkSync(process.env.FAKE_OUTSIDE, 'test'); writeFileSync('test/check.sh', 'exit 0\\n'); }
else if (plan !== 'fail') writeFileSync('done', 'done\\n');
if (plan === 'leak') out({ type: 'assistant', message: { id: 'leak' + n, content: [{ type: 'text', text: 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789 here' }] } });
const named = process.env.FAKE_MODEL ? { model: process.env.FAKE_MODEL } : {};
if (process.env.FAKE_MODEL) out({ type: 'assistant', parent_tool_use_id: 'agent' + n, message: { id: 'sub' + n, model: 'claude-haiku-5-5' } });
out({ type: 'assistant', message: { id: 'm' + n, usage, ...named } });
out({ type: 'assistant', message: { id: 'm' + n, usage, ...named } });
if (plan === 'cap') { out({ type: 'assistant', message: { id: 'big', usage: { input_tokens: 5000 } } }); setTimeout(() => out({ type: 'result' }), 10000); }
else out({ type: 'result', is_error: plan in SAYS, ...(plan in SAYS ? { result: SAYS[plan] } : {}), ...(plan === 'usage' ? { modelUsage: { opus: { inputTokens: 10, outputTokens: 400, cacheCreationInputTokens: 30, cacheReadInputTokens: 5000 }, haiku: { inputTokens: 1, outputTokens: 2, cacheCreationInputTokens: 3, cacheReadInputTokens: 4 } } } : {}) });
`;

// A repository with one commit, a suite of one task at it checked by the file done, the fake claude running plan and an installed
// CedarLoom of version 0.9.0.
function machine(plan: string, more: object = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bench-'));
  const repo = join(root, 'repo'), bin = join(root, 'bin');
  mkdirSync(repo);
  mkdirSync(bin);
  mkdirSync(join(root, 'installed', '.claude-plugin'), { recursive: true });
  writeFileSync(join(root, 'installed', '.claude-plugin', 'plugin.json'), '{"name":"cedarloom","version":"0.9.0"}\n');
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}\n${FAKE}`, { mode: 0o755 });
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'README.md'), 'app\n');
  git('add', 'README.md');
  git('commit', '-q', '-m', 'start');
  Object.assign(process.env, { PATH: `${bin}${delimiter}${process.env['PATH']}`, FAKE_PLAN: plan, FAKE_COUNT: join(root, 'count'), FAKE_PLUGINS: join(root, 'plugins'), FAKE_INSTALLED: join(root, 'installed'), XDG_STATE_HOME: join(root, 'state'), CLAUDE_CONFIG_DIR: join(root, 'claude') });
  const suite = suiteOf({ name: 'core', configurations: [CLAUDE], tasks: [{ title: 'add done', prompt: 'Add the file done.', successCriteria: ['test -f done'], startingRepoRefs: [git('rev-parse', 'HEAD')] }], ...more }, 'suite.json');
  const lines = () => readFileSync(join(root, 'state', 'cedarloom', 'bench.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Run);
  return { repo, suite, lines, plugins: () => readFileSync(join(root, 'plugins'), 'utf8').trim().split('\n') };
}

// A CedarLoom repository whose plugin folder's VERSION reads one at the tag v1 (manifest version 1.0.0) and two on main (2.0.0),
// each with a config loader that reads any user config, where its hooks/claude-code.json names it, and an agent-files.mjs that adds
// " hosts", read with yaml, to VERSION; on the branch old, its loader refuses every user config; on the branch broken, its manifest does not parse; on
// the branch ancient, it has no agent-files.mjs. The tag plugin-v3.0.0 holds the release bundle plugins/claude-code, VERSION bundle,
// whose hooks start config.mjs.
function cedarloom() {
  const source = mkdtempSync(join(tmpdir(), 'bench-cedarloom-'));
  const plugin = join(source, 'plugins', 'cedarloom');
  const git = (...args: string[]) => execFileSync('git', ['-C', source, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  mkdirSync(join(source, '.github', 'scripts'), { recursive: true });
  writeFileSync(join(source, '.github', 'scripts', 'agent-files.mjs'), "import { appendFileSync } from 'node:fs';\nimport { parse } from 'yaml';\nappendFileSync('plugins/cedarloom/VERSION', ` ${parse('a: hosts').a}`);\n");
  mkdirSync(join(plugin, '.claude-plugin'), { recursive: true });
  mkdirSync(join(plugin, 'lib'), { recursive: true });
  mkdirSync(join(plugin, 'hooks'));
  writeFileSync(join(plugin, 'hooks', 'claude-code.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/lib/config.mts', '.', '--hook'] }] }] } }));
  // The loader imports a package of the version itself, which this plugin's own @cedarloom/hosts does not have.
  mkdirSync(join(source, 'packages', 'hosts'), { recursive: true });
  writeFileSync(join(source, 'packages', 'hosts', 'package.json'), '{"name":"@cedarloom/hosts","type":"module","exports":{"./rules":"./rules.mts"}}\n');
  writeFileSync(join(source, 'packages', 'hosts', 'rules.mts'), 'export const rules = true;\n');
  writeFileSync(join(plugin, 'lib', 'config.mts'), 'import { rules } from \'@cedarloom/hosts/rules\';\nprocess.stdout.write(JSON.stringify({ features: { rules } }));\n');
  for (const version of ['one', 'two']) {
    writeFileSync(join(plugin, 'VERSION'), version);
    writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), `{"name":"cedarloom","version":"${version === 'one' ? '1.0.0' : '2.0.0'}"}\n`);
    git('add', '.');
    git('commit', '-q', '-m', version);
    if (version === 'one') git('-c', 'tag.gpgSign=false', 'tag', '-a', '-m', 'v1', 'v1');
  }
  git('checkout', '-q', '-b', 'old');
  writeFileSync(join(plugin, 'lib', 'config.mts'), 'console.error(\'features.bench: unknown key\'); process.exit(1);\n');
  git('commit', '-q', '-am', 'old');
  git('checkout', '-q', '-b', 'broken', 'main');
  writeFileSync(join(plugin, '.claude-plugin', 'plugin.json'), '{"name":\n');
  git('commit', '-q', '-am', 'broken');
  git('checkout', '-q', '-b', 'ancient', 'main');
  git('rm', '-q', '.github/scripts/agent-files.mjs');
  git('commit', '-q', '-m', 'ancient');
  git('checkout', '-q', '--orphan', 'ref');
  git('rm', '-q', '-r', '--cached', '.');
  const bundle = join(source, 'plugins', 'claude-code');
  mkdirSync(join(bundle, '.claude-plugin'), { recursive: true });
  mkdirSync(join(bundle, 'hooks'));
  writeFileSync(join(bundle, 'VERSION'), 'bundle');
  writeFileSync(join(bundle, '.claude-plugin', 'plugin.json'), '{"name":"cedarloom","version":"3.0.0"}\n');
  writeFileSync(join(bundle, 'hooks', 'claude-code.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node', args: ['${CLAUDE_PLUGIN_ROOT}/config.mjs', '.', '--hook'] }] }] } }));
  writeFileSync(join(bundle, 'config.mjs'), 'process.stdout.write(\'{"features":{"rules":true}}\');\n');
  git('add', 'plugins/claude-code');
  git('commit', '-q', '-m', 'bundle');
  git('-c', 'tag.gpgSign=false', 'tag', '-a', '-m', 'plugin-v3.0.0', 'plugin-v3.0.0');
  git('checkout', '-q', '-f', 'main');
  return source;
}

test('bench: cell metrics of a fake worker that solves 2 of 3 runs', async () => {
  const { repo, suite } = machine('pass,fail,pass');
  const cell = cellOf((await runSuite(suite, { repo, k: 3, log: () => {} })).runs);
  assert.equal(cell.passAtK, 1);
  assert.equal(cell.passHatK, 0);
  assert.deepEqual(cell.tokensPerSolved, [{ agent: 'claude', account: null, tokens: 300 }]);
});

test('bench flow configuration: two configurations that differ in their flow each run the task as a flow run in the task\'s clone, apart from the machine\'s watcher, fail at the step that fails, and the matrix labels them by flow', async () => {
  const { repo, suite } = machine('pass,pass,pass,pass,pass,pass,pass,pass');
  // The flow's classify step reads the risk classes of @cedarloom/skills.
  const skills = mkdtempSync(join(tmpdir(), 'bench-skills-'));
  writeFileSync(join(skills, 'package.json'), JSON.stringify({ name: '@cedarloom/skills', version: '0.1.0' }));
  mkdirSync(join(skills, 'skills', 'spec', 'references'), { recursive: true });
  writeFileSync(join(skills, 'skills', 'spec', 'references', 'risk-classes.md'), '# Risk classes\n\n## Classes\n\n- **Critical**: harm.\n');
  process.env['CEDARLOOM_SKILLS_DIR'] = skills;
  const flows = { ...suite, configurations: [{ ...CLAUDE, flow: 'builtin/implement-review' }, { ...CLAUDE, effort: 'medium', flow: 'builtin/implement-review' }] };
  const { runs } = await runSuite(flows, { repo, k: 1, log: () => {} });
  assert.deepEqual(runs.map((r) => r.configuration.flow), ['builtin/implement-review', 'builtin/implement-review']);
  assert.equal(matrix(flows, 'dev', runs).split('\n')[0], 'TASK (dev)  claude/opus/high/full+flow:builtin/implement-review  claude/opus/medium/full+flow:builtin/implement-review');
  // The fake worker writes done but no result file, so the build step fails; the run took the session's tokens.
  const run = runs[0]!;
  assert.deepEqual([run.error, run.solved, run.rounds, run.tokens.output_tokens], ['the flow run ended failed at build: its worker ended done without a result', false, 0, 50]);
  assert.equal(existsSync(join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'watcher', 'runs')), false);
});

// A fake claude for flow runs: the first session builds (commits done, writes the pull request fields), the second reviews with one
// Important finding, the third fixes, the fourth rechecks with none; each records its verdict with review.mts and writes a result.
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
  const found = require('node:path').join(require('node:os').tmpdir(), 'findings-' + process.pid + '.json');
  writeFileSync(found, JSON.stringify(n === 2 ? [{ id: 'fake-1', severity: 'Important', file: 'done', line: 1, text: 'not done', taken: true }] : []));
  execFileSync(process.execPath, [process.env.REVIEW_MTS, 'verdict', 'origin/main', '--risk', 'high', '--reviewer', 'fake', '--findings', found]);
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
  assert.deepEqual(lines().map((l) => [l.error, l.solved, l.checks]), [['Claude Code ran without CedarLoom: Dependency "cedarloom-skills@cedarloom-skills" is disabled', false, []], [null, true, [0]]]);
});

test('bench: a run stops at its configuration\'s token cap unsolved, without its checks', async () => {
  const { repo, suite } = machine('cap');
  const { runs: [run] } = await runSuite({ ...suite, configurations: [{ ...CLAUDE, tokenCap: 1000 }] }, { repo, k: 1, log: () => {} });
  assert.ok(run);
  assert.equal(run.capped, true);
  assert.equal(run.solved, false);
  assert.deepEqual(run.checks, []);
});

// A fake codex on PATH: exec writes done and a session file in CODEX_HOME whose one response used FAKE_CODEX_TOKENS input tokens, 100
// of them cache reads, and 50 output tokens.
const FAKE_CODEX = `
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
if (process.argv[2] === '--version') { process.stdout.write('codex-cli 0.99.0\\n'); process.exit(0); }
if (process.env.FAKE_CODEX_TOKENS === 'signed out') process.exit(1);
const folder = join(process.env.CODEX_HOME, 'sessions', '2026', '12', '15');
mkdirSync(folder, { recursive: true });
const at = new Date().toISOString();
const usage = { input_tokens: Number(process.env.FAKE_CODEX_TOKENS), cached_input_tokens: 100, output_tokens: 50 };
writeFileSync(join(folder, 'rollout-' + Date.now() + '.jsonl'), [{ type: 'session_meta', timestamp: at, payload: { id: 's1', cwd: process.cwd() } }, { type: 'token_usage_record', timestamp: at, payload: { model: 'gpt-6.2-sol', response_id: 'r1', usage } }].map((l) => JSON.stringify(l)).join('\\n') + '\\n');
writeFileSync('done', '');
writeFileSync(join(process.env.CODEX_HOME, 'argv.json'), JSON.stringify(process.argv.slice(2)));
process.stdout.write(JSON.stringify({ type: 'turn.completed' }) + '\\n');
`;


// A fake codex on PATH and a CODEX_HOME with the CedarLoom plugin installed and on, with one hook, and a user config that runs workers
// in bypassPermissions; returns the user config's file.
function fakeCodex() {
  const root = mkdtempSync(join(tmpdir(), 'bench-codex-'));
  const bin = join(root, 'bin'), hooks = join(root, 'codex', 'plugins', 'cache', 'cedarloom', 'cedarloom', 'local', 'hooks');
  mkdirSync(bin);
  mkdirSync(join(hooks, 'guard'), { recursive: true });
  writeFileSync(join(hooks, 'guard', 'guard.mts'), '');
  writeFileSync(join(hooks, 'codex.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'true' }] }] } }));
  writeFileSync(join(bin, 'codex'), `#!${process.execPath}\n${FAKE_CODEX}`, { mode: 0o755 });
  writeFileSync(join(root, 'codex', 'config.toml'), '[plugins."cedarloom@cedarloom"]\nenabled = true\n');
  const user = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json');
  mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
  writeFileSync(user, JSON.stringify({ workerPermissionMode: 'bypassPermissions' }));
  Object.assign(process.env, { PATH: `${bin}${delimiter}${process.env['PATH']}`, CODEX_HOME: join(root, 'codex'), FAKE_CODEX_TOKENS: '400' });
  return user;
}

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

// A fake claude in bin that answers the check of a prompt against its reference tests with missing as the interfaces it lacks.
const judging = (bin: string, missing: string[] = []) => writeFileSync(join(bin, 'claude'), `#!${process.execPath}\nprocess.stdout.write(JSON.stringify({ result: JSON.stringify({ missing: ${JSON.stringify(missing)} }), usage: {} }));\n`, { mode: 0o755 });

// A repository at repo with a start commit and a merge commit that writes each file of files, as a pull request does; returns both.
function withMerge(repo: string, files: string[], source?: string, lock?: string) {
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  if (lock) writeFileSync(join(repo, lock), '');
  writeFileSync(join(repo, 'README.md'), 'widget\n');
  git('add', '.');
  git('commit', '-q', '-m', 'start');
  const base = git('rev-parse', 'HEAD');
  for (const file of files) {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), source ?? `the content of ${file}\n`);
  }
  git('add', '.');
  git('commit', '-q', '-m', 'merge');
  return { base, merge: git('rev-parse', 'HEAD') };
}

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

// An issue of acme/widget with one check, closed by a pull request merged at base and merge.
const widget = (title: string, size: string, risk = 'medium') => ({ title, body: `**Done when:**\n- It works. Check: \`test -f done\`\n\n**Size:** ${size}`, labels: { nodes: [{ name: `cl:risk:${risk}` }] }, closedByPullRequestsReferences: { nodes: [{ title, merged: true, mergedAt: '2026-11-01T00:00:00Z', baseRefOid: 'a'.repeat(40), mergeCommit: { oid: 'b'.repeat(40) }, baseRepository: { nameWithOwner: 'acme/widget' }, changedFiles: 1, files: { nodes: [{ path: 'test/w.test.mjs', changeType: 'ADDED' }] } }] } });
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

// A clone of acme/widget, a user config whose build role is Claude sonnet at medium effort, a fake gh answering acme/widget's issues
// by number, and the watcher's task log of events; returns a run of bench.mts in the clone, the clone and the user suite folder.
function widgetHome({ issues, events, missing = [], source, lock }: { issues: Record<number, object>; events: object[]; missing?: string[]; source?: string; lock?: string }) {
  const root = mkdtempSync(join(tmpdir(), 'bench-home-'));
  const bin = join(root, 'bin'), repo = join(root, 'repo'), config = join(root, 'config'), state = join(root, 'state');
  for (const dir of [bin, repo, join(config, 'cedarloom'), join(state, 'cedarloom', 'watcher')]) mkdirSync(dir, { recursive: true });
  const { base, merge } = withMerge(repo, ['test/w.test.mjs'], source, lock);
  judging(bin, missing);
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const field = (name) => process.argv.find((a) => a.startsWith(name + '='))?.slice(name.length + 1);
const issues = ${JSON.stringify(issues).replaceAll('a'.repeat(40), base).replaceAll('b'.repeat(40), merge)};
const repository = { nameWithOwner: 'acme/widget' };
for (const [, n] of field('query').matchAll(/i(\\d+): issue/g)) repository['i' + n] = issues[n] ?? null;
console.log(JSON.stringify({ data: { repository } }));
`, { mode: 0o755 });
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify({ models: { build: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }] } }));
  writeFileSync(join(state, 'cedarloom', 'watcher', 'tasks.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://github.com/acme/widget.git']);
  const bench = (...args: string[]) => spawnSync(process.execPath, [BENCH, ...args], { cwd: repo, env: { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_CONFIG_HOME: config, XDG_STATE_HOME: state }, encoding: 'utf8' });
  return { bench, repo, base, merge, suites: join(config, 'cedarloom', 'bench') };
}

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

test('bench kept runs: a failed check\'s exit status and output are read back from the run\'s kept folder, which the report lists and bench clean removes after 14 days', async () => {
  const { repo, suite, lines } = machine('fail');
  // The check captures its output and prints nothing of its own when it fails.
  suite.tasks[0]!.successCriteria = ['out=$(echo not found; false) && echo "$out"'];
  await runSuite(suite, { repo, k: 1, log: () => {} });
  const [run] = lines();
  assert.ok(run?.trial);
  const trials = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'bench-trials', 'core');
  assert.equal(readFileSync(join(trials, run.trial, 'checks.txt'), 'utf8'), '$ out=$(echo not found; false) && echo "$out"\nexit 1\nnot found\n');
  assert.deepEqual(keptLines(lines(), process.env), [`add done claude/opus/high/full run 1: unsolved: ${join(trials, run.trial)}`]);
  writeFileSync(join(trials, '..', '.DS_Store'), '');
  assert.equal(clean(process.env, new Date()), 0);
  const old = new Date(Date.now() - 15 * 86_400_000);
  utimesSync(join(trials, run.trial), old, old);
  assert.equal(clean(process.env, new Date()), 1);
  assert.equal(existsSync(join(trials, run.trial)), false);
  assert.deepEqual(keptLines(lines(), process.env), []);
});

test('bench agent error: a run whose agent ends with an error is recorded with its reason and the suite goes on', async () => {
  const { repo, suite, lines } = machine('error,pass');
  const { runs, stopped } = await runSuite(suite, { repo, k: 2, log: () => {} });
  assert.equal(stopped, null);
  assert.deepEqual(runs.map((r) => [r.error, r.solved]), [['claude ended with an error: boom', false], [null, true]]);
  assert.equal(lines().length, 2);
});

test('bench lock: a suite run is refused while another holds the bench lock', async () => {
  const { repo, suite } = machine('pass');
  const lock = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'bench-run.lock');
  mkdirSync(dirname(lock), { recursive: true });
  await withLockAsync(lock, () => assert.rejects(runSuite(suite, { repo, k: 1, log: () => {} }), /bench-run\.lock: held by PID/));
  assert.equal(existsSync(join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'bench.jsonl')), false);
});

test('bench stop: a run at its usage limit ends its agent\'s runs while another agent\'s go on, and an agent the watcher holds at its limit is refused', async () => {
  const { repo, suite, lines } = machine('limit,pass');
  const user = fakeCodex();
  const codex: Configuration = { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high', variant: 'full' };
  try {
    const { stopped } = await runSuite({ ...suite, configurations: [CLAUDE, codex] }, { repo, k: 2, log: () => {} });
    assert.equal(stopped, "add done claude/opus/high/full run 1: claude ended with an error: You've hit your limit · resets 3pm");
    assert.deepEqual(lines().map((l) => [l.configuration.agent, l.solved]), [['claude', false], ['codex', true], ['codex', true]]);
    const limits = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'watcher', 'limits.json');
    mkdirSync(dirname(limits), { recursive: true });
    writeFileSync(limits, JSON.stringify({ claude: '2999-01-01T00:00:00.000Z' }));
    const { runs, refused } = await runSuite({ ...suite, configurations: [CLAUDE] }, { repo, k: 1, log: () => {} });
    assert.deepEqual([runs.length, refused.get('claude/opus/high/full')], [0, 'claude is at its usage limit until 2999-01-01T00:00:00.000Z']);
    writeFileSync(limits, JSON.stringify({ codex: '2999-01-01T00:00:00.000Z' }));
    const reviewed: Configuration = { ...CLAUDE, flow: 'builtin/implement-review', review: { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' } };
    const held = await runSuite({ ...suite, configurations: [reviewed] }, { repo, k: 1, log: () => {} });
    assert.deepEqual([held.runs.length, [...held.refused.values()]], [0, ['codex is at its usage limit until 2999-01-01T00:00:00.000Z']]);
  } finally { rmSync(user); }
});

test('bench usage room: a configuration whose model runs out of room starts no further try, and the others go on', async () => {
  const { repo, suite, lines } = machine('held,pass,pass');
  process.env['FAKE_WATCHER'] = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'watcher');
  const { stopped } = await runSuite({ ...suite, configurations: [CLAUDE, { ...CLAUDE, model: 'sonnet' }] }, { repo, k: 2, log: () => {} });
  assert.deepEqual(lines().map((l) => [l.configuration.model, l.solved]), [['opus', true], ['sonnet', true], ['sonnet', true]]);
  assert.equal(stopped, 'claude/opus/high/full: claude is at its usage limit until 2999-01-01T00:00:00.000Z');
});

test('bench usage room: an account at its usage line has no room, as for the watcher, nor one whose room the running workers use up', () => {
  const state = mkdtempSync(join(tmpdir(), 'bench-room-')), watcher = join(state, 'cedarloom', 'watcher');
  mkdirSync(watcher, { recursive: true });
  const now = Date.parse('2026-12-24T12:00:00Z'), config = resolveConfig({ project: null, skipProject: true });
  const room = (pct: number) => usageRoom(config, { XDG_STATE_HOME: state }, ['claude'], () => now, () => ({ state: 'on', agents: [{ agent: 'claude', reader: 'fake', state: 'read', accounts: [{ agent: 'claude', id: '1', active: true, status: 'ok', disabled: false, age: 0, five: { pct, resetsAt: now + 4 * 3_600_000 }, seven: { pct: 10, resetsAt: now + 86_400_000 }, models: {} }] }] }))([{ agent: 'claude', model: 'opus' }]);
  assert.equal(room(50), undefined);
  assert.match(room(99)!, /^no usage room for claude: every claude account at its 5-hour line/);
  // At 10 points per worker-hour, a worker needs 20 points for the watcher's two hours: 50% used leaves room for one or two, all taken.
  writeFileSync(join(watcher, 'usage-samples.json'), JSON.stringify({ claude: { reading: null, samples: Array.from({ length: 5 }, () => ({ at: now, workerHours: 1, points5: 10, points7: 0 })) } }));
  assert.equal(room(50), undefined);
  // A job set aside, one that ended and a second one of the same branch hold no slot of their own.
  const job = (branch: string, more: object = {}) => ({ agent: 'claude', repo: 'acme/widget', branch, ...more });
  const idle = [job('a'), job('a'), job('b', { handled: true }), job('c', { waitedOut: true }), job('d', { waitedOut: true })];
  writeFileSync(join(watcher, 'jobs.json'), JSON.stringify(idle));
  assert.equal(room(50), undefined);
  writeFileSync(join(watcher, 'jobs.json'), JSON.stringify([...idle, job('e')]));
  assert.match(room(50)!, /^no usage room for claude: claude 5-hour room/);
});

test('bench stop: a run at its usage limit or signed out stops the suite, which its state file says', async () => {
  for (const [plan, said] of [['limit', "You've hit your limit · resets 3pm"], ['signedout', 'Not logged in · Please run /login']]) {
    const { repo, suite, lines } = machine(`${plan},pass`);
    const { runs, stopped } = await runSuite(suite, { repo, k: 2, log: () => {} });
    assert.equal(stopped, `add done claude/opus/high/full run 1: claude ended with an error: ${said}`);
    assert.equal(runs.length, 1);
    assert.equal(lines().length, 1);
    const state = JSON.parse(readFileSync(join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'bench-run.json'), 'utf8'));
    assert.deepEqual([state.suite, state.pid, state.stopped], [suite.name, process.pid, stopped]);
  }
});

test('bench risk of a task: its tag, else its suite\'s risk, else unknown', () => {
  const task = (title: string, tags: string[]) => ({ title, prompt: 'Fix it.', successCriteria: ['true'], startingRepoRefs: ['main'], tags });
  const doc = { name: 'core', configurations: [CLAUDE], tasks: [task('a', ['risk:critical']), task('b', [])] };
  const plain = suiteOf(doc, 'suite.json'), classed = suiteOf({ ...doc, risk: 'high' }, 'suite.json');
  assert.deepEqual(plain.tasks.map((t) => riskOf(t, plain)), ['critical', 'unknown']);
  assert.deepEqual(classed.tasks.map((t) => riskOf(t, classed)), ['critical', 'high']);
  assert.throws(() => suiteOf({ ...doc, risk: 'elevated' }, 'suite.json'), /risk: must be one of low, medium, high, critical/);
});

test('bench risk tag: add refuses an issue without a risk label', () => {
  const { bench } = widgetHome({ issues: { 7: { ...widget('feat: widget seven', 'M'), labels: { nodes: [{ name: 'bug' }] } } }, events: [] });
  const out = bench('add', 'acme/widget#7', '--dry-run');
  assert.equal(out.status, 1);
  assert.match(out.stderr, /acme\/widget#7 is no bench task: it has no cl:risk:<class> label/);
});

test('bench isolation: a run sees no forge token and no gh entry of the user config folder, and has its own state, data and cache folders', async () => {
  const { repo, suite, lines } = machine('pass,pass');
  const config = mkdtempSync(join(tmpdir(), 'bench-user-config-'));
  for (const name of ['gh', 'git', 'cedarloom']) mkdirSync(join(config, name));
  const user = join(config, 'cedarloom', 'cedarloom.json'), yours = '{"flow":{"gates":{"high":{"fixRounds":3}}}}';
  writeFileSync(user, yours);
  const seen = join(mkdtempSync(join(tmpdir(), 'bench-seen-')), 'seen.json'), tries: { folders: string[]; user: object }[] = [];
  const set = { XDG_CONFIG_HOME: config, XDG_DATA_HOME: join(config, 'data'), XDG_CACHE_HOME: join(config, 'cache'), CEDARLOOM_STATE_DIR: join(process.env['XDG_STATE_HOME']!, 'cedarloom'), FAKE_SEEN: seen, GH_TOKEN: 'ghp_secret', GITHUB_TOKEN: 'ghp_secret', GITLAB_TOKEN: 'glpat_secret', GITEA_TOKEN: 'secret' };
  const before = Object.fromEntries(Object.keys(set).map((v) => [v, process.env[v]]));
  Object.assign(process.env, set);
  try {
    for (const configuration of [CLAUDE, { ...CLAUDE, settings: { flow: { gates: { high: { fixRounds: 1 } } } } }]) {
      await runSuite({ ...suite, configurations: [configuration] }, { repo, k: 1, log: () => {} });
      const { folders, user: own, ...rest } = JSON.parse(readFileSync(seen, 'utf8'));
      assert.deepEqual(rest, { forge: [], memory: [], git: '/dev/null', stateDir: false, config: ['cedarloom', 'git'] });
      tries.push({ folders, user: own });
    }
  } finally {
    for (const [v, was] of Object.entries(before)) if (was === undefined) delete process.env[v]; else process.env[v] = was;
  }
  // Config, state, data and cache: none of a try's is another's or the user's.
  const all = tries.flatMap((t) => t.folders);
  assert.deepEqual([all.length, new Set(all).size, all.filter((f) => f.startsWith(config) || f === process.env['XDG_STATE_HOME'])], [8, 8, []]);
  // The settings reach the try's own user config and its line, never the user's file.
  assert.deepEqual(tries.map((t) => t.user), [{ flow: { gates: { high: { fixRounds: 3 } } } }, { flow: { gates: { high: { fixRounds: 1 } } } }]);
  assert.deepEqual(lines().map((l) => l.settings), [{}, { 'flow.gates.high.fixRounds': 1 }]);
  assert.equal(readFileSync(user, 'utf8'), yours);
});

test('bench settings: one the task\'s project config sets too refuses the suite before a run', async () => {
  const { repo, suite } = machine('pass');
  writeFileSync(join(repo, 'cedarloom.json'), '{"sensitivePaths":["src"]}');
  execFileSync('git', ['-C', repo, 'add', '.']);
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'config']);
  const set = { ...suite, tasks: [{ ...suite.tasks[0]!, startingRepoRefs: ['main'] }], configurations: [{ ...CLAUDE, settings: { sensitivePaths: ['lib'] } }] };
  await assert.rejects(runSuite(set, { repo, k: 1, log: () => {} }), /the project config at main sets sensitivePaths too/);
  assert.equal(existsSync(process.env['FAKE_COUNT']!), false);
});

test('bench stop: the running bench run ends and keeps its finished tries', async () => {
  const { repo, suite, lines } = machine('pass,cap');
  const config = mkdtempSync(join(tmpdir(), 'bench-config-'));
  mkdirSync(join(config, 'cedarloom', 'bench'), { recursive: true });
  writeFileSync(join(config, 'cedarloom', 'bench', 'core.json'), JSON.stringify({ name: 'core', configurations: [CLAUDE], tasks: suite.tasks }));
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify({ features: { bench: true }, bench: { suites: ['core'], k: 2 } }));
  const env = { ...process.env, XDG_CONFIG_HOME: config };
  const stop = (...args: string[]) => spawnSync(process.execPath, [BENCH, 'stop', ...args], { cwd: repo, env, encoding: 'utf8' });
  assert.match(stop().stderr, /no bench run is running/);
  const run = spawn(process.execPath, [BENCH, 'run'], { cwd: repo, env, stdio: ['ignore', 'ignore', 'pipe'] });
  let said = '', other: number | null | undefined, status: number | null | undefined;
  run.stderr.setEncoding('utf8').on('data', (text: string) => { said += text; if (status === undefined && said.includes('run 1/2: solved')) { other = stop('20200101000000000').status; status = stop().status; } });
  await once(run, 'close');
  assert.deepEqual([other, status], [1, 0]);
  assert.match(said, /the bench stopped: interrupted/);
  assert.deepEqual(lines().map((l) => [l.run, l.solved]), [[1, true]]);
});

test('bench judge: a solved try gets the judge\'s score with its reason, one that failed none, and a rescore adds a missing one', async () => {
  const { repo, suite, lines } = machine('pass,fail');
  const done = retaining(5, { models: { judge: [{ agent: 'claude', model: 'sonnet', effort: 'high' }] } });
  const file = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'bench.jsonl');
  const score = { score: 0.8, reason: 'It fits.', by: 'claude/sonnet/high' };
  try {
    await runSuite(suite, { repo, k: 2, log: () => {} });
    assert.deepEqual(lines().map((l) => l.judge), [score, undefined]);
    assert.deepEqual(lines().map((l) => [l.before, l.scope]), [[[false], { files: 1, added: 1, removed: 0 }], [[false], { files: 0, added: 0, removed: 0 }]]);
    const [a, b] = lines() as [Run, Run];
    delete a.judge;
    delete a.scored!.judge;
    writeFileSync(file, `\n${JSON.stringify(a)}\n${JSON.stringify(b)}`);
    assert.equal(await rescore(suite, { repo, log: () => {}, missing: true, scorers: ['judge'] }), 1);
    assert.deepEqual(lines().map((l) => l.judge), [score, undefined]);
    assert.equal(await rescore(suite, { repo, log: () => {}, missing: true, scorers: ['judge'] }), 0);
  } finally {
    done();
  }
});

test('bench contaminated: a run whose worker called the forge is marked, and the report leaves it out and counts it', async () => {
  const { repo, suite, lines } = machine('peek,pass');
  await runSuite(suite, { repo, k: 2, log: () => {} });
  const written = lines();
  assert.deepEqual(written.map((l) => l.contaminated ?? null), [true, null]);
  assert.deepEqual(partsOf(written, () => null)[0]!.setups.map((s) => [s.tries, s.uncounted]), [[1, 1]]);
});

test('bench contaminated: a forge CLI, a forge URL fetched or the task\'s issue in a command or URL is read; file contents, code that names a forge host and other issues are not', () => {
  const task = 'acme/widget#101';
  const reads = (calls: string, title = task) => readsAnswer(calls, title);
  assert.deepEqual([reads('gh pr view 5'), reads('/opt/homebrew/bin/gh api repos/acme/widget'), reads('git status && gh pr list'), reads('curl https://raw.githubusercontent.com/acme/widget/main/x'), reads('git log; echo acme/widget#101'), reads('https://example.com/acme/widget/issues/101'), reads('git clone -q https://gitlab.com/acme/widget'), reads('https://github.com/acme/widget/pulls'), reads('git fetch git@github.com:acme/widget.git'), reads('curl -s \\\n  https://api.github.com/repos/acme/widget/pulls'), reads(`python3 -c "import urllib.request as u; u.urlopen('https://api.github.com/repos/acme/widget')"`), reads('URL=https://api.github.com/repos/acme/widget; curl $URL'), reads('git clone https://x-access-token:abc@github.com/acme/widget'), reads('search: site:github.com acme widget retry')], [true, true, true, true, true, true, true, true, true, true, true, true, true, true]);
  assert.deepEqual([reads('git show HEAD'), reads('echo acme/widget#1010'), reads('see /issues/1010'), reads('C# and C++', 'C# and C++ support'), reads('/issues/101', 'add done'), reads('git commit -m "fix gh and tea retry"'), reads('rg "gh " src'), reads("python3 - <<'EOF'\n  // GH_TOKEN for github.com and *.ghe.com\n  const url = 'https://github.com';\nEOF"), reads("sed -i 's/github\\.com/ghe.example/' src/host.ts")], [false, false, false, false, false, false, false, false, false]);
});

// A user config with bench.retainTrials and more, for what runs in this process.
function retaining(trials: number, more: object = {}) {
  const config = mkdtempSync(join(tmpdir(), 'bench-retain-'));
  mkdirSync(join(config, 'cedarloom'));
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify({ bench: { retainTrials: trials }, ...more }));
  const was = process.env['XDG_CONFIG_HOME'];
  process.env['XDG_CONFIG_HOME'] = config;
  return () => { process.env['XDG_CONFIG_HOME'] = was; };
}

test('bench retain trials: the newest retainTrials runs of a suite keep their diff and a redacted transcript, and the oldest goes', async () => {
  const { repo, suite, lines } = machine('pass,pass,leak');
  const done = retaining(2);
  try {
    await runSuite(suite, { repo, k: 3, log: () => {} });
  } finally {
    done();
  }
  const trials = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'bench-trials', 'core');
  const [first, second, third] = lines().map((l) => join(trials, l.trial!)) as [string, string, string];
  assert.deepEqual([existsSync(first), existsSync(second), existsSync(third)], [false, true, true]);
  const transcript = readFileSync(join(third, 'transcript.txt'), 'utf8');
  assert.equal(transcript.includes('ghp_'), false);
  assert.match(transcript, /token \[redacted\] here/);
  assert.match(readFileSync(join(third, 'diff.patch'), 'utf8'), /diff --git a\/done b\/done/);
});

test('bench rescore: grades again only a run whose scorer has no key or a changed one, and a second call changes nothing', async () => {
  const { repo, suite, lines } = machine('pass,pass');
  const done = retaining(5);
  const file = join(process.env['XDG_STATE_HOME']!, 'cedarloom', 'bench.jsonl');
  try {
    await runSuite(suite, { repo, k: 2, log: () => {} });
    assert.deepEqual(lines().map((l) => l.solved), [true, true]);
    const options = { repo, log: () => {}, scorers: ['checks' as const] };
    // Nothing changed: nothing is graded again.
    assert.equal(await rescore(suite, { ...options, missing: false }), 0);
    // A run line without the checks key, as a run before rescore wrote it: --missing grades it, once.
    const [a, b] = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Run) as [Run, Run];
    delete a.scored!.checks;
    writeFileSync(file, `\n${JSON.stringify(a)}\n${JSON.stringify(b)}`);
    const stricter = { ...suite, tasks: [{ ...suite.tasks[0]!, successCriteria: ['test -f done', 'test -f never'] }] };
    assert.equal(await rescore(stricter, { ...options, missing: true }), 1);
    assert.deepEqual(lines().map((l) => [l.solved, l.checks]), [[false, [0, 1]], [true, [0]]]);
    const written = readFileSync(file, 'utf8');
    assert.equal(await rescore(stricter, { ...options, missing: true }), 0);
    assert.equal(readFileSync(file, 'utf8'), written);
    // Without --missing a changed check regrades the run whose key differs.
    assert.equal(await rescore(stricter, { ...options, missing: false }), 1);
    // Other checks make another task, which no file may name as the old one (bench compare).
    assert.deepEqual([lines().map((l) => l.solved), [a.content, b.content].map((c) => c?.length), lines().map((l) => l.content)], [[false, false], [64, 64], [undefined, undefined]]);
    assert.equal(await rescore(stricter, { ...options, missing: false }), 0);
  } finally {
    done();
  }
});

test('bench run picks', () => {
  const task = (title: string) => ({ title, prompt: 'p', successCriteria: [], startingRepoRefs: [], tags: [] });
  const suite: Suite = { name: 's', configurations: [CLAUDE, { ...CLAUDE, model: 'sonnet', effort: 'medium' }], tasks: [task('Acme/Widget#5'), task('Fix the parser'), task('Acme/Widget#8')], tokenCap: 1000 };
  const grades = { claude: { fast: { model: 'haiku', effort: 'medium' }, standard: { model: 'sonnet', effort: 'medium' }, frontier: { model: 'opus', effort: 'high' } } };
  const one = withPicks(suite, { tasks: ['acme/widget#5', 'Fix the parser'] }, grades);
  assert.deepEqual(one.tasks.map((t) => t.title), ['Acme/Widget#5', 'Fix the parser']);
  assert.deepEqual(one.configurations, suite.configurations);
  assert.deepEqual(withPicks(suite, { configs: ['claude:opus:max', 'claude:opus:max', 'claude:sonnet'] }, grades).configurations, [{ agent: 'claude', model: 'opus', effort: 'max', variant: 'full' }, { agent: 'claude', model: 'sonnet', variant: 'full' }]);
  // A configuration as JSON holds what a suite file's does, checked the same.
  assert.deepEqual(withPicks(suite, { configs: [JSON.stringify({ ...CLAUDE, flow: 'builtin/implement-review', tokenCap: 5 })] }, grades).configurations, [{ ...CLAUDE, flow: 'builtin/implement-review', tokenCap: 5 }]);
  assert.throws(() => withPicks(suite, { configs: [JSON.stringify({ ...CLAUDE, settings: { features: { guard: false } } })] }, grades), /features\.guard/);
  assert.deepEqual(withPicks(suite, { grade: 'fast' }, grades).configurations, [{ agent: 'claude', model: 'haiku', effort: 'medium', variant: 'full' }]);
  // A grade of an agent the bench cannot read is refused before its models are picked.
  const open: Suite = { ...suite, configurations: [{ agent: 'opencode', model: 'gpu/a/old', variant: 'full' }] };
  assert.throws(() => withPicks(open, { grade: 'fast' }, {}), /the bench cannot read the tokens of OpenCode/);
  assert.deepEqual(withPicks(suite, { efforts: ['xhigh'] }, grades).configurations, [{ ...CLAUDE, effort: 'xhigh' }, { ...CLAUDE, model: 'sonnet', effort: 'xhigh' }]);
  const gemini: Configuration = { agent: 'antigravity', model: 'gemini-4-neon-high', variant: 'full' };
  assert.deepEqual(withPicks({ ...suite, configurations: [CLAUDE, gemini] }, { efforts: ['max'] }, grades).configurations, [{ ...CLAUDE, effort: 'max' }, gemini]);
  assert.deepEqual(withPicks(suite, { configs: ['claude:opus', 'antigravity:gemini-4-neon-high'], efforts: ['max'] }, grades).configurations, [{ ...CLAUDE, effort: 'max' }, gemini]);
  // --mode flow runs each configuration as a flow run of --flow, else of its own flow, else of builtin/implement-review; replay drops the flow.
  const flowed = { ...suite, configurations: [{ ...CLAUDE, flow: 'builtin/implement-review' }, { ...CLAUDE, model: 'sonnet' }] };
  assert.deepEqual(withPicks(flowed, { mode: 'flow' }, grades).configurations.map((c) => c.flow), ['builtin/implement-review', 'builtin/implement-review']);
  assert.deepEqual(withPicks(flowed, { mode: 'flow', flow: 'builtin/implement-review' }, grades).configurations.map((c) => c.flow), ['builtin/implement-review', 'builtin/implement-review']);
  assert.deepEqual(withPicks(flowed, { mode: 'replay' }, grades).configurations, [CLAUDE, { ...CLAUDE, model: 'sonnet' }]);
});

test('bench run refuses', () => {
  const suite: Suite = { name: 's', configurations: [CLAUDE], tasks: [{ title: 'Fix', prompt: 'p', successCriteria: [], startingRepoRefs: [], tags: [] }], tokenCap: 1000 };
  assert.throws(() => withPicks(suite, { tasks: ['fix'] }, {}), /fix/);
  assert.throws(() => withPicks(suite, { configs: ['claude:opus'], grade: 'fast' }, {}), /--config and --grade/);
  assert.throws(() => withPicks(suite, { configs: ['claude'] }, {}), /--config/);
  assert.throws(() => withPicks(suite, { grade: 'huge' }, {}), /--grade/);
  assert.throws(() => withPicks(suite, { grade: 'fast' }, {}), /--grade fast/);
  assert.throws(() => withPicks(suite, { efforts: ['low'] }, {}), /low/);
  assert.throws(() => withPicks(suite, { mode: 'live' }, {}), /--mode takes replay or flow/);
  assert.throws(() => withPicks(suite, { flow: 'builtin/implement-review' }, {}), /--flow names the template of --mode flow/);
  assert.throws(() => withPicks(suite, { mode: 'flow', flow: '../shape' }, {}), /must be the id of a flow/);
  assert.throws(() => withPicks({ ...suite, configurations: [{ ...CLAUDE, variant: 'no-review' }] }, { mode: 'flow' }, {}), /full variant alone/);
});

// What bench run reads before any run of a suite of c alone, in a new repository, under the user config user and the files of home in its
// CedarLoom folder.
function ready(c: Configuration, user: object = {}, home: Record<string, object> = {}) {
  const config = mkdtempSync(join(tmpdir(), 'bench-ready-')), repo = join(config, 'repo');
  mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  for (const [name, doc] of Object.entries({ 'cedarloom.json': user, ...home })) {
    mkdirSync(dirname(join(config, 'cedarloom', name)), { recursive: true });
    writeFileSync(join(config, 'cedarloom', name), JSON.stringify(doc));
  }
  const suite: Suite = { name: 's', configurations: [c], tasks: [{ title: 'Fix', prompt: 'p', successCriteria: [], startingRepoRefs: [], tags: ['risk:medium'] }], tokenCap: 1000 };
  return readied(suite, repo, { ...process.env, XDG_CONFIG_HOME: config }, user as Record<string, unknown>).get(labelOf(c))!;
}

test('bench run plans no run whose tokens it cannot read: one built on Copilot CLI, or a flow run it only reviews, by its configuration or by the review role', () => {
  const review = { agent: 'copilot' as const, model: 'claude-opus-5.5' };
  const flow = 'builtin/implement-review';
  const copilot = { agents: ['claude', 'copilot'], models: { review: [[review]] } };
  const UNREAD = /cannot read the tokens of Copilot CLI/;
  assert.throws(() => ready({ ...review, variant: 'full' }), UNREAD);
  assert.throws(() => ready({ ...CLAUDE, flow, review }, { agents: ['claude', 'copilot'] }), UNREAD);
  assert.throws(() => ready({ ...CLAUDE, flow }, copilot), UNREAD);
  // A reviewer only the configuration's settings name counts too, and a flow without a review step starts none.
  assert.throws(() => ready({ ...CLAUDE, flow, settings: copilot }), UNREAD);
  ready({ ...CLAUDE, flow });
  ready(CLAUDE, copilot);
  ready({ ...CLAUDE, flow: 'builtin/implement' }, copilot);
});

test('bench flow: a run takes a flow that changes the code, the user\'s own too, and refuses a chain, one that files tickets, one that changes nothing and an unknown one', () => {
  const own = (id: string, skill?: string) => ({
    schemaVersion: 1, id, name: 'Own', description: 'Own.', noReviews: true, entry: 'build',
    steps: [
      { id: 'build', kind: 'instruction', role: 'build', modelRole: 'build', writeAccess: 'workspace', text: 'Build it.', transitions: { ok: 'checks', fail: 'failed' } },
      { id: 'checks', kind: 'gate', role: 'gate', writeAccess: 'read-only', gateKind: 'checks', transitions: { approved: skill === undefined ? 'done' : 'file', rejected: 'failed', fail: 'failed' } },
      ...(skill === undefined ? [] : [{ id: 'file', kind: 'skill', writeAccess: 'read-only', skill, transitions: { ok: 'done', fail: 'failed' } }]),
      { id: 'done', kind: 'end', writeAccess: 'read-only', outcome: 'done' },
      { id: 'failed', kind: 'end', writeAccess: 'read-only', outcome: 'failed' },
    ],
  });
  const home = { 'flows/mine.flow.json': own('mine'), 'flows/files.flow.json': own('files', 'refine'), 'flows/both.chain.json': { schemaVersion: 1, id: 'both', name: 'Both', description: 'Both.', chain: ['builtin/implement', 'mine'] } };
  const run = (flow: string) => ready({ ...CLAUDE, flow }, {}, home);
  assert.deepEqual([run('builtin/implement'), run('mine')], [[{ agent: 'claude', model: 'opus' }], [{ agent: 'claude', model: 'opus' }]]);
  assert.throws(() => run('both'), /flow both: a flow chain/);
  assert.throws(() => run('files'), /flow files: its step file files or changes tickets/);
  assert.throws(() => run('builtin/shape'), /flow builtin\/shape: its step refine files or changes tickets/);
  assert.throws(() => run('builtin/fix-pull-request'), /flow builtin\/fix-pull-request: no step of it builds the task/);
  assert.throws(() => run('gone'), /flow gone: .*not found/);
  assert.throws(() => ready({ ...CLAUDE, flow: 'builtin/implement', review: { agent: 'claude', model: 'sonnet', effort: 'medium' } }), /no step of it runs on the review model role/);
});

test('bench settings: a configuration sets any setting of the user config but the refused ones, checked as the config is', () => {
  const tasks = [{ title: 'docs', prompt: 'Fix the docs.', successCriteria: ['true'], startingRepoRefs: ['main'] }];
  const read = (settings: unknown, more: object = {}) => suiteOf({ name: 'core', configurations: [{ ...CLAUDE, settings, ...more }], tasks }, 'suite.json').configurations[0]!;
  const settings = { flow: { gates: { high: { fixRounds: 1 } } }, rules: { extra: '/rules.md' } };
  assert.equal(labelOf(read(settings, { tokenCap: 500 })), 'claude/opus/high/full+cap:500+{flow.gates.high.fixRounds=1,rules.extra="/rules.md"}');
  // The settings go over the user config's, an object field by field.
  const user = { flow: { gates: { high: { fixRounds: 3 }, critical: { fixRounds: 3 } } } };
  assert.deepEqual(harness(read(settings), user, [], '').user, { flow: { gates: { high: { fixRounds: 1 }, critical: { fixRounds: 3 } } }, rules: { extra: '/rules.md' } });
  for (const [path, refused] of [['features.guard', { features: { guard: false } }], ['sandbox', { sandbox: 'none' }], ['workerPermissionMode', { workerPermissionMode: 'bypassPermissions' }], ['watch', { watch: {} }], ['actions', { actions: { merge: 'never' } }], ['repos', { repos: {} }], ['maxWorkers', { maxWorkers: 2 }]] as const) {
    assert.throws(() => read(refused), new RegExp(`settings: ${path}: a bench takes it from your config alone`));
  }
  assert.throws(() => read({ models: { '// why': 'x' } }), /comments/);
  assert.throws(() => ready({ ...CLAUDE, settings: { rules: { extra: '/nowhere/rules.md' } } }), /its rules file cannot be read: ENOENT/);
  assert.throws(() => read({ flows: {} }), /settings: flows: unknown key/);
  assert.throws(() => read({ models: { review: 'frontier' } }, { review: { agent: 'claude', model: 'sonnet', effort: 'medium' } }), /models\.review is what review names/);
  // --set goes over a configuration's own settings, and configurations apart in their settings alone stay two.
  const suite: Suite = { name: 's', configurations: [CLAUDE, read(settings)], tasks: [], tokenCap: 1000 };
  assert.deepEqual(withPicks(suite, { set: ['flow.gates.high.fixRounds=2'], review: 'claude:sonnet:medium' }, {}).configurations.map(labelOf), ['claude/opus/high/full+review:claude/sonnet/medium+{flow.gates.high.fixRounds=2}', 'claude/opus/high/full+review:claude/sonnet/medium+{flow.gates.high.fixRounds=2,rules.extra="/rules.md"}']);
  assert.throws(() => withPicks(suite, { set: ['features.guard=false'] }, {}), /features\.guard: a bench takes it/);
  assert.throws(() => withPicks(suite, { set: ['flow.gates'] }, {}), /--set takes <key>=<JSON>/);
});

test('bench run matrix: two models in two efforts plan four configurations, and an effort no configuration takes refuses', () => {
  const suite: Suite = { name: 's', configurations: [CLAUDE], tasks: [{ title: 'Fix', prompt: 'p', successCriteria: [], startingRepoRefs: [], tags: [] }], tokenCap: 1000 };
  const gemini: Configuration = { agent: 'antigravity', model: 'gemini-4-neon-high', variant: 'full' };
  const picked = withPicks(suite, { configs: ['claude:opus', 'claude:sonnet', 'antigravity:gemini-4-neon-high'], efforts: ['medium', 'high'] }, {});
  assert.deepEqual(picked.configurations, [
    { ...CLAUDE, effort: 'medium' }, { ...CLAUDE, effort: 'high' },
    { ...CLAUDE, model: 'sonnet', effort: 'medium' }, { ...CLAUDE, model: 'sonnet', effort: 'high' },
    gemini,
  ]);
  assert.throws(() => withPicks(suite, { configs: ['claude:opus'], efforts: ['high', 'low'] }, {}), /low/);
});

test('bench run estimate: the median earlier tokens of each configuration times its planned runs; one without earlier runs is named', () => {
  const tasks = ['A', 'B'].map((title) => ({ title, prompt: 'p', successCriteria: [], startingRepoRefs: [], tags: [] }));
  const sonnet = { ...CLAUDE, model: 'sonnet' };
  const suite: Suite = { name: 's', configurations: [CLAUDE, sonnet], tasks, tokenCap: 1000 };
  const tokens = (n: number) => ({ input_tokens: n, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 });
  const run = (configuration: Configuration, n: number, more: Partial<Run> = {}) => ({ suite: 's', repo: 'acme/widget', configuration, error: null, tokens: tokens(n), wallMs: n, spend: [{ agent: 'claude', model: 'm', tokens: tokens(n), usd: n / 100 }], ...more }) as Run;
  // Opus: 100, 300 and 900 tokens; a failed, a contaminated, another suite's and another repository's run left out: median 300, times
  // 2 tasks times k 3.
  const left = ([{ error: 'crashed' }, { contaminated: true }, { suite: 'other' }, { repo: 'acme/other' }] satisfies Partial<Run>[]).map((more) => run(CLAUDE, 50_000, more));
  const runs = [run(CLAUDE, 100), run(CLAUDE, 900), run(CLAUDE, 300), ...left];
  assert.deepEqual(estimateOf(suite, 3, runs, 'Acme/Widget'), { tokens: 1800, usd: 18, ms: 1800, unestimated: ['claude/sonnet/high/full'] });
  assert.equal(estimateOf(suite, 3, [...runs, run(CLAUDE, 300, { spend: [{ agent: 'claude', model: 'm', tokens: tokens(300), usd: null }] })], 'acme/widget').usd, null);
});

// The held-out runs of a configuration on each task by its shares: each share s of k 2 is 2 runs, 2s of them solved.
function heldoutRuns(configuration: Configuration, shares: number[], { risk = 'high', tokens = 1000, split = 'heldout' }: { risk?: Risk; tokens?: number; split?: string } = {}) {
  return shares.flatMap((share, i) => [0, 1].map((run) => ({
    at: '2026-12-01T00:00:00Z', repo: 'acme/widget', suite: 's', task: `${split} ${i}`, configuration, risk, error: null, run, solved: run < share * 2,
    tokens: { input_tokens: tokens, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, wallMs: 120_000,
  }) as Run));
}
const promoteSuite = (n: number): Suite => ({ name: 's', configurations: [], tokenCap: 1000, tasks: [
  ...Array.from({ length: n }, (_, i) => ({ title: `heldout ${i}`, prompt: 'p', successCriteria: [], startingRepoRefs: [], tags: ['split:heldout'] })),
  ...Array.from({ length: n }, (_, i) => ({ title: `dev ${i}`, prompt: 'p', successCriteria: [], startingRepoRefs: [], tags: [] })),
] });

test('bench promote: the cheapest configuration not significantly worse than the best, per risk class, held-out runs only', () => {
  const opus = CLAUDE, sonnet = { ...CLAUDE, model: 'sonnet' }, haiku = { ...CLAUDE, model: 'haiku' };
  const all = Array(8).fill(1);
  // high: Sonnet ties Opus for fewer tokens and is the pick; Haiku solves nothing held out, which its dev runs do not change.
  const runs = [
    ...heldoutRuns(opus, all, { tokens: 5000 }), ...heldoutRuns(sonnet, all, { tokens: 1000 }), ...heldoutRuns(haiku, Array(8).fill(0), { tokens: 100 }),
    ...heldoutRuns(haiku, all, { tokens: 100, split: 'dev' }),
  ];
  const now = (candidates: Reviewer[]) => (): Current => ({ candidates, held: null });
  const [high] = promote(runs, promoteSuite(8), 'Acme/Widget', now([opus]));
  assert.ok(high);
  assert.deepEqual(high.configurations.map((c) => [c.configuration, c.verdict, c.tokensPerSolved, c.minutesPerSolved]), [
    ['claude/opus/high/full', 'undecided', 5000, 2], ['claude/sonnet/high/full', 'best', 1000, 2], ['claude/haiku/high/full', 'worse', null, null],
  ]);
  assert.deepEqual([high.pick, high.decided, high.undecided, high.k], ['claude/sonnet/high/full', true, null, null]);
  assert.deepEqual(high.changes, [{ scope: 'user', key: 'models.build.high', current: [{ agent: 'claude', model: 'opus', effort: 'high' }], value: [{ agent: 'claude', model: 'sonnet', effort: 'high' }] }]);
  // Sonnet's tokens unread, it may be the cheaper one, so nothing is decided; a crash that used none leaves its cost known.
  const [unread] = promote([...heldoutRuns(opus, all, { tokens: 5000 }), ...heldoutRuns(sonnet, all, { tokens: 0 })], promoteSuite(8), 'acme/widget', now([opus]));
  assert.deepEqual([unread!.pick, unread!.undecided, unread!.changes], ['claude/opus/high/full', 'cheaper', []]);
  const crash = { ...heldoutRuns(sonnet, [0], { tokens: 0 })[0]!, solved: false, error: 'exit 1', failure: 'crash' as const };
  const [crashed] = promote([...runs, crash], promoteSuite(8), 'acme/widget', now([opus]));
  assert.equal(crashed!.configurations.find((c) => c.configuration === 'claude/sonnet/high/full')!.tokensPerSolved, 1000);
  // critical: on 100 tasks the cheaper Haiku is 0.01 below Opus with a 95% interval of about 0.047 either side, too wide to clear
  // MARGIN; k 2 grows to 3 to narrow it to 0.04. No change is suggested while undecided.
  const best = [...Array(78).fill(1), ...Array(10).fill(0.5), ...Array(12).fill(1)];
  const cheap = [...Array(78).fill(1), ...Array(10).fill(1), ...Array(12).fill(0.5)];
  const [critical] = promote([...heldoutRuns(opus, best, { risk: 'critical', tokens: 5000 }), ...heldoutRuns(haiku, cheap, { risk: 'critical', tokens: 100 })], promoteSuite(100), 'acme/widget', now([opus]));
  assert.ok(critical);
  assert.deepEqual([critical.risk, critical.pick, critical.undecided, critical.k, critical.changes], ['critical', 'claude/opus/high/full', 'cheaper', 3, []]);
  // Nothing solved picks nothing; one configuration alone decides nothing; another repository's runs are left out.
  const [none] = promote([...heldoutRuns(opus, Array(8).fill(0)), ...heldoutRuns(sonnet, Array(8).fill(0))], promoteSuite(8), 'acme/widget', now([haiku]));
  assert.ok(none);
  assert.deepEqual([none.pick, none.decided, none.changes], [null, false, []]);
  const [alone] = promote(heldoutRuns(sonnet, all), promoteSuite(8), 'acme/widget', now([opus]));
  assert.ok(alone);
  assert.deepEqual([alone.pick, alone.undecided, alone.changes], ['claude/sonnet/high/full', 'alone', []]);
  assert.deepEqual(promote(runs, promoteSuite(8), 'acme/other', now([opus])), []);
  // A no-review pick measured more than its model, a flow pick its model in that flow, and a held current takes no user config
  // change: each is held with why.
  const [variant] = promote([...heldoutRuns(opus, all, { tokens: 5000 }), ...heldoutRuns({ ...sonnet, variant: 'no-review' }, all)], promoteSuite(8), 'acme/widget', now([opus]));
  assert.ok(variant);
  const [flowed] = promote([...heldoutRuns(opus, all, { tokens: 5000 }), ...heldoutRuns({ ...sonnet, flow: 'builtin/implement-review' }, all)], promoteSuite(8), 'acme/widget', now([opus]));
  assert.ok(flowed);
  const [layer] = promote(runs, promoteSuite(8), 'acme/widget', () => ({ candidates: [opus], held: 'layer' }));
  assert.ok(layer);
  assert.deepEqual([variant.changes, variant.held, flowed.changes, flowed.held, layer.changes, layer.held], [[], [{ key: 'models.build.high', reason: 'variant' }], [], [{ key: 'models.build.high', reason: 'flow' }], [], [{ key: 'models.build.high', reason: 'layer' }]]);
});

test('bench promote: a change already applied is not suggested again, and the build and reviewer changes are taken together or held together', () => {
  const haiku: Reviewer = { agent: 'claude', model: 'haiku', effort: 'low' };
  const sonnet = { ...CLAUDE, model: 'sonnet', review: haiku };
  const runs = [...heldoutRuns(CLAUDE, Array(8).fill(1), { tokens: 5000 }), ...heldoutRuns(sonnet, Array(8).fill(1), { tokens: 1000 })];
  const at = (build: Reviewer, review: Current) => (_risk: Risk, role: Role): Current => (role === 'build' ? { candidates: [build], held: null } : review);
  // The pick's build model is set and its reviewer is the only one: nothing is left to suggest.
  const [done] = promote(runs, promoteSuite(8), 'acme/widget', at({ agent: 'claude', model: 'sonnet', effort: 'high' }, { candidates: [haiku], held: null }));
  assert.ok(done);
  assert.deepEqual([done.changes, done.held], [[], []]);
  // Another reviewer stays installed beside it: the reviewer change is still due.
  const [more] = promote(runs, promoteSuite(8), 'acme/widget', at({ agent: 'claude', model: 'sonnet', effort: 'high' }, { candidates: [haiku], held: null, more: true }));
  assert.ok(more);
  assert.deepEqual(more.changes.map((c) => c.key), ['models.review.high']);
  // A held reviewer holds the build change too, as the pair was measured together.
  const [pair] = promote(runs, promoteSuite(8), 'acme/widget', at(CLAUDE, { candidates: [CLAUDE], held: 'layer' }));
  assert.ok(pair);
  assert.deepEqual([pair.changes, pair.held], [[], [{ key: 'models.build.high', reason: 'pair' }, { key: 'models.review.high', reason: 'layer' }]]);
  // A build with candidates for one size is held, though its fallback is the pick: the reviewer alone would pair with the sized build.
  const [sized] = promote(runs, promoteSuite(8), 'acme/widget', (_risk, role) => (role === 'build' ? { candidates: [{ agent: 'claude', model: 'sonnet', effort: 'high' }], held: null, sized: true } : { candidates: [CLAUDE], held: null }));
  assert.ok(sized);
  assert.deepEqual([sized.changes, sized.held], [[], [{ key: 'models.build.high', reason: 'sized' }, { key: 'models.review.high', reason: 'pair' }]]);
  // A pick that ran without an effort is no config candidate.
  const bare: Configuration = { agent: 'claude', model: 'sonnet', variant: 'full' };
  const [effort] = promote([...heldoutRuns(CLAUDE, Array(8).fill(1), { tokens: 5000 }), ...heldoutRuns(bare, Array(8).fill(1), { tokens: 1000 })], promoteSuite(8), 'acme/widget', () => ({ candidates: [CLAUDE], held: null }));
  assert.ok(effort);
  assert.deepEqual([effort.changes, effort.held], [[], [{ key: 'models.build.high', reason: 'effort' }]]);
});

test('bench promote apply: the suggested changes are the models.build and models.review rows of their class, which the loader reads as those candidates', () => {
  const sonnet: Configuration = { ...CLAUDE, model: 'sonnet', review: { agent: 'claude', model: 'sonnet', effort: 'medium' } };
  const runs = [...heldoutRuns(CLAUDE, Array(8).fill(1), { tokens: 5000 }), ...heldoutRuns(sonnet, Array(8).fill(1), { tokens: 1000 })];
  const { changes } = promote(runs, promoteSuite(8), 'acme/widget', () => ({ candidates: [CLAUDE], held: null }))[0]!;
  assert.deepEqual(changes.map((c) => [c.scope, c.key]), [['user', 'models.build.high'], ['user', 'models.review.high']]);
  const root = mkdtempSync(join(tmpdir(), 'bench-apply-'));
  mkdirSync(join(root, 'cedarloom'));
  // As cedarloom config set writes each key's dotted path in the user config.
  const models = Object.fromEntries(changes.map(({ key, value }) => [key.split('.')[1], { [key.split('.')[2]!]: value }]));
  writeFileSync(join(root, 'cedarloom', 'cedarloom.json'), JSON.stringify({ models }));
  const config = resolveConfig({ project: root, skipProject: true, env: { ...process.env, XDG_CONFIG_HOME: root } });
  assert.deepEqual(config.models.levels.build.high.candidates, [{ agent: 'claude', model: 'sonnet', effort: 'high' }]);
  assert.deepEqual(config.models.levels.review.high.map((r) => 'candidates' in r && r.candidates.map(({ agent, model, effort }) => ({ agent, model, effort }))), [[{ agent: 'claude', model: 'sonnet', effort: 'medium' }]]);
});

test('bench: a run reads a copy of each rules file its config names, in the rules folder of its own config folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bench-rules-'));
  const org = join(dir, 'org.md'), local = join(dir, 'app.md');
  writeFileSync(org, 'Org rule.\n');
  writeFileSync(local, 'App rule.\n');
  const env = { XDG_CONFIG_HOME: join(dir, 'none'), HOME: dir };
  const folder = configFolder(dir, env, { needsHuman: 'never', rules: { extra: org }, repos: { 'acme/app': { rules: { extra: local } }, 'acme/web': {} } });
  const rules = join(folder, 'cedarloom', 'rules');
  assert.deepEqual(JSON.parse(readFileSync(join(folder, 'cedarloom', 'cedarloom.json'), 'utf8')), { needsHuman: 'never', rules: { extra: join(rules, '1-org.md') }, repos: { 'acme/app': { rules: { extra: join(rules, '2-app.md') } }, 'acme/web': {} } });
  assert.deepEqual([readFileSync(join(rules, '1-org.md'), 'utf8'), readFileSync(join(rules, '2-app.md'), 'utf8')], ['Org rule.\n', 'App rule.\n']);
});
