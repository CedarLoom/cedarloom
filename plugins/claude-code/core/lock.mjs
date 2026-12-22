import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, linkSync, openSync, readFileSync, readSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { executable } from "./git.mjs";
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;
const MAX_LOCK_BYTES = 4096;
const requireProgram = (name) => {
  const found = executable(name);
  if (!found) throw new Error(`${name} is in no absolute folder of PATH`);
  return found;
};
const startTime = (pid, { excludeExited = false } = {}) => {
  if (process.platform === "linux") {
    try {
      const fields = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1)?.split(" ");
      if (excludeExited && (fields?.[0] === "Z" || fields?.[0] === "X")) return null;
      return fields?.[19] ?? null;
    } catch (e) {
      const code = e.code;
      if (code === "ENOENT" || code === "ESRCH") return null;
      throw e;
    }
  }
  const ps = executable("ps") ?? (existsSync("/bin/ps") ? "/bin/ps" : null);
  if (!ps) throw new Error("ps is in no absolute folder of PATH");
  try {
    const line = execFileSync(ps, ["-o", "state=", "-o", "lstart=", "-p", String(pid)], { env: { TZ: "UTC", LC_ALL: "C" }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 1e4, killSignal: "SIGKILL", windowsHide: true }).trim();
    const [, state, started] = /^(\S+)\s+(.+)$/.exec(line) ?? [];
    return excludeExited && state?.startsWith("Z") ? null : started ?? null;
  } catch (e) {
    if (e.status === 1) return null;
    throw e;
  }
};
const running = (job) => startTime(job.pid, { excludeExited: true }) === job.started;
const pause = new Int32Array(new SharedArrayBuffer(4));
const readLock = (lock) => {
  let fd;
  try {
    fd = openSync(lock, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new Error(`${lock}: not a regular file`);
    if (st.size > MAX_LOCK_BYTES) throw new Error(`${lock}: invalid lock holder record`);
    const buf = Buffer.allocUnsafe(MAX_LOCK_BYTES + 1);
    let total = 0;
    for (; ; ) {
      const n = readSync(fd, buf, total, buf.length - total, null);
      if (n === 0) break;
      total += n;
      if (total > MAX_LOCK_BYTES) throw new Error(`${lock}: invalid lock holder record`);
    }
    return buf.subarray(0, total).toString("utf8");
  } finally {
    closeSync(fd);
  }
};
function withLock(lock, fn, wait = 0) {
  take(lock, wait);
  try {
    return fn();
  } finally {
    unlinkSync(lock);
  }
}
async function withLockAsync(lock, fn, wait = 0) {
  take(lock, wait);
  try {
    return await fn();
  } finally {
    unlinkSync(lock);
  }
}
function take(lock, wait) {
  const started = startTime(process.pid);
  if (!started) throw new Error(`${lock}: cannot read this process's start time`);
  const staged = `${lock}.${randomUUID()}.tmp`;
  writeFileSync(staged, `${process.pid}
${started}
${randomUUID()}
`, { flag: "wx", mode: 384 });
  try {
    link(lock, staged, Date.now() + wait);
  } finally {
    rmSync(staged, { force: true });
  }
}
function held(lock, staged, until, fn) {
  link(lock, staged, until);
  try {
    return fn();
  } finally {
    unlinkSync(lock);
  }
}
function link(lock, staged, until) {
  for (; ; ) {
    try {
      linkSync(staged, lock);
      return;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      const owner = readLock(lock);
      if (owner === null) {
        if (Date.now() >= until) throw new Error(`${lock}: could not acquire lock before timeout`);
        Atomics.wait(pause, 0, 0, 5);
        continue;
      }
      const [pidText, started] = owner.split("\n");
      const pid = Number(pidText);
      if (!Number.isSafeInteger(pid) || pid <= 0 || !started) throw new Error(`${lock}: invalid lock holder record`);
      if (startTime(pid, { excludeExited: true }) === started) {
        if (Date.now() >= until) throw new Error(`${lock}: held by PID ${pid}`);
        Atomics.wait(pause, 0, 0, 25);
        continue;
      }
      held(`${lock}.reap`, staged, until, () => {
        if (readLock(lock) === owner) unlinkSync(lock);
      });
    }
  }
}
export {
  requireProgram,
  running,
  startTime,
  withLock,
  withLockAsync
};
