import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, existsSync, fchmodSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { CLI, codexPlugin, inRepository, parses, PLUGINS, released, setup } from './fixtures.mts';

test('config: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['config', 'show'], { name: 'config show', json: false, local: false }],
    [['config', 'show', '--json'], { name: 'config show', json: true, local: false }],
    [['config', 'show', '--json', '--local'], { name: 'config show', json: true, local: true }],
    [['config', 'set', 'maxWorkers', '2'], { name: 'config set', scope: 'user', key: ['maxWorkers'], value: 2 }],
    [['config', 'set', 'watch.cleanupTime', '04:30'], { name: 'config set', scope: 'user', key: ['watch', 'cleanupTime'], value: '04:30' }],
    [['config', 'set', 'session', 'null'], { name: 'config set', scope: 'user', key: ['session'], value: null }],
    [['config', 'set', '--scope', 'host', 'cpu.holdPct', '90'], { name: 'config set', scope: 'host', key: ['cpu', 'holdPct'], value: 90 }],
    [['config', 'set', '--scope', 'project', 'features.scores', 'true'], { name: 'config set', scope: 'project', key: ['features', 'scores'], value: true }],
    [['config', 'set', 'repos.CedarLoom/cedarloom.github.io.alerts', 'true'], { name: 'config set', scope: 'user', key: ['repos', 'CedarLoom/cedarloom.github.io', 'alerts'], value: true }],
    [['config', 'set', 'repos.o/site.github.io.dispatchWorkflows', '["snapshots.yml"]'], { name: 'config set', scope: 'user', key: ['repos', 'o/site.github.io', 'dispatchWorkflows'], value: ['snapshots.yml'] }],
    [['config', 'set', 'repos.o/site.rules.extra', '"/home/me/rules.md"'], { name: 'config set', scope: 'user', key: ['repos', 'o/site', 'rules', 'extra'], value: '/home/me/rules.md' }],
    [['config', 'set', 'watch.owners.CedarLoom.repos.CedarLoom/cedarloom.github.io.priority', 'high'], { name: 'config set', scope: 'user', key: ['watch', 'owners', 'CedarLoom', 'repos', 'CedarLoom/cedarloom.github.io', 'priority'], value: 'high' }],
    [['config', 'set', 'watch.repos.o/site.autonomy.actions.removals', 'ask'], { name: 'config set', scope: 'user', key: ['watch', 'repos', 'o/site', 'autonomy', 'actions', 'removals'], value: 'ask' }],
    [['config', 'set', 'watch.repos.o/site.priority.io.path', '/srv/site'], { name: 'config set', scope: 'user', key: ['watch', 'repos', 'o/site.priority.io', 'path'], value: '/srv/site' }],
    // An owner with a dot, as GitLab allows; one with a key of a section among its parts names no repository, as for the guard.
    [['config', 'set', 'repos.jane.doe/app.merge', 'true'], { name: 'config set', scope: 'user', key: ['repos', 'jane.doe/app', 'merge'], value: true }],
    [['config', 'set', 'watch.repos.jane.doe/app.maxWorkers', '2'], { name: 'config set', scope: 'user', key: ['watch', 'repos', 'jane.doe/app', 'maxWorkers'], value: 2 }],
    [['config', 'set', 'repos.flow.doe/app.merge', 'true'], { name: 'config set', scope: 'user', key: ['repos', 'flow', 'doe/app', 'merge'], value: true }],
    [['config', 'set', 'watch.repos.o/site.github.io.workMode', 'off'], { name: 'config set', scope: 'user', key: ['watch', 'repos', 'o/site.github.io', 'workMode'], value: 'off' }],
  ], [
    ['config', 'set', 'a..b', '1'], ['config', 'set', '__proto__.maxWorkers', '1'], ['config', 'set', 'merge'],
    ['config', 'set', '--scope', 'team', 'merge', 'true'], ['config', 'set', '--scope', 'local', 'merge'], ['config', 'set', '--scope']
  ]);
});

test('cli: config show --local starts no other agent\'s program', () => {
  const { home, cli } = setup(JSON.stringify({ agents: ['claude', 'antigravity'] }));
  const bin = join(home, 'bin'), started = join(home, 'started');
  mkdirSync(bin);
  writeFileSync(join(bin, 'agy'), `#!/bin/sh\ntouch '${started}'\nexit 1\n`, { mode: 0o755 });
  const run = cli.env({ PATH: `${bin}:/usr/bin:/bin` });
  const local = run('config', 'show', '--json', '--local');
  assert.equal(local.status, 0, local.stderr);
  assert.equal(existsSync(started), false);
  assert.equal(run('config', 'show', '--json').status, 0);
  assert.equal(existsSync(started), true);
});

test('cli: config set writes only what the loader accepts, and names the user config in a refusal', () => {
  const user = '{\n  "maxWorkers": 2\n}\n';
  const { file, cli } = setup(user);
  const refused = cli('config', 'set', 'maxWorkers', '0');
  assert.equal(refused.status, 1);
  assert.ok(refused.stderr.includes(file), refused.stderr);
  assert.equal(readFileSync(file, 'utf8'), user);

  const set = cli('config', 'set', 'watch.cleanupTime', '04:30');
  assert.equal(set.status, 0, set.stderr);
  assert.equal(cli('watch', 'add', 'acme').status, 0);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { maxWorkers: 2, watch: { cleanupTime: '04:30', owners: { acme: {} } } });
});

test('cli: config set names a file of the rules folder in the user and local scope, any other write keeps it, and a file elsewhere is refused with the folder', () => {
  const { file, env, cli } = setup('{}\n');
  const rules = join(dirname(file), 'rules'), org = join(rules, 'org.md'), site = join(rules, 'site.md');
  const { set } = inRepository(env);
  for (const done of [set('rules.extra', org), set('maxWorkers', '3'), cli('watch', 'add', 'acme'), set('--scope', 'local', 'rules.extra', site), set('--scope', 'local', 'merge', 'true')]) assert.equal(done.status, 0, done.stderr);
  const written = { rules: { extra: org }, maxWorkers: 3, watch: { owners: { acme: {} } }, repos: { 'Acme/Site': { rules: { extra: site }, merge: true } } };
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), written);
  const refused = set('rules.extra', join(dirname(file), 'org.md'));
  assert.equal(refused.status, 1);
  assert.ok(refused.stderr.includes(`${file}: rules.extra: must name a file in ${rules}\n`), refused.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), written);
});

test('cli: config changes made at the same moment all stay', async () => {
  const { file, env } = setup('{}\n');
  const set = (key: string, value: string) => once(spawn(process.execPath, [CLI, 'config', 'set', key, value], { env, stdio: 'ignore' }), 'close');
  const ends = await Promise.all([set('maxWorkers', '2'), set('watch.cleanupTime', '04:30'), set('autonomy.level', 'full')]);
  assert.deepEqual(ends.map(([code]) => code), [0, 0, 0]);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { maxWorkers: 2, watch: { cleanupTime: '04:30' }, autonomy: { level: 'full' } });
});

test('cli: config set keeps the file it replaces as cedarloom.json.bak with its mode, writes the new file with that mode, a new file private in a private folder and without backup, and a refused set writes none', () => {
  const { file, cli } = setup('{}\n');
  rmSync(dirname(file), { recursive: true });
  const first = cli('config', 'set', 'maxWorkers', '2');
  assert.equal(first.status, 0, first.stderr);
  assert.equal(statSync(dirname(file)).mode & 0o777, 0o700);
  assert.equal(existsSync(`${file}.bak`), false);
  // One descriptor reads the new file's mode and text, and sets the mode the next set keeps.
  const fd = openSync(file, 'r');
  let replaced;
  try {
    assert.equal(fstatSync(fd).mode & 0o777, 0o600);
    fchmodSync(fd, 0o604);
    replaced = readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
  const second = cli('config', 'set', 'maxWorkers', '3');
  assert.equal(second.status, 0, second.stderr);
  assert.ok(second.stdout.includes(`${realpathSync(file)}.bak`), second.stdout);
  assert.equal(readFileSync(`${file}.bak`, 'utf8'), replaced);
  assert.equal(statSync(`${file}.bak`).mode & 0o777, 0o604);
  assert.equal(statSync(file).mode & 0o777, 0o604);
  assert.equal(cli('config', 'set', 'maxWorkers', '0').status, 1);
  assert.equal(readFileSync(`${file}.bak`, 'utf8'), replaced);
  assert.deepEqual(readdirSync(dirname(file)).sort(), ['cedarloom.json', 'cedarloom.json.bak']);
});

test('cli: config set scope host writes host.json as the watcher takes it, keeps the file before as host.json.bak, and writes nothing the watcher refuses', () => {
  const { home, file, cli } = setup('{"maxWorkers": 3}\n');
  const folder = join(home, 'state', 'cedarloom', 'watcher'), host = join(folder, 'host.json');
  const refused = (rule: string, ...args: string[]) => {
    const out = cli('config', 'set', '--scope', 'host', ...args);
    assert.equal(out.status, 1);
    assert.ok(out.stderr.includes(`not written: the loader refuses the result:\n${host}: ${rule}\n`), out.stderr);
  };
  refused('host.json cpu.holdPct must be a whole number from 10 to 100', 'cpu.holdPct', '5');
  assert.equal(existsSync(host), false);
  const set = (...args: string[]) => { const out = cli('config', 'set', '--scope', 'host', ...args); assert.equal(out.status, 0, out.stderr); };
  set('cpu.holdPct', '90');
  assert.equal(existsSync(`${host}.bak`), false);
  set('maxWorkers', '4');
  const both = '{\n  "cpu": {\n    "holdPct": 90\n  },\n  "maxWorkers": 4\n}\n';
  assert.equal(readFileSync(host, 'utf8'), both);
  refused('host.json cpu.hardPct must be at least cpu.holdPct', 'cpu.hardPct', '80');
  refused('host.json names no setting caps', 'caps', '{}');
  assert.equal(readFileSync(host, 'utf8'), both);
  const shown = JSON.parse(cli('config', 'show', '--json').stdout);
  assert.deepEqual([shown.maxWorkers, shown.host.file, shown.host.error], [3, host, null]);
  assert.deepEqual(['maxWorkers', 'cpu.holdPct', 'cpu.hardPct'].map((key) => shown.host.settings[key]), [{ value: 4, layer: 'host' }, { value: 90, layer: 'host' }, { value: 98, layer: 'default' }]);
  set('cpu.holdPct', 'null');
  assert.deepEqual(JSON.parse(readFileSync(host, 'utf8')), { cpu: {}, maxWorkers: 4 });
  assert.equal(readFileSync(`${host}.bak`, 'utf8'), both);
  assert.equal(readFileSync(file, 'utf8'), '{"maxWorkers": 3}\n');
});

test('cli: config set null removes a repository key the loader no longer names, from the entry of a dotted name', () => {
  const { file, cli } = setup('{"repos":{"o/site.github.io":{"oldKey":["a.md"],"merge":true}}}\n');
  const removed = cli('config', 'set', 'repos.o/site.github.io.oldKey', 'null');
  assert.equal(removed.status, 0, removed.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { repos: { 'o/site.github.io': { merge: true } } });
});

test('cli: config set removes a refused key from a refused config, inside its repository too, and writes nothing that repairs nothing', () => {
  const ready = { flow: { triggers: { ready: { enabled: false } } } };
  const { env, file } = setup(JSON.stringify({ ...ready, repos: { 'Acme/Site': ready } }));
  const { set } = inRepository(env);
  const other = set('--scope', 'local', 'merge', 'true');
  assert.equal(other.status, 1);
  assert.match(other.stderr, /^not written: /);
  const local = set('--scope', 'local', 'flow.triggers.ready', 'null');
  assert.equal(local.status, 0, local.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).repos['Acme/Site'].flow.triggers, {});
  const user = set('flow.triggers.ready', 'null');
  assert.equal(user.status, 0, user.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).flow.triggers, {});
});

test('cli: config set scope project writes the repository\'s cedarloom.json, and scope local the user config\'s entry of its origin, case aside', () => {
  const { file, env } = setup('{\n  "repos": {\n    "acme/site": {\n      "merge": true\n    }\n  }\n}\n');
  const { project, set } = inRepository(env);
  const toProject = set('--scope', 'project', 'features.rules', 'true');
  assert.equal(toProject.status, 0, toProject.stderr);
  assert.deepEqual(JSON.parse(readFileSync(project, 'utf8')), { features: { rules: true } });
  const toLocal = set('--scope', 'local', 'features.scores', 'true');
  assert.equal(toLocal.status, 0, toLocal.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { repos: { 'acme/site': { merge: true, features: { scores: true } } } });
});

test('cli: config set owner scope writes the user config\'s section of the origin\'s owner, case aside, which each of its repositories takes', () => {
  const { file, env } = setup('{\n  "owners": {\n    "ACME": {\n      "merge": true\n    }\n  }\n}\n');
  const { set } = inRepository(env);
  const toOwner = set('--scope', 'owner', 'flow.triggers.implement.enabled', 'true');
  assert.equal(toOwner.status, 0, toOwner.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { owners: { ACME: { merge: true, flow: { triggers: { implement: { enabled: true } } } } } });
  const refused = set('--scope', 'owner', 'maxWorkers', '2');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /owners\["ACME"\]\.maxWorkers: unknown key/);
});

test('cli: config set --scope refuses a key the scope may not hold with the scope\'s rule, and writes nothing', () => {
  const { env } = setup('{}\n');
  const { project, set } = inRepository(env);
  for (const [key, value, rule] of [
    ['workerPermissionMode', 'auto', /workerPermissionMode: user-only, set it in the user config/],
    ['features.guard', 'false', /features\.guard: a project config may only turn a feature on; turn it off in the user or local config/],
  ] as [string, string, RegExp][]) {
    const refused = set('--scope', 'project', key, value);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, rule);
    assert.ok(refused.stderr.includes(project), refused.stderr);
    assert.equal(existsSync(project), false);
  }
  // A local value is checked under the project config: a project trigger time earlier than the local one is refused there.
  writeFileSync(project, JSON.stringify({ flow: { triggers: { maintain: { at: 'Tue 04:00' } } } }));
  const local = set('--scope', 'local', 'flow.triggers.maintain.at', 'Wed 04:00');
  assert.equal(local.status, 1);
  assert.match(local.stderr, /a project config may only name a later or rarer time/);
});

test('cli: config set --scope project follows no link the repository holds, and writes nothing outside it', () => {
  const { home, env } = setup('{}\n');
  const { folder, project, set } = inRepository(env);
  const outside = join(home, 'outside.json');
  writeFileSync(outside, '{}\n');
  symlinkSync(outside, project);
  assert.equal(set('--scope', 'project', 'features.scores', 'true').status, 1);
  assert.equal(readFileSync(outside, 'utf8'), '{}\n');
  rmSync(project);
  assert.deepEqual(readdirSync(folder).filter((f) => f.startsWith('cedarloom')), []);
});

test('cli: config set --scope project writes no user config whose folder, or the one it links to, is a repository', () => {
  const { home, file, env } = setup('{}\n');
  const dotfiles = join(home, 'dotfiles');
  const set = (cwd: string) => {
    mkdirSync(join(cwd, '.git'), { recursive: true });
    return spawnSync(process.execPath, [CLI, 'config', 'set', '--scope', 'project', 'merge', 'true'], { cwd, env, encoding: 'utf8' });
  };
  assert.match(set(dirname(file)).stderr, /the cedarloom\.json here is the user config/);
  assert.equal(readFileSync(file, 'utf8'), '{}\n');
  mkdirSync(dotfiles);
  rmSync(file);
  symlinkSync(join(dotfiles, 'cedarloom.json'), file);
  assert.match(set(dotfiles).stderr, /links to a file that does not exist/);
  assert.ok(!existsSync(file));
  writeFileSync(join(dotfiles, 'cedarloom.json'), '{}\n');
  assert.match(set(dotfiles).stderr, /the cedarloom\.json here is the user config/);
  assert.equal(readFileSync(file, 'utf8'), '{}\n');
});

test('cli: config compare finds a Codex install from a branch checkout with untrusted hooks, and names a missing agent in one row', () => {
  const { home, cli } = setup('{}');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const codex = join(home, 'codex');
  // Codex's cache holds this repository's plugin, whose hooks/codex.json has more hooks than the one trusted below.
  codexPlugin(codex, '9.9.0');
  writeFileSync(join(codex, 'config.toml'), [
    '[marketplaces.cedarloom]', 'source_type = "local"', 'source = "/src/cedarloom"', '',
    '[plugins."cedarloom@cedarloom"]', 'enabled = true', '',
    '[hooks.state."cedarloom@cedarloom:hooks/codex.json:session_start:0:0"]', 'trusted_hash = "sha256:a"', '',
  ].join('\n'));
  const out = cli.env({ ...released(home, 'v9.9.0'), PATH: bin, CODEX_HOME: codex })('config', 'compare');
  assert.equal(out.status, 0, out.stderr);
  const rows = JSON.parse(out.stdout).rows;
  const state = (agent: string, key: string) => rows.find((r: { agent: unknown; key: unknown }) => r.agent === agent && r.key === key)?.state;
  assert.equal(state('claude-code', 'version'), 'differs');
  assert.equal(state('codex', 'version'), 'match');
  assert.equal(state('codex', 'enabled'), 'match');
  assert.equal(state('codex', 'source'), 'differs');
  assert.equal(rows.find((r: { agent: string; key: string }) => r.agent === 'codex' && r.key === 'source')?.actual, '/src/cedarloom');
  assert.equal(state('codex', 'hooks'), 'differs');
  assert.equal(state('codex', 'models.build'), 'match');
  assert.deepEqual(rows.filter((r: { agent: string }) => r.agent === 'antigravity').map((r: { key: unknown; state: unknown }) => [r.key, r.state]), [['installed', 'missing']]);

  // Without Claude Code's install, the Codex one resolves the config.
  const codexOnly = JSON.parse(cli.env({ ...released(home, 'v9.9.0'), PATH: bin, CODEX_HOME: codex, CLAUDE_CONFIG_DIR: join(home, 'none') })('config', 'compare').stdout).rows;
  assert.deepEqual(codexOnly.filter((r: { agent: string }) => r.agent === 'claude-code').map((r: { key: unknown; state: unknown }) => [r.key, r.state]), [['installed', 'missing']]);
  assert.equal(codexOnly.find((r: { agent: string; key: string }) => r.agent === 'codex' && r.key === 'features.guard')?.state, 'match');
});

test('cli: config compare finds an OpenCode install by its plugins entry, turned off by a later entry', () => {
  const { home, cli } = setup('{}');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const config = join(home, 'config', 'opencode');
  mkdirSync(config);
  // A path relative to the config file, as OpenCode resolves it.
  writeFileSync(join(config, 'opencode.json'), JSON.stringify({ plugins: [relative(config, join(PLUGINS, 'cedarloom')), '-cedarloom'] }));
  const rows = (path: string) => JSON.parse(cli.env({ ...released(home, 'v9.9.0'), PATH: path, CLAUDE_CONFIG_DIR: join(home, 'none'), OPENCODE_CONFIG_DIR: config })('config', 'compare').stdout).rows.filter((r: { agent: string }) => r.agent === 'opencode');
  assert.deepEqual(rows(join(home, 'none')).map((r: { key: unknown; state: unknown }) => [r.key, r.state]), [['installed', 'missing']]);
  writeFileSync(join(bin, 'opencode'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const found = rows(bin);
  const state = (key: string) => found.find((r: { key: unknown }) => r.key === key)?.state;
  assert.equal(state('installed'), 'match');
  assert.equal(state('version'), 'differs');
  assert.equal(state('enabled'), 'differs');
  assert.equal(state('features.guard'), 'match');

  // A built folder holds its hook file as .mjs; one of another host's build has none for OpenCode.
  const built = join(home, 'built');
  mkdirSync(join(built, 'hooks'), { recursive: true });
  writeFileSync(join(built, 'package.json'), '{"name":"cedarloom","version":"9.9.0"}');
  writeFileSync(join(built, 'hooks', 'config.mjs'), `process.argv[1] = ${JSON.stringify(join(PLUGINS, 'cedarloom/hooks/config.mts'))};\nawait import(process.argv[1]);\n`);
  writeFileSync(join(config, 'opencode.json'), JSON.stringify({ plugins: [built] }));
  assert.deepEqual(rows(bin).map((r: { key: unknown; state: unknown }) => [r.key, r.state]), [['installed', 'missing']]);
  writeFileSync(join(built, 'hooks', 'opencode.mjs'), '');
  assert.deepEqual(rows(bin).slice(0, 3).map((r: { key: unknown; state: unknown }) => [r.key, r.state]), [['installed', 'match'], ['version', 'match'], ['enabled', 'match']]);
});

test('cli: config show and config compare name each level a per-level model map sets', () => {
  const { home, cli } = setup(JSON.stringify({ models: { build: { medium: [{ agent: 'claude', model: 'opus', effort: 'high' }] }, review: { medium: [{ command: 'my-review' }] } } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const shown = cli.env({ PATH: bin })('config', 'show');
  assert.equal(shown.status, 0, shown.stderr);
  const lines = shown.stdout.split('\n');
  assert.ok(lines.includes('build.medium: claude opus high (user)'), shown.stdout);
  assert.ok(lines.some((l) => l.startsWith('review.medium: ') && l.includes('my-review')), shown.stdout);
  assert.match(shown.stdout, /^set outside the defaults: .*\bmodels \(user\)/m);
  const compared = cli.env({ ...released(home, 'v9.9.0'), PATH: bin })('config', 'compare');
  assert.equal(compared.status, 0, compared.stderr);
  assert.deepEqual(JSON.parse(compared.stdout).rows.find((r: { agent: string; key: string }) => r.agent === 'claude-code' && r.key === 'models.build.medium'), {
    agent: 'claude-code', key: 'models.build.medium', suggested: 'sonnet medium', actual: 'opus high', state: 'differs',
    fix: 'cedarloom config set models.build null', set: { scope: 'user', key: 'models.build', value: null },
  });
});

test('cli: config compare formats Antigravity grade lists and reports drift when a grade row is changed', () => {
  const { home, cli } = setup(JSON.stringify({ grades: { antigravity: { frontier: [{ model: 'gemini-4-neon-high' }] } } }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const pluginJson = JSON.stringify([{ name: 'cedarloom', version: '9.9.0', enabled: true, path: join(PLUGINS, 'cedarloom') }]);
  writeFileSync(join(bin, 'agy'), `#!/bin/sh\nif [ "$1" = plugin ]; then printf '%s\\n' '${pluginJson}'; elif [ "$1" = models ]; then printf 'gemini-4-neon-high\\tGemini 4 Neon (High)\\nclaude-opus-5-5-high\\tClaude Opus 5.5 (High)\\ngemini-helium-high\\tGemini Helium (High)\\nclaude-sonnet-5-5-high\\tClaude Sonnet 5.5 (High)\\ngemini-helium-medium\\tGemini Helium (Medium)\\n'; else echo 1.0.0; fi\n`, { mode: 0o755 });
  const out = cli.env({ ...released(home, 'v9.9.0'), PATH: bin })('config', 'compare');
  assert.equal(out.status, 0, out.stderr);
  const row = (key: string) => JSON.parse(out.stdout).rows.find((r: { agent: string; key: unknown }) => r.agent === 'antigravity' && r.key === key);
  assert.deepEqual(row('models.build.medium'), { agent: 'antigravity', key: 'models.build.medium', suggested: 'gemini-helium-high, claude-sonnet-5-5-high', actual: 'gemini-helium-high, claude-sonnet-5-5-high', state: 'match' });
  assert.equal(row('models.build.critical').state, 'differs');
  assert.equal(row('models.build.critical').fix, 'cedarloom config set grades.antigravity.frontier null');
  assert.deepEqual(row('models.light'), { agent: 'antigravity', key: 'models.light', suggested: 'gemini-helium-high, claude-sonnet-5-5-high', actual: 'gemini-helium-high, claude-sonnet-5-5-high', state: 'match' });
  assert.equal(row('models.review').suggested, 'frontier gemini-4-neon-high, claude-opus-5-5-high');
  assert.equal(row('models.review').actual, 'frontier gemini-4-neon-high');
  assert.equal(row('models.review').state, 'differs');
  assert.equal(row('models.review').fix, 'cedarloom config set grades.antigravity.frontier null');
});

test('cli: config compare structured set covers CedarLoom rows and omits matching, verifier, and vendor rows', () => {
  const { home, cli } = setup(JSON.stringify({
    features: { guard: false },
    grades: { claude: { standard: { model: 'fable', effort: 'high' } } },
    models: { light: [{ agent: 'claude', model: 'haiku', effort: 'medium' }], review: [[{ agent: 'claude', model: 'sonnet', effort: 'high' }]] },
  }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const out = cli.env({ ...released(home, 'v9.9.0'), PATH: bin })('config', 'compare');
  assert.equal(out.status, 0, out.stderr);
  const rows = JSON.parse(out.stdout).rows;
  const row = (key: string) => rows.find((r: { agent: string; key: string }) => r.agent === 'claude-code' && r.key === key);
  assert.deepEqual(row('features.guard').set, { scope: 'user', key: 'features.guard', value: true });
  assert.equal(row('features.guard').fix, 'cedarloom config set features.guard true');
  // A user grade row is the fix of a default role, and a user reviewer list reads by its candidates.
  assert.deepEqual(row('models.build.medium'), { agent: 'claude-code', key: 'models.build.medium', suggested: 'sonnet medium', actual: 'fable medium', state: 'differs', fix: 'cedarloom config set grades.claude.standard null', set: { scope: 'user', key: 'grades.claude.standard', value: null } });
  assert.equal(row('models.review').actual, 'claude sonnet high');
  assert.deepEqual(row('models.light').set, { scope: 'user', key: 'models.light', value: null });
  assert.deepEqual(row('models.review').set, { scope: 'user', key: 'models.review', value: null });
  // Matching, verifier, and vendor rows omit `set`.
  assert.equal(row('features.rules').state, 'match');
  assert.equal(row('features.rules').set, undefined);
  assert.equal(row('verifier').set, undefined);
  for (const vendorKey of ['installed', 'version', 'source', 'enabled', 'hooks']) {
    assert.equal(row(vendorKey)?.set, undefined, `vendor row ${vendorKey} must omit set`);
  }
});

test('cli: config compare set applies cleanly across user, local, and project scopes', () => {
  const { home, env } = setup(JSON.stringify({
    features: { away: false },
    models: { build: [{ agent: 'claude', model: 'sonnet', effort: 'high' }] },
    repos: {
      'acme/site': {
        features: { guard: false },
        models: { light: [{ agent: 'claude', model: 'opus', effort: 'high' }] },
      },
    },
  }));
  const bin = join(home, 'bin');
  mkdirSync(bin);
  const repoDir = join(home, 'repo');
  mkdirSync(repoDir);
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: repoDir });
  spawnSync('git', ['remote', 'add', 'origin', 'https://github.com/acme/site.git'], { cwd: repoDir });
  writeFileSync(join(repoDir, 'cedarloom.json'), JSON.stringify({
    models: { review: [[{ agent: 'claude', model: 'opus', effort: 'max' }]] },
  }));

  const runInRepo = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], {
    cwd: repoDir,
    env: { ...env, ...released(home, 'v9.9.0'), PATH: `${bin}:/usr/bin:/bin` },
    encoding: 'utf8',
    maxBuffer: 2 ** 30,
  });

  const beforeRes = runInRepo('config', 'compare');
  assert.equal(beforeRes.status, 0, beforeRes.stderr);
  const before = JSON.parse(beforeRes.stdout).rows;
  type Compared = { agent: string; key: string; state: string; fix?: string; set?: { scope: string; key: string; value: unknown } };
  const get = (rows: Compared[], key: string) => rows.find((r) => r.agent === 'claude-code' && r.key === key);
  const targets = [
    { rowKey: 'features.away', expectedSet: { scope: 'user', key: 'features.away', value: true }, expectedFix: 'cedarloom config set features.away true' },
    { rowKey: 'models.build', expectedSet: { scope: 'user', key: 'models.build', value: null }, expectedFix: 'cedarloom config set models.build null' },
    { rowKey: 'features.guard', expectedSet: { scope: 'local', key: 'features.guard', value: true }, expectedFix: 'cedarloom config set --scope local features.guard true' },
    { rowKey: 'models.light', expectedSet: { scope: 'local', key: 'models.light', value: null }, expectedFix: 'cedarloom config set --scope local models.light null' },
    { rowKey: 'models.review', expectedSet: { scope: 'project', key: 'models.review', value: null }, expectedFix: 'cedarloom config set --scope project models.review null' },
  ];
  for (const { rowKey, expectedSet, expectedFix } of targets) {
    const r = get(before, rowKey);
    assert.ok(r?.set, rowKey);
    assert.equal(r.state, 'differs', rowKey);
    assert.deepEqual(r.set, expectedSet, rowKey);
    assert.equal(r.fix, expectedFix, rowKey);
    const applied = runInRepo('config', 'set', '--scope', r.set.scope, r.set.key, JSON.stringify(r.set.value));
    assert.equal(applied.status, 0, `${rowKey}: ${applied.stderr}`);
  }
  const afterRes = runInRepo('config', 'compare');
  assert.equal(afterRes.status, 0, afterRes.stderr);
  const after = JSON.parse(afterRes.stdout).rows;
  for (const { rowKey } of targets) {
    assert.equal(get(after, rowKey)?.state, 'match', `${rowKey} should match after applying set`);
    assert.equal(get(after, rowKey)?.set, undefined, `${rowKey} should omit set once matched`);
  }
});
