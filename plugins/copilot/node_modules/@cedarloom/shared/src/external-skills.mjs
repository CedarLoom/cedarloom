import { join } from "node:path";
import { FRONT_MATTER, readFrontMatter } from "./front-matter.mjs";
import { listDirs, readText, resolveSkillsPackageRoot, SKILL_NAME } from "./skills.mjs";
function parseSkill(text) {
  const fm = readFrontMatter(text);
  const { description, "disable-model-invocation": off } = "error" in fm ? {} : fm.data;
  return { description: typeof description === "string" ? description : "", autoinvoke: off !== true, body: text.replace(/\r\n/g, "\n").replace(FRONT_MATTER, "").replace(/^\n+/, "") };
}
function loadExternalSkills(opts = {}) {
  const pkgRoot = resolveSkillsPackageRoot(opts);
  if (!pkgRoot) return { root: null, skills: [] };
  const skillsDir = join(pkgRoot, "skills");
  const skills = [];
  for (const name of listDirs(skillsDir).sort()) {
    if (!SKILL_NAME.test(name)) continue;
    const path = join(skillsDir, name, "SKILL.md");
    const raw = readText(path);
    if (raw === null) continue;
    const { description, autoinvoke, body } = parseSkill(raw);
    skills.push({ name, description, autoinvoke, path, content: body });
  }
  return { root: pkgRoot, skills };
}
export {
  loadExternalSkills
};
