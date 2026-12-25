import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tomlTables } from "@cedarloom/hosts/agent/codex";
import { HOSTS } from "@cedarloom/hosts/registry";
const claudeFolder = () => HOSTS.claude.stateFolder(process.env);
const codexFolder = () => HOSTS.codex.stateFolder(process.env);
const installedList = () => join(process.env["CLAUDE_CODE_PLUGIN_CACHE_DIR"] || join(claudeFolder(), "plugins"), "installed_plugins.json");
function codexTables() {
  const file = join(codexFolder(), "config.toml");
  try {
    return tomlTables(readFileSync(file, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return /* @__PURE__ */ new Map();
    throw new Error(`${file}: not read: ${e.message}`);
  }
}
const entries = (folder) => {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
};
export {
  claudeFolder,
  codexFolder,
  codexTables,
  entries,
  installedList
};
