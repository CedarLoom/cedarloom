import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { copyPlugin } from '../../packages/shared/test/bundled.mts';
import { installSessionProvider, linkGit } from '../../packages/shared/test/ext-provider.mts';
import { CLI, parses, PLUGINS, setup, VERSION } from './fixtures.mts';
import { testFolder } from '../../packages/shared/test/temp.mts';

// The NODE_OPTIONS under which the Directory answers each path of files with its text, and any other request with a 404.
function directory(home: string, files: Record<string, string>) {
  const stub = join(home, 'directory-stub.mjs');
  writeFileSync(stub, `const files = ${JSON.stringify(files)};
globalThis.fetch = async (url) => {
  const text = files[String(url).replace('https://cedarloom.github.io/directory/data/v1/', '')];
  return new Response(text ?? '', { status: text === undefined ? 404 : 200 });
};\n`);
  return { NODE_OPTIONS: `--import=${stub}` };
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
  writeFileSync(join(src, 'memory-use.mts'), "import { readFileSync } from 'node:fs';\nexport const memory = () => JSON.parse(readFileSync(new URL('./use.json', import.meta.url), 'utf8'));\n");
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
  const reason = 'Requires "cedarloom-skills@cedarloom-skills" ~0.5.0, installed 0.9.0';
  const list = [{ id: 'cedarloom-skills@cedarloom-skills', errors: [] }, { id: 'cedarloom@cedarloom', errors: [reason] }];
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

test('cli: doctor and status say where no administrator locked the guard', () => {
  const { home, cli } = setup('{}');
  const run = cli.env({ PATH: `${join(home, 'none')}:/usr/bin:/bin` });
  const { status, text } = JSON.parse(run('doctor', '--json').stdout).checks.find((x: { id: string }) => x.id === 'guard-lock');
  assert.equal(status, 'advice');
  assert.ok(run('status').stdout.split('\n').includes(text));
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

test('cli: doctor advises once on the model candidates the config loader skips, and on none without one', () => {
  const checks = (config: string) => {
    const { home, cli } = setup(config);
    return JSON.parse(cli.env({ PATH: join(home, 'none') })('doctor', '--json').stdout).checks.filter((x: { id: string }) => x.id === 'skipped-candidates');
  };
  assert.deepEqual(checks('{}'), []);
  const open = { agent: 'opencode', model: 'colab/Qwen/Qwen3.8-27B-FP8' };
  const [found, ...more] = checks(JSON.stringify({ models: { judge: [open], light: [open] } }));
  assert.deepEqual([found?.status, more], ['advice', []]);
  assert.match(found?.text ?? '', /models\.judge\[0\], models\.light\[0\]: skipped/);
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

test('cli: doctor names the host rules each watched repository lacks, notes a private one GitHub Free does not show, names the keys of one GitHub does not find, and fails any other failed read', () => {
  const { home, cli } = setup(JSON.stringify({ watch: { owners: { o: { repos: { 'o/off': { enabled: false } } } } }, repos: { 'o/free': {}, 'o/gone': {}, 'o/kept': {}, 'o/part': {}, 'o/hidden': {}, 'o/bare': {}, 'o/down': {}, 'o/off': {}, 'u/none': {} } }));
  const folder = copyPlugin(join(home, 'copy'));
  const list = join(home, 'claude', 'plugins', 'installed_plugins.json');
  writeFileSync(list, readFileSync(list, 'utf8').replace(JSON.stringify(join(PLUGINS, 'cedarloom')), JSON.stringify(folder)));
  const met = { branch: 'main', guarded: true, missing: [], unread: [], uncertain: [], bypassed: [], changed: null };
  const answers = {
    'o/kept': { ...met, changed: ['signedCommits'] },
    'o/part': { ...met, missing: ['main: Block force pushes'], unread: ['classic branch protection'] },
    'o/hidden': { ...met, uncertain: ['main: Block force pushes'], unread: ['classic\u202e protection'] },
    'o/bare': { ...met, guarded: false, missing: ['main: Restrict deletions'] },
  };
  // GitHub Free shows no rulesets of a private repository: REST answers 403 with an upgrade message.
  const errors = { 'o/free': 'gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)', 'o/gone': 'gh: Not Found (HTTP 404)', 'o/down': 'gh: Bad Gateway (HTTP 502)' };
  writeFileSync(join(home, 'copy', 'packages', 'watcher', 'src', 'host-rules.mts'), `const answer = ${JSON.stringify(answers)}[process.argv[2]];\nif (answer) console.log(JSON.stringify(answer)); else { console.error(${JSON.stringify(errors)}[process.argv[2]]); process.exitCode = 1; }\n`);
  const checks = Object.fromEntries(JSON.parse(cli.env({ PATH: join(home, 'none') })('doctor', '--json').stdout).checks.map((c: { id: unknown }) => [c.id, c]));
  assert.deepEqual(['free', 'gone', 'kept', 'part', 'hidden', 'bare', 'down'].map((r) => checks[`ruleset:o/${r}`].status), ['advice', 'fail', 'pass', 'warn', 'warn', 'fail', 'fail']);
  assert.ok(checks['ruleset:o/gone'].text.includes(' repos.o/gone '), checks['ruleset:o/gone'].text);
  assert.ok(checks['ruleset:o/gone'].text.includes('cedarloom config set watch.owners.o.repos.o/gone.enabled false'), checks['ruleset:o/gone'].text);
  // Neither a repository switched off nor one the watcher does not poll gets a check.
  assert.deepEqual([checks['ruleset:o/off'], checks['ruleset:u/none']], [undefined, undefined]);
  for (const [repo, named] of [['kept', 'signedCommits'], ['part', 'main: Block force pushes'], ['part', 'classic branch protection'], ['hidden', 'may be in what is not readable: main: Block force pushes'], ['hidden', 'classic? protection'], ['bare', 'main: Restrict deletions'], ['down', 'HTTP 502']]) assert.ok(checks[`ruleset:o/${repo}`].text.includes(named), checks[`ruleset:o/${repo}`].text);
});

test('cli: doctor keeps the usage scan of the day with its date and plugin version, and a second doctor that day reports the usage checks with a scan that now fails', () => {
  const { home, file, cli } = setup('{}');
  const skill = join(home, 'claude', 'skills', 'dusty', 'SKILL.md');
  mkdirSync(dirname(skill), { recursive: true });
  writeFileSync(skill, '---\nname: dusty\n---\n');
  // The child processes' clock runs from noon UTC of today, or of the day after, so no run crosses midnight.
  const noon = Date.parse(`${new Date().toISOString().slice(0, 10)}T12:00:00Z`);
  const clock = join(home, 'clock.mjs');
  writeFileSync(clock, 'const D = Date, shift = Number(process.env.TEST_NOW) - D.now();\nglobalThis.Date = class extends D { constructor(...a) { super(...(a.length ? a : [D.now() + shift])); } static now() { return D.now() + shift; } };\n');
  const longAgo = new Date(noon - 40 * 86_400_000);
  utimesSync(skill, longAgo, longAgo);
  const unused = (now: number) => JSON.parse(cli.env({ PATH: join(home, 'none'), NODE_OPTIONS: `--import=${clock}`, TEST_NOW: String(now) })('doctor', '--json').stdout).checks.filter((c: { id: string }) => c.id.startsWith('skills:unused')).map((c: { id: unknown; status: unknown }) => [c.id, c.status]);
  assert.deepEqual(unused(noon), [['skills:unused:skill:dusty', 'advice']]);
  const kept = join(home, 'state', 'cedarloom', 'watcher', 'usage-scan.json');
  assert.deepEqual([JSON.parse(readFileSync(kept, 'utf8')).day, JSON.parse(readFileSync(kept, 'utf8')).version], [new Date(noon).toISOString().slice(0, 10), VERSION]);
  // The scan refuses to run from now on; the day's scan still counts.
  writeFileSync(file, '{ "monitor": { "scripts": false } }');
  assert.deepEqual(unused(noon), [['skills:unused:skill:dusty', 'advice']]);
  // The next day's doctor does not reuse it.
  assert.deepEqual(unused(noon + 86_400_000), [['skills:unused', 'skipped']]);
});

test('cli: doctor runs each Claude Code hook with planted input on a temporary state folder, and fails one that exits non-zero or lets the planted merge through', () => {
  const { home, cli } = setup('{}');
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
  assert.match(broken.text, /let the planted `gh pr merge 1 --squash` through/);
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
  assert.deepEqual(hooks(), { id: 'hooks:copilot', status: 'pass', text: 'copilot hooks: each ran, the guard refused a planted merge, the startup added the working rules' });
  writeFileSync(join(home, 'copilot', 'settings.json'), '{ "disableAllHooks": true }');
  assert.equal(hooks().status, 'fail');
});

test('cli: doctor advises on a plugin its marketplace no longer lists and a skill unused for 30 days', () => {
  const { home, cli } = setup('{}');
  const claude = join(home, 'claude');
  const market = join(home, 'market');
  mkdirSync(join(market, '.claude-plugin'), { recursive: true });
  writeFileSync(join(market, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'hub', plugins: [{ name: 'helper' }] }));
  writeFileSync(join(claude, 'plugins', 'known_marketplaces.json'), JSON.stringify({ hub: { installLocation: market } }));
  const list = JSON.parse(readFileSync(join(claude, 'plugins', 'installed_plugins.json'), 'utf8'));
  list.plugins['old-helper@hub'] = [{ scope: 'user', installPath: join(home, 'none'), version: '0.3.0' }];
  // An enabled plugin whose manifest lists an agent outside its agents folder.
  const helper = join(home, 'helper');
  mkdirSync(join(helper, '.claude-plugin'), { recursive: true });
  mkdirSync(join(helper, 'claude-code', 'agents'), { recursive: true });
  writeFileSync(join(helper, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'helper', agents: ['./claude-code/agents/scout.md'] }));
  writeFileSync(join(helper, 'claude-code', 'agents', 'scout.md'), '---\nname: scout\n---\n');
  const longAgo = new Date(Date.now() - 40 * 86_400_000);
  utimesSync(join(helper, 'claude-code', 'agents', 'scout.md'), longAgo, longAgo);
  list.plugins['helper@hub'] = [{ scope: 'user', installPath: helper, version: '1.0.0' }];
  writeFileSync(join(claude, 'settings.json'), JSON.stringify({ enabledPlugins: { 'helper@hub': true } }));
  writeFileSync(join(claude, 'plugins', 'installed_plugins.json'), JSON.stringify(list));
  const skill = (name: string, days: number) => {
    mkdirSync(join(claude, 'skills', name), { recursive: true });
    writeFileSync(join(claude, 'skills', name, 'SKILL.md'), `---\nname: ${name}\n---\n`);
    const at = new Date(Date.now() - days * 86_400_000);
    utimesSync(join(claude, 'skills', name, 'SKILL.md'), at, at);
  };
  skill('dusty', 40);
  skill('daily', 40);
  skill('fresh', 2);
  mkdirSync(join(claude, 'projects', 'p'), { recursive: true });
  const use = { type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_use', id: 't1', name: 'Skill', input: { skill: 'daily' } }] } };
  writeFileSync(join(claude, 'projects', 'p', 's.jsonl'), `${JSON.stringify(use)}\n`);

  const out = cli.env({ PATH: join(home, 'none'), HOME: home, CODEX_HOME: join(home, 'codex') })('doctor', '--json');
  const advice = JSON.parse(out.stdout).checks.filter((c: { status: string }) => c.status === 'advice').map((c: { text: unknown }) => c.text);
  assert.ok(advice.some((t: string) => t.startsWith('stale plugin record: old-helper@hub ')), advice.join('\n'));
  assert.ok(advice.some((t: string) => t.startsWith('unused for 30 days: dusty ')), advice.join('\n'));
  assert.ok(advice.some((t: string) => t.startsWith('unused for 30 days: helper:scout ')), advice.join('\n'));
  assert.ok(!advice.some((t: string) => /unused for 30 days: (daily|fresh) /.test(t)), advice.join('\n'));
});

test('cli: doctor shows the Directory\'s score and flags of each installed skill and plugin, a commit it did not rate, and an unrated one', () => {
  const { home, cli } = setup('{}');
  // The skills CLI's lock and a plugin from a GitHub marketplace, as installed.
  mkdirSync(join(home, '.agents'), { recursive: true });
  writeFileSync(join(home, '.agents', '.skill-lock.json'), JSON.stringify({ version: 3, skills: {
    'pdf-forms': { source: 'example-org/skills', sourceType: 'github', skillPath: 'pdf-forms/SKILL.md', skillFolderHash: 'f'.repeat(40) },
    'own-notes': { source: 'someone/notes', sourceType: 'github', skillPath: 'SKILL.md', skillFolderHash: 'e'.repeat(40) },
  } }));
  const claude = join(home, 'claude'), market = join(home, 'market');
  mkdirSync(join(market, '.claude-plugin'), { recursive: true });
  writeFileSync(join(market, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'hub', plugins: [{ name: 'code-review', source: './code-review' }] }));
  writeFileSync(join(claude, 'plugins', 'known_marketplaces.json'), JSON.stringify({ hub: { source: { source: 'github', repo: 'example-org/plugins' }, installLocation: market } }));
  const list = JSON.parse(readFileSync(join(claude, 'plugins', 'installed_plugins.json'), 'utf8'));
  list.plugins['code-review@hub'] = [{ scope: 'user', installPath: join(home, 'none'), version: '1.0.0', gitCommitSha: '1'.repeat(40) }];
  writeFileSync(join(claude, 'plugins', 'installed_plugins.json'), JSON.stringify(list));
  // The Directory's response, as recorded.
  const answers = directory(home, {
    'index.json': JSON.stringify({ schemaVersion: 3, items: [
      { id: 'gh.example-org.skills.pdf-forms', kind: 'skill', name: 'pdf-forms', owner: 'example-org', repo: 'skills', score: 84.08, flagCount: 1 },
      { id: 'gh.example-org.plugins.code-review', kind: 'plugin', name: 'code-review', owner: 'example-org', repo: 'plugins', score: 76.12, flagCount: 0 },
    ] }),
    'records/skill/gh.example-org.skills.pdf-forms.json': JSON.stringify({ schemaVersion: 10, id: 'gh.example-org.skills.pdf-forms', flags: ['pipe-to-shell'], ratedCommit: '0'.repeat(40) }),
    'records/plugin/gh.example-org.plugins.code-review.json': JSON.stringify({ schemaVersion: 7, id: 'gh.example-org.plugins.code-review', flags: [], maintenance: { headSha: '2'.repeat(40) } }),
  });

  const env = { PATH: join(home, 'none'), CODEX_HOME: join(home, 'codex'), ...answers };
  const text = cli.env(env)('doctor');
  assert.ok(text.stdout.includes('note Directory: pdf-forms (skill, example-org/skills/pdf-forms): score 84.08, flags pipe-to-shell\n'), text.stdout);
  const checks = Object.fromEntries(JSON.parse(cli.env(env)('doctor', '--json').stdout).checks.map((c: { id: unknown }) => [c.id, c]));
  assert.deepEqual(checks['directory:skill:pdf-forms'].directory, { source: 'example-org/skills/pdf-forms', installedCommit: null, rating: { id: 'gh.example-org.skills.pdf-forms', score: 84.08, flags: ['pipe-to-shell'], ratedCommit: '0'.repeat(40) } });
  assert.equal(checks['directory:skill:pdf-forms'].status, 'advice');
  assert.equal(checks['directory:plugin:claude-code:code-review@hub'].text, 'Directory: code-review@hub (plugin in Claude Code, example-org/plugins/code-review): score 76.12, no flags, installed commit 111111111111 is not the rated 222222222222');
  assert.equal(checks['directory:skill:own-notes'].text, 'Directory: own-notes (skill, someone/notes): unrated');
});

test('cli: doctor refuses a Directory record over the size cap and leaves its item unrated', () => {
  const { home, cli } = setup('{}');
  mkdirSync(join(home, '.agents'), { recursive: true });
  writeFileSync(join(home, '.agents', '.skill-lock.json'), JSON.stringify({ version: 3, skills: {
    'pdf-forms': { source: 'example-org/skills', sourceType: 'github', skillPath: 'pdf-forms/SKILL.md', skillFolderHash: 'f'.repeat(40) },
  } }));
  // The record is valid JSON, padded past 1 MiB: read whole, it would rate.
  const answers = directory(home, {
    'index.json': JSON.stringify({ items: [{ id: 'gh.example-org.skills.pdf-forms', kind: 'skill', score: 84.08 }] }),
    'records/skill/gh.example-org.skills.pdf-forms.json': `${' '.repeat(2 ** 20)}{"flags":[]}`,
  });

  const out = cli.env({ PATH: join(home, 'none'), CODEX_HOME: join(home, 'codex'), ...answers })('doctor', '--json');
  const check = JSON.parse(out.stdout).checks.find((c: { id: string }) => c.id === 'directory:skill:pdf-forms');
  assert.equal(check.directory.rating, null, check.text);
  assert.equal(check.status, 'skipped');
});

test('cli: doctor refuses a malformed Directory record and leaves its item unrated', () => {
  const { home, cli } = setup('{}');
  mkdirSync(join(home, '.agents'), { recursive: true });
  writeFileSync(join(home, '.agents', '.skill-lock.json'), JSON.stringify({ version: 3, skills: {
    'pdf-forms': { source: 'example-org/skills', sourceType: 'github', skillPath: 'pdf-forms/SKILL.md', skillFolderHash: 'f'.repeat(40) },
  } }));
  const answers = directory(home, {
    'index.json': JSON.stringify({ items: [{ id: 'gh.example-org.skills.pdf-forms', kind: 'skill', score: 84.08 }] }),
    'records/skill/gh.example-org.skills.pdf-forms.json': JSON.stringify({ flags: ['pipe-to-shell', '<b>not a flag</b>'], ratedCommit: '0'.repeat(40) }),
  });

  const out = cli.env({ PATH: join(home, 'none'), CODEX_HOME: join(home, 'codex'), ...answers })('doctor', '--json');
  const check = JSON.parse(out.stdout).checks.find((c: { id: string }) => c.id === 'directory:skill:pdf-forms');
  assert.equal(check.status, 'skipped', check.text);
  assert.equal(check.directory.rating, null);
});

test('cli: doctor leaves no temporary file when it cannot keep the usage scan', () => {
  const { home, cli } = setup('{}');
  // A directory at the target makes the rename fail after the temporary file is written.
  const watcherState = join(home, 'state', 'cedarloom', 'watcher');
  mkdirSync(join(watcherState, 'usage-scan.json'), { recursive: true });

  const out = cli.env({ PATH: join(home, 'none'), CODEX_HOME: join(home, 'codex') })('doctor', '--json');
  assert.ok(JSON.parse(out.stdout).checks.length, out.stderr);
  assert.deepEqual(readdirSync(watcherState).filter((f) => f.startsWith('usage-scan.json.')), []);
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
    writeFileSync(join(repoDir, 'cedarloom.json'), JSON.stringify({
      extensions: [ratedUrl, metaUrl, 'unrated-ext', 'unapproved-ext', 'approved-ext'],
    }));

    // Pre-populate store with one unapproved and one approved extension.
    const extStore = join(home, 'state', 'cedarloom', 'extensions');
    mkdirSync(extStore, { recursive: true });
    const sha = 'a'.repeat(40);
    writeFileSync(join(extStore, 'extensions.json'), JSON.stringify({
      'unapproved-ext': { source: 'https://github.com/example-org/unapproved-ext.git', commit: sha, approved: false, added: '2026-12-16T00:00:00Z', manifest: { id: 'unapproved-ext', version: '1.0.0', description: 'Unapproved.' } },
      'approved-ext': { source: 'https://github.com/example-org/approved-ext.git', commit: sha, approved: true, approvedCommit: sha, approvedAt: '2026-12-16T00:00:00Z', added: '2026-12-16T00:00:00Z', manifest: { id: 'approved-ext', version: '1.0.0', description: 'Approved.' } },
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
    assert.equal(checks['extension:unrated-ext'].status, 'advice');
    assert.match(checks['extension:unrated-ext'].text, /missing \(no rating\); run cedarloom ext add unrated-ext/);
    assert.equal(checks['extension:unrated-ext'].directory.rating, null);
    assert.equal(checks['extension:unapproved-ext'].status, 'advice');
    assert.match(checks['extension:unapproved-ext'].text, /not approved \(no rating\); run cedarloom ext approve unapproved-ext/);
    assert.equal(checks['extension:unapproved-ext'].directory.rating, null);
    assert.equal(checks['extension:approved-ext'], undefined);
    // Nothing was installed by doctor.
    assert.equal(existsSync(join(extStore, 'rated-ext')), false);
    assert.equal(existsSync(join(extStore, 'unrated-ext')), false);
  } finally {
    rmSync(repoDir, { recursive: true, force: true });
  }
});

test('cli: doctor advises on a project auto memory past 200 lines or 25 KB, named by the repository of its sessions', () => {
  const { home, cli } = setup('{}');
  const projects = join(home, 'claude', 'projects');
  const memory = (folder: string, text: string) => {
    mkdirSync(join(projects, folder, 'memory'), { recursive: true });
    writeFileSync(join(projects, folder, 'memory', 'MEMORY.md'), text);
  };
  memory('-src-app', 'rule\n'.repeat(250));
  memory('big', `${'x'.repeat(299)}\n`.repeat(100));
  memory('small', 'ok\n'.repeat(200));
  const use = { type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: {} }] } };
  writeFileSync(join(projects, '-src-app', 's1.jsonl'), `${JSON.stringify(use)}\n`);
  mkdirSync(join(home, 'state', 'cedarloom'), { recursive: true });
  writeFileSync(join(home, 'state', 'cedarloom', 'sessions.jsonl'), `${JSON.stringify({ session: 's1', repo: 'acme/app' })}\n`);

  const out = cli.env({ PATH: join(home, 'none'), HOME: home, CODEX_HOME: join(home, 'codex') })('doctor', '--json');
  const memoryChecks = JSON.parse(out.stdout).checks.filter((c: { id: string }) => c.id.startsWith('memory:'));
  // Each as its id, status, label and the lines and bytes that do not load.
  const facts = memoryChecks.map((c: { id: string; status: string; text: string }) => [c.id, c.status, ...(/: ([^:]+) \(.*?(\d+) of (\d+) lines \((\d+) of (\d+) bytes\)/.exec(c.text)?.slice(1) ?? [c.text])]);
  assert.deepEqual(facts.sort(), [
    ['memory:-src-app', 'advice', 'acme/app', '50', '250', '250', '1250'],
    ['memory:big', 'advice', 'big', '17', '100', '5000', '30000'],
  ]);
});
