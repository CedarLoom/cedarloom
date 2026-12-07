import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
    [['logs'], { name: 'logs', follow: false, lines: 50 }],
    [['logs', '-n', '5', '-f'], { name: 'logs', follow: true, lines: 5 }],
    [['config', 'set', 'maxWorkers', '2'], { name: 'config set', key: ['maxWorkers'], value: 2 }],
    [['config', 'set', 'watch.cleanupTime', '04:30'], { name: 'config set', key: ['watch', 'cleanupTime'], value: '04:30' }],
    [['config', 'set', 'runtime', 'null'], { name: 'config set', key: ['runtime'], value: null }],
    [['config', 'set', 'repos.CedarLoom/cedarloom.github.io.level', 'b'], { name: 'config set', key: ['repos', 'CedarLoom/cedarloom.github.io', 'level'], value: 'b' }],
  ]) assert.deepEqual(parse(argv), command, argv.join(' '));
  for (const argv of [[], ['begin'], ['start', 'now'], ['pause'], ['pause', 'acme'], ['pause', 'o/r.git'], ['merge', 'yes', 'o/r'], ['watch', 'remove', 'o/r', 'path'], ['watch', 'list'], ['config', 'set', 'a..b', '1'], ['config', 'set', '__proto__.maxWorkers', '1'], ['config', 'set', 'merge'], ['watch', 'add', 'o/r', ''], ['logs', '-n'], ['logs', '-n', '-5'], ['logs', '-x']]) {
    assert.throws(() => parse(argv), Error, argv.join(' '));
  }
});

// A Claude Code config whose installed plugin list names this repository's cl-workflow and cl-orchestration, a machine config
// holding machine, and an empty watcher state; returns a run of the command line.
function setup(machine) {
  const home = mkdtempSync(join(tmpdir(), 'cli-'));
  const list = { version: 2, plugins: Object.fromEntries(['cl-workflow', 'cl-orchestration'].map((p) => [`${p}@cedarloom`, [{ scope: 'user', installPath: join(PLUGINS, p), version: '0.0.0' }]])) };
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify(list));
  const file = join(home, 'config', 'cedarloom', 'cedarloom.json');
  mkdirSync(join(home, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(file, machine);
  const env = { ...process.env, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state') };
  delete env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
  return { home, file, cli: (...args) => spawnSync(process.execPath, [CLI, ...args], { env, encoding: 'utf8' }) };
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

test('cli: update is held by a worker or coordinator that runs or waits for an answer, not by one that stopped', () => {
  const job = (job, status) => ({ job, repo: 'o/r', runtime: 'plain', status });
  assert.deepEqual(inProgress([job('a', 'running'), job('b', 'needs-you'), job('c', 'stopped'), job('d', 'out of time')]).map((j) => j.job), ['a', 'b']);
});
