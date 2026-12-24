import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
const input = text(process.stdin);
input.catch(() => {
});
const { values: { agent, locked, environment } } = parseArgs({ args: process.argv.slice(2), options: { agent: { type: "string" }, locked: { type: "string" }, environment: { type: "string" } }, strict: false });
try {
  if (locked === void 0) await import("@cedarloom/shared/compile-cache").catch(() => {
  });
  const env = environment === void 0 ? process.env : (await import("@cedarloom/guard/locked")).sessionEnv(Number(environment));
  const { runGuard } = await import("@cedarloom/guard/guard-core");
  const { stdout, stderr } = await runGuard(() => input, { argv: process.argv.slice(2), env, locked: locked === void 0 ? void 0 : String(locked) });
  if (stderr) process.stderr.write(stderr);
  if (stdout) process.stdout.write(stdout);
} catch (error) {
  const cause = String(error instanceof Error ? error.message : error).split("\n")[0];
  const clone = resolve(fileURLToPath(new URL("../../", import.meta.url)));
  const repair = locked !== void 0 ? "the update steps of `cedarloom guard lock` as an administrator" : await import("@cedarloom/hosts/registry").then(
    ({ HOSTS, DEFAULT_AGENT }) => HOSTS[agent ?? DEFAULT_AGENT].install("stable")[0]?.startsWith("git clone") ? `\`git -C "${clone}" restore . && git -C "${clone}" pull\`` : "`cedarloom update`"
  ).catch(() => `\`cedarloom update\`, or in a clone \`git -C "${clone}" restore . && git -C "${clone}" pull\`,`);
  const reason = `CedarLoom guard could not run (${cause}), so the call is refused. Run ${repair} to repair it. [guard-error]`;
  await input.catch(() => {
  });
  process.stderr.write(`cedarloom: ${reason}
`);
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }));
  if (locked === void 0) try {
    const set = process.env["XDG_STATE_HOME"], own = process.env["CEDARLOOM_STATE_DIR"];
    const folder = join(own && isAbsolute(own) ? own : join(set && isAbsolute(set) ? set : join(process.env["HOME"] || homedir(), ".local", "state"), "cedarloom"), "watcher");
    mkdirSync(folder, { recursive: true, mode: 448 });
    const { writeFileAtomic } = await import("@cedarloom/shared/atomic-write");
    writeFileAtomic(join(folder, "guard-failure.json"), `${JSON.stringify({ at: (/* @__PURE__ */ new Date()).toISOString(), agent: typeof agent === "string" && agent ? agent : "claude", cause })}
`);
  } catch {
  }
}
