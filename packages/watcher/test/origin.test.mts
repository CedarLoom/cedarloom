import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'origin-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const watcher = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(watcher, { recursive: true });
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ trustedAuthors: ['friend', 'helper[bot]'] }));

// gh: the issues and pull requests of hub.json by number, the access of its logins, and the empty config of every default branch; each call is
// logged on one line, and down fails them all.
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log'), hub = join(root, 'hub.json');
writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { appendFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2), line = args.join(' ');
appendFileSync(${JSON.stringify(calls)}, line.replace(/\\s+/g, ' ') + '\\n');
const hub = JSON.parse(readFileSync(${JSON.stringify(hub)}, 'utf8'));
if (hub.down) { console.error('gh: HTTP 502'); process.exit(1); }
const login = /collaborators\\/([^/]+)\\/permission/.exec(line)?.[1];
if (login) console.log(JSON.stringify({ permission: hub.access[login] ?? 'read' }));
else if (line.includes('defaultBranchRef')) console.log(JSON.stringify({ data: { repository: { defaultBranchRef: { name: 'main', target: { oid: 'd'.repeat(40), statusCheckRollup: null } } } } }));
else if (line.includes('issueOrPullRequest')) {
  const numbers = [...line.matchAll(/issueOrPullRequest\\(number: (\\d+)\\)/g)].map((m) => m[1]);
  console.log(JSON.stringify({ data: { repository: Object.fromEntries(numbers.map((n) => ['i' + n, hub.items[n] ?? null])) } }));
  if (numbers.some((n) => !hub.items[n])) { console.error('gh: Could not resolve to an issue or pull request'); process.exit(1); }
} else { console.error('unexpected ' + line); process.exit(1); }
`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;

const { fillOrigins } = await import('../src/records/origin.mts');
const { tasksNow } = await import('../src/tasks.mts');
const item = (title: string, association: string, author: object | null, labels: string[] = [], body = '') => ({ title, body, authorAssociation: association, author, labels: { nodes: labels.map((name) => ({ name })) } });
const user = (login: string) => ({ __typename: 'User', login });
const queued = (repo: string, issue: number | null, pr: number | null = null) => ({ event: 'queued', at: '2026-12-01T09:00:00.000Z', repo, issue, pr });
const record = (events: object[]) => writeFileSync(join(watcher, 'tasks.jsonl'), events.map((e) => `${JSON.stringify(e)}\n`).join(''));
const HOUR = 3_600_000;
// One poll's fill at a time, with the pull requests it listed; the gh calls it made.
const fill = (now: number, prs: object[] = []) => {
  writeFileSync(calls, '');
  const log = console.log;
  console.log = () => {};
  try { fillOrigins(['o/r', 'O/old'], { seen: new Map(), configs: new Map(), pulls: new Map([['o/r', { repo: 'o/r', prs }]]) } as never, now); } finally { console.log = log; }
  return readFileSync(calls, 'utf8').split('\n').filter(Boolean);
};
const shown = () => tasksNow().map((t) => [t.issue ?? t.pr, t.title, t.author, t.authorGroup, t.risk, t.priority, t.size]);

test('origin: the title, author, author group, risk and priority of each task, one read for them all; what no read gives stays unknown and is read again', () => {
  record([1, 2, 3, 4, 5, 6, 7, 8].map((n) => queued('o/r', n)).concat(queued('o/r', null, 9), queued('o/r', null, 10)));
  const items = {
    1: item('Name the files', 'MEMBER', user('Ada'), ['cl:p3', 'cl:p1', 'cl:risk:elevated', 'cl:risk:routine'], '**Size:** M'),
    2: item('Export hangs', 'CONTRIBUTOR', user('rita'), ['cl:risk:high']),
    // An app is a bot though trustedAuthors names it.
    3: item('Bump the runner', 'NONE', { __typename: 'Bot', login: 'helper' }),
    4: item('Left behind', 'NONE', null),
    // A member of the organization with the Read role only.
    5: item('Fix a typo', 'MEMBER', user('reader')),
    6: item('Add a theme', 'NONE', user('Friend')),
    7: item('Speed up', 'OWNER', user('own'), ['cl:risk:critical', 'cl:risk:high']),
    10: item('A change', 'CONTRIBUTOR', user('rita')),
  };
  writeFileSync(hub, JSON.stringify({ access: { Ada: 'write' }, items }));
  const now = Date.now();
  // The poll listed pull request 9, so no read names it.
  const gh = fill(now, [{ number: 9, title: 'Listed', author: { login: 'app/dependabot' }, labels: [] }]);
  assert.deepEqual(gh.filter((c) => c.includes('issueOrPullRequest')).map((c) => [...c.matchAll(/number: (\d+)/g)].map((m) => Number(m[1])).sort((a, b) => a - b)), [[1, 2, 3, 4, 5, 6, 7, 8, 10]]);
  const all = [
    [1, 'Name the files', 'Ada', 'team', 'elevated', 'p1', 'M'],
    [2, 'Export hangs', 'rita', 'outside', null, null, null],
    [3, 'Bump the runner', 'helper[bot]', 'bot', null, null, null],
    [4, 'Left behind', null, 'outside', null, null, null],
    [5, 'Fix a typo', 'reader', 'outside', null, null, null],
    [6, 'Add a theme', 'Friend', 'team', null, null, null],
    [7, 'Speed up', 'own', 'team', 'critical', null, null],
    [8, null, null, null, null, null, null],
    [9, 'Listed', 'dependabot[bot]', 'bot', null, null, null],
    [10, 'A change', 'rita', 'outside', null, null, null],
  ];
  assert.deepEqual(shown(), all);
  // Issue 8 is asked for again after an hour, alone.
  assert.deepEqual(fill(now + HOUR / 2), []);
  writeFileSync(hub, JSON.stringify({ access: {}, items: { 8: item('Late', 'OWNER', user('own')) } }));
  assert.equal(fill(now + HOUR).filter((c) => c.includes('issueOrPullRequest')).length, 1);
  assert.deepEqual(shown()[7], [8, 'Late', 'own', 'team', null, null, null]);
  // Every task has its origin: no poll reads any again.
  assert.deepEqual(fill(now + 5 * HOUR), []);
  // Access granted since counts for the next issue of that author.
  record([queued('o/r', 11)]);
  writeFileSync(hub, JSON.stringify({ access: { reader: 'write' }, items: { 11: item('Now a writer', 'MEMBER', user('reader')) } }));
  fill(now + 6 * HOUR);
  assert.deepEqual(shown(), [[11, 'Now a writer', 'reader', 'team', null, null, null]]);
  // The owner of an outside tracker is not the repository's; no name moves the terminal.
  record([{ event: 'ended', at: '2026-12-01T10:00:00.000Z', repo: 'o/r', issue: 12, pr: null, tracker: 'x/t', job: 'j', kind: 'build', start: '2026-12-01T09:00:00.000Z', outcome: 'failed' }]);
  writeFileSync(hub, JSON.stringify({ access: {}, items: { 12: item('Elsewhere', 'OWNER', user('ow\u001b\u202Ener')) } }));
  fill(now + 7 * HOUR);
  assert.deepEqual(shown(), [[12, 'Elsewhere', 'ow  ner', 'outside', null, null, null]]);
  // A repository that is not watched is not read.
  record([queued('o/off', 1)]);
  assert.deepEqual(fill(now + 8 * HOUR), []);
});

test('origin: 1,000 old records fill over bounded polls in few requests, and a failed read leaves the rest as they are', (t) => {
  record(Array.from({ length: 1000 }, (_, i) => queued('o/old', i + 1)));
  const items = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [i + 1, i % 2 ? item(`Task ${i + 1}`, 'CONTRIBUTOR', user(`outside-${i}`)) : item(`Task ${i + 1}`, 'MEMBER', user(`member-${i % 10}`))]));
  const access = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`member-${i}`, 'write']));
  const known = () => tasksNow().filter((x) => x.authorGroup !== null).length;
  writeFileSync(hub, JSON.stringify({ down: true, access, items }));
  const now = Date.now();
  fill(now);
  assert.equal(known(), 0);
  writeFileSync(hub, JSON.stringify({ access, items }));
  const polls: number[] = [];
  let requests = 0;
  // The failed records wait out their hour.
  for (let i = 0; known() < 1000 && i < 10; i++) { requests += fill(now + HOUR + i).length; polls.push(known()); }
  t.diagnostic(`1,000 records: ${requests} requests over ${polls.length} polls`);
  assert.deepEqual(polls, [250, 500, 750, 1000]);
  // 20 reads of 50 issues, the access of 5 members, and the repository's config once per poll.
  assert.equal(requests, 29);
  assert.deepEqual([tasksNow().filter((x) => x.authorGroup === 'team').length, tasksNow().filter((x) => x.authorGroup === 'outside').length], [500, 500]);
});
