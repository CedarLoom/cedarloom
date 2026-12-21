import { readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { isAbsolute, sep } from "node:path";
import { DEFAULTS, machineOf, PRESSURE, psRows, readHost, readings, system } from "./capacity.mjs";
import { executable } from "../core/git.mjs";
import { workerTools } from "../providers/session/registry.mjs";
const { engine, jobContainers } = workerTools;
const parseProcesses = (text) => psRows(text).map(({ rest, ...row }) => {
  const found = /^(\d+(?:\.\d+)?)\s+(\S.*)$/.exec(rest);
  if (!found) throw new Error("ps output unreadable");
  return { ...row, cpu: Number(found[1]), command: String(found[2]) };
});
const base = (path) => path.split("/").at(-1) ?? "";
const name = (command) => base(command.split(" ")[0] ?? "");
const script = (command) => {
  const exe = command.split(" ")[0] ?? "";
  return base(exe).startsWith("node") ? command.slice(exe.length).replace(/^(\s+(--import|--require|-r|--loader|--experimental-loader)\s+\S+|\s+-\S+)*\s*/, "") : exe;
};
const isVm = (command) => (["vfkit", "krunkit", "gvproxy"].includes(name(command)) || name(command).startsWith("qemu-system-")) && command.includes("podman");
const isVmService = (command) => name(command) === "com.apple.Virtualization.VirtualMachine";
const isApp = (command) => /^(\S*\/)?cedarloom-app(\s|$)|^\S*\/@cedarloom\/app\//.test(script(command));
const isOther = (command, plugin) => script(command).startsWith(plugin) || /^(\S*\/)?cedarloom(\s|$)|^\S*\/@cedarloom\/cli\//.test(script(command));
const vmBytes = (command) => {
  const mib = /(?:--memory|\s-m)\s+(\d+)/.exec(command)?.[1];
  return mib === void 0 ? null : Number(mib) * 2 ** 20;
};
const inside = (folder, root) => folder !== void 0 && (folder === root || folder.startsWith(root + sep));
const sum = (rows) => ({ rssBytes: rows.reduce((s, r) => s + r.bytes, 0), cpuPercent: Math.round(rows.reduce((s, r) => s + r.cpu, 0) * 10) / 10, processes: rows.length });
const total = (uses) => ({ rssBytes: uses.reduce((s, u) => s + u.rssBytes, 0), cpuPercent: Math.round(uses.reduce((s, u) => s + u.cpuPercent, 0) * 10) / 10, processes: uses.reduce((s, u) => s + u.processes, 0) });
const names = (command, path) => {
  for (let at = command.indexOf(path); at >= 0; at = command.indexOf(path, at + 1)) if (/^(?:$|[\s/'"])/.test(command.slice(at + path.length, at + path.length + 1))) return true;
  return false;
};
function attribute(rows, c) {
  const children = /* @__PURE__ */ new Map();
  for (const row of rows) children.set(row.ppid, [...children.get(row.ppid) ?? [], row]);
  const claimed = /* @__PURE__ */ new Set();
  const claim = (roots, deep = true) => {
    const got = [];
    for (const todo = [...roots]; todo.length; ) {
      const row = todo.pop();
      if (claimed.has(row.pid)) continue;
      claimed.add(row.pid);
      got.push(row);
      if (deep) todo.push(...children.get(row.pid) ?? []);
    }
    return got;
  };
  claim(rows.filter((r) => c.self.includes(r.pid)));
  const ofJob = (j) => (r) => r.command.includes(j.job) || j.worktree !== null && isAbsolute(j.worktree) && (names(r.command, j.worktree) || [j.worktree, j.real].some((w) => w && inside(c.cwd.get(r.pid), w)));
  const workers = c.jobs.map((j) => ({ j, rows: claim(rows.filter(ofJob(j))) })).filter(({ rows: mine }) => mine.length).map(({ j: { job, repo, number, agent, model, started }, rows: mine }) => ({ job, repo, number, agent, model, started, ...sum(mine) }));
  const own = (pid) => claim(rows.filter((r) => r.pid === pid), false);
  const supervisor = own(c.supervisor), run = own(c.run);
  const helpers = claim([...supervisor, ...run].flatMap((r) => children.get(r.pid) ?? []));
  const watcher = [{ id: "supervisor", ...sum(supervisor) }, { id: "run", ...sum(run) }, { id: "children", ...sum(helpers) }];
  const app = claim(rows.filter((r) => isApp(r.command)));
  const vm = rows.filter((r) => isVm(r.command));
  const services = rows.filter((r) => isVmService(r.command));
  const monitors = rows.filter((r) => name(r.command) === "conmon" && (c.containers?.ids ?? []).some((id) => r.command.includes(id)));
  const sandbox = claim([...vm, ...vm.some((r) => name(r.command) === "vfkit") && services.length === 1 ? services : [], ...monitors]);
  const other = claim(rows.filter((r) => isOther(r.command, c.plugin)));
  return [
    { id: "workers", ...total(workers), children: workers },
    { id: "watcher", ...total(watcher), children: watcher },
    { id: "app", ...sum(app), children: [] },
    { id: "sandbox", ...sum(sandbox), vmBytes: vm.map((r) => vmBytes(r.command)).find((b) => b !== null) ?? null, shared: sandbox.length ? c.containers?.shared ?? null : null, children: [] },
    { id: "other", ...sum(other), children: [] }
  ];
}
function processCwds() {
  if (process.platform === "linux") return new Map(readdirSync("/proc").filter((pid) => /^\d+$/.test(pid)).flatMap((pid) => {
    try {
      return [[Number(pid), readlinkSync(`/proc/${pid}/cwd`)]];
    } catch {
      return [];
    }
  }));
  return parseCwds(system("lsof", ["-n", "-w", "-d", "cwd", "-F", "pn"]));
}
function parseCwds(text) {
  const found = /* @__PURE__ */ new Map();
  let pid = NaN;
  for (const line of text.split("\n")) {
    if (line.startsWith("p")) pid = Number(line.slice(1));
    else if (line.startsWith("n")) found.set(pid, Buffer.from(line.slice(1).replace(/\\x([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))), "latin1").toString("utf8"));
  }
  return found;
}
function podmanContainers(worktrees) {
  const podman = executable("podman");
  if (!podman) return null;
  try {
    const ours = jobContainers(worktrees, ["podman"]);
    if (ours.kept.length) return null;
    const ids = ours.containers.filter((x) => x.running).map((x) => x.id);
    return { ids, shared: engine(podman, ["ps", "-q", "--no-trunc"]).split("\n").filter(Boolean).some((id) => !ids.includes(id)) };
  } catch {
    return null;
  }
}
function readResources(c, read = readings, ps = () => system("ps", ["-A", "-o", "pid=,ppid=,rss=,%cpu=,command="]), cwd = processCwds, containers = podmanContainers) {
  const rows = parseProcesses(ps());
  const worktrees = c.jobs.flatMap((j) => j.worktree === null ? [] : [j.worktree]);
  const runtime = rows.some((r) => isVm(r.command) || name(r.command) === "conmon");
  const real = (path) => {
    try {
      return realpathSync.native(path);
    } catch {
      return null;
    }
  };
  const jobs = c.jobs.map((j) => ({ ...j, real: j.worktree === null ? null : real(j.worktree) }));
  const components = attribute(rows, { ...c, jobs, self: c.self ?? [process.pid, process.ppid], cwd: worktrees.length ? cwd() : /* @__PURE__ */ new Map(), containers: runtime ? containers(worktrees) : null });
  const m = machineOf(read());
  const host = c.folder ? readHost(c.folder) : DEFAULTS;
  return {
    at: (/* @__PURE__ */ new Date()).toISOString(),
    machine: { totalBytes: m.total, usedBytes: Math.max(0, m.total - m.available), compressedBytes: m.compressor, freeBytes: m.free, pressure: m.pressure === null ? null : PRESSURE[m.pressure] ?? null, load: m.load, cores: m.cores },
    holds: host ? { compressedBytes: Math.round(host.compressorPct / 100 * m.total), freeBytes: host.minFreeMiB * 2 ** 20 } : null,
    total: total(components),
    components
  };
}
const HISTORY_MS = 24 * 36e5, HISTORY_BYTES = 2 ** 20;
const readingOf = (r) => ({ at: r.at, machine: { usedBytes: r.machine.usedBytes, compressedBytes: r.machine.compressedBytes, freeBytes: r.machine.freeBytes, pressure: r.machine.pressure }, components: Object.fromEntries(r.components.map((c) => [c.id, { rssBytes: c.rssBytes, cpuPercent: c.cpuPercent }])) });
const historyLines = (file) => {
  try {
    return readFileSync(file, "utf8").split("\n").filter(Boolean);
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
};
const atOf = (line) => {
  try {
    return Date.parse(JSON.parse(line).at);
  } catch {
    return NaN;
  }
};
function keepReading(file, reading) {
  const from = Date.parse(reading.at) - HISTORY_MS;
  const lines = [...historyLines(file).filter((line) => atOf(line) >= from), JSON.stringify(reading)];
  let bytes = lines.reduce((sum2, line) => sum2 + Buffer.byteLength(line) + 1, 0);
  while (bytes >= HISTORY_BYTES && lines.length) bytes -= Buffer.byteLength(lines.shift() ?? "") + 1;
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, lines.map((line) => `${line}
`).join(""));
  renameSync(tmp, file);
}
function keepPoll(file, read, warn) {
  try {
    keepReading(file, readingOf(read()));
  } catch (e) {
    warn(`resources not kept in ${file}: ${e.message}`);
  }
}
const pastReadings = (file, since) => historyLines(file).filter((line) => atOf(line) >= Date.parse(since)).map((line) => JSON.parse(line));
export {
  attribute,
  keepPoll,
  keepReading,
  parseCwds,
  parseProcesses,
  pastReadings,
  processCwds,
  readResources
};
