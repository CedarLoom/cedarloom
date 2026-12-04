import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { count, decide, inspectLock, main, processStart, readState, rebuild, removeLock, startRun, startWorker, takeLock, unlock, update, writeState } from '../skills/coordinate/state.mjs';

const folder = () => mkdtempSync(join(tmpdir(), 'cl-state-'));
const NOW = new Date('2026-11-20T12:00:00Z');
const minutesAfter = (date, m) => new Date(date.getTime() + m * 60_000);
const holderAt = (state, holder) => { mkdirSync(join(state, 'lock')); writeFileSync(join(state, 'lock', 'holder.json'), JSON.stringify(holder)); };

test('state: a missing or unreadable file reads as null', () => {
  const dir = folder();
  writeFileSync(join(dir, 'cut.json'), '{ "pr": ');
  assert.equal(readState(join(dir, 'absent.json')), null);
  assert.equal(readState(join(dir, 'cut.json')), null);
  assert.equal(readState(dir), null);
});

test('state: a write replaces the file in one step, so a reader that holds the old file still reads it whole, and leaves no temporary file', () => {
  const dir = folder(), file = join(dir, 'pr-o+r+1.json'), held = join(dir, 'reader.json');
  writeState(file, { pr: 1, round: 1 });
  linkSync(file, held);
  writeState(file, { pr: 1, round: 2 });
  assert.deepEqual(readState(file), { pr: 1, round: 2 });
  assert.deepEqual(readState(held), { pr: 1, round: 1 });
  assert.deepEqual(readdirSync(dir).sort(), ['pr-o+r+1.json', 'reader.json']);
});

test('state: the lock is taken once, and its holder runs, so it is not stale', () => {
  const state = folder();
  const raw = takeLock(state, { pr: 1, head: 'a'.repeat(40) }, NOW);
  assert.equal(takeLock(state, { pr: 2, head: 'b'.repeat(40) }, NOW), null);
  const lock = inspectLock(state, minutesAfter(NOW, 1));
  assert.deepEqual({ ...lock.holder, start: undefined }, { pid: process.pid, start: undefined, pr: 1, head: 'a'.repeat(40), takenAt: NOW.toISOString() });
  assert.equal(lock.raw, raw);
  assert.equal(lock.stale, false);
  assert.equal(inspectLock(folder(), NOW), null);
});

test('state: a lock is stale once its holder is over 15 minutes old', () => {
  const state = folder();
  takeLock(state, { pr: 1, head: 'a'.repeat(40) }, NOW);
  assert.equal(inspectLock(state, minutesAfter(NOW, 14)).stale, false);
  assert.equal(inspectLock(state, minutesAfter(NOW, 16)).stale, true);
});

test('state: a lock is stale when its process is gone', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  try {
    await once(child, 'spawn');
    const alive = folder();
    holderAt(alive, { pid: child.pid, start: processStart(child.pid) ?? null, pr: 1, head: 'a'.repeat(40), takenAt: NOW.toISOString() });
    assert.equal(inspectLock(alive, NOW).stale, false);
    child.kill('SIGKILL');
    await once(child, 'exit');
    assert.equal(inspectLock(alive, NOW).stale, true);
  } finally {
    child.kill('SIGKILL');
  }
});

// ps and /proc both give start times in CI; where neither is readable, only the age ends the lock.
test('state: a lock is stale when its process id now names a process with another start time', { skip: typeof processStart(process.pid) !== 'string' && 'no process start time readable here' }, () => {
  const reused = folder();
  holderAt(reused, { pid: process.pid, start: 'Thu Jan  1 00:00:00 1970', pr: 1, head: 'a'.repeat(40), takenAt: NOW.toISOString() });
  assert.equal(inspectLock(reused, NOW).stale, true);
});

test('state: a lock without a readable holder is held until the folder is 15 minutes old', () => {
  const state = folder();
  mkdirSync(join(state, 'lock'));
  writeFileSync(join(state, 'lock', 'holder.json'), '{ "pid": 0, "start": "x", "takenAt": "2026-11-20T12:00:00Z" }');
  utimesSync(join(state, 'lock'), NOW, NOW);
  assert.deepEqual(inspectLock(state, minutesAfter(NOW, 14)), { holder: null, raw: '{ "pid": 0, "start": "x", "takenAt": "2026-11-20T12:00:00Z" }', stale: false });
  assert.equal(inspectLock(state, minutesAfter(NOW, 16)).stale, true);
});

test('state: a lock is removed only while its holder is the one read, else it is put back', () => {
  const state = folder();
  const raw = takeLock(state, { pr: 1, head: 'a'.repeat(40) }, NOW);
  // Taken again by another run since it was read.
  assert.equal(removeLock(state, raw.replace('"pr": 1', '"pr": 2')), false);
  assert.equal(readFileSync(join(state, 'lock', 'holder.json'), 'utf8'), raw);
  assert.equal(removeLock(state, raw), true);
  assert.deepEqual(readdirSync(state), []);
  assert.equal(removeLock(state, raw), false);
});

test('state: count adds to the counts of the UTC day, per pull request too, and refuses a file that holds no counts', () => {
  const dir = folder();
  count(dir, NOW, { runs: 1, workerStarts: 1, pr: 'o/r#9' });
  assert.deepEqual(count(dir, new Date('2026-11-20T23:59:59Z'), { runs: 1, catchUp: 1, pr: 'o/r#9' }), { runs: 2, workerStarts: 1, catchUp: 1, prs: { 'o/r#9': 2 } });
  assert.deepEqual(readState(join(dir, 'counts-2026-11-20.json')), { runs: 2, workerStarts: 1, catchUp: 1, prs: { 'o/r#9': 2 } });
  assert.deepEqual(count(dir, new Date('2026-11-21T00:00:00Z')), { runs: 0, workerStarts: 0, catchUp: 0, prs: {} });
  writeFileSync(join(dir, 'counts-2026-11-20.json'), JSON.stringify({ runs: -1, workerStarts: 0, catchUp: 0, prs: {} }));
  assert.throws(() => count(dir, NOW, { runs: 1 }), /counts-2026-11-20\.json holds no counts/);
  // An array of counts names no pull request.
  writeFileSync(join(dir, 'counts-2026-11-20.json'), JSON.stringify({ runs: 1, workerStarts: 0, catchUp: 0, prs: [3] }));
  assert.throws(() => count(dir, NOW), /counts-2026-11-20\.json holds no counts/);
});

test('state: count refuses to add what is no count, and writes nothing', () => {
  const dir = folder();
  count(dir, NOW, { runs: 320, pr: 'o/r#9' });
  for (const add of [{ runs: 0.5 }, { runs: -320, pr: 'o/r#9' }, { catchUp: '1' }, { runs: 1, pr: 'o/r#0' }]) assert.throws(() => count(dir, NOW, add), /count: add holds no counts/);
  assert.deepEqual(count(dir, NOW), { runs: 320, workerStarts: 0, catchUp: 0, prs: { 'o/r#9': 320 } });
});

test('state: count adds under the counts file\'s write lock, so a live writer holding it makes the count throw and write nothing', () => {
  const dir = folder(), file = join(dir, 'counts-2026-11-20.json');
  writeState(file, { runs: 3, workerStarts: 1, catchUp: 0, prs: {} });
  mkdirSync(`${file}.lock`);
  writeFileSync(join(`${file}.lock`, 'token'), JSON.stringify({ pid: process.pid, start: processStart(process.pid) ?? null }));
  assert.throws(() => count(dir, NOW, { runs: 1 }, { sleep: () => {} }), /counts-2026-11-20\.json is locked by another write/);
  assert.deepEqual(readState(file), { runs: 3, workerStarts: 1, catchUp: 0, prs: {} });
  // A read takes no lock.
  assert.deepEqual(count(dir, NOW), { runs: 3, workerStarts: 1, catchUp: 0, prs: {} });
});

test('state: a Hold decides no maintain finding, so each stays open; another answer decides each, keeping a filed issue number', () => {
  const dir = folder();
  const path = join(dir, 'maintain-o+r.json');
  assert.deepEqual(decide(dir, 'o/r', ['M1', 'M2'], null), []);
  assert.equal(readState(path), null);
  writeState(path, { M0: { approved: true, issue: 41 }, version: 3 });
  assert.deepEqual(decide(dir, 'o/r', ['M0', 'M1', 'M2'], ['M0', 'M2']), ['M0', 'M1', 'M2']);
  assert.deepEqual(readState(path), { M0: { approved: true, issue: 41 }, M1: { approved: false }, M2: { approved: true }, version: 4 });
  // Another repository of the project keeps its own decisions, though its finding ids repeat.
  assert.deepEqual(decide(dir, 'o/other', ['M0'], []), ['M0']);
  assert.deepEqual(readState(join(dir, 'maintain-o+other.json')), { M0: { approved: false }, version: 1 });
  assert.deepEqual(readState(path).M0, { approved: true, issue: 41 });
  assert.throws(() => decide(dir, 'o', ['M0'], []), /decide: no owner\/repo/);
});

test('state: a decide refuses a maintain file it cannot read as an object, and waits for a live writer, so no decision or issue number is lost', () => {
  const dir = folder(), path = join(dir, 'maintain-o+r.json');
  for (const body of ['{ "M0": { "approved": true, "issue": 41 }, "M1": ', '[]']) {
    writeFileSync(path, body);
    assert.throws(() => decide(dir, 'o/r', ['M2'], ['M2']), /maintain-o\+r\.json is unreadable: nothing decided/, body);
    assert.equal(readFileSync(path, 'utf8'), body);
  }
  writeState(path, { M0: { approved: true, issue: 41 }, version: 3 });
  mkdirSync(`${path}.lock`);
  writeFileSync(join(`${path}.lock`, 'token'), JSON.stringify({ pid: process.pid, start: processStart(process.pid) ?? null }));
  assert.throws(() => decide(dir, 'o/r', ['M2'], ['M2'], { sleep: () => {} }), /maintain-o\+r\.json is locked by another write/);
  assert.deepEqual(readState(path), { M0: { approved: true, issue: 41 }, version: 3 });
});

test('state: a run starts below 320 runs and 120 worker starts and counts itself; at either limit it starts and counts nothing', () => {
  const dir = folder(), file = join(dir, 'counts-2026-11-20.json');
  writeState(file, { runs: 319, workerStarts: 119, catchUp: 0, prs: {} });
  assert.deepEqual(startRun(dir, NOW, { catchUp: true }), { go: true });
  assert.deepEqual(readState(file), { runs: 320, workerStarts: 119, catchUp: 1, prs: {} });
  assert.deepEqual(startRun(dir, NOW), { go: false, limit: 'runs' });
  writeState(file, { runs: 3, workerStarts: 120, catchUp: 0, prs: {} });
  assert.deepEqual(startRun(dir, NOW, { pr: 'o/r#9' }), { go: false, limit: 'workerStarts' });
  assert.deepEqual(readState(file), { runs: 3, workerStarts: 120, catchUp: 0, prs: {} });
});

test('state: a run about a pull request with 12 runs today stops, and only the first such run of the day reports the cap, also without a readable pull request state', () => {
  const dir = folder(), file = join(dir, 'counts-2026-11-20.json');
  writeState(file, { runs: 20, workerStarts: 0, catchUp: 0, prs: { 'o/r#9': 11 } });
  assert.deepEqual(startRun(dir, NOW, { pr: 'o/r#9' }), { go: true });
  assert.deepEqual(startRun(dir, NOW, { pr: 'o/r#9' }), { go: false, limit: 'prRuns', report: true });
  assert.deepEqual(startRun(dir, NOW, { pr: 'o/r#9' }), { go: false, limit: 'prRuns', report: false });
  writeFileSync(join(dir, 'pr-o+r+9.json'), '{');
  assert.deepEqual(startRun(dir, NOW, { pr: 'o/r#9' }), { go: false, limit: 'prRuns', report: false });
  assert.deepEqual(readState(file), { runs: 24, workerStarts: 0, catchUp: 0, prs: { 'o/r#9': 15 } });
  assert.equal(readFileSync(join(dir, 'pr-o+r+9.json'), 'utf8'), '{');
});

test('state: a worker starts below 120 worker starts and counts itself, and none at 120', () => {
  const dir = folder(), file = join(dir, 'counts-2026-11-20.json');
  writeState(file, { runs: 1, workerStarts: 119, catchUp: 0, prs: {} });
  assert.deepEqual(startWorker(dir, NOW), { go: true });
  assert.deepEqual(startWorker(dir, NOW), { go: false, limit: 'workerStarts' });
  assert.deepEqual(readState(file), { runs: 1, workerStarts: 120, catchUp: 0, prs: {} });
});

test('state: an update sets only its fields on the file as it is now, and refuses an unreadable file', () => {
  const dir = folder(), path = join(dir, 'pr-o+r+9.json');
  update(path, { round: 1 });
  writeState(path, { round: 1, mergeCommandAt: '2026-11-20T11:00:00Z' });
  update(path, { round: 2, held: null });
  assert.deepEqual(readState(path), { round: 2, mergeCommandAt: '2026-11-20T11:00:00Z', held: null, version: 1 });
  writeFileSync(path, '{');
  assert.throws(() => update(path, { round: 3 }), /pr-o\+r\+9\.json is unreadable: rebuild it first/);
  assert.equal(readFileSync(path, 'utf8'), '{');
});

test('state: two runs that read one pull request state and each add a run: the later write is refused until it reads again, so no run entry is lost, also across a rebuild', () => {
  const dir = folder(), path = join(dir, 'pr-o+r+9.json'), fieldsFile = (name, fields) => { writeFileSync(join(dir, name), JSON.stringify(fields)); return join(dir, name); };
  const run = (head) => ({ startedAt: '2026-11-20T12:00:00Z', head, role: 'reviewer', resultFile: `/r/${head}.md`, result: null });
  rebuild(dir, 'o/r#9', { repo: 'o/r', pr: 9, runs: [] }, NOW);
  const read = main(['read', path], NOW).out;
  assert.equal(read.version, 1795176000001);
  assert.deepEqual(main(['write', path, fieldsFile('a.json', { version: read.version, runs: [...read.runs, run('a')] })], NOW), { out: { written: true, version: 1795176000002 }, code: 0 });
  assert.deepEqual(main(['write', path, fieldsFile('b.json', { version: read.version, runs: [...read.runs, run('b')] })], NOW), { out: { written: false, version: 1795176000002 }, code: 1 });
  const again = main(['read', path], NOW).out;
  assert.deepEqual(main(['write', path, fieldsFile('b.json', { version: again.version, runs: [...again.runs, run('b')] })], NOW), { out: { written: true, version: 1795176000003 }, code: 0 });
  assert.deepEqual(readState(path).runs.map((r) => r.head), ['a', 'b']);
  assert.throws(() => main(['write', path, fieldsFile('c.json', { held: 'x' })], NOW), /c\.json names no version/);
  // A read from before the file became unreadable and was rebuilt names a version the rebuilt file never has.
  writeFileSync(path, '{');
  rebuild(dir, 'o/r#9', { repo: 'o/r', pr: 9, runs: [] }, minutesAfter(NOW, 1));
  assert.equal(main(['write', path, fieldsFile('d.json', { version: read.version, runs: [run('d')] })], NOW).code, 1);
  assert.deepEqual(readState(path).runs, []);
});

test('state: a write or rebuild waits while a live writer holds the state file, and takes the lock once its holder is gone', () => {
  const dir = folder(), path = join(dir, 'pr-o+r+9.json');
  const hold = (file, pid, start) => { mkdirSync(`${file}.lock`, { recursive: true }); writeFileSync(join(`${file}.lock`, 'token'), JSON.stringify({ pid, start })); };
  writeState(path, { pr: 9, version: 3 });
  hold(path, process.pid, processStart(process.pid) ?? null);
  assert.throws(() => update(path, { held: 'x' }, { sleep: () => {} }), /pr-o\+r\+9\.json is locked by another write/);
  assert.deepEqual(readState(path), { pr: 9, version: 3 });
  hold(join(dir, 'pr-o+r+8.json'), process.pid, processStart(process.pid) ?? null);
  assert.throws(() => rebuild(dir, 'o/r#8', { repo: 'o/r', pr: 8 }, NOW, { sleep: () => {} }), /pr-o\+r\+8\.json is locked by another write/);
  assert.equal(readState(join(dir, 'pr-o+r+8.json')), null);
  hold(path, spawnSync(process.execPath, ['-e', '']).pid, null);
  assert.deepEqual(update(path, { held: 'x' }), { written: true, version: 4 });
  assert.deepEqual(readdirSync(dir).sort(), ['pr-o+r+8.json.lock', 'pr-o+r+9.json']);
});

test('state: a write removes the folder a writer left that died before its rename, also one without a holder once it is 15 minutes old, and keeps the folder of a live one', () => {
  const dir = folder(), path = join(dir, 'pr-o+r+9.json');
  const own = (token, pid, start) => { mkdirSync(join(dir, `pr-o+r+9.json.lock-new-${token}`)); writeFileSync(join(dir, `pr-o+r+9.json.lock-new-${token}`, token), JSON.stringify({ pid, start })); };
  own('dead', spawnSync(process.execPath, ['-e', '']).pid, null);
  own('live', process.pid, processStart(process.pid) ?? null);
  mkdirSync(join(dir, 'pr-o+r+9.json.lock-new-fresh'));
  mkdirSync(join(dir, 'pr-o+r+9.json.lock-new-old'));
  const old = new Date(Date.now() - 16 * 60_000);
  utimesSync(join(dir, 'pr-o+r+9.json.lock-new-old'), old, old);
  assert.deepEqual(update(path, { pr: 9 }), { written: true, version: 1 });
  assert.deepEqual(readdirSync(dir).sort(), ['pr-o+r+9.json', 'pr-o+r+9.json.lock-new-fresh', 'pr-o+r+9.json.lock-new-live']);
});

test('state: a rebuild holds merges for an unreadable file or a merge without a log line, else writes the fields, and never replaces a readable file', () => {
  const dir = folder(), path = join(dir, 'pr-o+r+9.json');
  const fields = { repo: 'o/r', pr: 9, branch: 'fix/1-a' };
  assert.deepEqual(rebuild(dir, 'o/r#9', fields, NOW), { held: false });
  assert.deepEqual(readState(path), { ...fields, version: 1795176000001 });
  assert.throws(() => rebuild(dir, 'o/r#9', fields, NOW), /pr-o\+r\+9\.json is readable: nothing to rebuild/);
  const other = folder();
  // Fields of another repository's pull request 9 are no rebuild of o/r#9.
  for (const named of [{ ...fields, pr: 8 }, { ...fields, repo: 'o' }, { ...fields, repo: 'o/other' }, { pr: 9 }]) assert.throws(() => rebuild(other, 'o/r#9', named, NOW), /rebuild: the fields name no repo and pr of o\/r#9/, JSON.stringify(named));
  assert.deepEqual(readdirSync(other), []);
  writeFileSync(path, 'null');
  assert.deepEqual(rebuild(dir, 'o/r#9', fields, NOW), { held: true });
  assert.deepEqual(readState(path), { ...fields, version: 1795176000001, mergeCommandAt: '2026-11-20T12:00:00.000Z', held: 'state rebuilt' });
  writeFileSync(path, '[]');
  assert.deepEqual(main(['read', path], NOW), { out: { rebuild: 'unreadable' }, code: 1 });
  assert.deepEqual(rebuild(dir, 'o/r#9', fields, NOW), { held: true });
  const merged = folder();
  assert.deepEqual(rebuild(merged, 'o/r#9', { ...fields, mergedAt: '2026-11-20T10:00:00Z' }, NOW), { held: true });
  const logged = folder();
  writeFileSync(join(logged, 'merge-log.md'), '2026-11-20T10:00:00Z o/r #9 merged abc\n');
  assert.deepEqual(rebuild(logged, 'o/r#9', { ...fields, mergedAt: '2026-11-20T10:00:00Z' }, NOW), { held: false });
});

test('state: unlock removes a stale lock only, naming its holder', () => {
  const dir = folder(), holder = { pid: process.pid, start: processStart(process.pid) ?? null, pr: 9, head: 'abc', takenAt: NOW.toISOString() };
  holderAt(dir, holder);
  assert.deepEqual(unlock(dir, minutesAfter(NOW, 1)), { removed: false, holder });
  assert.deepEqual(unlock(dir, minutesAfter(NOW, 16)), { removed: true, holder });
  assert.equal(inspectLock(dir), null);
});

test('state: an added <ref> key is stored in lower case, so the key in the repository\'s own case is found once', () => {
  const dir = folder(), answered = join(dir, 'answered.json'), pending = join(dir, 'pending.json');
  assert.deepEqual(main(['write', answered, '--add', 'Acme/App#3 2026-11-20T11:55:00.000Z'], NOW), { out: { added: true }, code: 0 });
  assert.deepEqual(main(['write', answered, '--add', 'acme/app#3 2026-11-20T11:55:00.000Z'], NOW), { out: { added: false }, code: 0 });
  assert.deepEqual(main(['write', answered, '--add', 'Q-Local.md 2026-11-20T11:55:00.000Z'], NOW), { out: { added: true }, code: 0 });
  assert.deepEqual(readState(answered), ['acme/app#3 2026-11-20T11:55:00.000Z', 'Q-Local.md 2026-11-20T11:55:00.000Z']);
  assert.deepEqual(main(['write', pending, '--add', 'Acme/App#3'], NOW), { out: { added: true }, code: 0 });
  assert.deepEqual(readState(pending), ['acme/app#3']);
});

test('state: an added security alert key is stored with its <owner/repo> in lower case, and the same alert number of another repository is a new key', () => {
  const dir = folder(), security = join(dir, 'security.json');
  assert.deepEqual(main(['write', security, '--add', 'Acme/App dependabot-5-fix'], NOW), { out: { added: true }, code: 0 });
  assert.deepEqual(main(['write', security, '--add', 'acme/app dependabot-5-fix'], NOW), { out: { added: false }, code: 0 });
  assert.deepEqual(main(['write', security, '--add', 'acme/site dependabot-5-fix'], NOW), { out: { added: true }, code: 0 });
  assert.deepEqual(readState(security), ['acme/app dependabot-5-fix', 'acme/site dependabot-5-fix']);
});

test('state: the command line answers a missing state file with exit 1, adds an answered key once, and refuses a decide that names an id it does not decide', () => {
  const dir = folder(), answered = join(dir, 'answered.json');
  assert.deepEqual(main(['read', join(dir, 'pr-o+r+9.json')], NOW), { out: { rebuild: 'missing' }, code: 1 });
  // A new pull request's first write: version 0 creates the file, no version writes nothing.
  writeFileSync(join(dir, 'new.json'), JSON.stringify({ repo: 'o/r', pr: 9, round: 1 }));
  assert.throws(() => main(['write', join(dir, 'pr-o+r+9.json'), join(dir, 'new.json')], NOW), /new\.json names no version/);
  assert.equal(readState(join(dir, 'pr-o+r+9.json')), null);
  writeFileSync(join(dir, 'new.json'), JSON.stringify({ repo: 'o/r', pr: 9, round: 1, version: 0 }));
  assert.deepEqual(main(['write', join(dir, 'pr-o+r+9.json'), join(dir, 'new.json')], NOW), { out: { written: true, version: 1 }, code: 0 });
  assert.deepEqual(readState(join(dir, 'pr-o+r+9.json')), { repo: 'o/r', pr: 9, round: 1, version: 1 });
  assert.deepEqual(main(['write', answered, '--add', '#4 2026-11-20T10:00:00Z'], NOW), { out: { added: true }, code: 0 });
  assert.deepEqual(main(['write', answered, '--add', '#4 2026-11-20T10:00:00Z'], NOW), { out: { added: false }, code: 0 });
  assert.deepEqual(readState(answered), ['#4 2026-11-20T10:00:00Z']);
  for (const entry of ['#5 2026-11-20T10:00:00Z\n#6 2026-11-20T10:00:00Z', '#5\r', ' ']) assert.throws(() => main(['write', answered, '--add', entry], NOW), /append: the entry is no single line/, JSON.stringify(entry));
  assert.deepEqual(readState(answered), ['#4 2026-11-20T10:00:00Z']);
  for (const ids of ['M1,../M2', 'M1,M 2']) assert.throws(() => main(['decide', dir, 'o/r', '--ids', ids, '--hold'], NOW), /usage/, ids);
  assert.throws(() => main(['decide', dir, 'o/r', '--ids', 'M1', '--approved', 'M2'], NOW), /usage/);
  assert.throws(() => main(['decide', dir, 'o/r', '--ids', 'M1', '--approved', 'M1', '--hold'], NOW), /usage/);
  assert.throws(() => main(['decide', dir, 'o/r', '--ids', 'M1'], NOW), /usage/);
  for (const ids of ['__proto__', 'M1,version']) assert.throws(() => main(['decide', dir, 'o/r', '--ids', ids, '--hold'], NOW), /usage/, ids);
  assert.deepEqual(main(['decide', dir, 'o/r', '--ids', 'M1,M2', '--approved', 'M2'], NOW), { out: { decided: ['M1', 'M2'] }, code: 0 });
  // pr-<key>.json holds an object: a list there would make the next read ask for a rebuild, which holds merges.
  assert.throws(() => main(['write', join(dir, 'pr-o+r+8.json'), '--add', '#4 2026-11-20T10:00:00Z'], NOW), /pr-o\+r\+8\.json holds an object: --add writes a list/);
  assert.deepEqual(main(['read', join(dir, 'pr-o+r+8.json')], NOW), { out: { rebuild: 'missing' }, code: 1 });
  for (const ref of ['9', 'o/r#1e1', 'o/r#0x9', 'o/r#09', 'o/r#9.0', ' o/r#9', 'o/..#9', 'o/r/x#9']) {
    assert.throws(() => main(['count', dir, '--pr', ref], NOW), /is no <owner>\/<repo>#<n>/, ref);
    assert.throws(() => main(['rebuild', dir, ref, join(dir, 'new.json')], NOW), /is no <owner>\/<repo>#<n>/, ref);
  }
  assert.deepEqual(readState(join(dir, 'counts-2026-11-20.json')), null);
  assert.deepEqual(main(['count', dir, '--pr', 'O/R#9'], NOW), { out: { go: true }, code: 0 });
  assert.deepEqual(readState(join(dir, 'counts-2026-11-20.json')).prs, { 'o/r#9': 1 });
});
