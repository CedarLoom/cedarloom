// The one atomic file write of the cedarloom command (the plugin has its own, as the command imports no plugin code): the data is
// written and flushed to a new file beside the target, opened without following a link and never an existing file, then renamed
// onto the target, so a reader sees the old file or the whole new one. The temporary file is removed when anything fails.
import { randomUUID } from 'node:crypto';
import { closeSync, constants, fchmodSync, fstatSync, fsyncSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';

// mode is the new file's permissions, set whole before any data is written, so a reader that opened it earlier never gets more
// access; without one the file takes the usual mode of a new file.
export function writeFileAtomic(file: string, data: string | Uint8Array, mode?: number): void {
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  // A failed open leaves the name to whoever holds it: only a file this call created is removed.
  const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), mode ?? 0o666);
  let renamed = false;
  try {
    try {
      if (!fstatSync(fd).isFile()) throw new Error(`${tmp}: not a regular file`);
      if (mode !== undefined) fchmodSync(fd, mode);
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    renameSync(tmp, file);
    renamed = true;
  } finally {
    if (!renamed) rmSync(tmp, { force: true });
  }
}
