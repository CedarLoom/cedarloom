// The examples each rule of the guard carries: the guard refuses the refused ones by that rule and lets the others pass.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import type { RuleExample } from '@cedarloom/config/guard-rules';
import { ruleRows } from '../src/rules.mts';
import { decideHook } from './guard-helper.mts';

// A home where what the examples need holds: a repository, the extension acme, o/r watched and a gh that shows no issue.
function machine() {
  const home = mkdtempSync(join(tmpdir(), 'guard-examples-')), cwd = join(home, 'work'), bin = join(home, 'bin');
  const acme = join(home, '.local', 'state', 'cedarloom', 'extensions', 'acme', 'bin'), config = join(home, '.config', 'cedarloom');
  for (const folder of [acme, config, bin, join(cwd, '.claude')]) mkdirSync(folder, { recursive: true });
  const git = (...args: string[]) => assert.equal(spawnSync('git', ['-C', cwd, ...args]).status, 0, args.join(' '));
  git('init', '-q', '-b', 'main');
  git('remote', 'add', 'origin', join(home, 'none.git'));
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'init');
  writeFileSync(join(acme, 'sync.mjs'), '');
  writeFileSync(join(config, 'cedarloom.json'), JSON.stringify({ watch: { repos: { 'o/r': {} } } }));
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const env = { HOME: home, XDG_CONFIG_HOME: undefined, XDG_STATE_HOME: undefined, CEDARLOOM_STATE_DIR: undefined, CEDARLOOM_WORKER: undefined, PATH: `${bin}${delimiter}${process.env['PATH']}` };
  return (example: RuleExample) => {
    const call = typeof example === 'string' ? { tool_name: 'Bash', tool_input: { command: example } } : { tool_name: 'Write', tool_input: { file_path: example.path, content: example.text } };
    return decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', cwd, ...call }), { env, cwd });
  };
}

test('guard: each rule refuses its refused examples by its id and lets its passing ones pass', async () => {
  const ask = machine(), wrong: string[] = [], none: string[] = [];
  for (const { id, examples: { refused, passes } } of await ruleRows()) {
    if (!refused.length) none.push(id);
    assert.ok(passes.length, id);
    for (const [list, right] of [[refused, (said: string | null) => said?.endsWith(` [${id}]`)], [passes, (said: string | null) => said === null]] as const)
      for (const example of list) { const said = await ask(example); if (!right(said)) wrong.push(`${id}: ${JSON.stringify(example)}: ${said ?? 'passes'}`); }
  }
  assert.deepEqual(wrong, []);
  // Nothing a call says makes the guard fail.
  assert.deepEqual(none, ['guard-error']);
});
