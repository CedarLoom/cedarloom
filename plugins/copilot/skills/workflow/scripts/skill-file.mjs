#!/usr/bin/env node
import { resolveSkillFile, skillScript } from "@cedarloom/shared/skills";
import { help } from "@cedarloom/shared/help";
const args = process.argv.slice(2);
if (!help(import.meta.url, args)) {
  const [skill = "", script] = args;
  const file = script === void 0 ? resolveSkillFile(skill) : skillScript(skill, script);
  if (file === null) {
    console.error(`skill-file: no ${script ?? "SKILL.md"} of the ${skill} skill: install the cedarloom-skills plugin, or set CEDARLOOM_SKILLS_DIR`);
    process.exitCode = 2;
  } else console.log(file);
}
