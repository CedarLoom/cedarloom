// Ends every process a macOS sandbox still holds. Seatbelt has no process namespace, so a process that detached (setsid, a double fork)
// outlives its worker. The kernel still knows its sandbox, which a process inherits and can never leave or replace: libSystem's
// sandbox_check asks it whether the sandbox of a process may write a path. A process that may write the job's temp folder but not the
// job folder around it is in that job's sandbox and no other; an unsandboxed one may write both.
// shortcut: sandbox_check is no documented API, as sandbox-exec under srt is none any more; the sentinel below makes a macOS that
// changes it fail the sweep, and so every sandboxed start, instead of finding nothing.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

// The sweep's own limit, and that of osascript with its start on a loaded machine.
const SWEEP_MS = 5_000;
const RUN_MS = 10_000;

// JavaScript for Automation, which macOS runs without a compiler or a package and which calls C functions. sandbox_check is variadic:
// Apple silicon reads its path from the stack, where a ninth argument goes, and Intel from the fourth.
// First it waits until the kernel tells the sentinel's sandbox apart. Then it lists this user's processes and kills each in the sandbox,
// by its pid right after its check, until a listing holds none. sandbox_check denies a process that ended, which proc_pidpath finds no
// path of: it may have been the sandbox's and forked since the listing, so another listing follows.
const SWEEP = `function run([tmp, dir, home, sentinel]) {
  ObjC.import('Foundation');
  ObjC.bindFunction('sandbox_check', ['int', ['int', 'char *', 'int', 'char *', 'long', 'long', 'long', 'long', 'char *']]);
  ObjC.bindFunction('proc_listpids', ['int', ['unsigned int', 'unsigned int', 'void *', 'int']]);
  ObjC.bindFunction('proc_pidpath', ['int', ['int', 'void *', 'unsigned int']]);
  ObjC.bindFunction('getuid', ['unsigned int', []]);
  ObjC.bindFunction('kill', ['int', ['int', 'int']]);
  const PATH_NO_REPORT = 0x40000001, UID_ONLY = 4, SIZE = 4 * 65536, LATIN1 = 5;
  const denied = (pid, path) => $.sandbox_check(pid, 'file-write-data', PATH_NO_REPORT, path, 0, 0, 0, 0, path);
  const until = Date.now() + ${SWEEP_MS};
  while (denied(Number(sentinel), home) !== 0 || denied(Number(sentinel), tmp) !== 1) {
    if (Date.now() > until) throw new Error('macOS does not tell the sandbox of a process');
    delay(0.01);
  }
  const data = $.NSMutableData.dataWithLength(SIZE), path = $.NSMutableData.dataWithLength(4096);
  const list = () => {
    const n = $.proc_listpids(UID_ONLY, $.getuid(), data.mutableBytes, SIZE);
    if (n <= 0) throw new Error('macOS lists no processes');
    const bytes = $.NSString.alloc.initWithDataEncoding(data.subdataWithRange($.NSMakeRange(0, n)), LATIN1).js, pids = new Set();
    for (let i = 0; i < n; i += 4) pids.add([0, 1, 2, 3].reduce((pid, k) => pid | bytes.charCodeAt(i + k) << 8 * k, 0));
    return pids;
  };
  let others = new Set();
  for (;;) {
    if (Date.now() > until) throw new Error('its processes still run');
    const pids = list();
    let clean = true;
    for (const pid of pids) {
      if (others.has(pid)) continue;
      const shut = denied(pid, tmp) !== 0;
      if (!shut && denied(pid, dir) === 1) { $.kill(pid, 9); clean = false; continue; }
      others.add(pid);
      if (shut && $.proc_pidpath(pid, path.mutableBytes, 4096) <= 0) clean = false;
    }
    if (clean) return '';
    others = new Set([...others].filter((pid) => pids.has(pid)));
  }
}`;

// Kills each process in the sandbox of the job in folder dir (srt.mts srtSettings: its home and tmp folders are open to it, the folder
// itself is not), and returns once none is left. Throws an error marked mayRun where one may still run. The sentinel is a process in a
// sandbox open to home alone, which no sweep takes for the job's.
export function endSandboxed(dir: string) {
  // Written before each run, where the worker cannot write: without it no sandbox ran for the folder.
  if (!existsSync(join(dir, 'srt.json'))) return;
  const at = realpathSync(dir), home = join(at, 'home');
  const sentinel = spawn('/usr/bin/sandbox-exec', ['-D', `HOME=${home}`, '-p', '(version 1)(allow default)(deny file-write*)(allow file-write* (subpath (param "HOME")))', '/bin/sleep', '60'], { env: {}, stdio: 'ignore' });
  // A sentinel that did not start has no pid, which sandbox_check denies: the sweep fails.
  sentinel.on('error', () => {});
  sentinel.unref();
  try {
    const ran = spawnSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SWEEP, join(at, 'tmp'), at, home, String(sentinel.pid ?? -1)], { env: {}, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: RUN_MS, killSignal: 'SIGKILL' });
    if (ran.status !== 0) throw Object.assign(new Error(`srt: a process the worker left may still run: ${ran.error?.message ?? (ran.stderr.trim().slice(-500) || `osascript ended with ${ran.signal ?? `exit code ${ran.status}`}`)}`), { mayRun: true });
  } finally { sentinel.kill('SIGKILL'); }
}
