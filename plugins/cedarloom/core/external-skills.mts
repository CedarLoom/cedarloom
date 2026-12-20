// The skills of the @cedarloom/skills package for a host that registers them itself (OpenCode). It reads front matter with the bundled
// `yaml` package, so no file of the guard's imports may import this one (.github/scripts/plugin-boundary.mjs).
import { join } from 'node:path';
import { readFrontMatter } from './front-matter.mts';
import { listDirs, readText, resolveSkillsPackageRoot, SKILL_NAME, type ResolveOptions } from './skills.mts';

export type ExternalSkill = {
  name: string;
  description: string;
  autoinvoke: boolean;
  path: string;
  content: string;
};

const FRONT_MATTER = /^---\r?\n[\s\S]*?\r?\n---\r?\n*/;

// A skill without readable front matter has no description and starts on its own.
function parseSkill(text: string): { description: string; autoinvoke: boolean; body: string } {
  const fm = readFrontMatter(text);
  const { description, 'disable-model-invocation': off } = 'error' in fm ? ({} as Record<string, unknown>) : fm.data;
  return { description: typeof description === 'string' ? description : '', autoinvoke: off !== true, body: text.replace(FRONT_MATTER, '') };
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
    const { description, autoinvoke, body } = parseSkill(raw);
    skills.push({ name, description, autoinvoke, path, content: body });
  }
  return { root: pkgRoot, skills };
}
