import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveConfig } from "./config.mjs";
const SKILLS = fileURLToPath(new URL("../skills", import.meta.url));
function filesOf(folder, prefix = "") {
  return readdirSync(folder, { withFileTypes: true }).toSorted((a, b) => a.name < b.name ? -1 : 1).flatMap((d) => {
    if (d.name === "node_modules") return [];
    return d.isDirectory() ? filesOf(join(folder, d.name), `${prefix}${d.name}/`) : [`${prefix}${d.name}\0${createHash("sha256").update(readFileSync(join(folder, d.name))).digest("hex")}`];
  });
}
let skills;
const skillHash = () => skills ??= createHash("sha256").update(filesOf(SKILLS).join("\n")).digest("hex");
function fingerprintOf(repo, env = process.env) {
  try {
    const { flow, models } = resolveConfig({ project: null, ...repo === null ? {} : { repo }, env });
    return { configFingerprint: createHash("sha256").update(JSON.stringify([flow, models, skillHash()])).digest("hex").slice(0, 16) };
  } catch {
    return {};
  }
}
export {
  fingerprintOf
};
