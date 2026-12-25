// Standalone backlog cleanup helper: local ledger, multi-tracker fetch and approved apply, multi-model panel, spec reply parser, ready-check and CedarLoom mode detector.
// Usage: node backlog.mjs fetch <repo-or-target> [--tracker gh|glab|tea|fj|az|acli|pasted] [--state open|closed|all] [--from <file>] [--trusted-only]
//        node backlog.mjs apply --plan <file> [--tracker gh|glab|tea|fj|az|acli|pasted] [--apply]
//        node backlog.mjs panel <verdict file> <verdict file>...
//        node backlog.mjs spec <reply file>
//        node backlog.mjs ready-check <body file> [--json]
//        node backlog.mjs risk-label <body file> [--ticket <json file>] [--repo-labels <json file>] [--issue <owner/repo#n | KEY-n>] [--tracker <name>]
//        node backlog.mjs mode [--json]
//        node backlog.mjs --help
// Exit 0 ok, 1 refused, incomplete fetch, rate limit, skipped/failed apply, spec rewrite or failed ready-check, 2 bad input, 3 unexpected failure.

var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// node_modules/.pnpm/shebang-regex@3.0.0/node_modules/shebang-regex/index.js
var require_shebang_regex = __commonJS({
  "node_modules/.pnpm/shebang-regex@3.0.0/node_modules/shebang-regex/index.js"(exports, module) {
    "use strict";
    module.exports = /^#!(.*)/;
  }
});

// node_modules/.pnpm/shebang-command@2.0.0/node_modules/shebang-command/index.js
var require_shebang_command = __commonJS({
  "node_modules/.pnpm/shebang-command@2.0.0/node_modules/shebang-command/index.js"(exports, module) {
    "use strict";
    var shebangRegex = require_shebang_regex();
    module.exports = (string = "") => {
      const match = string.match(shebangRegex);
      if (!match) {
        return null;
      }
      const [path3, argument] = match[0].replace(/#! ?/, "").split(" ");
      const binary = path3.split("/").pop();
      if (binary === "env") {
        return argument;
      }
      return argument ? `${binary} ${argument}` : binary;
    };
  }
});

// plugins/cedarloom-skills/skills/backlog/scripts/backlog.mts
import { execFileSync as execFileSync3 } from "node:child_process";
import { closeSync as closeSync4, constants as constants4, fstatSync as fstatSync3, mkdtempSync, readFileSync as readFileSync4, renameSync, rmSync, writeFileSync as writeFileSync2 } from "node:fs";
import { tmpdir } from "node:os";
import { join as join3 } from "node:path";
import { parseArgs as parseArgs2 } from "node:util";

// plugins/cedarloom-skills/lib/git.mts
import { execFileSync, spawnSync } from "node:child_process";
import { accessSync, closeSync, constants, lstatSync, openSync, readdirSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
function executable(name, pathEnv = process.env["PATH"]) {
  if (!name || name.includes("/") || name.includes("\\")) return void 0;
  const extensions = process.env["PATHEXT"]?.split(delimiter).filter(Boolean) ?? [""];
  for (const folder of (pathEnv ?? "").split(delimiter)) {
    if (!folder || !isAbsolute(folder)) continue;
    for (const extension of extensions) {
      const file = join(folder, `${name}${extension}`);
      try {
        if (!statSync(file).isFile()) continue;
        accessSync(file, constants.X_OK);
        return file;
      } catch {
      }
    }
  }
  return void 0;
}
function openNoFollow(path3, flags, mode) {
  const refuseLink = () => {
    if (lstatSync(path3, { throwIfNoEntry: false })?.isSymbolicLink()) throw Object.assign(new Error(`ELOOP: ${path3} is a link`), { code: "ELOOP" });
  };
  refuseLink();
  const fd = openSync(path3, flags | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), mode);
  try {
    refuseLink();
  } catch (e) {
    closeSync(fd);
    throw e;
  }
  return fd;
}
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
var REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/i;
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
function gitArgs(root, args, gitBin = GIT) {
  if (!gitBin) throw new Error("git is not in the macOS developer tools, /usr/bin, /usr/local/bin, /opt/homebrew/bin, Program Files or the Programs folder of %LOCALAPPDATA%");
  return [gitBin, [...NO_FSMONITOR, "-C", root, ...args]];
}
function trackedAt(root, base, gitBin = GIT) {
  const [bin, prefixArgs] = gitArgs(root, [], gitBin);
  const real = realpathSync.native(root);
  const names2 = (rel) => {
    try {
      return [rel, relative(real, realpathSync.native(join(root, rel))).split(sep).join("/")];
    } catch (e) {
      const { code } = e;
      if (code === "ENOENT" || code === "ENOTDIR") return [rel];
      throw e;
    }
  };
  const parts = base.split("/").filter(Boolean);
  if (!parts.length) return void 0;
  const above = parts.slice(0, -1).flatMap((_, i) => names2(parts.slice(0, i + 1).join("/"))).map((p) => p.toLowerCase());
  const bases = names2(parts.join("/")).map((p) => p.toLowerCase());
  const tracked = execFileSync(
    bin,
    [...prefixArgs, "--no-literal-pathspecs", "--icase-pathspecs", "ls-files", "-z", "--", .../* @__PURE__ */ new Set([...above, ...bases])],
    { ...gitOptions(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 }
  ).split("\0");
  return tracked.find((p) => {
    if (!p) return false;
    const lower = p.toLowerCase();
    return above.includes(lower) || bases.some((b) => lower === b || lower.startsWith(`${b}/`));
  });
}

// node_modules/.pnpm/cross-spawn@8.0.0/node_modules/cross-spawn/src/index.js
import cp from "child_process";

// node_modules/.pnpm/cross-spawn@8.0.0/node_modules/cross-spawn/src/parse.js
import path2 from "path";

// node_modules/.pnpm/cross-spawn@8.0.0/node_modules/cross-spawn/src/util/command.js
import fs from "fs";
import path from "path";
import url from "url";

// node_modules/.pnpm/path-key@4.0.0/node_modules/path-key/index.js
function pathKey(options = {}) {
  const {
    env = process.env,
    platform = process.platform
  } = options;
  if (platform !== "win32") {
    return "PATH";
  }
  return Object.keys(env).reverse().find((key) => key.toUpperCase() === "PATH") || "Path";
}

// node_modules/.pnpm/cross-spawn@8.0.0/node_modules/cross-spawn/src/util/command.js
var isWin = process.platform === "win32";
var pathSeparatorRegExp = isWin ? /[\\/]/ : /\//;
var defaultPathExt = ".EXE;.CMD;.BAT;.COM";
function isUrl(value) {
  return value != null && typeof value === "object" && typeof value.href === "string" && typeof value.protocol === "string";
}
function getCwd(options) {
  if (isUrl(options.cwd)) {
    return options.cwd.protocol === "file:" ? url.fileURLToPath(options.cwd.href) : null;
  }
  return options.cwd ?? process.cwd();
}
function getSearchDirs(command, cwd, env) {
  if (pathSeparatorRegExp.test(command)) {
    return [""];
  }
  const pathEnv = env[pathKey({ env })] || process.env[pathKey()] || "";
  const pathEntries = pathEnv.split(path.delimiter);
  return isWin ? [cwd, ...pathEntries] : pathEntries;
}
function getPathExt(env) {
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATHEXT");
  return (key && env[key] || process.env.PATHEXT || defaultPathExt).split(path.delimiter);
}
function getExtensions(command, pathExt, withoutPathExt) {
  if (!isWin || withoutPathExt) {
    return [""];
  }
  return path.basename(command).includes(".") && pathExt[0] !== "" ? ["", ...pathExt] : pathExt;
}
function isExecutable(file, pathExt, withoutPathExt) {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat || !stat.isFile()) {
    return false;
  }
  if (!isWin) {
    try {
      fs.accessSync(file, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  }
  return withoutPathExt || pathExt.some((ext) => ext === "" || file.toLowerCase().endsWith(ext.toLowerCase()));
}
function resolveCommandAttempt(parsed, withoutPathExt) {
  const cwd = getCwd(parsed.options);
  if (cwd == null) {
    return void 0;
  }
  const env = parsed.options.env || process.env;
  const pathExt = getPathExt(env);
  const extensions = getExtensions(parsed.command, pathExt, withoutPathExt);
  for (const dir of getSearchDirs(parsed.command, cwd, env)) {
    const base = path.resolve(cwd, dir.replace(/^"(.*)"$/, "$1"), parsed.command);
    const file = extensions.map((ext) => base + ext).find((candidate) => isExecutable(candidate, pathExt, withoutPathExt));
    if (file) {
      return file;
    }
  }
  return void 0;
}
function resolveCommand(parsed) {
  return resolveCommandAttempt(parsed) || resolveCommandAttempt(parsed, true);
}

// node_modules/.pnpm/cross-spawn@8.0.0/node_modules/cross-spawn/src/util/escape.js
var metaCharsRegExp = /([()\][!^"`<>&|;, *?])/g;
function escapePercent(arg) {
  return arg.replace(/%/g, "%%cd:~,%");
}
function quoteArgument(arg, escapedQuote) {
  let quoted = '"';
  let backslashes = 0;
  for (const char of arg) {
    if (char === "\\") {
      backslashes += 1;
      continue;
    }
    if (char === '"') {
      quoted += "\\".repeat(backslashes * 2) + escapedQuote;
    } else {
      quoted += "\\".repeat(backslashes) + char;
    }
    backslashes = 0;
  }
  return `${quoted}${"\\".repeat(backslashes * 2)}"`;
}
function escapeCommand(arg) {
  return `"${arg}"`;
}
function escapeArgument(arg) {
  arg = `${arg}`;
  arg = quoteArgument(arg, '\\"');
  arg = arg.replace(metaCharsRegExp, "^$1");
  arg = escapePercent(arg);
  return arg;
}
function escapeBatchArgument(arg) {
  arg = `${arg}`;
  arg = quoteArgument(arg, '""');
  arg = escapePercent(arg);
  return arg;
}

// node_modules/.pnpm/cross-spawn@8.0.0/node_modules/cross-spawn/src/util/validate.js
var lineBreakRegExp = /[\r\n]/;
var doubleQuoteRegExp = /"/;
var caretOrPercentRegExp = /[\^%]/;
var trailingDotOrWhitespaceRegExp = /[.\s]$/;
function createInvalidValueError(message) {
  return Object.assign(new TypeError(message), { code: "ERR_INVALID_ARG_VALUE" });
}
function assertValidCommand(command) {
  if (lineBreakRegExp.test(command)) {
    throw createInvalidValueError("The command cannot contain line breaks on Windows");
  }
  if (doubleQuoteRegExp.test(command)) {
    throw createInvalidValueError("The command cannot contain double quotes on Windows, pass its path without quotes");
  }
  if (caretOrPercentRegExp.test(command)) {
    throw createInvalidValueError("The command and the file it resolves to cannot contain ^ or % on Windows");
  }
  if (trailingDotOrWhitespaceRegExp.test(command)) {
    throw createInvalidValueError("The command cannot end with a dot or whitespace on Windows");
  }
}
function assertValidArgument(arg) {
  if (lineBreakRegExp.test(`${arg}`)) {
    throw createInvalidValueError("Arguments cannot contain line breaks when executed through cmd.exe");
  }
}

// node_modules/.pnpm/cross-spawn@8.0.0/node_modules/cross-spawn/src/util/shebang.js
var import_shebang_command = __toESM(require_shebang_command(), 1);
import fs2 from "fs";
function readShebang(command) {
  const size2 = 150;
  const buffer = Buffer.alloc(size2);
  let fd;
  let bytesRead = 0;
  try {
    fd = fs2.openSync(command, "r");
    bytesRead = fs2.readSync(fd, buffer, 0, size2, 0);
  } catch (e) {
  } finally {
    if (fd !== void 0) {
      try {
        fs2.closeSync(fd);
      } catch (e) {
      }
    }
  }
  return (0, import_shebang_command.default)(buffer.subarray(0, bytesRead).toString());
}

// node_modules/.pnpm/cross-spawn@8.0.0/node_modules/cross-spawn/src/parse.js
var isWin2 = process.platform === "win32";
var isExecutableRegExp = /\.(?:com|exe)$/i;
var isBatchFileRegExp = /\.(?:bat|cmd)$/i;
function resolveFiles(parsed) {
  parsed.commandFile = resolveCommand(parsed);
  parsed.executableFile = parsed.commandFile;
  const shebang = parsed.commandFile && readShebang(parsed.commandFile);
  if (shebang) {
    parsed.args.unshift(parsed.commandFile);
    parsed.command = shebang;
    parsed.executableFile = resolveCommand(parsed);
  }
}
function isBatchFile(file) {
  return Boolean(file) && isBatchFileRegExp.test(file);
}
function parseNonShell(parsed) {
  if (!isWin2) {
    return parsed;
  }
  assertValidCommand(parsed.command);
  resolveFiles(parsed);
  if (!parsed.commandFile) {
    return parsed;
  }
  [parsed.command, parsed.commandFile, parsed.executableFile].filter(Boolean).forEach((file) => assertValidCommand(file));
  const needsShell = !isExecutableRegExp.test(parsed.executableFile);
  if (parsed.options.forceShell || needsShell) {
    parsed.command = path2.normalize(parsed.command);
    parsed.args.forEach((arg) => assertValidArgument(arg));
    if (isBatchFile(parsed.executableFile)) {
      parsed.command = escapeCommand(parsed.executableFile);
      parsed.args = parsed.args.map((arg) => escapeBatchArgument(arg));
    } else {
      parsed.command = escapeCommand(parsed.command);
      parsed.args = parsed.args.map((arg) => escapeArgument(arg));
    }
    const shellCommand = [parsed.command].concat(parsed.args).join(" ");
    parsed.args = ["/d", "/q", "/e:on", "/v:off", "/s", "/c", `"${shellCommand}"`];
    parsed.command = process.env.comspec || "cmd.exe";
    parsed.options.windowsVerbatimArguments = true;
  }
  return parsed;
}
function parse(command, args, options) {
  if (args && !Array.isArray(args)) {
    options = args;
    args = null;
  }
  args = args ? args.slice(0) : [];
  options = Object.assign({}, options);
  const parsed = {
    command,
    args,
    options,
    commandFile: void 0,
    executableFile: void 0,
    original: {
      command,
      args
    }
  };
  return options.shell ? parsed : parseNonShell(parsed);
}

// node_modules/.pnpm/cross-spawn@8.0.0/node_modules/cross-spawn/src/index.js
function spawn(command, args, options) {
  const parsed = parse(command, args, options);
  return cp.spawn(parsed.command, parsed.args, parsed.options);
}
function spawnSync2(command, args, options) {
  const parsed = parse(command, args, options);
  return cp.spawnSync(parsed.command, parsed.args, parsed.options);
}

// plugins/cedarloom-skills/lib/start.mts
var inPathOnly = (options) => ({ ...options, env: { ...options.env ?? process.env, NoDefaultCurrentDirectoryInExePath: "1" } });
var crossSpawn = {
  spawn: (file, args, options) => spawn(file, args, inPathOnly(options)),
  spawnSync: (file, args, options) => spawnSync2(file, args, inPathOnly(options))
};

// plugins/cedarloom-skills/lib/detect.mts
var DEFAULT_TIMEOUT_MS = 2e3;
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function warn(line) {
  process.stderr.write(`cedarloom capabilities --json: ${line}
`);
}
function parseObject(stdout) {
  try {
    const parsed = JSON.parse(stdout);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function readCapabilities(parsed, reads) {
  const switches = isRecord(parsed["features"]) ? parsed["features"] : {};
  for (const name of reads) {
    if (typeof switches[name] !== "boolean") warn(`features.${name} is not true or false, so the CedarLoom ${name} feature is off`);
  }
  const version = parsed["version"];
  if (typeof version !== "string" || version.trim() === "") delete parsed["version"];
  return { ...parsed, features: Object.keys(switches).filter((name) => switches[name] === true) };
}
var TRACKER_CLIS = ["gh", "glab", "tea", "fj", "az", "acli"];
function detectMode(options = {}) {
  const pathEnv = options.pathEnv ?? (options.env !== void 0 ? options.env["PATH"] ?? "" : process.env["PATH"]);
  const cedarloom = detectCedarLoom({ ...options, pathEnv });
  return {
    mode: cedarloom ? "cedarloom" : "standalone",
    cedarloom,
    trackers: Object.fromEntries(TRACKER_CLIS.map((name) => [name, executable(name, pathEnv) ?? null]))
  };
}
function findCedarLoom(pathEnv = process.env["PATH"]) {
  return executable("cedarloom", pathEnv);
}
function runCedarLoom(bin, args, options) {
  const env = options.env ?? process.env;
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  try {
    const result = crossSpawn.spawnSync(bin, [...args], {
      ...options.cwd !== void 0 ? { cwd: options.cwd } : {},
      env,
      encoding: "utf8",
      timeout,
      killSignal: "SIGKILL",
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"]
    });
    if (result.error && result.error.code !== "ETIMEDOUT") throw result.error;
    return result.error || result.status !== 0 || typeof result.stdout !== "string" ? null : result.stdout;
  } catch (e) {
    process.stderr.write(`${e.message}; running without CedarLoom
`);
    return null;
  }
}
function detectCedarLoom(options = {}) {
  const pathEnv = options.pathEnv ?? (options.env !== void 0 ? options.env["PATH"] : process.env["PATH"]);
  const bin = findCedarLoom(pathEnv);
  if (!bin) return null;
  const stdout = runCedarLoom(bin, ["capabilities", "--json"], options);
  if (stdout === null) return null;
  const parsed = parseObject(stdout);
  if (parsed === null) {
    warn("output refused (not a JSON object), running without CedarLoom");
    return null;
  }
  return readCapabilities(parsed, options.reads ?? []);
}
function cedarLoomJson(args, options = {}) {
  const bin = findCedarLoom(options.pathEnv ?? (options.env !== void 0 ? options.env["PATH"] : process.env["PATH"]));
  const stdout = bin ? runCedarLoom(bin, args, options) : null;
  return stdout === null ? null : parseObject(stdout);
}

// packages/shared/src/help.mts
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
function help(url2, args, more = "") {
  if (args[0] !== "--help") return false;
  const lines = readFileSync(fileURLToPath(url2), "utf8").split(/\r?\n/);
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
function isMain(url2) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync2(process.argv[1]) === realpathSync2(fileURLToPath2(url2));
  } catch {
    return false;
  }
}

// plugins/cedarloom-skills/lib/labels.mts
import { writeFileSync } from "node:fs";
import { resolve as resolve2 } from "node:path";
import { parseArgs } from "node:util";

// packages/shared/src/prose.mts
var EM_DASH = /\u2014/u;
var EMOJI = /[\u{1F000}-\u{1FAFF}\u{2300}-\u{23FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]|\u{FE0F}/u;
var EMOTICON = /(^|\s)(?:[:;=]-?[()DPp]|<3|\^_\^)(?=\s|[.,!?]?$)/;
var ATTRIBUTION = [
  /co-authored-by:.*\b(claude|anthropic|codex|openai|chatgpt|gpt|copilot|gemini|cursor|devin)\b/i,
  /\bgenerated (with|by) \[?(claude|codex|chatgpt|copilot|gemini|ai)\b/i,
  /\b(claude\.ai\/(code|chat|share)|chatgpt\.com\/(codex|c|share))\//i
];
var token = (kind, value) => `${kind}_${value.replace(/[^\p{L}\p{N}]+/gu, "_")}`;
var uncommented = (value) => {
  let out = "", at = 0;
  for (; ; ) {
    const open = value.indexOf("<!--", at);
    const close = open < 0 ? -1 : value.indexOf("-->", open + 4);
    if (close < 0) return out + value.slice(at);
    out += `${value.slice(at, open)} `;
    at = close + 3;
  }
};
var prose = (value) => uncommented(value).replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, " ").replace(/`([^`\n]*)`/g, (_, code) => token("code", code)).replace(/https?:\/\/\S+?(?=[.,;:!?)\]]*(?:\s|$))/g, (url2) => token("url", url2));
var words = (value) => prose(value).split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
function bareNumbers(value) {
  const text = prose(value);
  const found = [];
  let last = 0;
  for (const match of text.matchAll(/#(\d+)\b(?!\]\()/g)) {
    if (text[match.index - 1] === "&") continue;
    let start = match.index;
    while (start > last && /[\w./-]/.test(text[start - 1] ?? "")) start--;
    last = match.index + match[0].length;
    const before = text.slice(start, match.index);
    if (!/^[\w.-]+(?:\/[\w.-]+)+$/.test(before) && before !== "AB") found.push(`${before}${match[0]}`);
  }
  return found;
}
function publicProblems(where, value) {
  const plain = prose(value);
  return [
    ...ATTRIBUTION.some((pattern) => pattern.test(value)) ? [`${where}: AI attribution`] : [],
    ...EM_DASH.test(plain) ? [`${where}: an em dash (use a comma, colon, parentheses or two sentences)`] : [],
    ...EMOJI.test(plain) || EMOTICON.test(plain) ? [`${where}: an emoji or emoticon`] : [],
    ...bareNumbers(value).map((found) => `${where}: ${found} names no repository (write owner/repo#number or a URL)`)
  ];
}
var brief = (s) => `"${s.split(/\s+/).slice(0, 8).join(" ")}..."`;
var shown = (value) => (value.trim().split("\n")[0] ?? "").replace(/[\p{Cc}\p{Cf}]/gu, "?");

// packages/shared/src/ranks.mts
var RISKS = ["low", "medium", "high", "critical"];
var OLD_RISKS = { routine: "medium", elevated: "high" };
var storedRisk = (value) => Object.hasOwn(OLD_RISKS, String(value)) ? OLD_RISKS[String(value)] : value;
var SIZES = ["S", "M", "L"];
var AUTONOMY = ["none", "low", "medium", "high", "full"];
var PROJECT_LEVELS = AUTONOMY.filter((l) => l !== "full");

// plugins/cedarloom-skills/lib/ready-check.mts
import { closeSync as closeSync2, constants as constants2, fstatSync, openSync as openSync2, readFileSync as readFileSync2 } from "node:fs";

// packages/shared/src/issue-text.mts
var MAX_WORDS = 200;
var MAX_DONE = 6;
var MAX_DONE_L = 8;
var CHECK = /\bCheck: `([^`\n]*[^`\s][^`\n]*)`/;
var outsideCode = (body) => uncommentedOutsideSpans(body.replace(/\r\n?/g, "\n").replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, " "));
var uncommentedOutsideSpans = (text) => {
  const spans = [];
  const masked = text.replace(/`[^`\n]*`/g, (span) => `\0${spans.push(span) - 1}\0`);
  return uncommented(masked).replace(/\u0000(\d+)\u0000/g, (_, i) => spans[Number(i)] ?? "");
};
var doneItems = (body) => {
  const part = /^[#*_ \t]*Done when\b[^\n]*\n([\s\S]*?)(?=^(?![ \t]|[-*+][ \t]|\d+[.)][ \t]|$)|(?![\s\S]))/im.exec(outsideCode(body))?.[1] ?? "";
  const bullet = /^([ \t]*)(?:[-*+]|\d+[.)])[ \t]/;
  const top = Math.min(...part.split("\n").map((line) => bullet.exec(line)?.[1]?.length ?? Infinity));
  return part.split("\n").reduce((items, line) => {
    if (bullet.exec(line)?.[1]?.length === top) items.push(line);
    else if (items.length) items[items.length - 1] += `
${line}`;
    return items;
  }, []);
};
var ROW_STATUS = new RegExp("(?:^(?:(?:[-*+\\u2013\\u2014]|\\d+[.)]) )?(?:\\[[ xX]?\\] )?|[|:]| [-\\u2013\\u2014])[^\\p{L}\\p{N}|:.!?;(\\-\\u2013\\u2014]*(?:(not (?:met|checked))(?!\\p{L})|met(?= ?(?:[^\\p{L}\\p{N} ]|$)))|[.!?;(][^\\p{L}\\p{N}|:.!?;(\\-\\u2013\\u2014]*(not (?:met|checked))(?!\\p{L})", "iu");
var NO_RESPONSE = "_No response_";
var formFields = (code, name) => [...code.matchAll(new RegExp(String.raw`^#{1,6}[ \t]+${name}[ \t]*\n([\s\S]*?)(?=^#{1,6}[ \t]|(?![\s\S]))`, "gim"))].map((m) => (m[1] ?? "").split("\n").map((line) => line.trim().replace(/^(?:[-*+>]|\d+[.)])[ \t]*/, "")).filter(Boolean)).filter((lines) => !(lines.length === 1 && lines[0] === NO_RESPONSE));
var size = (body) => {
  const code = outsideCode(body);
  return /^[*_ \t]*Size[*_]*:[*_]*[ \t]*(\S.*?)[ \t]*$/im.exec(code)?.[1] ?? formFields(code, "Size").find((lines) => lines.length)?.[0] ?? null;
};
var goal = (body) => {
  const code = outsideCode(body);
  return /^[*_ \t]*Goal[*_]*:[*_]*[ \t]*(\S.*?)[ \t]*$/im.exec(code)?.[1] ?? formFields(code, "Goal").find((lines) => lines.length)?.[0] ?? null;
};
var risk = (body) => {
  const code = outsideCode(body);
  const raw = /^[*_ \t]*Risk[*_]*:[*_]*[ \t]*(\S.*?)[ \t]*$/im.exec(code)?.[1] ?? formFields(code, "Risk").find((lines) => lines.length)?.[0];
  if (raw === void 0) return null;
  const word = /^[*_`]*([a-z]+)(?=$|[\s(:,*_`-])/i.exec(raw)?.[1]?.toLowerCase();
  return { level: RISKS.find((level) => level === word) ?? null, raw };
};
var startsAfter = (body) => {
  const code = outsideCode(body);
  const labels = [...code.matchAll(/^(?:[-*_> \t]|\d+[.)])*Starts after[*_]*:[*_ \t]*(.*?)[*_ \t]*$/gim)].map((m) => m[1] ?? "");
  const fields = formFields(code, "Starts after").filter((lines2) => !lines2.some((line) => /Starts after[*_]*:/i.test(line))).map((lines2) => lines2.join(","));
  const lines = [...labels, ...fields].map((value) => value.split(",").map((s) => s.trim().replace(/^`(.*)`$/, "$1").trim()).filter(Boolean));
  const items = lines.flat(), empty = lines.filter((l) => !l.length).length;
  const times = [], pulls = [], bad = [];
  for (const item of items) {
    const at = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?Z$/.test(item) ? Date.parse(item) : NaN;
    if (!Number.isNaN(at) && new Date(at).toISOString().startsWith(item.slice(0, -1))) times.push({ item, at });
    else if (/^(?!.*\.[Gg][Ii][Tt]#)[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2}#[1-9]\d{0,9}$/.test(item)) pulls.push(item);
    else bad.push(item);
  }
  return { times, pulls, bad, empty };
};
var ready = (body) => {
  const problems = [];
  const text = body.replace(/\r\n?/g, "\n");
  const code = outsideCode(text);
  const given = size(text);
  if (!SIZES.includes(given)) problems.push(`size: ${given === null ? "no Size line" : shown(given)}, not ${SIZES.slice(0, -1).join(", ")} or ${SIZES.at(-1)}`);
  const after = startsAfter(text);
  for (const item of after.bad) problems.push(`starts after: ${shown(item)}, not a UTC time as 2026-12-13T18:16Z or a pull request as owner/repo#12`);
  if (after.empty) problems.push("starts after: a line with no item (write its items on the line itself, separated by commas)");
  const count = words(text).length;
  if (count > MAX_WORDS) problems.push(`body: ${count} words, over ${MAX_WORDS}`);
  const done = doneItems(text);
  const mostDone = given === "L" ? MAX_DONE_L : MAX_DONE;
  if (done.length < 1 || done.length > mostDone) problems.push(`done: ${done.length} items, not 1 to ${mostDone}${done.length <= mostDone ? "" : given === "L" ? " (cut along independent deliverables or risk classes)" : ` (size L takes up to ${MAX_DONE_L})`}`);
  done.forEach((item, i) => {
    if (!CHECK.test(item)) problems.push(`done[${i}]: no Check: with the command in a code span`);
  });
  if (code.replace(/`[^`\n]*`/g, " ").includes("<!--")) problems.push("an unclosed HTML comment (<!--) hides the text after it: close it or delete it");
  for (const line of code.split("\n")) {
    if (/^\s*(\||#{1,6}(\s|$))/.test(line)) continue;
    if (/\?[\s*_]*$/.test(prose(line))) problems.push(`open question (decide it before ready): ${shown(brief(line.trim()))}`);
  }
  return problems;
};

// plugins/cedarloom-skills/lib/ready-check.mts
var BadInput = class extends Error {
};
function printable(value) {
  return JSON.stringify(value, null, 2).replace(/[\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
var LEVELS = `${RISKS.slice(0, -1).join(", ")} or ${RISKS.at(-1)}`;
function readyCheck(body) {
  const given = { goal: goal(body), risk: risk(body) };
  const { level, raw } = given.risk ?? {};
  const done = doneItems(body);
  const problems = [
    ...given.goal === null ? ["goal: missing Goal line (`**Goal:** ...`) or `## Goal` section"] : [],
    ...ready(body),
    ...raw !== void 0 && !level ? [`risk: ${shown(raw)}, expected ${LEVELS} (with reason)`] : [],
    ...publicProblems("body", body)
  ];
  return {
    ok: problems.length === 0,
    wordCount: words(body).length,
    maxWords: MAX_WORDS,
    goal: given.goal,
    doneCount: done.length,
    checks: done.flatMap((item) => CHECK.exec(item)?.[1] ?? []),
    size: size(body),
    risk: raw !== void 0 && level ? { level, raw } : null,
    problems,
    warnings: given.risk === null ? [`risk: no Risk line (recommended: ${LEVELS} with reason)`] : []
  };
}
function readRegularFile(path3) {
  if (path3 === "-") return readFileSync2(0, "utf8");
  let fd;
  try {
    fd = openSync2(path3, constants2.O_RDONLY | (constants2.O_NONBLOCK ?? 0));
  } catch (e) {
    if (e.code === "ENOENT") throw new BadInput(`file not found: ${path3}`);
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new BadInput(`${path3}: not a regular file`);
    return readFileSync2(fd, "utf8");
  } finally {
    closeSync2(fd);
  }
}
function readyCommand(file, json, print, more = () => []) {
  const text = readyCheck(readRegularFile(file));
  const result = { ...text, warnings: [...text.warnings, ...more(text.risk?.level ?? null)] };
  if (json) {
    print(printable(result));
  } else {
    for (const line of result.problems) console.error(line);
    for (const line of result.warnings) console.error(`warning: ${line}`);
    if (result.ok) {
      print(`ready-check passed (${result.wordCount}/${result.maxWords} words, ${result.doneCount} done items, size ${result.size ?? "?"})`);
    }
  }
  return result.ok ? 0 : 1;
}

// plugins/cedarloom-skills/lib/labels.mts
var LABEL_TRACKERS = ["gh", "glab", "tea", "fj", "az", "acli", "cedarloom"];
var DEFAULT_PREFIX = "cl:risk:";
var CONFIG_TIMEOUT_MS = 1e4;
var REF = /^([A-Za-z0-9_][\w.-]*(?:\/(?!\.{1,2}[/#])[\w.][\w.-]*)+)#([1-9]\d*)$/;
var KEY = /^([A-Za-z][A-Za-z0-9_]{0,31})-([1-9]\d{0,9})$/;
var UNPRINTABLE = /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
var isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var same = (x, y) => x.toLowerCase() === y.toLowerCase();
function normalizeLabels(raw) {
  const list = isObject(raw) ? raw["nodes"] : typeof raw === "string" ? raw.split(/[;,]/) : raw;
  if (!Array.isArray(list)) return { nodes: [] };
  return {
    nodes: list.map((entry) => isObject(entry) ? entry["name"] : entry).filter((name) => typeof name === "string" && name.trim() !== "").map((name) => ({ name: name.trim() }))
  };
}
function shellQuote(arg) {
  return /^[\w:./=@+-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}
function formatCommand(program, args) {
  return [program, ...args].map(shellQuote).join(" ");
}
function labelCall(tracker, repo, issue, add, remove, current, rev) {
  const each = (flag, names2) => names2.flatMap((name) => [flag, name]);
  const joined = (flag, names2) => names2.length ? [flag, names2.join(",")] : [];
  const kept = (current ?? []).filter((name) => !remove.some((r) => same(r, name)));
  const merged = [...kept, ...add.filter((name) => !kept.some((k) => same(k, name)))];
  const changes = [...add.map((l) => `+${l}`), ...remove.map((l) => `-${l}`)].join(", ");
  switch (tracker) {
    case "gh":
      return { program: "gh", args: ["issue", "edit", issue, "-R", repo, ...each("--add-label", add), ...each("--remove-label", remove)] };
    case "glab":
      return { program: "glab", args: ["issue", "update", issue, "--repo", repo, ...joined("--label", add), ...joined("--unlabel", remove)] };
    case "tea":
      return { program: "tea", args: ["issues", "edit", issue, "--repo", repo, ...joined("--add-labels", add), ...joined("--remove-labels", remove)] };
    case "fj":
      return { program: "fj", args: ["issue", "edit", `${repo}#${issue}`, "labels", ...each("--add", add), ...each("--rm", remove)] };
    case "az": {
      if (current !== void 0 && rev === void 0) throw new BadInput("the Azure work item was read without its rev, which the write needs to keep newer tags");
      const [org = "", project = ""] = repo.split("/");
      return {
        program: "az",
        // `az boards work-item update` takes no revision to test.
        args: [
          "devops",
          "invoke",
          "--area",
          "wit",
          "--resource",
          "workItems",
          "--route-parameters",
          `project=${project}`,
          `id=${issue}`,
          "--org",
          `https://dev.azure.com/${org}`,
          "--http-method",
          "PATCH",
          "--media-type",
          "application/json-patch+json",
          "--api-version",
          "7.1",
          "--in-file",
          "-",
          "--output",
          "json"
        ],
        stdin: JSON.stringify([
          { op: "test", path: "/rev", value: rev ?? "<live rev>" },
          { op: current?.length === 0 ? "add" : "replace", path: "/fields/System.Tags", value: current === void 0 ? `<merged with live tags: ${changes}>` : merged.join("; ") }
        ])
      };
    }
    case "acli": {
      const labels = current === void 0 ? `<merged with live labels: ${changes}>` : merged.join(",");
      return {
        program: "acli",
        args: ["jira", "workitem", "edit", "--key", `${repo}-${issue}`, ...add.length ? ["--labels", labels] : [], ...joined("--remove-labels", remove)]
      };
    }
    case "cedarloom":
      return {
        program: "cedarloom",
        args: ["issue", "edit", repo.includes("/") ? `${repo}#${issue}` : `${repo}-${issue}`, ...each("--add-label", add), ...each("--remove-label", remove)]
      };
  }
}
function glabAttach(repo, issue, id) {
  const input = `projectPath: ${JSON.stringify(repo)}, iid: ${JSON.stringify(issue)}, addLabelIds: [${JSON.stringify(id)}]`;
  return { program: "glab", args: ["api", "graphql", "-f", `query=mutation { updateIssue(input: { ${input} }) { errors issue { labels { nodes { title } } } } }`] };
}
function riskPrefix(options = {}) {
  if (!detectCedarLoom(options)) {
    if ((options.env ?? process.env)["CEDARLOOM_ACTIVE"] === "1") throw new BadInput("CedarLoom is active, but cedarloom capabilities --json failed, so the prefix of the risk labels is unknown");
    return { prefix: DEFAULT_PREFIX, active: false };
  }
  const config = cedarLoomJson(["config", "show", "--json"], { ...options, timeoutMs: CONFIG_TIMEOUT_MS });
  if (config === null) throw new BadInput("cedarloom config show --json failed, so the prefix of the risk labels is unknown");
  const labels = config["labels"];
  const risk2 = isObject(labels) ? labels["risk"] : void 0;
  if (typeof risk2 === "string" && risk2.trim() !== "" && !risk2.includes(",") && !UNPRINTABLE.test(risk2)) return { prefix: `${risk2}:`, active: true };
  process.stderr.write(`cedarloom config show --json: no labels.risk, so the risk labels start with ${DEFAULT_PREFIX}
`);
  return { prefix: DEFAULT_PREFIX, active: true };
}
var levelOf = (name, prefix) => RISKS.findIndex((level) => same(name.slice(0, prefix.length), prefix) && storedRisk(name.slice(prefix.length).toLowerCase()) === level);
var isRiskLabel = (name, prefix) => levelOf(name, prefix) >= 0;
var namesRiskLabel = (text, prefix = DEFAULT_PREFIX) => {
  const clean = (name) => name.replace(/["'\p{Cf}]/gu, "").trim();
  return text.split(/[,\p{Cc}]/u).some((name) => [name, ...name.split(";")].some((part) => isRiskLabel(clean(part), clean(prefix))));
};
function planRiskLabel(risk2, prefix, ticket, repo) {
  const carried = ticket.filter((name) => isRiskLabel(name, prefix));
  const highest = RISKS[Math.max(...carried.map((name) => levelOf(name, prefix)))];
  const lowers = highest !== void 0 && RISKS.indexOf(highest) > RISKS.indexOf(risk2);
  const usable = (level) => [...carried, ...repo ?? []].find((name) => same(name, `${prefix}${level}`)) ?? (repo === null ? `${prefix}${level}` : null);
  const label = usable(lowers ? highest : risk2);
  return {
    label,
    add: label === null || carried.includes(label) ? [] : [label],
    remove: label === null ? [] : carried.filter((name) => name !== label),
    lowers,
    lower: lowers ? usable(risk2) : null
  };
}
var names = (raw) => normalizeLabels(raw).nodes.map((node) => node.name);
function ticketLabels(value) {
  if (!isObject(value)) return null;
  if ("labels" in value) return names(value["labels"]);
  const fields = isObject(value["fields"]) ? value["fields"] : {};
  if ("labels" in fields) return names(fields["labels"]);
  return "System.Tags" in fields || "System.Title" in fields ? names(fields["System.Tags"]) : null;
}
function listedLabels(value) {
  const list = isObject(value) ? value["value"] ?? value["issues"] : value;
  if (!Array.isArray(list)) return null;
  const found = list.map((entry) => isObject(entry) && !("name" in entry) ? ticketLabels(entry) : names([entry]));
  return found.includes(null) ? null : found.flatMap((labels) => labels ?? []);
}
function readJson(file) {
  const text = readRegularFile(file);
  try {
    return JSON.parse(text);
  } catch {
    throw new BadInput(`${file}: not JSON`);
  }
}
function readLabels(file, labelsOf, value = readJson(file)) {
  const labels = labelsOf(value);
  if (labels === null) throw new BadInput(`${file}: holds no labels field (read it with its labels)`);
  return labels;
}
function targetOf(ref, given, active) {
  const [, repo, issue] = REF.exec(ref) ?? KEY.exec(ref) ?? [];
  if (!repo || !issue) throw new BadInput(`--issue ${shown(ref)}: expected owner/repo#n or KEY-n`);
  const tracker = given === void 0 ? void 0 : LABEL_TRACKERS.find((name) => name === given);
  if (given !== void 0 && tracker === void 0) throw new BadInput(`unknown tracker ${shown(given)}: expected one of ${LABEL_TRACKERS.join(", ")}`);
  if (active && tracker !== void 0 && tracker !== "cedarloom") throw new BadInput("CedarLoom is active and writes the label itself: leave out --tracker");
  const depth = repo.split("/").length;
  const picked = tracker ?? (active ? "cedarloom" : void 0);
  if (picked === void 0) throw new BadInput(`--issue ${shown(ref)} needs --tracker, one of ${LABEL_TRACKERS.join(", ")} (CedarLoom was not found: where it is active, report that instead)`);
  if (picked !== "cedarloom" && picked === "acli" !== (depth === 1)) throw new BadInput(`--issue ${shown(ref)} is no ${picked} reference`);
  return { tracker: picked, repo, issue };
}
var RISK_LABEL_USAGE = "risk-label <body file> [--ticket <json file>] [--repo-labels <json file>] [--issue <owner/repo#n | KEY-n>] [--tracker <name>]";
function riskLabelCommand(argv, print) {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: { ticket: { type: "string" }, "repo-labels": { type: "string" }, issue: { type: "string" }, tracker: { type: "string" } }
  });
  const [file] = positionals;
  if (file === void 0 || positionals.length > 1) throw new BadInput(`usage: ${RISK_LABEL_USAGE}`);
  if (values.issue !== void 0 && values.ticket === void 0) throw new BadInput("--issue needs --ticket, the issue as it is now, so no higher label is missed");
  const risk2 = readyCheck(readRegularFile(file)).risk?.level;
  if (risk2 === void 0) throw new BadInput(`${file}: no Risk line that names ${RISKS.join(", ")}`);
  const { prefix, active } = riskPrefix();
  const target = values.issue === void 0 ? null : targetOf(values.issue, values.tracker, active);
  const view = values.ticket === void 0 ? null : readJson(values.ticket);
  const ticket = values.ticket === void 0 ? [] : readLabels(values.ticket, ticketLabels, view);
  const rev = isObject(view) && typeof view["rev"] === "number" ? view["rev"] : void 0;
  const list = values["repo-labels"] === void 0 ? null : readJson(values["repo-labels"]);
  const listed = values["repo-labels"] === void 0 ? null : readLabels(values["repo-labels"], listedLabels, list);
  const attach = (repo, issue, name) => {
    const entry = Array.isArray(list) ? list.find((label) => isObject(label) && label["name"] === name) : void 0;
    const id = isObject(entry) ? entry["id"] : void 0;
    if (typeof id !== "number") throw new BadInput(`${values["repo-labels"] ?? "--repo-labels"}: holds no id of the label ${shown(name)} (read it with glab api)`);
    return glabAttach(repo, issue, String(id));
  };
  const unlisted = active && (target === null || !target.repo.includes("/"));
  const plan = planRiskLabel(risk2, prefix, ticket, listed ?? (unlisted ? null : []));
  const why = listed === null ? "the labels of the repository were not read (--repo-labels)" : `the repository has no label ${prefix}${risk2}`;
  if (plan.label === null) {
    const kept = ticket.filter((name) => isRiskLabel(name, prefix));
    print(`risk label: none set, ${kept.length ? `the issue keeps ${kept.join(", ")}` : "the Risk line stands alone"}: ${why}`);
    return 0;
  }
  const commands = (add, remove, use) => {
    if (target === null || add.length + remove.length === 0) return [];
    const single = target.tracker === "az" || add.length === 0 || remove.length === 0;
    const steps = single ? [[add, remove]] : [[add, []], [[], remove]];
    const live = ticket.filter((name) => !remove.includes(name));
    return steps.map(([a, r]) => {
      const [first] = a;
      const call = target.tracker === "glab" && first !== void 0 ? attach(target.repo, target.issue, first) : labelCall(target.tracker, target.repo, target.issue, a, r, live, rev);
      const body = `${resolve2(values.ticket ?? "")}.${use}.json`;
      const line = `${formatCommand(call.program, call.stdin === void 0 ? call.args : call.args.map((arg) => arg === "-" ? body : arg))}${call.stdin === void 0 ? "" : `
  with ${call.stdin}`}`;
      if (UNPRINTABLE.test(line.replace("\n", ""))) throw new BadInput("a label of the issue holds a control character: set the risk label by hand");
      if (call.stdin !== void 0) writeFileSync(body, call.stdin);
      return line;
    });
  };
  const writes = commands(plan.add, plan.remove, "run");
  print(`risk label: ${plan.label}${plan.add.length ? "" : " (already set)"}${plan.remove.length ? `, replaces ${plan.remove.join(", ")}` : ""}`);
  for (const line of writes) print(`run: ${line}`);
  if (writes.length) print("Run them in this order. If one is refused, stop there, give the user that exact command and each one after it, and go on with the other work. Write the label no other way.");
  if (plan.lowers) {
    print(`propose only: the Risk line says ${risk2}, below the label. Only the user lowers it${plan.lower === null ? `, and ${why}` : ` to ${plan.lower}`}.`);
    const { lower } = plan;
    const others = ticket.filter((name) => isRiskLabel(name, prefix) && name !== lower);
    if (lower !== null) for (const line of commands(ticket.includes(lower) ? [] : [lower], others, "user")) print(`user: ${line}`);
  }
  return 0;
}

// plugins/cedarloom-skills/lib/local-folder.mts
import { execFileSync as execFileSync2, spawnSync as spawnSync3 } from "node:child_process";
import { appendFileSync, closeSync as closeSync3, constants as constants3, fstatSync as fstatSync2, lstatSync as lstatSync2, mkdirSync, readdirSync as readdirSync2, readFileSync as readFileSync3 } from "node:fs";
import { dirname as dirname2, join as join2, resolve as resolve3 } from "node:path";
var Refused = class extends Error {
};
function baseParts(base) {
  if (!base || base.startsWith("/") || base.endsWith("/") || base.includes("\\")) {
    throw new Error(`invalid local folder path: ${base}`);
  }
  const parts = base.split("/");
  if (parts.some((p) => !p || p === "." || p === "..")) {
    throw new Error(`invalid local folder path: ${base}`);
  }
  return parts;
}
function isLink(path3) {
  try {
    return lstatSync2(path3).isSymbolicLink();
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
}
function listDir(dir) {
  try {
    return readdirSync2(dir).sort();
  } catch (e) {
    if (e.code === "ENOENT") return [];
    throw e;
  }
}
function refusePathLinks(root, base) {
  const parts = baseParts(base);
  for (let i = 1; i <= parts.length; i++) {
    const rel = parts.slice(0, i).join("/");
    if (isLink(join2(root, rel))) throw new Refused(`${rel} is a link`);
  }
}
function git(root, args, gitBin) {
  return execFileSync2(...gitArgs(root, args, gitBin), {
    ...gitOptions(),
    encoding: "utf8",
    maxBuffer: 1 << 26,
    stdio: ["ignore", "pipe", "pipe"]
  }).trim();
}
function allIgnored(root, paths, gitBin) {
  const unique = [...new Set(paths)];
  if (!unique.length) return false;
  if (unique.some((p) => !p || p.includes("\0"))) throw new Error("invalid ignore check path");
  const check = spawnSync3(
    ...gitArgs(root, ["--no-literal-pathspecs", "check-ignore", "--stdin", "-z"], gitBin),
    { ...gitOptions(), input: `${unique.join("\0")}\0`, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }
  );
  if (check.status !== 0 && check.status !== 1) {
    const detail = check.error?.message ?? (check.stderr.trim() || `exit ${String(check.status ?? check.signal)}`);
    throw new Error(`git check-ignore failed: ${detail}`);
  }
  return check.stdout.split("\0").filter(Boolean).length === unique.length;
}
function refuseSharedFolder(root, base, gitBin = GIT) {
  refusePathLinks(root, base);
  const dir = join2(root, base);
  for (const name of listDir(dir)) {
    if (isLink(join2(dir, name))) throw new Refused(`${base}/${name} is a link`);
  }
  const hit = trackedAt(root, base, gitBin);
  if (hit) throw new Refused(`${hit} is tracked`);
}
function excludeLocalFolder(root, base, paths = [base], gitBin = GIT) {
  baseParts(base);
  const targets = paths.length ? paths : [base];
  if (allIgnored(root, targets, gitBin)) return false;
  const exclude = resolve3(root, git(root, ["rev-parse", "--git-path", "info/exclude"], gitBin));
  mkdirSync(dirname2(exclude), { recursive: true });
  const fd = openNoFollow(exclude, constants3.O_RDWR | constants3.O_APPEND | constants3.O_CREAT, 420);
  let added = false;
  try {
    if (!fstatSync2(fd).isFile()) throw new Refused(`${exclude} is no regular file`);
    const text = readFileSync3(fd, "utf8");
    added = !text.split(/\r?\n/).includes(`${base}/`);
    if (added) appendFileSync(fd, `${text && !text.endsWith("\n") ? "\n" : ""}${base}/
`);
  } finally {
    closeSync3(fd);
  }
  if (!allIgnored(root, targets, gitBin)) {
    throw new Refused(`git does not ignore ${base}/ even with the line in info/exclude: a .gitignore rule keeps it`);
  }
  return added;
}
function prepareLocalFolder(root, base, options = {}) {
  const { paths, gitBin = GIT } = options;
  refuseSharedFolder(root, base, gitBin);
  const dir = join2(root, base);
  if (!paths?.length) {
    mkdirSync(dir, { recursive: true, mode: 448 });
    refusePathLinks(root, base);
    const excluded2 = excludeLocalFolder(root, base, [base], gitBin);
    return { dir, excluded: excluded2 };
  }
  const excluded = excludeLocalFolder(root, base, paths, gitBin);
  mkdirSync(dir, { recursive: true, mode: 448 });
  refusePathLinks(root, base);
  return { dir, excluded };
}

// plugins/cedarloom-skills/skills/backlog/scripts/backlog.mts
var TRACKERS = ["gh", "glab", "tea", "fj", "az", "acli", "pasted"];
var STATES = ["open", "closed", "all"];
var KINDS = ["comment", "edit", "labels", "defer", "milestone", "close", "reopen", "blocked-by"];
var REASONS = ["completed", "not planned", "duplicate"];
var STATUSES = ["not implemented", "partial", "on default branch", "released", "implemented differently", "obsolete", "cannot reproduce", "unknown"];
var CRITERIA = ["goal", "checks", "scope", "context"];
var DEFAULT_DEFER_LABEL = "deferred";
var RateLimited = class extends Error {
};
var BASE = ".cedarloom/backlog";
var APPLIES = "plan-and-apply";
var ID = /^[\w.-]+$/;
var SAFE_SEGMENT = /^(?!\.{1,2}$)[A-Za-z0-9_][A-Za-z0-9._-]*$/;
var REPO_2 = /^[A-Za-z0-9_][A-Za-z0-9._-]*\/(?!\.{1,2}$)[A-Za-z0-9_][A-Za-z0-9._-]*$/;
var REPO_MULTI = /^[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.{1,2}(?:\/|$))[A-Za-z0-9_][A-Za-z0-9._-]*)+$/;
var JIRA_PROJECT = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
var JIRA_KEY = /^([A-Za-z][A-Za-z0-9_]{0,31})-([1-9]\d{0,9})$/;
var REF2 = /^([A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.{1,2}(?:\/|#))[A-Za-z0-9_][A-Za-z0-9._-]*)+)#([1-9]\d*)$/;
var PASTED_TARGET = /^(?!\.{1,2}$)[A-Za-z0-9_][A-Za-z0-9._/-]*$/;
var LOGIN = /^(?!-)(?!.*\.\.)[A-Za-z0-9._-]+$/;
var WRITERS = ["TRIAGE", "WRITE", "MAINTAIN", "ADMIN"];
var STATE_REASON = {
  completed: "COMPLETED",
  "not planned": "NOT_PLANNED",
  duplicate: "DUPLICATE"
};
var RATE_LIMIT = /\b(?:api )?rate limit\b|\bsecondary rate limit\b|\btoo many requests\b|\bHTTP 429\b|\b429 Too Many Requests\b/i;
var CONTROL_CHARS = /[\p{Cc}\p{Cf}]/u;
var INVENTORY_PAGE = 50;
var INVENTORY_FIELDS = `number title body state stateReason url createdAt updatedAt closedAt author { login }
  labels(first: 100) { nodes { name } } milestone { title number } assignees(first: 20) { nodes { login } }
  comments(first: 100) { totalCount nodes { author { login } body createdAt url } }
  closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { number url state mergedAt } }`;
var INVENTORY_QUERY = `query($owner: String!, $name: String!, $first: Int!, $after: String, $states: [IssueState!]) {
  repository(owner: $owner, name: $name) { viewerPermission issues(first: $first, after: $after, states: $states, orderBy: { field: CREATED_AT, direction: ASC }) {
    pageInfo { hasNextPage endCursor } nodes { ${INVENTORY_FIELDS} } } } }`.replace(/\s+/g, " ");
var isObject2 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var same2 = (x, y) => x.toLowerCase() === y.toLowerCase();
var trimmed = (s) => s.replace(/\r\n/g, "\n").trimEnd();
var firstLine = (e) => {
  const x = e;
  return String(x.stderr || x.message || e).trim().split("\n")[0] ?? "";
};
function deferLabelOf(a) {
  return a.label ?? DEFAULT_DEFER_LABEL;
}
function inferTracker(target, hint) {
  if (hint !== void 0) {
    if (!TRACKERS.includes(hint)) {
      throw new BadInput(`unknown tracker ${shown(hint)}: expected one of ${TRACKERS.join(", ")}`);
    }
    return hint;
  }
  if (JIRA_PROJECT.test(target) && !target.includes("/")) return "acli";
  if (target.split("/").length > 2 && REPO_MULTI.test(target)) return "glab";
  return "gh";
}
function validateTarget(raw, tracker) {
  const target = raw.trim();
  if (!target || target.startsWith("-") || CONTROL_CHARS.test(target)) {
    throw new BadInput(`invalid target: ${shown(target || "(empty)")}`);
  }
  if (tracker === "pasted") {
    if (!PASTED_TARGET.test(target) || target.split("/").some((seg) => seg === "" || seg === "." || seg === "..")) {
      throw new BadInput(`invalid pasted target name: ${shown(target)}`);
    }
    return target;
  }
  if (tracker === "acli") {
    if (!JIRA_PROJECT.test(target)) {
      throw new BadInput(`Jira target must be a project key (for example PROJ), got ${shown(target)}`);
    }
    return target;
  }
  if (tracker === "glab") {
    if (!REPO_MULTI.test(target)) {
      throw new BadInput(`GitLab target must be group/project (or group/subgroup/project), got ${shown(target)}`);
    }
    return target;
  }
  if (tracker === "az") {
    const devAzure = /^https:\/\/dev\.azure\.com\/([^/]+)\/([^/]+)\/?$/.exec(target);
    if (devAzure?.[1] && devAzure[2] && SAFE_SEGMENT.test(devAzure[1]) && SAFE_SEGMENT.test(devAzure[2])) {
      return `${devAzure[1]}/${devAzure[2]}`;
    }
    if (!REPO_2.test(target)) {
      throw new BadInput(`Azure DevOps target must be <org>/<project>, got ${shown(target)}`);
    }
    return target;
  }
  if (!REPO_2.test(target)) {
    throw new BadInput(`${tracker} target must be owner/name, got ${shown(target)}`);
  }
  return target;
}
function realRunner(program, args, input) {
  const bin = executable(program);
  if (!bin) throw new Error(`${program} is not on PATH`);
  if (program === "az" && (input !== void 0 || args.some((arg) => /[\r\n]/.test(arg)))) {
    const dir = mkdtempSync(join3(tmpdir(), "backlog-"));
    const file = (name, text) => {
      writeFileSync2(join3(dir, name), text);
      return join3(dir, name);
    };
    try {
      return realRunner(program, args.map((arg, i) => {
        if (input !== void 0 && arg === "-") return file("body.json", input);
        return /[\r\n]/.test(arg) ? `@${file(`${i}.txt`, arg)}` : arg;
      }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const r = crossSpawn.spawnSync(bin, [...args], {
    encoding: "utf8",
    ...input !== void 0 ? { input } : {},
    maxBuffer: 1 << 28,
    timeout: 6e4,
    killSignal: "SIGKILL",
    windowsHide: true,
    stdio: [input === void 0 ? "ignore" : "pipe", "pipe", "pipe"]
  });
  if (r.error || r.status !== 0) {
    throw Object.assign(r.error ?? new Error(`${program} failed (${r.status === null ? r.signal : `exit ${r.status}`})`), { stderr: r.stderr });
  }
  return r.stdout;
}
function callTool(run, program, args, input) {
  try {
    return run(program, args, input);
  } catch (e) {
    if (RATE_LIMIT.test(firstLine(e))) throw new RateLimited(`rate limit, stopped without a retry: ${firstLine(e)}`);
    throw e;
  }
}
function normalizeAuthor(raw) {
  if (!isObject2(raw)) {
    return typeof raw === "string" && raw.trim() !== "" ? { login: raw.trim() } : null;
  }
  const login = raw["login"] ?? raw["username"] ?? raw["name"] ?? raw["displayName"] ?? raw["uniqueName"] ?? raw["accountId"];
  return typeof login === "string" && login.trim() !== "" ? { login: login.trim() } : null;
}
function extractAdfText(node) {
  if (typeof node === "string") return node;
  if (!isObject2(node)) return "";
  if (typeof node["text"] === "string") return node["text"];
  if (Array.isArray(node["content"])) {
    return node["content"].map(extractAdfText).filter(Boolean).join("\n");
  }
  return "";
}
function normalizeComments(raw) {
  const list = isObject2(raw) && Array.isArray(raw["nodes"]) ? raw["nodes"] : isObject2(raw) && Array.isArray(raw["comments"]) ? raw["comments"] : Array.isArray(raw) ? raw : [];
  const nodes = [];
  for (const entry of list) {
    if (!isObject2(entry)) continue;
    const rawBody = entry["body"] ?? entry["text"];
    const body = typeof rawBody === "string" ? rawBody : rawBody === null ? null : isObject2(rawBody) ? extractAdfText(rawBody) : "";
    const author = normalizeAuthor(entry["author"] ?? entry["user"] ?? entry["createdBy"]);
    const createdAt = typeof entry["createdAt"] === "string" ? entry["createdAt"] : typeof entry["created_at"] === "string" ? entry["created_at"] : typeof entry["createdDate"] === "string" ? entry["createdDate"] : typeof entry["created"] === "string" ? entry["created"] : void 0;
    const url2 = typeof entry["url"] === "string" ? entry["url"] : typeof entry["html_url"] === "string" ? entry["html_url"] : void 0;
    nodes.push({
      author,
      body,
      ...createdAt !== void 0 ? { createdAt } : {},
      ...url2 !== void 0 ? { url: url2 } : {}
    });
  }
  const totalCount = isObject2(raw) && typeof raw["totalCount"] === "number" ? raw["totalCount"] : isObject2(raw) && typeof raw["total"] === "number" ? raw["total"] : nodes.length;
  return { totalCount, nodes };
}
function normalizeState(raw) {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (["closed", "done", "resolved", "completed", "removed", "cancelled", "canceled"].includes(s)) return "CLOSED";
  return "OPEN";
}
function extractNumber(raw, fallbackIndex) {
  if (typeof raw["key"] === "string") {
    const m = JIRA_KEY.exec(raw["key"]);
    if (m?.[2]) return { number: Number(m[2]), key: raw["key"] };
  }
  for (const field of ["number", "iid", "index", "id"]) {
    const val = raw[field];
    if (typeof val === "number" && Number.isSafeInteger(val) && val >= 1) {
      const key = typeof raw["key"] === "string" ? raw["key"] : void 0;
      return key !== void 0 ? { number: val, key } : { number: val };
    }
    if (typeof val === "string" && /^[1-9]\d*$/.test(val)) {
      const parsedNum = Number(val);
      if (Number.isSafeInteger(parsedNum) && parsedNum >= 1) {
        const key = typeof raw["key"] === "string" ? raw["key"] : void 0;
        return key !== void 0 ? { number: parsedNum, key } : { number: parsedNum };
      }
      throw new BadInput(`issue id ${shown(val)} exceeds safe integer range`);
    }
  }
  if (fallbackIndex !== void 0 && fallbackIndex >= 1) return { number: fallbackIndex };
  throw new BadInput("issue record lacks a positive integer number, iid, id or KEY-n key");
}
function normalizeIssue(raw, fallbackIndex) {
  const fields = isObject2(raw["fields"]) ? raw["fields"] : null;
  const { number, key } = extractNumber(raw, fallbackIndex);
  const titleVal = raw["title"] ?? fields?.["System.Title"] ?? fields?.["summary"];
  const title = typeof titleVal === "string" ? titleVal : titleVal === null ? null : "";
  const bodyVal = raw["body"] ?? raw["description"] ?? fields?.["System.Description"] ?? fields?.["description"];
  const body = typeof bodyVal === "string" ? bodyVal : bodyVal === null ? null : "";
  const rawState = raw["state"] ?? fields?.["System.State"] ?? (isObject2(fields?.["status"]) ? fields["status"]["name"] : fields?.["status"]);
  const state = normalizeState(rawState);
  const stateReason = typeof raw["stateReason"] === "string" ? raw["stateReason"] : raw["stateReason"] === null ? null : void 0;
  const updatedVal = raw["updatedAt"] ?? raw["updated_at"] ?? raw["updated"] ?? fields?.["System.ChangedDate"] ?? fields?.["updated"];
  const updatedAt = typeof updatedVal === "string" && updatedVal.trim() !== "" ? updatedVal : (/* @__PURE__ */ new Date(0)).toISOString();
  const createdVal = raw["createdAt"] ?? raw["created_at"] ?? raw["created"] ?? fields?.["System.CreatedDate"] ?? fields?.["created"];
  const createdAt = typeof createdVal === "string" && createdVal.trim() !== "" ? createdVal : void 0;
  const closedVal = raw["closedAt"] ?? raw["closed_at"] ?? fields?.["Microsoft.VSTS.Common.ClosedDate"];
  const closedAt = typeof closedVal === "string" ? closedVal : closedVal === null ? null : void 0;
  const urlVal = raw["url"] ?? raw["html_url"] ?? raw["web_url"];
  const url2 = typeof urlVal === "string" ? urlVal : void 0;
  const author = normalizeAuthor(raw["author"] ?? raw["user"] ?? fields?.["System.CreatedBy"] ?? fields?.["reporter"]);
  const labels = normalizeLabels(raw["labels"] ?? fields?.["System.Tags"] ?? fields?.["labels"]);
  const rawMilestone = raw["milestone"] ?? fields?.["System.IterationPath"];
  const milestone = isObject2(rawMilestone) && typeof rawMilestone["title"] === "string" ? {
    title: rawMilestone["title"],
    ...typeof rawMilestone["number"] === "number" ? { number: rawMilestone["number"] } : {}
  } : typeof rawMilestone === "string" && rawMilestone.trim() !== "" ? { title: rawMilestone.trim() } : null;
  const rawAssignees = raw["assignees"];
  const assigneeList = isObject2(rawAssignees) && Array.isArray(rawAssignees["nodes"]) ? rawAssignees["nodes"] : Array.isArray(rawAssignees) ? rawAssignees : [];
  const assignees = {
    nodes: assigneeList.map((a) => normalizeAuthor(a)).filter((x) => x !== null)
  };
  const comments = normalizeComments(raw["comments"] ?? fields?.["comment"]);
  const closedBy = isObject2(raw["closedByPullRequestsReferences"]) && Array.isArray(raw["closedByPullRequestsReferences"]["nodes"]) ? { nodes: raw["closedByPullRequestsReferences"]["nodes"].filter(isObject2) } : void 0;
  return {
    number,
    ...key !== void 0 ? { key } : {},
    title,
    body,
    state,
    ...stateReason !== void 0 ? { stateReason } : {},
    ...url2 !== void 0 ? { url: url2 } : {},
    ...createdAt !== void 0 ? { createdAt } : {},
    updatedAt,
    ...closedAt !== void 0 ? { closedAt } : {},
    author,
    labels,
    milestone,
    assignees,
    comments,
    ...closedBy !== void 0 ? { closedByPullRequestsReferences: closedBy } : {}
  };
}
function importExport(repo, state, rawText, now = () => /* @__PURE__ */ new Date()) {
  const cleanRepo = validateTarget(repo, "pasted");
  const trimmedText = rawText.trim();
  if (!trimmedText) throw new BadInput("pasted export is empty");
  let rawItems = [];
  let viewerPermission = null;
  let complete = true;
  const failures = [];
  try {
    const parsed = JSON.parse(trimmedText);
    if (Array.isArray(parsed)) {
      rawItems = parsed;
    } else if (isObject2(parsed) && Array.isArray(parsed["issues"])) {
      rawItems = parsed["issues"];
      if (typeof parsed["viewerPermission"] === "string") viewerPermission = parsed["viewerPermission"];
      if (typeof parsed["complete"] === "boolean") complete = parsed["complete"];
      if (Array.isArray(parsed["failures"])) {
        for (const f of parsed["failures"]) {
          if (isObject2(f) && typeof f["at"] === "string" && typeof f["error"] === "string") {
            failures.push({ at: f["at"], error: f["error"] });
          } else if (typeof f === "string") {
            failures.push({ at: "import", error: f });
          }
        }
      }
    } else if (isObject2(parsed) && Array.isArray(parsed["nodes"])) {
      rawItems = parsed["nodes"];
    } else if (isObject2(parsed) && Array.isArray(parsed["workItems"])) {
      rawItems = parsed["workItems"];
    } else if (isObject2(parsed)) {
      rawItems = [parsed];
    } else {
      throw new BadInput("pasted export must be a JSON array, JSON object with issues, or JSONL");
    }
  } catch (e) {
    if (e instanceof BadInput) throw e;
    const lines = trimmedText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const items = [];
    for (const [i, line] of lines.entries()) {
      try {
        const parsedLine = JSON.parse(line);
        if (!isObject2(parsedLine)) throw new BadInput(`pasted export line ${i + 1}: expected a JSON object`);
        items.push(parsedLine);
      } catch (lineErr) {
        if (lineErr instanceof BadInput) throw lineErr;
        throw new BadInput(`pasted export: invalid JSON at line ${i + 1}: ${firstLine(lineErr)}`);
      }
    }
    rawItems = items;
  }
  const issues = [];
  for (const [i, item] of rawItems.entries()) {
    if (!isObject2(item)) throw new BadInput(`pasted export item ${i + 1}: expected an object`);
    const normalized = normalizeIssue(item);
    if (state === "open" && normalized.state !== "OPEN") continue;
    if (state === "closed" && normalized.state !== "CLOSED") continue;
    issues.push(normalized);
  }
  return {
    repo: cleanRepo,
    tracker: "pasted",
    state,
    fetchedAt: now().toISOString(),
    viewerPermission,
    complete,
    issues,
    failures
  };
}
function fetchGitHub(repo, state, run, now) {
  const [owner = "", name = ""] = repo.split("/");
  const states = state === "all" ? ["OPEN", "CLOSED"] : [state.toUpperCase()];
  const issues = [];
  const failures = [];
  let viewerPermission = null;
  let complete = false;
  let graphqlError = false;
  let after = null;
  for (let page = 1; ; page++) {
    const at = `page ${page}`;
    const args = [
      "api",
      "graphql",
      "-f",
      `query=${INVENTORY_QUERY}`,
      "-f",
      `owner=${owner}`,
      "-f",
      `name=${name}`,
      "-F",
      `first=${INVENTORY_PAGE}`,
      ...states.flatMap((s) => ["-f", `states[]=${s}`]),
      ...after !== null ? ["-f", `after=${after}`] : []
    ];
    let out;
    try {
      out = callTool(run, "gh", args);
    } catch (e) {
      failures.push({ at, error: firstLine(e) });
      break;
    }
    let doc;
    try {
      doc = JSON.parse(out);
    } catch (e) {
      failures.push({ at, error: `invalid JSON: ${firstLine(e)}` });
      break;
    }
    if (!isObject2(doc)) {
      failures.push({ at, error: "response is not a JSON object" });
      break;
    }
    if (Array.isArray(doc["errors"]) && doc["errors"].length > 0) {
      graphqlError = true;
      for (const err of doc["errors"]) {
        failures.push({ at, error: isObject2(err) && typeof err["message"] === "string" ? err["message"] : String(err) });
      }
    }
    const repository = isObject2(doc["data"]) && isObject2(doc["data"]["repository"]) ? doc["data"]["repository"] : null;
    if (typeof repository?.["viewerPermission"] === "string") viewerPermission = repository["viewerPermission"];
    const data = repository ? repository["issues"] : null;
    if (!isObject2(data) || !Array.isArray(data["nodes"]) || !isObject2(data["pageInfo"])) {
      failures.push({ at, error: "no issues in the response" });
      break;
    }
    for (const node of data["nodes"]) {
      if (!isObject2(node)) continue;
      issues.push(normalizeIssue(node));
      const comments = node["comments"];
      if (isObject2(comments) && Array.isArray(comments["nodes"]) && Number(comments["totalCount"]) > comments["nodes"].length) {
        failures.push({ at: `issue ${String(node["number"])}`, error: `${comments["nodes"].length} of ${String(comments["totalCount"])} comments fetched` });
      }
    }
    const info = data["pageInfo"];
    if (info["hasNextPage"] !== true) {
      complete = !graphqlError;
      break;
    }
    if (typeof info["endCursor"] !== "string" || info["endCursor"] === after) {
      failures.push({ at, error: "a next page without a new cursor" });
      break;
    }
    after = info["endCursor"];
  }
  return { repo, tracker: "gh", state, fetchedAt: now().toISOString(), viewerPermission, complete, issues, failures };
}
function fetchGitLab(repo, state, run, now) {
  const glState = state === "open" ? "opened" : state;
  const encoded = encodeURIComponent(repo);
  const issues = [];
  const failures = [];
  let complete = false;
  for (let page = 1; ; page++) {
    const at = `page ${page}`;
    let out;
    try {
      out = callTool(run, "glab", ["api", `projects/${encoded}/issues?state=${glState}&per_page=100&page=${page}`]);
    } catch (e) {
      failures.push({ at, error: firstLine(e) });
      break;
    }
    let parsed;
    try {
      parsed = JSON.parse(out);
    } catch (e) {
      failures.push({ at, error: `invalid JSON: ${firstLine(e)}` });
      break;
    }
    if (!Array.isArray(parsed)) {
      failures.push({ at, error: "expected a JSON array of issues" });
      break;
    }
    for (const item of parsed) {
      if (isObject2(item)) issues.push(normalizeIssue(item));
    }
    if (parsed.length < 100) {
      complete = true;
      break;
    }
  }
  return { repo, tracker: "glab", state, fetchedAt: now().toISOString(), viewerPermission: null, complete, issues, failures };
}
function fetchGitea(repo, state, run, now) {
  const issues = [];
  const failures = [];
  let complete = false;
  for (let page = 1; ; page++) {
    const at = `page ${page}`;
    let out;
    try {
      out = callTool(run, "tea", ["issues", "list", "--repo", repo, "--state", state, "--limit", "100", "--page", String(page), "--output", "json"]);
    } catch (e) {
      failures.push({ at, error: firstLine(e) });
      break;
    }
    let parsed;
    try {
      parsed = JSON.parse(out);
    } catch (e) {
      failures.push({ at, error: `invalid JSON: ${firstLine(e)}` });
      break;
    }
    if (!Array.isArray(parsed)) {
      failures.push({ at, error: "expected a JSON array of issues" });
      break;
    }
    for (const item of parsed) {
      if (isObject2(item)) issues.push(normalizeIssue(item));
    }
    if (parsed.length < 100) {
      complete = true;
      break;
    }
  }
  return { repo, tracker: "tea", state, fetchedAt: now().toISOString(), viewerPermission: null, complete, issues, failures };
}
function fetchForgejo(repo, state, run, now) {
  const issues = [];
  const failures = [];
  let complete = false;
  let out;
  try {
    out = callTool(run, "fj", ["issue", "list", "--repo", repo, "--state", state, "--json"]);
  } catch (e) {
    failures.push({ at: "page 1", error: firstLine(e) });
    return { repo, tracker: "fj", state, fetchedAt: now().toISOString(), viewerPermission: null, complete, issues, failures };
  }
  try {
    const parsed = JSON.parse(out);
    const list = Array.isArray(parsed) ? parsed : isObject2(parsed) && Array.isArray(parsed["issues"]) ? parsed["issues"] : null;
    if (!list) {
      failures.push({ at: "page 1", error: "expected a JSON array of issues" });
    } else {
      for (const item of list) {
        if (isObject2(item)) issues.push(normalizeIssue(item));
      }
      complete = true;
    }
  } catch (e) {
    failures.push({ at: "page 1", error: `invalid JSON: ${firstLine(e)}` });
  }
  return { repo, tracker: "fj", state, fetchedAt: now().toISOString(), viewerPermission: null, complete, issues, failures };
}
function fetchAzure(repo, state, run, now) {
  const [org = "", project = ""] = repo.split("/");
  const orgUrl = `https://dev.azure.com/${org}`;
  const stateClause = state === "open" ? "AND [System.State] NOT IN ('Closed', 'Done', 'Removed')" : state === "closed" ? "AND [System.State] IN ('Closed', 'Done')" : "";
  const wiql = `SELECT [System.Id], [System.Title], [System.State], [System.ChangedDate], [System.Tags], [System.IterationPath], [System.Description] FROM WorkItems WHERE [System.TeamProject] = '${project.replaceAll("'", "''")}' ${stateClause} ORDER BY [System.Id] ASC`.trim();
  const issues = [];
  const failures = [];
  let complete = false;
  let out;
  try {
    out = callTool(run, "az", ["boards", "query", "--wiql", wiql, "--org", orgUrl, "--project", project, "--output", "json"]);
  } catch (e) {
    failures.push({ at: "query", error: firstLine(e) });
    return { repo, tracker: "az", state, fetchedAt: now().toISOString(), viewerPermission: null, complete, issues, failures };
  }
  try {
    const parsed = JSON.parse(out);
    if (!Array.isArray(parsed)) {
      failures.push({ at: "query", error: "expected a JSON array of work items" });
    } else {
      for (const item of parsed) {
        if (isObject2(item)) issues.push(normalizeIssue(item));
      }
      complete = true;
    }
  } catch (e) {
    failures.push({ at: "query", error: `invalid JSON: ${firstLine(e)}` });
  }
  return { repo, tracker: "az", state, fetchedAt: now().toISOString(), viewerPermission: null, complete, issues, failures };
}
function fetchJira(project, state, run, now) {
  const statusClause = state === "open" ? " AND statusCategory != Done" : state === "closed" ? " AND statusCategory = Done" : "";
  const jql = `project = "${project}"${statusClause} ORDER BY key ASC`;
  const issues = [];
  const failures = [];
  let complete = false;
  let out;
  try {
    out = callTool(run, "acli", ["jira", "workitem", "search", "--jql", jql, "--json"]);
  } catch (e) {
    failures.push({ at: "search", error: firstLine(e) });
    return { repo: project, tracker: "acli", state, fetchedAt: now().toISOString(), viewerPermission: null, complete, issues, failures };
  }
  try {
    const parsed = JSON.parse(out);
    const list = Array.isArray(parsed) ? parsed : isObject2(parsed) && Array.isArray(parsed["issues"]) ? parsed["issues"] : null;
    if (!list) {
      failures.push({ at: "search", error: "expected a JSON array of Jira issues" });
    } else {
      for (const item of list) {
        if (isObject2(item)) issues.push(normalizeIssue(item));
      }
      complete = true;
    }
  } catch (e) {
    failures.push({ at: "search", error: `invalid JSON: ${firstLine(e)}` });
  }
  return { repo: project, tracker: "acli", state, fetchedAt: now().toISOString(), viewerPermission: null, complete, issues, failures };
}
function fetchIssues(repo, state, run, now = () => /* @__PURE__ */ new Date(), options = {}) {
  const tracker = inferTracker(repo, options.tracker);
  const target = validateTarget(repo, tracker);
  switch (tracker) {
    case "gh":
      return fetchGitHub(target, state, run, now);
    case "glab":
      return fetchGitLab(target, state, run, now);
    case "tea":
      return fetchGitea(target, state, run, now);
    case "fj":
      return fetchForgejo(target, state, run, now);
    case "az":
      return fetchAzure(target, state, run, now);
    case "acli":
      return fetchJira(target, state, run, now);
    case "pasted":
      throw new BadInput("pasted tracker requires --from <file> (or - for stdin)");
  }
}
function trustedOnly(issues, writes) {
  const trusted = (node) => {
    const login = isObject2(node) && isObject2(node["author"]) ? node["author"]["login"] : null;
    return typeof login === "string" && writes(login);
  };
  return issues.map((issue) => {
    const comments = isObject2(issue["comments"]) && Array.isArray(issue["comments"]["nodes"]) ? issue["comments"] : { nodes: [] };
    const nodes = trusted(issue) ? comments["nodes"].map((c) => trusted(c) ? c : { ...isObject2(c) ? c : {}, body: null }) : [];
    return {
      ...issue,
      ...trusted(issue) ? {} : { title: null, body: null },
      comments: { ...comments, nodes }
    };
  });
}
function blockerOf(repo, blocker, tracker) {
  if (typeof blocker === "number" && Number.isSafeInteger(blocker)) {
    return blocker >= 1 ? { repo, number: blocker, ...tracker === "acli" ? { key: `${repo}-${blocker}` } : {} } : null;
  }
  if (typeof blocker !== "string") return null;
  if (tracker === "acli") {
    const jm = JIRA_KEY.exec(blocker);
    if (jm?.[1] && jm[2]) return { repo: jm[1], number: Number(jm[2]), key: `${jm[1]}-${jm[2]}` };
  }
  const m = REF2.exec(blocker);
  return m?.[1] && m[2] && Number.isSafeInteger(Number(m[2])) ? { repo: m[1], number: Number(m[2]) } : null;
}
function refOf(plan, a, tracker) {
  const b = blockerOf(plan.repo, a.blocker, tracker);
  if (!b) throw new BadInput(`action ${a.id}: no blocker`);
  return b.key ?? `${b.repo}#${b.number}`;
}
function parsePlan(value, trackerOverride, prefix) {
  if (!isObject2(value) || typeof value["id"] !== "string" || !ID.test(value["id"])) {
    throw new BadInput("the plan needs an id of letters, digits, dot, dash or underscore");
  }
  if (typeof value["repo"] !== "string") throw new BadInput("the plan needs repo");
  const rawTracker = value["tracker"];
  if (rawTracker !== void 0 && (typeof rawTracker !== "string" || !TRACKERS.includes(rawTracker))) {
    throw new BadInput(`the plan tracker must be one of ${TRACKERS.join(", ")}`);
  }
  const tracker = inferTracker(value["repo"], trackerOverride ?? rawTracker);
  const repo = validateTarget(value["repo"], tracker);
  if (!Array.isArray(value["actions"])) throw new BadInput("the plan needs an actions list");
  const ids = /* @__PURE__ */ new Set();
  const actions = value["actions"].map((a) => {
    const where = isObject2(a) && typeof a["id"] === "string" ? `action ${a["id"]}` : "an action";
    const bad = (why) => new BadInput(`${where}: ${why}`);
    if (!isObject2(a) || typeof a["id"] !== "string" || !ID.test(a["id"])) throw bad("needs an id of letters, digits, dot, dash or underscore");
    if (ids.has(a["id"])) throw bad("the id is used twice");
    ids.add(a["id"]);
    const issue = a["issue"];
    if (typeof issue !== "number" || !Number.isSafeInteger(issue) || issue < 1) throw bad("needs the issue number");
    if (typeof a["kind"] !== "string" || !KINDS.includes(a["kind"])) throw bad(`kind must be one of ${KINDS.join(", ")}`);
    if (typeof a["updatedAt"] !== "string" || Number.isNaN(Date.parse(a["updatedAt"]))) throw bad("needs the updatedAt the issue had when planned");
    if (a["approved"] !== void 0 && typeof a["approved"] !== "boolean") throw bad("approved must be true or false");
    const text = (key) => a[key] === void 0 || typeof a[key] === "string" && a[key] !== "";
    const names2 = (key) => a[key] === void 0 || Array.isArray(a[key]) && a[key].every((n) => typeof n === "string" && n !== "" && !n.includes(","));
    if (!["body", "title", "note"].every(text) || !["add", "remove"].every(names2)) {
      throw bad("body, title and note must be text, add and remove lists of label names without commas");
    }
    if (a["label"] !== void 0 && (typeof a["label"] !== "string" || a["label"] === "" || a["label"].includes(","))) {
      throw bad("label must be a non-empty label name without commas");
    }
    const kind = a["kind"];
    const labels = [a["add"], a["remove"], a["label"]].flat().filter((name) => typeof name === "string");
    if (labels.some((name) => namesRiskLabel(name, prefix))) throw bad("a plan carries no risk label: run the commands risk-label prints");
    if (a["label"] !== void 0 && kind !== "defer") throw bad("only defer carries label");
    if (a["note"] !== void 0 && kind !== "close" && kind !== "reopen") throw bad("only a close or reopen carries a note");
    if (kind === "reopen" && a["note"] === void 0) throw bad("a reopen needs note, its justification");
    if (kind === "comment" && a["body"] === void 0) throw bad("a comment needs body");
    if (kind === "edit" && a["body"] === void 0 && a["title"] === void 0) throw bad("an edit needs title or body");
    if (kind === "labels" && !(a["add"]?.length || a["remove"]?.length)) throw bad("labels needs add or remove");
    if (kind === "milestone" && !(a["milestone"] === null || typeof a["milestone"] === "string" && a["milestone"] !== "")) throw bad("milestone needs a title or null");
    if (kind === "close" && (typeof a["reason"] !== "string" || !REASONS.includes(a["reason"]))) {
      throw bad(`a close needs reason ${REASONS.join(", ")}`);
    }
    if (kind === "close" && a["reason"] === "duplicate" && (typeof a["duplicateOf"] !== "number" || !Number.isSafeInteger(a["duplicateOf"]) || a["duplicateOf"] === issue || a["duplicateOf"] < 1)) {
      throw bad("a duplicate close needs duplicateOf, another issue number");
    }
    const blocker = kind === "blocked-by" ? blockerOf(repo, a["blocker"], tracker) : null;
    if (kind === "blocked-by" && (!blocker || same2(blocker.repo, repo) && blocker.number === issue)) {
      throw bad("blocked-by needs blocker, another issue number or owner/repo#n");
    }
    if (a["unblock"] !== void 0 && (kind !== "blocked-by" || typeof a["unblock"] !== "boolean")) {
      throw bad("only a blocked-by carries unblock, true or false");
    }
    return a;
  });
  return {
    id: value["id"],
    repo,
    ...rawTracker !== void 0 ? { tracker: rawTracker } : {},
    actions
  };
}
function checkLog(plan, log) {
  for (const e of log.filter((x) => x.plan === plan.id)) {
    const a = plan.actions.find((x) => x.id === e.action);
    if (e.repo !== plan.repo || a && (a.issue !== e.issue || a.kind !== e.kind)) {
      throw new BadInput(`the log holds action ${e.action} of plan ${plan.id} for ${e.repo} #${e.issue} (${e.kind}); give a changed action a new id, or the plan a new id`);
    }
  }
}
var markerOf = (plan, a) => `<!-- backlog:${plan.id}/${a.id} -->`;
var marked = (view, plan, a, me) => me === "" ? void 0 : view.comments.find((c) => c.author === me && c.body.includes(markerOf(plan, a)));
var posted = (view, plan, a, me) => marked(view, plan, a, me) !== void 0;
var markerCount = (view, plan, a) => view.comments.filter((c) => c.body.includes(markerOf(plan, a))).length;
var markedText = (plan, a, text) => `${text}

${markerOf(plan, a)}`;
var runOrder = (actions) => [...actions.filter((a) => a.kind !== "close"), ...actions.filter((a) => a.kind === "close")];
function buildCommentCall(plan, a, text, tracker) {
  const n = String(a.issue);
  const body = markedText(plan, a, text);
  switch (tracker) {
    case "gh":
      return { program: "gh", args: ["issue", "comment", n, "-R", plan.repo, "--body-file", "-"], stdin: body };
    case "glab":
      return { program: "glab", args: ["issue", "note", n, "--repo", plan.repo, "--message", body] };
    case "tea":
      return { program: "tea", args: ["comment", n, "--repo", plan.repo, "--", body] };
    case "fj":
      return { program: "fj", args: ["issue", "comment", n, "--repo", plan.repo, "--body", body] };
    case "az": {
      const [org = ""] = plan.repo.split("/");
      return { program: "az", args: ["boards", "work-item", "update", "--id", n, "--org", `https://dev.azure.com/${org}`, "--discussion", body, "--output", "json"] };
    }
    case "acli":
      return { program: "acli", args: ["jira", "workitem", "comment", "create", "--key", `${plan.repo}-${n}`, "--body", body] };
    case "pasted":
      return { program: "pasted", args: [], unsupported: "pasted mode has no tracker CLI" };
  }
}
function buildActionCall(plan, a, tracker, blockerIdValue, currentLabels, rev) {
  const n = String(a.issue);
  if (tracker === "pasted") return { program: "pasted", args: [], unsupported: "pasted mode has no tracker CLI; apply approved actions manually" };
  if (a.kind === "defer") return labelCall(tracker, plan.repo, n, [deferLabelOf(a)], [], currentLabels, rev);
  if (a.kind === "labels") return labelCall(tracker, plan.repo, n, a.add ?? [], a.remove ?? [], currentLabels, rev);
  switch (tracker) {
    case "gh": {
      switch (a.kind) {
        case "comment":
          return buildCommentCall(plan, a, a.body ?? "", "gh");
        case "edit":
          return {
            program: "gh",
            args: [
              "issue",
              "edit",
              n,
              "-R",
              plan.repo,
              ...a.title !== void 0 ? ["--title", a.title] : [],
              ...a.body !== void 0 ? ["--body-file", "-"] : []
            ],
            ...a.body !== void 0 ? { stdin: a.body } : {}
          };
        case "milestone":
          return {
            program: "gh",
            args: a.milestone === null || a.milestone === void 0 ? ["issue", "edit", n, "-R", plan.repo, "--remove-milestone"] : ["issue", "edit", n, "-R", plan.repo, "--milestone", a.milestone]
          };
        case "close":
          return {
            program: "gh",
            args: a.reason === "duplicate" ? ["issue", "close", n, "-R", plan.repo, "--reason", "duplicate", "--duplicate-of", String(a.duplicateOf)] : ["issue", "close", n, "-R", plan.repo, "--reason", a.reason ?? "completed"]
          };
        case "reopen":
          return { program: "gh", args: ["issue", "reopen", n, "-R", plan.repo] };
        case "blocked-by": {
          const b = blockerOf(plan.repo, a.blocker, "gh");
          const lookup = { program: "gh", args: ["api", `repos/${b.repo}/issues/${b.number}`, "--jq", ".id"] };
          return a.unblock === true ? { program: "gh", args: ["api", "-X", "DELETE", `repos/${plan.repo}/issues/${n}/dependencies/blocked_by/${blockerIdValue}`], lookup } : { program: "gh", args: ["api", "-X", "POST", `repos/${plan.repo}/issues/${n}/dependencies/blocked_by`, "-F", `issue_id=${blockerIdValue}`], lookup };
        }
      }
    }
    case "glab": {
      switch (a.kind) {
        case "comment":
          return buildCommentCall(plan, a, a.body ?? "", "glab");
        case "edit":
          return {
            program: "glab",
            args: [
              "issue",
              "update",
              n,
              "--repo",
              plan.repo,
              ...a.title !== void 0 ? ["--title", a.title] : [],
              ...a.body !== void 0 ? ["--description", a.body] : []
            ]
          };
        case "milestone":
          return {
            program: "glab",
            args: a.milestone === null || a.milestone === void 0 ? ["issue", "update", n, "--repo", plan.repo, "--unassign-milestone"] : ["issue", "update", n, "--repo", plan.repo, "--milestone", a.milestone]
          };
        case "close":
          if (a.reason === "duplicate") {
            return { program: "glab", args: ["issue", "close", n, "--repo", plan.repo], unsupported: "glab CLI has no native duplicate-close flag; link the canonical issue via /duplicate quick action or GitLab API" };
          }
          return { program: "glab", args: ["issue", "close", n, "--repo", plan.repo] };
        case "reopen":
          return { program: "glab", args: ["issue", "reopen", n, "--repo", plan.repo] };
        case "blocked-by": {
          const b = blockerOf(plan.repo, a.blocker, "glab");
          const encoded = encodeURIComponent(plan.repo);
          if (a.unblock === true) {
            return {
              program: "glab",
              args: ["api", "-X", "DELETE", `projects/${encoded}/issues/${n}/links/${blockerIdValue}`],
              unsupported: "glab unblock requires resolving the link id through the GitLab links API"
            };
          }
          return {
            program: "glab",
            args: [
              "api",
              "-X",
              "POST",
              `projects/${encoded}/issues/${n}/links`,
              "-f",
              `target_project_id=${b.repo}`,
              "-f",
              `target_issue_iid=${b.number}`,
              "-f",
              "link_type=is_blocked_by"
            ]
          };
        }
      }
    }
    case "tea": {
      switch (a.kind) {
        case "comment":
          return buildCommentCall(plan, a, a.body ?? "", "tea");
        case "edit":
          return {
            program: "tea",
            args: [
              "issues",
              "edit",
              n,
              "--repo",
              plan.repo,
              ...a.title !== void 0 ? ["--title", a.title] : [],
              ...a.body !== void 0 ? ["--description", a.body] : []
            ]
          };
        case "milestone":
          if (a.milestone === null || a.milestone === void 0) {
            return { program: "tea", args: ["issues", "edit", n, "--repo", plan.repo], unsupported: "tea CLI has no native flag to clear a milestone; clear it via Gitea REST API or the web UI" };
          }
          return { program: "tea", args: ["issues", "edit", n, "--repo", plan.repo, "--milestone", a.milestone] };
        case "close":
          if (a.reason === "duplicate") {
            return { program: "tea", args: ["issues", "close", n, "--repo", plan.repo], unsupported: "tea CLI has no native duplicate-close flag; link the canonical issue in a comment and close as not planned or via Gitea UI" };
          }
          return { program: "tea", args: ["issues", "close", n, "--repo", plan.repo] };
        case "reopen":
          return { program: "tea", args: ["issues", "reopen", n, "--repo", plan.repo] };
        case "blocked-by":
          return {
            program: "tea",
            args: ["issues", n, "--repo", plan.repo],
            unsupported: `tea CLI has no native dependency flag; update blocker ${refOf(plan, a, "tea")} via Gitea REST API or the web UI`
          };
      }
    }
    case "fj": {
      switch (a.kind) {
        case "comment":
          return buildCommentCall(plan, a, a.body ?? "", "fj");
        case "edit":
          return {
            program: "fj",
            args: [
              "issue",
              "edit",
              n,
              "--repo",
              plan.repo,
              ...a.title !== void 0 ? ["--title", a.title] : [],
              ...a.body !== void 0 ? ["--body", a.body] : []
            ]
          };
        case "milestone":
          if (a.milestone === null || a.milestone === void 0) {
            return { program: "fj", args: ["issue", "edit", n, "--repo", plan.repo], unsupported: "fj CLI has no native flag to clear a milestone; clear it via Forgejo REST API or the web UI" };
          }
          return { program: "fj", args: ["issue", "edit", n, "--repo", plan.repo, "--milestone", a.milestone] };
        case "close":
          if (a.reason === "duplicate") {
            return { program: "fj", args: ["issue", "close", n, "--repo", plan.repo], unsupported: "fj CLI has no native duplicate-close flag; link the canonical issue in a comment and close as not planned or via Forgejo UI" };
          }
          return { program: "fj", args: ["issue", "close", n, "--repo", plan.repo] };
        case "reopen":
          return { program: "fj", args: ["issue", "reopen", n, "--repo", plan.repo] };
        case "blocked-by":
          return {
            program: "fj",
            args: ["issue", "view", n, "--repo", plan.repo],
            unsupported: `fj CLI has no native dependency flag; update blocker ${refOf(plan, a, "fj")} via Forgejo REST API or the web UI`
          };
      }
    }
    case "az": {
      const [org = ""] = plan.repo.split("/");
      const orgUrl = `https://dev.azure.com/${org}`;
      switch (a.kind) {
        case "comment":
          return buildCommentCall(plan, a, a.body ?? "", "az");
        case "edit":
          return {
            program: "az",
            args: [
              "boards",
              "work-item",
              "update",
              "--id",
              n,
              "--org",
              orgUrl,
              ...a.title !== void 0 ? ["--title", a.title] : [],
              ...a.body !== void 0 ? ["--description", a.body] : [],
              "--output",
              "json"
            ]
          };
        case "milestone":
          if (a.milestone === null || a.milestone === void 0) {
            return { program: "az", args: ["boards", "work-item", "update", "--id", n, "--org", orgUrl, "--output", "json"], unsupported: "Azure Boards work items require an iteration path; assign a root iteration instead of null" };
          }
          return {
            program: "az",
            args: ["boards", "work-item", "update", "--id", n, "--org", orgUrl, "--iteration", a.milestone, "--output", "json"]
          };
        case "close":
          if (a.reason === "duplicate") {
            return { program: "az", args: ["boards", "work-item", "update", "--id", n, "--org", orgUrl, "--state", "Closed", "--output", "json"], unsupported: "Azure Boards duplicate close requires adding a Duplicate relation to the canonical work item; update manually or configure CedarLoom" };
          }
          return { program: "az", args: ["boards", "work-item", "update", "--id", n, "--org", orgUrl, "--state", "Closed", "--output", "json"] };
        case "reopen":
          return { program: "az", args: ["boards", "work-item", "update", "--id", n, "--org", orgUrl, "--state", "Active", "--output", "json"] };
        case "blocked-by": {
          const b = blockerOf(plan.repo, a.blocker, "az");
          return {
            program: "az",
            args: [
              "boards",
              "work-item",
              "relation",
              a.unblock === true ? "remove" : "add",
              "--id",
              n,
              "--relation-type",
              "Predecessor",
              "--target-id",
              String(b.number),
              "--org",
              orgUrl,
              "--output",
              "json"
            ]
          };
        }
      }
    }
    case "acli": {
      const key = `${plan.repo}-${n}`;
      switch (a.kind) {
        case "comment":
          return buildCommentCall(plan, a, a.body ?? "", "acli");
        case "edit":
          return {
            program: "acli",
            args: [
              "jira",
              "workitem",
              "edit",
              "--key",
              key,
              ...a.title !== void 0 ? ["--summary", a.title] : [],
              ...a.body !== void 0 ? ["--description", a.body] : []
            ]
          };
        case "milestone":
          return {
            program: "acli",
            args: ["jira", "workitem", "edit", "--key", key],
            unsupported: "acli milestone/fixVersion changes vary by Jira project schema; update manually or configure CedarLoom"
          };
        case "close":
          if (a.reason === "duplicate") {
            return { program: "acli", args: ["jira", "workitem", "transition", "--key", key, "--status", "Done"], unsupported: "acli duplicate close requires creating a Duplicate link and resolution; update manually or configure CedarLoom" };
          }
          return { program: "acli", args: ["jira", "workitem", "transition", "--key", key, "--status", "Done"] };
        case "reopen":
          return { program: "acli", args: ["jira", "workitem", "transition", "--key", key, "--status", "To Do"] };
        case "blocked-by": {
          const b = blockerOf(plan.repo, a.blocker, "acli");
          const blockerKey = b.key ?? `${b.repo}-${b.number}`;
          if (a.unblock === true) {
            return {
              program: "acli",
              args: ["jira", "workitem", "link", "delete", "--out", blockerKey, "--in", key, "--type", "Blocks"]
            };
          }
          return {
            program: "acli",
            args: ["jira", "workitem", "link", "create", "--out", blockerKey, "--in", key, "--type", "Blocks"]
          };
        }
      }
    }
  }
}
function preview(plan, log, trackerOverride) {
  checkLog(plan, log);
  const tracker = inferTracker(plan.repo, trackerOverride ?? plan.tracker);
  return runOrder(plan.actions).map((a) => {
    const status = a.approved !== true ? "not approved" : log.some((e) => e.plan === plan.id && e.action === a.id && e.result === "done") ? "done before" : "would run";
    if (tracker === "pasted") {
      return {
        id: a.id,
        issue: a.issue,
        status,
        tracker,
        manual: true,
        unsupported: "pasted mode has no tracker CLI; apply approved actions manually"
      };
    }
    const placeholder = a.kind === "blocked-by" ? `<id of ${refOf(plan, a, tracker)}>` : "";
    const built = buildActionCall(plan, a, tracker, placeholder);
    const noteCall = a.note !== void 0 ? buildCommentCall(plan, a, a.note, tracker) : void 0;
    return {
      id: a.id,
      issue: a.issue,
      status,
      tracker,
      ...noteCall ? { note: { command: formatCommand(noteCall.program, noteCall.args), ...noteCall.stdin !== void 0 ? { stdin: noteCall.stdin } : {} } } : {},
      ...built.lookup ? { lookup: formatCommand(built.lookup.program, built.lookup.args) } : {},
      command: formatCommand(built.program, built.args),
      ...built.stdin !== void 0 ? { stdin: built.stdin } : {},
      ...built.unsupported !== void 0 ? { unsupported: built.unsupported } : {}
    };
  });
}
function shows(view, plan, a, me, tracker, beforeMarkerCount) {
  const labels = view.labels.map((l) => l.name);
  switch (a.kind) {
    case "comment":
      if (me !== "") return posted(view, plan, a, me);
      return beforeMarkerCount !== void 0 && markerCount(view, plan, a) > beforeMarkerCount;
    case "edit":
      return (a.title === void 0 || view.title === a.title) && (a.body === void 0 || trimmed(view.body) === trimmed(a.body));
    case "labels":
      return (a.add ?? []).every((l) => labels.some((n) => same2(n, l))) && !(a.remove ?? []).some((l) => labels.some((n) => same2(n, l)));
    case "defer":
      return labels.some((n) => same2(n, deferLabelOf(a)));
    case "milestone":
      return a.milestone === null || a.milestone === void 0 ? view.milestone === null : view.milestone === a.milestone;
    case "close":
      if (tracker === "gh") return view.state === "CLOSED" && view.stateReason === STATE_REASON[a.reason ?? "completed"];
      return view.state === "CLOSED";
    case "reopen":
      return view.state === "OPEN";
    case "blocked-by":
      return (view.blockedBy ?? []).some((r) => same2(r, refOf(plan, a, tracker))) !== (a.unblock === true);
  }
}
function viewIssue(plan, a, tracker, run) {
  const n = String(a.issue);
  if (tracker === "gh") {
    const raw = JSON.parse(callTool(run, "gh", ["issue", "view", n, "-R", plan.repo, "--json", "state,stateReason,title,body,labels,milestone,updatedAt"]));
    const rawComments = callTool(run, "gh", ["api", "--paginate", `repos/${plan.repo}/issues/${n}/comments`, "--jq", '.[] | {author: .user.login, body: (.body // ""), at: .created_at}']).trim();
    const comments2 = rawComments ? rawComments.split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
    let blockedBy2;
    if (a.kind === "blocked-by") {
      const rawBlockers = callTool(run, "gh", ["api", "--paginate", `repos/${plan.repo}/issues/${n}/dependencies/blocked_by`, "--jq", '.[] | {repo: (.repository_url | sub("^.*/repos/"; "")), number}']).trim();
      blockedBy2 = rawBlockers ? rawBlockers.split("\n").filter(Boolean).map((line) => {
        const b = JSON.parse(line);
        return `${b.repo}#${b.number}`;
      }) : [];
    }
    const milestone = isObject2(raw["milestone"]) && typeof raw["milestone"]["title"] === "string" ? raw["milestone"]["title"] : null;
    return {
      state: normalizeState(raw["state"]),
      stateReason: typeof raw["stateReason"] === "string" && raw["stateReason"] !== "" ? raw["stateReason"] : null,
      title: typeof raw["title"] === "string" ? raw["title"] : "",
      body: typeof raw["body"] === "string" ? raw["body"] : "",
      updatedAt: typeof raw["updatedAt"] === "string" ? raw["updatedAt"] : "",
      labels: normalizeLabels(raw["labels"]).nodes,
      milestone,
      comments: comments2,
      ...blockedBy2 !== void 0 ? { blockedBy: blockedBy2 } : {}
    };
  }
  let rawOut;
  if (tracker === "glab") {
    rawOut = callTool(run, "glab", ["issue", "view", n, "--repo", plan.repo, "--comments", "--output", "json"]);
  } else if (tracker === "tea") {
    rawOut = callTool(run, "tea", ["issues", n, "--repo", plan.repo, "--comments", "--output", "json"]);
  } else if (tracker === "fj") {
    rawOut = callTool(run, "fj", ["issue", "view", n, "--repo", plan.repo, "--json"]);
  } else if (tracker === "az") {
    const [org = ""] = plan.repo.split("/");
    rawOut = callTool(run, "az", ["boards", "work-item", "show", "--id", n, "--org", `https://dev.azure.com/${org}`, "--expand", "relations", "--output", "json"]);
  } else if (tracker === "acli") {
    rawOut = callTool(run, "acli", ["jira", "workitem", "view", `${plan.repo}-${n}`, "--fields", "*all", "--json"]);
  } else {
    throw new Refused("pasted mode has no tracker CLI to read or apply");
  }
  const parsed = JSON.parse(rawOut);
  if (tracker === "acli" && (a.kind === "labels" || a.kind === "defer") && ticketLabels(parsed) === null) {
    throw new Error("acli printed the ticket without its labels, which the write needs to keep");
  }
  const norm = normalizeIssue(parsed, a.issue);
  let comments = norm.comments.nodes.map((c) => ({
    author: c.author?.login ?? null,
    body: c.body ?? "",
    at: c.createdAt ?? ""
  }));
  if (tracker === "az" && (a.kind === "comment" || a.note !== void 0) && parsed["comments"] === void 0) {
    const [org = "", project = ""] = plan.repo.split("/");
    const azCommentsRaw = callTool(run, "az", [
      "devops",
      "invoke",
      "--area",
      "wit",
      "--resource",
      "comments",
      "--route-parameters",
      `project=${project}`,
      `workItemId=${n}`,
      "--org",
      `https://dev.azure.com/${org}`,
      "--api-version",
      "7.1-preview.4",
      "--output",
      "json"
    ]);
    const azComments = normalizeComments(JSON.parse(azCommentsRaw));
    comments = azComments.nodes.map((c) => ({
      author: c.author?.login ?? null,
      body: c.body ?? "",
      at: c.createdAt ?? ""
    }));
  }
  let blockedBy = Array.isArray(parsed["blockedBy"]) ? parsed["blockedBy"].filter((x) => typeof x === "string") : void 0;
  if (a.kind === "blocked-by" && blockedBy === void 0) {
    if (tracker === "glab") {
      const encoded = encodeURIComponent(plan.repo);
      const linksRaw = callTool(run, "glab", ["api", `projects/${encoded}/issues/${n}/links`]);
      const links = JSON.parse(linksRaw);
      blockedBy = Array.isArray(links) ? links.filter((l) => isObject2(l) && l["link_type"] === "is_blocked_by").map((l) => {
        const targetRepo = typeof l["references"] === "object" && l["references"] !== null && typeof l["references"]["full"] === "string" ? String(l["references"]["full"]) : typeof l["iid"] === "number" ? `${plan.repo}#${l["iid"]}` : "";
        return targetRepo;
      }).filter(Boolean) : [];
    } else if (tracker === "az" && Array.isArray(parsed["relations"])) {
      blockedBy = parsed["relations"].filter((r) => isObject2(r) && r["rel"] === "System.LinkTypes.Dependency-Reverse" && typeof r["url"] === "string").map((r) => {
        const m = /\/workItems\/([1-9]\d*)$/i.exec(String(r["url"]));
        return m?.[1] ? `${plan.repo}#${m[1]}` : "";
      }).filter(Boolean);
    } else if (tracker === "acli" && isObject2(parsed["fields"]) && Array.isArray(parsed["fields"]["issuelinks"])) {
      blockedBy = parsed["fields"]["issuelinks"].filter((l) => {
        if (!isObject2(l) || !isObject2(l["inwardIssue"]) || typeof l["inwardIssue"]["key"] !== "string") return false;
        if (!isObject2(l["type"])) return false;
        const typeName = typeof l["type"]["name"] === "string" ? l["type"]["name"] : "";
        const inward = typeof l["type"]["inward"] === "string" ? l["type"]["inward"] : "";
        return same2(typeName, "Blocks") || same2(inward, "is blocked by");
      }).map((l) => String(l["inwardIssue"]["key"]));
    }
  }
  return {
    state: norm.state,
    stateReason: norm.stateReason ?? null,
    title: norm.title ?? "",
    body: norm.body ?? "",
    updatedAt: norm.updatedAt,
    labels: norm.labels.nodes,
    milestone: norm.milestone?.title ?? null,
    comments,
    ...blockedBy !== void 0 ? { blockedBy } : {},
    ...typeof parsed["rev"] === "number" ? { rev: parsed["rev"] } : {}
  };
}
function applyPlan(plan, log, {
  run,
  tracker: trackerOverride,
  now = () => /* @__PURE__ */ new Date(),
  record
}) {
  checkLog(plan, log);
  const tracker = inferTracker(plan.repo, trackerOverride ?? plan.tracker);
  if (tracker === "pasted") {
    throw new Refused("pasted mode has no tracker CLI; apply approved actions manually");
  }
  const entries = [...log];
  const doneIds = () => new Set(entries.filter((e) => e.plan === plan.id && e.result === "done").map((e) => e.action));
  const note = (a, result, extra = {}) => {
    const entry = { plan: plan.id, repo: plan.repo, action: a.id, kind: a.kind, issue: a.issue, result, ...extra, at: now().toISOString() };
    record(entry);
    entries.push(entry);
  };
  const notApproved = plan.actions.filter((a) => a.approved !== true).map((a) => a.id);
  const pending = runOrder(plan.actions).filter((a) => a.approved === true && !doneIds().has(a.id));
  let me = "";
  if (pending.length && tracker === "gh") {
    me = callTool(run, "gh", ["api", "user", "--jq", ".login"]).trim();
    const access = callTool(run, "gh", ["repo", "view", plan.repo, "--json", "viewerPermission", "--jq", ".viewerPermission"]).trim();
    if (!WRITERS.includes(access)) {
      throw new Error(`the gh user has ${access || "no"} access to ${plan.repo}; applying needs triage or higher`);
    }
    if (pending.some((a) => a.reason === "duplicate")) {
      const helpText = callTool(run, "gh", ["issue", "close", "--help"]);
      if (!helpText.includes("--duplicate-of")) {
        throw new Error("this gh cannot close as duplicate (no --duplicate-of); update gh and rerun");
      }
    }
  }
  let stopped = null;
  for (const a of pending) {
    if (stopped) break;
    try {
      if (a.kind === "close" && a.reason === "duplicate") {
        const open = plan.actions.filter((c) => c.issue === a.duplicateOf && !doneIds().has(c.id));
        if (open.length) {
          note(a, "skipped", { why: `actions on #${a.duplicateOf} not done: ${open.map((c) => c.id).join(", ")}` });
          continue;
        }
      }
      const probe = buildActionCall(plan, a, tracker, "0");
      if (probe.unsupported) {
        note(a, "skipped", { why: probe.unsupported });
        continue;
      }
      const before = viewIssue(plan, a, tracker, run);
      if (shows(before, plan, a, me, tracker)) {
        note(a, "done", { why: "found in place" });
        continue;
      }
      if (a.kind === "close" && before.state === "CLOSED") {
        note(a, "skipped", { why: `already closed as ${String(before.stateReason ?? "CLOSED")}` });
        continue;
      }
      const loggedUpdatedAt = entries.toReversed().find((e) => e.plan === plan.id && e.issue === a.issue && e.updatedAt)?.updatedAt;
      const plannedMs = Date.parse(a.updatedAt);
      const loggedMs = loggedUpdatedAt !== void 0 ? Date.parse(loggedUpdatedAt) : NaN;
      const expectedMs = Number.isNaN(loggedMs) ? plannedMs : Math.max(plannedMs, loggedMs);
      const own = a.note !== void 0 ? marked(before, plan, a, me)?.at : void 0;
      const ownMs = own ? Date.parse(own) : NaN;
      const limit = Number.isNaN(ownMs) ? expectedMs : Math.max(expectedMs, ownMs);
      if (!(Date.parse(before.updatedAt) <= limit)) {
        note(a, "skipped", { why: `changed since the plan (updatedAt ${before.updatedAt})` });
        continue;
      }
      if (a.note !== void 0 && !posted(before, plan, a, me)) {
        const commentCall = buildCommentCall(plan, a, a.note, tracker);
        callTool(run, commentCall.program, commentCall.args, commentCall.stdin);
      }
      let blockerIdValue = "";
      if (a.kind === "blocked-by" && probe.lookup) {
        blockerIdValue = callTool(run, probe.lookup.program, probe.lookup.args).trim();
        if (!blockerIdValue) throw new Error(`no issue id for ${refOf(plan, a, tracker)}`);
      }
      const beforeMarkers = a.kind === "comment" ? markerCount(before, plan, a) : void 0;
      const built = buildActionCall(plan, a, tracker, blockerIdValue, before.labels.map((l) => l.name), before.rev);
      callTool(run, built.program, built.args, built.stdin);
      const after = viewIssue(plan, a, tracker, run);
      if (shows(after, plan, a, me, tracker, beforeMarkers)) note(a, "done", { updatedAt: after.updatedAt });
      else note(a, "failed", { why: "a fresh read does not show the change" });
    } catch (e) {
      note(a, "failed", { why: firstLine(e) });
      if (e instanceof RateLimited) stopped = firstLine(e);
    }
  }
  const done = doneIds();
  const remaining = pending.filter((a) => !done.has(a.id)).map((a) => a.id);
  const ran = entries.slice(log.length);
  return {
    done: ran.filter((e) => e.result === "done").map((e) => e.action),
    skipped: ran.filter((e) => e.result === "skipped").map((e) => ({ id: e.action, ...e.why !== void 0 ? { why: e.why } : {} })),
    failed: ran.filter((e) => e.result === "failed").map((e) => ({ id: e.action, ...e.why !== void 0 ? { why: e.why } : {} })),
    notApproved,
    remaining,
    stopped
  };
}
function panel(files) {
  if (files.length < 2) throw new BadInput("a panel needs two verdict files or more");
  const votes = /* @__PURE__ */ new Map();
  const models = /* @__PURE__ */ new Set();
  for (const [i, file] of files.entries()) {
    if (!isObject2(file) || typeof file["model"] !== "string" || !ID.test(file["model"]) || !isObject2(file["verdicts"])) {
      throw new BadInput(`verdict file ${i + 1}: needs model, letters, digits, dot, dash or underscore, and verdicts per issue number`);
    }
    const model = file["model"];
    if (models.has(model)) throw new BadInput(`verdict file ${i + 1}: model ${model} is in another file too`);
    models.add(model);
    for (const [key, verdict] of Object.entries(file["verdicts"])) {
      const issue = Number(key);
      if (!/^[1-9]\d*$/.test(key) || !Number.isSafeInteger(issue) || !isObject2(verdict) || typeof verdict["status"] !== "string" || !STATUSES.includes(verdict["status"])) {
        throw new BadInput(`verdict file ${i + 1}: issue ${key} needs an issue number and a status of ${STATUSES.join(", ")}`);
      }
      votes.set(issue, { ...votes.get(issue), [model]: verdict["status"] });
    }
  }
  return [...votes.entries()].sort(([x], [y]) => x - y).map(([issue, byModel]) => {
    const counts = /* @__PURE__ */ new Map();
    for (const status of Object.values(byModel)) counts.set(status, (counts.get(status) ?? 0) + 1);
    const ranked = [...counts.entries()].sort(([, x], [, y]) => y - x);
    const [top] = ranked;
    return { issue, votes: byModel, majority: top && top[1] * 2 > files.length ? top[0] : null, agreement: top?.[1] ?? 0 };
  });
}
function specCheck(reply) {
  const scores = isObject2(reply) && isObject2(reply["scores"]) ? reply["scores"] : null;
  const confidence = isObject2(reply) ? reply["confidence"] : void 0;
  const validScore = (v) => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 5;
  if (!scores || !CRITERIA.every((c) => validScore(scores[c])) || typeof confidence !== "number" || !Number.isFinite(confidence) || confidence < 0 || confidence > 100) {
    throw new BadInput(`the reply needs scores of ${CRITERIA.join(", ")}, each 1 to 5, and confidence from 0 to 100`);
  }
  const low = CRITERIA.filter((c) => scores[c] < 4);
  return { rewrite: low.length > 0 || confidence < 70, low, confidence };
}
var git2 = (root, ...args) => execFileSync3(...gitArgs(root, args), { ...gitOptions(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
function readRegularNoFollow(path3) {
  let fd;
  try {
    fd = openNoFollow(path3, constants4.O_RDONLY);
  } catch (e) {
    const code = e.code;
    if (code === "ENOENT") return null;
    if (code === "ELOOP") throw new Refused(`${path3} is a link`);
    throw e;
  }
  try {
    if (!fstatSync3(fd).isFile()) throw new Refused(`${path3} is not a regular file`);
    return readFileSync4(fd, "utf8");
  } finally {
    closeSync4(fd);
  }
}
function ledgerDir(root) {
  const paths = [
    "inventory.json",
    "inventory.partial.json",
    "ledger.json",
    "plan.json",
    "applied.json",
    `inventory.json.${process.pid}.tmp`,
    `inventory.partial.json.${process.pid}.tmp`,
    `applied.json.${process.pid}.tmp`
  ].map((name) => `${BASE}/${name}`);
  return prepareLocalFolder(root, BASE, { paths }).dir;
}
function writeJson(dir, name, value) {
  const temp = join3(dir, `${name}.${process.pid}.tmp`);
  rmSync(temp, { force: true });
  try {
    writeFileSync2(temp, `${JSON.stringify(value, null, 2)}
`, { mode: 384, flag: "wx" });
    renameSync(temp, join3(dir, name));
  } catch (e) {
    rmSync(temp, { force: true });
    throw e;
  }
}
function readLog(dir) {
  const text = readRegularNoFollow(join3(dir, "applied.json"));
  if (text === null) return [];
  const doc = JSON.parse(text);
  if (!isObject2(doc) || !Array.isArray(doc["entries"])) throw new BadInput(`${BASE}/applied.json has no entries list`);
  return doc["entries"];
}
function checkExecution(dir) {
  let execution;
  try {
    const text = readRegularNoFollow(join3(dir, "ledger.json"));
    execution = text === null ? void 0 : JSON.parse(text).settings?.execution;
  } catch (e) {
    if (e instanceof Refused) throw e;
    execution = void 0;
  }
  if (execution !== APPLIES) {
    throw new Refused(`the ledger's settings.execution is ${typeof execution === "string" ? execution : "not set"}: only ${APPLIES} applies a plan (apply.md)`);
  }
}
function ghWriters(repo, run) {
  const known = /* @__PURE__ */ new Map();
  return (login) => {
    if (!known.has(login)) {
      let write = false;
      if (LOGIN.test(login)) {
        try {
          const perm = callTool(run, "gh", ["api", `repos/${repo}/collaborators/${login}/permission`, "--jq", ".permission"]).trim();
          write = perm === "admin" || perm === "write";
        } catch (e) {
          if (e instanceof RateLimited) throw e;
        }
      }
      known.set(login, write);
    }
    return known.get(login) === true;
  };
}
function runCli(argv, cwd, print) {
  const usage = `usage: node backlog.mjs fetch <repo-or-target> [--tracker gh|glab|tea|fj|az|acli|pasted] [--state open|closed|all] [--from <file>] [--trusted-only] | apply --plan <file> [--tracker <name>] [--apply] | panel <verdict file> <verdict file>... | spec <reply file> | ready-check <body file> [--json] | ${RISK_LABEL_USAGE} | mode [--json]`;
  if (argv[0] === "risk-label") return riskLabelCommand(argv.slice(1), print);
  let parsed;
  try {
    parsed = parseArgs2({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        state: { type: "string" },
        tracker: { type: "string" },
        from: { type: "string" },
        plan: { type: "string" },
        apply: { type: "boolean" },
        "trusted-only": { type: "boolean" },
        json: { type: "boolean" }
      }
    });
  } catch (e) {
    throw new BadInput(`${firstLine(e)}; ${usage}`);
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  const now = () => /* @__PURE__ */ new Date();
  const trackerHint = values.tracker !== void 0 ? inferTracker("owner/repo", values.tracker) : void 0;
  const jsonFile = (file) => {
    try {
      return JSON.parse(readRegularFile(file));
    } catch (e) {
      if (e instanceof BadInput) throw e;
      throw new BadInput(`${file}: ${firstLine(e)}`);
    }
  };
  if (command === "mode" && rest.length === 0 && !values.state && !values.tracker && !values.from && !values.plan && !values.apply && !values["trusted-only"]) {
    const result = detectMode({ cwd });
    if (values.json) {
      print(printable(result));
    } else {
      const available = Object.entries(result.trackers).filter(([, p]) => p !== null).map(([name]) => name);
      print(`mode: ${result.mode}${result.cedarloom ? ` (${result.cedarloom.version === void 0 ? "version unknown" : `v${result.cedarloom.version}`})` : ""}`);
      print(`trackers: ${available.length > 0 ? available.join(", ") : "none"}`);
    }
    return 0;
  }
  if (command === "ready-check" && rest.length === 1 && !values.state && !values.tracker && !values.from && !values.plan && !values.apply && !values["trusted-only"]) {
    return readyCommand(rest[0] ?? "", values.json === true, print);
  }
  if (command === "fetch" && rest.length === 1 && !values.plan && !values.apply && !values.json) {
    const rawState = values.state ?? "open";
    if (!STATES.includes(rawState)) throw new BadInput(`--state must be one of ${STATES.join(", ")}`);
    const state = rawState;
    const rawTarget = rest[0] ?? "";
    const only = values["trusted-only"] === true;
    const root = git2(cwd, "rev-parse", "--show-toplevel");
    const dir = ledgerDir(root);
    let fetched;
    if (values.from !== void 0) {
      if (trackerHint !== void 0 && trackerHint !== "pasted") {
        throw new BadInput(`--from reads a pasted export and cannot be combined with --tracker ${trackerHint}`);
      }
      if (only) throw new Refused("--trusted-only requires GitHub collaborator permissions (gh) or CedarLoom");
      fetched = importExport(rawTarget, state, readRegularFile(values.from), now);
    } else {
      const resolvedTracker = inferTracker(rawTarget, trackerHint);
      if (only && resolvedTracker !== "gh") {
        throw new Refused(`--trusted-only is supported on gh in standalone mode (requested ${resolvedTracker}); use CedarLoom for other providers`);
      }
      fetched = fetchIssues(rawTarget, state, realRunner, now, { tracker: resolvedTracker });
    }
    const issues = only ? trustedOnly(fetched.issues, ghWriters(fetched.repo, realRunner)) : fetched.issues;
    const inventory = {
      ...fetched,
      trustedOnly: only,
      issues,
      baseline: { commit: git2(root, "rev-parse", "HEAD"), branch: git2(root, "rev-parse", "--abbrev-ref", "HEAD") }
    };
    const name = inventory.complete ? "inventory.json" : "inventory.partial.json";
    writeJson(dir, name, inventory);
    if (inventory.complete) rmSync(join3(dir, "inventory.partial.json"), { force: true });
    print(printable({
      file: `${BASE}/${name}`,
      tracker: inventory.tracker,
      issues: inventory.issues.length,
      viewerPermission: inventory.viewerPermission,
      trustedOnly: only,
      complete: inventory.complete,
      failures: inventory.failures
    }));
    return inventory.complete ? 0 : 1;
  }
  if (command === "apply" && rest.length === 0 && values.plan && !values.state && !values.from && !values["trusted-only"] && !values.json) {
    const plan = parsePlan(jsonFile(values.plan), trackerHint, riskPrefix({ cwd }).prefix);
    const dir = ledgerDir(git2(cwd, "rev-parse", "--show-toplevel"));
    const log = readLog(dir);
    if (!values.apply) {
      print(printable({ dryRun: true, actions: preview(plan, log, trackerHint) }));
      return 0;
    }
    checkExecution(dir);
    const all = [...log];
    const result = applyPlan(plan, log, {
      run: realRunner,
      tracker: trackerHint,
      now,
      record: (e) => {
        all.push(e);
        writeJson(dir, "applied.json", { entries: all });
      }
    });
    print(printable(result));
    return result.failed.length || result.skipped.length || result.remaining.length ? 1 : 0;
  }
  const bare = !values.state && !values.tracker && !values.from && !values.plan && !values.apply && !values["trusted-only"] && !values.json;
  if (command === "panel" && bare) {
    print(printable(panel(rest.map(jsonFile))));
    return 0;
  }
  if (command === "spec" && bare && rest.length === 1) {
    const result = specCheck(jsonFile(rest[0] ?? ""));
    print(printable(result));
    return result.rewrite ? 1 : 0;
  }
  throw new BadInput(usage);
}
if (isMain(import.meta.url) && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = runCli(process.argv.slice(2), process.cwd(), console.log);
  } catch (e) {
    console.error(printable(firstLine(e)));
    process.exitCode = e instanceof Refused || e instanceof RateLimited ? 1 : e instanceof BadInput ? 2 : 3;
  }
}
export {
  applyPlan,
  fetchIssues,
  importExport,
  panel,
  parsePlan,
  preview,
  specCheck,
  trustedOnly
};
