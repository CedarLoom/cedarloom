// Node.js processes that outlive a sandbox folder: the watcher's supervisor and the session runner detach into a group of their own, so
// killing a test's or a bench trial's child group does not reach them. Found by the folder in their environment or command line, which
// every process started from that sandbox carries (HOME, XDG_*, TMPDIR). Only node processes count: a program a test or trial starts that
// keeps a daemon (git's fsmonitor, gpg-agent, a container engine's helper) is the user's. Used by the plugin and CLI tests
// (packages/shared/test/leftovers.mts, the test env) and by the bench harness; Windows has no such listing and reports none.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename } from 'node:path';

type Left = { pid: number; pgid: number; node: boolean; text: string };
const isNode = (program: string) => /^node(js)?$/.test(basename(program));

function listed(): Left[] {
  if (process.platform === 'linux') {
    return readdirSync('/proc').filter((p) => /^\d+$/.test(p)).flatMap((p): Left[] => {
      try {
        const stat = readFileSync(`/proc/${p}/stat`, 'latin1').split(') ').at(-1)!.split(' ');
        if (stat[0] === 'Z' || stat[0] === 'X') return [];
        const cmdline = readFileSync(`/proc/${p}/cmdline`, 'latin1');
        return [{ pid: Number(p), pgid: Number(stat[2]), node: isNode(cmdline.split('\0')[0]!), text: readFileSync(`/proc/${p}/environ`, 'latin1') + cmdline }];
      } catch { return []; }
    });
  }
  if (process.platform === 'win32') return [];
  // macOS: -E appends each process's environment to its command.
  const out = execFileSync('/bin/ps', ['-axEww', '-o', 'pid=,pgid=,stat=,command='], { env: {}, encoding: 'latin1', maxBuffer: 2 ** 28, timeout: 30_000, killSignal: 'SIGKILL' });
  return out.split('\n').flatMap((line): Left[] => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    return m && !m[3]!.startsWith('Z') ? [{ pid: Number(m[1]), pgid: Number(m[2]), node: isNode(m[4]!.split(' ')[0]!), text: m[4]! }] : [];
  });
}

// The node processes other than this one whose environment or command line names folder.
function leftovers(folder: string): { pid: number; pgid: number }[] {
  const names = new Set([folder]);
  try { names.add(realpathSync(folder)); } catch { /* gone */ }
  return listed().filter((p) => p.node && p.pid !== process.pid && [...names].some((n) => p.text.includes(n))).map(({ pid, pgid }) => ({ pid, pgid }));
}

const pause = new Int32Array(new SharedArrayBuffer(4));

// Kills every process leftovers(folder) lists, a group leader with its group, and returns their ids; one that ends within settleMs
// (a SIGTERM still taking effect) is no leftover. The listing runs with an empty environment, so it never names folder itself.
export function reap(folder: string, settleMs = 0): number[] {
  // A listing that fails reports and finds none, so the caller still removes its folder.
  const alive = () => { try { return leftovers(folder); } catch (e) { console.error(`no leftover processes listed: ${(e as Error).message}`); return []; } };
  let found = alive();
  for (const end = Date.now() + settleMs; found.length && Date.now() < end;) { Atomics.wait(pause, 0, 0, 100); found = alive(); }
  for (const { pid, pgid } of found) {
    try { process.kill(pgid === pid ? -pid : pid, 'SIGKILL'); } catch { /* it ended */ }
  }
  return found.map((p) => p.pid);
}
