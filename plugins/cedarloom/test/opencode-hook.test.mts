import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import shim from '../hooks/opencode.mts';

const SHIM = fileURLToPath(new URL('../hooks/opencode.mts', import.meta.url));

// A user config folder holding machine, set for the scripts the shim starts.
function machineConfig(machine = {}) {
  const config = mkdtempSync(join(tmpdir(), 'opencode-config-'));
  mkdirSync(join(config, 'cedarloom'));
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify(machine));
  process.env['XDG_CONFIG_HOME'] = config;
  process.env['CEDARLOOM_STATE_DIR'] = join(config, 'state');
  return config;
}
type Context = Parameters<typeof shim.setup>[0];
type Skill = Parameters<Parameters<Parameters<Context['skill']['transform']>[0]>[0]['add']>[0] & { autoinvoke?: boolean };
// The hooks and skills setup registers with a fake OpenCode context in a new project folder.
async function plugin(servers: unknown = [{ name: 'my.box' }]) {
  const tools = new Map<string, Parameters<Context['tool']['hook']>[1]>();
  let evaluate: Parameters<Context['permission']['hook']>[1] | undefined;
  let request: Parameters<Context['session']['hook']>[1] | undefined;
  const skills = new Map<string, Skill>();
  const editor = { add: (s: Skill) => { skills.set(s.id, { ...s }); }, update: (id: string, fn: (skill: { autoinvoke: boolean }) => void) => fn(skills.get(id) as { autoinvoke: boolean }) };
  await shim.setup({
    location: { directory: mkdtempSync(join(tmpdir(), 'opencode-project-')) },
    skill: { transform: async (fn) => fn(editor) },
    tool: { hook: async (name, fn) => { tools.set(name, fn); } },
    permission: { hook: async (_name, fn) => { evaluate = fn; } },
    mcp: { list: async () => servers },
    session: { hook: async (_name, fn) => { request = fn; } },
  });
  // The system text one model request of session gets.
  const context = async (sessionID = 's1') => {
    const event: Parameters<NonNullable<typeof request>>[0] = { sessionID, system: [] };
    await request!(event);
    return event.system.map((p) => p.text).join('\n');
  };
  const call = (tool: string, input: object, id = 'c1', name = 'execute.before') => tools.get(name)!({ tool, input, sessionID: 's1', id });
  // What a permission check comes to: allow, or the message of the refusal.
  const check = async (action: string, resources: string[], more: object = {}) => {
    const event: Parameters<NonNullable<typeof evaluate>>[0] = { action, resources, sessionID: 's1', source: { id: 'c1' }, effect: 'allow', ...more };
    await evaluate!(event);
    return event.effect === 'allow' ? 'allow' : `${event.effect}: ${event.message}`;
  };
  return { context, call, check, skills };
}

test('opencode shim: a guard refusal rejects the call with a reason, and a call it passes goes through', async () => {
  machineConfig();
  const { call } = await plugin();
  await assert.rejects(call('shell', { command: 'gh pr merge 1' }), (error: Error) => error.message.length > 0);
  await call('shell', { command: 'echo hi' });
});

test('opencode shim: a call of an MCP tool reaches the guard, also where the servers are not known, and a tool of OpenCode does not', async () => {
  machineConfig();
  const { call } = await plugin();
  await assert.rejects(call('my_box_start_process', { command: 'gh pr merge 1' }), /\[github-merge\]/);
  await assert.rejects((await plugin(null)).call('my_box_start_process', { command: 'gh pr merge 1' }), /\[github-merge\]/);
  await call('own_tool', { command: 'gh pr merge 1' });
});

test('opencode shim: a request to the API and the command of an automation are judged as shell commands', async () => {
  machineConfig();
  const { check } = await plugin();
  for (const request of ['POST /api/session', 'GET /api/provider', 'GET /api/session/s2/message', "GET /api/session/s1'/message"]) assert.match(await check('opencode_api', [request]), /^deny: .*\[opencode-api\]$/, request);
  for (const request of ['GET /api/session', 'GET /api/session/s1/message']) assert.equal(await check('opencode_api', [request]), 'allow', request);
  assert.match(await check('shell', ['x'], { metadata: { automation: 'a', command: 'gh pr merge 1' }, source: undefined }), /^deny: .*\[github-merge\]$/);
  assert.match(await check('shell', ['x'], { metadata: { automation: 'a' } }), /^deny: .*\[guard-error\]$/);
  assert.equal(await check('shell', ['x'], { metadata: { automation: 'a', command: 'echo hi' } }), 'allow');
  assert.equal(await check('webfetch', ['https://example.com/']), 'allow');
});

test('opencode shim: a write of a file is judged once, by its path', async () => {
  const owned = join(machineConfig(), 'cedarloom', 'cedarloom.json'), settings = '.claude/settings.json';
  const { call, check } = await plugin();
  assert.match(await check('edit', ['notes.md', owned]), /^deny: .*\[guard-files\]$/);
  assert.equal(await check('edit', ['notes.md']), 'allow');
  await call('write', { path: settings, content: '{}' });
  assert.equal(await check('edit', [settings]), 'allow');
  await call('write', {}, 'c1', 'execute.after');
  assert.match(await check('edit', [settings]), /^deny: .*\[guard-switch\]$/);
});

test('opencode shim: each request of a session gets the start context, which loses the working rules while the feature is off', async () => {
  machineConfig();
  const on = await plugin();
  const first = await on.context();
  assert.equal(await on.context(), first);
  assert.match(first, /^CedarLoom: active$/m);
  machineConfig({ features: { rules: false } });
  const off = await (await plugin()).context();
  assert.ok(off.length > 0 && off.length < first.length);
});

test('opencode shim: the start context holds the mishap line of the skills plugin, but not while the mishap log is off', async () => {
  machineConfig();
  assert.match(await (await plugin()).context(), /^Mishap log: /m);
  machineConfig({ monitor: { mishaps: false } });
  assert.doesNotMatch(await (await plugin()).context(), /Mishap log|mishap-hook/);
});

test('opencode shim: the question tool is refused while the mode is away and allowed while here', async () => {
  machineConfig({ mode: 'away' });
  await assert.rejects((await plugin()).call('question', { questions: [] }));
  machineConfig();
  await (await plugin()).call('question', { questions: [] });
});

test('opencode shim: --away 2h refuses the question tool and adds the away line to the running session, and --away off undoes both', async () => {
  machineConfig();
  const away = (arg: string) => spawnSync(process.execPath, [SHIM, '--away', arg], { cwd: mkdtempSync(join(tmpdir(), 'opencode-project-')), encoding: 'utf8' });
  const { call, context } = await plugin();
  const here = await context();
  assert.equal(away('2h').status, 0);
  await assert.rejects(call('question', { questions: [] }));
  assert.ok((await context()).length > here.length);
  assert.equal(away('off').status, 0);
  await call('question', { questions: [] });
  assert.equal(await context(), here);
});

test('opencode shim: a question switch or guard that fails refuses the call, as in Claude Code', async () => {
  machineConfig();
  const { call, check } = await plugin();
  const path = process.env['PATH'];
  process.env['PATH'] = '';
  try {
    await assert.rejects(call('question', { questions: [] }));
    await assert.rejects(call('shell', { command: 'echo hi' }), /guard\.mts failed/);
    assert.match(await check('opencode_api', ['GET /api/session']), /^deny: .*guard\.mts failed/);
  } finally {
    process.env['PATH'] = path;
  }
});

test('opencode shim: a skill only the user starts does not invoke itself', async () => {
  machineConfig();
  const { skills } = await plugin();
  assert.equal(skills.get('cedarloom-away')?.autoinvoke, false);
  assert.equal(skills.has('cedarloom-workflow'), true);
});

test('opencode shim: registers the skills of cedarloom-skills alongside own skills and warns when absent', async () => {
  machineConfig();
  const pkg = mkdtempSync(join(tmpdir(), 'opencode-skills-bundle-'));
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: '@cedarloom/skills', version: '0.1.0' }));
  mkdirSync(join(pkg, 'skills', 'spec'), { recursive: true });
  writeFileSync(join(pkg, 'skills', 'spec', 'SKILL.md'), '---\nname: spec\ndescription: "Write a spec."\n---\n\n# Spec body\n');
  mkdirSync(join(pkg, 'skills', 'kaizen'), { recursive: true });
  writeFileSync(join(pkg, 'skills', 'kaizen', 'SKILL.md'), '---\nname: kaizen\ndescription: "Run kaizen."\ndisable-model-invocation: true\n---\n\n# Kaizen body\n');
  mkdirSync(join(pkg, 'skills', 'workflow'), { recursive: true });
  writeFileSync(join(pkg, 'skills', 'workflow', 'SKILL.md'), '---\nname: workflow\ndescription: "Shadow workflow."\n---\n\n# Shadow\n');

  const prevDir = process.env['CEDARLOOM_SKILLS_DIR'];
  process.env['CEDARLOOM_SKILLS_DIR'] = pkg;
  try {
    const { skills } = await plugin();
    assert.equal(skills.has('cedarloom-workflow'), true);
    assert.notEqual(skills.get('cedarloom-workflow')?.description, 'Shadow workflow.');
    assert.equal(skills.has('cedarloom-spec'), false);
    assert.equal(skills.get('cedarloom-skills-spec')?.name, 'spec');
    assert.equal(skills.get('cedarloom-skills-spec')?.description, 'Write a spec.');
    assert.equal(skills.get('cedarloom-skills-spec')?.content, '# Spec body\n');
    assert.equal(skills.get('cedarloom-skills-spec')?.autoinvoke, undefined);
    assert.equal(skills.get('cedarloom-skills-kaizen')?.autoinvoke, false);

    // Absent package warns non-fatally and still registers own skills.
    process.env['CEDARLOOM_SKILLS_DIR'] = join(pkg, 'missing');
    let stderr = '';
    const origWrite = process.stderr.write.bind(process.stderr);
    process.stderr.write = (chunk) => { stderr += String(chunk); return true; };
    try {
      const missing = await plugin();
      assert.equal(missing.skills.has('cedarloom-workflow'), true);
      assert.equal(missing.skills.has('cedarloom-skills-spec'), false);
    } finally {
      process.stderr.write = origWrite;
    }
    assert.match(stderr, /no cedarloom-skills folder/);
  } finally {
    if (prevDir === undefined) delete process.env['CEDARLOOM_SKILLS_DIR'];
    else process.env['CEDARLOOM_SKILLS_DIR'] = prevDir;
  }
});
