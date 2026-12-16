import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';

// The watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'choices-'));
process.env.XDG_STATE_HOME = join(root, 'state');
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
process.env.PATH = `${bin}${delimiter}${process.env.PATH}`;

const { bypassMerged } = await import('../watcher/cedarloom.mts');
const { defaulted } = await import('../watcher/ends.mts');
const { readChoices } = await import('../watcher/choices.mts');

// The lines choices.jsonl holds, each without its time.
const lines = () => readChoices(file).map(({ at, ...line }) => {
  assert.ok(!Number.isNaN(Date.parse(at)), at);
  return line;
});

test('choices record: a defaulted sensitive-path pull request writes a line with risk critical and its comment link, each default its risk class, a red fix merged at bypass a critical line without its worker\'s default, and a failed post none', () => {
  writeFileSync(file, '');
  const link = 'https://github.com/o/a/pull/10#issuecomment-1';
  defaulted({ repo: 'o/a', n: 10, kind: 'merge', ask: 'bypass', reason: 'sensitive paths a.txt' }, () => `${link}\n`);
  defaulted({ repo: 'o/a', n: 11, kind: 'usage cap', ask: 'balanced', reason: 'its worker ran out of time (its usage cap of 1000 tokens)' }, () => 'https://github.com/o/a/pull/11#issuecomment-2\n');
  defaulted({ repo: 'o/a', n: 12, kind: 'safety stop', ask: 'bypass', reason: 'a follow-up left the head at abc' }, () => 'https://github.com/o/a/pull/12#issuecomment-3\n');
  defaulted({ repo: 'o/a', n: 13, kind: 'outside threads', ask: 'bypass', reason: '1 review thread(s) by a person or an app outside trustedAuthors stay open; no worker reads them' }, () => '');
  defaulted({ repo: 'o/a', n: 14, kind: 'worker', ask: 'auto', reason: 'a question of its worker', choice: 'Port 8080.' }, () => 'https://github.com/o/a/pull/14#issuecomment-4\n');
  // A line a crash cut off is skipped.
  appendFileSync(file, '\n{"at":"2026-12-14T10:00:00.000Z","task":"o/a#9"');
  defaulted({ repo: 'o/a', n: 15, kind: 'worker', ask: 'bypass', reason: 'a question of its worker', choice: 'Merge the critical fix.' }, () => 'https://github.com/o/a/pull/15#issuecomment-5\n');
  assert.throws(() => defaulted({ repo: 'o/a', n: 16, kind: 'close', ask: 'bypass', reason: 'x' }, () => { throw new Error('HTTP 502'); }), /HTTP 502/);
  // The watcher's own record of a red default branch's fix merged at bypass, with no default of its worker; a merge whose comment
  // fails is recorded without a link.
  const failed = [];
  bypassMerged({ repo: 'o/a', n: 20, kind: 'red fix', ask: 'bypass', reason: 'the fix of red main, critical or not' }, 'took the merge', (e) => failed.push(e));
  bypassMerged({ repo: 'o/a', n: 21, kind: 'red fix', ask: 'bypass', reason: 'the fix of red main, critical or not' }, 'took the merge', (e) => failed.push(e));
  assert.equal(failed.length, 1);
  assert.deepEqual(lines(), [
    { task: 'o/a#10', reason: 'sensitive paths a.txt', ask: 'bypass', asks: 'auto', choice: 'merge', url: link, risk: 'critical' },
    { task: 'o/a#11', reason: 'its worker ran out of time (its usage cap of 1000 tokens)', ask: 'balanced', asks: 'strict', choice: 'go on by the usual rules without the needs-human label', url: 'https://github.com/o/a/pull/11#issuecomment-2', risk: 'routine' },
    { task: 'o/a#12', reason: 'a follow-up left the head at abc', ask: 'bypass', asks: 'auto', choice: 'one more follow-up', url: 'https://github.com/o/a/pull/12#issuecomment-3', risk: 'elevated' },
    { task: 'o/a#13', reason: '1 review thread(s) by a person or an app outside trustedAuthors stay open; no worker reads them', ask: 'bypass', asks: 'auto', choice: 'leave the pull request open without the needs-human label', url: null, risk: 'critical' },
    { task: 'o/a#14', reason: 'a question of its worker', ask: 'auto', asks: 'balanced', choice: 'Port 8080.', url: 'https://github.com/o/a/pull/14#issuecomment-4', risk: 'elevated' },
    { task: 'o/a#15', reason: 'a question of its worker', ask: 'bypass', asks: 'auto', choice: 'Merge the critical fix.', url: 'https://github.com/o/a/pull/15#issuecomment-5', risk: 'critical' },
    { task: 'o/a#20', reason: 'the fix of red main, critical or not', ask: 'bypass', asks: 'auto', choice: 'merge the fix of the red default branch', url: 'https://github.com/o/a/pull/20#issuecomment-6', risk: 'critical' },
    { task: 'o/a#21', reason: 'the fix of red main, critical or not', ask: 'bypass', asks: 'auto', choice: 'merge the fix of the red default branch', url: null, risk: 'critical' },
  ]);
});
