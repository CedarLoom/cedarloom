import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { memory } from './poll-memory.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-calls-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
mkdirSync(join(root, 'state', 'cedarloom', 'watcher'), { recursive: true });
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ watch: { repos: { 'o/idle': { path: join(root, 'idle') }, 'o/busy': { path: join(root, 'busy') }, 'o/full': { path: join(root, 'full') } } } }));

// o/full lists 11 drafts of another author, as many as its count of 1 plus 10 asks for; o/busy lists one release-please pull request with a GitHub Actions run.
const drafts = join(root, 'drafts');
writeFileSync(drafts, JSON.stringify(Array.from({ length: 11 }, (_, i) => ({ number: i + 1, url: `https://github.com/o/full/pull/${i + 1}`, title: 'x', author: { login: 'other' }, headRefName: `x-${i}`, headRefOid: 'c'.repeat(40), baseRefName: 'main', isDraft: true, isCrossRepository: false, labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'DRAFT', reviewDecision: '', statusCheckRollup: [], createdAt: '2026-12-13T00:00:00Z', updatedAt: '2026-12-13T00:00:00Z' }))));
const busyPrs = join(root, 'busy-prs');
writeFileSync(busyPrs, JSON.stringify([{ number: 7, url: 'https://github.com/o/busy/pull/7', title: 'chore: release', author: { login: 'release-please[bot]' }, headRefName: 'release-please--branches--main', headRefOid: 'b'.repeat(40), baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [{ name: 'ci', workflowName: 'w', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: '2026-12-13T00:00:00Z', detailsUrl: 'https://github.com/o/busy/actions/runs/77/job/1' }, { name: 'lint', workflowName: 'w', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: '2026-12-13T00:00:00Z', detailsUrl: 'https://github.com/o/busy/actions/runs/78/job/1' }], createdAt: '2026-12-13T00:00:00Z', updatedAt: '2026-12-13T00:00:00Z' }]));
writeFileSync(join(root, 'state', 'cedarloom', 'watcher', 'run-heads.json'), JSON.stringify({ 78: { repo: 'o/busy', at: new Date().toISOString() } }));
// gh: the default branches query counts 0, 2 and 1 open pull requests; o/c/issues/1 answers with ETag "e1", then 304 to it as gh
// does with --jq; o/c/issues/2 fills its page of 100. Each call is logged on one line.
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
const head = (count: number, nodes?: object[]) => `{"pullRequests":{"totalCount":${count}${nodes ? `,"nodes":${JSON.stringify(nodes)}` : ''}},"defaultBranchRef":{"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}}}`;
// The count query after one that counted them lists them: o/busy its 2, o/full 11, as many as it asks for.
const node = (repo: string, n: number) => ({ number: n, url: `https://github.com/${repo}/pull/${n}`, title: 'x', author: { kind: 'User', login: 'other' }, headRefName: `b-${n}`, headRefOid: 'c'.repeat(40), baseRefName: 'main', isDraft: true, isCrossRepository: false, labels: { nodes: [] }, mergeable: 'MERGEABLE', mergeStateStatus: 'DRAFT', reviewDecision: null, createdAt: '2026-12-13T00:00:00Z', updatedAt: '2026-12-13T00:00:00Z', commits: { nodes: [{ commit: { statusCheckRollup: null } }] } });
const listed = `{"data":{"r0":${head(0)},"r1":${head(2, [node('o/busy', 2), node('o/busy', 1)])},"r2":${head(1, Array.from({ length: 11 }, (_, i) => node('o/full', i + 1)))}}}`;
writeFileSync(join(bin, 'gh'), `#!/bin/sh
echo "$*" >> '${calls}'
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*nodes*) echo '${listed}' ;;
  *"r0: repository"*) echo '{"data":{"r0":${head(0)},"r1":${head(2)},"r2":${head(1)}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "pr list -R o/busy --state open --limit "*) while IFS= read -r l || [ -n "$l" ]; do printf '%s\\n' "$l"; done < '${busyPrs}' ;;
  "pr list -R o/full --state open --limit "*) while IFS= read -r l || [ -n "$l" ]; do printf '%s\\n' "$l"; done < '${drafts}' ;;
  "api repos/o/busy/actions/runs/77 "*) echo o/busy ;;
  "api repos/o/busy/commits/"*) echo 2026-12-13T00:00:00Z ;;
  "api -i repos/o/busy/issues/"*|"api -i repos/o/busy/pulls/"*) sleep 0.3; echo "ended $*" >> '${calls}' ;;
  'api -i -H If-None-Match: "e1" repos/o/c/issues/1/comments?per_page=100 '*) printf 'HTTP/2.0 304 Not Modified\\r\\nEtag: "e1"\\r\\n\\r\\n'; echo 'unexpected end of JSON input' >&2; exit 1 ;;
  "api -i repos/o/c/issues/1/comments?per_page=100 "*) printf 'HTTP/2.0 200 OK\\r\\nEtag: "e1"\\r\\n\\r\\n1\\n{"n":1}\\n' ;;
  "api -i repos/o/c/issues/2/comments?per_page=100 "*) printf 'HTTP/2.0 200 OK\\r\\nEtag: "e2"\\r\\n\\r\\n100\\n{"n":1}\\n' ;;
  "api --paginate repos/o/c/issues/2/comments?per_page=100 "*) printf '{"n":1}\\n{"n":2}\\n' ;;
  "pr list"*|"issue list"*|"label list"*|"api --paginate"*) echo '[]' ;;
  *) ;;
esac
`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data') });
writeFileSync(join(root, 'state', 'cedarloom', 'watcher', 'jobs.json'), '[]');

const { cycle } = await import('../src/poll/cycle.mts');
const { budget, conditional } = await import('@cedarloom/providers/tracker/github/repository');
// The gh calls of fn, its log kept out of the test output.
const traced = async (fn: () => unknown) => {
  writeFileSync(calls, '');
  const log = console.log;
  console.log = () => {};
  try { await fn(); } finally { console.log = log; }
  return { gh: readFileSync(calls, 'utf8').split('\n').filter(Boolean) };
};
const poll = () => traced(() => cycle(memory()));

test('watcher calls: pull request list sized to the open count plus 10, read up to 200 when that fills', async () => {
  // Sorted: the repositories are read at the same time.
  const lists = (await poll()).gh.filter((c) => c.startsWith('pr list')).map((c) => c.split(' --json')[0]!).sort((a, b) => a.localeCompare(b));
  assert.deepEqual(lists, [
    'pr list -R o/busy --state open --limit 12',
    'pr list -R o/full --state open --limit 11',
    'pr list -R o/full --state open --limit 200',
  ]);
});

test('watcher calls: a poll after one that counted open pull requests reads them from the lists in the count query', async () => {
  const mem = memory();
  await traced(() => cycle(mem));
  const { gh } = await traced(() => cycle(mem));
  const query = gh.find((c) => c.includes('r0: repository'));
  assert.match(query!, /r1: repository\(owner: "o", name: "busy"\) \{ pullRequests\(states: OPEN, first: 12, /);
  assert.match(query!, /r0: repository\(owner: "o", name: "idle"\) \{ pullRequests\(states: OPEN\) \{ totalCount \}/);
  // o/busy reads none, and o/full, whose list came full, reads it as before.
  assert.deepEqual(gh.filter((c) => c.startsWith('pr list')).map((c) => c.split(' --json')[0]), ['pr list -R o/full --state open --limit 11', 'pr list -R o/full --state open --limit 200']);
  assert.deepEqual(mem.scoped.get('o/busy')!.heads, ['b-1', 'b-2']);
});

test('watcher calls: the four reads of each unchanged pull request go out once a round, all four at once', async () => {
  const before = readFileSync(busyPrs, 'utf8');
  writeFileSync(busyPrs, JSON.stringify([1, 2].map((n) => ({ ...JSON.parse(before)[0], number: n, title: 'x', author: { login: 'me' }, headRefName: `b-${n}`, mergeStateStatus: 'BLOCKED', statusCheckRollup: [{ name: 'ci', workflowName: 'w', status: 'IN_PROGRESS', conclusion: '', startedAt: '2026-12-13T00:00:00Z', detailsUrl: '' }] }))));
  try {
    const mem = memory();
    await traced(() => cycle(mem));
    // Without the last count the second round lists them by gh pr list too, as the count query's lists hold others.
    mem.open!.clear();
    const reads = (await traced(() => cycle(mem))).gh.filter((c) => /^(ended )?api -i repos\/o\/busy\/(issues|pulls)\//.test(c));
    let open = 0, most = 0;
    for (const line of reads) most = Math.max(most, line.startsWith('ended') ? open-- : ++open);
    assert.equal(most, 4);
    assert.deepEqual(reads.filter((c) => !c.startsWith('ended')).map((c) => c.split('?')[0]!).sort((a, b) => a.localeCompare(b)), ['issues/1/comments', 'issues/1/events', 'issues/2/comments', 'issues/2/events', 'pulls/1/comments', 'pulls/1/reviews', 'pulls/2/comments', 'pulls/2/reviews'].map((path) => `api -i repos/o/busy/${path}`));
  } finally { writeFileSync(busyPrs, before); }
});

test('watcher calls: conditional read reuses a 304 answer, and reads every page of a full page', async () => {
  const first = await traced(() => assert.deepEqual(conditional(budget, 'repos/o/c/issues/1/comments', '.[]'), [{ n: 1 }]));
  const again = await traced(() => assert.deepEqual(conditional(budget, 'repos/o/c/issues/1/comments', '.[]'), [{ n: 1 }]));
  assert.deepEqual([...first.gh, ...again.gh], ['api -i repos/o/c/issues/1/comments?per_page=100 --jq length, (.[])', 'api -i -H If-None-Match: "e1" repos/o/c/issues/1/comments?per_page=100 --jq length, (.[])']);
  // Not kept: the next read asks without an ETag.
  for (let i = 0; i < 2; i++) assert.deepEqual(conditional(budget, 'repos/o/c/issues/2/comments', '.[]'), [{ n: 1 }, { n: 2 }]);
  assert.deepEqual((await traced(() => conditional(budget, 'repos/o/c/issues/2/comments', '.[]'))).gh[0], 'api -i repos/o/c/issues/2/comments?per_page=100 --jq length, (.[])');
  // A path with a query gets the page size as one more parameter.
  assert.deepEqual((await traced(() => conditional(budget, 'repos/o/c/alerts?state=open', '.[]'))).gh[0], 'api -i repos/o/c/alerts?state=open&per_page=100 --jq length, (.[])');
});

test('watcher calls: a poll writes the open pull requests and each repository\'s poll time to pulls.json, and keeps run heads in run-heads.json', async () => {
  const before = Date.now();
  const { gh } = await poll();
  const after = Date.now();
  const state = join(root, 'state', 'cedarloom', 'watcher');
  const doc = JSON.parse(readFileSync(join(state, 'pulls.json'), 'utf8'));
  assert.deepEqual(Object.keys(doc.repos).sort(), ['o/busy', 'o/full', 'o/idle']);
  for (const repo of ['o/busy', 'o/full', 'o/idle']) {
    const at = Date.parse(doc.repos[repo].polled);
    assert.ok(at >= before && at <= after, `${repo} polled ${doc.repos[repo].polled}`);
    assert.equal(typeof doc.repos[repo].merge, 'boolean');
  }
  assert.deepEqual(Object.keys(doc.pulls).sort(), ['o/busy#7', ...Array.from({ length: 11 }, (_, i) => `o/full#${i + 1}`)].sort());
  assert.equal(doc.pulls['o/full#1'].updatedAt, '2026-12-13T00:00:00Z');
  assert.equal(doc.pulls['o/full#1'].headRefName, 'x-0');
  // Skipped release-please pull request still populates run-heads.json and keeps raw check status in pulls.json.
  assert.equal(doc.pulls['o/busy#7'].checks[0].state, 'completed');
  const heads = JSON.parse(readFileSync(join(state, 'run-heads.json'), 'utf8'));
  assert.equal(heads['77'].repo, 'o/busy');
  // Run 78 was already in run-heads.json before the first poll, so GitHub was not asked for it.
  assert.equal(heads['78'].repo, 'o/busy');
  assert.deepEqual(gh.filter((c) => c.includes('actions/runs/78')), []);
});
