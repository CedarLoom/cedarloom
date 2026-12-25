import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';

// The watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'choices-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
const file = join(dir, 'choices.jsonl');
// gh: a comment on pull request 20 of o/a prints its link, one on 21 fails. The body is read, as gh does: an unread one fails the
// watcher's write with EPIPE once this exits.
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
case "$*" in
  "pr comment 20 -R o/a --body-file -") echo 'https://github.com/o/a/pull/20#issuecomment-6' ;;
  *) echo 'HTTP 502' >&2; exit 1 ;;
esac
`, { mode: 0o755 });
process.env['PATH'] = `${bin}${delimiter}${process.env['PATH']}`;

const { mergedAtNever } = await import('../src/poll.mts');
const { defaulted } = await import('../src/ends.mts');
const { readChoices, rowOfTaken } = await import('../src/choices.mts');

// The lines choices.jsonl holds, each without its time.
const lines = () => readChoices(file).map(({ at, ...line }) => {
  assert.ok(!Number.isNaN(Date.parse(at)), at);
  return line;
});

test('choices record: a defaulted sensitive-path pull request writes a line with risk critical and its comment link, each default its risk class, a merge at never whose comment fails a line without its link, and a failed post none', () => {
  writeFileSync(file, '');
  const link = 'https://github.com/o/a/pull/10#issuecomment-1';
  defaulted({ repo: 'o/a', n: 10, kind: 'merge', ask: 'never', reason: 'sensitive paths a.txt' }, () => `${link}\n`);
  defaulted({ repo: 'o/a', n: 11, kind: 'usage cap', ask: 'elevated', reason: 'its worker ran out of time (its usage cap of 1000 tokens)' }, () => 'https://github.com/o/a/pull/11#issuecomment-2\n');
  defaulted({ repo: 'o/a', n: 12, kind: 'safety stop', ask: 'never', reason: 'a follow-up left the head at abc' }, () => 'https://github.com/o/a/pull/12#issuecomment-3\n');
  defaulted({ repo: 'o/a', n: 13, kind: 'outside threads', ask: 'never', reason: '1 review thread(s) by a person or an app outside trustedAuthors stay open; no worker reads them' }, () => '');
  defaulted({ repo: 'o/a', n: 14, kind: 'worker', ask: 'critical', reason: 'a question of its worker', choice: 'Port 8080.' }, () => 'https://github.com/o/a/pull/14#issuecomment-4\n');
  // A line written while the level always was named every reads as always.
  appendFileSync(file, '\n{"at":"2026-12-14T08:00:00.000Z","task":"o/a#7","reason":"y","ask":"elevated","asks":"every","choice":"one more build worker","url":null,"risk":"medium"}');
  // A line with a level this version does not name is skipped.
  appendFileSync(file, '\n{"at":"2026-12-14T09:00:00.000Z","task":"o/a#8","reason":"x","ask":"bypass","asks":"auto","choice":"merge","url":null,"risk":"critical"}');
  // A stop for the owner and a default an allow answer took are skipped, as the owner was told of neither here.
  appendFileSync(file, '\n{"at":"2026-12-14T09:30:00.000Z","task":"o/a#22","reason":"x","pull":22,"row":{"action":"merge","risk":"medium","answer":"ask"}}');
  appendFileSync(file, '\n{"at":"2026-12-14T09:40:00.000Z","task":"o/a#23","reason":"x","ask":"never","asks":"critical","choice":"merge","url":null,"risk":"critical","pull":23,"row":{"action":"merge","risk":"critical","answer":"allow"}}');
  // A line a crash cut off is skipped.
  appendFileSync(file, '\n{"at":"2026-12-14T10:00:00.000Z","task":"o/a#9"');
  defaulted({ repo: 'o/a', n: 15, kind: 'worker', ask: 'never', reason: 'a question of its worker', choice: 'Merge the critical fix.' }, () => 'https://github.com/o/a/pull/15#issuecomment-5\n');
  assert.throws(() => defaulted({ repo: 'o/a', n: 16, kind: 'close', ask: 'never', reason: 'x' }, () => { throw new Error('HTTP 502'); }), /HTTP 502/);
  // A merge at never whose comment fails is recorded without a link.
  const failed = [];
  mergedAtNever({ repo: 'o/a', n: 20, kind: 'merge', ask: 'never', reason: 'sensitive paths b.txt' }, 'took the merge', (e) => failed.push(e));
  mergedAtNever({ repo: 'o/a', n: 21, kind: 'merge', ask: 'never', reason: 'sensitive paths b.txt' }, 'took the merge', (e) => failed.push(e));
  assert.equal(failed.length, 1);
  assert.deepEqual(lines(), [
    { task: 'o/a#10', reason: 'sensitive paths a.txt', ask: 'never', asks: 'critical', choice: 'merge', url: link, risk: 'critical' },
    { task: 'o/a#11', reason: 'its worker ran out of time (its usage cap of 1000 tokens)', ask: 'elevated', asks: 'always', choice: 'go on by the usual rules without the needs-human label', url: 'https://github.com/o/a/pull/11#issuecomment-2', risk: 'medium' },
    { task: 'o/a#12', reason: 'a follow-up left the head at abc', ask: 'never', asks: 'critical', choice: 'one more follow-up', url: 'https://github.com/o/a/pull/12#issuecomment-3', risk: 'high' },
    { task: 'o/a#13', reason: '1 review thread(s) by a person or an app outside trustedAuthors stay open; no worker reads them', ask: 'never', asks: 'critical', choice: 'leave the pull request open without the needs-human label', url: null, risk: 'critical' },
    { task: 'o/a#14', reason: 'a question of its worker', ask: 'critical', asks: 'elevated', choice: 'Port 8080.', url: 'https://github.com/o/a/pull/14#issuecomment-4', risk: 'high' },
    { task: 'o/a#7', reason: 'y', ask: 'elevated', asks: 'always', choice: 'one more build worker', url: null, risk: 'medium' },
    { task: 'o/a#15', reason: 'a question of its worker', ask: 'never', asks: 'critical', choice: 'Merge the critical fix.', url: 'https://github.com/o/a/pull/15#issuecomment-5', risk: 'critical' },
    { task: 'o/a#20', reason: 'sensitive paths b.txt', ask: 'never', asks: 'critical', choice: 'merge', url: 'https://github.com/o/a/pull/20#issuecomment-6', risk: 'critical' },
    { task: 'o/a#21', reason: 'sensitive paths b.txt', ask: 'never', asks: 'critical', choice: 'merge', url: null, risk: 'critical' },
  ]);
});

test('choices record: a merge past an owner-only kind is read at that kind\'s row, also among other reasons', () => {
  assert.deepEqual(rowOfTaken({ kind: 'owner-path merge', ask: 'never', action: 'trustPaths' }), ['trustPaths', 'critical']);
  assert.deepEqual(rowOfTaken({ kind: 'merge', ask: 'never', action: 'ciPaths' }), ['ciPaths', 'critical']);
  assert.deepEqual(rowOfTaken({ kind: 'merge', ask: 'never' }), ['merge', 'critical']);
});
