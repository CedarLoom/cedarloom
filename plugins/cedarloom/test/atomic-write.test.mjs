import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeFileAtomic } from '../shared/atomic-write.mts';

const folder = () => mkdtempSync(join(tmpdir(), 'cedarloom-atomic-'));

test('atomic write: replaces the file whole, private by default, and leaves no temporary file', () => {
  const dir = folder();
  try {
    const file = join(dir, 'state.json');
    writeFileSync(file, 'old');
    writeFileAtomic(file, 'new');
    assert.equal(readFileSync(file, 'utf8'), 'new');
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(readdirSync(dir), ['state.json']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('atomic write: a refusal before the rename keeps the old file and removes the temporary one', () => {
  const dir = folder();
  try {
    const file = join(dir, 'state.json');
    writeFileSync(file, 'old');
    assert.throws(() => writeFileAtomic(file, 'new', { beforeRename: () => { throw new Error('refused'); } }), /refused/);
    assert.equal(readFileSync(file, 'utf8'), 'old');
    assert.deepEqual(readdirSync(dir), ['state.json']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
