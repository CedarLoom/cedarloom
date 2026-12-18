import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LABELS } from '../core/config.mts';
import { withLock } from '../core/lock.mts';
import { ENTRY, queued, resolve } from '../watcher/queue.mts';

const WATCHER = fileURLToPath(new URL('../watcher/cedarloom.mts', import.meta.url));

// Issues by owner/repo#number: open or not, labels, and open blockers.
const issues = {
  'o/r#5': { open: true, labels: [], blockers: ['o/r#3', 'o/r#12'] },
  'o/r#3': { open: true, labels: [], blockers: ['o/lib#2', 'o/r#4'] },
  'o/lib#2': { open: true, labels: [], blockers: [] },
  'o/r#4': { open: true, labels: [], blockers: [] },
  'o/r#6': { open: false, labels: [], blockers: [] },
  'o/r#7': { open: true, labels: ['cl:needs-human'], blockers: [] },
  'o/r#8': { open: true, labels: [], blockers: ['x/y#1'] },
  'o/r#9': { open: true, labels: [], blockers: ['o/r#10'] },
  'o/r#10': { open: true, labels: [], blockers: ['o/r#9'] },
  'o/r#11': { open: true, labels: [], blockers: [] },
  'o/r#12': { open: true, labels: [], pulled: true, blockers: [] },
  'o/r#13': { open: true, labels: [], pulled: true, blockers: [] },
  'o/r#14': { open: true, labels: [], blockers: ['o/r#6'] },
};
const read = (ref) => ({ pulled: false, ...issues[ref], blockers: () => issues[ref].blockers });
const watched = (repo) => ['o/r', 'o/lib'].includes(repo);

test('queue: a blocked queue head starts its open blockers first, depth first in their listed order, as the head, before the next entry; one with an open pull request waits for it', () => {
  const { start, held, closed } = resolve(['o/r#5', 'o/r#11'], read, watched, () => LABELS);
  assert.deepEqual(start, [{ ref: 'o/lib#2', position: 0, head: true }, { ref: 'o/r#4', position: 1, head: true }, { ref: 'o/r#11', position: 2 }]);
  assert.deepEqual([held, closed], [[], []]);
});

test('queue: a closed entry leaves; cl:needs-human, an open pull request that closes it, a blocker outside the watched repositories, a cycle and an unwatched entry hold', () => {
  const { start, held, closed } = resolve(['o/r#6', 'o/r#7', 'o/r#13', 'o/r#8', 'o/r#9', 'x/y#1'], read, watched, () => LABELS);
  assert.deepEqual(start, []);
  assert.deepEqual(closed, ['o/r#6']);
  assert.deepEqual(held, [
    { entry: 'o/r#7', reason: 'it has cl:needs-human' },
    { entry: 'o/r#13', reason: 'an open pull request closes it' },
    { entry: 'o/r#8', reason: 'blocker x/y#1 is outside the watched repositories' },
    { entry: 'o/r#9', reason: 'its blockers form a cycle: o/r#9 -> o/r#10 -> o/r#9' },
    { entry: 'x/y#1', reason: 'x/y is not watched' },
  ]);
});

test('queue: the head is the first entry that is not closed, also when it is held', () => {
  assert.deepEqual(resolve(['o/r#6', 'o/r#11', 'o/r#4'], read, watched, () => LABELS).start, [{ ref: 'o/r#11', position: 0, head: true }, { ref: 'o/r#4', position: 1 }]);
  assert.deepEqual(resolve(['o/r#7', 'o/r#11'], read, watched, () => LABELS).start, [{ ref: 'o/r#11', position: 0 }]);
});

test('queue: a blocker closed since its issue read it starts nothing', () => {
  assert.deepEqual(resolve(['o/r#14'], read, watched, () => LABELS), { start: [], held: [], closed: [] });
});

test('queue: add puts an issue last or at a position, move reorders, remove takes it out, case aside', () => {
  const list = ['o/r#1', 'o/r#2', 'o/lib#3'];
  assert.deepEqual(queued(list, { verb: 'add', issue: 'o/r#9' }), ['o/r#1', 'o/r#2', 'o/lib#3', 'o/r#9']);
  assert.deepEqual(queued(list, { verb: 'add', issue: 'o/r#9', position: 1 }), ['o/r#9', 'o/r#1', 'o/r#2', 'o/lib#3']);
  assert.deepEqual(queued(list, { verb: 'move', issue: 'O/LIB#3', position: 2 }), ['o/r#1', 'O/LIB#3', 'o/r#2']);
  assert.deepEqual(queued(list, { verb: 'move', issue: 'o/r#1', position: 9 }), ['o/r#2', 'o/lib#3', 'o/r#1']);
  assert.deepEqual(queued(list, { verb: 'remove', issue: 'o/r#2' }), ['o/r#1', 'o/lib#3']);
  assert.throws(() => queued(list, { verb: 'add', issue: 'o/r#2' }), /queued already, at 2/);
  assert.throws(() => queued(list, { verb: 'remove', issue: 'o/r#7' }), /not queued/);
  assert.equal(ENTRY.test('acme/web/app#42'), true);
  for (const bad of ['acme/../app#42', 'acme/web/..#42', 'acme/web/app.git#42', 'o/r.git#1']) assert.equal(ENTRY.test(bad), false, bad);
});

test('queue: queue edit under lock: an add while the watcher removes a closed entry waits for it, and the queue keeps both', async () => {
  const state = mkdtempSync(join(tmpdir(), 'queue-lock-'));
  const dir = join(state, 'cedarloom', 'watcher');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'queue.json');
  writeFileSync(file, JSON.stringify(['o/r#1', 'o/r#2']));
  let added;
  // The watcher's removal of o/r#1, closed: read, then written back after the command started its add.
  withLock(`${file}.lock`, () => {
    const list = JSON.parse(readFileSync(file, 'utf8'));
    const child = spawn(process.execPath, [WATCHER, 'queue', 'add', 'o/r#3'], { env: { ...process.env, XDG_STATE_HOME: state }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    added = new Promise((done) => child.on('exit', (code) => done({ code, out })));
    // The command waits for the lock once its staging file is there (this side's own went when it took the lock).
    for (let i = 0; !readdirSync(dir).some((f) => f.startsWith('queue.json.lock.') && f.endsWith('.tmp')); i += 1) {
      assert.ok(i < 400, 'the command never reached the lock');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
    writeFileSync(file, JSON.stringify(list.filter((e) => e !== 'o/r#1')));
  });
  assert.deepEqual(await added, { code: 0, out: `${JSON.stringify({ queue: ['o/r#2', 'o/r#3'] })}\n` });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), ['o/r#2', 'o/r#3']);
});
