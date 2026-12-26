// The daily cleanup's sweep of each agent's session scratch folders, at the places their host modules name.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('watcher scratch: the cleanup empties an old Antigravity CLI scratch folder though Claude Code\'s sweep fails, and keeps the conversation, an open one, the desktop app\'s and, without lsof or on a state folder the installed service does not serve, every one', async (t) => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-scratch-'))), bin = join(base, 'bin');
  // The watcher reads these on import. PATH finds no container engine.
  Object.assign(process.env, { XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config'), HOME: base, CLAUDE_CODE_TMPDIR: join(base, 'scratch'), PATH: bin,
    // As a watcher that a worker of the installed one starts inherits it.
    CEDARLOOM_SERVICE: 'launchd' });
  assert.equal(homedir(), base);
  const { DIR } = await import('../src/common.mts');
  const { cleanup } = await import('../src/poll/daily-cleanup.mts');
  const fill = (dir: string, name = 'f') => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, name), 'x'); return join(dir, name); };
  for (const dir of [DIR, bin]) mkdirSync(dir, { recursive: true });
  // A file in the place of Claude Code's scratch root.
  fill(join(base, 'scratch'), `claude-${process.getuid?.()}`);
  const [old, open] = ['00000001-0000-4000-8000-000000000000', '00000002-0000-4000-8000-000000000000'] as const;
  const cli = join(base, '.gemini', 'antigravity-cli'), desktop = join(base, '.gemini', 'antigravity', 'brain', old);
  const conversation = (dir: string) => ({ plan: fill(dir, 'plan.md'), scratch: fill(join(dir, 'scratch')) });
  const [ended, used, app] = [join(cli, 'brain', old), join(cli, 'brain', open), desktop].map(conversation);
  // Four days from now.
  const lines: string[] = [];
  t.mock.method(console, 'log', (line: string) => { lines.push(line); });
  const run = async () => { const now = Date.now() + 4 * 86_400_000, clock = t.mock.method(Date, 'now', () => now); await cleanup([], 7, false, null, 'daily'); clock.mock.restore(); };
  const service = join(DIR, 'cedarloom-watcher.service');
  writeFileSync(service, `[Service]\nWorkingDirectory=${DIR}\n`);
  await run();
  assert.ok(existsSync(ended!.scratch));
  writeFileSync(join(bin, 'lsof'), `#!/bin/sh\necho p1\necho 'n${join(cli, 'conversations', `${open}.db`)}'\n`, { mode: 0o755 });
  // A copy of the installed watcher's state folder: its service file names the other folder.
  writeFileSync(service, `[Service]\nWorkingDirectory=${DIR}-installed\n`);
  lines.length = 0;
  await run();
  await run();
  assert.ok(existsSync(ended!.scratch));
  assert.equal(lines.filter((line) => line.includes('left out: session scratch folders')).length, 1);
  writeFileSync(service, `[Service]\nWorkingDirectory=${DIR}\n`);
  await run();
  assert.equal(existsSync(ended!.scratch), false);
  for (const file of [ended!.plan, used!.plan, used!.scratch, app!.plan, app!.scratch]) assert.ok(existsSync(file), file);
  rmSync(base, { recursive: true });
});
