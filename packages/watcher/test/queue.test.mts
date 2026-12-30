import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LABELS } from '@cedarloom/config/config';
import { withLock } from '@cedarloom/shared/lock';
import { ENTRY, entryOf, queued, resolve } from '../src/queue.mts';

const WATCHER = fileURLToPath(new URL('../src/cedarloom.mts', import.meta.url));

// Issues by owner/repo#number: open or not, labels, and blockers.
const issues: Record<string, { open: boolean; labels: string[]; blockers: string[]; pulled?: boolean }> = {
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
  'PROJ-1': { open: true, labels: [], blockers: ['PROJ-2'] },
  'PROJ-2': { open: true, labels: [], blockers: [] },
  'group/issues#3': { open: true, labels: ['cl:session'], blockers: [] },
};
// How a blocker was closed without its work done.
const dropped: Record<string, string> = { 'o/r#18': 'closed as not planned' };
const read = (ref: string) => ({ pulled: false, ...issues[ref]!, blockers: () => issues[ref]!.blockers.map((b) => ({ ref: b, dropped: dropped[b] ?? null })) });
// o/r and o/lib are watched; PROJ (a key) maps to o/r and group/issues (a tracker path) to o/lib; ENG maps to x/y, which is not.
const place = (tracker: string) => (['o/r', 'o/lib'].includes(tracker) ? { repo: tracker } : new Map([['PROJ', { repo: 'o/r' }], ['group/issues', { repo: 'o/lib' }]]).get(tracker) ?? `${tracker} is not watched`);

test('queue: a blocked queue head starts its open blockers first, depth first in their listed order, as the head, before the next entry; one with an open pull request waits for it', () => {
  const { start, held, closed } = resolve(['o/r#5', 'o/r#11'], read, place, () => LABELS);
  assert.deepEqual(start, [{ ref: 'o/lib#2', position: 0, head: true }, { ref: 'o/r#4', position: 1, head: true }, { ref: 'o/r#11', position: 2 }]);
  assert.deepEqual([held, closed], [[], []]);
});

test('queue: a closed entry leaves; cl:needs-human, an open pull request that closes it, a blocker outside the watched repositories, a cycle and an unwatched entry hold', () => {
  const { start, held, closed } = resolve(['o/r#6', 'o/r#7', 'o/r#13', 'o/r#8', 'o/r#9', 'x/y#1'], read, place, () => LABELS);
  assert.deepEqual(start, []);
  assert.deepEqual(closed, ['o/r#6']);
  assert.deepEqual(held, [
    { entry: 'o/r#7', reason: 'it has cl:needs-human' },
    { entry: 'o/r#13', reason: 'an open pull request closes it' },
    { entry: 'o/r#8', reason: 'blocker x/y#1 is outside the watched repositories and trackers' },
    { entry: 'o/r#9', reason: 'its blockers form a cycle: o/r#9 -> o/r#10 -> o/r#9' },
    { entry: 'x/y#1', reason: 'x/y is not watched' },
  ]);
});

test('queue: an entry with the deferred label reaches the ready pick alone, with no blocker and never as the head, so the next entry that can start is the head', () => {
  issues['o/r#15'] = { open: true, labels: ['cl:deferred'], blockers: ['o/r#4'] };
  assert.deepEqual(resolve(['o/r#15', 'o/r#11'], read, place, () => LABELS).start, [{ ref: 'o/r#15', position: 0 }, { ref: 'o/r#11', position: 1, head: true }]);
  // A deferred entry and one that starts nothing leave the head to the next entry that starts something.
  assert.deepEqual(resolve(['o/r#15', 'o/r#14', 'o/r#11'], read, place, () => LABELS).start, [{ ref: 'o/r#15', position: 0 }, { ref: 'o/r#11', position: 1, head: true }]);
  // A blocker in another repository is judged by that repository's own deferred label.
  issues['o/lib#20'] = { open: true, labels: ['parked'], blockers: ['o/lib#21'] };
  issues['o/lib#21'] = { open: true, labels: [], blockers: [] };
  issues['o/r#17'] = { open: true, labels: [], blockers: ['o/lib#20'] };
  const renamed = resolve(['o/r#17'], read, place, (repo: string) => ({ ...LABELS, deferred: repo === 'o/lib' ? 'parked' : 'cl:deferred' }));
  assert.deepEqual([renamed.start, renamed.held], [[], [{ entry: 'o/r#17', reason: 'blocker o/lib#20 has parked' }]]);
  // An entry blocked by a deferred issue is held, and passes the head on, so the deferred issue is listed once.
  issues['o/r#16'] = { open: true, labels: [], blockers: ['o/r#15'] };
  const behind = resolve(['o/r#16', 'o/r#15', 'o/r#11'], read, place, () => LABELS);
  assert.deepEqual(behind.start, [{ ref: 'o/r#15', position: 0 }, { ref: 'o/r#11', position: 1, head: true }]);
  assert.deepEqual(behind.held, [{ entry: 'o/r#16', reason: 'blocker o/r#15 has cl:deferred' }]);
});

test('queue: a held head lets the next entry that can start become the head, as a closed one does', () => {
  assert.deepEqual(resolve(['o/r#6', 'o/r#11', 'o/r#4'], read, place, () => LABELS).start, [{ ref: 'o/r#11', position: 0, head: true }, { ref: 'o/r#4', position: 1 }]);
  assert.deepEqual(resolve(['o/r#7', 'o/r#11'], read, place, () => LABELS).start, [{ ref: 'o/r#11', position: 0, head: true }]);
  assert.deepEqual(resolve(['o/r#8', 'o/r#11', 'o/r#4'], read, place, () => LABELS).start, [{ ref: 'o/r#11', position: 0, head: true }, { ref: 'o/r#4', position: 1 }]);
});

test('queue: a blocker closed since its issue read it starts nothing', () => {
  assert.deepEqual(resolve(['o/r#14'], read, place, () => LABELS), { start: [], held: [], closed: [] });
});

test('queue: a blocker closed without its work done holds the entry, also behind an open one, and its open blockers do not start', () => {
  issues['o/r#19'] = { open: true, labels: [], blockers: ['o/r#4', 'o/r#18'] };
  issues['o/r#22'] = { open: true, labels: [], blockers: ['o/r#19'] };
  const { start, held } = resolve(['o/r#19', 'o/r#22', 'o/r#11'], read, place, () => LABELS);
  assert.deepEqual(start, [{ ref: 'o/r#11', position: 0, head: true }]);
  assert.deepEqual(held, ['o/r#19', 'o/r#22'].map((entry) => ({ entry, reason: 'blocker o/r#18 is closed as not planned' })));
});

test('queue: an outside tracker\'s entry, by key or tracker path, starts its blockers first and holds as a repository\'s does; an unmapped one holds with why', () => {
  const { start, held } = resolve(['PROJ-1', 'group/issues#3', 'ENG-4', 'nonsense'], read, place, () => LABELS);
  assert.deepEqual(start, [{ ref: 'PROJ-2', position: 0, head: true }]);
  assert.deepEqual(held, [{ entry: 'group/issues#3', reason: 'it has cl:session' }, { entry: 'ENG-4', reason: 'ENG is not watched' }, { entry: 'nonsense', reason: 'not an issue as owner/repo#number or KEY-number' }]);
  assert.deepEqual(['PROJ-12', 'MY-PROJ-12', 'group/issues#3', 'o/r'].map(entryOf), [{ tracker: 'PROJ', n: 12, key: true }, { tracker: 'MY-PROJ', n: 12, key: true }, { tracker: 'group/issues', n: 3, key: false }, null]);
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
  let added: Promise<unknown> | undefined;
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
    writeFileSync(file, JSON.stringify(list.filter((e: string) => e !== 'o/r#1')));
  });
  assert.deepEqual(await added, { code: 0, out: `${JSON.stringify({ queue: ['o/r#2', 'o/r#3'] })}\n` });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), ['o/r#2', 'o/r#3']);
});

test('queue: an outside tracker\'s key: queue add takes a key providers.issueMap maps and refuses one it does not', () => {
  const root = mkdtempSync(join(tmpdir(), 'queue-key-'));
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ providers: { issueMap: { PROJ: { issues: 'jira', repo: 'o/r' } } } }));
  const env = { ...process.env, XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config') };
  const run = (entry: string) => spawnSync(process.execPath, [WATCHER, 'queue', 'add', entry], { env, encoding: 'utf8' });
  assert.equal(run('PROJ-12').stdout, `${JSON.stringify({ queue: ['PROJ-12'] })}\n`);
  assert.notEqual(run('ENG-4').status, 0);
});

test('queue: a blocker is deferred by its own repository\'s label, and a deferred entry that starts nothing leaves the head to the next entry', () => {
  issues['o/r#20'] = { open: true, labels: [], blockers: ['o/lib#21'] };
  issues['o/lib#21'] = { open: true, labels: ['parked'], blockers: ['o/lib#22'] };
  issues['o/lib#22'] = { open: true, labels: [], blockers: [] };
  const own = (repo: string) => (repo === 'o/lib' ? { ...LABELS, deferred: 'parked' } : LABELS);
  assert.deepEqual(resolve(['o/r#20'], read, place, own).held, [{ entry: 'o/r#20', reason: 'blocker o/lib#21 has parked' }]);
  issues['o/r#23'] = { open: true, labels: ['cl:deferred'], blockers: [] };
  assert.deepEqual(resolve(['o/r#23', 'o/r#11', 'o/r#11', 'o/r#4'], read, place, () => LABELS).start, [{ ref: 'o/r#23', position: 0 }, { ref: 'o/r#11', position: 1, head: true }, { ref: 'o/r#4', position: 2 }]);
});
