// node_modules/@cedarloom/shared/src/atomic-write.mjs
import { randomUUID } from "node:crypto";
import { closeSync, constants, fchmodSync, fstatSync, fsyncSync, openSync, renameSync, rmSync, writeFileSync } from "node:fs";
function writeFileAtomic(file, data, { mode = 384, beforeRename } = {}) {
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), mode);
  let renamed = false;
  try {
    let stat;
    try {
      stat = fstatSync(fd);
      if (!stat.isFile()) throw new Error(`${tmp}: not a regular file`);
      fchmodSync(fd, mode);
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    beforeRename?.(stat);
    renameSync(tmp, file);
    renamed = true;
  } finally {
    if (!renamed) rmSync(tmp, { force: true });
  }
}

export {
  writeFileAtomic
};
