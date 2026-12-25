// Locates the cedarloom-skills plugin, beside this plugin or as a host installed it, and reads its SKILL.md files and shared references.
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { codexVersions } from './codex-cache.mts';
import { PLUGIN } from './plugin-folder.mts';

/** The plugin's name and the marketplace that offers it. */
export const SKILLS = 'cedarloom-skills';
const MARKETPLACE = 'cedarloom';

export type ResolveOptions = {
  skillsDir?: string | undefined;
  /** The cedarloom plugin's folder, beside which the skills lie in a checkout, a clone of the release branch, Antigravity and Copilot. */
  plugin?: string | undefined;
  env?: NodeJS.ProcessEnv | undefined;
};

export const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** The most bytes a step's SKILL.md may hold. */
export const MAX_SKILL_BYTES = 256 * 1024;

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

// The skills beside the plugin, null where the host keeps each plugin in a folder of its own.
function siblingRoot({ plugin = PLUGIN }: ResolveOptions): string | null {
  const root = join(plugin, '..', SKILLS);
  return readText(join(root, 'package.json')) !== null ? root : null;
}

// Claude Code's install folders of the plugin.
function claudePluginRoots(env: NodeJS.ProcessEnv, home: string): string[] {
  const pluginsDir = absEnv(env, 'CLAUDE_CODE_PLUGIN_CACHE_DIR') ?? join(absEnv(env, 'CLAUDE_CONFIG_DIR') ?? join(home, '.claude'), 'plugins');
  const raw = readText(join(pluginsDir, 'installed_plugins.json'));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { plugins?: Record<string, ({ installPath?: string } | null)[]> };
    const entries = parsed.plugins?.[`${SKILLS}@${MARKETPLACE}`] ?? [];
    return entries
      .map((e) => e?.installPath)
      .filter((p): p is string => typeof p === 'string' && p.length > 0 && isAbsolute(p));
  } catch {
    return [];
  }
}

function codexPluginRoots(env: NodeJS.ProcessEnv, home: string): string[] {
  const codexHome = absEnv(env, 'CODEX_HOME') ?? join(home, '.codex');
  const cache = join(codexHome, 'plugins', 'cache', MARKETPLACE, SKILLS);
  return codexVersions(cache).map((ver) => join(cache, ver));
}

function otherPluginRoots(env: NodeJS.ProcessEnv, home: string): string[] {
  const agyHome = absEnv(env, 'ANTIGRAVITY_HOME');
  const agyBases = [
    agyHome ? join(agyHome, 'plugins') : join(home, '.gemini', 'antigravity', 'plugins'),
    join(home, '.gemini', 'config', 'plugins'),
  ];
  const copilotPlugins = join(absEnv(env, 'COPILOT_HOME') ?? join(home, '.copilot'), 'installed-plugins');
  const copilotBases = [join(copilotPlugins, MARKETPLACE), join(copilotPlugins, '_direct')];
  return [...agyBases, ...copilotBases].map((base) => join(base, SKILLS));
}

// The skills plugin's install folders on each host, each holding skills/<skill>/SKILL.md: Claude Code's, Codex's in the order
// it picks one, then Antigravity's and Copilot's.
const hostPluginRoots = (env: NodeJS.ProcessEnv, home: string) => [...claudePluginRoots(env, home), ...codexPluginRoots(env, home), ...otherPluginRoots(env, home)];

// The skills folders in the order they are looked at: an explicit one alone, else the one beside this plugin, which is of its release,
// then each host's installs.
function skillRoots(opts: ResolveOptions): string[] {
  const explicit = explicitSkillsRoot(opts);
  if (explicit !== undefined) return explicit ? [explicit] : [];
  const env = opts.env ?? process.env;
  const sibling = siblingRoot(opts);
  return [...(sibling ? [sibling] : []), ...hostPluginRoots(env, absEnv(env, 'HOME') ?? homedir())];
}

/** The skills folder a host registers its skills from: an explicit one, else the one beside this plugin. */
export function resolveSkillsRoot(opts: ResolveOptions = {}): string | null {
  const explicit = explicitSkillsRoot(opts);
  return explicit !== undefined ? explicit : siblingRoot(opts);
}

// The real path of each skills folder that exists, without reading SKILL.md. A symlinked skills/ or <skill>/ subdirectory stays
// visible to the caller's lstatSync checks.
export function externalSkillRoots(opts: ResolveOptions = {}): string[] {
  return [...new Set(skillRoots(opts).flatMap((root) => {
    try { return [realpathSync(root)]; } catch { return []; }
  }))];
}

// The path of <skill>/SKILL.md in the first skills folder that holds it.
export function resolveSkillFile(skillName: string, opts: ResolveOptions = {}): string | null {
  if (!SKILL_NAME.test(skillName)) return null;
  return skillRoots(opts).map((root) => join(root, 'skills', skillName, 'SKILL.md')).find((file) => readText(file) !== null) ?? null;
}

// A script of an installed skill (skills/<skill>/scripts/<script>), or null when the skills are not installed or hold no such script.
// A release holds the script as .mjs and a checkout as .mts, whichever extension the caller names: the plugin's build renames .mts in its own code.
export function skillScript(skill: string, script: string, opts: ResolveOptions = {}): string | null {
  const file = resolveSkillFile(skill, opts);
  if (file === null) return null;
  const base = join(dirname(file), 'scripts', script.replace(/\.m[jt]s$/, ''));
  return [`${base}.mjs`, `${base}.mts`].find((path) => statSync(path, { throwIfNoEntry: false })?.isFile()) ?? null;
}

// The folder of the skills plugin, for a Claude Code worker that loads cedarloom by --plugin-dir and reads none of the user's installs:
// a local copy satisfies cedarloom's dependency on it.
export function claudeDependencyPluginDirs(opts: ResolveOptions = {}): string[] {
  if (explicitSkillsRoot(opts) !== undefined) return [];
  const env = opts.env ?? process.env;
  const sibling = siblingRoot(opts);
  const roots = sibling ? [sibling] : claudePluginRoots(env, absEnv(env, 'HOME') ?? homedir());
  return [...new Set(roots)].filter((root) => statSync(root, { throwIfNoEntry: false })?.isDirectory());
}

// Loads the canonical risk-classes.md reference of the spec skill.
export function loadRiskClasses(opts: ResolveOptions = {}): { path: string; text: string } | null {
  for (const root of skillRoots(opts)) {
    const path = join(root, 'skills', 'spec', 'references', 'risk-classes.md');
    const text = readText(path);
    if (text !== null) return { path, text };
  }
  return null;
}
