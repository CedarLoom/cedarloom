// What a sandboxed worker's start and cedarloom doctor ask of the host before a secret is read: a secret file's rights, and the folders
// a worker writes.
import { closeSync, constants, fstatSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { configHome } from '@cedarloom/config/config';
import { stateFolder } from '@cedarloom/shared/state';
import { realOr } from './worker.mts';

// The descriptor of a secret file, which the caller closes: a regular file of this user that no one else may read, opened once without
// following a link or waiting on a FIFO. It reads nothing.
export function openSecret(path: string) {
  let fd: number;
  try { fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    throw new Error(code === 'ELOOP' ? `${path} is a link: name the file it points to` : `${path} cannot be read: ${code ?? 'no error code'}`);
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error(`${path} is no regular file`);
    if (stat.uid !== process.getuid?.()) throw new Error(`${path} belongs to another user`);
    if (stat.mode & 0o077) throw new Error(`${path} has mode ${(stat.mode & 0o777).toString(8).padStart(4, '0')}, which lets others read it: chmod 600 it`);
    return fd;
  } catch (e) { closeSync(fd); throw e; }
}

type Clones = Record<string, { path?: string | undefined }>;
// The folders a worker writes, real paths: the state folder, the clones given and watched with their worktrees, and the user config's.
export function writableFolders(clones: string[], watch: { repos: Clones; owners: Record<string, { repos?: Clones }> }) {
  const all = [...clones, ...[watch.repos, ...Object.values(watch.owners).map((o) => o.repos ?? {})].flatMap((repos) => Object.values(repos).flatMap((r) => (typeof r.path === 'string' ? [r.path] : [])))];
  return [stateFolder(), ...all.flatMap((clone) => [clone, `${clone}.worktrees`]), join(configHome(process.env), 'cedarloom')].map(realOr);
}
