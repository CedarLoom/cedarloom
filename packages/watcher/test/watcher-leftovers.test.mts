// The unused folders of the state folder that cedarloom clean moves to the salvage, and the record of what CedarLoom leaves on disk.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startTime } from '@cedarloom/shared/lock';
import { clonedRepo, gitAt, initRepo, plainJob } from '../../shared/test/git-repo.mts';

const DAY = 86_400_000;
const base = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-leftovers-')));
// The watcher reads these on import. PATH finds du and an lsof that names no open file, but no container engine.
const bin = join(base, 'bin');
mkdirSync(bin);
for (const name of ['du', 'git', 'ps']) symlinkSync(execFileSync('/usr/bin/which', [name]).toString().trim(), join(bin, name));
writeFileSync(join(bin, 'lsof'), '#!/bin/sh\necho p1\n', { mode: 0o755 });
Object.assign(process.env, { XDG_STATE_HOME: join(base, 'state'), XDG_CONFIG_HOME: join(base, 'config'), HOME: base, CLAUDE_CODE_TMPDIR: join(base, 'scratch'), PATH: bin });
const { retain } = await import('../src/cleanup.mts');
const { DIR, DISK } = await import('../src/common.mts');
const { engineBytes } = await import('../src/disk-use.mts');
const { retireUnused, unusedFolders, unusedHeld } = await import('../src/unused-folders.mts');
const { cleanup } = await import('../src/poll/daily-cleanup.mts');
mkdirSync(DIR, { recursive: true });
// What a check reads, days from now, with the paths processes hold.
const reads = (days: number, held: string[] = [], taken = (_worktree: string) => false) => ({ now: Date.now() + days * DAY, daysKept: 7, held, taken });
const fill = (dir: string, name = 'f') => { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, name), 'only here\n'); };

test('watcher leftovers: only a folder of the state folder that no part of CedarLoom uses is unused, and one in use or changed of late stays', () => {
  const state = join(base, 'unused'), outside = join(base, 'outside');
  fill(outside);
  for (const name of ['away', 'extensions', 'inventories', 'mishaps', 'model', 'salvage', 'session', 'watcher', 'open-aB3dE6', 'old', 'open-files']) fill(join(state, name));
  writeFileSync(join(state, 'sessions.jsonl'), '');
  symlinkSync(outside, join(state, 'linked'));
  assert.deepEqual(unusedFolders(state).sort(), [join(state, 'old'), join(state, 'open-files')]);
  const old = join(state, 'old');
  // The user config's mishap log can lie there under any name.
  fill(join(base, 'config', 'cedarloom'));
  const config = join(base, 'config', 'cedarloom', 'cedarloom.json');
  writeFileSync(config, JSON.stringify({ monitor: { folder: join(old, 'log') } }));
  assert.deepEqual(unusedFolders(state), [join(state, 'open-files')]);
  writeFileSync(config, '{');
  assert.throws(() => unusedFolders(state));
  rmSync(config);
  assert.equal(unusedHeld(old, reads(8, [join(state, 'older', 'f')])), null);
  assert.equal(unusedHeld(old, reads(8, [join(old, 'f')]))?.person, false);
  assert.equal(unusedHeld(old, reads(6))?.person, false);
  // daysKept 0 still waits an hour.
  assert.equal(unusedHeld(old, { ...reads(0), daysKept: 0 })?.person, false);
});

test('watcher leftovers: an unused folder moves whole to the salvage, never over another one, and its days there count from the move', () => {
  const state = join(base, 'moved'), salvage = join(state, 'salvage'), old = join(state, 'old');
  const go = () => retireUnused(old, salvage, reads(8));
  fill(join(old, 'deep'));
  symlinkSync(join(base, 'outside'), join(old, 'link'));
  utimesSync(old, new Date('2026-01-01'), new Date('2026-01-01'));
  assert.deepEqual(go(), { jobs: [], moved: join(salvage, 'unused-old') });
  fill(old);
  assert.deepEqual(go(), { jobs: [], moved: join(salvage, 'unused-old-2') });
  assert.equal(existsSync(old), false);
  retain(join(state, 'watcher'), state, new Date(Date.now() - 7 * DAY).toISOString());
  assert.deepEqual(readdirSync(salvage).sort(), ['unused-old', 'unused-old-2']);
  assert.equal(readFileSync(join(salvage, 'unused-old', 'deep', 'f'), 'utf8'), 'only here\n');
  assert.equal(readFileSync(join(base, 'outside', 'f'), 'utf8'), 'only here\n');
});

test('watcher leftovers: a job folder in an unused folder loses its worktree with its work salvaged, and a worktree in use, changed, of another job, given by its caller or refused stays, as a repository in the folder does', () => {
  let count = 0;
  // An old session provider's folder with one job, whose worktree holds an untracked file.
  const old = (change = (_dir: string, _worktree: string) => {}) => {
    const state = join(base, `jobs-${count++}`), clone = clonedRepo(join(state, 'code')), folder = join(state, 'cedarloom', 'old-provider');
    const { id, worktree } = plainJob(state, clone);
    mkdirSync(folder);
    renameSync(join(state, 'cedarloom', 'session', 'plain', id), join(folder, id));
    fill(worktree, 'notes.txt');
    change(join(folder, id), worktree);
    return { folder, id, worktree, salvage: join(state, 'cedarloom', 'salvage') };
  };
  const goes = old();
  const went = retireUnused(goes.folder, goes.salvage, reads(8));
  assert.equal('moved' in went && went.moved, join(goes.salvage, 'unused-old-provider'));
  assert.deepEqual(went.jobs.map(({ id, out }) => [id, out.removed, out.salvaged]), [[goes.id, true, join(goes.salvage, goes.id)]]);
  assert.equal(existsSync(goes.worktree), false);
  assert.match(readFileSync(join(goes.salvage, goes.id, 'changes.diff'), 'utf8'), /^\+only here$/m);

  // The check of a dry run gives the same answer, before anything goes.
  const stays = (at: ReturnType<typeof old>, person: boolean, read = reads(8)) => {
    assert.equal(unusedHeld(at.folder, read)?.person, person);
    const out = retireUnused(at.folder, at.salvage, read);
    assert.ok('why' in out && !out.jobs.length);
    assert.equal(readFileSync(join(at.worktree, 'notes.txt'), 'utf8'), 'only here\n');
    assert.ok(existsSync(join(at.folder, at.id, 'job.json')));
    assert.equal(existsSync(at.salvage), false);
  };
  const rewrite = (dir: string, fields: object) => { const file = join(dir, 'job.json'); writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ...fields })); };
  stays(old(), false, reads(6));
  const used = old();
  stays(used, false, reads(8, [join(used.worktree, 'notes.txt')]));
  const reused = old();
  stays(reused, false, reads(8, [], (worktree) => worktree === reused.worktree));
  stays(old((dir) => rewrite(dir, { pid: process.pid, started: startTime(process.pid) })), false);
  // A salvage saves no nested repository.
  stays(old((_dir, worktree) => { mkdirSync(join(worktree, 'inner')); initRepo(join(worktree, 'inner')); }), true);
  // Two jobs name the worktree, here one that lies in the folder.
  const twice = old((dir) => { fill(join(dir, '..', 'aaaaaaaa-0000-4000-8000-000000000000')); });
  gitAt(join(twice.folder, '..', '..', 'code', 'clone'))('worktree', 'move', twice.worktree, join(twice.folder, twice.id, 'worktree'));
  twice.worktree = join(twice.folder, twice.id, 'worktree');
  rewrite(join(twice.folder, twice.id), { worktree: twice.worktree });
  writeFileSync(join(twice.folder, 'aaaaaaaa-0000-4000-8000-000000000000', 'job.json'), JSON.stringify({ worktree: twice.worktree, given: 'worktree' }));
  stays(twice, true);
  // A repository beside the job folder.
  stays(old((dir) => { mkdirSync(join(dir, '..', 'code')); initRepo(join(dir, '..', 'code')); }), true);

  const given = old((dir) => rewrite(dir, { given: 'worktree' }));
  assert.ok('moved' in retireUnused(given.folder, given.salvage, reads(8)));
  assert.equal(readFileSync(join(given.worktree, 'notes.txt'), 'utf8'), 'only here\n');
});

test('watcher leftovers: a cleanup records what it kept and its size, a run that keeps it for the same reason logs no line of it, and one for low disk measures nothing', async (t) => {
  assert.equal(homedir(), base);
  const old = join(DIR, '..', 'old');
  fill(old);
  const run = async (due: 'daily' | 'low disk' | 'asked', days = 0) => {
    const lines: string[] = [], now = Date.now() + days * DAY;
    const printed = t.mock.method(console, 'log', (line: string) => { lines.push(line); }), clock = t.mock.method(Date, 'now', () => now);
    await cleanup([], 7, false, null, due);
    printed.mock.restore();
    clock.mock.restore();
    return { named: lines.filter((line) => line.includes(old)).length, use: JSON.parse(readFileSync(DISK, 'utf8')) };
  };
  const first = await run('daily');
  assert.equal(first.named, 1);
  assert.deepEqual(first.use.kept.map((k: { kind: string; what: string; person: boolean }) => [k.kind, k.what, k.person]), [['unused folders', old, false]]);
  assert.ok(first.use.kept[0].bytes > 0 && first.use.sizes['unused folders'] === first.use.kept[0].bytes);
  assert.equal(first.use.sizes['images and volumes'], 0);
  writeFileSync(join(old, 'more'), 'x'.repeat(100_000));
  const low = await run('low disk');
  assert.deepEqual([low.named, low.use.at, low.use.kept, low.use.sizes], [0, first.use.at, first.use.kept, first.use.sizes]);
  // Changed a moment ago, it stays even when cedarloom clean asks.
  const asked = await run('asked');
  assert.equal(asked.named, 0);
  assert.ok(asked.use.kept[0].bytes > first.use.kept[0].bytes);
  assert.ok(existsSync(join(old, 'more')));
  // Once quiet it waits for cedarloom clean, which a damaged record does not stop.
  writeFileSync(DISK, '{');
  assert.deepEqual((await run('daily', 8)).use.kept.map((k: { person: boolean }) => k.person), [true]);
  assert.ok(existsSync(join(old, 'more')));
  // Nothing tells whether a job that cannot be read uses the worktree of one in the folder.
  const { id, worktree } = plainJob(join(base, 'state'), clonedRepo(join(base, 'code')));
  renameSync(join(DIR, '..', 'session', 'plain', id), join(old, id));
  const unread = join(DIR, '..', 'session', 'terminal', id);
  fill(unread, 'job.json');
  assert.ok((await run('asked', 8)).use.kept.some((k: { what: string; person: boolean }) => k.what === old && !k.person));
  assert.ok(existsSync(worktree));
  rmSync(unread, { recursive: true });
  assert.deepEqual((await run('asked', 8)).use.kept, []);
  assert.equal(existsSync(worktree), false);
  assert.ok(existsSync(join(DIR, '..', 'salvage', 'unused-old', 'more')));
});

test('watcher leftovers: the images and volumes of CedarLoom alone count, a layer that images share once', () => {
  const df = `Images space usage:

REPOSITORY                        TAG         IMAGE ID      CREATED     SIZE        SHARED SIZE  UNIQUE SIZE  CONTAINERS
localhost/cedarloom-app-0123      latest      aaaaaaaaaaaa  2 days ago  1.5GB       1GB          500MB        0
localhost/vsc-app-4567            latest      bbbbbbbbbbbb  3 days ago  1.2GB       1GB          200MB        1
docker.io/library/postgres        17          cccccccccccc  4 weeks ago 9GB         0B           9GB          0

Containers space usage:

CONTAINER ID  IMAGE         COMMAND     LOCAL VOLUMES  SIZE        CREATED     STATUS      NAMES
dddddddddddd  bbbbbbbbbbbb  sleep       0              7GB         2 days ago  running     app

Local Volumes space usage:

VOLUME NAME                   LINKS       SIZE
cedarloom-app-0123-packages   0           300MB
postgres-data                 1           4GB
`;
  assert.equal(engineBytes(df), 2_000_000_000);
});
