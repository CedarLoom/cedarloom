// Ends every process a macOS sandbox still holds. Seatbelt has no process namespace, so a process that detached (setsid, a double fork)
// outlives its worker. The kernel still knows its sandbox, which a process inherits and can never leave or replace: libSystem's
// sandbox_check asks it whether the sandbox of a process may write a path. A process that may write the job's temp folder but not the
// job folder around it is in that job's sandbox and no other; an unsandboxed one may write both.
// shortcut: sandbox_check is no documented API, as sandbox-exec under srt is none any more; the sentinel below makes a macOS that
// changes it fail the sweep, and so every sandboxed start, instead of finding nothing.
import { spawn, spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';

// The sweep's own limit, and that of osascript with its start on a loaded machine.
const SWEEP_MS = 8_000;
const RUN_MS = 15_000;

// JavaScript for Automation, which macOS runs without a compiler or a package and which calls C functions. sandbox_check is variadic:
// Apple silicon reads its path from the stack, where a ninth argument goes, and Intel from the fourth.
// First it waits until the kernel tells the sentinel's sandbox apart. Then it lists this user's processes and kills each in the sandbox,
// by its pid right after its check, until a listing holds none. A process gone before its check may have forked: list again (unsure).
const SWEEP = `function run([tmp, dir, home, sentinel]) {
  ObjC.import('Foundation');
  ObjC.bindFunction('sandbox_check', ['int', ['int', 'char *', 'int', 'char *', 'long', 'long', 'long', 'long', 'char *']]);
  ObjC.bindFunction('proc_listpids', ['int', ['unsigned int', 'unsigned int', 'void *', 'int']]);
  ObjC.bindFunction('getuid', ['unsigned int', []]);
  ObjC.bindFunction('kill', ['int', ['int', 'int']]);
  const PATH_NO_REPORT = 0x40000001, UID_ONLY = 4, SIZE = 4 * 65536, LATIN1 = 5;
  const denied = (pid, path) => $.sandbox_check(pid, 'file-write-data', PATH_NO_REPORT, path, 0, 0, 0, 0, path);
  const holds = (pid, open, shut) => denied(pid, open) === 0 && denied(pid, shut) === 1;
  const until = Date.now() + ${SWEEP_MS};
  while (!holds(Number(sentinel), home, tmp)) if (Date.now() > until) throw new Error('macOS does not tell the sandbox of a process');
  const data = $.NSMutableData.dataWithLength(SIZE);
  const list = () => {
    const n = $.proc_listpids(UID_ONLY, $.getuid(), data.mutableBytes, SIZE);
    if (n <= 0) throw new Error('macOS lists no processes');
    const bytes = $.NSString.alloc.initWithDataEncoding(data.subdataWithRange($.NSMakeRange(0, n)), LATIN1).js, pids = new Set();
    for (let i = 0; i < n; i += 4) pids.add([0, 1, 2, 3].reduce((pid, k) => pid | bytes.charCodeAt(i + k) << 8 * k, 0));
    return pids;
  };
  let others = new Set(), unsure = [];
  for (;;) {
    if (Date.now() > until) throw new Error('its processes still run');
    const pids = list();
    let clean = unsure.every((pid) => pids.has(pid));
    unsure = [];
    for (const pid of pids) {
      if (others.has(pid)) continue;
      if (holds(pid, tmp, dir)) { $.kill(pid, 9); clean = false; continue; }
      others.add(pid);
      if (denied(pid, tmp) !== 0) { unsure.push(pid); clean = false; }
    }
    if (clean) return '';
    others = new Set([...others].filter((pid) => pids.has(pid)));
  }
}`;

// Kills each process in the sandbox of the job in folder dir (srt.mts srtSettings: its home and tmp folders are open to it, the folder
// itself is not), and returns once none is left. Throws where one may still run. The sentinel is a process in a sandbox open to home
// alone, which no sweep takes for the job's.
export function endSandboxed(dir: string) {
  let at: string;
  try { at = realpathSync(dir); realpathSync(join(at, 'tmp')); } catch (e) {
    // No sandbox ran in a folder it was not prepared in.
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw e;
  }
  const home = join(at, 'home');
  const sentinel = spawn('/usr/bin/sandbox-exec', ['-D', `HOME=${home}`, '-p', '(version 1)(allow default)(deny file-write*)(allow file-write* (subpath (param "HOME")))', '/bin/sleep', '60'], { env: {}, stdio: 'ignore' });
  // A sentinel that did not start fails the sweep.
  sentinel.on('error', () => {});
  sentinel.unref();
  try {
    const ran = spawnSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SWEEP, join(at, 'tmp'), at, home, String(sentinel.pid)], { env: {}, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: RUN_MS, killSignal: 'SIGKILL' });
    if (ran.status !== 0) throw new Error(`srt: the processes the worker left were not all ended: ${ran.error?.message ?? (ran.stderr.trim().slice(-500) || `osascript ended with ${ran.signal ?? `exit code ${ran.status}`}`)}`);
  } finally { sentinel.kill('SIGKILL'); }
}
