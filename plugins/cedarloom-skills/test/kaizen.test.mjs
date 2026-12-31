import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { GIT, gitOptions, NO_FSMONITOR } from '../lib/git.mts';
import { MISHAP_HOSTS } from '../lib/mishap-hosts.mts';
import { answering, fakeCli } from './fake-cli.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SKILL_DIR = join(ROOT, 'skills/kaizen');
const MISHAP = join(SKILL_DIR, 'scripts/mishap.mts');
const { version: VERSION } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const HOOK = join(ROOT, 'hooks/mishap-hook.mts');

function standaloneEnv(root, extra = {}) {
  const emptyBin = join(root, 'empty-bin');
  mkdirSync(emptyBin, { recursive: true });
  return {
    HOME: join(root, 'home'),
    PATH: emptyBin,
    // What Windows needs to find and start a batch file.
    ...(process.env.PATHEXT ? { PATHEXT: process.env.PATHEXT, COMSPEC: process.env.COMSPEC } : {}),
    XDG_STATE_HOME: join(root, 'state'),
    XDG_CONFIG_HOME: join(root, 'config'),
    CLAUDE_CONFIG_DIR: join(root, 'claude'),
    CODEX_HOME: join(root, 'codex'),
    ANTIGRAVITY_HOME: join(root, 'antigravity'),
    ...extra,
  };
}

test('each host starts the hook, in the default shell of the system where it uses one, and the command it names runs there', () => {
  const root = mkdtempSync(join(tmpdir(), 'kaizen-hosts-'));
  try {
    const options = { env: standaloneEnv(root, { PATH: dirname(process.execPath) }), input: '{}', encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL', windowsHide: true };
    const claude = MISHAP_HOSTS.claude.hooks.hooks.SessionStart[0].hooks[0];
    // Codex fills in ${PLUGIN_ROOT} itself and starts the hook in the session's folder; Antigravity starts it in the plugin's.
    const codex = MISHAP_HOSTS.codex.hooks.hooks.SessionStart[0].hooks[0].command.replaceAll('${PLUGIN_ROOT}', ROOT);
    const antigravity = MISHAP_HOSTS.antigravity.hooks['cedarloom-skills'].SessionStart[0].command;
    // Copilot sets PLUGIN_ROOT for a plugin's hook; the cedarloom plugin starts the script itself in OpenCode.
    const copilot = MISHAP_HOSTS.copilot.hooks.hooks.sessionStart[0].bash;
    for (const r of [
      spawnSync(claude.command, claude.args.map((arg) => arg.replaceAll('${CLAUDE_PLUGIN_ROOT}', ROOT)), { ...options, cwd: root }),
      spawnSync(codex, { ...options, cwd: root, shell: true }),
      spawnSync(antigravity, { ...options, cwd: ROOT, shell: true }),
      spawnSync(copilot, { ...options, env: { ...options.env, PLUGIN_ROOT: ROOT }, cwd: root, shell: '/bin/bash' }),
      spawnSync(process.execPath, [HOOK, '--agent', 'opencode'], { ...options, cwd: root }),
    ]) {
      assert.equal(r.status, 0, r.stderr);
      const reply = JSON.parse(r.stdout);
      const line = reply.hookSpecificOutput?.additionalContext ?? reply.additionalContext ?? reply.injectSteps[0].systemMessage.systemMessage;
      const list = spawnSync(/`(node "[^"\\]+" list)`/.exec(line)[1], { ...options, cwd: root, shell: true });
      assert.equal(list.status, 0, list.stderr);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('mishap.mts add/list/top/status work standalone without cedarloom on PATH', () => {
  const root = mkdtempSync(join(tmpdir(), 'kaizen-mishap-'));
  try {
    const env = standaloneEnv(root);
    const run = (cwd, ...args) => spawnSync(process.execPath, [MISHAP, ...args], { cwd, env, encoding: 'utf8' });

    // Add a new cause, then append a second Seen line to the same slug.
    const first = run(
      root,
      'add',
      '--slug', 'guard-refuses-heredoc',
      '--kind', 'rule blocked work',
      '--cost', '3 retries',
      '--who', 'builder in repo a',
      '--text', 'The guard refused a heredoc.',
      '--idea', 'Allow quoted heredocs in tests.',
    );
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /^new cause: /);

    const second = run(
      root,
      'add',
      '--slug', 'guard-refuses-heredoc',
      '--cost', '10 minutes',
      '--who', 'reviewer in repo b',
    );
    assert.equal(second.status, 0, second.stderr);
    assert.match(second.stdout, /^seen again: /);

    const folder = join(root, 'state', 'cedarloom', 'mishaps');
    assert.deepEqual(readdirSync(folder), ['guard-refuses-heredoc.md']);
    const date = new Date().toISOString().slice(0, 10);
    assert.equal(
      readFileSync(join(folder, 'guard-refuses-heredoc.md'), 'utf8'),
      `# Guard refuses heredoc\n\n- When: ${date}\n- Who: builder in repo a\n- Kind: rule blocked work\n- Cost: 3 retries\n- Status: new\n\nThe guard refused a heredoc.\n\nIdea: Allow quoted heredocs in tests.\n\n## Seen\n- ${date} (${VERSION}) builder in repo a: 3 retries\n- ${date} (${VERSION}) reviewer in repo b: 10 minutes\n`,
    );

    // Add a second cause with explicit --repo (independent of external git binary).
    const flakyFirst = run(
      root,
      'add',
      '--slug', 'flaky-test',
      '--kind', 'failure',
      '--cost', '1 retry',
      '--who', 'builder',
      '--text', 'A test failed intermittently.',
      '--repo', 'Acme/Widget',
    );
    assert.equal(flakyFirst.status, 0, flakyFirst.stderr);
    const flakySecond = run(root, 'add', '--slug', 'flaky-test', '--cost', '2 retries', '--who', 'builder', '--repo', 'Acme/Widget');
    assert.equal(flakySecond.status, 0, flakySecond.stderr);

    // Also verify default --repo auto-detection from a git clone origin when system git is available.
    if (GIT) {
      const clone = join(root, 'clone');
      mkdirSync(join(clone, 'src'), { recursive: true });
      execFileSync(GIT, [...NO_FSMONITOR, 'init', '-q'], { ...gitOptions(), cwd: clone });
      execFileSync(GIT, [...NO_FSMONITOR, 'remote', 'add', 'origin', 'git@github.com:acme/widget.git'], { ...gitOptions(), cwd: clone });
      const repoAdd = run(
        join(clone, 'src'),
        'add',
        '--slug', 'flaky-test',
        '--cost', '3 retries',
        '--who', 'builder',
      );
      assert.equal(repoAdd.status, 0, repoAdd.stderr);
      const listJson = JSON.parse(run(root, 'list', '--json').stdout);
      const flaky = listJson.causes.find((c) => c.slug === 'flaky-test');
      assert.deepEqual(flaky.places, [
        { date, repo: 'acme/widget' },
        { date, repo: 'acme/widget' },
        { date, repo: 'acme/widget' },
      ]);
    }

    for (const badArgs of [
      ['add', '--slug', 'readme', '--kind', 'failure', '--cost', '1m', '--who', 'a', '--text', 'x'],
      ['add', '--slug', 'bad-repo', '--kind', 'failure', '--cost', '1m', '--who', 'a', '--text', 'x', '--repo', 'a/../c'],
      ['add', '--slug', 'bad-who', '--kind', 'failure', '--cost', '1m', '--who', '[a/b] x', '--text', 'x'],
    ]) {
      const r = run(root, ...badArgs);
      assert.equal(r.status, 1, badArgs.join(' '));
      assert.match(r.stderr, /^mishap: /);
    }

    // Verify top, status transitions, and done keeping accepted date.
    const expectedFlakyCount = GIT ? 3 : 2;
    const topOut = run(root, 'top', '1', '--status', 'new');
    assert.equal(topOut.status, 0, topOut.stderr);
    assert.equal(topOut.stdout, `folder: ${folder}\n${expectedFlakyCount} flaky-test (new)\n`);

    assert.equal(run(root, 'status', 'flaky-test', 'accepted').status, 0);
    assert.match(readFileSync(join(folder, 'flaky-test.md'), 'utf8'), new RegExp(`^- Status: accepted ${date}$`, 'm'));
    assert.equal(run(root, 'status', 'flaky-test', 'done').status, 1);
    assert.equal(run(root, 'status', 'flaky-test', 'done', '0.77.0').status, 0);
    assert.match(readFileSync(join(folder, 'flaky-test.md'), 'utf8'), new RegExp(`^- Status: done ${date} 0\\.77\\.0$`, 'm'));
    assert.equal(run(root, 'status', 'guard-refuses-heredoc', 'done', '0.77.0').status, 1);
    assert.equal(run(root, 'status', 'missing-cause', 'accepted').status, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('mishap.mts keeps the log below an absolute CEDARLOOM_STATE_DIR', () => {
  const root = mkdtempSync(join(tmpdir(), 'kaizen-state-dir-'));
  try {
    const env = standaloneEnv(root, { CEDARLOOM_STATE_DIR: join(root, 'own') });
    const added = spawnSync(process.execPath, [MISHAP, 'add', '--slug', 'own-state', '--kind', 'failure', '--cost', '1 retry', '--who', 'builder', '--text', 'It failed.'], { cwd: root, env, encoding: 'utf8' });
    assert.equal(added.status, 0, added.stderr);
    assert.deepEqual(readdirSync(join(root, 'own', 'mishaps')), ['own-state.md']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('mishap.mts add --date back-dates a Seen line and --once skips an identical one', () => {
  const root = mkdtempSync(join(tmpdir(), 'kaizen-mishap-date-'));
  try {
    const env = standaloneEnv(root);
    const run = (...args) => spawnSync(process.execPath, [MISHAP, 'add', '--slug', 'late-cause', '--cost', '2 retries', '--who', 'watcher', ...args], { cwd: root, env, encoding: 'utf8' });
    const file = join(root, 'state', 'cedarloom', 'mishaps', 'late-cause.md');

    const first = run('--kind', 'failure', '--text', 'It failed.', '--date', '2026-01-02', '--once');
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /^new cause: /);
    assert.equal(run('--date', '2026-01-02', '--once').stdout.split(':')[0], 'already seen');
    assert.equal(run('--date', '2026-01-02').stdout.split(':')[0], 'seen again');
    assert.equal(run('--date', '2026-01-03', '--once').stdout.split(':')[0], 'seen again');
    assert.equal(
      readFileSync(file, 'utf8'),
      `# Late cause\n\n- When: 2026-01-02\n- Who: watcher\n- Kind: failure\n- Cost: 2 retries\n- Status: new\n\nIt failed.\n\n## Seen\n- 2026-01-02 (${VERSION}) watcher: 2 retries\n- 2026-01-02 (${VERSION}) watcher: 2 retries\n- 2026-01-03 (${VERSION}) watcher: 2 retries\n`,
    );

    assert.equal(run('--cost', '2 retries ', '--date', '2026-01-04', '--once').stdout.split(':')[0], 'seen again');
    assert.equal(run('--cost', '2 retries ', '--date', '2026-01-04', '--once').stdout.split(':')[0], 'already seen');

    // A file saved with Windows line endings still holds the line.
    writeFileSync(file, readFileSync(file, 'utf8').replaceAll('\n', '\r\n'));
    assert.equal(run('--cost', '2 retries ', '--date', '2026-01-04', '--once').stdout.split(':')[0], 'already seen');

    for (const date of ['2999-01-01', '2026-02-30', '2026-13-01', '26-1-1']) {
      const refused = run('--date', date);
      assert.equal(refused.status, 1, date);
      assert.match(refused.stderr, /^mishap: --date /);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('mishap.mts list --json enforces privacy allowlist and computes before/after weekly rates', () => {
  const root = mkdtempSync(join(tmpdir(), 'kaizen-list-json-'));
  try {
    const env = standaloneEnv(root);
    const folder = join(root, 'state', 'cedarloom', 'mishaps');
    mkdirSync(folder, { recursive: true });
    const dates = Object.fromEntries([67, 60, 50, 40, 3].map((n) => [n, new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10)]));
    const ago = (d) => dates[d];
    const seen = (days) => days.map((d) => `- ${ago(d)} SECRET-WHO: SECRET-COST`).join('\n');
    writeFileSync(
      join(folder, 'guard-refuses-heredoc.md'),
      `# Guard refuses heredoc\n\n- When: ${ago(67)}\n- Who: SECRET-WHO\n- Kind: rule blocked work\n- Cost: SECRET-COST\n- Status: accepted ${ago(40)}\n\nSECRET-TEXT\n\n## Seen\n${seen([67, 60, 50, 40])}\n`,
    );
    writeFileSync(
      join(folder, 'flaky-test.md'),
      `# Flaky test\n\n- When: ${ago(3)}\n- Who: SECRET-WHO\n- Kind: failure\n- Cost: SECRET-COST\n- Status: new\n\nSECRET-TEXT\n\n## Seen\n${seen([3])}\n`,
    );

    const r = spawnSync(process.execPath, [MISHAP, 'list', '--json'], { cwd: root, env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /SECRET/);
    assert.deepEqual(JSON.parse(r.stdout), {
      schema_version: 1,
      causes: [
        {
          slug: 'guard-refuses-heredoc',
          kind: 'rule blocked work',
          status: 'accepted',
          status_date: ago(40),
          returned: false,
          seen: [ago(67), ago(60), ago(50), ago(40)],
          places: [67, 60, 50, 40].map((d) => ({ date: ago(d), repo: null })),
          seen_per_week_before: 1,
          seen_per_week_after: 0,
        },
        {
          slug: 'flaky-test',
          kind: 'failure',
          status: 'new',
          status_date: null,
          returned: false,
          seen: [ago(3)],
          places: [{ date: ago(3), repo: null }],
        },
      ],
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('mishap.mts lock waits for an active lock and takes over a stale lock', async () => {
  const root = mkdtempSync(join(tmpdir(), 'kaizen-lock-'));
  try {
    const env = standaloneEnv(root);
    const folder = join(root, 'state', 'cedarloom', 'mishaps');
    mkdirSync(folder, { recursive: true });
    const file = join(folder, 'flaky-test.md');
    const before = '# Flaky test\n\n- Kind: failure\n- Status: new\n\nText.\n\n## Seen\n- 2026-11-01 builder: 1 retry\n';
    writeFileSync(file, before);
    const runAsync = (...args) => new Promise((done) => {
      const child = spawn(process.execPath, [MISHAP, ...args], { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (d) => { stderr += d; });
      child.on('close', (status) => done({ status, stderr }));
    });

    writeFileSync(`${file}.lock`, '');
    const runs = [
      runAsync('add', '--slug', 'flaky-test', '--cost', '2 retries', '--who', 'reviewer'),
      runAsync('status', 'flaky-test', 'accepted'),
    ];
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(readFileSync(file, 'utf8'), before);
    rmSync(`${file}.lock`);
    for (const r of await Promise.all(runs)) assert.equal(r.status, 0, r.stderr);
    const today = new Date().toISOString().slice(0, 10);
    assert.equal(
      readFileSync(file, 'utf8'),
      `${before.replace('- Status: new\n', `- Status: accepted ${today}\n`)}- ${today} (${VERSION}) reviewer: 2 retries\n`,
    );
    assert.equal(lstatSync(`${file}.lock`, { throwIfNoEntry: false }), undefined);

    writeFileSync(`${file}.lock`, '');
    utimesSync(`${file}.lock`, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    const late = await runAsync('status', 'flaky-test', 'declined');
    assert.equal(late.status, 0, late.stderr);
    assert.match(readFileSync(file, 'utf8'), new RegExp(`^- Status: declined ${today}$`, 'm'));
    assert.deepEqual(readdirSync(folder), ['flaky-test.md']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('mishap.mts pauses while Windows removes a lock, and gives up on one that stays', () => {
  const root = mkdtempSync(join(tmpdir(), 'kaizen-leaving-'));
  try {
    // The lock answers EPERM for the given number of pauses. Only pauses and reads of the clock move the time on.
    const preload = join(root, 'leaving-lock.mjs');
    writeFileSync(preload, `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const { openSync } = fs;
const start = Date.now();
let now = start;
let pauses = Number(process.env.PAUSES);
Date.now = () => ++now;
Atomics.wait = (_array, _index, _value, ms) => { pauses--; now += ms; return 'timed-out'; };
fs.openSync = (path, ...rest) => {
  if (pauses > 0 && String(path).endsWith('.lock')) throw Object.assign(new Error('EPERM: held'), { code: 'EPERM' });
  return openSync(path, ...rest);
};
syncBuiltinESMExports();
process.on('exit', () => process.stdout.write('\\nwaited ' + (now - start)));
`);
    const add = (pauses) => {
      const r = spawnSync(
        process.execPath,
        ['--import', pathToFileURL(preload).href, MISHAP, 'add', '--slug', 'flaky-test', '--kind', 'failure', '--cost', '1 retry', '--who', 'builder', '--text', 'Text.'],
        { cwd: root, env: standaloneEnv(root, { PAUSES: pauses }), encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL', windowsHide: true },
      );
      return { ...r, waited: Number(r.stdout.match(/waited (\d+)$/)?.[1]) };
    };
    const mishaps = join(root, 'state', 'cedarloom', 'mishaps');

    const lasting = add('Infinity');
    assert.notEqual(lasting.status, 0);
    assert.match(lasting.stderr, /EPERM: held|another mishap\.mts run holds this cause/);
    assert.ok(lasting.waited > 5_000 && lasting.waited < 6_000, `waited ${lasting.waited} ms`);
    assert.deepEqual(readdirSync(mishaps), []);

    const short = add('2');
    assert.equal(short.status, 0, short.stderr);
    assert.deepEqual(readdirSync(mishaps), ['flaky-test.md']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('mishap.mts history summarizes local Claude, Codex and Antigravity transcripts without leaking content', () => {
  const root = mkdtempSync(join(tmpdir(), 'kaizen-history-'));
  try {
    const env = standaloneEnv(root);
    const recentIso = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const olderIso = new Date(Date.now() - 10 * 86_400_000).toISOString();

    // 1. Claude Code transcript (streaming chunks for msg_1 with growing output_tokens, tool call + error, and malformed line)
    const claudeProj = join(env.CLAUDE_CONFIG_DIR, 'projects', '-tmp-demo');
    mkdirSync(claudeProj, { recursive: true });
    writeFileSync(
      join(claudeProj, 'sess-1.jsonl'),
      [
        JSON.stringify({
          type: 'assistant',
          timestamp: recentIso,
          message: {
            id: 'msg_1',
            model: 'claude-sonnet-4-6',
            usage: { input_tokens: 100, output_tokens: 9, cache_creation_input_tokens: 20, cache_read_input_tokens: 30 },
            content: [{ type: 'tool_use', id: 'call_1', name: 'Bash', input: { command: 'SECRET_CMD' } }],
          },
        }),
        JSON.stringify({
          type: 'assistant',
          timestamp: recentIso,
          message: {
            id: 'msg_1',
            model: 'claude-sonnet-4-6',
            usage: { input_tokens: 100, output_tokens: 50, cache_creation_input_tokens: 20, cache_read_input_tokens: 30 },
            content: [{ type: 'tool_use', id: 'call_2', name: 'Read', input: { file_path: '/SECRET/path.txt' } }],
          },
        }),
        JSON.stringify({
          type: 'user',
          timestamp: recentIso,
          message: {
            content: [{ type: 'tool_result', tool_use_id: 'call_1', is_error: true, content: 'SECRET_ERR' }],
          },
        }),
        '{not valid json',
      ].join('\n') + '\n',
    );

    // 2. Codex transcript (one recent event and one 10-day-old event outside 7d window)
    const codexDir = join(env.CODEX_HOME, 'sessions', '2026', '12', '16');
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(
      join(codexDir, 'rollout-1.jsonl'),
      [
        JSON.stringify({ type: 'session_meta', timestamp: recentIso, payload: { id: 'codex-s1', cwd: '/tmp/demo' } }),
        JSON.stringify({
          type: 'token_usage_record',
          timestamp: recentIso,
          payload: {
            model: 'gpt-5',
            response_id: 'resp_1',
            usage: { input_tokens: 500, cached_input_tokens: 100, cache_write_input_tokens: 50, output_tokens: 80 },
          },
        }),
        JSON.stringify({
          type: 'response_item',
          timestamp: recentIso,
          payload: { type: 'function_call', call_id: 'cx_1', name: 'exec_command', arguments: '{"cmd":"SECRET"}' },
        }),
        JSON.stringify({
          type: 'response_item',
          timestamp: recentIso,
          payload: { type: 'function_call_output', call_id: 'cx_1', output: [{ text: 'Script failed: SECRET' }] },
        }),
        JSON.stringify({
          type: 'token_usage_record',
          timestamp: olderIso,
          payload: { model: 'gpt-5', response_id: 'resp_old', usage: { input_tokens: 999, output_tokens: 1 } },
        }),
      ].join('\n') + '\n',
    );

    // 3. Antigravity transcript
    const agyLogs = join(env.ANTIGRAVITY_HOME, 'brain', 'conv-1', '.system_generated', 'logs');
    mkdirSync(agyLogs, { recursive: true });
    writeFileSync(
      join(agyLogs, 'transcript_full.jsonl'),
      [
        JSON.stringify({
          type: 'PLANNER_RESPONSE',
          created_at: recentIso,
          model: 'gemini-4',
          input_tokens: 300,
          output_tokens: 40,
          cache_read_tokens: 60,
          tool_calls: [{ name: 'run_command', args: { CommandLine: 'SECRET_AGY' } }],
        }),
        JSON.stringify({ type: 'GENERIC', created_at: recentIso, status: 'OK' }),
      ].join('\n') + '\n',
    );

    const run = (...args) => spawnSync(process.execPath, [MISHAP, 'history', ...args], { cwd: root, env, encoding: 'utf8' });

    const out7d = run('--since', '7d', '--json');
    assert.equal(out7d.status, 0, out7d.stderr);
    assert.doesNotMatch(out7d.stdout, /SECRET/);
    const summary = JSON.parse(out7d.stdout);
    assert.equal(summary.schema_version, 1);
    assert.equal(summary.sessions, 3);
    assert.equal(summary.files, 3);
    assert.equal(summary.skipped_lines, 1);
    // Claude: 100+50+20+30=200; Codex: (500-100-50)+80+50+100=580; Antigravity: 300+40+0+60=400 -> total 1180.
    assert.deepEqual(summary.tokens, {
      input: 750,
      output: 170,
      cache_creation: 70,
      cache_read: 190,
      total: 1180,
    });
    assert.equal(summary.tool_calls, 4);
    assert.deepEqual(summary.by_agent, {
      claude: { sessions: 1, tokens: 200, tool_calls: 2 },
      codex: { sessions: 1, tokens: 580, tool_calls: 1 },
      antigravity: { sessions: 1, tokens: 400, tool_calls: 1 },
    });

    // Previous week window catches the 10-day-old Codex event only.
    const outPrev = run('--since', '14d', '--until', '7d', '--agent', 'codex', '--json');
    assert.equal(outPrev.status, 0, outPrev.stderr);
    const prev = JSON.parse(outPrev.stdout);
    assert.equal(prev.sessions, 1);
    assert.equal(prev.tokens.total, 1000);

    // Plain-text summary exits 0 cleanly; out-of-range --since refuses cleanly instead of throwing RangeError.
    const plain = run('--since', '7d');
    assert.equal(plain.status, 0, plain.stderr);
    assert.match(plain.stdout, /^window: /m);
    assert.match(plain.stdout, /^sessions: 3 /m);

    const overflow = run('--since', '999999999d');
    assert.equal(overflow.status, 1);
    assert.match(overflow.stderr, /^mishap: --since /);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('mishap-hook.mts emits slim mishap guidance per host, writes no sessions.jsonl, and respects disable switches', () => {
  const root = mkdtempSync(join(tmpdir(), 'kaizen-hook-'));
  try {
    const env = standaloneEnv(root);
    const helpRes = spawnSync(process.execPath, [HOOK, '--help'], { cwd: root, env, encoding: 'utf8' });
    assert.equal(helpRes.status, 0, helpRes.stderr);
    assert.match(helpRes.stdout, /Usage: node mishap-hook\.mts /);

    // Claude Code / Codex JSON output
    const claudeRes = spawnSync(process.execPath, [HOOK], {
      cwd: root,
      env,
      input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's1', cwd: root }),
      encoding: 'utf8',
    });
    assert.equal(claudeRes.status, 0, claudeRes.stderr);
    const claudeOut = JSON.parse(claudeRes.stdout);
    assert.equal(claudeOut.hookSpecificOutput.hookEventName, 'SessionStart');
    assert.match(claudeOut.hookSpecificOutput.additionalContext, /^Mishap log:/);
    assert.match(claudeOut.hookSpecificOutput.additionalContext, /mishap\.mts/);
    // Slim hook must never create sessions.jsonl or the state folder.
    assert.equal(lstatSync(join(root, 'state', 'cedarloom', 'sessions.jsonl'), { throwIfNoEntry: false }), undefined);
    assert.equal(lstatSync(join(root, 'state', 'cedarloom'), { throwIfNoEntry: false }), undefined);

    // Antigravity JSON output
    const agyRes = spawnSync(process.execPath, [HOOK, '--agent', 'antigravity'], {
      cwd: root,
      env,
      input: JSON.stringify({ hookEventName: 'SessionStart', conversationId: 'c1', cwd: root }),
      encoding: 'utf8',
    });
    assert.equal(agyRes.status, 0, agyRes.stderr);
    const agyOut = JSON.parse(agyRes.stdout);
    assert.equal(agyOut.injectSteps.length, 1);
    assert.match(agyOut.injectSteps[0].systemMessage.systemMessage, /^Mishap log:/);

    // Copilot reads the line at the top level, and a resumed session has it already.
    const copilot = (source) => spawnSync(process.execPath, [HOOK, '--agent', 'copilot'], { cwd: root, env, input: JSON.stringify({ sessionId: 's1', cwd: root, source }), encoding: 'utf8' });
    assert.match(JSON.parse(copilot('new').stdout).additionalContext, /^Mishap log:/);
    assert.equal(copilot('resume').stdout, '');

    // Disabled via env variable (empty stdout on Claude/Codex; empty JSON object {} on Antigravity)
    const envDisabled = spawnSync(process.execPath, [HOOK], {
      cwd: root,
      env: { ...env, CEDARLOOM_MISHAPS: '0' },
      input: JSON.stringify({ hook_event_name: 'SessionStart' }),
      encoding: 'utf8',
    });
    assert.equal(envDisabled.status, 0, envDisabled.stderr);
    assert.equal(envDisabled.stdout, '');

    const agyDisabled = spawnSync(process.execPath, [HOOK, '--agent', 'antigravity'], {
      cwd: root,
      env: { ...env, CEDARLOOM_MISHAPS: '0' },
      input: JSON.stringify({ hookEventName: 'SessionStart' }),
      encoding: 'utf8',
    });
    assert.equal(agyDisabled.status, 0, agyDisabled.stderr);
    assert.deepEqual(JSON.parse(agyDisabled.stdout), {});

    // Disabled via user cedarloom.json monitor.mishaps: false
    const cfgDir = join(env.XDG_CONFIG_HOME, 'cedarloom');
    mkdirSync(cfgDir, { recursive: true });
    writeFileSync(join(cfgDir, 'cedarloom.json'), JSON.stringify({ monitor: { mishaps: false } }));
    const cfgDisabled = spawnSync(process.execPath, [HOOK], {
      cwd: root,
      env,
      input: JSON.stringify({ hook_event_name: 'SessionStart' }),
      encoding: 'utf8',
    });
    assert.equal(cfgDisabled.status, 0, cfgDisabled.stderr);
    assert.equal(cfgDisabled.stdout, '');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('mishap.mts mode enables CedarLoom measures with mock cedarloom capabilities --json and falls back to standalone without it', () => {
  const root = mkdtempSync(join(tmpdir(), 'kaizen-mode-'));
  try {
    // 1. Standalone without cedarloom on PATH
    const noBinEnv = standaloneEnv(root);
    const standalone = spawnSync(process.execPath, [MISHAP, 'mode', '--json'], { cwd: root, env: noBinEnv, encoding: 'utf8' });
    assert.equal(standalone.status, 0, standalone.stderr);
    assert.deepEqual(JSON.parse(standalone.stdout), { mode: 'standalone', improve: false });

    // 2. Mock cedarloom with measures enabled (without kaizen improve feature)
    const measuresDir = join(root, 'mock-measures');
    fakeCli(measuresDir, 'cedarloom', answering({ version: '0.42.0', features: { workflow: true, measures: true }, providers: { issues: 'github' } }));
    const measuresRes = spawnSync(process.execPath, [MISHAP, 'mode', '--json'], {
      cwd: root,
      env: standaloneEnv(root, { PATH: measuresDir }),
      encoding: 'utf8',
    });
    assert.equal(measuresRes.status, 0, measuresRes.stderr);
    assert.deepEqual(JSON.parse(measuresRes.stdout), { mode: 'cedarloom', improve: false });

    // 3. Mock cedarloom with kaizen feature enabled
    const improveDir = join(root, 'mock-improve');
    fakeCli(improveDir, 'cedarloom', answering({ version: '0.42.0', features: { workflow: true, measures: true, kaizen: true }, providers: { issues: 'github' } }));
    const improveRes = spawnSync(process.execPath, [MISHAP, 'mode', '--json'], {
      cwd: root,
      env: standaloneEnv(root, { PATH: improveDir }),
      encoding: 'utf8',
    });
    assert.equal(improveRes.status, 0, improveRes.stderr);
    assert.deepEqual(JSON.parse(improveRes.stdout), { mode: 'cedarloom', improve: true });

    // 4. An output without the kaizen switch stays in CedarLoom mode with Improve off, and says so
    const unswitchedDir = join(root, 'mock-unswitched');
    fakeCli(unswitchedDir, 'cedarloom', answering({ version: '0.60.0', features: { rules: true }, contract: { major: 8, minor: 0 } }));
    const unswitchedRes = spawnSync(process.execPath, [MISHAP, 'mode', '--json'], {
      cwd: root,
      env: standaloneEnv(root, { PATH: unswitchedDir }),
      encoding: 'utf8',
    });
    assert.deepEqual(JSON.parse(unswitchedRes.stdout), { mode: 'cedarloom', improve: false });
    assert.equal(unswitchedRes.stderr, 'cedarloom capabilities --json: features.kaizen is not true or false, so the CedarLoom kaizen feature is off\n');

    // 5. Failing mock cedarloom falls back cleanly to standalone mode
    const brokenDir = join(root, 'mock-broken');
    fakeCli(brokenDir, 'cedarloom', 'process.exit(1);');
    const brokenRes = spawnSync(process.execPath, [MISHAP, 'mode', '--json'], {
      cwd: root,
      env: standaloneEnv(root, { PATH: brokenDir }),
      encoding: 'utf8',
    });
    assert.equal(brokenRes.status, 0, brokenRes.stderr);
    assert.equal(JSON.parse(brokenRes.stdout).mode, 'standalone');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
