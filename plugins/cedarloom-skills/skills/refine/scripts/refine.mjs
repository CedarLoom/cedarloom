// Standalone single-ticket refinement helper: ready-check validator, risk label and CedarLoom mode detector.
// Usage: node refine.mjs ready-check <file> [--ticket <json file>] [--json]
//        node refine.mjs risk-label <body file> [--ticket <json file>] [--repo-labels <json file>] [--issue <owner/repo#n | KEY-n>] [--tracker <name>]
//        node refine.mjs mode [--json]
//        node refine.mjs --help
// --ticket and --repo-labels: the JSON the tracker prints for the ticket and for the labels of its repository.
// risk-label prints the label and the commands that set it, and runs none.
// Exit 0 ok, 1 validation failed, 2 usage or input error.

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

// plugins/cedarloom-skills/skills/refine/scripts/refine.mts
import { parseArgs as parseArgs2 } from "node:util";

// plugins/cedarloom-skills/lib/git.mts
import { accessSync, closeSync, constants, lstatSync, openSync, readdirSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

// packages/shared/src/child.mts
var printableJson = (value, space) => JSON.stringify(value, null, space).replace(/[\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => [...Array(c.length).keys()].map((i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, "0")}`).join(""));
var REPOSITORY_VARS = { gh: "GH_REPO", glab: "GITLAB_REPO" };
var ELSEWHERE = new Set(Object.values(REPOSITORY_VARS));

// plugins/cedarloom-skills/lib/git.mts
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
function spawnSync(command, args, options) {
  const parsed = parse(command, args, options);
  return cp.spawnSync(parsed.command, parsed.args, parsed.options);
}

// plugins/cedarloom-skills/lib/start.mts
var inPathOnly = (options) => ({ ...options, env: { ...options.env ?? process.env, NoDefaultCurrentDirectoryInExePath: "1" } });
var crossSpawn = {
  spawn: (file, args, options) => spawn(file, args, inPathOnly(options)),
  spawnSync: (file, args, options) => spawnSync(file, args, inPathOnly(options))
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
var NAMED = '[`"][^`"]+[`"](?:(?:,| and|, and) [`"][^`"]+[`"])*';
var CI_CHECKS = new RegExp(String.raw`(\bCI(?:'s)? (?:runs )?(?:the )?)?(?:\b(?:job|check)s? (${NAMED})|(${NAMED}) (CI )?(?:job|check)s?\b)|\bCI runs (?:the )?(${NAMED})`, "gi");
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
var lineValues = (code, name) => [...code.matchAll(new RegExp(String.raw`^(?:[-*_> \t]|\d+[.)])*${name}[*_]*:[*_ \t]*(.*?)[*_ \t]*$`, "gim"))].map((m) => m[1] ?? "");
var itemsOf = (value) => value.split(",").map((s) => s.trim().replace(/^`(.*)`$/, "$1").trim()).filter(Boolean);
var startsAfter = (body) => {
  const code = outsideCode(body);
  const labels = lineValues(code, "Starts after");
  const fields = formFields(code, "Starts after").filter((lines2) => !lines2.some((line) => /Starts after[*_]*:/i.test(line))).map((lines2) => lines2.join(","));
  const lines = [...labels, ...fields].map(itemsOf);
  const items = lines.flat(), empty = lines.filter((l) => !l.length).length;
  const times = [], pulls = [], tickets = [], bad = [];
  for (const item of items) {
    const at = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?Z$/.test(item) ? Date.parse(item) : NaN;
    if (!Number.isNaN(at) && new Date(at).toISOString().startsWith(item.slice(0, -1))) times.push({ item, at });
    else {
      const [, ref, until] = /^((?!.*\.[Gg][Ii][Tt]#)[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,20}#[1-9]\d{0,9})(?:[ \t]+(closed|released))?$/.exec(item) ?? [];
      if (ref === void 0) bad.push(item);
      else if (until === void 0) pulls.push(ref);
      else tickets.push({ ref, until });
    }
  }
  return { times, pulls, tickets, bad, empty };
};
var ready = (body) => {
  const problems = [];
  const text = body.replace(/\r\n?/g, "\n");
  const code = outsideCode(text);
  const given = size(text);
  if (!SIZES.includes(given)) problems.push(`size: ${given === null ? "no Size line" : shown(given)}, not ${SIZES.slice(0, -1).join(", ")} or ${SIZES.at(-1)}`);
  const after = startsAfter(text);
  for (const item of after.bad) problems.push(`starts after: ${shown(item)}, not a UTC time as 2026-12-13T18:16Z, a pull request as owner/repo#12 or a ticket as owner/repo#12 closed or owner/repo#12 released`);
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
var printable = (value) => printableJson(value, 2);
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
var levelOf = (name, prefix) => RISKS.findIndex((level) => same(name.slice(0, prefix.length), prefix) && name.slice(prefix.length).toLowerCase() === level);
var isRiskLabel = (name, prefix) => levelOf(name, prefix) >= 0;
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
function riskLabelWarnings(risk2, file) {
  const ticket = readLabels(file, ticketLabels);
  if (risk2 === null) return [];
  let prefix;
  try {
    prefix = riskPrefix().prefix;
  } catch (e) {
    if (e instanceof BadInput) return [`risk label: not checked, ${e.message}`];
    throw e;
  }
  const carried = ticket.filter((name) => isRiskLabel(name, prefix));
  if (carried.length === 0) return [`risk label: none, the Risk line asks for ${prefix}${risk2}`];
  const highest = Math.max(...carried.map((name) => levelOf(name, prefix)));
  const top = carried.find((name) => levelOf(name, prefix) === highest) ?? "";
  return highest < RISKS.indexOf(risk2) ? [`risk label: ${top} is lower than the Risk line (${risk2})`] : [];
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

// plugins/cedarloom-skills/skills/refine/scripts/refine.mts
function runCli(argv) {
  const [sub, ...rest] = argv;
  if (!sub) {
    console.error("usage: node refine.mjs <ready-check|risk-label|mode> ... (run with --help for details)");
    return 2;
  }
  if (sub === "ready-check") {
    const parsed = parseArgs2({
      args: [...rest],
      options: { json: { type: "boolean", default: false }, ticket: { type: "string" } },
      allowPositionals: true
    });
    const file = parsed.positionals[0];
    if (!file || parsed.positionals.length > 1) {
      throw new BadInput("usage: node refine.mjs ready-check <file> [--ticket <json file>] [--json]");
    }
    const { ticket } = parsed.values;
    return readyCommand(file, parsed.values.json, console.log, ticket === void 0 ? void 0 : (risk2) => riskLabelWarnings(risk2, ticket));
  }
  if (sub === "risk-label") return riskLabelCommand(rest, console.log);
  if (sub === "mode") {
    const parsed = parseArgs2({
      args: [...rest],
      options: {
        json: { type: "boolean", default: false }
      },
      allowPositionals: false
    });
    const result = detectMode();
    if (parsed.values.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      const available = Object.entries(result.trackers).filter(([, path3]) => path3 !== null).map(([name]) => name);
      console.log(`mode: ${result.mode}${result.cedarloom ? ` (${result.cedarloom.version === void 0 ? "version unknown" : `v${result.cedarloom.version}`})` : ""}`);
      console.log(`trackers: ${available.length > 0 ? available.join(", ") : "none"}`);
    }
    return 0;
  }
  throw new BadInput(`unknown subcommand ${shown(sub)}: expected ready-check, risk-label or mode`);
}
if (isMain(import.meta.url) && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = runCli(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
