#!/usr/bin/env node
// Prints the path of a skill's text of the cedarloom-skills plugin, or of one of its scripts: only the user starts those skills, so an
// agent whose work needs one reads its file. Exit 2 when the plugin holds no such file.
// Usage: node skill-file.mts <skill> [<script>] [--help]
import { resolveSkillFile, skillScript } from '@cedarloom/shared/skills';
import { help } from '@cedarloom/shared/help';

const args = process.argv.slice(2);
if (!help(import.meta.url, args)) {
  const [skill = '', script] = args;
  const file = script === undefined ? resolveSkillFile(skill) : skillScript(skill, script);
  if (file === null) {
    console.error(`skill-file: no ${script ?? 'SKILL.md'} of the ${skill} skill: install the cedarloom-skills plugin, or set CEDARLOOM_SKILLS_DIR`);
    process.exitCode = 2;
  } else console.log(file);
}
