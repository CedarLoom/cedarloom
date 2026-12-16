// Locates the pinned @cedarloom/skills package or host-installed skill plugins and reads their SKILL.md and shared references.
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type SkillsPin = {
  package: string;
  version: string;
  constraint: string;
  repo: string;
  marketplace: string;
  bundle: string;
  skills: string[];
};

export type ExternalSkill = {
  name: string;
  description: string;
  autoinvoke: boolean;
  path: string;
  content: string;
};

export type ResolveOptions = {
  skillsDir?: string | undefined;
  startDir?: string | undefined;
  env?: NodeJS.ProcessEnv | undefined;
};

const PLUGIN_ROOT = fileURLToPath(new URL('..', import.meta.url));
const PIN_PATH = new URL('./skills-version.json', import.meta.url);
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n*/;

let cachedPin: SkillsPin | undefined;

export function skillsVersion(): SkillsPin {
  if (!cachedPin) cachedPin = JSON.parse(readFileSync(PIN_PATH, 'utf8')) as SkillsPin;
  return cachedPin;
}

// Only accept absolute paths from environment variables so a relative override cannot resolve inside an untrusted workspace.
function absEnv(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const value = env[key];
  return typeof value === 'string' && value.length > 0 && isAbsolute(value) ? value : undefined;
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR' || code === 'EACCES') return null;
    throw error;
  }
}

function listDirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EACCES') return [];
    throw error;
  }
}

// Explicit override root when skillsDir or an absolute CEDARLOOM_SKILLS_DIR is set.
function explicitSkillsRoot(opts: ResolveOptions = {}): string | null | undefined {
  const env = opts.env ?? process.env;
  if (opts.skillsDir) {
    return isAbsolute(opts.skillsDir) && readText(join(opts.skillsDir, 'package.json')) !== null ? opts.skillsDir : null;
  }
  const envDir = absEnv(env, 'CEDARLOOM_SKILLS_DIR');
  if (envDir !== undefined) {
    return readText(join(envDir, 'package.json')) !== null ? envDir : null;
  }
  return undefined;
}

// Package root of @cedarloom/skills: explicit option, absolute CEDARLOOM_SKILLS_DIR, or nearest node_modules/@cedarloom/skills walking upward via dirname().
export function resolveSkillsPackageRoot(opts: ResolveOptions = {}): string | null {
  const explicit = explicitSkillsRoot(opts);
  if (explicit !== undefined) return explicit;
  const pkgParts = skillsVersion().package.split('/');
  let dir = opts.startDir ?? PLUGIN_ROOT;
  for (;;) {
    const candidate = join(dir, 'node_modules', ...pkgParts);
    if (readText(join(candidate, 'package.json')) !== null) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function claudeSkillPaths(skillName: string, marketplace: string, env: NodeJS.ProcessEnv, home: string): string[] {
  const pluginsDir = absEnv(env, 'CLAUDE_CODE_PLUGIN_CACHE_DIR') ?? join(absEnv(env, 'CLAUDE_CONFIG_DIR') ?? join(home, '.claude'), 'plugins');
  const raw = readText(join(pluginsDir, 'installed_plugins.json'));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { plugins?: Record<string, { installPath?: string }[]> };
    const entries = parsed.plugins?.[`cedarloom-${skillName}@${marketplace}`] ?? [];
    return entries
      .map((e) => e.installPath)
      .filter((p): p is string => typeof p === 'string' && p.length > 0 && isAbsolute(p))
      .map((p) => join(p, 'skills', skillName, 'SKILL.md'));
  } catch {
    return [];
  }
}

function codexSkillPaths(skillName: string, pin: SkillsPin, env: NodeJS.ProcessEnv, home: string): string[] {
  const codexHome = absEnv(env, 'CODEX_HOME') ?? join(home, '.codex');
  const cache = join(codexHome, 'plugins', 'cache', pin.marketplace);
  const out: string[] = [];
  for (const pluginName of [pin.bundle, `cedarloom-${skillName}`]) {
    const versions = listDirs(join(cache, pluginName)).toSorted((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    for (const ver of versions) out.push(join(cache, pluginName, ver, 'skills', skillName, 'SKILL.md'));
  }
  return out;
}

function hostPluginSkillPaths(skillName: string, pin: SkillsPin, env: NodeJS.ProcessEnv, home: string): string[] {
  const agyHome = absEnv(env, 'ANTIGRAVITY_HOME');
  const agyBases = [
    agyHome ? join(agyHome, 'plugins') : join(home, '.gemini', 'antigravity', 'plugins'),
    join(home, '.gemini', 'config', 'plugins'),
  ];
  const copilotPlugins = join(absEnv(env, 'COPILOT_HOME') ?? join(home, '.copilot'), 'installed-plugins');
  const copilotBases = [join(copilotPlugins, pin.marketplace), join(copilotPlugins, '_direct')];
  const out: string[] = [];
  for (const base of [...agyBases, ...copilotBases]) {
    out.push(join(base, pin.bundle, 'skills', skillName, 'SKILL.md'));
    out.push(join(base, `cedarloom-${skillName}`, 'skills', skillName, 'SKILL.md'));
  }
  return out;
}

// Candidate <realRoot>/skills directories for skillName across explicit skillsDir/CEDARLOOM_SKILLS_DIR, host plugin caches, and
// node_modules/@cedarloom/skills, without reading SKILL.md. Resolves ONLY realpathSync(pkgRoot) so pnpm's symlinked package root
// works while keeping any symlinked skills/ or <skill>/ subdirectory visible to the caller's lstatSync checks.
export function externalSkillRoots(skillName: string, opts: ResolveOptions = {}): { pkgRoot: string; skillsDir: string }[] {
  if (!SKILL_NAME.test(skillName)) return [];
  const env = opts.env ?? process.env;
  const seen = new Set<string>();
  const out: { pkgRoot: string; skillsDir: string }[] = [];
  const pushRoot = (root: string) => {
    let realRoot: string;
    try {
      realRoot = realpathSync(root);
    } catch {
      return;
    }
    if (seen.has(realRoot)) return;
    seen.add(realRoot);
    out.push({ pkgRoot: realRoot, skillsDir: join(realRoot, 'skills') });
  };

  const explicit = explicitSkillsRoot(opts);
  if (explicit !== undefined) {
    if (explicit) pushRoot(explicit);
    return out;
  }

  const pin = skillsVersion();
  const home = absEnv(env, 'HOME') ?? homedir();
  const hostCandidates = [
    ...claudeSkillPaths(skillName, pin.marketplace, env, home),
    ...codexSkillPaths(skillName, pin, env, home),
    ...hostPluginSkillPaths(skillName, pin, env, home),
  ];
  // Each host candidate has the shape <pluginRoot>/skills/<skillName>/SKILL.md.
  for (const candidate of hostCandidates) {
    pushRoot(dirname(dirname(dirname(candidate))));
  }
  const pkgRoot = resolveSkillsPackageRoot(opts);
  if (pkgRoot) pushRoot(pkgRoot);
  return out;
}

// Resolves <skill>/SKILL.md. An explicit skillsDir or CEDARLOOM_SKILLS_DIR is authoritative; otherwise host plugin installs outside node_modules are preferred over node_modules so Node can run .mts scripts directly.
export function resolveSkillFile(skillName: string, opts: ResolveOptions = {}): string | null {
  if (!SKILL_NAME.test(skillName)) return null;
  const env = opts.env ?? process.env;
  const explicit = explicitSkillsRoot(opts);
  if (explicit !== undefined) {
    if (!explicit) return null;
    const direct = join(explicit, 'skills', skillName, 'SKILL.md');
    return readText(direct) !== null ? direct : null;
  }
  const pin = skillsVersion();
  const home = absEnv(env, 'HOME') ?? homedir();
  const candidates = [
    ...claudeSkillPaths(skillName, pin.marketplace, env, home),
    ...codexSkillPaths(skillName, pin, env, home),
    ...hostPluginSkillPaths(skillName, pin, env, home),
  ];
  for (const candidate of candidates) {
    if (readText(candidate) !== null) return candidate;
  }
  const pkgRoot = resolveSkillsPackageRoot(opts);
  if (pkgRoot) {
    const direct = join(pkgRoot, 'skills', skillName, 'SKILL.md');
    if (readText(direct) !== null) return direct;
  }
  return null;
}

function parseSkillFrontMatter(text: string): { description: string; autoinvoke: boolean; body: string } {
  const match = FRONT_MATTER.exec(text);
  if (!match) return { description: '', autoinvoke: true, body: text };
  let description = '';
  let autoinvoke = true;
  for (const line of match[1]!.split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):[ \t]+(.*)$/.exec(line);
    if (!kv) continue;
    const key = kv[1]!;
    const raw = kv[2]!.trim();
    if (key === 'description') {
      if (raw.startsWith('"')) {
        try { description = JSON.parse(raw) as string; } catch { description = raw.slice(1, -1); }
      } else if (raw.startsWith("'") && raw.endsWith("'")) {
        description = raw.slice(1, -1).replaceAll("''", "'");
      } else {
        description = raw;
      }
    } else if (key === 'disable-model-invocation' && raw === 'true') {
      autoinvoke = false;
    }
  }
  return { description, autoinvoke, body: text.slice(match[0].length) };
}

// Loads every skill from @cedarloom/skills's skills/ folder for host registration (such as OpenCode).
export function loadExternalSkills(opts: ResolveOptions = {}): { root: string | null; skills: ExternalSkill[] } {
  const pkgRoot = resolveSkillsPackageRoot(opts);
  if (!pkgRoot) return { root: null, skills: [] };
  const skillsDir = join(pkgRoot, 'skills');
  const skills: ExternalSkill[] = [];
  for (const name of listDirs(skillsDir).sort()) {
    if (!SKILL_NAME.test(name)) continue;
    const path = join(skillsDir, name, 'SKILL.md');
    const raw = readText(path);
    if (raw === null) continue;
    const { description, autoinvoke, body } = parseSkillFrontMatter(raw);
    skills.push({ name, description, autoinvoke, path, content: body });
  }
  return { root: pkgRoot, skills };
}

// Returns the installed Claude Code plugin folders for cedarloom-skills and its transitive cedarloom-<skill> plugins,
// so isolated workers loading cedarloom via --plugin-dir can satisfy its cross-marketplace dependency.
export function claudeDependencyPluginDirs(opts: ResolveOptions = {}): string[] {
  const explicit = explicitSkillsRoot(opts);
  if (explicit !== undefined) return [];
  const env = opts.env ?? process.env;
  const home = absEnv(env, 'HOME') ?? homedir();
  const pluginsDir = absEnv(env, 'CLAUDE_CODE_PLUGIN_CACHE_DIR') ?? join(absEnv(env, 'CLAUDE_CONFIG_DIR') ?? join(home, '.claude'), 'plugins');
  const raw = readText(join(pluginsDir, 'installed_plugins.json'));
  if (!raw) return [];
  const pin = skillsVersion();
  const wanted = [`${pin.bundle}@${pin.marketplace}`, ...pin.skills.map((s) => `cedarloom-${s}@${pin.marketplace}`)];
  try {
    const parsed = JSON.parse(raw) as { plugins?: Record<string, { installPath?: string }[]> };
    const seen = new Set<string>();
    const dirs: string[] = [];
    for (const id of wanted) {
      for (const entry of parsed.plugins?.[id] ?? []) {
        const p = entry.installPath;
        if (typeof p !== 'string' || !p || !isAbsolute(p) || seen.has(p)) continue;
        if (statSync(p, { throwIfNoEntry: false })?.isDirectory()) {
          seen.add(p);
          dirs.push(p);
        }
      }
    }
    return dirs;
  } catch {
    return [];
  }
}

// Loads the canonical risk-classes.md reference from @cedarloom/skills (explicit dir, host-installed cedarloom-spec plugin, or node_modules).
export function loadRiskClasses(opts: ResolveOptions = {}): { path: string; text: string } | null {
  const explicit = explicitSkillsRoot(opts);
  if (explicit !== undefined) {
    if (!explicit) return null;
    const direct = join(explicit, 'skills', 'spec', 'references', 'risk-classes.md');
    const text = readText(direct);
    return text !== null ? { path: direct, text } : null;
  }
  const specSkill = resolveSkillFile('spec', opts);
  if (!specSkill) return null;
  const refPath = join(dirname(specSkill), 'references', 'risk-classes.md');
  const text = readText(refPath);
  return text !== null ? { path: refPath, text } : null;
}
