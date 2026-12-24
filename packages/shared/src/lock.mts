// One holder at a time across processes: the scoring run's lock (packages/monitor/src/score.mts) and the watcher's state files that the cedarloom
// command edits too (queue.json, caps.json), and the extension store, which a view's run holds too (packages/extensions/src/views.mts). Also the
// processes behind them: a process's start time, whether a recorded one still runs, and a program lookup that throws when it is missing.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, linkSync, openSync, readFileSync, readSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { executable } from './git.mts';

const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;
const MAX_LOCK_BYTES = 4096;

// A program from an absolute folder of PATH, never by its bare name (docs/agents/git-and-processes.md, Program lookup).
export const requireProgram = (name: string) => {
  const found = executable(name);
  if (!found) throw new Error(`${name} is in no absolute folder of PATH`);
  return found;
};

// The start time of pid, or null when it is absent. excludeExited also treats a zombie as absent, even before its parent reaps it.
// Linux: ticks since boot from /proc, which a clock step does not move. Elsewhere: the time ps reports.
export const startTime = (pid: number, { excludeExited = false } = {}): string | null => {
  if (process.platform === 'linux') {
    try {
      const fields = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1)?.split(' ');
      if (excludeExited && (fields?.[0] === 'Z' || fields?.[0] === 'X')) return null;
      return fields?.[19] ?? null;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ESRCH') return null;
      throw e;
    }
  }
  const ps = executable('ps') ?? (existsSync('/bin/ps') ? '/bin/ps' : null);
  if (!ps) throw new Error('ps is in no absolute folder of PATH');
  try {
    const line = execFileSync(ps, ['-o', 'state=', '-o', 'lstart=', '-p', String(pid)], { env: { TZ: 'UTC', LC_ALL: 'C' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true }).trim();
    const [, state, started] = /^(\S+)\s+(.+)$/.exec(line) ?? [];
    return excludeExited && state?.startsWith('Z') ? null : started ?? null;
  } catch (e) {
    if ((e as { status?: number }).status === 1) return null;
    throw e;
  }
};

// A leader that exited is no longer running while it waits to be reaped, which nothing does in a container without an init.
export const running = (job: { pid: number; started: string }) => startTime(job.pid, { excludeExited: true }) === job.started;

const pause = new Int32Array(new SharedArrayBuffer(4));

const readLock = (lock: string): string | null => {
  let fd: number;
  try {
    fd = openSync(lock, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error(`${lock}: not a regular file`);
    if (st.size > MAX_LOCK_BYTES) throw new Error(`${lock}: invalid lock holder record`);
    const buf = Buffer.allocUnsafe(MAX_LOCK_BYTES + 1);
    let total = 0;
    for (;;) {
      const n = readSync(fd, buf, total, buf.length - total, null);
      if (n === 0) break;
      total += n;
      if (total > MAX_LOCK_BYTES) throw new Error(`${lock}: invalid lock holder record`);
    }
    return buf.subarray(0, total).toString('utf8');
  } finally {
    closeSync(fd);
  }
};

// The process id of the running process that holds lock, null when none does.
export function holder(lock: string): number | null {
  const [pid, started] = readLock(lock)?.split('\n') ?? [];
  return pid && started && running({ pid: Number(pid), started }) ? Number(pid) : null;
}

// Runs fn holding lock, a file that names its holder's process id, start time and a token of its own, published in one exclusive link,
// so a holder killed while it takes the lock leaves no half record. A lock whose holder no longer runs is removed and taken anew. One a
// running process holds is waited for, every 25 ms, up to wait ms, then refused. The lock goes in finally, also on an error.
export function withLock<T>(lock: string, fn: () => T, wait = 0): T {
  take(lock, wait);
  try { return fn(); } finally { unlinkSync(lock); }
}

// withLock for an async fn: the lock is held until the promise fn returns settles.
export async function withLockAsync<T>(lock: string, fn: () => Promise<T>, wait = 0): Promise<T> {
  take(lock, wait);
  try { return await fn(); } finally { unlinkSync(lock); }
}

// Takes lock for this process. The staging file goes once the lock holds its record, so a holder killed while it holds the lock
// leaves only the lock, which the next one reaps.
function take(lock: string, wait: number): void {
  const started = startTime(process.pid);
  if (!started) throw new Error(`${lock}: cannot read this process's start time`);
  // shortcut: a kill while it waits for the lock can leave one small staging file; clean these up if they accumulate.
  const staged = `${lock}.${randomUUID()}.tmp`;
  writeFileSync(staged, `${process.pid}\n${started}\n${randomUUID()}\n`, { flag: 'wx', mode: 0o600 });
  try {
    link(lock, staged, Date.now() + wait);
  } finally {
    rmSync(staged, { force: true });
  }
}

function held<T>(lock: string, staged: string, until: number, fn: () => T): T {
  link(lock, staged, until);
  try { return fn(); } finally { unlinkSync(lock); }
}

// Publishes staged as lock in one exclusive link, waiting for a running holder and reaping one that no longer runs.
function link(lock: string, staged: string, until: number): void {
  for (;;) {
    try { linkSync(staged, lock); return; } catch (e) {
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
    }
  }
}
