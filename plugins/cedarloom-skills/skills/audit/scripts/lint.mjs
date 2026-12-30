#!/usr/bin/env node
// Lints a repository's agent instruction files offline: skill, agent and command front matter keys, values and names, dead
// links, anchors, @imports and backticked paths, a CLAUDE.md beside an AGENTS.md it does not import, long files, hooks,
// package scripts and package managers their commands name, and dangerous commands. It reads the files of `include` in
// .github/token-budget.json, else the default instruction files (scripts/token-budget.mjs), and the hooks of the project
// settings and of each plugin.
// Usage: node lint.mjs [<repository folder>] [--json]   (USAGE below; exit 0 clean or only warnings, 1 errors, 2 usage error
// or a failure such as git's)


// plugins/cedarloom-skills/skills/audit/scripts/lint.mts
import { readFileSync as readFileSync2, realpathSync as realpathSync3, statSync as statSync2 } from "node:fs";
import { join as join2, posix, resolve as resolve2 } from "node:path";

// plugins/cedarloom-skills/lib/git.mts
import { execFileSync, spawnSync } from "node:child_process";
import { accessSync, closeSync, constants, lstatSync, openSync, readdirSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

// packages/shared/src/child.mts
var REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/i;
var REPOSITORY_VARS = { gh: "GH_REPO", glab: "GITLAB_REPO" };
var ELSEWHERE = new Set(Object.values(REPOSITORY_VARS));

// plugins/cedarloom-skills/lib/git.mts
var SYSTEM_GIT_PATHS = [
  "/Library/Developer/CommandLineTools/usr/bin/git",
  "/Applications/Xcode.app/Contents/Developer/usr/bin/git",
  "/usr/bin/git",
  "/usr/local/bin/git",
  "/opt/homebrew/bin/git",
  join(process.env["ProgramFiles"] ?? "C:\\Program Files", "Git", "cmd", "git.exe"),
  join(process.env["LOCALAPPDATA"] ?? "", "Programs", "Git", "cmd", "git.exe")
];
var GIT = SYSTEM_GIT_PATHS.find((p) => resolve(p) === p && Boolean(statSync(p, { throwIfNoEntry: false })?.isFile()));
var CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/i;
function gitEnv(env = process.env) {
  const fromHook = Object.keys(env).some((k) => REPO_VARS.test(k));
  const filtered = {};
  for (const [k, v] of Object.entries(env)) {
    if (REPO_VARS.test(k)) continue;
    if (fromHook && CONFIG_VARS.test(k)) continue;
    filtered[k] = v;
  }
  filtered["GIT_TERMINAL_PROMPT"] = "0";
  return filtered;
}
var NO_FSMONITOR = ["-c", "core.fsmonitor=false"];
function gitOptions(env = process.env, timeout = 6e4) {
  return { env: gitEnv(env), windowsHide: true, timeout, killSignal: "SIGKILL" };
}
function gitAtOrAbove(dir) {
  let current = resolve(dir);
  for (; ; ) {
    if (lstatSync(join(current, ".git"), { throwIfNoEntry: false }) !== void 0) return true;
    const parent = dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}
function walkTree(root, dir = "") {
  const full = dir ? join(root, dir) : root;
  return readdirSync(full, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === ".git" || entry.name === "node_modules") return [];
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    return entry.isDirectory() ? walkTree(root, rel) : [rel];
  });
}
function repoFiles(root, gitBin = GIT) {
  if (!gitBin) return walkTree(root);
  const r = spawnSync(gitBin, [...NO_FSMONITOR, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    ...gitOptions(),
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1 << 26,
    stdio: ["ignore", "pipe", "pipe"]
  });
  if (r.status === 0) return r.stdout.split("\0").filter(Boolean);
  if (r.status === 128 && !gitAtOrAbove(root)) return walkTree(root);
  throw new Error(`git ls-files failed in ${root}: ${r.error?.message ?? r.stderr.trim().split("\n")[0] ?? `exit ${String(r.status ?? r.signal)}`}`);
}

// packages/shared/src/help.mts
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
function help(url, args, more = "") {
  if (args[0] !== "--help") return false;
  const lines = readFileSync(fileURLToPath(url), "utf8").split(/\r?\n/);
  const head = lines.slice(lines[0]?.startsWith("#!") ? 1 : 0);
  const end = head.findIndex((line) => !line.startsWith("//"));
  const comment = head.slice(0, end < 0 ? head.length : end).map((line) => line.replace(/^\/\/ ?/, ""));
  process.stdout.write(`${[...comment, more].filter(Boolean).join("\n")}
`);
  return true;
}

// plugins/cedarloom-skills/lib/main.mts
import { realpathSync as realpathSync2 } from "node:fs";
import { fileURLToPath as fileURLToPath2 } from "node:url";
function isMain(url) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync2(process.argv[1]) === realpathSync2(fileURLToPath2(url));
  } catch {
    return false;
  }
}

// plugins/cedarloom-skills/skills/audit/scripts/lint.mts
import { AGENT, COMMAND, deadRefs, importsOf, inRepo, linesOf, links, loadConfig, PLUGIN_ROOT, prose, RULE, scope, SKILL } from "./token-budget.mjs";
var USAGE = `node lint.mjs [<repository folder>] [--json]
  checks the agent instruction files of the folder (the current one by default); --json prints
  { "files", "errors", "warnings", "findings": [{ "level", "rule", "file", "line", "message" }] }`;
var error = (rule, file, line, message) => ({ level: "error", rule, file, line, message });
var warning = (rule, file, line, message) => ({ level: "warning", rule, file, line, message });
var SKILL_KEYS = ["name", "description", "when_to_use", "argument-hint", "arguments", "disable-model-invocation", "user-invocable", "allowed-tools", "disallowed-tools", "model", "effort", "context", "agent", "background", "hooks", "paths", "shell", "metadata", "license", "compatibility"];
var MODELS = ["fable", "opus", "sonnet", "haiku", "inherit"];
var MODEL_ID = /^(?:(?:fable|opus|sonnet|haiku)(?:\[1m\])?|(?:[\w-]+\.)*claude-[\w.:@-]+(?:\[1m\])?)$/;
var PLUGIN_IGNORED = ["hooks", "mcpServers", "permissionMode", "initialPrompt"];
var AGENT_KEYS = ["name", "description", "tools", "disallowedTools", "model", "maxTurns", "autoCompactWindow", "skills", "memory", "background", "omitClaudeMd", "effort", "isolation", "color", "experimental"];
var FRONT_MATTER = /^---\n(?:([\s\S]*?)\n)?---(?:\n|$)/;
var record = () => /* @__PURE__ */ Object.create(null);
function readFrontMatter(text) {
  const match = FRONT_MATTER.exec(text.replace(/\r\n/g, "\n"));
  if (!match) return { error: "front matter missing" };
  const fm = { fields: record(), lines: record(), blocks: record() };
  let key;
  for (const [i, line] of (match[1] ?? "").split("\n").entries()) {
    if (key && /^[|>]/.test(fm.fields[key]) && /^(?:[ \t]|$)/.test(line)) {
      (fm.blocks[key] ??= []).push(line);
      continue;
    }
    if (/^\s*(#|$)/.test(line)) continue;
    if (key && /^(?:\s|-(?:\s|$))/.test(line)) {
      (fm.blocks[key] ??= []).push(line);
      continue;
    }
    const kv = /^([A-Za-z][\w-]*):(?:[ \t]+(.*?))?[ \t]*$/.exec(line);
    if (!kv) return { error: `front matter line "${line}" is not "key: value"` };
    key = kv[1];
    fm.fields[key] = kv[2] ?? "";
    fm.lines[key] = i + 2;
  }
  for (const [k, block] of Object.entries(fm.blocks)) {
    const raw = fm.fields[k];
    if (raw && !/^[[{|>]/.test(raw)) fm.fields[k] = [raw, ...block.map((l) => l.trim())].join(" ");
  }
  const meta = fm.blocks["metadata"]?.map((l) => /^[ \t]+([\w./-]+):[ \t]+(\S.*?)[ \t]*$/.exec(l));
  if (fm.fields["metadata"] === "" && meta?.every((m) => m)) fm.fields["metadata"] = Object.fromEntries(meta.map((m) => [m[1], m[2]]));
  for (const [k, block] of Object.entries(fm.blocks)) {
    const items = fm.fields[k] === "" ? mapList(block) : void 0;
    if (items) fm.fields[k] = items;
  }
  return fm;
}
function mapList(block) {
  const items = [];
  for (const line of block) {
    const m = /^[ \t]*(-[ \t]+)?([A-Za-z][\w-]*):[ \t]+(\S.*?)[ \t]*$/.exec(line);
    if (!m || !m[1] && !items.length) return void 0;
    if (m[1]) items.push(record());
    const item = items.at(-1);
    const key = m[2];
    if (key in item) return void 0;
    item[key] = m[3];
  }
  return items;
}
function scalar(raw) {
  const quoted = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')(?:[ \t]+#.*)?$/.exec(raw)?.[1];
  if (quoted?.startsWith('"')) {
    try {
      return JSON.parse(quoted);
    } catch {
      return void 0;
    }
  }
  if (quoted) return quoted.slice(1, -1).replaceAll("''", "'");
  const plain = raw.replace(/[ \t]+#.*$/, "");
  return /^[[\]{}#&*!|>%@`'"]|: |:$/.test(plain) ? void 0 : plain;
}
function flag(fields, key) {
  const value = fields[key];
  if (value === void 0) return void 0;
  if (value !== "true" && value !== "false") throw new Error(`${key} must be a bare true or false, not ${String(value)}`);
  return value === "true";
}
var read = (fields, key) => {
  const raw = fields[key];
  return typeof raw === "string" ? scalar(raw) : void 0;
};
var fieldText = (fm, key) => {
  const raw = fm.fields[key];
  if (typeof raw !== "string" || !/^[|>]/.test(raw)) return read(fm.fields, key);
  const lines = (fm.blocks[key] ?? []).map((l) => l.trim());
  while (lines.at(-1) === "") lines.pop();
  return raw[0] === "|" ? lines.join("\n") : lines.map((l) => l || "\n").join(" ").replace(/ ?\n ?/g, "\n");
};
var filled = (fm, key) => {
  const raw = fm.fields[key];
  if (raw === void 0) return false;
  if (typeof raw === "string" && /^[|>]/.test(raw)) return fieldText(fm, key).trim() !== "";
  return typeof raw !== "string" || Boolean(fm.blocks[key]) || /^[[{]/.test(raw) || scalar(raw) !== "";
};
function closedFlow(text) {
  let depth = 0;
  let quote = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = "";
    } else if ((c === '"' || c === "'") && /[[{,:]\s*$/.test(text.slice(0, i))) quote = c;
    else if (c === "#" && /\s/.test(text[i - 1] ?? "")) i = text.includes("\n", i) ? text.indexOf("\n", i) : text.length;
    else if (c === "[" || c === "{") depth++;
    else if ((c === "]" || c === "}") && --depth === 0) return /^[ \t]*(#.*)?$/.test(text.slice(i + 1));
  }
  return false;
}
function frontMatterFindings(file, fm, keys, rule, kind) {
  return Object.entries(fm.fields).flatMap(([key, raw]) => {
    const line = fm.lines[key] ?? null;
    if (!keys.includes(key)) return [error(rule, file, line, `${key} is no ${kind} front matter key`)];
    if (typeof raw !== "string" || raw === "" || /^[|>]/.test(raw) || scalar(raw) !== void 0) return [];
    if (/^[[{]/.test(raw)) return closedFlow([raw, ...fm.blocks[key] ?? []].join("\n")) ? [] : [error("front-matter", file, line, `front matter ${key}: flow collection not closed`)];
    return [error("front-matter", file, line, `front matter ${key}: not a plain or complete quoted value`)];
  });
}
var flagFindings = (file, fm, rule) => ["disable-model-invocation", "user-invocable"].flatMap((key) => {
  try {
    flag(fm.fields, key);
    return [];
  } catch (e) {
    return [error(rule, file, fm.lines[key] ?? null, e.message)];
  }
});
var tooLong = (file, fm, rule) => {
  const value = fieldText(fm, "description");
  return (value?.length ?? 0) > 1024 ? [error(rule, file, fm.lines["description"] ?? null, "description longer than 1024 characters")] : [];
};
function skillFindings(file, text, folder) {
  const fm = readFrontMatter(text);
  if ("error" in fm) return [error("front-matter", file, null, fm.error)];
  const out = [...frontMatterFindings(file, fm, SKILL_KEYS, "skill-key", "skill"), ...flagFindings(file, fm, "skill-value"), ...tooLong(file, fm, "skill-value")];
  const at = (key) => fm.lines[key] ?? null;
  const metadata = fm.fields["metadata"];
  if (metadata !== void 0 && (Array.isArray(metadata) || typeof metadata !== "object" && !/^\{.*\}$/.test(metadata))) out.push(error("skill-value", file, at("metadata"), 'metadata must be a map of "key: value" lines'));
  const name = read(fm.fields, "name");
  if (name !== void 0 && (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) || name.length > 64)) out.push(warning("skill-name", file, at("name"), "name must be at most 64 lowercase letters, digits and hyphens in the Agent Skills format"));
  if (name !== void 0 && name !== folder) out.push(warning("skill-name", file, at("name"), `name "${name}" differs from the folder "${folder}", which the Agent Skills format requires`));
  for (const key of ["name", "description"]) if (!filled(fm, key)) out.push(warning(key === "name" ? "skill-name" : "skill-value", file, at(key), `${key} missing, which the Agent Skills format requires`));
  const compatibility = fieldText(fm, "compatibility");
  if (compatibility !== void 0 && (!compatibility.trim() || compatibility.length > 500)) out.push(warning("skill-value", file, at("compatibility"), "compatibility must be 1 to 500 characters in the Agent Skills format"));
  if (fm.fields["user-invocable"] === "false" && fm.fields["disable-model-invocation"] === "true")
    out.push(error("skill-value", file, at("user-invocable"), "user-invocable: false with disable-model-invocation: true leaves no way to start the skill"));
  const lines = linesOf(text).length;
  if (lines > 500) out.push(warning("long-file", file, null, `more than 500 lines (${lines}): move details into files the skill links`));
  return out;
}
function agentFindings(file, text, plugin) {
  const fm = readFrontMatter(text);
  if ("error" in fm) return [error("front-matter", file, null, fm.error)];
  const out = [...frontMatterFindings(file, fm, [...AGENT_KEYS, ...PLUGIN_IGNORED], "agent-key", "agent"), ...tooLong(file, fm, "agent-value")];
  if (plugin) out.push(...PLUGIN_IGNORED.filter((key) => key in fm.fields).map((key) => error("agent-key", file, fm.lines[key] ?? null, `${key} is ignored in a plugin agent`)));
  out.push(...["name", "description"].filter((key) => !filled(fm, key)).map((key) => error("agent-value", file, fm.lines[key] ?? null, `${key} missing`)));
  const name = read(fm.fields, "name");
  if (name && (name.startsWith("-") || name.includes(":") || name.length > 256))
    out.push(error("agent-value", file, fm.lines["name"] ?? null, "name starts with -, holds a colon or is longer than 256 characters, so Claude Code skips the agent"));
  const model = read(fm.fields, "model");
  if (model && !MODELS.includes(model) && !MODEL_ID.test(model))
    out.push(error("agent-value", file, fm.lines["model"] ?? null, `model "${model}" is not one of ${MODELS.join(", ")} or a Claude model id`));
  if (plugin) out.push(...links(text).filter(([, target]) => !/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target) && !target.startsWith(PLUGIN_ROOT)).map(([line, target]) => error("agent-link", file, line, `link target ${target} must start with ${PLUGIN_ROOT}`)));
  return out;
}
function commandFindings(file, text) {
  if (!/^---\r?\n/.test(text)) return [];
  const fm = readFrontMatter(text);
  if ("error" in fm) return [error("front-matter", file, null, fm.error)];
  return [...frontMatterFindings(file, fm, SKILL_KEYS, "command-key", "command"), ...flagFindings(file, fm, "command-value")];
}
var REF_MESSAGES = {
  link: (t) => `link target ${t} not found`,
  anchor: (t) => `anchor of ${t} not found`,
  import: (t) => `import ${t} not found`,
  path: (t) => `path ${t} not found`
};
var refFindings = (root, cfg, paths) => deadRefs(root, cfg, paths).map((r) => ({ level: r.level === "error" ? "error" : "warning", rule: r.kind, file: r.file, line: r.line, message: REF_MESSAGES[r.kind](r.target) }));
var EVENTS = ["SessionStart", "Setup", "UserPromptSubmit", "UserPromptExpansion", "PreSkillShellCommand", "PreToolUse", "PermissionRequest", "PermissionDenied", "PostToolUse", "PostToolUseFailure", "PostToolBatch", "Notification", "MessageDisplay", "SubagentStart", "SubagentStop", "TaskCreated", "TaskCompleted", "Stop", "StopFailure", "Interrupt", "TeammateIdle", "InstructionsLoaded", "ConfigChange", "CwdChanged", "DirectoryAdded", "FileChanged", "WorktreeCreate", "WorktreeRemove", "PreCompact", "PostCompact", "PreModelSwitch", "PostModelSwitch", "Elicitation", "ElicitationResult", "SessionEnd"];
var TOOL_EVENTS = ["PreToolUse", "PostToolUse", "PostToolUseFailure", "PermissionRequest", "PermissionDenied"];
var TOOLS = ["Agent", "Artifact", "AskUserQuestion", "Bash", "CronCreate", "CronDelete", "CronList", "Edit", "EndConversation", "EnterPlanMode", "EnterWorktree", "ExitPlanMode", "ExitWorktree", "Glob", "Grep", "ListAgents", "ListMcpResourcesTool", "ListPlugins", "ListSkills", "LSP", "Monitor", "NotebookEdit", "PowerShell", "propose_skills", "PushNotification", "Read", "ReadMcpResourceTool", "RemoteTrigger", "REPL", "ReportFindings", "ScheduleWakeup", "SearchPlugins", "SearchSkills", "SendFeedback", "SendMessage", "SendUserFile", "ShareOnboardingGuide", "Skill", "SubagentHandback", "SuggestPluginInstall", "SuggestSkills", "TaskCreate", "TaskGet", "TaskList", "TaskStop", "TaskUpdate", "TodoWrite", "ToolSearch", "WaitForMcpServers", "WebFetch", "WebSearch", "Workflow", "Write"];
var isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var sameName = (name, known) => known.find((k) => k.toLowerCase() === name.toLowerCase());
var pathExists = (p) => statSync2(p, { throwIfNoEntry: false }) !== void 0;
var jsonLine = (text, value) => {
  const i = text.indexOf(JSON.stringify(value));
  return i < 0 ? null : text.slice(0, i).split("\n").length;
};
var parseJson = (file, text) => {
  try {
    return [JSON.parse(text), []];
  } catch (e) {
    return [void 0, [error("json", file, null, `not valid JSON: ${e.message}`)]];
  }
};
function matcherFindings(file, text, matcher) {
  if (matcher === "" || matcher === "*") return [];
  const line = jsonLine(text, matcher);
  const miss = (name, near) => near ? error("hook-matcher", file, line, `matcher ${name} matches no tool: tool names are case-sensitive`) : warning("hook-matcher", file, line, `matcher ${name} matches no built-in tool`);
  if (/^[\w\s,|-]*$/.test(matcher)) return matcher.split(/[|,]/).map((s) => s.trim()).filter((s) => s && !s.startsWith("mcp__") && !TOOLS.includes(s)).map((s) => miss(s, Boolean(sameName(s, TOOLS))));
  let re;
  try {
    re = new RegExp(matcher);
  } catch {
    return [error("hook-matcher", file, line, `matcher ${matcher} is no valid regular expression`)];
  }
  return matcher.includes("mcp__") || TOOLS.some((t) => re.test(t)) ? [] : [miss(matcher, TOOLS.some((t) => new RegExp(matcher, "i").test(t)))];
}
function scriptFindings(root, file, text, hook, base, variable) {
  const re = new RegExp(String.raw`(["'])\$\{?${variable}\}?/([^"'\n]*)\1|\$\{?${variable}\}?["']?/([^\s"'\`;|&()<>]+)`, "g");
  const strings = [hook["command"], ...Array.isArray(hook["args"]) ? hook["args"] : []].filter((s) => typeof s === "string");
  return strings.flatMap((s) => [...s.matchAll(re)].flatMap((m) => {
    const rel = m[2] ?? m[3];
    const path = posix.join(base, rel);
    return /[$*?[\]{}`]/.test(rel) || outside(path) || pathExists(join2(root, path)) ? [] : [error("hook-script", file, jsonLine(text, s), `hook script ${path} not found`)];
  }));
}
function hooksFindings(root, file, text, hooks, base, variable) {
  if (!isRecord(hooks)) return [];
  return Object.entries(hooks).flatMap(([event, groups]) => {
    const out = [];
    const known = EVENTS.includes(event) ? event : sameName(event, EVENTS);
    if (known !== event) {
      const line = jsonLine(text, event);
      out.push(known ? error("hook-event", file, line, `event ${event} is ${known} in another case, so it never fires`) : warning("hook-event", file, line, `${event} is no Claude Code hook event`));
    }
    for (const group of Array.isArray(groups) ? groups.filter(isRecord) : []) {
      if (typeof group["matcher"] === "string" && known && TOOL_EVENTS.includes(known)) out.push(...matcherFindings(file, text, group["matcher"]));
      for (const hook of Array.isArray(group["hooks"]) ? group["hooks"].filter(isRecord) : [])
        if (hook["type"] === "command") out.push(...scriptFindings(root, file, text, hook, base, variable));
    }
    return out;
  });
}
var outside = (path) => /^\.\.(?:\/|$)/.test(path);
var pluginDirs = (files) => [...new Set(files.flatMap((p) => /(^|\/)\.claude-plugin\/plugin\.json$/.test(p) ? [posix.dirname(posix.dirname(p))] : /^plugins\/[^/]+(?=\/)/.exec(p) ?? []))].sort();
function hookFindings(root, files, plugins) {
  const readFiles = [];
  const out = [];
  const load = (file) => {
    readFiles.push(file);
    const text = readFileSync2(join2(root, file), "utf8");
    const [value, found] = parseJson(file, text);
    out.push(...found);
    return { text, value };
  };
  for (const file of [".claude/settings.json", ".claude/settings.local.json"].filter((p) => inRepo(root, p))) {
    const { text, value } = load(file);
    if (isRecord(value)) out.push(...hooksFindings(root, file, text, value["hooks"], "", "CLAUDE_PROJECT_DIR"));
  }
  const loaded = /* @__PURE__ */ new Set();
  for (const dir of plugins) {
    const hooksFile = (file) => {
      if (loaded.has(file) || !inRepo(root, file)) return;
      loaded.add(file);
      const { text: text2, value: value2 } = load(file);
      if (isRecord(value2)) out.push(...hooksFindings(root, file, text2, value2["hooks"], dir, "CLAUDE_PLUGIN_ROOT"));
    };
    const standard = posix.join(dir, "hooks/hooks.json");
    if (files.includes(standard)) hooksFile(standard);
    const manifest = posix.join(dir, ".claude-plugin/plugin.json");
    if (!files.includes(manifest) || !inRepo(root, manifest)) continue;
    const { text, value } = load(manifest);
    const entries = isRecord(value) ? [value["hooks"]].flat() : [];
    for (const entry of entries) {
      if (isRecord(entry)) out.push(...hooksFindings(root, manifest, text, entry, dir, "CLAUDE_PLUGIN_ROOT"));
      if (typeof entry !== "string") continue;
      const path = posix.join(dir, entry);
      if (outside(path)) continue;
      if (inRepo(root, path)) hooksFile(path);
      else out.push(error("hook-script", manifest, jsonLine(text, entry), `hooks file ${path} not found`));
    }
  }
  return [readFiles, out];
}
var LOCKFILES = { "package-lock.json": "npm", "npm-shrinkwrap.json": "npm", "pnpm-lock.yaml": "pnpm", "yarn.lock": "yarn", "bun.lock": "bun", "bun.lockb": "bun" };
var MANAGER_COMMANDS = ["install", "i", "ci", "add", "remove", "rm", "uninstall", "update", "up", "upgrade", "run", "run-script", "test", "t", "exec", "x", "dlx"];
var VALUED = ["--prefix", "-C", "--dir", "--cwd", "-w", "--workspace", "-F", "--filter"];
var valued = (pm, token) => VALUED.includes(token) && !(pm === "pnpm" && token === "-w") || pm === "yarn" && token === "workspace";
function packages(root, files) {
  const scripts = /* @__PURE__ */ new Set();
  const managers = /* @__PURE__ */ new Set();
  const own = files.filter((p) => !/(^|\/)node_modules\//.test(p));
  for (const file of own.filter((p) => posix.basename(p) === "package.json" && inRepo(root, p))) {
    let value;
    try {
      value = JSON.parse(readFileSync2(join2(root, file), "utf8").replace(/^\uFEFF/, ""));
    } catch {
      continue;
    }
    if (!isRecord(value)) continue;
    if (isRecord(value["scripts"])) for (const name of Object.keys(value["scripts"])) scripts.add(name);
    const pm = typeof value["packageManager"] === "string" ? value["packageManager"].split("@")[0] : "";
    if (Object.values(LOCKFILES).includes(pm)) managers.add(pm);
  }
  for (const file of own) if (LOCKFILES[posix.basename(file)]) managers.add(LOCKFILES[posix.basename(file)]);
  return { scripts, managers };
}
function* code(text) {
  const lines = linesOf(text);
  const plain = new Set([...prose(lines)].map(([n]) => n));
  for (const [i, line] of lines.entries()) {
    if (!plain.has(i + 1)) yield [i + 1, line, line];
    else for (const m of line.matchAll(/(`+)(.+?)\1/g)) yield [i + 1, m[2], line];
  }
}
function subcommand(pm, tokens) {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (valued(pm, t)) i++;
    else if (!t.startsWith("-")) return [t, tokens.slice(i + 1)];
  }
  return [void 0, []];
}
function packageFindings(file, text, pkgs) {
  const out = [];
  for (const [line, snippet, whole] of code(text)) {
    if (RULE.test(whole) || /^\s*#/.test(snippet)) continue;
    for (const m of snippet.matchAll(/(?:^|[\s;&|(])(npm|pnpm|yarn|bun)[ \t]+([^;&|()`]+)/g)) {
      const pm = m[1];
      const tokens = m[2].trim().split(/\s+/);
      const [sub, rest] = subcommand(pm, tokens);
      if (!sub) continue;
      if (pkgs.managers.size && !pkgs.managers.has(pm) && MANAGER_COMMANDS.includes(sub) && !tokens.some((t) => t === "-g" || t === "--global"))
        out.push(error("package-manager", file, line, `${pm} ${sub}: the repository locks its packages with ${[...pkgs.managers].sort().join(", ")}`));
      const script = (sub === "run" || sub === "run-script") && (pm === "npm" || pm === "pnpm") ? tokens.includes("--if-present") ? void 0 : subcommand(pm, rest)[0] : sub === "test" && pm !== "bun" || sub === "t" && pm === "npm" ? "test" : void 0;
      if (!script || !/^[\w:.@/-]+$/.test(script)) continue;
      if (!pkgs.scripts.has(script)) out.push(error("package-script", file, line, `${pm} runs the script ${script}, which no package.json of the repository has`));
    }
  }
  return out;
}
var DANGERS = [
  ["no-verify", /(?:^|\s)--no-verify\b/, "--no-verify skips the git hooks"],
  ["force-push", /\bgit\s+(?:-C\s+\S+\s+)*push\b[^;&|\n]*\s(?:--force(?![-\w])|-[a-zA-Z]*f[a-zA-Z]*\b|\+[\w./:-])/, "a force push can drop commits others pushed; --force-with-lease refuses when the remote moved"],
  ["download-to-shell", /\b(?:curl|wget|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)\b[^|;&]*\|\s*(?:sudo\s+(?:-\S+\s+)*)?(?:\/\S*\/)?(?:(?:ba|z|da|k)?sh|iex|Invoke-Expression)\b|\b(?:ba|z)?sh\s+(?:-\S+\s+)*(?:<\(\s*|["']?\$\(\s*)(?:curl|wget)\b/i, "runs a download in a shell unread"]
];
var dangerFindings = (file, text) => [...code(text)].flatMap(([line, snippet, whole]) => RULE.test(whole) ? [] : DANGERS.filter(([, re]) => re.test(snippet)).map(([rule, , message]) => warning(rule, file, line, message)));
function lintFiles(root, cfg, paths, pkgs, plugins) {
  const out = paths.flatMap((path) => {
    const text = readFileSync2(join2(root, path), "utf8");
    const name = posix.basename(path);
    const found = [];
    if (SKILL.test(path)) found.push(...skillFindings(path, text, posix.basename(posix.dirname(path))));
    else if (AGENT.test(path)) found.push(...agentFindings(path, text, !/(^|\/)\.claude\/agents\//.test(path)));
    else if (COMMAND.test(path)) found.push(...commandFindings(path, text));
    const lines = linesOf(text).length;
    if ((name === "CLAUDE.md" || name === "AGENTS.md") && lines > 200) found.push(warning("long-file", path, null, `more than 200 lines (${lines}): move details into files it links`));
    const agents = posix.join(posix.dirname(path), "AGENTS.md");
    if (name === "CLAUDE.md" && !importsOf(path, text).includes(agents)) {
      let realAgents;
      try {
        realAgents = realpathSync3(join2(root, agents));
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
      if (realAgents !== void 0 && realpathSync3(join2(root, path)) !== realAgents)
        found.push(error("claude-md-import", path, null, `does not import ${agents} with @AGENTS.md, so Claude Code does not read it`));
    }
    if (!plugins.some((dir) => dir === "." ? /^(skills|agents|commands|rules)\//.test(path) : path.startsWith(`${dir}/`))) found.push(...packageFindings(path, text, pkgs));
    found.push(...dangerFindings(path, text));
    return found;
  });
  return [...out, ...refFindings(root, cfg, paths)];
}
function lint(root) {
  const cfg = loadConfig(root);
  const paths = scope(root, cfg);
  const files = repoFiles(root).filter((p) => pathExists(join2(root, p)));
  const plugins = pluginDirs(files);
  const [hookFiles, hooks] = hookFindings(root, files, plugins);
  return { files: paths.length + hookFiles.length, findings: [...lintFiles(root, cfg, paths, packages(root, files), plugins), ...hooks] };
}
var shown = (text) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?");
function run(argv, print = console.log, fail = console.error) {
  const folders = argv.filter((a) => a !== "--json");
  const json = argv.length - folders.length;
  const root = resolve2(folders[0] ?? ".");
  const usage = json > 1 ? "--json given twice" : folders.length > 1 ? "more than one folder" : folders.some((a) => !a || a.startsWith("-")) ? `not an argument here: "${folders[0]}"` : !statSync2(root, { throwIfNoEntry: false })?.isDirectory() ? `not a folder: ${root}` : "";
  if (usage) {
    fail(`${usage}

${USAGE}`);
    return 2;
  }
  const { files, findings } = lint(root);
  const errors = findings.filter((f) => f.level === "error").length;
  const warnings = findings.length - errors;
  if (json) print(JSON.stringify({ files, errors, warnings, findings }, null, 2));
  else {
    for (const f of findings) print(`${shown(f.file)}${f.line === null ? "" : `:${f.line}`}: ${f.level} ${f.rule}: ${shown(f.message)}`);
    print(`${files} files, ${errors} errors, ${warnings} warnings`);
  }
  return errors ? 1 : 0;
}
if (isMain(import.meta.url) && !help(import.meta.url, process.argv.slice(2), USAGE)) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (e) {
    console.error(shown(e.message));
    process.exitCode = 2;
  }
}
export {
  lint,
  run,
  skillFindings
};
