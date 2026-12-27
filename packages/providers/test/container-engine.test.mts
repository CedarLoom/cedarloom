import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandbox } from '../src/sandbox/registry.mts';
import { runEnv } from '../src/session/start.mts';
import { workerEnv } from '../src/session/worker.mts';
import { jobContainers, removeContainers, stopContainers } from '../src/session/containers.mts';
import { requireProgram } from '@cedarloom/shared/lock';
import { hookFreeGit } from '@cedarloom/shared/git';
import { initRepo } from '../../shared/test/git-repo.mts';

// The container sandbox against a real engine, Podman here and Docker Engine in the devcontainer job of CI's ci.yml: the shared image of a pinned config, the pinned tools downloaded into the engine's
// tools volume, the CLI run in the job's container, and its stop and removal. It downloads the pinned Claude Code, Codex, gh and Node.js the
// first time, starts a container of its own and removes it; the tools volume and the shared image stay for the next run. It runs only when asked.
const ENGINE = process.env['CEDARLOOM_ENGINE_TEST'] ?? '';
// The runtime the containers run under (sandboxRuntime), the engine's default when unset.
const RUNTIME = process.env['CEDARLOOM_ENGINE_TEST_RUNTIME'] || undefined;
const skip = ENGINE ? false : 'run it alone against an engine: CEDARLOOM_ENGINE_TEST=podman node --test packages/providers/test/container-engine.test.mts';
const PLUGIN = realpathSync(fileURLToPath(new URL('../../../plugins/cedarloom/', import.meta.url)));
const IMAGE = 'mirror.gcr.io/library/buildpack-deps:bookworm-scm@sha256:c1074fbc2283024832adb97a9dab3f7717bbbb49e606cd00ccbfcdcb4ca92c8d';

// A job as start.mts launch leaves it, in root: an origin whose default branch holds the config, the user's clone of it, the job's
// worktree with its brief, and the private job folder with the settings and the staged key; the sandbox and the job it wraps.
function jobIn(root: string) {
  const box = sandbox(ENGINE);
  const worktree = join(root, 'worktree'), dir = join(root, 'job');
  // An origin whose default branch holds the config, the user's clone of it, and the job's.
  const seed = join(root, 'seed');
  mkdirSync(join(seed, '.devcontainer'), { recursive: true });
  const seedGit = initRepo(seed);
  // The container runs as the user CEDARLOOM_ENGINE_TEST_USER names, where set (the Docker CI step: on Docker Engine, which runs as
  // root, the container's root would leave files the runner cannot remove).
  const user = process.env['CEDARLOOM_ENGINE_TEST_USER'];
  writeFileSync(join(seed, '.devcontainer', 'devcontainer.json'), JSON.stringify({ image: IMAGE, ...(user ? { containerUser: user, remoteUser: user, updateRemoteUserUID: false } : {}) }));
  seedGit('add', '-A');
  seedGit('commit', '-qm', 'dev container');
  const clone = join(root, 'clone');
  for (const to of [clone, worktree]) execFileSync('git', ['clone', '-q', seed, to]);
  mkdirSync(join(worktree, '.cedarloom'));
  writeFileSync(join(worktree, '.cedarloom', 'brief.md'), 'do it');
  // The job folder as start.mts launch leaves it: private, with the settings and the staged key.
  mkdirSync(join(dir, 'signing'), { recursive: true, mode: 0o700 });
  execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', join(dir, 'signing', 'key')]);
  writeFileSync(join(dir, 'settings.json'), '{}\n');
  writeFileSync(join(dir, 'env.sh'), '');
  const configHome = join(root, 'config');
  mkdirSync(join(configHome, 'cedarloom'), { recursive: true });
  writeFileSync(join(configHome, 'cedarloom', 'cedarloom.json'), '{}\n');

  const checked = box.check([root], RUNTIME);
  assert.ok('program' in checked, JSON.stringify(checked));
  const job = { dir, worktree, repo: clone, plugin: PLUGIN, scripts: PLUGIN, plugins: [], read: [], configHome, domains: [], program: checked.program, ...(RUNTIME ? { runtime: RUNTIME } : {}), git: { gh: requireProgram('gh'), name: 'Owner', email: 'owner@example.com', provider: 'github', origin: 'https://github.com' } };
  return { box, job, program: checked.program };
}

// The engine's own exec of script in the started container of job, as its user.
const inside = (program: string, dir: string, script: string) => {
  const started = JSON.parse(readFileSync(join(dir, 'container.json'), 'utf8'));
  return spawnSync(program, ['exec', '--user', started.user, started.id, 'sh', '-c', script], { encoding: 'utf8' });
};

test('container sandbox on a real engine: the pinned Claude Code, gh and Node.js run in the job\'s container from the read-only tools volume, the brief is read-only, a second run reuses the container, and stop and cleanup reach it', { skip, timeout: 900_000 }, () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'container-')));
  const worktree = join(root, 'worktree'), dir = join(root, 'job');
  let found;
  try {
    const { box, job, program: engine } = jobIn(root);
    const tokens = { agent: { env: 'CLAUDE_CODE_OAUTH_TOKEN', value: 'test-claude-token' }, providers: { github: 'test-gh-token' } };
    const ran = () => {
      const c = box.wrap({ file: '/usr/local/bin/claude', args: ['--version'], env: process.env }, job, tokens);
      return spawnSync(c.file, c.args, { env: c.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 });
    };
    const first = ran();
    assert.equal(first.status, 0, first.stderr.slice(-4000));
    assert.equal(first.stdout.trim(), '2.1.357 (Claude Code)');
    const second = ran();
    assert.equal(second.status, 0, second.stderr.slice(-4000));
    assert.doesNotMatch(second.stderr, /devcontainer/);

    // gh and Node.js at their pins, from the tools volume, which the worker cannot write, nor its brief.
    const started = JSON.parse(readFileSync(join(dir, 'container.json'), 'utf8'));
    if (RUNTIME) assert.equal(spawnSync(engine, ['inspect', '--type', 'container', '--format', ENGINE === 'podman' ? '{{.OCIRuntime}}' : '{{.HostConfig.Runtime}}', started.id], { encoding: 'utf8' }).stdout.trim(), RUNTIME);
    const arch = started.arch;
    const versions = inside(engine, dir, `/cedarloom-tools/gh-2.108.0-${arch}/bin/gh --version | head -1; /cedarloom-tools/node-24.24.0-${arch}/bin/node --version`);
    assert.match(versions.stdout, /^gh version 2\.108\.0 .*\nv24\.24\.0\n$/, versions.stderr);
    for (const path of ['/cedarloom-tools/planted', join(worktree, '.cedarloom', 'brief.md')]) assert.notEqual(inside(engine, dir, `echo x >> '${path}'`).status, 0, path);

    found = jobContainers([worktree], [ENGINE]);
    assert.deepEqual(found.containers.map((c) => [c.id, c.running]), [[started.id, true]]);
    assert.deepEqual(stopContainers(found).kept, []);
    assert.deepEqual(jobContainers([worktree], [ENGINE]).containers.map((c) => c.running), [false]);
  } finally {
    const left = removeContainers(jobContainers([worktree], [ENGINE]), undefined, new Set());
    rmSync(root, { recursive: true, force: true });
    assert.deepEqual(left.kept, []);
  }
});

test('container sandbox on a real engine: the pinned Codex runs in the job\'s container from the tools volume, with CedarLoom and its config read-only in its own CODEX_HOME', { skip, timeout: 900_000 }, () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'container-')));
  const worktree = join(root, 'worktree'), dir = join(root, 'job');
  try {
    const { box, job, program: engine } = jobIn(root);
    const tokens = { agent: { env: 'CODEX_API_KEY', value: 'test-codex-key' }, providers: { github: 'test-gh-token' } };
    const c = box.wrap({ file: '/usr/local/bin/codex', args: ['--version'], env: process.env }, job, tokens);
    const ran = spawnSync(c.file, c.args, { env: c.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 });
    assert.equal(ran.status, 0, ran.stderr.slice(-4000));
    assert.equal(ran.stdout.trim(), 'codex-cli 0.180.0');
    const home = join(dir, 'home', '.codex');
    const files = inside(engine, dir, `test -f '${home}/plugins/cache/cedarloom/cedarloom/local/.codex-plugin/plugin.json' && grep -qx 'enabled = true' '${home}/config.toml' && echo ok`);
    assert.equal(files.stdout, 'ok\n', files.stderr);
    for (const path of [`${home}/config.toml`, `${home}/plugins/cache/cedarloom/cedarloom/local/planted`]) assert.notEqual(inside(engine, dir, `echo x >> '${path}'`).status, 0, path);
    // Codex itself finds every CedarLoom hook on and enabled there: the worker's --dangerously-bypass-hook-trust then runs them untrusted.
    const { arch } = JSON.parse(readFileSync(join(dir, 'container.json'), 'utf8'));
    const codex = `/cedarloom-tools/codex-0.180.0-${arch}/vendor/${arch === 'x64' ? 'x86_64' : 'aarch64'}-unknown-linux-musl/bin/codex`;
    const rpc = ['{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"test","version":"1"}}}', '{"jsonrpc":"2.0","method":"initialized"}', `{"jsonrpc":"2.0","id":2,"method":"hooks/list","params":{"cwds":["${worktree}"]}}`];
    const listed = inside(engine, dir, `(printf '%s\\n' ${rpc.map((l) => `'${l}'`).join(' ')}; sleep 10) | CODEX_HOME='${home}' HOME='${join(dir, 'home')}' ${codex} app-server`);
    const hooks: { pluginId: string; eventName: string; enabled: boolean }[] = listed.stdout.split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((m) => m?.id === 2)?.result?.data?.[0]?.hooks ?? [];
    const ours = hooks.filter((h) => h.pluginId === 'cedarloom@cedarloom');
    assert.ok(ours.some((h) => h.eventName === 'preToolUse') && ours.every((h) => h.enabled), listed.stdout.slice(-4000) + listed.stderr.slice(-2000));
  } finally {
    const left = removeContainers(jobContainers([worktree], [ENGINE]), undefined, new Set());
    rmSync(root, { recursive: true, force: true });
    assert.deepEqual(left.kept, []);
  }
});

test('container sandbox on a real engine: the pinned Antigravity CLI runs in the job\'s container from the tools volume, with CedarLoom read-only as its global plugin', { skip, timeout: 900_000 }, () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'container-')));
  const worktree = join(root, 'worktree'), dir = join(root, 'job');
  try {
    const { box, job, program: engine } = jobIn(root);
    const tokens = { agent: { env: 'GEMINI_API_KEY', value: 'test-gemini-key' }, providers: { github: 'test-gh-token' } };
    const c = box.wrap({ file: '/usr/local/bin/agy', args: ['--version'], env: process.env }, job, tokens);
    const ran = spawnSync(c.file, c.args, { env: c.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 });
    assert.equal(ran.status, 0, ran.stderr.slice(-4000));
    assert.match(ran.stdout, /\b1\.5\.32\b/);
    const plugin = join(dir, 'home', '.gemini', 'config', 'plugins', 'cedarloom');
    const files = inside(engine, dir, `test -f '${plugin}/hooks.json' && test -f '${plugin}/.antigravity-plugin/plugin.json' && echo ok`);
    assert.equal(files.stdout, 'ok\n', files.stderr);
    assert.notEqual(inside(engine, dir, `echo x >> '${plugin}/planted'`).status, 0);
    // The pinned agy itself loads it there, enabled, with its hooks.
    const { arch } = JSON.parse(readFileSync(join(dir, 'container.json'), 'utf8'));
    const listed = inside(engine, dir, `HOME='${join(dir, 'home')}' AGY_CLI_DISABLE_AUTO_UPDATE=true /cedarloom-tools/antigravity-1.5.32-${arch}/antigravity plugin list --json`);
    const plugins: { name: string; enabled: boolean; path: string; hooks?: string[] }[] = (() => { try { return JSON.parse(listed.stdout); } catch { return []; } })();
    const ours = plugins.find((p) => p.name === 'cedarloom');
    assert.ok(ours?.enabled && ours.path === plugin && ours.hooks?.includes('cedarloom'), listed.stdout.slice(-4000) + listed.stderr.slice(-2000));
  } finally {
    const left = removeContainers(jobContainers([worktree], [ENGINE]), undefined, new Set());
    rmSync(root, { recursive: true, force: true });
    assert.deepEqual(left.kept, []);
  }
});

// An opt-in headless Antigravity worker on a real Gemini API key, which it bills: the key comes from CEDARLOOM_TEST_GEMINI_KEY, and every
// failure message passes through hide. Both tests share the one run, which the first of them to run starts. The key leaves this process's
// environment at once, so no helper it starts (git, ssh-keygen, the engine) inherits it: only the runner gets it, on its stdin.
const KEY = process.env['CEDARLOOM_TEST_GEMINI_KEY']?.trim() ?? '';
delete process.env['CEDARLOOM_TEST_GEMINI_KEY'];
const keySkip = skip || (KEY ? false : 'set CEDARLOOM_TEST_GEMINI_KEY to a Gemini API key for workers, beside CEDARLOOM_ENGINE_TEST, to run it');
const PLAIN = fileURLToPath(new URL('../src/session/plain.mts', import.meta.url));
const BRIEF = 'Create the file hello.txt in this folder holding the single line hello. Then commit it on the current branch: git add hello.txt, then git commit -m "Add hello". Do not push, and change nothing else.\n';
const hide = (text: string) => text.replaceAll(KEY, '<key>');
type HeadlessRun = { root: string; job: ReturnType<typeof jobIn>['job']; engine: string; before: string; ended: string; runner: string };
let headless: { root: string; run?: HeadlessRun; error?: Error } | undefined;

// The job's runner as start.mts launch hands it the job, without the start's probe: in the job folder, with the variables launch passes,
// the tokens on its stdin, the CLI's output in output.jsonl and its stderr in worker.log, where the runner logs how the CLI ended (ended,
// its last such line; runner, how the runner itself ended). The worker's branch head before it. The job's containers are stopped
// before anything reads what the worker left: no process of the worker changes it during the checks.
function headlessRun(): HeadlessRun {
  if (headless?.error) throw headless.error;
  if (headless?.run) return headless.run;
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'container-')));
  headless = { root };
  try {
    const { job, program: engine } = jobIn(root);
    writeFileSync(join(job.worktree, '.cedarloom', 'brief.md'), BRIEF);
    const before = execFileSync('git', ['-C', job.worktree, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const output = openSync(join(job.dir, 'output.jsonl'), 'a', 0o600), log = openSync(join(job.dir, 'worker.log'), 'a', 0o600);
    let ran;
    try {
      const env = Object.fromEntries(Object.entries(workerEnv()).filter(([k]) => runEnv(k)));
      ran = spawnSync(process.execPath, [PLAIN, 'run', join(job.dir, 'output.jsonl'), '/usr/local/bin/agy', JSON.stringify({ agent: 'antigravity' }), ENGINE, JSON.stringify(job)], { cwd: job.dir, env, input: JSON.stringify({ agent: { value: KEY }, providers: { github: 'test-gh-token' } }), stdio: ['pipe', output, log], timeout: 840_000, killSignal: 'SIGKILL' });
    } finally {
      closeSync(output);
      closeSync(log);
    }
    const left = stopContainers(jobContainers([job.worktree], [ENGINE])).kept;
    if (left.length) throw new Error(`the job's container still runs: ${left.join('; ')}`);
    const ended = hide(readFileSync(join(job.dir, 'worker.log'), 'utf8').split('\n').filter((l) => l.includes(' worker ended: ')).at(-1) ?? '');
    return (headless.run = { root, job, engine, before, ended, runner: ran.error ? hide(ran.error.message) : `exit ${ran.status ?? ran.signal}` });
  } catch (error) {
    headless.error = new Error(hide((error as Error).message));
    throw headless.error;
  }
}

// The end of the worker's log, the key hidden, and how the runner ended, for a failure message.
const logTail = (run: HeadlessRun) => `${hide(readFileSync(join(run.job.dir, 'worker.log'), 'utf8')).slice(-4000)}\nrunner: ${run.runner}`;
// git in the worker's worktree, whose config the worker wrote: through hookFreeGit, with its errors' key hidden.
const workerGit = (run: HeadlessRun, ...args: string[]) => {
  try { return hookFreeGit(run.job.worktree)(...args).trim(); } catch (error) { throw new Error(hide((error as Error).message)); }
};

after(() => {
  if (!headless) return;
  try {
    assert.deepEqual(removeContainers(jobContainers([join(headless.root, 'worktree')], [ENGINE]), undefined, new Set()).kept, []);
  } finally {
    rmSync(headless.root, { recursive: true, force: true });
  }
});

test('container antigravity headless run: a container Antigravity worker on a Gemini API key runs its brief headless, from start to a commit on its branch, and writes nothing under its config folder', { skip: keySkip, timeout: 900_000 }, () => {
  const run = headlessRun();
  assert.match(run.ended, / worker ended: exit code 0$/, logTail(run));
  assert.ok(Number(workerGit(run, 'rev-list', '--count', `${run.before}..HEAD`)) >= 1, logTail(run));
  assert.equal(hide(workerGit(run, 'show', 'HEAD:hello.txt')), 'hello');
  assert.equal(workerGit(run, 'status', '--porcelain', '--', 'hello.txt'), '');
  // What the CLI changed under its config folder, by the engine's diff of the stopped container: all but the mount points of jobIn's config file.
  const { id } = JSON.parse(readFileSync(join(run.job.dir, 'container.json'), 'utf8'));
  const { configHome } = run.job;
  const mounted = [join(configHome, 'cedarloom'), join(configHome, 'cedarloom', 'cedarloom.json')];
  const written = execFileSync(run.engine, ['diff', id], { encoding: 'utf8' }).split('\n').map((l) => l.slice(2)).filter((p) => p.startsWith(`${configHome}/`) && !mounted.includes(p));
  assert.deepEqual(written.map(hide), []);
});

test('container antigravity key stays private: after the headless run the key is in no file of the job folder, the worktree or any of its git objects, nor in a log line', { skip: keySkip, timeout: 900_000 }, () => {
  const run = headlessRun();
  // Whatever the CLI's exit: once the container started, the key reached it. A run whose container never started proves nothing.
  assert.ok(existsSync(join(run.job.dir, 'container.json')), `the container never started, so the key never reached it\n${logTail(run)}`);
  const key = Buffer.from(KEY);
  // Each regular file below folder, through no link: a worker's FIFO or link out of its job is never opened.
  const files = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? files(join(folder, d.name)) : d.isFile() ? [join(folder, d.name)] : []);
  // worker.log and output.jsonl, the run's log lines, are files of the job folder.
  const holding = [run.job.dir, run.job.worktree].flatMap(files).filter((f) => readFileSync(f).includes(key)).map((f) => hide(relative(run.root, f)));
  assert.deepEqual(holding, []);
  // Each object of the worktree's repository, unpacked, those no branch reaches too.
  assert.ok(!workerGit(run, 'cat-file', '--batch-all-objects', '--batch').includes(KEY), 'a git object of the worktree holds the key');
});
