import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { tail } from '../src/log-tail.mts';

const file = (content: string) => {
  const path = join(mkdtempSync(join(tmpdir(), 'log-tail-')), 'output.jsonl');
  writeFileSync(path, content);
  return path;
};

test('log tail: gives the lines after an offset, ANSI-stripped and redacted, with the next offset', () => {
  const path = file('first\n\u001b[31mred\u001b[0m ghp_0123456789abcdefghijkl\n{"t":"\\u001b[1mbold\\u001b[0m g\u001b[2mhp_0123456789abcdefghijkl"}\n');
  assert.deepEqual(tail(path, 6), { text: 'red [redacted]\n{"t":"bold [redacted]"}\n', next: 108 });
  assert.deepEqual(tail(path, 108), { text: '', next: 108 });
});

test('log tail: redacts a token after a JSON escape or an ESC, and keeps its first letter', () => {
  const path = file('{"t":"x\\u000aghp_0123456789abcdefghijkl \\u001BAKIA0123456789ABCDEFGH \u001bsk-proj-abcdefghijklmnop1234"}\n');
  assert.deepEqual(tail(path, 0), { text: '{"t":"x\\u000a[redacted] [redacted] [redacted]"}\n', next: 101 });
});

test('log tail: holds a last line that has no newline yet', () => {
  assert.deepEqual(tail(file('one\ntw'), 0), { text: 'one\n', next: 4 });
});

test('log tail: refuses an offset inside a line or past the end', () => {
  const path = file('one\ntwo\n');
  assert.throws(() => tail(path, 2), /not the start of a line/);
  assert.throws(() => tail(path, 9), /past the end/);
});
