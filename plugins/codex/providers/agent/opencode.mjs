import { lstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { servesHost } from "./installs.mjs";
import { isObject, lastJson, reading, text } from "./usage.mjs";
const LIMITS = ["provider.rate-limit", "provider.quota", "provider.free-limit", "provider.go-limit", "provider.model-budget-limit"];
const PROJECT_CONFIG = [".opencode", "opencode.json", "opencode.jsonc"];
const PLUGIN = "cedarloom";
const flags = ({ mode, model, effort }) => [...mode === "auto" || mode === "bypassPermissions" ? ["--auto"] : [], ...model === void 0 ? [] : ["--model", `${model}${effort === void 0 ? "" : `#${effort}`}`]];
const readUsage = () => reading("opencode", "opencode", () => Promise.resolve([{ agent: "opencode", id: "api-keys", active: true, disabled: false, kind: "api-key", status: "ok", age: 0, five: null, seven: null, models: {} }]));
function refuseBranchHooks(branch, main) {
  const there = (path) => {
    try {
      lstatSync(path);
      return true;
    } catch {
      return false;
    }
  };
  const holds = (checkout) => PROJECT_CONFIG.some((name) => there(join(checkout, name)));
  const inTree = ({ commit, lsTree }) => lsTree(commit).split("\0").some((entry) => PROJECT_CONFIG.includes((entry.split("	")[1] ?? "").toLowerCase()));
  for (const [has, what] of [[typeof branch === "string" ? holds(branch) : inTree(branch), "the branch"], [holds(main), "the main checkout"]]) {
    if (has) throw new Error(`${what} has ${PROJECT_CONFIG.join(", ")} or one of them, which OpenCode loads as project config that could run plugins unreviewed in an OpenCode worker or turn its CedarLoom hooks off: start it on another agent`);
  }
}
function configDir(env) {
  const home = env["XDG_CONFIG_HOME"] && isAbsolute(env["XDG_CONFIG_HOME"]) ? env["XDG_CONFIG_HOME"] : join(env["HOME"] || homedir(), ".config");
  return env["OPENCODE_CONFIG_DIR"] || join(home, "opencode");
}
function hooksOff(env) {
  const file = join(configDir(env), "opencode.json");
  let plugins;
  try {
    plugins = JSON.parse(readFileSync(file, "utf8")).plugins;
  } catch {
    plugins = void 0;
  }
  const entries = Array.isArray(plugins) ? plugins.map((e) => isObject(e) ? e["package"] : e) : [];
  const folder = (e) => {
    if (typeof e !== "string" || !/^(\.{0,2}\/|file:\/\/)/.test(e)) return void 0;
    try {
      return resolve(dirname(file), e.startsWith("file://") ? fileURLToPath(e) : e);
    } catch {
      return void 0;
    }
  };
  const ours = (f) => {
    if (f === void 0 || !servesHost(f, "opencode")) return false;
    try {
      return JSON.parse(readFileSync(join(f, "package.json"), "utf8")).name === PLUGIN;
    } catch {
      return false;
    }
  };
  const at = entries.findIndex((e) => ours(folder(e)));
  if (at < 0) return `add the plugin's OpenCode folder to plugins in ${file}: cedarloom setup does`;
  const matches = (p) => p === "*" || p === PLUGIN || p.endsWith(".*") && PLUGIN.startsWith(p.slice(0, -1));
  let on = true;
  for (const e of entries.slice(at + 1)) if (typeof e === "string" && folder(e) === void 0 && matches(e.replace(/^-/, ""))) on = !e.startsWith("-");
  return on ? null : `add "${PLUGIN}" after the last "-" entry that matches it in plugins in ${file}`;
}
const opencode = {
  program: "opencode",
  flags,
  // --archived keeps a worker's sessions out of the user's session lists.
  args: (w, how, text2) => ["run", ...how === "print" ? ["--format", "json"] : [], "--archived", ...flags(w), text2],
  prompt: (text2) => text2,
  // The error record of its last JSON line, of a usage-limit type, with the wait it names (retryAfterMs) where it names one; only
  // this record counts, never the model's own text.
  limitOf: (output, at) => {
    const e = lastJson(output, (v) => v["type"] === "error")?.["error"];
    if (!isObject(e) || !LIMITS.includes(text(e["type"]))) return null;
    const wait = e["retryAfterMs"];
    return { resetsAt: typeof wait === "number" && Number.isFinite(wait) && wait >= 0 ? at + wait : null };
  },
  readUsage,
  refuseBranchHooks,
  refuseHooksOff: () => {
    const fix = hooksOff(process.env);
    if (fix) throw new Error(`an OpenCode worker would run without the CedarLoom hooks, the guard among them: ${fix}`);
  }
};
export {
  configDir,
  hooksOff,
  opencode
};
