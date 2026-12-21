import { copyFileSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { configHome } from "../core/config.mjs";
const source = fileURLToPath(new URL("agents/", import.meta.url));
const target = join(configHome(process.env), "opencode", "agents");
mkdirSync(target, { recursive: true });
const names = readdirSync(source).filter((name) => name.endsWith(".md"));
for (const name of names) {
  const temp = join(target, `.${name}.${process.pid}.tmp`);
  copyFileSync(join(source, name), temp);
  renameSync(temp, join(target, name));
}
console.log(`${names.length} agents installed in ${target}`);
