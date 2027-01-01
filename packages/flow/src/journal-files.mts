// Where a run's files are, and how each is opened: below real folders only the user may write, and without following a link.
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, type Stats, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { stateFolder } from '@cedarloom/shared/state';
import { validateRunId } from './journal-schema.mts';

export const DEFAULT_LOCK_WAIT_MS = 5_000;

export const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
export const NONBLOCK = constants.O_NONBLOCK ?? 0;

export type JournalOptions = {
  env?: NodeJS.ProcessEnv | undefined;
  at?: string | undefined;
  lockWaitMs?: number | undefined;
  // appendEvent only: append only while the claim generation of the task (keys) over the runs only names is still generation, and no
  // such run is unreadable that was not in unreadable (taskGeneration).
  fence?: { keys: string[]; generation: number; only: (runId: string) => boolean; unreadable: string[] } | undefined;
};

export const runsRoot = (env: NodeJS.ProcessEnv = process.env): string => join(stateFolder(env), 'watcher', 'runs');
export const runDir = (runId: string, env: NodeJS.ProcessEnv = process.env): string => join(runsRoot(env), validateRunId(runId));
export const journalPath = (runId: string, env: NodeJS.ProcessEnv = process.env): string => join(runDir(runId, env), 'journal.jsonl');
export const artifactsDir = (runId: string, env: NodeJS.ProcessEnv = process.env): string => join(runDir(runId, env), 'artifacts');

// Verifies every directory component from root through segments is a real owner-only directory (no symlink, no group/world
// write bits) and stays contained in root. Assumes the user's XDG state directory hierarchy is owned by the current user (0o700).
export function assertTrustedDirStat(path: string, st: Stats): void {
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`${path}: not a real directory`);
  }
  if ((st.mode & 0o022) !== 0) {
    throw new Error(`${path}: directory must not be group- or world-writable`);
  }
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) {
    throw new Error(`${path}: directory is not owned by the current user`);
  }
}

export function assertContainedDir(root: string, segments: string[], create: boolean): string | null {
  if (create) mkdirSync(root, { recursive: true, mode: 0o700 });
  let rootStat;
  try {
    rootStat = lstatSync(root);
  } catch (e) {
    if (!create && (e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  assertTrustedDirStat(root, rootStat);
  const realRoot = realpathSync(root);
  let cur = root;
  for (const seg of segments) {
    cur = join(cur, seg);
    if (create) {
      try {
        mkdirSync(cur, { mode: 0o700 });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
    }
    let st;
    try {
      st = lstatSync(cur);
    } catch (e) {
      if (!create && (e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    }
    assertTrustedDirStat(cur, st);
  }
  const realTarget = realpathSync(cur);
  if (realTarget !== realRoot && !realTarget.startsWith(`${realRoot}${sep}`)) {
    throw new Error(`${cur}: escapes ${root}`);
  }
  return cur;
}

// Reads a regular file safely via O_NOFOLLOW | O_NONBLOCK; returns null on ENOENT.
export function readRegularBuffer(file: string): Buffer | null {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a regular file`);
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

// Reads a regular file up to maxBytes using bounded chunk reads on an O_NOFOLLOW | O_NONBLOCK fd, returning both buffer and stat.
export function readBoundedRegularFile(file: string, maxBytes: number): { buf: Buffer; stat: Stats } {
  const fd = openSync(file, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error(`${file}: not a regular file`);
    if (st.size > maxBytes) throw new Error(`${file}: exceeds ${maxBytes} byte limit`);
    const chunks: Buffer[] = [];
    let total = 0;
    const chunkSize = 65_536;
    const scratch = Buffer.allocUnsafe(chunkSize);
    for (;;) {
      const remaining = maxBytes + 1 - total;
      const toRead = Math.min(chunkSize, remaining);
      const n = readSync(fd, scratch, 0, toRead, null);
      if (n === 0) break;
      total += n;
      if (total > maxBytes) throw new Error(`${file}: exceeds ${maxBytes} byte limit`);
      chunks.push(Buffer.from(scratch.subarray(0, n)));
    }
    return { buf: Buffer.concat(chunks, total), stat: st };
  } finally {
    closeSync(fd);
  }
}

export function appendRegularText(file: string, text: string): void {
  const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | NOFOLLOW | NONBLOCK, 0o600);
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file}: not a regular file`);
    writeFileSync(fd, text);
  } finally {
    closeSync(fd);
  }
}

export function isBlankSlice(buf: Buffer, start: number, end: number): boolean {
  for (let i = start; i < end; i++) {
    const b = buf[i];
    if (b !== 0x20 && b !== 0x09 && b !== 0x0d) return false;
  }
  return true;
}
