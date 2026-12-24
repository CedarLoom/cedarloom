import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HOSTS, isAgent } from "@cedarloom/hosts/registry";
import { claudeFolder, entries } from "./installed.mjs";
const MEMORY_LINES = 200;
const MEMORY_BYTES = 25e3;
function memoryAdvice(scan) {
  const projects = join(claudeFolder(), "projects");
  const repos = /* @__PURE__ */ new Map();
  for (const r of typeof scan === "string" ? [] : scan) if (isAgent(r["agent"]) && HOSTS[r["agent"]].projectFolders && typeof r["repo"] === "string") repos.set(String(r["project"]), (repos.get(String(r["project"])) ?? /* @__PURE__ */ new Set()).add(r["repo"]));
  return entries(projects).flatMap((folder) => {
    const file = join(projects, folder, "memory", "MEMORY.md");
    let bytes;
    try {
      bytes = readFileSync(file);
    } catch {
      return [];
    }
    const newlines = (b) => b.filter((c) => c === 10).length;
    let end = 0;
    for (let n = 0; n < MEMORY_LINES && end < bytes.length; n++) end = bytes.indexOf(10, end) + 1 || bytes.length;
    const loaded = Math.min(end, MEMORY_BYTES);
    if (loaded >= bytes.length) return [];
    const lines = newlines(bytes) + (bytes.at(-1) === 10 ? 0 : 1);
    const named = repos.get(folder), label = named?.size === 1 ? [...named][0] : folder;
    return [`note auto memory does not fully load: ${label} (${file}): ${lines - newlines(bytes.subarray(0, loaded))} of ${lines} lines (${bytes.length - loaded} of ${bytes.length} bytes) pass Claude Code's limit of ${MEMORY_LINES} lines or 25 KB and do not load at session start`];
  });
}
export {
  memoryAdvice
};
