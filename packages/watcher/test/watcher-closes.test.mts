import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { memory } from './poll-memory.mts';

// The watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-closes-'));
process.env['XDG_STATE_HOME'] = root;
const dir = join(root, 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { repos: { 'o/w': { path: join(root, 'w') } } } }));

// gh, logged one call per line. The watched repository o/w has the open pull requests in prs; #7's comments, label events and unresolved review threads
// are in comments, events and threads. Any other call gets an empty list.
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
const at = (name: string) => join(root, name);
const [prs, comments, events, threads] = [at('prs'), at('comments'), at('events'), at('threads')];
for (const f of [prs, comments, events, threads]) writeFileSync(f, '');
writeFileSync(prs, '[]');
writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$*" >> '${calls}'
case "$*" in
  "api user "*) echo me ;;
  "pr list -R o/w --state open"*) cat '${prs}' ;;
  "api -i repos/o/w/issues/7/comments?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; cat '${comments}' ;;
  "api -i repos/o/w/issues/7/events?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; cat '${events}' ;;
  "api repos/o/w/commits/"*) echo 2026-12-08T00:00:00Z ;;
  "api repos/o/w/"*) ;;
  *reviewThreads*) cat '${threads}' ;;
  "label list"*) echo '[]' ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":{"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}}}}}' ;;
  *defaultBranchRef*name=w) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  *graphql*) echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  *) cat > /dev/null; echo "[]" ;;
esac
`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;

const { cycle } = await import('../src/poll/cycle.mts');

// #7 of o/w: the watcher's green pull request, labelled cl:needs-human. The watcher labelled it for the review threads left at OLD.
const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const owned = (head: string) => ({ number: 7, url: 'https://github.com/o/w/pull/7', title: 'x', author: { login: 'me' }, headRefName: 'feat/7-x', headRefOid: head, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [{ name: 'cl:needs-human' }], createdAt: '2026-12-09T07:00:00Z', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [{ name: 'checks', status: 'COMPLETED', conclusion: 'SUCCESS' }], updatedAt: '2026-12-09T00:00:00Z' });
const left = { author: 'me', association: 'OWNER', body: `CedarLoom leaves the unresolved review threads to you at ${OLD}: 6 follow-ups ran and still 1 unresolved review thread(s) at ${OLD}.\n\n<!-- cedarloom: agent -->`, at: '2026-12-09T10:00:00Z' };
const labelled = { event: 'labeled', label: 'cl:needs-human', at: '2026-12-09T10:00:01Z' };
const thread = { id: 'PRRT_1', comment: '41', path: 'src/a.ts', line: 1, outdated: false, author: 'rabbit[bot]', bot: true, url: 'https://github.com/o/w/pull/7#discussion_r1', body: 'handle null' };
const jsonLines = (rows: readonly object[]) => rows.map((r) => JSON.stringify(r)).join('\n');
// The log lines and gh calls of one cycle on #7 at head, with its comments, label events and open review threads.
const poll = async (head: string, { said = [left], labels = [labelled], open = [] }: { said?: object[]; labels?: object[]; open?: readonly object[] } = {}) => {
  writeFileSync(calls, '');
  writeFileSync(prs, JSON.stringify([owned(head)]));
  writeFileSync(comments, jsonLines(said));
  writeFileSync(events, jsonLines(labels));
  writeFileSync(threads, jsonLines(open));
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: unknown) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  try { await cycle(memory()); } finally { console.log = log; }
  const gh = readFileSync(calls, 'utf8');
  return { lines: lines.filter((l) => l.startsWith('o/w#7: ')), gh, lifted: gh.includes('api -X DELETE repos/o/w/issues/7/labels/cl%3Aneeds-human') };
};

test('watcher cl:needs-human: lifts its own cl:needs-human, with a log line, once no review thread is open, the checks are green and the head moved', async () => {
  const lifted = await poll(NEW);
  assert.ok(lifted.lifted, lifted.gh);
  assert.equal(lifted.lines.filter((l) => l.startsWith('o/w#7: lift: ')).length, 1, lifted.lines.join('\n'));
  // The head the threads were left at, or a thread still open: the label stays.
  for (const [head, open, action] of [[OLD, [], 'skip'], [NEW, [thread], 'wait']] as const) {
    const kept = await poll(head, { open });
    assert.equal(kept.lifted, false, kept.gh);
    assert.ok(kept.lines.some((l) => l.startsWith(`o/w#7: ${action}: `)), kept.lines.join('\n'));
  }
});

test('watcher cl:needs-human: keeps another cl:needs-human, set for another reason, by a person after the watcher\'s was removed, or kept by a worker out of time', async () => {
  const person = [labelled, { event: 'unlabeled', label: 'cl:needs-human', at: '2026-12-09T11:00:00Z' }, { event: 'labeled', label: 'cl:needs-human', at: '2026-12-09T12:00:00Z' }];
  const late = { ...left, body: 'The CedarLoom worker on this pull request ran out of time (6 hours) and was stopped, so it waits for you.\n\n<!-- cedarloom: agent -->', at: '2026-12-09T13:00:00Z' };
  for (const c of [{ said: [] }, { labels: person }, { said: [left, late] }]) {
    const kept = await poll(NEW, c);
    assert.equal(kept.lifted, false, kept.gh);
    assert.ok(kept.lines.some((l) => l.startsWith('o/w#7: skip: ')), JSON.stringify(c));
  }
});

test('watcher task records: an open pull request of a task gets its times written once, and again when they change', async () => {
  const file = join(dir, 'tasks.jsonl');
  writeFileSync(file, `${JSON.stringify({ event: 'claimed', at: '2026-12-09T08:00:00.000Z', repo: 'o/w', issue: null, pr: 7 })}\n`);
  const spans = () => readFileSync(file, 'utf8').split('\n').filter((l) => l.includes('"event":"open"')).map((l) => JSON.parse(l).owner);
  const first = [{ start: '2026-12-09T10:00:01.000Z', end: null }];
  await poll('c'.repeat(40), { open: [thread] });
  assert.deepEqual(spans(), [first]);
  // Another head, the same times.
  await poll('e'.repeat(40), { open: [thread] });
  assert.deepEqual(spans(), [first]);
  await poll('f'.repeat(40), { open: [thread], labels: [labelled, { ...labelled, event: 'unlabeled', at: '2026-12-09T11:00:00Z' }] });
  assert.deepEqual(spans(), [first, [{ start: '2026-12-09T10:00:01.000Z', end: '2026-12-09T11:00:00.000Z' }]]);
});
