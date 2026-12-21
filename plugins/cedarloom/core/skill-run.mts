// Runs a script of an installed @cedarloom/skills skill with the arguments after it; its output and exit status are the script's.
// Usage: node skill-run.mts <skill> <script> [<argument>...]
import { spawnSync } from 'node:child_process';
import { skillScript } from './skills.mts';

const [skill = '', script = '', ...args] = process.argv.slice(2);
const file = skillScript(skill, script);
if (file === null) {
  console.error(`skill-run: the ${skill} skill is not installed: install the cedarloom-skills plugin, or set CEDARLOOM_SKILLS_DIR`);
  process.exitCode = 2;
} else {
  process.exitCode = spawnSync(process.execPath, [file, ...args], { stdio: 'inherit', windowsHide: true }).status ?? 1;
}
