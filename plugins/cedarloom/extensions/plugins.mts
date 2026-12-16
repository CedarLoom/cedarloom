// Discovers verified agent plugin folders declared by approved extensions in the user-scope extension store
// ($XDG_STATE_HOME/cedarloom/extensions/). Unapproved extensions are skipped; tampered approved extensions,
// symlink escapes, git redirects, or corrupt store metadata fail closed.
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { devNull } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { hookFreeGit, program } from '../core/git.mts';
import { stateFolder } from '../core/state.mts';
import { escaped } from '../watcher/policy.mjs';
import { FULL_SHA, ID, inFolder, isObject, manifestErrors, parseUrl } from './manifest.mts';

const MAX_RECORDS_BYTES = 1024 * 1024;
const MAX_MANIFEST_BYTES = 64 * 1024;
const GIT_TIMEOUT_MS = 30_000;
const MANIFEST_FILE = 'cedarloom-extension.json';

const own = (o: Record<string, unknown>, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);

function gitStderr(error: unknown): string {
  const err = error as { stderr?: unknown; message?: unknown };
  const text = Buffer.isBuffer(err.stderr) ? err.stderr.toString('utf8') : typeof err.stderr === 'string' && err.stderr.trim() ? err.stderr : String(err.message ?? error);
  return escaped(text.trim());
}

function readRecordsFile(filePath: string): Record<string, unknown> | null {
  let fd: number;
  try {
    fd = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return null;
    if (code === 'ELOOP') throw new Error('extensions.json: must be a regular file, not a symbolic link');
    throw new Error(`extensions.json: cannot open: ${escaped((e as Error).message)}`);
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error('extensions.json: must be a regular file');
    if (st.size > MAX_RECORDS_BYTES) throw new Error(`extensions.json: larger than ${MAX_RECORDS_BYTES} bytes`);
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(fd, 'utf8'));
    } catch (e) {
      throw new Error(`extensions.json: invalid JSON: ${escaped((e as Error).message)}`);
    }
    if (!isObject(parsed)) throw new Error('extensions.json: must be a JSON object');
    return parsed;
  } finally {
    closeSync(fd);
  }
}

function verifyPluginDir(
  id: string,
  realFolder: string,
  approvedCommit: string,
  localGit: (...args: string[]) => string,
  relPath: string,
): string {
  if (!inFolder(relPath)) throw new Error(`${id}: invalid agentPlugin path ${escaped(relPath)}`);
  const parts = relPath.split('/');
  let cur = realFolder;
  for (const part of parts) {
    cur = join(cur, part);
    let st;
    try {
      st = lstatSync(cur);
    } catch {
      throw new Error(`${id}: agentPlugin path ${escaped(relPath)} does not exist`);
    }
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new Error(`${id}: agentPlugin path ${escaped(relPath)} must be a real directory with no symbolic links`);
    }
  }
  const realPlugin = realpathSync(resolve(realFolder, relPath));
  if (!realPlugin.startsWith(`${realFolder}${sep}`)) {
    throw new Error(`${id}: agentPlugin path ${escaped(relPath)} resolves outside the extension folder`);
  }

  let treeOut: string;
  try {
    treeOut = localGit('ls-tree', '-r', '-z', approvedCommit, '--', relPath);
  } catch (e) {
    throw new Error(`${id}: cannot inspect agentPlugin ${escaped(relPath)} in approved commit: ${gitStderr(e)}`);
  }
  const prefix = `${relPath}/`;
  let regularCount = 0;
  for (const entry of treeOut.split('\0')) {
    if (!entry) continue;
    const match = /^(100644|100755) blob ([0-9a-f]{40}|[0-9a-f]{64})\t([\s\S]+)$/.exec(entry);
    if (!match || !match[3]!.startsWith(prefix)) {
      throw new Error(`${id}: agentPlugin ${escaped(relPath)} contains a symbolic link, gitlink or non-regular entry in approved commit ${approvedCommit}`);
    }
    regularCount += 1;
  }
  if (regularCount === 0) {
    throw new Error(`${id}: agentPlugin ${escaped(relPath)} has no tracked files in approved commit ${approvedCommit}`);
  }
  return realPlugin;
}

// Returns verified real folder paths for every agentPlugin declared by an approved extension in the user-scope store.
export function approvedAgentPlugins(env: NodeJS.ProcessEnv = process.env): string[] {
  const store = join(stateFolder(env), 'extensions');
  let storeStat;
  try {
    storeStat = lstatSync(store);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new Error(`extensions store cannot be read: ${escaped((e as Error).message)}`);
  }
  if (!storeStat.isDirectory()) throw new Error('extensions store must be a directory, not a symbolic link');

  const records = readRecordsFile(join(store, 'extensions.json'));
  if (!records) return [];

  const realStore = realpathSync(store);
  const storeEntries = readdirSync(store);
  const out: string[] = [];
  const seen = new Set<string>();
  let git: string | undefined;

  for (const id of Object.keys(records).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!ID.test(id)) throw new Error(`extensions.json: invalid extension id ${escaped(id)}`);
    const record = records[id];
    if (!isObject(record)) throw new Error(`extensions.json: invalid record for ${id}`);

    const approved = own(record, 'approved');
    const commit = own(record, 'commit');
    const approvedCommit = own(record, 'approvedCommit');
    if (approved !== true || typeof commit !== 'string' || !FULL_SHA.test(commit) || typeof approvedCommit !== 'string' || !FULL_SHA.test(approvedCommit) || approvedCommit !== commit) {
      continue;
    }

    const source = own(record, 'source');
    const manifest = own(record, 'manifest');
    if (typeof source !== 'string' || parseUrl(source) === null || !isObject(manifest) || manifestErrors(manifest).length > 0 || own(manifest, 'id') !== id) {
      throw new Error(`extensions.json: invalid approved record for ${id}`);
    }

    const rawPlugins = own(manifest, 'agentPlugins');
    if (!Array.isArray(rawPlugins) || rawPlugins.length === 0) continue;

    if (!git) {
      git = program('git', env['PATH']);
      if (!git) throw new Error('git is in no absolute folder of PATH');
    }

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

    let hasAlternates = false;
    try {
      lstatSync(join(gitDir, 'objects', 'info', 'alternates'));
      hasAlternates = true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    if (hasAlternates) throw new Error(`${id}: extension git objects alternates file is not allowed`);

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
      absGitDir = localGit('rev-parse', '--absolute-git-dir').trim();
      commonGitDir = localGit('rev-parse', '--path-format=absolute', '--git-common-dir').trim();
      topLevel = localGit('rev-parse', '--show-toplevel').trim();
    } catch (e) {
      throw new Error(`${id}: git verification failed: ${gitStderr(e)}`);
    }
    if (realpathSync(absGitDir) !== gitDir || realpathSync(commonGitDir) !== gitDir || realpathSync(topLevel) !== realFolder) {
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
      if (!entry.startsWith('H ')) throw new Error(`${id}: store index has modified or hidden file flags`);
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
      tree = localGit('ls-tree', approvedCommit, '--', MANIFEST_FILE).trim();
    } catch (e) {
      throw new Error(`${id}: cannot read ${MANIFEST_FILE} at approved commit: ${gitStderr(e)}`);
    }
    const match = /^(100644|100755) blob ([0-9a-f]{40}|[0-9a-f]{64})\tcedarloom-extension\.json$/.exec(tree);
    if (!match) throw new Error(`${id}: approved commit has no regular ${MANIFEST_FILE}`);
    const oid = match[2]!;
    const size = Number(localGit('cat-file', '-s', oid).trim());
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_MANIFEST_BYTES) {
      throw new Error(`${id}: ${MANIFEST_FILE} exceeds ${MAX_MANIFEST_BYTES} bytes`);
    }
    let blobManifest: unknown;
    try {
      blobManifest = JSON.parse(localGit('cat-file', 'blob', oid));
    } catch (e) {
      throw new Error(`${id}: ${MANIFEST_FILE} at approved commit is invalid JSON: ${escaped((e as Error).message)}`);
    }
    if (JSON.stringify(blobManifest) !== JSON.stringify(manifest)) {
      throw new Error(`${id}: stored manifest does not match approved commit ${approvedCommit}`);
    }

    for (const entry of rawPlugins) {
      if (!isObject(entry) || typeof own(entry, 'path') !== 'string') {
        throw new Error(`${id}: invalid agentPlugins entry`);
      }
      const dir = verifyPluginDir(id, realFolder, approvedCommit, localGit, own(entry, 'path') as string);
      if (!seen.has(dir)) {
        seen.add(dir);
        out.push(dir);
      }
    }
  }

  return out;
}
