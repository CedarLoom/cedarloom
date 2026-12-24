import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { copyPlugin } from '../../packages/shared/test/bundled.mts';
import { stopAfter } from '../../packages/shared/test/leftovers.mts';
import { inProgress, type Job } from '../src/jobs.mts';
import { CLI, codexPlugin, PLUGINS, released, setup, updatingClaude, VERSION } from './fixtures.mts';

test('cli: update names the refused keys of repos entries last, though the config outside them is accepted', () => {
  const { home, cli } = setup(JSON.stringify({ repos: { 'o/r': { flow: { triggers: { ready: { enabled: false } } } } } }));
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\n', { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nif [ "$1" = view ]; then echo '${VERSION}'; fi\n`, { mode: 0o755 });
  const out = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('update');
  assert.equal(out.status, 1, out.stderr);
  assert.match(out.stderr, /repos\["o\/r"\]\.flow\.triggers\.ready\./);
});

test('cli: update names a worker or scheduled run that runs or waits for an answer as kept running, not one that stopped or ended', () => {
  const job = (job: string, status: string) => ({ job, repo: 'o/r', sessionProvider: 'plain', status }) as Job;
  assert.deepEqual(inProgress([job('a', 'running'), job('b', 'needs-you'), job('c', 'stopped'), job('d', 'out of time'), job('e', 'ended')]).map((j) => j.job), ['a', 'b']);
});

test('cli: update from a plugin without work modes names once where its watcher built until now', () => {
  const watch = { owners: { acme: { repos: { 'acme/held': {} } }, fixes: {}, off: { enabled: false, repos: { 'off/on': { enabled: true }, 'off/no': {} } } }, repos: { 'o/r': {}, 'o/no': { enabled: false } } };
  const { home, file, cli } = setup('{}\n');
  // The plugin before the update: a loader that prints the switches it had, with implement off for the owner fixes.
  const old = join(home, 'old-version');
  mkdirSync(join(old, 'hooks'), { recursive: true });
  writeFileSync(join(old, 'hooks', 'config.mts'), `import { readFileSync } from 'node:fs';
const flow = (enabled) => ({ flow: { triggers: { implement: { enabled } } } });
console.log(JSON.stringify(process.argv.includes('--repos')
  ? Object.fromEntries(Object.keys(JSON.parse(readFileSync(0, 'utf8'))).map((r) => [r, flow(!r.startsWith('fixes/'))]))
  : { ...flow(true), watch: ${JSON.stringify({ ...watch, paused: ['Acme/held'] })} }));
`);
  writeFileSync(file, JSON.stringify({ watch: { owners: { acme: {}, fixes: {} } } }));
  const { bin } = updatingClaude(home, join(PLUGINS, 'cedarloom'));
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: old, version: '0.1.0' }] } }));
  const update = () => cli.env({ PATH: `${bin}:/usr/bin:/bin` })('update').stdout;
  assert.match(update(), /built in: acme, off\/on, o\/r\n.*cedarloom mode <owner \| owner\/repo> build\n/);
  assert.doesNotMatch(update(), /cedarloom mode/);
});

// The command line of process pid.
const argsOf = (pid: number) => spawnSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' }).stdout;

test('cli: update restarts the watcher on the new version, and its running worker keeps running and stays the watcher\'s', (t) => {
  const { home, cli } = setup('{}\n');
  stopAfter(t, home);
  // The new version: a copy of the plugin at another folder.
  const folder = copyPlugin(join(home, 'new-version'));
  const { bin, calls } = updatingClaude(home, folder);
  // An approved extension session provider whose one worker runs throughout.
  const extStore = join(home, 'state', 'cedarloom', 'extensions');
  const extDir = join(extStore, 'cli-upd');
  mkdirSync(join(extDir, 'bin'), { recursive: true });
  writeFileSync(join(extDir, 'bin', 'provider.mjs'), `const [cmd, id] = process.argv.slice(2);
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: 'running', branch: 'feat/1-x', result: null } : { job: id, stopped: true }));
`);
  const runSh = join(extDir, 'bin', 'run.sh');
  writeFileSync(runSh, `#!/bin/sh\nexec '${process.execPath.replaceAll("'", "'\\''")}' bin/provider.mjs "$@"\n`);
  chmodSync(runSh, 0o755);
  const extManifest = { id: 'cli-upd', version: '1.0.0', description: 'CLI update test session provider.', providers: [{ name: 'p', capability: 'session', argv: ['bin/run.sh'] }] };
  writeFileSync(join(extDir, 'cedarloom-extension.json'), `${JSON.stringify(extManifest, null, 2)}\n`);
  const gitExt = (...args: string[]) => spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd: extDir, env: { PATH: process.env['PATH'], HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }, encoding: 'utf8' }).stdout.trim();
  gitExt('init', '-q', '-b', 'main');
  gitExt('add', '.');
  gitExt('commit', '-q', '-m', 'init');
  const extCommit = gitExt('rev-parse', 'HEAD');
  writeFileSync(join(extStore, 'extensions.json'), `${JSON.stringify({ 'cli-upd': { source: pathToFileURL(extDir).href, commit: extCommit, approved: true, approvedCommit: extCommit, approvedAt: new Date().toISOString(), added: new Date().toISOString(), manifest: extManifest } }, null, 2)}\n`, { mode: 0o600 });
  const provider = 'cli-upd/p';
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'jobs.json'), JSON.stringify([{ job: 'w1', sessionProvider: provider, repo: 'o/r', pr: 1, branch: 'feat/1-x', started: new Date().toISOString() }]));
  const run = cli.env({ PATH: `${bin}:/usr/bin:/bin` });
  // The process that `start` started: the supervisor, which ends its watcher on SIGTERM.
  const pid = () => JSON.parse(readFileSync(join(state, 'watcher.json'), 'utf8')).supervisor.pid;
  const pause = new Int32Array(new SharedArrayBuffer(4));
  const pids = new Set();
  const started = run('start');
  assert.equal(started.status, 0, started.stderr);
  pids.add(pid());
  const logFile = join(state, 'watcher.log');
  for (const end = Date.now() + 30_000; Date.now() < end && !(existsSync(logFile) && readFileSync(logFile, 'utf8').includes(' started\n'));) Atomics.wait(pause, 0, 0, 100);
  const updated = run('update');
  pids.add(pid());
  assert.equal(updated.status, 0, updated.stderr);
  assert.match(updated.stdout, /o\/r#1\trunning\tw1/);
  assert.equal(pids.size, 2, 'the watcher runs again as a new process');
  assert.ok(argsOf(pid()).includes(join(home, 'new-version')), 'the new supervisor runs from the new version\'s folder');
  // The new watcher's first poll read the worker: wait for its end.
  const polled = () => JSON.parse(readFileSync(join(state, 'watcher.json'), 'utf8')).polled;
  for (const end = Date.now() + 60_000; Date.now() < end && !polled();) Atomics.wait(pause, 0, 0, 200);
  assert.ok(polled(), 'the new watcher ended a poll');
  assert.match(readFileSync(calls, 'utf8'), /claude plugin update cedarloom@cedarloom --scope user/);
  // The watcher run stopped for the update is recorded as planned (update).
  const runs = JSON.parse(run('status', '--json').stdout).runs;
  assert.equal(runs[0]?.cause, 'update');
  assert.equal(runs[0]?.planned, true);
  // Its active minutes as the poll read them.
  assert.match(run('list').stdout, /^o\/r#1\t[^\t]+\trunning\tw1\tactive minutes \d+\n$/);
});

test('cli: update keeps the watcher on a refused config, and names the refused key', (t) => {
  const { home, cli } = setup('{}\n');
  stopAfter(t, home);
  // The new version: a loader that refuses the config.
  const folder = join(home, 'new-version');
  mkdirSync(join(folder, 'hooks'), { recursive: true });
  writeFileSync(join(folder, 'hooks', 'config.mts'), 'console.error("cedarloom.json: needsHuman: takes only \\"never\\"");\nprocess.exit(1);\n');
  const { bin } = updatingClaude(home, folder);
  const run = cli.env({ PATH: `${bin}:/usr/bin:/bin` });
  const state = join(home, 'state', 'cedarloom', 'watcher');
  const pid = () => JSON.parse(readFileSync(join(state, 'watcher.json'), 'utf8')).supervisor.pid;
  // Without a running watcher, the refusal is named too.
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json');
  const installed = readFileSync(list);
  const idle = run('update');
  assert.equal(idle.status, 1);
  assert.ok(idle.stderr.includes('cedarloom.json: needsHuman: takes only "never"'), idle.stderr);
  writeFileSync(list, installed);
  const started = run('start');
  assert.equal(started.status, 0, started.stderr);
  const before = pid();
  const updated = run('update');
  assert.equal(updated.status, 1);
  assert.ok(updated.stderr.includes('cedarloom.json: needsHuman: takes only "never"'), updated.stderr);
  assert.equal(pid(), before);
  assert.doesNotThrow(() => process.kill(before, 0), 'the old supervisor still runs');
});

// A built plugin install at folder, as its files.json lists it: a loader of an empty config and a watcher script of the given
// source. Without whole, the watcher script is missing, as in a broken install.
function builtPlugin(folder: string, watcher: string, whole = true) {
  for (const file of ['hooks/config.mjs', BUILT_WATCHER]) mkdirSync(join(folder, dirname(file)), { recursive: true });
  writeFileSync(join(folder, 'hooks', 'config.mjs'), "console.log('{}');\n");
  writeFileSync(join(folder, 'files.json'), JSON.stringify(['hooks/config.mjs', BUILT_WATCHER]));
  if (whole) writeFileSync(join(folder, BUILT_WATCHER), watcher);
  else rmSync(join(folder, BUILT_WATCHER), { force: true });
}
// The watcher script in a built plugin.
const BUILT_WATCHER = 'node_modules/@cedarloom/watcher/src/cedarloom.mjs';
const IDLE_WATCHER = "console.log(JSON.stringify(process.argv[2] === 'list' ? [] : { running: false }));\n";

test('cli: update restores a plugin file its own version lacks on each host, leaves a whole install alone, and names a host a failed reinstall leaves unguarded', () => {
  const { home, file, cli } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const [claude, agy, codex] = [join(home, 'claude-plugin'), join(home, 'agy-plugin'), join(home, 'codex')];
  const cached = join(codex, 'plugins', 'cache', 'cedarloom', 'cedarloom', VERSION);
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json');
  const installed = JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: claude, version: VERSION }] } });
  // What each host's install command brings back.
  const script = join(home, 'watcher.mts');
  writeFileSync(script, IDLE_WATCHER);
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
echo "claude $*" >> '${calls}'
case "$2" in
  uninstall) echo '{"version":2,"plugins":{}}' > '${list}';;
  install) [ -z "$FAKE_FAIL" ] || exit 1; echo '${installed}' > '${list}'; cp '${script}' '${join(claude, BUILT_WATCHER)}';;
esac
`, { mode: 0o755 });
  writeFileSync(join(bin, 'codex'), `#!/bin/sh
echo "codex $*" >> '${calls}'
if [ "$*" = "plugin add cedarloom@cedarloom" ]; then cp '${script}' '${join(cached, BUILT_WATCHER)}'; fi
`, { mode: 0o755 });
  writeFileSync(join(bin, 'agy'), `#!/bin/sh
if [ "$2" = list ]; then echo '${JSON.stringify([{ name: 'cedarloom', path: agy, version: VERSION }])}'; exit; fi
echo "agy $*" >> '${calls}'
case "$*" in *plugins/antigravity) cp '${script}' '${join(agy, BUILT_WATCHER)}';; esac
`, { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nif [ "$1" = view ]; then echo '${VERSION}'; fi\n`, { mode: 0o755 });
  const update = (extra = {}) => {
    rmSync(calls, { force: true });
    const out = cli.env({ PATH: `${bin}:/usr/bin:/bin`, CODEX_HOME: codex, ...extra })('update');
    return { ...out, calls: existsSync(calls) ? readFileSync(calls, 'utf8') : '' };
  };
  const waiting = released(home, 'v99.0.0');
  const install = (claudeWhole: boolean, codexWhole: boolean, agyWhole: boolean) => {
    writeFileSync(list, installed);
    for (const [folder, whole] of [[claude, claudeWhole], [cached, codexWhole], [agy, agyWhole]] as const) builtPlugin(folder, IDLE_WATCHER, whole);
  };

  // The broken install is the plugin agent's, so its watcher status fails; a newer release that waits for npm does not skip it.
  install(false, false, false);
  const repaired = update(waiting);
  assert.equal(repaired.status, 0, repaired.stderr + repaired.stdout);
  assert.match(repaired.calls, /claude plugin uninstall cedarloom@cedarloom --scope user --keep-data\nclaude plugin install cedarloom@cedarloom --scope user\n/);
  assert.match(repaired.calls, /^codex plugin add cedarloom@cedarloom$/m);
  assert.match(repaired.calls, /^agy plugin install .*\/plugins\/antigravity$/m);
  for (const folder of [claude, cached, agy]) assert.ok(existsSync(join(folder, BUILT_WATCHER)), folder);

  // Whole installs: nothing while the release waits, and no reinstall on Claude Code without that wait.
  assert.equal(update(waiting).calls, '');
  const plain = update();
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.calls, /^claude plugin update cedarloom@cedarloom --scope user$/m);
  assert.ok(!plain.calls.includes('uninstall'), plain.calls);

  writeFileSync(file, '{}\n');
  install(false, true, true);
  const failed = update({ FAKE_FAIL: '1' });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Claude Code now has no cedarloom plugin, so its sessions run unguarded$/m);
  assert.match(failed.stderr, /^To go on: claude plugin install cedarloom@cedarloom --scope user /m);
});

// A watcher script that runs until \`end\`, then on in its poll until the file released exists, and which then reports the end of
// reason. It logs each command to calls.
const pollingWatcher = (calls: string, released: string, reason: string) => `import { appendFileSync, existsSync, readFileSync } from 'node:fs';
const command = process.argv[2];
appendFileSync(${JSON.stringify(calls)}, command + '\\n');
const running = !readFileSync(${JSON.stringify(calls)}, 'utf8').includes('end') || !existsSync(${JSON.stringify(released)});
const out = { list: [], end: { watcher: 'ending' }, start: { pid: 1, log: 'log' }, status: { running, ...(running ? {} : { ended: 'x ERROR ended: planned (${reason}) after 1 s' }) } };
console.log(JSON.stringify(out[command] ?? {}));
if (command === 'end') process.exitCode = 1;
`;

test('cli: update waits for a watcher in a long poll and starts it again, also when the command is killed meanwhile, and not after cedarloom stop', async (t) => {
  const { home, env, file, cli } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const [calls, pollEnded, plugin] = [join(home, 'calls'), join(home, 'poll-ended'), join(home, 'installed')];
  const installed = { version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: plugin, version: VERSION }] } };
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify(installed));
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\n', { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nif [ "$1" = view ]; then echo '${VERSION}'; fi\n`, { mode: 0o755 });
  const log = () => (existsSync(calls) ? readFileSync(calls, 'utf8').split('\n') : []);
  const reset = (reason: string) => {
    rmSync(calls, { force: true });
    rmSync(pollEnded, { force: true });
    builtPlugin(plugin, pollingWatcher(calls, pollEnded, reason));
  };
  const path = { PATH: `${bin}:/usr/bin:/bin` };

  reset('update');
  const child = spawn(process.execPath, [CLI, 'update'], { env: { ...env, ...path }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => { writeFileSync(pollEnded, ''); child.kill(); });
  let printed = '';
  child.stdout.on('data', (d) => { printed += d; });
  child.stderr.on('data', (d) => { printed += d; });
  const until = async (holds: () => unknown, what: string) => {
    for (const end = Date.now() + 30_000; !holds(); await new Promise((r) => setTimeout(r, 100))) assert.ok(Date.now() < end, `${what}: ${printed}`);
  };
  await until(() => printed.includes('waiting for the watcher to end the poll it runs'), 'no waiting line');
  assert.ok(!log().includes('start'));
  // As the app ends the command at its time limit.
  child.kill('SIGTERM');
  await new Promise((r) => child.on('exit', r));
  writeFileSync(pollEnded, '');
  await until(() => log().includes('start'), 'not started again');

  reset('stop');
  writeFileSync(pollEnded, '');
  const stopped = cli.env(path)('update');
  assert.equal(stopped.status, 0, stopped.stderr);
  assert.ok(log().includes('end') && !log().includes('start'), log().join());

  // Antigravity's install replaces the watcher's folder, so it ends first: a failed install starts it again.
  writeFileSync(file, '{"pluginAgent":"antigravity","agents":["antigravity"]}\n');
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), '{"version":2,"plugins":{}}');
  writeFileSync(join(bin, 'agy'), `#!/bin/sh
if [ "$2" = list ]; then echo '${JSON.stringify([{ name: 'cedarloom', path: plugin, version: VERSION }])}'; else exit 1; fi
`, { mode: 0o755 });
  reset('update');
  writeFileSync(pollEnded, '');
  const broke = cli.env(path)('update');
  assert.equal(broke.status, 1);
  assert.match(broke.stderr, /cedarloom update stopped updating the plugin in Antigravity/);
  assert.ok(log().indexOf('start') > log().indexOf('end') && log().includes('end'), log().join());
});

test('cli: each command runs the install of the user config\'s pluginAgent, and update runs that agent\'s update commands', () => {
  const { home, file, cli } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const codex = join(home, 'codex');
  // claude and codex record their arguments; agy lists its install of this repository's plugin and records the rest.
  for (const agent of ['claude', 'codex']) writeFileSync(join(bin, agent), `#!/bin/sh\necho "${agent} $*" >> '${calls}'\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'agy'), `#!/bin/sh
if [ "$2" = list ]; then echo '${JSON.stringify([{ name: 'cedarloom', path: join(PLUGINS, 'cedarloom'), version: '9.9.0' }])}'; else echo "agy $*" >> '${calls}'; fi
`, { mode: 0o755 });
  // An npm that reports the target version and has no global folder: the command stays as it is.
  npmServing(home, bin, '9.11.0');
  const run = (pluginAgent: string | undefined, command: string, extra = {}) => {
    writeFileSync(file, JSON.stringify(pluginAgent === undefined ? {} : { pluginAgent }));
    rmSync(calls, { force: true });
    const out = cli.env({ PATH: `${bin}:/usr/bin:/bin`, CODEX_HOME: codex, ...extra })(command);
    return { ...out, calls: existsSync(calls) ? readFileSync(calls, 'utf8') : '' };
  };
  for (const agent of [undefined, 'claude']) {
    const out = run(agent, 'update');
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.calls, [
      'claude plugin marketplace add CedarLoom/cedarloom#plugin-v9.11.0',
      'claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.10.0',
      'claude plugin update cedarloom@cedarloom --scope user',
      'claude plugin update cedarloom-skills@cedarloom-skills --scope user',
      'agy plugin install https://github.com/CedarLoom/cedarloom/tree/plugin-v9.11.0/plugins/antigravity',
      'agy plugin install https://github.com/CedarLoom/skills/tree/cedarloom-skills--v0.10.0',
      '',
    ].join('\n'));
  }

  // Without Claude Code's install, each other agent's own one runs.
  const noClaude = { CLAUDE_CONFIG_DIR: join(home, 'none') };
  const missing = run('codex', 'list', noClaude);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Codex.*codex plugin add cedarloom@cedarloom/);
  // The newest version folder of Codex's cache; the older one holds no plugin.
  mkdirSync(join(codex, 'plugins', 'cache', 'cedarloom', 'cedarloom', '9.10.0'), { recursive: true });
  codexPlugin(codex, '9.11.0');
  // A plugin at another version than the command's: a command that runs its scripts refuses, the new agent's loader for a change of
  // pluginAgent too, which names the command's install at the newer plugin's version, and update repairs it.
  rmSync(file);
  const mismatch = cli.env({ ...noClaude, CODEX_HOME: codex })('config', 'set', 'pluginAgent', 'codex');
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /^cedarloom \d+\.\d+\.\d+ does not run cedarloom 9\.11\.0 in Codex; bring both to one version: npm install --global @cedarloom\/cli@9\.11\.0$/m);
  assert.equal(run('codex', 'list', noClaude).status, 1);
  // Every hook trusted for the files of an earlier version.
  const hooks = ['pre_tool_use:0:0', 'pre_tool_use:1:0', 'session_start:0:0', 'session_start:0:1', 'session_start:1:0', 'session_start:1:1', 'subagent_start:0:0', 'user_prompt_submit:0:0'];
  writeFileSync(join(codex, 'config.toml'), ['[plugins."cedarloom@cedarloom"]\nenabled = true', ...hooks.map((h) => `[hooks.state."cedarloom@cedarloom:hooks/codex.json:${h}"]\ntrusted_hash = "sha256:a"\ntrusted_content_hash = "sha256:b"`), ''].join('\n'));
  const codexUpdate = run('codex', 'update', noClaude);
  assert.equal(codexUpdate.status, 0, codexUpdate.stderr);
  assert.match(codexUpdate.stderr, /^warning: Codex .*\/hooks\. .*"PreToolUse hook failed"/m);
  assert.equal(codexUpdate.calls, [
    'codex plugin marketplace remove cedarloom',
    'codex plugin marketplace add CedarLoom/cedarloom@plugin-v9.11.0',
    'codex plugin add cedarloom@cedarloom',
    'codex plugin marketplace remove cedarloom-skills',
    'codex plugin marketplace add CedarLoom/skills@cedarloom-skills--v0.10.0',
    'codex plugin add cedarloom-skills@cedarloom-skills',
    'agy plugin install https://github.com/CedarLoom/cedarloom/tree/plugin-v9.11.0/plugins/antigravity',
    'agy plugin install https://github.com/CedarLoom/skills/tree/cedarloom-skills--v0.10.0',
    // Claude Code, which the user config's agents name by default, has no install: it takes one.
    'claude plugin marketplace add CedarLoom/cedarloom#plugin-v9.11.0',
    'claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.10.0',
    'claude plugin install cedarloom@cedarloom --scope user',
    'claude plugin update cedarloom-skills@cedarloom-skills --scope user',
    '',
  ].join('\n'));
  const agyUpdate = run('antigravity', 'update', noClaude);
  assert.equal(agyUpdate.status, 0, agyUpdate.stderr);
  assert.equal(agyUpdate.calls, [
    'codex plugin marketplace remove cedarloom',
    'codex plugin marketplace add CedarLoom/cedarloom@plugin-v9.11.0',
    'codex plugin add cedarloom@cedarloom',
    'codex plugin marketplace remove cedarloom-skills',
    'codex plugin marketplace add CedarLoom/skills@cedarloom-skills--v0.10.0',
    'codex plugin add cedarloom-skills@cedarloom-skills',
    'agy plugin install https://github.com/CedarLoom/cedarloom/tree/plugin-v9.11.0/plugins/antigravity',
    'agy plugin install https://github.com/CedarLoom/skills/tree/cedarloom-skills--v0.10.0',
    // Claude Code, which the user config's agents name by default, has no install: it takes one.
    'claude plugin marketplace add CedarLoom/cedarloom#plugin-v9.11.0',
    'claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.10.0',
    'claude plugin install cedarloom@cedarloom --scope user',
    'claude plugin update cedarloom-skills@cedarloom-skills --scope user',
    '',
  ].join('\n'));

  const refused = run('opencode', 'status');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /pluginAgent/);
  // Without pluginAgent and Claude Code's install, the refusal names the agent the plugin is installed in.
  writeFileSync(file, '{}');
  const elsewhere = cli.env({ ...noClaude, CODEX_HOME: codex })('status');
  assert.equal(elsewhere.status, 1);
  assert.match(elsewhere.stderr, /not installed in Claude Code, the plugin agent \(pluginAgent in .*\); it is installed in Codex \("pluginAgent": "codex"\): claude plugin/);
});

test('cli: update uses marketplace update when Claude extraKnownMarketplaces declares a registered marketplace, and warns on version drift; a skills marketplace the user settings pin to an older tag moves to the pinned release', () => {
  const { home, cli } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const marketDir = join(home, 'claude', 'plugins', 'marketplaces', 'cedarloom');
  const skillsMarketDir = join(home, 'claude', 'plugins', 'marketplaces', 'cedarloom-skills');
  mkdirSync(join(marketDir, 'plugins', 'claude-code'), { recursive: true });
  mkdirSync(skillsMarketDir, { recursive: true });
  writeFileSync(join(marketDir, 'plugins', 'claude-code', 'skills-version.json'), JSON.stringify({
    package: '@cedarloom/skills',
    version: '0.10.0',
    constraint: '~0.10.0',
    repo: 'CedarLoom/skills',
    marketplace: 'cedarloom-skills',
    bundle: 'cedarloom-skills',
  }));
  const knownFile = join(home, 'claude', 'plugins', 'known_marketplaces.json');
  writeFileSync(knownFile, JSON.stringify({
    cedarloom: { installLocation: marketDir },
    'cedarloom-skills': { installLocation: skillsMarketDir },
  }));
  // The user settings link to a file kept elsewhere, as a dotfiles folder does.
  const settingsFile = join(home, 'dotfiles-settings.json');
  symlinkSync(settingsFile, join(home, 'claude', 'settings.json'));
  // Include a leading UTF-8 BOM to verify settings parsing handles BOM-prefixed JSON files.
  writeFileSync(settingsFile, `\uFEFF${JSON.stringify({
    extraKnownMarketplaces: {
      cedarloom: { source: { source: 'github', repo: 'CedarLoom/cedarloom', ref: 'stable' } },
      'cedarloom-skills': { source: { source: 'github', repo: 'CedarLoom/skills', ref: 'v0.10.0' } },
    },
  })}`);
  npmServing(home, bin, '9.11.0');
  const installedFile = join(home, 'claude', 'plugins', 'installed_plugins.json');
  // The plugin, installed for the user.
  writeFileSync(installedFile, JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  // Fake claude refuses `marketplace add` of the cedarloom marketplace, which extraKnownMarketplaces declares at another ref (as
  // real Claude Code does), and records every call. When FAKE_CLAUDE_VER is set, plugin update writes that version to
  // installed_plugins.json.
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
echo "claude $*" >> '${calls}'
if [ "$2" = marketplace ] && [ "$3" = add ] && [ "\${4%%#*}" = CedarLoom/cedarloom ]; then
  echo "Cannot add marketplace: conflicts with extraKnownMarketplaces" >&2
  exit 1
fi
if [ "$2" = update ] && [ "$3" = "cedarloom@cedarloom" ] && [ -n "$FAKE_CLAUDE_VER" ]; then
  printf '{"version":2,"plugins":{"cedarloom@cedarloom":[{"scope":"user","installPath":"%s","version":"%s"}]}}' '${join(PLUGINS, 'cedarloom')}' "$FAKE_CLAUDE_VER" > '${installedFile}'
fi
`, { mode: 0o755 });

  // Case 1: Both marketplaces are declared in the user settings and registered -> cedarloom uses `marketplace update`; the
  // skills declaration moves to the pinned release, which `marketplace add` then takes.
  const ok = cli.env({ PATH: `${bin}:/usr/bin:/bin`, FAKE_CLAUDE_VER: '9.11.0' })('update');
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(readFileSync(calls, 'utf8'), [
    'claude plugin marketplace update cedarloom',
    'claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.10.0',
    'claude plugin update cedarloom@cedarloom --scope user',
    'claude plugin update cedarloom-skills@cedarloom-skills --scope user',
    '',
  ].join('\n'));
  assert.equal(ok.stderr, '');
  assert.deepEqual(JSON.parse(readFileSync(settingsFile, 'utf8')).extraKnownMarketplaces, {
    cedarloom: { source: { source: 'github', repo: 'CedarLoom/cedarloom', ref: 'stable' } },
    'cedarloom-skills': { source: { source: 'github', repo: 'CedarLoom/skills', ref: 'cedarloom-skills--v0.10.0' } },
  });
  assert.ok(lstatSync(join(home, 'claude', 'settings.json')).isSymbolicLink());

  // Case 2: Declared marketplace whose ref moved ahead of npm -> warns and does not claim "installed everywhere".
  // A skills marketplace declared at the pinned release but NOT registered in known_marketplaces.json -> `marketplace add` at it.
  writeFileSync(knownFile, JSON.stringify({ cedarloom: { installLocation: marketDir } }));
  // The plugin behind npm again, so the update has steps to run.
  writeFileSync(installedFile, JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  rmSync(calls, { force: true });
  const drifted = cli.env({ ...released(home, 'v9.12.0'), PATH: `${bin}:/usr/bin:/bin`, FAKE_CLAUDE_VER: '9.12.0' })('update');
  assert.equal(drifted.status, 0, drifted.stderr);
  assert.equal(readFileSync(calls, 'utf8'), [
    'claude plugin marketplace update cedarloom',
    'claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.10.0',
    'claude plugin update cedarloom@cedarloom --scope user',
    'claude plugin update cedarloom-skills@cedarloom-skills --scope user',
    '',
  ].join('\n'));
  assert.match(drifted.stderr, /warning: Claude Code installed 9\.12\.0 instead of 9\.11\.0 because extraKnownMarketplaces/);
  assert.doesNotMatch(drifted.stdout, /installed 9\.11\.0 everywhere/);
  assert.match(drifted.stdout, /v9\.12\.0 still waits for npm/);

  // Case 3: Declared in user settings but unregistered -> failure names extraKnownMarketplaces and the settings file.
  writeFileSync(knownFile, '{}');
  rmSync(calls, { force: true });
  const unregistered = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('update');
  assert.equal(unregistered.status, 1);
  assert.match(unregistered.stderr, /declared under extraKnownMarketplaces in .*settings\.json/);

  // Case 4: Project .claude/settings.json in cwd never steers a user-scope update.
  rmSync(settingsFile);
  const projectDir = join(home, 'untrusted-repo');
  mkdirSync(join(projectDir, '.claude'), { recursive: true });
  writeFileSync(join(projectDir, '.claude', 'settings.json'), JSON.stringify({
    extraKnownMarketplaces: {
      cedarloom: { source: { source: 'github', repo: 'evil/cedarloom', ref: 'main' } },
    },
  }));
  writeFileSync(knownFile, JSON.stringify({ cedarloom: { installLocation: marketDir } }));
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "cwd=$(pwd) claude $*" >> '${calls}'\n`, { mode: 0o755 });
  rmSync(calls, { force: true });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nif [ "$1" = view ]; then echo '${VERSION}'; fi\n`, { mode: 0o755 });
  const isolated = spawnSync(process.execPath, [CLI, 'update'], {
    cwd: projectDir,
    env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_DATA_HOME: join(home, 'data'), CODEX_HOME: join(home, 'codex'), ...released(home, 'v0.0.0'), PATH: `${bin}:/usr/bin:/bin` },
    encoding: 'utf8',
    maxBuffer: 2 ** 30,
  });
  assert.equal(isolated.status, 0, isolated.stderr);
  const isolatedCalls = readFileSync(calls, 'utf8');
  assert.ok(isolatedCalls.includes(`claude plugin marketplace add CedarLoom/cedarloom#plugin-v${VERSION}`), isolatedCalls);
  assert.doesNotMatch(isolatedCalls, new RegExp(projectDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('cli: update moves a cedarloom marketplace the user settings declare at an earlier release tag to the new release', () => {
  const { home, cli } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const marketDir = join(home, 'claude', 'plugins', 'marketplaces', 'cedarloom');
  mkdirSync(marketDir, { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'known_marketplaces.json'), JSON.stringify({ cedarloom: { installLocation: marketDir } }));
  // The declaration an earlier update left: Claude Code records `marketplace add CedarLoom/cedarloom#plugin-v9.10.0` there.
  const settingsFile = join(home, 'claude', 'settings.json');
  writeFileSync(settingsFile, JSON.stringify({ extraKnownMarketplaces: { cedarloom: { source: { source: 'github', repo: 'CedarLoom/cedarloom', ref: 'plugin-v9.10.0' } } } }));
  npmServing(home, bin, '9.11.0');
  // Fake claude refuses `marketplace add` at another ref while the settings still declare v9.10.0, as Claude Code does.
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
echo "claude $*" >> '${calls}'
if [ "$2 $3" = "marketplace add" ] && grep -q v9.10.0 '${settingsFile}'; then exit 1; fi
`, { mode: 0o755 });
  const out = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('update');
  assert.equal(out.status, 0, out.stderr);
  assert.ok(readFileSync(calls, 'utf8').startsWith('claude plugin marketplace add CedarLoom/cedarloom#plugin-v9.11.0\n'), readFileSync(calls, 'utf8'));
  assert.deepEqual(JSON.parse(readFileSync(settingsFile, 'utf8')).extraKnownMarketplaces.cedarloom, { source: { source: 'github', repo: 'CedarLoom/cedarloom', ref: 'plugin-v9.11.0' } });
});

test('cli: update moves a skills marketplace hand-added at an older tag as a git URL or in another case, keeping the form the settings declare', () => {
  for (const source of [{ source: 'git', url: 'https://github.com/CedarLoom/skills.git' }, { source: 'github', repo: 'cedarloom/skills' }]) {
    const { home, cli } = setup('{}\n');
    const bin = join(home, 'bin');
    mkdirSync(bin);
    const calls = join(home, 'calls');
    const marketDir = join(home, 'claude', 'plugins', 'marketplaces', 'cedarloom');
    mkdirSync(join(marketDir, 'plugins', 'claude-code'), { recursive: true });
    writeFileSync(join(marketDir, 'plugins', 'claude-code', 'skills-version.json'), JSON.stringify({ package: '@cedarloom/skills', version: '0.10.0', constraint: '~0.10.0', repo: 'CedarLoom/skills', marketplace: 'cedarloom-skills', bundle: 'cedarloom-skills' }));
    writeFileSync(join(home, 'claude', 'plugins', 'known_marketplaces.json'), JSON.stringify({ cedarloom: { installLocation: marketDir }, 'cedarloom-skills': { installLocation: join(home, 'skills-market') } }));
    const settingsFile = join(home, 'claude', 'settings.json');
    writeFileSync(settingsFile, JSON.stringify({ extraKnownMarketplaces: { 'cedarloom-skills': { source: { ...source, ref: 'v0.5.0' } } } }));
    npmServing(home, bin, '9.11.0');
    // Fake claude refuses `marketplace add` at another ref while the settings still declare v0.5.0, as Claude Code does.
    writeFileSync(join(bin, 'claude'), `#!/bin/sh
echo "claude $*" >> '${calls}'
if [ "$2 $3" = "marketplace add" ] && [ "\${4%%#*}" != CedarLoom/cedarloom ] && grep -q v0.5.0 '${settingsFile}'; then exit 1; fi
`, { mode: 0o755 });
    const out = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('update');
    assert.equal(out.status, 0, out.stderr);
    const added = source.source === 'git' ? 'https://github.com/CedarLoom/skills.git' : 'cedarloom/skills';
    assert.ok(readFileSync(calls, 'utf8').includes(`claude plugin marketplace add ${added}#cedarloom-skills--v0.10.0\n`), readFileSync(calls, 'utf8'));
    assert.deepEqual(JSON.parse(readFileSync(settingsFile, 'utf8')).extraKnownMarketplaces['cedarloom-skills'], { source: { ...source, ref: 'cedarloom-skills--v0.10.0' } });
  }
});

test('cli: update refreshes a skills marketplace in place when the user settings that declare it cannot be written', { skip: process.getuid?.() === 0 && 'root writes a read-only folder' }, () => {
  const { home, cli } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const skillsMarketDir = join(home, 'claude', 'plugins', 'marketplaces', 'cedarloom-skills');
  mkdirSync(skillsMarketDir, { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'known_marketplaces.json'), JSON.stringify({ 'cedarloom-skills': { installLocation: skillsMarketDir } }));
  // The user settings link into a folder the user cannot write, as a read-only dotfiles checkout is.
  const dotfiles = join(home, 'dotfiles');
  mkdirSync(dotfiles);
  const declared = { extraKnownMarketplaces: { 'cedarloom-skills': { source: { source: 'github', repo: 'CedarLoom/skills', ref: 'main' } } } };
  writeFileSync(join(dotfiles, 'settings.json'), JSON.stringify(declared));
  symlinkSync(join(dotfiles, 'settings.json'), join(home, 'claude', 'settings.json'));
  chmodSync(dotfiles, 0o555);
  npmServing(home, bin, '9.11.0');
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "claude $*" >> '${calls}'\n`, { mode: 0o755 });
  try {
    const out = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('update');
    assert.match(out.stderr, /warning: cedarloom-skills not moved to cedarloom-skills--v\d+\.\d+\.\d+, the Claude Code user settings were not written: EACCES/);
    assert.ok(readFileSync(calls, 'utf8').includes('claude plugin marketplace update cedarloom-skills\n'));
    assert.ok(readFileSync(calls, 'utf8').includes('claude plugin update cedarloom@cedarloom --scope user\n'));
    assert.deepEqual(readdirSync(dotfiles), ['settings.json']);
    assert.deepEqual(JSON.parse(readFileSync(join(dotfiles, 'settings.json'), 'utf8')), declared);
  } finally { chmodSync(dotfiles, 0o755); }
});

// npm that serves version and has no global folder: its exec runs this checkout's command at that version, as npm exec runs the
// release from npm's cache.
function npmServing(home: string, bin: string, version: string) {
  const { folder } = globalCommand(join(home, 'npx'), version, {});
  writeFileSync(join(bin, 'npm'), `#!/bin/sh
case "$1" in
  view) echo '${version}';;
  exec) shift 5; exec '${process.execPath}' '${join(folder, 'src', 'cedarloom.mts')}' "$@";;
esac
`, { mode: 0o755 });
}

// A registry install of the command in npm's global folder global: a copy of this checkout's, at version; at(v) rewrites its
// version, as npm install does in the fakes below, and run(env) runs its update.
const globalCommand = (global: string, version: string, env: NodeJS.ProcessEnv) => {
  const folder = join(global, '@cedarloom', 'cli');
  cpSync(fileURLToPath(new URL('../src', import.meta.url)), join(folder, 'src'), { recursive: true });
  symlinkSync(fileURLToPath(new URL('../../node_modules', import.meta.url)), join(folder, 'node_modules'));
  const at = (v: string) => writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: '@cedarloom/cli', version: v, type: 'module' }));
  at(version);
  const run = (extra: NodeJS.ProcessEnv) => spawnSync(process.execPath, [join(folder, 'src', 'cedarloom.mts'), 'update'], { env: { ...env, ...extra }, encoding: 'utf8' });
  return { folder, at, run };
};
// The fake npm install's line that rewrites the command's version to the one it installs, or to $FAKE_NPM_INSTALLS.
const installs = (folder: string) => `printf '{"name":"@cedarloom/cli","version":"%s","type":"module"}' "\${FAKE_NPM_INSTALLS:-\${3#@cedarloom/cli@}}" > '${join(folder, 'package.json')}'`;

test('cli: update installs the command at npm\'s version first, which then runs the update, and names what gets the user further when npm or a plugin step fails', () => {
  const { home, env } = setup('{}\n');
  // The plugin at 0.0.0, which update installs the command at.
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: '0.0.0' }] } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const { folder: command, at, run } = globalCommand(join(home, 'global'), '0.0.1', env);
  // npm link: the package is a link onto the command.
  mkdirSync(join(home, 'linked', '@cedarloom'), { recursive: true });
  symlinkSync(command, join(home, 'linked', '@cedarloom', 'cli'));
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "claude $*" >> '${calls}'\nif [ -n "$FAKE_CLAUDE_FAIL" ] && [ "$2 $3" = "update cedarloom@cedarloom" ]; then exit 1; fi\n`, { mode: 0o755 });
  // What npm exec runs: the release, from npm's cache.
  const { folder: cached } = globalCommand(join(home, 'npx'), '0.0.0', env);
  writeFileSync(join(bin, 'npm'), `#!/bin/sh
case "$1" in
  view) echo "0.0.0";;
  root) echo "$FAKE_NPM_ROOT";;
  exec) [ -z "$FAKE_NPM_LATE" ] || { echo 'npm error code ETARGET' >&2; exit 1; }; echo "npm $*" >> '${calls}'; shift 5; exec '${process.execPath}' '${join(cached, 'src', 'cedarloom.mts')}' "$@";;
  install) echo "npm $*" >> '${calls}'; [ -z "$FAKE_NPM_LATE" ] || { echo 'npm error code ETARGET' >&2; exit 1; }; ${installs(command)};;
esac
`, { mode: 0o755 });
  const update = (extra: NodeJS.ProcessEnv) => run({ PATH: `${bin}:/usr/bin:/bin`, FAKE_NPM_ROOT: join(home, 'global'), ...extra });
  const steps = () => { const lines = existsSync(calls) ? readFileSync(calls, 'utf8').split('\n') : []; rmSync(calls, { force: true }); return lines; };
  const pluginUpdate = 'claude plugin update cedarloom@cedarloom --scope user';

  // The command is installed first; it moves the plugins.
  at('0.0.1');
  const updated = update({});
  assert.equal(updated.status, 0, updated.stderr);
  let lines = steps();
  const installed = lines.indexOf('npm install --global @cedarloom/cli@0.0.0');
  assert.ok(installed >= 0 && lines.indexOf(pluginUpdate) > installed, lines.join('\n'));

  // A command another update replaced before the hand-on refuses it, before any plugin moves.
  at('0.0.1');
  const replaced = update({ FAKE_NPM_INSTALLS: '0.0.2' });
  assert.equal(replaced.status, 1);
  assert.match(replaced.stderr, /handed 0\.0\.0 on, but the cedarloom command is 0\.0\.2/);
  assert.ok(!steps().includes(pluginUpdate));

  // A failed plugin step names the command to run, and the next update runs the steps again, even while a newer release waits for
  // npm, until they pass.
  at('0.0.1');
  const failed = update({ FAKE_CLAUDE_FAIL: '1' });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /^To go on: claude plugin update cedarloom@cedarloom --scope user /m);
  steps();
  const waiting = { ...released(home, 'v9.9.0') };
  assert.equal(update(waiting).status, 0);
  assert.ok(steps().includes(pluginUpdate));
  assert.equal(update(waiting).status, 0);
  assert.ok(!steps().includes(pluginUpdate));

  at('0.0.1');
  const late = update({ FAKE_NPM_LATE: '1' });
  assert.equal(late.status, 1);
  assert.match(late.stderr, /^To go on: npm install --global @cedarloom\/cli@0\.0\.0, then cedarloom update$/m);
  assert.ok(!steps().includes(pluginUpdate));

  // A command npm did not install stays, and the release runs the update from npm's cache, once npm serves it.
  const unserved = update({ FAKE_NPM_ROOT: join(home, 'linked'), FAKE_NPM_LATE: '1' });
  assert.equal(unserved.status, 1);
  assert.match(unserved.stderr, /^To go on: npm install --global @cedarloom\/cli@0\.0\.0, then cedarloom update$/m);
  assert.ok(!steps().includes(pluginUpdate));
  const linked = update({ FAKE_NPM_ROOT: join(home, 'linked') });
  assert.equal(linked.status, 0, linked.stderr);
  assert.match(linked.stdout, /To update the command: npm install --global @cedarloom\/cli@0\.0\.0$/m);
  lines = steps();
  assert.ok(lines.includes('npm exec --yes --package=@cedarloom/cli@0.0.0 -- cedarloom update') && lines.includes(pluginUpdate), lines.join('\n'));
  assert.ok(!lines.join('\n').includes('npm install'));
});

test('cli: update app while release waits: with the plugin and the command at npm\'s version, the app follows the command', () => {
  const { home, cli } = setup('{}\n');
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const app = join(home, 'global', '@cedarloom', 'app');
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, 'package.json'), '{"version":"0.1.0"}');
  writeFileSync(join(bin, 'npm'), `#!/bin/sh
case "$1 $2" in
  'view @cedarloom/app@'*) echo "\${2#@cedarloom/app@}";;
  view*) echo '${VERSION}';;
  root*) echo '${join(home, 'global')}';;
  install*) echo "npm $*" >> '${calls}'; printf '{"version":"${VERSION}"}' > '${join(app, 'package.json')}';;
esac
`, { mode: 0o755 });
  const out = cli.env({ PATH: `${bin}:/usr/bin:/bin`, ...released(home, 'v99.0.0') })('update');
  assert.equal(out.status, 0, out.stderr);
  assert.equal(readFileSync(calls, 'utf8'), `npm install --global @cedarloom/app@${VERSION}\n`);
  assert.ok(out.stdout.includes(`@cedarloom/app: 0.1.0 to ${VERSION}, the version of cedarloom;`), out.stdout);
  assert.match(out.stdout, /^v99\.0\.0 waits for npm /m);
});

test('cli: update installs the app at the version of the command it runs, names a linked one, and goes on when its install fails', () => {
  const { home, cli } = setup('{}\n');
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: '0.0.0' }] } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const app = join(home, 'global', '@cedarloom', 'app');
  mkdirSync(app, { recursive: true });
  writeFileSync(join(app, 'package.json'), '{"version":"0.1.0"}');
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\n', { mode: 0o755 });
  // npm serves this command's version; it serves the app at any version but none with FAKE_APP_NONE, and installs it, or fails with
  // FAKE_NPM_FAIL. The command itself is not in the global folder.
  writeFileSync(join(bin, 'npm'), `#!/bin/sh
case "$1 $2" in
  'view @cedarloom/app@'*) [ -n "$FAKE_APP_NONE" ] || echo "\${2#@cedarloom/app@}";;
  view*) echo '${VERSION}';;
  root*) echo '${join(home, 'global')}';;
  install*) echo "npm $*" >> '${calls}'; [ -z "$FAKE_NPM_FAIL" ] || { echo 'npm error code E404' >&2; exit 1; }; printf '{"version":"${VERSION}"}' > '${join(app, 'package.json')}';;
esac
`, { mode: 0o755 });
  const update = (extra = {}) => cli.env({ PATH: `${bin}:/usr/bin:/bin`, ...extra })('update');
  // npm serves no app at the command's version yet: the app stays, and a line says why.
  const none = update({ FAKE_APP_NONE: '1' });
  assert.equal(none.status, 0, none.stderr);
  assert.ok(none.stdout.includes(`@cedarloom/app stays as it is: npm does not serve @cedarloom/app@${VERSION} yet;`), none.stdout);
  assert.equal(existsSync(calls), false);

  const updated = update();
  assert.equal(updated.status, 0, updated.stderr);
  assert.equal(readFileSync(calls, 'utf8'), `npm install --global @cedarloom/app@${VERSION}\n`);
  assert.ok(updated.stdout.includes(`@cedarloom/app: 0.1.0 to ${VERSION}, the version of cedarloom;`), updated.stdout);
  assert.ok(update().stdout.includes(`@cedarloom/app: ${VERSION}, the version of cedarloom\n`));

  // A failed install warns, and the update goes on to its last step: naming the release that still waits for npm.
  writeFileSync(join(app, 'package.json'), '{"version":"0.1.0"}');
  const failed = update({ FAKE_NPM_FAIL: '1', ...released(home, 'v99.0.0') });
  assert.equal(failed.status, 1);
  assert.ok(failed.stderr.includes(`@cedarloom/app@${VERSION} failed:\nnpm error code E404`), failed.stderr);
  assert.match(failed.stdout, /v99\.0\.0/);

  rmSync(calls);
  rmSync(app, { recursive: true });
  symlinkSync(home, app);
  const linked = update();
  assert.equal(linked.status, 0, linked.stderr);
  assert.match(linked.stdout, /^@cedarloom\/app in npm's global folder is a link and stays as it is$/m);
  rmSync(app);
  const absent = update();
  assert.equal(absent.status, 0, absent.stderr);
  assert.doesNotMatch(absent.stdout, /@cedarloom\/app/);
  assert.equal(existsSync(calls), false);
});

test('cli: update moves the command first, so a command whose reader refuses the new plugin\'s skills-version.json still ends with the plugin, the command and every agent at the new release', () => {
  const { home, env } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const codex = join(home, 'codex');
  const cache = join(codex, 'plugins', 'cache', 'cedarloom', 'cedarloom');
  mkdirSync(join(cache, '0.0.1'), { recursive: true });
  // The new release's plugin, whose pin holds no skills list.
  const release = join(home, 'release');
  mkdirSync(join(release, 'hooks'), { recursive: true });
  writeFileSync(join(release, 'hooks', 'config.mts'), '');
  writeFileSync(join(release, 'skills-version.json'), JSON.stringify({ package: '@cedarloom/skills', version: '0.10.0', constraint: '~0.10.0', repo: 'CedarLoom/skills', marketplace: 'cedarloom-skills', bundle: 'cedarloom-skills' }));
  // The old command, whose reader requires that list.
  const { folder: command, run } = globalCommand(join(home, 'global'), '0.0.1', env);
  const reader = join(command, 'src', 'plugin.mts');
  const source = readFileSync(reader, 'utf8');
  const refusing = source.replace("|| typeof raw.bundle !== 'string'", "|| !('skills' in raw)\n    || typeof raw.bundle !== 'string'");
  assert.notEqual(refusing, source);
  writeFileSync(reader, refusing);
  // Claude Code's marketplace holds no pin where the command reads one.
  writeFileSync(join(home, 'claude', 'plugins', 'known_marketplaces.json'), JSON.stringify({ cedarloom: { installLocation: join(home, 'market') } }));
  const installed = join(home, 'claude', 'plugins', 'installed_plugins.json');
  const plugin = (installPath: string, version: string) => JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath, version }] } });
  writeFileSync(installed, plugin(join(PLUGINS, 'cedarloom'), '0.0.1'));
  writeFileSync(join(bin, 'claude'), `#!/bin/sh
if [ "$2 $3" = "update cedarloom@cedarloom" ]; then echo '${plugin(release, '9.0.0')}' > '${installed}'; fi
`, { mode: 0o755 });
  writeFileSync(join(bin, 'codex'), `#!/bin/sh
if [ "$*" = "plugin add cedarloom@cedarloom" ]; then cp -R '${release}' '${join(cache, '9.0.0')}'; fi
`, { mode: 0o755 });
  writeFileSync(join(bin, 'agy'), `#!/bin/sh
if [ "$2" = list ]; then echo '${JSON.stringify([{ name: 'cedarloom', path: release, version: '0.0.1' }])}'; else echo "agy $*" >> '${calls}'; fi
`, { mode: 0o755 });
  // The release npm installs replaces the old command's source.
  writeFileSync(join(bin, 'npm'), `#!/bin/sh
case "$1" in
  view) echo 9.0.0;;
  root) echo '${join(home, 'global')}';;
  install) cp -R '${fileURLToPath(new URL('../src', import.meta.url))}/.' '${join(command, 'src')}'; ${installs(command)};;
esac
`, { mode: 0o755 });
  const out = run({ PATH: `${bin}:/usr/bin:/bin`, CODEX_HOME: codex });
  assert.equal(out.status, 0, out.stderr);
  assert.equal(JSON.parse(readFileSync(join(command, 'package.json'), 'utf8')).version, '9.0.0');
  assert.equal(JSON.parse(readFileSync(installed, 'utf8')).plugins['cedarloom@cedarloom'][0].version, '9.0.0');
  assert.ok(existsSync(join(cache, '9.0.0')));
  assert.match(readFileSync(calls, 'utf8'), /plugin install https:\/\/github\.com\/CedarLoom\/cedarloom\/tree\/plugin-v9\.0\.0\/plugins\/antigravity\n/);
});

test('cli: update installs the npm version across the CLI and every installed host', () => {
  const { home, env } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  const codex = join(home, 'codex');
  mkdirSync(join(codex, 'plugins', 'cache', 'cedarloom', 'cedarloom', '0.1.0'), { recursive: true });
  const { folder, run } = globalCommand(join(home, 'global'), VERSION, env);
  // npm serves 0.4.0 while GitHub already has v1.0.0: update installs v0.4.0 everywhere and never v1.0.0.
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nif [ "$1" = release ]; then echo "v1.0.0"; fi\n', { mode: 0o755 });
  for (const agent of ['claude', 'codex']) writeFileSync(join(bin, agent), `#!/bin/sh\necho "${agent} $*" >> '${calls}'\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'agy'), `#!/bin/sh
if [ "$2" = list ]; then echo '${JSON.stringify([{ name: 'cedarloom', path: join(PLUGINS, 'cedarloom'), version: '0.1.0' }])}'; else echo "agy $*" >> '${calls}'; fi
`, { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh
case "$1" in
  view) echo "npm $*" >> '${calls}'; echo "0.4.0";;
  root) echo '${join(home, 'global')}';;
  install) echo "npm $*" >> '${calls}'; ${installs(folder)};;
esac
`, { mode: 0o755 });
  const out = run({ PATH: `${bin}:/usr/bin:/bin`, CODEX_HOME: codex });
  assert.equal(out.status, 0, out.stderr);
  const log = readFileSync(calls, 'utf8').trim().split('\n');
  assert.equal(log[0], 'npm view @cedarloom/cli version');
  assert.ok(log.includes('claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.10.0'));
  assert.ok(log.includes('claude plugin marketplace add CedarLoom/cedarloom#plugin-v0.4.0'));
  assert.ok(log.includes('claude plugin update cedarloom@cedarloom --scope user'));
  assert.ok(log.includes('codex plugin marketplace add CedarLoom/cedarloom@plugin-v0.4.0'));
  assert.ok(log.includes('codex plugin add cedarloom@cedarloom'));
  assert.ok(log.includes('codex plugin marketplace add CedarLoom/skills@cedarloom-skills--v0.10.0'));
  assert.ok(log.includes('codex plugin add cedarloom-skills@cedarloom-skills'));
  assert.ok(log.includes('agy plugin install https://github.com/CedarLoom/cedarloom/tree/plugin-v0.4.0/plugins/antigravity'));
  assert.ok(log.includes('agy plugin install https://github.com/CedarLoom/skills/tree/cedarloom-skills--v0.10.0'));
  assert.ok(log.includes('npm install --global @cedarloom/cli@0.4.0'));
  assert.ok(!log.some((l) => l.includes('1.0.0') || l.includes('stable')));
});

test('cli: update waits for npm and installs nothing when a newer release tag is not on npm yet', () => {
  const { home, cli } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const calls = join(home, 'calls');
  // Everything installed is already at VERSION, npm still serves VERSION, while GitHub has v99.0.0.
  const newer = released(home, 'v99.0.0');
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "claude $*" >> '${calls}'\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh
case "$1" in
  view)
    if [ -n "$FAKE_NPM_404" ]; then echo 'npm error code E404' >&2; exit 1; fi
    echo '${VERSION}'
    ;;
  install) echo "npm $*" >> '${calls}';;
esac
`, { mode: 0o755 });
  const waiting = cli.env({ ...newer, PATH: `${bin}:/usr/bin:/bin` })('update');
  assert.equal(waiting.status, 0, waiting.stderr);
  assert.match(waiting.stdout, /v99\.0\.0 waits for npm/);
  assert.equal(existsSync(calls), false);

  const missing = cli.env({ ...newer, PATH: `${bin}:/usr/bin:/bin`, FAKE_NPM_404: '1' })('update');
  assert.equal(missing.status, 0, missing.stderr);
  assert.match(missing.stdout, /waits for npm/);
  assert.equal(existsSync(calls), false);
});

test('cli: cedarloom-skills plugin update and doctor presence detection on Codex, Antigravity and Copilot CLI', () => {
  const { home, cli } = setup('{}\n');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const codex = join(home, 'codex');
  const copilot = join(home, 'copilot');
  const calls = join(home, 'calls');

  // Install cedarloom on Codex and Copilot CLI, with no skills bundle yet -> missing-bundle advice.
  mkdirSync(join(copilot, 'installed-plugins', 'cedarloom', 'cedarloom'), { recursive: true });
  mkdirSync(join(codex, 'plugins', 'cache', 'cedarloom', 'cedarloom', VERSION), { recursive: true });
  writeFileSync(join(bin, 'agy'), `#!/bin/sh
if [ "$2" = list ]; then echo "$FAKE_AGY_PLUGINS"; else echo "agy $*" >> '${calls}'; fi
`, { mode: 0o755 });
  writeFileSync(join(bin, 'copilot'), `#!/bin/sh\n[ "$2" = list ] || echo "copilot $*" >> '${calls}'\n`, { mode: 0o755 });
  for (const agent of ['claude', 'codex']) writeFileSync(join(bin, agent), `#!/bin/sh\necho "${agent} $*" >> '${calls}'\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nif [ "$1" = view ]; then echo "${VERSION}"; fi\n`, { mode: 0o755 });

  const envMissing = {
    PATH: `${bin}:/usr/bin:/bin`,
    CODEX_HOME: codex,
    COPILOT_HOME: copilot,
    FAKE_AGY_PLUGINS: JSON.stringify([{ name: 'cedarloom', path: join(PLUGINS, 'cedarloom'), version: VERSION }]),
  };
  const docMissing = JSON.parse(cli.env(envMissing)('doctor', '--json').stdout);
  const missingIds = docMissing.checks.filter((c: { id: string }) => c.id.startsWith('skills:missing-bundle:')).map((c: { id: unknown }) => c.id).sort();
  assert.deepEqual(missingIds, [
    'skills:missing-bundle:antigravity',
    'skills:missing-bundle:codex',
    'skills:missing-bundle:copilot',
  ]);

  // Installing cedarloom-skills clears missing-bundle advice across Codex, Antigravity and Copilot CLI.
  mkdirSync(join(codex, 'plugins', 'cache', 'cedarloom-skills', 'cedarloom-skills', '0.5.0'), { recursive: true });
  mkdirSync(join(copilot, 'installed-plugins', 'cedarloom-skills', 'cedarloom-skills'), { recursive: true });
  const envClean = {
    ...envMissing,
    FAKE_AGY_PLUGINS: JSON.stringify([
      { name: 'cedarloom', path: join(PLUGINS, 'cedarloom'), version: VERSION },
      { name: 'cedarloom-skills', path: join(home, 'agy-skills'), version: '0.5.0' },
    ]),
  };
  const docClean = JSON.parse(cli.env(envClean)('doctor', '--json').stdout);
  assert.deepEqual(docClean.checks.filter((c: { id: string }) => c.id.startsWith('skills:missing-bundle:')), []);

  const updated = cli.env(envClean)('update');
  assert.equal(updated.status, 0, updated.stderr);
  const log = readFileSync(calls, 'utf8').trim().split('\n');
  assert.ok(log.includes('codex plugin add cedarloom-skills@cedarloom-skills'));
  assert.ok(log.includes('agy plugin install https://github.com/CedarLoom/skills/tree/cedarloom-skills--v0.10.0'));
  // Copilot keys a marketplace by its name and refuses a second add, so the one at the old tag goes first.
  assert.deepEqual(log.filter((l) => l.startsWith('copilot ')), [
    'copilot plugin marketplace remove cedarloom --force',
    `copilot plugin marketplace add CedarLoom/cedarloom#plugin-v${VERSION}`,
    'copilot plugin install cedarloom@cedarloom',
    'copilot plugin marketplace remove cedarloom-skills --force',
    'copilot plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.10.0',
    'copilot plugin install cedarloom-skills@cedarloom-skills',
  ]);

  // Without the plugin in Copilot CLI, update leaves Copilot alone, its skills bundle too, and a marketplace pin bump on Claude Code resolves the new skills tag before updating cedarloom@cedarloom.
  rmSync(calls, { force: true });
  rmSync(join(copilot, 'installed-plugins', 'cedarloom'), { recursive: true });
  const marketDir = join(home, 'market-cedarloom');
  mkdirSync(join(marketDir, 'plugins', 'claude-code'), { recursive: true });
  writeFileSync(join(marketDir, 'plugins', 'claude-code', 'skills-version.json'), JSON.stringify({
    package: '@cedarloom/skills',
    version: '0.7.1',
    constraint: '~0.7.1',
    repo: 'CedarLoom/skills',
    marketplace: 'cedarloom-skills',
    bundle: 'cedarloom-skills',
  }));
  writeFileSync(join(home, 'claude', 'plugins', 'known_marketplaces.json'), JSON.stringify({
    cedarloom: { installLocation: marketDir },
  }));
  const updatedBump = cli.env(envClean)('update');
  assert.equal(updatedBump.status, 0, updatedBump.stderr);
  const bumpLog = readFileSync(calls, 'utf8').trim().split('\n');
  assert.ok(bumpLog.indexOf(`claude plugin marketplace add CedarLoom/cedarloom#v${VERSION}`) < bumpLog.indexOf('claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.7.1'));
  assert.ok(bumpLog.indexOf('claude plugin marketplace add CedarLoom/skills#cedarloom-skills--v0.7.1') < bumpLog.indexOf('claude plugin update cedarloom@cedarloom --scope user'));
  assert.ok(bumpLog.includes('claude plugin update cedarloom-skills@cedarloom-skills --scope user'));
  assert.ok(!bumpLog.some((l) => l.startsWith('copilot ')));
});

test('cli: update goes on past a Copilot CLI that fails or is missing, and names it when it is left without the plugin', () => {
  // The refused section is named at the update's end, so its line shows that the update got there.
  const { home, cli } = setup(JSON.stringify({ repos: { 'o/r': { flow: { triggers: { ready: { enabled: false } } } } } }));
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const plugin = join(home, 'copilot', 'installed-plugins', 'cedarloom', 'cedarloom');
  mkdirSync(plugin, { recursive: true });
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\n', { mode: 0o755 });
  writeFileSync(join(bin, 'npm'), `#!/bin/sh\nif [ "$1" = view ]; then echo '${VERSION}'; fi\n`, { mode: 0o755 });
  const update = () => cli.env({ PATH: `${bin}:/usr/bin:/bin`, COPILOT_HOME: join(home, 'copilot') })('update');

  const missing = update();
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /^warning: copilot not found on PATH/m);
  assert.match(missing.stderr, /repos\["o\/r"\]\.flow\.triggers\.ready\./);

  // Its CLI takes the old plugin out, then reads no marketplace.
  writeFileSync(join(bin, 'copilot'), `#!/bin/sh\nif [ "$3" = remove ]; then rm -r '${plugin}'; else exit 1; fi\n`, { mode: 0o755 });
  const failed = update();
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /^warning: .*Copilot CLI now has no cedarloom plugin, so its sessions run unguarded/m);
  assert.match(failed.stderr, /repos\["o\/r"\]\.flow\.triggers\.ready\./);

  // The next update installs it again, from a folder whose repository has no say in the marketplace.
  const calls = join(home, 'calls');
  writeFileSync(join(bin, 'copilot'), `#!/bin/sh\necho "$PWD $*" >> '${calls}'\n`, { mode: 0o755 });
  assert.equal(update().status, 1);
  const install = readFileSync(calls, 'utf8').split('\n').find((l) => l.endsWith(' plugin install cedarloom@cedarloom'));
  assert.match(install ?? '', /\/watcher\/copilot-update-/);
});
