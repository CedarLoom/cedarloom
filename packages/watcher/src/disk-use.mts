// The disk that what CedarLoom leaves on this machine uses, by kind, and what the cleanup keeps, why (docs/watcher/scheduled.md#disk-use).
// The daily cleanup writes it to disk.json; `cedarloom status` and `cedarloom doctor` read it there, as measuring takes minutes.
import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { HOSTS } from '@cedarloom/hosts/registry';
import { workerTools } from '@cedarloom/providers/session/registry';
import { requireProgram } from '@cedarloom/shared/lock';
import type { Level } from '@cedarloom/shared/log';
import { inside } from './cleanup.mts';
import { DIR, DISK, log, readDisk, SALVAGE, writeJson } from './common.mts';
import { unusedFolders } from './unused-folders.mts';

export type Kind = 'job folders' | 'scratch' | 'images and volumes' | 'logs' | 'salvage' | 'unused folders';
// what: the folder's path or the job's id. person: no later cleanup removes it on its own.
type Kept = { kind: Kind; what: string; why: string; bytes: number | null; person: boolean };
// sizes: null for a kind not read. said: why each thing the last cleanup kept stayed, as the log names it.
export type DiskUse = { at: string; sizes: Record<Kind, number | null>; kept: Kept[]; said: Record<string, string> };

// The disk use of each path that exists in bytes, a hard-linked file counted once; a path du cannot read is missing. du, as a walk here takes a
// multiple of its time; it runs beside the watcher's polls, as it takes minutes.
async function sizes(all: string[]): Promise<Map<string, number>> {
  const paths = all.filter((path) => existsSync(path));
  if (!paths.length) return new Map();
  let out: string;
  const du = promisify(execFile)('du', ['-sk', '--', ...paths], { encoding: 'utf8', maxBuffer: 64 << 20, timeout: 600_000, killSignal: 'SIGKILL' });
  // A watcher that exits meanwhile takes it along.
  const end = () => du.child.kill('SIGKILL');
  process.on('exit', end);
  try { ({ stdout: out } = await du); } catch (e) {
    // It exits 1 where a folder in one of them went meanwhile or cannot be read, and still counts the rest.
    const { code, stdout } = e as { code?: number | string | null; stdout?: string };
    if (typeof code !== 'number' || !stdout) throw e;
    out = stdout;
  } finally { process.off('exit', end); }
  return new Map(out.split('\n').flatMap((line) => { const [, kib, path] = /^(\d+)\t(.+)$/.exec(line) ?? []; return path === undefined ? [] : [[path, Number(kib) * 1024] as const]; }));
}

// The bytes `system df -v` of an engine gives CedarLoom's images (shared dev container images and those built for a workspace folder) and
// package volumes: what each image holds alone, and the largest part it shares with others once.
export function engineBytes(df: string): number {
  const bytes = (text = '') => { const [, n, unit = ''] = /^([\d.]+)\s?([kKMGT]?)i?B$/.exec(text) ?? []; return n === undefined ? 0 : Number(n) * 1000 ** ' kMGT'.indexOf(unit === 'K' ? 'k' : unit || ' '); };
  let alone = 0, shared = 0;
  for (const columns of df.split('\n').map((line) => line.trim().split(/\s{2,}/))) {
    if (columns.length === 8 && /^(?:localhost\/)?(?:cedarloom-|vsc-)/.test(columns[0] ?? '')) { alone += bytes(columns[6]); shared = Math.max(shared, bytes(columns[5])); }
    if (columns.length === 3 && /^cedarloom-.*-packages$/.test(columns[0] ?? '')) alone += bytes(columns[2]);
  }
  return alone + shared;
}
// Of every engine installed here that answers, null when none of them does.
function engines(): number | null {
  const read: (number | null)[] = [];
  for (const name of ['podman', 'docker']) {
    let file: string;
    try { file = requireProgram(name); } catch { continue; }
    try { read.push(engineBytes(workerTools.engine(file, ['system', 'df', '-v']))); } catch { read.push(null); }
  }
  const known = read.filter((bytes) => bytes !== null);
  return read.length && !known.length ? null : known.reduce((a, b) => a + b, 0);
}

// The scratch folders of each agent's sessions.
const scratch = () => Object.values(HOSTS).flatMap(({ scratch: at }) => {
  if (!at) return [];
  const root = at.root(process.env), { folder } = at;
  if (folder === null) return [root];
  try { return readdirSync(root).map((session) => join(root, session, folder)); } catch { return []; }
});

// The cleanups recorded, and the measuring runs begun, of which the newest alone writes.
let recorded = 0, measuring = 0;
// One cleanup's record: stays notes that it keeps something, and logs line only when the last cleanup did not keep it for the same
// reason; keeps adds it to the kept folders too; done writes disk.json: at once what was kept, with the sizes measured before, then, but
// for a cleanup for low disk, which can come each hour, once it has measured them anew.
export function record(lowDisk: boolean) {
  const last = readDisk();
  const said: Record<string, string> = {}, kept: Omit<Kept, 'bytes'>[] = [];
  const stays = (what: string, why: string, line: string, level: Level = 'info') => { said[what] = why; if (last?.said[what] !== why) log(line, level); };
  return {
    stays,
    keeps: (kind: Kind, what: string, why: string, line: string, person = false) => { kept.push({ kind, what, why, person }); stays(what, why, line); },
    // worktrees: those of jobs, and where each kept job (by its id) lies.
    async done(worktrees: string[], at: Map<string, string[]>): Promise<DiskUse> {
      const state = join(DIR, '..'), session = join(state, 'session');
      const cleanup = ++recorded;
      if (last) {
        const before = new Map(last.kept.map((k) => [k.what, k.bytes]));
        const use = { at: last.at, sizes: last.sizes, kept: kept.map((k) => ({ ...k, bytes: before.get(k.what) ?? null })), said };
        writeJson(DISK, use);
        if (lowDisk) return use;
      }
      const mine = ++measuring;
      const unused = unusedFolders(state);
      const paths: Record<Exclude<Kind, 'images and volumes'>, string[]> = {
        'job folders': [session, ...new Set(worktrees)].filter((path, i) => i === 0 || !inside(path, session)),
        scratch: scratch(),
        logs: readdirSync(state).map((name) => join(state, name)).filter((path) => path !== session && path !== SALVAGE && !unused.includes(path)),
        salvage: [SALVAGE],
        'unused folders': unused,
      };
      const sum = async (list: string[]) => { try { return [...(await sizes(list)).values()].reduce((a, b) => a + b, 0); } catch { return null; } };
      const one = (what: string) => sum(at.get(what) ?? [what]);
      // One after the other, so that the disk serves one du at a time.
      const measured = { 'job folders': await sum(paths['job folders']), scratch: await sum(paths.scratch), 'images and volumes': engines(), logs: await sum(paths.logs), salvage: await sum(paths.salvage), 'unused folders': await sum(paths['unused folders']) };
      const found: Kept[] = [];
      for (const k of kept) found.push({ ...k, bytes: await one(k.what) });
      // A cleanup for low disk since then has newer lists, which stay.
      const newer = cleanup === recorded ? null : readDisk();
      const use: DiskUse = { at: new Date().toISOString(), sizes: measured, kept: newer?.kept ?? found, said: newer?.said ?? said };
      // A later cleanup that measures writes its own.
      if (mine !== measuring) return use;
      writeJson(DISK, use);
      return use;
    },
  };
}
