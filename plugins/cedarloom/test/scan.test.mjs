import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { claudeProjects } from '../core/state.mts';
import { initRepo } from './git-repo.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../monitor/scan.mts', import.meta.url));
const FIXTURES = fileURLToPath(new URL('fixtures', import.meta.url));
const ALPHA = '-home-dev-alpha 11111111-1111-4111-8111-111111111111';
const BETA = '-home-dev-beta 22222222-2222-4222-8222-222222222222';
const CODEX = '-home-dev-alpha 44444444-4444-4444-8444-444444444444';
const GAMMA = '-home-dev-gamma 66666666-6666-4666-8666-666666666666';

// A home folder with the Antigravity fixture and its conversation database, whose metadata blob names the workspace in protobuf bytes.
const HOME = mkdtempSync(join(tmpdir(), 'scan-home-'));
const antigravity = join(HOME, '.gemini', 'antigravity-cli');
cpSync(join(FIXTURES, 'antigravity'), antigravity, { recursive: true });
mkdirSync(join(antigravity, 'conversations'));
const db = new DatabaseSync(join(antigravity, 'conversations', '66666666-6666-4666-8666-666666666666.db'));
db.exec('CREATE TABLE trajectory_metadata_blob (id text, data blob)');
db.prepare("INSERT INTO trajectory_metadata_blob VALUES ('main', ?)").run(Buffer.concat([Buffer.from([0x0a, 0x16]), Buffer.from('file:///home/dev/gamma'), Buffer.from([0x32, 0x21]), Buffer.from('MARKER-NEXT-FIELD-OF-THE-METADATA')]));
db.close();

// A user config with monitor.scripts set to on, as XDG_CONFIG_HOME.
const monitor = (on) => {
  const home = mkdtempSync(join(tmpdir(), 'scan-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ monitor: { scripts: on } }));
  return home;
};
const ON = monitor(true);
const spawn = (home, args, env = {}) => spawnSync(process.execPath, [SCRIPT, '--since', 'all', '--json', ...args], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME, XDG_CONFIG_HOME: home, XDG_STATE_HOME: join(HOME, 'state'), XDG_DATA_HOME: join(HOME, 'data'), ...env }, encoding: 'utf8', timeout: 60_000 });
const scan = (...args) => {
  const r = spawn(ON, args);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  return r;
};

test('scan switch: refuses while monitor.scripts is off', () => {
  const r = spawn(monitor(false), []);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^scan: monitor\.scripts is off/);
});
const rows = (report) => ({
  usage: report.usage.map((r) => `${r.agent} ${r.project} ${r.session} ${r.day} ${r.kind} ${r.name} ${r.count} ${r.errors}`),
  tokens: report.tokens.map((r) => `${r.agent} ${r.project} ${r.session} ${r.day} ${r.model}${r.subagent ? ' subagent' : ''} ${r.input_tokens} ${r.output_tokens} ${r.cache_creation_input_tokens} ${r.cache_read_input_tokens}`),
});

test('scan: counts tools, skills, subagents, errors and tokens per agent, project, session and day, with subagent transcripts in their session as subagent rows', () => {
  const { stdout } = scan();
  const report = JSON.parse(stdout);
  const { usage, calls, tokens, schema_version, ...head } = report;
  assert.equal(schema_version, 10);
  assert.deepEqual(head, { since: null, files: 7, sessions: 4, skipped_lines: 2 });
  assert.ok(calls.length > 0);
  assert.deepEqual(rows(report), {
    usage: [
      `antigravity ${GAMMA} 2026-12-04 skill research 1 0`,
      `antigravity ${GAMMA} 2026-12-04 subagent cedarloom-review 1 0`,
      `antigravity ${GAMMA} 2026-12-04 tool invoke_subagent 1 0`,
      `antigravity ${GAMMA} 2026-12-04 tool read_file 1 0`,
      `antigravity ${GAMMA} 2026-12-04 tool run_command 1 1`,
      `claude ${ALPHA} 2026-11-30 skill cedarloom:kaizen 1 0`,
      `claude ${ALPHA} 2026-11-30 skill cedarloom:spec 1 0`,
      `claude ${ALPHA} 2026-11-30 skill tdd 1 0`,
      `claude ${ALPHA} 2026-11-30 tool Bash 1 1`,
      `claude ${ALPHA} 2026-11-30 tool Read 1 0`,
      `claude ${ALPHA} 2026-11-30 tool Skill 1 0`,
      `claude ${ALPHA} 2026-12-01 subagent Explore 1 1`,
      `claude ${ALPHA} 2026-12-01 subagent general-purpose 1 0`,
      `claude ${ALPHA} 2026-12-01 tool Agent 2 1`,
      `claude ${ALPHA} 2026-12-01 tool Bash 1 0`,
      `claude ${ALPHA} 2026-12-01 tool Grep 1 1`,
      `claude ${ALPHA} 2026-12-01 tool mcp__notes__search 1 0`,
      `claude ${BETA} 2026-12-02 tool Bash 1 1`,
      `codex ${CODEX} 2026-12-03 skill cedarloom:report 1 0`,
      `codex ${CODEX} 2026-12-03 skill tdd 1 1`,
      `codex ${CODEX} 2026-12-03 subagent cedarloom-review 1 0`,
      `codex ${CODEX} 2026-12-03 tool exec 3 1`,
      `codex ${CODEX} 2026-12-03 tool spawn_agent 1 0`,
      `codex ${CODEX} 2026-12-03 tool wait 1 1`,
    ],
    tokens: [
      `antigravity ${GAMMA} 2026-12-04 gemini-4-neon-high 43 11 0 300`,
      `claude ${ALPHA} 2026-11-30 claude-opus-5-5 100 50 10 1000`,
      `claude ${ALPHA} 2026-11-30 claude-sonnet-5 1 2 0 0`,
      `claude ${ALPHA} 2026-12-01 claude-haiku-5 subagent 7 3 0 0`,
      `claude ${ALPHA} 2026-12-01 claude-opus-5-5 20 5 0 300`,
      `claude ${BETA} 2026-12-02 claude-opus-5-5 4 4 0 0`,
      `codex ${CODEX} 2026-12-03 gpt-6.2-sol 30 7 10 60`,
      `codex ${CODEX} 2026-12-03 gpt-6.2-sol subagent 5 1 0 0`,
    ],
  });
});

test('scan: the output holds only allowlisted keys and none of the prompt, thinking, tool input or output text or paths in the transcripts', () => {
  const { stdout } = scan();
  assert.doesNotMatch(stdout, /MARKER|\/home\//);
  const allowed = ['schema_version', 'since', 'files', 'sessions', 'skipped_lines', 'usage', 'calls', 'tokens', 'agent', 'project', 'repo', 'session', 'day', 'kind', 'name', 'count', 'errors', 'repeats', 'ci_waits', 'last_used', 'model', 'account', 'subagent', 'reviewer', 'input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'];
  const keys = (value) => (Array.isArray(value) ? value.flatMap(keys) : value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => [k, ...keys(v)]) : []);
  assert.deepEqual([...new Set(keys(JSON.parse(stdout)))].filter((k) => !allowed.includes(k)), []);
});

test('scan: --hash-projects labels a project with a short hash of its folder name, and --project selects by name or label', () => {
  assert.deepEqual(rows(JSON.parse(scan('--project', 'BETA', '--hash-projects').stdout)).usage, ['claude eed55abbd0ec 22222222-2222-4222-8222-222222222222 2026-12-02 tool Bash 1 1']);
  assert.deepEqual(rows(JSON.parse(scan('--project', 'eed55abbd0ec', '--hash-projects').stdout)).usage, ['claude eed55abbd0ec 22222222-2222-4222-8222-222222222222 2026-12-02 tool Bash 1 1']);
});

test('scan: --agent keeps the sessions of one agent', () => {
  assert.deepEqual(rows(JSON.parse(scan('--agent', 'codex').stdout)), {
    usage: [
      `codex ${CODEX} 2026-12-03 skill cedarloom:report 1 0`,
      `codex ${CODEX} 2026-12-03 skill tdd 1 1`,
      `codex ${CODEX} 2026-12-03 subagent cedarloom-review 1 0`,
      `codex ${CODEX} 2026-12-03 tool exec 3 1`,
      `codex ${CODEX} 2026-12-03 tool spawn_agent 1 0`,
      `codex ${CODEX} 2026-12-03 tool wait 1 1`,
    ],
    tokens: [`codex ${CODEX} 2026-12-03 gpt-6.2-sol 30 7 10 60`, `codex ${CODEX} 2026-12-03 gpt-6.2-sol subagent 5 1 0 0`],
  });
});

test('scan: sessions in two folders of one repository count as one repo, a repository without origin as local/<main work tree>', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-repos-'));
  const projects = join(root, 'claude', 'projects');
  const transcript = (cwd, session) => {
    const folder = join(projects, cwd.replace(/[^a-zA-Z0-9]/g, '-'));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${session}.jsonl`), `${JSON.stringify({ type: 'assistant', cwd, timestamp: '2026-12-02T08:00:00.000Z', message: { id: session, model: 'claude-opus-5-5', content: [], usage: { input_tokens: 1, output_tokens: 1 } } })}\n`);
  };
  for (const clone of ['clone-a', 'clone-b']) {
    mkdirSync(join(root, clone));
    initRepo(join(root, clone))('remote', 'add', 'origin', 'git@github.com:Acme/Widget.git');
    transcript(join(root, clone), clone);
  }
  mkdirSync(join(root, 'solo'));
  initRepo(join(root, 'solo'))('worktree', 'add', '-q', join(root, 'solo-job'));
  transcript(join(root, 'solo-job'), 'solo-job');
  const r = spawn(ON, ['--agent', 'claude'], { CLAUDE_CONFIG_DIR: join(root, 'claude') });
  assert.equal(r.status, 0, r.stderr);
  const repos = JSON.parse(r.stdout).tokens.map((t) => `${t.session} ${t.repo}`);
  assert.deepEqual(repos, ['clone-a acme/widget', 'clone-b acme/widget', 'solo-job local/solo']);
});

test('scan: --worktree keeps the sessions of one working folder, their tokens per account its session-owner records name, hashed', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-worktree-'));
  const transcript = (cwd, lines, session = 's1') => {
    const folder = join(root, 'claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${session}.jsonl`), lines.map((l) => `${JSON.stringify({ cwd, timestamp: '2026-12-02T08:00:00.000Z', ...l })}\n`).join(''));
  };
  const reply = (id, input) => ({ type: 'assistant', message: { id, model: 'claude-opus-5-5', content: [], usage: { input_tokens: input, output_tokens: 1 } } });
  transcript('/w/job-a', [{ type: 'session-owner', accountUuid: 'acct-1' }, reply('m1', 10), { type: 'session-owner', accountUuid: 'acct-2' }, reply('m2', 20), reply('m3', 30)]);
  transcript('/w/job-b', [reply('m4', 40)]);
  // /w/job_a shares the folder name of /w/job-a.
  transcript('/w/job_a', [reply('m6', 60)], 's2');
  // A subagent's transcript names no account: its tokens count for its session's.
  const folder = join(root, 'claude', 'projects', '-w-job-a', 's1', 'subagents');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'agent-1.jsonl'), `${JSON.stringify({ cwd: '/w/job-a', timestamp: '2026-12-02T08:00:00.000Z', ...reply('m5', 5) })}\n`);
  const r = spawn(ON, ['--worktree', '/w/job-a'], { CLAUDE_CONFIG_DIR: join(root, 'claude') });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).tokens.map((t) => `${t.agent} ${t.account} ${t.input_tokens}`), ['claude ba36a4edd92d 10', 'claude e19576827aa4 50', 'claude e19576827aa4 5']);
});

test('scan reads sandboxed job sessions', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-sandbox-'));
  const home = (job) => join(root, 'state', 'cedarloom', 'session', 'plain', job, 'home');
  const session = (folder, id) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${id}.jsonl`), `${JSON.stringify({ type: 'assistant', cwd: '/w/job-1', timestamp: '2026-12-02T08:00:00.000Z', message: { id: `m-${id}`, model: 'claude-opus-5-5', content: [], usage: { input_tokens: 10, output_tokens: 1 } } })}\n`);
  };
  const claude = join(home('job-1'), '.claude');
  session(join(claude, 'projects', '-w-job-1'), 's1');
  // What other workers made of their homes counts nothing and stops nothing: a projects file, a FIFO session and links out of the job.
  mkdirSync(join(home('job-2'), '.claude'), { recursive: true });
  writeFileSync(join(home('job-2'), '.claude', 'projects'), '');
  mkdirSync(join(home('job-3'), '.claude', 'projects', '-w-job-1'), { recursive: true });
  assert.equal(spawnSync('mkfifo', [join(home('job-3'), '.claude', 'projects', '-w-job-1', 's3.jsonl')]).status, 0);
  session(join(root, 'outside', 'projects', '-w-job-1'), 's4');
  mkdirSync(home('job-4'), { recursive: true });
  symlinkSync(join(root, 'outside'), join(home('job-4'), '.claude'));
  mkdirSync(join(home('job-5'), '.claude', 'projects'), { recursive: true });
  symlinkSync(join(root, 'outside', 'projects', '-w-job-1'), join(home('job-5'), '.claude', 'projects', '-w-job-1'));
  // The second run has the job's config folder as CLAUDE_CONFIG_DIR, as inside the sandbox: reached twice, it counts once.
  for (const config of [join(root, 'none'), claude]) {
    const r = spawn(ON, ['--agent', 'claude'], { CLAUDE_CONFIG_DIR: config, XDG_STATE_HOME: join(root, 'state') });
    assert.equal(r.status, 0, r.stderr);
    const report = JSON.parse(r.stdout);
    assert.deepEqual([report.files, report.sessions, report.tokens.map((t) => `${t.session} ${t.input_tokens}`)], [1, 1, ['s1 10']]);
  }
});

test('scan: --temp keeps the sessions below the temporary folder as reviewer rows, their subagents too, on any agent, beside those of --worktree and --agent', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-temp-'));
  const transcript = (cwd, input, session, sub = '') => {
    const folder = join(root, 'claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), sub);
    mkdirSync(folder, { recursive: true });
    const file = join(folder, `${sub ? 'agent-1' : session}.jsonl`);
    writeFileSync(file, `${JSON.stringify({ cwd, timestamp: '2026-12-02T08:00:00.000Z', type: 'assistant', message: { id: `m-${session}-${input}`, model: 'claude-opus-5-5', content: [], usage: { input_tokens: input, output_tokens: 1 } } })}\n`);
    return file;
  };
  const old = (file) => utimesSync(file, new Date('2026-11-01T00:00:00Z'), new Date('2026-11-01T00:00:00Z'));
  transcript('/w/job-r', 10, 's1');
  transcript('/w/tmp-r/rev1', 20, 's2');
  transcript('/w/tmp-r/rev1', 5, 's2', join('s2', 'subagents'));
  // /w/tmp-r-x has a folder name that starts with the temporary folder's, and is not below it.
  transcript('/w/tmp-r-x', 40, 's3');
  // Sessions whose own transcript is older than --since, with a recent subagent: one outside the temporary folder, one below it.
  old(transcript('/w/tmp-r-y', 60, 's4'));
  transcript('/w/tmp-r-y', 7, 's4', join('s4', 'subagents'));
  old(transcript('/w/tmp-r/rev3', 70, 's5'));
  transcript('/w/tmp-r/rev3', 9, 's5', join('s5', 'subagents'));
  // A Codex reviewer below the temporary folder, and a Codex session in the worktree, which --agent claude leaves out.
  const codex = join(root, 'codex', 'sessions', '2026', '12', '02');
  mkdirSync(codex, { recursive: true });
  const rollout = (id, cwd, input) => [{ type: 'session_meta', payload: { id, cwd } }, { type: 'token_usage_record', payload: { model: 'gpt-x', response_id: `r-${id}`, usage: { input_tokens: input, output_tokens: 1 } } }].map((l) => `${JSON.stringify({ timestamp: '2026-12-02T08:00:00.000Z', ...l })}\n`).join('');
  writeFileSync(join(codex, 'rollout-1.jsonl'), rollout('c1', '/w/tmp-r/rev2', 30));
  writeFileSync(join(codex, 'rollout-2.jsonl'), rollout('c2', '/w/job-r', 50));
  const r = spawn(ON, ['--since', '2026-12-01', '--worktree', '/w/job-r', '--temp', '/w/tmp-r/', '--agent', 'claude'], { CLAUDE_CONFIG_DIR: join(root, 'claude'), CODEX_HOME: join(root, 'codex') });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).tokens.map((t) => `${t.agent} ${t.session} ${t.subagent} ${t.reviewer} ${t.input_tokens}`), ['claude s1 false false 10', 'claude s2 false true 20', 'claude s2 true true 5', 'claude s5 true true 9', 'codex c1 false true 30']);
});

test('scan ci wait: a foreground call that watches CI counts from its call to its result, a running one up to the scan; a background call or command, a quoted mention and a subagent\'s call count none', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-ci-'));
  const folder = join(root, 'claude', 'projects', '-w-job-c');
  mkdirSync(join(folder, 's1', 'subagents'), { recursive: true });
  const call = (id, at, command, background) => ({ cwd: '/w/job-c', timestamp: at, type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command, ...(background ? { run_in_background: true } : {}) } }] } });
  const result = (id, at) => ({ cwd: '/w/job-c', timestamp: at, type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'MARKER' }] } });
  const write = (file, lines) => writeFileSync(file, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  write(join(folder, 's1.jsonl'), [
    call('t1', '2026-12-02T08:00:00.000Z', 'gh pr checks 5 --watch --interval 30', false), result('t1', '2026-12-02T08:03:00.000Z'),
    call('t2', '2026-12-02T08:10:00.000Z', "node '/p/skills/workflow/scripts/wait-checks.mts' 5 -R o/r", false), result('t2', '2026-12-02T08:12:30.000Z'),
    call('t3', '2026-12-02T08:20:00.000Z', 'gh run watch 7 --exit-status', true), result('t3', '2026-12-02T08:20:01.000Z'),
    call('t4', '2026-12-02T08:30:00.000Z', 'npm test', false), result('t4', '2026-12-02T08:40:00.000Z'),
    call('t7', '2026-12-02T08:41:00.000Z', "printf '%s\\n' 'gh run watch 7'; sleep 60", false), result('t7', '2026-12-02T08:42:00.000Z'),
    call('t8', '2026-12-02T08:43:00.000Z', 'gh run watch 7 & npm test', false), result('t8', '2026-12-02T08:44:00.000Z'),
  ]);
  write(join(folder, 's1', 'subagents', 'agent-1.jsonl'), [call('t5', '2026-12-02T09:00:00.000Z', 'gh run watch 8', false), result('t5', '2026-12-02T09:05:00.000Z')]);
  const started = new Date(Date.now() - 60_000);
  write(join(folder, 's2.jsonl'), [call('t6', started.toISOString(), 'gh run watch 9 --interval 30', false)]);
  const before = Date.now();
  const r = spawn(ON, [], { CLAUDE_CONFIG_DIR: join(root, 'claude') });
  const after = Date.now();
  assert.equal(r.status, 0, r.stderr);
  const usage = JSON.parse(r.stdout).usage;
  assert.deepEqual(usage.filter((u) => u.session === 's1').map((u) => [u.day, u.name, u.count, u.ci_waits]), [['2026-12-02', 'Bash', 7, [['2026-12-02T08:00:00.000Z', '2026-12-02T08:03:00.000Z'], ['2026-12-02T08:10:00.000Z', '2026-12-02T08:12:30.000Z']]]]);
  const [[from, to]] = usage.find((u) => u.session === 's2').ci_waits;
  assert.equal(from, started.toISOString());
  assert.ok(Date.parse(to) >= before && Date.parse(to) <= after, to);
  assert.doesNotMatch(r.stdout, /MARKER|gh |watch/);
});

test('scan: profile session tokens: counts cswap profile transcripts without double-counting shared symlinks or following symlinked profiles', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-profile-'));
  const home = join(root, 'home');
  const writeSession = (folder, id, input, accountUuid) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, `${id}.jsonl`),
      `${JSON.stringify({ type: 'assistant', cwd: '/w/profile-job', accountUuid, timestamp: '2026-12-02T08:00:00.000Z', message: { id: `m-${id}`, model: 'claude-opus-5-5', content: [], usage: { input_tokens: input, output_tokens: 7, cache_creation_input_tokens: 3, cache_read_input_tokens: 11 } } })}\n`,
    );
  };
  // Default ~/.claude/projects transcript.
  const defaultClaude = join(home, '.claude');
  writeSession(join(defaultClaude, 'projects', '-w-profile-job'), 's-default', 100, 'acct-default');
  // Unshared cswap session profile under ~/.claude-swap-backup/sessions/<profile>/projects.
  writeSession(join(home, '.claude-swap-backup', 'sessions', '2-slot', 'projects', '-w-profile-job'), 's-profile', 250, 'acct-slot-2');
  // Shared cswap session profile whose projects is a symlink to ~/.claude/projects: must not double-count s-default.
  mkdirSync(join(home, '.claude-swap-backup', 'sessions', '3-shared'), { recursive: true });
  symlinkSync(join(defaultClaude, 'projects'), join(home, '.claude-swap-backup', 'sessions', '3-shared', 'projects'));
  // Symlinked profile directory pointing outside: must be ignored.
  writeSession(join(root, 'outside-profile', 'projects', '-w-profile-job'), 's-outside', 999, 'acct-outside');
  symlinkSync(join(root, 'outside-profile'), join(home, '.claude-swap-backup', 'sessions', '4-link'));

  const r = spawn(ON, ['--agent', 'claude', '--worktree', '/w/profile-job'], { HOME: home, CLAUDE_CONFIG_DIR: defaultClaude, XDG_STATE_HOME: join(root, 'state'), XDG_DATA_HOME: join(root, 'data') });
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  assert.equal(report.sessions, 2);
  assert.deepEqual(
    report.tokens.map((t) => [t.session, t.input_tokens, t.output_tokens, t.cache_creation_input_tokens, t.cache_read_input_tokens, typeof t.account === 'string' && t.account.length > 0]),
    [
      ['s-default', 100, 7, 3, 11, true],
      ['s-profile', 250, 7, 3, 11, true],
    ],
  );
  assert.notEqual(report.tokens[0].account, report.tokens[1].account);

  // Linux XDG_DATA_HOME/claude-swap/sessions/<profile>/projects is scanned when absolute; relative XDG_DATA_HOME falls back to ~/.local/share.
  const xdgData = join(root, 'xdg-data');
  const xdgProj = join(xdgData, 'claude-swap', 'sessions', '5-linux', 'projects');
  const defaultShareProj = join(home, '.local', 'share', 'claude-swap', 'sessions', '6-default-share', 'projects');
  mkdirSync(xdgProj, { recursive: true });
  mkdirSync(defaultShareProj, { recursive: true });
  const linuxAbs = claudeProjects({ HOME: home, CLAUDE_CONFIG_DIR: defaultClaude, XDG_STATE_HOME: join(root, 'state'), XDG_DATA_HOME: xdgData }, 'linux');
  assert.ok(linuxAbs.includes(xdgProj), linuxAbs.join(', '));
  assert.ok(linuxAbs.includes(join(home, '.claude-swap-backup', 'sessions', '2-slot', 'projects')));
  assert.ok(!linuxAbs.includes(join(home, '.claude-swap-backup', 'sessions', '3-shared', 'projects')));
  assert.ok(!linuxAbs.includes(join(home, '.claude-swap-backup', 'sessions', '4-link', 'projects')));
  const linuxRel = claudeProjects({ HOME: home, CLAUDE_CONFIG_DIR: defaultClaude, XDG_STATE_HOME: join(root, 'state'), XDG_DATA_HOME: 'relative/path' }, 'linux');
  assert.ok(linuxRel.includes(defaultShareProj), linuxRel.join(', '));
  assert.ok(!linuxRel.includes(xdgProj));
  // A symlink loop at a cswap sessions root is skipped rather than aborting the scan.
  const loopHome = join(root, 'loop-home');
  mkdirSync(join(loopHome, '.claude-swap-backup'), { recursive: true });
  symlinkSync(join(loopHome, '.claude-swap-backup', 'sessions'), join(loopHome, '.claude-swap-backup', 'sessions'));
  assert.deepEqual(claudeProjects({ HOME: loopHome, CLAUDE_CONFIG_DIR: defaultClaude, XDG_STATE_HOME: join(root, 'state'), XDG_DATA_HOME: join(root, 'no-data') }, 'darwin'), [join(defaultClaude, 'projects')]);
});
