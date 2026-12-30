import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { terminalStatus } from '../src/session/terminal.mts';
import { pluginList, unmet } from '../../shared/test/fake-claude.mts';
import { clonedRepo, initRepo } from '../../shared/test/git-repo.mts';
import { gone, killGroup, stopAfter } from '../../shared/test/leftovers.mts';

const SCRIPT = fileURLToPath(new URL('../src/session/terminal.mts', import.meta.url));

test('terminal provider: the status follows the result file first, then the recorded worker and the hooks\' state', () => {
  const result = (reason: string | null) => ({ pr: null, summary: 's', followUps: [], question: null, default: null, done: null, rerun: null, reason });
  const at = (o: Partial<Parameters<typeof terminalStatus>[0]>) => terminalStatus({ alive: true, state: null, result: null, error: null, writing: false, ...o });
  assert.deepEqual(at({ result: result(null) }), { status: 'done', result: result(null) });
  assert.deepEqual(at({ alive: false, result: result('gave up') }), { status: 'failed', result: result('gave up') });
  assert.equal(at({ state: 'needs-you' }).status, 'needs-you');
  assert.deepEqual(at({ state: 'running' }), { status: 'running', result: null });
  // A result file that does not parse yet while the worker runs is one it is still writing.
  assert.deepEqual(at({ error: 'not JSON', writing: true }), { status: 'running', result: null });
  // A result file that parsed and was refused stays refused.
  assert.deepEqual(at({ error: 'pr refused' }), { status: 'failed', result: null, reason: 'pr refused' });
  assert.deepEqual(at({ alive: false, error: 'not JSON' }), { status: 'failed', result: null, reason: 'not JSON' });
  assert.deepEqual(at({ alive: false, state: 'needs-you' }), { status: 'stopped', result: null });
});

// A stand-in for interactive claude: lists one plugin, else records its arguments and its Compose project, waits for the test's go, writes the result file and stays open, as a session does.
const FAKE_CLAUDE = `#!/bin/sh
${pluginList('\'[{"id":"other@x"}]\'')}
printf '%s\\n%s\\n' "$*" "$COMPOSE_PROJECT_NAME" > "$ARGS_FILE"
while [ ! -e "$GO_FILE" ]; do sleep 0.1; done
mkdir -p .cedarloom
printf '{"pr":null,"summary":"done","followUps":[]}\\n' > .cedarloom/result.json
exec sleep 30
`;

// A temporary repository, a fake claude first on PATH and the terminal provider.
function fakeWorld() {
  const root = mkdtempSync(join(tmpdir(), 'session-terminal-'));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  initRepo(origin);
  const repo = join(root, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo]);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), FAKE_CLAUDE, { mode: 0o755 });
  // A space and a quote in the state folder: every path in the launch script and the hooks is quoted for sh.
  const state = join(root, "st a't'e");
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_STATE_HOME: state, ARGS_FILE: join(root, 'args'), GO_FILE: join(root, 'go') };
  const provider = (...args: string[]) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
    assert.equal(r.stderr, '');
    return { code: r.status, out: JSON.parse(r.stdout) };
  };
  provider.env = env;
  const until = async (job: string, wanted: string) => {
    let status;
    for (let i = 0; i < 100 && status?.status !== wanted; i++) {
      status = provider('status', job).out;
      if (status.status !== wanted) await sleep(100);
    }
    assert.equal(status.status, wanted);
    return status;
  };
  return { root, repo, state, provider, until };
}

// Runs body with fakeWorld, then ends the fake claude and its children even when body throws. The provider starts the launch script
// detached, so the worker it records before start returns, which becomes the fake claude, leads its own process group.
async function withFakeClaude(body: (world: ReturnType<typeof fakeWorld>) => Promise<void>) {
  const world = fakeWorld();
  try {
    await body(world);
  } finally {
    const jobs = join(world.state, 'cedarloom', 'session', 'terminal');
    for (const job of existsSync(jobs) ? readdirSync(jobs).filter((name) => name !== 'slots') : []) {
      const { pid } = JSON.parse(readFileSync(join(jobs, job, 'job.json'), 'utf8'));
      killGroup(pid);
    }
  }
}

test('terminal provider: start launches the script through the prefix, claude gets the mode, settings and --plugin-dir, the hooks set needs-you and running, a written result is done while the session stays open, cleanup ends it and removes the worktree', () => withFakeClaude(async ({ root, repo, state, provider, until }) => {
  writeFileSync(join(root, 'brief.md'), 'the brief');
  const extPlugin = join(root, 'ext-plugin');
  mkdirSync(extPlugin, { recursive: true });
  const linkPlugin = join(root, 'link-plugin');
  symlinkSync(extPlugin, linkPlugin);
  const worktrees = () => execFileSync('git', ['-C', repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' }).match(/^worktree /gm)?.length;
  for (const badDir of [join(root, 'missing-plugin'), linkPlugin, `${linkPlugin}/`]) {
    const refused = spawnSync(process.execPath, [SCRIPT, 'start', '--agent', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'acceptEdits', '--terminal-command', '["/bin/sh"]', '--plugins', JSON.stringify([badDir])], { env: { ...process.env, XDG_STATE_HOME: state }, encoding: 'utf8' });
    assert.equal(refused.status, 2, badDir);
    assert.equal(worktrees(), 1, `no worktree created for ${badDir}`);
  }

  const start = ['start', '--agent', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'acceptEdits', '--terminal-command', '["/bin/sh"]', '--plugins', JSON.stringify([extPlugin])];
  const unloaded = spawnSync(process.execPath, [SCRIPT, ...start], { env: { ...provider.env, FAKE_CHECKED: unmet('cedarloom@cedarloom') }, encoding: 'utf8' });
  assert.equal(unloaded.status, 3);
  assert.match(unloaded.stderr, /refused start: Claude Code would run the worker without CedarLoom: Dependency "cedarloom-skills@cedarloom" is disabled/);
  assert.deepEqual([worktrees(), existsSync(join(root, 'args'))], [1, false]);

  const { job, worktree } = provider(...start).out;
  const dir = join(state, 'cedarloom', 'session', 'terminal', job);
  for (let i = 0; i < 100 && !existsSync(join(root, 'args')); i++) await sleep(100);
  // The prompt names the brief's copy in the worktree, and --plugin-dir follows --settings.
  const args = readFileSync(join(root, 'args'), 'utf8');
  assert.ok(args.startsWith(`--permission-mode acceptEdits --settings ${join(dir, 'settings.json')} --plugin-dir `) && args.includes('.cedarloom/brief.md'), args);
  // The launch script sets the Compose project: the terminal window does not inherit this call's environment.
  assert.ok(args.endsWith(`\nrepo-${job.slice(0, 8)}\n`), args);
  assert.equal(readFileSync(join(worktree, '.cedarloom', 'brief.md'), 'utf8'), 'the brief');
  assert.equal(provider('status', job).out.status, 'running');

  const { hooks, permissions, enabledPlugins } = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));
  // The plain worker's deny rules and plugin allowlist come with the hooks.
  assert.ok(permissions.deny.includes('Bash(git stash:*)'));
  assert.deepEqual(enabledPlugins, { 'other@x': false, 'cedarloom@cedarloom': true, 'cedarloom-skills@cedarloom': true });
  const hook = (event: string, input: string) => assert.equal(spawnSync('/bin/sh', ['-c', hooks[event][0].hooks[0].command], { input, encoding: 'utf8' }).status, 0);
  hook('Notification', JSON.stringify({ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' }));
  // The notification's text is the worker's: the watcher posts the reason, so it never carries that text.
  const waiting = provider('status', job).out;
  assert.equal(waiting.status, 'needs-you');
  assert.equal(waiting.session, null);
  assert.ok(!JSON.stringify(waiting).includes('permission to use Bash'), JSON.stringify(waiting));
  hook('PostToolUse', '{}');
  assert.equal(provider('status', job).out.status, 'running');

  writeFileSync(join(root, 'go'), '');
  await until(job, 'done');
  const { pid } = JSON.parse(readFileSync(join(dir, 'job.json'), 'utf8'));
  assert.deepEqual(provider('cleanup', job), { code: 0, out: { job, removed: true, containers: { stopped: [], removed: [], images: [], volumes: [], kept: [] } } });
  assert.ok(await gone(pid), `the worker ${pid} still runs`);
}));

test('terminal provider: worker environment: a Claude Code worker\'s settings pin what its terminal window sets, not what the caller has', () => withFakeClaude(async ({ root, repo, state, provider }) => {
  writeFileSync(join(root, 'brief.md'), 'the brief');
  delete provider.env['GH_HOST'];
  const { job } = provider('start', '--agent', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'acceptEdits', '--terminal-command', '["/usr/bin/env","GH_HOST=window.example","CEDARLOOM_PLUGIN_DIR=/other/worker","/bin/sh"]').out;
  for (let i = 0; i < 100 && !existsSync(join(root, 'args')); i++) await sleep(100);
  const pinned = JSON.parse(readFileSync(join(state, 'cedarloom', 'session', 'terminal', job, 'settings.json'), 'utf8')).env;
  // The plugin folder of the worker whose window it opened from would pick the plugin its cedarloom command runs.
  assert.deepEqual([pinned.GH_HOST, pinned.CEDARLOOM_PLUGIN_DIR], ['window.example', '']);

  // A variable the window alone holds, over which a project file sets a value: the start says why the worker never began.
  mkdirSync(join(repo, '.claude'), { recursive: true });
  writeFileSync(join(repo, '.claude', 'settings.local.json'), '{"env":{"API_KEY":"project"}}');
  const refused = spawnSync(process.execPath, [SCRIPT, 'start', '--agent', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'acceptEdits', '--terminal-command', '["/usr/bin/env","API_KEY=window","/bin/sh"]'], { env: provider.env, encoding: 'utf8' });
  assert.equal(refused.status, 3, refused.stderr);
  assert.match(refused.stderr, /^refused start: .*sets API_KEY,/);
}));

test('terminal provider: an OpenCode worker gets its model route\'s key and address, and no file of the job holds the key', () => withFakeClaude(async ({ root, repo, state, provider }) => {
  const openDir = join(root, 'opencode'), config = join(root, 'config', 'cedarloom'), key = join(root, 'key'), got = join(root, 'got');
  for (const folder of [openDir, config]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(root, 'brief.md'), 'the brief');
  writeFileSync(key, 'planted-model-key\n', { mode: 0o600 });
  writeFileSync(join(openDir, 'opencode.json'), JSON.stringify({ plugins: [fileURLToPath(new URL('../../../plugins/cedarloom/', import.meta.url))] }));
  writeFileSync(join(config, 'cedarloom.json'), JSON.stringify({ workers: { models: { 'openai-compatible': { baseUrl: 'https://llm.example.com/v1', file: key } } } }));
  writeFileSync(join(root, 'bin', 'opencode'), `#!/bin/sh\nprintf '%s %s' "$OPENAI_COMPATIBLE_BASE_URL" "$OPENAI_COMPATIBLE_API_KEY" > '${got}.new' && mv '${got}.new' '${got}'\nexec sleep 30\n`, { mode: 0o755 });
  Object.assign(provider.env, { XDG_CONFIG_HOME: join(root, 'config'), OPENCODE_CONFIG_DIR: openDir });
  const { job } = provider('start', '--agent', 'opencode', '--repo', repo, '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'auto', '--model', 'openai-compatible/openai/gpt-oss-20b', '--terminal-command', '["/bin/sh"]').out;
  for (let i = 0; i < 100 && !existsSync(got); i++) await sleep(100);
  assert.equal(readFileSync(got, 'utf8'), 'https://llm.example.com/v1 planted-model-key');
  const dir = join(state, 'cedarloom', 'session', 'terminal', job);
  for (const file of readdirSync(dir, { withFileTypes: true })) if (!file.isDirectory()) assert.equal(readFileSync(join(dir, file.name), 'utf8').includes('planted-model-key'), false, file.name);
}));

test('terminal provider: detached process ends with its worker: a stop ends the process a worker detached and launch.log names it, and a cleanup --dry-run after a crash ends none', (t) => withFakeClaude(async ({ root, repo, state, provider }) => {
  stopAfter(t, root);
  writeFileSync(join(root, 'brief.md'), 'the brief');
  writeFileSync(join(root, 'bin', 'claude'), `#!/bin/sh
${pluginList()}
'${process.execPath}' -e 'const c = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 120000)", "left-server"], { detached: true, stdio: "ignore" }); require("node:fs").writeFileSync(process.env.TMPDIR + "/pid", String(c.pid)); c.unref()'
exec sleep 120
`, { mode: 0o755 });
  const worker = async () => {
    const { job } = provider('start', '--agent', 'claude', '--repo', repo, '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'acceptEdits', '--terminal-command', '["/bin/sh"]').out;
    const dir = join(state, 'cedarloom', 'session', 'terminal', job);
    let left = 0;
    for (let i = 0; i < 100 && !left; i++) { try { left = Number(readFileSync(join(dir, 'tmp', 'pid'), 'utf8')); } catch { await sleep(100); } }
    assert.ok(left);
    return { job, dir, left };
  };
  const crashed = await worker();
  const { pid } = JSON.parse(readFileSync(join(crashed.dir, 'job.json'), 'utf8'));
  process.kill(pid, 'SIGKILL');
  assert.equal(await gone(pid), true);
  assert.equal(provider('cleanup', crashed.job, '--dry-run').out.dryRun, true);
  assert.doesNotThrow(() => process.kill(crashed.left, 0));

  const { job, dir, left } = await worker();
  assert.deepEqual(provider('stop', job).out, { job, stopped: true });
  assert.equal(await gone(left), true);
  assert.match(readFileSync(join(dir, 'launch.log'), 'utf8'), new RegExp(`^\\S+Z process left by the worker stopped: ${left} .*left-server$`, 'm'));
}));

test('terminal provider: capabilities reports plugins and needsYou for claude only and refuses an unknown agent', () => {
  const cap = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, 'capabilities', ...args], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(cap('--agent', 'claude').stdout), { permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: true, needsYou: true, limit: false, link: false, account: true, worktree: true, read: true });
  assert.deepEqual(JSON.parse(cap('--agent', 'codex').stdout), { permissionMode: true, plugins: false, worktreesBesideClone: true, terminalCommand: true, needsYou: false, limit: false, link: false, account: false, worktree: true, read: true });
  assert.deepEqual(JSON.parse(cap('--agent', 'antigravity').stdout), { permissionMode: true, plugins: false, worktreesBesideClone: true, terminalCommand: true, needsYou: false, limit: false, link: false, account: false, worktree: true, read: true });
  assert.equal(cap('--agent', 'gemini').status, 2);
});

// A sandboxed terminal start's world: a clone of a bare origin; on PATH a fake srt that logs its call and runs the command after its --,
// fakes of bubblewrap's tools, a gh, and a claude that writes its token's variable and its arguments, then the result file; and the
// user config's credentials in files only this user reads, with a key for signing. The claude renames its file into place, so the
// test, which reads it once it exists, never reads it half written.
function sandboxedWorld(work = `printf '%s\\n%s\\n' "$CLAUDE_CODE_OAUTH_TOKEN" "$*" > "$WORKER.tmp"\nmv "$WORKER.tmp" "$WORKER"\nmkdir -p .cedarloom\nprintf '{"pr":null,"summary":"done","followUps":[]}\\n' > .cedarloom/result.json\n`) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'terminal-srt-')));
  const clone = clonedRepo(root);
  const bin = join(root, 'bin');
  const pkg = join(root, 'srt', 'node_modules', '@anthropic-ai', 'sandbox-runtime');
  mkdirSync(join(pkg, 'dist'), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(pkg, 'package.json'), '{"name":"@anthropic-ai/sandbox-runtime","type":"module"}\n');
  writeFileSync(join(pkg, 'dist', 'cli.js'), `import { appendFileSync } from 'node:fs';\nimport { spawnSync } from 'node:child_process';\nif (process.argv[2] === '--version') { console.log('0.0.84'); process.exit(0); }\nconst at = process.argv.indexOf('--');\nappendFileSync(${JSON.stringify(join(root, 'srt-calls'))}, process.argv[at + 1] + '\\n');\nprocess.exit(spawnSync(process.argv[at + 1], process.argv.slice(at + 2), { stdio: 'inherit' }).status ?? 1);\n`, { mode: 0o755 });
  for (const arch of ['x64', 'arm64']) {
    mkdirSync(join(pkg, 'vendor', 'seccomp', arch), { recursive: true });
    writeFileSync(join(pkg, 'vendor', 'seccomp', arch, 'apply-seccomp'), '#!/bin/sh\n', { mode: 0o755 });
  }
  symlinkSync(join(pkg, 'dist', 'cli.js'), join(bin, 'srt'));
  for (const tool of ['bwrap', 'socat', 'rg']) writeFileSync(join(bin, tool), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\ncase "$1" in --version) echo '2.1.354 (Claude Code)'; exit 0 ;; esac\n${pluginList()}\nWORKER=${JSON.stringify(join(root, 'worker'))}\n${work}`, { mode: 0o755 });
  const secrets = join(root, 'home', '.local', 'share', 'cedarloom-secrets');
  mkdirSync(secrets, { recursive: true, mode: 0o700 });
  writeFileSync(join(secrets, 'claude'), `${TOKEN}\n`, { mode: 0o600 });
  writeFileSync(join(secrets, 'gh'), 'test-gh-token-XYZ\n', { mode: 0o600 });
  execFileSync('/usr/bin/ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'cedarloom-test', '-f', join(secrets, 'key')]);
  const configHome = join(root, 'config');
  mkdirSync(join(configHome, 'cedarloom'), { recursive: true });
  writeFileSync(join(configHome, 'cedarloom', 'cedarloom.json'), JSON.stringify({ workers: { claudeToken: { file: join(secrets, 'claude') }, tokens: { github: { file: join(secrets, 'gh') } }, signingKey: { file: join(secrets, 'key') } } }));
  writeFileSync(join(root, 'brief.md'), 'the brief');
  const env = { ...process.env, HOME: join(root, 'home'), PATH: `${bin}${delimiter}/usr/bin${delimiter}/bin`, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: configHome, CLAUDE_CONFIG_DIR: join(root, 'claude') };
  const start = (path = env.PATH, ...more: string[]) => spawnSync(process.execPath, [SCRIPT, 'start', '--agent', 'claude', '--repo', clone, '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'auto', '--terminal-command', '["/bin/sh"]', '--sandbox', 'srt', ...more], { env: { ...env, PATH: path }, encoding: 'utf8' });
  const call = (...args: string[]) => JSON.parse(spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' }).stdout);
  const jobs = () => { try { return readdirSync(join(root, 'state', 'cedarloom', 'session', 'terminal')).filter((n) => n !== 'slots'); } catch { return []; } };
  return { root, clone, start, call, jobs };
}
const TOKEN = 'test-claude-token-XYZ';

test('terminal provider: a terminal worker runs sandboxed: on Linux under srt, its token reaching the CLI through the runner and never the launch script; refused where the sandbox cannot run, on macOS and without srt', async () => {
  const { root, clone, start, call, jobs } = sandboxedWorld();
  try {
    if (process.platform !== 'linux') {
      const refused = start();
      assert.equal(refused.status, 3, refused.stderr);
      assert.match(refused.stderr, /^refused start: srt: runs a terminal worker on Linux only/);
      assert.deepEqual([jobs(), existsSync(join(root, 'worker'))], [[], false]);
      return;
    }
    const noSrt = start(`${join(root, 'bin')}-none${delimiter}/usr/bin${delimiter}/bin`);
    assert.equal(noSrt.status, 3, noSrt.stderr);
    assert.match(noSrt.stderr, /srt/);
    assert.deepEqual([jobs(), existsSync(join(root, 'worker'))], [[], false]);
    const started = start();
    assert.equal(started.status, 0, started.stderr);
    const { job } = JSON.parse(started.stdout);
    const dir = join(root, 'state', 'cedarloom', 'session', 'terminal', job);
    for (let i = 0; i < 100 && !existsSync(join(root, 'worker')); i++) await sleep(100);
    const [token, args = ''] = readFileSync(join(root, 'worker'), 'utf8').split('\n');
    assert.equal(token, TOKEN);
    assert.match(args, /--permission-mode auto --settings /);
    // srt ran the probe's /usr/bin/true, then the CLI.
    assert.deepEqual(readFileSync(join(root, 'srt-calls'), 'utf8').trim().split('\n').at(-1)?.endsWith('claude'), true);
    for (const file of ['run.sh', 'job.json']) assert.ok(!readFileSync(join(dir, file), 'utf8').includes(TOKEN), file);
    assert.equal(existsSync(join(dir, 'tokens')), false);
    for (let i = 0; i < 100 && call('status', job).status !== 'done'; i++) await sleep(100);
    // The watcher's cleanup takes a job's own clone by these two.
    const { status: state, sandbox, repo } = call('status', job);
    assert.deepEqual([state, sandbox, repo], ['done', 'srt', clone]);
    assert.equal(call('cleanup', job).removed, true);
  } finally {
    for (const id of jobs()) rmSync(`/tmp/cedarloom-srt-${id}`, { recursive: true, force: true });
  }
});

test('step output paths: a sandboxed terminal worker\'s srt reads each folder start --read names and writes none of them', { skip: process.platform !== 'linux' && 'srt runs a terminal worker on Linux only' }, async () => {
  const { root, start, call, jobs } = sandboxedWorld();
  try {
    const outputs = join(root, 'run.out', 'a');
    mkdirSync(outputs, { recursive: true });
    const started = start(undefined, '--read', outputs);
    assert.equal(started.status, 0, started.stderr);
    const { job } = JSON.parse(started.stdout);
    const { filesystem } = JSON.parse(readFileSync(join(root, 'state', 'cedarloom', 'session', 'terminal', job, 'srt.json'), 'utf8'));
    assert.ok(filesystem.allowRead.includes(outputs), JSON.stringify(filesystem.allowRead));
    assert.equal(filesystem.allowWrite.some((p: string) => outputs.startsWith(p)), false, JSON.stringify(filesystem.allowWrite));
    for (let i = 0; i < 100 && call('status', job).status !== 'done'; i++) await sleep(100);
    call('cleanup', job);
  } finally {
    for (const id of jobs()) rmSync(`/tmp/cedarloom-srt-${id}`, { recursive: true, force: true });
  }
});

test('terminal provider: pause, resume and stop of a sandboxed terminal worker reach a process in a session of its own, as bubblewrap starts the CLI', { skip: process.platform !== 'linux' }, async () => {
  const { root, call, start, jobs } = sandboxedWorld('setsid sleep 300 &\necho $! > "$WORKER"\nwait\n');
  try {
    const state = (pid: number) => { try { return readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1)?.split(' ')[0] ?? ''; } catch { return 'gone'; } };
    const until = async (done: () => boolean) => { for (let i = 0; i < 50 && !done(); i++) await sleep(100); };
    const started = start();
    assert.equal(started.status, 0, started.stderr);
    const { job } = JSON.parse(started.stdout);
    for (let i = 0; i < 100 && !(existsSync(join(root, 'worker')) && readFileSync(join(root, 'worker'), 'utf8').trim()); i++) await sleep(100);
    const own = Number(readFileSync(join(root, 'worker'), 'utf8'));
    assert.equal(call('pause', job).paused, true);
    await until(() => state(own) === 'T');
    assert.equal(state(own), 'T');
    assert.equal(call('resume', job).resumed, true);
    await until(() => state(own) !== 'T');
    assert.notEqual(state(own), 'T');
    assert.equal(call('stop', job).stopped, true);
    await until(() => ['gone', 'Z'].includes(state(own)));
    assert.ok(['gone', 'Z'].includes(state(own)), state(own));
  } finally {
    for (const id of jobs()) {
      try { call('stop', id); } catch { /* ended */ }
      rmSync(`/tmp/cedarloom-srt-${id}`, { recursive: true, force: true });
    }
  }
});
