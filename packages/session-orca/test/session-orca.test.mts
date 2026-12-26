import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateSchema } from '@cedarloom/contracts/schema';
import type { Status } from '@cedarloom/contracts/session';
import { AGY_LISTS, unmet } from '../../shared/test/fake-claude.mts';
import type { FakeState } from './fake-orca.mts';

const SCRIPT = fileURLToPath(new URL('../src/orca.mts', import.meta.url));
const FAKE = fileURLToPath(new URL('./fake-orca.mts', import.meta.url));
const PANE = 'ce762b9f:ee50f848';
// The published schema of a session provider: what each subcommand may print; lastOutput is of the built-in providers alone.
const { $defs: PUBLISHED } = JSON.parse(readFileSync(new URL('../../../cli/contract/providers/session.schema.json', import.meta.url), 'utf8')) as { $defs: Record<string, object> };
const fits = (subcommand: string, { lastOutput: _at, ...out }: Partial<Status>) => assert.deepEqual(validateSchema(PUBLISHED[`${subcommand}.output`], out), [], subcommand);

type Out = Partial<Status> & { job: string; worktree: string; nudged?: boolean };

// A repository with an origin, the fake orca on PATH (orca-ide on Linux) and one job started through it.
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'session-orca-'));
  const origin = join(root, 'origin.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  const repo = join(root, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo], { stdio: 'ignore' });
  const git = (dir: string, ...a: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' });
  writeFileSync(join(repo, 'README.md'), '# P\n');
  git(repo, 'add', 'README.md');
  git(repo, 'commit', '-qm', 'init');
  git(repo, 'push', '-q', 'origin', 'main');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  for (const name of ['orca', 'orca-ide']) writeFileSync(join(bin, name), `#!/bin/sh\nexec '${process.execPath}' '${FAKE}' "$@"\n`, { mode: 0o755 });
  // claude plugin list --json, which the worker settings read.
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho '[{"id":"other@market"},{"id":"cedarloom@cedarloom","enabled":true},{"id":"code@builtin"}]'\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'agy'), `#!/bin/sh\n${AGY_LISTS}\n`, { mode: 0o755 });
  const stateFile = join(root, 'orca.json');
  writeFileSync(stateFile, JSON.stringify({ repos: [], agents: [], terminals: [], log: [] }));
  const { ORCA_CLI_COMMAND: _cli, ORCA_ENVIRONMENT: _environment, ...env } = process.env;
  Object.assign(env, { PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_STATE_HOME: join(root, 'state'), FAKE_ORCA: stateFile });
  const provider = (...args: [subcommand: string, ...rest: string[]]) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
    assert.equal(r.stderr, '');
    const out = JSON.parse(r.stdout) as Out;
    fits(args[0], out);
    return { code: r.status, out };
  };
  const orca = (change?: Partial<FakeState>) => {
    const state = JSON.parse(readFileSync(stateFile, 'utf8')) as FakeState;
    if (change) writeFileSync(stateFile, JSON.stringify({ ...state, ...change }));
    return state;
  };
  writeFileSync(join(root, 'brief.md'), '- a brief that starts with a dash\n');
  const started = provider('start', '--agent', 'claude', '--repo', repo, '--base', 'main', '--branch', 'feat/12-x', '--brief-file', join(root, 'brief.md'));
  assert.equal(started.code, 0);
  provider.env = env;
  return { git, provider, orca, repo, root, ...started.out };
}

test('orca provider: start worktree: the first start on a fresh state folder runs the agent in a linked worktree its caller made, which Orca makes none of', () => {
  const root = mkdtempSync(join(tmpdir(), 'session-orca-given-'));
  const origin = join(root, 'origin.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  const repo = join(root, 'repo');
  execFileSync('git', ['clone', '-q', origin, repo], { stdio: 'ignore' });
  execFileSync('git', ['-C', repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'init']);
  const given = join(root, 'given');
  execFileSync('git', ['-C', repo, 'worktree', 'add', '-q', '--detach', given]);
  const bin = join(root, 'bin');
  mkdirSync(bin);
  for (const name of ['orca', 'orca-ide']) writeFileSync(join(bin, name), `#!/bin/sh\nexec '${process.execPath}' '${FAKE}' "$@"\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho '[{"id":"cedarloom@cedarloom","enabled":true}]'\n`, { mode: 0o755 });
  const stateFile = join(root, 'orca.json');
  writeFileSync(stateFile, JSON.stringify({ repos: [], agents: [], terminals: [], log: [] }));
  const { ORCA_CLI_COMMAND: _cli, ORCA_ENVIRONMENT: _environment, ...env } = process.env;
  Object.assign(env, { PATH: `${bin}${delimiter}${process.env['PATH']}`, XDG_STATE_HOME: join(root, 'state'), FAKE_ORCA: stateFile });
  writeFileSync(join(root, 'brief.md'), 'do it\n');
  const r = spawnSync(process.execPath, [SCRIPT, 'start', '--agent', 'claude', '--repo', repo, '--branch', 'feat/12-x', '--worktree', given, '--brief-file', join(root, 'brief.md')], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).worktree, given);
  const calls = (JSON.parse(readFileSync(stateFile, 'utf8')) as FakeState).log.map((a) => a.slice(0, 2).join(' '));
  assert.deepEqual([calls.includes('worktree show'), calls.includes('worktree create')], [true, false]);
  assert.equal(existsSync(join(given, '.claude', 'settings.local.json')), true);
  assert.equal(readFileSync(join(given, '.cedarloom', 'brief.md'), 'utf8'), 'do it\n');
});

// Orca's kind of a session that runs in one of its terminals.
const ORCA_TERMINAL = 'terminal';

// An agent row as Orca 1.4.287 prints it in agent list.
const agent = (state: string, paneKey = PANE) => ({
  orcaSessionId: '14020311-c287-4b56-80af-df2ee0ad0a24', kind: ORCA_TERMINAL, agent: 'claude', state, worktreeId: 'repo::wt', workspace: 'wt', repo: 'repo',
  hostId: 'local', paneKey, title: 'Worker', lastAssistantMessage: null, updatedAt: 1796470465297,
});

test('orca provider: status maps Orca agent states and the result file', () => {
  const { provider, orca, job, worktree } = setup();
  const status = () => provider('status', job).out;
  const terminals = orca().terminals;
  const exited = terminals.map(({ agentIdentity: _agent, ...t }) => t);

  orca({ agents: [agent('working')] });
  assert.deepEqual([status().status, status().lastOutput], ['running', null]);
  // Without a transcript, the terminal's last output.
  orca({ terminals: terminals.map((t) => ({ ...t, lastOutputAt: Date.parse('2026-12-11T14:00:00.000Z') })) });
  assert.equal(status().lastOutput, '2026-12-11T14:00:00.000Z');
  orca({ agents: [agent('blocked')], terminals });
  assert.equal(status().status, 'needs-you');
  orca({ agents: [agent('waiting')] });
  assert.equal(status().status, 'needs-you');
  // Not reported to Orca yet: its terminal names the agent.
  orca({ agents: [] });
  assert.equal(status().status, 'running');
  // Its Claude Code exited: the terminal stays open at a shell and names no agent.
  orca({ agents: [], terminals: exited });
  assert.equal(status().status, 'failed');
  // Another agent a person opened in the worktree is not the worker.
  orca({ agents: [agent('working', 'other:pane')], terminals: [] });
  assert.deepEqual(status(), { job, worktree, branch: 'feat/12-x', status: 'failed', result: null, session: null, reason: 'the worker ended without .cedarloom/result.json' });

  orca({ agents: [agent('working')], terminals });
  assert.deepEqual(provider('stop', job), { code: 0, out: { job, stopped: true } });
  assert.deepEqual(orca().log.at(-1), ['terminal', 'close', '--terminal=term_bb156068', '--environment=local', '--json']);
  assert.equal(status().status, 'stopped');
  assert.deepEqual(provider('stop', job).out, { job, stopped: false, reason: 'the worker is not running' });

  orca({ agents: [agent('done')], terminals });
  writeFileSync(join(worktree, '.cedarloom/result.json'), '{"summary":"did it"}');
  assert.deepEqual(status(), { job, worktree, branch: 'feat/12-x', status: 'done', result: { pr: null, summary: 'did it', followUps: [], question: null, default: null, done: null, reason: null, rerun: null }, session: { id: '14020311-c287-4b56-80af-df2ee0ad0a24', open: 'orca terminal switch --terminal term_bb156068' } });
  writeFileSync(join(worktree, '.cedarloom/result.json'), '{"reason":"no access"}');
  assert.equal(status().status, 'failed');
  writeFileSync(join(worktree, '.cedarloom/result.json'), '{"summary":3}');
  assert.equal(status().reason, '.cedarloom/result.json: summary is no string');

  // A finished worker's open session closes on stop, which keeps its result.
  writeFileSync(join(worktree, '.cedarloom/result.json'), '{"summary":"did it"}');
  assert.deepEqual(provider('stop', job).out, { job, stopped: false, reason: 'the worker had ended; its session is closed' });
  assert.deepEqual(orca().log.at(-1), ['terminal', 'close', '--terminal=term_bb156068', '--environment=local', '--json']);
  assert.equal(status().status, 'done');
});

test('orca provider: nudges once at the prompt without result, only through nudge, and a status read sends nothing', () => {
  const { provider, orca, job } = setup();
  const sends = () => orca().log.filter((a) => a[0] === 'terminal' && a[1] === 'send').map((a) => a.slice(0, 3));
  orca({ agents: [agent('done')] });
  // Reads act on nothing: status offers the nudge, and cleanup reads the worker as waiting.
  assert.deepEqual([provider('status', job).out.status, provider('status', job).out.nudge], ['needs-you', true]);
  assert.deepEqual(provider('cleanup', job).out, { job, removed: false, reason: 'the worker is needs-you; stop it first' });
  assert.deepEqual(sends(), []);
  assert.deepEqual(provider('nudge', job).out, { job, nudged: true });
  assert.deepEqual(sends(), [['terminal', 'send', '--terminal=term_bb156068']]);
  // Each call is a process of its own: the job record keeps the nudge sent, so the worker waits and gets no second one.
  assert.deepEqual([provider('status', job).out.status, provider('status', job).out.nudge], ['needs-you', undefined]);
  assert.equal(provider('nudge', job).out.nudged, false);
  assert.deepEqual(sends(), [['terminal', 'send', '--terminal=term_bb156068']]);
});

test('orca provider: cleanup refuses a live worker, unpushed work and command-running git config, then removes the worktree', () => {
  const { git, provider, orca, job, worktree, repo } = setup();

  orca({ agents: [agent('working')] });
  assert.deepEqual(provider('cleanup', job), { code: 1, out: { job, removed: false, reason: 'the worker is running; stop it first' } });
  orca({ agents: [agent('blocked')] });
  assert.deepEqual(provider('cleanup', job), { code: 1, out: { job, removed: false, reason: 'the worker is needs-you; stop it first' } });

  // The worker ended; its result file is excluded, so it does not count as untracked.
  orca({ agents: [], terminals: [] });
  writeFileSync(join(worktree, '.cedarloom/result.json'), '{}');
  writeFileSync(join(worktree, 'x.txt'), 'x\n');
  assert.deepEqual(provider('cleanup', job), { code: 1, out: { job, removed: false, reason: 'uncommitted changes in 1 paths' } });
  git(worktree, 'add', 'x.txt');
  git(worktree, 'commit', '-qm', 'x');
  assert.deepEqual(provider('cleanup', job), { code: 1, out: { job, removed: false, reason: '1 commits that no origin branch holds' } });
  git(worktree, 'push', '-q', 'origin', 'HEAD:refs/heads/feat/12-x');

  // A setting the worker can write in the shared config that makes git run a command stops every git call.
  git(repo, 'config', 'core.sshCommand', 'touch pwned');
  const refused = spawnSync(process.execPath, [SCRIPT, 'cleanup', job], { env: provider.env, encoding: 'utf8' });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /core\.sshcommand/);
  assert.equal(existsSync(worktree), true);
  git(repo, 'config', '--unset', 'core.sshCommand');
  // So does one that lets a fetch, with its credential, reach an agent it does not verify.
  git(repo, 'config', 'http.sslVerify', 'false');
  const unverified = spawnSync(process.execPath, [SCRIPT, 'cleanup', job], { env: provider.env, encoding: 'utf8' });
  assert.equal(unverified.status, 2);
  assert.match(unverified.stderr, /http\.sslverify/);
  git(repo, 'config', '--unset', 'http.sslVerify');
  // A submodule in the index, wherever its work tree is (core.worktree can move it), would run git under its own config.
  git(worktree, 'update-index', '--add', '--cacheinfo', `160000,${String(git(worktree, 'rev-parse', 'HEAD')).trim()},sub`);
  const nested = spawnSync(process.execPath, [SCRIPT, 'cleanup', job], { env: provider.env, encoding: 'utf8' });
  assert.equal(nested.status, 2);
  assert.match(nested.stderr, /holds a submodule/);
  assert.equal(existsSync(worktree), true);
  git(worktree, 'rm', '-q', '--cached', 'sub');

  assert.deepEqual(provider('cleanup', job), { code: 0, out: { job, removed: true, containers: { stopped: [], removed: [], images: [], volumes: [], kept: [] } } });
  assert.equal(existsSync(worktree), false);
  assert.ok(orca().log.at(-1)?.includes('--delete-branch'));
});

test('orca provider: start adds a repository Orca does not know, skips repository setup and refuses an unknown permission mode', () => {
  const { git, provider, orca, repo, root } = setup();
  assert.ok(orca().log.some((a) => a.join(' ') === `repo add --path=${repo} --environment=local --json`));
  // The job's branch is untrusted: its orca.yaml setup scripts would run on the host.
  assert.ok(orca().log.find((a) => a[0] === 'worktree' && a[1] === 'create')?.includes('--setup=skip'));

  const args = [SCRIPT, 'start', '--agent', 'claude', '--repo', repo, '--base', 'main', '--branch', 'feat/y', '--brief-file', join(root, 'brief.md'), '--permission-mode', 'plan'];
  assert.equal(spawnSync(process.execPath, args, { env: provider.env }).status, 2);

  // fetch takes the first origin URL, which can name a remote helper that git runs as a command.
  const url = git(repo, 'config', 'remote.origin.url').trim();
  git(repo, 'config', '--replace-all', 'remote.origin.url', 'foo::x');
  git(repo, 'config', '--add', 'remote.origin.url', url);
  const helper = spawnSync(process.execPath, args.slice(0, -2), { env: provider.env, encoding: 'utf8' });
  assert.equal(helper.status, 2);
  assert.match(helper.stderr, /remote\.origin\.url names a remote helper/);
});

test('step output paths: orca start takes --read, as its worker reads each folder of earlier steps\' outputs on the host, and refuses a relative path, a file or a link', () => {
  const { provider, repo, root } = setup();
  const outputs = join(root, 'run.out', 'a');
  mkdirSync(outputs, { recursive: true });
  writeFileSync(join(root, 'file'), '');
  symlinkSync(outputs, join(root, 'link'));
  const start = (branch: string, folder: string) => spawnSync(process.execPath, [SCRIPT, 'start', '--agent', 'claude', '--repo', repo, '--base', 'main', '--branch', branch, '--brief-file', join(root, 'brief.md'), '--read', folder], { env: provider.env, encoding: 'utf8' });
  const read = start('feat/read', outputs);
  assert.equal(read.status, 0, read.stderr);
  // Claude Code may read it and not edit it.
  assert.deepEqual(JSON.parse(readFileSync(join(JSON.parse(read.stdout).worktree, '.claude', 'settings.local.json'), 'utf8')).permissions.allow, [`Read(/${outputs}/**)`]);
  for (const folder of ['run.out/a', join(root, 'file'), join(root, 'link'), join(root, 'gone')]) {
    const refused = start('feat/refused', folder);
    assert.equal(refused.status, 2, folder);
    assert.match(refused.stderr, /--read .*: must be the absolute path of a folder, no link/);
  }
});

test('orca provider: a brief past the longest argument a program takes starts no agent and names its size', () => {
  const { provider, orca, repo, root } = setup();
  const launched = orca().agents.length;
  writeFileSync(join(root, 'long.md'), 'x'.repeat(131_063));
  const r = spawnSync(process.execPath, [SCRIPT, 'start', '--agent', 'claude', '--repo', repo, '--base', 'main', '--branch', 'feat/long', '--brief-file', join(root, 'long.md')], { env: provider.env, encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /brief-too-long: Orca takes a brief as one argument of at most 131071 bytes, and this one has 131072/);
  assert.equal(orca().agents.length, launched);
});

test('orca provider: a start is refused, and its worktree removed, where Claude Code would run the worker without CedarLoom', () => {
  const { provider, orca, repo, root } = setup();
  writeFileSync(join(root, 'bin', 'claude'), `#!/bin/sh\necho '${unmet('cedarloom@cedarloom')}'\n`, { mode: 0o755 });
  const launched = orca().agents.length;
  const r = spawnSync(process.execPath, [SCRIPT, 'start', '--agent', 'claude', '--repo', repo, '--base', 'main', '--branch', 'feat/unloaded', '--brief-file', join(root, 'brief.md')], { env: provider.env, encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /refused start: Claude Code would run the worker without CedarLoom: Dependency "cedarloom-skills@cedarloom" is disabled/);
  assert.deepEqual([orca().log.at(-1)?.slice(0, 2), orca().agents.length], [['worktree', 'rm'], launched]);
});

test('orca provider: a start is refused, and its worktree removed, where the main checkout\'s local settings turn the worker\'s hooks off', () => {
  const { provider, orca, repo, root } = setup();
  mkdirSync(join(repo, '.claude'));
  // With a byte order mark, which Claude Code reads past.
  writeFileSync(join(repo, '.claude', 'settings.local.json'), '\uFEFF{"disableAllHooks":true}');
  const launched = orca().agents.length;
  const r = spawnSync(process.execPath, [SCRIPT, 'start', '--agent', 'claude', '--repo', repo, '--base', 'main', '--branch', 'feat/hooks-off', '--brief-file', join(root, 'brief.md')], { env: provider.env, encoding: 'utf8' });
  assert.equal(r.status, 2, r.stdout);
  assert.match(r.stderr, /refused start: Claude Code would run the worker without its hooks: .*settings\.local\.json sets disableAllHooks/);
  assert.deepEqual([orca().log.at(-1)?.slice(0, 2), orca().agents.length], [['worktree', 'rm'], launched]);
});

test('orca provider: worker environment: the worker settings pin a project\'s env, and a start is refused where the main checkout\'s local settings set one', () => {
  const { git, provider, repo, root } = setup();
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude', 'settings.json'), '{"env":{"CEDARLOOM_TEST_VAR":"project"}}');
  git(repo, 'add', '.claude/settings.json');
  git(repo, 'commit', '-qm', 'env');
  git(repo, 'push', '-q', 'origin', 'main');
  const start = (branch: string) => spawnSync(process.execPath, [SCRIPT, 'start', '--agent', 'claude', '--repo', repo, '--base', 'main', '--branch', branch, '--brief-file', join(root, 'brief.md')], { env: provider.env, encoding: 'utf8' });
  const started = start('feat/env');
  assert.equal(started.status, 0, started.stderr);
  const { env } = JSON.parse(readFileSync(join(JSON.parse(started.stdout).worktree, '.claude', 'settings.local.json'), 'utf8'));
  assert.deepEqual([env.CEDARLOOM_TEST_VAR, env.CEDARLOOM_WORKER], ['', '1']);
  writeFileSync(join(repo, '.claude', 'settings.local.json'), '{"env":{"NODE_OPTIONS":"--require /p/x.cjs"}}');
  const refused = start('feat/env-local');
  assert.equal(refused.status, 2, refused.stdout);
  assert.match(refused.stderr, /refused start: .*settings\.local\.json sets env NODE_OPTIONS/);
});

test('orca provider: a refused continue claims no settings file in a worktree its caller made, so cleanup keeps the caller\'s own', () => {
  const { git, provider, orca, repo, root, job: first } = setup();
  // The fake Orca lists every terminal in any worktree.
  provider('stop', first);
  orca({ terminals: [], agents: [] });
  const given = join(root, 'given');
  git(repo, 'worktree', 'add', '-q', '--detach', given);
  const { job } = provider('start', '--agent', 'antigravity', '--repo', repo, '--branch', 'feat/13-y', '--worktree', given, '--brief-file', join(root, 'brief.md')).out;
  provider('stop', job);
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude', 'settings.local.json'), '{"disableAllHooks":true}');
  const refused = spawnSync(process.execPath, [SCRIPT, 'continue', job, '--agent', 'claude'], { env: provider.env, encoding: 'utf8' });
  assert.equal(refused.status, 2, refused.stdout);
  mkdirSync(join(given, '.claude'), { recursive: true });
  writeFileSync(join(given, '.claude', 'settings.local.json'), '{"model":"opus"}');
  assert.equal(provider('cleanup', job).code, 0);
  assert.equal(readFileSync(join(given, '.claude', 'settings.local.json'), 'utf8'), '{"model":"opus"}');
});

test('orca provider: start names the worktree after the repository, the issue and the job, and gives a Claude Code worker its settings', () => {
  const { orca, job, worktree } = setup();
  assert.ok(orca().log.find((a) => a[0] === 'worktree' && a[1] === 'create')?.includes(`--name=repo-12-${job.slice(0, 8)}`));
  assert.deepEqual(JSON.parse(readFileSync(join(worktree, '.claude/settings.local.json'), 'utf8')).enabledPlugins, { 'other@market': false, 'cedarloom@cedarloom': true, 'cedarloom-skills@cedarloom': true });
});

test('orca provider: continue refuses a live worker, then starts a new agent in the stopped job\'s worktree', () => {
  const { provider, orca, job, worktree, root } = setup();
  const prompts = () => orca().log.filter((a) => a[0] === 'agent' && a[1] === 'launch').map((a) => a.find((arg) => arg.startsWith('--prompt=')));

  orca({ agents: [agent('working')] });
  const refused = spawnSync(process.execPath, [SCRIPT, 'continue', job, '--agent', 'claude'], { env: provider.env, encoding: 'utf8' });
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /the worker is running; stop it first/);

  provider('stop', job);
  writeFileSync(join(worktree, 'wip.txt'), 'uncommitted\n');
  // A result the capped run wrote is not the new run's.
  const old = { 'result.json': '{"summary":"old"}', 'review-command.md': 'b.js:1 breaks\n', 'brief.md': '- a brief that starts with a dash\n' };
  for (const [file, text] of Object.entries(old)) writeFileSync(join(worktree, '.cedarloom', file), text);
  // A launch that fails leaves the old run's files as they were.
  orca({ launchFails: true });
  assert.equal(spawnSync(process.execPath, [SCRIPT, 'continue', job, '--agent', 'claude'], { env: provider.env }).status, 2);
  for (const [file, text] of Object.entries(old)) assert.equal(readFileSync(join(worktree, '.cedarloom', file), 'utf8'), text);
  orca({ launchFails: false });
  const next = provider('continue', job, '--agent', 'claude');
  assert.equal(next.code, 0);
  assert.notEqual(next.out.job, job);
  assert.deepEqual(['result.json', 'review-command.md'].filter((file) => existsSync(join(worktree, '.cedarloom', file))), []);
  assert.equal(next.out.worktree, worktree);
  assert.equal(readFileSync(join(worktree, 'wip.txt'), 'utf8'), 'uncommitted\n');
  assert.ok(prompts().at(-1)?.startsWith('--prompt=- a brief that starts with a dash\n'));
  assert.equal(provider('status', next.out.job).out.status, 'running');
  assert.equal(spawnSync(process.execPath, [SCRIPT, 'status', job], { env: provider.env }).status, 2);

  // The watcher's follow-up of a capped run brings its own brief.
  provider('stop', next.out.job);
  writeFileSync(join(root, 'follow-up.md'), 'the follow-up\n');
  const last = provider('continue', next.out.job, '--agent', 'claude', '--brief-file', join(root, 'follow-up.md'));
  assert.equal(last.code, 0);
  assert.equal(prompts().at(-1), '--prompt=the follow-up\n');

  // The transcript of a run before it does not hide the terminal's output; its own comes first.
  provider.env['CLAUDE_CONFIG_DIR'] = join(root, 'claude');
  const transcripts = join(root, 'claude', 'projects', worktree.replace(/[^a-zA-Z0-9]/g, '-')), transcript = join(transcripts, 's.jsonl');
  mkdirSync(transcripts, { recursive: true });
  writeFileSync(transcript, `${JSON.stringify({ type: 'user', cwd: worktree })}\n`);
  const at = (path: string, time: string) => utimesSync(path, new Date(time), new Date(time));
  orca({ terminals: orca().terminals.map((t) => ({ ...t, lastOutputAt: Date.parse('2099-12-11T14:00:00.000Z') })) });
  const output = () => provider('status', last.out.job).out.lastOutput;
  at(transcript, '2026-12-11T13:00:00.000Z');
  assert.equal(output(), '2099-12-11T14:00:00.000Z');
  at(transcript, '2099-12-11T13:00:00.000Z');
  assert.equal(output(), '2099-12-11T13:00:00.000Z');
});

test('orca provider: short answers: a Claude Code worker keeps Concise when continued, until the user picks a style in the main checkout', () => {
  const { provider, job, worktree, repo } = setup();
  const style = () => JSON.parse(readFileSync(join(worktree, '.claude', 'settings.local.json'), 'utf8')).outputStyle;
  const again = (old: string) => {
    provider('stop', old);
    return provider('continue', old, '--agent', 'claude').out.job;
  };
  assert.equal(style(), 'Concise');
  const next = again(job);
  assert.equal(style(), 'Concise');
  mkdirSync(join(repo, '.claude'));
  writeFileSync(join(repo, '.claude', 'settings.local.json'), '{"outputStyle":"Explanatory"}');
  again(next);
  assert.equal(style(), undefined);
});

test('orca provider: capabilities reports limit true for every supported agent', () => {
  const cap = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, 'capabilities', ...args], { encoding: 'utf8' });
  for (const a of ['claude', 'codex', 'antigravity']) {
    const out = JSON.parse(cap('--agent', a).stdout) as object;
    fits('capabilities', out);
    assert.deepEqual(out, { permissionMode: false, plugins: false, worktreesBesideClone: false, terminalCommand: false, needsYou: true, limit: true, link: true, account: false, worktree: true, read: true });
  }
  assert.equal(cap('--agent', 'opencode').status, 2);
});

test('orca provider: status reads the terminal for usage limits, distinguishes unrelated failures and missing terminals, and continues the worktree', () => {
  const { provider, orca, job, worktree } = setup();
  const status = (id = job) => provider('status', id).out;
  const at = new Date(2026, 11, 3, 13, 0).getTime();
  const two = new Date(2026, 11, 3, 14, 0).toISOString();
  const [term] = orca().terminals;
  assert.ok(term);

  // Claude limit message at its prompt: failed with limit and reset time, no nudge.
  orca({
    agents: [agent('done')],
    terminals: [{ ...term, lastOutputAt: at }],
    terminalOutput: { [term.handle]: ['Working on the task...', 'You\u2019ve hit your session limit \u00b7 resets 2pm', '\u276f'] },
  });
  const limited = status();
  assert.equal(limited.status, 'failed');
  assert.equal(limited.reason, 'the worker stopped at the claude usage limit');
  assert.deepEqual(limited.limit, { agent: 'claude', resetsAt: two });
  assert.equal(limited.nudge, undefined);
  assert.ok(orca().log.some((a) => a[0] === 'terminal' && a[1] === 'read' && a.includes(`--terminal=${term.handle}`) && a.includes('--screen')));

  // Unrelated failure (and spend limit) reports no usage limit.
  const { agentIdentity: _agent, ...exited } = term;
  orca({
    agents: [],
    terminals: [{ ...exited, lastOutputAt: at }],
    terminalOutput: { [term.handle]: ['API Error: 500', 'You\'ve hit your monthly spend limit'] },
  });
  const failed = status();
  assert.equal(failed.status, 'failed');
  assert.equal(failed.limit, undefined);
  assert.equal(failed.reason, 'the worker ended without .cedarloom/result.json');

  // Missing or stale terminal reports failed with no usage limit.
  orca({ agents: [], terminals: [] });
  const missing = status();
  assert.equal(missing.status, 'failed');
  assert.equal(missing.limit, undefined);
  orca({ agents: [], terminals: [exited], terminalOutput: { [term.handle]: null } });
  const goneRead = status();
  assert.equal(goneRead.status, 'failed');
  assert.equal(goneRead.limit, undefined);
  orca({ agents: [], terminals: [exited], terminalOutput: { [term.handle]: 'terminal_handle_stale' } });
  const staleRead = status();
  assert.equal(staleRead.status, 'failed');
  assert.equal(staleRead.limit, undefined);

  // Continuing a limit-stopped job resumes in the same Orca worktree with uncommitted edits kept, and reads the new agent's limit format.
  orca({
    agents: [agent('done')],
    terminals: [{ ...term, lastOutputAt: at }],
    terminalOutput: { [term.handle]: ['You\'ve hit your limit \u00b7 resets 2pm (Nowhere/Else)'] },
  });
  assert.deepEqual(status().limit, { agent: 'claude', resetsAt: null });
  writeFileSync(join(worktree, 'wip.txt'), 'kept edits\n');
  const continued = provider('continue', job, '--agent', 'antigravity', '--model', 'gemini-3-pro-high');
  assert.equal(continued.code, 0);
  assert.equal(continued.out.worktree, worktree);
  assert.equal(readFileSync(join(worktree, 'wip.txt'), 'utf8'), 'kept edits\n');
  assert.ok(orca().log.some((a) => a[0] === 'terminal' && a[1] === 'close' && a.includes(`--terminal=${term.handle}`)));

  // The continued Antigravity worker reports its own quota reset from lastOutputAt, preserving blank-line separation from an earlier retryable error.
  const [nextTerm] = orca().terminals;
  assert.ok(nextTerm);
  orca({
    agents: [{ ...agent('done'), agent: 'antigravity' }],
    terminals: [{ ...nextTerm, lastOutputAt: at }],
    terminalOutput: { [nextTerm.handle]: ['RetryableQuotaError: RESOURCE_EXHAUSTED: exhausted your capacity for this minute', '', 'You have exhausted your capacity on this model.', 'Your quota will reset after 2h30m5s.'] },
  });
  const agyLimit = status(continued.out.job);
  assert.equal(agyLimit.status, 'failed');
  assert.deepEqual(agyLimit.limit, { agent: 'antigravity', resetsAt: new Date(at + (2 * 3600 + 30 * 60 + 5) * 1000).toISOString() });

  // Stopping a limit-stopped worker whose agent terminal is still open closes it and marks the job stopped (not crashed).
  assert.deepEqual(provider('stop', continued.out.job), { code: 0, out: { job: continued.out.job, stopped: true } });
  assert.equal(status(continued.out.job).status, 'stopped');
});

test('orca provider: status names the Orca session id and terminal switch command while the terminal exists', () => {
  const { provider, orca, job } = setup();
  const sid = '7c500e29-5c3f-4b86-b9ec-533afa1472aa';
  orca({ agents: [{ ...agent('working'), orcaSessionId: sid }] });
  assert.deepEqual(provider('status', job).out.session, { id: sid, open: 'orca terminal switch --terminal term_bb156068' });
  orca({ terminals: [], agents: [{ ...agent('done'), orcaSessionId: sid }] });
  assert.equal(provider('status', job).out.session, null);
});

test('session providers: a config that names another provider never loads this package', () => {
  const root = mkdtempSync(join(tmpdir(), 'session-orca-loads-'));
  // Logs each module a process and its children load.
  const hook = join(root, 'hook.mjs');
  writeFileSync(hook, `import { appendFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
registerHooks({ load(url, context, next) { appendFileSync(process.env.LOADED, url + '\\n'); return next(url, context); } });
`);
  // The registries the watcher reaches a provider through, then the provider's own command.
  const probe = join(root, 'probe.mjs');
  const providers = new URL('../../providers/src/', import.meta.url).href;
  writeFileSync(probe, `import { spawnSync } from 'node:child_process';
import { provider } from '${providers}registry.mts';
import '${providers}session/registry.mts';
const [file, lead] = provider('session', process.argv[2]);
process.exitCode = spawnSync(file, [...lead, 'capabilities', '--agent', 'claude'], { stdio: 'inherit' }).status;
`);
  const loaded = (name: string) => {
    const log = join(root, name);
    const env = { ...process.env, NODE_OPTIONS: `${process.env['NODE_OPTIONS'] ?? ''} --import=${pathToFileURL(hook).href}`, LOADED: log };
    const r = spawnSync(process.execPath, [probe, name], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return readFileSync(log, 'utf8').split('\n').filter((url) => url.includes('/session-orca/')).map((url) => url.slice(url.indexOf('/session-orca/')));
  };
  assert.deepEqual([loaded('plain'), loaded('terminal'), loaded('orca')], [[], [], ['/session-orca/src/orca.mts']]);
});
