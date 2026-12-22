import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { requireProgram } from "./lock.mjs";
const psBin = () => {
  try {
    return requireProgram("ps");
  } catch (e) {
    if (existsSync("/bin/ps")) return "/bin/ps";
    throw e;
  }
};
const signalGroup = (pid, signal) => {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (e) {
    const code = e.code;
    if (code === "ESRCH" || code === "EPERM" && !othersInGroup(pid)) return false;
    throw e;
  }
};
const groupAlive = (pid) => signalGroup(pid, 0);
const othersInGroup = (pgid) => {
  if (process.platform === "linux") {
    return readdirSync("/proc").some((pid) => {
      if (!/^\d+$/.test(pid) || Number(pid) === process.pid) return false;
      let fields;
      try {
        fields = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").at(-1)?.split(" ");
      } catch {
        return false;
      }
      return fields?.[2] === String(pgid) && fields[0] !== "Z" && fields[0] !== "X";
    });
  }
  const ps = spawnSync(psBin(), ["-A", "-o", "pid=", "-o", "pgid=", "-o", "state="], { env: { LC_ALL: "C" }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 1e4, killSignal: "SIGKILL", windowsHide: true });
  if (ps.error) throw ps.error;
  if (ps.status !== 0) throw new Error(`ps exited with ${ps.signal ?? ps.status}`);
  return ps.stdout.split("\n").some((line) => {
    const [pid, group, state] = line.trim().split(/\s+/);
    return Number(pid) !== process.pid && Number(pid) !== ps.pid && group === String(pgid) && !state?.startsWith("Z");
  });
};
const killGroup = (pid) => {
  if (pid) try {
    process.kill(-pid, "SIGKILL");
  } catch {
  }
};
const grouped = (child, timeoutMs) => {
  let exited = false, timedOut = false;
  const kill = () => {
    if (!exited) killGroup(child.pid);
  };
  const timer = setTimeout(() => {
    timedOut = true;
    kill();
  }, timeoutMs);
  const ended = new Promise((done) => {
    const end = (code, signal, error) => {
      clearTimeout(timer);
      kill();
      exited = true;
      done({ code, signal, timedOut, error });
    };
    child.once("close", (code, signal) => end(code, signal, null));
    child.once("error", (error) => end(null, null, error));
  });
  return { child, kill, ended };
};
const runGroup = (file, args, { timeoutMs, ...options }) => grouped(spawn(file, args, { ...options, detached: true, windowsHide: true, shell: false }), timeoutMs);
const runGroupLine = (line, { timeoutMs, ...options }) => grouped(spawn("/bin/sh", ["-c", line], { ...options, detached: true, windowsHide: true }), timeoutMs);
export {
  groupAlive,
  killGroup,
  othersInGroup,
  runGroup,
  runGroupLine,
  signalGroup
};
