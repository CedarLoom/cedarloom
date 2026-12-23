// The folder of Copilot's shell, which its hook input does not name: hooks/copilot.mts tells the guard so, and the refusal how to name it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ADAPTER = fileURLToPath(new URL('../hooks/copilot.mts', import.meta.url));

test('copilot adapter: a relative path that may lead to a guarded file passes once the command names its folder', () => {
  const home = mkdtempSync(join(tmpdir(), 'copilot-folder-')), cwd = join(home, 'project');
  for (const folder of [cwd, join(home, '.copilot'), join(home, '.config', 'cedarloom')]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(home, '.copilot', 'config.json'), '{}');
  const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config'), CEDARLOOM_STATE_DIR: join(home, 'state'), COPILOT_HOME: join(home, '.copilot') };
  const reason = (command: string) => {
    const run = spawnSync(process.execPath, [ADAPTER, 'preToolUse', 'hooks/guard/guard.mts', '--agent', 'copilot'], { cwd, env, encoding: 'utf8', input: JSON.stringify({ sessionId: 's', cwd, toolName: 'bash', toolArgs: { command } }) });
    return run.stdout ? (JSON.parse(run.stdout) as { permissionDecisionReason?: string }).permissionDecisionReason : null;
  };
  assert.ok(reason('rm config.json')?.includes(`start it with cd and the absolute path of their folder, such as cd ${JSON.stringify(cwd)} && ...`));
  assert.equal(reason(`cd ${JSON.stringify(cwd)} && rm config.json`), null);
  assert.equal(reason('rm package.json'), null);
});
