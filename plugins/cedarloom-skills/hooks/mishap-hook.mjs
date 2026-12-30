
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

// plugins/cedarloom-skills/lib/mishap-hosts.mts
var groups = (handler) => ({ hooks: { SessionStart: [{ matcher: "startup|clear|compact", hooks: [{ type: "command", ...handler }] }] } });
var context = (line) => ({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: line } });
var MISHAP_HOSTS = {
  claude: {
    file: "hooks/claude-code.json",
    hooks: groups({ command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/hooks/mishap-hook.mjs"] }),
    answer: context
  },
  codex: {
    file: "hooks/codex.json",
    hooks: groups({ command: 'node "${PLUGIN_ROOT}/hooks/mishap-hook.mjs" --agent codex' }),
    answer: context
  },
  antigravity: {
    file: "hooks.json",
    hooks: { "cedarloom-skills": { SessionStart: [{ type: "command", command: "node ./hooks/mishap-hook.mjs --agent antigravity", timeout: 15 }] } },
    answer: (line) => ({ injectSteps: [{ systemMessage: { systemMessage: line } }] }),
    off: {}
  },
  // OpenCode has no hook file: the OpenCode shim of the cedarloom plugin starts the hook and reads its answer.
  opencode: { answer: context },
  // The one place Copilot reads the hooks of a plugin whose manifest names the Agent Plugins schema
  // (https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference#components). sessionStart takes no matcher,
  // and a resumed session has the line already.
  copilot: {
    file: "com.github.copilot/hooks/hooks.json",
    hooks: { version: 1, hooks: { sessionStart: [{ type: "command", bash: 'node "$PLUGIN_ROOT/hooks/mishap-hook.mjs" --agent copilot', timeoutSec: 15 }] } },
    answer: (line, source) => source === "resume" ? null : { additionalContext: line }
  }
};

// plugins/cedarloom-skills/hooks/mishap-hook.mts
var AGENTS = Object.keys(MISHAP_HOSTS);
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
function sourceOf(stdinText) {
  try {
    const parsed = JSON.parse(stdinText);
    return isRecord(parsed) ? parsed["source"] : void 0;
  } catch {
    return void 0;
  }
}
if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv[0] === "--help") {
    process.stdout.write(`Slim mishap-only SessionStart hook.
Usage: node mishap-hook.mjs [--agent ${AGENTS.join("|")}] | --help
`);
    process.exit(0);
  }
  const { values } = parseArgs({
    args: argv,
    options: { agent: { type: "string", default: "claude" } }
  });
  const host = Object.hasOwn(MISHAP_HOSTS, values.agent) ? MISHAP_HOSTS[values.agent] : void 0;
  if (!host) {
    process.stderr.write(`mishap-hook: --agent takes ${AGENTS.join(", ")}, not ${values.agent}
`);
    process.exit(1);
  }
  let stdinText = "";
  try {
    stdinText = readFileSync(0, "utf8");
  } catch {
    stdinText = "";
  }
  const answer = mishapsDisabled() ? host.off : host.answer(mishapGuidance(), sourceOf(stdinText));
  if (answer) process.stdout.write(JSON.stringify(answer));
}
