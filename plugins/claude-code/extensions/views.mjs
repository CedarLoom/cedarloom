import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withLockAsync } from "../core/lock.mjs";
import { stateFolder } from "../core/state.mjs";
import { escaped } from "../core/policy.mjs";
import { ID, isObject, NAME } from "./manifest.mjs";
import { runExtensionCommand } from "./run.mjs";
import { approvalOf, MAX_JSON_FILE_BYTES, readRegularJsonFile, storeLock, verifyStoreDir } from "./verify.mjs";
const MINUTE = 6e4;
const MAX_KEPT_BYTES = 5 * MAX_JSON_FILE_BYTES;
const VIEW_LOCK_WAIT_MS = 45e3;
const storeOf = (env) => join(stateFolder(env), "extensions");
const keptFolder = (env, id) => join(stateFolder(env), "extension-views", id);
const keptFile = (env, id, view) => join(keptFolder(env, id), `${view}.json`);
const own = (o, key) => isObject(o) && Object.hasOwn(o, key) ? o[key] : void 0;
const reason = (e) => e instanceof Error ? e.message : String(e);
function viewsOf(env, id) {
  const store = storeOf(env);
  if (!verifyStoreDir(store)) return [];
  const views = own(own(own(readRegularJsonFile(join(store, "extensions.json"), "extensions.json"), id), "manifest"), "views");
  return Array.isArray(views) ? views.filter((v) => typeof own(v, "name") === "string" && NAME.test(own(v, "name")) && typeof own(v, "command") === "string") : [];
}
function readKept(file) {
  try {
    const kept = readRegularJsonFile(file, file, MAX_KEPT_BYTES);
    return typeof own(kept, "at") === "string" && typeof own(kept, "approval") === "string" ? kept : null;
  } catch {
    return null;
  }
}
const fresh = (kept, now, limit) => {
  const age = now - Date.parse(kept.at);
  return age >= 0 && age < limit;
};
function keep(file, approval, run) {
  let text = `${JSON.stringify({ ...run, approval })}
`;
  if (Buffer.byteLength(text) > MAX_KEPT_BYTES) text = `${JSON.stringify({ at: run.at, error: "output too large to keep", approval })}
`;
  mkdirSync(join(file, ".."), { recursive: true, mode: 448 });
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, text, { flag: "wx", mode: 384 });
    renameSync(tmp, file);
  } finally {
    rmSync(tmp, { force: true });
  }
}
async function runView(env, realStore, id, view, now, wait, warn) {
  return withLockAsync(storeLock(realStore), async () => {
    const approval = approvalOf(id, env);
    const at = new Date(now).toISOString();
    let run;
    try {
      run = { at, data: await runExtensionCommand(realStore, id, view.command, { env }) };
    } catch (e) {
      run = { at, error: reason(e) };
    }
    if (view.refresh !== void 0 && approval !== null) {
      try {
        keep(keptFile(env, id, view.name), approval, run);
      } catch (e) {
        warn(`extension ${id} view ${view.name}: its output not kept: ${reason(e)}`);
      }
    }
    return run;
  }, wait);
}
const started = /* @__PURE__ */ new Map();
async function refreshViews(env, now, log, until) {
  const realStore = verifyStoreDir(storeOf(env));
  if (!realStore) return;
  const records = readRegularJsonFile(join(realStore, "extensions.json"), "extensions.json");
  const due = [];
  for (const id of isObject(records) ? Object.keys(records).filter((key) => ID.test(key)).sort() : []) {
    const approval = approvalOf(id, env);
    if (approval === null) continue;
    for (const view of viewsOf(env, id).filter((v) => typeof v.refresh === "number")) {
      const kept = readKept(keptFile(env, id, view.name));
      const current = kept !== null && kept.approval === approval;
      if (current && fresh(kept, now, view.refresh * MINUTE)) continue;
      due.push({ id, view, last: Math.max(current ? Date.parse(kept.at) : -Infinity, started.get(`${id}/${view.name}`) ?? -Infinity) });
    }
  }
  for (const { id, view } of due.sort((a, b) => a.last - b.last)) {
    if (Date.now() >= until) return;
    let run;
    try {
      run = await runView(env, realStore, id, view, now, 0, log);
    } catch (e) {
      log(`extension views not refreshed: ${reason(e)}`);
      return;
    }
    started.set(`${id}/${view.name}`, now);
    if ("error" in run) log(`extension ${id} view ${view.name} not refreshed: ${run.error}`);
  }
}
async function viewData(env, id, view, now, warn) {
  const declared = viewsOf(env, id).find((v) => v.name === view);
  if (declared === void 0) throw new Error(`${escaped(id)} has no view ${escaped(view)}`);
  const approval = approvalOf(id, env);
  if (declared.refresh !== void 0 && approval !== null) {
    const kept = readKept(keptFile(env, id, view));
    if (kept !== null && "data" in kept && kept.approval === approval && fresh(kept, now, 2 * declared.refresh * MINUTE)) return kept.data;
  }
  const realStore = verifyStoreDir(storeOf(env));
  if (realStore === null) return runExtensionCommand(storeOf(env), id, declared.command, { env });
  const run = await runView(env, realStore, id, declared, now, VIEW_LOCK_WAIT_MS, (line) => warn(`warning: ${escaped(line)}`));
  if ("error" in run) throw new Error(run.error);
  return run.data;
}
const hasKeptViews = (env, id) => existsSync(keptFolder(env, id));
const forgetViews = (env, id) => rmSync(keptFolder(env, id), { recursive: true, force: true });
export {
  forgetViews,
  hasKeptViews,
  refreshViews,
  viewData
};
