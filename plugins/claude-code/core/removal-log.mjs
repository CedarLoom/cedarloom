import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { escaped } from "./policy.mjs";
import { stamp } from "../shared/log.mjs";
import { redact } from "./redact.mjs";
import { stateFolder } from "./state.mjs";
function logRemoval(repo, issue, command, env = process.env) {
  const dir = join(stateFolder(env), "watcher");
  mkdirSync(dir, { recursive: true, mode: 448 });
  appendFileSync(join(dir, "watcher.log"), `${stamp("warn", escaped(`${repo}#${issue}: removal or body edit passed by actions.removals: ${redact(command).slice(0, 500)}`))}
`, { mode: 384 });
}
export {
  logRemoval
};
