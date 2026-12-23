// Each project's auto memory that does not fully load.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { HOSTS, isAgent } from '@cedarloom/hosts/registry';
import { type Check, type CheckModule } from '../doctor.mts';
import { entries } from '../plugin.mts';
import { type Doc, printable } from '../values.mts';

// Claude Code loads the first 200 lines or 25 KB of a project's auto memory MEMORY.md at session start, whichever comes first.
const MEMORY_LINES = 200;
const MEMORY_BYTES = 25_000;
// Doctor's advice on each project under <config dir>/projects whose memory/MEMORY.md does not fully load, labeled by the repository
// the usage scan gives its folder's sessions, as it maps worktree folders, else by the folder name.
// shortcut: the scan covers 30 days, so a folder without a session in them shows its own name; scan all time if that misleads.
function memoryFindings(scan: Doc[] | string): Check[] {
  const projects = join(process.env['CLAUDE_CONFIG_DIR'] || join(homedir(), '.claude'), 'projects');
  // A folder whose sessions name more than one repository, as the home folder can, keeps its own name.
  const repos = new Map<string, Set<string>>();
  for (const r of typeof scan === 'string' ? [] : scan) if (isAgent(r['agent']) && HOSTS[r['agent']].projectFolders && typeof r['repo'] === 'string') repos.set(String(r['project']), (repos.get(String(r['project'])) ?? new Set()).add(r['repo']));
  return entries(projects).flatMap((folder): Check[] => {
    const file = join(projects, folder, 'memory', 'MEMORY.md');
    let bytes: Buffer;
    try { bytes = readFileSync(file); } catch { return []; }
    const newlines = (b: Buffer) => b.filter((c) => c === 10).length;
    // The end of line 200, else of the file, within 25 KB; a line cut at the byte limit counts as not loaded.
    let end = 0;
    for (let n = 0; n < MEMORY_LINES && end < bytes.length; n++) end = bytes.indexOf(10, end) + 1 || bytes.length;
    const loaded = Math.min(end, MEMORY_BYTES);
    if (loaded >= bytes.length) return [];
    const lines = newlines(bytes) + (bytes.at(-1) === 10 ? 0 : 1);
    const named = repos.get(folder), label = named?.size === 1 ? [...named][0] : folder;
    return [{ id: `memory:${folder}`, status: 'advice', text: `auto memory does not fully load: ${printable(`${label} (${file})`)}: ${lines - newlines(bytes.subarray(0, loaded))} of ${lines} lines (${bytes.length - loaded} of ${bytes.length} bytes) pass Claude Code's limit of ${MEMORY_LINES} lines or 25 KB and do not load at session start` }];
  });
}

export default { order: 170, run: async ({ usage }) => memoryFindings(await usage()) } satisfies CheckModule;
