import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../mishap.mts', import.meta.url));

test('mishap add: a new cause writes its file, the same slug again appends a Seen line instead of a second file', () => {
  const root = mkdtempSync(join(tmpdir(), 'mishap-'));
  const env = { ...process.env, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') };
  const add = (who, cost) => {
    const r = spawnSync(process.execPath, [SCRIPT, 'add', '--slug', 'guard-refuses-heredoc', '--kind', 'rule blocked work', '--cost', cost, '--who', who, '--text', 'The guard refused a heredoc.'], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  add('builder in repo a', '3 retries');
  add('reviewer in repo b', '10 minutes');
  const folder = join(root, 'state', 'cedarloom', 'mishaps');
  assert.deepEqual(readdirSync(folder), ['guard-refuses-heredoc.md']);
  const text = readFileSync(join(folder, 'guard-refuses-heredoc.md'), 'utf8');
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  assert.equal(text, `# Guard refuses heredoc

- When: ${date}
- Who: builder in repo a
- Kind: rule blocked work
- Cost: 3 retries
- Status: new

The guard refused a heredoc.

## Seen
- ${date} builder in repo a: 3 retries
- ${date} reviewer in repo b: 10 minutes
`);
});
