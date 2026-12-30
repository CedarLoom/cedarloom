import { readdirSync } from "node:fs";
import { join } from "node:path";
import { HOSTS } from "@cedarloom/hosts/registry";
const claudeFolder = () => HOSTS.claude.stateFolder(process.env);
const codexFolder = () => HOSTS.codex.stateFolder(process.env);
const installedList = () => join(process.env["CLAUDE_CODE_PLUGIN_CACHE_DIR"] || join(claudeFolder(), "plugins"), "installed_plugins.json");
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
  entries,
  installedList
};
