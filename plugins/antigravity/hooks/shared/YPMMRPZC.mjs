import {
  redact
} from "./IW64JJB3.mjs";
import {
  printableJson,
  program
} from "./UP6NEXYC.mjs";
import {
  writeFileAtomic
} from "./MC5BHU3C.mjs";
import {
  codexVersions
} from "./PD5TPPX6.mjs";
import {
  HOSTS
} from "./ZLIQFLE2.mjs";
import {
  stateFolder
} from "./XNUNK6ZS.mjs";
import "./M6JZVRGM.mjs";

// node_modules/@cedarloom/monitor/src/inventory.mjs
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync as readFileSync3, realpathSync as realpathSync3, utimesSync } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { join as join8, sep as sep2 } from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";
import { parseArgs } from "node:util";

// node_modules/@cedarloom/shared/src/help.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
function help(url, args, more = "") {
  if (args[0] !== "--help") return false;
  const lines2 = readFileSync(fileURLToPath(url), "utf8").split(/\r?\n/);
  const head = lines2.slice(lines2[0]?.startsWith("#!") ? 1 : 0);
  const end = head.findIndex((line) => !line.startsWith("//"));
  const comment = head.slice(0, end < 0 ? head.length : end).map((line) => line.replace(/^\/\/ ?/, ""));
  process.stdout.write(`${[...comment, more].filter(Boolean).join("\n")}
`);
  return true;
}

// node_modules/@cedarloom/monitor/src/inventory/antigravity.mjs
import { readdirSync as readdirSync3 } from "node:fs";
import { join as join3 } from "node:path";

// node_modules/@cedarloom/monitor/src/inventory/items.mjs
import { lstatSync, readdirSync as readdirSync2, realpathSync as realpathSync2, statSync as statSync2 } from "node:fs";
import { basename, dirname as dirname2, join as join2, resolve, sep } from "node:path";

// node_modules/@cedarloom/shared/src/front-matter.mjs
import { isMap, isNode, isScalar, isSeq, LineCounter, parseDocument, visit } from "yaml";
var FRONT_MATTER = /^---\n(?:---(?:\n|$)|([\s\S]*?)\n---(?:\n|$))/;
var record = () => /* @__PURE__ */ Object.create(null);
function readFrontMatter(text3) {
  const match = FRONT_MATTER.exec(text3.replace(/\r\n/g, "\n"));
  if (!match) return { error: "front matter missing", line: null };
  const lineCounter = new LineCounter();
  const doc2 = parseDocument(match[1] ?? "", { lineCounter, uniqueKeys: true });
  const fail = (message, offset) => {
    const keys = isMap(doc2.contents) ? doc2.contents.items.flatMap(({ key }) => isScalar(key) && key.range && key.range[0] <= offset ? [key.range[0]] : []) : [];
    return { error: `front matter: ${message}`, line: lineCounter.linePos(keys.at(-1) ?? offset).line + 1 };
  };
  const problem = doc2.errors[0] ?? doc2.warnings[0];
  if (problem) return fail((problem.message.split("\n")[0] ?? "").replace(/ at line \d+, column \d+:?$/, ""), problem.pos[0]);
  let alias;
  visit(doc2, { Alias(_key, node) {
    alias = node.range?.[0] ?? 0;
    return visit.BREAK;
  } });
  if (alias !== void 0) return fail("an alias is not supported", alias);
  const fm = { data: record(), lines: record(), written: record() };
  if (doc2.contents === null) return fm;
  if (!isMap(doc2.contents)) return fail('is not a map of "key: value"', doc2.contents.range?.[0] ?? 0);
  for (const { key, value } of doc2.contents.items) {
    if (!isScalar(key) || typeof key.value !== "string") return fail("a key is not a string", isScalar(key) ? key.range?.[0] ?? 0 : 0);
    const at = key.range?.[0] ?? 0;
    try {
      fm.data[key.value] = isNode(value) ? value.toJS(doc2) : null;
    } catch (e) {
      return fail(e.message, at);
    }
    fm.lines[key.value] = lineCounter.linePos(at).line + 1;
    fm.written[key.value] = isScalar(value) ? value.type ?? "PLAIN" : isMap(value) ? "MAP" : isSeq(value) ? "SEQ" : "PLAIN";
  }
  return fm;
}

// node_modules/@cedarloom/shared/src/skills.mjs
import { readFileSync as readFileSync2, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
var MAX_SKILL_BYTES = 256 * 1024;
function readText(path) {
  try {
    return readFileSync2(path, "utf8");
  } catch (error) {
    const code = error.code;
    if (code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR" || code === "EACCES") return null;
    throw error;
  }
}

// node_modules/@cedarloom/monitor/src/inventory/items.mjs
var isDoc = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var doc = (v) => isDoc(v) ? v : {};
var list = (v) => Array.isArray(v) ? v : v === void 0 || v === null ? [] : [v];
var UNNAMED = "(unnamed)";
var NAME = /^(?:@[\w.-]{1,60}\/)?\w[\w.-]{0,79}(?: \w[\w.-]{0,39}){0,3}$/;
var RUN = /(?=[A-Za-z]{0,80}\d)[A-Za-z\d]{24}/;
var AFTER_SCHEME = /\b(?:bearer|basic|token) [\w.-]{16,}/i;
var name = (v) => typeof v === "string" && NAME.test(v) && redact(v) === v && !AFTER_SCHEME.test(v) && !RUN.test(v) ? v : UNNAMED;
var version = (v) => (typeof v === "number" || typeof v === "string") && /^(?:v?\d[\w.+-]{0,63}|[0-9a-f]{7,40})$/.test(String(v)) ? String(v) : null;
var model = (v) => typeof v === "string" && v.length <= 100 && /^\w[\w.:-]*(?:\/[\w.:-]+){0,2}(?:\[1m\])?$/.test(v) && !v.includes("arn:") && redact(v) === v ? v : null;
var effort = (v) => typeof v === "string" && /^[a-z]{1,10}$/.test(v) ? v : null;
var items = () => ({ plugins: [], skills: [], agents: [], hooks: [], mcp_servers: [], model: null, effort: null, unread: [], read: 0 });
var LIMIT = 1024 * 1024;
var TOTAL = 4 * LIMIT;
function text(file, limit = LIMIT) {
  try {
    const found = statSync2(file, { throwIfNoEntry: false });
    return found?.isFile() && found.size <= limit ? readText(file) : null;
  } catch {
    return null;
  }
}
function config(into, file, what, limit) {
  const found = limit === void 0 && into.read >= TOTAL ? null : text(file, limit);
  if (limit === void 0) into.read += found?.length ?? 0;
  let there = found === null;
  if (there) try {
    there = lstatSync(file, { throwIfNoEntry: false }) !== void 0;
  } catch {
    there = false;
  }
  if (there) into.unread.push(what);
  return found;
}
function plainJson(source) {
  const out = [];
  let last = -1;
  for (let i = 0; i < source.length; ) {
    const c = source[i];
    if (source.startsWith("//", i)) {
      const end2 = source.indexOf("\n", i);
      i = end2 < 0 ? source.length : end2;
      continue;
    }
    if (source.startsWith("/*", i)) {
      const end2 = source.indexOf("*/", i + 2);
      i = end2 < 0 ? source.length : end2 + 2;
      continue;
    }
    let end = i + 1;
    if (c === '"') {
      while (end < source.length && source[end] !== '"') end += source[end] === "\\" ? 2 : 1;
      end++;
    }
    if ((c === "}" || c === "]") && out[last] === ",") out[last] = "";
    if (!/\s/.test(c)) last = out.length;
    out.push(source.slice(i, end));
    i = end;
  }
  return out.join("");
}
function json(into, file, what, { parse: parse2 = JSON.parse, limit } = {}) {
  const source = config(into, file, what, limit);
  if (source === null || source.trim() === "") return {};
  try {
    return doc(parse2(source));
  } catch {
    into.unread.push(what);
    return {};
  }
}
var entries = (dir) => {
  try {
    return readdirSync2(dir).filter((n) => !n.startsWith(".")).sort();
  } catch {
    return [];
  }
};
function fields(source) {
  const own = [];
  let taken = false;
  for (const line of (FRONT_MATTER.exec(source.replace(/\r\n/g, "\n"))?.[1] ?? "").split("\n")) {
    if (!/^\s/.test(line)) taken = /^(?:name|version|metadata):/.test(line);
    if (taken) own.push(line);
  }
  const block = own.join("\n");
  const fm = block.length > 4096 ? {} : readFrontMatter(`---
${block}
---
`);
  return "data" in fm ? doc(fm.data) : {};
}
function skills(into, dir, source, plugin = null, ofPlugin = null) {
  const own = text(join2(dir, "SKILL.md"));
  for (const [folder2, found] of own === null ? entries(dir).map((n) => [n, text(join2(dir, n, "SKILL.md"))]) : [[basename(dir), own]]) {
    if (found === null) continue;
    const fm = fields(found);
    into.skills.push({ name: name(typeof fm["name"] === "string" ? fm["name"] : folder2), source, plugin, version: version(fm["version"] ?? doc(fm["metadata"])["version"]) ?? ofPlugin });
  }
}
function agents(into, dir, source, plugin = null, { extension = ".md", named: named2 = false } = {}) {
  for (const file of entries(dir)) {
    const found = file.endsWith(extension) ? text(join2(dir, file)) : null;
    if (found === null) continue;
    const own = extension === ".md" ? fields(found)["name"] : void 0;
    if (typeof own === "string" || !named2) into.agents.push({ name: name(typeof own === "string" ? own : file.slice(0, -extension.length)), source, plugin });
  }
}
function hooks(into, map, source, plugin = null) {
  for (const [event, groups] of Object.entries(doc(map))) {
    if (!Array.isArray(groups) || !/^[A-Za-z]{1,40}$/.test(event)) continue;
    const count = groups.reduce((n, g) => n + (Array.isArray(doc(g)["hooks"]) ? doc(g)["hooks"].length : 1), 0);
    if (count) into.hooks.push({ event, source, plugin, count });
  }
}
var TRANSPORTS = { stdio: "stdio", local: "stdio", http: "http", "streamable-http": "http", remote: "http", sse: "sse" };
function transport(server) {
  const type = server["type"];
  if (typeof type === "string") return Object.hasOwn(TRANSPORTS, type) ? TRANSPORTS[type] : null;
  return "command" in server ? "stdio" : ["url", "serverUrl"].some((k) => k in server) ? "http" : null;
}
function servers(into, map, scope, plugin = null, off = []) {
  const without = new Set(Array.isArray(off) ? off : []);
  for (const [key, server] of Object.entries(doc(map))) {
    if (!isDoc(server) || server["disabled"] === true || server["enabled"] === false || without.has(key)) continue;
    into.mcp_servers.push({ name: name(key), scope, transport: transport(server), plugin });
  }
}
var inside = (folder2, path) => {
  const full = typeof path === "string" ? resolve(folder2, path) : "";
  return full === folder2 || full.startsWith(folder2 + sep) ? full : null;
};
var manifestOf = (into, folder2, layout) => layout.manifest.map((m) => json(into, join2(folder2, m), "a plugin manifest")).find((m) => Object.keys(m).length) ?? {};
function provided(into, at, plugin, manifest, layout) {
  const folder2 = resolve(at);
  const paths = (key, fallback) => new Set([...fallback.map((p) => join2(folder2, p)), ...list(manifest[key]).map((p) => inside(folder2, p))].filter((p) => p !== null));
  const files = (key, fallback) => [...paths(key, fallback)].filter((p) => p.endsWith(".json"));
  const { name: by, version: of } = plugin;
  for (const dir of paths("skills", ["skills"])) skills(into, dir, "plugin", by, of);
  const { folders: folders2, extension } = layout.agents ?? { folders: ["agents"], extension: ".md" };
  for (const path of paths("agents", folders2)) {
    if (path.endsWith(".md")) {
      if (text(path) !== null) into.agents.push({ name: name(basename(path, extension)), source: "plugin", plugin: by });
    } else agents(into, path, "plugin", by, { extension });
  }
  const wrapped = (d, key) => isDoc(d[key]) ? d[key] : d;
  const inline = (key) => list(manifest[key]).filter(isDoc);
  for (const map of [...files("hooks", layout.hooks).map((f) => json(into, f, "a plugin hook file")), ...inline("hooks")]) for (const events of eventMaps(map)) hooks(into, events, "plugin", by);
  for (const map of [...files("mcpServers", layout.mcp).map((f) => json(into, f, "a plugin MCP file")), ...inline("mcpServers")]) servers(into, wrapped(map, "mcpServers"), "plugin", by);
}
var eventMaps = (map) => isDoc(map["hooks"]) ? [map["hooks"]] : [map, ...Object.values(map).filter(isDoc)];
var real = (path) => {
  try {
    return realpathSync2(path);
  } catch {
    return path;
  }
};
function chain(cwd) {
  const dirs = [real(cwd)];
  while (!statSync2(join2(dirs[0], ".git"), { throwIfNoEntry: false })) {
    const parent = dirname2(dirs[0]);
    if (parent === dirs[0]) return [real(cwd)];
    dirs.unshift(parent);
  }
  return dirs;
}

// node_modules/@cedarloom/monitor/src/inventory/antigravity.mjs
var LAYOUT = { manifest: ["plugin.json", ".antigravity-plugin/plugin.json"], hooks: ["hooks.json"], mcp: ["mcp_config.json"] };
function antigravity(into, { home, config: config2, dirs }) {
  into.model = model(json(into, join3(config2, "antigravity-cli", "settings.json"), "CLI settings")["model"]);
  const user = join3(config2, "config");
  const switches = doc(json(into, join3(user, "config.json"), "user config")["plugins"]);
  const layers = [["user", user], ...dirs.filter((d) => d !== real(home)).map((d) => ["project", join3(d, ".agents")])];
  for (const [scope, dir] of layers) {
    for (const events of eventMaps(json(into, join3(dir, "hooks.json"), `${scope} hooks`))) hooks(into, events, scope);
    servers(into, json(into, join3(dir, "mcp_config.json"), `${scope} MCP servers`)["mcpServers"], scope);
    skills(into, join3(dir, "skills"), scope);
    let folders2 = [];
    try {
      folders2 = readdirSync3(join3(dir, "plugins")).filter((f) => !f.startsWith(".")).sort();
    } catch {
    }
    for (const plugin of folders2) {
      const folder2 = join3(dir, "plugins", plugin);
      const manifest = manifestOf(into, folder2, LAYOUT);
      if (!Object.keys(manifest).length) continue;
      const own = name(manifest["name"] ?? plugin);
      const item = { name: own, version: version(manifest["version"]), marketplace: null, scope, enabled: doc(switches[own])["enabled"] !== false };
      into.plugins.push(item);
      if (item.enabled) provided(into, folder2, item, manifest, LAYOUT);
    }
  }
  for (const dir of [join3(home, ".agents", "skills"), join3(config2, "antigravity-cli", "skills"), join3(config2, "skills")]) skills(into, dir, "user");
}

// node_modules/@cedarloom/monitor/src/inventory/claude.mjs
import { existsSync, readdirSync as readdirSync4 } from "node:fs";
import { basename as basename2, isAbsolute as isAbsolute2, join as join4 } from "node:path";
var MANAGED = process.platform === "darwin" ? "/Library/Application Support/ClaudeCode" : "/etc/claude-code";
var LAYOUT2 = { manifest: [".claude-plugin/plugin.json"], hooks: ["hooks/hooks.json"], mcp: [".mcp.json"] };
function claude(into, { env, home, config: config2, dirs, loaded, managed }) {
  const projects = dirs.map((d) => join4(d, ".claude")).filter((d) => real(d) !== real(config2));
  const drops = existsSync(join4(managed, "managed-settings.d")) ? readdirSync4(join4(managed, "managed-settings.d")).filter((f) => f.endsWith(".json")).sort().map((f) => join4(managed, "managed-settings.d", f)) : [];
  const settings = [
    ["user", json(into, join4(config2, "settings.json"), "user settings")],
    ...projects.map((d) => ["project", json(into, join4(d, "settings.json"), "project settings")]),
    ...projects.map((d) => ["local", json(into, join4(d, "settings.local.json"), "local settings")]),
    ...[join4(config2, "remote-settings.json"), join4(managed, "managed-settings.json"), ...drops].map((f) => ["managed", json(into, f, "managed settings")])
  ];
  const effective = (key) => settings.map(([, s]) => s[key]).findLast((v) => v !== void 0);
  into.model = model(env["ANTHROPIC_MODEL"] ?? effective("model"));
  into.effort = effort(env["CLAUDE_EFFORT"] ?? env["CLAUDE_CODE_EFFORT_LEVEL"] ?? effective("effortLevel"));
  for (const [scope, s] of settings) hooks(into, s["hooks"], scope);
  const overrides = Object.assign({}, ...settings.map(([, s]) => doc(s["skillOverrides"])));
  skills(into, join4(config2, "skills"), "user");
  for (const d of projects) skills(into, join4(d, "skills"), "project");
  into.skills = into.skills.filter((s) => overrides[s.name] !== "off");
  agents(into, join4(config2, "agents"), "user", null, { named: true });
  for (const d of projects) agents(into, join4(d, "agents"), "project", null, { named: true });
  const state = json(into, join4(env["CLAUDE_CONFIG_DIR"] ? config2 : home, ".claude.json"), "the Claude Code state file", { limit: Infinity });
  servers(into, state["mcpServers"], "user");
  const local = Object.entries(doc(state["projects"])).flatMap(([p, own]) => dirs.includes(real(p)) ? [doc(own)] : []);
  const off = [...local, ...settings.map(([, s]) => s)].flatMap((s) => ["disabledMcpServers", "disabledMcpjsonServers"].flatMap((k) => Array.isArray(s[k]) ? s[k] : []));
  for (const p of local) servers(into, p["mcpServers"], "local", null, off);
  for (const d of dirs) servers(into, json(into, join4(d, ".mcp.json"), "project MCP servers")["mcpServers"], "project", null, off);
  servers(into, json(into, join4(managed, "managed-mcp.json"), "managed MCP servers")["mcpServers"], "managed");
  into.mcp_servers = into.mcp_servers.filter((s) => s.scope !== "user" || !off.includes(s.name));
  const enabled = Object.assign({}, ...settings.map(([, s]) => doc(s["enabledPlugins"])));
  const plugins = env["CLAUDE_CODE_PLUGIN_CACHE_DIR"] || join4(config2, "plugins");
  const installed = doc(json(into, join4(plugins, "installed_plugins.json"), "the list of installed plugins", { limit: Infinity })["plugins"]);
  let active = [];
  for (const [id, copies] of Object.entries(installed)) {
    const here = (Array.isArray(copies) ? copies : []).map(doc).filter((c) => c["scope"] === "user" || c["scope"] === "managed" || typeof c["projectPath"] === "string" && dirs.includes(real(c["projectPath"])));
    const copy = ["local", "project", "user", "managed"].flatMap((scope) => here.filter((c) => c["scope"] === scope))[0];
    const folder2 = copy?.["installPath"];
    if (!copy || typeof folder2 !== "string" || !isAbsolute2(folder2)) continue;
    const at = id.lastIndexOf("@");
    active.push({ folder: folder2, item: { name: name(id.slice(0, at)), version: version(copy["version"]), marketplace: name(id.slice(at + 1)), scope: copy["scope"], enabled: Boolean(enabled[id]) } });
  }
  for (const folder2 of loaded.filter((f) => !active.some((p) => p.item.enabled && real(p.folder) === real(f)))) {
    const manifest = manifestOf(into, folder2, LAYOUT2);
    const item = { name: name(manifest["name"] ?? basename2(folder2)), version: version(manifest["version"]), marketplace: null, scope: "session", enabled: true };
    active = [...active.filter((p) => p.item.name !== item.name), { folder: folder2, item }];
  }
  for (const { item, folder: folder2 } of active) {
    into.plugins.push(item);
    if (item.enabled) provided(into, folder2, item, manifestOf(into, folder2, LAYOUT2), LAYOUT2);
  }
}

// node_modules/@cedarloom/monitor/src/inventory/codex.mjs
import { join as join5 } from "node:path";
var MANAGED2 = "/etc/codex";
var LAYOUT3 = { manifest: [".codex-plugin/plugin.json", ".claude-plugin/plugin.json"], hooks: ["hooks/hooks.json"], mcp: [".mcp.json"] };
function keyPath(key) {
  const parts = [];
  const part = /\s*(?:"((?:\\.|[^"\\])*)"|'([^']*)'|([\w-]+))\s*(\.|$)/y;
  for (; ; ) {
    const m = part.exec(key);
    if (!m) return null;
    parts.push(m[1] ?? m[2] ?? m[3] ?? "");
    if (m[4] === "") return parts;
  }
}
var VALUES = ["enabled", "model", "model_reasoning_effort", "trust_level"];
var HEADER = /^\[(?:\[((?:"(?:\\.|[^"\\])*"|'[^']*'|[^\]"'#])+)\]|((?:"(?:\\.|[^"\\])*"|'[^']*'|[^\]"'#])+))\]\s*(?:#.*)?$/;
function open(line, quote = "") {
  for (let i = 0; ; ) {
    if (quote) {
      while (i < line.length && !line.startsWith(quote, i)) i += quote.startsWith('"') && line[i] === "\\" ? 2 : 1;
      if (i >= line.length) return quote.length === 3 ? quote : "";
      const last = quote[0];
      i += quote.length;
      if (quote.length === 3) while (line[i] === last) i++;
    }
    while (i < line.length && !['"', "'", "#"].includes(line[i])) i++;
    if (i >= line.length || line[i] === "#") return "";
    const three = line[i].repeat(3);
    quote = line.startsWith(three, i) ? three : line[i];
    i += quote.length;
  }
}
function toml(source) {
  const keys = [];
  const arrays = [];
  let table = [];
  let until = "";
  for (const raw of source.split("\n")) {
    if (until) {
      until = open(raw, until);
      continue;
    }
    const line = raw.trim();
    const header = HEADER.exec(line);
    const path = header && keyPath(header[1] ?? header[2]);
    if (path) {
      table = path;
      if (header[1] !== void 0) arrays.push(path);
      continue;
    }
    const key = /^(?:"(?:\\.|[^"\\])*"|'[^']*'|[^=#"'])+(?==)/.exec(line)?.[0];
    const own = key === void 0 ? null : keyPath(key.trim());
    if (!own || key === void 0) {
      until = open(line);
      continue;
    }
    const value = line.slice(key.length + 1).trim();
    const full = [...table, ...own];
    const plain = /^(?:"([^"\\]*)"|'([^']*)'|(true|false))\s*(?:#.*)?$/.exec(value);
    keys.push({ path: full, ...VALUES.includes(full.at(-1)) && plain ? { value: plain[1] ?? plain[2] ?? plain[3] } : {} });
    if (value.startsWith("{")) for (const m of value.matchAll(/[{,]\s*([\w-]+)\s*=\s*(true|false)?/g)) keys.push({ path: [...full, m[1]], ...m[1] === "enabled" && m[2] ? { value: m[2] } : {} });
    until = open(value);
  }
  return { keys, arrays };
}
function tables(keys, key) {
  const out = /* @__PURE__ */ new Map();
  for (const { path, value } of keys) {
    if (path[0] !== key || path[1] === void 0 || path.length !== 3) continue;
    const own = out.get(path[1]) ?? out.set(path[1], {}).get(path[1]);
    own[path[2]] = value === "true" ? true : value === "false" ? false : value;
  }
  return out;
}
function codex(into, { home, config: config2, dirs, managed }) {
  const read = (dir, scope) => toml(config(into, join5(dir, "config.toml"), `${scope} config`) ?? "");
  const user = read(config2, "user");
  const trusted = [...tables(user.keys, "projects")].some(([path, own]) => own["trust_level"] === "trusted" && dirs.includes(real(path)));
  const layers = [
    ["managed", managed, read(managed, "managed")],
    ["user", config2, user],
    ...trusted ? dirs.map((d) => join5(d, ".codex")).filter((d) => d !== real(config2)).map((d) => ["project", d, read(d, "project")]) : []
  ];
  const plugins = /* @__PURE__ */ new Map();
  for (const [scope, dir, { keys, arrays }] of layers) {
    const top = (key) => keys.find((k) => k.path.length === 1 && k.path[0] === key)?.value;
    into.model = model(top("model")) ?? into.model;
    into.effort = effort(top("model_reasoning_effort")) ?? into.effort;
    servers(into, Object.fromEntries(tables(keys, "mcp_servers")), scope);
    for (const [id, own] of tables(keys, "plugins")) plugins.set(id, own);
    for (const [role, own] of tables(keys, "agents")) if ("config_file" in own || "description" in own) into.agents.push({ name: name(role), source: scope, plugin: null });
    agents(into, join5(dir, "agents"), scope, null, { extension: ".toml" });
    hooks(into, json(into, join5(dir, "hooks.json"), `${scope} hooks`)["hooks"], scope);
    hooks(into, Object.groupBy(arrays.filter((p) => p[0] === "hooks" && p.length === 3 && p[2] === "hooks"), (p) => p[1]), scope);
    skills(into, join5(dir, "skills"), scope);
  }
  skills(into, join5(config2, "skills", ".system"), "bundled");
  skills(into, join5(home, ".agents", "skills"), "user");
  for (const d of dirs) if (d !== real(home)) skills(into, join5(d, ".agents", "skills"), "project");
  for (const [id, own] of plugins) {
    const at = id.lastIndexOf("@");
    const [plugin, marketplace] = [id.slice(0, at), id.slice(at + 1)];
    if (at < 1 || ![plugin, marketplace].every((n) => /^\w[\w.-]*$/.test(n))) continue;
    const cache = join5(config2, "plugins", "cache", marketplace, plugin);
    const [loaded] = codexVersions(cache);
    if (loaded === void 0) continue;
    const folder2 = join5(cache, loaded);
    const manifest = manifestOf(into, folder2, LAYOUT3);
    const item = { name: name(plugin), version: version(manifest["version"] ?? loaded), marketplace: name(marketplace), scope: "user", enabled: own["enabled"] !== false };
    into.plugins.push(item);
    if (item.enabled) provided(into, folder2, item, manifest, LAYOUT3);
  }
}

// node_modules/@cedarloom/monitor/src/inventory/copilot.mjs
import { readdirSync as readdirSync5 } from "node:fs";
import { join as join6 } from "node:path";
var POLICY = "/etc/github-copilot";
var MANAGED3 = process.platform === "darwin" ? "/Library/Application Support/GitHubCopilot" : POLICY;
var LAYOUT4 = {
  manifest: [".plugin/plugin.json", "plugin.json", ".github/plugin/plugin.json", ".claude-plugin/plugin.json"],
  hooks: ["hooks.json", "hooks/hooks.json", "com.github.copilot/hooks/hooks.json"],
  mcp: [".mcp.json", ".github/mcp.json", "mcp.json"],
  agents: { folders: ["agents", "com.github.copilot/agents"], extension: ".agent.md" }
};
var parse = (text3) => JSON.parse(plainJson(text3));
var folders = (dir) => {
  try {
    return readdirSync5(dir).filter((f) => !f.startsWith(".")).sort();
  } catch {
    return [];
  }
};
function copilot(into, { home, config: config2, dirs, managed }) {
  const root = dirs[0], github = join6(root, ".github");
  const claude2 = (file, what) => {
    const own = json(into, join6(root, ".claude", file), what, { parse });
    return { hooks: own["hooks"], disableAllHooks: own["disableAllHooks"], enabledPlugins: own["enabledPlugins"] };
  };
  const settings = [
    ["managed", json(into, join6(managed, "managed-settings.json"), "managed settings", { parse })],
    ["user", json(into, join6(config2, "settings.json"), "user settings", { parse })],
    ["project", claude2("settings.json", "project settings")],
    ["project", json(into, join6(github, "copilot", "settings.json"), "project settings", { parse })],
    ["local", claude2("settings.local.json", "local settings")],
    ["local", json(into, join6(github, "copilot", "settings.local.json"), "local settings", { parse })]
  ];
  const effective = (key) => settings.map(([, s]) => s[key]).findLast((v) => v !== void 0);
  const off = (key) => settings.flatMap(([, s]) => Array.isArray(s[key]) ? s[key] : []);
  into.model = model(effective("model"));
  into.effort = effort(effective("effortLevel"));
  for (const [scope, s] of settings) hooks(into, s["hooks"], scope);
  const policy = join6(managed === MANAGED3 ? POLICY : managed, "policy.d");
  for (const [scope, dir] of [["managed", policy], ["user", join6(config2, "hooks")], ["project", join6(github, "hooks")]]) {
    for (const file of folders(dir).filter((f) => f.endsWith(".json"))) {
      const own = json(into, join6(dir, file), `${scope} hooks`, { parse });
      if (scope === "managed" || own["disableAllHooks"] !== true) hooks(into, own["hooks"], scope);
    }
  }
  const refused = off("disabledMcpServers");
  servers(into, json(into, join6(config2, "mcp-config.json"), "user MCP servers", { parse })["mcpServers"], "user", null, refused);
  for (const file of [join6(root, ".mcp.json"), join6(github, "mcp.json")]) servers(into, json(into, file, "project MCP servers", { parse })["mcpServers"], "project", null, refused);
  agents(into, join6(config2, "agents"), "user", null, { extension: ".agent.md" });
  for (const dir of [join6(config2, "skills"), join6(home, ".agents", "skills")]) skills(into, dir, "user");
  for (const d of dirs.filter((path) => path !== real(home))) {
    for (const folder2 of [".github", ".agents", ".claude"]) skills(into, join6(d, folder2, "skills"), "project");
    agents(into, join6(d, ".github", "agents"), "project", null, { extension: ".agent.md" });
    agents(into, join6(d, ".claude", "agents"), "project", null, { named: true });
  }
  const enabled = Object.assign({}, ...[...settings.slice(1), settings[0]].map(([, s]) => doc(s["enabledPlugins"])));
  const plugins = join6(config2, "installed-plugins");
  for (const market of folders(plugins)) for (const plugin of folders(join6(plugins, market))) {
    const folder2 = join6(plugins, market, plugin);
    const manifest = manifestOf(into, folder2, LAYOUT4);
    if (!Object.keys(manifest).length) continue;
    const direct = market === "_direct";
    const item = { name: name(manifest["name"] ?? plugin), version: version(manifest["version"]), marketplace: direct ? null : name(market), scope: "user", enabled: enabled[direct ? plugin : `${plugin}@${market}`] !== false };
    into.plugins.push(item);
    if (item.enabled) provided(into, folder2, item, manifest, LAYOUT4);
  }
  const without = new Set(off("disabledSkills"));
  into.skills = into.skills.filter((s) => !without.has(s.name));
  if (effective("disableAllHooks") === true) into.hooks = into.hooks.filter((h) => h.source === "managed");
}

// node_modules/@cedarloom/monitor/src/inventory/opencode.mjs
import { readdirSync as readdirSync6, statSync as statSync3 } from "node:fs";
import { basename as basename3, join as join7, resolve as resolve2 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var MANAGED4 = "/etc/opencode";
var SCRIPT = /\.[cm]?[jt]s$/;
function pluginOf(into, entry, dir) {
  if (/^(?:\.{0,2}\/|~\/|file:)/.test(entry)) {
    let path;
    try {
      path = entry.startsWith("file:") ? fileURLToPath2(entry) : resolve2(dir, entry);
    } catch {
      return { name: name(void 0), version: null };
    }
    const own2 = statSync3(path, { throwIfNoEntry: false })?.isDirectory() ? json(into, join7(path, "package.json"), "a plugin manifest") : {};
    return { name: name(own2["name"] ?? basename3(path).replace(SCRIPT, "")), version: version(own2["version"]) };
  }
  const at = entry.lastIndexOf("@");
  const own = name(at > 0 ? entry.slice(0, at) : entry);
  return { name: own, version: at > 0 && own !== UNNAMED ? version(entry.slice(at + 1)) : null };
}
function opencode(into, { home, config: config2, dirs, managed }) {
  const layers = [
    ["user", config2, "global config"],
    ...dirs.filter((d) => d !== real(config2)).map((d) => ["project", d, "project config"]),
    ...dirs.map((d) => ["project", join7(d, ".opencode"), "project config"]),
    ["managed", managed, "system config"]
  ];
  const mcp = /* @__PURE__ */ new Map();
  const plugin = (found, scope) => {
    const known = into.plugins.find((p) => p.name === found.name);
    if (known) {
      known.enabled = true;
      known.version ??= found.version;
    } else into.plugins.push({ ...found, marketplace: null, scope, enabled: true });
  };
  for (const [scope, dir, what] of layers) {
    for (const file of ["opencode.json", "opencode.jsonc"]) {
      const own = json(into, join7(dir, file), what, { parse: (t) => JSON.parse(plainJson(t)) });
      if (typeof own["model"] === "string") {
        const [id, level] = own["model"].split("#");
        into.model = model(id);
        into.effort = effort(level);
      }
      for (const [key, server] of Object.entries(doc(doc(own["mcp"])["servers"]))) if (isDoc(server)) mcp.set(key, [mcp.get(key)?.[0] ?? scope, { ...mcp.get(key)?.[1], ...server }]);
      for (const key of Object.keys(doc(own["agents"]))) into.agents.push({ name: name(key), source: scope, plugin: null });
      for (const entry of Array.isArray(own["plugins"]) ? own["plugins"].slice(0, 1e3) : []) {
        const spec = isDoc(entry) ? entry["package"] : entry;
        if (typeof spec !== "string") continue;
        if (!spec.startsWith("-")) plugin(pluginOf(into, spec, dir), scope);
        else for (const p of into.plugins) if (spec.endsWith("*") ? p.name.startsWith(spec.slice(1, -1)) : p.name === spec.slice(1)) p.enabled = false;
      }
    }
    if (scope === "project" && basename3(dir) !== ".opencode") continue;
    agents(into, join7(dir, "agents"), scope);
    skills(into, join7(dir, "skills"), scope);
    let files = [];
    try {
      files = readdirSync6(join7(dir, "plugins")).sort();
    } catch {
    }
    for (const file of files) if (SCRIPT.test(file)) plugin({ name: name(file.replace(SCRIPT, "")), version: null }, scope);
  }
  for (const [key, [scope, server]] of mcp) servers(into, { [key]: server }, scope);
  for (const folder2 of [".claude", ".agents"]) {
    skills(into, join7(home, folder2, "skills"), "user");
    for (const d of dirs) if (d !== real(home)) skills(into, join7(d, folder2, "skills"), "project");
  }
}

// node_modules/@cedarloom/monitor/src/inventory.mjs
var ownUrl = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/monitor/src/inventory.mjs";
var READERS = {
  claude: { read: claude, managed: MANAGED },
  codex: { read: codex, managed: MANAGED2 },
  antigravity: { read: antigravity, managed: "" },
  opencode: { read: opencode, managed: MANAGED4 },
  copilot: { read: copilot, managed: MANAGED3 }
};
function cliVersion(agent, env, home, root) {
  const own = HOSTS[agent].envVersion(env);
  if (own) return own;
  const file = program(HOSTS[agent].program, env["PATH"]);
  const planted = file && root !== real(home) && real(file).startsWith(root + sep2);
  const out = file && !planted && spawnSync(file, ["--version"], { cwd: home, env, encoding: "utf8", timeout: 5e3, killSignal: "SIGKILL", windowsHide: true });
  return out ? version(/\d+\.\d+\.\d+[\w.+-]*/.exec(out.stdout ?? "")?.[0]) : null;
}
function inventory(agent, cwd, given = {}) {
  const env = given.env ?? process.env;
  const into = items();
  const home = env["HOME"] || homedir2();
  const dirs = chain(cwd);
  READERS[agent].read(into, { env, home, config: HOSTS[agent].stateFolder(env), dirs, loaded: given.loaded ?? [], managed: given.managed ?? READERS[agent].managed });
  const counts = /* @__PURE__ */ new Map();
  for (const { event, source, plugin, count } of into.hooks) {
    const key = JSON.stringify([event, source, plugin]);
    counts.set(key, { event, source, plugin, count: (counts.get(key)?.count ?? 0) + count });
  }
  const sorted = (list2) => [...new Set(list2.map((i) => JSON.stringify(i)))].sort().map((i) => JSON.parse(i));
  return {
    schema_version: 1,
    host: { agent, version: given.version === void 0 ? cliVersion(agent, env, home, dirs[0]) : version(given.version), model: model(given.model) ?? into.model, effort: effort(given.effort) ?? into.effort },
    plugins: sorted(into.plugins),
    skills: sorted(into.skills),
    agents: sorted(into.agents),
    hooks: sorted([...counts.values()]),
    mcp_servers: sorted(into.mcp_servers),
    unread: sorted(into.unread)
  };
}
var HASH = /^[0-9a-f]{12}$/;
var folder = (env) => join8(stateFolder(env), "inventories");
function keep(found, env) {
  const data = `${JSON.stringify(found)}
`;
  const hash = createHash("sha256").update(data).digest("hex").slice(0, 12);
  const file = join8(folder(env), `${hash}.json`);
  try {
    utimesSync(file, /* @__PURE__ */ new Date(), /* @__PURE__ */ new Date());
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    mkdirSync(folder(env), { recursive: true, mode: 448 });
    writeFileAtomic(file, data);
  }
  return hash;
}
var Refused = class extends Error {
};
function load(hash) {
  if (!HASH.test(hash)) throw new Refused("an inventory is named by its hash, 12 hex digits");
  try {
    const found = JSON.parse(readFileSync3(join8(folder(), `${hash}.json`), "utf8"));
    if (![found?.plugins, found?.skills, found?.agents, found?.mcp_servers].every(Array.isArray)) throw new SyntaxError("no inventory");
    return found;
  } catch (error) {
    if (error.code === "ENOENT") throw new Refused(`no inventory ${hash} in ${folder()}`);
    if (error instanceof SyntaxError) throw new Refused(`the inventory ${hash} is damaged`);
    throw error;
  }
}
function lines(...path) {
  try {
    return readFileSync3(join8(stateFolder(), ...path), "utf8").split("\n").flatMap((line) => {
      try {
        return line ? [JSON.parse(line)] : [];
      } catch {
        return [];
      }
    });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}
function named(what, found) {
  const hash = found.findLast((l) => typeof l["inventory"] === "string")?.["inventory"];
  if (typeof hash !== "string") throw new Refused(found.length ? `${what} recorded no inventory` : `no ${what} found`);
  return hash;
}
var PUBLIC = ["claude-plugins-official", "claude-code-plugins", "openai-bundled", "openai-curated", "openai-curated-remote", "antigravity-plugins-official", "cedarloom"];
function hashed(found) {
  const hash = (text22) => createHash("sha256").update(text22).digest("hex").slice(0, 12);
  const isPublic = (p) => p.marketplace !== null && PUBLIC.includes(p.marketplace);
  const open2 = new Set(found.plugins.map((p) => p.name).filter((name2) => found.plugins.every((p) => p.name !== name2 || isPublic(p))));
  const by = (item) => item.plugin === null || open2.has(item.plugin) ? item : { ...item, plugin: hash(item.plugin) };
  const shown = (item, bundled = false) => ({ ...by(item), name: bundled || item.plugin !== null && open2.has(item.plugin) ? item.name : hash(item.name) });
  return {
    ...found,
    plugins: found.plugins.map((p) => isPublic(p) ? p : { ...p, name: hash(p.name), marketplace: p.marketplace === null ? null : hash(p.marketplace) }),
    skills: found.skills.map((s) => shown(s, s.source === "bundled")),
    agents: found.agents.map((a) => shown(a, a.source === "bundled")),
    hooks: found.hooks.map(by),
    mcp_servers: found.mcp_servers.map((s) => shown(s))
  };
}
function byName(found) {
  const versions = new Map(found.plugins.map((p) => [p.name, p.version]));
  const from = (scope, plugin) => plugin === null ? scope : `plugin ${plugin}`;
  const rows = [
    ...Object.entries(found.host).map(([field, value]) => [{ kind: "host", name: field, from: found.host.agent }, { value }]),
    ...found.plugins.map((p) => [{ kind: "plugin", name: p.name, from: p.marketplace ?? p.scope }, { version: p.version, scope: p.scope, enabled: p.enabled }]),
    // A skill with its plugin's version changes with the plugin, which says so once.
    ...found.skills.map((s) => [{ kind: "skill", name: s.name, from: from(s.source, s.plugin) }, { version: s.plugin !== null && versions.get(s.plugin) === s.version ? null : s.version }]),
    ...found.agents.map((a) => [{ kind: "agent", name: a.name, from: from(a.source, a.plugin) }, {}]),
    ...found.hooks.map((h) => [{ kind: "hook", name: h.event, from: from(h.source, h.plugin) }, { count: h.count }]),
    ...found.mcp_servers.map((s) => [{ kind: "mcp server", name: s.name, from: from(s.scope, s.plugin) }, { transport: s.transport }])
  ];
  return new Map(rows.map(([item, fields2]) => [[item.kind, item.name, item.from].join("\0"), { item, fields: fields2 }]));
}
function diff(a, b) {
  const [before, after] = [byName({ ...a, host: { ...a.host, agent: b.host.agent } }), byName(b)];
  const only = (one, other) => [...one].filter(([key]) => !other.has(key)).map(([, { item }]) => item);
  const agent = a.host.agent === b.host.agent ? [] : [{ kind: "host", name: "agent", from: b.host.agent, field: "value", before: a.host.agent, after: b.host.agent }];
  const changed = [...after].flatMap(([key, { item, fields: fields2 }]) => Object.entries(fields2).flatMap(([field, value]) => {
    const old = before.get(key);
    return old && old.fields[field] !== value ? [{ ...item, field, before: old.fields[field], after: value }] : [];
  }));
  return { added: only(after, before), removed: only(before, after), changed: [...agent, ...changed] };
}
var label = ({ kind, name: name2, from }) => `${kind} ${name2} (${from})`;
function text2(hash, found) {
  const { host } = found;
  const part = (title, rows) => rows.length ? [`${title}:`, ...rows.map((r) => `  ${r}`)] : [`${title}: none`];
  const from = (scope, plugin) => plugin === null ? scope : `plugin ${plugin}`;
  return [
    `inventory ${hash}`,
    `${HOSTS[host.agent].name} ${host.version ?? "of an unknown version"}, model ${host.model ?? "unknown"}, effort ${host.effort ?? "unknown"}`,
    ...part("Plugins", found.plugins.map((p) => `${p.name}${p.marketplace === null ? "" : `@${p.marketplace}`} ${p.version ?? "without a version"} (${p.scope}${p.enabled ? "" : ", off"})`)),
    ...part("Skills", found.skills.map((s) => `${s.name}${s.version === null ? "" : ` ${s.version}`} (${from(s.source, s.plugin)})`)),
    ...part("Agents", found.agents.map((a) => `${a.name} (${from(a.source, a.plugin)})`)),
    ...part("Hooks", found.hooks.map((h) => `${h.event} x${h.count} (${from(h.source, h.plugin)})`)),
    ...part("MCP servers", found.mcp_servers.map((s) => `${s.name} ${s.transport ?? "unknown transport"} (${from(s.scope, s.plugin)})`)),
    ...found.unread.length ? [`Not read: ${found.unread.join(", ")}`] : []
  ].join("\n");
}
function main([command, ...rest]) {
  if (command === "show") {
    const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { session: { type: "string" }, job: { type: "string" }, bench: { type: "string" }, "hash-projects": { type: "boolean" }, json: { type: "boolean" } } });
    const { session, job, bench } = values;
    if ([positionals[0], session, job, bench].filter((v) => v !== void 0).length > 1 || positionals.length > 1) throw new Refused("name one inventory: a hash, --session, --job or --bench");
    const hash = positionals[0] ?? (job !== void 0 ? named(`job ${job}`, lines("watcher", "tasks.jsonl").filter((l) => l["event"] === "ended" && l["job"] === job)) : bench !== void 0 ? named(`bench run ${bench}`, lines("bench.jsonl").filter((l) => l["started"] === bench)) : named(session === void 0 ? "session" : `session ${session}`, lines("sessions.jsonl").filter((l) => session === void 0 || l["session"] === session)));
    const found = values["hash-projects"] ? hashed(load(hash)) : load(hash);
    console.log(values.json ? printableJson({ hash, ...found }, 2) : text2(hash, found));
  } else if (command === "diff") {
    const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: "boolean" } } });
    const [a, b] = positionals;
    if (a === void 0 || b === void 0 || positionals.length > 2) throw new Refused("diff takes the hashes of two inventories");
    const found = diff(load(a), load(b));
    if (values.json) return console.log(printableJson({ schema_version: 1, a, b, ...found }, 2));
    const out = [...found.added.map((i) => `+ ${label(i)}`), ...found.removed.map((i) => `- ${label(i)}`), ...found.changed.map((c) => `~ ${label(c)}: ${c.field === "value" ? "" : `${c.field} `}${String(c.before ?? "none")} -> ${String(c.after ?? "none")}`)];
    console.log(out.length ? out.join("\n") : "no difference");
  } else throw new Refused("usage: inventory.mjs show | diff, see --help");
}
var isMain = () => {
  try {
    return realpathSync3(process.argv[1] ?? "") === realpathSync3(fileURLToPath3(ownUrl));
  } catch {
    return false;
  }
};
if (isMain() && !help(ownUrl, process.argv.slice(2))) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof Refused) && !(error instanceof TypeError && "code" in error)) throw error;
    console.error(`inventory: ${error.message}`);
    process.exitCode = 1;
  }
}
export {
  HASH,
  diff,
  hashed,
  inventory,
  keep,
  load
};
