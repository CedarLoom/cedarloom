import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { compareVersions } from "@cedarloom/hosts/agent/codex";
import { claudeFolder, codexFolder, codexTables, entries, installedList } from "./installed.mjs";
const UNUSED_DAYS = 30;
const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return void 0;
  }
};
const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};
const nameIn = (file, fallback) => {
  try {
    return /^name:\s*["']?([^\s"'](?:[^"'\n]*[^\s"'])?)["']?\s*$/m.exec(readFileSync(file, "utf8").split(/^---\s*$/m)[1] ?? "")?.[1] ?? fallback;
  } catch {
    return fallback;
  }
};
const distinct = (folders) => [...new Map(folders.map((f) => [real(f), f])).values()];
function skillAdvice(scan) {
  const found = [];
  const advise = (text) => found.push(`note ${text}`);
  const claudeDir = claudeFolder();
  const codex = codexFolder();
  const agents = join(homedir(), ".agents");
  const cwd = process.cwd();
  const recordsFile = installedList();
  const records = Object.entries(readJson(recordsFile)?.plugins ?? {}).filter(([, list]) => Array.isArray(list));
  const marketsFile = join(dirname(recordsFile), "known_marketplaces.json");
  const markets = readJson(marketsFile);
  for (const [id] of markets ? records : []) {
    const at = id.lastIndexOf("@"), name = id.slice(0, at), market = id.slice(at + 1);
    const location = markets?.[market]?.installLocation;
    const catalog = location && join(location, ".claude-plugin", "marketplace.json");
    const listed2 = catalog ? readJson(catalog)?.plugins : void 0;
    if (!location) advise(`stale plugin record: ${id} (marketplace ${market} is not in ${marketsFile})`);
    else if (!existsSync(location)) advise(`stale plugin record: ${id} (marketplace ${market}'s folder ${location} is gone)`);
    else if (Array.isArray(listed2) && !listed2.some((p) => p.name === name)) advise(`stale plugin record: ${id} (${catalog} does not list ${name})`);
  }
  for (const [id, list] of records) {
    const gone = list.flatMap((r) => (r.scope === "local" || r.scope === "project") && r.projectPath && !existsSync(r.projectPath) ? [dirname(r.projectPath)] : []);
    if (gone.length) advise(`record bloat: ${id} has ${gone.length} records of project folders that are gone, under ${[...new Set(gone)].slice(0, 3).join(", ")} (${recordsFile})`);
  }
  const enabled = Object.assign({}, ...[join(claudeDir, "settings.json"), join(cwd, ".claude", "settings.json"), join(cwd, ".claude", "settings.local.json")].map((f) => readJson(f)?.enabledPlugins ?? {}));
  const claudePlugins = records.flatMap(([id, list]) => {
    const record = list.find((r) => r.installPath && (r.scope === "user" || r.projectPath === cwd));
    return enabled[id] === true && record?.installPath ? [[id, record.installPath]] : [];
  });
  let tables = /* @__PURE__ */ new Map();
  try {
    tables = codexTables();
  } catch {
  }
  const codexPlugins = [...tables].flatMap(([header, keys]) => {
    const id = /^plugins\."([^"@]+)@([^"]+)"$/.exec(header);
    const cache = id && join(codex, "plugins", "cache", id[2] ?? "", id[1] ?? "");
    const versions = cache && keys["enabled"] !== "false" ? entries(cache).filter((v) => /^\w[\w.+-]*$/.test(v)) : [];
    const version = versions.includes("local") ? "local" : versions.sort(compareVersions).at(-1);
    return cache && version ? [[`${id[1]}@${id[2]}`, join(cache, version)]] : [];
  });
  const byAgent = [
    ["Claude Code", claudePlugins, distinct([join(claudeDir, "skills"), join(cwd, ".claude", "skills")])],
    ["Codex", codexPlugins, distinct([join(agents, "skills"), join(codex, "skills"), join(cwd, ".agents", "skills")])]
  ];
  for (const [agent, plugins, folders] of byAgent) {
    for (const [id, root] of plugins) {
      for (const skill of entries(join(root, "skills")).filter((f) => existsSync(join(root, "skills", f, "SKILL.md")))) {
        for (const folder of folders.filter((f) => existsSync(join(f, skill, "SKILL.md")))) advise(`loaded twice: ${skill} in ${agent}, by plugin ${id} (${join(root, "skills", skill)}) and the folder ${join(folder, skill)}`);
      }
    }
  }
  const lockFile = join(agents, ".skill-lock.json");
  const lock = readJson(lockFile)?.skills ?? {};
  const seen = /* @__PURE__ */ new Set();
  for (const folder of [join(agents, "skills"), join(claudeDir, "skills")]) {
    for (const name of entries(folder)) {
      const path = join(folder, name), target = real(path);
      if (!existsSync(join(path, "SKILL.md")) || seen.has(target)) continue;
      seen.add(target);
      if (!Object.hasOwn(lock, name) && !Object.hasOwn(lock, basename(target))) advise(`no lock entry: ${name} (${path}${target === path ? "" : ` -> ${target}`}, not in ${lockFile}): nothing updates it`);
    }
  }
  if (typeof scan === "string") {
    found.push(`skip use in ${UNUSED_DAYS} days unknown: ${scan}`);
    return found;
  }
  const counted = scan.filter((r) => Number(r["count"]) > 0);
  const used = new Set(counted.map((r) => `${String(r["kind"])}\0${String(r["name"])}`));
  const tools = counted.filter((r) => r["kind"] === "tool").map((r) => String(r["name"]));
  const isUsed = (kind, names) => kind === "mcp" ? names.some((n) => tools.some((t) => t.startsWith(`mcp__${n.replace(/[^A-Za-z0-9_-]/g, "_")}__`))) : names.some((n) => used.has(`${kind}\0${n}`));
  const cutoff = Date.now() - UNUSED_DAYS * 864e5;
  const old = (file) => {
    try {
      return statSync(file).mtimeMs < cutoff;
    } catch {
      return false;
    }
  };
  const items = [];
  for (const [, plugins, folders] of byAgent) {
    for (const folder of folders) {
      for (const skill of entries(folder)) {
        const file = join(folder, skill, "SKILL.md");
        items.push(["skill", [nameIn(file, skill), skill], file, join(folder, skill)]);
      }
    }
    for (const [id, root] of plugins) {
      const name = id.split("@")[0];
      for (const skill of entries(join(root, "skills"))) {
        const file = join(root, "skills", skill, "SKILL.md");
        items.push(["skill", [`${name}:${nameIn(file, skill)}`, skill], file, join(root, "skills", skill)]);
      }
      const listed2 = readJson(join(root, ".claude-plugin", "plugin.json"))?.agents;
      const agentFiles = (listed2 ? [listed2].flat().filter((p) => typeof p === "string").map((p) => join(root, p)) : [join(root, "agents")]).flatMap((p) => p.endsWith(".md") ? [p] : entries(p).filter((f) => f.endsWith(".md")).map((f) => join(p, f)));
      for (const file of agentFiles) items.push(["subagent", [`${name}:${nameIn(file, basename(file, ".md"))}`], file, file]);
    }
  }
  for (const folder of distinct([join(claudeDir, "agents"), join(cwd, ".claude", "agents")])) {
    for (const agent of entries(folder).filter((f) => f.endsWith(".md"))) items.push(["subagent", [nameIn(join(folder, agent), agent.slice(0, -3))], join(folder, agent), join(folder, agent)]);
  }
  const mcpFile = join(cwd, ".mcp.json");
  for (const server of Object.keys(readJson(mcpFile)?.mcpServers ?? {})) items.push(["mcp", [server], mcpFile, `${mcpFile} mcpServers.${server}`]);
  const listed = /* @__PURE__ */ new Set();
  for (const [kind, names, file, entry] of items) {
    const key = `${kind}\0${names[0]}`;
    if (listed.has(key) || !old(file) || isUsed(kind, names)) continue;
    listed.add(key);
    advise(`unused for ${UNUSED_DAYS} days: ${names[0]} (${kind === "mcp" ? "MCP server" : kind}, ${entry})`);
  }
  return found;
}
export {
  UNUSED_DAYS,
  skillAdvice
};
