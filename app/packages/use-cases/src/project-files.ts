import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { constants as os } from 'node:os';

export const errorCode = (error: unknown): unknown =>
  error instanceof Error && 'code' in error ? error.code : undefined;

/** What is at a path: a regular file's bytes and mode, nothing, a link, or something that is not a file. */
export type Found = { bytes: Buffer; mode: number } | 'absent' | 'link' | 'not-file';

// No link followed, and no wait on a FIFO.
const READ = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
// The number Node.js gives opening a socket, by platform; elsewhere it means another failure.
const SOCKET = new Map<string, number>([
  ['linux', -os.errno.ENXIO],
  ['darwin', -os.errno.EOPNOTSUPP],
  ['freebsd', -os.errno.EOPNOTSUPP],
  ['openbsd', -os.errno.EOPNOTSUPP],
]).get(process.platform);
const errorNumber = (error: unknown): unknown => (error instanceof Error && 'errno' in error ? error.errno : undefined);
// Read in steps, so a small file takes no buffer of the limit's size and a large one is hashed in bounded memory.
const CHUNK = 64 * 1024;

// Each chunk of the file open at fd up to its end or length bytes, never trusting the size fstat reports.
const eachChunk = (fd: number, length: number, use: (chunk: Buffer) => void): void => {
  const chunk = Buffer.alloc(CHUNK);
  for (let at = 0; at < length; ) {
    const count = readSync(fd, chunk, 0, Math.min(CHUNK, length - at), at);
    if (count === 0) return;
    use(chunk.subarray(0, count));
    at += count;
  }
};

// What use makes of a regular file open at a path, from one handle, so what is checked is what is read.
const opened = <T>(path: string, use: (fd: number, mode: number) => T): T | Exclude<Found, object> => {
  let fd: number;
  try {
    fd = openSync(path, READ);
  } catch (error) {
    const code = errorCode(error);
    if (code === 'ENOENT') return 'absent';
    // ELOOP: O_NOFOLLOW met a link; EISDIR: a platform that refuses to open a folder.
    if (code === 'ELOOP') return 'link';
    // ENOTDIR: a folder on the way is a file.
    if (code === 'EISDIR' || code === 'ENOTDIR') return 'not-file';
    if (SOCKET !== undefined && errorNumber(error) === SOCKET) return 'not-file';
    throw error;
  }
  try {
    const info = fstatSync(fd);
    // Permission bits only: like a write by the kernel, a replace drops setuid and setgid.
    return info.isFile() ? use(fd, info.mode & 0o777) : 'not-file';
  } finally {
    closeSync(fd);
  }
};

/** Reads a regular file's first limit bytes. */
export const readFound = (path: string, limit: number): Found =>
  opened(path, (fd, mode) => {
    const chunks: Buffer[] = [];
    eachChunk(fd, limit, (chunk) => chunks.push(Buffer.from(chunk)));
    return { bytes: Buffer.concat(chunks), mode };
  });
