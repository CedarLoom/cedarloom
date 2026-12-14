import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { initRepo } from './git-repo.mjs';

const SCRIPT = fileURLToPath(new URL('../adapter/paseo.mts', import.meta.url));
const FAKE_PASEO = fileURLToPath(new URL('./fake-paseo.mjs', import.meta.url));

const root = realpathSync(mkdtempSync(join(tmpdir(), 'paseo-adapter-')));
after(() => rmSync(root, { recursive: true, force: true }));

function setup(name, more = {}) {
  const dir = join(root, name);
  const origin = join(dir, 'origin');
  mkdirSync(origin, { recursive: true });
  initRepo(origin);
  const repo = join(dir, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo]);
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'paseo'), `#!/bin/sh\nexec '${process.execPath}' '${FAKE_PASEO}' "$@"\n`, { mode: 0o755 });
  const paseoState = join(dir, 'paseo.json');
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, XDG_STATE_HOME: join(dir, 'state'), FAKE_PASEO_STATE: paseoState, ...more };
  const adapter = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
    return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
  };
  const brief = (text) => {
    const path = join(dir, `${text}.md`);
    writeFileSync(path, text);
    return path;
  };
  const paseo = () => JSON.parse(readFileSync(paseoState, 'utf8'));
  // Sets the job's agent as Paseo would report it.
  const agent = (fields) => {
    const s = paseo();
    Object.assign(Object.values(s.agents)[0], fields);
    writeFileSync(paseoState, JSON.stringify(s));
  };
  return { repo, adapter, brief, paseo, agent, paseoState };
}

test('start passes the worker options to paseo agent run, and status maps paseo agent inspect', () => {
  const { repo, adapter, brief, paseo, agent } = setup('status');
  const { job, worktree } = adapter('start', '--host', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', brief('work'), '--permission-mode', 'acceptEdits', '--model', 'opus', '--effort', 'high').out;
  assert.equal(readFileSync(join(worktree, '.cedarloom/brief.md'), 'utf8'), 'work');
  assert.deepEqual(paseo().calls, [
    ['workspace', 'create', '--isolation', 'local', '--path', worktree, '--title', 'main'],
    ['agent', 'run', '--no-wait', '--workspace', 'ws1', '--provider', 'claude', '--title', 'main', '--mode', 'acceptEdits', '--model', 'opus', '--thinking', 'high', 'Read .cedarloom/brief.md in this folder and do what it says.'],
  ]);
  const status = () => {
    const { status: s, reason } = adapter('status', job).out;
    return [s, reason ?? null];
  };

  assert.deepEqual(status(), ['running', null]);
  agent({ Status: 'initializing' });
  assert.deepEqual(status(), ['running', null]);
  // A permission request is needs-you without its text, which can show a secret the watcher would post.
  agent({ Status: 'running', PendingPermissions: [{ id: 'p1', tool: 'Bash' }] });
  assert.deepEqual(status(), ['needs-you', 'the worker waits for a permission answer in Paseo']);
  agent({ Status: 'idle', PendingPermissions: [] });
  assert.deepEqual(status(), ['needs-you', 'the worker waits at its prompt without .cedarloom/result.json']);
  agent({ Status: 'error' });
  assert.deepEqual(status(), ['failed', 'Paseo reports an error for the worker, which left no .cedarloom/result.json']);
  writeFileSync(join(worktree, '.cedarloom/result.json'), '{"summary":"s","question":"q"}');
  agent({ Status: 'idle' });
  assert.deepEqual(adapter('status', job).out.result, { pr: null, summary: 's', followUps: [], question: 'q', default: null, done: null, reason: null });
  assert.deepEqual(status(), ['done', null]);
  writeFileSync(join(worktree, '.cedarloom/result.json'), '{"reason":"r"}');
  assert.deepEqual(status(), ['failed', null]);
  rmSync(join(worktree, '.cedarloom/result.json'));
  // Paseo reports a stored agent as closed after a daemon restart: the worker no longer runs.
  agent({ Status: 'closed' });
  assert.deepEqual(status(), ['failed', 'the worker ended without .cedarloom/result.json']);

  agent({ Status: 'running' });
  assert.deepEqual(adapter('stop', job).out, { job, stopped: true });
  assert.equal(Object.values(paseo().agents)[0].Archived, true);
  assert.deepEqual(status(), ['stopped', 'the worker was stopped without .cedarloom/result.json']);
  assert.deepEqual(adapter('stop', job).out, { job, stopped: false, reason: 'the worker is not running' });
});

const worktrees = (repo) => execFileSync('git', ['-C', repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' }).match(/^worktree /gm).length;

test('start refuses dontAsk, which Paseo has no mode for, and leaves nothing', () => {
  const { repo, adapter, brief } = setup('dontask');
  assert.equal(adapter('start', '--host', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', brief('work'), '--permission-mode', 'dontAsk').code, 2);
  assert.equal(worktrees(repo), 1);
});

test('start fails when the first turn did not start, archives the workspace and removes the worktree', () => {
  const { repo, adapter, brief, paseo } = setup('created', { FAKE_PASEO_RUN_STATUS: 'created' });
  assert.equal(adapter('start', '--host', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', brief('work'), '--permission-mode', 'auto').code, 2);
  assert.equal(worktrees(repo), 1);
  assert.equal(paseo().workspaces.ws1.archived, true);
  assert.equal(paseo().agents.agent2.Archived, true);
});

test('cleanup refuses a running worker and unpushed commits, then removes the worktree and archives the workspace', () => {
  const { repo, adapter, brief, paseo, agent } = setup('cleanup');
  const { job, worktree } = adapter('start', '--host', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', brief('work'), '--permission-mode', 'auto').out;
  assert.deepEqual(adapter('cleanup', job), { code: 1, out: { job, removed: false, reason: 'the worker is running; stop it first' }, stderr: '' });

  const git = (...a) => execFileSync('git', ['-C', worktree, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { stdio: 'pipe' });
  writeFileSync(join(worktree, 'x.txt'), 'x\n');
  git('add', 'x.txt');
  git('commit', '-qm', 'x');
  writeFileSync(join(worktree, '.cedarloom/result.json'), '{"summary":"s"}');
  agent({ Status: 'idle' });
  assert.deepEqual(adapter('cleanup', job), { code: 1, out: { job, removed: false, reason: '1 commits that no origin branch holds' }, stderr: '' });
  assert.equal(existsSync(join(worktree, 'x.txt')), true);

  git('push', '-q', 'origin', 'HEAD:refs/heads/work');
  assert.deepEqual(adapter('cleanup', job), { code: 0, out: { job, removed: true, containers: { stopped: [], removed: [], images: [], volumes: [], kept: [] } }, stderr: '' });
  assert.equal(existsSync(worktree), false);
  assert.equal(paseo().workspaces.ws1.archived, true);
});

test('a start that cannot archive its workspace keeps the job and the worktree, and cleanup by the job id removes them', () => {
  const { repo, adapter, brief, paseo, paseoState } = setup('kept', { FAKE_PASEO_RUN_STATUS: 'created' });
  writeFileSync(paseoState, JSON.stringify({ next: 1, workspaces: {}, agents: {}, calls: [], failWorkspaceArchive: true }));
  const started = adapter('start', '--host', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', brief('work'), '--permission-mode', 'auto');
  assert.equal(started.code, 2);
  const job = /run cleanup for job ([0-9a-f-]{36})/.exec(started.stderr)[1];
  assert.equal(worktrees(repo), 2);
  // The workspace may still run an agent: cleanup archives it first and removes nothing while it cannot.
  assert.equal(adapter('cleanup', job).code, 2);
  assert.equal(worktrees(repo), 2);
  // A workspace Paseo no longer knows counts as archived.
  writeFileSync(paseoState, JSON.stringify({ ...paseo(), workspaces: {}, failWorkspaceArchive: false }));
  assert.deepEqual(adapter('cleanup', job), { code: 0, out: { job, removed: true, containers: { stopped: [], removed: [], images: [], volumes: [], kept: [] } }, stderr: '' });
  assert.equal(worktrees(repo), 1);
});
