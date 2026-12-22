import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { running as alive, startTime } from "../core/lock.mjs";
import { escaped, watcherEnv } from "../core/policy.mjs";
import { stateFolder } from "../core/state.mjs";
import { COLAB_SERVER, colabFolder } from "../providers/model/registry.mjs";
import { exec, live, message } from "./common.mjs";
const COLAB = "colab";
const SERVER_COOLDOWN_MS = 30 * 6e4;
const START_MS = 60 * 6e4;
const STOP_RETRY_MS = 5 * 6e4;
const BRIDGE = fileURLToPath(new URL("../extensions/model.mjs", import.meta.url));
const noPools = () => /* @__PURE__ */ Object.create(null);
const emptyPool = (ref = null, up = false) => ({ ref, up, activeJob: null, starting: null, waiting: 0, unavailableUntil: 0, lastError: null, stopRetryAt: 0 });
const upFile = () => join(stateFolder(process.env), "model", "servers.json");
function serversUp() {
  try {
    const list = JSON.parse(readFileSync(upFile(), "utf8"));
    return Array.isArray(list) ? list.filter((e) => typeof e?.id === "string" && typeof e?.ref === "string") : [];
  } catch {
    return [];
  }
}
function remember(id, ref, up) {
  const list = [...serversUp().filter((e) => e.id !== id || e.ref !== ref), ...up ? [{ id, ref }] : []];
  mkdirSync(join(stateFolder(process.env), "model"), { recursive: true, mode: 448 });
  const tmp = `${upFile()}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(list), { mode: 384 });
  renameSync(tmp, upFile());
}
const serverIdOf = ({ agent, model }) => agent === "opencode" && model !== void 0 ? model.slice(0, Math.max(model.indexOf("/"), 0)) : null;
const busyServers = ({ jobs, running }) => new Set(jobs.filter((j) => !j.handled && running.has(live(j))).flatMap((j) => serverIdOf(j) ?? []));
function serverOf(candidate, servers) {
  const id = serverIdOf(candidate);
  return id !== null && (id === COLAB || Object.hasOwn(servers, id)) ? id : null;
}
function hostedCandidates(candidates, servers) {
  return candidates.filter((c) => serverOf(c, servers) === null);
}
function planRoutine({ risk, candidates, servers, pools, busy, noModelServer = false, now = Date.now() }) {
  const fallbackCandidates = hostedCandidates(candidates, servers);
  if (risk !== "routine" || noModelServer) return { eligible: false, fallbackCandidates, reason: `${risk} work never runs on a model server` };
  let reason = "routine level lists no model server's model";
  for (const candidate of candidates) {
    const server = serverOf(candidate, servers);
    const pool = server !== null && Object.hasOwn(pools, server) ? pools[server] : void 0;
    if (server === null || !pool) continue;
    if (busy.has(server) || pool.activeJob !== null || pool.waiting > 0) reason = `the ${server} model server is busy with another routine job`;
    else if (pool.unavailableUntil > now) reason = pool.lastError ?? `the ${server} model server is unavailable until its cooldown ends`;
    else return { eligible: true, candidate, server, fallbackCandidates };
  }
  return { eligible: false, fallbackCandidates, reason };
}
function provisionRoutine({
  plan,
  pool,
  ensure,
  now = Date.now(),
  cooldownMs = SERVER_COOLDOWN_MS
}) {
  const ensured = ensure(plan.candidate.model.slice(plan.server.length + 1));
  if (ensured.ok === "wait") return ensured;
  if (!ensured.ok) {
    pool.unavailableUntil = now + cooldownMs;
    pool.lastError = ensured.reason;
    return { ok: false, fallbackCandidates: plan.fallbackCandidates, reason: ensured.reason };
  }
  pool.up = true;
  pool.unavailableUntil = 0;
  pool.lastError = null;
  return { ok: true, candidate: plan.candidate, server: plan.server };
}
function syncPools(pools, servers, jobs, isLive, colabOnDisk, onDisk) {
  const refOf = (id) => id === COLAB ? null : Object.hasOwn(servers, id) ? servers[id] : void 0;
  for (const [key, pool] of Object.entries(pools)) {
    if (key.includes("@") || refOf(key) === pool.ref) continue;
    delete pools[key];
    if (pool.up) pools[`${key}@${pool.ref}`] = pool;
  }
  for (const { id, ref } of onDisk) if (refOf(id) !== ref) pools[`${id}@${ref}`] ??= { ...emptyPool(ref, true), activeJob: jobs.find((j) => serverIdOf(j) === id && !j.handled && isLive(j))?.job ?? null };
  for (const id of [COLAB, ...Object.keys(servers)]) {
    const ref = refOf(id);
    const retired = `${id}@${ref}`;
    if (!Object.hasOwn(pools, id) && Object.hasOwn(pools, retired)) {
      pools[id] = pools[retired];
      delete pools[retired];
    }
    const pool = pools[id] ??= emptyPool(ref, id === COLAB ? colabOnDisk : onDisk.some((e) => e.id === id && e.ref === ref));
    if (id === COLAB && colabOnDisk) pool.up = true;
  }
  for (const [key, pool] of Object.entries(pools)) {
    const id = key.split("@")[0];
    pool.activeJob = jobs.find((j) => (key === id ? serverIdOf(j) === id : j.job === pool.activeJob) && !j.handled && isLive(j))?.job ?? null;
    pool.waiting = 0;
  }
}
function reapIdle({ pool, running, stop, now = Date.now() }) {
  if (!pool.up || pool.stopRetryAt > now) return { action: "none" };
  if (running > 0) return { action: "kept", reason: "a routine job runs on it" };
  if (pool.waiting > 0) return { action: "kept", reason: "a routine job waits for it" };
  const res = stop();
  if (!res.ok) {
    pool.stopRetryAt = now + STOP_RETRY_MS;
    return { action: "stop-failed", reason: res.reason };
  }
  pool.stopRetryAt = 0;
  pool.up = false;
  pool.activeJob = null;
  pool.starting = null;
  return { action: "stopped" };
}
const why = (e) => escaped((String(e.stderr ?? "").trim().split("\n").at(-1) ?? "").trim() || message(e)).slice(0, 500);
const bridge = (args) => JSON.parse(exec(process.execPath, [BRIDGE, ...args]));
function colabServer(pool, model) {
  let status = {};
  try {
    status = JSON.parse(exec(process.execPath, [COLAB_SERVER, "status"]));
  } catch (e) {
    return { ok: false, reason: `colab model server status not read: ${message(e)}` };
  }
  if (status.up && status.model === model) {
    pool.starting = null;
    return { ok: true };
  }
  if (pool.starting?.process && alive(pool.starting.process)) return { ok: "wait", reason: "the colab model server is starting" };
  const log = join(colabFolder(process.env), "up.log");
  if (pool.starting) {
    pool.starting = null;
    let last = "";
    try {
      last = readFileSync(log, "utf8").trim().split("\n").at(-1) ?? "";
    } catch {
    }
    return { ok: false, reason: `the colab model server did not start: ${escaped(last) || "see its log"}` };
  }
  mkdirSync(colabFolder(process.env), { recursive: true, mode: 448 });
  const out = openSync(log, "w", 384);
  const child = spawn(process.execPath, [COLAB_SERVER, "up", "--model", model], { env: watcherEnv(), detached: true, stdio: ["ignore", out, out], windowsHide: true });
  closeSync(out);
  child.unref();
  const started = child.pid ? startTime(child.pid) : null;
  if (!child.pid || !started) return { ok: false, reason: "the colab model server start did not run" };
  pool.starting = { since: Date.now(), model, process: { pid: child.pid, started } };
  pool.up = true;
  writeFileSync(join(colabFolder(process.env), "up.json"), JSON.stringify(pool.starting.process), { mode: 384 });
  return { ok: "wait", reason: "the colab model server is starting" };
}
function extensionServer(pool, id, ref, model) {
  let status;
  try {
    status = bridge(["status", ref]);
  } catch (e) {
    return { ok: false, reason: `the ${id} model server's status not read: ${why(e)}` };
  }
  if (status["state"] === "up" && status["model"] === model) {
    pool.starting = null;
    return { ok: true };
  }
  if (status["state"] === "starting") {
    pool.up = true;
    pool.starting ??= { since: Date.now() };
    if (Date.now() - pool.starting.since < START_MS) return { ok: "wait", reason: `the ${id} model server is starting` };
    pool.starting = null;
    return { ok: false, reason: `the ${id} model server did not start: it still starts after ${START_MS / 6e4} minutes` };
  }
  const asked = pool.starting;
  pool.starting = null;
  if (asked && (status["state"] === "down" || asked.model === model)) return { ok: false, reason: `the ${id} model server did not start: ${status["state"] === "down" ? "its start ended" : "it serves another model"}` };
  pool.up = true;
  remember(id, ref, true);
  let res;
  try {
    res = bridge(["up", ref, model]);
  } catch (e) {
    return { ok: false, reason: `the ${id} model server did not start: ${why(e)}` };
  }
  if (res["started"] !== true) return { ok: false, reason: `the ${id} model server did not start: ${escaped(String(res["reason"])).slice(0, 500)}` };
  pool.starting = { since: Date.now(), model };
  return { ok: "wait", reason: `the ${id} model server is starting` };
}
function ensureServer(pool, id, model) {
  return pool.ref === null ? colabServer(pool, model) : extensionServer(pool, id, pool.ref, model);
}
function stopServer(id, ref) {
  try {
    if (ref === null) {
      exec(process.execPath, [COLAB_SERVER, "down"]);
      return { ok: true };
    }
    const res = bridge(["down", ref]);
    if (res["stopped"] !== true) return { ok: false, reason: escaped(String(res["reason"])).slice(0, 500) };
    remember(id, ref, false);
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: ref === null ? message(e) : why(e) };
  }
}
export {
  busyServers,
  emptyPool,
  ensureServer,
  hostedCandidates,
  noPools,
  planRoutine,
  provisionRoutine,
  reapIdle,
  serverIdOf,
  serverOf,
  serversUp,
  stopServer,
  syncPools
};
