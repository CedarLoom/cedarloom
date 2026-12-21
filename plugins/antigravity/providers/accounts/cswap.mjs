import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { program } from "../../core/git.mjs";
import { counted } from "../../shared/account-usage.mjs";
import { call, env, failed, iso, isObject, json, line, percent, unknown } from "../agent/usage.mjs";
const CHECK_MS = 5e3;
const WEEK_HOURS = 7 * 24;
const CSWAP_ACCOUNT = /^[1-9]\d*$/;
function cswapAccount(value) {
  if (!CSWAP_ACCOUNT.test(value)) throw new Error("usage: --account must be a positive account number");
  return value;
}
function parseCswapConfig(text) {
  const doc = json(text, "cswap config");
  const settings = isObject(doc) && doc["schemaVersion"] === 1 && Array.isArray(doc["settings"]) ? doc["settings"] : null;
  if (!settings) throw new Error("cswap config printed no settings of schemaVersion 1");
  const value = (key) => settings.find((s) => isObject(s) && s["key"] === key)?.["value"];
  const threshold = value("autoswitch.threshold"), weekly = value("autoswitch.weeklyThreshold") ?? null;
  if (!line(threshold) || !(weekly === null || line(weekly))) throw new Error("cswap config printed no autoswitch.threshold or weeklyThreshold from 1 to 100");
  return { threshold, weeklyThreshold: weekly };
}
function parseCswap(text, cswapLines) {
  const doc = json(text, "cswap");
  if (!isObject(doc) || doc["schemaVersion"] !== 1) throw new Error("cswap printed another schemaVersion than 1");
  const accounts = doc["accounts"];
  if (!Array.isArray(accounts)) throw new Error("cswap printed no accounts");
  const window = (w) => {
    if (w === void 0 || w === null) return null;
    if (!isObject(w) || !percent(w["pct"])) throw new Error("cswap printed a window without a percentage");
    return { pct: w["pct"], resetsAt: iso(w["resetsAt"], "cswap") };
  };
  return accounts.map((a) => {
    if (!isObject(a) || !Number.isSafeInteger(a["number"]) || typeof a["active"] !== "boolean" || typeof a["usageStatus"] !== "string") throw new Error("cswap printed an account without number, active or usageStatus");
    const age = a["usageAgeSeconds"];
    const usage = isObject(a["usage"]) ? a["usage"] : {};
    const models = {};
    for (const s of Array.isArray(usage["scoped"]) ? usage["scoped"] : []) {
      if (!isObject(s) || typeof s["name"] !== "string") throw new Error("cswap printed a model window without a name");
      models[s["name"].toLowerCase()] = { five: null, seven: window(s) };
    }
    const own = a["threshold"];
    if (own !== void 0 && !line(own)) throw Object.assign(new Error(`cswap printed account ${String(a["number"])} with a threshold outside 1 to 100`), { lines: true });
    const fiveHour = own ?? cswapLines.threshold;
    const alias = a["alias"];
    const account = { agent: "claude", id: String(a["number"]), ...typeof alias === "string" && alias !== "" && !alias.includes("@") ? { name: alias } : {}, active: a["active"], disabled: a["disabled"] === true, ...a["usageStatus"] === "api_key" ? { kind: "api-key" } : {}, status: a["usageStatus"], age: typeof age === "number" && Number.isFinite(age) && age >= 0 ? age : Infinity, five: window(usage["fiveHour"]), seven: window(usage["sevenDay"]), models, lines: { fiveHour, weekly: cswapLines.weeklyThreshold ?? fiveHour } };
    if (account.status === "ok" && (!account.five || !account.seven)) throw new Error(`cswap printed account ${account.id} as ok without its 5-hour and 7-day windows`);
    return account;
  });
}
function cswapRoom(listText, configText) {
  const accounts = parseCswap(listText, parseCswapConfig(configText));
  const on = counted(accounts).filter((a) => !a.disabled);
  const weekly = (a) => a.lines?.weekly ?? 0;
  const room = [`${on.filter((a) => (a.five?.pct ?? 100) < (a.lines?.fiveHour ?? 0) && (a.seven?.pct ?? 100) < weekly(a)).length} of ${accounts.length} under the lines`];
  for (const group of [...new Set(on.flatMap((a) => Object.keys(a.models)))]) room.push(`${group} ${on.filter((a) => (a.models[group]?.seven?.pct ?? 100) < weekly(a)).length} of ${accounts.length} under the line`);
  return { accounts: accounts.length, room };
}
async function read(agentName) {
  if (agentName !== "claude") return unknown(agentName, "cswap", "cswap supports claude only");
  const file = program("cswap");
  if (!file) return unknown("claude", "cswap", "cswap is not on PATH");
  const held = (e) => ({ agent: "claude", reader: "cswap", state: "unknown", why: `its lines unreadable: ${failed(e, "cswap")}`, hold: true });
  const [config, list] = await Promise.allSettled([call(file, ["config", "list", "--json"]), call(file, ["list", "--json"])]);
  let cswapLines;
  try {
    if (config.status === "rejected") throw config.reason;
    cswapLines = parseCswapConfig(config.value);
  } catch (e) {
    return held(e);
  }
  try {
    if (list.status === "rejected") throw list.reason;
    return { agent: "claude", reader: "cswap", state: "read", accounts: parseCswap(list.value, cswapLines) };
  } catch (e) {
    return e.lines ? held(e) : unknown("claude", "cswap", failed(e, "cswap"));
  }
}
async function check(agentName) {
  if (agentName !== "claude") return { provider: "cswap", state: "skipped", text: "cswap supports claude only" };
  const file = program("cswap");
  if (!file) return { provider: "cswap", state: "skipped", text: "cswap is not on the PATH" };
  let stdout;
  try {
    stdout = (await promisify(execFile)(file, ["list", "--json"], { encoding: "utf8", env: env(), timeout: CHECK_MS, killSignal: "SIGKILL", maxBuffer: 16 << 20, windowsHide: true })).stdout;
  } catch (e) {
    const err = e;
    if (err.code === "ETIMEDOUT" || err.killed) return { provider: "cswap", state: "failed", text: "cswap list --json ran past 5 s" };
    return { provider: "cswap", state: "failed", text: typeof err.code === "number" ? `cswap list --json failed with exit status ${err.code}` : "cswap list --json failed" };
  }
  let listed;
  try {
    const doc = JSON.parse(stdout);
    listed = isObject(doc) ? doc["accounts"] : void 0;
  } catch {
  }
  if (!Array.isArray(listed)) return { provider: "cswap", state: "failed", text: "cswap list --json printed no accounts" };
  const accounts = listed.filter((a) => isObject(a) && Number.isSafeInteger(a["number"]) && typeof a["usageStatus"] === "string").map((a) => ({ id: String(a["number"]), status: a["usageStatus"] }));
  return { provider: "cswap", state: "read", accounts };
}
function pick(usage, options) {
  if (usage.state !== "read" || usage.agent !== "claude" || usage.reader !== "cswap") return null;
  const now = options?.now ?? Date.now();
  const modelKey = options?.model?.toLowerCase();
  const effectivePct = (w) => w.resetsAt !== null && w.resetsAt <= now ? 0 : w.pct;
  const candidates = [];
  for (const a of counted(usage.accounts)) {
    if (!CSWAP_ACCOUNT.test(a.id) || a.held || !a.active && a.disabled || !a.five || !a.seven) continue;
    const lines = a.lines ?? options?.lines;
    if (!lines) continue;
    const fivePct = effectivePct(a.five);
    if (fivePct >= lines.fiveHour) continue;
    const sevenPct = effectivePct(a.seven);
    if (sevenPct >= lines.weekly) continue;
    const modelSeven = modelKey ? a.models[modelKey]?.seven ?? null : null;
    const modelPct = modelSeven ? effectivePct(modelSeven) : -1;
    if (modelSeven && modelPct >= lines.weekly) continue;
    const tighter = modelSeven && modelPct > sevenPct ? modelSeven : a.seven;
    const weeklyRoom = lines.weekly - effectivePct(tighter);
    const hours = tighter.resetsAt !== null && tighter.resetsAt > now ? Math.max(1, (tighter.resetsAt - now) / 36e5) : WEEK_HOURS;
    const busy = Math.max(0, options?.running?.[a.id] ?? 0);
    candidates.push({
      account: a,
      score: weeklyRoom / hours / (1 + busy),
      fiveRoom: lines.fiveHour - fivePct,
      slot: Number(a.id)
    });
  }
  candidates.sort((x, y) => y.score - x.score || y.fiveRoom - x.fiveRoom || x.slot - y.slot);
  const best = candidates[0]?.account;
  return best ? { id: best.id, active: best.active } : null;
}
function wrap(account, args, path) {
  const id = cswapAccount(account);
  const file = program("cswap", path);
  if (!file) throw new Error("cswap is in no absolute folder of PATH");
  return { file, args: ["run", id, "--require-session", "--", ...args] };
}
const cswap = {
  name: "cswap",
  agents: ["claude"],
  read,
  check,
  pick,
  wrap
};
export {
  CSWAP_ACCOUNT,
  cswap,
  cswapAccount,
  cswapRoom,
  parseCswap,
  parseCswapConfig
};
