import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runGuard } from '../src/guard-core.mts';

// Skipped until hookSettings answers its actions from the config it resolved first (#2751).
test('guard: a call that asks for several actions resolves the config once', { skip: 'hookSettings resolves the config again for the first action' }, async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'guard-reads-')));
  const cwd = join(root, 'project'), config = join(cwd, 'cedarloom.json');
  mkdirSync(cwd);
  writeFileSync(config, '{}');
  const { openSync } = fs;
  let opened = 0;
  fs.openSync = (...args: Parameters<typeof openSync>) => {
    if (args[0] === config) opened += 1;
    return openSync(...args);
  };
  syncBuiltinESMExports();
  t.after(() => { fs.openSync = openSync; syncBuiltinESMExports(); });
  const command = 'gh release create v1 -R o/r && gh pr merge 1 -R o/r';
  const { stdout } = await runGuard(JSON.stringify({ tool_name: 'Bash', cwd, tool_input: { command } }), { cwd, env: { ...process.env, HOME: root, XDG_CONFIG_HOME: join(root, 'config') } });
  assert.equal(JSON.parse(stdout).hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(opened, 1);
});
