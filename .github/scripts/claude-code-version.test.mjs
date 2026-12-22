import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { problems } from './claude-code-version.mjs';

function repository(t, pin, readme) {
  const root = mkdtempSync(join(tmpdir(), 'cl-version-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = {
    'plugins/cedarloom/core/release.json': '{"claudeCode": ">=2.1.345"}',
    '.github/claude-code/package.json': `{"dependencies": {"@anthropic-ai/claude-code": "${pin}"}}`,
    'README.md': readme,
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

test('a pin below or above the minimum fails', (t) => {
  for (const pin of ['2.1.330', '2.1.346']) {
    assert.deepEqual(problems(repository(t, pin, 'Claude Code 2.1.345 or later, Node.js 22.18.0.')), [`.github/claude-code/package.json pins ${pin}, the minimum in release.json is 2.1.345`]);
  }
});

test('a README that names another version, or none, fails', (t) => {
  assert.deepEqual(problems(repository(t, '2.1.345', '2.1.345 here, 2.2.0 there')), ['README.md names 2.2.0, the minimum in release.json is 2.1.345']);
  assert.deepEqual(problems(repository(t, '2.1.345', 'no version')), ['README.md does not name the minimum 2.1.345']);
});
