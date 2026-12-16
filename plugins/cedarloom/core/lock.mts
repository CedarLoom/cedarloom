// One holder at a time across processes: the scoring run's lock (monitor/score.mts) and the watcher's state files that the cedarloom
// command edits too (queue.json, caps.json).
import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, linkSync, openSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { startTime } from '../providers/session/plain.mts';

const pause = new Int32Array(new SharedArrayBuffer(4));
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;

const readLock = (lock: string): string | null => {
  let fd: number;
  try {
    fd = openSync(lock, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${lock}: not a regular file`);
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
};

// Runs fn holding lock, a file that names its holder's process id, start time and a token of its own, published in one exclusive link,
// so a holder killed while it takes the lock leaves no half record. A lock whose holder no longer runs is removed and taken anew. One a
// running process holds is waited for, every 25 ms, up to wait ms, then refused. The lock goes in finally, also on an error.
export function withLock<T>(lock: string, fn: () => T, wait = 0): T {
  const started = startTime(process.pid);
  if (!started) throw new Error(`${lock}: cannot read this process's start time`);
  // shortcut: a kill while it waits for the lock can leave one small staging file; clean these up if they accumulate.
  const staged = `${lock}.${randomUUID()}.tmp`;
  writeFileSync(staged, `${process.pid}\n${started}\n${randomUUID()}\n`, { flag: 'wx', mode: 0o600 });
  try {
    // The staging file goes once the lock holds its record, so a holder killed in fn leaves only the lock, which the next one reaps.
    return held(lock, staged, Date.now() + wait, () => { rmSync(staged, { force: true }); return fn(); });
  } finally {
    rmSync(staged, { force: true });
  }
}

function held<T>(lock: string, staged: string, until: number, fn: () => T): T {
  for (;;) {
    try { linkSync(staged, lock); } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const owner = readLock(lock);
      if (owner === null) {
        if (Date.now() >= until) throw new Error(`${lock}: could not acquire lock before timeout`);
        Atomics.wait(pause, 0, 0, 5);
        continue;
      }
      const [pidText, started] = owner.split('\n');
      const pid = Number(pidText);
      if (!Number.isSafeInteger(pid) || pid <= 0 || !started) throw new Error(`${lock}: invalid lock holder record`);
      if (startTime(pid, { excludeExited: true }) === started) {
        if (Date.now() >= until) throw new Error(`${lock}: held by PID ${pid}`);
        Atomics.wait(pause, 0, 0, 25);
        continue;
      }
      // Reapers serialize and recheck the record so a delayed reaper cannot unlink its replacement.
      held(`${lock}.reap`, staged, until, () => {
        if (readLock(lock) === owner) unlinkSync(lock);
      });
      continue;
    }
    try { return fn(); } finally { unlinkSync(lock); }
  }
}
