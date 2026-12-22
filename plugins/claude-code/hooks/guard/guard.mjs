import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { text } from "node:stream/consumers";
import { parseArgs } from "node:util";
const input = text(process.stdin);
input.catch(() => {
});
try {
  const { runGuard } = await import("./guard-core.mjs");
  const { stdout, stderr } = await runGuard(() => input, { argv: process.argv.slice(2) });
  if (stderr) process.stderr.write(stderr);
  if (stdout) process.stdout.write(stdout);
} catch (error) {
  const cause = String(error instanceof Error ? error.message : error).split("\n")[0];
  const reason = `CedarLoom guard could not run (${cause}), so the call is refused. Run \`cedarloom update\` to repair it.`;
  await input.catch(() => {
  });
  process.stderr.write(`cedarloom: ${reason}
`);
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }));
  try {
    const set = process.env["XDG_STATE_HOME"];
    const folder = join(set && isAbsolute(set) ? set : join(process.env["HOME"] || homedir(), ".local", "state"), "cedarloom", "watcher");
    const { values: { agent } } = parseArgs({ args: process.argv.slice(2), options: { agent: { type: "string" } }, strict: false });
    mkdirSync(folder, { recursive: true, mode: 448 });
    const { writeFileAtomic } = await import("../../shared/atomic-write.mjs");
    writeFileAtomic(join(folder, "guard-failure.json"), `${JSON.stringify({ at: (/* @__PURE__ */ new Date()).toISOString(), agent: typeof agent === "string" && agent ? agent : "claude", cause })}
`);
  } catch {
  }
}
