import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const state = mkdtempSync(join(tmpdir(), 'watcher-pr-files-'));
process.env['XDG_STATE_HOME'] = state;
mkdirSync(join(state, 'cedarloom', 'watcher'), { recursive: true });
// gh: the files query gets one open pull request and its files.
const bin = join(state, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  *graphql*) echo '{"data":{"repository":{"p12":{"headRefOid":"${'a'.repeat(40)}","files":{"nodes":[{"path":"docs/watcher.md"},{"path":"src/a.ts"}]}}}}}' ;;
  *) echo "[]" ;;
esac
`);
chmodSync(join(bin, 'gh'), 0o755);
process.env['PATH'] = `${bin}:${process.env['PATH']}`;
const { readPrFiles } = await import('../src/issues.mts');

test('watcher: an open pull request\'s changed files are read by its head', () => {
  const poll: Parameters<typeof readPrFiles>[2] = { prFiles: new Map() };
  readPrFiles('o/r', [{ number: 12, headRefOid: 'a'.repeat(40) }], poll);
  assert.deepEqual([...poll.prFiles], [['o/r#12', { head: 'a'.repeat(40), files: ['docs/watcher.md', 'src/a.ts'] }]]);
});
