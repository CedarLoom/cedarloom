import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import shim from '../hooks/opencode.mts';

const SHIM = fileURLToPath(new URL('../hooks/opencode.mts', import.meta.url));

// A machine config folder holding machine, set for the scripts the shim starts.
function machineConfig(machine = {}) {
  const config = mkdtempSync(join(tmpdir(), 'opencode-config-'));
  mkdirSync(join(config, 'cedarloom'));
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify(machine));
  process.env.XDG_CONFIG_HOME = config;
  process.env.CLAUDE_PLUGIN_DATA = join(config, 'data');
  return config;
}
// The hooks and skills setup registers with a fake OpenCode context in a new project folder.
async function plugin() {
  const hooks = {};
  const skills = new Map();
  const editor = { add: (s) => skills.set(s.id, { ...s }), update: (id, fn) => fn(skills.get(id)) };
  await shim.setup({
    location: { directory: mkdtempSync(join(tmpdir(), 'opencode-project-')) },
    skill: { transform: async (fn) => fn(editor) },
    tool: { hook: async (name, fn) => { hooks[name] = fn; } },
    session: { hook: async (name, fn) => { hooks[name] = fn; } },
  });
  // The system text one model request of session gets.
  const context = (sessionID = 's1') => {
    const event = { sessionID, system: [] };
    hooks.context(event);
    return event.system.map((p) => p.text).join('\n');
  };
  const call = (tool, input) => hooks['execute.before']({ tool, input, sessionID: 's1' });
  return { context, call, skills };
}

test('opencode shim: a guard refusal throws its reason, which refuses the call, and a call it passes goes through', async () => {
  machineConfig();
  const { call } = await plugin();
  assert.throws(() => call('shell', { command: 'gh pr merge 1' }), /guard refused/);
  assert.doesNotThrow(() => call('shell', { command: 'echo hi' }));
});

test('opencode shim: the working rules reach the system prompt, and not while the feature is off', async () => {
  machineConfig();
  assert.match((await plugin()).context(), /# Working rules/);
  machineConfig({ features: { rules: false } });
  assert.doesNotMatch((await plugin()).context(), /# Working rules/);
});

test('opencode shim: the question tool is refused while the mode is away and allowed while here', async () => {
  machineConfig({ mode: 'away' });
  const away = await plugin();
  assert.throws(() => away.call('question', { questions: [] }));
  machineConfig();
  const here = await plugin();
  assert.doesNotThrow(() => here.call('question', { questions: [] }));
});

test('opencode shim: --away 2h refuses the question tool, and --away off allows it again', async () => {
  machineConfig();
  const away = (arg) => spawnSync(process.execPath, [SHIM, '--away', arg], { cwd: mkdtempSync(join(tmpdir(), 'opencode-project-')), encoding: 'utf8' });
  const { call } = await plugin();
  assert.equal(away('2h').status, 0);
  assert.throws(() => call('question', { questions: [] }));
  assert.equal(away('off').status, 0);
  assert.doesNotThrow(() => call('question', { questions: [] }));
});

test('opencode shim: the Claude-only skills are not registered, and a skill only the user starts does not invoke itself', async () => {
  machineConfig();
  const { skills } = await plugin();
  assert.equal(skills.has('cedarloom-coordinate'), false);
  assert.equal(skills.get('cedarloom-away').autoinvoke, false);
  assert.equal(skills.has('cedarloom-workflow'), true);
});
