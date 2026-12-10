import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const state = mkdtempSync(join(tmpdir(), 'watcher-park-'));
process.env.XDG_STATE_HOME = state;
const dir = join(state, 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(state, 'cedarloom', 'coordinate'), { recursive: true });
// gh logs each call; a GraphQL call gets one open pull request and its files, any other call an empty list.
const bin = join(state, 'bin');
mkdirSync(bin);
const calls = join(state, 'gh.log');
writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
echo "$*" >> '${calls}'
case "$*" in
  *graphql*) echo '{"data":{"repository":{"p12":{"headRefOid":"${'a'.repeat(40)}","files":{"nodes":[{"path":"docs/watcher.md"},{"path":"src/a.ts"}]}}}}}' ;;
  *) echo "[]" ;;
esac
`);
chmodSync(join(bin, 'gh'), 0o755);
process.env.PATH = `${bin}:${process.env.PATH}`;
const { cycle, openFiles } = await import('../watcher/cedarloom.mts');

test('watcher: an open pull request names the files it changes', () => {
  const open = openFiles('o/r', [{ number: 12, headRefOid: 'a'.repeat(40) }], { prFiles: new Map() });
  assert.deepEqual(open, [{ by: '#12', files: ['docs/watcher.md', 'src/a.ts'] }]);
});

test('watcher: a coordinator whose worker parked gives its issue the ready label back and keeps the files and branch for the next start', () => {
  // A fake runtime: the coordinator has ended, its worker for #5 parked on docs/watcher.md without a pull request.
  const adapter = join(state, 'fake-adapter.mjs');
  writeFileSync(adapter, `const [cmd, id] = process.argv.slice(2);
if (cmd === 'stop') console.log(JSON.stringify({ job: id, stopped: true }));
else if (id === 'worker') console.log(JSON.stringify({ job: id, status: 'done', branch: 'feat/5-x', result: { question: null, reason: null, parked: ['docs/watcher.md'] } }));
else console.log(JSON.stringify({ job: id, status: 'done', result: null }));
`);
  const started = new Date(Date.now() - 60_000).toISOString();
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'coord', runtime: adapter, repo: 'o/r', issues: [5], ready: 'cl:ready', branch: 'cedarloom/coordinate-5', started }]));
  writeFileSync(join(state, 'cedarloom', 'coordinate', 'o-r-5.job'), JSON.stringify({ job: 'worker', runtime: adapter }));
  cycle({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), readyLabelled: new Set(), labelers: new Map(), red: new Map(), prFiles: new Map() });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'parked.json'), 'utf8')), { 'o/r#5': { files: ['docs/watcher.md'], branch: 'feat/5-x' } });
  const log = readFileSync(calls, 'utf8');
  assert.match(log, /-X POST repos\/o\/r\/issues\/5\/labels -f labels\[\]=cl:ready/);
  assert.doesNotMatch(log, /labels\[\]=needs-owner/);
});
