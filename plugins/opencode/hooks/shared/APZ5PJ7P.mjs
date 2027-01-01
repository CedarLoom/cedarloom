import {
  configHome
} from "./Y3U454SA.mjs";

// node_modules/@cedarloom/hosts/src/agents.mjs
var AGENTS = ["claude", "codex", "antigravity", "opencode", "copilot"];
var DEFAULT_AGENT = "claude";
var MARKS = {
  // Not CLAUDECODE, which the terminals of an editor with its extension carry too.
  claude: ["CLAUDE_CODE_CHILD_SESSION"],
  codex: ["CODEX_THREAD_ID", "CODEX_SANDBOX", "CODEX_CI"],
  antigravity: ["ANTIGRAVITY_AGENT"],
  opencode: ["OPENCODE"],
  copilot: ["COPILOT_CLI", "COPILOT_AGENT_SESSION_ID"]
};
var SESSION_MARKS = ["AI_AGENT", "CEDARLOOM_WORKER", ...Object.values(MARKS).flat()];

// node_modules/@cedarloom/hosts/src/antigravity.mjs
import { homedir } from "node:os";
import { join } from "node:path";

// node_modules/@cedarloom/hosts/src/host.mjs
var LOCK_FOLDER = "/etc/cedarloom";
var REPOSITORY = "CedarLoom/cedarloom";
var PLUGIN_ID = "cedarloom@cedarloom";
var UNATTENDED = ["auto", "bypassPermissions"];
var LOW = /(?:^|-)(?:minimal|low)$/i;
var VENDOR_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
var vendorModelProblem = (model, agent) => VENDOR_MODEL.test(model) ? null : `--model must be a model name of letters, digits, ., _, : and - for ${agent}`;
var vendorModelErrors = (model) => typeof model === "string" && VENDOR_MODEL.test(model) ? [] : ["must be a model name of letters, digits, ., _, : and -"];
var listErrors = (value, list) => list.includes(value) ? [] : [`must be one of ${list.join(", ")}`];
var listProblem = (flag, value, list, agent) => list.includes(value) ? null : `${flag} must be one of ${list.join(", ")} for ${agent}`;

// node_modules/@cedarloom/hosts/src/antigravity.mjs
var antigravityFolder = (env) => join(env["HOME"] || homedir(), ".gemini");
var antigravity = {
  name: "Antigravity",
  program: "agy",
  // The Homebrew cask runs it as antigravity under its cask folder. The desktop app is no session: Antigravity on macOS, and antigravity
  // on Linux, whose ps prints no folder.
  otherProcess: { name: "antigravity", folder: "/antigravity-cli/" },
  bundle: "antigravity",
  // Antigravity reads agents/ and hooks.json from the plugin root alone.
  files: [".antigravity-plugin/", "agents/", "hooks.json", "hooks/antigravity.mjs"],
  hookFile: "hooks.json",
  modes: UNATTENDED,
  modelProblem: (model) => vendorModelProblem(model, "antigravity") ?? (LOW.test(model) ? "--model names an effort below medium" : null),
  effortProblem: () => "--effort is for claude, codex and opencode: an Antigravity model name holds its effort",
  candidate: { model: (model) => [...vendorModelErrors(model), ...typeof model === "string" && LOW.test(model) ? ["names an effort below medium"] : []], effort: null },
  grade: "models",
  efforts: null,
  rank: null,
  // Antigravity serves Claude models too.
  vendor: (model) => /^claude-/i.test(model) ? "claude" : "antigravity",
  quota: "model",
  envFile: null,
  defaultEffort: null,
  token: { key: "antigravityToken", env: "GEMINI_API_KEY", experimental: true },
  // https://antigravity.google/docs/hooks
  hooks: {
    events: {
      SessionStart: true,
      SubagentStart: { lacks: "Antigravity has no subagent start event; a subagent works from its brief" },
      UserPromptExpansion: { lacks: "Antigravity has no prompt-expansion event; /away runs the away script" },
      UserPromptSubmit: { lacks: "Antigravity's hooks have no prompt-submit event (PreInvocation may fire at each model step); the question switch reads the away state at each ask_question call" }
    },
    tools: {
      // With the tool that acts on a running command and the one that runs a script, which Claude Code's hooks have no group for.
      "hooks/guard/guard.mjs Bash|Monitor|PowerShell": ["run_command", "manage_task", "run_workflow"],
      "hooks/guard/guard.mjs Write|Edit|MultiEdit|NotebookEdit": ["write_file", "edit_file"],
      // One tool for every server, or with eager loading one per MCP tool (https://antigravity.google/docs/hooks).
      "hooks/guard/guard.mjs mcp__.*": ["call_mcp_tool", "mcp_.*"],
      "hooks/ask/ask.mjs AskUserQuestion|EnterPlanMode": "ask_question"
    },
    folder: false,
    asks: false
  },
  agents: {
    file: (agent) => `agents/${agent}.md`,
    tools: { Read: "read_file", Grep: "read_file", Glob: "read_file", Edit: "edit_file", Write: "write_file", Bash: "run_command", WebFetch: "search_web", WebSearch: "search_web", Agent: "invoke_subagent" }
  },
  install: (ref) => [`agy plugin install https://github.com/${REPOSITORY}/tree/${ref}/plugins/antigravity`],
  repair: null,
  // agy lists no sign-in command: it asks as it starts.
  signIn: { args: [], also: [], state: null, app: null },
  projectFolders: false,
  marksSubagents: false,
  envVersion: () => null,
  stateFolder: antigravityFolder,
  noMainInterface: null,
  // The CLI's alone: the desktop app keeps its conversations in .gemini/antigravity.
  scratch: { root: (env) => join(env["HOME"] || homedir(), ".gemini", "antigravity-cli", "brain"), folder: "scratch" },
  stateVar: null,
  workerSettings: false,
  ownSandbox: true,
  minimum: null,
  container: {
    // Where agy loads a global plugin from.
    plugin: ".gemini/config/plugins/cedarloom",
    config: null,
    env: () => ({ AGY_CLI_DISABLE_AUTO_UPDATE: "true" }),
    // The session setting that signs it in with GEMINI_API_KEY, never saved.
    args: ["--settings", JSON.stringify({ modelProvider: "gemini" })]
  },
  process: null,
  switches: {
    settings: () => [],
    unmade: false,
    project: [],
    folders: [],
    plugins: (env) => [join(antigravityFolder(env), "antigravity", "plugins", "cedarloom"), join(antigravityFolder(env), "config", "plugins", "cedarloom")],
    lists: () => [],
    vars: [],
    bare: [],
    packages: []
  },
  lock: null,
  // Its verbosity sets how much of the work the conversation shows, not how the agent writes (https://antigravity.google/docs/cli-settings).
  shortAnswers: null,
  // https://antigravity.google/docs/cli/reference/ names none.
  reviewCommands: { review: null, securityReview: null, replacedIn: [] }
};

// node_modules/@cedarloom/hosts/src/claude.mjs
import { homedir as homedir2, tmpdir } from "node:os";
import { isAbsolute, join as join2 } from "node:path";
import { isDeepStrictEqual } from "node:util";
var MODELS = ["haiku", "sonnet", "opus", "fable"];
var EFFORTS = ["medium", "high", "xhigh", "max"];
var rank = (c) => MODELS.indexOf(c.model) * EFFORTS.length + EFFORTS.indexOf(c.effort ?? "");
var FABLE_BUCKET = "fable";
var FABLE = { agent: "claude", model: FABLE_BUCKET };
var WORKER_MODES = ["default", "acceptEdits", "auto", "dontAsk", "bypassPermissions"];
var claudeFolder = (env) => env["CLAUDE_CONFIG_DIR"] || join2(env["HOME"] || homedir2(), ".claude");
var pluginsFolder = (env) => env["CLAUDE_CODE_PLUGIN_CACHE_DIR"] || join2(claudeFolder(env), "plugins");
var lockSettings = ([command, ...args]) => ({ env: { LD_PRELOAD: "", LD_AUDIT: "", LD_LIBRARY_PATH: "" }, hooks: { PreToolUse: ["Bash|Monitor|PowerShell", "Write|Edit|MultiEdit|NotebookEdit", "mcp__.*"].map((matcher) => ({ matcher, hooks: [{ type: "command", command, args, onFailure: "block" }] })) } });
var claude = {
  name: "Claude Code",
  program: "claude",
  otherProcess: null,
  bundle: "claude-code",
  files: [".claude-plugin/", "claude-code/", "hooks/claude-code.json"],
  hookFile: "hooks/claude-code.json",
  modes: WORKER_MODES,
  modelProblem: (model) => listProblem("--model", model, MODELS, "claude"),
  effortProblem: (effort) => listProblem("--effort", effort, EFFORTS, "claude"),
  candidate: { model: (model) => listErrors(model, MODELS), effort: (effort) => listErrors(effort, EFFORTS) },
  grade: "model",
  efforts: EFFORTS,
  rank,
  vendor: () => "claude",
  quota: "account",
  envFile: "CLAUDE_ENV_FILE",
  // Claude's 5.6 models default to medium.
  defaultEffort: "high",
  token: { key: "claudeToken", env: "CLAUDE_CODE_OAUTH_TOKEN" },
  // hooks/claude-code.json is Claude Code's own hook file.
  hooks: {
    events: { SessionStart: true, SubagentStart: true, UserPromptExpansion: true, UserPromptSubmit: true },
    tools: {
      "hooks/guard/guard.mjs Bash|Monitor|PowerShell": true,
      "hooks/guard/guard.mjs Write|Edit|MultiEdit|NotebookEdit": true,
      // https://code.claude.com/docs/en/hooks#match-mcp-tools
      "hooks/guard/guard.mjs mcp__.*": true,
      "hooks/ask/ask.mjs AskUserQuestion|EnterPlanMode": true
    },
    folder: true,
    asks: true
  },
  agents: { file: (agent) => `claude-code/agents/${agent}.md`, tools: null },
  install: (ref) => [`claude plugin marketplace add ${REPOSITORY}#${ref}`, `claude plugin install ${PLUGIN_ID} --scope user`],
  repair: null,
  signIn: {
    args: ["auth", "login"],
    also: [["setup-token"]],
    state: { args: ["auth", "status", "--json"], signedIn: /"loggedIn":\s*true/, signedOut: /"loggedIn":\s*false/ },
    app: { pages: ["claude.com", "claude.ai", "platform.claude.com"], code: true }
  },
  projectFolders: true,
  marksSubagents: true,
  envVersion: (env) => /^claude-code_(\d+)-(\d+)-(\d+)(?:_|$)/.exec(env["AI_AGENT"] ?? "")?.slice(1).join(".") ?? null,
  stateFolder: claudeFolder,
  noMainInterface: null,
  // https://code.claude.com/docs/en/env-vars: CLAUDE_CODE_TMPDIR.
  scratch: { root: ({ CLAUDE_CODE_TMPDIR: set }) => join2(set && isAbsolute(set) ? set : process.platform === "darwin" ? "/tmp" : tmpdir(), `claude-${process.getuid?.()}`), folder: null },
  stateVar: "CLAUDE_CONFIG_DIR",
  workerSettings: true,
  ownSandbox: false,
  minimum: { key: "claudeCode", update: "run claude update" },
  container: { plugin: null, config: null, env: (home) => ({ CLAUDE_CONFIG_DIR: join2(home, ".claude"), DISABLE_AUTOUPDATER: "1" }), args: [] },
  process: { id: "CLAUDE_PID", entrypoint: "CLAUDE_CODE_ENTRYPOINT", data: "CLAUDE_PLUGIN_DATA" },
  switches: {
    settings: (env) => [join2(claudeFolder(env), "settings.json")],
    unmade: false,
    // A project's, or a session job's own, which its worker's --settings names.
    project: ["\\.claude\\/settings(?:\\.local)?\\.json", "cedarloom\\/session\\/[^/]+\\/[^/]+\\/settings\\.json"],
    folders: ["/.claude"],
    plugins: (env) => [join2(pluginsFolder(env), "cache", "cedarloom", "cedarloom"), join2(pluginsFolder(env), "marketplaces", "cedarloom")],
    lists: (env) => [join2(pluginsFolder(env), "installed_plugins.json")],
    vars: ["CLAUDE_CONFIG_DIR", "CLAUDE_CODE_PLUGIN_CACHE_DIR"],
    // https://code.claude.com/docs/en/env-vars: as --bare and --safe-mode.
    bare: ["CLAUDE_CODE_SIMPLE", "CLAUDE_CODE_SAFE_MODE"],
    packages: ["claude-code"]
  },
  // https://code.claude.com/docs/en/managed-settings
  lock: {
    file: (platform) => join2(platform === "darwin" ? "/Library/Application Support/ClaudeCode" : "/etc/claude-code", "managed-settings.d", "50-cedarloom.json"),
    shared: false,
    text: (run) => `${JSON.stringify(lockSettings(run), null, 2)}
`,
    holds: (text, run) => {
      try {
        return isDeepStrictEqual(JSON.parse(text), lockSettings(run));
      } catch {
        return false;
      }
    },
    shell: false,
    broken: "one that is no JSON stops every session at its start; one the user may not read does not lock, nor does one beside a policy from the server or device management, which Claude Code reads instead"
  },
  // https://code.claude.com/docs/en/output-styles: the value's letter case counts.
  shortAnswers: {
    key: "outputStyle",
    value: "Concise",
    file: "settings.json",
    project: { local: ".claude/settings.local.json", shared: ".claude/settings.json" },
    own: (text) => JSON.parse(text)?.outputStyle,
    gone: "cedarloom:CedarLoom"
  },
  // https://code.claude.com/docs/en/code-review-local#let-claude-start-the-review and https://code.claude.com/docs/en/commands
  reviewCommands: {
    review: { how: ({ base }) => `\`/code-review high --include-nits --include-pre-existing ${base}...HEAD\`, started with your Skill tool` },
    securityReview: { how: () => "`/security-review`, started with your Skill tool", against: "origin/HEAD" },
    replacedIn: [".claude/skills", ".claude/commands"]
  }
};

// node_modules/@cedarloom/hosts/src/codex.mjs
import { homedir as homedir3 } from "node:os";
import { join as join3 } from "node:path";
var CODEX_EFFORTS = ["medium", "high", "xhigh"];
var codexFolder = (env) => env["CODEX_HOME"] || join3(env["HOME"] || homedir3(), ".codex");
var lockLines = (run) => ["[features]", "hooks = true", "", "[hooks]", `managed_dir = "${LOCK_FOLDER}"`, ...["^Bash$", "^apply_patch$", "^mcp__.*$"].flatMap((matcher) => ["", "[[hooks.PreToolUse]]", `matcher = "${matcher}"`, "", "[[hooks.PreToolUse.hooks]]", 'type = "command"', `command = "${run.join(" ")}"`, 'onFailure = "block"']), ""];
var tables = (text) => text.replace(/"""[^]*?"""|'''[^]*?'''/g, "").split("\n").map((line) => line.replace(/("(?:\\.|[^"\\])*"|'[^']*')|#.*/g, "$1").trim()).reduce((all, line) => {
  if (line.startsWith("[")) all.push({ name: line, lines: [] });
  else if (line) all.at(-1)?.lines.push(line);
  return all;
}, []);
var codex = {
  name: "Codex",
  program: "codex",
  otherProcess: null,
  bundle: "codex",
  files: [".codex-plugin/", "codex/", "hooks/codex.json"],
  hookFile: "hooks/codex.json",
  modes: UNATTENDED,
  modelProblem: (model) => vendorModelProblem(model, "codex"),
  effortProblem: (effort) => listProblem("--effort", effort, CODEX_EFFORTS, "codex"),
  candidate: { model: vendorModelErrors, effort: (effort) => listErrors(effort, CODEX_EFFORTS) },
  grade: "model",
  efforts: CODEX_EFFORTS,
  rank: null,
  vendor: () => "codex",
  quota: "account",
  envFile: null,
  defaultEffort: null,
  token: { key: "codexToken", env: "CODEX_API_KEY" },
  // https://learn.chatgpt.com/docs/hooks
  hooks: {
    events: {
      SessionStart: true,
      SubagentStart: true,
      UserPromptExpansion: { lacks: "Codex has no prompt-expansion event; its UserPromptSubmit hook reads a typed $cedarloom:away" },
      UserPromptSubmit: true
    },
    tools: {
      "hooks/guard/guard.mjs Bash|Monitor|PowerShell": "Bash",
      // Codex writes files through apply_patch alone.
      "hooks/guard/guard.mjs Write|Edit|MultiEdit|NotebookEdit": "apply_patch",
      "hooks/guard/guard.mjs mcp__.*": "mcp__.*",
      "hooks/ask/ask.mjs AskUserQuestion|EnterPlanMode": { lacks: "Codex has no question tool or plan mode to refuse" }
    },
    folder: false,
    asks: false
  },
  agents: { file: (agent) => `codex/agents/cedarloom-${agent}.toml`, tools: null },
  install: (ref) => [`codex plugin marketplace add ${REPOSITORY}@${ref}`, `codex plugin add ${PLUGIN_ID}`],
  repair: null,
  // The page hands the sign-in back to a port of this machine, so it needs no code.
  signIn: {
    args: ["login"],
    also: [],
    state: { args: ["login", "status"], signedIn: /^Logged in/m, signedOut: /^Not logged in/m },
    app: { pages: ["auth.openai.com"], code: false }
  },
  projectFolders: false,
  marksSubagents: true,
  envVersion: () => null,
  stateFolder: codexFolder,
  noMainInterface: null,
  scratch: null,
  stateVar: "CODEX_HOME",
  workerSettings: false,
  ownSandbox: true,
  minimum: null,
  container: {
    // The cache folder Codex loads the plugin from, `local` before any version. The config turns it on, and Codex runs its hooks without
    // stored trust (agent/codex.mjs flags).
    plugin: ".codex/plugins/cache/cedarloom/cedarloom/local",
    config: { path: ".codex/config.toml", text: `[plugins."${PLUGIN_ID}"]
enabled = true
` },
    env: (home) => ({ CODEX_HOME: join3(home, ".codex") }),
    args: []
  },
  process: null,
  switches: {
    settings: (env) => [join3(codexFolder(env), "config.toml")],
    unmade: false,
    project: ["\\.codex\\/config\\.toml"],
    folders: ["/.codex"],
    plugins: (env) => [join3(codexFolder(env), "plugins", "cache", "cedarloom", "cedarloom")],
    lists: () => [],
    vars: ["CODEX_HOME"],
    bare: [],
    packages: []
  },
  // https://learn.chatgpt.com/docs/hooks: hooks = true holds also where the user's config turns hooks off.
  lock: {
    file: () => "/etc/codex/requirements.toml",
    shared: true,
    text: (run) => lockLines(run).join("\n"),
    // As lockLines writes it, beside other tables and keys: [features] and [hooks] once, and each hook's two tables one after the other.
    // The administrator's own folder of hooks may stand in managed_dir, as Codex takes one.
    holds: (text, run) => {
      const found = tables(text), wanted = tables(lockLines(run).join("\n"));
      const has = (at, { name, lines }) => found[at]?.name === name && lines.every((line) => found[at].lines.some((l) => l === line || line.startsWith("managed_dir") && l.startsWith('managed_dir = "/')));
      return wanted.every((table, i) => {
        if (!table.name.startsWith("[[")) return found.filter(({ name }) => name === table.name).length === 1 && has(found.findIndex(({ name }) => name === table.name), table);
        return table.name !== "[[hooks.PreToolUse]]" || found.some((_, at) => has(at, table) && has(at + 1, wanted[i + 1]));
      });
    },
    shell: true,
    broken: "one that is no TOML, or that the user may not read, stops every session at its start"
  },
  // https://developers.openai.com/codex/config-reference; unset, the model's default. A value in any table, as a profile's, is the user's own.
  shortAnswers: { key: "model_verbosity", value: "low", file: "config.toml", own: (text) => /^[ \t]*["']?model_verbosity["']?[ \t]*=[ \t]*["']?(\w+)/m.exec(text)?.[1] },
  // https://developers.openai.com/codex/cli/reference; /review is typed by a person. The nested run takes the flag where its worker has it
  // (agent/codex.mjs flags): there, without it, a changed plugin's hooks refuse its git calls, and it answers without having read the change.
  reviewCommands: {
    review: { how: ({ base, model, effort, answer, bypassHookTrust }) => `\`codex exec review${bypassHookTrust ? " --dangerously-bypass-hook-trust" : ""} -c sandbox_mode=read-only --base ${base} -m ${model}${effort === void 0 ? "" : ` -c model_reasoning_effort=${effort}`} -o ${answer}\`, which writes that file itself; run it with escalated permissions, as your sandbox lets no Codex start in it` },
    securityReview: null,
    replacedIn: []
  }
};

// node_modules/@cedarloom/hosts/src/copilot.mjs
import { readFileSync } from "node:fs";
import { homedir as homedir4 } from "node:os";
import { join as join4 } from "node:path";

// node_modules/@cedarloom/shared/src/jsonc.mjs
function json(text) {
  try {
    return JSON.parse(text);
  } catch {
  }
  const bare = text.replace(/("(?:\\[^]|[^"\\])*"?)|\/\/[^\n]*|\/\*(?:[^*]|\*(?!\/))*(\*\/)?/g, (all, string, end) => string ?? (all.startsWith("/*") && !end ? all : "")).replace(/("(?:\\[^]|[^"\\])*"?)|,(?=\s*[}\]])/g, "$1");
  try {
    return JSON.parse(bare);
  } catch {
    return void 0;
  }
}

// node_modules/@cedarloom/hosts/src/copilot.mjs
var COPILOT_EFFORTS = ["medium", "high", "xhigh", "max"];
var WORKFLOW_TOOLS = ["run_dynamic_workflow", "dynamic_workflows_manage"];
var copilotFolder = (env) => env["COPILOT_HOME"] || join4(env["HOME"] || homedir4(), ".copilot");
var copilot = {
  name: "Copilot CLI",
  program: "copilot",
  otherProcess: null,
  bundle: "copilot",
  files: ["plugin.json", "copilot/", "hooks/copilot.mjs"],
  hookFile: "copilot/hooks.json",
  modes: UNATTENDED,
  modelProblem: (model) => vendorModelProblem(model, "copilot"),
  effortProblem: (effort) => listProblem("--effort", effort, COPILOT_EFFORTS, "copilot"),
  // Not every model has effort levels.
  candidate: { model: vendorModelErrors, effort: (effort) => effort === void 0 ? [] : listErrors(effort, COPILOT_EFFORTS) },
  grade: "model",
  efforts: COPILOT_EFFORTS,
  rank: null,
  // Copilot serves the models of several vendors.
  vendor: (model) => /^claude-/i.test(model) ? "claude" : /^gpt-/i.test(model) ? "codex" : /^gemini-/i.test(model) ? "antigravity" : "copilot",
  quota: "account",
  envFile: null,
  defaultEffort: null,
  token: null,
  // https://docs.github.com/en/copilot/reference/hooks-reference
  hooks: {
    events: {
      SessionStart: true,
      SubagentStart: true,
      UserPromptExpansion: { lacks: "Copilot CLI has no prompt-expansion event; the away skill runs the away script" },
      UserPromptSubmit: { lacks: "Copilot CLI drops what a prompt hook prints; the question switch reads the away state at each ask_user call" }
    },
    tools: {
      // With the tools that act on a running shell or a subagent, which Claude Code's hooks have no group for.
      "hooks/guard/guard.mjs Bash|Monitor|PowerShell": ["bash", "powershell", "write_bash", "write_powershell", "stop_bash", "stop_powershell", "task", "write_agent", ...WORKFLOW_TOOLS],
      // Some models write files with apply_patch instead of create and edit.
      "hooks/guard/guard.mjs Write|Edit|MultiEdit|NotebookEdit": ["create", "edit", "str_replace_editor", "apply_patch"],
      // <server>-<tool>; no tool of its own has a hyphen (https://docs.github.com/en/copilot/reference/hooks-reference).
      "hooks/guard/guard.mjs mcp__.*": ".+-.+",
      "hooks/ask/ask.mjs AskUserQuestion|EnterPlanMode": "ask_user"
    },
    folder: false,
    asks: false
  },
  // The tools are Copilot's aliases, which cover each shell and edit tool (https://docs.github.com/en/copilot/reference/custom-agents-configuration#tool-aliases).
  agents: {
    file: (agent) => `copilot/agents/cedarloom-${agent}.agent.md`,
    tools: { Read: "read", Grep: "search", Glob: "search", Edit: "edit", Write: "edit", Bash: "execute", WebFetch: "web", WebSearch: "web", Agent: "agent", Skill: "skill" }
  },
  // In the home folder, as Copilot also reads the settings of the project it runs in.
  install: (ref) => ["cd ~", `copilot plugin marketplace add ${REPOSITORY}#${ref}`, `copilot plugin install ${PLUGIN_ID}`],
  repair: null,
  signIn: { args: ["login"], also: [], state: null, app: null },
  projectFolders: false,
  marksSubagents: true,
  envVersion: () => null,
  stateFolder: copilotFolder,
  noMainInterface: "Copilot CLI runs unattended with -p alone",
  // A session's files in session-state are the user's plans, checkpoints and results
  // (https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference).
  scratch: null,
  stateVar: "COPILOT_HOME",
  workerSettings: false,
  ownSandbox: false,
  // An older one may skip a plugin's hooks, the guard among them, in a folder the user has not trusted, as a new worktree is.
  minimum: { key: "copilotCli", update: "run copilot update" },
  container: null,
  process: null,
  switches: {
    settings: (env) => [join4(copilotFolder(env), "settings.json")],
    // Copilot keeps its list of installed plugins in config.json, which it alone writes, so its settings.json may not be there yet.
    unmade: true,
    project: ["\\.github\\/copilot\\/settings(?:\\.local)?\\.json"],
    folders: ["/.github", "/.github/copilot"],
    plugins: (env) => [join4(copilotFolder(env), "installed-plugins", "cedarloom", "cedarloom")],
    lists: (env) => [join4(copilotFolder(env), "config.json")],
    vars: ["COPILOT_HOME"],
    bare: [],
    packages: []
  },
  lock: null,
  shortAnswers: null,
  // https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference: the agents /review and /security-review run.
  reviewCommands: {
    review: { how: ({ base }) => `your built-in \`code-review\` agent, started on \`git diff ${base}...HEAD\`` },
    securityReview: { how: ({ base }) => `your built-in \`security-review\` agent, started on \`git diff ${base}...HEAD\`` },
    replacedIn: [".github/agents", ".claude/agents"]
  }
};
function settingsIn(file, parse) {
  let settings;
  try {
    settings = parse(readFileSync(file, "utf8"));
  } catch (e) {
    return e.code === "ENOENT" ? {} : null;
  }
  return !settings || typeof settings !== "object" || Array.isArray(settings) ? null : settings;
}
function hooksDisabled(folder, root, read, also = []) {
  const user = join4(folder, "settings.json");
  const project = root === null ? [] : [".github/copilot", ".claude"].flatMap((dir) => ["settings.json", "settings.local.json"].map((name) => join4(root, dir, name)));
  let unread;
  for (const file of [user, ...project, ...also]) {
    const settings = read ? read(file) : settingsIn(file, file === user ? JSON.parse : json);
    if (settings === null) unread ??= file;
    else if (Object.entries(settings).some(([key, value]) => /^disable_?all_?hooks$/i.test(key) && value !== false)) return { off: true, file };
  }
  return unread === void 0 ? { off: false, file: user } : { off: null, file: unread };
}

// node_modules/@cedarloom/hosts/src/opencode.mjs
import { join as join5 } from "node:path";
var OPENCODE_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}\/[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
var opencode = {
  name: "OpenCode",
  program: "opencode",
  otherProcess: null,
  bundle: "opencode",
  files: ["opencode/", "package.json", "hooks/opencode.mjs"],
  hookFile: "hooks/opencode.mjs",
  modes: UNATTENDED,
  modelProblem: (model) => OPENCODE_MODEL.test(model) ? null : "--model must be provider/model of letters, digits, ., _, :, - and / for opencode",
  effortProblem: (effort) => VENDOR_MODEL.test(effort) && !LOW.test(effort) ? null : "--effort must be a variant name of letters, digits, ., _, : and -, not below medium, for opencode",
  candidate: {
    model: (model) => typeof model === "string" && OPENCODE_MODEL.test(model) ? [] : ["must be provider/model of letters, digits, ., _, :, - and /"],
    effort: (effort) => effort === void 0 || typeof effort === "string" && VENDOR_MODEL.test(effort) && !LOW.test(effort) ? [] : ["must be a variant name of letters, digits, ., _, : and -, not below medium"]
  },
  grade: "openModels",
  efforts: null,
  rank: null,
  vendor: () => "opencode",
  quota: "account",
  envFile: null,
  defaultEffort: null,
  token: null,
  // https://opencode.ai/docs/build/plugins/server and OpenCode's tool sources (write, edit, patch)
  hooks: {
    events: {
      SessionStart: true,
      SubagentStart: { lacks: "OpenCode has no subagent start event; its context hook adds the start context to each request of every session, a subagent's too" },
      UserPromptExpansion: { lacks: "OpenCode has no prompt-expansion hook; the away skill runs the away script" },
      UserPromptSubmit: { lacks: "OpenCode's prompt hook cannot add system text; its context hook runs the question switch again once the away state changed" }
    },
    tools: {
      "hooks/guard/guard.mjs Bash|Monitor|PowerShell": "shell",
      // OpenCode offers a model either write and edit or patch.
      "hooks/guard/guard.mjs Write|Edit|MultiEdit|NotebookEdit": ["write", "edit", "patch"],
      // https://opencode.ai/docs/mcp-servers; the shim tells these from OpenCode's own tools by the servers it lists.
      "hooks/guard/guard.mjs mcp__.*": "<server>_<tool>",
      "hooks/ask/ask.mjs AskUserQuestion|EnterPlanMode": "question"
    },
    folder: true,
    asks: false
  },
  // The tools are OpenCode's permission actions.
  agents: {
    file: (agent) => `opencode/agents/cedarloom-${agent}.md`,
    tools: { Read: "read", Grep: "grep", Glob: "glob", Edit: "edit", Write: "edit", Bash: "shell", WebFetch: "webfetch", WebSearch: "websearch", Agent: "subagent", Skill: "skill" }
  },
  // The user then adds the clone's plugins/opencode folder to plugins in opencode.json.
  install: (ref) => [`git clone --branch ${ref} https://github.com/${REPOSITORY}.git <folder>/cedarloom`, "node <folder>/cedarloom/plugins/opencode/opencode/install.mjs"],
  repair: "run git restore . and git pull in the clone of its plugin",
  // auth is another name of providers.
  signIn: { args: ["auth", "login"], also: [["providers", "login"]], state: null, app: null },
  projectFolders: false,
  marksSubagents: true,
  envVersion: () => null,
  // OPENCODE_CONFIG_DIR, else opencode under the XDG config home.
  stateFolder: (env) => env["OPENCODE_CONFIG_DIR"] || join5(configHome(env), "opencode"),
  noMainInterface: "OpenCode's main interface takes no model",
  scratch: null,
  stateVar: "OPENCODE_CONFIG_DIR",
  workerSettings: false,
  ownSandbox: false,
  // opencode-ai, the npm package of version 1, has no version 2.
  minimum: { key: "openCode", update: "run opencode upgrade, or from version 1 install @opencode/cli in place of opencode-ai" },
  container: null,
  process: null,
  switches: {
    settings: (env) => ["opencode.json", "opencode.jsonc"].map((name) => join5(configHome(env), "opencode", name)),
    unmade: false,
    project: ["opencode\\.jsonc?"],
    folders: [],
    // It loads the user's own clone.
    plugins: () => [],
    lists: () => [],
    vars: ["OPENCODE_CONFIG", "OPENCODE_CONFIG_DIR"],
    bare: [],
    packages: ["opencode-ai", "@opencode/cli"]
  },
  lock: null,
  // OpenCode itself asks the GPT models it knows to take textVerbosity for low where the user's config sets none, and no start option
  // sets it (packages/opencode/src/provider/transform.ts of its source).
  shortAnswers: null,
  // https://opencode.ai/docs/commands/ names none.
  reviewCommands: { review: null, securityReview: null, replacedIn: [] }
};

// node_modules/@cedarloom/hosts/src/registry.mjs
var HOSTS = { claude, codex, antigravity, opencode, copilot };
var isAgent = (name) => AGENTS.includes(name);
var runsOpenModels = (name) => isAgent(name) && HOSTS[name].grade === "openModels";
var runs = (name, mode) => isAgent(name) && HOSTS[name].modes.includes(mode);
function workerOf(values) {
  const { agent, "permission-mode": mode, model } = values;
  if (!isAgent(agent)) throw new Error(`usage: --agent must be one of ${AGENTS.join(", ")}`);
  const host = HOSTS[agent];
  if (mode !== void 0 && !host.modes.includes(mode)) throw new Error(`usage: --permission-mode must be one of ${host.modes.join(", ")} for ${agent}`);
  const effort = values.effort ?? (model === void 0 ? void 0 : host.defaultEffort ?? void 0);
  const problem = (model === void 0 ? null : host.modelProblem(model)) ?? (effort === void 0 ? null : host.effortProblem(effort));
  if (problem !== null) throw new Error(`usage: ${problem}`);
  return { agent, ...mode === void 0 ? {} : { mode }, ...model === void 0 ? {} : { model }, ...effort === void 0 ? {} : { effort } };
}

export {
  AGENTS,
  DEFAULT_AGENT,
  SESSION_MARKS,
  LOCK_FOLDER,
  PLUGIN_ID,
  LOW,
  VENDOR_MODEL,
  antigravity,
  MODELS,
  EFFORTS,
  rank,
  FABLE,
  WORKER_MODES,
  claude,
  CODEX_EFFORTS,
  codex,
  json,
  COPILOT_EFFORTS,
  WORKFLOW_TOOLS,
  copilot,
  hooksDisabled,
  OPENCODE_MODEL,
  opencode,
  HOSTS,
  isAgent,
  runsOpenModels,
  runs,
  workerOf
};
