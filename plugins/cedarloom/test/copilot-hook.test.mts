// Copilot CLI's hook adapter (hooks/copilot.mts) with the input and output of GitHub's hooks reference
// (https://docs.github.com/en/copilot/reference/hooks-reference).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ADAPTER = fileURLToPath(new URL('../hooks/copilot.mts', import.meta.url));
const GUARD = ['preToolUse', 'hooks/guard/guard.mts', '--agent', 'copilot'];
const ASK = ['preToolUse', 'hooks/ask/ask.mts', '--agent', 'copilot'];

// A user config folder holding machine.
function machineConfig(machine: object = {}) {
  const config = mkdtempSync(join(tmpdir(), 'copilot-config-'));
  mkdirSync(join(config, 'cedarloom'));
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify(machine));
  return config;
}
// The adapter's answer to a hook input, or null where it prints none.
function raw(args: string[], input: string, config = machineConfig(), node: string[] = []) {
  const run = spawnSync(process.execPath, [...node, ADAPTER, ...args], { cwd: tmpdir(), input, encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: config, CEDARLOOM_STATE_DIR: join(config, 'state') } });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout ? JSON.parse(run.stdout) as Record<string, string> : null;
}
const answer = (args: string[], input: object, config?: string, node?: string[]) => raw(args, JSON.stringify({ sessionId: 's1', timestamp: 1, cwd: mkdtempSync(join(tmpdir(), 'copilot-project-')), ...input }), config, node);
const call = (toolName: string, toolArgs: unknown, config?: string) => answer(GUARD, { toolName, toolArgs }, config);

test('copilot adapter: a guard refusal is a deny with its reason, and a call it passes gets no answer, since allow would skip the approval prompt', () => {
  for (const args of [{ command: 'gh pr merge 1' }, '{"command":"gh pr merge 1"}']) {
    const refused = call('bash', args);
    assert.equal(refused?.['permissionDecision'], 'deny');
    assert.match(refused['permissionDecisionReason'] ?? '', /CedarLoom guard refused/);
  }
  assert.equal(call('bash', { command: 'echo hi' }), null);
});

test('copilot adapter: a powershell line is judged as PowerShell runs it, where brackets start no subshell', () => {
  const [start, tagged] = ['start', 'tagged'].map((name) => {
    const folder = mkdtempSync(join(tmpdir(), `copilot-${name}-`));
    execFileSync('git', ['init', '--quiet', folder]);
    return folder;
  });
  const git = (...args: string[]) => execFileSync('git', ['-C', tagged!, '-c', 'user.name=a', '-c', 'user.email=a@example.com', ...args]);
  git('commit', '--quiet', '--allow-empty', '-m', 'a');
  git('tag', '-a', '-m', 'a', 'v1.0.0');
  const command = `cd ${start} && (cd ${tagged}); git push origin v1.0.0`;
  assert.equal(call('bash', { command }), null);
  assert.match(call('powershell', { command })?.['permissionDecisionReason'] ?? '', /refused a release: /);
});

test('copilot adapter: an MCP tool is judged by its input, and one that reads gets no answer', () => {
  assert.match(String(call('my-box-start_process', { command: 'gh pr merge 1' })?.['permissionDecisionReason']), /\[github-merge\]/);
  assert.equal(call('my-box-list_files', { path: '.' }), null);
});

test('copilot adapter: each file tool is refused an owner\'s file and passes another', () => {
  const config = machineConfig();
  const owned = join(config, 'cedarloom', 'cedarloom.json'), other = join(config, 'notes.md');
  for (const name of ['create', 'edit', 'str_replace_editor']) {
    assert.equal(call(name, { path: owned }, config)?.['permissionDecision'], 'deny', name);
  }
  assert.equal(call('create', { path: other }, config), null);
  const patch = (path: string) => `*** Begin Patch\n*** Add File: ${path}\n+x\n*** End Patch`;
  for (const form of [(p: string) => p, (p: string) => ({ input: p }), (p: string) => JSON.stringify({ input: p })]) {
    assert.equal(call('apply_patch', form(patch(owned)), config)?.['permissionDecision'], 'deny');
  }
  assert.equal(call('apply_patch', patch(other), config), null);
});

test('copilot adapter: a call that does not show what the guard judges, and a tool hook that fails, are refused', () => {
  for (const [name, args] of [['bash', {}], ['create', { file: 'a' }], ['apply_patch', { input: 'x' }], ['other', {}]] as const) assert.equal(call(name, args)?.['permissionDecision'], 'deny', name);
  assert.equal(raw(GUARD, 'not json')?.['permissionDecision'], 'deny');
  assert.equal(answer(['preToolUse', 'hooks/no-such-hook.mts'], { toolName: 'bash', toolArgs: { command: 'echo hi' } })?.['permissionDecision'], 'deny');
});

test('copilot adapter: text typed into a running shell is refused with what to do instead, and a call that ends a shell or runs a subagent passes', () => {
  for (const name of ['write_bash', 'write_powershell']) {
    const refused = call(name, { shellId: '1', input: 'echo hi{enter}' });
    assert.equal(refused?.['permissionDecision'], 'deny', name);
    assert.match(refused['permissionDecisionReason'] ?? '', /types into a running program.*new shell call.*\[guard-error\]$/, name);
    assert.equal(call(name, { input: 'y' }, machineConfig({ features: { guard: false } })), null, name);
  }
  for (const name of ['stop_bash', 'stop_powershell', 'task', 'write_agent']) assert.equal(call(name, { prompt: 'x' }), null, name);
});

test('copilot adapter: a run and a change of a workflow are refused, and its lists pass', () => {
  for (const [name, args] of [['run_dynamic_workflow', { name: 'x' }], ['dynamic_workflows_manage', { operation: 'author' }], ['dynamic_workflows_manage', {}]] as const) assert.match(String(call(name, args)?.['permissionDecisionReason']), /\[copilot-workflow\]$/, name);
  assert.equal(call('dynamic_workflows_manage', { operation: 'list' }), null);
});

// Copilot lets a call through when its hook ends without an answer or runs into its time limit.
test('copilot adapter: a tool hook that crashes, or that waits for a child process that does not end, is refused', () => {
  const folder = mkdtempSync(join(tmpdir(), 'copilot-crash-'));
  const refusal = (name: string, code: string, node?: string[]) => {
    const hook = join(folder, `${name}.mjs`);
    writeFileSync(hook, `process.stdin.resume();\n${code}`);
    return answer(['preToolUse', relative(fileURLToPath(new URL('..', import.meta.url)), hook)], { toolName: 'bash', toolArgs: { command: 'echo hi' } }, undefined, node);
  };
  const crashes = { throws: "throw new Error('x');", exits: 'process.exit(1);', 'fills its memory': 'const all = []; for (;;) all.push(new Array(1e6).fill(all.length));', 'answers no JSON': "console.log('x');" };
  for (const [name, code] of Object.entries(crashes)) assert.equal(refusal(name, code)?.['permissionDecision'], 'deny', name);
  // Shortens the limit's timers alone, so the run reaches them at once. The child holds the adapter's output open, so the test ends after it.
  const short = 'const real = setTimeout, signal = AbortSignal.timeout; globalThis.setTimeout = (fn, ms, ...rest) => real(fn, ms === 25_000 ? 1_000 : ms, ...rest); AbortSignal.timeout = (ms) => signal.call(AbortSignal, ms === 25_000 ? 1_000 : ms);';
  const hung = refusal('hangs', "(await import('node:child_process')).spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 3_000)'], { stdio: 'inherit' });", ['--import', `data:text/javascript,${encodeURIComponent(short)}`]);
  assert.equal(hung?.['permissionDecision'], 'deny');
  assert.match(hung['permissionDecisionReason'] ?? '', /did not end within 25 seconds/);
});

test('copilot adapter: a session start gets the scripts of its source, and a failed one says so', () => {
  const rules = (source: string) => answer(['sessionStart:startup|clear|compact', 'hooks/working-rules.mts'], { source });
  for (const source of ['startup', 'new']) assert.match(rules(source)?.['additionalContext'] ?? '', /# Working rules/, source);
  assert.equal(rules('resume'), null);
  assert.match(answer(['sessionStart:startup', 'hooks/no-such-hook.mts'], { source: 'startup' })?.['additionalContext'] ?? '', /this session runs without it/);
});

test('copilot adapter: a subagent gets the rules that hold for it', () => {
  assert.match(answer(['subagentStart', 'hooks/working-rules.mts'], { agentName: 'explore' })?.['additionalContext'] ?? '', /^4\. /m);
});

test('copilot adapter: ask_user is refused while away, which --away sets and ends', () => {
  const config = machineConfig();
  const ask = () => answer(ASK, { toolName: 'ask_user', toolArgs: { question: 'x' } }, config);
  const away = (...args: string[]) => spawnSync(process.execPath, [ADAPTER, '--away', ...args], { cwd: tmpdir(), encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: config, CEDARLOOM_STATE_DIR: join(config, 'state') } });
  assert.equal(ask(), null);
  assert.equal(away('2h').status, 0);
  assert.equal(ask()?.['permissionDecision'], 'deny');
  assert.equal(away('off').status, 0);
  assert.equal(ask(), null);
});
