import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { availableParallelism, cpus, freemem, homedir, loadavg, totalmem } from "node:os";
import { isAbsolute, join } from "node:path";
import { workerTools } from "../providers/session/registry.mjs";
import { burn, nextUsageSamples, parseUsageSamples, snapshotOf, usageNumbers, usageTerms } from "../shared/account-usage.mjs";
import { readAccounts } from "../providers/accounts/run.mjs";
const { jobContainers, stopContainers } = workerTools;
const HARD_MAX = 64;
const FALLBACK = 2;
const SEED = 3 * 2 ** 30;
const MIN_WORKERS = 5;
const KEPT = 2e3;
const SWAP_RATE = 4 * 2 ** 30;
const SWAP_BURST = 8 * 2 ** 30;
const SWAP_DRIFT = 4 * 2 ** 30 / 60;
const PRESSURE = { 1: "normal", 2: "warn", 4: "critical" };
const AGENTS = ["claude", "codex", "agy", "opencode"];
const DEFAULTS = { maxWorkers: "auto", reservePct: 10, compressorPct: 25, hardCompressorPct: 35, minFreeMiB: 64, hardMinFreeMiB: 16, holdCpuPct: 85, hardCpuPct: 98, holdLoadPerCore: 1, hardLoadPerCore: 2, containerIdleMinutes: 60, usage: "auto" };
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const whole = (n) => Number.isSafeInteger(n) && n >= 0;
const MiB = 2 ** 20;
const gib = (bytes) => `${(bytes / 2 ** 30).toFixed(1)} GiB`;
const count = (text, pattern, what) => {
  const n = Number(pattern.exec(text)?.[1] ?? NaN);
  if (!Number.isSafeInteger(n)) throw new Error(`${what} unreadable`);
  return n;
};
function psRows(text) {
  const rows = text.split("\n").filter((line) => line.trim()).map((line) => {
    const found = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S.*)$/.exec(line);
    if (!found) throw new Error("ps output unreadable");
    return { pid: Number(found[1]), ppid: Number(found[2]), bytes: Number(found[3]) * 1024, rest: String(found[4]).trim() };
  });
  if (!rows.length) throw new Error("ps output empty");
  return rows;
}
function parsePs(text) {
  const rows = psRows(text).map(({ rest: path, ...row }) => {
    const name = path.split("/").at(-1) ?? "";
    return { ...row, agent: AGENTS.includes(name) || name === "antigravity" && path.includes("/antigravity-cli/"), name };
  });
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const children = /* @__PURE__ */ new Map();
  for (const row of rows) children.set(row.ppid, [...children.get(row.ppid) ?? [], row]);
  const insideAgent = (row) => {
    const seen = /* @__PURE__ */ new Set();
    for (let up = byPid.get(row.ppid); up && !seen.has(up.pid); up = byPid.get(up.ppid)) {
      if (up.agent) return true;
      seen.add(up.pid);
    }
    return false;
  };
  const tree = (root, skip) => {
    let bytes = 0;
    const seen = /* @__PURE__ */ new Set(), todo = [root];
    for (let row = todo.pop(); row; row = todo.pop()) {
      if (seen.has(row.pid) || skip(row)) continue;
      seen.add(row.pid);
      bytes += row.bytes;
      todo.push(...children.get(row.pid) ?? []);
    }
    return bytes;
  };
  const sessions = rows.filter((row) => row.agent && !insideAgent(row)).map((root) => ({ pid: root.pid, bytes: tree(root, () => false) })).filter(({ bytes }) => bytes > 0);
  const first = (row) => row !== void 0 && row.ppid === 0;
  const other = rows.filter((row) => row.ppid !== 0 && (first(byPid.get(row.ppid)) || !byPid.has(row.ppid))).map((root) => ({ name: root.name, bytes: tree(root, (row) => row.agent) })).reduce((top, t) => t.bytes > (top?.bytes ?? 0) ? t : top, null);
  return { sessions, other };
}
function parseVmStat(text) {
  const page = count(text, /page size of (\d+) bytes/, "vm_stat page size");
  if (page <= 0) throw new Error("vm_stat page size unreadable");
  const pages = (name) => count(text, new RegExp(`^Pages ${name}:\\s+(\\d+)\\.$`, "m"), `vm_stat ${name} pages`);
  const free = pages("free");
  return {
    available: (free + pages("inactive") + pages("purgeable")) * page,
    free: free * page,
    compressor: pages("occupied by compressor") * page,
    swapped: (count(text, /^Swapouts:\s+(\d+)\.$/m, "vm_stat swapouts") - count(text, /^Swapins:\s+(\d+)\.$/m, "vm_stat swapins")) * page
  };
}
function parseSysctl(text) {
  const pressure = Number(/^(\d+)\n?$/.exec(text)?.[1]);
  if (!(pressure in PRESSURE)) throw new Error("sysctl output unreadable");
  return pressure;
}
function parseHost(text) {
  if (text === null) return DEFAULTS;
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new Error("host.json is no JSON");
  }
  const known = (v, keys, at) => {
    if (v === void 0) return {};
    if (!isObject(v)) throw new Error(`host.json ${at || "itself"} is no object`);
    const other = Object.keys(v).find((k) => !keys.includes(k));
    if (other !== void 0) throw new Error(`host.json names no setting ${at}${other}`);
    return v;
  };
  const top = known(doc ?? null, ["maxWorkers", "memory", "cpu", "load", "containers", "usage"], "");
  const memory = known(top["memory"], ["reservePct", "compressorPct", "hardCompressorPct", "minFreeMiB", "hardMinFreeMiB"], "memory.");
  const cpu = known(top["cpu"], ["holdPct", "hardPct"], "cpu.");
  const load = known(top["load"], ["holdPerCore", "hardPerCore"], "load.");
  const containers = known(top["containers"], ["idleMinutes"], "containers.");
  const usage = known(top["usage"], ["enabled"], "usage.");
  const int = (v, min, max2, fallback, at) => {
    if (v === void 0) return fallback;
    if (!whole(v) || v < min || v > max2) throw new Error(`host.json ${at} must be a whole number from ${min} to ${max2}`);
    return v;
  };
  const ratio = (v, fallback, at) => {
    if (v === void 0) return fallback;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0.1 || v > 20) throw new Error(`host.json ${at} must be a number from 0.1 to 20`);
    return v;
  };
  const max = top["maxWorkers"];
  if (!(max === void 0 || max === "auto" || whole(max) && max >= 1 && max <= HARD_MAX)) throw new Error(`host.json maxWorkers must be "auto" or a whole number from 1 to ${HARD_MAX}`);
  if (!(usage["enabled"] === void 0 || usage["enabled"] === "auto" || usage["enabled"] === false)) throw new Error('host.json usage.enabled must be "auto" or false');
  const reservePct = int(memory["reservePct"], 0, 90, DEFAULTS.reservePct, "memory.reservePct");
  const compressorPct = int(memory["compressorPct"], 1, 90, DEFAULTS.compressorPct, "memory.compressorPct");
  const hardCompressorPct = int(memory["hardCompressorPct"], 1, 95, DEFAULTS.hardCompressorPct, "memory.hardCompressorPct");
  if (hardCompressorPct < compressorPct) throw new Error("host.json memory.hardCompressorPct must be at least memory.compressorPct");
  const minFreeMiB = int(memory["minFreeMiB"], 0, 65536, DEFAULTS.minFreeMiB, "memory.minFreeMiB");
  const hardMinFreeMiB = int(memory["hardMinFreeMiB"], 0, 65536, DEFAULTS.hardMinFreeMiB, "memory.hardMinFreeMiB");
  if (hardMinFreeMiB > minFreeMiB) throw new Error("host.json memory.hardMinFreeMiB must be at most memory.minFreeMiB");
  const holdCpuPct = int(cpu["holdPct"], 10, 100, DEFAULTS.holdCpuPct, "cpu.holdPct");
  const hardCpuPct = int(cpu["hardPct"], 10, 100, DEFAULTS.hardCpuPct, "cpu.hardPct");
  if (hardCpuPct < holdCpuPct) throw new Error("host.json cpu.hardPct must be at least cpu.holdPct");
  const holdLoadPerCore = ratio(load["holdPerCore"], DEFAULTS.holdLoadPerCore, "load.holdPerCore");
  const hardLoadPerCore = ratio(load["hardPerCore"], DEFAULTS.hardLoadPerCore, "load.hardPerCore");
  if (hardLoadPerCore < holdLoadPerCore) throw new Error("host.json load.hardPerCore must be at least load.holdPerCore");
  return { maxWorkers: max ?? "auto", reservePct, compressorPct, hardCompressorPct, minFreeMiB, hardMinFreeMiB, holdCpuPct, hardCpuPct, holdLoadPerCore, hardLoadPerCore, containerIdleMinutes: int(containers["idleMinutes"], 1, 10080, DEFAULTS.containerIdleMinutes, "containers.idleMinutes"), usage: usage["enabled"] ?? "auto" };
}
function parseMemorySamples(text) {
  let doc;
  try {
    doc = JSON.parse(text ?? "");
  } catch {
    return null;
  }
  if (!isObject(doc)) return null;
  const { swap, reserves, matched, samples } = doc;
  if (!Array.isArray(swap) || !swap.every((r) => isObject(r) && Number.isSafeInteger(r["swapped"]) && whole(r["at"])) || !Array.isArray(reserves) || !reserves.every((r) => isObject(r) && whole(r["at"]) && typeof r["job"] === "string") || !Array.isArray(matched) || !matched.every(whole) || !Array.isArray(samples)) return null;
  if (!samples.every((s) => isObject(s) && whole(s["pid"]) && whole(s["bytes"]) && s["bytes"] > 0 && whole(s["at"]))) return null;
  return { swap, reserves, matched, samples };
}
function estimate(samples) {
  const peaks = /* @__PURE__ */ new Map();
  for (const { pid, bytes } of samples) peaks.set(pid, Math.max(peaks.get(pid) ?? 0, bytes));
  const sorted = [...peaks.values()].sort((a, b) => a - b);
  if (sorted.length < MIN_WORKERS) return { bytes: SEED, workers: sorted.length, from: "seed" };
  return { bytes: sorted[Math.ceil(0.9 * sorted.length) - 1] ?? SEED, workers: sorted.length, from: "samples" };
}
const pct = (share) => `${Math.round(share * 100)}%`;
function cpuOver(m, pctLine, perCore) {
  if (m.cpu !== null) return m.cpu * 100 > pctLine ? [`cpu ${pct(m.cpu)} busy, above ${pctLine}%`] : [];
  const limit = perCore * m.cores;
  return m.load >= limit ? [`load ${m.load.toFixed(1)} at or above ${perCore === 1 ? `${m.cores} cores` : `${limit.toFixed(1)} (${perCore}x ${m.cores} cores)`}`] : [];
}
const USAGE_BY = ["usage-5h", "usage-7d", "model-window", "account", "usage-lines"];
function admit(input) {
  const { machine: m, memory, usage, working, diskFloor, now } = input;
  const config = input.config ?? DEFAULTS;
  const ceiling = input.config === null ? 0 : Math.min(HARD_MAX, config.maxWorkers === "auto" ? m?.cores ?? FALLBACK : config.maxWorkers);
  const terms = [{ value: ceiling, by: "ceiling", reason: input.config === null ? "host.json is invalid" : `ceiling ${ceiling}${config.maxWorkers === "auto" ? " (cores)" : ""}` }];
  const numbers = [`${working} worker jobs running`, `estimate ${gib(memory.estimate)}`];
  if (!m) terms.push({ value: FALLBACK, by: "memory", reason: `machine unreadable, at most ${FALLBACK}` });
  else {
    const reserve = config.reservePct / 100 * m.total;
    const compressorLimit = config.compressorPct / 100 * m.total;
    const freeFloor = config.minFreeMiB * MiB;
    const room = Math.max(0, Math.floor((m.available - reserve) / memory.estimate) - memory.pending);
    const { lastSwapped: last, lastSwappedAt: lastAt } = memory;
    const minutes = last === null || lastAt === null ? null : Math.max(0, (now - lastAt) / 6e4);
    const grown = last === null || minutes === null ? 0 : Math.max(0, m.swapped - last);
    const allowed = minutes === null ? Infinity : Math.min(SWAP_RATE * Math.max(1, minutes), SWAP_BURST + SWAP_DRIFT * minutes);
    const swap = minutes === null ? "no earlier swap reading" : `swap grew ${gib(grown)} in ${minutes.toFixed(1)} min`;
    const refusals = [
      ...m.pressure !== null && m.pressure >= 4 ? [{ value: working, by: "memory", reason: `memory pressure ${PRESSURE[m.pressure]}` }] : [],
      ...m.compressor !== null && m.compressor >= compressorLimit ? [{ value: working, by: "memory", reason: `compressor ${gib(m.compressor)} at or above ${gib(compressorLimit)} (${config.compressorPct}% of ${gib(m.total)})` }] : [],
      ...m.free <= freeFloor ? [{ value: working, by: "memory", reason: `free memory ${gib(m.free)} at or below ${config.minFreeMiB} MiB` }] : [],
      ...grown > allowed ? [{ value: working, by: "memory", reason: `${swap}, over ${gib(allowed)}` }] : [],
      ...cpuOver(m, config.holdCpuPct, config.holdLoadPerCore).map((reason) => ({ value: working, by: m.cpu === null ? "load" : "cpu", reason })),
      ...m.diskFree <= diskFloor ? [{ value: working, by: "disk", reason: `free disk ${gib(m.diskFree)} at or below ${gib(diskFloor)}` }] : []
    ];
    terms.push(refusals[0] ?? { value: working + room, by: "memory", reason: `memory for ${room} more (${gib(m.available)} available, ${gib(reserve)} reserve${memory.pending ? `, ${memory.pending} starts not yet measured` : ""})` });
    numbers.push(
      `free ${gib(m.free)}`,
      `available ${gib(m.available)} of ${gib(m.total)}`,
      ...m.compressor === null ? [] : [`compressor ${gib(m.compressor)}`],
      `pressure ${m.pressure === null ? "not read" : PRESSURE[m.pressure]}`,
      swap,
      ...m.cpu === null ? [] : [`cpu ${pct(m.cpu)} busy`],
      `load ${m.load.toFixed(1)} of ${m.cores} cores`,
      `disk ${gib(m.diskFree)} free`
    );
  }
  const u = usageTerms(usage, input.burn, input.candidate, now, input.lines);
  terms.push(...u.terms.map((t) => ({ ...t, value: input.others + t.value })));
  numbers.push(...u.numbers);
  const binding = terms.reduce((low, t) => t.value < low.value ? t : low);
  return { limit: Math.max(0, binding.value), limitedBy: binding.by, reason: `${binding.by}: ${binding.reason}`, numbers };
}
const program = (name, folders) => folders.filter((f) => isAbsolute(f)).map((f) => join(f, name)).find((path) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
});
const run = (path, args) => execFileSync(path, args, { encoding: "utf8", env: { LC_ALL: "C" }, stdio: ["ignore", "pipe", "ignore"], timeout: 5e3, killSignal: "SIGKILL", maxBuffer: 16 << 20, windowsHide: true });
const SYSTEM = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];
const system = (name, args) => {
  const path = program(name, SYSTEM);
  if (!path) throw new Error(`no ${name}`);
  return run(path, args);
};
const CPU_MIN_MS = 6e4;
const CPU_WINDOW_MS = 10 * 6e4;
const CPU_SAMPLE_MS = 500;
let cpuSeen = [];
const cpuTimes = () => cpus().reduce((sum, { times: t }) => ({ at: sum.at, idle: sum.idle + t.idle, total: sum.total + t.user + t.nice + t.sys + t.idle + t.irq }), { at: Date.now(), idle: 0, total: 0 });
function cpuBusy(from, to) {
  const total = to.total - from.total, idle = to.idle - from.idle;
  return total > 0 && idle >= 0 && idle <= total ? 1 - idle / total : null;
}
const readCpu = () => {
  try {
    let to = cpuTimes();
    const seen = cpuSeen.filter((c) => to.at - c.at <= CPU_WINDOW_MS);
    let from = seen.toReversed().find((c) => to.at - c.at >= CPU_MIN_MS) ?? seen[0];
    if (!from || to.at - from.at < CPU_SAMPLE_MS) {
      from = to;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, CPU_SAMPLE_MS);
      to = cpuTimes();
    }
    const base = from;
    cpuSeen = [...seen.filter((c) => c.at >= base.at), to];
    return cpuBusy(from, to);
  } catch {
    return null;
  }
};
const readings = (accounts) => {
  const disk = statfsSync(homedir());
  return {
    platform: process.platform,
    ps: () => system("ps", ["-A", "-o", "pid=,ppid=,rss=,comm="]),
    vmStat: () => system("vm_stat", []),
    sysctl: () => system("sysctl", ["-n", "kern.memorystatus_vm_pressure_level"]),
    procVmstat: () => readFileSync("/proc/vmstat", "utf8"),
    usage: (agents) => readAccounts(agents, accounts),
    total: totalmem(),
    free: freemem(),
    cpu: readCpu(),
    load: loadavg()[0] ?? NaN,
    parallelism: availableParallelism(),
    diskFree: disk.bavail * disk.bsize
  };
};
function machineOf(r) {
  const sane = (n, what) => {
    if (!(Number.isFinite(n) && n >= 0)) throw new Error(`${what} unreadable`);
    return n;
  };
  const base = { total: sane(r.total, "total memory"), load: sane(r.load, "load average"), diskFree: sane(r.diskFree, "free disk") };
  const cores = Math.max(1, sane(r.parallelism, "cores"));
  const cpu = typeof r.cpu === "number" && r.cpu >= 0 && r.cpu <= 1 ? r.cpu : null;
  if (r.platform === "darwin") return { ...base, ...parseVmStat(r.vmStat()), pressure: parseSysctl(r.sysctl()), cpu, cores };
  if (r.platform === "linux") {
    const vm = r.procVmstat();
    const free = sane(r.free, "free memory");
    return { ...base, available: free, free, compressor: null, pressure: null, swapped: (count(vm, /^pswpout (\d+)$/m, "/proc/vmstat pswpout") - count(vm, /^pswpin (\d+)$/m, "/proc/vmstat pswpin")) * 4096, cpu, cores };
  }
  if (r.platform === "win32") {
    if (cpu === null) throw new Error("cpu use unreadable");
    const free = sane(r.free, "free memory");
    return { ...base, available: free, free, compressor: null, pressure: null, swapped: 0, cpu, cores };
  }
  throw new Error(`no readings on ${r.platform}`);
}
function followUpThrottle(machine, config, followUps) {
  if (!machine) {
    const jobs = followUps.filter((f) => f.paused).map((f) => f.job);
    return jobs.length ? { action: "resume", jobs, reason: "machine unreadable" } : { action: "none", jobs: [], reason: null };
  }
  const cfg = config ?? DEFAULTS;
  const hardCompressor = cfg.hardCompressorPct / 100 * machine.total;
  const hardFree = cfg.hardMinFreeMiB * MiB;
  const hard = [
    ...machine.pressure !== null && machine.pressure >= 4 ? [`memory pressure ${PRESSURE[machine.pressure]}`] : [],
    ...machine.compressor !== null && machine.compressor >= hardCompressor ? [`compressor ${gib(machine.compressor)} at or above ${gib(hardCompressor)} (${cfg.hardCompressorPct}% of ${gib(machine.total)})`] : [],
    ...machine.free <= hardFree ? [`free memory ${gib(machine.free)} at or below ${cfg.hardMinFreeMiB} MiB`] : [],
    ...cpuOver(machine, cfg.hardCpuPct, cfg.hardLoadPerCore)
  ];
  if (hard.length) {
    const jobs = followUps.filter((f) => !f.paused).map((f) => f.job);
    return { action: jobs.length ? "pause" : "none", jobs, reason: hard.join(", ") };
  }
  const recovered = (machine.pressure === null || machine.pressure < 4) && (machine.compressor === null || machine.compressor < cfg.compressorPct / 100 * machine.total) && machine.free > cfg.minFreeMiB * MiB && !cpuOver(machine, cfg.holdCpuPct, cfg.holdLoadPerCore).length;
  if (recovered) {
    const jobs = followUps.filter((f) => f.paused).map((f) => f.job);
    if (!jobs.length) return { action: "none", jobs: [], reason: null };
    const summary = [`free ${gib(machine.free)}`, ...machine.compressor === null ? [] : [`compressor ${gib(machine.compressor)}`], ...machine.cpu === null ? [] : [`cpu ${pct(machine.cpu)} busy`], `load ${machine.load.toFixed(1)} of ${machine.cores} cores`].join(", ");
    return { action: "resume", jobs, reason: summary };
  }
  return { action: "none", jobs: [], reason: null };
}
function readHost(folder) {
  try {
    let text = null;
    try {
      text = readFileSync(join(folder, "host.json"), "utf8");
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    return parseHost(text);
  } catch {
    return null;
  }
}
function measureMachine(folder, read = readings) {
  const config = readHost(folder);
  let machine = null;
  try {
    machine = machineOf(read());
  } catch {
  }
  return { config, machine };
}
function readMachine(read = readings) {
  try {
    return machineOf(read());
  } catch {
    return null;
  }
}
const readText = (file, notes) => {
  try {
    return readFileSync(file, "utf8");
  } catch (e) {
    if (e.code !== "ENOENT") notes.push(`${file} unreadable`);
    return null;
  }
};
function measure(folder, agents, read = readings) {
  const notes = [];
  let config = null, r = null, machine = null, taken = [], other = null;
  const hostText = () => {
    try {
      return readFileSync(join(folder, "host.json"), "utf8");
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw new Error(`host.json unreadable (${e.code ?? e.message})`);
    }
  };
  try {
    config = parseHost(hostText());
  } catch (e) {
    notes.push(e.message);
  }
  try {
    r = read();
    machine = machineOf(r);
  } catch (e) {
    notes.push(`measuring failed: ${e.message}`);
  }
  try {
    if (r) ({ sessions: taken, other } = parsePs(r.ps()));
  } catch (e) {
    notes.push(`no memory samples: ${e.message}`);
  }
  const usage = (config ?? DEFAULTS).usage === false ? { state: "off", why: "usage.enabled is false" } : { state: "on", agents: r ? r.usage(agents) : agents.map((agent) => ({ agent, reader: "capacity.mjs", state: "unknown", why: "measuring failed" })) };
  return { config, machine, taken, other, usage, notes };
}
const save = (file, value, notes) => {
  const temp = `${file}.${randomUUID()}`;
  try {
    mkdirSync(join(file, ".."), { recursive: true, mode: 448 });
    writeFileSync(temp, `${JSON.stringify(value)}
`, { flag: "wx" });
    renameSync(temp, file);
  } catch (e) {
    notes.push(`${file} not saved (${e.code ?? e.message})`);
  }
};
function capacity(input, measured, now = Date.now) {
  const { folder, working, byAgent, lines, diskFloor, candidates, jobs } = input;
  const { config, machine, taken, other, usage } = measured;
  const notes = [...measured.notes];
  const memoryFile = join(folder, "worker-memory.json"), usageFile = join(folder, "usage-samples.json");
  const memoryText = readText(memoryFile, notes), parsed = parseMemorySamples(memoryText);
  if (memoryText !== null && !parsed) notes.push("worker-memory.json empty or corrupt, estimate from the seed");
  const kept = parsed ?? { swap: [], reserves: [], matched: [], samples: [] };
  const at = now();
  const firsts = /* @__PURE__ */ new Map();
  for (const s of [...kept.samples, ...taken.map(({ pid }) => ({ pid, at }))]) firsts.set(s.pid, Math.min(firsts.get(s.pid) ?? Infinity, s.at));
  const trees = [...firsts].filter(([pid]) => !kept.matched.includes(pid)).sort((a, b) => a[1] - b[1]);
  const matched = kept.matched.filter((pid) => firsts.has(pid));
  const reserves = kept.reserves.filter((r) => jobs.includes(r.job)).sort((a, b) => a.at - b.at).filter((r) => {
    const i = trees.findIndex(([, first]) => first >= r.at);
    if (i >= 0) matched.push(...trees.splice(i, 1).map(([pid]) => pid));
    return i < 0;
  });
  const usageKept = parseUsageSamples(readText(usageFile, notes)) ?? {};
  const guess = estimate(kept.samples);
  const base = kept.swap.toReversed().find((r) => at - r.at >= 6e4) ?? kept.swap[0] ?? null;
  const tried = [];
  for (const c of candidates.length ? candidates : [null]) {
    const d = admit({ machine, memory: { estimate: guess.bytes, pending: reserves.length, lastSwapped: base?.swapped ?? null, lastSwappedAt: base?.at ?? null }, usage, burn: burn(c ? usageKept[c.agent]?.samples ?? [] : []), config, working, others: c ? Object.entries(byAgent).reduce((sum, [h, n]) => sum + (h === c.agent ? 0 : n ?? 0), 0) : 0, candidate: c, lines, diskFloor, now: at });
    tried.push({ c, d });
    if (working < d.limit || !USAGE_BY.includes(d.limitedBy)) break;
  }
  const { c: chosen, d: decision } = tried.at(-1);
  const fits = working < decision.limit;
  const swap = machine ? [...kept.swap.filter((r) => base !== null && r.at >= base.at), { swapped: machine.swapped, at }] : kept.swap;
  const samples = [...kept.samples, ...taken.map(({ pid, bytes }) => ({ pid, bytes, at }))].slice(-KEPT);
  save(memoryFile, { swap, reserves, matched: matched.filter((pid) => samples.some((s) => s.pid === pid)), samples }, notes);
  if (usage.state === "on") {
    let changed = false;
    const next = { ...usageKept };
    for (const h of usage.agents) {
      const snapshot = snapshotOf(h, byAgent[h.agent] ?? 0, at);
      if (snapshot) {
        next[h.agent] = nextUsageSamples(usageKept[h.agent] ?? { reading: null, samples: [] }, snapshot);
        changed = true;
      }
    }
    if (changed) save(usageFile, next, notes);
  }
  const named = (c) => c ? `${c.agent} ${c.model}` : "any model";
  const decisions = USAGE_BY.includes(decision.limitedBy) ? `host: ${tried.map(({ c, d }) => `${named(c)}: limit ${d.limit}${working < d.limit ? "" : ", full"}; ${d.reason}`).join("; ")}` : decision.reason;
  const largest = !fits && decision.limitedBy === "memory" && other ? [`largest process tree outside the workers: ${other.name} (${gib(other.bytes)})`] : [];
  const line = `${decisions}; ${[...decision.numbers, ...largest, ...usageNumbers(usage)].join(", ")}, ${taken.length} agent sessions measured, estimate from ${guess.from === "seed" ? "the seed" : `${guess.workers} sampled sessions (p90)`}${notes.length ? `; ${notes.join("; ")}` : ""}`;
  return { limit: decision.limit, fits, limitedBy: decision.limitedBy, line, candidate: fits ? chosen : null };
}
function reserved(folder, at, job) {
  const file = join(folder, "worker-memory.json");
  const kept = parseMemorySamples(readText(file, [])) ?? { swap: [], reserves: [], matched: [], samples: [] };
  save(file, { ...kept, reserves: [...kept.reserves, { at, job }] }, []);
}
function endContainers(worktree, containerEngine) {
  if (containerEngine !== null) return stopContainers(jobContainers([worktree], [containerEngine]));
  return stopContainers({ ...jobContainers([worktree]), kept: [] });
}
function idleJobs(jobs, idle, now, idleMinutes) {
  const due = [];
  for (const { job, runs } of jobs) {
    const since = idle.get(job);
    if (runs) idle.delete(job);
    else if (since === void 0) idle.set(job, now);
    else if (now - since >= idleMinutes * 6e4) {
      idle.set(job, Infinity);
      due.push(job);
    }
  }
  for (const job of idle.keys()) if (!jobs.some((j) => j.job === job)) idle.delete(job);
  return due;
}
export {
  DEFAULTS,
  FALLBACK,
  HARD_MAX,
  PRESSURE,
  SEED,
  SWAP_BURST,
  SWAP_DRIFT,
  SWAP_RATE,
  admit,
  capacity,
  cpuBusy,
  endContainers,
  estimate,
  followUpThrottle,
  idleJobs,
  machineOf,
  measure,
  measureMachine,
  parseHost,
  parseMemorySamples,
  parsePs,
  parseSysctl,
  parseVmStat,
  psRows,
  readHost,
  readMachine,
  readings,
  reserved,
  system
};
