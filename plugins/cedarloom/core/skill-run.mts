// Runs a script of an installed @cedarloom/skills skill with the arguments after it; its output and exit status are the script's.
// Usage: node skill-run.mts <skill> <script> [<argument>...]
import { spawnSync } from 'node:child_process';
import { skillScript } from './skills.mts';

const [skill = '', script = '', ...args] = process.argv.slice(2);
let file: string | null = null;
try {
  file = skillScript(skill, script);
} catch (error) {
  // A package or copy that cannot be read is a usage-class failure (2), not the script's own status 1.
  console.error(`skill-run: ${(error as Error).message}`);
  process.exit(2);
}
if (file === null) {
  console.error(`skill-run: no ${script} of the ${skill} skill: install the cedarloom-skills plugin, or set CEDARLOOM_SKILLS_DIR`);
  process.exitCode = 2;
} else {
  // A child that did not run to an exit is a usage-class failure (2), not the script's own status 1.
  process.exitCode = spawnSync(process.execPath, [file, ...args], { stdio: 'inherit', windowsHide: true }).status ?? 2;
}
