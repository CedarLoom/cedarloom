// The one atomic file write of the plugin: the data goes to a new file beside the target, opened without following a link and never an
// existing file (a link or a file another process planted at a guessed name), then a rename puts it in place, so a reader sees the old
// file or the whole new one. The temporary file is removed when anything fails. Node built-ins only.
import { randomUUID } from 'node:crypto';
import { closeSync, constants, fchmodSync, fstatSync, fsyncSync, openSync, renameSync, rmSync, type Stats, writeFileSync } from 'node:fs';

// mode is the new file's permissions (private by default). beforeRename gets the temporary file's stat after the write and runs
// before the rename: it throws to refuse, and the target stays as it was.
export function writeFileAtomic(file: string, data: string | Uint8Array, { mode = 0o600, beforeRename }: { mode?: number; beforeRename?: (stat: Stats) => void } = {}): void {
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  // A failed open leaves the name to whoever holds it: only a file this call created is removed.
  const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), mode);
  let renamed = false;
  try {
    let stat: Stats;
    try {
      stat = fstatSync(fd);
      if (!stat.isFile()) throw new Error(`${tmp}: not a regular file`);
      // The umask filters the mode given to open, so set it on the descriptor.
      fchmodSync(fd, mode);
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    beforeRename?.(stat);
    renameSync(tmp, file);
    renamed = true;
  } finally {
    if (!renamed) rmSync(tmp, { force: true });
  }
}
