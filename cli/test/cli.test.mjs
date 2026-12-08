import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inProgress, parse } from '../src/cedarloom.mts';

const CLI = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));
const PLUGINS = fileURLToPath(new URL('../../plugins/', import.meta.url));

test('cli: each command parses to its arguments, and a wrong one is refused', () => {
  for (const [argv, command] of [
    [['start'], { name: 'start' }],
    [['--help'], { name: 'help' }],
    [['pause', 'o/r'], { name: 'pause', repo: 'o/r' }],
    [['merge', 'off', 'o/r.js'], { name: 'merge', on: false, repo: 'o/r.js' }],
    [['watch', 'add', 'acme'], { name: 'watch add', target: 'acme' }],
    [['watch', 'add', 'acme/site'], { name: 'watch add', target: 'acme/site' }],
    [['watch', 'add', 'acme/site', 'src/site'], { name: 'watch add', target: 'acme/site', path: resolve('src/site') }],
    [['watch', 'remove', 'acme/site'], { name: 'watch remove', target: 'acme/site' }],
    [['config', 'show'], { name: 'config show' }],
    [['doctor'], { name: 'doctor', json: false }],
    [['doctor', '--json'], { name: 'doctor', json: true }],
    [['logs'], { name: 'logs', follow: false, lines: 50 }],
    [['logs', '-n', '5', '-f'], { name: 'logs', follow: true, lines: 5 }],
    [['config', 'set', 'maxWorkers', '2'], { name: 'config set', key: ['maxWorkers'], value: 2 }],
    [['config', 'set', 'watch.cleanupTime', '04:30'], { name: 'config set', key: ['watch', 'cleanupTime'], value: '04:30' }],
    [['config', 'set', 'runtime', 'null'], { name: 'config set', key: ['runtime'], value: null }],
    [['config', 'set', 'repos.CedarLoom/cedarloom.github.io.level', 'b'], { name: 'config set', key: ['repos', 'CedarLoom/cedarloom.github.io', 'level'], value: 'b' }],
  ]) assert.deepEqual(parse(argv), command, argv.join(' '));
  for (const argv of [[], ['begin'], ['start', 'now'], ['pause'], ['pause', 'acme'], ['pause', 'o/r.git'], ['merge', 'yes', 'o/r'], ['watch', 'remove', 'o/r', 'path'], ['watch', 'list'], ['config', 'set', 'a..b', '1'], ['config', 'set', '__proto__.maxWorkers', '1'], ['config', 'set', 'merge'], ['watch', 'add', 'o/r', ''], ['logs', '-n'], ['logs', '-n', '-5'], ['logs', '-x'], ['doctor', '--yaml'], ['doctor', '--json', '--json']]) {
    assert.throws(() => parse(argv), Error, argv.join(' '));
  }
});

// A Claude Code config whose installed plugin list names this repository's cedarloom plugin, a machine config holding machine,
// and an empty watcher state; returns a run of the command line.
function setup(machine) {
  const home = mkdtempSync(join(tmpdir(), 'cli-'));
  const list = { version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: '0.0.0' }] } };
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify(list));
  const file = join(home, 'config', 'cedarloom', 'cedarloom.json');
  mkdirSync(join(home, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(file, machine);
  const env = { ...process.env, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state') };
  delete env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
  const run = (extra) => (...args) => spawnSync(process.execPath, [CLI, ...args], { env: { ...env, ...extra }, encoding: 'utf8' });
  return { home, file, cli: Object.assign(run({}), { env: run }) };
}

test('cli: config set writes only what the loader accepts, and names the machine config in a refusal', () => {
  const machine = '{\n  "maxWorkers": 2\n}\n';
  const { file, cli } = setup(machine);
  const refused = cli('config', 'set', 'maxWorkers', '0');
  assert.equal(refused.status, 1);
  assert.ok(refused.stderr.includes(file), refused.stderr);
  assert.equal(readFileSync(file, 'utf8'), machine);

  const set = cli('config', 'set', 'watch.cleanupTime', '04:30');
  assert.equal(set.status, 0, set.stderr);
  assert.equal(cli('pause', 'acme/site').status, 0);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { maxWorkers: 2, watch: { cleanupTime: '04:30', paused: ['acme/site'] } });
});

test('cli: logs prints the last lines of the watcher log, or that there is none', () => {
  const { home, cli } = setup('{}');
  const none = cli('logs');
  assert.equal(none.status, 0, none.stderr);
  assert.equal(none.stdout.trim().split('\n').length, 1);
  mkdirSync(join(home, 'state', 'cedarloom', 'watcher'), { recursive: true });
  writeFileSync(join(home, 'state', 'cedarloom', 'watcher', 'watcher.log'), 'a\nb\nc\n');
  const out = cli('logs', '-n', '2');
  assert.equal(out.status, 0, out.stderr);
  assert.equal(out.stdout, 'b\nc\n');
});

test('cli: doctor --json fails a Claude Code below the minimum and a cswap account that needs a login', () => {
  const { home, cli } = setup('{}');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  // 2.1.4 sorts after 2.1.330 as text, before it as a version.
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "2.1.4 (Claude Code)"\n', { mode: 0o755 });
  writeFileSync(join(bin, 'cswap'), `#!/bin/sh\necho '${JSON.stringify({ schemaVersion: 1, accounts: [{ number: 1, usageStatus: 'ok' }, { number: 2, usageStatus: 'relogin_required', email: 'a@example.com' }] })}'\n`, { mode: 0o755 });
  const out = cli.env({ PATH: bin })('doctor', '--json');
  assert.equal(out.status, 1, out.stderr);
  const checks = Object.fromEntries(JSON.parse(out.stdout).checks.map((c) => [c.id, c]));
  assert.equal(checks['claude-code'].status, 'fail');
  assert.equal(checks['cswap'].status, 'fail');
  assert.match(checks['cswap'].text, /account 2 /);
  assert.doesNotMatch(checks['cswap'].text, /account 1 /);
  assert.ok(!out.stdout.includes('a@example.com'));

  const off = cli.env({ PATH: join(home, 'none') })('doctor', '--json');
  assert.equal(JSON.parse(off.stdout).checks.find((c) => c.id === 'cswap').status, 'skipped');
});

test('cli: config compare finds a Codex install from a branch checkout with untrusted hooks, and names a missing host in one row', () => {
  const { home, cli } = setup('{}');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho cedarloom-v9.9.0\n', { mode: 0o755 });
  const codex = join(home, 'codex');
  // Codex's cache holds this repository's plugin, whose hooks/codex.json has more hooks than the one trusted below.
  mkdirSync(join(codex, 'plugins', 'cache', 'cedarloom', 'cedarloom'), { recursive: true });
  symlinkSync(join(PLUGINS, 'cedarloom'), join(codex, 'plugins', 'cache', 'cedarloom', 'cedarloom', '9.9.0'));
  writeFileSync(join(codex, 'config.toml'), [
    '[marketplaces.cedarloom]', 'source_type = "local"', 'source = "/src/cedarloom"', '',
    '[plugins."cedarloom@cedarloom"]', 'enabled = true', '',
    '[hooks.state."cedarloom@cedarloom:hooks/codex.json:session_start:0:0"]', 'trusted_hash = "sha256:a"', '',
  ].join('\n'));
  const out = cli.env({ PATH: bin, CODEX_HOME: codex })('config', 'compare');
  assert.equal(out.status, 0, out.stderr);
  const rows = JSON.parse(out.stdout).rows;
  const state = (host, key) => rows.find((r) => r.host === host && r.key === key)?.state;
  assert.equal(state('claude-code', 'version'), 'differs');
  assert.equal(state('codex', 'version'), 'match');
  assert.equal(state('codex', 'enabled'), 'match');
  assert.equal(state('codex', 'source'), 'differs');
  assert.equal(state('codex', 'hooks'), 'differs');
  assert.equal(state('codex', 'models.build'), 'match');
  assert.deepEqual(rows.filter((r) => r.host === 'antigravity').map((r) => [r.key, r.state]), [['installed', 'missing']]);

  // Without Claude Code's install, the Codex one resolves the config.
  const codexOnly = JSON.parse(cli.env({ PATH: bin, CODEX_HOME: codex, CLAUDE_CONFIG_DIR: join(home, 'none') })('config', 'compare').stdout).rows;
  assert.deepEqual(codexOnly.filter((r) => r.host === 'claude-code').map((r) => [r.key, r.state]), [['installed', 'missing']]);
  assert.equal(codexOnly.find((r) => r.host === 'codex' && r.key === 'features.guard')?.state, 'match');
});

test('cli: update names a worker or coordinator that runs or waits for an answer as kept running, not one that stopped or ended', () => {
  const job = (job, status) => ({ job, repo: 'o/r', runtime: 'plain', status });
  assert.deepEqual(inProgress([job('a', 'running'), job('b', 'needs-you'), job('c', 'stopped'), job('d', 'out of time'), job('e', 'ended')]).map((j) => j.job), ['a', 'b']);
});

test('cli: update restarts a running watcher, and its running worker keeps running and stays the watcher\'s', () => {
  const { home, cli } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  // gh answers every call with an empty list; claude records its arguments.
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "[]"\n');
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "claude $*" >> '${calls}'\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  chmodSync(join(bin, 'claude'), 0o755);
  // A runtime whose one worker runs throughout, recording each adapter call.
  const adapter = join(home, 'adapter.mjs');
  writeFileSync(adapter, `import { appendFileSync } from 'node:fs';
const [cmd, id] = process.argv.slice(2);
appendFileSync(${JSON.stringify(calls)}, \`adapter \${cmd} \${id}\\n\`);
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: 'running', branch: 'feat/1-x', result: null } : { job: id, stopped: true }));
`);
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'jobs.json'), JSON.stringify([{ job: 'w1', runtime: adapter, repo: 'o/r', pr: 1, branch: 'feat/1-x', started: new Date().toISOString() }]));
  const run = cli.env({ PATH: `${bin}:/usr/bin:/bin` });
  const pid = () => JSON.parse(readFileSync(join(state, 'watcher.json'), 'utf8')).pid;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const pids = new Set();
  try {
    const started = run('start');
    assert.equal(started.status, 0, started.stderr);
    pids.add(pid());
    const updated = run('update');
    assert.equal(updated.status, 0, updated.stderr);
    assert.match(updated.stdout, /kept running:\no\/r#1\t.*\trunning\tw1/);
    pids.add(pid());
    assert.equal(pids.size, 2, 'the watcher runs again as a new process');
    // The new watcher's first poll read the worker: wait for its end.
    const polled = () => JSON.parse(readFileSync(join(state, 'watcher.json'), 'utf8')).polled;
    for (const end = Date.now() + 60_000; Date.now() < end && !polled();) Atomics.wait(pause, 0, 0, 200);
    assert.ok(polled(), 'the new watcher ended a poll');
    const log = readFileSync(calls, 'utf8');
    assert.match(log, /claude plugin update cedarloom@cedarloom --scope user/);
    assert.doesNotMatch(log, /adapter stop/);
    assert.equal(run('list').stdout, `o/r#1\t${adapter}\trunning\tw1\n`);
  } finally {
    for (const p of pids) { try { process.kill(p, 'SIGKILL'); } catch { /* ended */ } }
  }
});
