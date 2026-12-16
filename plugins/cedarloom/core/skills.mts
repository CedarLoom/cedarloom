// Locates the pinned @cedarloom/skills package or host-installed skill plugins and reads their SKILL.md and shared references.
import { readFileSync, readdirSync } from 'node:fs';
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
  skillsDir?: string;
  startDir?: string;
  env?: NodeJS.ProcessEnv;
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

// Package root of @cedarloom/skills: explicit option, absolute CEDARLOOM_SKILLS_DIR, or nearest node_modules/@cedarloom/skills walking upward via dirname().
export function resolveSkillsPackageRoot(opts: ResolveOptions = {}): string | null {
  const env = opts.env ?? process.env;
  if (opts.skillsDir) {
    return readText(join(opts.skillsDir, 'package.json')) !== null ? opts.skillsDir : null;
  }
  const envDir = env['CEDARLOOM_SKILLS_DIR'];
  if (envDir && isAbsolute(envDir)) {
    return readText(join(envDir, 'package.json')) !== null ? envDir : null;
  }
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
  const configDir = env['CLAUDE_CONFIG_DIR'] || join(home, '.claude');
  const raw = readText(join(configDir, 'plugins', 'installed_plugins.json'));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { plugins?: Record<string, { installPath?: string }[]> };
    const entries = parsed.plugins?.[`cedarloom-${skillName}@${marketplace}`] ?? [];
    return entries.map((e) => e.installPath).filter((p): p is string => typeof p === 'string' && p.length > 0).map((p) => join(p, 'skills', skillName, 'SKILL.md'));
  } catch {
    return [];
  }
}

function codexSkillPaths(skillName: string, pin: SkillsPin, env: NodeJS.ProcessEnv, home: string): string[] {
  const codexHome = env['CODEX_HOME'] || join(home, '.codex');
  const cache = join(codexHome, 'plugins', 'cache', pin.marketplace);
  const out: string[] = [];
  for (const pluginName of [pin.bundle, `cedarloom-${skillName}`]) {
    const versions = listDirs(join(cache, pluginName)).sort().toReversed();
    for (const ver of versions) out.push(join(cache, pluginName, ver, 'skills', skillName, 'SKILL.md'));
  }
  return out;
}

function hostPluginSkillPaths(skillName: string, pin: SkillsPin, env: NodeJS.ProcessEnv, home: string): string[] {
  const agyBases = [
    env['ANTIGRAVITY_HOME'] ? join(env['ANTIGRAVITY_HOME'], 'plugins') : join(home, '.gemini', 'antigravity', 'plugins'),
    join(home, '.gemini', 'config', 'plugins'),
  ];
  const copilotBase = join(env['COPILOT_HOME'] || join(home, '.copilot'), 'installed-plugins', pin.marketplace);
  const out: string[] = [];
  for (const base of [...agyBases, copilotBase]) {
    out.push(join(base, pin.bundle, 'skills', skillName, 'SKILL.md'));
    out.push(join(base, `cedarloom-${skillName}`, 'skills', skillName, 'SKILL.md'));
  }
  return out;
}

// Resolves <skill>/SKILL.md from @cedarloom/skills in node_modules or from Claude Code, Codex, Antigravity or Copilot CLI installs.
export function resolveSkillFile(skillName: string, opts: ResolveOptions = {}): string | null {
  if (!SKILL_NAME.test(skillName)) return null;
  const env = opts.env ?? process.env;
  const pkgRoot = resolveSkillsPackageRoot(opts);
  if (pkgRoot) {
    const direct = join(pkgRoot, 'skills', skillName, 'SKILL.md');
    if (readText(direct) !== null) return direct;
  }
  const pin = skillsVersion();
  const home = env['HOME'] || homedir();
  const candidates = [
    ...claudeSkillPaths(skillName, pin.marketplace, env, home),
    ...codexSkillPaths(skillName, pin, env, home),
    ...hostPluginSkillPaths(skillName, pin, env, home),
  ];
  for (const candidate of candidates) {
    if (readText(candidate) !== null) return candidate;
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

// Loads the canonical risk-classes.md reference from @cedarloom/skills (npm package or host-installed cedarloom-spec plugin).
export function loadRiskClasses(opts: ResolveOptions = {}): { path: string; text: string } | null {
  const pkgRoot = resolveSkillsPackageRoot(opts);
  if (pkgRoot) {
    const direct = join(pkgRoot, 'skills', 'spec', 'references', 'risk-classes.md');
    const text = readText(direct);
    if (text !== null) return { path: direct, text };
  }
  const specSkill = resolveSkillFile('spec', opts);
  if (!specSkill) return null;
  const refPath = join(dirname(specSkill), 'references', 'risk-classes.md');
  const text = readText(refPath);
  return text !== null ? { path: refPath, text } : null;
}
