import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'flow-settle-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data') });
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { repos: { 'o/a': {} } } }));

// gh for issue #7 of o/a, open without labels: it logs each call to gh.log, keeps each comment posted in comments.jsonl and lists them,
// and fails each call that adds a label with HTTP 502 while the file down exists.
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log'), posted = join(root, 'comments.jsonl'), down = join(root, 'down');
writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2), line = args.join(' ');
appendFileSync(${JSON.stringify(calls)}, line + '\\n');
if (line === 'api user --jq .login') { console.log('me'); process.exit(0); }
if (args[0] === 'api' && args.includes('POST') && /issues\\/7\\/labels$/.test(args.find((a) => a.startsWith('repos/')) ?? '')) {
  if (existsSync(${JSON.stringify(down)})) { process.stderr.write('gh: Server Error (HTTP 502)'); process.exit(1); }
  process.exit(0);
}
if (args[0] === 'issue' && args[1] === 'comment') { appendFileSync(${JSON.stringify(posted)}, JSON.stringify({ author: 'me', association: 'OWNER', editors: [], body: readFileSync(0, 'utf8'), at: '2026-12-19T00:00:00Z', url: 'https://github.com/o/a/issues/7#c' }) + '\\n'); console.log('https://github.com/o/a/issues/7#c'); process.exit(0); }
if (line.startsWith('api repos/o/a/issues/7/comments')) { process.stdout.write(existsSync(${JSON.stringify(posted)}) ? readFileSync(${JSON.stringify(posted)}, 'utf8') : ''); process.exit(0); }
if (args[0] === 'api' && args[1] === 'graphql') { console.log(JSON.stringify({ data: { repository: { issue: { state: 'OPEN', labels: { nodes: [] }, closedByPullRequestsReferences: { nodes: [] } } } } })); process.exit(0); }
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;

const { flowEnded, settleFlowRuns } = await import('../watcher/issues.mts');
const { appendEvent, readJournal, reduceRun } = await import('../core/journal.mts');

test('flow run settle: a flow run end whose tracker call fails settles its issue on a later poll, with one owner comment', () => {
  const runId = 'flow-settle-7';
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/default', risk: 'routine', issue: 7, pr: null, branch: 'feat/7-x', taskKeys: ['o/a#7'] });
  appendEvent(runId, { event: 'run.ended', outcome: 'failed', reason: 'a step failed' });
  const unsettled = join(dir, 'unsettled.json');
  const needsHuman = () => readFileSync(calls, 'utf8').split('\n').filter((l) => /^api -X POST repos\/o\/a\/issues\/7\/labels -f labels\[\]=cl:needs-human$/.test(l)).length;
  const comments = () => readFileSync(posted, 'utf8').trim().split('\n').length;

  writeFileSync(down, '');
  flowEnded(reduceRun(runId, readJournal(runId).events));
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(unsettled, 'utf8'))), [runId]);
  assert.equal(comments(), 1);
  assert.equal(needsHuman(), 1);

  // The tracker still fails: the end stays unsettled, and its comment is not posted again.
  settleFlowRuns({ jobs: [] });
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(unsettled, 'utf8'))), [runId]);
  assert.equal(comments(), 1);
  assert.equal(needsHuman(), 2);

  rmSync(down);
  settleFlowRuns({ jobs: [] });
  assert.deepEqual(JSON.parse(readFileSync(unsettled, 'utf8')), {});
  assert.equal(comments(), 1);
  assert.equal(needsHuman(), 3);
  assert.match(readFileSync(calls, 'utf8'), /api -X DELETE repos\/o\/a\/issues\/7\/labels\/cl%3Asession/);

  // Settled: a later poll does nothing.
  const before = readFileSync(calls, 'utf8');
  settleFlowRuns({ jobs: [] });
  assert.equal(readFileSync(calls, 'utf8'), before);
  assert.ok(existsSync(unsettled));
});
