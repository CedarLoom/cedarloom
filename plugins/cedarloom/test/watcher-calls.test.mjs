import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-calls-'));
process.env.XDG_STATE_HOME = join(root, 'state');
mkdirSync(join(root, 'state', 'cedarloom', 'watcher'), { recursive: true });
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { repos: { 'o/idle': { path: join(root, 'idle') }, 'o/busy': { path: join(root, 'busy') }, 'o/full': { path: join(root, 'full') } } } }));

// o/full lists 11 drafts of another author, as many as its count of 1 plus 10 asks for.
const drafts = join(root, 'drafts');
writeFileSync(drafts, JSON.stringify(Array.from({ length: 11 }, (_, i) => ({ number: i + 1, url: `https://github.com/o/full/pull/${i + 1}`, title: 'x', author: { login: 'other' }, headRefName: `x-${i}`, headRefOid: 'c'.repeat(40), baseRefName: 'main', isDraft: true, isCrossRepository: false, labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'DRAFT', reviewDecision: '', statusCheckRollup: [], createdAt: '2026-12-13T00:00:00Z', updatedAt: '2026-12-13T00:00:00Z' }))));
// gh: the default branches query counts 0, 2 and 1 open pull requests; o/c/issues/1 answers with ETag "e1", then 304 to it as gh
// does with --jq; o/c/issues/2 fills its page of 100. Each call is logged on one line.
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
const head = (count) => `{"pullRequests":{"totalCount":${count}},"defaultBranchRef":{"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}}}`;
writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$*" >> '${calls}'
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":${head(0)},"r1":${head(2)},"r2":${head(1)}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "pr list -R o/full --state open --limit "*) while IFS= read -r l || [ -n "$l" ]; do printf '%s\\n' "$l"; done < '${drafts}' ;;
  'api -i -H If-None-Match: "e1" repos/o/c/issues/1/comments?per_page=100 '*) printf 'HTTP/2.0 304 Not Modified\\r\\nEtag: "e1"\\r\\n\\r\\n'; echo 'unexpected end of JSON input' >&2; exit 1 ;;
  "api -i repos/o/c/issues/1/comments?per_page=100 "*) printf 'HTTP/2.0 200 OK\\r\\nEtag: "e1"\\r\\n\\r\\n1\\n{"n":1}\\n' ;;
  "api -i repos/o/c/issues/2/comments?per_page=100 "*) printf 'HTTP/2.0 200 OK\\r\\nEtag: "e2"\\r\\n\\r\\n100\\n{"n":1}\\n' ;;
  "api --paginate repos/o/c/issues/2/comments?per_page=100 "*) printf '{"n":1}\\n{"n":2}\\n' ;;
  "pr list"*|"issue list"*|"api --paginate"*) echo '[]' ;;
  *) ;;
esac
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data') });
writeFileSync(join(root, 'state', 'cedarloom', 'watcher', 'jobs.json'), '[]');

const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Set(), machine: { incident: null } });
const { conditional, cycle } = await import('../watcher/cedarloom.mts');
// The gh calls of fn, its log kept out of the test output.
const traced = (fn) => {
  writeFileSync(calls, '');
  const log = console.log;
  console.log = () => {};
  try { fn(); } finally { console.log = log; }
  return { gh: readFileSync(calls, 'utf8').split('\n').filter(Boolean) };
};
const poll = () => traced(() => cycle(memory()));

test('watcher calls: idle repository lists no pull requests, as its open count is 0', () => {
  const { gh } = poll();
  assert.deepEqual(gh.filter((c) => c.startsWith('pr list -R o/idle')), []);
  assert.ok(gh.some((c) => c.startsWith('pr list -R o/busy')), gh.join('\n'));
});

test('watcher calls: pull request list sized to the open count plus 10, read up to 200 when that fills', () => {
  const lists = poll().gh.filter((c) => c.startsWith('pr list')).map((c) => c.split(' --json')[0]);
  assert.deepEqual(lists, [
    'pr list -R o/busy --state open --limit 12',
    'pr list -R o/full --state open --limit 11',
    'pr list -R o/full --state open --limit 200',
  ]);
});

test('watcher calls: conditional read reuses a 304 answer, and reads every page of a full page', () => {
  const first = traced(() => assert.deepEqual(conditional('repos/o/c/issues/1/comments', '.[]'), [{ n: 1 }]));
  const again = traced(() => assert.deepEqual(conditional('repos/o/c/issues/1/comments', '.[]'), [{ n: 1 }]));
  assert.deepEqual([...first.gh, ...again.gh], ['api -i repos/o/c/issues/1/comments?per_page=100 --jq length, (.[])', 'api -i -H If-None-Match: "e1" repos/o/c/issues/1/comments?per_page=100 --jq length, (.[])']);
  // Not kept: the next read asks without an ETag.
  for (let i = 0; i < 2; i++) assert.deepEqual(conditional('repos/o/c/issues/2/comments', '.[]'), [{ n: 1 }, { n: 2 }]);
  assert.deepEqual(traced(() => conditional('repos/o/c/issues/2/comments', '.[]')).gh[0], 'api -i repos/o/c/issues/2/comments?per_page=100 --jq length, (.[])');
  // A path with a query gets the page size as one more parameter.
  assert.deepEqual(traced(() => conditional('repos/o/c/alerts?state=open', '.[]')).gh[0], 'api -i repos/o/c/alerts?state=open&per_page=100 --jq length, (.[])');
});

test('watcher calls: a poll writes the open pull requests and each repository\'s poll time to pulls.json', () => {
  const before = Date.now();
  poll();
  const after = Date.now();
  const doc = JSON.parse(readFileSync(join(root, 'state', 'cedarloom', 'watcher', 'pulls.json'), 'utf8'));
  assert.deepEqual(Object.keys(doc.repos).sort(), ['o/busy', 'o/full', 'o/idle']);
  for (const repo of ['o/busy', 'o/full', 'o/idle']) {
    const at = Date.parse(doc.repos[repo].polled);
    assert.ok(at >= before && at <= after, `${repo} polled ${doc.repos[repo].polled}`);
    assert.equal(typeof doc.repos[repo].merge, 'boolean');
  }
  assert.deepEqual(Object.keys(doc.pulls).sort((a, b) => Number(a.split('#')[1]) - Number(b.split('#')[1])), Array.from({ length: 11 }, (_, i) => `o/full#${i + 1}`));
  assert.equal(doc.pulls['o/full#1'].updatedAt, '2026-12-13T00:00:00Z');
  assert.equal(doc.pulls['o/full#1'].headRefName, 'x-0');
});
