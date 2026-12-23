import { appendFileSync, mkdirSync, realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { stateFolder } from "@cedarloom/shared/state";
await import("@cedarloom/shared/compile-cache").catch(() => {
});
const { hookConfig } = await import("@cedarloom/config/hook-config");
const loaded = await hookConfig("monitor");
const monitor = "warning" in loaded ? void 0 : loaded.settings.monitor;
if (monitor && !monitor.scripts) process.exit(0);
const { hook_event_name: event, session_id: session, cwd } = JSON.parse(await text(process.stdin));
const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};
const agentFolder = typeof cwd === "string" && isAbsolute(cwd) && real(cwd) !== real(fileURLToPath(new URL("..", import.meta.url)));
const repo = monitor?.scripts && agentFolder && typeof session === "string" && /^[\w.:@-]{1,100}$/.test(session) ? loaded.config?.usageRepo(cwd) : void 0;
if (repo) {
  const dir = stateFolder();
  try {
    mkdirSync(dir, { recursive: true, mode: 448 });
    appendFileSync(join(dir, "sessions.jsonl"), `${JSON.stringify({ session, repo, at: (/* @__PURE__ */ new Date()).toISOString() })}
`);
  } catch (error) {
    process.stderr.write(`cedarloom: the session's repository was not recorded: ${error.message}
`);
  }
}
if ("warning" in loaded) process.stdout.write(JSON.stringify({ systemMessage: loaded.warning, hookSpecificOutput: { hookEventName: event, additionalContext: loaded.notice } }));
