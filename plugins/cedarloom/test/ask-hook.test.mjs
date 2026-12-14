import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { awayEnd } from '../hooks/ask/window-file.mts';

const HOOK = fileURLToPath(new URL('../hooks/ask/ask.mts', import.meta.url));
// The inputs Claude Code 2.1.316 gave the plugin's hooks in a scratch session, paths and ids replaced. SessionStart gets no
// permission mode (https://code.claude.com/docs/en/hooks), PreToolUse and UserPromptExpansion do.
const BASE = { session_id: '596beaa6-1d50-456c-aa11-aa29e85e6bcc', transcript_path: '/home/user/.claude/projects/-home-user-proj/596beaa6-1d50-456c-aa11-aa29e85e6bcc.jsonl', cwd: '/home/user/proj' };
const QUESTION = {
  ...BASE,
  permission_mode: 'acceptEdits',
  hook_event_name: 'PreToolUse',
  tool_name: 'AskUserQuestion',
  tool_input: { questions: [{ question: 'Which color should be written to color.txt?', header: 'Color', options: [{ label: 'Red', description: 'Write red' }, { label: 'Blue', description: 'Write blue' }], multiSelect: false }] },
  tool_use_id: 'toolu_01',
};
const typed = (args) => ({ ...BASE, permission_mode: 'acceptEdits', prompt_id: '708efaa2-3c69-4830-9c29-0b03a091a6cb', hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command', command_name: 'cedarloom:away', command_args: args, command_source: 'plugin', prompt: `/cedarloom:away ${args}` });
const start = (source) => ({ ...BASE, hook_event_name: 'SessionStart', source });
const off = typed('off');

// Every run carries one CLAUDE_PID, as the hooks of one Claude Code process do, the terminal's entrypoint and no user config
// unless a test names one.
const ENV = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'CLAUDE_CODE_ENTRYPOINT')), CLAUDE_CODE_ENTRYPOINT: 'cli' };
const spawn = (data, input, env = {}) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify(input), env: { ...ENV, CLAUDE_PLUGIN_DATA: data, CLAUDE_PID: '4242', ...env }, encoding: 'utf8' });
const run = (data, input, env = {}) => {
  const r = spawn(data, input, env);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout === '' ? null : JSON.parse(r.stdout).hookSpecificOutput;
};
// A user config with these settings, as XDG_CONFIG_HOME for the hook.
const config = (settings) => {
  const home = mkdtempSync(join(tmpdir(), 'ask-config-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify(settings));
  return { XDG_CONFIG_HOME: home };
};
const mode = (value) => config({ mode: value });
const decision = (data, fields = {}, env = {}) => run(data, { ...QUESTION, ...fields }, env)?.permissionDecision ?? 'none';
const file = (data) => join(data, 'ask', '4242.json');
// The machine-wide window that the away command writes.
const machine = (data) => join(data, 'ask', 'all.json');
const scratch = () => mkdtempSync(join(tmpdir(), 'ask-'));

test('ask hook: questions are open by default; /cedarloom:away refuses them until off', () => {
  const data = scratch();
  assert.equal(run(data, start('startup')), null);
  assert.equal(decision(data), 'none');
  assert.match(run(data, typed('')).additionalContext, /^Away until off:/);
  assert.equal(decision(data), 'deny');
  assert.match(run(data, off).additionalContext, /^Here:/);
  assert.equal(decision(data), 'none');
});

test('ask hook: /cedarloom:away refuses the question tool in every process, also one that starts meanwhile, until off in any of them', () => {
  const data = scratch();
  run(data, typed(''));
  assert.equal(decision(data, {}, { CLAUDE_PID: '4343' }), 'deny');
  const line = run(data, start('startup'), { CLAUDE_PID: '4444' }).additionalContext;
  assert.match(line, /^Away until off:/);
  assert.ok(line.includes('/home/user/proj') && line.includes('4242'), line);
  run(data, off, { CLAUDE_PID: '4343' });
  for (const pid of ['4242', '4343', '4444']) assert.equal(decision(data, {}, { CLAUDE_PID: pid }), 'none', pid);
});

test('ask hook: each span form goes away until its end', () => {
  for (const [args, minutes] of [['30', 30], ['30m', 30], ['2h', 120]]) {
    const data = scratch();
    const before = Date.now();
    run(data, typed(args));
    assert.equal(decision(data), 'deny', args);
    const end = awayEnd(machine(data), before);
    assert.ok(end >= before + minutes * 60_000 && end <= Date.now() + minutes * 60_000, args);
  }
  const data = scratch();
  assert.match(run(data, typed('until 07:30')).additionalContext, /^Away until (\d{4}-\d\d-\d\d )?07:30:/);
  assert.equal(decision(data), 'deny');
});

test('ask hook: an ended span is here again in every process', () => {
  const data = scratch();
  run(data, typed('2h'));
  assert.equal(decision(data, {}, { CLAUDE_PID: '4343' }), 'deny');
  writeFileSync(machine(data), '{"awayUntil":"2000-01-01T00:00:00.000Z","by":"/home/user/proj, process 4242"}');
  assert.equal(decision(data, {}, { CLAUDE_PID: '4343' }), 'none');
});

test('ask hook: an unreadable span changes nothing', () => {
  const data = scratch();
  run(data, typed('2h'));
  const before = readFileSync(machine(data), 'utf8');
  run(data, typed('soon'));
  assert.equal(readFileSync(machine(data), 'utf8'), before);
});

test('ask hook: the mode away starts a new process or a resumed conversation away; here starts it here', () => {
  for (const source of ['startup', 'resume']) {
    const data = scratch();
    assert.match(run(data, start(source), mode('away')).additionalContext, /^Away until off:/, source);
    assert.equal(decision(data, {}, mode('away')), 'deny', source);
    run(data, off, mode('away'));
    // /clear and compaction keep the state; a resumed conversation starts in the mode again.
    run(data, start('clear'), mode('away'));
    assert.equal(decision(data, {}, mode('away')), 'none', source);
    run(data, start('resume'), mode('away'));
    assert.equal(decision(data, {}, mode('away')), 'deny', source);
    run(data, start('resume'), mode('here'));
    assert.equal(decision(data, {}, mode('here')), 'none', source);
  }
});

test('ask hook: the SessionStart line comes from the state and the entrypoint, as its input names no permission mode', () => {
  assert.match(run(scratch(), start('startup'), mode('away')).additionalContext, /^Away until off:/);
  assert.match(run(scratch(), start('startup'), { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' }).additionalContext, /^Nobody answers in this session \(the session runs headless/);
});

test('ask hook: here adds the here line only where the conversation may hold an earlier away line', () => {
  for (const source of ['startup', 'clear']) assert.equal(run(scratch(), start(source)), null, source);
  for (const source of ['resume', 'compact', 'fork']) assert.match(run(scratch(), start(source)).additionalContext, /^Here:/, source);
});

test('ask hook: an unset mode starts here, away starts away until off', () => {
  for (const env of [{}, mode('here')]) {
    const data = scratch();
    assert.equal(run(data, start('startup'), env), null);
    assert.equal(decision(data, {}, env), 'none');
  }
  const data = scratch();
  assert.match(run(data, start('startup'), mode('away')).additionalContext, /^Away until off:/);
  assert.equal(readFileSync(file(data), 'utf8'), '{"awayUntil":"session"}\n');
  assert.equal(decision(data, {}, mode('away')), 'deny');
});

test('ask hook: a session that started here stays here when the mode turns away later', () => {
  const data = scratch();
  run(data, start('startup'), mode('here'));
  assert.equal(decision(data, {}, mode('away')), 'none');
});

test('ask hook: with the feature away off, nothing is refused and no state is kept', () => {
  const data = scratch();
  const off = config({ mode: 'away', features: { away: false } });
  assert.equal(run(data, start('startup'), off), null);
  assert.equal(run(data, typed(''), off), null);
  assert.equal(decision(data, {}, off), 'none');
  assert.equal(existsSync(join(data, 'ask')), false);
});

test('ask hook: state it cannot read is away until off', () => {
  for (const content of ['{"awayUnt', '', '{"awayUntil":"tomorrow"}', '{"awayUntil":"2"}', '{"awayUntil":4102444800000}', '[]', 'null', '{"here":true,"x":1}']) {
    const data = scratch();
    mkdirSync(join(data, 'ask'));
    writeFileSync(file(data), content);
    assert.equal(decision(data), 'deny', content);
    // The machine-wide window too, in every process, though a missing one is here.
    writeFileSync(machine(data), content);
    assert.equal(decision(data, {}, { CLAUDE_PID: '4343' }), 'deny', content);
  }
});

test('ask hook: a mode away start that cannot write its state still refuses; with no mode, no data folder is here', () => {
  const data = scratch();
  writeFileSync(join(data, 'ask'), '');
  assert.notEqual(spawn(data, start('startup'), mode('away')).status, 0);
  assert.equal(decision(data, {}, mode('away')), 'deny');
  assert.notEqual(spawn(undefined, start('startup'), mode('away')).status, 0);
  assert.equal(decision(undefined, {}, mode('away')), 'deny');
  assert.equal(decision(undefined), 'none');
});

test('ask hook: a span that ends before the current away changes nothing; a later one extends it', () => {
  const later = scratch();
  run(later, typed('2h'));
  const twoHours = readFileSync(machine(later), 'utf8');
  run(later, typed('30'), { CLAUDE_PID: '4343' });
  assert.equal(readFileSync(machine(later), 'utf8'), twoHours);
  const sooner = scratch();
  run(sooner, typed('30'));
  run(sooner, typed('2h'));
  assert.ok(awayEnd(machine(sooner), Date.now()) > Date.now() + 90 * 60_000);
});

test('ask hook: a folder in the ask folder does not stop the start, which exits 0', () => {
  const data = scratch();
  mkdirSync(join(data, 'ask', 'sub'), { recursive: true });
  run(data, start('startup'));
});

test('ask hook: a start removes the files of quit processes that hold no away or are older than 30 days', () => {
  const data = scratch();
  // This test process runs; a finished child's id no longer does.
  const live = String(process.pid);
  const [here, away, old] = [0, 1, 2].map(() => String(spawnSync(process.execPath, ['-e', '']).pid));
  mkdirSync(join(data, 'ask'));
  writeFileSync(join(data, 'ask', `${live}.json`), '{"here":true}');
  writeFileSync(join(data, 'ask', `${here}.json`), '{"here":true}');
  writeFileSync(join(data, 'ask', `${away}.json`), '{"awayUntil":"session"}');
  writeFileSync(join(data, 'ask', `${old}.json`), '{"awayUntil":"session"}');
  const days31 = new Date(Date.now() - 31 * 86_400_000);
  utimesSync(join(data, 'ask', `${old}.json`), days31, days31);
  run(data, start('startup'));
  // A running mode away session that came back stays here; a missing file would read as away until off.
  assert.equal(decision(data, {}, { ...mode('away'), CLAUDE_PID: live }), 'none');
  assert.equal(existsSync(join(data, 'ask', `${here}.json`)), false);
  assert.equal(existsSync(join(data, 'ask', `${away}.json`)), true);
  assert.equal(existsSync(join(data, 'ask', `${old}.json`)), false);
});

test('ask hook: input it cannot read exits 2, which blocks the question tool', () => {
  for (const input of ['', 'not json', 'null']) {
    const r = spawnSync(process.execPath, [HOOK], { input, env: { ...process.env, CLAUDE_PLUGIN_DATA: scratch(), CLAUDE_PID: '4242' }, encoding: 'utf8' });
    assert.equal(r.status, 2, input);
    assert.equal(r.stdout, '', input);
  }
});

test('ask hook: where the input shows an unattended session, off changes nothing and stays away, and the question tool is refused', () => {
  const unattended = [
    [{ permission_mode: 'dontAsk' }, {}, /dontAsk/],
    [{ permission_mode: undefined }, {}, /no permission mode/],
    // A mode the hook does not know, a later one too, refuses.
    [{ permission_mode: 'bogus' }, {}, /no permission mode/],
    [{ permission_mode: 'dontask' }, {}, /no permission mode/],
    // claude -p, the Python and TypeScript Agent SDKs, and a value an SDK may set later.
    ...['sdk-cli', 'SDK-CLI', 'sdk-py', 'sdk-ts', 'sdk-x'].map((entrypoint) => [{ permission_mode: 'default' }, { CLAUDE_CODE_ENTRYPOINT: entrypoint }, /CLAUDE_CODE_ENTRYPOINT starts with sdk-/]),
    [{ permission_mode: 'default' }, { CLAUDE_CODE_ENTRYPOINT: undefined }, /CLAUDE_CODE_ENTRYPOINT is unset/],
  ];
  for (const [fields, env, why] of unattended) {
    const data = scratch();
    run(data, typed('2h'));
    assert.match(run(data, { ...off, ...fields }, env).additionalContext, why);
    assert.notEqual(awayEnd(machine(data), Date.now()), null);
    assert.equal(decision(scratch(), fields, env), 'deny', JSON.stringify([fields, env]));
  }
  // An agent's own name is attended, as Claude Code keeps it.
  for (const env of ['cli', 'claude-vscode', 'local-agent', 'claude-desktop-3p', 'remote', 'something'].map((entrypoint) => ({ CLAUDE_CODE_ENTRYPOINT: entrypoint }))) {
    const data = scratch();
    run(data, { ...off, permission_mode: 'default' }, env);
    assert.equal(decision(data, { permission_mode: 'default' }, env), 'none', JSON.stringify(env));
  }
});

test('ask hook: off typed under an agent that starts its own sessions, as a chat app, ends the away of every session', () => {
  const data = scratch();
  const agent = { CLAUDE_CODE_ENTRYPOINT: 'something' };
  run(data, typed('2h'), { CLAUDE_PID: '4343' });
  run(data, { ...off, permission_mode: 'bypassPermissions' }, agent);
  assert.equal(decision(data, {}, { CLAUDE_PID: '4343' }), 'none');
});

test('ask hook: on another agent the start line follows the mode and the machine-wide away, with no file per process and no entrypoint', () => {
  const agent = (data, env) => {
    const r = spawnSync(process.execPath, [HOOK, '--agent', 'codex'], { input: JSON.stringify(start('startup')), env: { ...ENV, CLAUDE_CODE_ENTRYPOINT: '', CLAUDE_PLUGIN_DATA: data, CLAUDE_PID: '4242', ...env }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout === '' ? null : JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
  };
  const data = scratch();
  assert.equal(agent(data, mode('here')), null);
  assert.match(agent(data, mode('away')), /^Away until off:/);
  assert.equal(existsSync(file(data)), false);
  run(data, typed('2h'));
  assert.match(agent(data, mode('here')), /^Away until \d/);
});
