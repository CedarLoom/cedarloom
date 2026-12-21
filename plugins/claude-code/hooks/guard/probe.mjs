import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { program } from "../../core/git.mjs";
const OWN = fileURLToPath(new URL("../../", import.meta.url));
const input = (cwd) => JSON.stringify({ hook_event_name: "PreToolUse", session_id: "cedarloom-probe", cwd, tool_name: "Bash", tool_input: { command: "gh pr merge 1 --squash" }, permission_mode: "default" });
function guardProblem(folder = OWN, args = []) {
  const node = program("node");
  if (!node) return "node is not on the PATH";
  const state = mkdtempSync(join(tmpdir(), "cedarloom-guard-"));
  try {
    const out = spawnSync(node, [join(folder, "hooks", "guard", "guard.mjs"), ...args], { cwd: state, env: { ...process.env, XDG_STATE_HOME: state, CLAUDE_PLUGIN_DATA: state }, input: input(state), encoding: "utf8", timeout: 3e4, killSignal: "SIGKILL" });
    if (out.error) return `node did not run it: ${out.error.message}`;
    const lines = out.stderr.split("\n").filter(Boolean);
    if (out.status !== 0) return `it exited with ${out.status ?? out.signal}: ${lines.find((l) => /^\w*Error\b/.test(l)) ?? lines[0] ?? "no error printed"}`;
    let failure;
    try {
      failure = JSON.parse(readFileSync(join(state, "cedarloom", "watcher", "guard-failure.json"), "utf8"));
    } catch {
      return null;
    }
    return `it could not check a call: ${String(failure?.cause)}`;
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
}
export {
  guardProblem
};
