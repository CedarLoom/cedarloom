import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { configHome } from "../core/config.mjs";
import { writeFileAtomic } from "../shared/atomic-write.mjs";
const source = fileURLToPath(new URL("agents/", import.meta.url));
const target = join(configHome(process.env), "opencode", "agents");
mkdirSync(target, { recursive: true });
const names = readdirSync(source).filter((name) => name.endsWith(".md"));
for (const name of names) {
  writeFileAtomic(join(target, name), readFileSync(join(source, name)), { mode: 420 });
}
console.log(`${names.length} agents installed in ${target}`);
