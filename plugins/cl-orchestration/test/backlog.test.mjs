import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { proposals } from '../skills/coordinate/backlog.mjs';
import { fakeGh } from './fake-gh.mjs';

const SCRIPT = fileURLToPath(new URL('../skills/coordinate/backlog.mjs', import.meta.url));
const URL_OF = (n) => `https://github.com/o/r/issues/${n}`;
const issue = (number, updatedAt, ...names) => ({ number, url: URL_OF(number), updatedAt, labels: names.map((name) => ({ name })) });

test('backlog: proposes done, judged and stale issues once each, and none a question or a build holds', () => {
  const issues = [
    issue(3, '2026-11-20T00:00:00Z'),
    issue(4, '2026-10-01T00:00:00Z', 'cl:follow-up'),
    issue(5, '2026-11-25T00:00:00Z', 'cl:follow-up'),
    issue(6, '2026-10-01T00:00:00Z', 'cl:follow-up', 'cl:in-progress'),
    issue(7, '2026-11-20T00:00:00Z'),
    issue(8, '2026-11-20T00:00:00Z'),
    issue(9, '2026-11-20T00:00:00Z', 'cl:needs-human'),
  ];
  const merged = [{ url: 'https://github.com/o/r/pull/20', closingIssuesReferences: [{ number: 3, url: URL_OF(3) }, { number: 9, url: URL_OF(9) }, { number: 7, url: 'https://github.com/o/other/issues/7' }] }];
  const candidates = [
    { issue: 7, reason: 'duplicate', link: URL_OF(2) },
    { issue: 8, reason: 'overruled', link: 'https://github.com/o/other/issues/1' },
    { issue: 3, reason: 'duplicate', link: URL_OF(1) },
    { issue: 9, reason: 'duplicate', link: URL_OF(1) },
    { issue: 8, reason: 'wontfix', link: URL_OF(1) },
  ];
  assert.deepEqual(proposals('o/r', { issues, merged, candidates, now: '2026-11-30T00:00:00.000Z' }), {
    repo: 'o/r',
    at: '2026-11-30T00:00:00.000Z',
    proposals: [
      { issue: 3, reason: 'done', link: 'https://github.com/o/r/pull/20', updatedAt: '2026-11-20T00:00:00Z' },
      { issue: 4, reason: 'stale', link: URL_OF(4), updatedAt: '2026-10-01T00:00:00Z' },
      { issue: 7, reason: 'duplicate', link: URL_OF(2), updatedAt: '2026-11-20T00:00:00Z' },
    ],
    skipped: [
      { issue: 8, why: 'no link to another issue or pull request of the repository' },
      { issue: 3, why: 'already proposed' },
      { issue: 9, why: 'not an open issue without cl:in-progress or cl:needs-human' },
      { issue: 8, why: 'a reason other than duplicate or overruled' },
    ],
  });
});

test('backlog: close closes only open, unheld approved proposals unchanged since a proposal time at or before the file\'s, each with its link, and goes on past a failed close', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cl-backlog-')));
  const gh = fakeGh(join(dir, '.fake'));
  const file = join(dir, 'backlog.json');
  writeFileSync(file, JSON.stringify({ repo: 'o/r', at: '2026-11-30T00:00:00.000Z', proposals: [
    { issue: 3, reason: 'done', link: 'https://github.com/o/r/pull/20', updatedAt: '2026-11-20T00:00:00Z' },
    { issue: 4, reason: 'stale', link: URL_OF(4), updatedAt: '2026-10-01T00:00:00Z' },
    { issue: 5, reason: 'stale', link: URL_OF(5), updatedAt: '2026-10-01T00:00:00Z' },
    { issue: 7, reason: 'duplicate', link: URL_OF(2), updatedAt: '2026-11-20T00:00:00Z' },
    { issue: 8, reason: 'duplicate', link: URL_OF(2) },
    { issue: 9, reason: 'duplicate', link: URL_OF(2), updatedAt: '9999-01-01T00:00:00Z' },
    { issue: 10, reason: 'duplicate', link: URL_OF(2), updatedAt: '2026-11-20T00:00:00Z' },
    { issue: 12, reason: 'duplicate', link: URL_OF(2), updatedAt: '2026-11-20T00:00:00Z' },
    { issue: 13, reason: 'duplicate', link: URL_OF(2), updatedAt: '2026-11-20T00:00:00Z' },
  ] }));
  const view = (n) => ['issue', 'view', String(n), '-R', 'o/r', '--json', 'state,labels,updatedAt'];
  gh.answer([
    [view(3), JSON.stringify({ state: 'OPEN', labels: [], updatedAt: '2026-11-20T00:00:00Z' })],
    [view(4), JSON.stringify({ state: 'OPEN', labels: [], updatedAt: '2026-12-01T00:00:00Z' })],
    [view(5), JSON.stringify({ state: 'OPEN', labels: [], updatedAt: '2026-10-01T00:00:00Z' })],
    [view(7), JSON.stringify({ state: 'OPEN', labels: [], updatedAt: '2026-11-20T00:00:00Z' })],
    [view(8), JSON.stringify({ state: 'OPEN', labels: [], updatedAt: '2026-12-01T00:00:00Z' })],
    [view(9), JSON.stringify({ state: 'OPEN', labels: [], updatedAt: '2026-12-01T00:00:00Z' })],
    [view(10), JSON.stringify({ state: 'OPEN', labels: [{ name: 'cl:needs-human' }], updatedAt: '2026-11-20T00:00:00Z' })],
    [view(12), JSON.stringify({ state: 'CLOSED', labels: [], updatedAt: '2026-11-20T00:00:00Z' })],
    [view(13), JSON.stringify({ state: 'OPEN', labels: [] })],
    [['issue', 'close', '3', '-R', 'o/r', '--reason', 'completed', '--comment', 'Closed in the weekly backlog pass: done in https://github.com/o/r/pull/20\n\n<!-- cedarloom: agent -->'], ''],
    [['issue', 'close', '7', '-R', 'o/r', '--reason', 'not planned', '--comment', 'Closed in the weekly backlog pass: duplicate of https://github.com/o/r/issues/2\n\n<!-- cedarloom: agent -->'], ''],
  ]);
  const r = spawnSync(process.execPath, [SCRIPT, 'close', 'o/r', file, '--issues', '3,4,5,7,8,9,10,11,12,13'], { cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: `${gh.bin}:${process.env.PATH}` } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { closed: [3, 7], skipped: [
    { issue: 4, why: 'changed since the proposal' },
    { issue: 5, why: 'failed: not faked: issue close 5 -R o/r --reason not planned --comment Closed in the weekly backlog pass: a follow-up untouched for 4 weeks.' },
    { issue: 8, why: 'no updatedAt at or before the proposal' },
    { issue: 9, why: 'no updatedAt at or before the proposal' },
    { issue: 10, why: 'held by cl:in-progress or cl:needs-human' },
    { issue: 11, why: 'not in the proposal' },
    { issue: 12, why: 'not open' },
    { issue: 13, why: 'changed since the proposal' },
  ] });
});
