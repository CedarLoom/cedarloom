import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, existsSync, fchmodSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { resolveConfig } from '../../packages/config/src/config.mts';
import { priorityOf, whoseWork } from '../../packages/shared/src/order.mts';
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
    [['config', 'set', 'repos.CedarLoom/cedarloom.github.io.priority', 'high'], { name: 'config set', scope: 'user', key: ['repos', 'CedarLoom/cedarloom.github.io', 'priority'], value: 'high' }],
    [['config', 'set', 'repos.o/site.autonomy.actions.removals', 'ask'], { name: 'config set', scope: 'user', key: ['repos', 'o/site', 'autonomy', 'actions', 'removals'], value: 'ask' }],
    // An owner with a dot, as GitLab allows; one with a key of a section among its parts names no repository, as for the guard.
    [['config', 'set', 'repos.jane.doe/app.stacks', 'true'], { name: 'config set', scope: 'user', key: ['repos', 'jane.doe/app', 'stacks'], value: true }],
    [['config', 'set', 'repos.jane.doe/app.maxWorkers', '2'], { name: 'config set', scope: 'user', key: ['repos', 'jane.doe/app', 'maxWorkers'], value: 2 }],
    [['config', 'set', 'repos.flow.doe/app.stacks', 'true'], { name: 'config set', scope: 'user', key: ['repos', 'flow', 'doe/app', 'stacks'], value: true }],
    [['config', 'set', 'repos.o/site.github.io.workMode', 'off'], { name: 'config set', scope: 'user', key: ['repos', 'o/site.github.io', 'workMode'], value: 'off' }],
  ], [
    ['config', 'set', 'a..b', '1'], ['config', 'set', '__proto__.maxWorkers', '1'], ['config', 'set', 'stacks'],
    ['config', 'set', '--scope', 'team', 'stacks', 'true'], ['config', 'set', '--scope', 'local', 'stacks'], ['config', 'set', '--scope']
  ]);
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
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { maxWorkers: 2, owners: { acme: { workMode: 'maintain' } }, watch: { cleanupTime: '04:30' } });
});

test('cli: config set names a file of the rules folder in the user and local scope, any other write keeps it, and a file elsewhere is refused with the folder', () => {
  const { file, env, cli } = setup('{}\n');
  const rules = join(dirname(file), 'rules'), org = join(rules, 'org.md'), site = join(rules, 'site.md');
  const { set } = inRepository(env);
  for (const done of [set('rules.extra', org), set('maxWorkers', '3'), cli('watch', 'add', 'acme'), set('--scope', 'local', 'rules.extra', site), set('--scope', 'local', 'stacks', 'true')]) assert.equal(done.status, 0, done.stderr);
  const written = { rules: { extra: org }, maxWorkers: 3, owners: { acme: { workMode: 'maintain' } }, repos: { 'Acme/Site': { rules: { extra: site }, stacks: true } } };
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
  set('containers.idleMinutes', '4');
  const both = '{\n  "cpu": {\n    "holdPct": 90\n  },\n  "containers": {\n    "idleMinutes": 4\n  }\n}\n';
  assert.equal(readFileSync(host, 'utf8'), both);
  refused('host.json cpu.hardPct must be at least cpu.holdPct', 'cpu.hardPct', '80');
  refused('host.json names no setting caps', 'caps', '{}');
  assert.equal(readFileSync(host, 'utf8'), both);
  const shown = JSON.parse(cli('config', 'show', '--json').stdout);
  assert.deepEqual([shown.maxWorkers, shown.host.file, shown.host.error], [3, host, null]);
  assert.deepEqual(['containers.idleMinutes', 'cpu.holdPct', 'cpu.hardPct'].map((key) => shown.host.settings[key]), [{ value: 4, layer: 'host' }, { value: 90, layer: 'host' }, { value: 98, layer: 'default' }]);
  set('cpu.holdPct', 'null');
  assert.deepEqual(JSON.parse(readFileSync(host, 'utf8')), { cpu: {}, containers: { idleMinutes: 4 } });
  assert.equal(readFileSync(`${host}.bak`, 'utf8'), both);
  assert.equal(readFileSync(file, 'utf8'), '{"maxWorkers": 3}\n');
});

test('cli: config set removes a refused key from a refused config, inside its repository too, and writes nothing that repairs nothing', () => {
  const ready = { flow: { triggers: { ready: { enabled: false } } } };
  const { env, file } = setup(JSON.stringify({ ...ready, repos: { 'Acme/Site': ready } }));
  const { set } = inRepository(env);
  const other = set('--scope', 'local', 'stacks', 'true');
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
  const { file, env } = setup('{\n  "repos": {\n    "acme/site": {\n      "stacks": true\n    }\n  }\n}\n');
  const { project, set } = inRepository(env);
  const toProject = set('--scope', 'project', 'features.rules', 'true');
  assert.equal(toProject.status, 0, toProject.stderr);
  assert.deepEqual(JSON.parse(readFileSync(project, 'utf8')), { features: { rules: true } });
  const toLocal = set('--scope', 'local', 'features.scores', 'true');
  assert.equal(toLocal.status, 0, toLocal.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { repos: { 'acme/site': { stacks: true, features: { scores: true } } } });
});

test('cli: config set owner scope writes the user config\'s section of the origin\'s owner, case aside, which each of its repositories takes', () => {
  const { file, env } = setup('{\n  "owners": {\n    "ACME": {\n      "stacks": true\n    }\n  }\n}\n');
  const { set } = inRepository(env);
  const toOwner = set('--scope', 'owner', 'flow.triggers.implement.enabled', 'true');
  assert.equal(toOwner.status, 0, toOwner.stderr);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { owners: { ACME: { stacks: true, flow: { triggers: { implement: { enabled: true } } } } } });
  const refused = set('--scope', 'owner', 'path', '/srv/site');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /owners\["ACME"\]\.path: unknown key/);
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
    return spawnSync(process.execPath, [CLI, 'config', 'set', '--scope', 'project', 'stacks', 'true'], { cwd, env, encoding: 'utf8' });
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

  // A config.toml that is there and cannot be read: each row that needs it names it, and none takes it as empty.
  const configFile = join(codex, 'config.toml');
  rmSync(configFile);
  mkdirSync(configFile);
  const unread = JSON.parse(cli.env({ ...released(home, 'v9.9.0'), PATH: bin, CODEX_HOME: codex })('config', 'compare').stdout).rows.filter((r: { agent: string; key: string }) => r.agent === 'codex' && ['source', 'enabled', 'hooks'].includes(r.key));
  assert.deepEqual(unread.map((r: { key: string; actual: unknown; fix: string }) => [r.key, r.actual, r.fix.startsWith(`${configFile}: not read: EISDIR`)]), [['source', null, true], ['enabled', null, true], ['hooks', null, true]]);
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

// A config of the earlier form: two trees, the key merge and the switches onlyMine, enabled and paused, the earlier words of the work modes, with owners, projects and areas.
const EARLIER = {
  autonomy: { level: 'high' }, session: 'plain', merge: true,
  owners: { ACME: { stacks: false }, beta: { merge: false } },
  repos: { 'acme/site': { stacks: true }, 'o/x.github.io': { merge: false, daysKept: 5 } },
  watch: {
    logDays: 30,
    owners: {
      acme: { onlyMine: true, maxTokensPerWeek: 500, autonomy: { level: 'low' }, repos: { 'acme/site': { path: '/srv/site', priority: 'high' }, 'acme/fork': {}, 'acme/web': { session: 'terminal', areas: { ui: ['ui/**'] } } } },
      beta: { workMode: 'build', repos: { 'beta/a': { workMode: 'off' }, 'beta/b': { maxWorkers: 2, maxOpenPullRequests: 3 } } },
    },
    repos: { 'o/x.github.io': { path: '/srv/x' }, 'p/q': { priority: 'low', onlyMine: false, autonomy: { actions: { merge: { upTo: 'medium' } } } }, 'p/held': { path: '/srv/held' } },
    paused: ['p/held'],
  },
};
// What holds in each project, as the version before resolved it: work mode, level of autonomy, session, whose work, priority, stacks, workers,
// open pull requests, and the risks that merge by themselves.
const IN_FORCE = {
  'acme/site': ['maintain', 'low', 'plain', 'mine', 'high', false, 'auto', 20, 'low'],
  'acme/fork': ['maintain', 'low', 'plain', 'mine', 'normal', false, 'auto', 20, 'low'],
  'acme/web': ['maintain', 'low', 'terminal', 'mine', 'normal', false, 'auto', 20, 'low'],
  'acme/other': ['maintain', 'low', 'plain', 'mine', 'normal', false, 'auto', 20, 'low'],
  'beta/a': ['off', 'high', 'plain', 'all', 'normal', true, 'auto', 20, ''],
  'beta/b': ['active', 'high', 'plain', 'all', 'normal', true, 2, 3, ''],
  'o/x.github.io': ['maintain', 'high', 'plain', 'all', 'normal', true, 'auto', 20, ''],
  'p/q': ['maintain', 'high', 'plain', 'all', 'low', true, 'auto', 20, 'low medium'],
  'p/held': ['off', 'high', 'plain', 'all', 'normal', true, 'auto', 20, 'low medium high'],
};
test('cli: config migrate gives each project one place, with the settings in force as they were, and keeps a backup of each file', () => {
  const { home, file, env, cli } = setup(JSON.stringify(EARLIER)), host = join(home, 'state', 'cedarloom', 'watcher', 'host.json');
  mkdirSync(dirname(host), { recursive: true });
  writeFileSync(host, '{"maxWorkers":3,"memory":{"reservePct":15}}');
  assert.match(cli('config', 'show').stderr, /watch\.owners, watch\.repos, watch\.paused: no setting: .*: cedarloom config migrate$/m);
  // The preview names what the rewrite would change and the copies it would keep, and writes nothing.
  const before = [readFileSync(file, 'utf8'), readFileSync(host, 'utf8')];
  const preview = JSON.parse(cli('config', 'migrate', '--dry-run', '--json').stdout) as { changes: string[]; backups: string[]; refused: string[] };
  assert.ok(preview.changes.includes('host.json: maxWorkers: 3 → (removed)'), preview.changes.join('\n'));
  assert.ok(preview.changes.includes('cedarloom.json: maxWorkers: (not set) → 3'), preview.changes.join('\n'));
  assert.deepEqual([preview.backups.map((b) => b.slice(b.lastIndexOf('/') + 1)), preview.refused], [['cedarloom.json.bak', 'host.json.bak'], []]);
  assert.deepEqual([readFileSync(file, 'utf8'), readFileSync(host, 'utf8'), existsSync(`${file}.bak`), existsSync(`${host}.bak`)], [...before, false, false]);
  const done = cli('config', 'migrate');
  assert.equal(done.status, 0, done.stderr);
  const inForce = Object.fromEntries(Object.keys(IN_FORCE).map((repo) => {
    const { workMode, autonomy, session, stacks, limits, answers, owners, repos } = resolveConfig({ project: null, repo, env });
    const merges = ['low', 'medium', 'high', 'critical'].filter((risk) => answers.merge[risk as 'low'] !== 'ask').join(' ');
    return [repo, [workMode, autonomy.level, session, whoseWork({ owners, repos }, repo), priorityOf({ owners, repos }, repo), stacks, limits?.maxWorkers, limits?.maxOpenPullRequests, merges]];
  }));
  assert.deepEqual(inForce, IN_FORCE, readFileSync(file, 'utf8'));
  const { maxWorkers, owners, repos, watch } = resolveConfig({ project: null, env });
  assert.deepEqual([maxWorkers, owners['acme']?.maxTokensPerWeek, watch.logDays], [3, 500, 30]);
  assert.deepEqual([repos['acme/site']?.path, repos['acme/web']?.areas, repos['o/x.github.io']?.path], ['/srv/site', { ui: ['ui/**'] }, '/srv/x']);
  // A repository of its own entry stays one, also one that its owner's listing leaves out.
  assert.equal(repos['acme/fork']?.workMode, 'maintain');
  assert.deepEqual([JSON.parse(readFileSync(`${file}.bak`, 'utf8')), readFileSync(`${host}.bak`, 'utf8')], [EARLIER, '{"maxWorkers":3,"memory":{"reservePct":15}}']);
  assert.deepEqual(JSON.parse(readFileSync(host, 'utf8')), { memory: { reservePct: 15 } });
  // A row that answers per class is refused with the row to write, never read as its level's.
  const perClass = setup(JSON.stringify({ autonomy: { level: 'high' }, repos: { 'p/q': { merge: true, autonomy: { actions: { merge: { medium: 'ask', high: 'ask' } } } } }, watch: { repos: { 'p/q': {} } } }));
  const refused = perClass.cli('config', 'migrate');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /repos\["p\/q"\]\.autonomy\.actions\.merge: .*write "merge": \{"upTo":"low"\}/);
  // The words of the work modes alone make a config one of the earlier form, which the loader refuses with the command.
  const worded = setup(JSON.stringify({ owners: { acme: { workMode: 'watch' } }, repos: { 'acme/site': { workMode: 'fix' }, 'acme/api': { workMode: 'build' }, 'acme/old': { workMode: 'off' } } }));
  assert.match(worded.cli('config', 'show').stderr, /owners\["acme"\]\.workMode: must be one of off, maintain, active; .*: cedarloom config migrate$/m);
  assert.equal(worded.cli('config', 'migrate').status, 0);
  assert.deepEqual(JSON.parse(readFileSync(worded.file, 'utf8')), { owners: { acme: { workMode: 'off' } }, repos: { 'acme/site': { workMode: 'maintain' }, 'acme/api': { workMode: 'active' }, 'acme/old': { workMode: 'off' } } });
  // With nothing to rewrite the preview says so; where no rewrite helps it names the file, the key and what is wrong.
  const previewOf = (text: string) => JSON.parse(setup(text).cli('config', 'migrate', '--dry-run', '--json').stdout) as { changes: string[]; refused: string[] };
  assert.deepEqual(previewOf('{}'), { changes: [], backups: [], refused: [] });
  const broken = previewOf('{"maxWorkers":"many"}');
  assert.deepEqual(broken.changes, []);
  assert.match(broken.refused.join('\n'), /cedarloom\.json.*maxWorkers/);
  assert.match(previewOf('{"maxWorkers": 2,\n "x" }').refused.join('\n'), /cedarloom\.json: not valid JSON at position \d+ \(line 2 /);
  // A rewrite that the loader would refuse is none to offer.
  const unmended = previewOf('{"watch":{"repos":{"acme/site":{"workMode":"fix","sound":true}}}}');
  assert.deepEqual(unmended.changes, []);
  assert.match(unmended.refused.join('\n'), /cedarloom\.json: repos\["acme\/site"\]\.sound: unknown key/);
  // A secret put there by mistake is not shown, under a repository whose name reads like one's key.
  const hidden = previewOf('{"watch":{"repos":{"acme/key-ring":{"workMode":"fix","//token":"s3cr3t"}}}}').changes.join('\n');
  assert.match(hidden, /repos\.acme\/key-ring\.workMode: \(not set\) → "maintain"/);
  assert.match(hidden, /repos\.acme\/key-ring\.\/\/token: \(not set\) → \(hidden\)/);
  assert.doesNotMatch(hidden, /s3cr3t/);
  // A second run finds nothing of the earlier form, and changes nothing.
  const written = readFileSync(file, 'utf8');
  assert.equal(cli('config', 'migrate').status, 1);
  assert.equal(readFileSync(file, 'utf8'), written);
});
