import assert from 'node:assert/strict';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { check, loadConfig } from './token-budget.mjs';

// Every warning lands in the report of each pull request that changes the text agents load.
test("this repository's token budget report has no warnings", () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  assert.deepEqual(check(root, loadConfig(root), undefined, true).warnings, []);
});

// A Claude Code session lock under .claude/ makes the folder exist; the references to a skill the setup skill writes stay no warning.
test('a session lock file under .claude/ adds no warning', (t) => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const folder = fileURLToPath(new URL('../../.claude', import.meta.url));
  if (existsSync(folder)) return t.skip('.claude/ exists');
  mkdirSync(folder);
  t.after(() => rmSync(folder, { recursive: true }));
  writeFileSync(`${folder}/scheduled_tasks.lock`, '{"pid":1}');
  assert.deepEqual(check(root, loadConfig(root), undefined, true).warnings, []);
});
