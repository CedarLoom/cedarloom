// The process groups of the processes the plugin starts: a worker, a check or an extension runs in a group of its own (detached, so the
// group id is its pid), which these signal, test and end as one; runGroup runs one program to its end in such a group, runGroupLine a
// command line for /bin/sh.
import { type ChildProcess, spawn, type SpawnOptions, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { requireProgram } from './lock.mts';

const psBin = () => { try { return requireProgram('ps'); } catch (e) { if (existsSync('/bin/ps')) return '/bin/ps'; throw e; } };
// False when the group is gone: macOS answers EPERM for a group whose processes are all zombies or exiting.
export const signalGroup = (pid: number, signal: NodeJS.Signals | 0) => {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ESRCH' || (code === 'EPERM' && !othersInGroup(pid))) return false;
    throw e;
  }
};
export const groupAlive = (pid: number) => signalGroup(pid, 0);
// The state of each live process other than this one in process group pgid, as ps prints it; a zombie and an exiting process count as
// gone. Linux: /proc, which a container image without ps has. Elsewhere: ps.
export const groupStates = (pgid: number): string[] => {
  if (process.platform === 'linux') {
    return readdirSync('/proc').flatMap((pid) => {
      if (!/^\d+$/.test(pid) || Number(pid) === process.pid) return [];
      let fields: string[] | undefined;
      try { fields = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1)?.split(' '); } catch { return []; /* ended since the listing */ }
      const state = fields?.[0];
      return state && fields?.[2] === String(pgid) && state !== 'Z' && state !== 'X' ? [state] : [];
    });
  }
  // ps runs in this group too: its own line is left out.
  const ps = spawnSync(psBin(), ['-A', '-o', 'pid=', '-o', 'pgid=', '-o', 'state='], { env: { LC_ALL: 'C' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true });
  if (ps.error) throw ps.error;
  if (ps.status !== 0) throw new Error(`ps exited with ${ps.signal ?? ps.status}`);
  return ps.stdout.split('\n').flatMap((line) => {
    const [pid, group, state = ''] = line.trim().split(/\s+/);
    // E: macOS's exiting, which a process shows before it is a zombie; kill already answers EPERM for it.
    return Number(pid) !== process.pid && Number(pid) !== ps.pid && group === String(pgid) && !/^(?:Z|.*E)/.test(state) ? [state] : [];
  });
};
export const othersInGroup = (pgid: number) => groupStates(pgid).length > 0;

const STOP_TRIES = 10;
// Freezes every process of the group pid leads; false when the group is gone. On macOS a program that a process of the group is just
// starting can miss a signal to the group, so SIGSTOP goes out again, 50 ms apart, until each process reads as stopped (T). One in
// Linux's uninterruptible wait (D) stops as it wakes, so the last try takes it; macOS's (U) has missed the signal. Throws when one still
// runs then, or the group cannot be read: the whole group goes on. read: reads the states.
export const stopGroup = (pid: number, read = groupStates) => {
  const wait = new Int32Array(new SharedArrayBuffer(4));
  try {
    for (let i = 1; i <= STOP_TRIES; i++) {
      if (i > 1) Atomics.wait(wait, 0, 0, 50);
      if (!signalGroup(pid, 'SIGSTOP')) return false;
      const stopped = i < STOP_TRIES ? /^t/i : /^[td]/i;
      if (read(pid).every((state) => stopped.test(state))) return true;
    }
    throw new Error(`process group ${pid}: a process still runs after ${STOP_TRIES} SIGSTOP signals, so the group goes on`);
  } catch (e) {
    try { signalGroup(pid, 'SIGCONT'); } catch { /* the first error says why */ }
    throw e;
  }
};

// Ends the group pid leads at once. Nothing when pid is unset (a child that never started: the group 0 would be this process's own) or
// the group has ended.
export const killGroup = (pid: number | undefined) => {
  if (pid) try { process.kill(-pid, 'SIGKILL'); } catch { /* the group has ended */ }
};

type GroupEnd = { code: number | null; signal: NodeJS.Signals | null; timedOut: boolean; error: Error | null };
type GroupOptions = SpawnOptions & { timeoutMs: number };
// The child is in a process group of its own, which kill() ends at once and which ends on its own once the program does or after
// timeoutMs, so none of its processes outlives the call. ended settles when the program has closed its output (error: it did not start).
const grouped = (child: ChildProcess, timeoutMs: number) => {
  // Once the program has closed its output its group id may belong to another group, so a later kill() does nothing.
  let exited = false, timedOut = false;
  const kill = () => { if (!exited) killGroup(child.pid); };
  const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
  const ended = new Promise<GroupEnd>((done) => {
    const end = (code: number | null, signal: NodeJS.Signals | null, error: Error | null) => { clearTimeout(timer); kill(); exited = true; done({ code, signal, timedOut, error }); };
    child.once('close', (code, signal) => end(code, signal, null));
    child.once('error', (error) => end(null, null, error));
  });
  return { child, kill, ended };
};

// A program run without a shell, so an argument, such as a local path, is never read as a command line: a command line runs through
// runGroupLine alone.
export const runGroup = (file: string, args: string[], { timeoutMs, ...options }: GroupOptions) =>
  grouped(spawn(file, args, { ...options, detached: true, windowsHide: true, shell: false }), timeoutMs);

// A command line, such as a task's check, run by /bin/sh.
export const runGroupLine = (line: string, { timeoutMs, ...options }: GroupOptions) =>
  grouped(spawn('/bin/sh', ['-c', line], { ...options, detached: true, windowsHide: true }), timeoutMs);
