// Locates the pinned @cedarloom/skills package or host-installed skill plugins and reads their SKILL.md and shared references.
import { cpSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateFolder } from './state.mts';

export type SkillsPin = {
  package: string;
  version: string;
  constraint: string;
  repo: string;
  marketplace: string;
  bundle: string;
};

export type ResolveOptions = {
  skillsDir?: string | undefined;
  startDir?: string | undefined;
  env?: NodeJS.ProcessEnv | undefined;
};

const PLUGIN_ROOT = fileURLToPath(new URL('..', import.meta.url));
const PIN_PATH = new URL('./skills-version.json', import.meta.url);
export const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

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

export function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR' || code === 'EACCES') return null;
    throw error;
  }
}

export function listDirs(dir: string): string[] {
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

function claudePluginRoots(pin: SkillsPin, env: NodeJS.ProcessEnv, home: string): string[] {
  const pluginsDir = absEnv(env, 'CLAUDE_CODE_PLUGIN_CACHE_DIR') ?? join(absEnv(env, 'CLAUDE_CONFIG_DIR') ?? join(home, '.claude'), 'plugins');
  const raw = readText(join(pluginsDir, 'installed_plugins.json'));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { plugins?: Record<string, { installPath?: string }[]> };
    const entries = parsed.plugins?.[`${pin.bundle}@${pin.marketplace}`] ?? [];
    return entries
      .map((e) => e.installPath)
      .filter((p): p is string => typeof p === 'string' && p.length > 0 && isAbsolute(p));
  } catch {
    return [];
  }
}

function codexPluginRoots(pin: SkillsPin, env: NodeJS.ProcessEnv, home: string): string[] {
  const codexHome = absEnv(env, 'CODEX_HOME') ?? join(home, '.codex');
  const cache = join(codexHome, 'plugins', 'cache', pin.marketplace, pin.bundle);
  return listDirs(cache)
    .toSorted((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .map((ver) => join(cache, ver));
}

function otherPluginRoots(pin: SkillsPin, env: NodeJS.ProcessEnv, home: string): string[] {
  const agyHome = absEnv(env, 'ANTIGRAVITY_HOME');
  const agyBases = [
    agyHome ? join(agyHome, 'plugins') : join(home, '.gemini', 'antigravity', 'plugins'),
    join(home, '.gemini', 'config', 'plugins'),
  ];
  const copilotPlugins = join(absEnv(env, 'COPILOT_HOME') ?? join(home, '.copilot'), 'installed-plugins');
  const copilotBases = [join(copilotPlugins, pin.marketplace), join(copilotPlugins, '_direct')];
  return [...agyBases, ...copilotBases].map((base) => join(base, pin.bundle));
}

// The skills plugin's install folders on each host, each holding skills/<skill>/SKILL.md: Claude Code's, Codex's newest version
// first, then Antigravity's and Copilot's.
const hostPluginRoots = (pin: SkillsPin, env: NodeJS.ProcessEnv, home: string) => [...claudePluginRoots(pin, env, home), ...codexPluginRoots(pin, env, home), ...otherPluginRoots(pin, env, home)];

// Candidate real package roots across explicit skillsDir/CEDARLOOM_SKILLS_DIR, host plugin caches, and node_modules/@cedarloom/skills,
// without reading SKILL.md. Resolves ONLY realpathSync(pkgRoot) so pnpm's symlinked package root works while keeping any symlinked
// skills/ or <skill>/ subdirectory visible to the caller's lstatSync checks.
export function externalSkillRoots(opts: ResolveOptions = {}): string[] {
  const env = opts.env ?? process.env;
  const seen = new Set<string>();
  const out: string[] = [];
  const pushRoot = (root: string) => {
    let realRoot: string;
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
  if (explicit !== undefined) {
    if (explicit) pushRoot(explicit);
    return out;
  }

  const pin = skillsVersion();
  const home = absEnv(env, 'HOME') ?? homedir();
  for (const root of hostPluginRoots(pin, env, home)) pushRoot(root);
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
  const candidates = hostPluginRoots(pin, env, home).map((root) => join(root, 'skills', skillName, 'SKILL.md'));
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

// A script of an installed skill (skills/<skill>/scripts/<script>), or null when the skills are not installed or hold no such script.
// Node runs none of the .mts files under node_modules, where OpenCode has the package: the skill's folder runs from a copy in the state
// folder, made once per package version and folder. A failure to read the package or to copy throws.
export function skillScript(skill: string, script: string, opts: ResolveOptions = {}): string | null {
  const file = resolveSkillFile(skill, opts);
  if (file === null) return null;
  const source = dirname(file);
  if (!statSync(join(source, 'scripts', script), { throwIfNoEntry: false })?.isFile()) return null;
  if (!file.split(sep).includes('node_modules')) return join(source, 'scripts', script);
  const root = realpathSync(join(source, '..', '..'));
  const version = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version;
  // The folder's hash tells a patched or linked package of the same version from the first one copied.
  const copy = join(stateFolder(opts.env), 'skills', `${version}-${createHash('sha256').update(root).digest('hex').slice(0, 8)}`, skill);
  const path = join(copy, 'scripts', script);
  if (statSync(path, { throwIfNoEntry: false })?.isFile()) return path;
  const temp = `${copy}.${process.pid}.tmp`;
  mkdirSync(dirname(copy), { recursive: true, mode: 0o700 });
  try {
    cpSync(source, temp, { recursive: true, dereference: true });
    rmSync(copy, { recursive: true, force: true });
    renameSync(temp, copy);
  } catch (error) {
    // A run that copied first wins the rename.
    if (!['EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '') || !statSync(path, { throwIfNoEntry: false })) throw error;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  return path;
}

// Returns the installed Claude Code plugin folder(s) for the cedarloom-skills@cedarloom-skills plugin,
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
  const id = `${pin.bundle}@${pin.marketplace}`;
  try {
    const parsed = JSON.parse(raw) as { plugins?: Record<string, { installPath?: string }[]> };
    const seen = new Set<string>();
    const dirs: string[] = [];
    for (const entry of parsed.plugins?.[id] ?? []) {
      const p = entry.installPath;
      if (typeof p !== 'string' || !p || !isAbsolute(p) || seen.has(p)) continue;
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

// Loads the canonical risk-classes.md reference from @cedarloom/skills (explicit dir, host-installed cedarloom-skills plugin, or node_modules).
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
