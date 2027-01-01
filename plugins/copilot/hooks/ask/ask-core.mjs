import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { unattended, unattendedStart } from "@cedarloom/guard/attended";
import { AGENTS, DEFAULT_AGENT, HOSTS } from "@cedarloom/hosts/registry";
import { awayEnd, machineDir, machineEnd, machineFile, machineText, processId, SESSION, startsAway, windowDir, windowFile } from "@cedarloom/guard/window-file";
import { FORMS, HERE, alone, away, awayUntil, everyone, returnLine } from "./window.mjs";
import { writeFileAtomic } from "@cedarloom/shared/atomic-write";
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
  const env = options.env ?? process.env;
  let input = null;
  try {
    const raw = typeof rawInput === "function" ? await rawInput() : rawInput;
    input = JSON.parse(raw);
  } catch {
    input = null;
  }
  const event = input?.hook_event_name;
  const { agent: named } = parseArgs({ args: options.argv ?? [], options: { agent: { type: "string", default: DEFAULT_AGENT } } }).values;
  const agent = AGENTS.find((name) => name === named);
  const host = agent && HOSTS[agent];
  const expands = host?.hooks.events.UserPromptExpansion === true;
  if (event === "UserPromptSubmit" && host && expands && machineText("process", env) !== processId(host, env)) return { stdout: "", stderr: "", status: 0 };
  const settings = (await import("@cedarloom/config/hook-settings")).hookSettings(".", env);
  if (!settings.features.away) return { stdout: "", stderr: "", status: 0 };
  if (!agent || !host) throw new Error(`--agent ${named}: must be one of ${AGENTS.join(", ")}`);
  const dir = windowDir(host, env);
  const file = windowFile(host, env);
  const machine = machineFile(env);
  const modeSetting = settings.mode;
  const awayLine = (now2) => {
    const own = awayEnd(file, now2, modeSetting);
    const all = machineEnd(now2, env);
    if (all !== null) return `${away(Math.max(all, own ?? all), now2, env)} ${everyone(machineText("by", env))}`;
    return own === null ? null : away(own, now2, env);
  };
  const refusal = (input2, now2) => {
    const line = awayLine(now2);
    if (line) return line;
    const why = unattended(agent, input2.permission_mode, env);
    return why && alone(why, env);
  };
  const save = (window, path = file) => {
    mkdirSync(dirname(path), { recursive: true, mode: 448 });
    writeFileAtomic(path, `${JSON.stringify(window)}
`);
  };
  const markerOf = (end) => join(machineDir(env), `returned-${end}.json`);
  const returned = () => existsSync(markerOf(Date.parse(machineText("awayUntil", env) ?? "")));
  let stdout = "";
  let stderr = "";
  const say = (event2, fields) => {
    stdout += JSON.stringify({ hookSpecificOutput: { hookEventName: event2, ...fields } });
  };
  const now = options.now ?? Date.now();
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return { stdout: "", stderr: "CedarLoom ask hook: the hook input is no JSON object.\n", status: 2 };
  }
  const typed = event === "UserPromptSubmit" && !expands && input.agent_id === void 0 && typeof input.prompt === "string" ? /^\$(?:cedarloom:)?away\b(.*)$/s.exec(input.prompt.trim()) : null;
  if (typed) input = { ...input, command_name: "cedarloom:away", command_args: typed[1].trim() };
  if (event === "PreToolUse") {
    const reason = refusal(input, now);
    if (reason) say(event, { permissionDecision: "deny", permissionDecisionReason: reason });
  } else if (event === "SessionStart") {
    if (host.process && (input.source === "startup" || input.source === "resume")) {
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
        if (!dir) throw new Error(`the plugin has no data folder (${host.process.data}), so the session cannot keep its away state`);
        save({ awayUntil: SESSION });
      } else if (dir) {
        save({ here: true });
      }
    }
    const why = unattendedStart(agent, env);
    const line = awayLine(now) ?? (why && alone(why, env)) ?? (["resume", "compact", "fork"].includes(input.source ?? "") ? HERE : null);
    if (line) say(event, { additionalContext: line });
  } else if ((event === "UserPromptExpansion" || event === "UserPromptSubmit" && typed) && input.command_name === "cedarloom:away") {
    const args = String(input.command_args ?? "");
    const end = awayUntil(args, now);
    if (end === void 0) {
      say(event, { additionalContext: `The away command read no span in "${args}", so nothing changed: use ${FORMS}.` });
    } else if (end !== null) {
      const current = machineEnd(now, env);
      if (current !== null && end < current) {
        say(event, { additionalContext: `The away command with ${args.trim()} would end before the current away, so nothing changed. ${awayLine(now)}` });
      } else {
        const since = current === null ? new Date(now).toISOString() : machineText("since", env);
        save({ awayUntil: end === Infinity ? SESSION : new Date(end).toISOString(), since: since ?? void 0, process: processId(host, env), by: `${input.cwd ?? "?"}, process ${processId(host, env)}` }, machine);
        if (current === null) {
          for (const name of readdirSync(machineDir(env))) if (RETURNED.test(name)) rmSync(join(machineDir(env), name), { force: true });
        }
        say(event, { additionalContext: awayLine(now) });
      }
    } else {
      const refused = unattended(agent, input.permission_mode, env) ?? (!host.process && startsAway(modeSetting) ? "the mode setting is away, which on this agent marks a run nobody watches" : null);
      if (refused) {
        say(event, { additionalContext: `The away command's off changed nothing: ${refused}.${host.process ? " Typed into an interactive terminal session, it ends the away." : ""} ${refusal(input, now)}` });
      } else {
        const since = machineEnd(now, env) !== null || !returned() ? machineText("since", env) : null;
        rmSync(machine, { force: true });
        if (file) save({ here: true });
        say(event, { additionalContext: `${HERE}
${returnLine(since)}` });
      }
    }
  } else if (event === "UserPromptSubmit" && !expands) {
    const line = awayLine(now);
    if (line) say(event, { additionalContext: line });
  } else if (event === "UserPromptSubmit" && !unattended(agent, input.permission_mode, env) && awayLine(now) === null && !(typeof input.prompt === "string" && /^\/(cedarloom:)?away\b/.test(input.prompt.trim()))) {
    const end = Date.parse(machineText("awayUntil", env) ?? "");
    if (end <= now) {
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
