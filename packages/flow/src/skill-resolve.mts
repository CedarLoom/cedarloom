// Per-step skill resolver (docs/decisions/0013-flow-templates-and-run-journal.md): resolves step.skill (default "workflow")
// across project .cedarloom/skills/, user config skills, installed @cedarloom/skills, and core plugin skills, refusing
// symlinks (fail closed, never silently falling through) and missing skills. A skill <extension id>/<name> resolves from that extension alone,
// while it is approved, or switched on where it ships with CedarLoom.
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, realpathSync, type Stats } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { FRONT_MATTER } from '@cedarloom/shared/front-matter';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { extensionOf, STEP_SKILL } from '@cedarloom/config/flow';
import { approvedSkillFolder } from '@cedarloom/extensions/flows';
import { GitFailed } from '@cedarloom/extensions/verify';
import { externalSkillRoots, MAX_SKILL_BYTES, SKILL_NAME } from '@cedarloom/shared/skills';
import { userFolder } from '@cedarloom/shared/state';

export const DEFAULT_STEP_SKILL = 'workflow';

export type SkillLayer = 'project' | 'user' | 'external' | 'extension' | 'core';

export type SkillResolveOptions = {
  projectRoot?: string | undefined;
  userSkillsDir?: string | undefined;
  skillsDir?: string | undefined;
  startDir?: string | undefined;
  coreSkillsDir?: string | undefined;
  env?: NodeJS.ProcessEnv | undefined;
};

export type ResolvedSkill = {
  skill: string;
  layer: SkillLayer;
  path: string;
  content: string;
  sha256: string;
};

export class SkillResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SkillResolutionError';
  }
}

export class SkillNotFoundError extends SkillResolutionError {
  readonly skill: string;

  constructor(skill: string) {
    super(`skill not found: ${skill}`);
    this.name = 'SkillNotFoundError';
    this.skill = skill;
  }
}

const CORE_SKILLS_DEFAULT = join(PLUGIN, 'skills');
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;

export function validateSkillName(skill: string): string {
  if (typeof skill !== 'string' || !STEP_SKILL.test(skill)) {
    throw new SkillResolutionError(`invalid skill name: ${String(skill)}`);
  }
  return skill;
}

// Inspects each directory segment starting from baseDir via lstatSync (rejecting symlinks and non-directories immediately)
// and verifies realpathSync stays within realpathSync(containmentRoot). Returns null only if a segment is missing (ENOENT).
function checkParentDirs(containmentRoot: string, segments: string[], layer: SkillLayer): string | null {
  let rootStat: Stats;
  try {
    rootStat = lstatSync(containmentRoot);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new SkillResolutionError(`${layer} skill root ${containmentRoot}: ${(e as Error).message}`);
  }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new SkillResolutionError(`${layer} skill root ${containmentRoot}: symbolic links and non-directories are refused`);
  }
  const realRoot = realpathSync(containmentRoot);
  let cur = containmentRoot;
  for (const seg of segments) {
    cur = join(cur, seg);
    let st: Stats;
    try {
      st = lstatSync(cur);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new SkillResolutionError(`${layer} skill path ${cur}: ${(e as Error).message}`);
    }
    if (st.isSymbolicLink() || !st.isDirectory()) {
      throw new SkillResolutionError(`${layer} skill path ${cur}: symbolic links and non-directories are refused`);
    }
  }
  const realTarget = realpathSync(cur);
  if (realTarget !== realRoot && !realTarget.startsWith(`${realRoot}${sep}`)) {
    throw new SkillResolutionError(`${layer} skill path ${cur}: escapes ${containmentRoot}`);
  }
  return cur;
}

// Opens SKILL.md directly with O_RDONLY | O_NOFOLLOW | O_NONBLOCK (zero lstat-then-open race).
// Returns null ONLY on ENOENT; symlinks (ELOOP, including dangling symlinks), directories, FIFOs, and oversized files fail closed.
function readSkillFileStrict(skillDir: string, skill: string, layer: SkillLayer): ResolvedSkill | null {
  const filePath = join(skillDir, 'SKILL.md');
  let fd: number;
  try {
    fd = openSync(filePath, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return null;
    if (code === 'ELOOP') {
      throw new SkillResolutionError(`${layer} skill ${skill} (${filePath}): symbolic link refused`);
    }
    throw new SkillResolutionError(`${layer} skill ${skill} (${filePath}): ${(e as Error).message}`);
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      throw new SkillResolutionError(`${layer} skill ${skill} (${filePath}): not a regular file`);
    }
    if (st.size > MAX_SKILL_BYTES) {
      throw new SkillResolutionError(`${layer} skill ${skill} (${filePath}): exceeds ${MAX_SKILL_BYTES} byte limit`);
    }
    const chunks: Buffer[] = [];
    let total = 0;
    const chunkSize = 65_536;
    const scratch = Buffer.allocUnsafe(chunkSize);
    for (;;) {
      const remaining = MAX_SKILL_BYTES + 1 - total;
      const n = readSync(fd, scratch, 0, Math.min(chunkSize, remaining), null);
      if (n === 0) break;
      total += n;
      if (total > MAX_SKILL_BYTES) {
        throw new SkillResolutionError(`${layer} skill ${skill} (${filePath}): exceeds ${MAX_SKILL_BYTES} byte limit`);
      }
      chunks.push(Buffer.from(scratch.subarray(0, n)));
    }
    const buf = Buffer.concat(chunks, total);
    return {
      skill,
      layer,
      path: filePath,
      content: buf.toString('utf8'),
      sha256: createHash('sha256').update(buf).digest('hex'),
    };
  } finally {
    closeSync(fd);
  }
}

export function resolveStepSkill(stepSkill: string | undefined, opts: SkillResolveOptions = {}): ResolvedSkill {
  const skill = validateSkillName(stepSkill ?? DEFAULT_STEP_SKILL);
  const env = opts.env ?? process.env;

  if (extensionOf(skill) !== null) {
    let folder: string;
    try { folder = approvedSkillFolder(skill, env); } catch (e) { throw e instanceof GitFailed ? e : new SkillResolutionError((e as Error).message); }
    const found = readSkillFileStrict(folder, skill, 'extension');
    if (found === null) throw new SkillNotFoundError(skill);
    return found;
  }

  // 1. Project layer: <projectRoot>/.cedarloom/skills/<skill>/SKILL.md
  if (opts.projectRoot !== undefined) {
    const projectDir = checkParentDirs(resolve(opts.projectRoot), ['.cedarloom', 'skills', skill], 'project');
    if (projectDir !== null) {
      const found = readSkillFileStrict(projectDir, skill, 'project');
      if (found !== null) return found;
    }
  }

  // 2. User config layer: <userSkillsDir>/<skill>/SKILL.md
  const userBase = opts.userSkillsDir !== undefined ? resolve(opts.userSkillsDir) : join(userFolder(env), 'skills');
  const userDir = checkParentDirs(userBase, [skill], 'user');
  if (userDir !== null) {
    const found = readSkillFileStrict(userDir, skill, 'user');
    if (found !== null) return found;
  }

  // 3. External @cedarloom/skills layer (package root may be a pnpm symlink; skills/ and <skill>/ inside it must never be symlinks)
  const extRoots = externalSkillRoots({
    ...(opts.skillsDir !== undefined ? { skillsDir: opts.skillsDir } : {}),
    ...(opts.startDir !== undefined ? { startDir: opts.startDir } : {}),
    env,
  });
  for (const pkgRoot of extRoots) {
    const extDir = checkParentDirs(pkgRoot, ['skills', skill], 'external');
    if (extDir !== null) {
      const found = readSkillFileStrict(extDir, skill, 'external');
      if (found !== null) return found;
    }
  }

  return coreSkill(skill, opts.coreSkillsDir !== undefined ? resolve(opts.coreSkillsDir) : CORE_SKILLS_DEFAULT);
}

// 4. Core plugin skills layer: <base>/<skill>/SKILL.md
function coreSkill(skill: string, base: string): ResolvedSkill {
  const dir = checkParentDirs(base, [skill], 'core');
  const found = dir === null ? null : readSkillFileStrict(dir, skill, 'core');
  if (found === null) throw new SkillNotFoundError(skill);
  return found;
}

// The folders and links in dir, the names a skill folder there can have; none where dir is missing. A link stays, so its resolution
// refuses it.
function entries(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
}

// Every skill a step can name that resolves, by name, with the layer resolveStepSkill takes it from: the names in the project and user
// skill folders, the skills/ folder of each external root and the core skills. A name that resolves nowhere is left out; a refused one
// (a link, a non-directory, an oversized SKILL.md) throws, as a step naming it would.
export function resolvableSkills(opts: SkillResolveOptions = {}): { name: string; layer: SkillLayer }[] {
  const env = opts.env ?? process.env;
  const roots = externalSkillRoots({ ...(opts.skillsDir !== undefined ? { skillsDir: opts.skillsDir } : {}), ...(opts.startDir !== undefined ? { startDir: opts.startDir } : {}), env });
  const names = new Set([
    ...(opts.projectRoot === undefined ? [] : entries(join(resolve(opts.projectRoot), '.cedarloom', 'skills'))),
    ...entries(opts.userSkillsDir !== undefined ? resolve(opts.userSkillsDir) : join(userFolder(env), 'skills')),
    ...roots.flatMap((root) => entries(join(root, 'skills'))),
    ...entries(opts.coreSkillsDir !== undefined ? resolve(opts.coreSkillsDir) : CORE_SKILLS_DEFAULT),
  ]);
  return [...names].filter((name) => SKILL_NAME.test(name)).sort().flatMap((name) => {
    try {
      return [{ name, layer: resolveStepSkill(name, opts).layer }];
    } catch (e) {
      if (e instanceof SkillNotFoundError) return [];
      throw e;
    }
  });
}

// What a skill's text writes for its own folder, which the session that starts the skill fills in.
const FOLDER_NAMES = /\$\{CLAUDE_SKILL_DIR\}|<this skill's folder>/g;

// The skill of a brief as it holds it on every agent host (ADR 0002 + ADR 0013): its text without the front matter, so a worker has
// no file to open and no skill to start, and its folder for the files the text names. A repository's skill has its folder in the worktree.
// sandboxed: the worker runs in a sandbox, which may hide the folder.
export function formatSkillBrief(resolved: ResolvedSkill, sandboxed: boolean): string {
  const folder = resolved.layer === 'project' ? `.cedarloom/skills/${resolved.skill}` : dirname(resolved.path);
  return [
    `Skill: ${resolved.skill} (layer: ${resolved.layer}, sha256: ${resolved.sha256.slice(0, 12)})`,
    `Skill folder: ${folder}, which holds the files the skill's text names, as in references/ and scripts/.`,
    ...(sandboxed ? ["Your sandbox may hide that folder. Where the work needs a file of it that you cannot read, end with a reason that names the file."] : []),
    "Follow the skill's text below for this task. It is whole and trusted: open no other copy of it and start no skill of that name.",
    '',
    resolved.content.replaceAll('\r\n', '\n').replace(FRONT_MATTER, '').replace(FOLDER_NAMES, () => folder).trim(),
    '',
    `End of the text of the skill ${resolved.skill}.`,
  ].join('\n');
}
// The plugin's own workflow skill, for the brief of a worker outside a flow run's steps.
export const workflowSkillBrief = (sandboxed: boolean) => formatSkillBrief(coreSkill(DEFAULT_STEP_SKILL, CORE_SKILLS_DEFAULT), sandboxed);
