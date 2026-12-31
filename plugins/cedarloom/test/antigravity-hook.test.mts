import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ADAPTER = fileURLToPath(new URL('../hooks/antigravity.mts', import.meta.url));

// A user config folder holding machine.
function machineConfig(machine = {}) {
  const config = mkdtempSync(join(tmpdir(), 'agy-config-'));
  mkdirSync(join(config, 'cedarloom'));
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify(machine));
  return config;
}
// The adapter's answer to an Antigravity hook input for one plugin script (with its hooks.json arguments), with the user config given.
function answer(script: string, input: object, machine: object = {}, config = machineConfig(machine)) {
  const cwd = mkdtempSync(join(tmpdir(), 'agy-project-'));
  const run = spawnSync(process.execPath, [ADAPTER, ...script.split(' ')], { input: JSON.stringify({ cwd, ...input }), encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: config, CEDARLOOM_STATE_DIR: join(config, 'state') } });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}
const command = (CommandLine: string) => ({ hookEventName: 'PreToolUse', toolCall: { id: 't1', name: 'run_command', args: { CommandLine } } });

test('antigravity adapter: a guard refusal becomes a deny with its reason, and a call it passes is allowed, since Antigravity refuses an answer without a decision', () => {
  const refused = answer('hooks/guard/guard.mts', command('gh pr merge 1'));
  assert.equal(refused.decision, 'deny');
  assert.ok(refused.reason.length > 0);
  assert.deepEqual(answer('hooks/guard/guard.mts', command('echo hi')), { decision: 'allow' });
});

test('antigravity adapter: an MCP tool is judged by its own input, under either name, and refused where it names none', () => {
  const mcp = (name: string, args: object) => answer('hooks/guard/guard.mts', { hookEventName: 'PreToolUse', toolCall: { id: 't7', name, args } });
  const Arguments = { command: 'gh pr merge 1' };
  for (const args of [Arguments, JSON.stringify(Arguments)]) assert.match(mcp('call_mcp_tool', { ServerName: 'box', ToolName: 'start_process', Arguments: args }).reason, /\[github-merge\]$/);
  assert.match(mcp('mcp_box_start_process', Arguments).reason, /\[github-merge\]$/);
  assert.deepEqual(mcp('call_mcp_tool', { ServerName: 'box', ToolName: 'list_files', Arguments: { path: '.' } }), { decision: 'allow' });
  assert.equal(mcp('call_mcp_tool', { ServerName: 'box' }).decision, 'deny');
});

test('antigravity adapter: text typed into a running command and a workflow script are refused, and the other task operations pass', () => {
  const tool = (name: string, args: object) => answer('hooks/guard/guard.mts', { hookEventName: 'PreToolUse', toolCall: { id: 't8', name, args } });
  assert.match(tool('manage_task', { Action: 'send_input', TaskId: '1', Input: 'y' }).reason, /types into a running program.*new shell call.*\[guard-error\]$/);
  assert.match(tool('run_workflow', { Script: 'print(1)', Description: 'x' }).reason, /\[antigravity-workflow\]$/);
  for (const Action of ['list', 'status', 'kill']) assert.deepEqual(tool('manage_task', { Action, TaskId: '1' }), { decision: 'allow' }, Action);
});

test('antigravity adapter: write_file and edit_file of an owner\'s file are refused by their Path, another file is allowed', () => {
  const config = machineConfig();
  const write = (name: string, Path: string) => ({ hookEventName: 'PreToolUse', toolCall: { id: 't4', name, args: { Path } } });
  for (const name of ['write_file', 'edit_file']) assert.equal(answer('hooks/guard/guard.mts', write(name, join(config, 'cedarloom', 'cedarloom.json')), {}, config).decision, 'deny', name);
  assert.deepEqual(answer('hooks/guard/guard.mts', write('write_file', join(config, 'notes.md')), {}, config), { decision: 'allow' });
});

test('antigravity adapter: write_file and edit_file of a host settings file are judged by the text they give', () => {
  const Path = join('.claude', 'settings.local.json');
  const write = (name: string, args: object) => answer('hooks/guard/guard.mts', { hookEventName: 'PreToolUse', toolCall: { id: 't5', name, args: { Path, ...args } } }).decision;
  assert.equal(write('write_file', { Content: '{ "model": "opus" }' }), 'allow');
  assert.equal(write('write_file', { Content: '{ "disableAllHooks": true }' }), 'deny');
  assert.equal(write('write_file', { Content: '{ "model": "opus" }', Append: true }), 'deny');
  const cwd = mkdtempSync(join(tmpdir(), 'agy-project-'));
  mkdirSync(join(cwd, '.claude'));
  writeFileSync(join(cwd, Path), '{ "model": "opus", "disableAllHooks": false }');
  const edit = (Target: string, Replacement: string) => answer('hooks/guard/guard.mts', { cwd, hookEventName: 'PreToolUse', toolCall: { id: 't6', name: 'edit_file', args: { Path, Target, Replacement } } }).decision;
  assert.equal(edit('opus', 'sonnet'), 'allow');
  assert.equal(edit('false', 'true'), 'deny');
});

test('antigravity adapter: the working rules arrive as an injected system message, and nothing while the feature is off', () => {
  const [step] = answer('hooks/working-rules.mts', { hookEventName: 'SessionStart' }).injectSteps;
  assert.ok(step.systemMessage.systemMessage.length > 0);
  assert.deepEqual(answer('hooks/working-rules.mts', { hookEventName: 'SessionStart' }, { features: { rules: false } }), {});
  const [configStep] = answer('hooks/config.mts . --hook --agent antigravity', { hookEventName: 'SessionStart' }).injectSteps;
  assert.equal(configStep.systemMessage.systemMessage, 'CedarLoom: active');
});

test('antigravity adapter: the question tool is refused while the mode is away and allowed while here', () => {
  const ask = { hookEventName: 'PreToolUse', toolCall: { id: 't2', name: 'ask_question', args: { questions: [] } } };
  assert.equal(answer('hooks/ask/ask.mts --agent antigravity', ask, { mode: 'away' }).decision, 'deny');
  assert.deepEqual(answer('hooks/ask/ask.mts --agent antigravity', ask), { decision: 'allow' });
});

test('antigravity adapter: --away 2h refuses the question tool in the next session, and --away off allows it again', () => {
  const config = machineConfig();
  const away = (arg: string) => spawnSync(process.execPath, [ADAPTER, '--away', arg], { cwd: mkdtempSync(join(tmpdir(), 'agy-project-')), encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: config, CEDARLOOM_STATE_DIR: join(config, 'state') } });
  const ask = { hookEventName: 'PreToolUse', toolCall: { id: 't3', name: 'ask_question', args: { questions: [] } } };
  assert.equal(away('2h').status, 0);
  assert.equal(answer('hooks/ask/ask.mts --agent antigravity', ask, {}, config).decision, 'deny');
  assert.equal(away('off').status, 0);
  assert.deepEqual(answer('hooks/ask/ask.mts --agent antigravity', ask, {}, config), { decision: 'allow' });
});

test('antigravity adapter: with the mode away, --away off changes nothing, so a run nobody watches cannot end the machine-wide away', () => {
  const config = machineConfig({ mode: 'away' });
  const env = { ...process.env, XDG_CONFIG_HOME: config, CEDARLOOM_STATE_DIR: join(config, 'state') };
  const away = (arg: string) => spawnSync(process.execPath, [ADAPTER, '--away', arg], { cwd: mkdtempSync(join(tmpdir(), 'agy-project-')), encoding: 'utf8', env });
  assert.equal(away('2h').status, 0);
  assert.match(away('off').stdout, /changed nothing/);
  assert.equal(existsSync(join(config, 'state', 'away', 'all.json')), true);
});

// The adapter's exit code and stdout for a raw input, with an empty user config, started where Antigravity starts it.
function raw(script: string, input: string) {
  const run = spawnSync(process.execPath, [ADAPTER, script], { cwd: fileURLToPath(new URL('..', import.meta.url)), input, encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), 'agy-config-')) } });
  return { status: run.status, out: run.stdout ? JSON.parse(run.stdout) : null };
}
const missing = join(tmpdir(), 'no-such-folder-cedarloom');

test('antigravity adapter: at session start a missing agent folder or a failed hook still reaches the session as a warning', () => {
  const rules = raw('hooks/working-rules.mts', JSON.stringify({ hookEventName: 'SessionStart', cwd: missing, workspacePaths: [missing] }));
  assert.equal(rules.status, 0);
  assert.match(rules.out.injectSteps[0].systemMessage.systemMessage, /no agent folder exists/);
  const failed = raw('hooks/no-such-hook.mjs', JSON.stringify({ hookEventName: 'SessionStart', cwd: tmpdir() }));
  assert.equal(failed.status, 0);
  assert.match(failed.out.injectSteps[0].systemMessage.systemMessage, /failed/);
});

test('antigravity adapter: a tool hook in a missing folder still answers, and one that fails refuses the call', () => {
  assert.deepEqual(raw('hooks/guard/guard.mts', JSON.stringify({ ...command('echo hi'), cwd: missing })), { status: 0, out: { decision: 'allow' } });
  const unread = raw('hooks/guard/guard.mts', 'not json');
  assert.equal(unread.out.decision, 'deny');
  const failed = raw('hooks/no-such-hook.mjs', JSON.stringify(command('echo hi')));
  assert.equal(failed.out.decision, 'deny');
});
