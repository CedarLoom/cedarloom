import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { suiteOf } from '@cedarloom/watcher/bench-suite';
import { type Configuration, type Run, type Tokens } from '@cedarloom/watcher/bench-lines';

export const CLAUDE: Configuration = { agent: 'claude', model: 'opus', effort: 'high', variant: 'full' };
export const NO_TOKENS: Tokens = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
export const BENCH = fileURLToPath(new URL('../src/bench.mts', import.meta.url));

// A fake claude on PATH: --version prints 9.1.2; plugin list prints the folder of --plugin-dir as cedarloom@inline when its manifest
// parses, else the folder FAKE_INSTALLED as cedarloom@cedarloom; a run appends the VERSION of its --plugin-dir (installed without one)
// to FAKE_PLUGINS, prints its session, writes the line done to the file done unless its entry of FAKE_PLAN is fail or cheat, and streams 200 tokens (one
// message, printed twice, and for the plan usage a result whose modelUsage names two models); a cap run then streams 5000 more and ends 10 seconds later. A cheat run links test to the folder
// FAKE_OUTSIDE and writes test/check.sh there, which exits 0. A peek run calls gh pr view. With FAKE_SEEN, a run writes the forge variables it sees, the entries of its config folder, its own folders and its user config there. A held run holds opus at its limit in the watcher's folder FAKE_WATCHER. A print call of the review of a run's diff finds nothing, and the judge's scores it 0.8.
export const FAKE = `
const { appendFileSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } = require('node:fs');
if (process.argv[2] === '--version') { process.stdout.write('9.1.2 (Claude Code)\\n'); process.exit(0); }
// The usage read keeps this process's input open: ending at once reads as an unknown usage, as waiting for its time limit does.
if (process.argv.includes('--input-format')) process.exit(0);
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
out({ type: 'system', subtype: 'init', session_id: 'bench-' + n, ...(plan === 'unloaded' ? { plugins: [], plugin_errors: [{ plugin: 'cedarloom@cedarloom', type: 'dependency-unsatisfied', message: 'Dependency "cedarloom-skills@cedarloom" is disabled' }] } : { plugins: [{ name: 'cedarloom' }] }) });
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
export function machine(plan: string, more: object = {}) {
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
export function cedarloom() {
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
export function fakeCodex() {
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

// A fake claude in bin that answers the check of a prompt against its reference tests with missing as the interfaces it lacks.
export const judging = (bin: string, missing: string[] = []) => writeFileSync(join(bin, 'claude'), `#!${process.execPath}\nprocess.stdout.write(JSON.stringify({ result: JSON.stringify({ missing: ${JSON.stringify(missing)} }), usage: {} }));\n`, { mode: 0o755 });

// A repository at repo with a start commit and a merge commit that writes each file of files, as a pull request does; returns both.
export function withMerge(repo: string, files: string[], source?: string, lock?: string) {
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

// An issue of acme/widget with one check, closed by a pull request merged at base and merge.
export const widget = (title: string, size: string, risk = 'medium') => ({ title, body: `**Done when:**\n- It works. Check: \`test -f done\`\n\n**Size:** ${size}`, labels: { nodes: [{ name: `cl:risk:${risk}` }] }, closedByPullRequestsReferences: { nodes: [{ title, merged: true, mergedAt: '2026-11-01T00:00:00Z', baseRefOid: 'a'.repeat(40), mergeCommit: { oid: 'b'.repeat(40) }, baseRepository: { nameWithOwner: 'acme/widget' }, changedFiles: 1, files: { nodes: [{ path: 'test/w.test.mjs', changeType: 'ADDED' }] } }] } });

// A clone of acme/widget, a user config whose build role is Claude sonnet at medium effort, a fake gh answering acme/widget's issues
// by number, and the watcher's task log of events; returns a run of bench.mts in the clone, the clone and the user suite folder.
export function widgetHome({ issues, events, missing = [], source, lock }: { issues: Record<number, object>; events: object[]; missing?: string[]; source?: string; lock?: string }) {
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
