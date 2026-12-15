import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { check, loadConfig } from '../../plugins/cedarloom/skills/audit/scripts/token-budget.mts';

// Every warning lands in the report of each pull request that changes the text agents load.
test("this repository's token budget report has no warnings", () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  assert.deepEqual(check(root, loadConfig(root), undefined, true).warnings, []);
});
