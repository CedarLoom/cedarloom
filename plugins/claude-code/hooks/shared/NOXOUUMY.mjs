import {
  writeFileAtomic
} from "./MC5BHU3C.mjs";
import {
  AGENTS,
  DEFAULT_AGENT,
  HOSTS
} from "./P563DZFK.mjs";
import {
  stateFolder
} from "./T7VP4S2Y.mjs";

// hooks/ask/ask-core.mjs
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join as join2 } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

// node_modules/@cedarloom/providers/src/session/dispatched.mjs
var dispatchedWorker = (env) => env["ORCA_STRUCTURED_SESSION"] === "1" && Boolean(env["ORCA_TERMINAL_HANDLE"]?.startsWith("structworker_"));

// node_modules/@cedarloom/guard/src/window-file.mjs
import { readFileSync } from "node:fs";
import { join } from "node:path";
var SESSION = "session";
var windowDir = ({ process: process2 }, env) => {
  const data = process2 && env[process2.data];
  return data ? join(data, "ask") : null;
};
var processId = (host, env) => (host.process && env[host.process.id]) ?? String(process.ppid);
var windowFile = (host, env) => {
  const dir = windowDir(host, env);
  return dir && join(dir, `${processId(host, env)}.json`);
};
var startsAway = (value) => value === "away";
var read = (path) => {
  try {
    return { window: JSON.parse(readFileSync(path ?? "", "utf8")) };
  } catch (error) {
    return { error };
  }
};
function awayEnd(path, now, start = "here") {
  const { window, error } = read(path);
  if (error) return error.code === "ENOENT" && !startsAway(start) ? null : Infinity;
  if (window?.here === true && Object.keys(window).length === 1) return null;
  const until = window?.awayUntil;
  if (until === SESSION) return Infinity;
  const end = typeof until === "string" ? Date.parse(until) : NaN;
  if (Number.isNaN(end) || new Date(end).toISOString() !== until) return Infinity;
  return end > now ? end : null;
}
var machineDir = (env) => join(stateFolder(env), "away");
var machineFile = (env) => join(machineDir(env), "all.json");
var machineEnd = (now, env) => awayEnd(machineFile(env), now);
var machineText = (key, env) => {
  const value = read(machineFile(env)).window?.[key];
  return typeof value === "string" ? value : null;
};

// node_modules/@cedarloom/guard/src/attended.mjs
var ATTENDED = /* @__PURE__ */ new Set(["default", "acceptEdits", "plan", "auto", "bypassPermissions"]);
function unattendedStart(agent, env) {
  const { name, process: process2 } = HOSTS[agent];
  if (!process2) return null;
  const entrypoint = env[process2.entrypoint];
  if (!entrypoint) return `${process2.entrypoint} is unset, which no ${name} session leaves`;
  if (/^sdk-/i.test(entrypoint)) return `the session runs headless or under an Agent SDK (${process2.entrypoint} starts with sdk-)`;
  if (dispatchedWorker(env)) return "the session is a dispatched worker, which no person answers in";
  return null;
}
function unattended(agent, mode, env) {
  if (mode === "dontAsk") return "the session runs in dontAsk mode, which asks nobody";
  if (!ATTENDED.has(mode)) return "the hook input names no permission mode a person answers in";
  return unattendedStart(agent, env);
}

// hooks/ask/window.mjs
var pad = (n) => String(n).padStart(2, "0");
function clock(at, now) {
  const a = new Date(at);
  const time = `${pad(a.getHours())}:${pad(a.getMinutes())}`;
  return a.toDateString() === new Date(now).toDateString() ? time : `${a.getFullYear()}-${pad(a.getMonth() + 1)}-${pad(a.getDate())} ${time}`;
}
var RULE = "ask nothing: no question tool, no plan mode and no chat-text interviews (rounds of questions in plain text, as a grilling skill asks them). Put the open questions with your recommendations where the task brief sends them, else into one issue per question in the issue tracker the project names, labelled with its decision label (labels.decision, cl:needs-decision by default) so the question queue lists it, else the report; an issue holds What, the options with their effect, Why now, Recommended with its reason and confidence, If nobody answers and the task it holds; take each recommendation that is safe and reversible (an item without one waits), and go on.";
var WORKER_RULE = "ask nothing: no question tool and no plan mode. A question goes where your brief says, else in the summary of your result.";
var rule = (env) => env["CEDARLOOM_WORKER"] ? WORKER_RULE : RULE;
var away = (until, now, env) => `Away ${until === Infinity ? "until off" : `until ${clock(until, now)}`}: ${rule(env)} Only the user comes back, with the away command and off.`;
var alone = (why, env) => `Nobody answers in this session (${why}): ${rule(env)}`;
var everyone = (by) => `Every session on this machine is away${by ? ` (set in ${JSON.stringify(by)})` : ""}; the away command with off, typed in an interactive session, ends that machine-wide away.`;
var HERE = "Here: the user answers terminal questions (the question tool and plan mode). The away command with a span has every session on this machine work alone.";
var FORMS = "the away command alone (until off), 30 or 30m (minutes), 2h, until 07:30 (local time), or off";
function awayUntil(args, now) {
  const a = args.trim().toLowerCase();
  if (a === "off") return null;
  if (a === "") return Infinity;
  const span = /^(\d{1,4}) ?(m|h)?$/.exec(a);
  if (span) return Number(span[1]) === 0 ? void 0 : now + Number(span[1]) * (span[2] === "h" ? 36e5 : 6e4);
  const at = /^until ([01]?\d|2[0-3]):([0-5]\d)$/.exec(a);
  if (!at) return void 0;
  const end = new Date(now);
  end.setHours(Number(at[1]), Number(at[2]), 0, 0);
  if (end.getTime() <= now) end.setDate(end.getDate() + 1);
  return end.getTime();
}
var returnLine = (since, queue) => `Return: ${queue ? `the away span of every session ended; before this prompt, follow ${queue}, the away skill's question queue` : "run the question queue"}, every queued question in one message; away since ${since ?? "an unknown time"}.`;

// hooks/ask/ask-core.mjs
var ownUrl = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "hooks/ask/ask-core.mjs";
var QUEUE = fileURLToPath(new URL("../../skills/away/references/queue.md", ownUrl));
var STALE = 30 * 864e5;
var RETURNED = /^returned-\d+\.json$/;
var quit = (pid) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error.code === "ESRCH";
  }
};
var stale = (path, now) => now - (statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? now) > STALE;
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
  const settings = (await import("./5TRFVPY4.mjs")).hookSettings(".", env);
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
  const markerOf = (end) => join2(machineDir(env), `returned-${end}.json`);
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
          const path = join2(dir, entry.name);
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
          for (const name of readdirSync(machineDir(env))) if (RETURNED.test(name)) rmSync(join2(machineDir(env), name), { force: true });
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
