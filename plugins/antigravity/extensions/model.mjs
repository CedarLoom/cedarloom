import { realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { help } from "../core/help.mjs";
import { stateFolder } from "../core/state.mjs";
import { parseExtensionProvider } from "./manifest.mjs";
import { escapeLines, runExtensionProvider } from "./run.mjs";
const USAGE = "usage: node model.mjs up <extension id>/<provider> <model> | status <extension id>/<provider> | down <extension id>/<provider>";
const DOWN_MS = 9e4;
const SELF = fileURLToPath(import.meta.url);
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(SELF);
  } catch {
    return false;
  }
};
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  const [sub, name = "", ...rest] = process.argv.slice(2);
  const ref = parseExtensionProvider(name);
  if (!ref || !(sub === "up" ? rest.length === 1 : (sub === "status" || sub === "down") && rest.length === 0)) {
    console.error(USAGE);
    process.exit(2);
  }
  const args = sub === "up" ? ["up", JSON.stringify({ model: rest[0] })] : [sub];
  try {
    const res = await runExtensionProvider(join(stateFolder(process.env), "extensions"), ref.id, ref.provider, "model", args, sub === "down" ? { timeoutMs: DOWN_MS } : {});
    if (!("output" in res)) throw new Error(`${name} ${sub} refused`);
    console.log(JSON.stringify(res.output));
  } catch (e) {
    console.error(escapeLines(e.message).replaceAll("\n", "; "));
    process.exit(1);
  }
}
export {
  DOWN_MS
};
