// What setup advises on this machine beside CedarLoom itself: the skills, plugins, subagents and MCP servers of Claude Code and Codex
// that load twice, that nothing updates or lists any more or that no session used in 30 days, each project's auto memory that Claude
// Code does not fully load, and the CedarLoom Directory's rating of each third-party skill and plugin. It reads the user scope and the
// current folder, changes nothing and blocks nothing.
// Usage: node advice.mts
// Exit 0 with one line per finding, `note <text>`, or `skip <text>` for what it could not read (no line: nothing found), 2 usage error.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isObject } from '@cedarloom/contracts/schema';
import { escaped } from '@cedarloom/shared/child';
import { help } from '@cedarloom/shared/help';
import { directoryAdvice } from './advice/directory.mts';
import { memoryAdvice } from './advice/memory.mts';
import { skillAdvice, UNUSED_DAYS } from './advice/skills.mts';

// The usage rows of the last UNUSED_DAYS days, or why there are none.
function usageRows(): Record<string, unknown>[] | string {
  const scan = spawnSync(process.execPath, [fileURLToPath(import.meta.resolve('@cedarloom/monitor/scan')), '--since', `${UNUSED_DAYS}d`, '--json'], { encoding: 'utf8', timeout: 120_000, killSignal: 'SIGKILL', maxBuffer: 256 << 20, windowsHide: true });
  let rows: unknown;
  try { rows = (JSON.parse(scan.stdout) as { usage?: unknown }).usage; } catch { /* reported below */ }
  if (scan.status !== 0 || !Array.isArray(rows)) return scan.error?.message || scan.stderr.split('\n')[0] || `the usage scan exited with status ${scan.status}`;
  return rows.filter(isObject);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) && !help(import.meta.url, process.argv.slice(2))) {
  if (process.argv.length > 2) {
    console.error('usage: node advice.mts');
    process.exitCode = 2;
  } else {
    const usage = usageRows();
    for (const line of [...skillAdvice(usage), ...memoryAdvice(usage), ...await directoryAdvice()]) console.log(escaped(line));
  }
}
