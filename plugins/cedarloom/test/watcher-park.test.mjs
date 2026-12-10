import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const state = mkdtempSync(join(tmpdir(), 'watcher-park-'));
process.env.XDG_STATE_HOME = state;
const dir = join(state, 'cedarloom', 'watcher');
const coordinate = join(state, 'cedarloom', 'coordinate');
mkdirSync(dir, { recursive: true });
mkdirSync(coordinate, { recursive: true });
// gh logs each call with its input. The files query gets one open pull request and its files, the issue query an open issue that no
// pull request closes, a branch's pull request list the file branch-prs (empty until a test writes it), any other call an empty list.
const bin = join(state, 'bin');
mkdirSync(bin);
const calls = join(state, 'gh.log');
const branchPrs = join(state, 'branch-prs');
writeFileSync(branchPrs, '[]');
writeFileSync(join(bin, 'gh'), `#!/bin/sh
input=''
while IFS= read -r line || [ -n "$line" ]; do input="$input $line"; done
echo "$* <<$input>>" >> '${calls}'
case "$*" in
  *closedByPullRequestsReferences*) echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  *graphql*) echo '{"data":{"repository":{"p12":{"headRefOid":"${'a'.repeat(40)}","files":{"nodes":[{"path":"docs/watcher.md"},{"path":"src/a.ts"}]}}}}}' ;;
  *--head*) cat '${branchPrs}' ;;
  *) echo "[]" ;;
esac
`);
chmodSync(join(bin, 'gh'), 0o755);
process.env.PATH = `${bin}:${process.env.PATH}`;
const { cycle, openFiles } = await import('../watcher/cedarloom.mts');

// A fake runtime: the coordinator has ended; each worker's status is the file status-<job>.json.
const adapter = join(state, 'fake-adapter.mjs');
writeFileSync(adapter, `import { readFileSync } from 'node:fs';
const [cmd, id] = process.argv.slice(2);
if (cmd === 'stop') console.log(JSON.stringify({ job: id, stopped: true }));
else if (id.startsWith('coord')) console.log(JSON.stringify({ job: id, status: 'done', result: null }));
else console.log(readFileSync(${JSON.stringify(join(state, 'status-'))} + id + '.json', 'utf8'));
`);
const status = (id, s) => writeFileSync(join(state, `status-${id}.json`), JSON.stringify({ job: id, ...s }));
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), readyLabelled: new Set(), labelers: new Map(), red: new Map(), prFiles: new Map(), empty: new Set(), reviewsAsked: new Map() });
// The gh calls of one cycle.
const run = () => {
  writeFileSync(calls, '');
  cycle(memory());
  return readFileSync(calls, 'utf8');
};
const coordinator = (id, issues, workers) => {
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: id, runtime: adapter, repo: 'o/r', issues, ready: 'cl:ready', branch: `cedarloom/${id}`, started: new Date(Date.now() - 60_000).toISOString() }]));
  for (const [n, job] of Object.entries(workers)) writeFileSync(join(coordinate, `o-r-${n}.job`), JSON.stringify({ job, runtime: adapter }));
};

test('watcher: an open pull request names the files it changes', () => {
  const open = openFiles('o/r', [{ number: 12, headRefOid: 'a'.repeat(40) }], { prFiles: new Map() });
  assert.deepEqual(open, [{ by: '#12', files: ['docs/watcher.md', 'src/a.ts'] }]);
});

test('watcher: a coordinator that ends while its worker runs leaves the issue to that worker, whose parked draft later finishes it', () => {
  coordinator('coord', [5], { 5: 'worker5' });
  status('worker5', { status: 'running', branch: 'feat/5-x', result: null });
  const ended = run();
  // The claim's ready label goes; cl:session stays and no needs-owner comes while the worker runs.
  assert.match(ended, /-X DELETE repos\/o\/r\/issues\/5\/labels\/cl%3Aready/);
  assert.doesNotMatch(ended, /issues\/5\/labels\/cl%3Asession/);
  assert.doesNotMatch(ended, /needs-owner|issue comment/);

  // The worker parks after its coordinator ended: a draft pull request on its branch.
  writeFileSync(branchPrs, JSON.stringify([{ number: 9, headRefName: 'feat/5-x', isCrossRepository: false, createdAt: new Date().toISOString(), closedAt: null }]));
  status('worker5', { status: 'done', branch: 'feat/5-x', result: { pr: 'https://github.com/o/r/pull/9', question: null, reason: null } });
  const parked = run();
  assert.match(parked, /-X DELETE repos\/o\/r\/issues\/5\/labels\/cl%3Asession/);
  assert.doesNotMatch(parked, /issues\/5\/labels -f labels\[\]=needs-owner|issue comment 5/);
  writeFileSync(branchPrs, '[]');
});

test('watcher: a worker that outlived its coordinator and failed or asked without a pull request gives its issue to the owner', () => {
  coordinator('coord2', [6, 7], { 6: 'worker6', 7: 'worker7' });
  status('worker6', { status: 'running', branch: 'feat/6-x', result: null });
  status('worker7', { status: 'running', branch: 'feat/7-x', result: null });
  assert.doesNotMatch(run(), /needs-owner/);

  status('worker6', { status: 'failed', branch: 'feat/6-x', result: { question: null, reason: 'The tests do not build.' } });
  status('worker7', { status: 'done', branch: 'feat/7-x', result: { question: 'Which port?', reason: null } });
  const after = run();
  for (const n of [6, 7]) {
    assert.match(after, new RegExp(`-X DELETE repos/o/r/issues/${n}/labels/cl%3Asession`));
    assert.match(after, new RegExp(`-X POST repos/o/r/issues/${n}/labels -f labels\\[\\]=needs-owner`));
  }
  assert.match(after, /issue comment 6 -R o\/r --body-file - << The CedarLoom worker for this issue failed after its coordinator ended, without a pull request, so it waits for you\. To retry, remove `needs-owner` and add `cl:ready` again\. {2}> The tests do not build\./);
  assert.match(after, /issue comment 7 -R o\/r --body-file - << The CedarLoom worker for this issue asked a question after its coordinator ended, without a pull request, so it waits for you\..* > Which port\?/);
});
