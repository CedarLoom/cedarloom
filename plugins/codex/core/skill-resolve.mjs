import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { externalSkillRoots, SKILL_NAME } from "./skills.mjs";
import { userFolder } from "./state.mjs";
const DEFAULT_STEP_SKILL = "workflow";
const MAX_SKILL_BYTES = 256 * 1024;
class SkillResolutionError extends Error {
  constructor(message) {
    super(message);
    this.name = "SkillResolutionError";
  }
}
class SkillNotFoundError extends SkillResolutionError {
  skill;
  constructor(skill) {
    super(`skill not found: ${skill}`);
    this.name = "SkillNotFoundError";
    this.skill = skill;
  }
}
const CORE_SKILLS_DEFAULT = fileURLToPath(new URL("../skills", import.meta.url));
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;
function validateSkillName(skill) {
  if (typeof skill !== "string" || !SKILL_NAME.test(skill)) {
    throw new SkillResolutionError(`invalid skill name: ${String(skill)}`);
  }
  return skill;
}
function checkParentDirs(containmentRoot, segments, layer) {
  let rootStat;
  try {
    rootStat = lstatSync(containmentRoot);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw new SkillResolutionError(`${layer} skill root ${containmentRoot}: ${e.message}`);
  }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new SkillResolutionError(`${layer} skill root ${containmentRoot}: symbolic links and non-directories are refused`);
  }
  const realRoot = realpathSync(containmentRoot);
  let cur = containmentRoot;
  for (const seg of segments) {
    cur = join(cur, seg);
    let st;
    try {
      st = lstatSync(cur);
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw new SkillResolutionError(`${layer} skill path ${cur}: ${e.message}`);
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
function readSkillFileStrict(skillDir, skill, layer) {
  const filePath = join(skillDir, "SKILL.md");
  let fd;
  try {
    fd = openSync(filePath, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (e) {
    const code = e.code;
    if (code === "ENOENT") return null;
    if (code === "ELOOP") {
      throw new SkillResolutionError(`${layer} skill ${skill} (${filePath}): symbolic link refused`);
    }
    throw new SkillResolutionError(`${layer} skill ${skill} (${filePath}): ${e.message}`);
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      throw new SkillResolutionError(`${layer} skill ${skill} (${filePath}): not a regular file`);
    }
    if (st.size > MAX_SKILL_BYTES) {
      throw new SkillResolutionError(`${layer} skill ${skill} (${filePath}): exceeds ${MAX_SKILL_BYTES} byte limit`);
    }
    const chunks = [];
    let total = 0;
    const chunkSize = 65536;
    const scratch = Buffer.allocUnsafe(chunkSize);
    for (; ; ) {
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
      content: buf.toString("utf8"),
      sha256: createHash("sha256").update(buf).digest("hex")
    };
  } finally {
    closeSync(fd);
  }
}
function resolveStepSkill(stepSkill, opts = {}) {
  const skill = validateSkillName(stepSkill ?? DEFAULT_STEP_SKILL);
  const env = opts.env ?? process.env;
  if (opts.projectRoot !== void 0) {
    const projectDir = checkParentDirs(resolve(opts.projectRoot), [".cedarloom", "skills", skill], "project");
    if (projectDir !== null) {
      const found = readSkillFileStrict(projectDir, skill, "project");
      if (found !== null) return found;
    }
  }
  const userBase = opts.userSkillsDir !== void 0 ? resolve(opts.userSkillsDir) : join(userFolder(env), "skills");
  const userDir = checkParentDirs(userBase, [skill], "user");
  if (userDir !== null) {
    const found = readSkillFileStrict(userDir, skill, "user");
    if (found !== null) return found;
  }
  const extRoots = externalSkillRoots({
    ...opts.skillsDir !== void 0 ? { skillsDir: opts.skillsDir } : {},
    ...opts.startDir !== void 0 ? { startDir: opts.startDir } : {},
    env
  });
  for (const pkgRoot of extRoots) {
    const extDir = checkParentDirs(pkgRoot, ["skills", skill], "external");
    if (extDir !== null) {
      const found = readSkillFileStrict(extDir, skill, "external");
      if (found !== null) return found;
    }
  }
  const coreBase = opts.coreSkillsDir !== void 0 ? resolve(opts.coreSkillsDir) : CORE_SKILLS_DEFAULT;
  const coreDir = checkParentDirs(coreBase, [skill], "core");
  if (coreDir !== null) {
    const found = readSkillFileStrict(coreDir, skill, "core");
    if (found !== null) return found;
  }
  throw new SkillNotFoundError(skill);
}
function entries(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name);
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
}
function resolvableSkills(opts = {}) {
  const env = opts.env ?? process.env;
  const roots = externalSkillRoots({ ...opts.skillsDir !== void 0 ? { skillsDir: opts.skillsDir } : {}, ...opts.startDir !== void 0 ? { startDir: opts.startDir } : {}, env });
  const names = /* @__PURE__ */ new Set([
    ...opts.projectRoot === void 0 ? [] : entries(join(resolve(opts.projectRoot), ".cedarloom", "skills")),
    ...entries(opts.userSkillsDir !== void 0 ? resolve(opts.userSkillsDir) : join(userFolder(env), "skills")),
    ...roots.flatMap((root) => entries(join(root, "skills"))),
    ...entries(opts.coreSkillsDir !== void 0 ? resolve(opts.coreSkillsDir) : CORE_SKILLS_DEFAULT)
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
function formatStepSkillBrief(resolved) {
  return [
    `Step skill: ${resolved.skill} (layer: ${resolved.layer}, sha256: ${resolved.sha256.slice(0, 12)})`,
    `Skill file: ${resolved.path}`,
    "Follow the instructions in the resolved skill file above for this step."
  ].join("\n");
}
export {
  DEFAULT_STEP_SKILL,
  MAX_SKILL_BYTES,
  SkillNotFoundError,
  SkillResolutionError,
  formatStepSkillBrief,
  resolvableSkills,
  resolveStepSkill,
  validateSkillName
};
