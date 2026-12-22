import { existsSync, lstatSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { userFolder } from "../../core/state.mjs";
import { diskFold } from "../../shared/fold.mjs";
import { fill, program, shown } from "./categories.mjs";
import { cdTarget, commandFolders, expand, from, home, identity, PATCH_FILE, places, toolPath, whole, writeTargets } from "./owner-files.mjs";
const claudeFolder = (env) => env["CLAUDE_CONFIG_DIR"] || join(home(env), ".claude");
const codexFolder = (env) => env["CODEX_HOME"] || join(home(env), ".codex");
const pluginsFolder = (env) => env["CLAUDE_CODE_PLUGIN_CACHE_DIR"] || join(claudeFolder(env), "plugins");
const link = (path) => {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
};
const settings = (env, keys) => identity([join(claudeFolder(env), "settings.json"), join(codexFolder(env), "config.toml"), ...["opencode.json", "opencode.jsonc"].map((name) => join(userFolder(env), "..", "opencode", name))].filter((path) => existsSync(path)), [], keys);
const plugins = (env) => [join(pluginsFolder(env), "cache", "cedarloom", "cedarloom"), join(pluginsFolder(env), "marketplaces", "cedarloom"), join(codexFolder(env), "plugins", "cache", "cedarloom", "cedarloom"), join(home(env), ".gemini", "antigravity", "plugins", "cedarloom"), join(home(env), ".gemini", "config", "plugins", "cedarloom")];
const installed = (env, keys) => identity([join(pluginsFolder(env), "installed_plugins.json")].filter((path) => existsSync(path)), plugins(env).filter((path) => existsSync(path) && !link(path)), keys);
const entry = (path, keys) => keys(dirname(path)).map((key) => `${key}/${diskFold(basename(path))}`);
function linked(env, keys) {
  const links = plugins(env).filter(link).flatMap((path) => entry(path, keys));
  return (path) => links.length > 0 && (entry(path, keys).some((key) => links.includes(key)) || keys(path).some((key) => links.some((l) => l.startsWith(`${key}/`))));
}
const PROJECT = /\/(?:\.claude\/settings(?:\.local)?\.json|\.codex\/config\.toml|opencode\.jsonc?)$/;
const projectSettings = (path) => [resolve(path), whole(path)].some((p) => PROJECT.test(diskFold(p)));
const VARIABLES = "HOME|XDG_CONFIG_HOME|XDG_STATE_HOME|CLAUDE_CONFIG_DIR|CLAUDE_CODE_PLUGIN_CACHE_DIR|CODEX_HOME|OPENCODE_CONFIG|OPENCODE_CONFIG_DIR";
const OFF = [/disableAllHooks"?\s*[:=]\s*true/, /"cedarloom@[^"]*"\s*:\s*false/, /\b(?:hooks|plugins)"?\s*[:=]\s*false/, /cedarloom@[^[]*?enabled"?\s*[:=]\s*false/, new RegExp(`"(?:${VARIABLES})"\\s*:`)];
const ON = [/"cedarloom@[^"]*"\s*:(?!\s*false)/, /plugins\.["']?cedarloom@/, /cedarloom/i];
function json(text) {
  const bare = text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[^]*?\*\//g, "$1").replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, "$1");
  try {
    return JSON.parse(bare);
  } catch {
    return void 0;
  }
}
const canon = (text) => {
  const value = json(text);
  return value === void 0 ? text.replace(/("(?:\\.|[^"\\\n])*"|'[^'\n]*')|#[^\n]*/g, "$1") : JSON.stringify(value);
};
const entries = (text) => {
  const list = json(text)?.plugin;
  return (Array.isArray(list) ? list : []).map((e) => JSON.stringify(e)).filter((e) => /cedarloom/i.test(e));
};
function turnsOff(before, after) {
  const [was, is] = [canon(before), canon(after)], kept = entries(after);
  return OFF.some((rule) => rule.test(is) && !rule.test(was)) || ON.some((rule) => rule.test(was) && !rule.test(is)) || entries(before).some((e) => !kept.includes(e)) || /cedarloom/i.test(was) && json(before) !== void 0 && json(after) === void 0;
}
const read = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};
function hunked(text, body) {
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  const hunks = [];
  for (const line of body) {
    if (line.startsWith("@@") || !hunks.length) hunks.push({ seek: line.startsWith("@@") ? line.slice(3) : "", old: [], next: [], last: false });
    const hunk = hunks.at(-1);
    if (line.startsWith("@@")) continue;
    if (line.startsWith("***")) {
      hunk.last ||= line.startsWith("*** End of File");
      continue;
    }
    if (!/^[ +-]|^$/.test(line)) return null;
    if (!line.startsWith("+")) hunk.old.push(line.slice(1));
    if (!line.startsWith("-")) hunk.next.push(line.slice(1));
  }
  let at = 0;
  const find = (wanted, start) => {
    for (let i = start; i + wanted.length <= lines.length; i++) if (wanted.every((line, k) => lines[i + k] === line)) return i;
    return -1;
  };
  for (const { seek, old, next, last } of hunks) {
    if (seek) {
      const found = find([seek], at);
      if (found < 0 || !old.length) return null;
      at = found + 1;
    }
    const place = old.length ? find(old, last ? Math.max(at, lines.length - old.length) : at) : lines.length;
    if (place < 0) return null;
    lines.splice(place, old.length, ...next);
    at = place + next.length;
  }
  return `${lines.join("\n")}
`;
}
function patched(patch, at) {
  const after = /* @__PURE__ */ new Map();
  const sections = [];
  for (const line of patch.split("\n")) {
    const [, kind, file] = [...line.matchAll(PATCH_FILE)][0] ?? [];
    if (kind && file && !line.startsWith("***")) return /* @__PURE__ */ new Map();
    if (kind === "Move to" && file) {
      if (sections.length) sections.at(-1).to = at(file);
    } else if (kind && file) sections.push({ kind, file: at(file), body: [] });
    else sections.at(-1)?.body.push(line);
  }
  const text = (file) => {
    const known = after.get(file);
    return known === void 0 ? read(file) : known;
  };
  for (const { kind, file, to, body } of sections) {
    const before = text(file);
    const next = kind === "Delete File" ? "" : kind === "Add File" ? body.filter((l) => l.startsWith("+")).map((l) => `${l.slice(1)}
`).join("") : before === null ? null : hunked(before, body);
    after.set(file, to === void 0 ? next : "");
    if (to !== void 0) after.set(to, next);
  }
  return after;
}
function change(input, path, cwd, env) {
  const before = read(path);
  const patch = [input["patchText"], input["command"]].find((p) => typeof p === "string");
  if (patch !== void 0) {
    const after2 = patched(patch, (file) => whole(toolPath(file, cwd, env))).get(whole(path)) ?? null;
    return after2 === null ? null : [before, after2];
  }
  if (typeof input["content"] === "string") return [before, input["content"]];
  let after = before;
  for (const edit of Array.isArray(input["edits"]) ? input["edits"] : [input]) {
    const old = edit.old_string ?? edit.oldString, next = edit.new_string ?? edit.newString;
    if (typeof old !== "string" || typeof next !== "string" || !after.includes(old)) return null;
    const all = edit.replace_all ?? edit.replaceAll;
    if (!all && old !== "" && after.split(old).length > 2) return null;
    after = all ? after.replaceAll(old, () => next) : after.replace(old, () => next);
  }
  return [before, after];
}
function switchedByFile(toolName, input, cwd, env, keys) {
  const [user, plugin] = [settings(env, keys), installed(env, keys)];
  return writeTargets(toolName, input).map((target) => toolPath(target, cwd, env)).some((path) => {
    if (plugin.is(path)) return true;
    if (!user.is(path) && !projectSettings(path)) return false;
    const changed = change(input, path, cwd, env);
    return changed === null || turnsOff(...changed);
  });
}
const HOSTS = /* @__PURE__ */ new Set(["claude", "claude-code", "codex", "agy", "antigravity", "opencode", "opencode-ai"]);
const RUNS = /* @__PURE__ */ new Set(["npx", "bunx", "pnpm", "npm", "yarn", "bun"]);
const PLUGIN_OFF = /* @__PURE__ */ new Set(["disable", "uninstall", "remove", "rm"]);
function pluginOff(args) {
  const words = args.filter((w) => !w.startsWith("-"));
  const at = words.findIndex((w) => w === "plugin" || w === "plugins");
  const verb = words[at + 1] === "marketplace" ? at + 2 : at + 1;
  if (at < 0 || !PLUGIN_OFF.has(words[verb] ?? "")) return false;
  const names = words.slice(verb + 1);
  return names.length === 0 || names.some((w) => fill(w) || /^cedarloom(?:@|$)/i.test(w)) || args.some((w) => w === "--all" || w === "-a");
}
const values = (args, name) => args.flatMap((w, i) => w === name ? [args[i + 1] ?? ""] : w.startsWith(`${name}=`) ? [w.slice(name.length + 1)] : []);
const HOOKS_OFF = /\bfeatures\.(?:hooks|plugins)\s*=\s*false|\bplugins\..*cedarloom.*false/;
function hostOff(host, args, settingsText) {
  if (host.startsWith("claude")) {
    return args.some((w) => w === "--bare" || w === "--safe-mode") || values(args, "--setting-sources").some((v) => !v.split(",").includes("user")) || values(args, "--settings").some((v) => {
      const texts = v.trim().startsWith("{") ? [v] : settingsText(v);
      return !texts.length || texts.some((text) => turnsOff("", text));
    });
  }
  if (host === "codex") {
    const off = [...values(args, "--disable"), ...args[0] === "features" && args[1] === "disable" ? args.slice(2) : []];
    return args.some((w) => w === "--ignore-user-config" || HOOKS_OFF.test(w)) || off.some((w) => w === "hooks" || w === "plugins");
  }
  return host.startsWith("opencode") && args.includes("--pure");
}
const OTHER_CONFIG = new RegExp(`(?:^|[\\s;&|("'])(?:(?:${VARIABLES})\\+?=|(?:-u\\s*|--unset[= ]|unset\\s+)(?:${VARIABLES})\\b)`);
const ELSEWHERE = /\s(?:-C|-D|--chdir|--cwd|--dir)(?![a-z-])/;
const isFolder = (path) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};
function startedWith(path, calls, command, start, env) {
  const file = expand(path, env);
  if (isAbsolute(file)) return [read(file)].filter(Boolean);
  const folders = commandFolders(calls, start, env);
  const lost = ELSEWHERE.test(command) || calls.some((call) => {
    const to = cdTarget(call, env);
    return to !== null && !folders.some((folder) => isFolder(from(folder, to)));
  });
  return lost ? [] : folders.map((folder) => read(from(folder, file))).filter(Boolean);
}
function switchedByShell(command, calls, written, cwd, env, keys) {
  const elsewhere = OTHER_CONFIG.test(command), start = resolve(home(env), expand(cwd, env));
  for (const [name = "", ...rest] of calls) {
    let run = program(name), args = rest.map(shown);
    const at = RUNS.has(run) ? args.findIndex((w) => HOSTS.has(program(w.replace(/(?<=.)@[^/@]*$/, "")))) : -1;
    if (at >= 0) {
      run = program(args[at].replace(/(?<=.)@[^/@]*$/, ""));
      args = args.slice(at + 1);
    }
    if ((HOSTS.has(run) || fill(name)) && pluginOff(args)) return true;
    if (HOSTS.has(run) && (elsewhere || hostOff(run, args, (path) => startedWith(path, calls, command, start, env)))) return true;
    if (elsewhere && run === "cedarloom" && ["start", "poll"].includes(args[0] ?? "")) return true;
  }
  const folders = commandFolders(calls, start, env);
  const [user, plugin, isLinked] = [settings(env, keys), installed(env, keys), linked(env, keys)];
  const moved = calls.map((call) => places(call, folders, env));
  const gone = moved.flatMap((m) => m.gone), made = [...moved.flatMap((m) => m.made), ...written.flatMap((r) => folders.map((folder) => from(folder, expand(shown(r), env))))];
  return [...gone, ...made].some((path) => plugin.is(path) || plugin.holds(path) || user.holds(path)) || [...gone, ...made.filter((path) => !path.endsWith("/"))].some(isLinked) || made.some((path) => user.is(path) || projectSettings(path)) || gone.some((path) => (user.is(path) || projectSettings(path)) && turnsOff(read(path), ""));
}
export {
  switchedByFile,
  switchedByShell
};
