import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stateFolder } from "../core/state.mjs";
import { escaped } from "../core/policy.mjs";
const STALE = 15 * 6e4;
const FILE = join(stateFolder(), "watcher", "status-line.json");
function statusLine(file = FILE, now = Date.now()) {
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  if (!text) return "";
  const s = JSON.parse(text);
  const count = (n) => Number.isInteger(n) && n >= 0;
  const at = typeof s?.at === "string" ? Date.parse(s.at) : NaN;
  if (!s || !count(s.running) || !count(s.steps) || Number.isNaN(at) || !(s.next === null || typeof s.next === "string") || !Array.isArray(s.red) || !s.red.every((r) => typeof r === "string")) throw new Error("not a status summary; cedarloom status writes it again");
  return [
    `cedarloom: ${s.running} running`,
    `${s.steps} owner step${s.steps === 1 ? "" : "s"}`,
    ...s.next ? [`next ${escaped(s.next)}`] : []
  ].join(", ") + s.red.map((r) => ` | red ${escaped(r)}`).join("") + (now - at > STALE ? ` (${Math.floor((now - at) / 6e4)}m ago)` : "");
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) {
  const file = process.argv[2] ?? FILE;
  try {
    const out = statusLine(file);
    if (out) console.log(out);
  } catch (e) {
    console.error(`${file}: ${e.message}`);
    process.exitCode = 1;
  }
}
export {
  statusLine
};
