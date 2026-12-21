// A session provider's worker processes and job records: the program lookup, whether a worker still runs, its process group, and
// the job.json of each job folder. The plain, terminal and orca providers and the watcher read them.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { executable } from '../../core/git.mts';
import { startTime } from '../../core/lock.mts';

export const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// A program from an absolute folder of PATH, never by its bare name (docs/agents/git-and-processes.md, Program lookup).
export const program = (name: string) => {
  const found = executable(name);
  if (!found) throw new Error(`${name} is in no absolute folder of PATH`);
  return found;
};
const psBin = () => { try { return program('ps'); } catch (e) { if (existsSync('/bin/ps')) return '/bin/ps'; throw e; } };
// A leader that exited is no longer running while it waits to be reaped, which nothing does in a container without an init.
export const running = (job: { pid: number; started: string }) => startTime(job.pid, { excludeExited: true }) === job.started;
// The worker leads its own process group (detached), so the group id is its pid. False when the group is gone: macOS answers EPERM for a
// group of zombies only.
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
// Whether a live process other than this one is in process group pgid; a zombie counts as gone. Linux: /proc, which a container
// image without ps has. Elsewhere: ps.
export const othersInGroup = (pgid: number) => {
  if (process.platform === 'linux') {
    return readdirSync('/proc').some((pid) => {
      if (!/^\d+$/.test(pid) || Number(pid) === process.pid) return false;
      let fields: string[] | undefined;
      try { fields = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1)?.split(' '); } catch { return false; /* ended since the listing */ }
      return fields?.[2] === String(pgid) && fields[0] !== 'Z' && fields[0] !== 'X';
    });
  }
  // ps runs in this group too: its own line is left out.
  const ps = spawnSync(psBin(), ['-A', '-o', 'pid=', '-o', 'pgid=', '-o', 'state='], { env: { LC_ALL: 'C' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true });
  if (ps.error) throw ps.error;
  if (ps.status !== 0) throw new Error(`ps exited with ${ps.signal ?? ps.status}`);
  return ps.stdout.split('\n').some((line) => {
    const [pid, group, state] = line.trim().split(/\s+/);
    return Number(pid) !== process.pid && Number(pid) !== ps.pid && group === String(pgid) && !state?.startsWith('Z');
  });
};

// The job record in root/<job>/job.json.
export const readJob = <T,>(root: string, id: string): T => {
  if (!JOB_ID.test(id)) throw new Error('usage: the job id is no job id start printed');
  return JSON.parse(readFileSync(join(root, id, 'job.json'), 'utf8')) as T;
};
export const writeJob = <T extends { job: string },>(root: string, record: T) => {
  writeFileSync(join(root, record.job, 'job.json.tmp'), `${JSON.stringify(record, null, 2)}\n`);
  renameSync(join(root, record.job, 'job.json.tmp'), join(root, record.job, 'job.json'));
};
