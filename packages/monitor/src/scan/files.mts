// The transcript files of the usage scan, read as data a worker may have written: through no link or FIFO, and with no throw on a file
// that is gone or unreadable.
import { closeSync, constants, createReadStream, type Dirent, fstatSync, openSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// A JSON value from a JSON text; undefined when it is none.
export function parsed(text: unknown): unknown {
  try { return JSON.parse(String(text)); } catch { return undefined; }
}

// A small JSON object file, such as the sibling metadata of a Claude Code subagent transcript (agent-<id>.meta.json), read through no link or FIFO.
export function readObject(file: string): { toolUseId?: unknown; agentType?: unknown; worktree?: unknown } | undefined {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (!(error as NodeJS.ErrnoException).code) throw error;
    return undefined;
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 65_536) return undefined;
    const data = parsed(readFileSync(fd, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? data : undefined;
  } catch (error) {
    if (!(error as NodeJS.ErrnoException).code) throw error;
    return undefined;
  } finally {
    closeSync(fd);
  }
}

// The lines of a file, read in chunks. node:readline would also split a line at a U+2028 or U+2029 inside a JSON string.
// A last line without its newline is still being written and is left out; a file removed or unreadable since the folder was listed ends early.
// A worker writes its own transcripts: a link or anything but a regular file, such as a FIFO that would hang the read, gives no lines.
export async function* lines(file: string) {
  let rest = '';
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (!(error as NodeJS.ErrnoException).code) throw error;
    return;
  }
  if (!fstatSync(fd).isFile()) return closeSync(fd);
  try {
    for await (const chunk of createReadStream('', { fd, encoding: 'utf8' })) {
      const parts = (chunk as string).split('\n');
      parts[0] = rest + parts[0];
      rest = parts.pop() ?? '';
      yield* parts;
    }
  } catch (error) {
    if (!(error as NodeJS.ErrnoException).code) throw error;
  }
}

// The files below dir, as paths relative to it, through real folders only: a link a worker planted is never followed.
export function files(dir: string, base = ''): string[] {
  let found: Dirent[];
  try { found = readdirSync(join(dir, base), { withFileTypes: true }); } catch { return []; }
  return found.flatMap((d) => (d.isDirectory() ? files(dir, join(base, d.name)) : d.isFile() ? [join(base, d.name)] : []));
}

// A folder's entries in name order; none when it does not exist.
export function entries(folder: string, recursive: boolean) {
  try {
    return readdirSync(folder, { encoding: 'utf8', recursive }).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return [];
  }
}
