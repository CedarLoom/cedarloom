import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// The watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-closes-'));
process.env.XDG_STATE_HOME = root;
const dir = join(root, 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(root, 'cedarloom', 'coordinate'), { recursive: true });
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { repos: { 'o/w': { path: join(root, 'w') } } } }));

// gh, logged one call per line: pull request #1 of o/r by me (the watcher's login) has no closing reference, #2 by me closes o/r#5,
// #3 by someone else has none. An edit's body goes to body.txt, and from then on GitHub links #1 to issue #5. The branch feat/5-x
// has #1. The watched repository o/w has the open pull requests in prs; #7's comments, label events and unresolved review threads
// are in comments, events and threads. Any other call gets an empty list.
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
const body = join(root, 'body.txt');
const edited = join(root, 'edited');
const [prs, comments, events, threads] = ['prs', 'comments', 'events', 'threads'].map((f) => join(root, f));
for (const f of [prs, comments, events, threads]) writeFileSync(f, '');
writeFileSync(prs, '[]');
const opened = new Date().toISOString();
writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$*" >> '${calls}'
case "$*" in
  "pr view 1 -R o/r --json state,author,body,closingIssuesReferences") echo '{"state":"OPEN","author":{"login":"me"},"body":"Fixes the parser.","closingIssuesReferences":[]}' ;;
  "pr view 2 -R o/r --json state,author,body,closingIssuesReferences") echo '{"state":"OPEN","author":{"login":"me"},"body":"Fixes #5.","closingIssuesReferences":[{"number":5,"repository":{"name":"r","owner":{"login":"o"}}}]}' ;;
  "pr view 3 -R o/r --json state,author,body,closingIssuesReferences") echo '{"state":"OPEN","author":{"login":"owner"},"body":"Mine.","closingIssuesReferences":[]}' ;;
  "pr edit "*) cat > '${body}'; : > '${edited}' ;;
  "pr list -R o/r --head feat/5-x "*) echo '[{"number":1,"headRefName":"feat/5-x","isCrossRepository":false,"createdAt":"${opened}","closedAt":null}]' ;;
  "api user "*) echo me ;;
  "pr list -R o/w --state open"*) cat '${prs}' ;;
  "api repos/o/w/issues/7/comments "*) cat '${comments}' ;;
  "api repos/o/w/issues/7/events "*) cat '${events}' ;;
  "api repos/o/w/commits/"*) echo 2026-12-08T00:00:00Z ;;
  "api repos/o/w/"*) ;;
  *reviewThreads*) cat '${threads}' ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":{"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}}}}}' ;;
  *defaultBranchRef*name=w) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  *graphql*) if [ -f '${edited}' ]; then nodes='{"state":"OPEN","isCrossRepository":false}'; fi
    echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":['"$nodes"']}}}}}' ;;
  *) cat > /dev/null; echo "[]" ;;
esac
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;

const { closeLine, cycle } = await import('../watcher/cedarloom.mts');
const reset = () => { writeFileSync(calls, ''); writeFileSync(body, ''); rmSync(edited, { force: true }); };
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

test("watcher closing reference: a coordinator's end adds the missing line before its unfinished check, so the issue gets no needs-owner", () => {
  reset();
  // A fake runtime: the coordinator has ended, its worker for #5 is done on feat/5-x.
  const adapter = join(root, 'fake-adapter.mjs');
  writeFileSync(adapter, `const [cmd, id] = process.argv.slice(2);
if (cmd === 'stop') console.log(JSON.stringify({ job: id, stopped: true }));
else if (id === 'worker') console.log(JSON.stringify({ job: id, status: 'done', branch: 'feat/5-x', result: { question: null, reason: null } }));
else console.log(JSON.stringify({ job: id, status: 'done', result: null }));
`);
  const started = new Date(Date.now() - 60_000).toISOString();
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'coord', runtime: adapter, repo: 'o/r', issues: [5], ready: 'cl:ready', branch: 'cedarloom/coordinate-5', started }]));
  writeFileSync(join(root, 'cedarloom', 'coordinate', 'o-r-5.job'), JSON.stringify({ job: 'worker', runtime: adapter }));
  cycle({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), readyLabelled: new Set(), labelers: new Map(), red: new Map(), prFiles: new Map() });
  assert.deepEqual(edits(), ['pr edit 1 -R o/r --body-file -']);
  assert.doesNotMatch(readFileSync(calls, 'utf8'), /labels\[\]=needs-owner/);
});

// #7 of o/w: the watcher's green pull request, labelled needs-owner. The watcher labelled it for the review threads left at OLD.
const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const owned = (head) => ({ number: 7, url: 'https://github.com/o/w/pull/7', title: 'x', author: { login: 'me' }, headRefName: 'feat/7-x', headRefOid: head, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [{ name: 'needs-owner' }], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [{ name: 'checks', workflowName: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }], updatedAt: '2026-12-09T00:00:00Z' });
const left = { author: 'me', association: 'OWNER', body: `CedarLoom leaves the unresolved review threads to you at ${OLD}: 2 follow-ups ran and still 1 unresolved review thread(s) at ${OLD}.\n\n<!-- cedarloom: agent -->`, at: '2026-12-09T10:00:00Z' };
const labelled = { event: 'labeled', label: 'needs-owner', at: '2026-12-09T10:00:01Z' };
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
  console.log = (line) => lines.push(String(line).slice(25));
  try { cycle({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), readyLabelled: new Set(), labelers: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), refused: new Set(), machine: { incident: null } }); } finally { console.log = log; }
  const gh = readFileSync(calls, 'utf8');
  return { lines: lines.filter((l) => l.startsWith('o/w#7: ')), gh, lifted: gh.includes('api -X DELETE repos/o/w/issues/7/labels/needs-owner') };
};

test('watcher needs-owner: lifts its own needs-owner, with a log line, once no review thread is open, the checks are green and the head moved', () => {
  const lifted = poll(NEW);
  assert.ok(lifted.lifted, lifted.gh);
  assert.deepEqual(lifted.lines, [`o/w#7: lift: needs-owner removed: the review threads left at ${OLD} are resolved, the checks are green and the head moved`]);
  // The head the threads were left at, or a thread still open: the label stays.
  for (const [head, open] of [[OLD, []], [NEW, [thread]]]) {
    const kept = poll(head, { open });
    assert.equal(kept.lifted, false, kept.gh);
    assert.ok(kept.lines.some((l) => l.startsWith('o/w#7: skip: it waits for the owner (needs-owner)')), kept.lines.join('\n'));
  }
});

test('watcher needs-owner: keeps another needs-owner, set for another reason or by a person after the watcher\'s was removed', () => {
  const person = [labelled, { event: 'unlabeled', label: 'needs-owner', at: '2026-12-09T11:00:00Z' }, { event: 'labeled', label: 'needs-owner', at: '2026-12-09T12:00:00Z' }];
  for (const c of [{ said: [] }, { labels: person }]) {
    const kept = poll(NEW, c);
    assert.equal(kept.lifted, false, kept.gh);
    assert.deepEqual(kept.lines, ['o/w#7: skip: it waits for the owner (needs-owner)'], JSON.stringify(c));
  }
});
