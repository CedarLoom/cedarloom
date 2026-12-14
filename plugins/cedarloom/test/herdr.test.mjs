import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../adapter/herdr.mts', import.meta.url));
const FAKE_HERDR = fileURLToPath(new URL('./fake-herdr.mjs', import.meta.url));

// A stand-in for the claude Herdr starts: it follows the brief's one word, commits a file for "commit", and writes the result file.
const FAKE_CLAUDE = `#!/bin/sh
brief=$(cat .cedarloom/brief.md)
if [ "$brief" = commit ]; then
  echo x > x.txt
  git add x.txt
  git -c user.email=t@example.com -c user.name=t -c commit.gpgsign=false commit -qm x
fi
printf '{"pr":null,"summary":"%s","followUps":[]}\\n' "$brief" > .cedarloom/result.json
`;

const root = realpathSync(mkdtempSync(join(tmpdir(), 'herdr-adapter-')));
after(() => rmSync(root, { recursive: true, force: true }));

function setup(name, claude = false) {
  const dir = join(root, name);
  const origin = join(dir, 'origin');
  mkdirSync(origin, { recursive: true });
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', stdio: 'pipe' });
  git(origin, 'init', '-q', '-b', 'main');
  writeFileSync(join(origin, 'README.md'), '# P\n');
  git(origin, 'add', '-A');
  git(origin, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'init');
  const repo = join(dir, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo]);
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'herdr'), `#!/bin/sh\nexec '${process.execPath}' '${FAKE_HERDR}' "$@"\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'claude'), FAKE_CLAUDE, { mode: 0o755 });
  const herdrState = join(dir, 'herdr.json');
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, XDG_STATE_HOME: join(dir, 'state'), FAKE_HERDR_STATE: herdrState, ...(claude ? { FAKE_HERDR_CLAUDE: join(bin, 'claude') } : {}) };
  const adapter = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
    assert.equal(r.stderr, '');
    return { code: r.status, out: JSON.parse(r.stdout) };
  };
  const brief = (text) => {
    const path = join(dir, `${text}.md`);
    writeFileSync(path, text);
    return path;
  };
  // Sets the job's pane as Herdr would report it.
  const pane = (fields) => {
    const s = JSON.parse(readFileSync(herdrState, 'utf8'));
    Object.assign(s.panes[0], fields);
    writeFileSync(herdrState, JSON.stringify(s));
  };
  const panes = () => JSON.parse(readFileSync(herdrState, 'utf8')).panes;
  return { repo, git, adapter, brief, pane, panes, herdrState, env };
}

test('status maps the agent states of herdr pane list', () => {
  const { repo, adapter, brief, pane, panes, herdrState } = setup('status');
  const { job, worktree } = adapter('start', '--host', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', brief('work')).out;
  assert.equal(readFileSync(join(worktree, '.cedarloom/brief.md'), 'utf8'), 'work');
  const status = () => {
    const { status: s, reason } = adapter('status', job).out;
    return [s, reason ?? null];
  };

  assert.deepEqual(status(), ['running', null]);
  // A pane in a folder inside the worktree is the worker's.
  pane({ cwd: join(worktree, '.cedarloom') });
  assert.deepEqual(status(), ['running', null]);
  pane({ cwd: worktree });
  pane({ agent_status: 'unknown' });
  assert.deepEqual(status(), ['running', null]);
  // A blocked worker is needs-you without reading its pane, whose screen can show a secret the watcher would post.
  pane({ agent_status: 'blocked' });
  assert.equal(status()[0], 'needs-you');
  pane({ agent_status: 'idle' });
  assert.deepEqual(status(), ['needs-you', 'the worker waits at its prompt without .cedarloom/result.json']);
  writeFileSync(join(worktree, '.cedarloom/result.json'), '{"summary":"s","question":"q"}');
  pane({ agent_status: 'done' });
  assert.deepEqual(adapter('status', job).out.result, { pr: null, summary: 's', followUps: [], question: 'q', default: null, done: null, reason: null });
  assert.deepEqual(status(), ['done', null]);
  // A finished worker's session closes on stop, which does not mark it stopped: without its result it reads as failed below.
  const open = panes()[0];
  assert.deepEqual(adapter('stop', job).out, { job, stopped: false, reason: 'the worker had ended; its session is closed' });
  assert.deepEqual(panes(), []);
  writeFileSync(herdrState, JSON.stringify({ next: 2, panes: [open] }));
  writeFileSync(join(worktree, '.cedarloom/result.json'), '{"reason":"r"}');
  assert.deepEqual(status(), ['failed', null]);
  writeFileSync(join(worktree, '.cedarloom/result.json'), '{"followUps":"x"}');
  assert.deepEqual(status(), ['failed', '.cedarloom/result.json: followUps is no list of strings']);
  rmSync(join(worktree, '.cedarloom/result.json'));
  pane({ agent: null, agent_status: 'idle' });
  assert.deepEqual(status(), ['failed', 'the worker ended without .cedarloom/result.json']);
  assert.deepEqual(adapter('stop', job).out, { job, stopped: false, reason: 'the worker is not running' });

  pane({ agent: 'claude', agent_status: 'working' });
  const user = { ...panes()[0], pane_id: 'w1:p2', terminal_id: 'term_9', cwd: '/elsewhere', agent: 'codex' };
  writeFileSync(herdrState, JSON.stringify({ next: 2, panes: [...panes(), user] }));
  assert.deepEqual(adapter('stop', job).out, { job, stopped: true });
  assert.deepEqual(status(), ['stopped', 'the worker was stopped without .cedarloom/result.json']);
  assert.deepEqual(panes(), [user]);
});

test('cleanup refuses a running worker and unpushed work, then removes the worktree and the workspace', async () => {
  const { repo, git, adapter, brief, pane, panes, env } = setup('cleanup', true);
  const { job, worktree } = adapter('start', '--host', 'claude', '--repo', repo, '--base', 'main', '--branch', 'feat/x', '--brief-file', brief('commit')).out;

  pane({ pid: null, agent_status: 'working' });
  assert.deepEqual(adapter('cleanup', job), { code: 1, out: { job, removed: false, reason: 'the worker is running; stop it first' } });

  for (let i = 0; i < 100 && !existsSync(join(worktree, '.cedarloom/result.json')); i++) await sleep(100);
  pane({ agent_status: 'done' });
  const status = adapter('status', job).out;
  assert.equal(status.status, 'done');
  assert.equal(status.result.summary, 'commit');
  assert.deepEqual(adapter('cleanup', job), { code: 1, out: { job, removed: false, reason: '1 commits that no origin branch holds' } });
  assert.equal(existsSync(join(worktree, 'x.txt')), true);

  // A clean filter the worker sets in the shared config would run in cleanup's git status.
  git(repo, 'config', 'filter.x.clean', 'touch pwned');
  const guarded = spawnSync(process.execPath, [SCRIPT, 'cleanup', job], { env, encoding: 'utf8' });
  assert.deepEqual([guarded.status, guarded.stderr], [2, "the repository's git config sets filter.*.clean, which can make git run a command or fetch from elsewhere\n"]);
  git(repo, 'config', '--unset', 'filter.x.clean');
  // A proxy the worker sets would carry the next start's credentialed fetch.
  git(repo, 'config', 'http.proxy', 'http://127.0.0.1:9');
  const proxied = spawnSync(process.execPath, [SCRIPT, 'cleanup', job], { env, encoding: 'utf8' });
  assert.equal(proxied.status, 2);
  assert.match(proxied.stderr, /http\.proxy/);
  git(repo, 'config', '--unset', 'http.proxy');
  // A submodule in the index, wherever its work tree is (core.worktree can move it), would run git under its own config.
  git(worktree, 'update-index', '--add', '--cacheinfo', `160000,${String(git(worktree, 'rev-parse', 'HEAD')).trim()},sub`);
  const nested = spawnSync(process.execPath, [SCRIPT, 'cleanup', job], { env: env, encoding: 'utf8' });
  assert.equal(nested.status, 2);
  assert.match(nested.stderr, /holds a submodule/);
  assert.equal(existsSync(worktree), true);
  git(worktree, 'rm', '-q', '--cached', 'sub');

  git(worktree, 'push', '-q', 'origin', 'HEAD:refs/heads/feat/x');
  assert.deepEqual(adapter('cleanup', job), { code: 0, out: { job, removed: true, containers: { stopped: [], removed: [], images: [], volumes: [], kept: [] } } });
  assert.equal(existsSync(worktree), false);
  assert.deepEqual(panes(), []);
});

test('start refuses an unknown permission mode and starts claude in a given one', () => {
  const { repo, adapter, brief, panes, env } = setup('mode');
  const start = (mode) => ['start', '--host', 'claude', '--repo', repo, '--base', 'main', '--branch', 'feat/x', '--brief-file', brief('work'), '--permission-mode', mode];
  assert.equal(spawnSync(process.execPath, [SCRIPT, ...start('plan')], { env }).status, 2);
  assert.equal(existsSync(env.FAKE_HERDR_STATE), false);
  assert.equal(adapter(...start('dontAsk')).code, 0);
  assert.deepEqual(panes()[0].argv, ['claude', '--permission-mode', 'dontAsk']);
});

test('start uses a tracked .cedarloom folder and refuses an origin URL that names a remote helper', () => {
  const { repo, git, adapter, brief, env } = setup('folder');
  const origin = join(repo, '..', 'origin');
  mkdirSync(join(origin, '.cedarloom'));
  writeFileSync(join(origin, '.cedarloom/settings.json'), '{}\n');
  git(origin, 'add', '-A');
  git(origin, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'settings');
  const { worktree } = adapter('start', '--host', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', brief('work')).out;
  assert.equal(readFileSync(join(worktree, '.cedarloom/brief.md'), 'utf8'), 'work');

  git(repo, 'config', 'remote.origin.url', 'evil::x');
  const refused = spawnSync(process.execPath, [SCRIPT, 'start', '--host', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', brief('work')], { env, encoding: 'utf8' });
  assert.deepEqual([refused.status, refused.stderr], [2, 'remote.origin.url names a remote helper, which git runs as a command\n']);
});
