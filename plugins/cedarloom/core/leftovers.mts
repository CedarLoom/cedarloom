// Processes that outlive a sandbox folder: the watcher's supervisor and the session runner detach into a group of their own, so killing a
// test's or a bench trial's child group does not reach them. Found by the folder in their environment or command line, which every
// process started from that sandbox carries (HOME, XDG_*, TMPDIR). Used by the plugin and CLI tests (test/leftovers.mjs, the test env)
// and by the bench harness; Windows has no such listing and reports none.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';

type Left = { pid: number; pgid: number; text: string };

function listed(): Left[] {
  if (process.platform === 'linux') {
    return readdirSync('/proc').filter((p) => /^\d+$/.test(p)).flatMap((p): Left[] => {
      try {
        const stat = readFileSync(`/proc/${p}/stat`, 'latin1').split(') ').at(-1)!.split(' ');
        if (stat[0] === 'Z' || stat[0] === 'X') return [];
        return [{ pid: Number(p), pgid: Number(stat[2]), text: readFileSync(`/proc/${p}/environ`, 'latin1') + readFileSync(`/proc/${p}/cmdline`, 'latin1') }];
      } catch { return []; }
    });
  }
  if (process.platform === 'win32') return [];
  // macOS: -E appends each process's environment to its command.
  const out = execFileSync('/bin/ps', ['-axEww', '-o', 'pid=,pgid=,stat=,command='], { env: {}, encoding: 'latin1', maxBuffer: 2 ** 28, timeout: 30_000, killSignal: 'SIGKILL' });
  return out.split('\n').flatMap((line): Left[] => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s(.*)$/.exec(line);
    return m && !m[3]!.startsWith('Z') ? [{ pid: Number(m[1]), pgid: Number(m[2]), text: m[4]! }] : [];
  });
}

// The processes other than this one whose environment or command line names folder.
export function leftovers(folder: string): { pid: number; pgid: number }[] {
  const names = new Set([folder]);
  try { names.add(realpathSync(folder)); } catch { /* gone */ }
  return listed().filter((p) => p.pid !== process.pid && [...names].some((n) => p.text.includes(n))).map(({ pid, pgid }) => ({ pid, pgid }));
}

const pause = new Int32Array(new SharedArrayBuffer(4));

// Kills every process leftovers(folder) lists, a group leader with its group, and returns their ids; one that ends within settleMs
// (a SIGTERM still taking effect) is no leftover. The listing runs with an empty environment, so it never names folder itself.
export function reap(folder: string, settleMs = 0): number[] {
  const alive = () => leftovers(folder);
  let found = alive();
  for (const end = Date.now() + settleMs; found.length && Date.now() < end;) { Atomics.wait(pause, 0, 0, 100); found = alive(); }
  for (const { pid, pgid } of found) {
    try { process.kill(pgid === pid ? -pid : pid, 'SIGKILL'); } catch { /* it ended */ }
  }
  return found.map((p) => p.pid);
}
