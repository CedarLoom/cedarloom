// Claude Code's status line and the summary line of `cedarloom status`: running jobs, the owner's open steps, the next start and each
// red default branch with its failed commit, checks and fix, from status-line.json in the watcher's state folder, which `cedarloom status` writes. It reads that file alone, never GitHub.
// Usage: node status-line.mts [<counts file>]
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateFolder } from '@cedarloom/shared/state';
import { escaped } from '@cedarloom/shared/child';

// Older counts name their age.
const STALE = 15 * 60_000;
const FILE = join(stateFolder(), 'watcher', 'status-line.json');

// The line of the summary in file at now: empty while the file is absent or empty (a refresh runs); throws on any other content.
export function statusLine(file = FILE, now = Date.now()): string {
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  if (!text) return '';
  const s = JSON.parse(text) as { at?: unknown; running?: unknown; steps?: unknown; next?: unknown; red?: unknown } | null;
  const count = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;
  const at = typeof s?.at === 'string' ? Date.parse(s.at) : NaN;
  if (!s || !count(s.running) || !count(s.steps) || Number.isNaN(at) || !(s.next === null || typeof s.next === 'string') || !Array.isArray(s.red) || !s.red.every((r) => typeof r === 'string')) throw new Error('not a status summary; cedarloom status writes it again');
  return [
    `cedarloom: ${s.running} running`,
    `${s.steps} owner step${s.steps === 1 ? '' : 's'}`,
    ...(s.next ? [`next ${escaped(s.next)}`] : []),
  ].join(', ') + s.red.map((r) => ` | red ${escaped(r)}`).join('') + (now - at > STALE ? ` (${Math.floor((now - at) / 60_000)}m ago)` : '');
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  const file = process.argv[2] ?? FILE;
  try { const out = statusLine(file); if (out) console.log(out); } catch (e) { console.error(`${file}: ${(e as Error).message}`); process.exitCode = 1; }
}
