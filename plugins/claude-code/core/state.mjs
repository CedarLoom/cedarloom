import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
const stateFolder = (env = process.env) => {
  const set = env["XDG_STATE_HOME"];
  return join(set && isAbsolute(set) ? set : join(env["HOME"] || homedir(), ".local", "state"), "cedarloom");
};
const configHome = (env = process.env) => env["XDG_CONFIG_HOME"] && isAbsolute(env["XDG_CONFIG_HOME"]) ? env["XDG_CONFIG_HOME"] : join(env["HOME"] || homedir(), ".config");
const userFolder = (env = process.env) => join(configHome(env), "cedarloom");
const ownerFiles = (env = process.env) => [join(userFolder(env), "cedarloom.json"), join(stateFolder(env), "watcher", "overrides.json")];
const ownerFolders = (env = process.env) => [join(userFolder(env), "flows"), join(stateFolder(env), "extensions")];
const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
};
const isDir = (path) => {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
};
function realFolders(first) {
  const seen = /* @__PURE__ */ new Set([real(first)]);
  const folders = [];
  const add = (parts) => {
    if (!parts.every(isDir)) return;
    const leaf = parts.at(-1);
    const path = real(leaf);
    if (path === null || seen.has(path)) return;
    seen.add(path);
    folders.push(leaf);
  };
  return { folders, add };
}
const jobChains = (env, sub) => {
  const jobs = join(stateFolder(env), "session", "plain");
  let ids = [];
  try {
    ids = readdirSync(jobs).sort();
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  return ids.map((id) => [join(jobs, id), ...sub.map((_, i) => join(jobs, id, ...sub.slice(0, i + 1)))]);
};
const claudeProjects = (env = process.env, platform = process.platform) => {
  const home = env["HOME"] || homedir();
  const config = join(env["CLAUDE_CONFIG_DIR"] || join(home, ".claude"), "projects");
  const { folders, add } = realFolders(config);
  for (const chain of jobChains(env, ["home", ".claude", "projects"])) add(chain);
  const xdgData = env["XDG_DATA_HOME"];
  const cswapRoots = [
    ...platform === "linux" ? [join(xdgData && isAbsolute(xdgData) ? xdgData : join(home, ".local", "share"), "claude-swap", "sessions")] : [],
    join(home, ".claude-swap-backup", "sessions")
  ];
  for (const root of cswapRoots) {
    let profiles = [];
    try {
      profiles = readdirSync(root).sort();
    } catch (e) {
      if (!["ENOENT", "ENOTDIR", "EACCES", "EPERM", "ELOOP"].includes(e.code ?? "")) throw e;
    }
    for (const profile of profiles) add([root, join(root, profile), join(root, profile, "projects")]);
  }
  return [config, ...folders];
};
const codexSessions = (env = process.env) => {
  const config = join(env["CODEX_HOME"] || join(env["HOME"] || homedir(), ".codex"), "sessions");
  const { folders, add } = realFolders(config);
  for (const chain of jobChains(env, ["home", ".codex", "sessions"])) add(chain);
  return [config, ...folders];
};
const antigravityFolders = (env = process.env) => {
  const config = join(env["HOME"] || homedir(), ".gemini", "antigravity-cli");
  const { folders, add } = realFolders(config);
  for (const chain of jobChains(env, ["home", ".gemini", "antigravity-cli"])) add(chain);
  return [config, ...folders];
};
export {
  antigravityFolders,
  claudeProjects,
  codexSessions,
  configHome,
  ownerFiles,
  ownerFolders,
  stateFolder,
  userFolder
};
