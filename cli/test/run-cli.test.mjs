import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from '../src/command.mts';

const CLI = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));
const PLUGINS = fileURLToPath(new URL('../../plugins/', import.meta.url));
const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

test('cli run: parses show <runId> [--json] and refuses anything else', () => {
  assert.deepEqual(parse(['run', 'show', 'j1']), { name: 'run', args: ['show', 'j1'] });
  assert.deepEqual(parse(['run', 'show', 'j1', '--json']), { name: 'run', args: ['show', 'j1', '--json'] });
  assert.deepEqual(parse(['run', '--help']), { name: 'help' });
  for (const argv of [['run'], ['run', 'show'], ['run', 'list'], ['run', 'show', '--json'], ['run', 'show', 'j1', '--yaml'], ['run', 'show', 'j1', '--json', '--json']]) {
    assert.throws(() => parse(argv), /run show <runId> \[--json\]/, argv.join(' '));
  }
});

const at = '2026-12-16T10:00:00.000Z';
// A home with the plugin installed and run j1's journal of events, as the watcher writes it (core/journal.mts): the CLI reads it only
// through the plugin. Its folder and a function that runs the CLI in it.
const withRun = (events) => {
  const home = mkdtempSync(join(tmpdir(), 'cli-run-'));
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_CACHE_HOME: join(home, 'cache'), XDG_DATA_HOME: join(home, 'data') };
  delete env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
  const run = join(home, 'state', 'cedarloom', 'watcher', 'runs', 'j1');
  mkdirSync(run, { recursive: true, mode: 0o700 });
  writeFileSync(join(run, 'journal.jsonl'), events.map((e, i) => `${JSON.stringify({ seq: i + 1, at, ...e })}\n`).join(''), { mode: 0o600 });
  return { home, cli: (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: home, env, encoding: 'utf8' }) };
};
const STARTED = { event: 'run.started', repo: 'o/r', template: 'builtin/default', risk: 'routine', issue: 5, pr: null, branch: 'feat/5-x', taskKeys: ['o/r#5'], jobId: 'j1', sessionProvider: 'plain' };

test('cli run show: prints the reduced run and its events from the run journal; an unknown or invalid run id fails', () => {
  const { home, cli } = withRun([STARTED, { event: 'step.started', step: 'build', kind: 'agent' }, { event: 'question.asked', questionId: 'q1', prompt: 'ok?\u009b\u202e' }]);

  const json = cli('run', 'show', 'j1', '--json');
  assert.equal(json.status, 0, json.stderr);
  const out = JSON.parse(json.stdout);
  assert.deepEqual([out.state.runId, out.state.status, out.state.template, out.state.issue, out.state.steps.map((s) => [s.step, s.status])], ['j1', 'open', 'builtin/default', 5, [['build', 'running']]]);
  assert.deepEqual([out.events.map((e) => [e.seq, e.event]), out.recoveredTail], [[[1, 'run.started'], [2, 'step.started'], [3, 'question.asked']], false]);

  assert.equal(out.events[2].prompt, 'ok?\u009b\u202e');
  assert.doesNotMatch(json.stdout, /[\u007f-\u009f\u202e]/);

  const text = cli('run', 'show', 'j1');
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^run j1: open\n/);

  const unknown = cli('run', 'show', 'nope', '--json');
  assert.deepEqual([unknown.status, unknown.stdout], [1, '']);
  assert.match(unknown.stderr, /not found/);
  const torn = join(home, 'state', 'cedarloom', 'watcher', 'runs', 'j2');
  mkdirSync(torn, { mode: 0o700 });
  writeFileSync(join(torn, 'journal.jsonl'), '{"seq":1,"at":"2026', { mode: 0o600 });
  const tornOnly = cli('run', 'show', 'j2');
  assert.equal(tornOnly.status, 1);
  assert.match(tornOnly.stderr, /torn/);
  assert.equal(cli('run', 'show', '..').status, 2);
});

test('cli run show: run show gates lists each gate by its kind, status and head', () => {
  const [a, b] = ['a'.repeat(40), 'b'.repeat(40)];
  const { cli } = withRun([STARTED, { event: 'gate.opened', gateId: `owner-${a}`, kind: 'owner', headSha: a }, { event: 'gate.opened', gateId: `owner-${b}`, kind: 'owner', headSha: b }]);
  const text = cli('run', 'show', 'j1');
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, new RegExp(`^gates: owner open at ${a}, owner open at ${b}$`, 'm'));
});
