
// plugins/cedarloom-skills/hooks/mishap-hook.mts
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, sep } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
import { parseArgs } from "node:util";

// plugins/cedarloom-skills/lib/main.mts
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
function isMain(url) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url));
  } catch {
    return false;
  }
}

// plugins/cedarloom-skills/hooks/mishap-hook.mts
var AGENTS = ["claude", "codex", "antigravity"];
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function mishapsDisabled(env = process.env) {
  if (env["CEDARLOOM_MISHAPS"] === "0") return true;
  const xdgConfig = env["XDG_CONFIG_HOME"];
  const configBase = xdgConfig && isAbsolute(xdgConfig) ? xdgConfig : join(env["HOME"] || homedir(), ".config");
  const configPath = join(configBase, "cedarloom", "cedarloom.json");
  let raw;
  try {
    raw = readFileSync(configPath, "utf8");
  } catch {
    return false;
  }
  try {
    const parsed = JSON.parse(raw);
    if (!isRecord(parsed)) return false;
    const monitor = parsed["monitor"];
    if (!isRecord(monitor)) return false;
    return monitor["mishaps"] === false;
  } catch {
    return false;
  }
}
function mishapGuidance(scriptPath = fileURLToPath2(new URL("../skills/kaizen/scripts/mishap.mjs", import.meta.url))) {
  const command = `node ${JSON.stringify(scriptPath.split(sep).join("/"))}`;
  return `Mishap log: record a failure, a correction from the user, a rule or guard that blocked legitimate work, or waste over about 10 extra tool calls, 15 minutes or 50k tokens, with \`${command} add --slug <cause> --kind <kind> --cost <cost> --who <who> --text <text>\`. Run \`${command} list\` to reuse a known slug, or \`--help\` for the rules.`;
}
function formatHookOutput(agent, stdinText, line = mishapGuidance()) {
  let payload = {};
  if (stdinText.trim()) {
    try {
      const parsed = JSON.parse(stdinText);
      if (isRecord(parsed)) payload = parsed;
    } catch {
      payload = {};
    }
  }
  if (agent === "antigravity") {
    return JSON.stringify({
      injectSteps: [{ systemMessage: { systemMessage: line } }]
    });
  }
  const eventName = typeof payload["hook_event_name"] === "string" && payload["hook_event_name"] ? payload["hook_event_name"] : "SessionStart";
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: eventName,
      additionalContext: line
    }
  });
}
if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv[0] === "--help") {
    process.stdout.write(
      "Slim mishap-only SessionStart hook.\nUsage: node mishap-hook.mjs [--agent claude|codex|antigravity] | --help\n"
    );
    process.exit(0);
  }
  const { values } = parseArgs({
    args: argv,
    options: { agent: { type: "string", default: "claude" } }
  });
  const agent = values.agent;
  if (!AGENTS.includes(agent)) {
    process.stderr.write(`mishap-hook: --agent takes ${AGENTS.join(", ")}, not ${agent}
`);
    process.exit(1);
  }
  if (mishapsDisabled()) {
    if (agent === "antigravity") process.stdout.write("{}");
    process.exit(0);
  }
  let stdinText = "";
  try {
    stdinText = readFileSync(0, "utf8");
  } catch {
    stdinText = "";
  }
  process.stdout.write(formatHookOutput(agent, stdinText));
}
