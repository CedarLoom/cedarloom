import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { agent } from "./contract.mjs";
const SELF = fileURLToPath(import.meta.url);
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(SELF);
  } catch {
    return false;
  }
};
if (isMain()) {
  const [command, name, file, ...extra] = process.argv.slice(2);
  const list = command === "models" && (name === "codex" || name === "antigravity") ? agent(name).models : void 0;
  if (extra.length || !file || !list) {
    console.error("usage: node run.mjs models <codex | antigravity> <program file>");
    process.exit(1);
  }
  try {
    const names = await list(file);
    if (!names.length) throw new Error(`${name}: listed no model`);
    console.log(JSON.stringify(names));
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
