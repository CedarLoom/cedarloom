// The disk that what CedarLoom leaves on this machine uses, by kind, and what the cleanup keeps, why (docs/watcher/scheduled.md#disk-use).
// The daily cleanup writes it to disk.json; `cedarloom status` and `cedarloom doctor` read it there, as measuring takes minutes.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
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
// multiple of its time.
function sizes(all: string[]): Map<string, number> {
  const paths = all.filter((path) => existsSync(path));
  if (!paths.length) return new Map();
  let out: string;
  try { out = execFileSync('du', ['-sk', '--', ...paths], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20, timeout: 600_000, killSignal: 'SIGKILL' }); } catch (e) {
    // It exits 1 where a folder in one of them went meanwhile or cannot be read, and still counts the rest.
    const { status, stdout } = e as { status?: number | null; stdout?: string };
    if (typeof status !== 'number' || !stdout) throw e;
    out = stdout;
  }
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

// One cleanup's record: stays notes that it keeps something, and logs line only when the last cleanup did not keep it for the same
// reason; keeps adds it to the kept folders too; done measures and writes disk.json. A cleanup for low disk, which can come each hour, keeps
// the sizes measured before.
export function record(lowDisk: boolean) {
  const last = readDisk();
  const said: Record<string, string> = {}, kept: Omit<Kept, 'bytes'>[] = [];
  const stays = (what: string, why: string, line: string, level: Level = 'info') => { said[what] = why; if (last?.said[what] !== why) log(line, level); };
  return {
    stays,
    keeps: (kind: Kind, what: string, why: string, line: string, person = false) => { kept.push({ kind, what, why, person }); stays(what, why, line); },
    // worktrees: those of jobs, and where each kept job (by its id) lies.
    done(worktrees: string[], at: Map<string, string[]>): DiskUse {
      const state = join(DIR, '..'), session = join(state, 'session');
      if (lowDisk && last) {
        const before = new Map(last.kept.map((k) => [k.what, k.bytes]));
        const use = { at: last.at, sizes: last.sizes, kept: kept.map((k) => ({ ...k, bytes: before.get(k.what) ?? null })), said };
        writeJson(DISK, use);
        return use;
      }
      const unused = unusedFolders(state);
      const paths: Record<Exclude<Kind, 'images and volumes'>, string[]> = {
        'job folders': [session, ...new Set(worktrees)].filter((path, i) => i === 0 || !inside(path, session)),
        scratch: scratch(),
        logs: readdirSync(state).map((name) => join(state, name)).filter((path) => path !== session && path !== SALVAGE && !unused.includes(path)),
        salvage: [SALVAGE],
        'unused folders': unused,
      };
      const sum = (list: string[]) => { try { return [...sizes(list).values()].reduce((a, b) => a + b, 0); } catch { return null; } };
      const one = (what: string) => sum(at.get(what) ?? [what]);
      const use: DiskUse = {
        at: new Date().toISOString(),
        sizes: { 'job folders': sum(paths['job folders']), scratch: sum(paths.scratch), 'images and volumes': engines(), logs: sum(paths.logs), salvage: sum(paths.salvage), 'unused folders': sum(paths['unused folders']) },
        kept: kept.map((k) => ({ ...k, bytes: one(k.what) })),
        said,
      };
      writeJson(DISK, use);
      return use;
    },
  };
}
