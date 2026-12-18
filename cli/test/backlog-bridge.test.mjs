import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from '../src/command.mts';

const CLI = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));
const PLUGINS = fileURLToPath(new URL('../../plugins/', import.meta.url));
const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const GIT = ['/Library/Developer/CommandLineTools/usr/bin/git', '/Applications/Xcode.app/Contents/Developer/usr/bin/git', '/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find((p) => existsSync(p));

function setupCli(user = '{}') {
  const home = mkdtempSync(join(tmpdir(), 'cli-backlog-'));
  const list = { version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } };
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify(list));
  mkdirSync(join(home, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(home, 'config', 'cedarloom', 'cedarloom.json'), user);
  const env = {
    ...process.env,
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, 'claude'),
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_STATE_HOME: join(home, 'state'),
    XDG_CACHE_HOME: join(home, 'cache'),
    XDG_DATA_HOME: join(home, 'data'),
    CODEX_HOME: join(home, 'codex'),
  };
  delete env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
  const run = (args, { cwd = home, extraEnv = {} } = {}) =>
    spawnSync(process.execPath, [CLI, ...args], { cwd, env: { ...env, ...extraEnv }, encoding: 'utf8', maxBuffer: 2 ** 26 });
  return { home, env, run };
}

function initRepo() {
  const root = mkdtempSync(join(tmpdir(), 'backlog-repo-'));
  execFileSync(GIT, ['-C', root, 'init', '-q']);
  execFileSync(GIT, ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'init']);
  return root;
}

test('cli backlog and proposals: parse valid forms and reject invalid arguments', () => {
  for (const [argv, expected] of [
    [['backlog', '--help'], { name: 'help' }],
    [['backlog', 'fetch', 'acme/app'], { name: 'backlog', args: ['fetch', 'acme/app'] }],
    [['backlog', 'fetch', 'acme/app', '--state', 'all', '--trusted-only'], { name: 'backlog', args: ['fetch', 'acme/app', '--state', 'all', '--trusted-only'] }],
    [['backlog', 'apply', '--plan', 'plan.json'], { name: 'backlog', args: ['apply', '--plan', resolve('plan.json')] }],
    [['backlog', 'apply', '--plan', 'plan.json', '--apply'], { name: 'backlog', args: ['apply', '--plan', resolve('plan.json'), '--apply'] }],
    [['backlog', 'propose', 'proposals.json'], { name: 'backlog', args: ['propose', resolve('proposals.json')] }],
    [['backlog', 'propose', 'proposals.json', '--dry-run'], { name: 'backlog', args: ['propose', resolve('proposals.json'), '--dry-run'] }],
    [['proposals', '--help'], { name: 'help' }],
    [['proposals', 'list'], { name: 'proposals', args: ['list'] }],
    [['proposals', 'list', '--status', 'all', '--repo', 'acme/app', '--origin', 'backlog', '--json'], { name: 'proposals', args: ['list', '--status', 'all', '--repo', 'acme/app', '--origin', 'backlog', '--json'] }],
    [['proposals', 'file', 'abcdef012345', '--json'], { name: 'proposals', args: ['file', 'abcdef012345', '--json'] }],
    [['proposals', 'dismiss', 'abcdef012345', '--reason', 'out of scope', '--json'], { name: 'proposals', args: ['dismiss', 'abcdef012345', '--reason', 'out of scope', '--json'] }],
    [['proposals', 'dismiss', 'abcdef012345', '--type', 'fixed', '--json'], { name: 'proposals', args: ['dismiss', 'abcdef012345', '--type', 'fixed', '--json'] }],
    [['proposals', 'restore', 'abcdef012345', '--json'], { name: 'proposals', args: ['restore', 'abcdef012345', '--json'] }],
  ]) {
    assert.deepEqual(parse(argv), expected, argv.join(' '));
  }

  for (const argv of [
    ['backlog'],
    ['backlog', 'fetch'],
    ['backlog', 'fetch', 'acme/app', '--state', 'pending'],
    ['backlog', 'fetch', 'acme'],
    ['backlog', 'apply'],
    ['backlog', 'apply', '--apply'],
    ['backlog', 'propose'],
    ['backlog', 'propose', 'p.json', '--apply'],
    ['proposals'],
    ['proposals', 'list', '--status', 'invalid'],
    ['proposals', 'list', '--origin', 'other'],
    ['proposals', 'file'],
    ['proposals', 'dismiss'],
    ['proposals', 'restore'],
    ['proposals', 'restore', 'abcdef012345', '--type', 'fixed'],
    ['proposals', 'dismiss', 'abcdef012345', '--reason', ''],
    ['proposals', 'dismiss', 'abcdef012345', '--reason', '--json'],
    ['proposals', 'dismiss', 'abcdef012345', '--type', 'later'],
  ]) {
    assert.throws(() => parse(argv), Error, argv.join(' '));
  }
});

test('cli backlog fetch and apply execute through plugin scripts and forward exit codes', () => {
  const { run } = setupCli();
  const root = initRepo();
  const bin = mkdtempSync(join(tmpdir(), 'fake-gh-'));
  const stateFile = join(bin, 'issue-state.json');
  writeFileSync(stateFile, JSON.stringify({
    state: 'OPEN',
    stateReason: null,
    updatedAt: '2026-11-30T09:00:00Z',
    title: 'Old issue',
    body: 'Body',
    labels: [],
    milestone: null,
    comments: [],
  }));
  const pageFile = join(bin, 'page.json');
  writeFileSync(pageFile, JSON.stringify({
    data: {
      repository: {
        viewerPermission: 'WRITE',
        issues: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [{ number: 7, title: 'Old issue', body: 'Body', comments: { totalCount: 0, nodes: [] } }],
        },
      },
    },
  }));
  // Fake gh script handling graphql inventory, viewer permission, login, view, comments and edit.
  const ghScript = join(bin, 'gh');
  writeFileSync(ghScript, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const statePath = ${JSON.stringify(stateFile)};
const pagePath = ${JSON.stringify(pageFile)};
if (args[0] === 'api' && args[1] === 'graphql') { process.stdout.write(fs.readFileSync(pagePath, 'utf8')); process.exit(0); }
if (args[0] === 'api' && args[1] === 'user') { process.stdout.write('owner\\n'); process.exit(0); }
if (args[0] === 'repo' && args[1] === 'view') { process.stdout.write('WRITE\\n'); process.exit(0); }
if (args[0] === 'api' && args[1].endsWith('/comments')) { process.exit(0); }
if (args[0] === 'issue' && args[1] === 'view') { process.stdout.write(fs.readFileSync(statePath, 'utf8')); process.exit(0); }
if (args[0] === 'issue' && args[1] === 'edit') {
  const doc = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  const idx = args.indexOf('--add-label');
  if (idx >= 0) doc.labels.push({ name: args[idx + 1] });
  doc.updatedAt = '2026-12-01T09:00:01Z';
  fs.writeFileSync(statePath, JSON.stringify(doc));
  process.exit(0);
}
process.stderr.write('unexpected gh ' + args.join(' ') + '\\n');
process.exit(1);
`, { mode: 0o755 });
  const extraEnv = { PATH: `${bin}${delimiter}${process.env.PATH}` };

  // 1. fetch
  const fetched = run(['backlog', 'fetch', 'acme/app', '--state', 'open'], { cwd: root, extraEnv });
  assert.equal(fetched.status, 0, fetched.stderr);
  const fetchOut = JSON.parse(fetched.stdout);
  assert.equal(fetchOut.issues, 1);
  assert.equal(fetchOut.complete, true);
  assert.equal(fetchOut.file, '.cedarloom/backlog/inventory.json');

  // 2. apply dry-run
  const planPath = join(root, 'plan.json');
  writeFileSync(planPath, JSON.stringify({
    id: 'p1',
    repo: 'acme/app',
    actions: [{ id: 'a1', issue: 7, kind: 'defer', updatedAt: '2026-11-30T09:00:00Z', approved: true }],
  }));
  const dry = run(['backlog', 'apply', '--plan', planPath], { cwd: root, extraEnv });
  assert.equal(dry.status, 0, dry.stderr);
  const dryOut = JSON.parse(dry.stdout);
  assert.equal(dryOut.dryRun, true);
  assert.equal(dryOut.actions[0].status, 'would run');
  assert.equal(dryOut.actions[0].command, 'gh issue edit 7 -R acme/app --add-label cl:deferred');

  // 3. apply --apply refused without plan-and-apply ledger
  const refused = run(['backlog', 'apply', '--plan', planPath, '--apply'], { cwd: root, extraEnv });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /plan-and-apply/);

  // 4. apply --apply succeeds once ledger sets plan-and-apply
  writeFileSync(join(root, '.cedarloom/backlog/ledger.json'), JSON.stringify({ settings: { execution: 'plan-and-apply' } }));
  const applied = run(['backlog', 'apply', '--plan', planPath, '--apply'], { cwd: root, extraEnv });
  assert.equal(applied.status, 0, applied.stderr);
  const applyOut = JSON.parse(applied.stdout);
  assert.deepEqual(applyOut.done, ['a1']);
  assert.deepEqual(JSON.parse(readFileSync(stateFile, 'utf8')).labels, [{ name: 'cl:deferred' }]);
});

test('cli backlog propose and proposals list, dismiss and file work end-to-end', () => {
  const { home, run } = setupCli();
  const bin = mkdtempSync(join(tmpdir(), 'fake-gh-proposals-'));
  const createdLog = join(bin, 'created.log');
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === 'issue' && args[1] === 'create') {
  fs.appendFileSync(${JSON.stringify(createdLog)}, JSON.stringify(args) + '\\n');
  process.stdout.write('https://github.com/acme/app/issues/42\\n');
  process.exit(0);
}
process.stderr.write('unexpected gh call: ' + args.join(' ') + '\\n');
process.exit(1);
`, { mode: 0o755 });
  const extraEnv = { PATH: `${bin}${delimiter}${process.env.PATH}` };

  const propFile = join(home, 'proposals-in.json');
  writeFileSync(propFile, JSON.stringify({
    repo: 'acme/app',
    proposals: [
      {
        title: 'Merge duplicate export issues',
        issues: [5, 2],
        why: 'Both describe the same CSV bug.',
        impact: 'One canonical issue to track.',
        evidence: 'src/export.ts:12',
        removal: true,
        body: 'Merge #5 into #2.',
      },
      {
        title: 'Refine flaky timeout test',
        issues: [9],
        why: 'Missing Check command.',
        impact: 'Clear acceptance criteria.',
        evidence: 'test/timeout.test.mjs:8',
        removal: false,
        body: 'Add deterministic timeout check.',
      },
    ],
  }));

  // propose writes local proposals.jsonl and calls zero gh commands
  const proposed = run(['backlog', 'propose', propFile], { extraEnv });
  assert.equal(proposed.status, 0, proposed.stderr);
  const propOut = JSON.parse(proposed.stdout);
  assert.equal(propOut.added.length, 2);
  assert.equal(propOut.skipped.length, 0);
  assert.equal(existsSync(createdLog), false);

  const [firstId, secondId] = propOut.added.map((a) => a.id);

  // proposals list --json returns both open proposals
  const listed = run(['proposals', 'list', '--json'], { extraEnv });
  assert.equal(listed.status, 0, listed.stderr);
  assert.deepEqual(JSON.parse(listed.stdout).proposals.map((p) => p.id), [firstId, secondId]);

  // proposals dismiss suppresses first proposal
  const dismissed = run(['proposals', 'dismiss', firstId, '--reason', 'not needed', '--json'], { extraEnv });
  assert.equal(dismissed.status, 0, dismissed.stderr);
  assert.equal(JSON.parse(dismissed.stdout).status, 'dismissed');

  // proposals restore opens it again, and a second dismiss suppresses it once more
  const restored = run(['proposals', 'restore', firstId, '--json'], { extraEnv });
  assert.equal(restored.status, 0, restored.stderr);
  assert.equal(JSON.parse(restored.stdout).status, 'open');
  assert.equal(run(['proposals', 'dismiss', firstId, '--json'], { extraEnv }).status, 0);

  // proposals file files second proposal through IssueProvider
  const filed = run(['proposals', 'file', secondId, '--json'], { extraEnv });
  assert.equal(filed.status, 0, filed.stderr);
  const filedOut = JSON.parse(filed.stdout);
  assert.equal(filedOut.status, 'filed');
  assert.equal(filedOut.issue, 42);
  assert.equal(filedOut.url, 'https://github.com/acme/app/issues/42');
  assert.equal(existsSync(createdLog), true);

  // Re-running propose skips both (one dismissed, one filed)
  const rerun = run(['backlog', 'propose', propFile], { extraEnv });
  assert.equal(rerun.status, 0, rerun.stderr);
  const rerunOut = JSON.parse(rerun.stdout);
  assert.equal(rerunOut.added.length, 0);
  assert.deepEqual(rerunOut.skipped.map((s) => s.why), ['suppressed (dismissed)', 'already filed as #42']);
});
