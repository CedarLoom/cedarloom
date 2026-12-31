import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { advanceFlowRun, drop, flowWorktree, gh, inTree, jobs, poll, queuedTracker, root, start, startFlowRun, starts, status, watched } from './flow-runner-env.mts';

// o/r's watched clone and the runs' share one origin.
const { dir: clone, origin, done } = queuedTracker();
test.after(done);
inTree(watched, 'remote', 'set-url', 'origin', 'ghalias:o/r.git');
// Writes file in tree and commits it.
const commit = (tree: string, file: string, text: string) => {
  mkdirSync(join(tree, file, '..'), { recursive: true });
  writeFileSync(join(tree, file), text);
  inTree(tree, 'add', '-f', file);
  inTree(tree, 'commit', '-q', '-m', 'Change');
};
// The calls that comment on issue 1, or name label name, since the last gh().
const said = (part: string) => readFileSync(join(root, 'gh.log'), 'utf8').split('\n').filter((l) => l.includes(part)).length;
// Issue 1 with cl:hooks-ok, added now by login, whom w alone has write access of.
const labelled = (login: string) => gh({ answers: [
  ['collaborators/w/permission', { permission: 'write' }],
  ['t0: repository(owner: "o", name: "r") { issueOrPullRequest', { data: { t0: { issueOrPullRequest: { labels: { nodes: [{ name: 'cl:hooks-ok' }] }, timelineItems: { nodes: [{ createdAt: new Date().toISOString(), label: { name: 'cl:hooks-ok', updatedAt: '2026-01-01T00:00:00Z' }, actor: { login } }] } } } } }],
] });
// A run of skill-build whose build committed file, which main then got too where merged, up to the start of its next step's worker.
const built = async (file: string, text: string, merged = false) => {
  gh({});
  const runId = startFlowRun(start('skill-build', { clone })), tree = flowWorktree(runId);
  await advanceFlowRun(runId);
  await poll();
  commit(tree, file, text);
  if (merged) commit(origin, file, text);
  status(jobs().find((j) => j.flow?.run === runId)!.job, { status: 'done', result: { summary: 'built', reason: null } });
  await poll();
  await advanceFlowRun(runId);
  const before = starts().length;
  gh({});
  await poll();
  return { runId, tree, begun: () => starts().length - before };
};

test('changed hook files: the next worker of a run waits once its branch changed them, asks the owner once, and starts after a writer\'s cl:hooks-ok; a later change asks again', async () => {
  const { runId, tree, begun } = await built('.mcp.json', '{"mcpServers":{}}\n');
  assert.deepEqual([begun(), said('issue comment 1 '), said('labels[]=cl:needs-human')], [0, 1, 1]);
  await poll();
  assert.deepEqual([begun(), said('issue comment 1 ')], [0, 1]);
  labelled('r');
  await poll();
  assert.equal(begun(), 0);
  // The files change while the owner is asked: the label there is not of these, so it goes and the owner is asked again.
  commit(tree, '.claude/settings.json', '{}\n');
  labelled('w');
  await poll();
  assert.deepEqual([begun(), said('issue comment 1 ')], [0, 1]);
  labelled('w');
  await poll();
  assert.deepEqual([begun(), said('issue comment 1 ')], [1, 0]);
  drop(runId);
});

test('changed hook files: a file as the default branch holds it now stops no worker', async () => {
  const { runId, begun } = await built('.agents/hooks.json', '{}\n', true);
  assert.deepEqual([begun(), said('issue comment 1 ')], [1, 0]);
  drop(runId);
});

test('changed hook files: a pull request whose follow-up waits for them takes cl:needs-human once, which goes with a writer\'s cl:hooks-ok, and the follow-up starts', async () => {
  inTree(origin, 'checkout', '-q', '-b', 'feat/5-x');
  commit(origin, '.claude/settings.json', '{"a":1}\n');
  const head = inTree(origin, 'rev-parse', 'HEAD');
  inTree(origin, 'checkout', '-q', 'main');
  // Pull request 5, red, with labels, each added now by w.
  const answers = (...labels: string[]) => gh({ answers: [
    ['pr list -R o/r --state open', [{ number: 5, url: 'https://github.com/o/r/pull/5', title: 'x', author: { login: 'me' }, headRefName: 'feat/5-x', headRefOid: head, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: labels.map((name) => ({ name })), mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', reviewDecision: '', statusCheckRollup: [{ name: 'checks', workflowName: 'ci', status: 'COMPLETED', conclusion: 'FAILURE' }], files: [], changedFiles: 0, createdAt: '2026-12-01T00:00:00Z', updatedAt: new Date().toISOString() }]],
    [`commits/${head} `, '2026-12-01T00:00:00Z'],
    ['repos/o/r/issues/5/events?', ['HTTP/2.0 200 OK', '', '1', ...labels.map((label) => JSON.stringify({ event: 'labeled', label, at: new Date().toISOString(), by: 'w' }))].join('\n')],
    ['collaborators/w/permission', { permission: 'write' }],
  ] });
  const before = starts().length, begun = () => starts().length - before;
  answers();
  await poll();
  assert.deepEqual([begun(), said('pr comment 5 '), said('labels[]=cl:needs-human')], [0, 1, 1]);
  answers('cl:needs-human');
  await poll();
  assert.deepEqual([begun(), said('pr comment 5 ')], [0, 0]);
  answers('cl:needs-human', 'cl:hooks-ok');
  await poll();
  assert.deepEqual([begun(), said('-X DELETE repos/o/r/issues/5/labels/cl%3Aneeds-human')], [1, 1]);
});
