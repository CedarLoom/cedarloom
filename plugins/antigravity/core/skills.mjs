import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
const PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url));
const PIN_PATH = new URL("./skills-version.json", import.meta.url);
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
let cachedPin;
function skillsVersion() {
  if (!cachedPin) cachedPin = JSON.parse(readFileSync(PIN_PATH, "utf8"));
  return cachedPin;
}
function absEnv(env, key) {
  const value = env[key];
  return typeof value === "string" && value.length > 0 && isAbsolute(value) ? value : void 0;
}
function readText(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    const code = error.code;
    if (code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR" || code === "EACCES") return null;
    throw error;
  }
}
function listDirs(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch (error) {
    const code = error.code;
    if (code === "ENOENT" || code === "ENOTDIR" || code === "EACCES") return [];
    throw error;
  }
}
function explicitSkillsRoot(opts = {}) {
  const env = opts.env ?? process.env;
  if (opts.skillsDir) {
    return isAbsolute(opts.skillsDir) && readText(join(opts.skillsDir, "package.json")) !== null ? opts.skillsDir : null;
  }
  const envDir = absEnv(env, "CEDARLOOM_SKILLS_DIR");
  if (envDir !== void 0) {
    return readText(join(envDir, "package.json")) !== null ? envDir : null;
  }
  return void 0;
}
function resolveSkillsPackageRoot(opts = {}) {
  const explicit = explicitSkillsRoot(opts);
  if (explicit !== void 0) return explicit;
  const pkgParts = skillsVersion().package.split("/");
  let dir = opts.startDir ?? PLUGIN_ROOT;
  for (; ; ) {
    const candidate = join(dir, "node_modules", ...pkgParts);
    if (readText(join(candidate, "package.json")) !== null) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
function claudePluginRoots(pin, env, home) {
  const pluginsDir = absEnv(env, "CLAUDE_CODE_PLUGIN_CACHE_DIR") ?? join(absEnv(env, "CLAUDE_CONFIG_DIR") ?? join(home, ".claude"), "plugins");
  const raw = readText(join(pluginsDir, "installed_plugins.json"));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    const entries = parsed.plugins?.[`${pin.bundle}@${pin.marketplace}`] ?? [];
    return entries.map((e) => e.installPath).filter((p) => typeof p === "string" && p.length > 0 && isAbsolute(p));
  } catch {
    return [];
  }
}
function codexPluginRoots(pin, env, home) {
  const codexHome = absEnv(env, "CODEX_HOME") ?? join(home, ".codex");
  const cache = join(codexHome, "plugins", "cache", pin.marketplace, pin.bundle);
  return listDirs(cache).toSorted((a, b) => b.localeCompare(a, "en", { numeric: true })).map((ver) => join(cache, ver));
}
function otherPluginRoots(pin, env, home) {
  const agyHome = absEnv(env, "ANTIGRAVITY_HOME");
  const agyBases = [
    agyHome ? join(agyHome, "plugins") : join(home, ".gemini", "antigravity", "plugins"),
    join(home, ".gemini", "config", "plugins")
  ];
  const copilotPlugins = join(absEnv(env, "COPILOT_HOME") ?? join(home, ".copilot"), "installed-plugins");
  const copilotBases = [join(copilotPlugins, pin.marketplace), join(copilotPlugins, "_direct")];
  return [...agyBases, ...copilotBases].map((base) => join(base, pin.bundle));
}
const hostPluginRoots = (pin, env, home) => [...claudePluginRoots(pin, env, home), ...codexPluginRoots(pin, env, home), ...otherPluginRoots(pin, env, home)];
function externalSkillRoots(opts = {}) {
  const env = opts.env ?? process.env;
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  const pushRoot = (root) => {
    let realRoot;
    try {
      realRoot = realpathSync(root);
    } catch {
      return;
    }
    if (seen.has(realRoot)) return;
    seen.add(realRoot);
    out.push(realRoot);
  };
  const explicit = explicitSkillsRoot(opts);
  if (explicit !== void 0) {
    if (explicit) pushRoot(explicit);
    return out;
  }
  const pin = skillsVersion();
  const home = absEnv(env, "HOME") ?? homedir();
  for (const root of hostPluginRoots(pin, env, home)) pushRoot(root);
  const pkgRoot = resolveSkillsPackageRoot(opts);
  if (pkgRoot) pushRoot(pkgRoot);
  return out;
}
function resolveSkillFile(skillName, opts = {}) {
  if (!SKILL_NAME.test(skillName)) return null;
  const env = opts.env ?? process.env;
  const explicit = explicitSkillsRoot(opts);
  if (explicit !== void 0) {
    if (!explicit) return null;
    const direct = join(explicit, "skills", skillName, "SKILL.md");
    return readText(direct) !== null ? direct : null;
  }
  const pin = skillsVersion();
  const home = absEnv(env, "HOME") ?? homedir();
  const candidates = hostPluginRoots(pin, env, home).map((root) => join(root, "skills", skillName, "SKILL.md"));
  for (const candidate of candidates) {
    if (readText(candidate) !== null) return candidate;
  }
  const pkgRoot = resolveSkillsPackageRoot(opts);
  if (pkgRoot) {
    const direct = join(pkgRoot, "skills", skillName, "SKILL.md");
    if (readText(direct) !== null) return direct;
  }
  return null;
}
function skillScript(skill, script, opts = {}) {
  const file = resolveSkillFile(skill, opts);
  if (file === null) return null;
  const name = realpathSync(file).split(sep).includes("node_modules") ? script.replace(/\.mts$/, ".mjs") : script;
  const path = join(dirname(file), "scripts", name);
  return statSync(path, { throwIfNoEntry: false })?.isFile() ? path : null;
}
function claudeDependencyPluginDirs(opts = {}) {
  const explicit = explicitSkillsRoot(opts);
  if (explicit !== void 0) return [];
  const env = opts.env ?? process.env;
  const home = absEnv(env, "HOME") ?? homedir();
  const pluginsDir = absEnv(env, "CLAUDE_CODE_PLUGIN_CACHE_DIR") ?? join(absEnv(env, "CLAUDE_CONFIG_DIR") ?? join(home, ".claude"), "plugins");
  const raw = readText(join(pluginsDir, "installed_plugins.json"));
  if (!raw) return [];
  const pin = skillsVersion();
  const id = `${pin.bundle}@${pin.marketplace}`;
  try {
    const parsed = JSON.parse(raw);
    const seen = /* @__PURE__ */ new Set();
    const dirs = [];
    for (const entry of parsed.plugins?.[id] ?? []) {
      const p = entry.installPath;
      if (typeof p !== "string" || !p || !isAbsolute(p) || seen.has(p)) continue;
      if (statSync(p, { throwIfNoEntry: false })?.isDirectory()) {
        seen.add(p);
        dirs.push(p);
      }
    }
    return dirs;
  } catch {
    return [];
  }
}
function loadRiskClasses(opts = {}) {
  const explicit = explicitSkillsRoot(opts);
  if (explicit !== void 0) {
    if (!explicit) return null;
    const direct = join(explicit, "skills", "spec", "references", "risk-classes.md");
    const text2 = readText(direct);
    return text2 !== null ? { path: direct, text: text2 } : null;
  }
  const specSkill = resolveSkillFile("spec", opts);
  if (!specSkill) return null;
  const refPath = join(dirname(specSkill), "references", "risk-classes.md");
  const text = readText(refPath);
  return text !== null ? { path: refPath, text } : null;
}
export {
  SKILL_NAME,
  claudeDependencyPluginDirs,
  externalSkillRoots,
  listDirs,
  loadRiskClasses,
  readText,
  resolveSkillFile,
  resolveSkillsPackageRoot,
  skillScript,
  skillsVersion
};
