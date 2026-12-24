import { spawnSync } from "node:child_process";
import { skillScript } from "./skills.mjs";
const [skill = "", script = "", ...args] = process.argv.slice(2);
const file = skillScript(skill, script);
if (file === null) {
  console.error(`skill-run: no ${script} of the ${skill} skill: install the cedarloom-skills plugin, or set CEDARLOOM_SKILLS_DIR`);
  process.exitCode = 2;
} else {
  process.exitCode = spawnSync(process.execPath, [file, ...args], { stdio: "inherit", windowsHide: true }).status ?? 2;
}
