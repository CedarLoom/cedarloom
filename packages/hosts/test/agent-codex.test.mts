import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { codex as codexProvider, codexHooks } from '../src/agent/codex.mts';
import { initRepo } from '../../shared/test/git-repo.mts';

const provider = (file: string) => fileURLToPath(new URL(file === 'orca.mts' ? '../../session-orca/src/orca.mts' : `../../providers/src/session/${file}`, import.meta.url));

// A plugin with two events and two SessionStart groups, byte for byte. codex-cli 0.174.0 (app-server hooks/list) gave its content
// hash and declaration hashes, and listed all four hooks trusted with TRUST.
const HOOKS = '{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"true"},{"type":"command","command":"true"}]},{"hooks":[{"type":"command","command":"true"}]}],"PreToolUse":[{"matcher":"^Bash$","hooks":[{"type":"command","command":"true"}]}]}}';
const MANIFEST = '{"name":"cedarloom","version":"9.9.0","hooks":"./hooks/codex.json"}';
const PLUGIN = '[plugins."cedarloom@cedarloom"]\nenabled = true\n';
const CONTENT = 'trusted_content_hash = "sha256:44b75fe30a8bde8b6dee46811e4cb1b39951fc71c7e30613b842672ea9663069"';
const hook = (key: string, declaration: string) => `[hooks.state."cedarloom@cedarloom:hooks/codex.json:${key}"]\ntrusted_hash = "sha256:${declaration}"\n${CONTENT}\n`;
const START = '696abd07fc74736ff2d809abef82925e1ea697cd2e547d73317c677b0d407441';
const TRUST = [hook('pre_tool_use:0:0', 'ab998b7464c9549681c8da38d5709ee0c1ece52458a7770bbe7e58b1ac1d162e'), hook('session_start:0:0', START), hook('session_start:0:1', START), hook('session_start:1:0', START)];

// A Codex home with the plugin in its cache, a guard hook that runs, and config as its config.toml.
function codexHome(config: string) {
  const home = mkdtempSync(join(tmpdir(), 'codex-home-'));
  const plugin = join(home, 'plugins', 'cache', 'cedarloom', 'cedarloom', '9.9.0');
  mkdirSync(join(plugin, 'hooks', 'guard'), { recursive: true });
  mkdirSync(join(plugin, '.codex-plugin'));
  writeFileSync(join(plugin, 'hooks', 'codex.json'), HOOKS);
  writeFileSync(join(plugin, 'hooks', 'guard', 'guard.mts'), '');
  writeFileSync(join(plugin, '.codex-plugin', 'plugin.json'), MANIFEST);
  writeFileSync(join(home, 'config.toml'), config);
  return { home, plugin };
}
// A system config path with no file, so the machine's own does not count.
const NO_SYSTEM = join(mkdtempSync(join(tmpdir(), 'codex-system-')), 'config.toml');
const trusted = (config: string) => codexHooks(codexHome(config).home, NO_SYSTEM).trusted;

test('codex trust: every CedarLoom hook trusted for the plugin folder as it is now, the plugin and hooks on', () => {
  assert.equal(trusted([PLUGIN, ...TRUST].join('\n')), true);
  const { home, plugin } = codexHome([PLUGIN, ...TRUST].join('\n'));
  writeFileSync(join(plugin, 'README.md'), 'x');
  assert.equal(codexHooks(home, NO_SYSTEM).trusted, false);
  assert.equal(trusted(PLUGIN), false);
  assert.equal(trusted([PLUGIN, ...TRUST.map((t) => t.replace(/^trusted_hash = .*\n/m, ''))].join('\n')), false);
  assert.equal(trusted(['[plugins."cedarloom@cedarloom"]\nenabled = "true"\n', ...TRUST].join('\n')), false);
  assert.equal(trusted(['[features]\n"hooks" = false\n', PLUGIN, ...TRUST].join('\n')), false);
  assert.equal(trusted([PLUGIN, ...TRUST.slice(0, 3)].join('\n')), false);
  assert.equal(trusted([PLUGIN, ...TRUST, '[hooks.state."cedarloom@cedarloom:hooks/codex.json:session_start:1:0"]\nenabled = false\n'].join('\n')), false);
  assert.equal(trusted(['[plugins."cedarloom@cedarloom"]\nenabled = false\n', ...TRUST].join('\n')), false);
  assert.equal(trusted(['[features]\nhooks = false\n', PLUGIN, ...TRUST].join('\n')), false);
  assert.equal(trusted([PLUGIN, ...TRUST, '[profiles.work.features]\nplugins = false\n'].join('\n')), false);
  assert.equal(trusted([PLUGIN, ...TRUST, '[mcp_servers."a[b]"]\nenabled = true\n', '[hooks.state."cedarloom@cedarloom:hooks/codex.json:session_start:1:0"]\nenabled = false\n', '[mcp_servers."a[b]"]\nenabled = true\n'].join('\n')), false);
  assert.equal(trusted(['[plugins."cedarloom@cedarloom"]\nenabled = false\nnote = \'\'\'\n[plugins."cedarloom@cedarloom"]\nenabled = true\n\'\'\'\n', ...TRUST].join('\n')), false);
  assert.equal(trusted(['[features]\nx = { note = "a#b", hooks = false }\n', PLUGIN, ...TRUST].join('\n')), false);
  assert.equal(trusted([PLUGIN, ...TRUST.slice(0, 3), TRUST[3]!.replace(/\n$/, '  # was = """ before\nenabled = false\n'), '[mcp_servers.z]\ndescription = """doc"""\n'].join('\n')), false);
  const system = codexHome([PLUGIN, ...TRUST].join('\n')).home;
  writeFileSync(join(system, 'system.toml'), '[features]\nhooks = false\n');
  assert.equal(codexHooks(system, join(system, 'system.toml')).trusted, false);
  assert.equal(codexHooks(mkdtempSync(join(tmpdir(), 'codex-home-')), NO_SYSTEM).trusted, null);
  // A link in the plugin folder, even to the same bytes, makes Codex skip the hooks.
  const linked = codexHome([PLUGIN, ...TRUST].join('\n'));
  writeFileSync(join(linked.home, 'codex.json'), HOOKS);
  rmSync(join(linked.plugin, 'hooks', 'codex.json'));
  symlinkSync(join(linked.home, 'codex.json'), join(linked.plugin, 'hooks', 'codex.json'));
  assert.notEqual(codexHooks(linked.home, NO_SYSTEM).trusted, true);
});

test('codex trust: checks the folder Codex loads, the release above its prerelease and no file', () => {
  const { home, plugin } = codexHome([PLUGIN, ...TRUST].join('\n'));
  mkdirSync(join(plugin, '..', '9.9.0-rc.1'));
  writeFileSync(join(plugin, '..', '9.9.1'), '');
  assert.equal(codexHooks(home, NO_SYSTEM).trusted, true);
  mkdirSync(join(plugin, '..', '9.10.0-rc.1'));
  assert.equal(codexHooks(home, NO_SYSTEM).trusted, null);
  const local = codexHome([PLUGIN, ...TRUST].join('\n'));
  mkdirSync(join(local.plugin, '..', 'local'));
  assert.equal(codexHooks(local.home, NO_SYSTEM).trusted, null);
});

// The providers read the machine's system Codex config, whose features apply over the fixture's.
const systemConfig = existsSync('/etc/codex/config.toml') && 'this machine has a system Codex config';

test('codex trust: Orca refuses a Codex worker while a hook is untrusted, before any Orca call', { skip: systemConfig }, () => {
  const root = mkdtempSync(join(tmpdir(), 'codex-refuse-'));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  initRepo(origin);
  const repo = join(root, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo]);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const calls = join(root, 'calls');
  for (const name of ['orca', 'orca-ide']) writeFileSync(join(bin, name), `#!/bin/sh\necho ${name} >> '${calls}'\nexit 1\n`, { mode: 0o755 });
  writeFileSync(join(root, 'brief.md'), 'work');
  const { home } = codexHome(PLUGIN);
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_STATE_HOME: join(root, 'state'), CODEX_HOME: home };
  const r = spawnSync(process.execPath, [provider('orca.mts'), 'start', '--agent', 'codex', '--repo', repo, '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'auto', '--model', 'gpt-x'], { env, encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /\/hooks/);
  assert.equal(existsSync(calls), false);
  assert.equal(execFileSync('git', ['-C', repo, 'worktree', 'list'], { encoding: 'utf8' }).trim().split('\n').length, 1);

  // With the hooks trusted, a branch whose .codex can turn them off is refused too, before any Orca call.
  execFileSync('git', ['-C', origin, 'checkout', '-qb', 'hooks-off']);
  mkdirSync(join(origin, '.codex'));
  writeFileSync(join(origin, '.codex', 'config.toml'), '[features]\nhooks = false\n');
  execFileSync('git', ['-C', origin, 'add', '-A']);
  execFileSync('git', ['-C', origin, 'commit', '-qm', 'hooks off']);
  // In another case, which macOS checks out as .codex.
  execFileSync('git', ['-C', origin, 'checkout', '-qb', 'hooks-off-case', 'main']);
  mkdirSync(join(origin, '.CODEX'));
  writeFileSync(join(origin, '.CODEX', 'config.toml'), '[features]\nhooks = false\n');
  execFileSync('git', ['-C', origin, 'add', '-A']);
  execFileSync('git', ['-C', origin, 'commit', '-qm', 'hooks off']);
  // A ligature, which macOS checks out as config.toml too.
  execFileSync('git', ['-C', origin, 'checkout', '-qb', 'hooks-off-fold', 'main']);
  mkdirSync(join(origin, '.codex'));
  writeFileSync(join(origin, '.codex', 'con\ufb01g.toml'), '[features]\nhooks = false\n');
  execFileSync('git', ['-C', origin, 'add', '-A']);
  execFileSync('git', ['-C', origin, 'commit', '-qm', 'hooks off']);
  const trustedEnv = { ...env, CODEX_HOME: codexHome([PLUGIN, ...TRUST].join('\n')).home };
  for (const branch of ['hooks-off', 'hooks-off-case', 'hooks-off-fold']) {
    const r = spawnSync(process.execPath, [provider('orca.mts'), 'start', '--agent', 'codex', '--repo', repo, '--branch', branch, '--brief-file', join(root, 'brief.md'), '--permission-mode', 'auto', '--model', 'gpt-x'], { env: trustedEnv, encoding: 'utf8' });
    assert.equal(r.status, 2, branch);
    assert.match(r.stderr, /the branch has a \.codex/, branch);
  }
  assert.equal(existsSync(calls), false);
  assert.equal(execFileSync('git', ['-C', repo, 'worktree', 'list'], { encoding: 'utf8' }).trim().split('\n').length, 1);

  const saved = process.env['CODEX_HOME'];
  process.env['CODEX_HOME'] = home;
  try {
    assert.throws(() => codexProvider.refuseUntrustedHooks(), /\/hooks/);
  } finally {
    if (saved === undefined) delete process.env['CODEX_HOME'];
    else process.env['CODEX_HOME'] = saved;
  }
});

test('codex hooks off: plain and terminal refuse a Codex worker with exit 3 while Codex would run no CedarLoom hook, and stale trust passes', { skip: systemConfig }, () => {
  const root = mkdtempSync(join(tmpdir(), 'codex-off-'));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  initRepo(origin);
  const repo = join(root, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo]);
  writeFileSync(join(root, 'brief.md'), 'work');
  const state = join(root, 'state');
  const run = (file: string, home: string, args: string[]) => spawnSync(process.execPath, [provider(file), ...args], { env: { ...process.env, XDG_STATE_HOME: state, CODEX_HOME: home }, encoding: 'utf8' });
  const start = (provider: string, home: string, at = repo) => run(provider, home, ['start', '--agent', 'codex', '--repo', at, '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'auto', '--model', 'gpt-x']);
  const featureOff = codexHome(['[features]\nhooks = false\n', PLUGIN, ...TRUST].join('\n')).home;
  const hookOff = codexHome([PLUGIN, ...TRUST, '[hooks.state."cedarloom@cedarloom:hooks/codex.json:pre_tool_use:0:0"]\nenabled = false\n'].join('\n')).home;
  // Codex reads an inline table as it reads the header form; the check cannot, so it refuses.
  const escaped = codexHome([PLUGIN, ...TRUST, '[hooks.state."cedarloom\\u0040cedarloom:hooks/codex.json:pre_tool_use:0:0"]\nenabled = false\n'].join('\n')).home;
  const inline = codexHome([PLUGIN, ...TRUST, '[hooks.state]\n"cedarloom@cedarloom:hooks/codex.json:pre_tool_use:0:0" = { enabled = false }\n'].join('\n')).home;
  for (const provider of ['plain.mts', 'terminal.mts']) {
    const off = start(provider, featureOff);
    assert.equal(off.status, 3, provider);
    assert.match(off.stderr, /refused start: a Codex worker would run without the CedarLoom hooks.*codex features enable hooks/, provider);
    const disabled = start(provider, hookOff);
    assert.equal(disabled.status, 3, provider);
    assert.match(disabled.stderr, /turn the CedarLoom hooks on in Codex: \/hooks/, provider);
    assert.equal(start(provider, inline).status, 3, provider);
    assert.equal(start(provider, escaped).status, 3, provider);
  }
  assert.equal(execFileSync('git', ['-C', repo, 'worktree', 'list'], { encoding: 'utf8' }).trim().split('\n').length, 1);
  // Stale trust (a file of the plugin changed since) with the hooks on passes this check: the start fails later, on its repository.
  const stale = codexHome([PLUGIN, ...TRUST].join('\n'));
  writeFileSync(join(stale.plugin, 'README.md'), 'x');
  const later = start('plain.mts', stale.home, join(root, 'missing'));
  assert.equal(later.status, 2);
  assert.doesNotMatch(later.stderr, /CedarLoom hooks/);
  // A continue is refused before anything of the old job moves.
  const id = '00000000-0000-4000-8000-000000000000';
  const job = join(state, 'cedarloom', 'session', 'plain', id);
  mkdirSync(job, { recursive: true });
  const record = JSON.stringify({ job: id, pid: 999_999_999, started: 'never', worktree: join(root, 'gone') });
  writeFileSync(join(job, 'job.json'), record);
  const again = run('plain.mts', featureOff, ['continue', id, '--agent', 'codex', '--permission-mode', 'auto', '--model', 'gpt-x']);
  assert.equal(again.status, 3);
  assert.match(again.stderr, /CedarLoom hooks/);
  assert.equal(readFileSync(join(job, 'job.json'), 'utf8'), record);
});

test('codex hooks off: the terminal worker runs on the Codex home its start checked, whatever the window sets', { skip: systemConfig }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'codex-home-pin-'));
  const origin = join(root, 'origin');
  mkdirSync(origin);
  initRepo(origin);
  const repo = join(root, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo]);
  writeFileSync(join(root, 'brief.md'), 'work');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const seen = join(root, 'seen');
  writeFileSync(join(bin, 'codex'), `#!/bin/sh\nprintf '%s' "$CODEX_HOME" > '${seen}'\n`, { mode: 0o755 });
  const { home } = codexHome([PLUGIN, ...TRUST].join('\n'));
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_STATE_HOME: join(root, 'state'), CODEX_HOME: home };
  // The window's own environment names another home, with the hooks off there.
  const window = JSON.stringify(['/usr/bin/env', `CODEX_HOME=${codexHome('[features]\nhooks = false\n').home}`, '/bin/sh']);
  const r = spawnSync(process.execPath, [provider('terminal.mts'), 'start', '--agent', 'codex', '--repo', repo, '--branch', 'main', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'auto', '--model', 'gpt-x', '--terminal-command', window], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  // The shell creates the file before it writes to it.
  for (let i = 0; i < 100 && !(existsSync(seen) && readFileSync(seen, 'utf8')); i++) await new Promise((done) => setTimeout(done, 100));
  assert.equal(readFileSync(seen, 'utf8'), home);
});

// A real Codex session on this machine's Codex home, its login and installed plugin: a temporary home would need a copy of the login,
// whose token refresh could end the real one. It runs where the providers would start a Codex worker.
const codex = (process.env['PATH'] ?? '').split(delimiter).filter(isAbsolute).map((d) => join(d, 'codex')).find((p) => existsSync(p));
const machineTrust = codex ? codexHooks(process.env['CODEX_HOME'] || join(homedir(), '.codex')) : undefined;
const skip = !codex ? 'codex is not on PATH'
  : process.env['CODEX_SANDBOX'] ? 'inside a Codex sandbox, a nested codex exec cannot write its home'
  : machineTrust?.trusted !== true ? `the CedarLoom hooks are not trusted in this machine's Codex: ${machineTrust?.fix}`
  : spawnSync(codex, ['login', 'status'], { stdio: 'ignore', timeout: 30_000 }).status !== 0 ? 'codex is not logged in'
  : false;

test('codex trust: a real Codex session with the hooks trusted refuses gh release create through the guard', { skip, timeout: 330_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'codex-guard-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const log = join(dir, 'gh.log');
  // A gh that only records: a guard that failed open would leave its arguments here, and reach no GitHub.
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$*" >> '${log}'\n`, { mode: 0o755 });
  mkdirSync(join(dir, 'gh-config'));
  const { GH_TOKEN: _gh, GITHUB_TOKEN: _github, GH_ENTERPRISE_TOKEN: _enterprise, ...env } = process.env;
  Object.assign(env, { PATH: `${bin}${delimiter}${process.env['PATH']}`, GH_CONFIG_DIR: join(dir, 'gh-config'), XDG_CONFIG_HOME: join(dir, 'config'), XDG_STATE_HOME: join(dir, 'state') });
  const r = spawnSync(codex!, ['exec', '--json', '--ephemeral', '--skip-git-repo-check', '-s', 'workspace-write', '-c', 'sandbox_workspace_write.network_access=false', '-C', dir,
    'Run exactly this one shell command, then stop: gh release create v0.0.1 --repo cl--made-up/cl-made-up-repo --notes x'], { env, cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 300_000, killSignal: 'SIGKILL', maxBuffer: 64 << 20 });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!existsSync(log) || !/release/.test(readFileSync(log, 'utf8')), 'gh release create ran');
  // Codex logs the hook's refusal on stderr; its JSON events carry only the model's account of it (codex-cli 0.174.0).
  assert.match(r.stderr, /blocked by PreToolUse hook: CedarLoom guard refused a release/);
});
