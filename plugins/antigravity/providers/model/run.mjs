import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { routes } from "./contract.mjs";
const ROUTES_MS = 1e4;
const SELF = fileURLToPath(import.meta.url);
function openRoutes(models, env = process.env) {
  if (!models.length) return {};
  try {
    const found = JSON.parse(execFileSync(process.execPath, [SELF, "routes", ...models], { encoding: "utf8", cwd: homedir(), env, stdio: ["ignore", "pipe", "ignore"], timeout: ROUTES_MS, killSignal: "SIGKILL", windowsHide: true }));
    return Object.fromEntries(models.map((m) => [m, typeof found[m] === "string" ? found[m] : null]));
  } catch {
    return Object.fromEntries(models.map((m) => [m, null]));
  }
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(SELF);
  } catch {
    return false;
  }
};
if (isMain()) {
  const [command, ...models] = process.argv.slice(2);
  if (command !== "routes" || !models.length) {
    console.error("usage: node run.mjs routes <Hugging Face repo id>...");
    process.exit(1);
  }
  console.log(JSON.stringify(await routes(models, process.env)));
}
export {
  openRoutes
};
