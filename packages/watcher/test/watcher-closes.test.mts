import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// The watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-closes-'));
process.env.XDG_STATE_HOME = root;
const dir = join(root, 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { repos: { 'o/w': { path: join(root, 'w') } } } }));

// gh, logged one call per line: pull request #1 of o/r by me (the watcher's login) has no closing reference, #2 by me closes o/r#5,
// #3 by someone else has none. An edit's body goes to body.txt. The watched repository o/w has the open pull requests in prs; #7's comments, label events and unresolved review threads
// are in comments, events and threads. Any other call gets an empty list.
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
const body = join(root, 'body.txt');
const [prs, comments, events, threads] = ['prs', 'comments', 'events', 'threads'].map((f) => join(root, f));
for (const f of [prs, comments, events, threads]) writeFileSync(f, '');
writeFileSync(prs, '[]');
writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$*" >> '${calls}'
case "$*" in
  "pr view 1 -R o/r --json number,"*) echo '{"number":1,"state":"OPEN","author":{"login":"me"},"body":"Fixes the parser.","headRefName":"feat/1-x","headRefOid":"abc","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"CLEAN","autoMergeRequest":null,"createdAt":"2026-12-08T00:00:00Z","closedAt":null,"mergedAt":null,"mergeCommit":null}' ;;
  "pr view 2 -R o/r --json number,"*) echo '{"number":2,"state":"OPEN","author":{"login":"me"},"body":"Fixes #5.","headRefName":"feat/2-x","headRefOid":"abc","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"CLEAN","autoMergeRequest":null,"createdAt":"2026-12-08T00:00:00Z","closedAt":null,"mergedAt":null,"mergeCommit":null}' ;;
  "pr view 3 -R o/r --json number,"*) echo '{"number":3,"state":"OPEN","author":{"login":"owner"},"body":"Mine.","headRefName":"feat/3-x","headRefOid":"abc","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"CLEAN","autoMergeRequest":null,"createdAt":"2026-12-08T00:00:00Z","closedAt":null,"mergedAt":null,"mergeCommit":null}' ;;
  "pr view 4 -R o/r --json number,"*) echo '{"number":4,"state":"OPEN","author":{"login":"app/cedar-app"},"body":"Built by app.","headRefName":"feat/4-x","headRefOid":"abc","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"CLEAN","autoMergeRequest":null,"createdAt":"2026-12-08T00:00:00Z","closedAt":null,"mergedAt":null,"mergeCommit":null}' ;;
  "pr view 5 -R o/r --json number,"*) echo '{"number":5,"state":"OPEN","author":{"login":"app/other-app"},"body":"Other bot.","headRefName":"feat/5-x","headRefOid":"abc","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"CLEAN","autoMergeRequest":null,"createdAt":"2026-12-08T00:00:00Z","closedAt":null,"mergedAt":null,"mergeCommit":null}' ;;
  "pr view 2 -R o/r --json closingIssuesReferences --jq "*) echo '[{"repo":"o/r","number":5}]' ;;
  "pr view "*" -R o/r --json closingIssuesReferences --jq "*) echo '[]' ;;
  "pr edit "*) cat > '${body}' ;;
  "api user "*) echo me ;;
  "pr list -R o/w --state open"*) cat '${prs}' ;;
  "api -i repos/o/w/issues/7/comments?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; cat '${comments}' ;;
  "api -i repos/o/w/issues/7/events?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; cat '${events}' ;;
  "api repos/o/w/commits/"*) echo 2026-12-08T00:00:00Z ;;
  "api repos/o/w/"*) ;;
  *reviewThreads*) cat '${threads}' ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":{"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}}}}}' ;;
  *defaultBranchRef*name=w) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  *graphql*) echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  *) cat > /dev/null; echo "[]" ;;
esac
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;

const { cycle } = await import('../src/poll/cycle.mts');
const { closeLine } = await import('../src/poll.mts');
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } });
const reset = () => { writeFileSync(calls, ''); writeFileSync(body, ''); };
const edits = () => readFileSync(calls, 'utf8').split('\n').filter((c) => c.startsWith('pr edit'));

test('watcher closing reference: a body without one gets the Closes line appended', () => {
  reset();
  assert.notEqual(closeLine('o/r', 1, 5, 'me'), null);
  assert.deepEqual(edits(), ['pr edit 1 -R o/r --body-file -']);
  assert.equal(readFileSync(body, 'utf8'), 'Fixes the parser.\n\nCloses o/r#5\n');
});

test('watcher closing reference: a body that already closes the issue is left as it is', () => {
  reset();
  assert.equal(closeLine('o/r', 2, 5, 'me'), null);
  assert.deepEqual(edits(), []);
});

test("watcher closing reference: another author's pull request is left as it is", () => {
  reset();
  assert.equal(closeLine('o/r', 3, 5, 'me'), null);
  assert.deepEqual(edits(), []);
});

test('app bot counts as the owner: closeLine appends Closes for the configured App bot and leaves another bot alone', () => {
  reset();
  assert.notEqual(closeLine('o/r', 4, 9, 'me', 'cedar-app[bot]'), null);
  assert.deepEqual(edits(), ['pr edit 4 -R o/r --body-file -']);
  assert.equal(readFileSync(body, 'utf8'), 'Built by app.\n\nCloses o/r#9\n');
  reset();
  assert.equal(closeLine('o/r', 5, 9, 'me', 'cedar-app[bot]'), null);
  assert.deepEqual(edits(), []);
});

// #7 of o/w: the watcher's green pull request, labelled cl:needs-human. The watcher labelled it for the review threads left at OLD.
const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const owned = (head) => ({ number: 7, url: 'https://github.com/o/w/pull/7', title: 'x', author: { login: 'me' }, headRefName: 'feat/7-x', headRefOid: head, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [{ name: 'cl:needs-human' }], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [{ name: 'checks', status: 'COMPLETED', conclusion: 'SUCCESS' }], updatedAt: '2026-12-09T00:00:00Z' });
const left = { author: 'me', association: 'OWNER', body: `CedarLoom leaves the unresolved review threads to you at ${OLD}: 6 follow-ups ran and still 1 unresolved review thread(s) at ${OLD}.\n\n<!-- cedarloom: agent -->`, at: '2026-12-09T10:00:00Z' };
const labelled = { event: 'labeled', label: 'cl:needs-human', at: '2026-12-09T10:00:01Z' };
const thread = { id: 'PRRT_1', comment: '41', path: 'src/a.ts', line: 1, outdated: false, author: 'rabbit[bot]', bot: true, url: 'https://github.com/o/w/pull/7#discussion_r1', body: 'handle null' };
const jsonLines = (rows) => rows.map((r) => JSON.stringify(r)).join('\n');
// The log lines and gh calls of one cycle on #7 at head, with its comments, label events and open review threads.
const poll = (head, { said = [left], labels = [labelled], open = [] } = {}) => {
  reset();
  writeFileSync(prs, JSON.stringify([owned(head)]));
  writeFileSync(comments, jsonLines(said));
  writeFileSync(events, jsonLines(labels));
  writeFileSync(threads, jsonLines(open));
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  try { cycle(memory()); } finally { console.log = log; }
  const gh = readFileSync(calls, 'utf8');
  return { lines: lines.filter((l) => l.startsWith('o/w#7: ')), gh, lifted: gh.includes('api -X DELETE repos/o/w/issues/7/labels/cl%3Aneeds-human') };
};

test('watcher cl:needs-human: lifts its own cl:needs-human, with a log line, once no review thread is open, the checks are green and the head moved', () => {
  const lifted = poll(NEW);
  assert.ok(lifted.lifted, lifted.gh);
  assert.equal(lifted.lines.filter((l) => l.startsWith('o/w#7: lift: ')).length, 1, lifted.lines.join('\n'));
  // The head the threads were left at, or a thread still open: the label stays.
  for (const [head, open, action] of [[OLD, [], 'skip'], [NEW, [thread], 'wait']] as const) {
    const kept = poll(head, { open });
    assert.equal(kept.lifted, false, kept.gh);
    assert.ok(kept.lines.some((l) => l.startsWith(`o/w#7: ${action}: `)), kept.lines.join('\n'));
  }
});

test('watcher cl:needs-human: keeps another cl:needs-human, set for another reason, by a person after the watcher\'s was removed, or kept by a worker out of time', () => {
  const person = [labelled, { event: 'unlabeled', label: 'cl:needs-human', at: '2026-12-09T11:00:00Z' }, { event: 'labeled', label: 'cl:needs-human', at: '2026-12-09T12:00:00Z' }];
  const late = { ...left, body: 'The CedarLoom worker on this pull request ran out of time (6 hours) and was stopped, so it waits for you.\n\n<!-- cedarloom: agent -->', at: '2026-12-09T13:00:00Z' };
  for (const c of [{ said: [] }, { labels: person }, { said: [left, late] }]) {
    const kept = poll(NEW, c);
    assert.equal(kept.lifted, false, kept.gh);
    assert.ok(kept.lines.some((l) => l.startsWith('o/w#7: skip: ')), JSON.stringify(c));
  }
});
