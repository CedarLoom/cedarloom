import { spawn } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
const root = new URL("../", import.meta.url);
const plugin = JSON.parse(readFileSync(new URL("opencode/plugin.json", root), "utf8"));
const warn = (line) => process.stderr.write(`${line}
`);
async function runScript([script, ...args], input, folder) {
  const { program } = await import("../core/git.mjs");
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
async function startContext(scripts, sessionID, folder) {
  const parts = await Promise.all(scripts.map(async ({ args }) => {
    try {
      const out = await runScript(args, { hook_event_name: "SessionStart", session_id: sessionID, cwd: folder, source: "startup" }, folder);
      if (out.systemMessage) warn(out.systemMessage);
      return out.hookSpecificOutput?.additionalContext ?? "";
    } catch (error) {
      return `cedarloom: the OpenCode hook ${args[0]} failed (${error.message}); this session runs without it.`;
    }
  }));
  return parts.filter(Boolean).join("\n");
}
const live = (script) => script.args[0] === "hooks/ask/ask.mjs";
var opencode_default = {
  id: "cedarloom",
  async setup(ctx) {
    const folder = ctx.location.directory;
    const skills = await import("../core/skills.mjs").catch((error) => {
      warn(`cedarloom: the skills could not load (${error.message.split("\n")[0]}); portable skills were not registered.`);
    });
    const external = skills && await import("../core/external-skills.mjs").then((m) => m.loadExternalSkills(), (e) => ({ root: null, skills: [], error: e.message.split("\n")[0] }));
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
      const pin = skills.skillsVersion();
      if ("error" in external) {
        warn(`cedarloom: portable skills were not registered: ${external.error}`);
        return;
      }
      if (!external.root) {
        warn(`cedarloom: ${pin.package}@${pin.version} is not installed; portable skills were not registered.`);
        return;
      }
      for (const skill of external.skills) {
        if (added.has(skill.name)) continue;
        const id = `${pin.bundle}-${skill.name}`;
        editor.add({ id, name: skill.name, description: skill.description, path: skill.path, content: skill.content });
        if (!skill.autoinvoke) editor.update(id, (entry) => {
          entry.autoinvoke = false;
        });
        added.add(skill.name);
      }
    });
    const started = /* @__PURE__ */ new Map();
    await ctx.session.hook("context", async (event) => {
      let once = started.get(event.sessionID);
      if (once === void 0) started.set(event.sessionID, once = startContext(plugin.hooks.SessionStart.filter((s) => !live(s)), event.sessionID, folder));
      const context = [await startContext(plugin.hooks.SessionStart.filter(live), event.sessionID, folder), await once].filter(Boolean).join("\n");
      if (context) event.system.push({ type: "text", text: context });
    });
    await ctx.tool.hook("execute.before", async (event) => {
      for (const { args, block } of plugin.hooks.PreToolUse[event.tool] ?? []) {
        let out;
        try {
          out = await runScript(args, { hook_event_name: "PreToolUse", session_id: event.sessionID, cwd: folder, tool_name: event.tool, tool_input: event.input, permission_mode: "default" }, folder);
        } catch (error) {
          const message = `cedarloom: the OpenCode hook ${args[0]} failed (${error.message})`;
          if (block) throw new Error(`${message}, so the call is refused.`);
          warn(`${message}; the call goes through.`);
          continue;
        }
        const hook = out.hookSpecificOutput;
        if (hook?.permissionDecision === "deny") throw new Error(hook.permissionDecisionReason);
      }
    });
  }
};
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) {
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
