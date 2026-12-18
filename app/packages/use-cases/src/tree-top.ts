import { type BigIntStats, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { errorCode, readFound } from './project-files.ts';

// A .git entry the app cannot reach makes it unreadable: a missing path, a link loop, a folder it may not read, a long name.
const UNREACHABLE = new Set<unknown>(['ENOENT', 'ENOTDIR', 'ELOOP', 'EACCES', 'EPERM', 'ENAMETOOLONG']);
const GITDIR = Buffer.from('gitdir: ');

// What is at path, its links followed; undefined when nothing is, also when a link leads nowhere.
const statAt = (path: string): BigIntStats | undefined => {
  try {
    return statSync(path, { throwIfNoEntry: false, bigint: true });
  } catch (error) {
    if (UNREACHABLE.has(errorCode(error))) return undefined;
    throw error;
  }
};

// Whether the regular file at path, its links followed, starts with "gitdir: "; a file that cannot be read is no root.
const isGitFile = (path: string): boolean => {
  try {
    const head = readFound(realpathSync.native(path), GITDIR.length);
    return typeof head === 'object' && GITDIR.equals(head.bytes);
  } catch {
    return false;
  }
};

/**
 * Whether folder is the top of a Git working tree: its .git entry, links followed, is a folder or a file that starts with
 * "gitdir: "; no git process, so no git setting moves it. An entry the app cannot reach is none.
 */
export const isTreeTop = (folder: string): boolean => {
  const git = join(folder, '.git');
  const info = statAt(git);
  return info !== undefined && (info.isDirectory() || (info.isFile() && isGitFile(git)));
};
