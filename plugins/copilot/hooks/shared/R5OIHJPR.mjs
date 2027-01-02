import {
  codexVersions
} from "./PD5TPPX6.mjs";
import {
  isObject
} from "./7DLZ5W4G.mjs";
import {
  HOSTS,
  PLUGIN_ID,
  claude,
  codex,
  copilot,
  json
} from "./P563DZFK.mjs";
import {
  PLUGIN
} from "./M6JZVRGM.mjs";

// node_modules/@cedarloom/hosts/src/agent/installs.mjs
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
var servesHost = (folder, agent) => existsSync(join(folder, HOSTS[agent].hookFile));
var absolute = (p) => typeof p === "string" && isAbsolute(p);
function claudeInstall(env) {
  const dir = env["CLAUDE_CODE_PLUGIN_CACHE_DIR"] || join(claude.stateFolder(env), "plugins");
  try {
    const list = JSON.parse(readFileSync(join(dir, "installed_plugins.json"), "utf8"));
    return list.plugins?.[PLUGIN_ID]?.find((i) => i?.scope === "user" && absolute(i.installPath))?.installPath;
  } catch {
    return void 0;
  }
}
function codexInstall(env) {
  const cache = join(codex.stateFolder(env), "plugins", "cache", "cedarloom", "cedarloom");
  const [version] = codexVersions(cache);
  return version && join(cache, version);
}
function agyInstall(env) {
  const listed = spawnSync("agy", ["plugin", "list", "--json"], { env, encoding: "utf8", timeout: 15e3, killSignal: "SIGKILL", windowsHide: true });
  try {
    const plugins = listed.status === 0 ? JSON.parse(listed.stdout) : [];
    const entry = Array.isArray(plugins) ? plugins.find((p) => p?.name === "cedarloom") : void 0;
    return entry && { ...absolute(entry.path) ? { path: entry.path } : {}, enabled: entry.enabled === true };
  } catch {
    return void 0;
  }
}
var openCodeConfigs = (env) => ["opencode.json", "opencode.jsonc"].map((name) => join(HOSTS.opencode.stateFolder(env), name));
var openCodeConfig = (env) => {
  const files = openCodeConfigs(env);
  return files.findLast((file) => existsSync(file)) ?? files[0];
};
function openCodePlugin(text, file, env, serves) {
  const name = "cedarloom", config = json(text.replace(/^\uFEFF/, ""));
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
      return e.startsWith("~/") ? join(env["HOME"] || homedir(), e.slice(2)) : resolve(dirname(file), e.startsWith("file://") ? fileURLToPath(e) : e);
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
function openCodeInstall(env, serves = (folder) => servesHost(folder, "opencode")) {
  let found, on;
  for (const file of openCodeConfigs(env)) {
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const { path, enabled } = openCodePlugin(text, file, env, serves);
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
function hostPlugin(agent, env = process.env) {
  if (servesHost(PLUGIN, agent)) return PLUGIN;
  const install = agent === "claude" ? claudeInstall(env) : agent === "codex" ? codexInstall(env) : agent === "antigravity" ? agyInstall(env)?.path : agent === "copilot" ? join(copilot.stateFolder(env), "installed-plugins", "cedarloom", "cedarloom") : void 0;
  const version = versionIn(PLUGIN);
  return install && servesHost(install, agent) && typeof version === "string" && versionIn(install) === version ? install : null;
}

export {
  servesHost,
  agyInstall,
  openCodeConfig,
  openCodePlugin,
  openCodeInstall,
  hostPlugin
};
