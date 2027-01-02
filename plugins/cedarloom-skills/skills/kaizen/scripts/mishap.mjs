// Standalone mishap log, local session-history summary and CedarLoom mode check.
// Usage: node mishap.mjs add --slug <cause> --kind <kind> --cost <cost> --who <who> --text <text> [--idea <idea>] [--repo <owner/repo>] [--date <YYYY-MM-DD>] [--once]
//        | list [--json] | top <n> [--status <list>] | status <slug> <status>
//        | history [--since <n>h|<n>d|all|<date>] [--until <n>h|<n>d|<date>] [--agent claude|codex|antigravity] [--json]
//        | mode [--json] | --help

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

// plugins/cedarloom-skills/skills/kaizen/scripts/mishap.mts
import { execFileSync } from "node:child_process";
import {
  closeSync as closeSync3,
  constants as constants3,
  createReadStream,
  fstatSync as fstatSync2,
  linkSync,
  lstatSync as lstatSync2,
  mkdirSync,
  openSync as openSync3,
  readdirSync as readdirSync2,
  readFileSync as readFileSync2,
  rmSync as rmSync2,
  statSync as statSync2,
  unlinkSync,
  writeFileSync as writeFileSync2,
  writeSync
} from "node:fs";
import { homedir as homedir2 } from "node:os";
import { isAbsolute as isAbsolute3, join as join3, sep as sep3 } from "node:path";
import { parseArgs } from "node:util";

// plugins/cedarloom-skills/lib/git.mts
import { accessSync, closeSync, constants, lstatSync, openSync, readdirSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

// packages/shared/src/child.mts
var REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/i;
var REPOSITORY_VARS = { gh: "GH_REPO", glab: "GITLAB_REPO" };
var ELSEWHERE = new Set(Object.values(REPOSITORY_VARS));

// plugins/cedarloom-skills/lib/git.mts
function executable(name, pathEnv = process.env["PATH"]) {
  if (!name || name.includes("/") || name.includes("\\")) return void 0;
  const extensions = process.env["PATHEXT"]?.split(delimiter).filter(Boolean) ?? [""];
  for (const folder2 of (pathEnv ?? "").split(delimiter)) {
    if (!folder2 || !isAbsolute(folder2)) continue;
    for (const extension of extensions) {
      const file = join(folder2, `${name}${extension}`);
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
  const size = 150;
  const buffer = Buffer.alloc(size);
  let fd;
  let bytesRead = 0;
  try {
    fd = fs2.openSync(command, "r");
    bytesRead = fs2.readSync(fd, buffer, 0, size, 0);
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

// packages/shared/src/is-object.mts
var isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

// plugins/cedarloom-skills/lib/detect.mts
var DEFAULT_TIMEOUT_MS = 2e3;
function warn(line) {
  process.stderr.write(`cedarloom capabilities --json: ${line}
`);
}
function parseObject(stdout) {
  try {
    const parsed = JSON.parse(stdout);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
function readCapabilities(parsed, reads) {
  const switches = isObject(parsed["features"]) ? parsed["features"] : {};
  for (const name of reads) {
    if (typeof switches[name] !== "boolean") warn(`features.${name} is not true or false, so the CedarLoom ${name} feature is off`);
  }
  const version = parsed["version"];
  if (typeof version !== "string" || version.trim() === "") delete parsed["version"];
  return { ...parsed, features: Object.keys(switches).filter((name) => switches[name] === true) };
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
function hasFeature(capabilities, feature) {
  return Boolean(capabilities?.features.includes(feature));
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

// packages/shared/src/state.mts
import { homedir } from "node:os";
import { isAbsolute as isAbsolute2, join as join2, resolve as resolve2, sep as sep2 } from "node:path";
var stateFolder = (env = process.env) => {
  const own = env["CEDARLOOM_STATE_DIR"];
  if (own && isAbsolute2(own)) return resolve2(own);
  const set = env["XDG_STATE_HOME"];
  return join2(set && isAbsolute2(set) ? set : join2(env["HOME"] || homedir(), ".local", "state"), "cedarloom");
};
var configHome = (env = process.env) => env["XDG_CONFIG_HOME"] && isAbsolute2(env["XDG_CONFIG_HOME"]) ? env["XDG_CONFIG_HOME"] : join2(env["HOME"] || homedir(), ".config");
var userFolder = (env = process.env) => join2(configHome(env), "cedarloom");

// packages/shared/src/atomic-write.mts
import { randomUUID } from "node:crypto";
import { closeSync as closeSync2, constants as constants2, fchmodSync, fstatSync, fsyncSync, openSync as openSync2, renameSync, rmSync, writeFileSync } from "node:fs";
function writeFileAtomic(file, data, { mode = 384, beforeRename } = {}) {
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  const fd = openSync2(tmp, constants2.O_WRONLY | constants2.O_CREAT | constants2.O_EXCL | (constants2.O_NOFOLLOW ?? 0) | (constants2.O_NONBLOCK ?? 0), mode);
  let renamed = false;
  try {
    let stat;
    try {
      stat = fstatSync(fd);
      if (!stat.isFile()) throw new Error(`${tmp}: not a regular file`);
      fchmodSync(fd, mode);
      writeFileSync(fd, data);
      fsyncSync(fd);
    } finally {
      closeSync2(fd);
    }
    beforeRename?.(stat);
    renameSync(tmp, file);
    renamed = true;
  } finally {
    if (!renamed) rmSync(tmp, { force: true });
  }
}

// plugins/cedarloom-skills/skills/kaizen/scripts/mishap.mts
var KINDS = ["failure", "correction", "rule blocked work", "waste"];
var SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
var REPO_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/(?!\.\.?(?:\/|$))[A-Za-z0-9._-]+){1,20}$/;
var NAME = /^[\w.:@-]{1,100}$/;
var MAX_FILE = 800;
var MAX_SEEN = 200;
var SEEN = /^## Seen$/m;
var STATUSES = ["new", "proposed", "accepted", "declined", "done"];
var DECISIONS = STATUSES.slice(1);
var SEEN_LINE = /^- (\d{4}-\d\d-\d\d)(?: \[([^\]\s]+)\])?(?: \((\d+\.\d+\.\d+)\))?(?!\w)/;
var STATUS = /^- Status: *(.+?)(?: +(\d{4}-\d\d-\d\d)(?: +(\d+\.\d+\.\d+))?)? *$/m;
var VERSION = /^\d+\.\d+\.\d+$/;
var HOUR = 36e5;
var DAY = 864e5;
var LOCK_WAIT = 5e3;
var LOCK_STALE = 3e4;
var pause = new Int32Array(new SharedArrayBuffer(4));
var SCHEMA_VERSION = 1;
var AGENTS = ["claude", "codex", "antigravity"];
var LIST_ALLOWED = /* @__PURE__ */ new Set([
  "schema_version",
  "causes",
  "slug",
  "kind",
  "status",
  "status_date",
  "returned",
  "seen",
  "places",
  "date",
  "repo",
  "seen_per_week_before",
  "seen_per_week_after"
]);
var HISTORY_ALLOWED = /* @__PURE__ */ new Set([
  "schema_version",
  "window",
  "since",
  "until",
  "sessions",
  "files",
  "skipped_lines",
  "tokens",
  "input",
  "output",
  "cache_creation",
  "cache_read",
  "total",
  "tool_calls",
  "by_agent",
  "claude",
  "codex",
  "antigravity",
  "top_tools",
  "name",
  "count"
]);
var HELP = `
Mishap log: one file per cause, so the count of Seen lines ranks the causes.

Record:
- a failure: something broke, or a wrong result went out;
- a correction from the user ("why did you...", "stop doing...");
- a rule or guard that blocked legitimate work, or let harm through;
- waste over a threshold: about 10 extra tool calls, 15 minutes or 50k tokens, or a review or fix round over a nit.
Do not record small deviations, one-off slowdowns, refusals that cost one retry, or the expected red step of a test-first change.

Commands:
node mishap.mjs list [--json]
  Prints the folder, then each known cause: its Seen count, slug and status. Run it first to reuse a slug.
  Returned causes come first: done, and seen again on the version that holds the repair or a later one.
  --json  prints per cause its slug, kind, status, status date, whether it returned, Seen dates and places, and for an accepted or done cause
          its Seen lines per 7 days in the 28 days before and after the status date; never its text or cost.
node mishap.mjs top <n> [--status <list>]
  Prints the folder, then the returned causes and those seen most, n in all; --status keeps comma-separated statuses such as
  new,proposed, where returned keeps the returned causes.
node mishap.mjs status <slug> <status>
node mishap.mjs status <slug> done <version>
  Sets the cause's Status line to proposed, accepted or declined with today's date (UTC), or to done keeping its accepted date
  with the version that holds the repair, such as 0.77.0, and changes nothing else in its file.
node mishap.mjs add --slug <cause> --kind <kind> --cost <cost> --who <who> --text <text> [--idea <idea>] [--repo <owner/repo>] [--date <YYYY-MM-DD>] [--once]
  A known slug gets one line "- <date> [<repo>] (<version of this plugin>) <who>: <cost>" under ## Seen and needs only
  --slug, --cost and --who.
  A new slug gets a short file <slug>.md (under ${MAX_FILE} bytes).
  --slug  lowercase words and hyphens other than readme, for example guard-refuses-shell-variable
  --kind  failure | correction | rule blocked work | waste
  --cost  time, tokens, a broken build, the user's attention
  --who   the agent or session
  --text  up to two plain sentences a person understands without context
  --idea  optional, one line: a proposal only
  --repo  owner/repo, by default the clone's origin; none outside a clone (machine-wide)
  --date  the day the cause happened (UTC, not in the future), by default today
  --once  skips the Seen line when the file already holds the identical line, whatever its version
node mishap.mjs history [--since <period>] [--until <period>] [--agent claude|codex|antigravity] [--json]
  Summarizes local Claude Code, Codex and Antigravity session transcripts (default: last 7d).
  Emits aggregate counts only: never prompts, paths or command text.
node mishap.mjs mode [--json]
  Checks for CedarLoom via \`cedarloom capabilities --json\`; reports cedarloom or standalone mode.

The mishap folder: "monitor": { "folder": "<absolute path>" } in \${XDG_CONFIG_HOME:-~/.config}/cedarloom/cedarloom.json,
else mishaps/ in the state folder: $CEDARLOOM_STATE_DIR, else
\${XDG_STATE_HOME:-~/.local/state}/cedarloom.`;
var Refused = class extends Error {
};
function homeDir(env = process.env) {
  return env["HOME"] || homedir2();
}
function folder(env = process.env) {
  const config = join3(userFolder(env), "cedarloom.json");
  let text;
  try {
    text = readFileSync2(config, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  let set;
  if (text !== void 0) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Refused(`${config}: is not valid JSON`);
    }
    const monitor = isObject(parsed) ? parsed["monitor"] : void 0;
    if (monitor !== void 0 && !isObject(monitor)) {
      throw new Refused(`${config}: monitor must be an object`);
    }
    set = monitor !== void 0 ? monitor["folder"] : void 0;
  }
  if (set === void 0) return join3(stateFolder(env), "mishaps");
  if (typeof set !== "string" || !isAbsolute3(set)) {
    throw new Refused(`${config}: monitor.folder must be an absolute path`);
  }
  return set;
}
function parseOriginRepo(url2) {
  const trimmed = url2.trim();
  if (!trimmed) return void 0;
  let pathPart;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    if (/^file:\/\//i.test(trimmed)) return void 0;
    try {
      pathPart = new URL(trimmed).pathname;
    } catch {
      return void 0;
    }
  } else {
    const scp = /^(?:[^/@\s]+@)?[A-Za-z0-9._-]+:([^/\\].*)$/.exec(trimmed);
    if (scp && scp[1] && !/^[A-Za-z]:\\/.test(trimmed)) pathPart = scp[1];
  }
  if (!pathPart) return void 0;
  const cleaned = pathPart.replace(/\/+$/, "").replace(/\.git$/i, "");
  const parts = cleaned.split("/").filter((part) => part && part !== "_git");
  const candidate = parts.join("/");
  return REPO_NAME.test(candidate) ? candidate : void 0;
}
function originRepo(project, env = process.env) {
  if (!GIT) return void 0;
  try {
    const url2 = execFileSync(GIT, [...NO_FSMONITOR, "-C", project, "remote", "get-url", "origin"], {
      ...gitOptions(env, 1e4),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"]
    }).trim();
    return parseOriginRepo(url2);
  } catch (error) {
    const status2 = error.status;
    if (status2 === 2 || status2 === 128) return void 0;
    const firstLine = error.message.split("\n")[0] ?? "unknown error";
    throw new Refused(`${project}: git could not read origin's URL: ${firstLine}`);
  }
}
var pluginVersion = () => JSON.parse(readFileSync2(new URL("../../../package.json", import.meta.url), "utf8")).version;
var today = () => (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
function locked(file, fn) {
  const lock = `${file}.lock`;
  const until = Date.now() + LOCK_WAIT;
  const leaving = (error) => error.code === "EPERM" && Date.now() <= until;
  const take = () => {
    for (; ; ) {
      try {
        return openSync3(lock, "wx", 384);
      } catch (error) {
        if (error.code !== "EEXIST" && !leaving(error)) throw error;
      }
      try {
        if (Date.now() - statSync2(lock).mtimeMs > LOCK_STALE) {
          unlinkSync(lock);
          continue;
        }
      } catch (error) {
        if (error.code !== "ENOENT" && !leaving(error)) throw error;
      }
      if (Date.now() > until) {
        throw new Refused(`${lock}: another mishap.mjs run holds this cause; run it again`);
      }
      Atomics.wait(pause, 0, 0, 25);
    }
  };
  const fd = take();
  try {
    return fn();
  } finally {
    closeSync3(fd);
    rmSync2(lock, { force: true });
  }
}
function writeCause(entry, date, once = false, env = process.env) {
  const { slug, kind, cost, who, text, idea, repo } = entry;
  const dir = folder(env);
  const file = join3(dir, `${slug}.md`);
  const seen = `- ${date}${repo ? ` [${repo}]` : ""} (${pluginVersion()}) ${who}: ${cost}
`;
  if (Buffer.byteLength(seen) > MAX_SEEN) {
    throw new Refused(`the Seen line would be over ${MAX_SEEN} bytes: shorten --cost or --who`);
  }
  mkdirSync(dir, { recursive: true, mode: 448 });
  return locked(file, () => {
    if (kind && text?.trim()) {
      const title = slug.replaceAll("-", " ").replace(/^./, (c) => c.toUpperCase());
      const body = `# ${title}

- When: ${date}
- Who: ${who}
- Kind: ${kind}
- Cost: ${cost}
- Status: new

${text}
${idea ? `
Idea: ${idea}
` : ""}
## Seen
${seen}`;
      if (Buffer.byteLength(body) > MAX_FILE) {
        throw new Refused(`the file would be ${Buffer.byteLength(body)} bytes, over ${MAX_FILE}: shorten --text, --idea, --cost or --who`);
      }
      const temp = join3(dir, `.${slug}.${process.pid}.tmp`);
      writeFileSync2(temp, body);
      try {
        linkSync(temp, file);
        return `new cause: ${file}`;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      } finally {
        rmSync2(temp, { force: true });
      }
    }
    let fd;
    try {
      fd = openSync3(file, constants3.O_RDWR | constants3.O_APPEND);
    } catch (error) {
      if (error.code === "ENOENT") {
        throw new Refused(`${slug} is a new cause: add needs --kind and --text`);
      }
      throw error;
    }
    try {
      const existing = readFileSync2(fd, "utf8");
      const unversioned = (line) => line.replace(SEEN_LINE, (_, day, at) => `- ${day}${at ? ` [${at}]` : ""}`);
      if (once && existing.split(/\r?\n/).map(unversioned).includes(unversioned(seen.slice(0, -1)))) return `already seen: ${file}`;
      writeSync(fd, `${existing.endsWith("\n") ? "" : "\n"}${SEEN.test(existing) ? "" : "\n## Seen\n"}${seen}`);
    } finally {
      closeSync3(fd);
    }
    return `seen again: ${file}`;
  });
}
function add(args) {
  const { values } = parseArgs({
    args,
    options: {
      slug: { type: "string" },
      kind: { type: "string" },
      cost: { type: "string" },
      who: { type: "string" },
      text: { type: "string" },
      idea: { type: "string" },
      repo: { type: "string" },
      date: { type: "string" },
      once: { type: "boolean" }
    }
  });
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === "string" && /[\r\n]/.test(value)) {
      throw new Refused(`--${key} must be one line`);
    }
  }
  const slug = values.slug ?? "";
  const cost = values.cost ?? "";
  const who = values.who ?? "";
  if (!slug.trim()) throw new Refused("add needs --slug");
  if (!cost.trim()) throw new Refused("add needs --cost");
  if (!who.trim()) throw new Refused("add needs --who");
  if (!SLUG.test(slug) || slug === "readme") {
    throw new Refused("--slug takes lowercase words and hyphens other than readme, for example guard-refuses-shell-variable");
  }
  if (values.kind !== void 0 && !KINDS.includes(values.kind)) {
    throw new Refused(`--kind takes one of: ${KINDS.join(", ")}`);
  }
  if (values.repo !== void 0 && !REPO_NAME.test(values.repo)) {
    throw new Refused("--repo takes a repository as owner/repo or group/team/project");
  }
  if (who.trimStart().startsWith("[")) {
    throw new Refused("--who must not start with [: the repository goes in --repo");
  }
  const date = values.date ?? today();
  const day = /* @__PURE__ */ new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) {
    throw new Refused("--date takes a day as YYYY-MM-DD");
  }
  if (date > today()) throw new Refused("--date must not be in the future (UTC)");
  const entry = {
    slug,
    cost,
    who,
    kind: values.kind,
    text: values.text,
    idea: values.idea,
    repo: values.repo ?? originRepo(process.cwd())
  };
  console.log(writeCause(entry, date, values.once));
}
function causesIn(dir) {
  let names = [];
  try {
    names = readdirSync2(dir);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const causes = [];
  for (const name of names) {
    if (!name.endsWith(".md") || name === "README.md") continue;
    let text;
    try {
      text = readFileSync2(join3(dir, name), "utf8");
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    const seen = SEEN.exec(text);
    const lines = seen ? text.slice(seen.index).split("\n").filter((line) => line.startsWith("- ")) : [];
    const status2 = STATUS.exec(text);
    const state = status2?.[1]?.trim() ?? "none";
    const repaired = state === "done" ? status2?.[3] : void 0;
    causes.push({
      slug: name.slice(0, -3),
      count: lines.length,
      lines,
      status: state,
      date: status2?.[2],
      version: status2?.[3],
      // A line from an earlier version does not count: a long chat keeps an old plugin.
      returned: repaired !== void 0 && lines.some((line) => (SEEN_LINE.exec(line)?.[3]?.localeCompare(repaired, "en", { numeric: true }) ?? -1) >= 0),
      text
    });
  }
  return causes.sort((a, b) => Number(b.returned) - Number(a.returned) || b.count - a.count || a.slug.localeCompare(b.slug));
}
function printCauses(dir, causes) {
  console.log(`folder: ${dir}`);
  for (const c of causes) {
    console.log(`${c.count} ${c.slug} (${c.status}${c.date ? ` ${c.date}` : ""}${c.version ? ` ${c.version}` : ""}${c.returned ? ", returned" : ""})`);
  }
}
function top(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { status: { type: "string" } }
  });
  const n = positionals[0] ?? "";
  if (positionals.length !== 1 || !/^[1-9]\d*$/.test(n)) {
    throw new Refused("top takes the number of causes, for example top 5 --status new,proposed");
  }
  const wanted = values.status?.split(",");
  if (wanted?.some((s) => s !== "returned" && !STATUSES.includes(s))) {
    throw new Refused(`--status takes statuses joined by commas, of: ${STATUSES.join(", ")}, returned`);
  }
  const dir = folder();
  const filtered = causesIn(dir).filter((c) => !wanted || wanted.includes(c.status) || c.returned && wanted.includes("returned"));
  printCauses(dir, filtered.slice(0, Number(n)));
}
function status(args) {
  const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
  const slug = positionals[0] ?? "";
  const to = positionals[1] ?? "";
  const version = positionals[2];
  if (positionals.length !== (to === "done" ? 3 : 2)) {
    throw new Refused("status takes a slug and a status, and done the version that holds the repair, for example status flaky-test done 0.77.0");
  }
  if (!SLUG.test(slug) || slug === "readme") {
    throw new Refused(`no cause ${slug}: a slug is lowercase words and hyphens`);
  }
  if (!DECISIONS.includes(to)) {
    throw new Refused(`the status is one of: ${DECISIONS.join(", ")}`);
  }
  if (version !== void 0 && !VERSION.test(version)) {
    throw new Refused(`done takes a version such as 0.77.0, not ${version}`);
  }
  const dir = folder();
  const file = join3(dir, `${slug}.md`);
  try {
    statSync2(file);
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Refused(`no cause ${slug} in ${dir}`);
    }
    throw error;
  }
  locked(file, () => {
    let text;
    try {
      text = readFileSync2(file, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") {
        throw new Refused(`no cause ${slug} in ${dir}`);
      }
      throw error;
    }
    const now = STATUS.exec(text);
    if (!now) throw new Refused(`${file}: has no Status line`);
    const [line, was = "", date] = now;
    if (to === "done" && !(["accepted", "done"].includes(was.trim()) && date)) {
      throw new Refused(`${slug} is ${was.trim()}: done takes an accepted cause, and keeps its accepted date`);
    }
    writeFileAtomic(file, `${text.slice(0, now.index)}- Status: ${to} ${to === "done" ? `${date} ${version}` : today()}${text.slice(now.index + line.length)}`, { mode: statSync2(file).mode & 511 });
  });
  console.log(`${slug}: ${to}${version ? ` ${version}` : ""}`);
}
function checkAllowlist(value, allowed) {
  if (Array.isArray(value)) {
    for (const item of value) checkAllowlist(item, allowed);
    return;
  }
  if (isObject(value)) {
    for (const [key, inner] of Object.entries(value)) {
      if (!allowed.has(key)) throw new Error(`mishap: the output key ${key} is not on the allowlist`);
      checkAllowlist(inner, allowed);
    }
  }
}
function utcDay(date) {
  const at = date ? Date.parse(date) : NaN;
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== date) return void 0;
  return at / DAY;
}
function list(args) {
  const { values } = parseArgs({ args, options: { json: { type: "boolean" } } });
  const dir = folder();
  const causes = causesIn(dir);
  if (!values.json) {
    printCauses(dir, causes);
    return;
  }
  const now = Math.floor(Date.now() / DAY);
  const report = {
    schema_version: SCHEMA_VERSION,
    causes: causes.filter((c) => SLUG.test(c.slug)).map((c) => {
      const kind = /^- Kind: *(.+?) *$/m.exec(c.text)?.[1];
      const causeStatus = STATUSES.includes(c.status) ? c.status : "other";
      const at = utcDay(c.date);
      const places = c.lines.flatMap((line) => {
        const match = SEEN_LINE.exec(line);
        const date = match?.[1];
        const repo = match?.[2];
        if (!date || utcDay(date) === void 0) return [];
        return [{ date, repo: repo && REPO_NAME.test(repo) ? repo.toLowerCase() : null }];
      });
      const seen = places.map((p) => p.date);
      const rate = (from, to) => seen.filter((d) => {
        const dayNum = utcDay(d);
        return dayNum !== void 0 && dayNum >= from && dayNum <= to;
      }).length / 4;
      return {
        slug: c.slug,
        kind: kind && KINDS.includes(kind) ? kind : "other",
        status: causeStatus,
        status_date: at === void 0 ? null : c.date ?? null,
        returned: c.returned,
        seen,
        places,
        ...causeStatus === "accepted" || causeStatus === "done" ? {
          seen_per_week_before: at === void 0 ? null : rate(at - 27, at),
          seen_per_week_after: at === void 0 || now - at <= 28 ? null : rate(at + 1, at + 28)
        } : {}
      };
    })
  };
  checkAllowlist(report, LIST_ALLOWED);
  console.log(JSON.stringify(report, null, 2));
}
function safeName(value) {
  return typeof value === "string" && NAME.test(value) ? value : "other";
}
function parseBound(value, nowMs, allowAll) {
  if (allowAll && value === "all") return 0;
  const span = /^(\d+)([hd])$/.exec(value);
  if (span && span[1] && span[2]) {
    const ts = nowMs - Number(span[1]) * (span[2] === "h" ? HOUR : DAY);
    if (Number.isFinite(ts) && ts >= 0 && !Number.isNaN(new Date(ts).getTime())) return ts;
  }
  if (/^\d{4}-\d\d-\d\d$/.test(value)) {
    const day = utcDay(value);
    if (day !== void 0) return day * DAY;
  }
  if (/^\d{4}-\d\d-\d\dT/.test(value)) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed) && parsed >= 0) return parsed;
  }
  const kind = allowAll ? "--since" : "--until";
  throw new Refused(`${kind} takes <n>h, <n>d${allowAll ? ", all" : ""} or a date such as 2026-11-01, not ${value}`);
}
function walkRegularFiles(dir, rel = "") {
  let entries;
  try {
    entries = readdirSync2(join3(dir, rel), { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const next = rel ? join3(rel, entry.name) : entry.name;
    if (entry.isDirectory()) out.push(...walkRegularFiles(dir, next));
    else if (entry.isFile()) out.push(next);
  }
  return out;
}
async function* readRegularLines(file) {
  let fd;
  try {
    fd = openNoFollow(file, constants3.O_RDONLY);
  } catch (error) {
    if (error.code) return;
    throw error;
  }
  try {
    if (!fstatSync2(fd).isFile()) {
      closeSync3(fd);
      return;
    }
  } catch {
    closeSync3(fd);
    return;
  }
  let rest = "";
  try {
    for await (const chunk of createReadStream("", { fd, encoding: "utf8" })) {
      const parts = chunk.split("\n");
      parts[0] = rest + (parts[0] ?? "");
      rest = parts.pop() ?? "";
      for (const line of parts) yield line;
    }
    if (rest.trim()) yield rest;
  } catch (error) {
    if (!error.code) throw error;
  }
}
async function scanLocalHistory(options = {}) {
  const env = options.env ?? process.env;
  const nowMs = options.nowMs ?? Date.now();
  const fromMs = parseBound(options.since ?? "7d", nowMs, true);
  const untilMs = options.until !== void 0 ? parseBound(options.until, nowMs, false) : nowMs;
  if (fromMs > untilMs) {
    throw new Refused("--since must not be after --until");
  }
  const wanted = (agent) => options.agent === void 0 || options.agent === agent;
  const inWindow = (stamp) => {
    if (typeof stamp !== "string") return false;
    const at = Date.parse(stamp);
    return !Number.isNaN(at) && at >= fromMs && (options.until !== void 0 ? at < untilMs : at <= untilMs);
  };
  const recent = (file) => {
    try {
      const st = lstatSync2(file);
      return st.isFile() && st.mtimeMs >= fromMs;
    } catch {
      return false;
    }
  };
  let filesRead = 0;
  let skippedLines = 0;
  const tokenTotals = { input: 0, output: 0, cache_creation: 0, cache_read: 0 };
  const agentStats = /* @__PURE__ */ new Map();
  const toolCounts = /* @__PURE__ */ new Map();
  const seenMessages = /* @__PURE__ */ new Set();
  const claudeMessageUsage = /* @__PURE__ */ new Map();
  const seenCalls = /* @__PURE__ */ new Set();
  const ensureAgent = (agent) => {
    let row = agentStats.get(agent);
    if (!row) {
      row = { sessions: /* @__PURE__ */ new Set(), tokens: 0, tool_calls: 0 };
      agentStats.set(agent, row);
    }
    return row;
  };
  const recordTokens = (agent, session, input, output, cacheCreation, cacheRead) => {
    const a = ensureAgent(agent);
    a.sessions.add(session);
    const sum = input + output + cacheCreation + cacheRead;
    a.tokens += sum;
    tokenTotals.input += input;
    tokenTotals.output += output;
    tokenTotals.cache_creation += cacheCreation;
    tokenTotals.cache_read += cacheRead;
  };
  const recordToolCall = (agent, session, toolName) => {
    const a = ensureAgent(agent);
    a.sessions.add(session);
    a.tool_calls += 1;
    toolCounts.set(toolName, (toolCounts.get(toolName) ?? 0) + 1);
  };
  async function* jsonRecords(file) {
    for await (const raw of readRegularLines(file)) {
      if (!raw.trim()) continue;
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        skippedLines += 1;
        continue;
      }
      if (isObject(parsed)) yield parsed;
    }
  }
  if (wanted("claude")) {
    const projectsRoot = join3(env["CLAUDE_CONFIG_DIR"] || join3(homeDir(env), ".claude"), "projects");
    let projects = [];
    try {
      projects = readdirSync2(projectsRoot, { withFileTypes: true });
    } catch {
      projects = [];
    }
    for (const proj of projects.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!proj.isDirectory()) continue;
      const projDir = join3(projectsRoot, proj.name);
      for (const rel of walkRegularFiles(projDir)) {
        if (!rel.endsWith(".jsonl")) continue;
        const full = join3(projDir, rel);
        if (!recent(full)) continue;
        filesRead += 1;
        const stem = (rel.split(sep3)[0] ?? rel).replace(/\.jsonl$/, "");
        const session = `claude:${proj.name}:${safeName(stem)}`;
        for await (const rec of jsonRecords(full)) {
          if (!inWindow(rec["timestamp"])) continue;
          const type = rec["type"];
          const msg = isObject(rec["message"]) ? rec["message"] : void 0;
          const content = msg ? msg["content"] : void 0;
          const blocks = Array.isArray(content) ? content.filter(isObject) : [];
          if (type === "assistant" && msg) {
            const msgId = typeof msg["id"] === "string" ? `claude:${msg["id"]}` : void 0;
            const model = typeof msg["model"] === "string" && NAME.test(msg["model"]) ? msg["model"] : void 0;
            const usage = isObject(msg["usage"]) ? msg["usage"] : void 0;
            if (usage && model) {
              const nextInput = Number(usage["input_tokens"]) || 0;
              const nextOutput = Number(usage["output_tokens"]) || 0;
              const nextCacheCreation = Number(usage["cache_creation_input_tokens"]) || 0;
              const nextCacheRead = Number(usage["cache_read_input_tokens"]) || 0;
              if (msgId) {
                const prev = claudeMessageUsage.get(msgId);
                if (!prev) {
                  claudeMessageUsage.set(msgId, {
                    input: nextInput,
                    output: nextOutput,
                    cacheCreation: nextCacheCreation,
                    cacheRead: nextCacheRead
                  });
                  recordTokens("claude", session, nextInput, nextOutput, nextCacheCreation, nextCacheRead);
                } else {
                  const dInput = Math.max(0, nextInput - prev.input);
                  const dOutput = Math.max(0, nextOutput - prev.output);
                  const dCacheCreation = Math.max(0, nextCacheCreation - prev.cacheCreation);
                  const dCacheRead = Math.max(0, nextCacheRead - prev.cacheRead);
                  if (dInput || dOutput || dCacheCreation || dCacheRead) {
                    prev.input += dInput;
                    prev.output += dOutput;
                    prev.cacheCreation += dCacheCreation;
                    prev.cacheRead += dCacheRead;
                    recordTokens("claude", session, dInput, dOutput, dCacheCreation, dCacheRead);
                  }
                }
              } else {
                recordTokens("claude", session, nextInput, nextOutput, nextCacheCreation, nextCacheRead);
              }
            }
            for (const block of blocks) {
              if (block["type"] !== "tool_use") continue;
              const callId = typeof block["id"] === "string" ? `claude:${block["id"]}` : void 0;
              if (callId && seenCalls.has(callId)) continue;
              const tool = safeName(block["name"]);
              recordToolCall("claude", session, tool);
              if (callId) seenCalls.add(callId);
            }
          }
        }
      }
    }
  }
  if (wanted("codex")) {
    const codexRoot = join3(env["CODEX_HOME"] || join3(homeDir(env), ".codex"), "sessions");
    for (const rel of walkRegularFiles(codexRoot)) {
      if (!rel.endsWith(".jsonl")) continue;
      const full = join3(codexRoot, rel);
      if (!recent(full)) continue;
      filesRead += 1;
      let session = `codex:${safeName(rel.replace(/\.jsonl$/, "").replaceAll(sep3, "_"))}`;
      for await (const rec of jsonRecords(full)) {
        const type = rec["type"];
        const payload = isObject(rec["payload"]) ? rec["payload"] : void 0;
        if (type === "session_meta" && payload) {
          const source = isObject(payload["source"]) ? payload["source"] : void 0;
          const subagent = source && isObject(source["subagent"]) ? source["subagent"] : void 0;
          const spawn2 = subagent && isObject(subagent["thread_spawn"]) ? subagent["thread_spawn"] : void 0;
          const parentId = spawn2?.["parent_thread_id"];
          session = `codex:${safeName(parentId ?? payload["id"])}`;
          continue;
        }
        if (!payload || !inWindow(rec["timestamp"])) continue;
        if (type === "token_usage_record") {
          const model = typeof payload["model"] === "string" && NAME.test(payload["model"]) ? payload["model"] : void 0;
          const respId = typeof payload["response_id"] === "string" ? `codex:${payload["response_id"]}` : void 0;
          const usage = isObject(payload["usage"]) ? payload["usage"] : void 0;
          if (!usage || !model || respId && seenMessages.has(respId)) continue;
          if (respId) seenMessages.add(respId);
          const cached = Number(usage["cached_input_tokens"]) || 0;
          const write = Number(usage["cache_write_input_tokens"]) || 0;
          const input = Math.max(0, (Number(usage["input_tokens"]) || 0) - cached - write);
          const output = Number(usage["output_tokens"]) || 0;
          recordTokens("codex", session, input, output, write, cached);
        } else if (type === "response_item" && (payload["type"] === "function_call" || payload["type"] === "custom_tool_call")) {
          const callId = typeof payload["call_id"] === "string" && payload["call_id"] ? `codex:${payload["call_id"]}` : void 0;
          if (callId && seenCalls.has(callId)) continue;
          const tool = safeName(payload["name"]);
          recordToolCall("codex", session, tool);
          if (callId) seenCalls.add(callId);
        }
      }
    }
  }
  if (wanted("antigravity")) {
    const agyRoot = join3(env["ANTIGRAVITY_HOME"] || join3(homeDir(env), ".gemini", "antigravity-cli"), "brain");
    let conversations = [];
    try {
      conversations = readdirSync2(agyRoot, { withFileTypes: true });
    } catch {
      conversations = [];
    }
    for (const conv of conversations.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!conv.isDirectory()) continue;
      const logsDir = join3(agyRoot, conv.name, ".system_generated", "logs");
      const fullPath = join3(logsDir, "transcript_full.jsonl");
      const compactPath = join3(logsDir, "transcript.jsonl");
      const file = recent(fullPath) ? fullPath : recent(compactPath) ? compactPath : void 0;
      if (!file) continue;
      filesRead += 1;
      const session = `antigravity:${safeName(conv.name)}`;
      for await (const rec of jsonRecords(file)) {
        const type = rec["type"];
        const active = inWindow(rec["created_at"]);
        if (active && (type === "PLANNER_RESPONSE" || type === "CHECKPOINT")) {
          if (rec["input_tokens"] !== void 0 || rec["output_tokens"] !== void 0) {
            recordTokens(
              "antigravity",
              session,
              Number(rec["input_tokens"]) || 0,
              Number(rec["output_tokens"]) || 0,
              0,
              Number(rec["cache_read_tokens"]) || 0
            );
          }
        }
        if (active && type === "PLANNER_RESPONSE" && Array.isArray(rec["tool_calls"])) {
          for (const call of rec["tool_calls"]) recordToolCall("antigravity", session, safeName(isObject(call) ? call["name"] : void 0));
        }
      }
    }
  }
  let totalSessions = 0;
  let totalCalls = 0;
  const byAgent = {};
  for (const agent of AGENTS) {
    const stat = agentStats.get(agent);
    if (!stat) continue;
    totalSessions += stat.sessions.size;
    totalCalls += stat.tool_calls;
    byAgent[agent] = {
      sessions: stat.sessions.size,
      tokens: stat.tokens,
      tool_calls: stat.tool_calls
    };
  }
  const topTools = [...toolCounts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 10);
  const totalTokens = tokenTotals.input + tokenTotals.output + tokenTotals.cache_creation + tokenTotals.cache_read;
  const summary = {
    schema_version: SCHEMA_VERSION,
    window: {
      since: new Date(fromMs).toISOString(),
      until: new Date(untilMs).toISOString()
    },
    sessions: totalSessions,
    files: filesRead,
    skipped_lines: skippedLines,
    tokens: { ...tokenTotals, total: totalTokens },
    tool_calls: totalCalls,
    by_agent: byAgent,
    top_tools: topTools
  };
  checkAllowlist(summary, HISTORY_ALLOWED);
  return summary;
}
async function historyCommand(args) {
  const { values } = parseArgs({
    args,
    options: {
      since: { type: "string", default: "7d" },
      until: { type: "string" },
      agent: { type: "string" },
      json: { type: "boolean" }
    }
  });
  if (values.agent !== void 0 && !AGENTS.includes(values.agent)) {
    throw new Refused(`--agent takes ${AGENTS.join(", ")}, not ${values.agent}`);
  }
  const summary = await scanLocalHistory({
    since: values.since,
    until: values.until,
    agent: values.agent
  });
  if (values.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  console.log(`window: ${summary.window.since} .. ${summary.window.until}`);
  console.log(`sessions: ${summary.sessions} (files: ${summary.files}, skipped lines: ${summary.skipped_lines})`);
  console.log(`tokens: ${summary.tokens.total} (input ${summary.tokens.input}, output ${summary.tokens.output}, cache create ${summary.tokens.cache_creation}, cache read ${summary.tokens.cache_read})`);
  console.log(`tools: ${summary.tool_calls} calls`);
  for (const [agent, stats] of Object.entries(summary.by_agent)) {
    console.log(`  ${agent}: ${stats.sessions} sessions, ${stats.tokens} tokens, ${stats.tool_calls} calls`);
  }
  if (summary.top_tools.length > 0) {
    console.log("top tools:");
    for (const tool of summary.top_tools) {
      console.log(`  ${tool.name}: ${tool.count} calls`);
    }
  }
}
function detectMode(env = process.env) {
  const caps = detectCedarLoom({ env, reads: ["kaizen"] });
  return { mode: caps ? "cedarloom" : "standalone", improve: hasFeature(caps, "kaizen") };
}
function modeCommand(args) {
  const { values } = parseArgs({ args, options: { json: { type: "boolean" } } });
  const result = detectMode();
  if (values.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(`mode: ${result.mode} (improve: ${result.improve ? "on" : "off"})`);
}
if (import.meta.main) {
  const argv = process.argv.slice(2);
  if (help(import.meta.url, argv, HELP)) {
    process.exit(0);
  }
  const [command, ...rest] = argv;
  try {
    if (command === void 0 || command === "help") {
      help(import.meta.url, ["--help"], HELP);
    } else if (command === "add") {
      add(rest);
    } else if (command === "list") {
      list(rest);
    } else if (command === "top") {
      top(rest);
    } else if (command === "status") {
      status(rest);
    } else if (command === "history") {
      await historyCommand(rest);
    } else if (command === "mode") {
      modeCommand(rest);
    } else {
      throw new Refused(`unknown command ${command}: use add, list, top, status, history, mode or --help`);
    }
  } catch (error) {
    if (!(error instanceof Refused) && !(error instanceof TypeError && "code" in error)) throw error;
    console.error(`mishap: ${error.message}`);
    process.exitCode = 1;
  }
}
