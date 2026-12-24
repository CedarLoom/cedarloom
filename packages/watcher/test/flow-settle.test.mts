import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'flow-settle-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data') });
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { repos: { 'o/a': {} } } }));

// gh for issue #7 of o/a, open, its labels in labels.json, and its pull request #8, whose added labels it keeps in pr-labels: it keeps each comment posted in comments.jsonl and lists them, and fails each
// call that adds a label with HTTP 502 while the file down exists.
const bin = join(root, 'bin');
mkdirSync(bin);
const labels = join(root, 'labels.json'), posted = join(root, 'comments.jsonl'), down = join(root, 'down'), prLabels = join(root, 'pr-labels'), prPosted = join(root, 'pr-comments');
writeFileSync(labels, JSON.stringify(['cl:session', 'cl:ready-for-agent']));
writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2), line = args.join(' '), path = args.find((a) => a.startsWith('repos/')) ?? '';
const has = JSON.parse(readFileSync(${JSON.stringify(labels)}, 'utf8'));
if (line === 'api user --jq .login') { console.log('me'); process.exit(0); }
if (args.includes('POST') && /issues\\/8\\/labels$/.test(path)) { appendFileSync(${JSON.stringify(prLabels)}, args.at(-1) + '\\n'); process.exit(0); }
if (args.includes('POST') && /issues\\/7\\/labels$/.test(path)) {
  if (existsSync(${JSON.stringify(down)})) { process.stderr.write('gh: Server Error (HTTP 502)'); process.exit(1); }
  writeFileSync(${JSON.stringify(labels)}, JSON.stringify([...new Set([...has, args.at(-1).replace('labels[]=', '')])]));
  process.exit(0);
}
if (args.includes('DELETE') && /issues\\/7\\/labels\\//.test(path)) {
  const name = decodeURIComponent(path.split('/').pop());
  if (!has.includes(name)) { process.stderr.write('gh: Label does not exist (HTTP 404)'); process.exit(1); }
  writeFileSync(${JSON.stringify(labels)}, JSON.stringify(has.filter((l) => l !== name)));
  process.exit(0);
}
if (args[0] === 'issue' && args[1] === 'comment') { appendFileSync(${JSON.stringify(posted)}, JSON.stringify({ author: 'me', association: 'OWNER', editors: [], body: readFileSync(0, 'utf8'), at: new Date().toISOString(), url: 'https://github.com/o/a/issues/7#c' }) + '\\n'); console.log('https://github.com/o/a/issues/7#c'); process.exit(0); }
if (line.startsWith('api repos/o/a/issues/7/comments')) { process.stdout.write(existsSync(${JSON.stringify(posted)}) ? readFileSync(${JSON.stringify(posted)}, 'utf8') : ''); process.exit(0); }
if (args[0] === 'pr' && args[1] === 'comment') { appendFileSync(${JSON.stringify(prPosted)}, readFileSync(0, 'utf8') + '\\n'); process.exit(0); }
if (args[0] === 'api' && args[1] === 'graphql' && line.includes('defaultBranchRef')) { console.log(JSON.stringify({ data: { repository: { defaultBranchRef: { name: 'main', target: { oid: '1'.repeat(40), statusCheckRollup: { state: 'SUCCESS' } } }, f0: null, f1: null, f2: null, f3: null } } })); process.exit(0); }
if (args[0] === 'api' && args[1] === 'graphql') { console.log(JSON.stringify({ data: { repository: { issue: { state: 'OPEN', labels: { nodes: has.map((name) => ({ name })) }, closedByPullRequestsReferences: { nodes: [] } } } } })); process.exit(0); }
`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;

const { flowEnded, flowHooks, settleFlowRuns } = await import('../src/issues.mts');
const { appendEvent, readJournal, recordArtifact, reduceRun } = await import('@cedarloom/flow/journal');

test('flow run settle: a flow run end whose tracker call fails settles its issue on a later poll, with one owner comment', () => {
  const runId = 'flow-settle-7';
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'routine', issue: 7, pr: null, branch: 'feat/7-x', taskKeys: ['o/a#7'] });
  appendEvent(runId, { event: 'run.ended', outcome: 'failed', reason: 'a step failed' });
  const unsettled = () => Object.keys(JSON.parse(readFileSync(join(dir, 'unsettled.json'), 'utf8')));
  const comments = () => readFileSync(posted, 'utf8').trim().split('\n').length;
  const labelled = () => JSON.parse(readFileSync(labels, 'utf8'));

  // The owner comment posts, and cl:needs-human fails.
  writeFileSync(down, '');
  flowEnded(reduceRun(runId, readJournal(runId).events));
  assert.deepEqual([unsettled(), comments(), labelled()], [[runId], 1, []]);

  // The tracker still fails: the end stays unsettled, and its comment is not posted again.
  settleFlowRuns();
  assert.deepEqual([unsettled(), comments(), labelled()], [[runId], 1, []]);

  rmSync(down);
  settleFlowRuns();
  assert.deepEqual([unsettled(), comments(), labelled()], [[], 1, ['cl:needs-human']]);
});

test('weekly analysis settle: a filing that fails is tried again a day after its last try, not on each poll', (t) => {
  // No mishap log to read, so each filing fails.
  process.env['CEDARLOOM_SKILLS_DIR'] = join(root, 'no-skills');
  t.after(() => { delete process.env['CEDARLOOM_SKILLS_DIR']; });
  const runId = 'flow-analysis-1', file = join(dir, 'unsettled.json'), drafts = join(root, 'drafts.json');
  writeFileSync(drafts, JSON.stringify([{ slug: 'lost-label', title: 'x', body: 'x' }]));
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/analyze', risk: 'routine', issue: null, pr: null, branch: 'cedarloom/analyze', taskKeys: [] });
  recordArtifact(runId, { sourcePath: drafts, name: 'drafts.json', kind: 'drafts' });
  appendEvent(runId, { event: 'run.ended', outcome: 'done' });
  flowEnded(reduceRun(runId, readJournal(runId).events));
  const hoursAgo = (h: number) => new Date(Date.now() - h * 60 * 60_000).toISOString();
  const settledFrom = (at: string) => { writeFileSync(file, JSON.stringify({ [runId]: at })); settleFlowRuns(); return JSON.parse(readFileSync(file, 'utf8'))[runId]; };
  assert.ok(Object.hasOwn(JSON.parse(readFileSync(file, 'utf8')), runId));
  const recent = hoursAgo(23), old = hoursAgo(25);
  assert.equal(settledFrom(recent), recent);
  // Tried again, it waits a day from that try.
  assert.ok(settledFrom(old) > hoursAgo(1));
  writeFileSync(file, '{}');
});

test('flow run pull request to owner: a run that ended escalated after its pull request opened leaves the pull request to its owner', () => {
  const runId = 'flow-escalated-7';
  writeFileSync(labels, JSON.stringify(['cl:session', 'cl:ready-for-agent']));
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'routine', issue: 7, pr: null, branch: 'feat/7-y', taskKeys: ['o/a#7'] });
  appendEvent(runId, { event: 'pr.pushed', pr: 8, headSha: 'a'.repeat(40) });
  appendEvent(runId, { event: 'run.ended', outcome: 'escalated', reason: 'fix rounds spent' });
  flowEnded(reduceRun(runId, readJournal(runId).events));
  assert.deepEqual(readFileSync(prLabels, 'utf8').trim().split('\n'), ['labels[]=cl:needs-human']);

  // So does an alert fix's run, which has no issue: its alerts are in its start record.
  rmSync(prLabels);
  const alertRun = 'flow-alert-8';
  appendEvent(alertRun, { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'critical', issue: null, pr: null, branch: 'cedarloom/alerts-1', taskKeys: [] });
  const start = join(root, 'start.json');
  writeFileSync(start, JSON.stringify({ alerts: ['o/a:dependabot:1'], retries: null }));
  recordArtifact(alertRun, { sourcePath: start, name: 'start.json', kind: 'run-start' });
  appendEvent(alertRun, { event: 'pr.pushed', pr: 8, headSha: 'a'.repeat(40) });
  appendEvent(alertRun, { event: 'run.ended', outcome: 'escalated', reason: 'fix rounds spent' });
  flowEnded(reduceRun(alertRun, readJournal(alertRun).events));
  assert.deepEqual(readFileSync(prLabels, 'utf8').trim().split('\n'), ['labels[]=cl:needs-human']);
  // An alert run's end a stop cut off before its settlement: its ending recorded it unsettled first, and the next poll's settle takes it.
  rmSync(prLabels);
  const cut = 'flow-alert-9';
  appendEvent(cut, { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'critical', issue: null, pr: null, branch: 'cedarloom/alerts-2', taskKeys: [] });
  recordArtifact(cut, { sourcePath: start, name: 'start.json', kind: 'run-start' });
  appendEvent(cut, { event: 'pr.pushed', pr: 8, headSha: 'b'.repeat(40) });
  flowHooks.ending(reduceRun(cut, readJournal(cut).events));
  appendEvent(cut, { event: 'run.ended', outcome: 'escalated', reason: 'fix rounds spent' });
  settleFlowRuns();
  assert.deepEqual(readFileSync(prLabels, 'utf8').trim().split('\n'), ['labels[]=cl:needs-human']);
});

test('flow run at needsHuman never: a run without a pull request leaves its queued issue open, out of the queue and without needs-human, with one comment; an escalated one leaves its pull request open without needs-human', (t) => {
  const config = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), before = readFileSync(config, 'utf8');
  writeFileSync(config, JSON.stringify({ ...JSON.parse(before), needsHuman: 'never' }));
  t.after(() => writeFileSync(config, before));
  writeFileSync(labels, JSON.stringify(['cl:session', 'cl:ready-for-agent']));
  rmSync(posted, { force: true });
  rmSync(prLabels, { force: true });
  writeFileSync(join(dir, 'queue.json'), JSON.stringify(['o/a#7', 'o/a#9']));
  const runId = 'flow-never-7';
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'routine', issue: 7, pr: null, branch: 'feat/7-z', taskKeys: ['o/a#7'], queued: true });
  appendEvent(runId, { event: 'run.ended', outcome: 'failed', reason: 'a step failed' });
  const state = reduceRun(runId, readJournal(runId).events);
  flowEnded(state);
  flowEnded(state);
  const comments = readFileSync(posted, 'utf8').trim().split('\n').map((l) => JSON.parse(l).body);
  assert.deepEqual([JSON.parse(readFileSync(labels, 'utf8')), JSON.parse(readFileSync(join(dir, 'queue.json'), 'utf8')), comments.length, comments[0].startsWith('CedarLoom took (needsHuman never):')], [[], ['o/a#9'], 1, true]);

  const escalated = 'flow-never-8';
  appendEvent(escalated, { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'routine', issue: 7, pr: null, branch: 'feat/7-w', taskKeys: ['o/a#7'] });
  appendEvent(escalated, { event: 'pr.pushed', pr: 8, headSha: 'c'.repeat(40) });
  appendEvent(escalated, { event: 'run.ended', outcome: 'escalated', reason: 'fix rounds spent' });
  flowEnded(reduceRun(escalated, readJournal(escalated).events));
  assert.deepEqual([existsSync(prLabels), readFileSync(prPosted, 'utf8').startsWith('CedarLoom took (needsHuman never):')], [false, true]);
});
