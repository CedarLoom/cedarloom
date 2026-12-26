import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename } from "node:path";
const isNode = (program) => /^node(js)?$/.test(basename(program));
function listed() {
  if (process.platform === "linux") {
    return readdirSync("/proc").filter((p) => /^\d+$/.test(p)).flatMap((p) => {
      try {
        const stat = readFileSync(`/proc/${p}/stat`, "latin1").split(") ").at(-1).split(" ");
        if (stat[0] === "Z" || stat[0] === "X") return [];
        const cmdline = readFileSync(`/proc/${p}/cmdline`, "latin1");
        return [{ pid: Number(p), pgid: Number(stat[2]), node: isNode(cmdline.split("\0")[0]), text: readFileSync(`/proc/${p}/environ`, "latin1") + cmdline }];
      } catch {
        return [];
      }
    });
  }
  if (process.platform === "win32") return [];
  const out = execFileSync("/bin/ps", ["-axEww", "-o", "pid=,pgid=,stat=,command="], { env: {}, encoding: "latin1", maxBuffer: 2 ** 28, timeout: 3e4, killSignal: "SIGKILL" });
  return out.split("\n").flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    return m && !m[3].startsWith("Z") ? [{ pid: Number(m[1]), pgid: Number(m[2]), node: isNode(m[4].split(" ")[0]), text: m[4] }] : [];
  });
}
function leftovers(folder) {
  const names = /* @__PURE__ */ new Set([folder]);
  try {
    names.add(realpathSync(folder));
  } catch {
  }
  return listed().filter((p) => p.node && p.pid !== process.pid && [...names].some((n) => p.text.includes(n))).map(({ pid, pgid }) => ({ pid, pgid }));
}
const pause = new Int32Array(new SharedArrayBuffer(4));
function reap(folder, settleMs = 0) {
  const alive = () => {
    try {
      return leftovers(folder);
    } catch (e) {
      console.error(`no leftover processes listed: ${e.message}`);
      return [];
    }
  };
  let found = alive();
  for (const end = Date.now() + settleMs; found.length && Date.now() < end; ) {
    Atomics.wait(pause, 0, 0, 100);
    found = alive();
  }
  for (const { pid, pgid } of found) {
    try {
      process.kill(pgid === pid ? -pid : pid, "SIGKILL");
    } catch {
    }
  }
  return found.map((p) => p.pid);
}
export {
  reap
};
