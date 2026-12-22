// The files a load reads: the user config, a project config and a rules file, and the plain files and folders of a project.
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { userFolder } from '@cedarloom/shared/state';
import { codeOf, type Env, Refused } from './values.mts';

export const userFile = (env: Env) => join(userFolder(env), 'cedarloom.json');

// The project's folder .cedarloom/<name> under its root top (scorers, bench). It is refused when .cedarloom or it is a link or a file:
// a cloned repository could point it outside itself.
export function projectFolder(top: string, name: string): string {
  for (const folder of [join(top, '.cedarloom'), join(top, '.cedarloom', name)]) {
    try { if (!lstatSync(folder).isDirectory()) throw new Error(`${folder} is no folder but a link or a file`); } catch (e) { if (codeOf(e) !== 'ENOENT') throw e; }
  }
  return join(top, '.cedarloom', name);
}

// A plain file's text, null when it does not exist; a link or anything but a plain file is refused. One open that follows no link and
// waits for no writer, then a check of what it opened: the file cannot change in between.
export function plainFile(file: string): string | null {
  let fd: number;
  try { fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch (e) {
    if (codeOf(e) === 'ENOENT') return null;
    if (codeOf(e) === 'ELOOP') throw new Error(`${file} is a link or no plain file`);
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file} is a link or no plain file`);
    return readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
}

// The largest file read; the SessionStart hook reads the repository's file in every session.
const MAX_FILE = 1_000_000;

// Why readFile refuses a file: a link it may not follow, no regular file, or more than MAX_FILE bytes.
export class FileRefused extends Refused {
  reason: 'link' | 'kind' | 'size';
  constructor(path: string, reason: FileRefused['reason']) {
    super(`${path}: ${reason === 'link' ? 'is a link' : `is no regular file of at most ${MAX_FILE} bytes`}`);
    this.reason = reason;
  }
}

// A regular file's text; link false refuses a link. The open waits on no FIFO, so a FIFO or a link to a device is refused, not read;
// the read stops past MAX_FILE, as a procfs file reads as a regular file of size 0.
export function readFile(path: string, { link = true }: { link?: boolean } = {}): string {
  let fd: number;
  try { fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (link ? 0 : (constants.O_NOFOLLOW ?? 0))); } catch (e) {
    if (!link && codeOf(e) === 'ELOOP') throw new FileRefused(path, 'link');
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new FileRefused(path, 'kind');
    const buffer = Buffer.alloc(MAX_FILE + 1);
    let size = 0;
    for (let read = 1; read > 0 && size < buffer.length; size += read) read = readSync(fd, buffer, size, buffer.length - size, null);
    if (size > MAX_FILE) throw new FileRefused(path, 'size');
    return buffer.toString('utf8', 0, size);
  } finally {
    closeSync(fd);
  }
}

// A file as errors name it; - is the project config on stdin.
export const named = (path: string) => (path === '-' ? 'cedarloom.json from stdin' : path);

// The parsed file, or undefined when it does not exist; path - is stdin, unless its text is given.
export function readJson(path: string, given?: string): unknown {
  let text;
  try {
    text = given ?? (path === '-' ? readFileSync(0, 'utf8') : readFile(path));
  } catch (error) {
    if (error instanceof Refused) throw error;
    if (codeOf(error) === 'ENOENT') return undefined;
    throw new Refused(`${named(path)}: cannot be read: ${codeOf(error) ?? (error as Error).message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    // Its place only: the parser's message can quote the text, which may hold a secret put there by mistake.
    const at = /at position \d+(?: \(line \d+ column \d+\))?/.exec((error as Error).message)?.[0];
    throw new Refused(`${named(path)}: not valid JSON${at ? ` ${at}` : ''}`);
  }
}
