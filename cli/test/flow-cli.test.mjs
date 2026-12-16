import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from '../src/command.mts';

const CLI = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));
const PLUGINS = fileURLToPath(new URL('../../plugins/', import.meta.url));
const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const GIT = ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find((p) => existsSync(p));

// A read-only template whose one agent step runs the core workflow skill.
const template = (over = {}) => ({
  schemaVersion: 1,
  id: 'triage-proposals',
  name: 'Read-only triage',
  description: 'Analyze backlog and emit local proposals only.',
  entry: 'list',
  steps: [
    { id: 'list', kind: 'script', writeAccess: 'read-only', scriptId: 'proposals-list', transitions: { ok: 'triage', fail: 'failed' } },
    { id: 'triage', kind: 'agent', writeAccess: 'read-only', role: 'triage', skill: 'workflow', transitions: { ok: 'done', fail: 'failed' } },
    { id: 'done', kind: 'terminal', writeAccess: 'read-only', outcome: 'proposals-only' },
    { id: 'failed', kind: 'terminal', writeAccess: 'read-only', outcome: 'failed' },
  ],
  ...over,
});

test('cli flow: parses each subcommand, a file as an absolute path, and refuses anything else', () => {
  assert.deepEqual(parse(['flow', 'list', '--json']), { name: 'flow', args: ['list', '--json'] });
  assert.deepEqual(parse(['flow', 'show', 'builtin/default']), { name: 'flow', args: ['show', 'builtin/default'] });
  assert.deepEqual(parse(['flow', 'validate', 't.flow.json', '--scope', 'user']), { name: 'flow', args: ['validate', resolve('t.flow.json'), '--scope', 'user'] });
  assert.deepEqual(parse(['flow', 'save', 't.flow.json', '--expect', 'none', '--json']), { name: 'flow', args: ['save', resolve('t.flow.json'), '--expect', 'none', '--json'] });
  assert.deepEqual(parse(['flow', '--help']), { name: 'help' });
  for (const argv of [['flow'], ['flow', 'list', 'x'], ['flow', 'show'], ['flow', 'save', 't.json'], ['flow', 'preview', 't.json', '--expect', 'none'], ['flow', 'show', 'a', '--scope', 'user'], ['flow', 'list', '--yaml'], ['flow', 'run']]) {
    assert.throws(() => parse(argv), /flow list \[--json\]/, argv.join(' '));
  }
});

test('cli flow: saves, previews, lists, shows and resolves templates in the project and user folders; a stale planHash or an invalid template fails', () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'cli-flow-')));
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  const env = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_CACHE_HOME: join(home, 'cache'), XDG_DATA_HOME: join(home, 'data') };
  delete env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
  const repo = join(home, 'repo');
  mkdirSync(repo);
  execFileSync(GIT, ['-C', repo, 'init', '-q']);
  const cli = (...args) => spawnSync(process.execPath, [CLI, 'flow', ...args], { cwd: repo, env, encoding: 'utf8' });
  const json = (...args) => {
    const out = cli(...args, '--json');
    assert.equal(out.status, 0, `${args.join(' ')}: ${out.stderr}`);
    return JSON.parse(out.stdout);
  };
  const file = join(home, 't.flow.json');
  writeFileSync(file, JSON.stringify(template()));

  assert.deepEqual(json('validate', file), { valid: true, id: 'triage-proposals', scope: 'project', planHash: json('preview', file).nextPlanHash });
  const first = json('save', file, '--expect', 'none');
  assert.deepEqual([first.file, first.previousPlanHash], [join(repo, '.cedarloom', 'flows', 'triage-proposals.flow.json'), null]);
  // A second save from the same start is stale.
  const stale = cli('save', file, '--expect', 'none');
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /planHash mismatch/);

  writeFileSync(file, JSON.stringify(template({ description: 'Triage the backlog into local proposals.' })));
  const preview = json('preview', file);
  assert.deepEqual([preview.previousPlanHash, preview.changed, preview.stepsChanged], [first.planHash, true, []]);
  assert.equal(json('save', file, '--expect', first.planHash).previousPlanHash, first.planHash);
  assert.equal(json('save', file, '--expect', 'none', '--scope', 'user').file, join(home, 'config', 'cedarloom', 'flows', 'triage-proposals.flow.json'));

  const listed = json('list').templates.filter((t) => t.id === 'triage-proposals');
  assert.deepEqual(listed.map((t) => t.layer), ['user', 'project']);
  const shown = json('show', 'triage-proposals');
  assert.deepEqual([shown.layer, shown.template.description, shown.planHash], ['project', 'Triage the backlog into local proposals.', preview.nextPlanHash]);
  assert.match(cli('show', 'triage-proposals').stdout, /^triage-proposals \(project\): Read-only triage\n/);
  const resolved = json('resolve', 'triage-proposals');
  assert.deepEqual(resolved.steps.map((s) => [s.step, s.skill, s.layer]), [['triage', 'workflow', 'core']]);

  const unknown = cli('show', 'nothing-here');
  assert.deepEqual([unknown.status, unknown.stderr.trim()], [1, 'flow template nothing-here: not found']);
  writeFileSync(file, JSON.stringify(template({ entry: 'missing' })));
  assert.equal(cli('validate', file).status, 1);
  writeFileSync(file, JSON.stringify(template({ id: 'builtin/mine' })));
  assert.equal(cli('save', file, '--expect', 'none').status, 1);
  assert.equal(cli('save', file, '--expect', 'abc').status, 2);
});
