import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DIR } from '@cedarloom/watcher/common';
import { guardFailures } from '../../watcher/src/poll/machine-checks.mts';
import { copyPlugin } from '../../shared/test/bundled.mts';

const PLUGIN = fileURLToPath(new URL('../../../plugins/cedarloom/', import.meta.url));
const BROKEN = {
  'throws at import': "throw new Error('no import\\nsecond line');",
  'throws while deciding': "export const runGuard = async () => { throw new Error('no decision\\nsecond line'); };",
};
const FIRST = { 'throws at import': 'no import', 'throws while deciding': 'no decision' };

// The plugin's folder in a copy of the checkout, with a guard module that is broken as given; files: other files of the checkout, by path.
const copies = new Map<string, string>();
function broken(how: keyof typeof BROKEN, files: Record<string, string> = {}) {
  if (!Object.keys(files).length && copies.has(how)) return copies.get(how)!;
  const root = mkdtempSync(join(tmpdir(), 'guard-closed-'));
  const plugin = copyPlugin(root);
  if (!Object.keys(files).length) copies.set(how, plugin);
  writeFileSync(join(root, 'packages/guard/src/guard-core.mts'), BROKEN[how]);
  for (const [f, text] of Object.entries(files)) writeFileSync(join(root, f), text);
  return plugin;
}
const input = { hook_event_name: 'PreToolUse', session_id: 's', cwd: tmpdir(), tool_name: 'Bash', tool_input: { command: 'echo hi' } };
const run = (script: string, args: string[], stdin: object) => spawnSync(process.execPath, [script, ...args], { input: JSON.stringify(stdin), encoding: 'utf8' });

for (const how of Object.keys(BROKEN) as (keyof typeof BROKEN)[]) {
  for (const args of [[], ['--agent', 'codex']]) {
    test(`guard ${how}: ${args[1] ?? 'claude'} gets a deny in its hook format`, () => {
      const out = run(join(broken(how), 'hooks/guard/guard.mts'), args, input);
      assert.equal(out.status, 0);
      const { permissionDecision, permissionDecisionReason } = JSON.parse(out.stdout).hookSpecificOutput;
      assert.equal(permissionDecision, 'deny');
      assert.ok(permissionDecisionReason.includes(FIRST[how]) && !permissionDecisionReason.includes('second line'));
      assert.ok(out.stderr.startsWith('cedarloom: '));
    });
  }
  test(`guard ${how}: the failure is kept for the watcher's log and doctor`, () => {
    const state = mkdtempSync(join(tmpdir(), 'guard-closed-state-'));
    const out = spawnSync(process.execPath, [join(broken(how), 'hooks/guard/guard.mts'), '--agent', 'codex'], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, XDG_STATE_HOME: state } });
    assert.equal(JSON.parse(out.stdout).hookSpecificOutput.permissionDecision, 'deny');
    const kept = JSON.parse(readFileSync(join(state, 'cedarloom', 'watcher', 'guard-failure.json'), 'utf8'));
    assert.deepEqual({ agent: kept.agent, cause: kept.cause }, { agent: 'codex', cause: FIRST[how] });
  });
  test(`guard ${how}: antigravity gets a deny in its format`, () => {
    const call = { hookEventName: 'PreToolUse', cwd: tmpdir(), toolCall: { name: 'run_command', args: { CommandLine: 'echo hi' } } };
    const out = run(join(broken(how), 'hooks/antigravity.mts'), ['hooks/guard/guard.mts', '--agent', 'antigravity'], call);
    assert.equal(out.status, 0);
    const answer = JSON.parse(out.stdout);
    assert.equal(answer.decision, 'deny');
    assert.ok(answer.reason.includes(FIRST[how]));
  });
}

test('guard: the repair it names is its host\'s own: cedarloom update, and for OpenCode, which that does not touch, its clone', () => {
  // Its real path, as the guard names its own folder.
  const root = realpathSync(broken('throws at import'));
  const reason = (args: string[]) => JSON.parse(run(join(root, 'hooks/guard/guard.mts'), args, input).stdout).hookSpecificOutput.permissionDecisionReason;
  for (const args of [[], ['--agent', 'codex'], ['--agent', 'antigravity']]) assert.match(reason(args), /Run `cedarloom update` to repair it\. \[guard-error\]$/);
  const opencode = reason(['--agent', 'opencode']);
  assert.ok(opencode.endsWith(`Run \`git -C "${root}" restore . && git -C "${root}" pull\` to repair it. [guard-error]`), opencode);
  assert.ok(!opencode.includes('cedarloom update'), opencode);
});

test('guard: a forge whose module cannot load refuses the calls that reach that forge, and no other', () => {
  const root = mkdtempSync(join(tmpdir(), 'guard-forge-'));
  const script = join(copyPlugin(root), 'hooks/guard/guard.mts');
  writeFileSync(join(root, 'packages/tracker-gitlab/src/guard.mts'), "throw new Error('no gitlab module');");
  const answer = (command: string) => run(script, [], { ...input, tool_input: { command } }).stdout;
  for (const command of ['echo hi', 'gh pr view 1', 'curl https://api.github.com/repos/o/r']) assert.equal(answer(command), '', command);
  for (const command of ['glab mr view 1', 'curl https://gitlab.com/api/v4/projects/1']) assert.match(answer(command), /"deny".*no gitlab module/, command);
});

test('guard: its compiled code goes to a folder only the user opens, never in a sandbox, and a cache that fails changes no answer', () => {
  const guard = (command: string, { blocked, sandbox = '' }: { blocked?: boolean; sandbox?: string } = {}) => {
    const state = mkdtempSync(join(tmpdir(), 'guard-cache-state-'));
    const cache = join(state, 'cedarloom', 'compile-cache');
    if (blocked) {
      mkdirSync(join(state, 'cedarloom'));
      writeFileSync(cache, 'no folder');
    }
    const out = spawnSync(process.execPath, [join(PLUGIN, 'hooks/guard/guard.mts')], { input: JSON.stringify({ ...input, tool_input: { command } }), encoding: 'utf8', env: { ...process.env, NODE_COMPILE_CACHE: '', CEDARLOOM_SANDBOX: sandbox, XDG_STATE_HOME: state } });
    assert.equal(out.status, 0, out.stderr);
    return { cache, refused: out.stdout !== '' && JSON.parse(out.stdout).hookSpecificOutput.permissionDecision === 'deny' };
  };
  const { cache } = guard('echo hi');
  assert.equal(statSync(cache).mode & 0o777, 0o700);
  assert.ok(readdirSync(cache).length > 0);
  assert.equal(existsSync(guard('echo hi', { sandbox: 'srt' }).cache), false);
  for (const [command, refused] of [['echo hi', false], ['gh pr merge 1', true]] as [string, boolean][]) assert.equal(guard(command, { blocked: true }).refused, refused, command);
});

// The refusal of one shell call through OpenCode's shim, copied with the plugin's other parts.
async function opencodeCall(root: string) {
  const hooks: Record<string, (event: object) => Promise<unknown>> = {};
  const shim = (await import(pathToFileURL(join(root, 'hooks/opencode.mts')).href)).default;
  await shim.setup({
    location: { directory: tmpdir() },
    skill: { transform: async () => {} },
    tool: { hook: async (name: string, fn: (event: object) => Promise<unknown>) => { hooks[name] = fn; } },
    permission: { hook: async () => {} },
    session: { hook: async () => {} },
  });
  return hooks['execute.before']!({ tool: 'shell', input: { command: 'echo hi' }, sessionID: 's1' });
}
for (const how of Object.keys(BROKEN) as (keyof typeof BROKEN)[]) {
  test(`guard ${how}: opencode refuses the call by a throw`, async () => {
    await assert.rejects(opencodeCall(broken(how)), (error) => (error as Error).message.includes(FIRST[how]));
  });
}
test('opencode: a core module that fails to load refuses the guarded call and keeps the hook registered', async () => {
  await assert.rejects(opencodeCall(broken('throws at import', { 'packages/shared/src/git.mts': "throw new Error('no git module');" })), /no git module/);
});

test('guard failure: the watcher notices a kept failure once per cause a day', () => {
  mkdirSync(DIR, { recursive: true });
  const keep = (at: string, cause: string) => writeFileSync(join(DIR, 'guard-failure.json'), JSON.stringify({ at, agent: 'codex', cause }));
  const now = Date.parse('2026-12-21T05:00:00.000Z'), day = 24 * 3_600_000;
  keep('2026-12-21T04:00:00.000Z', 'no import');
  assert.equal(guardFailures(now).length, 1);
  assert.equal(guardFailures(now).length, 0);
  keep('2026-12-21T04:30:00.000Z', 'no import');
  assert.equal(guardFailures(now).length, 0);
  keep('2026-12-21T04:40:00.000Z', 'no decision');
  assert.equal(guardFailures(now).length, 1);
  keep('2026-12-22T06:00:00.000Z', 'no decision');
  assert.equal(guardFailures(now + day + 1).length, 1);
});

test('guard probe: a guard hook that does not start or cannot decide is a problem, a working one none', async () => {
  const probe = async (root: string) => (await import(pathToFileURL(join(root, '../../packages/guard/src/probe.mts')).href)).guardProblem();
  assert.equal(await probe(PLUGIN), null);
  assert.notEqual(await probe(broken('throws at import')), null);
  assert.notEqual(await probe(broken('throws at import', { 'packages/shared/src/atomic-write.mts': "throw new Error('no module');" })), null);
  assert.notEqual(await probe(broken('throws at import', { 'plugins/cedarloom/hooks/guard/guard.mts': 'not javascript (' })), null);
});
