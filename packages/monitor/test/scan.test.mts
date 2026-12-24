import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { initRepo } from '../../shared/test/git-repo.mts';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import type { ContextRows } from '../src/context.mts';
import { type Group, pluginOf } from '../src/scan/groups.mts';
import type { Telemetry } from '../src/scan/otel.mts';
import type { CallRow, Tokens, Usage } from '../src/scan/usage.mts';

type Report = { groups?: Group[]; telemetry?: Telemetry[]; since: string | null; files: number; sessions: number; skipped_lines: number; skipped_folders: string[]; usage: (Usage & { repo: string | null; plugin: string | null; mcp_server?: string; cost_usd: number | null; estimated: boolean })[]; calls: CallRow[]; tokens: (Tokens & { repo: string | null; reviewer: boolean; cost_usd: number | null; estimated: boolean })[] } & ContextRows;
const reportOf = (stdout: string) => JSON.parse(stdout) as Report;

const SCRIPT = fileURLToPath(new URL('../src/scan.mts', import.meta.url));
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
const monitor = (on: boolean) => {
  const home = mkdtempSync(join(tmpdir(), 'scan-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ monitor: { scripts: on } }));
  return home;
};
const ON = monitor(true);
const spawn = (home: string, args: string[], env: NodeJS.ProcessEnv = {}) => spawnSync(process.execPath, [SCRIPT, '--since', 'all', '--json', ...args], { env: { ...process.env, CLAUDE_CONFIG_DIR: FIXTURES, CODEX_HOME: join(FIXTURES, 'codex'), HOME, XDG_CONFIG_HOME: home, XDG_STATE_HOME: join(HOME, 'state'), XDG_DATA_HOME: join(HOME, 'data'), ...env }, encoding: 'utf8', timeout: 60_000 });
const scan = (...args: string[]) => {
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
test('scan: an unreadable transcript folder is named after the first line, which the watcher logs', () => {
  const profile = mkdtempSync(join(tmpdir(), 'scan-ann@example.com-'));
  writeFileSync(join(profile, 'projects'), '');
  const r = spawn(ON, [], { CLAUDE_CONFIG_DIR: profile });
  assert.equal(r.status, 1);
  assert.equal(r.stderr.split('\n')[0], 'scan: a file or folder of the sessions could not be read (ENOTDIR, scandir):');
});
const rows = (report: Report) => ({
  usage: report.usage.map((r) => `${r.agent} ${r.project} ${r.session} ${r.day} ${r.kind} ${r.name} ${r.count} ${r.errors}`),
  tokens: report.tokens.map((r) => `${r.agent} ${r.project} ${r.session} ${r.day} ${r.model}${r.subagent ? ' subagent' : ''} ${r.input_tokens} ${r.output_tokens} ${r.cache_creation_input_tokens} ${r.cache_read_input_tokens}`),
});

test('scan: counts tools, skills, subagents, errors and tokens per agent, project, session and day, with subagent transcripts in their session as subagent rows', () => {
  const { stdout } = scan();
  const report = reportOf(stdout);
  const ROWS = ['usage', 'calls', 'tokens', 'schema_version', 'startup', 'cache_rewrites', 'tool_results', 'inventories'];
  const head = Object.fromEntries(Object.entries(report).filter(([key]) => !ROWS.includes(key)));
  assert.deepEqual(head, { since: null, files: 7, sessions: 4, skipped_lines: 2, skipped_folders: [] });
  assert.deepEqual(rows(report), {
    usage: [
      `antigravity ${GAMMA} 2026-12-04 skill research 1 0`,
      `antigravity ${GAMMA} 2026-12-04 subagent cedarloom-review 1 0`,
      `antigravity ${GAMMA} 2026-12-04 tool invoke_subagent 1 0`,
      `antigravity ${GAMMA} 2026-12-04 tool read_file 1 0`,
      `antigravity ${GAMMA} 2026-12-04 tool run_command 1 1`,
      `claude ${ALPHA} 2026-11-30 skill cedarloom-skills:kaizen 1 0`,
      `claude ${ALPHA} 2026-11-30 skill cedarloom-skills:spec 1 0`,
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
  const allowed = ['schema_version', 'since', 'files', 'sessions', 'skipped_lines', 'skipped_folders', 'usage', 'calls', 'tokens', 'agent', 'project', 'repo', 'session', 'day', 'kind', 'name', 'count', 'errors', 'repeats', 'ci_waits', 'last_used', 'model', 'account', 'subagent', 'subagent_type', 'reviewer', 'input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'startup', 'cache_rewrites', 'tool_results', 'role', 'resend', 'flagged', 'cause', 'largest', 'total', 'inventories', 'inventory', 'wall_ms', 'plugin', 'mcp_server', 'cost_usd', 'estimated'];
  const keys = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap(keys) : value && typeof value === 'object' ? Object.entries(value).flatMap(([k, v]) => [k, ...keys(v)]) : []);
  assert.deepEqual([...new Set(keys(reportOf(stdout)))].filter((k) => !allowed.includes(k)), []);
});

test('scan: --hash-projects labels a project with a short hash of its folder name, and --project selects by name or label', () => {
  assert.deepEqual(rows(reportOf(scan('--project', 'BETA', '--hash-projects').stdout)).usage, ['claude eed55abbd0ec 22222222-2222-4222-8222-222222222222 2026-12-02 tool Bash 1 1']);
  assert.deepEqual(rows(reportOf(scan('--project', 'eed55abbd0ec', '--hash-projects').stdout)).usage, ['claude eed55abbd0ec 22222222-2222-4222-8222-222222222222 2026-12-02 tool Bash 1 1']);
});

test('scan: --agent keeps the sessions of one agent', () => {
  assert.deepEqual(rows(reportOf(scan('--agent', 'codex').stdout)), {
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
  const transcript = (cwd: string, session: string) => {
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
  const repos = reportOf(r.stdout).tokens.map((t) => `${t.session} ${t.repo}`);
  assert.deepEqual(repos, ['clone-a acme/widget', 'clone-b acme/widget', 'solo-job local/solo']);
});

test('scan: --worktree keeps the sessions of one working folder, their tokens per account its session-owner records name, hashed', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-worktree-'));
  const transcript = (cwd: string, lines: object[], session = 's1') => {
    const folder = join(root, 'claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${session}.jsonl`), lines.map((l) => `${JSON.stringify({ cwd, timestamp: '2026-12-02T08:00:00.000Z', ...l })}\n`).join(''));
  };
  const reply = (id: string, input: number) => ({ type: 'assistant', message: { id, model: 'claude-opus-5-5', content: [], usage: { input_tokens: input, output_tokens: 1 } } });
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
  assert.deepEqual(reportOf(r.stdout).tokens.map((t) => `${t.agent} ${t.account} ${t.input_tokens}`), ['claude ba36a4edd92d 10', 'claude e19576827aa4 50', 'claude e19576827aa4 5']);
});

test('scan reads sandboxed job sessions', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-sandbox-'));
  const home = (job: string) => join(root, 'state', 'cedarloom', 'session', 'plain', job, 'home');
  const session = (folder: string, id: string) => {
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
    const report = reportOf(r.stdout);
    assert.deepEqual([report.files, report.sessions, report.tokens.map((t) => `${t.session} ${t.input_tokens}`)], [1, 1, ['s1 10']]);
  }
});

test('scan reads container Codex job sessions', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-codex-job-'));
  const sessions = (job: string) => join(root, 'state', 'cedarloom', 'session', 'plain', job, 'home', '.codex', 'sessions');
  const rollout = (folder: string, id: string) => {
    mkdirSync(join(folder, '2026', '12', '02'), { recursive: true });
    writeFileSync(join(folder, '2026', '12', '02', `rollout-${id}.jsonl`), [{ type: 'session_meta', payload: { id, cwd: '/w/job-1' } }, { type: 'token_usage_record', payload: { model: 'gpt-x', response_id: `r-${id}`, usage: { input_tokens: 10, output_tokens: 1 } } }].map((l) => `${JSON.stringify({ timestamp: '2026-12-02T08:00:00.000Z', ...l })}\n`).join(''));
  };
  rollout(sessions('job-1'), 'c1');
  // A link a worker planted out of its job counts nothing.
  rollout(join(root, 'outside'), 'c2');
  mkdirSync(join(sessions('job-2'), '..'), { recursive: true });
  symlinkSync(join(root, 'outside'), sessions('job-2'));
  const r = spawn(ON, ['--agent', 'codex', '--since', '2026-12-01'], { CODEX_HOME: join(root, 'none'), XDG_STATE_HOME: join(root, 'state') });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(reportOf(r.stdout).tokens.map((t) => `${t.session} ${t.input_tokens}`), ['c1 10']);
});

test('scan reads container Antigravity job sessions', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-agy-job-'));
  const job = (id: string) => join(root, 'state', 'cedarloom', 'session', 'plain', id);
  const cli = (id: string) => join(job(id), 'home', '.gemini', 'antigravity-cli');
  const conversation = (folder: string, id: string) => {
    mkdirSync(join(folder, 'brain', id, '.system_generated', 'logs'), { recursive: true });
    writeFileSync(join(folder, 'brain', id, '.system_generated', 'logs', 'transcript_full.jsonl'), `${JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: '2026-12-02T08:00:00Z', model: 'gemini-x', input_tokens: 10, output_tokens: 1, tool_calls: [] })}\n`);
  };
  conversation(cli('job-1'), 'a1');
  writeFileSync(join(job('job-1'), 'job.json'), JSON.stringify({ worktree: '/w/job-1' }));
  // The worker's own conversation database names another workspace: the host's job record names the project.
  mkdirSync(join(cli('job-1'), 'conversations'));
  const conv = new DatabaseSync(join(cli('job-1'), 'conversations', 'a1.db'));
  conv.exec('CREATE TABLE trajectory_metadata_blob (id text, data blob)');
  conv.prepare("INSERT INTO trajectory_metadata_blob VALUES ('main', ?)").run(Buffer.concat([Buffer.from([0x0a, 0x11]), Buffer.from('file:///w/planted')]));
  conv.close();
  // Links a worker planted out of its job count nothing: its whole folder, or one conversation's logs.
  conversation(join(root, 'outside'), 'a2');
  mkdirSync(join(cli('job-2'), '..'), { recursive: true });
  symlinkSync(join(root, 'outside'), cli('job-2'));
  mkdirSync(join(cli('job-3'), 'brain', 'a3'), { recursive: true });
  symlinkSync(join(root, 'outside', 'brain', 'a2', '.system_generated'), join(cli('job-3'), 'brain', 'a3', '.system_generated'));
  const r = spawn(ON, ['--agent', 'antigravity', '--since', '2026-12-01'], { HOME: join(root, 'none'), XDG_STATE_HOME: join(root, 'state') });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(reportOf(r.stdout).tokens.map((t) => `${t.project} ${t.session} ${t.input_tokens}`), ['-w-job-1 a1 10']);
});

test('scan: --temp keeps the sessions below the temporary folder as reviewer rows, their subagents too, on any agent, beside those of --worktree and --agent', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-temp-'));
  const transcript = (cwd: string, input: number, session: string, sub = '') => {
    const folder = join(root, 'claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), sub);
    mkdirSync(folder, { recursive: true });
    const file = join(folder, `${sub ? 'agent-1' : session}.jsonl`);
    writeFileSync(file, `${JSON.stringify({ cwd, timestamp: '2026-12-02T08:00:00.000Z', type: 'assistant', message: { id: `m-${session}-${input}`, model: 'claude-opus-5-5', content: [], usage: { input_tokens: input, output_tokens: 1 } } })}\n`);
    return file;
  };
  const old = (file: string) => utimesSync(file, new Date('2026-11-01T00:00:00Z'), new Date('2026-11-01T00:00:00Z'));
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
  const rollout = (id: string, cwd: string, input: number) => [{ type: 'session_meta', payload: { id, cwd } }, { type: 'token_usage_record', payload: { model: 'gpt-x', response_id: `r-${id}`, usage: { input_tokens: input, output_tokens: 1 } } }].map((l) => `${JSON.stringify({ timestamp: '2026-12-02T08:00:00.000Z', ...l })}\n`).join('');
  writeFileSync(join(codex, 'rollout-1.jsonl'), rollout('c1', '/w/tmp-r/rev2', 30));
  writeFileSync(join(codex, 'rollout-2.jsonl'), rollout('c2', '/w/job-r', 50));
  const r = spawn(ON, ['--since', '2026-12-01', '--worktree', '/w/job-r', '--temp', '/w/tmp-r/', '--agent', 'claude'], { CLAUDE_CONFIG_DIR: join(root, 'claude'), CODEX_HOME: join(root, 'codex') });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(reportOf(r.stdout).tokens.map((t) => `${t.agent} ${t.session} ${t.subagent} ${t.reviewer} ${t.input_tokens}`), ['claude s1 false false 10', 'claude s2 false true 20', 'claude s2 true true 5', 'claude s5 true true 9', 'codex c1 false true 30']);
});

test('scan ci wait: a foreground call that watches CI counts from its call to its result, a running one up to the scan; a background call or command, a quoted mention and a subagent\'s call count none', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-ci-'));
  const folder = join(root, 'claude', 'projects', '-w-job-c');
  mkdirSync(join(folder, 's1', 'subagents'), { recursive: true });
  const call = (id: string, at: string, command: string, background?: boolean) => ({ cwd: '/w/job-c', timestamp: at, type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command, ...(background ? { run_in_background: true } : {}) } }] } });
  const result = (id: string, at: string) => ({ cwd: '/w/job-c', timestamp: at, type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'MARKER' }] } });
  const write = (file: string, lines: object[]) => writeFileSync(file, lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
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
  const usage = reportOf(r.stdout).usage;
  assert.deepEqual(usage.filter((u) => u.session === 's1').map((u) => [u.day, u.name, u.count, u.ci_waits]), [['2026-12-02', 'Bash', 7, [['2026-12-02T08:00:00.000Z', '2026-12-02T08:03:00.000Z'], ['2026-12-02T08:10:00.000Z', '2026-12-02T08:12:30.000Z']]]]);
  const [from, to] = usage.find((u) => u.session === 's2')!.ci_waits![0]!;
  assert.equal(from, started.toISOString());
  assert.ok(Date.parse(to) >= before && Date.parse(to) <= after, to);
  assert.doesNotMatch(r.stdout, /MARKER|gh |watch/);
});

test('scan: profile session tokens: counts the transcripts in the folders the accounts provider named without double-counting shared symlinks or following symlinked profiles', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-profile-'));
  const home = join(root, 'home');
  const writeSession = (folder: string, id: string, input: number, accountUuid: string) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, `${id}.jsonl`),
      `${JSON.stringify({ type: 'assistant', cwd: '/w/profile-job', accountUuid, timestamp: '2026-12-02T08:00:00.000Z', message: { id: `m-${id}`, model: 'claude-opus-5-5', content: [], usage: { input_tokens: input, output_tokens: 7, cache_creation_input_tokens: 3, cache_read_input_tokens: 11 } } })}\n`,
    );
  };
  // Default ~/.claude/projects transcript.
  const defaultClaude = join(home, '.claude');
  writeSession(join(defaultClaude, 'projects', '-w-profile-job'), 's-default', 100, 'acct-default');
  // What the accounts provider pool/acc named last: a folder of session profiles, and one that is a link, which is skipped.
  const profiles = join(home, 'pool', 'sessions'), state = join(root, 'state', 'cedarloom');
  mkdirSync(profiles, { recursive: true });
  mkdirSync(state, { recursive: true });
  symlinkSync(join(root, 'elsewhere'), join(home, 'linked'));
  writeSession(join(root, 'elsewhere', '5-linked', 'projects', '-w-profile-job'), 's-linked', 999, 'acct-linked');
  writeFileSync(join(state, 'account-profiles.json'), JSON.stringify({ claude: { provider: 'pool/acc', folders: [profiles, join(home, 'linked')] } }));
  // A session profile with its own projects folder.
  writeSession(join(profiles, '2-slot', 'projects', '-w-profile-job'), 's-profile', 250, 'acct-slot-2');
  // A shared session profile whose projects is a symlink to ~/.claude/projects: must not double-count s-default.
  mkdirSync(join(profiles, '3-shared'), { recursive: true });
  symlinkSync(join(defaultClaude, 'projects'), join(profiles, '3-shared', 'projects'));
  // Symlinked profile directory pointing outside: must be ignored.
  writeSession(join(root, 'outside-profile', 'projects', '-w-profile-job'), 's-outside', 999, 'acct-outside');
  symlinkSync(join(root, 'outside-profile'), join(profiles, '4-link'));

  const r = spawn(ON, ['--agent', 'claude', '--worktree', '/w/profile-job'], { HOME: home, CLAUDE_CONFIG_DIR: defaultClaude, XDG_STATE_HOME: join(root, 'state') });
  assert.equal(r.status, 0, r.stderr);
  const report = reportOf(r.stdout);
  assert.equal(report.sessions, 2);
  assert.deepEqual(
    report.tokens.map((t) => [t.session, t.input_tokens, t.output_tokens, t.cache_creation_input_tokens, t.cache_read_input_tokens, typeof t.account === 'string' && t.account.length > 0]),
    [
      ['s-default', 100, 7, 3, 11, true],
      ['s-profile', 250, 7, 3, 11, true],
    ],
  );
  assert.notEqual(report.tokens[0]!.account, report.tokens[1]!.account);
  assert.deepEqual(report.skipped_folders, ['not a real folder']);
});

test('report call tokens: attributes tool turn splits, subagent transcripts and active skill turns across agents', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-call-tokens-'));
  const jsonl = (items: object[]) => items.map((e) => `${JSON.stringify(e)}\n`).join('');
  // Claude: multi-line turn splits across 2 tool calls; subagents matched by toolUseResult.agentId and .meta.json;
  // skill stays active until the next skill load or a real user prompt.
  const claudeDir = join(root, 'claude', 'projects', '-w-alpha');
  mkdirSync(join(claudeDir, 's1', 'subagents'), { recursive: true });
  writeFileSync(join(claudeDir, 's1.jsonl'), jsonl([
    { type: 'user', timestamp: '2026-12-01T08:00:00.000Z', message: { role: 'user', content: '<command-name>/deploy</command-name>' } },
    { type: 'user', isMeta: true, timestamp: '2026-12-01T08:00:01.000Z', message: { role: 'user', content: [{ type: 'text', text: 'Base directory for this skill: /p/skills/deploy' }] } },
    { type: 'assistant', timestamp: '2026-12-01T08:01:00.000Z', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'thinking', thinking: 't' }], usage: { input_tokens: 101, output_tokens: 11, cache_creation_input_tokens: 5, cache_read_input_tokens: 201 } } },
    { type: 'assistant', timestamp: '2026-12-01T08:01:01.000Z', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls' } }], usage: { input_tokens: 101, output_tokens: 11, cache_creation_input_tokens: 5, cache_read_input_tokens: 201 } } },
    { type: 'assistant', timestamp: '2026-12-01T08:01:02.000Z', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu2', name: 'Read', input: { file_path: '/p/skills/tdd/SKILL.md' } }], usage: { input_tokens: 101, output_tokens: 11, cache_creation_input_tokens: 5, cache_read_input_tokens: 201 } } },
    { type: 'user', timestamp: '2026-12-01T08:01:03.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' }, { type: 'tool_result', tool_use_id: 'tu2', content: 'ok' }] } },
    { type: 'assistant', timestamp: '2026-12-01T08:02:00.000Z', message: { id: 'm2', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu3', name: 'Agent', input: { subagent_type: 'Explore' } }, { type: 'tool_use', id: 'tu4', name: 'Agent', input: { subagent_type: 'Review' } }], usage: { input_tokens: 40, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 100 } } },
    { type: 'user', timestamp: '2026-12-01T08:02:30.000Z', toolUseResult: { agentId: 'a1' }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu3', content: 'done' }] } },
    { type: 'user', timestamp: '2026-12-01T08:02:31.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu4', content: 'done' }] } },
    { type: 'user', timestamp: '2026-12-01T08:03:00.000Z', message: { role: 'user', content: 'next prompt' } },
    { type: 'assistant', timestamp: '2026-12-01T08:04:00.000Z', message: { id: 'm3', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu5', name: 'Bash', input: { command: 'pwd' } }], usage: { input_tokens: 10, output_tokens: 4, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
  ]));
  writeFileSync(join(claudeDir, 's1', 'subagents', 'agent-a1.jsonl'), jsonl([
    { type: 'assistant', isSidechain: true, timestamp: '2026-12-01T08:02:10.000Z', message: { id: 'ms1', model: 'claude-haiku-5', content: [{ type: 'tool_use', id: 'tus1', name: 'Grep', input: { pattern: 'x' } }], usage: { input_tokens: 30, output_tokens: 6, cache_creation_input_tokens: 2, cache_read_input_tokens: 50 } } },
  ]));
  writeFileSync(join(claudeDir, 's1', 'subagents', 'agent-a2.meta.json'), JSON.stringify({ agentType: 'Review', toolUseId: 'tu4' }));
  writeFileSync(join(claudeDir, 's1', 'subagents', 'agent-a2.jsonl'), jsonl([
    { type: 'assistant', isSidechain: true, timestamp: '2026-12-01T08:02:11.000Z', message: { id: 'ms2', model: 'claude-haiku-5', content: [], usage: { input_tokens: 12, output_tokens: 3, cache_creation_input_tokens: 0, cache_read_input_tokens: 10 } } },
  ]));
  // Codex: tool calls before token_usage_record, subagent rollout with agent_role.
  const codexDir = join(root, 'codex', 'sessions', '2026', '12', '01');
  mkdirSync(codexDir, { recursive: true });
  writeFileSync(join(codexDir, 'rollout-1.jsonl'), jsonl([
    { timestamp: '2026-12-01T09:00:00Z', type: 'session_meta', payload: { id: 'c1', cwd: '/w/alpha' } },
    { timestamp: '2026-12-01T09:00:01Z', type: 'response_item', payload: { type: 'custom_tool_call', call_id: 'cc1', name: 'exec', input: 'ls' } },
    { timestamp: '2026-12-01T09:00:02Z', type: 'response_item', payload: { type: 'function_call', call_id: 'cc2', name: 'spawn_agent', arguments: '{"agent_type":"reviewer"}' } },
    { timestamp: '2026-12-01T09:00:03Z', type: 'token_usage_record', payload: { response_id: 'r1', model: 'gpt-6.2-sol', usage: { input_tokens: 90, cached_input_tokens: 40, cache_write_input_tokens: 10, output_tokens: 9 } } },
  ]));
  writeFileSync(join(codexDir, 'rollout-2.jsonl'), jsonl([
    { timestamp: '2026-12-01T09:00:04Z', type: 'session_meta', payload: { id: 'c2', cwd: '/w/alpha', source: { subagent: { thread_spawn: { parent_thread_id: 'c1', agent_role: 'reviewer' } } } } },
    { timestamp: '2026-12-01T09:00:05Z', type: 'token_usage_record', payload: { response_id: 'r2', model: 'gpt-6.2-sol', usage: { input_tokens: 25, cached_input_tokens: 5, cache_write_input_tokens: 0, output_tokens: 4 } } },
  ]));
  // Antigravity: PLANNER_RESPONSE split and child subagent conversation linked by conversationId.
  const ag = join(root, '.gemini', 'antigravity-cli');
  mkdirSync(join(ag, 'brain', 'ag-parent', '.system_generated', 'logs'), { recursive: true });
  mkdirSync(join(ag, 'brain', 'ag-child', '.system_generated', 'logs'), { recursive: true });
  mkdirSync(join(ag, 'conversations'), { recursive: true });
  for (const id of ['ag-parent', 'ag-child']) {
    const conv = new DatabaseSync(join(ag, 'conversations', `${id}.db`));
    conv.exec('CREATE TABLE trajectory_metadata_blob (id text, data blob)');
    conv.prepare("INSERT INTO trajectory_metadata_blob VALUES ('main', ?)").run(Buffer.concat([Buffer.from([0x0a, 0x0f]), Buffer.from('file:///w/alpha')]));
    conv.close();
  }
  writeFileSync(join(ag, 'brain', 'ag-parent', '.system_generated', 'logs', 'transcript_full.jsonl'), jsonl([
    { type: 'PLANNER_RESPONSE', created_at: '2026-12-01T10:00:00Z', model: 'gemini-4-neon-high', input_tokens: 15, output_tokens: 5, cache_read_tokens: 60, tool_calls: [{ name: 'invoke_subagent', args: { TypeName: 'research' } }] },
    { type: 'GENERIC', status: 'DONE', created_at: '2026-12-01T10:00:01Z', content: '  "conversationId": "ag-child",' },
  ]));
  writeFileSync(join(ag, 'brain', 'ag-child', '.system_generated', 'logs', 'transcript_full.jsonl'), jsonl([
    { type: 'PLANNER_RESPONSE', created_at: '2026-12-01T10:00:02Z', model: 'gemini-4-neon-high', input_tokens: 80, output_tokens: 14, cache_read_tokens: 120, tool_calls: [] },
  ]));
  const r = spawn(ON, [], { CLAUDE_CONFIG_DIR: join(root, 'claude'), CODEX_HOME: join(root, 'codex'), HOME: root });
  assert.equal(r.status, 0, r.stderr);
  const { calls } = reportOf(r.stdout);
  const by = (agent: string, kind: string, n: string) => {
    const row = calls.find((c) => c.agent === agent && c.kind === kind && c.name === n);
    assert.ok(row, `${agent} ${kind} ${n} missing`);
    return [row.input_tokens, row.output_tokens, row.cache_creation_input_tokens, row.cache_read_input_tokens];
  };
  assert.deepEqual(by('claude', 'tool', 'Bash'), [61, 10, 3, 101]);
  assert.deepEqual(by('claude', 'tool', 'Read'), [50, 5, 2, 100]);
  assert.deepEqual(by('claude', 'tool', 'Agent'), [40, 10, 0, 100]);
  assert.deepEqual(by('claude', 'tool', 'Grep'), [30, 6, 2, 50]);
  assert.deepEqual(by('claude', 'subagent', 'Explore'), [30, 6, 2, 50]);
  assert.deepEqual(by('claude', 'subagent', 'Review'), [12, 3, 0, 10]);
  assert.deepEqual(by('claude', 'skill', 'deploy'), [101, 11, 5, 201]);
  assert.deepEqual(by('claude', 'skill', 'tdd'), [40, 10, 0, 100]);
  assert.deepEqual(by('codex', 'tool', 'exec'), [20, 5, 5, 20]);
  assert.deepEqual(by('codex', 'tool', 'spawn_agent'), [20, 4, 5, 20]);
  assert.deepEqual(by('codex', 'subagent', 'reviewer'), [20, 4, 0, 5]);
  assert.deepEqual(by('antigravity', 'tool', 'invoke_subagent'), [15, 5, 0, 60]);
  assert.deepEqual(by('antigravity', 'subagent', 'research'), [80, 14, 0, 120]);
});

test('report call tokens: skips matched or unclosed Claude windows, isolates skipped Codex turns, ignores failed skills and splits multi-day Codex spawns', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-call-edge-'));
  const jsonl = (items: object[]) => items.map((e) => `${JSON.stringify(e)}\n`).join('');
  const claudeDir = join(root, 'claude', 'projects', '-w-edge');
  mkdirSync(join(claudeDir, 's1', 'subagents'), { recursive: true });
  writeFileSync(join(claudeDir, 's1.jsonl'), jsonl([
    { type: 'user', timestamp: '2026-12-01T08:00:00.000Z', message: { role: 'user', content: '<command-name>/alpha</command-name>' } },
    { type: 'user', isMeta: true, timestamp: '2026-12-01T08:00:01.000Z', message: { role: 'user', content: [{ type: 'text', text: 'Base directory for this skill: /p/skills/alpha' }] } },
    { type: 'assistant', timestamp: '2026-12-01T08:01:01.000Z', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls' } }], usage: { input_tokens: 101, output_tokens: 11, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
    { type: 'assistant', timestamp: '2026-12-01T08:01:02.000Z', message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu2', name: 'Read', input: { file_path: '/p/skills/broken/SKILL.md' } }], usage: { input_tokens: 101, output_tokens: 11, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
    { type: 'user', timestamp: '2026-12-01T08:01:03.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' }, { type: 'tool_result', tool_use_id: 'tu2', is_error: true, content: 'missing' }] } },
    { type: 'assistant', timestamp: '2026-12-01T08:02:00.000Z', message: { id: 'm2', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu3', name: 'Skill', input: { skill: 'tpyo' } }], usage: { input_tokens: 20, output_tokens: 4, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
    { type: 'user', timestamp: '2026-12-01T08:02:01.000Z', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu3', is_error: true, content: 'unknown skill' }] } },
    // Explore matched by agentId (7 tokens) + compaction sidechain (300 tokens) inside its window; Plan has no tool_result (unclosed).
    { type: 'assistant', timestamp: '2026-12-01T08:03:00.000Z', message: { id: 'm3', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu4', name: 'Agent', input: { subagent_type: 'Explore' } }], usage: { input_tokens: 10, output_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
    { type: 'user', timestamp: '2026-12-01T08:03:30.000Z', toolUseResult: { agentId: 'e1' }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu4', content: 'done' }] } },
    { type: 'assistant', timestamp: '2026-12-01T08:04:00.000Z', message: { id: 'm4', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu5', name: 'Agent', input: { subagent_type: 'Plan' } }], usage: { input_tokens: 10, output_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
    // Empty matched by agentId with a zero-token transcript: a compaction sidechain inside its window must not attach to it.
    { type: 'assistant', timestamp: '2026-12-01T08:05:00.000Z', message: { id: 'm5', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'tu6', name: 'Agent', input: { subagent_type: 'Empty' } }], usage: { input_tokens: 10, output_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
    { type: 'user', timestamp: '2026-12-01T08:05:30.000Z', toolUseResult: { agentId: 'empty1' }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu6', content: 'stopped' }] } },
  ]));
  // Earlier timestamp than agent-e1 so pass order is tested too: must not steal Explore's spawn.
  writeFileSync(join(claudeDir, 's1', 'subagents', 'agent-acompact.jsonl'), jsonl([
    { type: 'assistant', isSidechain: true, timestamp: '2026-12-01T08:03:01.000Z', message: { id: 'mc1', model: 'claude-haiku-5', content: [], usage: { input_tokens: 300, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
  ]));
  writeFileSync(join(claudeDir, 's1', 'subagents', 'agent-e1.jsonl'), jsonl([
    { type: 'assistant', isSidechain: true, timestamp: '2026-12-01T08:03:05.000Z', message: { id: 'me1', model: 'claude-haiku-5', content: [], usage: { input_tokens: 7, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
  ]));
  // Sidechain after unclosed Plan spawn: must not attach to Plan.
  writeFileSync(join(claudeDir, 's1', 'subagents', 'agent-stray.jsonl'), jsonl([
    { type: 'assistant', isSidechain: true, timestamp: '2026-12-01T08:04:05.000Z', message: { id: 'ms9', model: 'claude-haiku-5', content: [], usage: { input_tokens: 50, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
  ]));
  writeFileSync(join(claudeDir, 's1', 'subagents', 'agent-empty1.jsonl'), jsonl([
    { type: 'assistant', isSidechain: true, timestamp: '2026-12-01T08:05:05.000Z', message: { id: 'me0', model: '<synthetic>', content: [] } },
  ]));
  writeFileSync(join(claudeDir, 's1', 'subagents', 'agent-acompact2.jsonl'), jsonl([
    { type: 'assistant', isSidechain: true, timestamp: '2026-12-01T08:05:10.000Z', message: { id: 'mc2', model: 'claude-haiku-5', content: [], usage: { input_tokens: 150, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
  ]));
  // Codex: skipped usage record (no model) resets pendingTools; failed skill output clears skill; multi-day spawns keep per-day tokens.
  const codexDir = join(root, 'codex', 'sessions', '2026', '12', '01');
  mkdirSync(codexDir, { recursive: true });
  writeFileSync(join(codexDir, 'rollout-1.jsonl'), jsonl([
    { timestamp: '2026-12-01T09:00:00Z', type: 'session_meta', payload: { id: 'c1', cwd: '/w/edge' } },
    { timestamp: '2026-12-01T09:00:01Z', type: 'response_item', payload: { type: 'custom_tool_call', call_id: 'cx1', name: 'toolA', input: 'cat /p/skills/badcodex/SKILL.md' } },
    { timestamp: '2026-12-01T09:00:02Z', type: 'token_usage_record', payload: { response_id: 'r0', usage: { input_tokens: 50, output_tokens: 5 } } },
    { timestamp: '2026-12-01T09:00:03Z', type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'cx1', output: [{ text: 'Script failed' }] } },
    { timestamp: '2026-12-01T09:00:04Z', type: 'response_item', payload: { type: 'custom_tool_call', call_id: 'cx2', name: 'toolC', input: 'ls' } },
    { timestamp: '2026-12-01T09:00:05Z', type: 'token_usage_record', payload: { response_id: 'r1', model: 'gpt-6.2-sol', usage: { input_tokens: 100, output_tokens: 10 } } },
    { timestamp: '2026-12-01T09:01:00Z', type: 'response_item', payload: { type: 'function_call', call_id: 'cc1', name: 'spawn_agent', arguments: '{"agent_type":"reviewer"}' } },
    { timestamp: '2026-12-01T09:02:00Z', type: 'response_item', payload: { type: 'function_call', call_id: 'cc3', name: 'spawn_agent', arguments: '{"agent_type":"tied"}' } },
    { timestamp: '2026-12-01T09:02:00Z', type: 'response_item', payload: { type: 'function_call', call_id: 'cc4', name: 'spawn_agent', arguments: '{"agent_type":"tied"}' } },
    { timestamp: '2026-12-02T09:01:00Z', type: 'response_item', payload: { type: 'function_call', call_id: 'cc2', name: 'spawn_agent', arguments: '{"agent_type":"reviewer"}' } },
  ]));
  writeFileSync(join(codexDir, 'rollout-2.jsonl'), jsonl([
    { timestamp: '2026-12-01T09:01:02Z', type: 'session_meta', payload: { id: 'c2', cwd: '/w/edge', source: { subagent: { thread_spawn: { parent_thread_id: 'c1', agent_role: 'reviewer' } } } } },
    { timestamp: '2026-12-01T09:01:03Z', type: 'token_usage_record', payload: { response_id: 'r2', model: 'gpt-6.2-sol', usage: { input_tokens: 20, output_tokens: 2 } } },
  ]));
  writeFileSync(join(codexDir, 'rollout-3.jsonl'), jsonl([
    { timestamp: '2026-12-02T09:01:02Z', type: 'session_meta', payload: { id: 'c3', cwd: '/w/edge', source: { subagent: { thread_spawn: { parent_thread_id: 'c1', agent_role: 'reviewer' } } } } },
    { timestamp: '2026-12-02T09:01:03Z', type: 'token_usage_record', payload: { response_id: 'r3', model: 'gpt-6.2-sol', usage: { input_tokens: 30, output_tokens: 3 } } },
  ]));
  // Child rollout whose session_meta precedes all spawns must not attach to a later spawn.
  writeFileSync(join(codexDir, 'rollout-4.jsonl'), jsonl([
    { timestamp: '2026-11-30T09:00:00Z', type: 'session_meta', payload: { id: 'c4', cwd: '/w/edge', source: { subagent: { thread_spawn: { parent_thread_id: 'c1', agent_role: 'reviewer' } } } } },
    { timestamp: '2026-12-02T09:05:00Z', type: 'token_usage_record', payload: { response_id: 'r4', model: 'gpt-6.2-sol', usage: { input_tokens: 40, output_tokens: 4 } } },
  ]));
  // Two children for two Codex spawns of the same role at the same timestamp both attribute to that role's row.
  writeFileSync(join(codexDir, 'rollout-5.jsonl'), jsonl([
    { timestamp: '2026-12-01T09:02:01Z', type: 'session_meta', payload: { id: 'c5', cwd: '/w/edge', source: { subagent: { thread_spawn: { parent_thread_id: 'c1', agent_role: 'tied' } } } } },
    { timestamp: '2026-12-01T09:02:02Z', type: 'token_usage_record', payload: { response_id: 'r5', model: 'gpt-6.2-sol', usage: { input_tokens: 40, output_tokens: 4 } } },
  ]));
  writeFileSync(join(codexDir, 'rollout-6.jsonl'), jsonl([
    { timestamp: '2026-12-01T09:02:01Z', type: 'session_meta', payload: { id: 'c6', cwd: '/w/edge', source: { subagent: { thread_spawn: { parent_thread_id: 'c1', agent_role: 'tied' } } } } },
    { timestamp: '2026-12-01T09:02:02Z', type: 'token_usage_record', payload: { response_id: 'r6', model: 'gpt-6.2-sol', usage: { input_tokens: 40, output_tokens: 4 } } },
  ]));
  // Two Codex skill loads promoted before both fail: the usage after them goes to the skill the user named, not to a failed load.
  writeFileSync(join(codexDir, 'rollout-7.jsonl'), jsonl([
    { timestamp: '2026-12-01T11:00:00Z', type: 'session_meta', payload: { id: 'c7', cwd: '/w/edge' } },
    { timestamp: '2026-12-01T11:00:01Z', type: 'response_item', payload: { type: 'message', role: 'user', id: 'u7', content: [{ text: '<skill><name>named</name>' }] } },
    { timestamp: '2026-12-01T11:00:02Z', type: 'response_item', payload: { type: 'custom_tool_call', call_id: 'ca7', name: 'toolD', input: 'cat /p/skills/faila/SKILL.md' } },
    { timestamp: '2026-12-01T11:00:03Z', type: 'token_usage_record', payload: { response_id: 'r7a', usage: { input_tokens: 5, output_tokens: 1 } } },
    { timestamp: '2026-12-01T11:00:04Z', type: 'response_item', payload: { type: 'custom_tool_call', call_id: 'cb7', name: 'toolD', input: 'cat /p/skills/failb/SKILL.md' } },
    { timestamp: '2026-12-01T11:00:05Z', type: 'token_usage_record', payload: { response_id: 'r7b', usage: { input_tokens: 5, output_tokens: 1 } } },
    { timestamp: '2026-12-01T11:00:06Z', type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'ca7', output: [{ text: 'Script failed' }] } },
    { timestamp: '2026-12-01T11:00:07Z', type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'cb7', output: [{ text: 'Script failed' }] } },
    { timestamp: '2026-12-01T11:00:08Z', type: 'token_usage_record', payload: { response_id: 'r7c', model: 'gpt-6.2-sol', usage: { input_tokens: 60, output_tokens: 6 } } },
  ]));
  const ag = join(root, '.gemini', 'antigravity-cli');
  mkdirSync(join(ag, 'brain', 'ag1', '.system_generated', 'logs'), { recursive: true });
  mkdirSync(join(ag, 'conversations'), { recursive: true });
  const conv = new DatabaseSync(join(ag, 'conversations', 'ag1.db'));
  conv.exec('CREATE TABLE trajectory_metadata_blob (id text, data blob)');
  conv.prepare("INSERT INTO trajectory_metadata_blob VALUES ('main', ?)").run(Buffer.concat([Buffer.from([0x0a, 0x0e]), Buffer.from('file:///w/edge')]));
  conv.close();
  writeFileSync(join(ag, 'brain', 'ag1', '.system_generated', 'logs', 'transcript_full.jsonl'), jsonl([
    { type: 'PLANNER_RESPONSE', created_at: '2026-12-01T10:00:00Z', model: 'gemini-4-neon-high', input_tokens: 10, output_tokens: 2, tool_calls: [{ name: 'read_file', args: { Path: '/p/skills/good/SKILL.md' } }] },
    { type: 'GENERIC', status: 'DONE', created_at: '2026-12-01T10:00:01Z', content: 'ok' },
    { type: 'PLANNER_RESPONSE', created_at: '2026-12-01T10:00:02Z', model: 'gemini-4-neon-high', input_tokens: 12, output_tokens: 3, tool_calls: [{ name: 'read_file', args: { Path: '/p/skills/bad/SKILL.md' } }] },
    { type: 'GENERIC', status: 'ERROR', created_at: '2026-12-01T10:00:03Z', content: 'enoent' },
    { type: 'CHECKPOINT', created_at: '2026-12-01T10:00:04Z', input_tokens: 99, output_tokens: 9 },
    { type: 'PLANNER_RESPONSE', created_at: '2026-12-01T10:00:05Z', model: 'gemini-4-neon-high', input_tokens: 14, output_tokens: 4, tool_calls: [] },
  ]));
  const env = { CLAUDE_CONFIG_DIR: join(root, 'claude'), CODEX_HOME: join(root, 'codex'), HOME: root };
  // Mid-turn cutoff: Read keeps its 50-token share even though Bash (08:01:01) is before --since.
  const cut = spawn(ON, ['--since', '2026-12-01T08:01:02.000Z'], env);
  assert.equal(cut.status, 0, cut.stderr);
  const cutRead = reportOf(cut.stdout).calls.find((c) => c.agent === 'claude' && c.name === 'Read')!;
  assert.deepEqual([cutRead.input_tokens, cutRead.output_tokens], [50, 5]);
  // Full run: matched/unclosed Claude spawns, skipped Codex turn, failed skills, checkpoint and multi-day Codex spawns.
  const full = spawn(ON, [], env);
  assert.equal(full.status, 0, full.stderr);
  const report = reportOf(full.stdout);
  // A checkpoint's 99 tokens are in the groups too.
  assert.deepEqual(reportOf(spawn(ON, ['--agent', 'antigravity', '--by', 'model'], env).stdout).groups!.map((g) => [g.name, g.input_tokens]), [['gemini-4-neon-high', 135]]);
  const callInput = (agent: string, kind: string, n: string) => report.calls.find((c) => c.agent === agent && c.kind === kind && c.name === n)?.input_tokens;
  assert.equal(callInput('claude', 'skill', 'alpha'), 151);
  assert.equal(callInput('claude', 'skill', 'broken'), 0);
  assert.equal(callInput('claude', 'skill', 'tpyo'), 0);
  assert.equal(callInput('claude', 'subagent', 'Explore'), 7);
  assert.equal(callInput('claude', 'subagent', 'Plan'), 0);
  assert.equal(callInput('claude', 'subagent', 'Empty'), 0);
  assert.equal(callInput('codex', 'tool', 'toolA'), 0);
  assert.equal(callInput('codex', 'tool', 'toolC'), 100);
  assert.equal(callInput('codex', 'skill', 'badcodex'), 0);
  assert.deepEqual(['named', 'faila', 'failb'].map((n) => callInput('codex', 'skill', n)), [60, 0, 0]);
  assert.equal(callInput('codex', 'subagent', 'tied'), 80);
  assert.equal(callInput('antigravity', 'skill', 'good'), 26);
  assert.equal(callInput('antigravity', 'skill', 'bad'), 0);
  const codexDays = report.usage.filter((u) => u.agent === 'codex' && u.kind === 'subagent' && u.name === 'reviewer').map((u) => [u.day, u.input_tokens]);
  assert.deepEqual(codexDays, [['2026-12-01', 20], ['2026-12-02', 30]]);
});

test('report call sessions: counts distinct sessions across days and reports latest last_used time', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-call-sessions-'));
  const jsonl = (items: object[]) => items.map((e) => `${JSON.stringify(e)}\n`).join('');
  const claudeDir = join(root, 'claude', 'projects', '-w-beta');
  mkdirSync(claudeDir, { recursive: true });
  const call = (id: string, ts: string, tool: string) => ({ type: 'assistant', timestamp: ts, message: { id, model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: `tu-${id}`, name: tool, input: {} }], usage: { input_tokens: 10, output_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } });
  writeFileSync(join(claudeDir, 's1.jsonl'), jsonl([
    call('m1', '2026-12-01T10:00:00.000Z', 'Bash'),
    call('m2', '2026-12-02T11:30:00.000Z', 'Bash'),
    call('m3', '2026-12-01T10:05:00.000Z', 'Read'),
  ]));
  writeFileSync(join(claudeDir, 's2.jsonl'), jsonl([
    call('m4', '2026-12-03T15:45:00.000Z', 'Bash'),
  ]));
  const r = spawn(ON, [], { CLAUDE_CONFIG_DIR: join(root, 'claude'), CODEX_HOME: join(root, 'none'), HOME: root });
  assert.equal(r.status, 0, r.stderr);
  const { calls } = reportOf(r.stdout);
  assert.deepEqual(
    calls.map(({ kind, name: n, count, sessions, last_used }) => ({ kind, name: n, count, sessions, last_used })),
    [
      { kind: 'tool', name: 'Bash', count: 3, sessions: 2, last_used: '2026-12-03T15:45:00.000Z' },
      { kind: 'tool', name: 'Read', count: 1, sessions: 1, last_used: '2026-12-01T10:05:00.000Z' },
    ],
  );
});

// A Claude Code assistant line of one model call: its id, time, model, prompt tokens (uncached input, cache write, cache read) and content.
const turn = (id: string, at: string, model: string, [input, write, read]: [number, number, number], content: object[] = [], extra: object = {}) => ({ cwd: '/w/r', timestamp: at, type: 'assistant', message: { id, model, content, usage: { input_tokens: input, output_tokens: 5, cache_creation_input_tokens: write, cache_read_input_tokens: read, ...extra } } });
const jsonl = (items: object[]) => items.map((e) => `${JSON.stringify(e)}\n`).join('');

test('scan startup context: each group gets its median first prompt, its calls and resend floor, a group at twice its agent\'s other groups is flagged, and the largest tool results per tool', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-startup-'));
  const session = (project: string, id: string, startup: number, calls: number, content: object[] = []) => {
    mkdirSync(join(root, 'projects', project), { recursive: true });
    writeFileSync(join(root, 'projects', project, `${id}.jsonl`), jsonl(Array.from({ length: calls }, (_, i) => turn(`${id}-${i}`, `2026-12-02T08:0${i}:00.000Z`, 'claude-opus-5-5', i ? [10, 0, startup] : [10, startup - 10, 0], i ? [] : content))));
  };
  session('-w-a', 's1', 1000, 2, [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: 'x' } }]);
  session('-w-a', 's2', 3000, 3);
  session('-w-b', 's3', 1000, 1);
  session('-w-c', 's4', 5000, 2);
  writeFileSync(join(root, 'projects', '-w-a', 's1.jsonl'), jsonl([{ cwd: '/w/r', timestamp: '2026-12-02T08:00:30.000Z', type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'r1', content: 'MARKER'.repeat(10) }] } }]), { flag: 'a' });
  const r = spawn(ON, [], { CLAUDE_CONFIG_DIR: root });
  assert.equal(r.status, 0, r.stderr);
  const report = reportOf(r.stdout);
  assert.deepEqual(report.startup.filter((s) => s.agent === 'claude').map((s) => [s.project, s.role, s.sessions, s.tokens, s.calls, s.resend, s.flagged]), [
    ['-w-a', 'session', 2, 2000, 5, 11000, false],
    ['-w-b', 'session', 1, 1000, 1, 1000, false],
    ['-w-c', 'session', 1, 5000, 2, 10000, true],
  ]);
  assert.deepEqual(report.tool_results.filter((t) => t.agent === 'claude'), [{ agent: 'claude', name: 'Read', count: 1, largest: 60, total: 60 }]);
  assert.doesNotMatch(r.stdout, /MARKER/);
});

test('scan cache rewrites: a call that writes more than half its prompt again counts under its cause: an expired cache, a CI wait, a model switch, a compaction or a prefix change', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-rewrites-'));
  mkdirSync(join(root, 'projects', '-w-r'), { recursive: true });
  const at = (m: number) => `2026-12-02T08:${String(m).padStart(2, '0')}:00.000Z`;
  writeFileSync(join(root, 'projects', '-w-r', 's1.jsonl'), jsonl([
    turn('m0', at(0), 'claude-opus-5-5', [0, 1000, 0]),
    turn('m1', at(6), 'claude-opus-5-5', [0, 900, 100]),
    turn('m2', at(7), 'claude-sonnet-5-5', [0, 800, 200]),
    { cwd: '/w/r', timestamp: at(8), type: 'user', isCompactSummary: true, message: { content: 'summary' } },
    turn('m3', at(8), 'claude-sonnet-5-5', [0, 700, 300]),
    turn('m4', at(9), 'claude-sonnet-5-5', [0, 600, 400]),
    turn('m5', at(10), 'claude-sonnet-5-5', [0, 100, 900], [{ type: 'tool_use', id: 'w1', name: 'Bash', input: { command: 'gh run watch 7' } }]),
    { cwd: '/w/r', timestamp: at(20), type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'ok' }] } },
    turn('m6', at(21), 'claude-sonnet-5-5', [0, 900, 100]),
    // A one-hour cache write keeps the cache through a 30-minute gap, so the next rewrite is no expiry.
    turn('m7', at(22), 'claude-sonnet-5-5', [0, 100, 900], [], { cache_creation: { ephemeral_1h_input_tokens: 100 } }),
    turn('m8', at(52), 'claude-sonnet-5-5', [0, 550, 450]),
  ]));
  const r = spawn(ON, [], { CLAUDE_CONFIG_DIR: root });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(reportOf(r.stdout).cache_rewrites.filter((c) => c.agent === 'claude').map((c) => [c.cause, c.count, c.tokens]), [['ci-wait', 1, 900], ['compaction', 1, 700], ['expired', 1, 900], ['model', 1, 800], ['prefix', 2, 1150]]);
});

test('scan: reference reads: a read of a skill\'s references file counts for that file on each agent, by a read tool or a shell command, and no other file or part of the path does', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-references-'));
  const claude = (id: string, name: string, input: object) => ({ type: 'assistant', cwd: '/w/alpha', timestamp: '2026-12-01T08:00:00.000Z', message: { id: `m-${id}`, content: [{ type: 'tool_use', id, name, input }] } });
  const files: [string, object[]][] = [
    [join(root, 'claude', 'projects', '-w-alpha', 's1.jsonl'), [
      claude('t1', 'Read', { file_path: '/p/MARKER/skills/x/references/a.md' }),
      claude('t2', 'Bash', { command: 'cat /p/skills/x/references/a.md |\nhead\nskills/x/references/b.md' }),
      claude('t3', 'Read', { file_path: '/p/skills/x/references/gone.md' }),
      { type: 'user', timestamp: '2026-12-01T08:00:01.000Z', message: { content: [{ type: 'tool_result', tool_use_id: 't3', is_error: true, content: 'no such file' }] } },
      claude('t4', 'Read', { file_path: '/p/docs/references/c.md' }),
      claude('t5', 'Read', { file_path: '/p/skills/x/notes/d.md' }),
      claude('t7', 'Grep', { pattern: 'x', path: '/p/skills/x/references/f.md' }),
      claude('t6', 'Write', { file_path: '/p/skills/x/references/e.md', content: '' }),
    ]],
    [join(root, 'codex', 'sessions', '2026', '12', '01', 'rollout-1.jsonl'), [
      { timestamp: '2026-12-01T09:00:00Z', type: 'session_meta', payload: { id: 'c1', cwd: '/w/alpha' } },
      { timestamp: '2026-12-01T09:00:01Z', type: 'response_item', payload: { type: 'function_call', call_id: 'cc1', name: 'exec', arguments: JSON.stringify({ cmd: "sed -n 1,80p '/p/skills/x/references/a.md'" }) } },
    ]],
    [join(root, '.gemini', 'antigravity-cli', 'brain', 'ag1', '.system_generated', 'logs', 'transcript_full.jsonl'), [
      { type: 'PLANNER_RESPONSE', created_at: '2026-12-01T10:00:00Z', tool_calls: [{ name: 'read_file', args: { Path: '/p/skills/x/references/a.md' } }] },
    ]],
  ];
  for (const [file, lines] of files) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  }
  const r = spawn(ON, [], { CLAUDE_CONFIG_DIR: join(root, 'claude'), CODEX_HOME: join(root, 'codex'), HOME: root });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(reportOf(r.stdout).calls.filter((c) => c.kind === 'reference').map((c) => [c.agent, c.name, c.count, c.errors]), [
    ['antigravity', 'x/a.md', 1, 0],
    ['claude', 'x/a.md', 2, 0],
    ['claude', 'x/b.md', 1, 0],
    ['claude', 'x/f.md', 1, 0],
    ['claude', 'x/gone.md', 1, 1],
    ['codex', 'x/a.md', 1, 0],
  ]);
  assert.doesNotMatch(r.stdout, /MARKER/);
});

test('scan opencode: counts the tools, skills, subagents, times and tokens of its database, a child session for its parent', () => {
  const root = mkdtempSync(join(tmpdir(), 'scan-opencode-'));
  mkdirSync(join(root, 'data', 'opencode'), { recursive: true });
  const oc = new DatabaseSync(join(root, 'data', 'opencode', 'opencode.db'));
  oc.exec('CREATE TABLE session (id text, parent_id text, directory text); CREATE TABLE message (id text, session_id text, time_created integer, data text); CREATE TABLE part (id text, message_id text, session_id text, time_created integer, data text)');
  const T = Date.parse('2026-12-05T10:00:00.000Z');
  oc.prepare('INSERT INTO session VALUES (?, ?, ?)').run('ses_a', null, '/w/alpha');
  oc.prepare('INSERT INTO session VALUES (?, ?, ?)').run('ses_b', 'ses_a', '/w/alpha');
  const message = (id: string, session: string, at: number, data: object, parts: object[] = []) => {
    oc.prepare('INSERT INTO message VALUES (?, ?, ?, ?)').run(id, session, T + at, JSON.stringify(data));
    for (const [i, part] of parts.entries()) oc.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?)').run(`${id}-${i}`, id, session, T + at + i, JSON.stringify(part));
  };
  const said = (agent: string, input: number, output: number, reasoning: number, read: number, write: number) => ({ role: 'assistant', agent, modelID: 'vendor/model-1', tokens: { input, output, reasoning, cache: { read, write } } });
  const tool = (called: string, input: object, start: number, end: number, more: object = {}) => ({ type: 'tool', tool: called, callID: `c-${start}`, state: { status: 'completed', input, output: 'MARKER', time: { start: T + start, end: T + end }, ...more } });
  message('m1', 'ses_a', 0, { role: 'user', agent: 'build' }, [{ type: 'text', text: 'MARKER' }]);
  message('m2', 'ses_a', 1000, said('build', 10, 4, 1, 100, 0), [tool('skill', { name: 'tdd' }, 2000, 3000)]);
  message('m3', 'ses_a', 4000, said('build', 21, 6, 0, 200, 3), [tool('task', { subagent_type: 'explore', prompt: 'MARKER' }, 5000, 9000, { metadata: { sessionId: 'ses_b' } }), tool('bash', { command: 'MARKER' }, 5000, 5500, { status: 'error' })]);
  message('n1', 'ses_b', 6000, { role: 'user', agent: 'explore' });
  message('n2', 'ses_b', 6500, said('explore', 7, 2, 0, 50, 0));
  // The subagent resumed by a second call.
  message('m4', 'ses_a', 20_000, said('build', 0, 0, 0, 0, 0), [tool('task', { subagent_type: 'explore' }, 20_000, 21_000, { metadata: { sessionId: 'ses_b' } })]);
  message('n3', 'ses_b', 20_500, said('explore', 0, 0, 0, 0, 0));
  oc.close();

  const r = spawn(ON, ['--agent', 'opencode'], { XDG_DATA_HOME: join(root, 'data') });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /MARKER|\/w\//);
  const report = reportOf(r.stdout);
  assert.deepEqual(rows(report), {
    usage: [
      'opencode -w-alpha ses_a 2026-12-05 skill tdd 1 0',
      'opencode -w-alpha ses_a 2026-12-05 subagent explore 2 0',
      'opencode -w-alpha ses_a 2026-12-05 tool bash 1 1',
      'opencode -w-alpha ses_a 2026-12-05 tool skill 1 0',
      'opencode -w-alpha ses_a 2026-12-05 tool task 2 0',
    ],
    tokens: ['opencode -w-alpha ses_a 2026-12-05 vendor/model-1 31 11 3 300', 'opencode -w-alpha ses_a 2026-12-05 vendor/model-1 subagent 7 2 0 50'],
  });
  assert.deepEqual(report.usage.map((u) => [u.name, u.wall_ms, u.input_tokens, u.output_tokens]), [['tdd', 18_000, 21, 6], ['explore', 5000, 7, 2], ['bash', 500, 10, 3], ['skill', 1000, 10, 5], ['task', 5000, 11, 3]]);
});

// A Claude Code session with a skill, an MCP tool and a background subagent of plugins, and one skill of its own.
function pluginSession() {
  const root = mkdtempSync(join(tmpdir(), 'scan-plugin-'));
  const project = join(root, 'claude', 'projects', '-w-alpha'), state = join(root, 'state', 'cedarloom');
  mkdirSync(join(project, 's1', 'subagents'), { recursive: true });
  mkdirSync(join(state, 'inventories'), { recursive: true });
  const jsonl = (items: object[]) => items.map((e) => `${JSON.stringify(e)}\n`).join('');
  const at = (time: string) => `2026-12-01T${time}.000Z`;
  const use = (id: string, called: string, input: object) => ({ type: 'tool_use', id, name: called, input });
  const turn = (time: string, id: string, input_tokens: number, content: object[] = []) => ({ type: 'assistant', timestamp: at(time), message: { id, model: 'claude-opus-5-5', content, usage: { input_tokens, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } });
  const result = (time: string, id: string, more: object = {}) => ({ type: 'user', timestamp: at(time), ...more, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } });
  writeFileSync(join(project, 's1.jsonl'), jsonl([
    turn('08:00:00', 'm1', 100, [use('t1', 'Skill', { skill: 'kit:plan' })]),
    result('08:00:02', 't1'),
    turn('08:00:10', 'm2', 40, [use('t2', 'mcp__plugin_kit_notes__search', {}), use('t3', 'mcp__wiki__read', {})]),
    result('08:00:13', 't2'),
    result('08:00:17', 't3'),
    turn('08:00:20', 'm3', 10, [use('t4', 'Agent', { subagent_type: 'scan' })]),
    result('08:00:21', 't4', { toolUseResult: { agentId: 'a1' } }),
    // The wait for the next prompt is no skill's time, whatever else is recorded with it.
    { type: 'queue-operation', operation: 'enqueue', timestamp: at('08:59:58') },
    { type: 'queue-operation', operation: 'dequeue', timestamp: at('08:59:59') },
    { type: 'user', timestamp: at('09:00:00'), message: { role: 'user', content: 'next' } },
    turn('09:00:01', 'm4', 5, [use('t5', 'Skill', { skill: 'own' })]),
    result('09:00:02', 't5'),
    turn('09:00:06', 'm5', 3),
  ]));
  writeFileSync(join(project, 's1', 'subagents', 'agent-a1.jsonl'), jsonl([turn('08:00:22', 'n1', 30), turn('08:01:20', 'n2', 12)]));
  const item = (name: string, plugin: string | null) => ({ name, source: 'user', plugin, version: null });
  writeFileSync(join(state, 'inventories', 'abcdefabcdef.json'), JSON.stringify({ schema_version: 1, host: {}, plugins: [{ name: 'kit' }, { name: 'eyes' }], skills: [item('own', null)], agents: [item('scan', 'eyes')], hooks: [], mcp_servers: [{ name: 'wiki', plugin: 'eyes' }], unread: [] }));
  writeFileSync(join(state, 'sessions.jsonl'), jsonl([{ session: 's1', repo: null, inventory: 'abcdefabcdef' }]));
  return { root, env: { CLAUDE_CONFIG_DIR: join(root, 'claude'), XDG_STATE_HOME: join(root, 'state') } };
}

test('scan attribution: each skill, subagent and MCP tool names its plugin and its time', () => {
  const { env } = pluginSession();
  const r = spawn(ON, ['--agent', 'claude'], env);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(reportOf(r.stdout).usage.map((u) => [u.kind, u.name, u.plugin, u.mcp_server, u.wall_ms]), [
    ['skill', 'kit:plan', 'kit', undefined, 19_000],
    ['skill', 'own', null, undefined, 4000],
    ['subagent', 'scan', 'eyes', undefined, 60_000],
    ['tool', 'Agent', null, undefined, 1000],
    ['tool', 'Skill', null, undefined, 3000],
    ['tool', 'mcp__plugin_kit_notes__search', 'kit', 'plugin_kit_notes', 3000],
    ['tool', 'mcp__wiki__read', 'eyes', 'wiki', 7000],
  ]);
});

// A line of the collector's file exporter: one record per event, its attributes as OTLP JSON has them.
const exported = (events: Record<string, string | number>[]) => JSON.stringify({ resourceLogs: [{ resource: {}, scopeLogs: [{ scope: { name: 'com.anthropic.claude_code.events' }, logRecords: events.map((e) => ({ body: { stringValue: '' }, attributes: Object.entries(e).map(([key, v]) => ({ key, value: typeof v === 'string' ? { stringValue: v } : Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v } })) })) }] }] });

test('scan otel: a session\'s model requests replace its estimate with their tokens, cost and attribution, and no other session\'s', () => {
  const { root, env } = pluginSession();
  const project = join(root, 'claude', 'projects', '-w-app');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 's2.jsonl'), `${JSON.stringify({ type: 'assistant', timestamp: '2026-12-01T12:00:00Z', message: { id: 'other', model: 'claude-opus-5-5', usage: { input_tokens: 7, output_tokens: 1 }, content: [] } })}\n`);
  const at = (n: number, event: string, more: Record<string, string | number>) => ({ 'event.name': event, 'event.sequence': n, 'event.timestamp': `2026-12-01T10:00:0${n}.000Z`, 'session.id': 's1', ...more });
  const request = (n: number, cost_usd: number, input_tokens: number, more: Record<string, string>) => at(n, 'api_request', { model: 'claude-opus-5-5', cost_usd, duration_ms: 1000 * n, input_tokens, output_tokens: 10, cache_read_tokens: 0, cache_creation_tokens: 0, ...more });
  const requests = [request(1, 0.5, 300, { 'skill.name': 'kit:plan', 'plugin.name': 'kit' }), request(2, 0.25, 100, { 'mcp_server.name': 'wiki', 'mcp_tool.name': 'read' }), request(3, 1, 200, { 'agent.name': 'scan' })];
  mkdirSync(join(root, 'state', 'cedarloom', 'otel'), { recursive: true });
  const events = join(root, 'state', 'cedarloom', 'otel', 'events.jsonl');
  // The third line repeats the first, as a retried export does; the last session has a request fewer than its transcript.
  writeFileSync(events, [exported(requests), exported([at(4, 'plugin_loaded', { 'plugin.name': 'kit' }), at(5, 'hook_execution_complete', { total_duration_ms: 40 })]), exported(requests), exported([{ ...request(1, 9, 1, {}), 'session.id': 's2', output_tokens: 1 }]), 'no json', '[1]', ''].join('\n'));
  const r = spawn(ON, ['--agent', 'claude'], env);
  assert.equal(r.status, 0, r.stderr);
  const report = reportOf(r.stdout);
  assert.deepEqual(report.tokens.map((t) => [t.session, t.subagent_type, t.input_tokens, t.output_tokens, t.cost_usd, t.estimated]), [
    ['s1', undefined, 400, 20, 0.75, false],
    ['s1', 'scan', 200, 10, 1, false],
    ['s2', undefined, 7, 1, null, true],
  ]);
  assert.deepEqual(report.usage.filter((u) => u.kind !== 'tool' || u.mcp_server).map((u) => [u.name, u.plugin, u.count, u.input_tokens, u.cost_usd, u.estimated]), [
    ['kit:plan', 'kit', 1, 300, 0.5, false],
    ['own', null, 1, 0, 0, false],
    ['scan', 'eyes', 1, 200, 1, false],
    ['mcp__plugin_kit_notes__search', 'kit', 1, 0, 0, false],
    ['mcp__wiki__read', 'eyes', 1, 100, 0.25, false],
  ]);
  assert.deepEqual(report.telemetry!.map((t) => [t.session, t.requests, t.request_ms, t.cost_usd, t.hooks, t.hook_ms, t.plugins]), [['s1', 3, 6000, 1.75, 1, 40, ['kit']], ['s2', 1, 1000, 9, 0, 0, []]]);
  const by = reportOf(spawn(ON, ['--agent', 'claude', '--by', 'plugin'], env).stdout).groups!;
  assert.deepEqual(by.map((g) => [g.name, g.input_tokens, g.cost_usd]), [['eyes', 300, 1.25], ['kit', 300, 0.5], [null, 7, null]]);
});

test('scan attribution: an MCP tool of a plugin with an underscore in its name is that plugin\'s, and none of an unknown one', () => {
  const setup = (...names: string[]) => ({ plugins: names.map((name) => ({ name, marketplace: null, scope: 'user' as const, version: null, enabled: true })), skills: [], agents: [], mcp_servers: [] });
  assert.equal(pluginOf('claude', 'tool', 'mcp__plugin_my_tools_notes__search', setup('my', 'my_tools')), 'my_tools');
  assert.equal(pluginOf('claude', 'tool', 'mcp__plugin_foo_notes__search', setup('kit')), null);
  assert.equal(pluginOf('claude', 'tool', 'mcp__plugin_foo_notes__search', undefined), 'foo');
});

test('scan --by: the tokens of the groups sum to the session\'s, each token in one group', () => {
  const { env } = pluginSession();
  const by = (group: string) => {
    const r = spawn(ON, ['--agent', 'claude', '--by', group], env);
    assert.equal(r.status, 0, r.stderr);
    return reportOf(r.stdout).groups!.map((g) => [g.name, g.input_tokens, g.wall_ms]);
  };
  // 200 tokens in all: 158 of the session, 42 of its subagent.
  assert.deepEqual(by('model'), [['claude-opus-5-5', 200, null]]);
  assert.deepEqual(by('inventory'), [['abcdefabcdef', 200, 14_000]]);
  assert.deepEqual(by('skill'), [[null, 147, null], ['kit:plan', 50, 19_000], ['own', 3, 4000]]);
  assert.deepEqual(by('subagent'), [[null, 158, null], ['scan', 42, 60_000]]);
  assert.deepEqual(by('mcp'), [[null, 160, null], ['plugin_kit_notes', 20, 3000], ['wiki', 20, 7000]]);
  assert.deepEqual(by('plugin'), [[null, 108, null], ['eyes', 62, 67_000], ['kit', 30, 22_000]]);
  const refused = spawn(ON, ['--by', 'tool'], env);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /^scan: --by takes plugin, skill, subagent, mcp, model, account, inventory, not tool$/m);
});
