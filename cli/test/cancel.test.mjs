import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from '../src/command.mts';

const CLI = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));
const PLUGINS = fileURLToPath(new URL('../../plugins/', import.meta.url));
const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const GIT = ['/Library/Developer/CommandLineTools/usr/bin/git', '/Applications/Xcode.app/Contents/Developer/usr/bin/git', '/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find((p) => existsSync(p));

const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;

function setupCancel(t) {
  const home = mkdtempSync(join(tmpdir(), 'cli-cancel-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const list = { version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } };
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify(list));
  mkdirSync(join(home, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(home, 'config', 'cedarloom', 'cedarloom.json'), '{}');

  const watcherDir = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcherDir, { recursive: true, mode: 0o700 });

  // Install an approved fake session provider extension into $XDG_STATE_HOME/cedarloom/extensions.
  const extStore = join(home, 'state', 'cedarloom', 'extensions');
  const extDir = join(extStore, 'cancel-ext');
  const stopLog = join(home, 'stops.log');
  mkdirSync(join(extDir, 'bin'), { recursive: true });
  writeFileSync(join(extDir, 'bin', 'provider.mjs'), `import { appendFileSync } from 'node:fs';
import { exit } from 'node:process';
const [cmd, id = ''] = process.argv.slice(2);
if (cmd === 'stop') {
  appendFileSync(${JSON.stringify(stopLog)}, id + '\\n');
  if (id.startsWith('live-')) { console.log(JSON.stringify({ job: id, stopped: true })); exit(0); }
  if (id.startsWith('refuse-')) { console.error('provider refuses stop'); exit(2); }
  console.log(JSON.stringify({ job: id, stopped: false }));
  exit(0);
}
exit(2);
`);
  writeFileSync(
    join(extDir, 'bin', 'run.sh'),
    `#!/bin/sh\nexec ${quote(process.execPath)} bin/provider.mjs "$@"\n`,
    { mode: 0o755 },
  );
  const manifest = {
    id: 'cancel-ext',
    version: '1.0.0',
    description: 'Fake session provider for cancel tests.',
    providers: [{ name: 'p', capability: 'session', argv: ['bin/run.sh'], output: { type: 'object' } }],
  };
  writeFileSync(join(extDir, 'cedarloom-extension.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  const gitEnv = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args) => execFileSync(GIT, ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: extDir, env: gitEnv, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  const commit = git('rev-parse', 'HEAD');
  const nowIso = new Date().toISOString();
  writeFileSync(join(extStore, 'extensions.json'), `${JSON.stringify({
    'cancel-ext': {
      source: pathToFileURL(extDir).href,
      commit,
      approved: true,
      approvedCommit: commit,
      approvedAt: nowIso,
      added: nowIso,
      manifest,
    },
  }, null, 2)}\n`, { mode: 0o600 });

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

  const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: home, env, encoding: 'utf8', maxBuffer: 2 ** 26 });
  return { home, watcherDir, stopLog, provider: 'cancel-ext/p', cli };
}

test('cli cancel: parses valid task references and rejects malformed arguments', () => {
  assert.deepEqual(parse(['cancel', 'acme/app#42']), { name: 'cancel', task: 'acme/app#42' });
  for (const bad of [['cancel'], ['cancel', 'acme/app'], ['cancel', 'acme/app#0'], ['cancel', 'acme/app#1', 'extra']]) {
    assert.throws(() => parse(bad), Error, bad.join(' '));
  }
});

test('cli cancel: ends a running job and a limit-waiting job, records both in tasks.jsonl, leaves siblings running, and rejects unknown or unstopppable tasks', (t) => {
  const { watcherDir, stopLog, provider, cli } = setupCancel(t);
  const started = '2026-12-16T10:00:00.000Z';
  const jobsFile = join(watcherDir, 'jobs.json');
  const tasksFile = join(watcherDir, 'tasks.jsonl');
  const takenFile = join(watcherDir, 'taken.json');

  writeFileSync(jobsFile, JSON.stringify([
    { job: 'live-10', sessionProvider: provider, repo: 'acme/app', pr: 10, followUp: true, branch: 'feat/10', started, waited: [{ cause: 'owner', from: started }] },
    { job: 'live-11', sessionProvider: provider, repo: 'acme/app', pr: 11, branch: 'feat/11', started },
    { job: 'limit-12', sessionProvider: provider, repo: 'acme/app', pr: 12, followUp: true, branch: 'feat/12', started, limited: true, outcome: true, waited: [{ cause: 'limit', from: started }] },
    { job: 'refuse-13', sessionProvider: provider, repo: 'acme/app', issue: 13, branch: 'feat/13', started },
  ]));
  writeFileSync(takenFile, JSON.stringify({ 'acme/app#10': { at: started }, 'acme/app#11': { at: started } }));

  // 1. Unknown task exits non-zero.
  const unknown = cli('cancel', 'acme/app#999');
  assert.notEqual(unknown.status, 0);

  // 2. Cancel running job acme/app#10.
  const c10 = cli('cancel', 'acme/app#10');
  assert.equal(c10.status, 0, c10.stderr);
  assert.deepEqual(readFileSync(stopLog, 'utf8').trim().split('\n'), ['live-10']);

  // Sibling live-11 stays running; live-10 is stopped and its taken entry is cleared while live-11's stays.
  const listAfter10 = JSON.parse(cli('list', '--json').stdout);
  const statusById = Object.fromEntries(listAfter10.map((j) => [j.job, j.status]));
  assert.equal(statusById['live-10'], 'stopped');
  assert.equal(statusById['live-11'], 'taken');
  assert.equal(statusById['refuse-13'], 'running');
  const takenAfter10 = JSON.parse(readFileSync(takenFile, 'utf8'));
  assert.equal(takenAfter10['acme/app#10'], undefined);
  assert.equal(takenAfter10['acme/app#11'].at, started);

  // Repeating cancel on already-cancelled task exits non-zero.
  assert.notEqual(cli('cancel', 'acme/app#10').status, 0);

  // 3. Cancel usage-limit-waiting job acme/app#12 without invoking provider stop on a dead process.
  const c12 = cli('cancel', 'acme/app#12');
  assert.equal(c12.status, 0, c12.stderr);
  assert.deepEqual(readFileSync(stopLog, 'utf8').trim().split('\n'), ['live-10']);

  // Verify jobs.json closed waits and cleared limited flag while leaving live-11 untouched.
  const savedJobs = Object.fromEntries(JSON.parse(readFileSync(jobsFile, 'utf8')).map((j) => [j.job, j]));
  assert.equal(savedJobs['live-10'].stopped, true);
  assert.equal(savedJobs['live-10'].cancelled, true);
  assert.equal(typeof savedJobs['live-10'].waited[0].to, 'string');
  assert.equal(savedJobs['limit-12'].stopped, true);
  assert.equal(savedJobs['limit-12'].cancelled, true);
  assert.equal(savedJobs['limit-12'].limited, undefined);
  assert.equal(typeof savedJobs['limit-12'].waited[0].to, 'string');
  assert.equal(savedJobs['live-11'].stopped, undefined);

  // Verify both cancelled jobs are recorded in tasks.jsonl run history with outcome 'stopped'.
  const events = readFileSync(tasksFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(events.length, 2);
  assert.deepEqual(events.map((e) => ({ event: e.event, job: e.job, pr: e.pr, outcome: e.outcome, reason: e.reason })), [
    { event: 'ended', job: 'live-10', pr: 10, outcome: 'stopped', reason: { class: 'stopped', text: 'cancelled by cedarloom cancel' } },
    { event: 'ended', job: 'limit-12', pr: 12, outcome: 'stopped', reason: { class: 'stopped', text: 'cancelled by cedarloom cancel' } },
  ]);

  // 4. Provider refusal exits non-zero and leaves jobs.json + tasks.jsonl unchanged for refuse-13.
  const refused = cli('cancel', 'acme/app#13');
  assert.notEqual(refused.status, 0);
  const savedAfterRefuse = Object.fromEntries(JSON.parse(readFileSync(jobsFile, 'utf8')).map((j) => [j.job, j]));
  assert.equal(savedAfterRefuse['refuse-13'].stopped, undefined);
  assert.equal(readFileSync(tasksFile, 'utf8').trim().split('\n').filter(Boolean).length, 2);
});
