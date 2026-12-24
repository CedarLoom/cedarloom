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
const input = JSON.parse(await text(process.stdin));
const { hook_event_name: event, session_id: session, cwd } = input;
const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};
const plugin = fileURLToPath(new URL("..", import.meta.url));
async function inventoryOf(folder) {
  try {
    const { inventory, keep } = await import("@cedarloom/monitor/inventory");
    const { AGENTS, DEFAULT_AGENT } = await import("@cedarloom/hosts/registry");
    const { servesHost } = await import("@cedarloom/hosts/agent/installs");
    const served = AGENTS.filter((agent) => servesHost(plugin, agent));
    return keep(inventory(served.length === 1 ? served[0] : DEFAULT_AGENT, folder, { model: input.model, effort: input.effort?.level, loaded: [plugin] }));
  } catch (error) {
    process.stderr.write(`cedarloom: the session's inventory was not recorded: ${error.code ?? error.name}
`);
    return null;
  }
}
if (monitor?.scripts && typeof cwd === "string" && isAbsolute(cwd) && real(cwd) !== real(plugin) && typeof session === "string" && /^[\w.:@-]{1,100}$/.test(session)) {
  const repo = loaded.config?.usageRepo(cwd) ?? null;
  const dir = stateFolder();
  try {
    mkdirSync(dir, { recursive: true, mode: 448 });
    appendFileSync(join(dir, "sessions.jsonl"), `${JSON.stringify({ session, repo, at: (/* @__PURE__ */ new Date()).toISOString(), inventory: await inventoryOf(cwd) })}
`);
  } catch (error) {
    process.stderr.write(`cedarloom: the session's repository was not recorded: ${error.message}
`);
  }
}
if ("warning" in loaded) process.stdout.write(JSON.stringify({ systemMessage: loaded.warning, hookSpecificOutput: { hookEventName: event, additionalContext: loaded.notice } }));
