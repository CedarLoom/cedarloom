import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decideHook } from '../../packages/guard/test/guard-helper.mts';
import { CLI, parses, PLUGINS, setup } from './fixtures.mts';

// The extensions of an `ext list --json` that do not ship with CedarLoom.
const outside = (stdout: string) => (JSON.parse(stdout) as { builtIn?: true }[]).filter(({ builtIn }) => !builtIn);

test('ext: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['ext', 'add', 'https://example.com/ext.git'], { name: 'ext', args: ['add', 'https://example.com/ext.git'] }],
    [['ext', 'add', 'https://example.com/ext.git', '--commit', 'a'.repeat(40)], { name: 'ext', args: ['add', 'https://example.com/ext.git', '--commit', 'a'.repeat(40)] }],
    [['ext', 'add', 'https://example.com/ext.git', '--id', 'sample-ext', '--json'], { name: 'ext', args: ['add', 'https://example.com/ext.git', '--id', 'sample-ext', '--json'] }],
    [['ext', 'list'], { name: 'ext', args: ['list'] }],
    [['ext', 'list', '--json'], { name: 'ext', args: ['list', '--json'] }],
    [['ext', 'approve', 'sample-ext'], { name: 'ext', args: ['approve', 'sample-ext'] }],
    [['ext', 'approve', 'sample-ext', '--confirm', 'sample-ext'], { name: 'ext', args: ['approve', 'sample-ext', '--confirm', 'sample-ext'] }],
    [['ext', 'update', 'sample-ext'], { name: 'ext', args: ['update', 'sample-ext'] }],
    [['ext', 'update', '--commit', 'a'.repeat(40), 'sample-ext'], { name: 'ext', args: ['update', '--commit', 'a'.repeat(40), 'sample-ext'] }],
    [['ext', 'set', 'sample-ext', 'interval', '30'], { name: 'ext', args: ['set', 'sample-ext', 'interval', '30'] }],
    [['ext', 'set', 'sample-ext', 'offset', '-5'], { name: 'ext', args: ['set', 'sample-ext', 'offset', '-5'] }],
    [['ext', 'revoke', 'sample-ext', 'refresh'], { name: 'ext', args: ['revoke', 'sample-ext', 'refresh'] }],
    [['ext', 'run', 'sample-ext', 'status'], { name: 'ext', args: ['run', 'sample-ext', 'status'] }],
    [['ext', 'run', 'sample-ext', 'status', '--json'], { name: 'ext', args: ['run', 'sample-ext', 'status', '--json'] }],
    [['ext', 'run', '--json', 'sample-ext', 'status'], { name: 'ext', args: ['run', 'sample-ext', 'status', '--json'] }],
    [['ext', 'run', 'sample-ext', 'set-limit', '--input', '{"account":1,"percent":80}'], { name: 'ext', args: ['run', 'sample-ext', 'set-limit', '--input={"account":1,"percent":80}'] }],
    [['ext', 'run', 'sample-ext', 'set-limit', '--input', '-5', '--json'], { name: 'ext', args: ['run', 'sample-ext', 'set-limit', '--input=-5', '--json'] }],
    [['ext', 'run', 'sample-ext', 'set-limit', '--row', '"2"', '--input', '80'], { name: 'ext', args: ['run', 'sample-ext', 'set-limit', '--row="2"', '--input=80'] }],
    [['ext', 'view', 'sample-ext', 'overview', '--json'], { name: 'ext', args: ['view', 'sample-ext', 'overview', '--json'] }],
    [['ext', 'remove', 'sample-ext'], { name: 'ext', args: ['remove', 'sample-ext'] }],
  ], [
    ['ext'], ['ext', 'add'], ['ext', 'add', 'https://example.com/e', '--commit'], ['ext', 'list', '--yaml'],
    ['ext', 'list', '--json', '--json'], ['ext', 'approve'], ['ext', 'approve', 'a', '--yes'], ['ext', 'approve', 'a', '--confirm'], ['ext', 'approve', 'a', '--confirm', '-x'],
    ['ext', 'update'], ['ext', 'update', 'a', '--commit'], ['ext', 'set'], ['ext', 'set', 'a', 'k'], ['ext', 'set', '-a', 'k', '1'],
    ['ext', 'set', 'a', '-k', '1'], ['ext', 'set', 'a', 'k', '1', '2'], ['ext', 'run'], ['ext', 'run', 'a'], ['ext', 'run', 'a', 'b', 'c'],
    ['ext', 'run', 'a', 'b', '--json', '--json'], ['ext', 'run', 'a', 'b', '--input'],
    ['ext', 'run', 'a', 'b', '--input', '{}', '--input', '{}'], ['ext', 'run', 'a', 'b', '--row'],
    ['ext', 'run', 'a', 'b', '--row', '1', '--row', '2'], ['ext', 'run', 'a', 'b', '--yaml'], ['ext', 'view', 'a'],
    ['ext', 'view', 'a', 'b', 'c'], ['ext', 'view', 'a', 'b', '--json', '--json'], ['ext', 'view', 'a', '-b'], ['ext', 'remove'],
    ['ext', 'remove', 'a', 'b'], ['ext', 'revoke', 'a'], ['ext', 'revoke', 'a', '-b']
  ]);
});

test('cli: ext dispatches to the plugin extensions script and passes its exit status on', () => {
  const { cli } = setup('{}\n');
  const listed = cli('ext', 'list', '--json');
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(outside(listed.stdout), []);
  const missing = cli('ext', 'remove', 'no-such-ext');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /no-such-ext is not in the store/);
});

test('cli: in a worker whose account lists another version, a command runs the plugin the watcher names whatever pluginAgent says, refuses a named folder that is no such plugin, and doctor and stop take the listed one', () => {
  const { home, file, cli } = setup('{}\n');
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json'), runnable = readFileSync(list, 'utf8');
  writeFileSync(list, JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(home, 'old'), version: '0.2.0' }] } }));
  const refused = cli('ext', 'list', '--json');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /does not run cedarloom 0\.2\.0 in Claude Code/);
  const worker = cli.env({ CEDARLOOM_PLUGIN_DIR: join(PLUGINS, 'cedarloom') });
  const listed = worker('ext', 'list', '--json');
  assert.equal(listed.status, 0, listed.stderr);
  writeFileSync(file, '{ "pluginAgent": "codex" }');
  const codex = worker('ext', 'list', '--json');
  assert.equal(codex.status, 0, codex.stderr);
  writeFileSync(file, '{}\n');
  const plan = join(home, 'proposals.json');
  writeFileSync(plan, 'no JSON');
  // The plugin's own refusal of the file, not the command's of the plugin.
  assert.match(worker('backlog', 'propose', plan, '--dry-run').stderr, /JSON/);
  assert.match(worker('doctor').stdout, /0\.2\.0/);
  // The listed install runs here, so a fallback to it would pass.
  writeFileSync(list, runnable);
  const other = join(home, 'other'), broken = cli.env({ CEDARLOOM_PLUGIN_DIR: other });
  mkdirSync(other);
  assert.match(broken('ext', 'list').stderr, /does not run the plugin folder this worker was started with/);
  const stopped = broken('stop');
  assert.equal(stopped.status, 0, stopped.stderr);
  writeFileSync(join(other, 'release.json'), '{ "version": "0.3.0" }');
  assert.match(broken('ext', 'list').stderr, /does not run cedarloom 0\.3\.0, the plugin this worker was started with/);
  writeFileSync(list, '{}');
  const unlisted = worker('stop');
  assert.equal(unlisted.status, 0, unlisted.stderr);
});

test('cedarloom ext run: the command each skill of the ponytail extension starts with passes the guard in a worker and prints that skill of the release', async () => {
  const { home, env, cli } = setup('{ "features": { "ponytail": true } }');
  for (const name of ['ponytail', 'ponytail-audit', 'ponytail-review']) {
    const folder = fileURLToPath(new URL(`../../extensions/ponytail/skills/${name}`, import.meta.url));
    const command = /^1\. Run `([^`]+)`/m.exec(readFileSync(join(folder, 'SKILL.md'), 'utf8'))?.[1]?.replace("<this skill's folder>", folder) ?? '';
    const call = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: home, tool_input: { command } });
    assert.equal(await decideHook(call, { env: { ...env, CEDARLOOM_WORKER: '1' } }), null, command);
    const [program, ...args] = command.split(' ');
    assert.equal(program, 'cedarloom');
    const printed = cli(...args);
    assert.equal(printed.status, 0, printed.stderr);
    assert.deepEqual((JSON.parse(printed.stdout) as { lines: string[] }).lines.slice(0, 2), ['---', `name: ${name}`]);
  }
});

test('cedarloom ext run: a stop signal to the command stops the process group of the long-running action it runs', async (t) => {
  const { home, env, cli } = setup('{}');
  const pids: number[] = [];
  t.after(() => {
    for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch { /* ended */ } }
    rmSync(home, { recursive: true, force: true });
  });
  const pidFile = join(home, 'pids');
  // An extension whose action starts a grandchild, writes both pids, asks and waits for a reply that never comes.
  const repo = join(home, 'repo');
  mkdirSync(join(repo, 'bin'), { recursive: true });
  writeFileSync(join(repo, 'bin', 'run.mjs'), `#!${process.execPath}
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const g = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
writeFileSync(${JSON.stringify(pidFile)}, process.pid + ' ' + g.pid);
console.log(JSON.stringify({ ask: 'Enter the code' }));
setTimeout(() => {}, 60000);
`);
  chmodSync(join(repo, 'bin', 'run.mjs'), 0o755);
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify({
    id: 'long-ext',
    version: '1.0.0',
    description: 'Long-running action.',
    commands: [{ name: 'status', description: 'Status.', argv: ['bin/run.mjs'], output: { type: 'object' } }],
    views: [{ name: 'accounts', kind: 'table', command: 'status' }],
    actions: [{ name: 'wait', description: 'Wait.', view: 'accounts', argv: ['bin/run.mjs'], timeout: 600, reply: { type: 'string' }, output: { type: 'object' } }],
  }));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  assert.equal(cli('ext', 'add', pathToFileURL(repo).href).status, 0);
  assert.equal(cli('ext', 'approve', 'long-ext', '--confirm', 'long-ext').status, 0);

  const running = spawn(process.execPath, [CLI, 'ext', 'run', 'long-ext', 'wait', '--confirm'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  await new Promise<void>((resolve) => running.stdout.on('data', (chunk) => { if (String(chunk).includes('"ask"')) resolve(); }));
  assert.equal(existsSync(pidFile), true);
  const [action = 0, grandchild = 0] = readFileSync(pidFile, 'utf8').split(' ').map(Number);
  pids.push(action, grandchild);
  const exited = new Promise((resolve) => running.on('exit', (code) => resolve(code)));
  running.kill('SIGTERM');
  assert.equal(await exited, 143);
  for (const pid of [action, grandchild]) {
    let alive = true;
    for (let i = 0; i < 40 && alive; i++) {
      try { process.kill(pid, 0); await new Promise((r) => setTimeout(r, 25)); } catch { alive = false; }
    }
    assert.equal(alive, false, `pid ${pid} outlived the stopped command`);
  }
});

test('cedarloom ext add --id: an extension whose manifest declares another id installs nothing, and the error document names both ids', (t) => {
  const { home, env, cli } = setup('{}');
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const repo = join(home, 'repo');
  mkdirSync(repo);
  writeFileSync(join(repo, 'run.mjs'), '');
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify({ id: 'real-ext', version: '1.0.0', description: 'One command.', commands: [{ name: 'status', description: 'Status.', argv: ['run.mjs'], output: { type: 'object' } }] }));
  const git = (...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: repo, env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  const url = pathToFileURL(repo).href;

  const wrong = cli('ext', 'add', url, '--id', 'other-ext', '--json');
  assert.deepEqual([wrong.status, wrong.stdout], [1, '{"error":{"code":"extension.id-mismatch","params":{"expected":"other-ext","actual":"real-ext"}}}\n']);
  assert.deepEqual(outside(cli('ext', 'list', '--json').stdout), []);
  assert.deepEqual(readdirSync(join(home, 'state', 'cedarloom', 'extensions')).filter((name) => !name.startsWith('.')), []);

  const invalid = cli('ext', 'add', 'not-a-url!', '--json');
  assert.deepEqual([invalid.status, JSON.parse(invalid.stdout).error.code], [2, 'usage']);
  const added = cli('ext', 'add', url, '--id', 'real-ext', '--json');
  assert.deepEqual(JSON.parse(added.stdout), { id: 'real-ext', version: '1.0.0', commit: git('rev-parse', 'HEAD').trim(), source: url, approved: false });
  const again = cli('ext', 'add', url, '--id', 'real-ext', '--json');
  assert.deepEqual([again.status, again.stdout], [1, '{"error":{"code":"extension.installed","params":{"id":"real-ext"}}}\n']);
});
