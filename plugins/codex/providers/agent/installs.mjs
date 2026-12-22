import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
const PLUGIN = fileURLToPath(new URL("../../", import.meta.url));
const ID = "cedarloom@cedarloom";
const HOOKS = { claude: "hooks/claude-code.json", codex: "hooks/codex.json", antigravity: "hooks.json", opencode: "hooks/opencode.mjs" };
const servesHost = (folder, agent) => existsSync(join(folder, HOOKS[agent]));
const absolute = (p) => typeof p === "string" && isAbsolute(p);
function claudeInstall(env) {
  const dir = env["CLAUDE_CODE_PLUGIN_CACHE_DIR"] || join(env["CLAUDE_CONFIG_DIR"] || join(env["HOME"] || homedir(), ".claude"), "plugins");
  try {
    const list = JSON.parse(readFileSync(join(dir, "installed_plugins.json"), "utf8"));
    return list.plugins?.[ID]?.find((i) => i.scope === "user" && absolute(i.installPath))?.installPath;
  } catch {
    return void 0;
  }
}
function codexInstall(env) {
  const cache = join(env["CODEX_HOME"] || join(env["HOME"] || homedir(), ".codex"), "plugins", "cache", "cedarloom", "cedarloom");
  let versions;
  try {
    versions = readdirSync(cache);
  } catch {
    return void 0;
  }
  const numbers = (v) => /(\d+)\.(\d+)\.(\d+)/.exec(v)?.slice(1).map(Number) ?? [];
  const below = (a, b) => {
    const i = a.findIndex((n, k) => n !== b[k]);
    return i >= 0 && (a[i] ?? 0) < (b[i] ?? 0);
  };
  const newest = versions.filter((v) => numbers(v).length).sort((a, b) => below(numbers(a), numbers(b)) ? -1 : 1).at(-1);
  return newest && join(cache, newest);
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
const versionIn = (folder) => {
  try {
    return JSON.parse(readFileSync(join(folder, "core", "release.json"), "utf8")).version;
  } catch {
    return void 0;
  }
};
function hostPlugin(agent, env = process.env) {
  if (servesHost(PLUGIN, agent)) return PLUGIN;
  const install = agent === "claude" ? claudeInstall(env) : agent === "codex" ? codexInstall(env) : agent === "antigravity" ? agyInstall(env)?.path : void 0;
  const version = versionIn(PLUGIN);
  return install && servesHost(install, agent) && typeof version === "string" && versionIn(install) === version ? install : null;
}
export {
  agyInstall,
  hostPlugin,
  servesHost
};
