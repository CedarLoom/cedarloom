// The folder a call of Copilot's shell starts in: hooks/copilot.mts tells the guard where the hook input does not name it, and the refusal how
// to name it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ADAPTER = fileURLToPath(new URL('../hooks/copilot.mts', import.meta.url));

test('copilot adapter: a relative path that may lead to a guarded file is refused in a shell named by its id until the command names its folder, and passes in a new shell', () => {
  const home = mkdtempSync(join(tmpdir(), 'copilot-folder-')), cwd = join(home, 'project');
  for (const folder of [cwd, join(home, '.copilot'), join(home, '.config', 'cedarloom')]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(home, '.copilot', 'config.json'), '{}');
  const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), CEDARLOOM_STATE_DIR: join(home, 'state'), COPILOT_HOME: join(home, '.copilot') };
  const reason = (command: string, shell: object = { shellId: '1' }) => {
    const run = spawnSync(process.execPath, [ADAPTER, 'preToolUse', 'hooks/guard/guard.mts', '--agent', 'copilot'], { cwd, env, encoding: 'utf8', input: JSON.stringify({ sessionId: 's', cwd, toolName: 'bash', toolArgs: { command, ...shell } }) });
    return run.stdout ? (JSON.parse(run.stdout) as { permissionDecisionReason?: string }).permissionDecisionReason : null;
  };
  assert.ok(reason('rm config.json')?.includes(`start it with cd and the absolute path of their folder, such as cd ${JSON.stringify(cwd)} && ...`));
  assert.equal(reason(`cd ${JSON.stringify(cwd)} && rm config.json`), null);
  assert.equal(reason('rm package.json'), null);
  assert.equal(reason('rm config.json', {}), null);
});

test('copilot adapter: a refusal is passed on with and without a rule id, and says how to name the folder where its rule reads one', () => {
  const home = mkdtempSync(join(tmpdir(), 'copilot-refusal-')), hook = join(home, 'hook.mjs');
  const script = relative(fileURLToPath(new URL('..', import.meta.url)), hook);
  const answered = (reason: string | undefined, toolName = 'bash') => {
    // It reads its input, as each script does: input left unread keeps its thread running.
    writeFileSync(hook, `process.stdin.resume(); console.log(${JSON.stringify(JSON.stringify({ hookSpecificOutput: { permissionDecision: 'deny', permissionDecisionReason: reason } }))});`);
    const run = spawnSync(process.execPath, [ADAPTER, 'preToolUse', script], { cwd: home, encoding: 'utf8', input: JSON.stringify({ sessionId: 's', cwd: home, toolName, toolArgs: { command: 'x', shellId: '1', path: 'x' } }) });
    const { permissionDecision, permissionDecisionReason } = JSON.parse(run.stdout) as Record<string, string>;
    assert.equal(permissionDecision, 'deny', reason);
    return permissionDecisionReason!.includes('start it with cd');
  };
  for (const reason of [undefined, 'refused', 'refused a push it cannot read', 'refused [github-merge]', '[guard-files] is not at the end']) assert.equal(answered(reason), false, reason);
  for (const reason of ['x [git-push-unread]', 'x [guard-files]', 'x [guard-switch]', 'x [guard-shell]', 'x [owner-files]', 'could not check this command (more than 9 paths), so it is refused. [guard-error]']) assert.equal(answered(reason), true, reason);
  assert.equal(answered('x [guard-files]', 'edit'), false);
});
