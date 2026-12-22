import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stateFolder } from "../../core/state.mjs";
const BRIDGE = fileURLToPath(new URL("../../extensions/batch.mjs", import.meta.url));
const BRIDGE_MS = 181 * 6e4;
const NAME = /^[a-z][a-z0-9-]{0,63}$/;
function declaresBatch(id, name, env = process.env) {
  if (!NAME.test(id) || !NAME.test(name)) return false;
  try {
    const manifest = JSON.parse(readFileSync(join(stateFolder(env), "extensions", id, "cedarloom-extension.json"), "utf8"));
    return Array.isArray(manifest.providers) && manifest.providers.some((p) => p?.name === name && p.capability === "batch");
  } catch {
    return false;
  }
}
const why = (e) => {
  const line = String(e.stderr ?? "").trim().split("\n").at(-1)?.trim() ?? "";
  if (line) return line.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 500);
  const { code, signal, status } = e;
  if (code === "ETIMEDOUT" || signal) return `it ran past its time or ended with ${String(signal ?? "SIGKILL")}`;
  if (typeof code === "string") return `it did not run (${code})`;
  return typeof status === "number" ? `it exited with ${status}` : "it printed no JSON";
};
const extensionBatch = (name) => ({
  name,
  run: (model, prompts, env = process.env) => {
    try {
      const out = execFileSync(process.execPath, [BRIDGE, "run", name], { input: JSON.stringify({ model, prompts }), encoding: "utf8", cwd: homedir(), env, timeout: BRIDGE_MS, killSignal: "SIGTERM", maxBuffer: 80 << 20, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      return JSON.parse(out).answers;
    } catch (e) {
      throw new Error(`batch provider ${name} run failed: ${why(e)}`);
    }
  }
});
export {
  declaresBatch,
  extensionBatch
};
