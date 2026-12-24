// cedarloom statusline: the count line for Claude Code's status line.
import { spawn } from 'node:child_process';
import { mkdirSync, realpathSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { exactly } from '../arguments.mts';
import { command } from '../command.mts';
import { STATUS_TTL, statusFile, statusPrint } from '../status-counts.mts';

// Claude Code's status line: the counts status last wrote. Older than STATUS_TTL, or none yet, they start one status in the
// background; the file's time moves first, so the renders meanwhile start none.
function statusLine() {
  const file = statusFile();
  let age = Infinity;
  try { age = Date.now() - statSync(file).mtimeMs; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  let refresh = age > STATUS_TTL;
  if (refresh && age === Infinity) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    // Another render created it first and refreshes.
    try { writeFileSync(file, '', { flag: 'wx' }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; refresh = false; }
  } else if (refresh) utimesSync(file, new Date(), new Date());
  process.exitCode = statusPrint([], { stdio: 'inherit' }).status;
  if (refresh && process.exitCode === 0) spawn(process.execPath, [realpathSync(process.argv[1] ?? ''), 'status', '--refresh'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

export default command({
  help: { order: 30, text: `  statusline                       that count line for Claude Code's status line, from the counts status last wrote, refreshed in the background every 5 minutes` },
  parse(args) { exactly(args, 0, 'statusline'); return { name: 'statusline' }; },
  // Claude Code shows stdout only after exit status 0: a status line that fails says why there instead of going blank.
  run() { try { statusLine(); } catch (e) { console.log(`cedarloom: ${(e as Error).message.split('\n')[0]}`); } },
});
