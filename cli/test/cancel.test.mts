import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { CLI, PLUGINS, VERSION } from './fixtures.mts';
import { testFolder } from '../../packages/shared/test/temp.mts';

const GIT = ['/Library/Developer/CommandLineTools/usr/bin/git', '/Applications/Xcode.app/Contents/Developer/usr/bin/git', '/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find((p) => existsSync(p)) ?? 'git';

const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;

function setupCancel(t: TestContext) {
  const home = testFolder('cli-cancel-');
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const list = { version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } };
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify(list));
  mkdirSync(join(home, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(home, 'config', 'cedarloom', 'cedarloom.json'), '{}');

  const watcherDir = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(watcherDir, { recursive: true, mode: 0o700 });

  // Approved fake session provider: live-* stops once and has no worker to stop after that, refuse-* fails stop, exited-* already exited on its own; status reads each as stopped.
  const extStore = join(home, 'state', 'cedarloom', 'extensions');
  const extDir = join(extStore, 'cancel-ext');
  mkdirSync(join(extDir, 'bin'), { recursive: true });
  writeFileSync(join(extDir, 'bin', 'provider.mjs'), `import { mkdirSync } from 'node:fs';
import { exit } from 'node:process';
const [cmd, id = ''] = process.argv.slice(2);
if (cmd === 'stop') {
  if (id.startsWith('live-')) {
    let stopped = true;
    try { mkdirSync('../../stopped-' + id); } catch { stopped = false; }
    console.log(JSON.stringify({ job: id, stopped }));
    exit(0);
  }
  if (id.startsWith('refuse-')) { console.error('provider refuses stop'); exit(2); }
  if (id.startsWith('exited-')) { console.log(JSON.stringify({ job: id, stopped: false })); exit(0); }
}
// Read after a take's stop: the worker ended.
if (cmd === 'status') { console.log(JSON.stringify({ job: id, status: 'stopped', result: null })); exit(0); }
exit(2);
`);
  writeFileSync(
    join(extDir, 'bin', 'run.sh'),
    `#!/bin/sh\nexec ${quote(process.execPath)} bin/provider.mjs "$@"\n`,
    { mode: 0o755 },
  );
  const manifest = {
    schemaVersion: 1,
    id: 'cancel-ext',
    version: '1.0.0',
    description: 'Fake session provider for cancel tests.',
    providers: [{ name: 'p', capability: 'session', argv: ['bin/run.sh'] }],
  };
  writeFileSync(join(extDir, 'cedarloom-extension.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  const gitEnv = { PATH: process.env['PATH'], HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args: string[]) => execFileSync(GIT, ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: extDir, env: gitEnv, encoding: 'utf8' }).trim();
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

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, 'claude'),
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_STATE_HOME: join(home, 'state'),
    XDG_DATA_HOME: join(home, 'data'),
    CODEX_HOME: join(home, 'codex'),
  };
  delete env['CLAUDE_CODE_PLUGIN_CACHE_DIR'];

  const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: home, env, encoding: 'utf8', maxBuffer: 2 ** 26 });
  return { home, watcherDir, provider: 'cancel-ext/p', cli };
}

test('cli cancel: ends running, limit-waiting and set-aside jobs, records run history, leaves siblings running, and rejects invalid states', (t) => {
  const { watcherDir, provider, cli } = setupCancel(t);
  const started = '2026-12-16T10:00:00.000Z';
  const jobsFile = join(watcherDir, 'jobs.json');
  const tasksFile = join(watcherDir, 'tasks.jsonl');

  writeFileSync(jobsFile, JSON.stringify([
    { job: 'live-10', sessionProvider: provider, repo: 'acme/app', pr: 10, followUp: true, branch: 'feat/10', started, takenAt: started, waited: [{ cause: 'owner', from: started }] },
    { job: 'live-11', sessionProvider: provider, repo: 'acme/app', pr: 11, branch: 'feat/11', started },
    { job: 'limit-12', sessionProvider: provider, repo: 'acme/app', pr: 12, followUp: true, branch: 'feat/12', started, limited: true, outcome: true, waited: [{ cause: 'limit', from: started }] },
    { job: 'refuse-13', sessionProvider: provider, repo: 'acme/app', issue: 13, branch: 'feat/13', started },
    { job: 'refuse-14', sessionProvider: provider, repo: 'acme/app', pr: 14, branch: 'feat/14', started, waitedOut: true, outcome: true },
    { job: 'exited-15', sessionProvider: provider, repo: 'acme/app', pr: 15, branch: 'feat/15', started, waitedOut: true, outcome: true },
    { job: 'live-16', sessionProvider: provider, repo: 'acme/app', pr: 16, branch: 'feat/16', started, outOfTime: true },
    { job: 'live-17', sessionProvider: provider, repo: 'acme/app', pr: 17, branch: 'feat/17', started, ended: true },
    { job: 'live-19', sessionProvider: provider, repo: 'acme/app', pr: 19, branch: 'feat/19', started },
    { job: 'exited-18', sessionProvider: provider, repo: 'acme/app', pr: 18, branch: 'feat/18', started },
    { job: 'live-20', sessionProvider: provider, repo: 'acme/app', issue: 13, tracker: 'ENG', branch: 'feat/20', started },
  ]));
  assert.equal(cli('take', 'acme/app#10').status, 0);
  assert.equal(cli('take', 'acme/app#11').status, 0);

  const listStatus = () => Object.fromEntries(JSON.parse(cli('list', '--json').stdout).map((j: { job: unknown; status: unknown }) => [j.job, j.status]));
  const history = () => readFileSync(tasksFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));

  // Unknown task exits non-zero.
  assert.notEqual(cli('cancel', 'acme/app#999').status, 0);

  // Another job's id ends neither that job nor the task's own.
  assert.notEqual(cli('cancel', 'acme/app#10', '--job', 'live-11').status, 0);
  assert.deepEqual([listStatus()['live-10'], listStatus()['live-11']], ['taken', 'taken']);

  // A take whose journal cannot be read cannot be released: cancel changes nothing, and works once it reads again.
  const journal = join(watcherDir, 'runs', 'live-10.take', 'journal.jsonl');
  const events = readFileSync(journal);
  writeFileSync(journal, 'broken\n');
  assert.notEqual(cli('cancel', 'acme/app#10').status, 0);
  writeFileSync(journal, events);
  assert.equal(listStatus()['live-10'], 'taken');

  // Cancel running taken job acme/app#10: stops it, releases its take claim, leaves sibling live-11 taken/running.
  const c10 = cli('cancel', 'acme/app#10', '--job', 'live-10');
  assert.equal(c10.status, 0, c10.stderr);
  assert.equal(listStatus()['live-10'], 'stopped');
  assert.equal(listStatus()['live-11'], 'taken');
  assert.notEqual(cli('handback', 'acme/app#10').status, 0);
  assert.equal(listStatus()['refuse-13'], 'running');
  assert.notEqual(cli('cancel', 'acme/app#10').status, 0);

  // Cancel usage-limit-waiting job acme/app#12.
  const c12 = cli('cancel', 'acme/app#12');
  assert.equal(c12.status, 0, c12.stderr);
  assert.equal(listStatus()['limit-12'], 'stopped');
  assert.equal(listStatus()['live-11'], 'taken');

  // Non-limited set-aside job whose worker still refuses stop fails; one whose worker already exited cancels cleanly.
  assert.notEqual(cli('cancel', 'acme/app#14').status, 0);
  assert.equal(listStatus()['refuse-14'], 'waited out');
  const c15 = cli('cancel', 'acme/app#15');
  assert.equal(c15.status, 0, c15.stderr);
  assert.equal(listStatus()['exited-15'], 'stopped');

  // Out-of-time, already-ended, live-but-exited, and stop-refused tasks all exit non-zero and write no history.
  for (const ref of ['acme/app#13', 'acme/app#16', 'acme/app#17', 'acme/app#18']) {
    assert.notEqual(cli('cancel', ref).status, 0, ref);
  }
  assert.equal(listStatus()['refuse-13'], 'running');
  assert.equal(listStatus()['live-16'], 'out of time');
  assert.equal(listStatus()['live-17'], 'ended');
  assert.equal(listStatus()['exited-18'], 'running');

  // A task handed back that no poll went on with yet: its take stopped the worker, so cancel ends it.
  assert.equal(cli('take', 'acme/app#19').status, 0);
  assert.equal(cli('handback', 'acme/app#19').status, 0);
  const c19 = cli('cancel', 'acme/app#19');
  assert.equal(c19.status, 0, c19.stderr);
  assert.equal(listStatus()['live-19'], 'stopped');

  // An outside tracker's issue by its KEY-n: the repository's issue 13 keeps its job.
  const c20 = cli('cancel', 'ENG-13');
  assert.equal(c20.status, 0, c20.stderr);
  assert.deepEqual([listStatus()['live-20'], listStatus()['refuse-13']], ['stopped', 'running']);

  // Run history holds exactly the 5 cancelled jobs with outcome 'stopped'.
  assert.deepEqual(
    history().map((e) => ({ event: e.event, job: e.job, pr: e.pr, outcome: e.outcome })),
    [
      { event: 'ended', job: 'live-10', pr: 10, outcome: 'stopped' },
      { event: 'ended', job: 'limit-12', pr: 12, outcome: 'stopped' },
      { event: 'ended', job: 'exited-15', pr: 15, outcome: 'stopped' },
      { event: 'ended', job: 'live-19', pr: 19, outcome: 'stopped' },
      { event: 'ended', job: 'live-20', pr: null, outcome: 'stopped' },
    ],
  );
});
