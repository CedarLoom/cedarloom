import {
  codexVersions
} from "./PD5TPPX6.mjs";
import {
  HOSTS,
  PLUGIN_ID,
  claude,
  codex,
  copilot
} from "./4GDXPF6D.mjs";
import {
  PLUGIN
} from "./M6JZVRGM.mjs";

// node_modules/@cedarloom/hosts/src/agent/installs.mjs
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// node_modules/@cedarloom/shared/src/jsonc.mjs
function json(text2) {
  try {
    return JSON.parse(text2);
  } catch {
  }
  const bare = text2.replace(/("(?:\\[^]|[^"\\])*"?)|\/\/[^\n]*|\/\*(?:[^*]|\*(?!\/))*(\*\/)?/g, (all, string, end) => string ?? (all.startsWith("/*") && !end ? all : "")).replace(/("(?:\\[^]|[^"\\])*"?)|,(?=\s*[}\]])/g, "$1");
  try {
    return JSON.parse(bare);
  } catch {
    return void 0;
  }
}

// node_modules/@cedarloom/hosts/src/agent/usage.mjs
import { execFile, spawn } from "node:child_process";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
var CALL_MS = 1e4;
var LIST_MS = 12e3;
var isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var percent = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;
var SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
var sessions = (output, read, form) => output.split("\n").flatMap((line) => {
  let v;
  try {
    v = JSON.parse(line);
  } catch {
    return [];
  }
  const id = isObject(v) ? read(v) : void 0;
  return typeof id === "string" && form.test(id) ? [id] : [];
});
var firstSession = (...of) => sessions(...of)[0] ?? null;
var json2 = (text2, what) => {
  try {
    return JSON.parse(text2);
  } catch {
    throw new Error(`${what} printed no JSON`);
  }
};
var seconds = (v, what) => {
  if (v === void 0 || v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${what} printed an unreadable reset time`);
  return v > 0 ? v * 1e3 : null;
};
var iso = (v, what) => {
  if (v === void 0 || v === null) return null;
  const at = Date.parse(String(v));
  if (Number.isNaN(at)) throw new Error(`${what} printed an unreadable reset time`);
  return at > 0 ? at : null;
};
var blank = () => ({ five: null, seven: null });
var env = () => ({ LC_ALL: "C", HOME: homedir(), PATH: process.env["PATH"] ?? "", ...process.env["CODEX_HOME"] ? { CODEX_HOME: process.env["CODEX_HOME"] } : {} });
var call = async (file, args) => (await promisify(execFile)(file, args, { encoding: "utf8", env: env(), timeout: CALL_MS, killSignal: "SIGKILL", maxBuffer: 16 << 20, windowsHide: true })).stdout;
function converse(file, args, childEnv, name, first, reply) {
  const child = spawn(file, args, { cwd: homedir(), env: childEnv, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}
`);
  const lines = createInterface({ input: child.stdout });
  let timer;
  return new Promise((done, fail) => {
    child.on("error", fail);
    child.stdin.on("error", fail);
    timer = setTimeout(() => fail(new Error(`${name} ran past 10 s`)), CALL_MS);
    child.on("exit", () => fail(new Error(`${name} ended before it answered`)));
    lines.on("line", (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (!isObject(message)) return;
      try {
        const answer = reply(message, send);
        if (answer !== void 0) done(answer);
      } catch (e) {
        fail(e);
      }
    });
    send(first);
  }).finally(() => {
    clearTimeout(timer);
    lines.close();
    child.stdin.destroy();
    child.stdout.destroy();
    child.kill("SIGKILL");
  });
}
var failed = (e, name) => e.code === "ETIMEDOUT" || e.killed ? `${name} ran past 10 s` : e.message.startsWith(name) ? e.message : `${name} failed`;
var unknown = (agent, reader, why) => ({ agent, reader, state: "unknown", why });
async function reading(agent, reader, read) {
  try {
    return { agent, reader, state: "read", accounts: await read() };
  } catch (e) {
    return unknown(agent, reader, failed(e, reader.split(" ")[0]));
  }
}
function lastJson(output, keep) {
  const object = (text2) => {
    let v;
    try {
      v = JSON.parse(text2);
    } catch {
      return null;
    }
    return typeof v === "object" && v !== null && !Array.isArray(v) && keep(v) ? v : null;
  };
  return output.split("\n").map(object).filter((o) => o !== null).at(-1) ?? object(output) ?? void 0;
}
var text = (v) => typeof v === "string" ? v : "";
var TARGETS = ["command", "CommandLine", "pattern", "query", "url", "file_path", "filePath", "path", "Path", "description"];
function toolCall(name, input) {
  const target = isObject(input) ? TARGETS.map((key) => text(input[key])).find(Boolean) ?? (Object.keys(input).length ? JSON.stringify(input) : "") : text(input);
  return target ? `${text(name)}: ${target}` : text(name);
}
var TEXT_PREFIX = "(?:^|\\n)[ \\t\\u2502\\u2503|\\u2022\\u25cf\\u23fa\\u25a0\\u25aa\\u25b8\\u25b9\\u276f\\u203a>!\\u2717\\u2715\\u2716\\u26a0\\u2500-]{0,8}(?:Error:\\s*)?";
var MAX_RESET_MS = 14 * 864e5;
var boundedReset = (resetsAt, at) => resetsAt !== null && Number.isFinite(resetsAt) && resetsAt > at && resetsAt <= at + MAX_RESET_MS ? resetsAt : null;
var MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
var DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
function nextClock(at, hour, minute, half, day) {
  if (hour < 1 || hour > 12 || minute > 59) return null;
  const t = new Date(at);
  t.setHours(hour % 12 + (half.toLowerCase() === "pm" ? 12 : 0), minute, 0, 0);
  const weekday = day === void 0 ? -1 : DAYS.indexOf(day.toLowerCase());
  while (t.getTime() <= at || weekday >= 0 && t.getDay() !== weekday) t.setDate(t.getDate() + 1);
  return t.getTime();
}

// node_modules/@cedarloom/hosts/src/agent/installs.mjs
var servesHost = (folder, agent) => existsSync(join(folder, HOSTS[agent].hookFile));
var absolute = (p) => typeof p === "string" && isAbsolute(p);
function claudeInstall(env2) {
  const dir = env2["CLAUDE_CODE_PLUGIN_CACHE_DIR"] || join(claude.stateFolder(env2), "plugins");
  try {
    const list = JSON.parse(readFileSync(join(dir, "installed_plugins.json"), "utf8"));
    return list.plugins?.[PLUGIN_ID]?.find((i) => i?.scope === "user" && absolute(i.installPath))?.installPath;
  } catch {
    return void 0;
  }
}
function codexInstall(env2) {
  const cache = join(codex.stateFolder(env2), "plugins", "cache", "cedarloom", "cedarloom");
  const [version] = codexVersions(cache);
  return version && join(cache, version);
}
function agyInstall(env2) {
  const listed = spawnSync("agy", ["plugin", "list", "--json"], { env: env2, encoding: "utf8", timeout: 15e3, killSignal: "SIGKILL", windowsHide: true });
  try {
    const plugins = listed.status === 0 ? JSON.parse(listed.stdout) : [];
    const entry = Array.isArray(plugins) ? plugins.find((p) => p?.name === "cedarloom") : void 0;
    return entry && { ...absolute(entry.path) ? { path: entry.path } : {}, enabled: entry.enabled === true };
  } catch {
    return void 0;
  }
}
var openCodeConfigs = (env2) => ["opencode.json", "opencode.jsonc"].map((name) => join(HOSTS.opencode.stateFolder(env2), name));
var openCodeConfig = (env2) => {
  const files = openCodeConfigs(env2);
  return files.findLast((file) => existsSync(file)) ?? files[0];
};
function openCodePlugin(text2, file, env2, serves) {
  const name = "cedarloom", config = json(text2.replace(/^\uFEFF/, ""));
  const list = (key) => {
    const value = isObject(config) ? config[key] : void 0;
    return Array.isArray(value) ? value : [];
  };
  const entries = [
    ...list("plugin").map((e) => Array.isArray(e) && e.length === 2 ? { package: e[0], options: e[1] } : typeof e === "string" ? e : void 0),
    ...list("plugins")
  ];
  const folderOf = (e) => {
    if (!/^(\.{0,2}\/|~\/|file:\/\/)/.test(e)) return void 0;
    try {
      return e.startsWith("~/") ? join(env2["HOME"] || homedir2(), e.slice(2)) : resolve(dirname(file), e.startsWith("file://") ? fileURLToPath(e) : e);
    } catch {
      return void 0;
    }
  };
  const ours = (folder) => {
    if (!serves(folder)) return false;
    try {
      return JSON.parse(readFileSync(join(folder, "package.json"), "utf8")).name === name;
    } catch {
      return false;
    }
  };
  const matches = (p) => p === "*" || p === name || p.endsWith(".*") && name.startsWith(p.slice(0, -1));
  let path, enabled;
  for (const e of entries) {
    const off = typeof e === "string" && e.startsWith("-");
    const target = isObject(e) ? e["options"] === void 0 || isObject(e["options"]) ? e["package"] : void 0 : off ? e.slice(1) : e;
    if (typeof target !== "string") continue;
    const folder = off ? void 0 : folderOf(target);
    if (folder === void 0) {
      if (matches(target)) enabled = !off;
    } else if (ours(folder)) {
      path ??= folder;
      enabled = true;
    }
  }
  return { path, enabled };
}
function openCodeInstall(env2, serves = (folder) => servesHost(folder, "opencode")) {
  let found, on;
  for (const file of openCodeConfigs(env2)) {
    let text2;
    try {
      text2 = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const { path, enabled } = openCodePlugin(text2, file, env2, serves);
    if (path !== void 0) found ??= { path, file };
    on = enabled ?? on;
  }
  return found && { ...found, enabled: on === true };
}
var versionIn = (folder) => {
  try {
    return JSON.parse(readFileSync(join(folder, "release.json"), "utf8")).version;
  } catch {
    return void 0;
  }
};
function hostPlugin(agent, env2 = process.env) {
  if (servesHost(PLUGIN, agent)) return PLUGIN;
  const install = agent === "claude" ? claudeInstall(env2) : agent === "codex" ? codexInstall(env2) : agent === "antigravity" ? agyInstall(env2)?.path : agent === "copilot" ? join(copilot.stateFolder(env2), "installed-plugins", "cedarloom", "cedarloom") : void 0;
  const version = versionIn(PLUGIN);
  return install && servesHost(install, agent) && typeof version === "string" && versionIn(install) === version ? install : null;
}

export {
  LIST_MS,
  isObject,
  percent,
  SESSION_ID,
  sessions,
  firstSession,
  json2 as json,
  seconds,
  iso,
  blank,
  env,
  call,
  converse,
  unknown,
  reading,
  lastJson,
  text,
  toolCall,
  TEXT_PREFIX,
  boundedReset,
  MONTHS,
  nextClock,
  servesHost,
  agyInstall,
  openCodeConfig,
  openCodePlugin,
  openCodeInstall,
  hostPlugin
};
