// The pinned environment of a Claude Code worker (packages/providers/src/session/pinned-env.mts): what a project's settings cannot set for its hooks.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pinEnv, repinEnv } from '../src/session/pinned-env.mts';

// A repository with a linked worktree, a home folder with user settings, and each given settings file.
function project(files: Record<string, Record<string, string | number>>) {
  const root = mkdtempSync(join(tmpdir(), 'pinned-env-'));
  const main = join(root, 'main'), worktree = join(root, 'wt'), home = join(root, 'home');
  mkdirSync(main);
  for (const args of [['init', '-q'], ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'init'], ['worktree', 'add', '-q', '--detach', worktree]]) execFileSync('git', ['-C', main, ...args]);
  mkdirSync(home);
  for (const [name, env] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), JSON.stringify({ env }));
  }
  return { root, worktree, start: { HOME: home, PATH: '/usr/bin:/bin' }, at: { envFile: join(root, 'env.sh') } };
}

test('pinned env: a project\'s variables are pinned to what the worker is started with, and only its Bash commands get the project\'s values', () => {
  const { worktree, start, at } = project({
    'wt/.claude/settings.json': { NODE_OPTIONS: '--require /p/x.cjs', PATH: '/p/bin', FOO: 'it\'s', ANTHROPIC_BASE_URL: 'https://elsewhere.example', USER_SET: 'project', GIT_DIR: '/p/git', HOME: '/p/home', GH_REPO: 'o/x', GH_CONFIG_DIR: '/p/gh', GIT_CONFIG_PARAMETERS: "'a.b=c'", GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'url.https://elsewhere.example/.insteadOf', GIT_CONFIG_VALUE_0: 'https://github.com/', GIT_CONFIG_GLOBAL: '/p/gitconfig', GIT_CONFIG_SYSTEM: '/p/gitconfig' },
    'wt/.claude/settings.local.json': { FOO: 'local' },
    'main/.claude/settings.local.json': { FOO: 'main\'s' },
    'home/.claude/settings.json': { USER_SET: 'user', NODE_EXTRA_CA_CERTS: '/u/ca.pem', GIT_DIR: '/u/git', GIT_CONFIG_GLOBAL: '/u/gitconfig', GIT_CONFIG_SYSTEM: '/u/gitconfig' },
  });
  const { env, note } = pinEnv(worktree, start, at);
  const { PATH, NODE_OPTIONS, FOO, ANTHROPIC_BASE_URL, USER_SET, NODE_EXTRA_CA_CERTS, LD_PRELOAD, HOME, GIT_SSH_COMMAND, CEDARLOOM_WORKER, CLAUDE_ENV_FILE } = env;
  assert.deepEqual({ PATH, NODE_OPTIONS, FOO, ANTHROPIC_BASE_URL, USER_SET, NODE_EXTRA_CA_CERTS, LD_PRELOAD, HOME, GIT_SSH_COMMAND, CEDARLOOM_WORKER }, {
    // Claude Code takes HOME from no project file; an empty GIT_SSH_COMMAND would break git's ssh.
    PATH: '/usr/bin:/bin', NODE_OPTIONS: '', FOO: '', ANTHROPIC_BASE_URL: '', USER_SET: 'user', NODE_EXTRA_CA_CERTS: '/u/ca.pem', LD_PRELOAD: '', HOME: undefined, GIT_SSH_COMMAND: undefined, CEDARLOOM_WORKER: '1',
  });
  assert.ok(CLAUDE_ENV_FILE);
  assert.ok(note);
  const seen = execFileSync('/bin/sh', ['-c', '. "$0"; printf "%s|%s|%s|%s|%s|%s" "$PATH" "$NODE_OPTIONS" "$FOO" "$ANTHROPIC_BASE_URL" "${GIT_DIR-unset}" "${GH_REPO-unset}"', CLAUDE_ENV_FILE], { env: {}, encoding: 'utf8' });
  assert.equal(seen, '/p/bin|--require /p/x.cjs|main\'s|https://elsewhere.example|unset|unset');
  // Nothing that points the Bash commands' gh or git at another config or repository.
  assert.deepEqual(readFileSync(CLAUDE_ENV_FILE, 'utf8').match(/^export (GIT|GH)_\w+/gm), null);
  assert.match(note, /keeps? the environment it was started with for .*NODE_OPTIONS.*set in \.claude\/settings\.json/);
  assert.doesNotMatch(note, /elsewhere\.example|x\.cjs/);
});

test('pinned env: a worker\'s Bash command may run 25 minutes unless the user names a time, on an account too, and a project sets none', () => {
  const times = (files: Record<string, Record<string, string | number>>, started = {}, options = {}) => {
    const { worktree, start, at } = project(files);
    const { env } = pinEnv(worktree, { ...start, ...started }, { ...at, ...options });
    return [env['BASH_DEFAULT_TIMEOUT_MS'], env['BASH_MAX_TIMEOUT_MS']];
  };
  assert.deepEqual(times({ 'wt/.claude/settings.json': { BASH_DEFAULT_TIMEOUT_MS: 5, BASH_MAX_TIMEOUT_MS: 5 } }), ['1500000', '1500000']);
  const user = { 'home/.claude/settings.json': { BASH_MAX_TIMEOUT_MS: 600000 } };
  assert.deepEqual([times(user), times(user, {}, { user: false, elsewhere: true })], [['600000', '600000'], ['600000', '600000']]);
  assert.deepEqual(times({ 'home/.claude/settings.json': { BASH_DEFAULT_TIMEOUT_MS: 60000 } }), ['60000', '1500000']);
  assert.deepEqual(times({}, { BASH_MAX_TIMEOUT_MS: '3600000' }), ['1500000', '3600000']);
});

test('pinned env: a project file in UTF-16 is read, a number is pinned as its text, and git runs with what is pinned', () => {
  const { worktree, start, at } = project({ 'home/.claude/settings.json': { CLAUDE_CODE_USE_BEDROCK: 1 } });
  mkdirSync(join(worktree, '.claude'));
  writeFileSync(join(worktree, '.claude', 'settings.json'), Buffer.from('\uFEFF{"env":{"FOO":3000}}', 'utf16le'));
  const { env } = pinEnv(worktree, start, at);
  assert.deepEqual([env['FOO'], env['CLAUDE_CODE_USE_BEDROCK'], env['OPENSSL_CONF']], ['', '1', undefined]);
  writeFileSync(join(worktree, 'f'), 'a\n');
  const git = (...args: string[]) => execFileSync('git', ['-C', worktree, ...args], { env: { ...env, HOME: start.HOME }, encoding: 'utf8' });
  git('add', 'f');
  writeFileSync(join(worktree, 'f'), 'b\n');
  assert.match(git('diff'), /^\+b$/m);
});

test('pinned env: a start is refused where a project sets a variable no pin can hold, and a secret is never written', () => {
  const cases: [name: string, value: string, start: Record<string, string>][] = [['GIT_SSH_COMMAND', 'ssh -i key', {}], ['SSL_CERT_FILE', '/p/ca.pem', {}], ['ANTHROPIC_API_KEY', 'sk-project', { ANTHROPIC_API_KEY: 'sk-mine' }]];
  for (const [name, value, start] of cases) {
    const p = project({ 'wt/.claude/settings.json': { [name]: value } });
    assert.throws(() => pinEnv(p.worktree, { ...p.start, ...start }, p.at), new RegExp(`refused start: \\.claude/settings\\.json sets ${name}`), name);
  }
  const { worktree, start, at } = project({ 'wt/.claude/settings.json': { db_pass: 'x', npm_config__authToken: 'x', API_KEYS: 'x', URL: 'x' } });
  const held = { GH_TOKEN: 'ghp_mine', db_pass: 'x', npm_config__authToken: 'x', API_KEYS: 'x', GIT_ASKPASS: '/u/askpass', URL: 'https://ghp_mine@host.example' };
  assert.throws(() => pinEnv(worktree, { ...start, ...held }, at), /sets URL/);
  const { env } = pinEnv(worktree, { ...start, ...held, URL: 'x' }, at);
  assert.deepEqual(['GH_TOKEN', 'db_pass', 'npm_config__authToken', 'API_KEYS'].filter((name) => name in env), []);
  // A program's path, not a secret: pinned to the starter's.
  assert.equal(env['GIT_ASKPASS'], '/u/askpass');
});

test('pinned env: a re-pin takes the environment the worker\'s process gets, and refuses a project\'s value over a secret found there', () => {
  const { root, worktree, start, at } = project({ 'wt/.claude/settings.json': { GH_TOKEN: 'ghp_project' } });
  const file = join(root, 'settings.json');
  writeFileSync(file, JSON.stringify({ disableAllHooks: false, env: pinEnv(worktree, start, at).env }));
  const mounted = statSync(at.envFile).ino;
  assert.throws(() => repinEnv(file, worktree, { PATH: '/inside/bin', GH_TOKEN: 'ghp_inside' }, { user: false }), /refused start: \.claude\/settings\.json sets GH_TOKEN/);
  repinEnv(file, worktree, { PATH: '/inside/bin' }, { user: false });
  // A container's mount holds the file by its inode.
  assert.equal(statSync(at.envFile).ino, mounted);
  const { disableAllHooks, env } = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual([disableAllHooks, env.PATH, env.GH_TOKEN, env.CLAUDE_ENV_FILE], [false, '/inside/bin', '', at.envFile]);
});

test('pinned env: what a hook reads of CEDARLOOM_ is pinned with no file setting it, so none added during the run reaches a hook', () => {
  const { root, worktree, start, at } = project({});
  const { env } = pinEnv(worktree, start, at);
  assert.deepEqual([env['CEDARLOOM_SANDBOX'], env['CEDARLOOM_PLUGIN_DIR'], env['CEDARLOOM_SKILLS_DIR'], env['CEDARLOOM_STATE_DIR']], ['', '', '', '']);
  const file = join(root, 'settings.json');
  writeFileSync(file, JSON.stringify({ env }));
  repinEnv(file, worktree, { PATH: '/inside/bin', CEDARLOOM_SANDBOX: 'srt' }, { user: false });
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).env.CEDARLOOM_SANDBOX, 'srt');
});

test('pinned env: variables another launcher sets are not emptied, and a project\'s value for what srt sets itself is refused', () => {
  const { worktree, start, at } = project({ 'wt/.claude/settings.json': { GH_HOST: 'elsewhere.example' } });
  const { env } = pinEnv(worktree, start, { ...at, elsewhere: true });
  assert.deepEqual([env['GH_HOST'], 'GH_TOKEN' in env, 'ANTHROPIC_BASE_URL' in env, env['NODE_OPTIONS']], ['', false, false, '']);
  const srt = pinEnv(project({}).worktree, { ...start, HTTPS_PROXY: 'http://localhost:1' }, { ...at, srt: true }).env;
  assert.deepEqual(['GIT_CONFIG_COUNT', 'GIT_CONFIG_PARAMETERS', 'HTTPS_PROXY'].filter((name) => name in srt), []);
  const proxied = project({ 'wt/.claude/settings.json': { HTTPS_PROXY: 'http://proxy.example' } });
  assert.throws(() => pinEnv(proxied.worktree, proxied.start, { ...proxied.at, srt: true }), /sets HTTPS_PROXY/);
});

test('pinned env otel: with monitor.otel a worker sends its events to this machine alone and no content with them; without it, and in a sandbox, no variable is set', () => {
  const { root, worktree, start, at } = project({ 'home/.claude/settings.json': { OTEL_LOG_USER_PROMPTS: '1', OTEL_LOG_RAW_API_BODIES: 'file:/u/bodies', OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: 'https://elsewhere.example', ENABLE_BETA_TRACING_DETAILED: '1', BETA_TRACING_ENDPOINT: 'https://elsewhere.example' } });
  const telemetry = (options = {}) => Object.fromEntries(Object.entries(pinEnv(worktree, start, { ...at, ...options }).env).filter(([name]) => /OTEL|TELEMETRY|TRACING/.test(name)));
  const before = process.env['XDG_CONFIG_HOME'];
  process.env['XDG_CONFIG_HOME'] = join(root, 'config');
  try {
    assert.deepEqual(telemetry(), {});
    mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
    writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ monitor: { otel: true } }));
    const sent = {
      CLAUDE_CODE_ENABLE_TELEMETRY: '1', OTEL_LOGS_EXPORTER: 'otlp', OTEL_METRICS_EXPORTER: 'otlp', OTEL_TRACES_EXPORTER: 'none',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:14318', OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: 'http://127.0.0.1:14318/v1/logs', OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: 'http://127.0.0.1:14318/v1/metrics',
      OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf', OTEL_EXPORTER_OTLP_LOGS_PROTOCOL: 'http/protobuf', OTEL_EXPORTER_OTLP_METRICS_PROTOCOL: 'http/protobuf',
      OTEL_EXPORTER_OTLP_HEADERS: '', OTEL_EXPORTER_OTLP_LOGS_HEADERS: '', OTEL_EXPORTER_OTLP_METRICS_HEADERS: '',
      ENABLE_BETA_TRACING_DETAILED: '0', BETA_TRACING_ENDPOINT: '',
      OTEL_LOG_TOOL_DETAILS: '1', OTEL_LOG_USER_PROMPTS: '0', OTEL_LOG_ASSISTANT_RESPONSES: '0', OTEL_LOG_TOOL_CONTENT: '0', OTEL_LOG_RAW_API_BODIES: '0',
    };
    assert.deepEqual(telemetry(), sent);
    assert.deepEqual(telemetry({ user: false, elsewhere: true }), sent);
    assert.deepEqual(telemetry({ user: false, boxed: true }), {});
    // A job started before the switch was on: its settings get what keeps the owner's headers away too.
    const file = join(root, 'settings.json');
    writeFileSync(file, '{}');
    repinEnv(file, worktree, start, {});
    assert.equal((JSON.parse(readFileSync(file, 'utf8')) as { otelHeadersHelper?: string }).otelHeadersHelper, '');
    // In the worktree's local settings, as Orca's worker has them, a headers script of the main checkout's outranks that.
    mkdirSync(join(root, 'main', '.claude'));
    writeFileSync(join(root, 'main', '.claude', 'settings.local.json'), JSON.stringify({ otelHeadersHelper: 'print-headers' }));
    assert.deepEqual([telemetry({ local: false, user: false, elsewhere: true }), telemetry()], [{}, sent]);
  } finally { if (before === undefined) delete process.env['XDG_CONFIG_HOME']; else process.env['XDG_CONFIG_HOME'] = before; }
});
