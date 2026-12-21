import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { requireProgram } from "../../core/lock.mjs";
const JOB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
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
const readJob = (root, id) => {
  if (!JOB_ID.test(id)) throw new Error("usage: the job id is no job id start printed");
  return JSON.parse(readFileSync(join(root, id, "job.json"), "utf8"));
};
const writeJob = (root, record) => {
  writeFileSync(join(root, record.job, "job.json.tmp"), `${JSON.stringify(record, null, 2)}
`);
  renameSync(join(root, record.job, "job.json.tmp"), join(root, record.job, "job.json"));
};
export {
  JOB_ID,
  groupAlive,
  othersInGroup,
  readJob,
  signalGroup,
  writeJob
};
