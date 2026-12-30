import { spawn } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const root = new URL("../", import.meta.url);
const plugin = JSON.parse(readFileSync(new URL("opencode/plugin.json", root), "utf8"));
const warn = (line) => process.stderr.write(`${line}
`);
async function runScript([script, ...args], input, folder) {
  const { program } = await import("@cedarloom/shared/git");
  return new Promise((resolve, reject) => {
    const node = program("node");
    if (!node) return reject(new Error("no node on PATH"));
    const child = spawn(node, [fileURLToPath(new URL(script, root)), ...args], { cwd: folder, timeout: 25e3, killSignal: "SIGKILL", windowsHide: true });
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      out += chunk;
    });
    child.stderr.pipe(process.stderr, { end: false });
    child.on("error", reject);
    child.on("close", (status, signal) => {
      if (status !== 0) return reject(new Error(`it exited with ${status ?? signal}`));
      try {
        resolve(out.trim() ? JSON.parse(out) : {});
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.on("error", () => {
    }).end(JSON.stringify(input));
  });
}
async function startContext(scripts, sessionID, folder, run = runScript) {
  const parts = await Promise.all(scripts.map(async ({ args }) => {
    try {
      const out = await run(args, { hook_event_name: "SessionStart", session_id: sessionID, cwd: folder, source: "startup" }, folder);
      if (out.systemMessage) warn(out.systemMessage);
      return out.hookSpecificOutput?.additionalContext ?? "";
    } catch (error) {
      return `cedarloom: the OpenCode hook ${args[0]} failed (${error.message}); this session runs without it.`;
    }
  }));
  return parts.filter(Boolean).join("\n");
}
const live = (script) => script.args[0] === "hooks/ask/ask.mjs";
async function awayState(folder) {
  const [{ machineEnd, machineText }, { userFolder }] = await Promise.all([import("@cedarloom/guard/window-file"), import("@cedarloom/shared/state")]);
  const now = Date.now();
  const configs = [userFolder(), folder].map((dir) => statSync(join(dir, "cedarloom.json"), { throwIfNoEntry: false })?.mtimeMs);
  return JSON.stringify([String(machineEnd(now, process.env)), machineText("by", process.env), new Date(now).toDateString(), configs]);
}
const MCP = "<server>_<tool>";
async function mcpName(tool, list) {
  if (!tool.includes("_")) return null;
  let servers;
  try {
    servers = (await list()).map(({ name }) => name.replace(/[^\w-]/g, "_"));
  } catch {
    return `mcp__${tool}`;
  }
  const server = servers.filter((name) => tool.startsWith(`${name}_`)).sort((a, b) => b.length - a.length)[0];
  return server === void 0 ? null : `mcp__${server}__${tool.slice(server.length + 1)}`;
}
function permissionCalls({ action, resources, metadata, sessionID, source }, judged) {
  if (action === "opencode_api") return resources.map((request) => ["shell", { command: `opencode api ${request.replace(`/api/session/${sessionID}/`, "/api/session/self/").split(" ").map((word) => `'${word.replaceAll("'", "'\\''")}'`).join(" ")}` }]);
  if (action === "shell" && metadata && "automation" in metadata) return [["shell", { command: metadata["command"] }]];
  if (action === "edit" && !(source && judged.has(source.id))) return resources.map((path) => ["write", { path }]);
  return [];
}
var opencode_default = {
  id: "cedarloom",
  async setup(ctx) {
    const folder = ctx.location.directory;
    const skills = await import("@cedarloom/shared/skills").catch((error) => {
      warn(`cedarloom: the skills could not load (${error.message.split("\n")[0]}); portable skills were not registered.`);
    });
    const external = skills && await import("@cedarloom/shared/external-skills").then((m) => m.loadExternalSkills(), (e) => ({ root: null, skills: [], error: e.message.split("\n")[0] }));
    await ctx.skill.transform((editor) => {
      const added = /* @__PURE__ */ new Set();
      for (const { name, description, autoinvoke } of plugin.skills) {
        const path = fileURLToPath(new URL(`skills/${name}/SKILL.md`, root));
        editor.add({ id: `cedarloom-${name}`, name, description, path, content: readFileSync(path, "utf8").replace(/^---\n[\s\S]*?\n---\n+/, "") });
        if (!autoinvoke) editor.update(`cedarloom-${name}`, (skill) => {
          skill.autoinvoke = false;
        });
        added.add(name);
      }
      if (!skills || !external) return;
      if ("error" in external) {
        warn(`cedarloom: portable skills were not registered: ${external.error}`);
        return;
      }
      if (!external.root) {
        warn(`cedarloom: no cedarloom-skills folder beside the plugin's; portable skills were not registered.`);
        return;
      }
      for (const skill of external.skills) {
        if (added.has(skill.name)) continue;
        const id = `${skills.SKILLS}-${skill.name}`;
        editor.add({ id, name: skill.name, description: skill.description, path: skill.path, content: skill.content });
        if (!skill.autoinvoke) editor.update(id, (entry) => {
          entry.autoinvoke = false;
        });
        added.add(skill.name);
      }
    });
    const skillsRoot = external?.root;
    const mishap = skillsRoot ? ["mjs", "mts"].map((type) => join(skillsRoot, "hooks", `mishap-hook.${type}`)).find((path) => existsSync(path)) : void 0;
    const starts = [...plugin.hooks.SessionStart, ...mishap ? [{ args: [pathToFileURL(mishap).href, "--agent", "opencode"] }] : []];
    const started = /* @__PURE__ */ new Map();
    let last;
    const runLive = async (...run) => {
      const state = await awayState(folder).catch(() => void 0);
      if (!last || state === void 0 || last.state !== state) last = { state, out: await runScript(...run) };
      return last.out;
    };
    await ctx.session.hook("context", async (event) => {
      let once = started.get(event.sessionID);
      if (once === void 0) started.set(event.sessionID, once = startContext(starts.filter((s) => !live(s)), event.sessionID, folder));
      const context = [await startContext(starts.filter(live), event.sessionID, folder, runLive), await once].filter(Boolean).join("\n");
      if (context) event.system.push({ type: "text", text: context });
    });
    const judge = async (scripts, tool, input, sessionID) => {
      for (const { args, block } of scripts) {
        let out;
        try {
          out = await runScript(args, { hook_event_name: "PreToolUse", session_id: sessionID, cwd: folder, tool_name: tool, tool_input: input, permission_mode: "default" }, folder);
        } catch (error) {
          const message = `cedarloom: the OpenCode hook ${args[0]} failed (${error.message})`;
          if (block) throw new Error(`${message}, so the call is refused.`);
          warn(`${message}; the call goes through.`);
          continue;
        }
        const hook = out.hookSpecificOutput;
        if (hook?.permissionDecision === "deny") throw new Error(hook.permissionDecisionReason);
      }
    };
    const files = /* @__PURE__ */ new Set();
    await ctx.tool.hook("execute.before", async (event) => {
      const own = plugin.hooks.PreToolUse[event.tool], mcp = own ? null : await mcpName(event.tool, () => ctx.mcp.list());
      await judge(own ?? (mcp === null ? [] : plugin.hooks.PreToolUse[MCP] ?? []), mcp ?? event.tool, event.input, event.sessionID);
      if (own && event.tool !== "shell") files.add(event.id);
    });
    await ctx.tool.hook("execute.after", async (event) => {
      files.delete(event.id);
    });
    await ctx.permission.hook("evaluate", async (event) => {
      if (event.effect === "deny") return;
      try {
        for (const [tool, input] of permissionCalls(event, files)) await judge(plugin.hooks.PreToolUse[tool], tool, input, event.sessionID);
      } catch (error) {
        event.effect = "deny";
        event.message = error.message;
      }
    });
  }
};
if (import.meta.main) {
  const [flag, ...args] = process.argv.slice(2);
  try {
    if (flag !== "--away") throw new Error("usage: node hooks/opencode.mjs --away [<span>|off]");
    const input = { hook_event_name: "UserPromptExpansion", command_name: "cedarloom:away", command_args: args.join(" "), cwd: process.cwd(), permission_mode: "default" };
    const line = (await runScript(["hooks/ask/ask.mjs", "--agent", "opencode"], input, process.cwd())).hookSpecificOutput?.additionalContext;
    process.stdout.write(`${line ?? "The away command changed nothing: the away feature is off."}
`);
  } catch (error) {
    process.stderr.write(`cedarloom: the away command failed (${error.message}); nothing changed.
`);
    process.exitCode = 1;
  }
}
export {
  opencode_default as default
};
