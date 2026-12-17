// Shared trust-boundary verification for approved extensions in the user-scope store ($XDG_STATE_HOME/cedarloom/extensions/).
// Used by both extension command execution (run.mts) and worker agent plugin discovery (plugins.mts).
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { hookFreeGit } from '../core/git.mts';
import { stateFolder } from '../core/state.mts';
import { escaped } from '../watcher/policy.mjs';

export const MAX_JSON_FILE_BYTES = 1024 * 1024;
const MAX_MANIFEST_BYTES = 64 * 1024;
const GIT_TIMEOUT_MS = 30_000;
const MANIFEST_FILE = 'cedarloom-extension.json';

export type VerifiedExtension = {
  realFolder: string;
  commit: string;
  manifest: Record<string, unknown>;
  localGit: (...args: string[]) => string;
};

export function gitStderr(error: unknown): string {
  const err = error as { stderr?: unknown; message?: unknown };
  const text = Buffer.isBuffer(err.stderr) ? err.stderr.toString('utf8') : typeof err.stderr === 'string' && err.stderr.trim() ? err.stderr : String(err.message ?? error);
  return escaped(text.trim());
}

// Reads a regular JSON file without following symlinks or blocking on FIFOs, capped in size. Returns undefined on ENOENT.
export function readRegularJsonFile(filePath: string, label: string): unknown {
  let fd: number;
  try {
    fd = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return undefined;
    if (code === 'ELOOP') throw new Error(`${label}: must be a regular file, not a symbolic link`);
    throw new Error(`${label}: cannot open: ${escaped((e as Error).message)}`);
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error(`${label}: must be a regular file`);
    if (st.size > MAX_JSON_FILE_BYTES) throw new Error(`${label}: larger than ${MAX_JSON_FILE_BYTES} bytes`);
    const raw = readFileSync(fd, 'utf8');
    try {
      return JSON.parse(raw);
    } catch (e) {
      throw new Error(`${label}: invalid JSON: ${escaped((e as Error).message)}`);
    }
  } finally {
    closeSync(fd);
  }
}

// Verifies the extension store directory itself is a real directory (not a symlink). Returns null when missing.
export function verifyStoreDir(store: string): string | null {
  let st;
  try {
    st = lstatSync(store);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new Error(`extensions store cannot be read: ${escaped((e as Error).message)}`);
  }
  if (!st.isDirectory()) throw new Error('extensions store must be a directory, not a symbolic link');
  return realpathSync(store);
}

// Verifies one approved extension's folder, git repository, index, working tree, and manifest blob against approvedCommit.
export function verifyApprovedFolder(
  store: string,
  realStore: string,
  storeEntries: string[],
  id: string,
  approvedCommit: string,
  manifest: Record<string, unknown>,
  git: string,
): VerifiedExtension {
  if (!storeEntries.includes(id)) throw new Error(`${id}: extension folder is missing from the store`);
  const folder = join(store, id);
  let folderStat;
  try {
    folderStat = lstatSync(folder);
  } catch (e) {
    throw new Error(`${id}: extension folder cannot be read: ${escaped((e as Error).message)}`);
  }
  if (!folderStat.isDirectory()) throw new Error(`${id}: extension store entry must be a directory, not a symbolic link`);
  const realFolder = realpathSync(folder);
  if (realFolder !== join(realStore, id)) throw new Error(`${id}: extension folder resolves outside the store`);

  const gitDir = join(realFolder, '.git');
  let gitDirStat;
  try {
    gitDirStat = lstatSync(gitDir);
  } catch {
    throw new Error(`${id}: extension folder has no .git directory`);
  }
  if (!gitDirStat.isDirectory()) throw new Error(`${id}: extension folder .git must be a directory`);

  const objectsDir = join(gitDir, 'objects');
  let objectsStat;
  try {
    objectsStat = lstatSync(objectsDir);
  } catch (e) {
    throw new Error(`${id}: extension folder .git/objects cannot be read: ${escaped((e as Error).message)}`);
  }
  if (!objectsStat.isDirectory()) throw new Error(`${id}: extension folder .git/objects must be a directory, not a symbolic link`);

  const objectsInfoDir = join(objectsDir, 'info');
  let hasObjectsInfo = false;
  try {
    const infoStat = lstatSync(objectsInfoDir);
    if (!infoStat.isDirectory()) throw new Error(`${id}: extension folder .git/objects/info must be a directory, not a symbolic link`);
    hasObjectsInfo = true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  if (hasObjectsInfo) {
    let hasAlternates = false;
    try {
      lstatSync(join(objectsInfoDir, 'alternates'));
      hasAlternates = true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    if (hasAlternates) throw new Error(`${id}: extension git objects alternates file is not allowed`);
  }

  const configOverrides: [string, string][] = [
    ['core.untrackedCache', 'false'],
    ['core.ignoreStat', 'false'],
    ['core.sparseCheckout', 'false'],
    ...(process.platform !== 'win32'
      ? [['core.filemode', 'true'] as [string, string], ['core.symlinks', 'true'] as [string, string]]
      : []),
  ];
  // Omit GIT_DIR and GIT_WORK_TREE so core.worktree decoys and core.bare=true fail rev-parse --show-toplevel below.
  const gitEnv: Record<string, string | undefined> = {
    GIT_CEILING_DIRECTORIES: realStore,
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_LFS_SKIP_SMUDGE: '1',
    LC_ALL: 'C',
    GIT_CONFIG: undefined,
    GIT_CONFIG_PARAMETERS: undefined,
    GIT_CONFIG_COUNT: String(configOverrides.length),
  };
  configOverrides.forEach(([k, v], i) => {
    gitEnv[`GIT_CONFIG_KEY_${i}`] = k;
    gitEnv[`GIT_CONFIG_VALUE_${i}`] = v;
  });

  const localGit = hookFreeGit(realFolder, git, GIT_TIMEOUT_MS, gitEnv);

  let absGitDir: string;
  let commonGitDir: string;
  let topLevel: string;
  try {
    const revLines = localGit('rev-parse', '--path-format=absolute', '--absolute-git-dir', '--git-common-dir', '--show-toplevel')
      .replace(/\r?\n$/, '')
      .split(/\r?\n/);
    if (revLines.length !== 3) throw new Error('unexpected rev-parse output');
    absGitDir = realpathSync(revLines[0]!);
    commonGitDir = realpathSync(revLines[1]!);
    topLevel = realpathSync(revLines[2]!);
  } catch (e) {
    throw new Error(`${id}: git verification failed: ${gitStderr(e)}`);
  }
  if (absGitDir !== gitDir || commonGitDir !== gitDir || topLevel !== realFolder) {
    throw new Error(`${id}: extension git directory or worktree does not match the store folder`);
  }

  let headCommit: string;
  try {
    headCommit = localGit('rev-parse', '--verify', '--end-of-options', 'HEAD^{commit}').trim().toLowerCase();
  } catch (e) {
    throw new Error(`${id}: store HEAD could not be verified: ${gitStderr(e)}`);
  }
  if (headCommit !== approvedCommit) {
    throw new Error(`${id}: store HEAD ${escaped(headCommit)} does not match approved commit ${approvedCommit}`);
  }

  let lsFiles: string;
  try {
    lsFiles = localGit('ls-files', '-v', '-z');
  } catch (e) {
    throw new Error(`${id}: index check failed: ${gitStderr(e)}`);
  }
  for (const entry of lsFiles.split('\0')) {
    if (!entry) continue;
    if (!entry.startsWith('H ')) {
      throw new Error(`${id}: store index has modified or hidden file flags`);
    }
  }

  // Keep 'status' as args[0] so hookFreeGit's 160000 submodule guard runs.
  let statusOut: string;
  try {
    statusOut = localGit('status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignored=matching');
  } catch (e) {
    throw new Error(`${id}: working tree check failed: ${gitStderr(e)}`);
  }
  if (statusOut.length > 0) {
    throw new Error(`${id}: extension store folder differs from approved commit ${approvedCommit}`);
  }

  let tree: string;
  try {
    tree = localGit('ls-tree', '-l', approvedCommit, '--', MANIFEST_FILE).trim();
  } catch (e) {
    throw new Error(`${id}: cannot read ${MANIFEST_FILE} at approved commit: ${gitStderr(e)}`);
  }
  const match = /^(100644|100755) blob ([0-9a-f]{40}|[0-9a-f]{64}) +(\d+)\tcedarloom-extension\.json$/.exec(tree);
  if (!match) throw new Error(`${id}: approved commit has no regular ${MANIFEST_FILE}`);
  const oid = match[2]!;
  const size = Number(match[3]!);
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_MANIFEST_BYTES) {
    throw new Error(`${id}: ${MANIFEST_FILE} exceeds ${MAX_MANIFEST_BYTES} bytes`);
  }

  let rawBlob: string;
  try {
    rawBlob = localGit('cat-file', 'blob', oid);
  } catch (e) {
    throw new Error(`${id}: cannot read ${MANIFEST_FILE} blob: ${gitStderr(e)}`);
  }
  let blobManifest: unknown;
  try {
    blobManifest = JSON.parse(rawBlob);
  } catch (e) {
    throw new Error(`${id}: ${MANIFEST_FILE} at approved commit is invalid JSON: ${escaped((e as Error).message)}`);
  }
  if (JSON.stringify(blobManifest) !== JSON.stringify(manifest)) {
    throw new Error(`${id}: stored manifest does not match approved commit ${approvedCommit}`);
  }

  return { realFolder, commit: approvedCommit, manifest, localGit };
}

const own = (o: unknown, key: string): unknown => (o !== null && typeof o === 'object' && Object.hasOwn(o, key) ? (o as Record<string, unknown>)[key] : undefined);

// The record of extension id in the user-scope store when it is approved at the commit it holds, else null (not installed, not approved, or
// the store or its records cannot be read).
function approvedRecord(id: string, env: NodeJS.ProcessEnv): { store: string; record: unknown; approvedCommit: string } | null {
  try {
    const store = join(stateFolder(env), 'extensions');
    if (!verifyStoreDir(store)) return null;
    const record = own(readRegularJsonFile(join(store, 'extensions.json'), 'extensions.json'), id);
    const approvedCommit = own(record, 'approvedCommit');
    if (own(record, 'approved') !== true || typeof approvedCommit !== 'string' || approvedCommit !== own(record, 'commit')) return null;
    return { store, record, approvedCommit };
  } catch { return null; }
}

// What a cached verdict of extension id's check is bound to: the commit it is approved at in the user-scope store and the hash of its
// settings there, or null where it is not installed or not approved (or the store or its records cannot be read).
export function approvalOf(id: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const approved = approvedRecord(id, env);
  if (!approved) return null;
  try {
    const settings = own(readRegularJsonFile(join(approved.store, 'settings.json'), 'settings.json'), id) ?? null;
    return `${approved.approvedCommit} ${createHash('sha256').update(JSON.stringify(settings)).digest('hex')}`;
  } catch { return null; }
}

// Why an ext step <extension id>/<check> runs nothing at point, or null where it runs there: its extension is approved at the commit it
// holds and the check of the approved manifest names the point. ext run (run.mts runCheck) checks the same, and the folder against that
// commit, each time the check runs.
export function checkNotAt(ext: string, point: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const [id = '', name = ''] = ext.split('/');
  const approved = approvedRecord(id, env);
  if (!approved) return 'the extension is not approved';
  const checks = own(own(approved.record, 'manifest'), 'checks');
  const check = Array.isArray(checks) ? checks.find((c) => own(c, 'name') === name) : undefined;
  if (check === undefined) return `the extension has no check ${name}`;
  const points = own(check, 'points');
  return Array.isArray(points) && points.includes(point) ? null : `the check does not name ${point}`;
}
