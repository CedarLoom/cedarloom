import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { fromOutside } from '@cedarloom/shared/thread';

const root = mkdtempSync(join(tmpdir(), 'intake-tickets-')), bin = join(root, 'bin'), issues = join(root, 'issues.json'), fails = join(root, 'fails.json');
mkdirSync(bin);
process.env['PATH'] = `${bin}${delimiter}${process.env['PATH'] ?? ''}`;
// The issues of acme/app, by the watcher's own login me or by another account. fails: before, the host files nothing; after, it files the
// issue and its answer is lost.
writeFileSync(join(bin, 'gh'), `#!${process.execPath}
const { readFileSync, writeFileSync } = require('node:fs');
const args = process.argv.slice(2), line = args.join(' '), all = JSON.parse(readFileSync(${JSON.stringify(issues)}, 'utf8')), fails = JSON.parse(readFileSync(${JSON.stringify(fails)}, 'utf8'));
const url = (i) => 'https://github.com/acme/app/issues/' + i.number, out = (v) => console.log(JSON.stringify(v));
const at = /repos\\/acme\\/app\\/issues\\/(\\d+)/.exec(line), one = at && all.find((i) => i.number === Number(at[1]));
if (line.startsWith('issue list -R acme/app ')) out(all.filter((i) => line.includes('--state all') || i.state === 'OPEN').reverse().map((i) => ({ number: i.number, title: i.title, state: i.state, body: i.body, url: url(i), labels: [], createdAt: '', updatedAt: '', closedAt: null })));
else if (line.startsWith('issue create -R acme/app ')) {
  if (fails === 'before') { console.error('HTTP 502'); process.exit(1); }
  const issue = { number: all.length + 1, title: args[args.indexOf('--title') + 1], state: 'OPEN', body: readFileSync(0, 'utf8'), author: 'me', labels: args.includes('--label') };
  writeFileSync(${JSON.stringify(issues)}, JSON.stringify([...all, issue]));
  if (fails === 'after') { console.error('HTTP 502'); process.exit(1); }
  console.log(url(issue));
}
else if (one) out({ author: one.author, association: 'NONE', body: one.body, at: '', url: url(one), number: one.number, title: one.title, state: one.state, labels: [], repo: 'acme/app', pullRequest: false });
else if (line.startsWith('api user ')) console.log('me');
else { console.error('unexpected call: ' + line); process.exit(1); }
`, { mode: 0o755 });

const { fileAlerts } = await import('../src/intake-tickets.mts');
type Issue = { number: number; title: string; state: string; body: string; author: string; labels?: boolean };
const all = (): Issue[] => JSON.parse(readFileSync(issues, 'utf8'));
const save = (list: Issue[]) => writeFileSync(issues, JSON.stringify(list));
const failing = (when: 'before' | 'after' | null) => writeFileSync(fails, JSON.stringify(when));
const source = { repo: 'acme/app', standard: true, secret: { file: '/unread' }, title: 'title' } as const;
const hex = (digit: string) => digit.repeat(64);
const DISK = hex('a'), MEMORY = hex('b');

let dir = '';
const deliver = (id: string, alert: string, title = 'Disk is full') => writeFileSync(join(dir, 'waiting', `ci.${hex(id)}.json`), JSON.stringify({ at: `2026-12-01T00:00:0${id}.000Z`, title, link: 'https://ci.example.com/alerts/1', alert }));
// Each poll as after a restart: with no memory of the one before.
const poll = (sources = { ci: source }) => fileAlerts({ seen: new Map() }, sources, null, dir);
beforeEach(() => {
  dir = mkdtempSync(join(root, 'intake-'));
  for (const folder of ['waiting', 'done']) mkdirSync(join(dir, folder));
  save([]);
  failing(null);
});

test('intake tickets: one delivery files one ticket with the outside line and no label', () => {
  deliver('1', DISK);
  poll();
  poll();
  const [issue, ...more] = all();
  assert.deepEqual([issue?.title, issue?.labels, more.length], ['Disk is full', false, 0]);
  assert.equal(fromOutside(issue?.body), true);
  assert.match(issue!.body, /<https:\/\/ci\.example\.com\/alerts\/1>/);
});

test('intake tickets: a crash at any step of the filing leaves one ticket', () => {
  deliver('1', DISK);
  failing('before');
  poll();
  assert.equal(all().length, 0);
  failing('after');
  poll();
  assert.equal(all().length, 1);
  failing(null);
  // Closed before the watcher came back, so no open ticket names the alert.
  save(all().map((i) => ({ ...i, state: 'CLOSED' })));
  poll();
  assert.equal(all().length, 1);
  // The file came back, as after a crash between the mark and its removal.
  deliver('1', DISK);
  poll();
  assert.equal(all().length, 1);
});

test('intake tickets: a repeat of an open alert files none, one of a closed ticket and another alert do', () => {
  deliver('1', DISK);
  deliver('2', DISK, 'Disk is full again');
  poll();
  deliver('3', DISK);
  poll();
  assert.equal(all().length, 1);
  deliver('4', MEMORY, 'Memory is full');
  poll();
  assert.deepEqual(all().map((i) => i.title), ['Disk is full', 'Memory is full']);
  save(all().map((i) => ({ ...i, state: 'CLOSED' })));
  deliver('5', DISK);
  poll();
  assert.deepEqual(all().map((i) => i.title), ['Disk is full', 'Memory is full', 'Disk is full']);
});

test('intake tickets: the line of an alert in an issue of another account holds back no ticket', () => {
  save([{ number: 1, title: 'Mine', state: 'OPEN', body: `<!-- cedarloom: alert ${DISK} delivery ${hex('1')} -->`, author: 'stranger' }]);
  deliver('1', DISK);
  poll();
  assert.deepEqual(all().map((i) => i.author), ['stranger', 'me']);
});

test('intake tickets: a delivery of a sender the user config no longer names files none', () => {
  deliver('1', DISK);
  poll({} as { ci: typeof source });
  poll();
  assert.equal(all().length, 0);
});

test('intake tickets: a repository that keeps refusing holds back no other one', () => {
  for (let i = 10; i < 30; i++) writeFileSync(join(dir, 'waiting', `gone.${String(i).repeat(32)}.json`), JSON.stringify({ at: '2026-11-01T00:00:00.000Z', title: 'Refused', link: null, alert: DISK }));
  deliver('1', DISK);
  poll({ ci: source, gone: { ...source, repo: 'acme/gone' } } as unknown as { ci: typeof source });
  assert.deepEqual(all().map((i) => i.title), ['Disk is full']);
});
