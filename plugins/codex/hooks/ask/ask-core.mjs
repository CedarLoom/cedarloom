import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { dispatchedWorker } from "../../providers/session/dispatched.mjs";
import { FORMS, HERE, SESSION, alone, away, awayUntil, everyone, returnLine } from "./window.mjs";
import { awayEnd, configSettings, machineEnd, machineFile, machineText, processId, startsAway, windowDir, windowFile } from "./window-file.mjs";
import { writeFileAtomic } from "../../shared/atomic-write.mjs";
const ATTENDED = /* @__PURE__ */ new Set(["default", "acceptEdits", "plan", "auto", "bypassPermissions"]);
const QUEUE = fileURLToPath(new URL("../../skills/away/references/queue.md", import.meta.url));
const STALE = 30 * 864e5;
const RETURNED = /^returned-\d+\.json$/;
const quit = (pid) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error.code === "ESRCH";
  }
};
const stale = (path, now) => now - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? now) > STALE;
async function runAsk(rawInput, options = {}) {
  const env = { ...options.env ?? process.env };
  const settings = configSettings(env);
  if (!settings.features.away) return { stdout: "", stderr: "", status: 0 };
  const { agent } = parseArgs({ args: options.argv ?? [], options: { agent: { type: "string", default: "claude" } } }).values;
  if (!["claude", "codex", "antigravity", "opencode"].includes(agent)) throw new Error(`--agent ${agent}: must be claude, codex, antigravity or opencode`);
  if (agent !== "claude") env["CLAUDE_PLUGIN_DATA"] ||= join(env["CLAUDE_CONFIG_DIR"] || join(env["HOME"] || env["USERPROFILE"] || homedir(), ".claude"), "plugins", "data", "cedarloom-cedarloom");
  const dir = windowDir(env);
  const file = agent === "claude" ? windowFile(env) : null;
  const machine = machineFile(env);
  const modeSetting = settings.mode;
  function unattendedEntrypoint() {
    if (agent !== "claude") return null;
    const entrypoint = env["CLAUDE_CODE_ENTRYPOINT"];
    if (!entrypoint) return "CLAUDE_CODE_ENTRYPOINT is unset, which no Claude Code session leaves";
    if (/^sdk-/i.test(entrypoint)) return "the session runs headless or under an Agent SDK (CLAUDE_CODE_ENTRYPOINT starts with sdk-)";
    if (dispatchedWorker(env)) return "the session is a dispatched worker, which no person answers in";
    return null;
  }
  function unattended(input2) {
    const mode = input2.permission_mode;
    if (mode === "dontAsk") return "the session runs in dontAsk mode, which asks nobody";
    if (!ATTENDED.has(mode)) return "the hook input names no permission mode a person answers in";
    return unattendedEntrypoint();
  }
  const awayLine = (now2) => {
    const own = awayEnd(file, now2, modeSetting);
    const all = machineEnd(now2, env);
    if (all !== null) return `${away(Math.max(all, own ?? all), now2)} ${everyone(machineText("by", env))}`;
    return own === null ? null : away(own, now2);
  };
  const refusal = (input2, now2) => {
    const line = awayLine(now2);
    if (line) return line;
    const why = unattended(input2);
    return why && alone(why);
  };
  const save = (window, path = file) => {
    mkdirSync(dir, { recursive: true, mode: 448 });
    writeFileAtomic(path, `${JSON.stringify(window)}
`);
  };
  const markerOf = (end) => join(dir, `returned-${end}.json`);
  const returned = () => existsSync(markerOf(Date.parse(machineText("awayUntil", env) ?? "")));
  let stdout = "";
  let stderr = "";
  const say = (event2, fields) => {
    stdout += JSON.stringify({ hookSpecificOutput: { hookEventName: event2, ...fields } });
  };
  let input = null;
  try {
    const raw = typeof rawInput === "function" ? await rawInput() : rawInput;
    input = JSON.parse(raw);
  } catch {
    input = null;
  }
  const event = input?.hook_event_name;
  const now = options.now ?? Date.now();
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return { stdout: "", stderr: "CedarLoom ask hook: the hook input is no JSON object.\n", status: 2 };
  }
  const typed = event === "UserPromptSubmit" && agent === "codex" && input.agent_id === void 0 && typeof input.prompt === "string" ? /^\$(?:cedarloom:)?away\b(.*)$/s.exec(input.prompt.trim()) : null;
  if (typed) input = { ...input, command_name: "cedarloom:away", command_args: typed[1].trim() };
  if (event === "PreToolUse") {
    const reason = refusal(input, now);
    if (reason) say(event, { permissionDecision: "deny", permissionDecisionReason: reason });
  } else if (event === "SessionStart") {
    if (agent === "claude" && (input.source === "startup" || input.source === "resume")) {
      if (dir) {
        rmSync(file, { force: true });
        let entries = [];
        try {
          entries = readdirSync(dir, { withFileTypes: true });
        } catch {
        }
        for (const entry of entries) {
          const [, pid] = /^(\d+)\.json$/.exec(entry.name) ?? [];
          const path = join(dir, entry.name);
          if (entry.isFile() && pid && quit(Number(pid)) && (awayEnd(path, now, modeSetting) === null || stale(path, now))) rmSync(path, { force: true });
        }
      }
      if (startsAway(modeSetting)) {
        if (!dir) throw new Error("the plugin has no data folder (CLAUDE_PLUGIN_DATA), so the session cannot keep its away state");
        save({ awayUntil: SESSION });
      } else if (dir) {
        save({ here: true });
      }
    }
    const why = unattendedEntrypoint();
    const line = awayLine(now) ?? (why && alone(why)) ?? (["resume", "compact", "fork"].includes(input.source ?? "") ? HERE : null);
    if (line) say(event, { additionalContext: line });
  } else if ((event === "UserPromptExpansion" || event === "UserPromptSubmit" && typed) && input.command_name === "cedarloom:away") {
    const args = String(input.command_args ?? "");
    const end = awayUntil(args, now);
    if (end === void 0) {
      say(event, { additionalContext: `The away command read no span in "${args}", so nothing changed: use ${FORMS}.` });
    } else if (!machine) {
      throw new Error("the plugin has no data folder (CLAUDE_PLUGIN_DATA), so the away command cannot keep its state");
    } else if (end !== null) {
      const current = machineEnd(now, env);
      if (current !== null && end < current) {
        say(event, { additionalContext: `The away command with ${args.trim()} would end before the current away, so nothing changed. ${awayLine(now)}` });
      } else {
        const since = current === null ? new Date(now).toISOString() : machineText("since", env);
        save({ awayUntil: end === Infinity ? SESSION : new Date(end).toISOString(), since: since ?? void 0, process: processId(env), by: `${input.cwd ?? "?"}, process ${processId(env)}` }, machine);
        if (current === null) {
          for (const name of readdirSync(dir)) if (RETURNED.test(name)) rmSync(join(dir, name), { force: true });
        }
        say(event, { additionalContext: awayLine(now) });
      }
    } else {
      const refused = unattended(input) ?? (agent !== "claude" && startsAway(modeSetting) ? "the mode setting is away, which on this agent marks a run nobody watches" : null);
      if (refused) {
        say(event, { additionalContext: `The away command's off changed nothing: ${refused}.${agent === "claude" ? " Typed into an interactive terminal session, it ends the away." : ""} ${refusal(input, now)}` });
      } else {
        const since = machineEnd(now, env) !== null || !returned() ? machineText("since", env) : null;
        rmSync(machine, { force: true });
        if (file) save({ here: true });
        say(event, { additionalContext: `${HERE}
${returnLine(since)}` });
      }
    }
  } else if (event === "UserPromptSubmit" && agent === "codex") {
    const line = awayLine(now);
    if (line) say(event, { additionalContext: line });
  } else if (event === "UserPromptSubmit" && agent === "claude" && machineText("process", env) === processId(env) && !unattended(input) && awayLine(now) === null && !(typeof input.prompt === "string" && /^\/(cedarloom:)?away\b/.test(input.prompt.trim()))) {
    const end = Date.parse(machineText("awayUntil", env) ?? "");
    if (dir && end <= now) {
      try {
        writeFileSync(markerOf(end), "{}\n", { flag: "wx" });
        say(event, { additionalContext: returnLine(machineText("since", env), QUEUE) });
      } catch (error) {
        if (error.code !== "EEXIST") stderr += `CedarLoom ask hook: the return was not started: ${error.message}
`;
      }
    }
  }
  return { stdout, stderr, status: 0 };
}
export {
  runAsk
};
