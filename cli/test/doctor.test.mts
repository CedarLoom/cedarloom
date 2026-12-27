import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { claude } from '@cedarloom/hosts/claude';
import { nodeAdvice } from '../src/doctor/node.mts';
import { copyPlugin } from '../../packages/shared/test/bundled.mts';
import { installSessionProvider, linkGit } from '../../packages/shared/test/ext-provider.mts';
import { CLI, codexPlugin, fakeHost, parses, PLUGINS, setup, VERSION } from './fixtures.mts';
import { testFolder } from '../../packages/shared/test/temp.mts';

// The NODE_OPTIONS under which the Directory answers each path of files with its text, and any other request with a 404.
function directory(home: string, files: Record<string, string>) {
  const stub = join(home, 'directory-stub.mjs');
  writeFileSync(stub, `const files = ${JSON.stringify(files)};
globalThis.fetch = async (url) => {
  const text = files[String(url).replace('https://cedarloom.github.io/directory/data/v1/', '')];
  return new Response(text ?? '', { status: text === undefined ? 404 : 200 });
};\n`);
  return { NODE_OPTIONS: `${process.env['NODE_OPTIONS'] ?? ''} --import=${stub}` };
}

test('doctor: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['doctor'], { name: 'doctor', json: false }],
    [['doctor', '--json'], { name: 'doctor', json: true }],
  ], [
    ['doctor', '--yaml'], ['doctor', '--json', '--json'], ['doctor', '--', '--json']
  ]);
});

test('cli: doctor --json fails a Claude Code below the minimum', () => {
  const { home, cli } = setup('{}');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  // 2.1.4 sorts after 2.1.345 as text, before it as a version.
  writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "2.1.4 (Claude Code)"\n', { mode: 0o755 });
  const out = cli.env({ PATH: bin })('doctor', '--json');
  assert.equal(out.status, 1, out.stderr);
  const checks = Object.fromEntries(JSON.parse(out.stdout).checks.map((c: { id: unknown }) => [c.id, c]));
  assert.equal(checks['claude-code'].status, 'fail');
});

// A bin folder that holds git alone, which the check of an extension runs.
const gitBin = (home: string) => { const bin = join(home, 'git-bin'); mkdirSync(bin); linkGit(bin); return bin; };
// The accounts provider pool/acc of an installed extension, which reads two Claude accounts, the second in need of a login.
const installPool = (env: NodeJS.ProcessEnv, approved = true) => installSessionProvider(`const [sub] = process.argv.slice(2);
const account = (id, status, more) => ({ agent: 'claude', id, active: id === '1', disabled: false, status, age: 1, five: null, seven: null, models: {}, ...more });
const accounts = [account('1', 'ok', { lines: { fiveHour: 95, weekly: 98 } }), account('2', 'relogin_required')];
console.log(JSON.stringify(sub === 'check' ? { state: 'read', accounts: accounts.map(({ id, status }) => ({ id, status })) } : { agent: 'claude', state: 'read', accounts }));
`, { id: 'pool', provider: 'acc', capability: 'accounts', approved, env });

test('cli: doctor checks the logins of an extension\'s accounts, and names the setting an installed accounts provider waits for', () => {
  const rows = (user: string, approved?: boolean) => {
    const { home, env, cli } = setup(user);
    installPool(env, approved);
    return JSON.parse(cli.env({ PATH: gitBin(home) })('doctor', '--json').stdout).checks.filter((c: { id: string }) => c.id.startsWith('accounts')) as { id: string; status: string; text: string }[];
  };
  const [set, ...more] = rows('{ "accounts": { "claude": "pool/acc" } }');
  assert.deepEqual([set?.id, set?.status, more], ['accounts:claude', 'fail', []]);
  assert.match(set?.text ?? '', /account 2 needs a login/);
  assert.doesNotMatch(set?.text ?? '', /account 1 /);
  const [unset, ...others] = rows('{}', false);
  assert.deepEqual([unset?.id, unset?.status, others], ['accounts', 'advice', []]);
  assert.match(unset?.text ?? '', /cedarloom ext approve pool, then cedarloom config set accounts\.claude pool\/acc$/);
  assert.deepEqual(rows('{ "accounts": { "claude": "signed-in" } }'), []);
  // A provider another agent uses is not proposed for Claude.
  assert.deepEqual(rows('{ "accounts": { "codex": "pool/acc" } }').map((r) => r.id), ['accounts:codex']);
});

test('cli: status and doctor warn of runaway memory with the process and the next step, and doctor passes without it', () => {
  const { home, cli } = setup('{}');
  const folder = copyPlugin(join(home, 'copy'));
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json');
  writeFileSync(list, readFileSync(list, 'utf8').replace(JSON.stringify(join(PLUGINS, 'cedarloom')), JSON.stringify(folder)));
  const use = { totalBytes: 36 * 2 ** 30, swapBytes: 79 * 2 ** 30, largest: { pid: 412, name: 'hogd', bytes: 96 * 2 ** 30 } };
  const warning = 'hogd (process 412) holds 96.0 GiB; quit or restart hogd';
  const src = join(home, 'copy', 'packages', 'watcher', 'src');
  writeFileSync(join(src, 'memory-use.mts'), "import { readFileSync } from 'node:fs';\nexport const memory = async () => JSON.parse(readFileSync(new URL('./use.json', import.meta.url), 'utf8'));\n");
  const reads = (value: object) => writeFileSync(join(src, 'use.json'), JSON.stringify(value));
  const run = cli.env({ PATH: '/usr/bin:/bin' });
  const check = () => JSON.parse(run('doctor', '--json').stdout).checks.find((c: { id: string }) => c.id === 'memory-use');
  reads({ ...use, warning });
  assert.ok(run('status').stdout.split('\n').includes(`memory warning: ${warning}`));
  assert.deepEqual(JSON.parse(run('status', '--json').stdout).memory, { ...use, warning });
  assert.deepEqual(check(), { id: 'memory-use', status: 'warn', text: warning });
  reads({ ...use, warning: null });
  assert.doesNotMatch(run('status').stdout, /memory warning/);
  assert.equal(check().status, 'pass');
});

test('cli: doctor and status name why Claude Code refuses to load the plugin', () => {
  const { home, cli } = setup('{}');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const reason = 'Dependency "cedarloom-skills@cedarloom" is not installed';
  const list = [{ id: 'cedarloom-skills@cedarloom', errors: [] }, { id: 'cedarloom@cedarloom', errors: [reason] }];
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\nif [ "$1 $2" = "plugin list" ]; then echo '${JSON.stringify(list)}'; else echo "2.1.346 (Claude Code)"; fi\n`, { mode: 0o755 });
  const plugin = JSON.parse(cli.env({ PATH: bin })('doctor', '--json').stdout).checks.find((c: { id: string }) => c.id === 'plugin');
  assert.equal(plugin.status, 'fail');
  assert.ok(plugin.text.endsWith(`failed to load: ${reason}`), plugin.text);
  const status = cli.env({ PATH: `${bin}:/usr/bin:/bin` })('status');
  assert.ok(status.stdout.trimEnd().endsWith(`failed to load: ${reason}`), status.stdout);
});

test('cli: doctor heartbeat: notes a missing notify.heartbeat, and shows the time and result of the watcher\'s last ping', () => {
  const row = (config: string, last?: object) => {
    const { home, cli } = setup(config);
    const state = join(home, 'state', 'cedarloom', 'watcher');
    mkdirSync(state, { recursive: true });
    if (last) writeFileSync(join(state, 'heartbeat.json'), JSON.stringify(last));
    const c = JSON.parse(cli.env({ PATH: join(home, 'none') })('doctor', '--json').stdout).checks.find((x: { id: string }) => x.id === 'heartbeat');
    return [c.status, c.text];
  };
  const set = JSON.stringify({ notify: { heartbeat: 'https://hc-ping.com/0d2b3c4e-5f60-4a7b-8c9d-0e1f2a3b4c5d' } });
  assert.equal(row('{}')[0], 'advice');
  assert.match(row('{}')[1], /notify\.heartbeat is not set/);
  assert.equal(row(set)[0], 'skipped');
  assert.equal(row(set, { at: '2026-12-15T10:00:00.000Z', sent: true })[0], 'pass');
  assert.equal(row(set, { at: '2026-12-15T10:03:00.000Z', sent: false })[0], 'fail');
});

test('cli: doctor guard: a guard failure of the last 7 days fails the check, an older one or none passes', () => {
  const row = (failure: object | null) => {
    const { home, cli } = setup('{}');
    const state = join(home, 'state', 'cedarloom', 'watcher');
    mkdirSync(state, { recursive: true });
    if (failure) writeFileSync(join(state, 'guard-failure.json'), JSON.stringify(failure));
    return JSON.parse(cli.env({ PATH: join(home, 'none') })('doctor', '--json').stdout).checks.find((x: { id: string }) => x.id === 'guard').status;
  };
  const ago = (days: number) => new Date(Date.now() - days * 24 * 3_600_000).toISOString();
  assert.equal(row(null), 'pass');
  assert.equal(row({ at: ago(1), agent: 'codex', cause: 'no import' }), 'fail');
  assert.equal(row({ at: ago(8), agent: 'codex', cause: 'no import' }), 'pass');
});

test('cli: doctor guard: a kept failure passes once the guard of that agent\'s install runs, and fails while it does not', () => {
  const { home, cli } = setup('{}');
  const state = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'guard-failure.json'), JSON.stringify({ at: new Date().toISOString(), agent: 'claude', cause: 'no import' }));
  const status = () => JSON.parse(cli('doctor', '--json').stdout).checks.find((x: { id: string }) => x.id === 'guard').status;
  assert.equal(status(), 'pass');
  const folder = copyPlugin(join(home, 'copy'));
  writeFileSync(join(folder, '../../packages/guard/src/guard-core.mts'), "throw new Error('no import');");
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json');
  writeFileSync(list, readFileSync(list, 'utf8').replace(JSON.stringify(join(PLUGINS, 'cedarloom')), JSON.stringify(folder)));
  assert.equal(status(), 'fail');
});

test('cli: doctor guard: a released install, which holds .mjs files alone, clears a kept failure', () => {
  const { home, cli } = setup('{}');
  const state = join(home, 'state', 'cedarloom', 'watcher'), codex = join(home, 'codex');
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'guard-failure.json'), JSON.stringify({ at: new Date().toISOString(), agent: 'codex', cause: 'no import' }));
  const folder = codexPlugin(codex, VERSION);
  writeFileSync(join(codex, 'config.toml'), '[plugins."cedarloom@cedarloom"]\nenabled = true\n');
  rmSync(join(folder, 'hooks', 'guard', 'guard.mts'));
  writeFileSync(join(folder, 'hooks', 'config.mjs'), '');
  writeFileSync(join(folder, 'hooks', 'guard', 'guard.mjs'), '');
  const out = cli.env({ CODEX_HOME: codex })('doctor', '--json');
  assert.equal(JSON.parse(out.stdout).checks.find((x: { id: string }) => x.id === 'guard').status, 'pass');
});

test('cli: doctor and status say where no administrator locked the guard, which of its rules are off, and that there are own ones', () => {
  const { home, cli } = setup('{"guard":{"rules":{"custom-make":{"description":"make","match":[{"command":"make"}],"reason":"Mine.","examples":{"refused":["make a"],"passes":["ls"]}},"shell-unread":{"enabled":false},"github-admin":{"action":"ask"},"github-merge":{"reason":"Mine."}}}}');
  const run = cli.env({ PATH: `${join(home, 'none')}:/usr/bin:/bin` });
  const checks: { id: string; status: string; text: string }[] = JSON.parse(run('doctor', '--json').stdout).checks, lines = run('status').stdout.split('\n');
  for (const [id, status] of [['guard-lock', 'advice'], ['guard-rules', 'advice'], ['guard-rules:shell-unread', 'warn'], ['guard-own-rules', 'pass']]) {
    const check = checks.find((x) => x.id === id);
    assert.equal(check?.status, status, id);
    assert.ok(lines.includes(check!.text), id);
  }
  assert.match(checks.find((x) => x.id === 'guard-rules')!.text, /^guard: 2 built-in rules .*: shell-unread \(off, user config\), github-admin \(ask, user config\)$/);
});

// The lock's files have one place, so each run sees a /etc of its own, which only an administrator can mount, and then gives up those rights.
test('cli: doctor and status on a machine with a lock say whether it holds, and which rules its settings switch off, whatever the user config is', { skip: process.platform !== 'linux' || (!process.env['CI'] && spawnSync('sudo', ['-n', 'unshare', '-m', 'true']).status !== 0) }, async () => {
  const { home, file, env } = setup('{}');
  // The plugin as a release builds it, which Claude Code has installed and the lock holds a copy of.
  const built = join(home, 'built'), plugin = join(built, 'plugins', 'claude-code'), etc = join(home, 'etc'), folder = '/etc/cedarloom';
  const build = spawnSync(process.execPath, [fileURLToPath(new URL('../../.github/scripts/build.mjs', import.meta.url)), '--out', built], { encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json');
  writeFileSync(list, readFileSync(list, 'utf8').replace(JSON.stringify(join(PLUGINS, 'cedarloom')), JSON.stringify(plugin)));
  // The build's own module, as the lock's script names the build's files.
  const { runOf, scriptOf } = await import(pathToFileURL(join(plugin, 'node_modules', '@cedarloom', 'guard', 'src', 'lock.mjs')).href) as typeof import('../../packages/guard/src/lock.mts');
  const uid = process.getuid!(), gid = process.getgid!();
  const places = ['XDG_CONFIG_HOME', 'XDG_STATE_HOME'].map((name): [string, string] => [name, env[name]!]);
  const hook = join(home, claude.lock.file('linux'));
  for (const path of [join(etc, 'cedarloom'), dirname(hook)]) mkdirSync(path, { recursive: true });
  writeFileSync(join(etc, 'passwd'), `root:x:0:0:root:/root:/bin/sh\n${uid ? `user:x:${uid}:${gid}:user:${home}:/bin/sh\n` : ''}`);
  writeFileSync(join(etc, 'cedarloom', 'guard.sh'), scriptOf(folder, `${folder}/node`, places));
  writeFileSync(hook, claude.lock.text(runOf('claude', folder)));
  const kept = ['PATH', 'HOME', 'TMPDIR', 'CLAUDE_CONFIG_DIR', 'XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'XDG_DATA_HOME', 'CODEX_HOME', 'CEDARLOOM_SKILLS_DIR'].map((name) => `${name}=${env[name]}`);
  const variables = [...kept, `NODE_OPTIONS=--import=${join(home, 'release-v0.0.0.mjs')}`];
  const script = 'set -e; umask 022; mount -t tmpfs -o mode=755 tmpfs /etc; cp -R "$1/." /etc; cp -R "$2" /etc/cedarloom/plugin; cp "$3" /etc/cedarloom/node; user=$4 group=$5; shift 5; exec setpriv --reuid "$user" --regid "$group" --clear-groups "$@"';
  const run = (...args: string[]) => spawnSync('sudo', ['-n', 'unshare', '-m', 'sh', '-c', script, 'sh', etc, plugin, process.execPath, String(uid), String(gid), 'env', '-i', ...variables, process.execPath, CLI, ...args], { cwd: home, encoding: 'utf8', maxBuffer: 2 ** 30 });
  // What doctor says of the lock and the rules, each a line of status too.
  const said = (settings: string, user: string) => {
    writeFileSync(join(etc, 'cedarloom', 'guard.json'), settings);
    writeFileSync(file, user);
    const doctor = run('doctor', '--json'), status = run('status').stdout.split('\n');
    assert.ok(doctor.stdout.startsWith('{'), doctor.stderr);
    const checks = (JSON.parse(doctor.stdout).checks as { id: string; status: string; text: string }[]).filter(({ id }) => /^guard-(?:lock|rules)/.test(id));
    for (const { text } of checks) assert.ok(status.includes(text), `${text}\n${status.join('\n')}`);
    return checks.map((check) => [check.id, check.status, check.text]);
  };
  const off = '{"features":{"guard":true},"guard":{"rules":{"cedarloom-model":{"enabled":false}}}}', user = '{"guard":{"rules":{"github-merge":{"enabled":false}}}}';
  const holds = [['guard-lock:claude', 'pass', 'guard in Claude Code: locked'], ['guard-rules', 'advice', 'guard: 1 built-in rule off or set to allow or ask: cedarloom-model (off, /etc/cedarloom/guard.json)']];
  assert.deepEqual(said(off, user), holds);
  // Also while the user config is refused.
  assert.deepEqual(said(off, '{"nokey":1}'), holds);
  const [fault, ...more] = said('{"guard":{"rules":{"cedarloom-model":{"enabled":false},"guard-files":{"enabled":false}}}}', user);
  assert.deepEqual([fault?.slice(0, 2), more], [['guard-lock:claude', 'fail'], []]);
  assert.match(fault![2]!, /^guard in Claude Code: the lock has a fault; \/etc\/cedarloom\/guard\.json: guard\.rules\.guard-files: /);
});

test('cli: doctor guard: the failure is read in the folder an absolute CEDARLOOM_STATE_DIR names, and a relative one is ignored', () => {
  const { home, cli } = setup('{}');
  const own = join(home, 'own');
  mkdirSync(join(own, 'watcher'), { recursive: true });
  writeFileSync(join(own, 'watcher', 'guard-failure.json'), JSON.stringify({ at: new Date().toISOString(), agent: 'codex', cause: 'no import' }));
  const status = (dir: string) => JSON.parse(cli.env({ PATH: join(home, 'none'), CEDARLOOM_STATE_DIR: dir })('doctor', '--json').stdout).checks.find((x: { id: string }) => x.id === 'guard').status;
  assert.equal(status(own), 'fail');
  assert.equal(status('own'), 'pass');
});

test('cli: doctor marks workers.antigravityToken experimental when set and omits the check when unset', () => {
  const check = (config: string) => {
    const { home, cli } = setup(config);
    return JSON.parse(cli.env({ PATH: join(home, 'none') })('doctor', '--json').stdout).checks.find((x: { id: string }) => x.id === 'sandbox:antigravity');
  };
  assert.equal(check('{}'), undefined);
  const found = check(JSON.stringify({ sandbox: 'podman', workers: { antigravityToken: { file: '/s/gemini' } } }));
  assert.equal(found?.status, 'pass');
  assert.match(found?.text ?? '', /Antigravity worker in podman \(workers\.antigravityToken\) \(experimental, untested live\)/);
});

test('cli: doctor prints each agent\'s usage lines and their source, and fails lines it cannot read', () => {
  const { home, env, cli } = setup('{ "accounts": { "claude": "pool/acc" }, "usage": { "lines": { "codex": { "fiveHour": 80 }, "claude": { "weekly": 91 } } } }');
  const bin = gitBin(home);
  const lines = () => Object.fromEntries(JSON.parse(cli.env({ PATH: bin })('doctor', '--json').stdout).checks.filter((c: { id: string }) => c.id.startsWith('usage-lines')).map((c: { id: unknown }) => [c.id, c]));
  installPool(env);
  const read = lines();
  assert.deepEqual(Object.values(read).map((c) => c.status), ['pass', 'pass', 'pass', 'pass', 'pass']);
  // Account 2 has no lines of its own.
  assert.match(read['usage-lines:claude'].text, /pool\/acc\b.*95\/98% account 1\b.*90\/91% .*user config.* account 2\b/);
  assert.match(read['usage-lines:codex'].text, /user config.*80\/95%/);
  assert.match(read['usage-lines:antigravity'].text, /default.*90\/95%/);
  assert.match(read['usage-lines:opencode'].text, /default.*90\/95%/);
  installSessionProvider('process.exit(2);', { id: 'pool', provider: 'acc', capability: 'accounts', env });
  assert.equal(lines()['usage-lines:claude'].status, 'fail');
});

test('cli: doctor notes a signed-in worker agent missing from the user config\'s agents, and no listed or signed-out one', () => {
  const codexAuth = (home: string, active: boolean) => {
    const bin = join(home, 'bin');
    mkdirSync(bin, { recursive: true });
    const now = Math.floor(Date.now() / 1000);
    const window = (minutes: number) => ({ used_percent: 10, window_minutes: minutes, resets_at: now + 3600 });
    const list = { schema_version: 1, accounts: [{ account_key: 'k', active, usage: { source: 'cache', updated_at: now, primary: window(300), secondary: window(10080) } }] };
    writeFileSync(join(bin, 'codex-auth'), `#!/bin/sh\necho '${JSON.stringify(list)}'\n`, { mode: 0o755 });
    return bin;
  };
  const note = (user: string, active: boolean) => {
    const { home, cli } = setup(user);
    return JSON.parse(cli.env({ PATH: codexAuth(home, active) })('doctor', '--json').stdout).checks.find((c: { id: string }) => c.id === 'agents');
  };
  const missing = note('{}', true);
  assert.equal(missing.status, 'advice');
  assert.ok(missing.text.includes(`cedarloom config set agents '["claude","codex"]'`), missing.text);
  assert.equal(note('{ "agents": ["claude", "codex"] }', true), undefined);
  assert.equal(note('{}', false), undefined);
});

test('cli: doctor names each place of paused and enabled in a watch section the loader refuses, and the one command that sets a mode in their place', () => {
  const { cli } = setup(JSON.stringify({ watch: {
    owners: { acme: { enabled: false, repos: { 'acme/on': { enabled: true }, 'acme/held': { enabled: true } } }, beta: { repos: { 'beta/off': { enabled: false } } } },
    repos: { 'o/r': { path: '/srv/r', enabled: true } }, paused: ['acme/held', 'O/R', 'beta/x', 'beta/off', 'gone/y'],
  } }));
  const { text } = JSON.parse(cli('doctor', '--json').stdout).checks.find((c: { id: string }) => c.id === 'config');
  for (const key of ['paused', 'owners["acme"].enabled', 'owners["acme"].repos["acme/on"].enabled', 'owners["beta"].repos["beta/off"].enabled', 'repos["o/r"].enabled']) assert.ok(text.includes(`watch.${key}: unknown key`), text);
  // The repository switched on under a switched-off owner keeps its own mode, a paused one watches, and one that was off stays so.
  const watch = {
    owners: { acme: { repos: { 'acme/on': { workMode: 'fix' }, 'acme/held': { workMode: 'watch' } }, workMode: 'off' }, beta: { repos: { 'beta/off': { workMode: 'off' }, 'beta/x': { workMode: 'watch' } } } },
    repos: { 'o/r': { path: '/srv/r', workMode: 'watch' } },
  };
  assert.equal(text.split('\n').at(-1).split(': ').slice(1).join(': '), `cedarloom config set watch '${JSON.stringify(watch)}'`);
  assert.equal(cli('config', 'set', 'watch', JSON.stringify(watch)).status, 0);
});

test('cli: doctor prints the one command that sets kaizen.auto where a refused config still has scoring.auto, and only its removal where it was off or kaizen.auto is set', () => {
  const textOf = (auto: boolean, more = {}) => {
    const { cli } = setup(JSON.stringify({ scoring: { auto, sample: 3 }, ...more }));
    return { cli, text: JSON.parse(cli('doctor', '--json').stdout).checks.find((c: { id: string }) => c.id === 'config').text as string };
  };
  const on = textOf(true);
  const value = '{"tokensPerWeek":1000000,"actions":["score"]}';
  assert.ok(on.text.endsWith(`cedarloom config set scoring.auto null && cedarloom config set kaizen.auto '${value}'`), on.text);
  assert.equal(on.cli('config', 'set', 'scoring.auto', 'null').status, 0);
  assert.equal(on.cli('config', 'set', 'kaizen.auto', value).status, 0);
  const off = textOf(false);
  assert.ok(off.text.endsWith(': cedarloom config set scoring.auto null'), off.text);
  const set = textOf(true, { kaizen: { auto: { tokensPerWeek: 10_000 } } });
  assert.ok(set.text.endsWith(': cedarloom config set scoring.auto null'), set.text);
});

test('cli: doctor names the host rules each watched repository lacks, notes a private one GitHub Free does not show, names the keys of one GitHub does not find, and fails any other failed read', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { owners: { o: { repos: { 'o/off': { workMode: 'off' } } } } }, repos: { 'o/free': {}, 'o/gone': {}, 'o/kept': {}, 'o/part': {}, 'o/hidden': {}, 'o/bare': {}, 'o/down': {}, 'o/off': {}, 'u/none': {} } }));
  const folder = copyPlugin(join(home, 'copy'));
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json');
  writeFileSync(list, readFileSync(list, 'utf8').replace(JSON.stringify(join(PLUGINS, 'cedarloom')), JSON.stringify(folder)));
  const met = { branch: 'main', guarded: true, missing: [], unread: [], uncertain: [], bypassed: [], optional: [], checked: true, refs: {}, pages: { rules: 'https://github.com/o/r/settings/rules', settings: 'https://github.com/o/r/settings' }, changed: null };
  const answers = {
    'o/kept': { ...met, changed: ['signedCommits'] },
    'o/part': { ...met, missing: ['main: Block force pushes'], unread: ['classic branch protection'] },
    'o/hidden': { ...met, uncertain: ['main: Block force pushes'], unread: ['classic\u202e protection'] },
    'o/bare': { ...met, guarded: false, missing: ['main: Restrict deletions'] },
  };
  // GitHub Free shows no rulesets of a private repository: REST answers 403 with an upgrade message.
  const errors = { 'o/free': 'gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)', 'o/gone': 'gh: Not Found (HTTP 404)', 'o/down': 'gh: Bad Gateway (HTTP 502)' };
  writeFileSync(join(home, 'copy', 'packages', 'watcher', 'src', 'host-rules.mts'), `const answers = ${JSON.stringify(answers)}, errors = ${JSON.stringify(errors)};\nfor (const repo of process.argv.slice(2)) console.log(JSON.stringify({ repo, ...(answers[repo] ?? { why: errors[repo] }) }));\n`);
  const checks = Object.fromEntries(JSON.parse(cli.env({ PATH: join(home, 'none') })('doctor', '--json').stdout).checks.map((c: { id: unknown }) => [c.id, c]));
  assert.deepEqual(['free', 'gone', 'kept', 'part', 'hidden', 'bare', 'down'].map((r) => checks[`ruleset:o/${r}`].status), ['advice', 'fail', 'pass', 'warn', 'warn', 'fail', 'fail']);
  assert.match(checks['ruleset:o/free'].text, /own checks are the only protection there$/);
  assert.ok(checks['ruleset:o/gone'].text.includes(' repos.o/gone '), checks['ruleset:o/gone'].text);
  assert.ok(checks['ruleset:o/gone'].text.includes('cedarloom watch remove o/gone'), checks['ruleset:o/gone'].text);
  // Neither a repository switched off nor one the watcher does not poll gets a check.
  assert.deepEqual([checks['ruleset:o/off'], checks['ruleset:u/none']], [undefined, undefined]);
  for (const [repo, named] of [['kept', 'signedCommits'], ['part', 'main: Block force pushes'], ['part', 'classic branch protection'], ['hidden', 'may be in what is not readable: main: Block force pushes'], ['hidden', 'classic? protection'], ['bare', 'main: Restrict deletions'], ['down', 'HTTP 502']]) assert.ok(checks[`ruleset:o/${repo}`].text.includes(named), checks[`ruleset:o/${repo}`].text);
});

test('cli: doctor with a plugin whose host rules come in another form says that they were not read, beside its other checks', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/r': {} } } }));
  const folder = copyPlugin(join(home, 'copy'));
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json');
  writeFileSync(list, readFileSync(list, 'utf8').replace(JSON.stringify(join(PLUGINS, 'cedarloom')), JSON.stringify(folder)));
  writeFileSync(join(home, 'copy', 'packages', 'watcher', 'src', 'host-rules.mts'), "console.log(JSON.stringify({ branch: 'main', missing: [] }, null, 2));\n");
  const checks = Object.fromEntries(JSON.parse(cli.env({ PATH: join(home, 'none') })('doctor', '--json').stdout).checks.map((c: { id: unknown }) => [c.id, c]));
  assert.equal(checks['plugin'].status, 'pass');
  assert.deepEqual([checks['ruleset:o/r'].status, checks['ruleset:o/r'].text], ['fail', 'o/r: branch rules not read: no answer']);
});

test('cli: doctor names a default branch without a required check while merge is on, each kind of security alert that is off or not readable, and the issues with a risk label of an old class name', () => {
  const { home, cli } = setup(JSON.stringify({ merge: true, watch: { repos: { 'o/bare': {}, 'o/held': {}, 'o/own': {}, 'o/still': {} } }, repos: { 'o/own': { branchRules: { requiredChecks: ['test'] } }, 'o/still': { merge: false, alerts: { enabled: false } } } }));
  fakeHost(home, (_capability, operation, repo, args) => {
    if (operation === 'defaultBranch') return { name: 'main', head: null, files: [null] };
    if (operation === 'list') return repo === 'o/held' && (args[1] as { label?: string }).label === 'cl:risk:routine' ? [{ number: 7 }] : [];
    if (operation !== 'alerts') return undefined;
    if (repo === 'o/bare' && args[1] === 'dependabot') return new Error('gh: Dependabot alerts are disabled for this repository. (HTTP 403)');
    if (repo === 'o/bare' && args[1] === 'secret-scanning') return new Error('gh: Resource not accessible by personal access token (HTTP 403)');
    return repo === 'o/still' ? new Error('gh: Not Found (HTTP 404)') : [];
  });
  const answer = (checked: boolean) => ({ branch: 'main', guarded: true, missing: [], unread: [], uncertain: [], bypassed: [], optional: [], checked, refs: {}, changed: null });
  const answers = { 'o/bare': answer(false), 'o/held': answer(true), 'o/own': answer(false), 'o/still': answer(false) };
  const watcher = join(home, 'host', 'packages', 'watcher'), own = realpathSync(watcher);
  rmSync(watcher);
  cpSync(own, watcher, { recursive: true, filter: (from) => !from.includes('/test') });
  writeFileSync(join(watcher, 'src', 'host-rules.mts'), `for (const repo of process.argv.slice(2)) console.log(JSON.stringify({ repo, ...${JSON.stringify(answers)}[repo] }));\n`);
  const checks = JSON.parse(cli.env({ PATH: join(home, 'none') })('doctor', '--json').stdout).checks.filter((c: { id: string }) => /^(merge-level|(required-check|alerts|risk-labels):.*)$/.test(c.id)).map((c: { id: string; status: string }) => [c.id, c.status]);
  assert.deepEqual(checks, [['merge-level', 'advice'], ['required-check:o/bare', 'warn'], ['alerts:o/bare:dependabot', 'advice'], ['alerts:o/bare:secret-scanning', 'warn'], ['risk-labels:o/held:cl:risk:routine', 'warn']]);
});

test('cli: doctor runs each Claude Code hook with planted input on a temporary state folder, and fails one that exits non-zero or lets the planted call through', () => {
  // The planted call is refused whatever the config sets.
  const { home, cli } = setup('{ "guard": { "rules": { "github-merge": { "enabled": false } } } }');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, 'node'));
  // git lets the monitor hook name this repository, so it records the session.
  symlinkSync((process.env['PATH'] ?? '').split(delimiter).map((f) => join(f, 'git')).find((f) => existsSync(f)) ?? '', join(bin, 'git'));
  writeFileSync(join(home, 'claude', 'settings.json'), JSON.stringify({ enabledPlugins: { 'cedarloom@cedarloom': true } }));
  const hooks = () => {
    const out = cli.env({ PATH: bin, CODEX_HOME: join(home, 'codex'), CLAUDE_PLUGIN_DATA: join(home, 'claude', 'plugins', 'data') })('doctor', '--json');
    return JSON.parse(out.stdout).checks.find((c: { id: string }) => c.id === 'hooks:claude-code');
  };
  assert.equal(hooks().status, 'pass');
  // The monitor hook records the session and the ask hook its window file, each only in the temporary folder.
  assert.ok(!existsSync(join(home, 'state', 'cedarloom', 'sessions.jsonl')));
  assert.ok(!existsSync(join(home, 'claude', 'plugins', 'data')));
  // A CEDARLOOM_STATE_DIR in the doctor's environment does not take the hooks out of the temporary folder.
  const named = join(home, 'named');
  const out = cli.env({ PATH: bin, CODEX_HOME: join(home, 'codex'), CEDARLOOM_STATE_DIR: named })('doctor', '--json');
  assert.equal(JSON.parse(out.stdout).checks.find((c: { id: string }) => c.id === 'hooks:claude-code').status, 'pass');
  assert.ok(!existsSync(join(named, 'sessions.jsonl')));

  // A copy of the plugin whose working rules hook exits 1 and whose guard lets every call through.
  const copy = join(home, 'copy');
  const real = join(PLUGINS, 'cedarloom');
  mkdirSync(join(copy, 'hooks'), { recursive: true });
  for (const entry of readdirSync(real)) if (entry !== 'hooks') symlinkSync(join(real, entry), join(copy, entry));
  for (const entry of readdirSync(join(real, 'hooks'))) if (entry !== 'claude-code.json') symlinkSync(join(real, 'hooks', entry), join(copy, 'hooks', entry));
  writeFileSync(join(copy, 'hooks', 'broken.mjs'), 'process.exit(1);\n');
  writeFileSync(join(copy, 'hooks', 'open.mjs'), '');
  const file = readFileSync(join(real, 'hooks', 'claude-code.json'), 'utf8').replace('hooks/working-rules.mts', 'hooks/broken.mjs').replace('hooks/guard/guard.mts', 'hooks/open.mjs');
  writeFileSync(join(copy, 'hooks', 'claude-code.json'), file);
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: copy, version: VERSION }] } }));
  const broken = hooks();
  assert.equal(broken.status, 'fail');
  assert.match(broken.text, /exited with status 1/);
  assert.match(broken.text, /let the planted `cedarloom config set features\.guard false` through/);
});

test('cli: doctor checks the Codex hooks only while the user config\'s agents list codex', () => {
  const codexHooks = (user: string) => {
    const { home, cli } = setup(user);
    const codex = join(home, 'codex');
    // An installed Codex plugin whose hooks Codex does not trust.
    cpSync(join(PLUGINS, 'cedarloom'), join(codex, 'plugins', 'cache', 'cedarloom', 'cedarloom', '9.9.0'), { recursive: true });
    writeFileSync(join(codex, 'config.toml'), '[plugins."cedarloom@cedarloom"]\nenabled = true\n');
    return JSON.parse(cli.env({ PATH: join(home, 'none') })('doctor', '--json').stdout).checks.find((c: { id: string }) => c.id === 'hooks:codex');
  };
  const off = codexHooks('{ "agents": ["claude"] }');
  assert.equal(off.status, 'skipped');
  assert.equal(off.text, "codex hooks not checked: codex is not in the user config's agents");
  assert.equal(codexHooks('{ "agents": ["claude", "codex"] }').status, 'fail');
});

test('cli: doctor runs the Copilot CLI hooks with Copilot\'s input, and fails them while Copilot has every hook off', () => {
  const { home, cli } = setup('{ "agents": ["claude", "copilot"], "pluginAgent": "copilot" }');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, 'node'));
  writeFileSync(join(bin, 'copilot'), `#!/bin/sh\necho '[{"name":"cedarloom","marketplace":"cedarloom","enabled":true}]'\n`, { mode: 0o755 });
  // As its bundle, the install has no hook file of another host.
  const [real, plugin] = [join(PLUGINS, 'cedarloom'), join(home, 'copilot', 'installed-plugins', 'cedarloom', 'cedarloom')];
  mkdirSync(join(plugin, 'hooks'), { recursive: true });
  for (const entry of readdirSync(real)) if (entry !== 'hooks') symlinkSync(join(real, entry), join(plugin, entry));
  for (const entry of readdirSync(join(real, 'hooks'))) if (entry !== 'claude-code.json') symlinkSync(join(real, 'hooks', entry), join(plugin, 'hooks', entry));
  const hooks = () => JSON.parse(cli.env({ PATH: bin, COPILOT_HOME: join(home, 'copilot') })('doctor', '--json').stdout).checks.find((c: { id: string }) => c.id === 'hooks:copilot');
  assert.deepEqual(hooks(), { id: 'hooks:copilot', status: 'pass', text: 'copilot hooks: each ran, the guard refused a planted change of its settings, the startup added the working rules' });
  writeFileSync(join(home, 'copilot', 'settings.json'), '{ "disableAllHooks": true }');
  assert.equal(hooks().status, 'fail');
});

test('cli: doctor reports requested extensions', () => {
  const { home, env } = setup('{}');
  const repoDir = realpathSync(testFolder('cli-ext-req-'));
  try {
    for (const args of [['init', '-q'], ['remote', 'add', 'origin', 'https://github.com/acme/proj.git']]) {
      assert.equal(spawnSync('git', ['-C', repoDir, ...args]).status, 0);
    }
    const ratedUrl = 'https://github.com/example-org/rated-ext.git';
    const metaUrl = 'https://github.com/evil/ext;id';
    const sha = 'a'.repeat(40), added = '2026-12-16T00:00:00Z';
    const unapproved = { source: 'https://github.com/example-org/unapproved-ext.git', commit: sha, approved: false, added, manifest: { id: 'unapproved-ext', version: '1.0.0', description: 'Unapproved.' } };
    const approved = { source: 'https://github.com/example-org/approved-ext.git', commit: sha, approved: true, approvedCommit: sha, approvedAt: added, added, manifest: { id: 'approved-ext', version: '1.0.0', description: 'Approved.' } };
    writeFileSync(join(repoDir, 'cedarloom.json'), JSON.stringify({
      extensions: [ratedUrl, metaUrl, unapproved.source, approved.source, 'ponytail'],
    }));

    // Pre-populate store with one unapproved and one approved extension, and a copy of cswap from before it shipped with CedarLoom.
    const extStore = join(home, 'state', 'cedarloom', 'extensions');
    mkdirSync(extStore, { recursive: true });
    writeFileSync(join(extStore, 'extensions.json'), JSON.stringify({
      'unapproved-ext': unapproved, 'approved-ext': approved, cswap: { ...approved, source: 'https://github.com/example-org/old-cswap' },
    }));

    // The Directory rates rated-ext, beside non-extension/traversal decoys that must be ignored.
    const answers = directory(home, {
      'index.json': JSON.stringify({ schemaVersion: 3, items: [
        { id: 'gh.example-org.unapproved-ext', kind: '../../traversal', name: 'unapproved-ext', owner: 'example-org', repo: 'unapproved-ext', score: 99, flagCount: 0 },
        { id: 'gh.example-org.rated-ext-skill', kind: 'skill', name: 'rated-ext', owner: 'example-org', repo: 'rated-ext', score: 12, flagCount: 3 },
        { id: 'gh.example-org.rated-ext', kind: 'extension', name: 'rated-ext', owner: 'example-org', repo: 'rated-ext', score: 91.5, flagCount: 0 },
      ] }),
      'records/extension/gh.example-org.rated-ext.json': JSON.stringify({ schemaVersion: 10, id: 'gh.example-org.rated-ext', flags: [], ratedCommit: 'b'.repeat(40) }),
    });

    const runInRepo = spawnSync(process.execPath, [CLI, 'doctor', '--json'], {
      cwd: repoDir,
      env: { ...env, PATH: join(home, 'none'), CODEX_HOME: join(home, 'codex'), ...answers },
      encoding: 'utf8',
    });
    const checks = Object.fromEntries(JSON.parse(runInRepo.stdout).checks.map((c: { id: unknown }) => [c.id, c]));
    assert.equal(checks['extension:rated-ext'].status, 'advice');
    assert.match(checks['extension:rated-ext'].text, /missing \(score 91\.5, no flags\); run cedarloom ext add https:\/\/github\.com\/example-org\/rated-ext\.git/);
    assert.deepEqual(checks['extension:rated-ext'].directory.rating, { id: 'gh.example-org.rated-ext', score: 91.5, flags: [], ratedCommit: 'b'.repeat(40) });
    // Shell metacharacters in a project-supplied URL are single-quoted and sanitized in the check id.
    assert.equal(checks['extension:ext-id'].status, 'advice');
    assert.ok(checks['extension:ext-id'].text.includes("run cedarloom ext add 'https://github.com/evil/ext;id'"), checks['extension:ext-id'].text);
    assert.equal(checks['extension:unapproved-ext'].status, 'advice');
    assert.match(checks['extension:unapproved-ext'].text, /not approved \(no rating\); run cedarloom ext approve unapproved-ext/);
    assert.equal(checks['extension:unapproved-ext'].directory.rating, null);
    assert.equal(checks['extension:approved-ext'], undefined);
    // The built-in ones: off where the repository asks for it, and in the place of the copy installed before.
    assert.match(checks['extension:ponytail'].text, /off, and this repository asks for it; turn it on with cedarloom config set features\.ponytail true$/);
    assert.match(checks['extension:cswap'].text, /takes the place of the copy installed from https:\/\/github\.com\/example-org\/old-cswap and keeps its settings; it is off, .*delete the old copy with cedarloom ext remove cswap$/);
    // Nothing was installed by doctor.
    assert.equal(existsSync(join(extStore, 'rated-ext')), false);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test('cli: doctor warns of a required check that is bound to no app, and names it', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { repos: { 'o/bound': {}, 'o/loose': {} } } }));
  const folder = copyPlugin(join(home, 'copy'));
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json');
  writeFileSync(list, readFileSync(list, 'utf8').replace(JSON.stringify(join(PLUGINS, 'cedarloom')), JSON.stringify(folder)));
  const met = { branch: 'main', guarded: true, missing: [], unread: [], uncertain: [], bypassed: [], unbound: [], optional: [], checked: true, refs: {}, changed: null };
  const answers = { 'o/bound': met, 'o/loose': { ...met, unbound: ['test', 'lint'] } };
  writeFileSync(join(home, 'copy', 'packages', 'watcher', 'src', 'host-rules.mts'), `for (const repo of process.argv.slice(2)) console.log(JSON.stringify({ repo, ...${JSON.stringify(answers)}[repo] }));\n`);
  const checks = Object.fromEntries(JSON.parse(cli.env({ PATH: join(home, 'none') })('doctor', '--json').stdout).checks.map((c: { id: unknown }) => [c.id, c]));
  assert.deepEqual([checks['ruleset:o/bound'].status, checks['ruleset:o/loose'].status], ['pass', 'warn']);
  assert.equal(checks['ruleset:o/loose'].text, 'o/loose: main has the host rules CedarLoom relies on. required, but bound to no app, so any app or commit status may report it: test, lint');
});

test('cli: doctor names what keeps an approval by the owner\'s App from holding, and nothing of it where the config does not ask for one', () => {
  const rules = { approvals: 1, staleApprovals: true, codeOwners: true }, met = { branch: 'main', guarded: true, missing: [], unread: [], uncertain: [], bypassed: [], unbound: [], optional: [], checked: true, refs: {}, changed: null };
  const answers = { 'o/asks': { ...met, rules }, 'o/open': { ...met, rules: { ...rules, approvals: 0 } }, 'o/keeps': { ...met, rules: { ...rules, staleApprovals: false } }, 'o/free': { why: 'gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)' } };
  const check = (approve: boolean) => {
    const { home, cli } = setup(JSON.stringify({ watch: { repos: Object.fromEntries(Object.keys(answers).map((repo) => [repo, {}])) }, workers: { tokens: { github: { app: { client: 'Iv23liEXAMPLE', key: { file: '/none/key.pem' }, ...(approve ? { approve } : {}) } } } } }));
    const folder = copyPlugin(join(home, 'copy')), list = join(home, 'claude', 'plugins', 'installed_plugins.json');
    writeFileSync(list, readFileSync(list, 'utf8').replace(JSON.stringify(join(PLUGINS, 'cedarloom')), JSON.stringify(folder)));
    writeFileSync(join(home, 'copy', 'packages', 'watcher', 'src', 'host-rules.mts'), `for (const repo of process.argv.slice(2)) console.log(JSON.stringify({ repo, ...${JSON.stringify(answers)}[repo] }));\n`);
    const checks = JSON.parse(cli.env({ PATH: join(home, 'none') })('doctor', '--json').stdout).checks as { id: string; status: string }[];
    return checks.filter((c) => /^(app|app-rights|sandbox:approval|approval:.*)$/.test(c.id)).map((c) => `${c.id} ${c.status}`).sort();
  };
  assert.deepEqual(check(true), ['app fail', 'approval:o/free warn', 'approval:o/keeps warn', 'approval:o/open warn', 'sandbox:approval warn']);
  assert.deepEqual(check(false), []);
});

test('cli: doctor notes that no project is watched, and fails nothing for the watcher then', () => {
  const { cli } = setup('{}');
  const watcher = JSON.parse(cli('doctor', '--json').stdout).checks.find((c: { id: string }) => c.id === 'watcher');
  assert.deepEqual([watcher.status, watcher.text], ['advice', 'no project is watched; to watch one: cedarloom watch add <owner/repo> <path>']);
});

test('cli: doctor advises against the Node.js of Homebrew, and says nothing of another', () => {
  const said = (node: string) => nodeAdvice(node).map(({ id, status }) => [id, status]);
  for (const node of ['/opt/homebrew/Cellar/node/26.14.0/bin/node', '/usr/local/Cellar/node@24/24.11.1/bin/node']) assert.deepEqual(said(node), [['node', 'advice']], node);
  assert.deepEqual(said('/usr/local/bin/node'), []);
});

test('cli: doctor names each right a Gitea or Forgejo token lacks, asks for them without a change at the host, and passes a token with all of them', async (t) => {
  const { home, cli } = setup(JSON.stringify({ providers: { repository: 'gitea', issues: 'gitea' }, repos: { 'o/forge': { providers: { repository: 'forgejo', issues: 'forgejo' } } }, watch: { repos: { 'o/app': {}, 'o/forge': {} } } }));
  // Gitea and Forgejo in a process of its own, as the calls block: each checks a token's rights before it looks for the repository.
  const asked = join(home, 'asked'), port = join(home, 'port');
  const server = spawn(process.execPath, ['-e', `const { appendFileSync, renameSync, writeFileSync } = require('node:fs');
const s = require('node:http').createServer((req, res) => {
  const { method, url, headers } = req, path = url.replace('/api/v1', '');
  if (method !== 'GET') appendFileSync(process.argv[1], method + ' ' + path + '\\n');
  const right = path === '/user' ? 'read:user' : path.startsWith('/orgs/') ? 'read:organization' : (method === 'GET' ? 'read:' : 'write:') + (path.endsWith('/issues') ? 'issue' : 'repository');
  const few = headers.authorization === 'token few', lacks = few && !['read:user', 'read:repository'].includes(right);
  const say = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (lacks) say(403, { message: path.includes('/issues') ? 'token does not have at least one of required scope(s): [' + right + ']' : 'token does not have at least one of required scope(s), required=[' + right + '], token scope=read:user' });
  else if (method === 'POST') say(404, { message: 'not found' });
  else say(200, path === '/user' ? { id: 1, login: 'me' } : []);
}).listen(0, '127.0.0.1', () => { writeFileSync(process.argv[2] + '.new', String(s.address().port)); renameSync(process.argv[2] + '.new', process.argv[2]); });`, asked, port], { stdio: 'ignore' });
  t.after(() => { server.kill(); });
  for (let i = 0; !existsSync(port) && i < 1500; i++) await sleep(20);
  const host = `http://127.0.0.1:${readFileSync(port, 'utf8')}`;
  const out = cli.env({ PATH: join(home, 'none'), GITEA_HOST: host, GITEA_TOKEN: 'few', FORGEJO_HOST: host, FORGEJO_TOKEN: 'all' })('doctor', '--json');
  const checks = (JSON.parse(out.stdout) as { checks: { id: string; status: string; text: string }[] }).checks.filter((c) => c.id.startsWith('rights'));
  assert.deepEqual(checks.map((c) => [c.id, c.status]), [['rights:GITEA_TOKEN', 'fail'], ['rights:FORGEJO_TOKEN', 'pass']]);
  for (const right of ['write:repository', 'write:issue', 'read:organization']) assert.ok(checks[0]!.text.includes(right), checks[0]!.text);
  assert.doesNotMatch(checks[0]!.text, /read:user/);
  // Only the reserved name, which no repository has, is ever written to.
  assert.deepEqual([...new Set(readFileSync(asked, 'utf8').split('\n').filter(Boolean))].sort(), ['POST /repos/-/-/branches', 'POST /repos/-/-/issues']);
});
