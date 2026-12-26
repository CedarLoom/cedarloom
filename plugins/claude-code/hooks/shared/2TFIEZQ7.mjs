import {
  codexVersions
} from "./PD5TPPX6.mjs";
import {
  HOSTS,
  PLUGIN_ID,
  claude,
  codex,
  copilot
} from "./W2YTSWMK.mjs";
import {
  PLUGIN
} from "./M6JZVRGM.mjs";

// node_modules/@cedarloom/hosts/src/agent/installs.mjs
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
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
  hostPlugin
};
