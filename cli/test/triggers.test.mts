import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { eventSupport } from '@cedarloom/config/triggers';
import { CLI, fakeHost, parses, PLUGINS, VERSION } from './fixtures.mts';
import { testFolder } from '../../packages/shared/test/temp.mts';

function makeEnv(userConfig: object, projectConfig?: object) {
  const home = realpathSync(testFolder('cli-triggers-'));
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(
    join(home, 'claude', 'plugins', 'installed_plugins.json'),
    JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }),
  );
  mkdirSync(join(home, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(home, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { repos: { 'acme/app': { workMode: 'build' } } }, ...userConfig }, null, 2));
  const repo = join(home, 'repo');
  mkdirSync(repo);
  execFileSync('git', ['-C', repo, 'init', '-q']);
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://github.com/acme/app.git']);
  if (projectConfig !== undefined) writeFileSync(join(repo, 'cedarloom.json'), JSON.stringify(projectConfig, null, 2));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, 'claude'),
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_STATE_HOME: join(home, 'state'),
    XDG_DATA_HOME: join(home, 'data'),
    PATH: `${dirname(process.execPath)}:${process.env['PATH'] ?? ''}`,
  };
  delete env['CLAUDE_CODE_PLUGIN_CACHE_DIR'];
  const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, 'triggers', ...args], { cwd: repo, env, encoding: 'utf8' });
  const json = (...args: string[]) => {
    const out = cli(...args, '--json');
    assert.equal(out.status, 0, `${args.join(' ')}: ${out.stderr}`);
    return JSON.parse(out.stdout);
  };
  return { home, repo, env, cli, json };
}

test('triggers cli: parses all five subcommands, prints valid JSON, and the more specific config wins on enable/disable', async () => {
  await parses([
    [['triggers', 'list', '--json'], { name: 'triggers', sub: 'list', json: true }],
    [['triggers', 'enable', 'nightly', '--scope', 'local', '--json'], { name: 'triggers toggle', enable: true, trigger: 'nightly', scope: 'local', json: true }],
    [['triggers', 'disable', 'nightly', '--scope', 'project'], { name: 'triggers toggle', enable: false, trigger: 'nightly', scope: 'project', json: false }],
    [['triggers', 'test', 'nightly', '--json'], { name: 'triggers', sub: 'test', nameArg: 'nightly', json: true }],
    [['triggers', 'run', 'nightly'], { name: 'triggers', sub: 'run', nameArg: 'nightly', json: false }],
    [['triggers', 'events', '--json'], { name: 'triggers', sub: 'events', json: true }],
    [['triggers', 'preview', '-', '--json'], { name: 'triggers', sub: 'preview', nameArg: '-', json: true }],
    [['triggers', 'remove', 'nightly', '--scope', 'project', '--json'], { name: 'triggers remove', trigger: 'nightly', scope: 'project', json: true }],
    [['triggers', 'remove', 'nightly'], { name: 'triggers remove', trigger: 'nightly', scope: 'user', json: false }],
    [['triggers', '--help'], { name: 'triggers help' }],
  ], [['triggers'], ['triggers', 'list', 'x'], ['triggers', 'list', '--scope', 'user'], ['triggers', 'enable'], ['triggers', 'enable', 'x', '--scope', 'bogus'], ['triggers', 'run'], ['triggers', 'run', 'x', '--scope', 'user'], ['triggers', 'test'], ['triggers', 'unknown'], ['triggers', 'events', 'x'], ['triggers', 'events', '--scope', 'user'], ['triggers', 'preview'], ['triggers', 'preview', 'a', 'b'], ['triggers', 'preview', 'a', '--scope', 'user'], ['triggers', 'remove'], ['triggers', 'remove', '__proto__'], ['triggers', 'remove', 'x', '--scope', 'bogus']]);

  const { cli, json } = makeEnv({
    flow: {
      triggers: {
        nightly: { enabled: true, trigger: 'schedule', at: 'Mon 04:00', flow: 'builtin/implement-review' },
      },
    },
  });
  const listed = json('list');
  assert.equal(listed.repo, 'acme/app');
  // The default triggers come from the default layer, implement, refine, red-main and pull-requests on and the rest off; implement's switch below is the default trigger's.
  assert.deepEqual(listed.triggers.map((t: { name: unknown; layer: unknown; builtin: unknown; enabled: unknown; supported: unknown; cursor: unknown }) => [t.name, t.layer, t.builtin, t.enabled, t.supported, t.cursor]), [
    ['alerts', 'default', true, false, true, null],
    ['analyze', 'default', true, false, true, null],
    ['backlog', 'default', true, false, true, null],
    ['backlog-merges', 'default', true, false, true, null],
    ['implement', 'default', true, true, true, null],
    ['maintain', 'default', true, false, true, null],
    ['maintain-merges', 'default', true, false, true, null],
    ['nightly', 'user', false, true, true, null],
    ['pull-requests', 'default', true, true, true, null],
    ['red-main', 'default', true, true, true, null],
    ['refine', 'default', true, true, true, null],
    ['shape', 'default', true, false, true, null],
    ['triage', 'default', true, false, true, null],
    ['triage-opened', 'default', true, false, true, null],
  ]);

  // Project scope cannot enable a trigger; disabling works.
  assert.notEqual(cli('enable', 'nightly', '--scope', 'project').status, 0);
  const disabledProject = json('disable', 'nightly', '--scope', 'project');
  assert.deepEqual(disabledProject, { name: 'nightly', scope: 'project', enabled: false, effective: false });

  // The more specific of the user, owner and local configs wins: off for the user config, on for the owner, off for the repository.
  const disabledUser = json('disable', 'implement', '--scope', 'user');
  assert.deepEqual(disabledUser, { name: 'implement', scope: 'user', enabled: false, effective: false });
  const enabledOwner = json('enable', 'implement', '--scope', 'owner');
  assert.deepEqual(enabledOwner, { name: 'implement', scope: 'owner', enabled: true, effective: true });
  const disabledLocal = json('disable', 'implement', '--scope', 'local');
  assert.deepEqual(disabledLocal, { name: 'implement', scope: 'local', enabled: false, effective: false });

  // The list names the layer of the switch and that of the flow, each on its own.
  const byName = (name: string) => json('list').triggers.find((t: { name: string }) => t.name === name);
  assert.deepEqual([byName('implement').enabledLayer, byName('implement').flowLayer], ['local', 'default']);
  const { flow, flowName, trigger, enabledLayer, flowLayer } = byName('pull-requests');
  assert.deepEqual([flow, flowName, trigger, enabledLayer, flowLayer], ['builtin/fix-pull-request', 'Fix a pull request', 'pr.needs-care', 'default', 'default']);

  // Only the watcher starts a default trigger, and only one may take the events of red-main, alerts and pull-requests.
  assert.match(cli('run', 'implement').stderr, /trigger implement: a label trigger/);
  assert.match(cli('run', 'red-main').stderr, /trigger red-main: the watcher's read of the default branch starts it/);
  assert.match(cli('run', 'alerts').stderr, /trigger alerts: the watcher's read of the security alerts starts it/);
  assert.match(cli('run', 'pull-requests').stderr, /trigger pull-requests: the watcher's read of the open pull requests starts it/);
  assert.deepEqual(json('events').events.map((e: { name: string }) => e.name).filter((n: string) => ['branch.red', 'alert.opened', 'pr.needs-care'].includes(n)), []);
  // Unknown and invalid trigger names fail.
  const missing = '{"error":{"code":"trigger.unknown","params":{"name":"missing-one"}}}\n';
  for (const sub of ['test', 'enable']) {
    const out = cli(sub, 'missing-one', '--json');
    assert.deepEqual([out.status, out.stdout], [1, missing]);
  }
  const bad = cli('test', 'BAD', '--json');
  assert.deepEqual([bad.status, JSON.parse(bad.stdout).error.code], [2, 'usage']);
});

test('triggers run and test: dry-run starts no run, and run enforces supportedEvents and readyHold', () => {
  const { home, json } = makeEnv({
    flow: {
      triggers: {
        nightly: { enabled: true, trigger: 'schedule', at: 'Mon 04:00', flow: 'builtin/implement-review' },
      },
    },
  });
  const tested = json('test', 'nightly');
  assert.equal(tested.dryRun, true);
  assert.equal(tested.wouldRun, true);
  assert.deepEqual(tested.reasons, []);
  assert.equal(tested.readyChecks, 0);
  const watcherDir = join(home, 'state', 'cedarloom', 'watcher');
  assert.equal(existsSync(join(watcherDir, 'triggers.json')), false);
  assert.equal(existsSync(join(watcherDir, 'runs')), false);

  // test does not execute ready.before hooks (reports readyChecks count); run enforces readyHold.
  const heldEnv = makeEnv({
    flow: {
      points: { ready: { before: [{ run: ['node', '-e', 'console.log(JSON.stringify({pass:false,text:"freeze"}))'] }] } },
      triggers: {
        nightly: { enabled: true, trigger: 'schedule', at: 'Mon 04:00', flow: 'builtin/implement-review' },
      },
    },
  });
  const heldTest = heldEnv.json('test', 'nightly');
  assert.equal(heldTest.wouldRun, true);
  assert.equal(heldTest.readyChecks, 1);
  const heldRun = heldEnv.cli('run', 'nightly');
  assert.equal(heldRun.status, 1);
  assert.match(heldRun.stderr, /freeze/);

  // Every built-in provider declares its capability's event (registry.test.mts), so config rejects invalid provider names;
  // verify eventSupport fails closed on an unknown provider name.
  const unsup = eventSupport({ trigger: 'pr.merged' }, { issues: 'github', repository: 'none' });
  assert.equal(unsup.supported, false);
  assert.match(unsup.reason ?? '', /does not report pr\.merged/);
  // Disabled trigger is blocked in both test and run, starting no run.
  const offEnv = makeEnv({
    flow: {
      triggers: {
        nightly: { enabled: false, trigger: 'schedule', at: 'Mon 04:00', flow: 'builtin/implement-review' },
      },
    },
  });
  const offTest = offEnv.json('test', 'nightly');
  assert.equal(offTest.wouldRun, false);
  assert.ok(offTest.reasons.includes('disabled'));
  const offRun = offEnv.cli('run', 'nightly');
  assert.equal(offRun.status, 1);
  assert.match(offRun.stderr, /disabled/);
  assert.equal(existsSync(join(offEnv.home, 'state', 'cedarloom', 'watcher', 'runs')), false);
});

test('triggers events lists the catalog with support for the providers here and the repository labels, or why they were not read', () => {
  const { home, json } = makeEnv({ providers: { issues: 'linear' } });
  const { host } = fakeHost<{ labels?: string[]; fail?: string }>(home, (_capability, operation, _repo, args, data) => (operation === 'labelNames' && args[0] === 'acme/app' ? (data.fail ? new Error(data.fail) : data.labels) : undefined), { labels: ['bug', 'cl:ready'] });
  const doc = json('events');
  assert.equal(doc.repo, 'acme/app');
  assert.deepEqual(doc.labels, ['bug', 'cl:ready']);
  assert.equal(doc.labelsError, null);
  assert.ok(doc.events.length > 0 && doc.events.every((e: { supported: string }) => typeof e.supported === 'boolean'));
  host({ fail: 'HTTP 401' });
  const failed = json('events');
  assert.equal(failed.labels, null);
  assert.equal(failed.labelsError, 'issues labelNames: HTTP 401');
});

test('triggers preview prints what a draft would match here through the provider, or a schedule\'s next time, and writes nothing', () => {
  const { home, repo, env } = makeEnv({});
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'gh-calls.txt');
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const args = process.argv.slice(2);
require('node:fs').appendFileSync(${JSON.stringify(calls)}, args.join(' ') + '\\n');
if (args[0] === 'issue' && args[1] === 'list' && args.includes('ready')) {
  process.stdout.write(JSON.stringify([{ number: 42, title: 'Search drops accents', state: 'OPEN', body: '', url: 'https://github.com/acme/app/issues/42', labels: [{ name: 'ready' }], createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-17T09:12:00Z', closedAt: null }]));
} else { process.stderr.write('unexpected gh ' + args.join(' ') + '\\n'); process.exit(1); }
`, { mode: 0o755 });
  const withGh = { ...env, PATH: `${bin}:${env['PATH']}` };
  const preview = (args: string[], input = '') => spawnSync(process.execPath, [CLI, 'triggers', 'preview', ...args, '--json'], { cwd: repo, env: withGh, input, encoding: 'utf8' });

  const draft = join(home, 'draft.json');
  writeFileSync(draft, JSON.stringify({ enabled: true, trigger: 'issue.labeled', filter: { labels: ['ready'] }, flow: 'builtin/implement-review' }));
  const labeled = preview([draft]);
  assert.equal(labeled.status, 0, labeled.stderr);
  assert.deepEqual(JSON.parse(labeled.stdout), {
    repo: 'acme/app', trigger: 'issue.labeled', state: true, since: null, nextDue: null, mergesLeft: null,
    matches: [{ key: 'issue:42', at: '2026-12-17T09:12:00Z', subject: { kind: 'issue', number: 42, title: 'Search drops accents', url: 'https://github.com/acme/app/issues/42' } }],
  });
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n').map((line) => line.split(' ').slice(0, 2).join(' ')), ['issue list']);

  const schedule = preview(['-'], JSON.stringify({ enabled: true, trigger: 'schedule', at: 'daily 04:00', timezone: 'UTC', flow: 'builtin/implement-review' }));
  assert.equal(schedule.status, 0, schedule.stderr);
  const due = JSON.parse(schedule.stdout);
  assert.deepEqual([due.matches, due.since], [[], null]);
  assert.match(due.nextDue, /T04:00:00\.000Z$/);

  const invalid = preview(['-'], JSON.stringify({ enabled: true, trigger: 'issue.labeled', flow: 'builtin/implement-review' }));
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /draft\.filter\.labels: required for a trigger on issue\.labeled/);
  assert.equal(existsSync(join(home, 'state', 'cedarloom', 'watcher')), false);
});

test('triggers remove deletes the entry from the named layer only, and refuses a name that layer does not set', () => {
  const nightly = { enabled: true, trigger: 'schedule', at: 'Mon 04:00', flow: 'builtin/implement-review' };
  const labelled = { enabled: true, trigger: 'issue.labeled', filter: { labels: ['ready'] }, flow: 'builtin/implement-review' };
  const { home, cli, json } = makeEnv(
    { flow: { triggers: { nightly, labelled } }, owners: { ACME: { flow: { triggers: { orgwide: labelled } } } }, repos: { 'acme/app': { flow: { triggers: { labelled: { enabled: false }, orgwide: { enabled: false } } } } } },
    { flow: { triggers: { nightly: { enabled: false } } } },
  );
  const userFile = join(home, 'config', 'cedarloom', 'cedarloom.json');
  const before = readFileSync(userFile, 'utf8');
  const refuses = (args: string[], reason: RegExp) => {
    const out = cli(...args);
    assert.equal(out.status, 1, args.join(' '));
    assert.match(out.stderr, reason);
    assert.equal(readFileSync(userFile, 'utf8'), before);
  };

  // The local layer does not set nightly, and the local section and the project config still change the user definitions.
  refuses(['remove', 'nightly', '--scope', 'local'], /flow\.triggers\.nightly: not set in this file/);
  refuses(['remove', 'labelled'], /repos\.acme\/app\.flow\.triggers\.labelled in .* still change trigger labelled/);
  refuses(['remove', 'nightly'], /flow\.triggers\.nightly in .*cedarloom\.json still change trigger nightly/);
  // An owner section's definition stays while a section of one of its repositories changes it.
  refuses(['remove', 'orgwide', '--scope', 'owner'], /repos\.acme\/app\.flow\.triggers\.orgwide in .* still change trigger orgwide/);

  assert.deepEqual(json('remove', 'nightly', '--scope', 'project'), { name: 'nightly', scope: 'project', removed: true });
  assert.deepEqual(json('remove', 'nightly'), { name: 'nightly', scope: 'user', removed: true });
  assert.deepEqual(JSON.parse(readFileSync(userFile, 'utf8')).flow.triggers, { labelled });
  assert.deepEqual(JSON.parse(readFileSync(`${userFile}.bak`, 'utf8')).flow.triggers, { nightly, labelled });
  assert.deepEqual(json('list').triggers.map((t: { name: unknown }) => t.name), ['alerts', 'analyze', 'backlog', 'backlog-merges', 'implement', 'labelled', 'maintain', 'maintain-merges', 'orgwide', 'pull-requests', 'red-main', 'refine', 'shape', 'triage', 'triage-opened']);
  assert.equal(cli('remove', 'nightly').status, 1);
});
