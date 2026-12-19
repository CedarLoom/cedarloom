import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse, Usage } from '../src/command.mts';
import { eventSupport } from '../../plugins/cedarloom/core/triggers.mts';
import { fakeHost } from './fixtures.mjs';

const CLI = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));
const PLUGINS = fileURLToPath(new URL('../../plugins/', import.meta.url));
const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

function makeEnv(userConfig, projectConfig) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'cli-triggers-')));
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(
    join(home, 'claude', 'plugins', 'installed_plugins.json'),
    JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }),
  );
  mkdirSync(join(home, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(home, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify(userConfig, null, 2));
  const repo = join(home, 'repo');
  mkdirSync(repo);
  execFileSync('git', ['-C', repo, 'init', '-q']);
  execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://github.com/acme/app.git']);
  if (projectConfig !== undefined) writeFileSync(join(repo, 'cedarloom.json'), JSON.stringify(projectConfig, null, 2));
  const env = {
    ...process.env,
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, 'claude'),
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_STATE_HOME: join(home, 'state'),
    XDG_CACHE_HOME: join(home, 'cache'),
    XDG_DATA_HOME: join(home, 'data'),
    PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ''}`,
  };
  delete env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
  const cli = (...args) => spawnSync(process.execPath, [CLI, 'triggers', ...args], { cwd: repo, env, encoding: 'utf8' });
  const json = (...args) => {
    const out = cli(...args, '--json');
    assert.equal(out.status, 0, `${args.join(' ')}: ${out.stderr}`);
    return JSON.parse(out.stdout);
  };
  return { home, repo, env, cli, json };
}

test('triggers cli: parses all five subcommands, prints valid JSON, and the more specific config wins on enable/disable', () => {
  assert.deepEqual(parse(['triggers', 'list', '--json']), { name: 'triggers', sub: 'list', json: true });
  assert.deepEqual(parse(['triggers', 'enable', 'nightly', '--scope', 'local', '--json']), { name: 'triggers toggle', enable: true, trigger: 'nightly', scope: 'local', json: true });
  assert.deepEqual(parse(['triggers', 'disable', 'nightly', '--scope', 'project']), { name: 'triggers toggle', enable: false, trigger: 'nightly', scope: 'project', json: false });
  assert.deepEqual(parse(['triggers', 'test', 'nightly', '--json']), { name: 'triggers', sub: 'test', nameArg: 'nightly', json: true });
  assert.deepEqual(parse(['triggers', 'run', 'nightly']), { name: 'triggers', sub: 'run', nameArg: 'nightly', json: false });
  assert.deepEqual(parse(['triggers', '--help']), { name: 'help' });
  for (const argv of [['triggers'], ['triggers', 'list', 'x'], ['triggers', 'list', '--scope', 'user'], ['triggers', 'enable'], ['triggers', 'enable', 'x', '--scope', 'bogus'], ['triggers', 'run'], ['triggers', 'run', 'x', '--scope', 'user'], ['triggers', 'test'], ['triggers', 'unknown']]) {
    assert.throws(() => parse(argv), Usage, argv.join(' '));
  }

  const { cli, json } = makeEnv({
    flow: {
      triggers: {
        nightly: { enabled: true, trigger: 'schedule', at: 'Mon 04:00', flow: 'builtin/default' },
      },
    },
  });
  const listed = json('list');
  assert.equal(listed.repo, 'acme/app');
  // The default triggers come from the default layer, off; ready's switch below is the default trigger's.
  assert.deepEqual(listed.triggers.map((t) => [t.name, t.layer, t.builtin, t.enabled, t.supported, t.cursor]), [
    ['nightly', 'user', false, true, true, null],
    ['ready', 'default', true, false, true, null],
    ['shape', 'default', true, false, true, null],
  ]);

  // Project scope cannot enable a trigger; disabling works.
  assert.notEqual(cli('enable', 'nightly', '--scope', 'project').status, 0);
  const disabledProject = json('disable', 'nightly', '--scope', 'project');
  assert.deepEqual(disabledProject, { name: 'nightly', scope: 'project', enabled: false, effective: false });

  // The more specific of the user, owner and local configs wins: off for the user config, on for the owner, off for the repository.
  const disabledUser = json('disable', 'ready', '--scope', 'user');
  assert.deepEqual(disabledUser, { name: 'ready', scope: 'user', enabled: false, effective: false });
  const enabledOwner = json('enable', 'ready', '--scope', 'owner');
  assert.deepEqual(enabledOwner, { name: 'ready', scope: 'owner', enabled: true, effective: true });
  const disabledLocal = json('disable', 'ready', '--scope', 'local');
  assert.deepEqual(disabledLocal, { name: 'ready', scope: 'local', enabled: false, effective: false });

  // Only the watcher starts a default trigger.
  assert.match(cli('run', 'ready').stderr, /trigger ready: a default trigger/);
  // Unknown and invalid trigger names fail.
  assert.equal(cli('test', 'missing-one').status, 1);
  assert.equal(cli('test', 'BAD').status, 2);
});

test('triggers run and test: dry-run starts no run, run enforces supportedEvents and readyHold and records run.started', () => {
  const { home, json } = makeEnv({
    flow: {
      triggers: {
        nightly: { enabled: true, trigger: 'schedule', at: 'Mon 04:00', flow: 'builtin/default' },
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

  const ran = json('run', 'nightly');
  assert.equal(ran.started, true);
  assert.equal(ran.repo, 'acme/app');
  assert.equal(ran.flow, 'builtin/default');
  assert.equal(ran.cursor, null);
  assert.match(ran.runId, /^trigger-nightly-/);
  assert.equal(readdirSync(join(watcherDir, 'runs')).includes(ran.runId), true);
  const journal = readFileSync(join(watcherDir, 'runs', ran.runId, 'journal.jsonl'), 'utf8');
  assert.ok(journal.includes('"event":"run.started"'));
  assert.ok(journal.includes('"trigger":"nightly"'));
  // Manual runs do not advance a null cursor.
  assert.equal(json('list').triggers[0].cursor, null);

  // test does not execute ready.before hooks (reports readyChecks count); run enforces readyHold.
  const heldEnv = makeEnv({
    flow: {
      points: { ready: { before: [{ run: ['node', '-e', 'console.log(JSON.stringify({pass:false,text:"freeze"}))'] }] } },
      triggers: {
        nightly: { enabled: true, trigger: 'schedule', at: 'Mon 04:00', flow: 'builtin/default' },
      },
    },
  });
  const heldTest = heldEnv.json('test', 'nightly');
  assert.equal(heldTest.wouldRun, true);
  assert.equal(heldTest.readyChecks, 1);
  const heldRun = heldEnv.cli('run', 'nightly');
  assert.equal(heldRun.status, 1);
  assert.match(heldRun.stderr, /freeze/);

  // Every built-in provider declares its capability's event (registry.test.mjs), so config rejects invalid provider names;
  // verify eventSupport fails closed on an unknown provider name.
  const unsup = eventSupport({ enabled: true, trigger: 'pr.merged', flow: 'builtin/default' }, { issues: 'github', repository: 'none' });
  assert.equal(unsup.supported, false);
  assert.match(unsup.reason ?? '', /does not report pr\.merged/);
  // Disabled trigger is blocked in both test and run, starting no run.
  const offEnv = makeEnv({
    flow: {
      triggers: {
        nightly: { enabled: false, trigger: 'schedule', at: 'Mon 04:00', flow: 'builtin/default' },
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
  assert.deepEqual(parse(['triggers', 'events', '--json']), { name: 'triggers', sub: 'events', json: true });
  for (const argv of [['triggers', 'events', 'x'], ['triggers', 'events', '--scope', 'user']]) assert.throws(() => parse(argv), Usage, argv.join(' '));

  const { home, json } = makeEnv({ providers: { issues: 'linear' } });
  const { host } = fakeHost(home, (capability, operation, repo, args, data) => (operation === 'labelNames' && args[0] === 'acme/app' ? (data.fail ? new Error(data.fail) : data.labels) : undefined), { labels: ['bug', 'cl:ready'] });
  const doc = json('events');
  assert.equal(doc.repo, 'acme/app');
  assert.deepEqual(doc.labels, ['bug', 'cl:ready']);
  assert.equal(doc.labelsError, null);
  assert.ok(doc.events.length > 0 && doc.events.every((e) => typeof e.supported === 'boolean'));
  host({ fail: 'HTTP 401' });
  const failed = json('events');
  assert.equal(failed.labels, null);
  assert.equal(failed.labelsError, 'issues labelNames: HTTP 401');
});

test('triggers preview prints what a draft would match here through the provider, or a schedule\'s next time, and writes nothing', () => {
  assert.deepEqual(parse(['triggers', 'preview', '-', '--json']), { name: 'triggers', sub: 'preview', nameArg: '-', json: true });
  for (const argv of [['triggers', 'preview'], ['triggers', 'preview', 'a', 'b'], ['triggers', 'preview', 'a', '--scope', 'user']]) assert.throws(() => parse(argv), Usage, argv.join(' '));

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
  const withGh = { ...env, PATH: `${bin}:${env.PATH}` };
  const preview = (args, input) => spawnSync(process.execPath, [CLI, 'triggers', 'preview', ...args, '--json'], { cwd: repo, env: withGh, input, encoding: 'utf8' });

  const draft = join(home, 'draft.json');
  writeFileSync(draft, JSON.stringify({ enabled: true, trigger: 'issue.labeled', filter: { labels: ['ready'] }, flow: 'builtin/default' }));
  const labeled = preview([draft]);
  assert.equal(labeled.status, 0, labeled.stderr);
  assert.deepEqual(JSON.parse(labeled.stdout), {
    repo: 'acme/app', trigger: 'issue.labeled', state: true, since: null, nextDue: null,
    matches: [{ key: 'issue:42', at: '2026-12-17T09:12:00Z', subject: { kind: 'issue', number: 42, title: 'Search drops accents', url: 'https://github.com/acme/app/issues/42' } }],
  });
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n').map((line) => line.split(' ').slice(0, 2).join(' ')), ['issue list']);

  const schedule = preview(['-'], JSON.stringify({ enabled: true, trigger: 'schedule', at: 'daily 04:00', timezone: 'UTC', flow: 'builtin/default' }));
  assert.equal(schedule.status, 0, schedule.stderr);
  const due = JSON.parse(schedule.stdout);
  assert.deepEqual([due.matches, due.since], [[], null]);
  assert.match(due.nextDue, /T04:00:00\.000Z$/);

  const invalid = preview(['-'], JSON.stringify({ enabled: true, trigger: 'issue.labeled', flow: 'builtin/default' }));
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /draft\.filter\.labels: required for a trigger on issue\.labeled/);
  assert.equal(existsSync(join(home, 'state', 'cedarloom', 'watcher')), false);
});

test('triggers remove deletes the entry from the named layer only, and refuses a name that layer does not set', () => {
  assert.deepEqual(parse(['triggers', 'remove', 'nightly', '--scope', 'project', '--json']), { name: 'triggers remove', trigger: 'nightly', scope: 'project', json: true });
  assert.deepEqual(parse(['triggers', 'remove', 'nightly']), { name: 'triggers remove', trigger: 'nightly', scope: 'user', json: false });
  for (const argv of [['triggers', 'remove'], ['triggers', 'remove', '__proto__'], ['triggers', 'remove', 'x', '--scope', 'bogus']]) assert.throws(() => parse(argv), Usage, argv.join(' '));

  const nightly = { enabled: true, trigger: 'schedule', at: 'Mon 04:00', flow: 'builtin/default' };
  const labelled = { enabled: true, trigger: 'issue.labeled', filter: { labels: ['ready'] }, flow: 'builtin/default' };
  const { home, cli, json } = makeEnv(
    { flow: { triggers: { nightly, labelled } }, owners: { ACME: { flow: { triggers: { orgwide: labelled } } } }, repos: { 'acme/app': { flow: { triggers: { labelled: { enabled: false }, orgwide: { enabled: false } } } } } },
    { flow: { triggers: { nightly: { enabled: false } } } },
  );
  const userFile = join(home, 'config', 'cedarloom', 'cedarloom.json');
  const before = readFileSync(userFile, 'utf8');
  const refuses = (args, reason) => {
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
  assert.deepEqual(json('list').triggers.map((t) => t.name), ['labelled', 'orgwide', 'ready', 'shape']);
  assert.equal(cli('remove', 'nightly').status, 1);
});
