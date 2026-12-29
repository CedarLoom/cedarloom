import {
  PROVIDERS,
  REPO_NAME,
  TERMINAL_OUTCOMES,
  executable
} from "./HAMG266I.mjs";
import {
  HOSTS,
  LOCK_FOLDER
} from "./RW6HHC7D.mjs";
import {
  ownerFiles,
  ownerFolders,
  stateFolder,
  userFolder
} from "./IVGHOCES.mjs";
import {
  RECHECKS,
  RISKS,
  rankOf
} from "./GSE6EHR3.mjs";

// node_modules/@cedarloom/config/src/values.mjs
var Refused = class extends Error {
  file;
  constructor(message, file) {
    super(message);
    this.file = file;
  }
};
var codeOf = (error) => error instanceof Error && "code" in error ? String(error.code) : void 0;
var isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
var entries = (o) => Object.entries(o).filter(([k]) => !k.startsWith("//"));
var shown = (key) => key.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?");
function unknownKeys(value, path, allowed, ignored) {
  if (!isObject(value)) return [`${path}: must be an object`];
  const unknown = entries(value).filter(([k]) => !allowed.includes(k)).map(([k]) => `${path}.${shown(k)}`);
  if (ignored) {
    for (const at of unknown) ignored.push(at);
    return [];
  }
  return unknown.map((at) => `${at}: unknown key, expected one of ${allowed.join(", ")}`);
}
var isStrings = (v) => Array.isArray(v) && v.every((s) => typeof s === "string" && s.length > 0);
var once = (list) => new Set(list.map((s) => s.toLowerCase())).size === list.length;
var PATH = /^(?!\/)(?!(?:.*\/)?\.{1,2}(?:\/|$))(?!.*\/\/)[^*?\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u;
var isWhole = (v, [min, max]) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
var wholeRule = ([min, max]) => `must be a whole number from ${min} to ${max}`;
var ownerOnly = (value, path, inProject) => inProject && value !== void 0 ? [`${path}: set it in the user or local config`] : [];
var oneOf = (value, list, path) => value !== void 0 && !list.includes(value) ? [`${path}: must be one of ${list.join(", ")}`] : [];
var COMMAND = /^(?=.*\S)[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,1000}$/u;
var GLOB = /^(?!\/)(?!.*\/$)(?!(?:.*\/)?\.{1,2}(?:\/|$))(?!.*\/\/)[^\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u;
var valueAt = (settings, keys) => keys.reduce((o, k) => isObject(o) ? o[k] : void 0, settings);
var valuesIn = (layers, keys) => layers.flatMap(({ settings }) => {
  const value = valueAt(settings, keys);
  return value === void 0 ? [] : [value];
});
var lastOf = (layers, keys, fallback) => valuesIn(layers, keys).at(-1) ?? fallback;
var addedUp = (layers, keys) => [...new Set(valuesIn(layers, keys).flat())];
var setsField = (value) => isObject(value) ? Object.values(value).some(setsField) : value !== void 0;
var RULE = /* @__PURE__ */ Symbol("rule");
var OWN_RULE = /* @__PURE__ */ Symbol("own rule");
var IN_CODE = /* @__PURE__ */ Symbol("in code");
var ruled = (rule, form) => ({ ...form, [RULE]: rule });
var ownRule = (rule, form) => ({ ...form, [OWN_RULE]: rule });
var inCode = (why, form) => ({ ...form, [IN_CODE]: why });
var named = (title, form) => ({ title, ...form });
var bool = (description, value) => ({ type: "boolean", ...value === void 0 ? {} : { default: value }, description });
var whole = ([minimum, maximum], description, value) => ({ type: "integer", minimum, maximum, ...value === void 0 ? {} : { default: value }, description });
var pattern = (re, description) => ({ type: "string", pattern: re.source, description });
var strings = { type: "string", minLength: 1 };
var fields = (properties, description) => ({ type: "object", additionalProperties: false, patternProperties: { "^//": {} }, properties, description });
var keyed = (key, form, description) => ({ type: "object", additionalProperties: false, patternProperties: { "^//": {}, [key.source]: form }, description });
var ABSOLUTE = /^\//;
var REPOSITORY = REPO_NAME;

// node_modules/@cedarloom/config/src/files.mjs
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync } from "node:fs";
import { join } from "node:path";
var userFile = (env) => join(userFolder(env), "cedarloom.json");
function projectFolder(top, name) {
  for (const folder of [join(top, ".cedarloom"), join(top, ".cedarloom", name)]) {
    try {
      if (!lstatSync(folder).isDirectory()) throw new Error(`${folder} is no folder but a link or a file`);
    } catch (e) {
      if (codeOf(e) !== "ENOENT") throw e;
    }
  }
  return join(top, ".cedarloom", name);
}
function plainFile(file) {
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (e) {
    if (codeOf(e) === "ENOENT") return null;
    if (codeOf(e) === "ELOOP") throw new Error(`${file} is a link or no plain file`);
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new Error(`${file} is a link or no plain file`);
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}
var MAX_FILE = 1e6;
var FileRefused = class extends Refused {
  reason;
  constructor(path, reason) {
    super(`${path}: ${reason === "link" ? "is a link" : `is no regular file of at most ${MAX_FILE} bytes`}`);
    this.reason = reason;
  }
};
function readFile(path, { link: link2 = true } = {}) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (link2 ? 0 : constants.O_NOFOLLOW ?? 0));
  } catch (e) {
    if (!link2 && codeOf(e) === "ELOOP") throw new FileRefused(path, "link");
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new FileRefused(path, "kind");
    const buffer = Buffer.alloc(MAX_FILE + 1);
    let size = 0;
    for (let read2 = 1; read2 > 0 && size < buffer.length; size += read2) read2 = readSync(fd, buffer, size, buffer.length - size, null);
    if (size > MAX_FILE) throw new FileRefused(path, "size");
    return buffer.toString("utf8", 0, size);
  } finally {
    closeSync(fd);
  }
}
var named2 = (path) => path === "-" ? "cedarloom.json" : path;
function readJson(path, given) {
  let text;
  try {
    text = given ?? (path === "-" ? readFileSync(0, "utf8") : readFile(path));
  } catch (error) {
    if (error instanceof Refused) throw error;
    if (codeOf(error) === "ENOENT") return void 0;
    throw new Refused(`${named2(path)}: cannot be read: ${codeOf(error) ?? error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    const at = /at position \d+(?: \(line \d+ column \d+\))?/.exec(error.message)?.[0];
    throw new Refused(`${named2(path)}: not valid JSON${at ? ` ${at}` : ""}`);
  }
}

// node_modules/@cedarloom/shared/src/fold.mjs
var fold = (text) => text.normalize("NFKC").toLowerCase().toUpperCase().toLowerCase();
var diskFold = (path) => process.platform === "linux" ? path : fold(path);

// node_modules/@cedarloom/config/src/guard-rules/azure.mjs
var azure = {
  "azure-merge": { kind: "check" },
  "azure-release": { kind: "both", action: "release" },
  "azure-dispatch": { kind: "both", action: "dispatch" },
  "azure-admin": { kind: "both" },
  "azure-token": { kind: "both" },
  "azure-removal": { kind: "check", action: "removals" },
  "azure-body": { kind: "check", action: "removals" },
  "azure-owner-label": { kind: "check" },
  "azure-unread": { kind: "check" }
};

// node_modules/@cedarloom/config/src/guard-rules/cedarloom.mjs
var cedarloom = {
  "cedarloom-merge": { kind: "check" },
  "guard-settings": { kind: "pattern", locked: true },
  "cedarloom-app": { kind: "pattern", locked: true },
  "cedarloom-owner-settings": { kind: "check" },
  "cedarloom-config-edit": { kind: "check", action: "configEdits" },
  "cedarloom-model": { kind: "check" },
  "cedarloom-tell": { kind: "check" },
  "cedarloom-retry": { kind: "pattern" },
  "cedarloom-ext-approve": { kind: "pattern" },
  "cedarloom-ext-run": { kind: "check" },
  "agent-sign-in": { kind: "pattern" },
  "cedarloom-ready": { kind: "check", action: "ready" },
  "cedarloom-owner-label": { kind: "check" },
  "cedarloom-host-call": { kind: "check" },
  "cedarloom-plan-unread": { kind: "check" }
};

// node_modules/@cedarloom/config/src/guard-rules/general.mjs
var general = {
  "shell-budget": { kind: "check", locked: true },
  "shell-unread": { kind: "check" },
  "api-path-unread": { kind: "check" },
  "graphql-unread": { kind: "check" },
  "comment-unmarked": { kind: "check" },
  "guard-error": { kind: "check", locked: true },
  "guard-files": { kind: "both", locked: true },
  "guard-switch": { kind: "check", locked: true },
  "guard-path": { kind: "check", locked: true },
  "guard-shell": { kind: "check", locked: true },
  "owner-files": { kind: "both" },
  "mcp-unclassified": { kind: "check", answer: "allow" }
};

// node_modules/@cedarloom/config/src/guard-rules/git.mjs
var git = {
  "git-alias-unread": { kind: "check" },
  "git-credentials": { kind: "pattern" },
  "git-tag-push": { kind: "check", action: "release" },
  // A push that may hold a tag, where the guard cannot tell (packages/guard/src/git-push.mts): it passes as a release does.
  "git-push-unread": { kind: "check", action: "release" }
};

// node_modules/@cedarloom/config/src/guard-rules/gitea.mjs
var gitea = {
  "gitea-merge": { kind: "both" },
  "gitea-release": { kind: "both", action: "release" },
  "gitea-dispatch": { kind: "pattern", action: "dispatch" },
  "gitea-admin": { kind: "both" },
  "gitea-token": { kind: "both" },
  "gitea-removal": { kind: "both", action: "removals" },
  "gitea-body": { kind: "check", action: "removals" },
  "gitea-owner-label": { kind: "check" }
};

// node_modules/@cedarloom/config/src/guard-rules/github.mjs
var github = {
  "github-merge": { kind: "both" },
  "github-release": { kind: "both", action: "release" },
  "github-dispatch": { kind: "check", action: "dispatch" },
  "github-admin": { kind: "both" },
  "github-token": { kind: "both" },
  "github-removal": { kind: "check", action: "removals" },
  "github-body": { kind: "check", action: "removals" },
  "github-owner-label": { kind: "check" },
  "github-ready": { kind: "check", action: "ready" }
};

// node_modules/@cedarloom/config/src/guard-rules/gitlab.mjs
var gitlab = {
  "gitlab-merge": { kind: "both" },
  "gitlab-release": { kind: "both", action: "release" },
  "gitlab-dispatch": { kind: "both", action: "dispatch" },
  "gitlab-admin": { kind: "both" },
  "gitlab-token": { kind: "both" },
  "gitlab-removal": { kind: "check", action: "removals" },
  "gitlab-body": { kind: "check", action: "removals" },
  "gitlab-owner-label": { kind: "check" },
  "gitlab-unread": { kind: "check" }
};

// node_modules/@cedarloom/config/src/guard-rules/jira.mjs
var jira = {
  "jira-admin": { kind: "pattern" },
  "jira-token": { kind: "pattern" },
  "jira-removal": { kind: "check", action: "removals" },
  "jira-body": { kind: "check", action: "removals" },
  "jira-owner-label": { kind: "check" }
};

// node_modules/@cedarloom/config/src/guard-rules/linear.mjs
var linear = {
  "linear-admin": { kind: "both" },
  "linear-removal": { kind: "both", action: "removals" },
  "linear-body": { kind: "pattern", action: "removals" },
  "linear-owner-label": { kind: "both" }
};

// node_modules/@cedarloom/config/src/guard-rules.mjs
var PROVIDER_RULES = { general, git, cedarloom, github, gitlab, gitea, azure, jira, linear };
var RULES = { ...general, ...git, ...cedarloom, ...github, ...gitlab, ...gitea, ...azure, ...jira, ...linear };
var passedBy = (id) => {
  const { action } = RULES[id];
  return action === "ready" ? void 0 : action;
};
var RULE_ACTIONS = ["refuse", "ask", "allow"];
var shippedAnswer = (id) => RULES[id].answer ?? "refuse";
function ruleHolds(rules, id) {
  const { enabled, action = shippedAnswer(id), reason, layers } = (RULES[id].locked ? void 0 : rules[id]) ?? { layers: {} };
  const off = enabled === false;
  return { answer: off ? "off" : action, layer: (off ? layers.enabled : layers.action ?? layers.enabled) ?? "default", reason: reason ?? null };
}
var isOwn = (id) => id.startsWith("custom-");
var OWNER_DOES = "The owner does this themselves.";
var SHARED = {
  merge: { description: "a merge outside the merge path", reason: OWNER_DOES },
  release: { description: "a release", reason: "Ask the owner: they release or tag themselves, or set autonomy.actions.release to notify or allow in the user config." },
  dispatch: { description: "a workflow or pipeline run", reason: "Ask the owner: they start the run themselves, list the workflow in dispatchWorkflows, or set autonomy.actions.dispatch to notify or allow in the user config." },
  ownerLabel: { description: "a change that sets an owner's label", reason: "Only the owner sets the removalOk, planAccepted and uncapped labels of the CedarLoom config and the labels of its model, effort and vendor prefixes, and lowers a task's risk class: a session may add a risk label, of which the highest counts, and remove none. A new issue's labels go in `gh issue create --label` or `-f 'labels[]=<name>'` fields: a body from `--input` or a labels field from a file may hide one, so it is refused too." },
  ready: { description: "an addition of the ready label, which starts work on an issue", reason: "Ask the owner: they add the ready label, or set autonomy.actions.ready to notify or allow in the user config for the issue's risk class (its highest risk label, critical without one), its repository and its labels; a new issue counts as critical." },
  ownerDoes: OWNER_DOES
};

// node_modules/@cedarloom/config/src/guard-names.mjs
var OVER = new Error("over budget");
var holds = () => true;
var holding = (which) => {
  holds = (id) => RULES[id].locked === true || which(id);
};
var passing = () => false;
var held = (id, thing) => holds(id) && !passing(id, thing);
function judgedBy(which, judge) {
  const was = holds;
  holds = which;
  try {
    return judge();
  } finally {
    holds = was;
  }
}
var everyHeld = (judge) => judgedBy(() => true, judge);
var onlyHeld = (rule, judge) => judgedBy((id) => id === rule, judge);
function passingFor(pass, judge) {
  const was = passing;
  passing = pass;
  try {
    return judge();
  } finally {
    passing = was;
  }
}
var read = () => false;
var watchedBy = (watches) => {
  read = watches;
};
var isWatched = (target2) => read(target2);
var approving = false;
var watcherApproves = (approves) => {
  approving = approves;
};
var approvalsHeld = () => approving;
var edits = null;
var heldEdit = (edit) => edits === null || edits.push(edit) === 0;
function collectingEdits(into, judge) {
  const was = edits;
  edits = into;
  try {
    return judge();
  } finally {
    edits = was;
  }
}
var FILLED = "\0";
var SPLIT = "";
var shown2 = (text) => text.replaceAll(FILLED, "").replaceAll(SPLIT, "");
var GNU = /^g(?=(?:env|nohup|time|nice|stdbuf|timeout|xargs|find|parallel|chmod|chown|chgrp|mv|rm|rmdir|unlink|cp|ln|install|tee|touch|truncate|dd|patch|shred|sed)$)/;
var program = (word2) => fold(shown2(word2).split(/[/\\]/).pop() ?? "").replace(/\.exe$/, "").replace(GNU, "");
var methodOverride = (header) => /^\s*x-(?:http-method(?:-override)?|method-override)\s*:\s*(.*)$/is.exec(header)?.[1]?.trim().toUpperCase() ?? null;
var withOverride = (requests, overrides) => [...requests, ...[...new Set(overrides)].flatMap((method) => requests.filter((r) => r.method !== method).map((r) => ({ ...r, method })))];
var headerMethods = (args) => args.flatMap((a, i) => /^(?:-H|--header)$/.test(a) ? [args[i + 1] ?? ""] : /^(?:-H|--header=)(.+)$/s.exec(a)?.slice(1) ?? []).map(methodOverride).filter((m) => m !== null);
var fill = (text) => /[$`]/.test(text) || text.includes(FILLED);
var filledWrite = (method, path) => fill(method) || method !== "GET" && method !== "HEAD" && (fill(path.split("?")[0] ?? "") || path.includes(FILLED));
var RUNNERS = /* @__PURE__ */ new Set(["node", "tsx", "npx", "bunx", "pnpm", "npm", "yarn", "bun", "deno"]);
var SCRIPT_EXTENSIONS = [".mts", ".mjs", ".js"];
var CLI_FILES = /* @__PURE__ */ new Set(["cedarloom", ...SCRIPT_EXTENSIONS.map((e) => `cedarloom${e}`)]);
var CLI_PACKAGE = /^@cedarloom\/cli(@|$)/i;
var SCRIPTS = { ext: ["ext"], backlog: ["backlog", "src", "watcher", "packages"], flow: ["flows", "src", "flow", "packages"], issue: ["issue", "tracker", "src", "providers", "packages"] };
function scriptCommand(word2) {
  const name = program(word2), end = SCRIPT_EXTENSIONS.find((e) => name.endsWith(e));
  if (!end) return void 0;
  const folders = shown2(word2).split(/[/\\]/).slice(0, -1).filter((f) => f && f !== ".").toReversed();
  const open3 = folders.findIndex((f) => f === ".." || fill(f));
  return Object.entries(SCRIPTS).find(([, [file, ...up]]) => file === name.slice(0, -end.length) && up.every((f, k) => open3 >= 0 && k >= open3 || f === fold(folders[k] ?? "")))?.[0];
}

// node_modules/@cedarloom/guard/src/read-shell.mjs
import { accessSync, constants as constants2, statSync } from "node:fs";
import { resolve } from "node:path";
var UNREAD = new Error("a shell form this does not read");
var unread = () => {
  throw UNREAD;
};
var DEEPEST = 50;
var MOST_COMMANDS = 1e3;
var NAMED = new Set("- . : [ [[ ]] { } ! alarm alias always autoload bg bind bindkey break builtin bye caller case cd chdir command compadd comparguments compcall compctl compdescribe compfiles compgen compgroups complete compopt compound compquote compset comptags comptry compvalues continue coproc declare dirs disable disown do done echo echotc echoti elif else emulate enable end enum esac eval exec exit export false fc fg fi float for foreach function functions getln getopts global hash help hist history if in integer jobs kill let limit local log login logout mapfile nameref namespace newgrp nocorrect noglob popd print printf private pushd pushln pwd r read readarray readonly rehash repeat return sched select set setopt shift shopt source stop strftime suspend syserror sysopen sysread sysseek syswrite test then time times trap true ttyctl type typeset ulimit umask unalias unfunction unhash unlimit unset unsetopt until vared vmap vpath wait whence where which while zcompile zformat zle zmodload zparseopts zregexparse zselect zstat zstyle zsystem ztie zuntie".split(" "));
var SETS_NOTHING = /* @__PURE__ */ new Set([":", "[", "break", "continue", "echo", "exit", "false", "kill", "pwd", "return", "test", "true", "type", "umask", "which"]);
var BINARY = /^(?:==?|!=|[<>]|-(?:eq|ne|lt|le|gt|ge|nt|ot|ef|a|o))$/;
var SHELLS_OWN = new Set("_ aliases argv builtins cdpath commands dirstack fignore fpath funcstack functions histchars history historywords jobdirs jobstates jobtexts keymaps mailpath manpath match mbegin mend module_path modules nameddirs options parameters patchars path pipestatus prompt psvar reply reswords saliases galiases signals status termcap terminfo userdirs usergroups watch widgets zsh_eval_context zsh_scheduled_events ARGC ARGV0 CDPATH COLUMNS COMPREPLY CPUTYPE DIRSTACK EGID EPOCHREALTIME EPOCHSECONDS ERRNO EUID FIGNORE FPATH FUNCNAME FUNCNEST GID GROUPS HISTCHARS HISTCMD HISTSIZE HOME IFS KEYTIMEOUT LINENO LINES LISTMAX LOGCHECK MAILCHECK MAILPATH MANPATH MAPFILE MATCH MBEGIN MEND MODULE_PATH OLDPWD OPTARG OPTERR OPTIND PATH PIPESTATUS PPID PROMPT PROMPT2 PROMPT3 PROMPT4 PS1 PS2 PS3 PS4 PSVAR PWD RANDOM READLINE_LINE READLINE_POINT REPLY RPROMPT RPROMPT2 RPS1 RPS2 SAVEHIST SECONDS SHELLOPTS SHLVL SPROMPT SRANDOM TMOUT TRY_BLOCK_ERROR TRY_BLOCK_INTERRUPT TTYIDLE UID USERNAME WATCH".split(" "));
var shellsOwn = (name) => SHELLS_OWN.has(name) || /^(?:BASH|COMP|ZSH|KSH)_/.test(name);
var NAME = /^[A-Za-z_]\w*$/;
var CLOSERS = /* @__PURE__ */ new Map([["if", ["then"]], ["then", ["elif", "else", "fi"]], ["elif", ["then"]], ["else", ["fi"]], ["while", ["do"]], ["until", ["do"]], ["for", ["do"]], ["do", ["done"]], ["{", ["}"]]]);
var OPENS_NEXT = /* @__PURE__ */ new Set(["then", "elif", "else", "do"]);
var ENDS_BLOCK = /* @__PURE__ */ new Set(["fi", "done", "}"]);
var textOf = (word2) => word2 && word2.pieces.every((p) => typeof p === "string") ? word2.pieces.join("") : null;
var enters = (cwd, home2) => (to) => {
  const path = resolve(cwd, home2 !== void 0 && /^~(?=\/|$)/.test(to) ? `${home2}${to.slice(1)}` : to);
  try {
    accessSync(path, constants2.X_OK);
    return !to.startsWith("-") && statSync(path).isDirectory();
  } catch {
    return false;
  }
};
function readShell(command, folder = () => false) {
  if (/[$&|<>;(){`]\\\n|\$\{?\w+\\\n|\0/.test(command)) return null;
  const reading = { statements: [], sets: /* @__PURE__ */ new Map(), uses: [], programs: [], assigned: /* @__PURE__ */ new Map(), loops: [] };
  const frames = [];
  let i = 0;
  let tick = false;
  let commands2 = 0;
  const open3 = (block2) => {
    if (frames.length >= DEEPEST) unread();
    frames.push({ block: block2, ran: /* @__PURE__ */ new Set(), list: /* @__PURE__ */ new Map(), passed: /* @__PURE__ */ new Set(), after: false, skipped: false });
  };
  const loopOf2 = (name) => {
    const loop2 = frames.findLast((f) => f.loop !== void 0 && reading.loops[f.loop].name === name)?.loop;
    return loop2 === void 0 ? {} : { loop: loop2 };
  };
  const allRan = () => new Set(frames.flatMap((f) => [...f.ran, ...f.list.keys()]));
  const set = (name, value, loop2 = false) => {
    if (name === "IFS") unread();
    if (!loop2) reading.assigned.set(name, (reading.assigned.get(name) ?? 0) + 1);
    const was = reading.sets.get(name);
    reading.sets.set(name, value === null || was === null || shellsOwn(name) ? null : [...was ?? [], value]);
  };
  const endList = (frame, background = false) => {
    if (!background) {
      for (const [what, always] of frame.list) if (always) frame.ran.add(what);
    }
    Object.assign(frame, { list: /* @__PURE__ */ new Map(), passed: /* @__PURE__ */ new Set(), after: false, skipped: false });
  };
  function expansion(within2) {
    const rest = command.slice(i);
    if (rest.startsWith("`")) {
      const end = command.indexOf("`", i + 1);
      if (tick || end < 0 || command.slice(i, end).includes("\\")) unread();
      i++;
      list("`");
      return i === end + 1 ? null : unread();
    }
    if (rest.startsWith("$((")) {
      const sum = /^\$\(\([\d\s+*/%()<>-]*\)\)/.exec(rest);
      if (!sum) return unread();
      i += sum[0].length;
      return null;
    }
    if (rest.startsWith("$(")) {
      i += 2;
      list(")");
      return null;
    }
    const plain = /^\$(?:\{([A-Za-z_]\w*)(?::-([\w@%+=:,./-]*))?\}|([A-Za-z_]\w*))/.exec(rest);
    if (plain) {
      const name = plain[1] ?? plain[3];
      const from2 = i;
      i += plain[0].length;
      if (plain[3] !== void 0 && /^(?:\[|:[A-Za-z&])/.test(command.slice(i))) return null;
      if (plain[2] !== void 0 && shellsOwn(name)) return null;
      const ref = { name, sure: allRan().has(`$${name}`), ...loopOf2(name), ...plain[2] === void 0 ? {} : { fallback: plain[2] } };
      if (plain[2] === void 0 && !/[<>]/.test(command[i] ?? "")) reading.uses.push({ ...ref, from: from2, to: i, quoted: within2 });
      return ref;
    }
    if (rest.startsWith("${")) {
      const other = /^\$\{#?[A-Za-z_]\w*(?:\[[@*\d]+\])?(?:[%#/^,][^{}$`'"\\]*|:\+[\w./-]*|:\d+(?::\d+)?)?\}/.exec(rest);
      if (!other) return unread();
      i += other[0].length;
      return null;
    }
    if (/^\$["[=~^+]/.test(rest)) unread();
    i += /^\$[@*#?$!\d-]/.test(rest) ? 2 : 1;
    return /^\$[@*#?$!\d-]/.test(rest) ? null : "$";
  }
  function word2() {
    const start = i;
    if (command[i] === "#") unread();
    const pieces = [];
    let bare = "";
    let plain = true;
    let quoted = false;
    let splits = false;
    let braced2 = false;
    const add = (piece) => {
      if (typeof piece === "string" && typeof pieces.at(-1) === "string") pieces.push(pieces.pop() + piece);
      else pieces.push(piece);
    };
    while (i < command.length) {
      const c = command[i];
      if (/[ \t\n;&|()]/.test(c) || c === "`" && tick) break;
      if (c === "\\" && command[i + 1] === "\n") {
        i += 2;
        continue;
      }
      if (/[<>'"\\$`]/.test(c)) plain = false;
      if (c === "<" || c === ">") {
        if (command[i + 1] !== "(") break;
        i += 2;
        list(")");
        add(null);
      } else if (c === "'" || c === "$" && command[i + 1] === "'") {
        const body = (c === "$" ? /^\$'(?:\\[\s\S]|[^'\\])*'/ : /^'[^']*'/).exec(command.slice(i))?.[0] ?? unread();
        i += body.length;
        add(c === "$" ? null : body.slice(1, -1));
        quoted = true;
      } else if (c === '"') {
        i++;
        add("");
        for (; command[i] !== '"'; ) {
          const d = command[i] ?? unread();
          if (d === "\\") {
            const next = command[i + 1] ?? unread();
            add('"\\$`'.includes(next) ? next : next === "\n" ? "" : `\\${next}`);
            i += 2;
          } else if (d === "$" || d === "`") add(command.startsWith("$'", i) || command.startsWith('$"', i) ? (i++, "$") : expansion(true));
          else {
            add(d);
            i++;
          }
        }
        i++;
        quoted = true;
      } else if (c === "\\") {
        add(command[i + 1] ?? unread());
        i += 2;
        quoted = true;
      } else if (c === "$" || c === "`") {
        add(expansion(false));
        splits = true;
      } else {
        add(c);
        braced2 ||= c === "{";
        if (plain) bare += c;
        i++;
      }
    }
    if (braced2) reading.uses = reading.uses.filter((use) => use.from < start);
    return i === start || !pieces.length && !quoted ? null : { from: start, to: i, pieces, bare, quoted, splits, braced: braced2 };
  }
  function bodies(docs) {
    for (const doc of docs.splice(0)) {
      const start = i;
      for (; ; ) {
        if (i >= command.length) unread();
        const at = i;
        const end = command.indexOf("\n", at) < 0 ? command.length : command.indexOf("\n", at);
        const row = command.slice(at, end);
        i = Math.min(end + 1, command.length);
        if ((doc.strip ? row.replace(/^\t+/, "") : row) === doc.delimiter) {
          Object.assign(doc, { body: command.slice(start, at), from: start });
          i = end;
          break;
        }
        if (!doc.quoted && row.endsWith("\\")) unread();
      }
      if (doc.quoted) {
        if (command[i] === "\n") i++;
        continue;
      }
      const next = i;
      const { length } = reading.uses;
      for (i = start; i < start + doc.body.length; ) {
        if (command[i] === "\\") i += 2;
        else if (command[i] === "`" || command.startsWith("$(", i)) unread();
        else if (command[i] === "$") expansion(true);
        else i++;
      }
      reading.uses.length = length;
      i = next;
      if (command[i] === "\n") i++;
    }
  }
  function list(until) {
    open3(until);
    const depth = frames.length;
    const outer = tick;
    tick = until === "`";
    const docs = [];
    let before = "";
    for (; ; ) {
      const frame = frames.at(-1);
      const { op, pipe, names: names2, compound, sure, negated } = one(docs, before);
      if (!pipe && !frame.skipped && !compound && frames.at(-1) === frame) {
        for (const what of names2) if (!frame.list.get(what)) frame.list.set(what, !frame.after);
      }
      const now = frames.at(-1);
      if (op === "\n" && ["&&", "||", "|"].includes(before) && !names2.length && !compound) continue;
      if (op === "&&") {
        now.after ||= !sure;
        if (!pipe && !now.skipped && !compound && !negated) {
          for (const what of names2) if (!what.startsWith("$")) now.passed.add(Number(what));
        }
      } else if (op === "||") {
        now.skipped = true;
        now.passed.clear();
        for (const [what, always] of now.list) if (!always) now.list.delete(what);
      } else if (op !== "|" && op !== "open") endList(now, op === "&");
      if (op === until) {
        if (frames.length !== depth || docs.length) unread();
        frames.pop();
        tick = outer;
        return;
      }
      if (["", ")", "`"].includes(op)) unread();
      before = op;
    }
  }
  function one(docs, before) {
    if (++commands2 > MOST_COMMANDS) unread();
    const words = [];
    const redirects2 = [];
    const given = [];
    let block2 = false;
    let test = false;
    let timed = false;
    let negated = false;
    const statement = { args: words, words: [], redirects: redirects2, before: new Set([...allRan()].filter((k) => !k.startsWith("$")).map(Number)), passed: new Set(frames.flatMap((f) => [...f.passed])) };
    const finish = (op) => {
      const names2 = [];
      const pipe = op === "|" || before === "|";
      if (test) unread();
      if (block2 && (words.length || given.length)) unread();
      const steady = redirects2.every((r) => r.to === "/dev/null");
      const assigned = words.length ? run2(words, given.map((g) => g.name)) : given.map(({ name: name2, value }) => {
        set(name2, value);
        return `$${name2}`;
      });
      if (steady) names2.push(...assigned);
      if (words.length || redirects2.length) {
        statement.words = words.map(textOf);
        reading.statements.push(statement);
        names2.push(String(reading.statements.length - 1));
      }
      const [name, to] = statement.words;
      const sure = !negated && name === "cd" && words.length === 2 && reading.statements[0] === statement && !redirects2.length && !reading.sets.has("HOME") && typeof to === "string" && (words[1].bare === to || !to.startsWith("~")) && folder(to);
      return { op, pipe, names: names2, compound: block2, sure, negated };
    };
    for (; ; ) {
      const c = command[i];
      if (c === void 0) return finish("");
      if (c === " " || c === "	") {
        i++;
        continue;
      }
      if (c === "\\" && command[i + 1] === "\n") {
        i += 2;
        continue;
      }
      if (c === "#") {
        const end = command.indexOf("\n", i);
        i = end < 0 ? command.length : end;
        continue;
      }
      if (test && /^(?:&&|\|\||[<>])/.test(command.slice(i))) {
        i += /[<>]/.test(c) ? 1 : 2;
        continue;
      }
      const arrow = /^(?:&>>?|(\d*)(<<<|<<-?|<>|<&|>>|>&|>\||<(?!\()|>(?!\()))/.exec(command.slice(i));
      if (arrow) {
        i += arrow[0].length;
        const op2 = arrow[2] ?? ">";
        if (/^[!&|]/.test(command.slice(i))) unread();
        while (/[ \t]/.test(command[i] ?? "")) i++;
        const to = word2() ?? unread();
        const text2 = textOf(to);
        if (/^<<-?$/.test(op2)) {
          if (text2 === null || !/^[\w.-]+$/.test(text2) || to.pieces.length !== 1) return unread();
          const doc = { delimiter: text2, strip: op2 === "<<-", quoted: to.quoted, body: "", from: 0 };
          docs.push(doc);
          redirects2.push({ fd: arrow[1] ?? "", op: "<<", to: null, doc });
        } else redirects2.push({ fd: arrow[1] ?? "", op: op2, to: text2 });
        continue;
      }
      const op = /^(?:&&|\|\||\|&|[;&|\n)])/.exec(command.slice(i))?.[0] ?? (tick && c === "`" ? c : void 0);
      if (op) {
        i += op.length;
        if ((op === ";" || op === "&") && /^[;&|!]/.test(command.slice(i))) unread();
        if (op === "\n") bodies(docs);
        return finish(op === "|&" ? "|" : op);
      }
      if (c === "(") {
        if (words.length || block2 || command[i + 1] === "(") unread();
        const array = given.at(-1);
        if (array && command[i - 1] !== "=") unread();
        if (array) array.value = null;
        i++;
        list(")");
        if (!array) block2 = true;
        continue;
      }
      const w = word2() ?? unread();
      if (w.braced && /[<>]/.test(command[i] ?? "")) unread();
      const text = textOf(w);
      if (test) {
        if (text === "]]" && !w.quoted) {
          test = false;
          words.push(w);
        } else if (text === null ? w.pieces.some((p) => typeof p === "string" && p.includes("=")) : /[\w\]]=|^-(?:eq|ne|lt|le|gt|ge|v|t)$/.test(text)) unread();
        continue;
      }
      if (block2) unread();
      if (!words.length) {
        if (!w.quoted && !given.length && text !== null) {
          if (text === "!") {
            negated = true;
            continue;
          }
          if (text === "time") {
            timed = true;
            continue;
          }
          const last = frames.at(-1);
          if (CLOSERS.get(last.block)?.includes(text)) {
            frames.pop();
            if (!OPENS_NEXT.has(text)) {
              block2 = true;
              continue;
            }
            open3(text);
            if (last.block === "for") Object.assign(frames.at(-1), { ran: last.ran, loop: last.loop });
            return { op: "open", pipe: false, names: [], compound: true };
          }
          if (text === "for") {
            loop();
            return { op: ";", pipe: false, names: [], compound: true };
          }
          if (OPENS_NEXT.has(text) || ENDS_BLOCK.has(text)) unread();
          if (CLOSERS.has(text)) {
            open3(text);
            return { op: "open", pipe: false, names: [], compound: true };
          }
          if (text === "[[") {
            test = true;
            words.push(w);
            continue;
          }
        }
        const assigned = /^([A-Za-z_]\w*)(\+?=|\[)/.exec(w.bare);
        if (assigned) {
          if (assigned[2] === "[" || timed) unread();
          given.push({ name: assigned[1], value: assigned[2] === "=" ? { ...w, splits: false, pieces: [w.pieces[0].slice(assigned[0].length), ...w.pieces.slice(1)] } : null });
          continue;
        }
      }
      words.push(w);
    }
  }
  function loop() {
    const blank = () => {
      while (/[ \t]/.test(command[i] ?? "")) i++;
    };
    blank();
    const name = textOf(word2() ?? unread());
    blank();
    if (name === null || !NAME.test(name) || textOf(word2() ?? unread()) !== "in") return unread();
    const words = [];
    if (loopOf2(name).loop !== void 0) set(name, null);
    for (blank(); !/[;\n]/.test(command[i] ?? unread()); blank()) {
      words.push(word2() ?? unread());
      set(name, words.at(-1), true);
    }
    if (command[i + 1] === ";" || !words.length) unread();
    i++;
    open3("for");
    frames.at(-1).loop = reading.loops.push({ name, words }) - 1;
    frames.at(-1).list.set(`$${name}`, true);
    while (/[ \t\n]/.test(command[i] ?? "")) i++;
  }
  function run2([program2, ...args], prefixed) {
    const name = textOf(program2);
    const texts = args.map(textOf);
    for (const n of prefixed) if (n !== "IFS" || name !== "read") set(n, null);
    if (program2.braced) unread();
    if (name === null) {
      reading.programs.push(program2);
      return [];
    }
    if (!/^(?:[:[]|\[\[|(?!-)[\w@%+,.~-]*\w)$/.test(name) && !/\/[^/]*[^/.]$/.test(name)) unread();
    if (!NAMED.has(name) || name === "[[") return [];
    if (SETS_NOTHING.has(name)) return (/^(?:break|continue|exit|return)$/.test(name) ? texts.every((t) => /^\d+$/.test(t ?? "")) : !/^(?:\[|test)$/.test(name) || texts.every((t, k) => t === null ? BINARY.test(texts[k + 1] ?? "") || texts[k + 1] === ")" || k + (name === "[" ? 2 : 1) >= texts.length && (k > 0 || !args[k].splits) : t !== "-t" && t !== "-v")) ? [] : unread();
    if (args.some((w) => w.braced)) unread();
    const own = (n) => NAME.test(n) ? n : unread();
    if (name === "command" || name === "exec") {
      if (args.length && !/^-[vV]$/.test(texts[0] ?? "") && (NAMED.has(texts[0] ?? "-") || !/^[\w./~]/.test(texts[0]))) unread();
    } else if (name === "read" || name === "unset") {
      for (const t of texts) if (t !== (name === "read" ? "-r" : "-v")) set(own(t ?? unread()), null);
    } else if ((name === "export" || name === "readonly") && program2.bare === name) {
      const done = [];
      for (const w of args) {
        const [first, ...tail] = w.pieces;
        const [, n = "", op, value = ""] = /^(\w+)(?:(\+?=)([\s\S]*))?$/.exec(typeof first === "string" ? first : unread()) ?? [];
        if (!op) {
          if (tail.length) unread();
          own(n);
        } else {
          set(own(n), op === "=" && !w.splits ? { ...w, pieces: [value, ...tail] } : null);
          if (w.splits && w.pieces.some((p) => p === null || typeof p === "object" && (p.fallback !== void 0 || !["HOME", "PATH"].includes(p.name) || reading.sets.has(p.name)))) unread();
          done.push(`$${n}`);
        }
      }
      return done;
    } else if (name === "printf") {
      if (!/^(?:[^%-]|%(?:-?\d*[sbq]|%))(?:[^%]|%(?:-?\d*[sbq]|%))*$/.test(texts[0] ?? "-")) unread();
    } else if (name === "wait") {
      if (args.some((w) => !/^"?\$!"?$/.test(command.slice(w.from, w.to)))) unread();
    } else if (name === "cd" || name === "pushd" || name === "popd") for (const n of ["PWD", "OLDPWD"]) set(n, null);
    else if (name !== "set" || !texts.every((t) => /^(?:[-+][euxvfC]*o?|pipefail|errexit|nounset|xtrace)$/.test(t ?? ""))) unread();
    return [];
  }
  try {
    list("");
  } catch (error) {
    if (error !== UNREAD) throw error;
    return null;
  }
  return reading;
}

// node_modules/@cedarloom/guard/src/unwrap.mjs
var WRAPPERS = new Map(Object.entries({
  // Read letter by letter (VALUED).
  env: /* @__PURE__ */ new Set(),
  sudo: /* @__PURE__ */ new Set(),
  command: /* @__PURE__ */ new Set(),
  exec: /* @__PURE__ */ new Set(["-a"]),
  builtin: /* @__PURE__ */ new Set(),
  nohup: /* @__PURE__ */ new Set(),
  time: /* @__PURE__ */ new Set(["-f", "-o"]),
  nice: /* @__PURE__ */ new Set(["-n"]),
  stdbuf: /* @__PURE__ */ new Set(["-i", "-o", "-e"]),
  watch: /* @__PURE__ */ new Set(["-n", "--interval"]),
  timeout: /* @__PURE__ */ new Set(["-s", "--signal", "-k", "--kill-after"]),
  // xargs' short options are read letter by letter (xargsOption).
  xargs: /* @__PURE__ */ new Set(["--max-args", "--max-lines", "--max-procs", "--max-chars", "--delimiter", "--eof", "--arg-file", "--process-slot-var"]),
  caffeinate: /* @__PURE__ */ new Set(["-t", "-w"]),
  setsid: /* @__PURE__ */ new Set(),
  noglob: /* @__PURE__ */ new Set(),
  nocorrect: /* @__PURE__ */ new Set(),
  arch: /* @__PURE__ */ new Set(["-arch", "-d", "-e"]),
  // flock and script run the command after a file word (flock's lock, script's typescript), or a -c line.
  flock: /* @__PURE__ */ new Set(["-w", "--wait", "--timeout", "-E", "--conflict-exit-code"]),
  script: /* @__PURE__ */ new Set(["-t", "-T", "-E", "--echo", "-I", "--log-in", "-O", "--log-out", "-B", "--log-io", "--log-timing", "-m", "--logging-format", "-o", "--output-limit"])
}));
var IN_FOLDER = "in";
var VALUED = {
  env: { C: "folder", "--chdir": "folder", S: "line", "--split-string": "line", u: "other", "--unset": "other", a: "other", "--argv0": "other", P: "other", L: "other", U: "other" },
  sudo: { D: "folder", "--chdir": "folder", ...Object.fromEntries(["C", "g", "h", "p", "R", "r", "T", "t", "U", "u", "--chroot", "--close-from", "--command-timeout", "--group", "--host", "--other-user", "--prompt", "--role", "--type", "--user"].map((name) => [name, "other"])) }
};
function option(word2, next, valued) {
  const read2 = (is, given) => is && given === void 0 ? { take: 2, is, value: next ?? "" } : { take: 1, is, value: given ?? "" };
  if (word2.startsWith("--")) {
    const [written4 = "", given] = word2.split(/=(.*)/s);
    return read2(valued[written4] ?? (written4.length > 2 ? valued[Object.keys(valued).find((name) => name.startsWith(written4)) ?? ""] : void 0), given);
  }
  for (let k = 1; word2.startsWith("-") && k < word2.length; k++) if (valued[word2[k]]) return read2(valued[word2[k]], word2.slice(k + 1) || void 0);
  return read2(void 0, void 0);
}
var RUN_FILL = `$${SPLIT}`;
var XARGS_SWITCHES = /* @__PURE__ */ new Set(["--null", "--no-run-if-empty", "--verbose", "--interactive", "--open-tty", "--exit", "--show-limits", "--help", "--version"]);
function xargsOption(word2, next) {
  if (word2.startsWith("--")) {
    const [written4 = "", value] = word2.split(/=(.*)/s);
    const named3 = (names2) => [...names2].filter((n) => n.startsWith(written4));
    const values2 = named3(WRAPPERS.get("xargs"));
    const switches = named3(XARGS_SWITCHES);
    if ("--replace".startsWith(written4) && written4.length > 3 && !values2.length && !switches.length) return { take: 1, replace: value || "{}" };
    return { take: values2.length && value === void 0 ? 2 : 1 };
  }
  for (let k = 1; k < word2.length; k++) {
    const letter = word2[k];
    const rest = word2.slice(k + 1);
    if (letter === "i") return { take: 1, replace: rest || "{}" };
    if ("el".includes(letter)) return { take: 1 };
    if ("IJ".includes(letter)) return rest ? { take: 1, replace: rest } : { take: 2, replace: next ?? "" };
    if ("adELnPsRS".includes(letter)) return { take: rest ? 1 : 2 };
  }
  return { take: 1 };
}
var DASH_C_VALUES = { script: "EIOBTmot", flock: "wE" };
function dashC(name, word2, next) {
  const long = /^--command(?:=(.*))?$/s.exec(word2);
  if (long) return long[1] ?? next ?? "";
  if (!/^-[^-]/.test(word2)) return null;
  for (let k = 1; k < word2.length; k++) {
    if (word2[k] === "c") return word2.slice(k + 1) || (next ?? "");
    if (DASH_C_VALUES[name]?.includes(word2[k])) return null;
  }
  return null;
}
var KEYWORDS = /* @__PURE__ */ new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{", "}"]);
var ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
var filled = (word2) => /[$`]/.test(word2) || word2.includes(FILLED) || word2.includes(SPLIT);
function unwrap(words, folders = []) {
  let i = 0;
  let replace = null;
  let xargs = false;
  const filledIn = (rest) => !xargs || !rest.length ? rest : replace === null ? [...rest, RUN_FILL] : rest.map((w) => w.includes(replace) ? w.replaceAll(replace, "$") + SPLIT : w);
  while (i < words.length) {
    const word2 = words[i] ?? "";
    const name = program(word2);
    const takes2 = WRAPPERS.get(name), valued = VALUED[name];
    if (ASSIGNMENT.test(word2) || KEYWORDS.has(word2)) i++;
    else if (takes2) {
      i++;
      while (i < words.length && ((words[i] ?? "").startsWith("-") || valued && ASSIGNMENT.test(words[i] ?? "") || name === "timeout" && /^\d/.test(words[i] ?? ""))) {
        if (words[i] === "--") {
          i++;
          break;
        }
        if (valued) {
          const { take: take2, is, value } = option(words[i] ?? "", words[i + 1], valued);
          i += take2;
          if (is === "folder") folders.push(value);
          if (is === "line") return ["env", value, ...words.slice(i)].join(" ");
          continue;
        }
        const line = name === "flock" || name === "script" ? dashC(name, words[i] ?? "", words[i + 1]) : null;
        if (line !== null) return line;
        if (name === "xargs") {
          const option2 = xargsOption(words[i] ?? "", words[i + 1]);
          if (option2.replace !== void 0) replace = option2.replace;
          i += option2.take;
          continue;
        }
        if (takes2.has(words[i] ?? "")) i++;
        i++;
      }
      if (name === "xargs") xargs = true;
      if (name === "watch") return words.slice(i).join(" ");
      if (name === "flock" || name === "script") {
        i++;
        const line = dashC(name, words[i] ?? "", words[i + 1]);
        if (line !== null) return line;
      }
    } else break;
  }
  return filledIn(words.slice(i));
}

// node_modules/@cedarloom/guard/src/reads.mjs
var READERS = /* @__PURE__ */ new Set(["cat", "head", "tail", "less", "more", "grep", "egrep", "rg", "wc", "ls", "stat", "file", "jq", "diff", "cmp", "shasum", "sha256sum", "md5", "md5sum", "test", "[", "realpath", "readlink", "dirname", "basename", "echo", "printf", "cd", "true", "false", IN_FOLDER]);
var GIT_READS = /* @__PURE__ */ new Set(["diff", "log", "show", "status", "blame", "grep", "ls-files"]);
var reads = (words) => READERS.has(program(words[0] ?? "")) || program(words[0] ?? "") === "git" && GIT_READS.has(words.slice(1).find((w) => !w.startsWith("-")) ?? "") && !words.some((w) => w.startsWith("--output"));
var PLAIN = /^(?:[\w \t\n.,:/@%+=~&;|*-]|> ?(?:\/dev\/null|&[12])(?![^\s;|&])|'[^']*'|"[^"$`\\]*")*$/;
var ONLY_READ = /* @__PURE__ */ new Set(["cat", "head", "tail", "wc", "ls", "grep", "cd", "echo", "true", "cut", "tr", "du", "jq"]);
var FIND_TESTS = /^-(?:i?name|i?path|type|(?:max|min)depth|size|mtime|newer|empty|not|o|prune|print0?)$/;
var READS_WITH = {
  sort: (args) => args.every((w) => /^-[bdfghnruV]+$/.test(w)),
  uniq: (args) => args.every((w) => /^-[cdiu]+$/.test(w)),
  sed: ([quiet, script = "", ...files]) => quiet === "-n" && /^[\d,;$p]+$/.test(script) && !files.some((w) => w.startsWith("-")),
  find: (args) => args.every((w) => !w.startsWith("-") || FIND_TESTS.test(w)),
  rg: (args) => !args.some((w) => /^--(?:pre(?:=|$)|hostname-bin)/.test(w))
};
function gitReads(words) {
  let at = 1;
  while (words[at] === "-C" || words[at] === "--no-pager") at += words[at] === "-C" ? 2 : 1;
  const sub = words[at] ?? "";
  return GIT_READS.has(sub) && !words.some((w) => w.includes("*") || /^--(?:ou|no-i|text|ext)/.test(w) || sub === "grep" && /^(?:-\w*O|--op)/.test(w));
}
var onlyReads = (command, raw2) => {
  const globs = command.replace(/'[^']*'|"[^"]*"/g, "").includes("*");
  return PLAIN.test(command) && raw2.every(([name = "", ...args]) => ONLY_READ.has(name) || name === "git" && gitReads([name, ...args]) || Object.hasOwn(READS_WITH, name) && !(globs && args.some((w) => w.includes("*"))) && READS_WITH[name](args));
};
var PARTED = /^(?:[\w \t\n.,:/@%+=~&;|*>-]|'[^']*'|"[^"$`\\]*")*$/;
var PART = /(?:'[^']*'|"[^"]*"|>&|(?<!\|)\|(?!\|)|[^;&|\n'"])+/g;
function withoutReads(command, read2) {
  if (!PARTED.test(command)) return command;
  let apart = true;
  const rest = command.replace(PART, (part) => {
    if (!part.trim()) return part;
    const raw2 = read2(part);
    if (onlyReads(part, raw2) && !raw2.some(([name]) => name === "cd")) return " true ";
    apart &&= !part.replace(/'[^']*'|"[^"]*"/g, "").includes("*") && raw2.every(([name = ""]) => !ASSIGNMENT.test(name) && (!NAMED.has(name) || ONLY_READ.has(name)));
    return part;
  });
  return apart ? rest : command;
}

// node_modules/@cedarloom/guard/src/commands.mjs
var SHELLS = /* @__PURE__ */ new Set(["sh", "bash", "zsh", "dash", "ksh"]);
var SAFE = /* @__PURE__ */ new Set([
  "cat",
  "tee",
  "gh",
  "git",
  "jq",
  "node",
  "python",
  "python3",
  "cd",
  "mkdir",
  "echo",
  "printf",
  "true",
  "false",
  "test",
  "ls",
  "rm",
  "mv",
  "cp",
  "touch",
  "chmod",
  "head",
  "tail",
  "wc",
  "grep",
  "diff",
  "perl",
  "awk",
  "sed",
  "sort",
  "uniq",
  "cut",
  "tr",
  "rg",
  "cmp",
  "curl",
  "ln",
  "stat",
  "file",
  "basename",
  "dirname",
  "realpath",
  "readlink",
  "pwd",
  "mktemp",
  "date",
  "sleep",
  "seq",
  "shasum",
  "[",
  "[[",
  ":",
  "for",
  "done",
  "fi",
  "export",
  "set",
  "unset",
  "wait",
  "exit",
  "break",
  "continue",
  "return",
  "shift",
  "local",
  "sha256sum",
  "base64",
  "od",
  "ps",
  "which",
  "type",
  "tar",
  "tsc",
  "actionlint",
  "npx",
  "pnpm",
  "npm",
  "uv",
  "uvx",
  "ruby",
  "claude",
  "find",
  "uptime",
  "pgrep",
  "kill",
  "ruff",
  "typos",
  "du",
  "df",
  "lsof",
  "printenv",
  "shellcheck",
  "pdftotext",
  "pdftoppm",
  "rsvg-convert",
  "sips",
  "ffmpeg",
  "open",
  ...PROVIDERS
]);
var MARKDOWN = /[^/\0\u0001$`*?[\]{}]\.(?:md|markdown)$/i;
var KEEPS = (words) => {
  const name = program(words[0] ?? "");
  return name === "gh" || CLI_FILES.has(name) || name === "git" && /^(?:add|commit)$/.test(words[1] ?? "");
};
var INSTALLED = /^(?:\/|~\/)(?:[^/]+\/)*\.?bin\/[^/]+$|(?:^|\/)(?:node_modules\/\.bin\/[^/]+|\.?venv\/bin\/python[\d.]*)$/;
var PROJECT = /(?:^|\/)(?:node_modules\/\.|\.?venv\/)bin\//;
var INSTALLERS = /* @__PURE__ */ new Set(["npm", "npx", "pnpm", "yarn", "bun", "bunx", "corepack", "uv", "uvx", "pip", "pip3", "poetry", "tar", "unzip"]);
function installed(path, before) {
  if (!INSTALLED.test(path)) return false;
  charge(before.length);
  const above2 = (w) => {
    const named3 = w.replace(/^-+[\w-]*=?/, "");
    return named3.length > 1 && (path.startsWith(named3) || named3.includes(path));
  };
  const writers = before.filter((c) => !reads(c) && c[0] !== path && !c.every((w) => ASSIGNMENT.test(w)));
  const names2 = (c) => INSTALLERS.has(program(c[0] ?? "")) && PROJECT.test(path) || c.some((w, i) => filled(w) || /(?:^|\/)\.?bin\/?$/.test(w) || i > 0 && (program(w) === program(path) || above2(w)));
  return !redirects.some((to) => filled(to) || program(to) === program(path)) && !writers.some(names2) && !(writers.length && before.some((c) => program(c[0] ?? "") === "cd" && above2(c[1] ?? "")));
}
var STEERS = /^(?:(?:f|cd|module_)?path|IFS|ENV|HOME|ZDOTDIR|PS4|PROMPT_COMMAND|XDG_\w*|BASH_\w*|LD_\w*|DYLD_\w*|GIT_\w*|NODE_\w*|PYTHON\w*|PERL\w*|AWK\w*|LESS\w*|\w*(?:SHELL|PAGER|EDITOR|VISUAL|BROWSER|OPTS|OPTIONS))\+?=/i;
var OWN_CODE = /^(?:XDG_|NODE_|PYTHON)\w*\+?=(?:[^$`<>()]|\$\w|\$\{\w+\})*$/;
function looped(word2, words, before) {
  const apart = words[0] !== "do", [loop = [], alone2 = []] = before.slice(apart ? -2 : -1), run2 = apart ? [...alone2, ...words] : words;
  const [first, name = "", of, ...turns] = loop.slice(loop.findIndex((w) => !KEYWORDS.has(w)));
  return run2[0] === "do" && run2[1] === "export" && first === "for" && of === "in" && [`$${name}`, `\${${name}}`].includes(word2.replaceAll(SPLIT, "")) && turns.every((w) => /^[A-Za-z_]\w*(?:=[^\s\0\u0001]*)?$/.test(w) && !STEERS.test(w));
}
var steered = (words, head, before) => words.some((w) => STEERS.test(w) && !(OWN_CODE.test(w) && /^(?:node|python3?)$/.test(head)) || head === "export" && /^[^=]*[$`]/.test(w) && !looped(w, words, before));
var TAR = {
  ...Object.fromEntries(["b", "C", "f", "g", "H", "K", "L", "N", "T", "V", "X", "--checkpoint"].map((name) => [name, "other"])),
  ...Object.fromEntries(["F", "I", "--checkpoint-action", "--info-script", "--new-volume-script", "--rmt-command", "--rsh-command", "--to-command", "--use-compress-program"].map((name) => [name, "line"]))
};
var DISPLAYS = /^(?:bell|dot|echo|sleep|totals|ttyout|wait)\b/;
var COMPRESSOR = /^(?:\S*\/)?(?:[lp]?b(?:un)?zip2|[ip]?gzip|gunzip|(?:un)?pigz|p?lzip|lunzip|(?:un)?(?:lz4|lzma|brotli|compress)|lzop|(?:p|un)?xz|pixz|(?:p|un)?zstd|zstdmt|(?:bz|gz|lz4|xz|z|zstd)cat)(?: -[\w=-]+)*$/;
function tarRuns([, first = "", ...rest]) {
  const words = /^\w+$/.test(first) ? [...first.split("").flatMap((letter) => TAR[letter] ? [`-${letter}`, rest.shift() ?? ""] : []), ...rest] : [first, ...rest];
  return words.some((word2, k) => {
    const { is, value } = option(word2, words[k + 1], TAR);
    return is === "line" && !COMPRESSOR.test(value.replace(/^\$\((?:command -v|which) ([\w-]+)\)/, "$1")) && !DISPLAYS.test(value);
  });
}
var READINGS = [
  { prefix: /^(\d*|\{[A-Za-z_][A-Za-z0-9_]*\}|&)$/, amp: true, zsh: false },
  // bash 4.1 and later
  { prefix: /^(\d*|&)$/, amp: true, zsh: false },
  // bash 3.2
  { prefix: /^(\d?|\{[A-Za-z_][A-Za-z0-9_]*\}|&)$/, amp: true, zsh: true },
  // zsh
  { prefix: /^(\d?|\{[A-Za-z_][A-Za-z0-9_]*\})$/, amp: false, zsh: false },
  // ksh93
  { prefix: /^\d?$/, amp: false, zsh: false }
  // dash
];
var CUT = "\uFFFF";
var EXPANSION = /[A-Za-z_0-9{@*#?$!=~^+-]/;
var FUNSUB = /^[ \t\n|]$/;
var GIT_VALUES = /* @__PURE__ */ new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env", "--shallow-file", "--attr-source"]);
var BUDGET = 2e6;
var scanned = 0;
var freshBudget = () => {
  scanned = 0;
};
var redirects = [];
var written = [];
var data = false;
var beside = "";
var charge = (n) => {
  if ((scanned += n) > BUDGET) throw OVER;
};
var GIT_START = 2e3;
var forgetRedirects = () => {
  redirects = [];
  written = [];
  data = false;
  beside = "";
};
var LETTERS = { a: "\x07", b: "\b", e: "\x1B", E: "\x1B", f: "\f", n: "\n", r: "\r", t: "	", v: "\v", "\\": "\\", "'": "'", '"': '"', "?": "?" };
var ansiC = (body) => body.replace(/\\(?:([0-7]{1,3})|x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|c([\s\S])|([\s\S]))/g, (all2, octal, hex, u, U, control, other) => {
  const point = octal !== void 0 ? parseInt(octal, 8) & 255 : hex !== void 0 ? parseInt(hex, 16) : parseInt(u ?? U ?? "x", 16);
  if (!Number.isNaN(point)) return point <= 1114111 ? String.fromCodePoint(point) : all2;
  if (control !== void 0) return String.fromCharCode(control.charCodeAt(0) & 31);
  return LETTERS[other] ?? all2;
});
var WORD_EDGE = /[\s;&|()]/;
function closer(line, from2, open3, close) {
  let depth = 1;
  let quote = "";
  const cases = [];
  const docs = [];
  const edge = (at) => at < from2 || at >= line.length || WORD_EDGE.test(line[at]);
  const word2 = (at, w) => edge(at - 1) && line.startsWith(w, at) && edge(at + w.length);
  let k = from2;
  for (; k < line.length; k++) {
    const c = line[k];
    if (quote === "'") {
      if (c === "'") quote = "";
    } else if (c === "\\") k++;
    else if (quote) {
      if (c === '"') quote = "";
    } else if (c === "'" || c === '"') quote = c;
    else if (c === "#" && edge(k - 1)) {
      const nl = line.indexOf("\n", k);
      k = (nl < 0 ? line.length : nl) - 1;
    } else if (c === "<" && line[k + 1] === "<" && line[k + 2] !== "<") {
      const m = /^<<(-?)[ \t]*((?:'[^']*'|"[^"]*"|\\.|[^\s;&|()<>])+)/.exec(line.slice(k));
      if (m) {
        docs.push({ delimiter: m[2].replace(/['"\\]/g, ""), strip: m[1] === "-" });
        k += m[0].length - 1;
      }
    } else if (c === "\n" && docs.length) {
      for (const doc of docs.splice(0)) {
        let row = k + 1;
        for (; row < line.length; ) {
          const nl = line.indexOf("\n", row);
          const end = nl < 0 ? line.length : nl;
          const text = line.slice(row, end);
          k = end;
          row = end + 1;
          if ((doc.strip ? text.replace(/^\t+/, "") : text) === doc.delimiter) break;
        }
        if (row >= line.length) k = line.length;
      }
      k--;
      if (k >= line.length - 1) k = line.length;
    } else if (word2(k, "case")) {
      cases.push(depth);
      k += 3;
    } else if (word2(k, "esac") && cases.length && /(^|[;&|\n])[ \t]*$/.test(line.slice(Math.max(from2, k - 64), k))) {
      cases.pop();
      k += 3;
    } else if (c === open3 && (open3 === "(" || edge(k - 1) && edge(k + 1))) depth++;
    else if (c === close && (open3 === "{" ? cases.length > 0 || !/[;&\n][ \t]*$/.test(line.slice(Math.max(from2, k - 64), k)) : cases.at(-1) === depth)) continue;
    else if (c === close && --depth === 0) break;
  }
  charge(k - from2);
  return Math.min(k, line.length);
}
function commands(line, subs, shell, skip, scripts = false) {
  charge(line.length);
  const out = [];
  let words = [];
  let word2 = "";
  let cli = false;
  let seen = 0;
  let quoted = false;
  let dollar = false;
  let redirection = false;
  let operator = 0;
  let tail = "";
  let target2 = false;
  let writing = false;
  let delimiter = false;
  let strip = false;
  let code = !skip;
  let keep = false;
  let unknown = false;
  let fed = false;
  let own = [];
  let outputs = [];
  const docs = [];
  let pending = [];
  const found = [];
  let filled2 = false;
  const fill2 = () => {
    filled2 = true;
  };
  let split = false;
  const spread = () => {
    filled2 = true;
    split = true;
  };
  const apart = (text, skips) => {
    found.push({ text, skip: skips });
    keep = true;
  };
  const substitution = (at, from2, open22, close) => {
    let depth = 0;
    let k = at;
    for (; k < line.length; k++) {
      if (line[k] === open22) depth++;
      else if (line[k] === close && --depth === 0) break;
    }
    const end2 = closer(line, from2, open22, close);
    const skips = ASSIGNMENT.test(word2) && !redirection && !target2;
    found.push({ text: line.slice(from2, k), skip: skips });
    if (end2 !== k) apart(line.slice(from2, end2), skips);
    return Math.min(end2, line.length - 1);
  };
  const heredoc = (delim, dash) => {
    if (dollar || !/^[\w.-]+$/.test(delim)) keep = true;
    else {
      own.push({ delim, strip: dash, quoted, body: "" });
      pending.push(own.at(-1));
    }
  };
  const redirect = (to) => {
    redirects.push(to);
    if (writing) {
      written.push(to);
      outputs.push(to);
    }
  };
  let test = 0;
  const starts2 = (to) => {
    const behind = test === 2, first = behind ? void 0 : words.find((w) => !KEYWORDS.has(w));
    if (behind) test = 0;
    if (quoted) return behind;
    if (to === "[[" && first === void 0) test = 1;
    else if (to === "]]" && test === 1) test = 2;
    return behind || to === "{" && (first === "function" || /^(?:always|\})$/.test(words.at(-1) ?? ""));
  };
  const end = () => {
    if (redirection) {
      writing = word2.slice(0, operator).includes(">");
      target2 = !quoted && operator === word2.length;
      const op = /(^|[^<])<<(-?)$/.exec(word2.slice(0, operator));
      delimiter = op !== null && target2;
      strip = op?.[2] === "-";
      if (op && !target2) heredoc(word2.slice(operator), strip);
      if (!target2) redirect(word2.slice(operator));
    } else if (word2 || quoted) {
      const kept = word2.includes(CUT) ? word2.slice(0, word2.indexOf(CUT)) : word2;
      while (!cli && seen < words.length) cli = CLI_FILES.has(program(words[seen])) || CLI_PACKAGE.test(shown2(words[seen++]));
      if (!target2 && starts2(kept)) command();
      if (!target2) words.push((filled2 && (/query:?=|"query"/.test(kept) || cli) ? kept + FILLED : kept) + (split ? SPLIT : ""));
      else if (delimiter) heredoc(word2, strip);
      else redirect(kept);
      target2 = false;
    }
    word2 = "";
    quoted = false;
    dollar = false;
    redirection = false;
    filled2 = false;
    split = false;
  };
  const cut = () => {
    end();
    target2 = false;
    command();
  };
  const command = () => {
    if (words.length) {
      const run2 = unwrap(words);
      const lead = typeof run2 === "string" ? words : words.slice(0, words.length - run2.filter((w) => w !== RUN_FILL).length);
      const head = typeof run2 === "string" ? "" : run2[0] ?? "";
      const steers = typeof run2 === "string" || lead.some((w, k) => w.startsWith("-") && !(head && w === "-n" && lead[k - 1] === "nice" && /^\d+$/.test(lead[k + 1] ?? ""))) || steered(words, head, out) || head.includes("/") && !installed(head, out);
      if (steers || !(SAFE.has(program(head)) || !head && lead.length)) {
        if (steers || fed || SHELLS.has(program(head)) || NAMED.has(head) || [...lead, ...run2].some((w) => /[$`*?[{]/.test(w))) code = true;
        else unknown = true;
        if (skip && typeof run2 !== "string" && !SAFE.has(program(head))) beside ||= [head, ...SHELLS.has(program(head)) ? run2.slice(1, 2) : []].map((w) => shown2(w).split("/").pop()).join(" ");
      }
      if (typeof run2 !== "string") {
        const sub = run2.findIndex((w, k) => k > 0 && !w.startsWith("-") && !GIT_VALUES.has(run2[k - 1]));
        if (program(head) === "git" && run2.slice(0, sub < 0 ? void 0 : sub).some((w) => w.startsWith("-c") || w.startsWith("--config-env"))) code = true;
        if (["find", "set"].includes(program(head)) && run2.some((w) => /^-(?:exec|ok)/.test(w))) code = true;
        if (["npx", "pnpm", "npm", "uv", "uvx", "set"].includes(program(head)) && run2.some((w) => SHELLS.has(program(w)) || /^(?:-c|--call|--shell-mode)/.test(w))) code = true;
        if (program(head) === "tar" && tarRuns(run2)) code = true;
      }
      out.push(words);
      const [to = ""] = outputs;
      if (words.length === 1 && words[0] === "cat" && outputs.length === 1 && MARKDOWN.test(to)) {
        for (const doc of own) if (doc.quoted) doc.file = fold(shown2(to).split("/").pop());
      }
    }
    own = [];
    outputs = [];
    words = [];
    cli = false;
    seen = 0;
  };
  const open3 = (last) => redirection && !quoted && operator === word2.length && last.test(tail);
  const rowEnd = (from2) => {
    const n = line.indexOf("\n", from2);
    return n < 0 ? line.length : n;
  };
  const bodies = (from2) => {
    for (const doc of pending) {
      const start = from2;
      let stop = line.length;
      while (from2 < line.length) {
        const next = rowEnd(from2);
        const row = line.slice(from2, next);
        if ((doc.strip ? row.replace(/^\t+/, "") : row) === doc.delim) {
          stop = from2;
          from2 = next + 1;
          break;
        }
        if (!doc.quoted && row.endsWith("\\")) keep = true;
        from2 = next + 1;
      }
      doc.body = line.slice(start, stop);
    }
    for (const doc of pending) docs.push(doc);
    pending = [];
    return from2;
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'" || c === "$" && line[i + 1] === "'") {
      const ansi = c === "$";
      dollar ||= ansi;
      const start = i + (ansi ? 2 : 1);
      let j = start;
      for (; j < line.length && line[j] !== "'"; j++) if (ansi && line[j] === "\\") j++;
      let stop = Math.min(j, line.length);
      if (j >= line.length) {
        charge(j - i);
        stop = rowEnd(i);
        j = stop - 1;
      }
      const body = ansi ? ansiC(line.slice(start, stop)) : line.slice(start, stop);
      const nul = body.indexOf("\0");
      word2 += nul < 0 ? body : shell.zsh ? `${body.slice(0, nul)}${CUT}` : body.slice(0, nul);
      quoted = true;
      i = j;
    } else if (c === '"') {
      let j = i + 1;
      for (; j < line.length && line[j] !== '"'; j++) {
        if (line[j] === "\\" && '"\\$`'.includes(line[j + 1] ?? "")) j++;
        else if (line[j] === "$" && line[j + 1] === "(") {
          let depth = 0;
          let k = j + 1;
          for (; k < line.length; k++) {
            if (line[k] === "(") depth++;
            else if (line[k] === ")" && --depth === 0) break;
          }
          found.push({ text: line.slice(j + 2, k), skip: !redirection && !target2 });
          const end2 = closer(line, j + 2, "(", ")");
          if (end2 !== k) apart(line.slice(j + 2, end2), !redirection && !target2);
          word2 += line.slice(j, k + 1);
          fill2();
          j = k;
          continue;
        } else if (line[j] === "`") {
          const close = line.indexOf("`", j + 1);
          const stop = close < 0 ? line.length : close;
          found.push({ text: line.slice(j + 1, stop), skip: !redirection && !target2 });
          word2 += line.slice(j, stop + 1);
          fill2();
          j = stop;
          continue;
        } else if (line[j] === "$" && line[j + 1] === "{" && FUNSUB.test(line[j + 2] ?? "")) {
          let depth = 0;
          let k = j + 1;
          for (; k < line.length; k++) {
            if (line[k] === "{") depth++;
            else if (line[k] === "}" && --depth === 0) break;
          }
          found.push({ text: line.slice(j + (line[j + 2] === "|" ? 3 : 2), k), skip: !redirection && !target2 });
          const end2 = closer(line, j + 2, "{", "}");
          if (end2 !== k) apart(line.slice(j + (line[j + 2] === "|" ? 3 : 2), end2), !redirection && !target2);
          word2 += line.slice(j, k + 1);
          fill2();
          j = k;
          continue;
        } else if (line[j] === "$" && EXPANSION.test(line[j + 1] ?? "")) fill2();
        word2 += line[j];
      }
      if (j >= line.length) {
        charge(j - i);
        j = rowEnd(i) - 1;
      }
      quoted = true;
      i = j;
    } else if (c === "\\") {
      if (line[i + 1] !== void 0 && line[i + 1] !== "\n") {
        word2 += line[i + 1];
        quoted = true;
      }
      i++;
    } else if (c === "$" && line[i + 1] === '"') {
      dollar = true;
    } else if (c === "$" && (line[i + 1] === "(" || line[i + 1] === "{" && FUNSUB.test(line[i + 2] ?? ""))) {
      if (!ASSIGNMENT.test(word2)) code = true;
      spread();
      const brace = line[i + 1] === "{";
      const end2 = brace ? substitution(i + 1, i + (line[i + 2] === "|" ? 3 : 2), "{", "}") : substitution(i + 1, i + 2, "(", ")");
      word2 += line.slice(i, end2 + 1);
      i = end2;
    } else if (c === "`") {
      if (!ASSIGNMENT.test(word2)) code = true;
      spread();
      const close = line.indexOf("`", i + 1);
      const stop = close < 0 ? line.length : close;
      found.push({ text: line.slice(i + 1, stop), skip: ASSIGNMENT.test(word2) && !redirection && !target2 });
      word2 += line.slice(i, stop + 1);
      i = stop;
    } else if (c === "#" && !word2 && !quoted) {
      while (i + 1 < line.length && line[i + 1] !== "\n") i++;
    } else if (line[i + 1] === "(" && ((c === "<" || c === ">") && !open3(/[<>]$/) || c === "=" && shell.zsh && !word2 && !quoted)) {
      code = true;
      fill2();
      const end2 = substitution(i + 1, i + 2, "(", ")");
      word2 += `$${line.slice(i + 1, end2 + 1)}`;
      i = end2;
    } else if (c === "<" || c === ">") {
      const joined = open3(/[<>]$/);
      if (!joined) {
        if (quoted || redirection || !shell.prefix.test(word2)) end();
        redirection = true;
      }
      word2 += c;
      operator = word2.length;
      tail = ((joined ? tail : "") + c).slice(-3);
    } else if (c === "&" && open3(/[<>]$/) || c === "|" && open3(shell.zsh ? />&?$/ : />$/)) {
      word2 += c;
      operator = word2.length;
      tail = (tail + c).slice(-3);
    } else if (c === "&" && shell.amp && line[i + 1] === ">") {
      end();
      word2 = c;
    } else if (c !== void 0 && ";&|()\n".includes(c)) {
      if (c === "(" && (words.length || word2)) code = true;
      const idle = !words.length && !word2 && !quoted;
      cut();
      fed = c === "|" ? line[i - 1] !== "|" && line[i + 1] !== "|" : idle && fed;
      if (c === "\n" && skip) i = bodies(i + 1) - 1;
    } else if (c === " " || c === "	") {
      end();
    } else {
      const more = c === "-" && open3(/(^|[^<])<<$/) || c === "!" && shell.zsh && open3(/(^|[^<])>&?$/);
      if (c === "$" && line[i + 1] === "{" && !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}/.test(line.slice(i, i + 80))) code = true;
      if (c === "$" && EXPANSION.test(line[i + 1] ?? "")) spread();
      word2 += c;
      if (more) {
        operator = word2.length;
        tail = (tail + c).slice(-3);
      }
    }
  }
  cut();
  for (const sub of found) subs.push({ text: sub.text, skip: sub.skip && !code && !unknown });
  const passedOn = (file) => {
    const names2 = (w) => fold(shown2(w)).includes(file);
    return out.some((call) => !KEEPS(call) && call.some(names2)) || redirects.filter(names2).length > written.filter(names2).length;
  };
  for (const doc of docs) {
    const read2 = code || keep || unknown && (!doc.file || passedOn(doc.file));
    if (!read2) data = true;
    if (read2 || scripts) for (const words2 of commands(doc.body, subs, shell, false)) out.push(words2);
    if (!read2 && !doc.quoted) {
      for (const m of doc.body.matchAll(/\\[\s\S]|\$\(|\$\{(?![A-Za-z_][A-Za-z0-9_]*\})|`/g)) if (!m[0].startsWith("\\")) for (const words2 of commands(doc.body.slice(m.index + m[0].length), subs, shell, false)) out.push(words2);
    }
  }
  return out;
}

// node_modules/@cedarloom/guard/src/owner-files.mjs
import { accessSync as accessSync2, constants as constants3, lstatSync as lstatSync2, readlinkSync, realpathSync, statSync as statSync2 } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join as join2, normalize, relative, resolve as resolve2 } from "node:path";
var home = (env) => env["HOME"] || homedir();
var expand = (word2, env, depth = 0) => {
  if (depth > 20) throw OVER;
  const text = word2.replace(/^~(?=\/|$)/, home(env));
  const last = text.lastIndexOf("}");
  let out = "", at = 0;
  for (let dollar = text.indexOf("$"); dollar >= 0; dollar = text.indexOf("$", at)) {
    out += text.slice(at, dollar);
    const braced2 = text[dollar + 1] === "{";
    const start = dollar + (braced2 ? 2 : 1);
    const name = run(/\w+/y, text, start);
    let end = start + name.length, how = "", other = "";
    if (braced2 && name) {
      how = run(/:?[-+=]/y, text, end);
      const from2 = end + how.length;
      const close = last < from2 ? -1 : how ? closing(text, from2, last) : text[end] === "}" || /[%#/^,:@]/.test(text[end]) ? text.indexOf("}", end) : -1;
      other = how && text.slice(from2, close);
      end = close + 1;
    }
    if (!name || !end) {
      out += "$";
      at = dollar + 1;
      continue;
    }
    at = end;
    const value = name === "HOME" ? home(env) : env[name];
    if (how.endsWith("+")) out += value ? expand(other, env, depth + 1) : "";
    else out += value || (how ? expand(other, env, depth + 1) : text.slice(dollar, end));
  }
  return out + text.slice(at);
};
var run = (pattern2, text, from2) => {
  pattern2.lastIndex = from2;
  return pattern2.exec(text)?.[0] ?? "";
};
function closing(text, from2, last) {
  for (let i = from2; i <= last; i++) {
    if (text[i] === "}") return i;
    if (text[i] !== "$" || text[i + 1] !== "{") continue;
    let brace = i + 2;
    while (text[brace] !== "{" && text[brace] !== "}") brace++;
    if (text[brace] === "}") i = brace;
  }
  return last;
}
var from = (folder, path) => isAbsolute(path) ? path : `${folder}/${path}`;
var HOPS = 40;
var LONGEST = 2 * 4096;
var FOLDERS = 200;
var LOOKS = 5e4;
function disk() {
  const looks2 = /* @__PURE__ */ new Map();
  const look = (path) => {
    let found = looks2.get(path);
    if (!found) {
      if (looks2.size >= LOOKS) throw new Error(`it names more than ${LOOKS} paths`);
      found = { id: null, to: null };
      try {
        const at = statSync2(path, { bigint: true, throwIfNoEntry: false });
        if (at) found.id = `${at.dev}:${at.ino}`;
        else if (lstatSync2(path, { throwIfNoEntry: false })?.isSymbolicLink()) found.to = readlinkSync(path);
      } catch {
      }
      looks2.set(path, found);
    }
    return found;
  };
  const walk = (path, rest = "", hops = 0) => {
    const out = [];
    for (let at = path; ; at = dirname(at)) {
      const { id, to } = look(at);
      if (basename(at) === "..") {
        if (id === null) return out;
        at = realpathSync.native(at);
      }
      if (id !== null) out.push(id + rest);
      else if (to !== null && hops < HOPS) out.push(...walk(from(dirname(at), to), rest, hops + 1));
      if (dirname(at) === at) return out;
      if (basename(at) !== ".") rest = `/${diskFold(basename(at))}${rest}`;
    }
  };
  const kept = /* @__PURE__ */ new Map();
  return (path) => {
    let keys = kept.get(path);
    if (!keys) kept.set(path, keys = [.../* @__PURE__ */ new Set([path, resolve2(path)])].filter((p) => p.length <= LONGEST).flatMap((p) => walk(p)));
    return keys;
  };
}
function identity(files, folders, keys) {
  const known2 = (paths) => new Set(paths.flatMap((path) => [path, whole2(path)]).flatMap(keys));
  const file = known2(files), folder = [...known2(folders)], all2 = [...file, ...folder];
  return {
    is: (path) => keys(path).some((key) => file.has(key) || folder.some((f) => key === f || key.startsWith(`${f}/`))),
    holds: (path) => keys(path).some((key) => all2.some((k) => k.startsWith(`${key}/`)))
  };
}
var S = "\\/+(?:\\.\\/+)*";
var CONFIG_NAME = new RegExp(`(?:\\.config|xdg_config_home)\\}?${S}cedarloom${S}cedarloom\\.json`, "i");
var COMPILED_NAMES = [
  new RegExp(`(?:\\.local${S}state|xdg_state_home(?::?-[^}]*)?)\\}?["']?${S}cedarloom${S}compile-cache(?![\\w.-])`, "i"),
  new RegExp(`cedarloom_state_dir(?::?-[^}]*)?\\}?["']?${S}compile-cache(?![\\w.-])`, "i")
];
var XDG_NAMES = [
  CONFIG_NAME,
  new RegExp(`(?:\\.config|xdg_config_home)\\}?${S}cedarloom${S}rules(?![\\w.-])`, "i"),
  ...COMPILED_NAMES,
  new RegExp(`(?:\\.config|xdg_config_home)\\}?${S}cedarloom${S}flows(?![\\w.-])`, "i"),
  new RegExp(`(?:\\.local${S}state|xdg_state_home(?::?-[^}]*)?)\\}?["']?${S}cedarloom${S}watcher${S}(?:overrides|caps|unsandboxed|host|retries)\\.json`, "i"),
  new RegExp(`(?:\\.local${S}state|xdg_state_home(?::?-[^}]*)?)\\}?["']?${S}cedarloom${S}extensions(?![\\w.-])`, "i"),
  new RegExp(`cedarloom_state_dir(?::?-[^}]*)?\\}?["']?${S}watcher${S}(?:overrides|caps|unsandboxed|host|retries)\\.json`, "i"),
  new RegExp(`cedarloom_state_dir(?::?-[^}]*)?\\}?["']?${S}extensions(?![\\w.-])`, "i")
];
var LOCK = {
  files: [...["guard.json", "guard.sh", "node"].map((name) => join2(LOCK_FOLDER, name)), ...Object.values(HOSTS).flatMap(({ lock }) => lock?.file(process.platform) ?? [])],
  folders: [join2(LOCK_FOLDER, "plugin")]
};
var all = (env) => ({ files: [...ownerFiles(env), ...LOCK.files], folders: [...ownerFolders(env), ...LOCK.folders], names: XDG_NAMES });
var guards = (env) => ({ files: [join2(userFolder(env), "cedarloom.json"), ...LOCK.files], folders: [join2(stateFolder(env), "compile-cache"), ...LOCK.folders], names: [CONFIG_NAME, ...COMPILED_NAMES] });
function ruleOf(env, touched) {
  const path = touched(all(env));
  if (path === void 0) return null;
  const guard = held("guard-files") ? touched(guards(env)) : void 0;
  return guard !== void 0 ? { rule: "guard-files", path: guard } : held("owner-files") ? { rule: "owner-files", path } : null;
}
var below = (path, folder) => {
  const rel = relative(folder, path);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : null;
};
var whole2 = (path) => {
  try {
    return realpathSync.native(path);
  } catch {
    try {
      return resolve2(realpathSync.native(dirname(path)), basename(path));
    } catch {
      return path;
    }
  }
};
var target = (path) => {
  try {
    return resolve2(dirname(path), readlinkSync(path));
  } catch {
    return null;
  }
};
function spells(text, calls, at, env, { files, folders, names: spelled }) {
  const seen = diskFold(text);
  const literal = LITERAL.test(seen) && calls.every((call) => reads(call) || program(call[0] ?? "") === "cp");
  const goesOn = (first) => seen.split(first).slice(1).every((after) => /^\/\w/.test(after));
  return spelled.flatMap((name) => name.exec(seen)?.[0] ?? [])[0] ?? [...files, ...folders].find((file) => {
    const rel = below(file, home(env));
    const names2 = [file, whole2(file), target(file), rel, below(file, at)].map((name) => name === null ? null : diskFold(name));
    const parts = rel === null ? [] : diskFold(rel).split("/");
    const loose = literal && file === join2(userFolder(env), "rules");
    return names2.some((name) => name !== null && seen.includes(name)) || parts.slice(1).some((_, i) => seen.includes(parts.slice(0, i + 1).join("/")) && seen.includes(parts.slice(i + 1).join("/")) && !(loose && goesOn(parts.slice(0, i + 1).join("/"))));
  });
}
var LITERAL = /^(?!.*\.\.)[\w\s.,/~"'&;<>@-]*$/s;
var attached = (word2) => Array.from(/^-(\w{1,255})./.exec(word2)?.[1] ?? "", (_, i) => word2.slice(i + 2)).filter(Boolean);
var namesOwnerFile = (text, calls, redirects2, cwd, env, keys) => ruleOf(env, (owned) => names(text, calls, redirects2, cwd, env, keys, owned));
function names(text, calls, redirects2, cwd, env, keys, owned) {
  const { files, folders } = owned;
  const owner = identity(files, folders, keys);
  const touches = (path) => owner.is(path) || owner.holds(path);
  const start = resolve2(home(env), expand(cwd, env));
  if (owner.is(start)) return start;
  const spelled = spells(text, calls, start, env, owned);
  if (spelled !== void 0) return spelled;
  for (const reading of readings(text, calls, redirects2, start, env, () => above([...files, ...folders]))) {
    const named3 = (word2, call) => !reading.lost || /[./]/.test(word2) || CHANGES.has(program(call[0] ?? "")) || program(call[0] ?? "") === "find" && call.some((w) => /^-(?:delete|exec|ok)/.test(w));
    const words = new Set([...reading.calls, reading.targets].flatMap((call) => call.flatMap((w) => {
      const word2 = shown2(w);
      return [word2, word2.slice(word2.indexOf("=") + 1), ...attached(word2)].filter((one) => named3(one, call));
    })));
    for (const word2 of words) {
      const path2 = expand(word2, env), folder = path2 === "" ? void 0 : reading.folders.find((one) => owner.is(from(one, path2)));
      if (folder !== void 0) return from(folder, path2);
    }
    for (const call of reading.calls) {
      const { gone, made } = places(call, reading.folders, env), path2 = [...gone, ...made].find(touches);
      if (path2 !== void 0) return path2;
    }
    const path = swept(text, reading, env, [...files, ...folders]).find(touches);
    if (path !== void 0) return path;
  }
  return void 0;
}
var CHANGES = /* @__PURE__ */ new Set(["chmod", "chown", "chgrp"]);
var led = (to, at) => to === null ? [] : [...new Set(at.flatMap((folder) => [resolve2(folder, to), from(folder, to)]).filter(isFolder).map(whole2))];
function standing(text, { calls, folders, starts: starts2 }, env) {
  const rest = text.replace(/\\.|'[^']*'|"[^"$`]*"|\{\}|\|\|\s*(?:exit|return)\b/gs, " ");
  const moves = calls.filter((call) => cdTarget(call, env) !== null).length, seen = rest.match(/(?:^|[;\n]|&&)\s*cd(?=\s)/g)?.length ?? 0;
  const size = calls.length * seen / moves;
  if (!size || !Number.isInteger(size) || BACK.test(rest) || /[()`{}]|<<|(?<![&>])&(?![&>])|\b(?:then|else|do|case)\b|\bcd\b[^;\n&]*\||\|\s*\n\s*cd\b|&&\s*cd\b[^;\n]*[;\n]/.test(rest) || calls.some((call, i) => call.join("\n") !== calls[i % size].join("\n"))) return calls.map(() => folders);
  let at = starts2;
  const stands = calls.slice(0, size).map((call) => {
    const to = led(cdTarget(call, env), at);
    return to.length ? at = to : at;
  });
  return calls.map((_, i) => stands[i % size]);
}
var SWEEPS = 1e3;
function swept(text, reading, env, owned) {
  const finds = reading.calls.flatMap(([name = "", ...args], call) => {
    if (program(name) !== "find") return [];
    const words = args.map((w) => expand(shown2(w), env));
    const runs3 = words.some((w, i) => /^-(?:exec|ok)(?:dir)?$/.test(w) && !reads(words.slice(i + 1))), acts = words.indexOf("-delete");
    if (!runs3 && acts < 0) return [];
    if (words.includes("-files0-from")) throw new Error("its find reads the folders it removes files below from a file");
    const test = words.findIndex((w) => /^(?:-(?!-$|[EHLPXdsx]*f(?:$|[./])|[EHLPXdsx]+$|D$|O\d?$)|[(!])/.test(w));
    const before = words.slice(0, test < 0 ? void 0 : test), joined = words.some((w) => /^(?:-o|-or|,|[()])$/.test(w)), not = (w = "") => /^(?:!|-not)$/.test(w);
    if ((words.includes("-follow") || before.some((w) => /^-[EHPXdsx]*L/.test(w))) && (joined || words.some((w) => not(w)) || !words.some((w, i) => w === "-type" && words[i + 1] === "l"))) throw new Error("its find follows links to the files it removes");
    const starts2 = before.flatMap((w) => w.startsWith("-") ? /^-[EHLPXdsx]*f([./].*)$/.exec(w)?.[1] ?? [] : w);
    const left2 = runs3 || joined ? [] : words.slice(0, acts).flatMap((w, i) => w === "-path" && not(words[i - 1]) && !not(words[i - 2]) && /^[^[\\?$`~]*\*$/.test(shown2(args[i + 1] ?? "")) ? [shown2(args[i + 1]).split(/\*+/)] : []);
    return (starts2.length ? starts2 : ["."]).map((start) => ({ call, start, left: left2 }));
  });
  if (!finds.length) return [];
  if (finds.length > SWEEPS) throw new Error("its find calls remove files below too many folders");
  const moved = reading.lost ? new Set([...new Set(reading.calls.map((call) => cdTarget(call, env)))].flatMap((to) => led(to, reading.folders))) : null;
  const stands = standing(text, reading, env), paths = [...new Set(owned.flatMap((path) => [path, whole2(path)]))];
  return finds.flatMap(({ call, start, left: left2 }) => stands[call].filter((folder) => !moved || moved.has(folder) || !/^(?:\.\/*)+$/.test(start)).map((folder) => from(folder, start)).filter((path) => {
    const real = left2.length ? whole2(path) : "", inside2 = real && paths.flatMap((one) => below(one, real) ?? []);
    return !inside2 || !inside2.length || !inside2.every((rel) => left2.some((parts) => fits(`${start.replace(/\/+$/, "")}/${rel}`, parts)));
  }));
}
function fits(path, [first = "", ...parts]) {
  let at = path.startsWith(first) ? first.length : -1;
  for (const part of parts) if (at >= 0) at = path.indexOf(part, at) < 0 ? -1 : path.indexOf(part, at) + part.length;
  return at >= 0;
}
var cdTarget = ([name = "", ...args], env) => {
  if (name === IN_FOLDER) return expand(shown2(args[0] ?? ""), env);
  if (!["cd", "pushd"].includes(program(name))) return null;
  const dashes = args.indexOf("--");
  return expand(shown2((dashes < 0 ? args.find((a) => !a.startsWith("-")) : args[dashes + 1]) ?? "~"), env);
};
var isFolder = (path) => {
  try {
    return statSync2(path).isDirectory();
  } catch {
    return false;
  }
};
var keepsFolder = (env) => env["CEDARLOOM_SHELL_FOLDER"] === "kept";
var PLACED = /^\s*cd[ \t]+(?:--[ \t]+)?(?:"([^"$`\\]*)"|'([^']*)'|([^\s;&|()<>$`'"\\*?[{]+))[ \t]*(?:&&|;|\n)/;
var BACK = /\b(?:popd|OLDPWD|DIRSTACK)\b|(?<![^\s=:;&|(])~[-+\d]|\b(?:cd|pushd)\s+(?:-[-\w]+\s+)*[-+]\d*(?=[\s;&|)<>]|$)|\bpushd[ \t]*(?:$|[;&|)<>\n])/;
var enters2 = (path) => {
  try {
    accessSync2(path, constants3.X_OK);
    return isFolder(path);
  } catch {
    return false;
  }
};
function lostFolder(command, env) {
  if (!keepsFolder(env)) return false;
  const [, double, single, bare = ""] = PLACED.exec(command) ?? [];
  const to = double ?? single ?? bare.replace(/^~(?=\/|$)/, home(env));
  return !isAbsolute(to) || !enters2(to) || BACK.test(command.replace(/["'\\]/g, ""));
}
var above = (paths) => [...new Set(paths.flatMap((path) => [path, whole2(path)]).flatMap((path) => {
  const folders = [];
  for (let at = dirname(path); at !== folders.at(-1); at = dirname(at)) folders.push(at);
  return folders.filter(isFolder).map(whole2);
}))];
var down = (word2) => word2.replace(/^((?:-{0,2}[\w-]+=)?)(?:~[-+]\d*|~\d+|\$(?:OLD)?PWD|\$\{(?:OLD)?PWD[^}]*\}|\$\(\s*pwd\b[^()]*\)|`\s*pwd\b[^`]*`)(?=\/|$)/, "$1.").replace(/^((?:-{0,2}[\w-]+=)?|-\w{1,16})((?:[^=]*\/)?\.\.(?:\/[^]*)?)$/, (all2, head, path) => /^[/~$]/.test(path) ? all2 : head + (normalize(path).replace(/^(?:\.\.(?:\/|$))+/, "") || "."));
function readings(command, calls, targets, start, env, others) {
  const near = { calls, targets, folders: commandFolders(calls, start, env), starts: [start], lost: false };
  if (!lostFolder(command, env)) return [near];
  const lower = calls.map((call) => call.map((word2) => down(shown2(word2)))), starts2 = others();
  return [near, { calls: lower, targets: targets.map((word2) => down(shown2(word2))), folders: commandFolders(lower, start, env, starts2), starts: starts2, lost: true }];
}
function commandFolders(calls, start, env, others) {
  const folders = new Set(others ?? [start]), followed = /* @__PURE__ */ new Map();
  for (const call of calls) {
    const to = cdTarget(call, env);
    if (to === null || followed.get(to) === folders.size) continue;
    followed.set(to, folders.size);
    for (const folder of [...folders].flatMap((f) => [resolve2(f, to), from(f, to)])) try {
      if (statSync2(folder).isDirectory()) folders.add(realpathSync.native(folder)).add(others || folder !== resolve2(folder) ? whole2(folder) : folder);
    } catch {
    }
    if (folders.size > FOLDERS) throw new Error(`its cd calls lead to more than ${FOLDERS} folders`);
  }
  return [...folders];
}
var REMOVES = /* @__PURE__ */ new Set(["mv", "rm", "rmdir", "unlink", "trash"]);
var PUTS = /* @__PURE__ */ new Set(["mv", "cp", "ln", "install", "rsync", "ditto"]);
var EDITS = /* @__PURE__ */ new Set(["tee", "touch", "truncate", "dd", "sponge", "patch", "shred"]);
var IN_PLACE = /* @__PURE__ */ new Set(["sed", "perl", "ruby"]);
function places([name = "", ...args], folders, env) {
  const run2 = program(name);
  if (run2 === "git") {
    const sub = args.findIndex((w, k) => !w.startsWith("-") && !GIT_VALUES.has(args[k - 1] ?? ""));
    const cached = args.indexOf("--cached"), names2 = args.indexOf("--");
    return ["rm", "mv"].includes(args[sub] ?? "") && (cached < 0 || args.some((w) => w.startsWith("--no-c")) || names2 >= 0 && names2 < cached) ? places(args.slice(sub), folders, env) : { gone: [], made: [] };
  }
  const words = args.map((w) => expand(run2 === "dd" ? shown2(w).replace(/^of=/, "") : shown2(w), env));
  const operands = words.filter((w) => w !== "" && !w.startsWith("-"));
  const paths = (list) => folders.flatMap((folder) => list.map((path) => from(folder, path)));
  if (EDITS.has(run2) || IN_PLACE.has(run2) && words.some((w) => /^(?:-\w*i|--in-place)/.test(w))) return { gone: [], made: paths(operands) };
  if (run2 === "zcompile") return { gone: [], made: words.slice(0, words.findIndex((w) => !w.startsWith("-"))).includes("-t") ? [] : paths(operands.slice(0, 1).map((w) => w.endsWith(".zwc") ? w : `${w}.zwc`)) };
  if (!PUTS.has(run2)) return { gone: REMOVES.has(run2) ? paths(operands) : [], made: [] };
  const into = words.flatMap((w, i) => /^(?:-t|--target-directory)$/.test(w) ? [words[i + 1] ?? ""] : /^(?:-t|--target-directory=)(.+)$/.exec(w)?.slice(1) ?? []).at(-1);
  const sources = into === void 0 ? operands.slice(0, Math.max(1, operands.length - 1)) : operands.filter((w) => w !== into);
  const to = into ?? (operands.length > 1 ? operands.at(-1) : run2 === "ln" ? "." : void 0);
  const letter = (letters) => words.some((w) => letters.test(w));
  const instead = run2 === "ditto" || run2 !== "rsync" && letter(/^(?:-\w*T|--no-target-directory$)/);
  const slash = run2 === "rsync" || run2 === "cp" && process.platform !== "linux";
  const overLink = run2 === "ln" && letter(/^(?:-\w*[nh]|--no-dereference$)/);
  const made = to === void 0 ? [] : paths([to]).flatMap((target2) => {
    let folder = false;
    try {
      folder = !instead && statSync2(target2).isDirectory() && !(overLink && lstatSync2(target2).isSymbolicLink());
    } catch {
    }
    return sources.flatMap((source) => {
      const contents = /(?:^|\/)\.{1,2}$/.test(source) || slash && source.endsWith("/");
      return [...folder && !contents ? [] : [target2], ...contents ? [] : [`${target2}/${basename(source)}`]];
    });
  });
  return { gone: run2 === "mv" ? paths(sources) : [], made };
}
var PATCH_SPACE = /[\s\u0085]/;
var patchFiles = (patch) => patch.split(/[\r\n\u2028\u2029]/).flatMap((line) => {
  const header = /^[\s\u0085]*\*\*\* (Add File|Delete File|Update File|Move to):/.exec(line);
  if (!header) return [];
  let from2 = header[0].length, to = line.length;
  while (from2 < to - 1 && PATCH_SPACE.test(line[from2])) from2++;
  while (to > from2 + 1 && PATCH_SPACE.test(line[to - 1])) to--;
  return from2 < to ? [{ kind: header[1], file: line.slice(from2, to) }] : [];
});
function writeTargets(toolName, input) {
  const patch = toolName === "apply_patch" ? input["command"] : input["patchText"];
  const paths = [input["file_path"], input["notebook_path"], input["path"]].filter((p) => typeof p === "string");
  return typeof patch === "string" ? [...paths, ...patchFiles(patch).map((p) => p.file)] : paths;
}
var writesOwnerFile = (targets, cwd, env, keys, tree = false) => ruleOf(env, ({ files, folders }) => {
  const owner = identity(files, folders, keys);
  return targets.map((t) => toolPath(t, cwd, env)).find((path) => owner.is(path) || tree && owner.holds(path));
})?.rule ?? null;
var toolPath = (target2, cwd, env) => from(resolve2(cwd), target2.replace(/^local:(?=[/~])/, "").replace(/^~(?=\/|$)/, home(env)));

// node_modules/@cedarloom/guard/src/own-rules.mjs
import { existsSync, lstatSync as lstatSync3, readdirSync, readlinkSync as readlinkSync2 } from "node:fs";
import { basename as basename2, dirname as dirname2, resolve as resolve3 } from "node:path";

// node_modules/@cedarloom/shared/src/glob.mjs
var ANY_TEXT = "";
var ANY_NAME = "";
function globMatcher(glob) {
  const steps = [];
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      i++;
      if (glob[i + 1] === "/") {
        i++;
        steps.push("dirs");
      } else steps.push("all");
    } else steps.push(c === "*" ? "name" : c === "?" ? "one" : { char: c });
  }
  const enter = (states, i) => {
    for (; ; i++) {
      const id = steps[i] === "dirs" ? -1 - i : i;
      if (states.has(id)) return;
      states.add(id);
      if (i === steps.length || typeof steps[i] === "object" || steps[i] === "one") return;
    }
  };
  const reached = (states, name, first) => {
    const out = /* @__PURE__ */ new Set(), open3 = [...states];
    for (const id of open3) {
      if (out.has(id)) continue;
      out.add(id);
      const step = steps[id];
      if (step === void 0 || typeof step === "string" && step !== "one") continue;
      if (typeof step === "object" && name && (step.char === "/" || first && step.char === "." && states.has(id) && !["name", "all"].includes(steps[id - 1]))) continue;
      const next = /* @__PURE__ */ new Set();
      enter(next, id + 1);
      open3.push(...next);
    }
    return out;
  };
  return (path, filled2) => {
    let states = /* @__PURE__ */ new Set(), before = "/";
    enter(states, 0);
    for (const c of path.split("")) {
      const first = before === "/";
      before = c;
      filled2?.(states.size);
      if (filled2 && (c === ANY_TEXT || c === ANY_NAME)) {
        states = reached(states, c === ANY_NAME, first);
        continue;
      }
      const next = /* @__PURE__ */ new Set();
      for (const id of states) {
        if (id < 0) {
          next.add(id);
          if (c === "/") enter(next, -id);
          continue;
        }
        const step = steps[id];
        if (step === void 0) continue;
        if (typeof step === "object") {
          if (step.char === c) enter(next, id + 1);
        } else if (step === "one") {
          if (c !== "/") enter(next, id + 1);
        } else if (step === "all" || c !== "/") enter(next, id);
      }
      if (!next.size) return false;
      states = next;
    }
    return states.has(steps.length);
  };
}

// node_modules/@cedarloom/guard/src/shell-text.mjs
var LONG = /^--?(?:debug|debugger|dump-po-strings|dump-strings|help|init-file|login|noediting|noprofile|norc|posix|pretty-print|protected|rcfile|restricted|verbose|version|wordexp)$/;
var VALUED2 = /^--?(?:init-file|rcfile)$/;
function values(letters, next, shell) {
  if (shell === "bash" || shell === "dash") return letters.replace(shell === "bash" ? /[^oO]/g : /[^o]/g, "").length;
  const named3 = letters.endsWith("o") && letters.indexOf("o") === letters.length - 1 && !(shell === "ksh" && /^[-+]/.test(next));
  return named3 || shell === "ksh" && letters.endsWith("T") ? 1 : 0;
}
function open(word2) {
  const rest = shown2(word2).replace(/\$(?:\w+|\{\w+\}|[@*#?!$-])/g, "");
  return filled(word2) && /^[-+$`]/.test(shown2(word2)) && (word2.includes(SPLIT) || /[$`]/.test(rest) || /^[-+\w\s=]*$/.test(rest));
}
function find(words, shell) {
  let [k, command, letters, loose] = [1, false, false, 0];
  for (; k < words.length; k++) {
    const word2 = words[k];
    if (open(word2)) return { text: command ? k : 0, file: 0, open: k, loose };
    if (!/^[-+]/.test(word2)) break;
    if (word2 === "-" || word2 === "--" || word2 === "+" && (shell === "ksh" || shell === "zsh")) {
      k++;
      break;
    }
    let taken = 0;
    if (word2.startsWith("--") || shell === "zsh" && /^\+-./.test(word2) || shell === "bash" && !letters && LONG.test(word2)) taken = shell === "bash" && VALUED2.test(word2) || shell === "zsh" && word2.slice(1) === "-emulate" ? 1 : 0;
    else {
      letters = true;
      const own = shell === "ksh" || shell === "zsh" ? word2.replace(/o.*$/s, "o") : word2;
      command ||= own.includes("c");
      taken = values(own === word2 ? word2.slice(1) : "", words[k + 1] ?? "", shell);
      if (shell === "zsh" && (own.includes("b") || own.endsWith("-"))) {
        k += taken + 1;
        break;
      }
      if (shell === "ksh" && taken && word2.endsWith("o") && open(words[k + 1] ?? "")) {
        if (command) return { text: k, file: 0, open: k + 1, loose };
        loose ||= k + 1;
      }
    }
    const value = words.slice(k + 1, k + 1 + taken).findIndex((w) => w.includes(SPLIT));
    if (value >= 0) return { text: command ? k : 0, file: 0, open: k + 1 + value, loose };
    k += taken;
  }
  const place = k < words.length ? k : 0;
  return { text: command ? place : 0, file: command ? 0 : place, open: 0, loose };
}
function commandOption(word2) {
  const [, letters, rest] = /^[-+]([A-Za-z0-9]*)(.*)$/s.exec(word2) ?? ["", "", ""];
  return letters.includes("c") && (letters.includes("o") && letters.split("o")[0].includes("c") || filled(word2) || !/[^-\s]/.test(rest));
}
function shellTexts(words) {
  const named3 = words.findIndex((w, k) => k > 0 && /^-[A-Za-z]*$/.test(w) && w.includes("c"));
  const next = named3 < 0 ? 0 : words[named3 + 1] === "--" ? named3 + 2 : named3 + 1;
  const found = ["bash", "dash", "ksh", "zsh"].map((shell) => find(words, shell));
  const unread2 = found.some((f) => f.open && (f.text || words.some((w, k) => k > f.open && commandOption(w))));
  const places2 = new Set(found.map((f) => f.open ? 0 : f.text).filter(Boolean));
  const script = !places2.size || !next || words[next] === void 0;
  if (next) places2.add(next);
  const first = Math.min(...found.flatMap((f) => [f.open, f.loose]).filter(Boolean));
  const files = new Set(found.map((f) => f.file).filter(Boolean));
  const others = words.filter((_, k) => !places2.has(k) && (k >= first || files.has(k)));
  return { texts: [...words.filter((_, k) => places2.has(k)), ...others.filter((w) => !filled(w))], maybe: others.filter(filled), script, unread: unread2 };
}

// node_modules/@cedarloom/guard/src/arguments.mjs
var PLACE = /^[1-9@*]$/;
var ALL = /\$\{?[@*]/;
var USES = /\$\{?[1-9@*]/;
var EXPANSION2 = /\$(?:([1-9@*]|[A-Za-z_]\w*)|\{([1-9@*]|[A-Za-z_]\w*)\})/g;
var NAME2 = /^[A-Za-z_]\w*$/;
var ASSIGNED = /^([A-Za-z_]\w*)=(.*)$/s;
var DECLARES = /* @__PURE__ */ new Set(["", "declare", "export", "local", "readonly", "typeset"]);
var DEEPEST2 = 6;
var MOST_ROUNDS = 48;
function held2(name, values2) {
  for (let at = values2; at; at = PLACE.test(name) ? null : at.outer) if (at.own.has(name)) return at.own.get(name);
  return void 0;
}
function written2(name, values2) {
  const words = held2(name, values2);
  if (words) charge(words.reduce((sum, w) => sum + w.length + 1, 0));
  return words;
}
function fillIn(word2, values2) {
  const bare = word2.replaceAll(SPLIT, ""), all2 = /^\$(?:@|\{@\})$/.test(bare) ? written2("@", values2) : void 0;
  if (all2) return all2;
  const long = /[\s(]/.test(bare);
  const text = bare.replace(EXPANSION2, (as, plain, braced2) => {
    const name = plain ?? braced2;
    return PLACE.test(name) || !long ? written2(name, values2)?.join(" ") ?? as : as;
  });
  if (text === bare) return [word2];
  charge(text.length);
  return !word2.includes(SPLIT) ? [text] : filled(text) ? [text + SPLIT] : text.split(/\s+/).filter(Boolean);
}
function hand(values2, args) {
  charge(args.length);
  for (let k = 0; k < 9; k++) values2.own.set(`${k + 1}`, args[k] === void 0 || filled(args[k]) ? void 0 : [args[k]]);
  const all2 = args.map((arg, k) => filled(arg) ? `$${k + 1}` : arg);
  for (const name of "@*") values2.own.set(name, all2);
  return values2;
}
function block(calls, from2, change) {
  let depth = 0, to = from2;
  for (; to < calls.length; to++) if ((depth += change(calls[to])) <= 0) break;
  charge(to - from2);
  return to < calls.length ? calls.slice(from2, to + 1) : null;
}
function braces(words) {
  const lead = words.findIndex((w) => !KEYWORDS.has(w));
  return (lead < 0 ? words : [...words.slice(0, lead), words.at(-1)]).reduce((sum, w) => sum + (w === "{" ? 1 : w === "}" ? -1 : 0), 0);
}
var loops = ([first]) => first === "do" ? 1 : first === "done" ? -1 : 0;
function withArguments(calls) {
  if (!calls.some((words) => words.some((w) => USES.test(w)))) return calls;
  const bodies = new Map(calls.flatMap((words, k) => {
    if (calls[k + 1]?.[0] !== "{") return [];
    const [first = "", ...more] = words.filter((w) => !KEYWORDS.has(w));
    return first && (!more.length || first === "function") ? [[more.at(-1) ?? first, block(calls, k + 1, braces) ?? calls.slice(k + 1)]] : [];
  }));
  const within2 = new Set([...bodies.values()].flat());
  const out = [...calls], seen = /* @__PURE__ */ new Set(), states = /* @__PURE__ */ new Map();
  const change = (values2, name, words) => {
    const key = `${values2.state} ${name} ${words.join("\n")}`;
    charge(key.length);
    values2.state = states.get(key) ?? states.size + 1;
    states.set(key, values2.state);
  };
  const set = (values2, name, word2) => {
    change(values2, name, word2 === void 0 ? [] : [word2]);
    values2.own.set(name, word2 === void 0 ? void 0 : [word2]);
  };
  const read2 = (list, values2, depth, rounds) => {
    for (let k = 0; k < list.length; k++) {
      const words = list[k];
      if (depth || rounds > 1) charge(words.length);
      const given = words.flatMap((w) => fillIn(w, values2));
      const cli = given.findIndex((w) => CLI_FILES.has(program(w)) || CLI_PACKAGE.test(w));
      const known2 = cli < 0 ? !words.some((w) => ALL.test(w)) || !held2("@", values2)?.some(filled) : !filled(given[cli + 1] ?? "");
      if (known2 && (depth || words.some((w) => USES.test(w))) && (given.length !== words.length || given.some((w, n) => w !== words[n]))) {
        if (given.some((w) => /\bpush\b/.test(w))) charge(GIT_START);
        out.push(given);
      }
      const run2 = unwrap(given);
      if (typeof run2 === "string") continue;
      const [name = "", ...args] = run2, commands2 = bodies.get(name), dashes = args.indexOf("--");
      if (name === "for" && NAME2.test(args[0] ?? "") && args[1] === "in") {
        const loop = list[k + 1]?.[0] === "do" ? block(list, k + 1, loops) : null, turns = args.slice(2);
        const few = loop && turns.length * rounds <= MOST_ROUNDS && !turns.some(filled);
        for (const turn of few ? turns : [void 0]) {
          set(values2, args[0], turn);
          if (few) read2(loop, values2, depth, rounds * turns.length);
        }
        if (few) k += loop.length;
        continue;
      }
      if (DECLARES.has(name)) for (const w of given) {
        const [, to, value = ""] = ASSIGNED.exec(w.replaceAll(SPLIT, "")) ?? [];
        if (to) set(values2, to, value);
      }
      const handed = name === "shift" ? (held2("@", values2) ?? []).slice(Number(args[0] ?? 1)) : name === "set" && (dashes >= 0 || /^[^-+]/.test(args[0] ?? "")) ? args.slice(dashes + 1) : null;
      if (handed) {
        hand(values2, handed);
        change(values2, "@", handed);
      }
      if (!commands2 || !args.length || depth >= DEEPEST2) continue;
      const key = `${depth} ${values2.state} ${rounds} ${run2.join("\n")}`;
      charge(key.length);
      if (seen.has(key)) continue;
      seen.add(key);
      read2(commands2, hand({ own: /* @__PURE__ */ new Map(), outer: values2, state: values2.state }, args), depth + 1, rounds);
    }
  };
  read2(calls.filter((words) => !within2.has(words)), { own: /* @__PURE__ */ new Map(), outer: null, state: 0 }, 0, 1);
  return out;
}

// node_modules/@cedarloom/guard/src/calls.mjs
var EVALS = /* @__PURE__ */ new Set(["eval", "iex", "invoke-expression"]);
var CALL_FILES = SCRIPT_EXTENSIONS.map((e) => `call${e}`);
var NPM_BOOL = /* @__PURE__ */ new Set(["-y", "--yes", "--no", "-s", "--silent", "-q", "--quiet", "--verbose", "--offline", "--prefer-offline", "--prefer-online", "--ws", "--workspaces", "--include-workspace-root"]);
var alone = (option2) => option2.includes("=") || option2.startsWith("--no-") || NPM_BOOL.has(option2) || /^-[ysqdvgl]+$/.test(option2);
var RUN_IN = { C: "folder", "--dir": "folder", "--prefix": "folder", "--cwd": "folder", F: "other", "--filter": "other", "--filter-prod": "other" };
var DEEP_ALIAS = "\0alias";
var raw = [];
function shellCalls(words, depth, known2) {
  raw.push(words);
  const { texts, maybe, script, unread: unread2 } = shellTexts(words);
  if (known2 && unread2) return [words, [RUN_FILL]];
  const read2 = (text) => guardLine(text, depth + 1, false);
  const shows = maybe.flatMap((text) => read2(text.replace(/^(?:\$[\w{}$:,./-]*\s+)+(?=\$)/, "")));
  return [...script ? [words] : [], ...texts.flatMap(read2), ...shows.filter((call) => call[0] === RUN_FILL || !filled(call[0] ?? ""))];
}
var runFolders = (words, wide = false) => words.flatMap((word2, k) => {
  const { take: take2, is, value } = option(word2, words[k + 1], wide ? { ...RUN_IN, D: "folder", "--chdir": "folder" } : RUN_IN);
  const own = take2 === 1 && !word2.startsWith("--") ? value.replace(/^=/, "") : value;
  return is !== "folder" ? [] : wide && own !== value ? [own, value] : [own];
});
var MOST_READ = 16;
var IN_ENVIRONMENT = /^(?:direnv|pipenv)$/;
function runs(words) {
  const starts2 = [], name = program(words[0]);
  let running = !IN_ENVIRONMENT.test(name);
  for (let k = 1; k < words.length; ) {
    const word2 = words[k];
    if (word2.startsWith("-")) k += option(word2, words[k + 1], RUN_IN).take;
    else {
      const verb = /^(?:exec|run|recursive|multi|m)$/.test(word2);
      if (name === "yarn" ? word2 === "workspace" : name === "direnv" && word2 === "exec") {
        running = true;
        k += 2;
        continue;
      }
      running ||= verb;
      if (running && !verb && !filled(word2) && !/^(?:dlx|x|create)$/.test(word2)) starts2.push(k);
      if (starts2.length > MOST_READ) throw OVER;
      if (!verb && !/^-[^=]*$/.test(words[k - 1])) break;
      k++;
    }
  }
  return starts2;
}
function started(words, depth) {
  const starts2 = runs(words), read2 = /* @__PURE__ */ new Set();
  if (starts2.length && depth > 6) throw OVER;
  return starts2.flatMap((k) => {
    charge(words.length - k);
    const calls = inside(runFolders(words.slice(0, k)), () => guarded(words.slice(k), depth + 1));
    return words.lastIndexOf("exec", k) > 0 || SHELLS.has(program(words[k])) ? calls : calls.filter(([run2 = ""]) => !filled(run2));
  }).filter((call) => {
    const key = call.join("\n");
    return /^(?:cd|pushd)$/.test(program(call[0] ?? "")) || call[0] === IN_FOLDER || !read2.has(key) && read2.add(key);
  });
}
var gitFolders = (options) => options.flatMap((w, k) => w === "-C" ? [options[k + 1] ?? ""] : []);
var inFolder = (folder) => [IN_FOLDER, folder];
var within = [];
var pushed = [];
function inside(folders, read2) {
  const outer = within;
  if (folders.length) within = [...outer, ...folders];
  try {
    return read2();
  } finally {
    within = outer;
  }
}
function guarded(words, depth) {
  raw.push(words);
  const folders = [], rest = unwrap(words, folders);
  if (within.length && /^(?:cd|pushd)$/.test(program(rest[0] ?? ""))) within.push(rest.slice(1).find((w) => !w.startsWith("-")) ?? "~");
  return [...folders.map(inFolder), ...inside(folders, () => ran(rest, depth))];
}
var SETTINGS = /^(?:config|flow|merge|triggers|watch)$/;
var marked = (words, at, own = true) => {
  const settings = words.slice(at).some((w) => SETTINGS.test(w));
  return words.map((w, k) => filled(w) && (k === at ? own : k > at && settings) ? w + FILLED : w);
};
var RUNS = /^(?:-(?!F$|-(?:filter|check|test)$).*|exec|x|dlx|run|tsx)$/s;
var SEARCH = /^(?:[ef]?grep|rg)$/;
function ran(rest, depth) {
  if (typeof rest === "string") return guardLine(rest, depth + 1, false);
  const name = program(rest[0] ?? ""), sub = rest.findIndex((w, k) => k > 0 && !w.startsWith("-") && !GIT_VALUES.has(rest[k - 1]));
  if ((name === "git" || filled(rest[0] ?? "")) && shown2(rest[sub] ?? "").toLowerCase() === "push") pushed.push([...within]);
  if (EVALS.has(name)) return guardLine(rest.slice(1).join(" "), depth + 1, false);
  if (filled(rest[0] ?? "")) return [rest, ...guarded(rest.slice(1), depth + 1), ...shellCalls(["sh", ...rest.slice(1)], depth, false), ...guarded(["eval", ...rest.slice(1)], depth)];
  if (name === "find") return [rest, ...rest.flatMap((w, k) => {
    if (!/^-(?:exec|execdir|ok|okdir)$/.test(w)) return [];
    const end = rest.findIndex((e, j) => j > k && (e === ";" || e === "+"));
    charge((end < 0 ? rest.length : end) - k);
    return guarded(rest.slice(k + 1, end < 0 ? rest.length : end).map((e) => e.includes("{}") ? e.replaceAll("{}", "$") + SPLIT : e), depth + 1);
  })];
  if (name === "parallel") {
    const end = rest.findIndex((w) => /^:::[:+]*$/.test(w));
    const command = rest.slice(1, end < 0 ? rest.length : end);
    const first = command.findIndex((w) => !w.startsWith("-"));
    if (first < 0) return [rest, [RUN_FILL]];
    return [rest, ...command.flatMap((w, k) => {
      if (w.startsWith("-") || k < first || k > first && /^\{[^{}\s]*\}$/.test(w)) return [];
      const line = command.slice(k).join(" ");
      const placed = line.replace(/\{[^{}\s]*\}/g, "$P");
      return guardLine(placed === line ? `${line} $P` : placed, depth + 1, false);
    })];
  }
  if (name === "gh" && rest[1] === "alias" && (rest[2] === "set" || rest[2] === "import")) {
    const [, expansion] = rest.slice(3).filter((w) => !w.startsWith("-"));
    if (rest[2] === "import" || expansion === void 0 || expansion === "-") return [rest, [RUN_FILL]];
    const shell = expansion.startsWith("!") || rest.some((w) => w === "--shell" || /^-[A-Za-z]*s[A-Za-z]*$/.test(w));
    return [rest, ...shell ? guardLine(expansion.replace(/^!/, ""), depth + 1, false) : guarded(["gh", ...aliasWords(expansion)], depth + 1)];
  }
  if (name === "pwsh" || name === "powershell") {
    const flag = rest.findIndex((w, k) => k > 0 && /^-c(o(m(m(a(n(d)?)?)?)?)?)?$/i.test(w));
    return flag > 0 ? guardLine(rest.slice(flag + 1).join(" "), depth + 1, false) : [rest];
  }
  if (SHELLS.has(name)) return shellCalls(rest, depth, true);
  if (/^git-credential(-|$)/.test(name)) return [["git", name.slice(4), ...rest.slice(1)]];
  if (CLI_FILES.has(name)) return [["cedarloom", ...marked(rest, 1).slice(1)]];
  const called = scriptCommand(rest[0] ?? "");
  if (called) return [marked(["cedarloom", called, ...rest.slice(1)], 1), rest];
  if (IN_ENVIRONMENT.test(name)) return [rest, ...started(rest, depth)];
  if (RUNNERS.has(name)) {
    const out = [];
    const npmLike = name === "npm" || name === "npx";
    const dash = npmLike ? rest.indexOf("--") : -1;
    const npmEnd = npmLike ? dash > 0 ? dash : rest.length : 0;
    const pushWithNpmVariants = (prefix, tail, beforeDash) => {
      out.push([...prefix, ...tail]);
      if (!npmLike || beforeDash < 0) return;
      const head = tail.slice(0, beforeDash);
      const hasDash = tail[beforeDash] === "--";
      if (!hasDash && !head.some((w) => w.startsWith("-"))) return;
      const after = hasDash ? tail.slice(beforeDash + 1) : tail.slice(beforeDash);
      let variants = [[]];
      for (let j = 0; j < head.length; j++) {
        const w = head[j];
        charge(variants.length);
        if (!w.startsWith("-")) {
          for (const v of variants) v.push(w);
          continue;
        }
        if (alone(w) || j + 1 >= head.length || head[j + 1].startsWith("-")) continue;
        const nextWord = head[j + 1];
        const expanded = [];
        for (const v of variants) {
          expanded.push(v);
          if (expanded.length < 16) expanded.push([...v, nextWord]);
        }
        variants = expanded;
        j += 1;
      }
      for (const v of variants) {
        charge(v.length + after.length);
        out.push([...prefix, ...v, ...after]);
      }
    };
    if (npmLike) {
      for (let k = 1; k < npmEnd; k++) {
        const w = rest[k];
        if ((w === "--call" || /^-[A-Za-z]*c$/.test(w)) && rest[k + 1] !== void 0) {
          out.push(...guardLine(rest[k + 1], depth + 1, false));
        } else if (/^(?:--call|-[A-Za-z]*c)=/.test(w)) {
          out.push(...guardLine(w.slice(w.indexOf("=") + 1), depth + 1, false));
        }
      }
    }
    const script = npmLike || ["npx", "pnpm", "yarn", "bunx"].includes(name) ? -1 : rest.findIndex((w, k) => k > 0 && /^[^-].*\.[cm]?[jt]s$/.test(w) && !rest[k - 1].startsWith("-"));
    const runner = /^(?:p?np[mx]|yarn|bunx?|corepack|tsx)\b/.test(program(rest[script] ?? ""));
    for (let k = 1; k < rest.length; k++) {
      const w = rest[k];
      if (script > 0 && k > script && !runner && w === "CedarLoom") continue;
      if (CALL_FILES.includes(program(w))) {
        charge(rest.length);
        out.push(rest.slice(k));
      }
      const isPkg = CLI_PACKAGE.test(shown2(w)) && !/^(-p|--package)$/.test(rest[k - 1] ?? "");
      if (CLI_FILES.has(program(w)) || isPkg) {
        charge(rest.length);
        let next = k + 1;
        while (rest[next]?.startsWith("-") || CLI_FILES.has(program(rest[next] ?? ""))) next += 1;
        const before = rest.slice(1, k), search = before.some((p, i) => SEARCH.test(program(p)) && !/^-(?!(?:-|y|-yes|q|-quiet)$)/.test(before[i - 1] ?? ""));
        const call = search ? rest : marked(rest, next, before.every((p) => RUNS.test(p) || CLI_PACKAGE.test(p)));
        pushWithNpmVariants(["cedarloom"], call.slice(next), npmEnd - next);
        if (npmLike && k < npmEnd && next > k + 1) pushWithNpmVariants(["cedarloom"], call.slice(k + 1), npmEnd - (k + 1));
      }
      const command = scriptCommand(w);
      if (command) charge(rest.length);
      if (command && (command === "ext" || rest.slice(1, k).every((p, i) => RUNS.test(p) || RUNNERS.has(program(p.replace(/(?<=.)@[^/@]*$/, ""))) || !p.startsWith("-") && rest[i].startsWith("-") && !alone(rest[i])))) {
        let next = k + 1;
        while (rest[next]?.startsWith("-")) next += 1;
        const from2 = (at) => pushWithNpmVariants(["cedarloom", command], marked(["cedarloom", command, ...rest.slice(at)], 1).slice(2), npmEnd - at);
        from2(next);
        if (npmLike && k < npmEnd && next > k + 1) from2(k + 1);
      }
    }
    return [...runFolders(rest, true).map(inFolder), rest, .../^(?:pnpm|yarn|bun)$/.test(name) ? started(rest, depth) : [], ...out];
  }
  if (name !== "git") return [rest];
  return [...gitFolders(rest.slice(0, sub < 0 ? rest.length : sub)).map(inFolder), rest, ...aliased(rest, depth)];
}
function aliasWords(value) {
  const out = [];
  let word2 = null;
  let quote = "";
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (!quote && /\s/.test(c)) {
      if (word2 !== null) out.push(word2);
      word2 = null;
      continue;
    }
    if (!quote && (c === "'" || c === '"')) quote = c;
    else if (c === quote) quote = "";
    else word2 = (word2 ?? "") + (c === "\\" && quote !== "'" ? value[++i] ?? "" : c);
    word2 ??= "";
  }
  return word2 === null ? out : [...out, word2];
}
function aliased(words, depth) {
  const set = /* @__PURE__ */ new Map();
  let i = 1;
  for (; (words[i] ?? "").startsWith("-"); i += GIT_VALUES.has(words[i] ?? "") ? 2 : 1) {
    const [key = "", ...value] = words[i] === "-c" ? (words[i + 1] ?? "").split("=") : [];
    if (/^alias\./i.test(key)) set.set(key.slice(6).toLowerCase(), value.join("="));
  }
  const sub = (words[i] ?? "").toLowerCase();
  for (let name = sub, seen = /* @__PURE__ */ new Set(); set.has(name); ) {
    if (seen.has(name)) return [];
    seen.add(name);
    const value = set.get(name);
    if (value.startsWith("!")) break;
    name = (aliasWords(value)[0] ?? "").toLowerCase();
  }
  const runs22 = sub === "config" ? words.flatMap((w, k) => k > i && /^alias\./i.test(w) && words[k + 1] !== void 0 ? [[words[k + 1], [], []]] : []) : set.has(sub) ? [[set.get(sub), words.slice(1, i), words.slice(i + 1)]] : [];
  if (runs22.length && depth > 3) return [["git", DEEP_ALIAS]];
  return runs22.flatMap(([value, options, args]) => value.startsWith("!") ? inside(gitFolders(options), () => guardLine([value.slice(1), ...args].join(" "), depth + 1, false)) : guarded(["git", ...options, ...aliasWords(value), ...args], depth + 1));
}
function arithmetic(sub) {
  if (!/^\([\s\S]*\)$/.test(sub.text)) return [sub];
  const inner = [];
  const sum = sub.text.slice(1, -1).replace(/\$\(([^()]*)\)|\$\{?\w+\}?/g, (_, text) => {
    if (text !== void 0) inner.push({ text, skip: false });
    return "0";
  });
  return /^[\w\s()+*/%<>=!&|^~?:,-]*$/.test(sum) && !/[\w)]\s+[\w(]|\w\(/.test(sum) ? inner : [sub];
}
function guardLine(line, depth, skip, scripts = false) {
  if (depth > 6) throw OVER;
  const found = [];
  const lines = line.includes("\\\n") ? [line, line.replaceAll("\\\n", "")] : [line];
  const calls = lines.flatMap((text) => READINGS.flatMap((shell) => withArguments(commands(text, found, shell, skip, scripts)))).flatMap((words) => guarded(words, depth));
  const subs = /* @__PURE__ */ new Map();
  for (const sub of found.flatMap(arithmetic)) subs.set(sub.text, (subs.get(sub.text) ?? true) && sub.skip);
  return [...calls, ...[...subs].flatMap(([text, free]) => guardLine(text, depth + 1, free, scripts))];
}
var BIN = /(?:^|[/=]|^-\w*C)\.?bin\/*$/;
var IN_BIN = /(?:^|[/=])\.?bin\/[^/]+$/;
var PUTS2 = /* @__PURE__ */ new Set(["chmod", "cp", "install", "ln", "mv"]);
var IN_FILLED = /[$`].*\/[\w.-]+$/;
var BUILTINS = /* @__PURE__ */ new Set(["cd", "echo", "false", "kill", "printf", "pwd", "test", "true"]);
var PAGE = /^(?!-)(?:[^:#?*[\]{}`$()\0\u0001]|\$\w|\$\{\w+\})+\.html$/i;
function runsWritten() {
  const names2 = (words) => words.map(program).filter((file) => !/^(?:\d*|-.*|null)$/.test(file));
  const files = /* @__PURE__ */ new Set(["stdin", ...names2([...written, ...raw.flatMap((words) => words.slice(words.findIndex((w) => program(w) === "tee") + 1 || words.length))])]);
  const calls = raw.map((words) => unwrap(words)).filter((run2) => typeof run2 !== "string").map((run2) => run2.map(shown2));
  const leads = raw.flatMap((words) => {
    const run2 = unwrap(words);
    return typeof run2 === "string" ? words : [...words.slice(0, Math.max(0, words.length - run2.length)), run2[0] ?? ""];
  });
  const programs = new Set(leads.filter((w) => !w.includes("/")).map(program));
  const builtin = (file) => BUILTINS.has(file) && raw.every((words) => !words.slice(words.findIndex((w) => !KEYWORDS.has(w)) + 1).includes(file));
  const runs22 = (words) => names2(words).some((file) => programs.has(file) || /[$`{*?[]/.test(file));
  const moved = calls.some(([head = "", ...args]) => /^(?:cd|pushd)$/.test(head) && args.some((w) => BIN.test(w)));
  if (runs22(written.filter((to) => IN_BIN.test(to) || moved && !to.includes("/")))) return true;
  const links = calls.some(([head = "", ...args]) => program(head) === "ln" || program(head) === "cp" && args.some((w) => /^-\w*s|^--s/.test(w)));
  const opened = raw.flatMap((words) => {
    const run2 = unwrap(words);
    return typeof run2 !== "string" && program(run2[0] ?? "") === "open" ? [run2.slice(1)] : [];
  });
  if (opened.some((args) => links || !args.length || args.some((w) => !PAGE.test(w) || !files.has(program(w))))) return true;
  return calls.some((words) => {
    const [head = "", ...args] = words, name = program(head), into = moved || args.some((w) => BIN.test(w));
    if (name === "tar" && into && args.some((w, k) => (k ? /^-\w*x|^--(?:extract|get)$/ : /^-?\w*x|^--(?:extract|get)$/).test(w))) return true;
    if (!reads(words) && runs22(into ? args : args.filter((w) => IN_BIN.test(w)))) return true;
    if (PUTS2.has(name) && runs22(args.slice(-1).filter((w) => IN_FILLED.test(w) && !builtin(program(w))))) return true;
    if (SHELLS.has(name) && args.every((w) => /^[-+](?!-(?:version|help)$)/.test(w))) return true;
    return SHELLS.has(name) || head === "." || head === "source" ? args.some((w) => files.has(program(w))) : head.includes("/") && files.has(name);
  });
}
function pushedIn(command) {
  pushed = [];
  readCalls(command);
  return [...new Map(pushed.map((folders) => [folders.join("\n"), folders])).values()];
}
function readCalls(command) {
  const read2 = (scripts) => {
    forgetRedirects();
    raw = [];
    return guardLine(command, 0, true, scripts);
  };
  const calls = read2(false);
  return { calls: data && runsWritten() ? read2(true) : calls, raw, redirects, written };
}
function plainCalls(words) {
  forgetRedirects();
  raw = [];
  return { calls: guarded(words, 0), raw, redirects, written };
}

// node_modules/@cedarloom/guard/src/known-values.mjs
var PLAIN2 = /^[\w@%+=:,./ -]*$/;
var ONE_WORD = /^[\w@%+:,./-][\w@%+=:,./-]*$/;
var runs2 = (value) => value.trim() !== "" && value.trim().split(/ +/).every((word2) => ONE_WORD.test(word2));
var MOST = 48;
var MOST_CHARACTERS = 1e5;
var MOST_WORDS = 1e4;
function known(command, env, cwd) {
  const read2 = command.includes("$") ? readShell(command, enters(cwd, env["HOME"])) : null;
  if (!read2) return [command];
  const { sets, uses, programs, assigned, loops: loops2 } = read2;
  let words = 0;
  const inLoop = ({ name, loop }) => loop !== void 0 && !assigned.has(name);
  const given = (pieces, seen) => {
    if (++words > MOST_WORDS) return null;
    let out = [""];
    for (const piece of pieces) {
      const values2 = piece === null ? null : typeof piece === "string" ? [piece] : piece.fallback === void 0 ? valuesOf(piece, seen) : sets.has(piece.name) ? null : [piece.fallback, ...env[piece.name] ? [env[piece.name]] : []];
      if (!values2) return null;
      out = out.flatMap((text) => values2.map((value) => text + value));
      if (out.length > MOST || out.some((text) => text.length > MOST_CHARACTERS)) return null;
    }
    return out.every((text) => PLAIN2.test(text)) ? out : null;
  };
  function valuesOf({ name, sure, loop }, seen = []) {
    const held4 = sets.get(name) && inLoop({ name, loop }) ? loops2[loop].words : sets.get(name);
    if (held4 === void 0) return name === "HOME" && env["HOME"] && PLAIN2.test(env["HOME"]) ? [env["HOME"]] : null;
    if (!held4 || !sure || seen.includes(name)) return null;
    const out = [];
    for (const w of held4) {
      const values2 = given(w.pieces, [...seen, name]);
      if (!values2) return null;
      out.push(...values2, ...w.splits ? values2.flatMap((v) => v.split(" ")) : []);
    }
    return [...new Set(out)];
  }
  const harmless = (w) => given(w.pieces, [])?.every((v) => runs2(v) && !NAMED.has(v.trim().split(" ")[0])) ?? (w.pieces.some((p) => typeof p === "string" && p.includes("/")) && w.pieces.every((p) => p === null || typeof p === "string" || sets.get(p.name) === void 0 || sets.get(p.name)?.every((s) => s.pieces.every((q) => typeof q !== "string" || !/\s/.test(q)))));
  if (!programs.every(harmless)) return [command];
  const alone2 = new Set(programs.filter((w) => w.pieces.length === 1).map((w) => w.from));
  const places2 = uses.map((use) => ({ ...use, values: valuesOf(use) })).filter((use) => use.values?.every((v) => use.quoted || ONE_WORD.test(v) || alone2.has(use.from) && runs2(v)));
  const longest = places2.reduce((sum, { values: values2 }) => sum + Math.max(...values2.map((v) => v.length)), command.length);
  let texts = [/* @__PURE__ */ new Map()];
  const setAt = (name) => (assigned.get(name) ?? 0) + loops2.filter((l) => l.name === name).length;
  const key = (use) => setAt(use.name) < 2 ? use.name : `${use.name} ${inLoop(use) ? `loop ${use.loop}` : use.from}`;
  for (const [name, values2] of new Map(places2.map((p) => [key(p), p.values]))) {
    texts = texts.flatMap((t) => values2.map((v) => new Map([...t, [name, v]])));
    if (texts.length > MOST || texts.length * longest > MOST_CHARACTERS) return [command];
  }
  places2.sort((a, b) => a.from - b.from);
  return [...new Set(texts.map((t) => {
    let at = 0;
    return places2.map((use) => {
      const { from: from2, to } = use;
      const part = command.slice(at, from2) + t.get(key(use));
      at = to;
      return part;
    }).join("") + command.slice(at);
  }))];
}

// node_modules/@cedarloom/guard/src/own-rules.mjs
var WORK = 5e6;
var SPENT = new Error("its own rules in guard.rules take too long on it: split the call, or give the rules fewer wildcards");
var left = WORK;
var charge2 = (n) => {
  if ((left -= n) < 0) throw SPENT;
};
var LOOK = 400;
var OPEN = new RegExp(`[${ANY_TEXT}${ANY_NAME}]`);
var compiled = /* @__PURE__ */ new Map();
function globOf(text) {
  let glob = compiled.get(text);
  if (!glob) {
    const parts = text.split(/\*\*\/?|\*|\?/), start = parts[0], end = parts.at(-1), wild = text.slice(start.length, text.length - end.length);
    let matches;
    const ends = parts.length === 2 && /^\*\*?$/.test(wild) ? (of) => of.length >= start.length + end.length && of.startsWith(start) && of.endsWith(end) && (wild === "**" || !of.slice(start.length, of.length - end.length).includes("/")) : null;
    compiled.set(text, glob = { text, start, end, holds: parts.reduce((a, b) => b.length > a.length ? b : a), matches: (of, spend) => ends && !OPEN.test(of) ? ends(of) : (matches ??= globMatcher(text))(of, spend) });
  }
  return glob;
}
var textOf2 = (text) => {
  const at = text.search(OPEN);
  return { text, sure: at < 0 ? text : text.slice(0, at), last: at < 0 ? text : text.slice(Math.max(text.lastIndexOf(ANY_TEXT), text.lastIndexOf(ANY_NAME)) + 1) };
};
function fits2({ text: glob, start, end, holds: holds2, matches }, { text, sure, last }) {
  charge2(2);
  if (!start.startsWith(sure) && !sure.startsWith(start) || !end.endsWith(last) && !last.endsWith(end)) return false;
  if (sure === text && start === glob) return glob === text;
  charge2(text.length >> 3);
  if (sure === text && !text.includes(holds2)) return false;
  charge2(20);
  return matches(text, charge2);
}
function closing2(word2, start, close) {
  let depth = 1;
  for (let i = start; i < word2.length; i++) {
    const c = word2[i];
    if (c === close && --depth === 0) return i;
    if (`'"\\#`.includes(c) || close === "}" && "{$`".includes(c)) return -1;
    if (close === ")" && c === "(") depth++;
  }
  return -1;
}
function open2(word2) {
  if (!/[$`]/.test(word2)) return word2.replaceAll(SPLIT, "");
  let out = "";
  for (let i = 0; i < word2.length; i++) {
    const c = word2[i], next = word2[i + 1];
    if (c !== "$" && c !== "`") {
      if (c !== SPLIT) out += c;
      continue;
    }
    const close = c === "`" ? "`" : next === "(" ? ")" : next === "{" ? "}" : "";
    const name = close ? "" : /^(?:[A-Za-z_]\w*|[=~^+]?[\d@*#?!$-]|[=~^+][A-Za-z_]\w*)/.exec(word2.slice(i + 1, i + 257))?.[0] ?? "";
    if (!close && !name && !word2.includes(SPLIT)) {
      out += c;
      continue;
    }
    out += ANY_TEXT;
    if (!close) {
      i += name.length;
      continue;
    }
    const end = closing2(word2, i + (close === "`" ? 1 : 2), close);
    if (end < 0) return out;
    i = end;
  }
  return out;
}
function braced(word2) {
  let words = [word2];
  for (let at = 0; at < words.length; ) {
    const [, before = "", list, after = ""] = /^(.*?)\{([^{}\s'"`]*,[^{}\s'"`]*)\}(.*)$/s.exec(words[at]) ?? [];
    if (list === void 0 || words[at].endsWith("$", before.length)) at++;
    else words = [...words.slice(0, at), ...list.split(",").map((one) => before + one + after), ...words.slice(at + 1)];
    if (words.length > 50) return ["$@"];
  }
  return words.filter(Boolean);
}
var flat = (text) => text.replaceAll("/", "");
var wordOf = (word2) => {
  const read2 = open2(word2);
  return { ...textOf2(flat(read2)), word: read2, split: word2.includes(SPLIT) || /\$@|\$\{@|\[@\]/.test(word2) };
};
var isOption = ({ text }) => text.startsWith("-");
var takes = (words, k) => k > 0 && isOption(words[k]) && !words[k].text.includes("=") && words[k].text !== "--";
function entryOf({ command, option: option2, path }) {
  const [first = "", ...rest] = command?.split(" ") ?? [], cut = option2?.indexOf("=") ?? -1, name = cut < 0 ? option2 ?? "" : option2.slice(0, cut);
  return {
    command: command === void 0 ? null : [program(first), ...rest].map((word2) => globOf(flat(word2))),
    option: option2 === void 0 ? null : { whole: globOf(flat(option2)), name: globOf(flat(name)), value: cut < 0 ? null : globOf(flat(option2.slice(cut + 1))), letter: /^-[^-*?]$/.test(name) ? name[1] : null },
    path
  };
}
var formOf = (words) => ({ name: textOf2(flat(program(words[0]?.word ?? ""))), words });
function commandFits([first, ...globs], { name, words }) {
  if (!words.length || !words[0].split && !fits2(first, name)) return false;
  if (words[0].split) return true;
  let at = /* @__PURE__ */ new Set([1]);
  const last = words.findLastIndex((word2) => !isOption(word2));
  for (const glob of globs) {
    const next = /* @__PURE__ */ new Set(), reach = [...at], seen = /* @__PURE__ */ new Set();
    for (const k of reach) {
      const word2 = words[k];
      if (!word2 || seen.has(k)) continue;
      seen.add(k);
      if (word2.split) return true;
      if (!(k < last && word2.text.startsWith(ANY_TEXT) && takes(words, k - 1)) && fits2(glob, word2)) next.add(k + 1);
      if (isOption(word2) || word2.text.startsWith(ANY_TEXT)) reach.push(k + 1);
      if (takes(words, k)) reach.push(k + 2);
    }
    if (!next.size) return false;
    at = next;
  }
  return true;
}
function lettersOf(words, text) {
  const [, letters = "", name] = /^-([A-Za-z\d]+)(=|-\w)?/.exec(text) ?? [];
  if (words[0].text === "git" && words.some((word2) => word2.text === "commit")) return letters.replace(/(?<=[mFCc]).*/, "");
  return name ? "" : letters;
}
function optionFits({ whole: whole3, name, value, letter }, words) {
  return words.some((word2, k) => {
    if (!k) return false;
    const { text, split } = word2;
    if (split) return true;
    if (!isOption(word2)) return false;
    const at = text.indexOf("="), named3 = at < 0 ? word2 : textOf2(text.slice(0, at));
    if (value === null) return fits2(name, named3) || letter !== null && lettersOf(words, text).includes(letter);
    const next = words[k + 1], given = (rest) => rest ? fits2(value, textOf2(rest)) : next !== void 0 && (next.split || fits2(value, next));
    if (fits2(whole3, word2) || at < 0 && fits2(name, word2) && given("")) return true;
    const by = letter === null ? -1 : text.indexOf(letter);
    return by > 0 && /^-[A-Za-z\d]*$/.test(text.slice(0, by)) && given(text.slice(by + 1));
  });
}
var STARTERS = /^(?:\.|source|doas|python[\d.]*|ruby|perl|php|uvx?|pipx|pipenv|poetry|pdm|hatch|bundle|mise|asdf|direnv|dotenvx?|cross-env|corepack|conda|mamba|nix|coproc|unbuffer|chronic|strace|ionice|busybox|systemd-run)$/;
var VERBS = /^(?:exec|run|x|dlx|tool|recursive|workspace|develop|shell)$/;
var starts = (name) => RUNNERS.has(name) || SHELLS.has(name) || STARTERS.test(name);
var unversioned = (word2) => ({ ...word2, word: word2.word.replace(/(?<=[^/])@[^/@]*$/, "") });
function startsIn(words) {
  const out = words.flatMap(({ text }, k) => k && text === "--" && k + 1 < words.length ? [k + 1] : []), name = program(words[0]?.word ?? "");
  if (name === "function" && words[2]?.text === "{" && words.length > 3) out.push(3);
  if (!starts(name)) return out;
  const reach = [1], seen = /* @__PURE__ */ new Set();
  for (const k of reach) {
    const word2 = words[k];
    if (!word2 || seen.has(k)) continue;
    seen.add(k);
    charge2(words.length);
    if (isOption(word2)) reach.push(k + 1, ...takes(words, k) ? [k + 2] : []);
    else {
      out.push(k);
      if (VERBS.test(word2.text)) reach.push(k + 1, ...word2.text === "workspace" || name === "direnv" ? [k + 2] : []);
      else if (ASSIGNMENT.test(word2.word) || starts(program(word2.word))) reach.push(k + 1);
    }
  }
  return out;
}
var forms = (words) => [formOf(words), ...startsIn(words).map((k) => formOf([unversioned(words[k]), ...words.slice(k + 1)]))];
var HELD = 1e3;
var NOT_OWN = /\/(?:node_modules|\.git)(?:\/|$)/;
function diskOf({ start, env, disk: disk2 }) {
  const reals = /* @__PURE__ */ new Map(), gone = /* @__PURE__ */ new Set();
  const real = (path, hops = 40) => {
    const kept = reals.get(path);
    if (kept !== void 0) return kept;
    const up = dirname2(path), name = basename2(path);
    let to = path;
    if (up !== path) {
      const folder = real(up, hops), at = `${folder === "/" ? "" : folder}/${name}`;
      to = name === ".." ? dirname2(folder) : name === "." ? folder : at;
      if (gone.has(folder)) {
        if (to === at) gone.add(at);
      } else if (to === at && hops) {
        charge2(LOOK);
        try {
          const found = lstatSync3(at, { throwIfNoEntry: false });
          if (!found) gone.add(at);
          else if (found.isSymbolicLink()) to = real(from(folder, readlinkSync2(at)), hops - 1);
        } catch {
        }
      }
    }
    reals.set(path, to);
    return to;
  };
  const led2 = (path) => disk2 && path.length < 8192 ? real(path) : resolve3(path);
  const roots = /* @__PURE__ */ new Map();
  const above2 = (folder) => {
    let found = roots.get(folder);
    if (found) return found;
    const there = disk2 && !gone.has(folder);
    if (there) charge2(LOOK);
    roots.set(folder, found = [...there && existsSync(`${folder}/.git`) ? [folder] : [], ...dirname2(folder) === folder ? [] : above2(dirname2(folder))]);
    return found;
  };
  const inside2 = /* @__PURE__ */ new Map();
  const heldBy = (folder) => {
    let found = inside2.get(folder);
    if (found) return found;
    inside2.set(folder, found = { paths: [], whole: disk2 });
    const open22 = disk2 && !NOT_OWN.test(folder) ? [folder] : [];
    for (const at of open22) {
      try {
        for (const one of readdirSync(at, { withFileTypes: true })) {
          const path = `${at === "/" ? "" : at}/${one.name}`;
          if (NOT_OWN.test(path)) continue;
          if (found.paths.length === HELD) return Object.assign(found, { whole: false });
          found.paths.push(textOf2(diskFold(path)));
          if (one.isDirectory()) open22.push(path);
        }
      } catch {
      }
    }
    return found;
  };
  const folderAt = (path) => disk2 ? isFolder(path) : !basename2(path).includes(".");
  const own = above2(led2(start)), bases = own.length ? own : [led2(start)];
  const globs = /* @__PURE__ */ new Map();
  const upOf = (folder) => [globOf(folder), ...dirname2(folder) === folder ? [] : upOf(dirname2(folder))];
  const globsOf = (glob, base) => {
    let of = globs.get(base);
    if (!of) globs.set(base, of = /* @__PURE__ */ new Map());
    let found = of.get(glob);
    if (!found) {
      const parts = (glob.startsWith("~/") ? `${home(env)}${glob.slice(1)}` : glob.startsWith("/") ? glob : `${base}/${glob}`).split("/");
      const wild = parts.findIndex((part) => /[*?]/.test(part) && !base.includes(part)), cut = wild < 0 ? parts.length - 1 : wild;
      const folder = parts.slice(0, cut).join("/") || "/", rest = parts.slice(cut).join("/");
      const at = (to) => ({ folder: diskFold(to), up: upOf(diskFold(to)), whole: globOf(diskFold(`${to === "/" ? "" : to}/${rest}`)) });
      const all2 = [at(folder), at(led2(folder))];
      if (wild < 0) all2.push({ ...all2[1], whole: globOf(diskFold(led2(`${folder}/${rest}`))) });
      of.set(glob, found = [...new Map(all2.map((one) => [one.whole, one])).values()]);
    }
    return found;
  };
  const targetOf = ({ path: given, tree, named: named3, folder }) => {
    let end = given.length;
    while (end > 1 && given[end - 1] === "/") end--;
    const path = given.slice(0, end), at = path.search(OPEN), sure = at < 0 ? path : path.slice(0, path.lastIndexOf("/", at) + 1), rest = path.slice(sure.length);
    const texts = sure ? [...new Set([resolve3(sure), led2(sure)].map((one) => rest ? `${one === "/" ? "" : one}/${rest}` : one))] : [path];
    const starts2 = [.../* @__PURE__ */ new Set([...texts.flatMap((text) => sure ? above2(dirname2(text)) : []), ...bases])];
    const seen = texts.map((raw2) => {
      const text = diskFold(raw2), open22 = at >= 0, dir = open22 || Boolean(tree || folder) && folderAt(raw2);
      return {
        text: textOf2(text),
        slashed: dir ? textOf2(`${text === "/" ? "" : text}/`) : null,
        before: open22 ? text.slice(0, text.search(OPEN)) : "",
        held: tree && dir && sure ? () => heldBy(open22 ? raw2.slice(0, raw2.lastIndexOf("/", raw2.search(OPEN))) || "/" : raw2) : null,
        within: globOf(`${text.replaceAll(ANY_TEXT, "**").replaceAll(ANY_NAME, "*")}/**`)
      };
    });
    return (glob) => (/^[~/]/.test(glob) ? [""] : starts2).some((base) => globsOf(glob, base).some(({ folder: top, up, whole: whole3 }) => seen.some(({ text, slashed, before, held: held4, within: within2 }) => {
      if (named3 && at >= 0 && !before.startsWith(`${top}/`)) return false;
      if (fits2(whole3, text) || slashed && fits2(whole3, slashed)) return true;
      if (!tree) return false;
      if (at < 0 ? top === text.text || top.startsWith(text.text === "/" ? "/" : `${text.text}/`) : up.some((one) => fits2(one, text))) return true;
      if (!held4) return false;
      const { paths, whole: all2 } = held4();
      return paths.some((one) => fits2(whole3, one) && fits2(within2, one)) || !all2 && !/^(?:~?\/)?[^/]*[*?]/.test(glob) && text.text.startsWith(`${top}/`) && fits2(whole3, textOf2(`${text.text}/${ANY_TEXT}`));
    })));
  };
  return { rootOf: (folder) => above2(led2(folder))[0] ?? led2(folder), targetOf };
}
var pathWord = (word2, env, wild = ANY_NAME) => open2(expand(word2, env)).replace(/\*\*|\{[^{}]*\}/g, ANY_TEXT).replace(/[*?]|\[[^\]/]*\]/g, wild);
var DOTS = /dotglob|glob_?dots|GLOB_?DOTS|[*?]\([^()|\s]{0,9}D[^()|\s]{0,9}\)/;
var INTERPRETER = /^(?:python[\d.]*|node|deno|bun|tsx|ruby|perl|php|osascript)$/;
var CODE = /^(?:-\w*[cepr]|--(?:eval|print|run))$/;
var LOOKERS = /^(?:\[\[|export|declare|local|readonly|typeset|unset|tree|du|df|bat|ag|cut|tr|nl|od|hexdump|strings|column|comm|which|open|code|\w+sum|cspell|shellcheck|hadolint|tsc|vitest|jest|mocha|ava|pytest|playwright|rspec|phpunit)$/;
var TEST = /^test(?::[\w:-]+)?$/;
var TRIES = /^--(?:test|check|dry-run|noEmit)$/;
var LINTS = /^(?:fd|eslint|oxlint|stylelint|ruff|rubocop|golangci-lint|tflint)$/;
var FIXES = /^(?:--fix\S*|--auto-?correct\S*|--write|--exec\S*|format|-[wiuAaxX]|--update\S*)$/;
var PACKAGES = /^(?:p?npm|yarn|bun|make)$/;
var ELSEWHERE = /^(?:-[CFw]|--(?:dir|filter|prefix|workspace|cwd|directory))$/;
var SENDS = /^(?:docker|podman|kubectl|helm)$/;
var BRINGS = /^(?:pull|fetch|create|package)$/;
var copied = (args) => {
  const k = args.indexOf("cp");
  return k < 0 || args.slice(0, k).some((w, i) => /^(?:run|exec)$/.test(w) && !/^-[^=]*$/.test(args[i - 1] ?? "")) ? null : args.slice(k + 1);
};
var OUTPUT = /^(?:-o|--?(?:out|junit|dest|declarationDir)[\w-]*)(?:=(.+))?$/i;
var GIT_WRITES = /* @__PURE__ */ new Set(["checkout", "restore", "clean", "stash"]);
var GIT_KEEPS = /* @__PURE__ */ new Set(["add", "reset", "commit", "push", "fetch", "pull", "merge", "switch", "rebase", "cherry-pick", "revert", "remote", "config", "describe", "reflog", "ls-remote", "ls-tree", "diff", "log", "show", "status", "blame", "grep", "ls-files", "cat-file", "rev-parse", "rev-list", "merge-base", "branch", "tag", "check-ignore"]);
var WRITERS = /* @__PURE__ */ new Set(["mv", "rm", "rmdir", "unlink", "trash", "cp", "ln", "install", "rsync", "ditto", "tee", "touch", "truncate", "dd", "sponge", "patch", "shred", "zcompile"]);
var OWN_WORDS = /^(?:git|gh|glab|sed|perl|ruby|find|[gmn]?awk|tar|unzip|rimraf|apply_?patch)$/;
var tokens = (text) => text.split(/[\s'"`(),;=<>|&{}[\]]+/).filter((one) => one && !/^[a-z][\w+.-]*:\/\//i.test(one));
var patched = (text) => [...patchFiles(text).map(({ file }) => file), ...Array.from(text.matchAll(/^(?:\+\+\+|---|rename to) (?:[ab]\/)?([^\t\r\n]+)/gm), ([, file]) => file)];
var applies = (call) => /^(?:patch|apply_patch|applypatch)$/.test(program(call[0] ?? "")) || program(call[0] ?? "") === "git" && call.some((w) => w === "apply" || w === "am");
function looks([first = "", ...args], whole3) {
  const name = program(first);
  if (LOOKERS.test(name) || WRITERS.has(name) || OWN_WORDS.test(name)) return LOOKERS.test(name);
  if (SENDS.test(name)) return name === "helm" ? !args.some((w) => BRINGS.test(w)) : !copied(args);
  const task = PACKAGES.test(name) ? args.find((w, i) => !w.startsWith("-") && w !== "run" && !ELSEWHERE.test(args[i - 1] ?? "")) : args[0];
  return (TEST.test(name) || whole3 && TEST.test(task ?? "") || LINTS.test(name) || args.some((w) => TRIES.test(w))) && !args.some((w) => FIXES.test(w) && !(w === "-w" && PACKAGES.test(name)));
}
function writes(call, folders, env, wild) {
  if (!call.length) return [];
  const starts2 = [0, ...startsIn(call.map(wordOf))].map((k) => {
    charge2(10 * (call.length - k));
    return { k, only: looks(call.slice(k), !k) };
  });
  const first = Math.min(...starts2.filter(({ only }) => only).map(({ k }) => k), call.length);
  const outputs = first === call.length ? [] : call.flatMap((w, i) => {
    const [all2, value = call[i + 1]] = OUTPUT.exec(w) ?? [];
    return i > first && all2 && value ? folders.map((folder) => ({ path: from(folder, pathWord(value, env)), folder: true })) : [];
  });
  return [...outputs, ...starts2.flatMap(({ k, only }) => {
    if (k < first) return written3(call.slice(k, first), folders, env, wild);
    const name = program(call[k]);
    return first && !only && (WRITERS.has(name) || OWN_WORDS.test(name) || INTERPRETER.test(name)) ? written3(call.slice(k), folders, env, wild) : [];
  })];
}
function written3(call, folders, env, wild) {
  const words = call.flatMap(braced).map((w) => pathWord(w, env, wild(w, program(call[0]), folders)));
  const name = program(words[0] ?? ""), args = words.slice(1);
  const joined = (path) => {
    const folder = folders.find((one) => path.startsWith(`${one}/${ANY_TEXT}`));
    return folder === void 0 ? path : path.slice(folder.length + 1);
  };
  const placed = (call2) => {
    const { gone, made } = places(call2, folders, env);
    return [...gone, ...made].map((path) => ({ path: joined(path), tree: true }));
  };
  const at = (word2, more) => folders.map((folder) => ({ path: joined(from(folder, word2)), ...more }));
  const code = (of) => call.slice(1).filter(of).flatMap(tokens).map((w) => pathWord(w, env));
  const named3 = () => {
    const first = INTERPRETER.test(name) || SHELLS.has(name) || name === "source" || name === "." ? args.findIndex((w) => w === "-" || !w.startsWith("-")) : -1, script = args.slice(0, Math.max(first, 0)).some((w) => CODE.test(w)) ? -1 : first;
    const operands = args.filter((_, k) => k !== script);
    return [...operands.flatMap((w) => [...w.startsWith("-") ? attached(w) : [w], ...w.includes("=") ? [w.slice(w.indexOf("=") + 1)] : []]).filter((one) => one && !one.includes("://")), ...INTERPRETER.test(name) ? code((w) => script < 0 || pathWord(w, env) !== args[script]) : []].flatMap((one) => at(one, { named: true, folder: one.includes("/") }));
  };
  if (name === "git") {
    const k = args.findIndex((w, i) => !w.startsWith("-") && !GIT_VALUES.has(args[i - 1] ?? "")), sub = args[k] ?? "";
    if (sub === "rm" || sub === "mv") return placed(words);
    const dashes = args.indexOf("--");
    const [branch = "", ...more] = args.slice(k + 1), file2 = (path) => existsSync(path) || basename2(path).includes(".") && !/(?:^|[-_@])v?\d+(?:\.\d+)+(?:-[a-z]+(?:\.\d+)?)?$/.test(basename2(path)) && existsSync(dirname2(path));
    if (sub === "checkout" && (args.some((w) => /^(?:-[bB]|--orphan)$/.test(w)) || branch !== "--" && !more.length && !OPEN.test(branch) && !folders.some((folder) => file2(from(folder, branch))))) return [];
    const names2 = args.slice(k + 1).filter((w, i, all2) => !w.startsWith("-") && !/^(?:-f|--file)$/.test(all2[i - 1] ?? ""));
    const asked = names2.length === 1 && call.at(-1) === names2[0] && names2[0] !== "edit" && !args.some((w) => /^(?:-e$|--(?:unset|re|edit))/.test(w));
    if (sub === "config" && !asked && !args.some((w) => /^(?:--get\S*|--list|-l)$/.test(w)) && !/^(?:get|list)$/.test(names2[0] ?? "")) return args.flatMap((w, i) => /^(?:-f|--file)$/.test(args[i - 1] ?? "") ? at(w, {}) : w.startsWith("--file=") ? at(w.slice(7), {}) : []);
    if (sub === "restore" && args.some((w) => /^(?:-S|--staged)$/.test(w)) && !args.some((w) => /^(?:-W|--worktree)$/.test(w))) return [];
    const globs = new Set(call.flatMap(braced).filter((w) => /[*?]/.test(w) && !/[$`]/.test(w)).map((w) => pathWord(w, env, wild(w, name, folders))));
    if (GIT_WRITES.has(sub)) return args.slice(k + 1).flatMap((w, i) => w.startsWith("-") ? [] : at(w, { tree: true, named: !globs.has(w) && (dashes < 0 || k + 1 + i < dashes) }));
    return GIT_KEEPS.has(sub) ? args.flatMap((w) => w.startsWith("--output=") ? at(w.slice(9), {}) : []) : named3();
  }
  if (WRITERS.has(name)) return placed(words);
  if (name === "rimraf") return placed(["rm", ...args]);
  if (name === "xxd" || name === "uniq") return args.filter((w) => w === "-" || !/^(?:-|\d+$)/.test(w)).slice(1).flatMap((w) => at(w, {}));
  if (SENDS.test(name) && name !== "helm") {
    const names2 = (copied(args) ?? []).filter((w) => !w.startsWith("-")), source = Math.max(names2.findIndex((w) => w.includes(":")), 0);
    return names2.slice(source + 1).flatMap((to) => [to, `${to}/${basename2(names2[source])}`]).flatMap((one) => at(one, { folder: true }));
  }
  if (applies(call)) return call.flatMap(patched).flatMap((w) => at(w, {}));
  if (name === "gh" || name === "glab") return args.some((w) => w === "download" || w === "clone") ? named3() : [];
  if (name === "sed" || name === "perl" || name === "ruby") {
    const script = args.some((w) => /^(?:-[A-Za-z]*[ef]|--(?:expression|file))/.test(w)) ? -1 : words.findIndex((w, k) => k > 0 && w !== "" && !w.startsWith("-"));
    const edited = placed(words.filter((_, k) => k !== script));
    if (edited.length || name === "sed") return edited;
  }
  if (name === "find") {
    if (!args.some((w, k) => w === "-delete" || /^-f(?:print|ls)/.test(w) || /^-(?:exec|ok)(?:dir)?$/.test(w) && !reads(args.slice(k + 1)))) return [];
    const test = args.findIndex((w) => /^[-(!]/.test(w) && !/^-(?:[EHLPXdsx]+|O\d)$/.test(w)), starts2 = args.slice(0, test < 0 ? void 0 : test).filter((w) => !w.startsWith("-"));
    const by = args.indexOf("-name"), only = by >= 0 && !args.some((w) => /^(?:-o|-or|,|!|-not|[()])$/.test(w)) ? args[by + 1] ?? "" : "";
    return (starts2.length ? starts2 : ["."]).flatMap((w) => at(`${w}/${ANY_TEXT}${only}`, { tree: true }));
  }
  if (/^[gmn]?awk$/.test(name)) return args.includes("inplace") ? named3() : code((w) => w.includes(">")).flatMap((w) => at(w, { named: true }));
  const letters = args[0] ?? "", file = /^\w*f/.test(letters) ? 1 + letters.slice(0, letters.indexOf("f")).replace(/[^bCTX]/g, "").length : -1;
  if (name === "tar" && !args.some((w, i) => (i ? /^-\w*x|^--(?:extract|get)$/ : /^-?\w*x|^--(?:extract|get)$/).test(w))) return args.flatMap((w, i) => /^(?:-\w*f|--file)$/.test(args[i - 1] ?? "") || i === file ? at(w, {}) : /^(?:--file=|-\w*f)(.+)$/.exec(w)?.slice(1).flatMap((one) => at(one, {})) ?? []);
  if (name === "tar" || name === "unzip") return args.flatMap((w) => w.startsWith("--") ? [w.slice(w.indexOf("=") + 1)] : w.startsWith("-") ? attached(w) : [w]).flatMap((w) => at(w, { tree: true, named: true }));
  return name === IN_FOLDER || !name || reads(words) ? [] : named3();
}
var TARGET = 300;
var PLAIN3 = /^[\w@%+=:,./~-]+(?: [\w@%+=:,./~-]+)*$/;
function documents(command) {
  const texts = Array.from(command.matchAll(/(?<![^\s;&|(])[A-Za-z_]\w*=(\S+)/g), ([, value]) => value), lines = command.split("\n");
  let read2 = 0;
  for (let i = 0; i < lines.length; i++) {
    const [, tabs, , end] = /(?<!<)<<(-?)[ \t]*\\?(['"]?)([\w.-]+)\2/.exec(lines[i]) ?? [], from2 = i + 1;
    if (end === void 0) continue;
    read2++;
    do
      i++;
    while (i < lines.length && (tabs ? lines[i].replace(/^\t+/, "") : lines[i]) !== end);
    texts.push(lines.slice(from2, i).join("\n"));
  }
  return read2 === command.match(/(?<!<)<<(?!<)/g)?.length ? texts.join("\n") : command;
}
var TOP = "$(git rev-parse --show-toplevel)";
var TEMP = /\$\(mktemp(?: -d)?\)/g;
function readCommand(given, place, others) {
  const { start, env } = place, disk2 = diskOf(place);
  const rootBehind = (before) => {
    const at = /* @__PURE__ */ new Set([start]), text = before.replaceAll(`"${TOP}"`, ".").replaceAll(TOP, ".").replace(/(?:\b(?:cd|pushd)\s+)?["']?$/, "");
    let last = start, plain = !/[()`'"|{}\\]|\b(?:do|then)\b|(?<!&)&(?!&)/.test(text);
    for (const [, to = ""] of text.matchAll(/\b(?:cd|pushd)\b\s*["']?([^\s;&|"'()]*)/g)) {
      if (!/^(?!-)[\w@%+=:,./-]+$/.test(to) || at.size > 50) return null;
      if (!isFolder(from(last, to)) && !/\bmkdir\b/.test(text)) plain = false;
      for (const folder of plain ? [last] : [...at]) at.add(last = from(folder, to));
    }
    const roots = new Set([...at].map(disk2.rootOf)), [root = ""] = roots;
    return roots.size === 1 && /^[\w@%+=:,./-]+$/.test(root) ? root : null;
  };
  const command = given.replaceAll(TOP, (all2, i) => rootBehind(given.slice(0, i)) ?? all2).replace(TEMP, (all2) => given.includes("TMPDIR") ? all2 : "/tmp/tmp.new");
  const texts = !place.disk && PLAIN3.test(command) ? [plainCalls(command.split(" "))] : known(command, env, start).map(readCalls);
  if (command !== given) texts.push(plainCalls(["git", "rev-parse", "--show-toplevel"]), plainCalls(["mktemp"]));
  const set = new Set([...command.matchAll(/(\$\{?[!#]?)?\b([A-Za-z_]\w*)/g)].flatMap(([, use, name]) => use === void 0 ? [name] : []));
  const kept = Object.fromEntries(Object.entries(env).filter(([name]) => !set.has(name)));
  const named3 = (by) => Array.from(command.matchAll(by), ([, name = ""]) => name);
  const loops2 = Map.groupBy(named3(/\bfor ([A-Za-z_]\w*) in\b/g), (name) => name), other = /* @__PURE__ */ new Set([...named3(/\b([A-Za-z_]\w*)\+?=/g), ...named3(/\$\{([A-Za-z_]\w*)[^}\w]/g)]);
  if (!/\bread\b|\bprintf\s+-v/.test(command)) {
    for (const [, name = "", list = ""] of command.matchAll(/\bfor ([A-Za-z_]\w*) in ([\w./*?-]+)\s*[;\n]\s*do\b/g)) if (loops2.get(name)?.length === 1 && !other.has(name)) kept[name] = list;
  }
  const dots = DOTS.test(command), literal = /\bset\s+-\w*f|noglob/.test(command), bare = new Set(command.split(/[\s;&|()<>]+/));
  const met = (word2, folders) => {
    const at = word2.lastIndexOf("/") + 1, folder = word2.slice(0, at), fits22 = globMatcher(word2.slice(at));
    return !place.disk || !/[*?[$`~]/.test(folder) && !word2.includes("[", at) && folders.some((one) => {
      charge2(LOOK);
      try {
        const names2 = readdirSync(from(one, folder || "."));
        charge2(names2.length);
        return names2.some((name) => !name.startsWith(".") && fits22(name));
      } catch {
        return false;
      }
    });
  };
  const quoted = (word2) => {
    charge2(command.length >> 3);
    return literal || !bare.has(word2) || command.includes(word2 + "'") || command.includes(word2 + '"');
  };
  const wild = (word2, name, folders) => dots || name === "git" && /[*?[]/.test(word2) && (quoted(word2) || !met(word2, folders)) ? ANY_TEXT : ANY_NAME;
  const paths = /* @__PURE__ */ new Map();
  const once2 = (read2) => {
    let found;
    return () => found ??= [...new Set(read2().map((target2) => {
      const key = JSON.stringify(target2);
      if (!paths.has(key)) {
        charge2(TARGET + 3 * target2.path.length);
        paths.set(key, disk2.targetOf(target2));
      }
      return paths.get(key);
    }))];
  };
  return texts.flatMap(({ calls: read2, raw: raw2, written: written22 }) => {
    const size = read2.length / READINGS.length, calls = Number.isInteger(size) && read2.every((call, i) => call.join("\n") === read2[i % size]?.join("\n")) ? read2.slice(0, size) : read2;
    let stands;
    const standsOf = () => stands ??= readings(command, calls, written22, start, kept, others).map((reading) => {
      const further = [];
      let at = reading.starts[0] ?? start;
      for (const call of reading.calls) {
        const to = cdTarget(call.map((w) => pathWord(w, kept)), kept);
        if (to === null) continue;
        at = to.startsWith(ANY_TEXT) ? to : from(at, to);
        if (!reading.folders.includes(at) && !further.includes(at) && further.length < 200) further.push(at);
      }
      return { calls: reading.calls, at: standing(command, reading, kept).map((folders) => [...folders, ...further]), files: reading.targets, all: [...reading.folders, ...further] };
    });
    const writesOf = (i) => standsOf().flatMap((one) => writes(one.calls[i], one.at[i], kept, wild));
    const redirected = once2(() => standsOf().flatMap(({ files, all: all2 }) => files.filter((file) => !/^&?(?:\d+|-)$/.test(file)).flatMap((file) => {
      const path = pathWord(file, kept);
      return path.startsWith(ANY_TEXT) ? [{ path }] : all2.map((folder) => ({ path: from(folder, path) }));
    })));
    const readOf = (words, by) => {
      const all2 = words.flatMap(braced).map(wordOf);
      return { said: words.map(shown2), words: all2, forms: forms(all2), writes: by, redirected };
    };
    const same = Map.groupBy(calls.flatMap(([name], i) => name === IN_FOLDER ? [] : [i]), (i) => calls[i].join("\n"));
    const ran2 = [...same.values()].map((of) => readOf(calls[of[0]], once2(() => of.flatMap(writesOf))));
    const each = once2(() => calls.flatMap((_, i) => writesOf(i)));
    const wrapped = [...new Map(raw2.flatMap((words) => {
      const run2 = unwrap(words), lead = typeof run2 === "string" ? words.length : words.length - run2.filter((w) => w !== RUN_FILL).length;
      return words.slice(0, lead).flatMap((w, k) => {
        charge2(words.length - k);
        return ASSIGNMENT.test(w) || w.startsWith("-") ? [] : [[words.slice(k).join("\n"), words.slice(k)]];
      });
    })).values()].map((words) => readOf(words, each));
    const code = () => {
      if (!command.includes("<<")) return [];
      const patches = calls.some(applies) ? standsOf().flatMap(({ all: all2 }) => patched(command).flatMap((one) => all2.map((folder) => ({ path: from(folder, one) })))) : [];
      if (!calls.some((call) => [0, ...startsIn(call.map(wordOf))].some((k) => INTERPRETER.test(program(call[k] ?? ""))))) return patches;
      return standsOf().flatMap(({ all: all2 }) => [...new Set(tokens(documents(command)))].flatMap((one) => all2.map((folder) => ({ path: from(folder, one), named: true })))).concat(patches);
    };
    return [...ran2, ...wrapped, { said: null, words: [], forms: [], writes: once2(code), redirected }];
  });
}
var FILLS = /[$`]/;
function hits(rules, call, place) {
  if (!rules.length) return [];
  const globs = rules.flatMap(({ match }) => match.flatMap(({ path }) => path ?? []));
  const others = () => above(globs.map((glob) => resolve3(place.start, glob.replace(/^~(?=\/)/, home(place.env)).replace(/[^/]*[*?].*$/, "x"))));
  const disk2 = "paths" in call ? diskOf(place) : null;
  const read2 = "command" in call ? readCommand(call.command, place, others) : [{ said: null, words: [], forms: [], writes: () => call.paths.map((path) => disk2.targetOf({ path: toolPath(path, place.start, place.env) })), redirected: () => [] }];
  const matches = ({ command, option: option2, path }, { said, words, forms: all2, writes: own, redirected }) => (!command || all2.some((form) => commandFits(command, form))) && (!option2 || optionFits(option2, words)) && (path === void 0 || own().some((one) => one(path)) || (said === null || command || option2) && redirected().some((one) => one(path)));
  return rules.flatMap((rule) => {
    const entries2 = rule.match.map(entryOf), found = read2.filter((one) => entries2.some((entry) => matches(entry, one)));
    if (!found.length) return [];
    const calls = found.flatMap(({ said }) => said ? [said] : []);
    return [{ rule, calls, filled: "command" in call && [...calls.flat(), ...calls.length && !entries2.some(({ path }) => path !== void 0) ? [] : [call.command]].some((text) => FILLS.test(text)) }];
  });
}
function ownHits(rules, call, start, env) {
  freshBudget();
  left = WORK;
  return hits(rules, call, { start, env, disk: true });
}
function plainly(entries2, command) {
  const words = command.split(" ").map(wordOf), form = formOf(words);
  if (entries2.some(({ command: globs, option: option2, path }) => path === void 0 && (!globs || commandFits(globs, form)) && (!option2 || optionFits(option2, words)))) return true;
  const programs = words.map((word2) => formOf([unversioned(word2)]).name);
  const may = ({ command: globs, option: option2 }) => !globs?.some((glob, i) => !(i ? words : programs).some((word2) => fits2(glob, word2))) && (!option2 || optionFits(option2, words));
  return entries2.some(may) || /alias|cedarloom/i.test(command) ? null : false;
}
function plainFile2(entries2, path) {
  const own = entries2.flatMap(({ command, option: option2, path: glob }) => command || option2 || glob === void 0 ? [] : [glob]);
  if (!/^[\w@%+=:,.-]+(?:\/[\w@%+=:,.-]+)*$/.test(path) || /(?:^|\/)\.\.?(?:\/|$)/.test(path) || own.some((glob) => /^[~/]/.test(glob))) return null;
  const text = textOf2(diskFold(path));
  return own.some((glob) => fits2(globOf(diskFold(glob)), text));
}
var REPOSITORY2 = "/cedarloom-example";
function exampleErrors(rules) {
  const place = { start: REPOSITORY2, env: { HOME: home(process.env) }, disk: false };
  left = WORK;
  try {
    return rules.flatMap(([key, rule]) => {
      const entries2 = rule.match.map(entryOf);
      return ["refused", "passes"].flatMap((list) => rule.examples[list].flatMap((example, i) => {
        const text = typeof example === "string" ? `the command ${JSON.stringify(shown2(example))}` : `a write of ${JSON.stringify(shown2(example.path))}`, at = `${key}.examples.${list}[${i}]`;
        let matched;
        try {
          freshBudget();
          matched = (typeof example !== "string" ? plainFile2(entries2, example.path) : PLAIN3.test(example) ? plainly(entries2, example) : null) ?? readExample(rule, example, place);
        } catch (error) {
          if (error === SPENT) throw error;
          return [`${at}: ${text} is too long or nested too deep to read`];
        }
        return matched === (list === "refused") ? [] : [`${at}: ${matched ? `the rule matches ${text}, which should pass` : `the rule does not match ${text}, which it should refuse`}`];
      }));
    });
  } catch (error) {
    if (error !== SPENT) throw error;
    return ["guard.rules: the examples of the own rules take too long to try: give the rules fewer or shorter examples, or fewer wildcards"];
  }
}
function readExample(rule, example, place) {
  charge2(1e3 + (typeof example === "string" ? example.length ** 2 : 0));
  return hits([rule], typeof example === "string" ? { command: example } : { paths: [example.path] }, place).length > 0;
}

// node_modules/@cedarloom/config/src/flow-gates.mjs
function labelRisk(labels, prefixes) {
  const named3 = (name) => labels.some((label) => prefixes.some((prefix) => fold(label) === fold(`${prefix}:${name}`)));
  return RISKS.findLast(named3) ?? null;
}
var BATCH_RISKS = ["low", "medium", "high"];
var DEFAULT_TEMPLATE = "builtin/implement";
var FLOW = {
  followUps: 2,
  recheckShare: 0.25,
  reviewCommand: false,
  growth: { percent: 50, lines: 100 },
  conflictFollowUps: 3,
  gates: {
    low: { review: 1, fixRounds: 1, recheck: "blocking", spec: false, securityReview: false },
    medium: { review: 1, fixRounds: 1, recheck: "blocking", spec: false, securityReview: false },
    high: { review: 1, fixRounds: 1, recheck: "blocking", spec: false, securityReview: false },
    critical: { review: 1, fixRounds: 2, recheck: "always", spec: true, securityReview: true }
  },
  points: { ready: { before: [] }, gate: { before: [] }, followUp: { conflict: null, redCi: [], redCiFix: [], conflictFix: [] }, merge: { before: [] }, review: { before: [], findings: [] }, pr: { before: [] } },
  default: DEFAULT_TEMPLATE,
  select: [],
  triggers: {},
  batch: { enabled: false, flow: { low: DEFAULT_TEMPLATE, medium: DEFAULT_TEMPLATE, high: DEFAULT_TEMPLATE }, issues: 5, softFiles: 80, hardFiles: 100 }
};
var GATE_FIELDS = Object.keys(FLOW.gates.medium);
var FLOW_RANGES = {
  review: [0, 1],
  fixRounds: [0, 5],
  followUps: [0, 10],
  growthPercent: [0, 1e3],
  growthLines: [0, 1e4],
  batchIssues: [2, 20],
  batchFiles: [1, 1e3],
  loopRounds: [1, 10]
};
function looser(risk, field, value, before, who = "a project config", from2 = "from the layers before it") {
  if (value === before) return null;
  const than = `is looser than ${String(before)} ${from2}`;
  if (field === "fixRounds") return risk !== "critical" ? `differs from ${String(before)} ${from2}: the fix rounds of low, medium and high work are the user's to set, in the user or local config` : value < before ? `${than}; ${who} may only raise it` : null;
  const strictness = (v) => typeof v === "string" ? rankOf(v, RECHECKS) : Number(v);
  return strictness(value) < strictness(before) ? `${than}; ${who} may only tighten it` : null;
}

// node_modules/@cedarloom/config/src/flow-outcomes.mjs
var TRANSITION_OUTCOMES = ["ok", "fail", "findings", "approved", "rejected", "escalated", "retry"];

// node_modules/@cedarloom/config/src/flow-steps.mjs
import { join as join3 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
import { parseArgs } from "node:util";

// node_modules/@cedarloom/shared/src/plugin-folder.mjs
import { fileURLToPath } from "node:url";
var ownUrl = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/shared/src/plugin-folder.mjs";
var PLUGIN = fileURLToPath(new URL(ownUrl.includes("/node_modules/@cedarloom/shared/") ? "../../../../" : "../../../plugins/cedarloom/", ownUrl));

// node_modules/@cedarloom/config/src/flow-steps.mjs
var ownUrl2 = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/config/src/flow-steps.mjs";
var MONITOR_ROLES = ["judge", "improve", "analyze", "triage"];
var MODEL_ROLES = ["build", "review", "verify", "light", ...MONITOR_ROLES];
var BRANCH_OUTCOMES = [...TERMINAL_OUTCOMES, "findings"];
var NO_ARGS = (args) => args.length === 0 ? null : "does not accept custom args";
var PROPOSALS_LIST_STATUSES = /* @__PURE__ */ new Set(["open", "filed", "dismissed", "all"]);
var PROPOSALS_LIST_ORIGINS = /* @__PURE__ */ new Set(["backlog", "kaizen"]);
function validateProposalsListArgs(args) {
  let values2;
  try {
    ({ values: values2 } = parseArgs({ args: [...args], options: { json: { type: "boolean" }, status: { type: "string" }, origin: { type: "string" } } }));
  } catch (e) {
    return `disallowed args: ${e.message}`;
  }
  if (values2.status !== void 0 && !PROPOSALS_LIST_STATUSES.has(values2.status)) return "invalid --status value";
  if (values2.origin !== void 0 && !PROPOSALS_LIST_ORIGINS.has(values2.origin)) return "invalid --origin value";
  return null;
}
var BACKLOG = fileURLToPath2(new URL("../../watcher/src/backlog.mjs", ownUrl2));
var PROPOSALS = fileURLToPath2(new URL("../../watcher/src/proposals.mjs", ownUrl2));
var MISHAP_DATA = fileURLToPath2(new URL("../../watcher/src/mishap-data.mjs", ownUrl2));
var STATIC_SCRIPTS = Object.freeze({
  "risk-classes": Object.freeze({ scriptPath: join3(PLUGIN, "skills/workflow/scripts/risk-classes.mjs"), fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: true, validateArgs: NO_ARGS, context: null, exits: Object.freeze({ 0: "ok" }) }),
  "ready-check": Object.freeze({ scriptPath: join3(PLUGIN, "skills/workflow/scripts/text.mjs"), fixedArgs: Object.freeze(["ready"]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "issue-body", exits: Object.freeze({ 0: "ok", 1: "rejected" }) }),
  "stale-check": Object.freeze({ scriptPath: join3(PLUGIN, "skills/workflow/scripts/stale.mjs"), fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "issue", exits: Object.freeze({ 0: "ok", 1: "rejected" }) }),
  "behavior-free": Object.freeze({ scriptPath: join3(PLUGIN, "skills/workflow/scripts/behavior-free.mjs"), fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "base", exits: Object.freeze({ 0: "approved", 1: "ok" }) }),
  "wait-checks": Object.freeze({ scriptPath: join3(PLUGIN, "skills/workflow/scripts/wait-checks.mjs"), fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: true, validateArgs: NO_ARGS, context: "pr", exits: Object.freeze({ 0: "approved", 1: "rejected" }) }),
  "threads-list": Object.freeze({ scriptPath: join3(PLUGIN, "skills/workflow/scripts/threads.mjs"), fixedArgs: Object.freeze(["list"]), requiredWriteAccess: "read-only", watcherSafe: true, validateArgs: NO_ARGS, context: "pr", exits: Object.freeze({ 0: "ok" }) }),
  "review-prep": Object.freeze({ scriptPath: join3(PLUGIN, "skills/workflow/scripts/review.mjs"), fixedArgs: Object.freeze(["run"]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "agent-output", exits: Object.freeze({ 0: "ok" }) }),
  "backlog-fetch": Object.freeze({ scriptPath: BACKLOG, fixedArgs: Object.freeze(["fetch"]), requiredWriteAccess: "workspace", watcherSafe: false, validateArgs: NO_ARGS, context: "repo", exits: Object.freeze({ 0: "ok" }) }),
  "backlog-propose": Object.freeze({ scriptPath: BACKLOG, fixedArgs: Object.freeze(["propose"]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "agent-output", exits: Object.freeze({ 0: "ok" }) }),
  // Sets the risk and priority labels the run's ticket lacks, and asks its owner where the text is too thin to build from; in a run of no
  // ticket, those of the repository's open tickets, asking nothing.
  triage: Object.freeze({ scriptPath: null, fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: null, exits: Object.freeze({ 0: "ok" }) }),
  // Writes the ticket of the run's shared draft to the tracker: rejected where someone changed the ticket since the run read it.
  "write-ticket": Object.freeze({ scriptPath: null, fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "issue", exits: Object.freeze({ 0: "ok", 1: "rejected" }) }),
  // This machine's mishap causes no decision or open issue of the repository covers, with its measures: rejected where none is left.
  "mishap-data": Object.freeze({ scriptPath: MISHAP_DATA, fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "repo", exits: Object.freeze({ 0: "ok", 3: "rejected" }) }),
  "proposals-list": Object.freeze({ scriptPath: PROPOSALS, fixedArgs: Object.freeze(["list"]), requiredWriteAccess: "read-only", watcherSafe: true, validateArgs: validateProposalsListArgs, context: null, exits: Object.freeze({ 0: "ok" }) })
});
var STATIC_SCRIPT_IDS = Object.freeze(Object.keys(STATIC_SCRIPTS));
var PROGRAM = /^[A-Za-z0-9_][A-Za-z0-9._+-]{0,99}$/;
var BUILTIN_TEMPLATES = ["builtin/implement-review", "builtin/implement", "builtin/refine", "builtin/shape"];
var TEMPLATE_ID = /^(?:[a-z][a-z0-9-]{0,62}[a-z0-9]\/)?[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
var extensionOf = (name) => name.includes("/") && !name.startsWith("builtin/") ? name.slice(0, name.indexOf("/")) : null;
var STEP_ID = /^[a-z][a-z0-9-]{0,63}$/;

// node_modules/@cedarloom/config/src/flow-points.mjs
var POINT_STEP_KINDS = ["run", "container", "ext"];
var MAX_STEPS = 5;
var EVERY = ["user", "owner", "local", "project"];
var OWNERS = ["user", "owner", "local"];
var POINTS = {
  "ready.before": { runner: "the watcher, before a ready issue's worker starts", kinds: { run: OWNERS, ext: EVERY }, effects: "a hold", timeout: 30, fails: "closed" },
  "gate.before": { runner: "gate.mjs, before the gate command", kinds: { run: EVERY }, effects: "a failed gate; files it rewrites are named to be committed", timeout: 300, fails: "closed" },
  "review.before": { runner: "review.mjs, before the reviewers", kinds: { run: EVERY, ext: EVERY }, effects: "context for the reviewers", timeout: 300, fails: "open, closed at critical" },
  "review.findings": { runner: "review.mjs findings, after the reviewers", kinds: { run: EVERY, ext: EVERY }, effects: "raised finding severities", timeout: 300, fails: "open, closed at critical" },
  "pr.before": { runner: "gate.mjs, after the gate passed", kinds: { run: EVERY, ext: EVERY }, effects: "a failed gate, so the session opens no pull request", timeout: 300, fails: "closed" },
  "followUp.redCi": { runner: "the watcher, before a follow-up on red checks starts", kinds: { run: OWNERS, ext: EVERY }, effects: "context for the follow-up", timeout: 30, fails: "open" },
  "followUp.redCiFix": { runner: "the watcher, in place of a follow-up on red checks alone", kinds: { run: OWNERS }, effects: "changed files, committed and pushed once each step passed", timeout: 600, fails: "open" },
  "followUp.conflictFix": { runner: "the watcher, in place of a follow-up on a conflict in generated files only", kinds: { run: OWNERS }, effects: "regenerated generated files, pushed once each step passed", timeout: 600, fails: "open" },
  "followUp.conflict": { runner: "the watcher, in the dev container of a conflict in generated files only", kinds: { container: ["project"] }, effects: "regenerated generated files, pushed once its gate passes", timeout: 1800, fails: "open" },
  "merge.before": { runner: "the watcher, after the built-in merge checks", kinds: { run: OWNERS, ext: EVERY }, effects: "a hold", timeout: 30, fails: "closed, atNever per step" }
};
var POINT_NAMES = Object.keys(POINTS);
var AT_NEVER = ["hold", "merge"];

// node_modules/@cedarloom/config/src/flow-schema.mjs
var RISK_KEY_SET = new Set(RISKS);
var TRANSITION_SET = new Set(TRANSITION_OUTCOMES);

// node_modules/@cedarloom/config/src/flow-templates.mjs
import { createHash } from "node:crypto";
import { closeSync as closeSync3, constants as constants5, fstatSync as fstatSync3, lstatSync as lstatSync4, mkdirSync, openSync as openSync3, readSync as readSync3, realpathSync as realpathSync2, unlinkSync as unlinkSync2 } from "node:fs";
import { basename as basename3, dirname as dirname3, isAbsolute as isAbsolute2, join as join4, relative as relative2, resolve as resolve4, sep } from "node:path";

// node_modules/@cedarloom/shared/src/lock.mjs
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { closeSync as closeSync2, constants as constants4, existsSync as existsSync2, fstatSync as fstatSync2, linkSync, openSync as openSync2, readFileSync as readFileSync2, readSync as readSync2, rmSync, unlinkSync, writeFileSync } from "node:fs";
var NOFOLLOW = constants4.O_NOFOLLOW ?? 0;
var NONBLOCK = constants4.O_NONBLOCK ?? 0;
var MAX_LOCK_BYTES = 4096;
var startTime = (pid, { excludeExited = false } = {}) => {
  if (process.platform === "linux") {
    try {
      const fields2 = readFileSync2(`/proc/${pid}/stat`, "utf8").split(") ").at(-1)?.split(" ");
      if (excludeExited && (fields2?.[0] === "Z" || fields2?.[0] === "X")) return null;
      return fields2?.[19] ?? null;
    } catch (e) {
      const code = e.code;
      if (code === "ENOENT" || code === "ESRCH") return null;
      throw e;
    }
  }
  const ps = executable("ps") ?? (existsSync2("/bin/ps") ? "/bin/ps" : null);
  if (!ps) throw new Error("ps is in no absolute folder of PATH");
  try {
    const line = execFileSync(ps, ["-o", "state=", "-o", "lstart=", "-p", String(pid)], { env: { TZ: "UTC", LC_ALL: "C" }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 1e4, killSignal: "SIGKILL", windowsHide: true }).trim();
    const [, state, started2] = /^(\S+)\s+(.+)$/.exec(line) ?? [];
    return excludeExited && state?.startsWith("Z") ? null : started2 ?? null;
  } catch (e) {
    if (e.status === 1) return null;
    throw e;
  }
};
var pause = new Int32Array(new SharedArrayBuffer(4));
var readLock = (lock) => {
  let fd;
  try {
    fd = openSync2(lock, constants4.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  try {
    const st = fstatSync2(fd);
    if (!st.isFile()) throw new Error(`${lock}: not a regular file`);
    if (st.size > MAX_LOCK_BYTES) throw new Error(`${lock}: invalid lock holder record`);
    const buf = Buffer.allocUnsafe(MAX_LOCK_BYTES + 1);
    let total = 0;
    for (; ; ) {
      const n = readSync2(fd, buf, total, buf.length - total, null);
      if (n === 0) break;
      total += n;
      if (total > MAX_LOCK_BYTES) throw new Error(`${lock}: invalid lock holder record`);
    }
    return buf.subarray(0, total).toString("utf8");
  } finally {
    closeSync2(fd);
  }
};
function withLock(lock, fn, wait = 0) {
  take(lock, wait);
  try {
    return fn();
  } finally {
    unlinkSync(lock);
  }
}
function take(lock, wait) {
  const started2 = startTime(process.pid);
  if (!started2) throw new Error(`${lock}: cannot read this process's start time`);
  const staged = `${lock}.${randomUUID()}.tmp`;
  writeFileSync(staged, `${process.pid}
${started2}
${randomUUID()}
`, { flag: "wx", mode: 384 });
  try {
    link(lock, staged, Date.now() + wait);
  } finally {
    rmSync(staged, { force: true });
  }
}
function held3(lock, staged, until, fn) {
  link(lock, staged, until);
  try {
    return fn();
  } finally {
    unlinkSync(lock);
  }
}
function link(lock, staged, until) {
  for (; ; ) {
    try {
      linkSync(staged, lock);
      return;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      const owner = readLock(lock);
      if (owner === null) {
        if (Date.now() >= until) throw new Error(`${lock}: could not acquire lock before timeout`);
        Atomics.wait(pause, 0, 0, 5);
        continue;
      }
      const [pidText, started2] = owner.split("\n");
      const pid = Number(pidText);
      if (!Number.isSafeInteger(pid) || pid <= 0 || !started2) throw new Error(`${lock}: invalid lock holder record`);
      if (startTime(pid, { excludeExited: true }) === started2) {
        if (Date.now() >= until) throw new Error(`${lock}: held by PID ${pid}`);
        Atomics.wait(pause, 0, 0, 25);
        continue;
      }
      held3(`${lock}.reap`, staged, until, () => {
        if (readLock(lock) === owner) unlinkSync(lock);
      });
    }
  }
}

// node_modules/@cedarloom/config/src/flow-templates.mjs
var MAX_FLOW_BYTES = 256 * 1024;
var MAX_INSTRUCTION_BYTES = 64 * 1024;
var MAX_INSTRUCTIONS_BYTES = 512 * 1024;
var NOFOLLOW2 = constants5.O_NOFOLLOW ?? 0;
var NONBLOCK2 = constants5.O_NONBLOCK ?? 0;
var UTF8_DECODER = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// node_modules/@cedarloom/config/src/setting-keys.mjs
var REPO_SETTINGS = ["features", "guard", "mode", "merge", "reviewSpecs", "reviewFindings", "decisions", "sensitivePaths", "generated", "ownerPaths", "trustedAuthors", "reviewBots", "branchRules", "alerts", "resumeOnReply", "stacks", "daysKept", "dispatchWorkflows", "scoring", "bench", "providers", "labels", "flow", "gate"];
var USER_ONLY = ["agents", "accounts", "grades", "pluginAgent", "usage", "caps", "maxWorkers", "maxOpenPullRequests", "maxNeedsOwner", "maxTokensPerWeek", "mergeHours", "workerPermissionMode", "workers", "session", "sandbox", "sandboxDomains", "sandboxNetwork", "sandboxRuntime", "terminalCommand", "worktreesBesideClone", "sessionHours", "watch", "notify", "containerEngine", "modelServers", "app"];
var NOT_PROJECT = [...USER_ONLY, "daysKept", "mode", "reviewFindings", "dispatchWorkflows", "bench", "providers", "labels", "rules"];
var USER_KEYS = ["$schema", "models", "monitor", "owners", "repos", "rules", "autonomy", "kaizen", ...REPO_SETTINGS, ...USER_ONLY];
var REPO_KEYS = ["models", "rules", ...REPO_SETTINGS];
var OWNER_KEYS = REPO_KEYS.filter((k) => k !== "rules");
var PROJECT_KEYS = ["$schema", "priority", "autonomy", "extensions", ...REPO_KEYS.filter((k) => !NOT_PROJECT.includes(k)), "limits"];
var OFF_WINS = ["merge", "alerts.enabled", "resumeOnReply", "stacks"];
var ADDED_UP = ["sensitivePaths", "generated", "trustedAuthors", "reviewBots.logins", "dispatchWorkflows"];

// node_modules/@cedarloom/config/src/settings-guard.mjs
var LABELS = {
  ready: "cl:ready-for-agent",
  session: "cl:session",
  needsHuman: "cl:needs-human",
  decision: "cl:needs-decision",
  triage: "cl:needs-triage",
  shape: "cl:shape",
  refine: "cl:refine",
  plan: "cl:plan",
  planAccepted: "cl:plan-accepted",
  deferred: "cl:deferred",
  followUp: "cl:follow-up",
  removalOk: "cl:removal-ok",
  fromBacklog: "cl:from-backlog",
  fromMaintain: "cl:from-maintain",
  fromImprove: "cl:from-improve",
  uncapped: "cl:uncapped",
  model: "cl:model",
  effort: "cl:effort",
  vendor: "cl:vendor",
  risk: "cl:risk"
};
var VENDOR_YIELDS = "cl:vendor-pick";
var LABEL_ROLES = Object.keys(LABELS);
var FEATURES = {
  rules: { default: true, model: false },
  guard: { default: true, model: false },
  away: { default: true, model: false },
  scores: { default: true, model: false },
  judge: { default: false, model: true },
  bench: { default: false, model: true },
  kaizen: { default: false, model: true, userOnly: "files issues" },
  cswap: { default: false, model: false, userOnly: "runs an extension" },
  ponytail: { default: false, model: false, userOnly: "runs an extension" }
};
var MODES = ["here", "away"];
var WORKFLOW_FILE = /^[A-Za-z0-9_][A-Za-z0-9._-]*\.ya?ml$/;
var LABEL = /^(?![\s-])(?!.*\s$)[^,\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,50}$/u;
var LABEL_RULE = "must be a label name of 1 to 50 characters, without a comma, a control character, a leading - or a space at either end";
var REASON = /^(?=.*\S)[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,500}$/u;
var REASON_RULE = "must be one line of 1 to 500 characters";
var DESCRIPTION = /^(?=.*\S)[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,200}$/u;
var OWN_ID = /^custom-[a-z0-9-]{1,57}$/;
var OWN_MATCH = ["command", "option", "path"];
var OWN_RULES = 200;
var OWN_ENTRIES = 50;
var OWN_EXAMPLES = 20;
var OWN_COMMAND = /^(?=.{1,200}$)(?![-!])[^\s\\/$`'"{}[\]()=\p{Cc}\p{Cf}]+(?: (?!-)[^\s\\$`'"{}[\]()\p{Cc}\p{Cf}]+)*$/u;
var OWN_OPTION = /^(?=.{1,200}$)--?[^\s=\p{Cc}\p{Cf}-][^\s=\p{Cc}\p{Cf}]*(?:=[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*)?$/u;
var OWN_PATH = /^(?=.{1,200}$)(?:~?\/)?(?![/~!])(?!(?:.*\/)?\.{1,2}(?:\/|$))(?!.*\/(?:\/|$))[^\\{}\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u;
var EXAMPLE = /^(?=[^]*\S)[^\0]{1,1000}$/;
var TOOL_NAME = /^[\w.-]{1,128}(?:\/[\w.-]{1,128})?$/;
var TOOL_INPUT = /^(?=.{1,200}$)[\w$-]+(?:\.[\w$-]+)*$/;
var TOOLS = 200;
var TOOL_INPUTS = 20;
var sharedLabels = (labels) => LABEL_ROLES.flatMap((a, i) => LABEL_ROLES.slice(i + 1).flatMap((b) => {
  const [x, y] = [labels[a], labels[b]];
  return typeof x === "string" && typeof y === "string" && x.toLowerCase() === y.toLowerCase() ? [`${a} and ${b}`] : [];
}));
var featureDefaults = () => Object.fromEntries(Object.entries(FEATURES).map(([key, f]) => [key, f.default]));
var FEATURE_SOURCES = Object.keys(FEATURES).map((k) => `features.${k}`);
var LABEL_SOURCES = LABEL_ROLES.map((r) => `labels.${r}`);
var GUARD_EFFECTS = { "features.guard": ["security"], "features.rules": ["security"], "features.kaizen": ["security"], labels: ["security"], dispatchWorkflows: ["security"], guard: ["security"] };
var userOnly = (key) => FEATURES[key]?.userOnly;
function featureErrors(section, prefix, layer, ignored) {
  const found = [];
  const features = section["features"];
  if (features !== void 0) {
    const bad = unknownKeys(features, `${prefix}features`, Object.keys(FEATURES), ignored);
    if (bad.length || !isObject(features)) found.push(...bad);
    else for (const [key, on] of entries(features).filter(([k]) => Object.hasOwn(FEATURES, k))) {
      if (typeof on !== "boolean") found.push(`${prefix}features.${key}: must be true or false`);
      else if (layer !== "user" && userOnly(key)) found.push(`${prefix}features.${key}: only the user config may set it, as it ${userOnly(key)} on this machine`);
      else if (layer === "project" && FEATURES[key].model) found.push(`features.${key}: a project config may not set it, as it spends this machine's usage; set it in the user or local config`);
      else if (layer === "project" && !on) found.push(`features.${key}: a project config may only turn a feature on; turn it off in the user or local config`);
    }
  }
  return found;
}
var labelErrors = (labels, prefix) => isObject(labels) ? sharedLabels(labels).map((pair) => `${prefix}labels: ${pair} share a name: each role needs its own`) : [];
function editsTo(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i += 1) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j += 1) next.push(Math.min(next[j] + 1, row[j + 1] + 1, row[j] + (a[i] === b[j] ? 0 : 1)));
    row = next;
  }
  return row[b.length];
}
var ownIds = (guard) => isObject(guard) && isObject(guard["rules"]) ? entries(guard["rules"]).flatMap(([id, entry]) => isOwn(id) && givesRule(entry) ? [id] : []) : [];
var givesRule = (entry) => isObject(entry) && entries(entry).some(([key]) => key !== "enabled" && key !== "action");
function ownErrors(id, entry, at, layer, before) {
  if (!OWN_ID.test(id)) return [`${at}: the id of an own rule is custom- with 1 to 57 lowercase letters, digits or hyphens`];
  const { enabled, match } = entry;
  const lacks = before.includes(id) && !givesRule(entry) ? [] : ["description", "match", "reason", "examples"].filter((key) => entry[key] === void 0);
  return [
    ...layer !== "user" && enabled === false ? [`${at}.enabled: only the user config's top level switches a guard rule off; here it may only be true`] : [],
    ...lacks.map((key) => `${at}.${key}: an own guard rule needs one`),
    // A key left out of an entry would make the rule wider than its text says, in a project config too.
    ...Array.isArray(match) ? match.flatMap((one, i) => !isObject(one) ? [] : [
      ...!OWN_MATCH.some((key) => one[key] !== void 0) ? [`${at}.match[${i}]: must name a command, an option or a path`] : [],
      ...layer === "project" ? unknownKeys(one, `${at}.match[${i}]`, OWN_MATCH) : []
    ]) : []
  ];
}
function guardRuleErrors(guard, prefix, layer, ignored, before = []) {
  const rules = isObject(guard) ? guard["rules"] : void 0;
  if (!isObject(rules)) return [];
  const own = entries(rules).filter(([id]) => isOwn(id)).length;
  return [...own > OWN_RULES ? [`${prefix}guard.rules: a section holds at most ${OWN_RULES} own rules, this one has ${own}`] : [], ...entries(rules).flatMap(([id, entry]) => {
    const at = `${prefix}guard.rules.${shown(id)}`;
    if (isOwn(id)) return isObject(entry) ? ownErrors(id, entry, at, layer, before) : [];
    if (!Object.hasOwn(RULES, id)) {
      if (ignored) {
        ignored.push(at);
        return [];
      }
      const closest = Object.keys(RULES).map((known2) => ({ known: known2, edits: editsTo(id, known2) })).sort((a, b) => a.edits - b.edits).slice(0, 3);
      return [`${at}: no guard rule has this id, the closest are ${closest.map(({ known: known2 }) => known2).join(", ")}; cedarloom guard list prints them all, and the id of an own rule starts with custom-`];
    }
    const { locked, action: row } = RULES[id];
    if (locked) return [`${at}: this guard rule guards the guard itself, so no setting changes it`];
    if (!isObject(entry)) return [];
    const { enabled, action, reason } = entry;
    return [
      ...layer !== "user" && enabled === false ? [`${at}.enabled: only the user config's top level switches a guard rule off; here it may only be true`] : [],
      ...row && action !== void 0 ? [`${at}.action: autonomy.actions.${row} decides what this guard rule does, set it there`] : [],
      ...layer !== "user" && !row && action === "allow" ? [`${at}.action: only the user config's top level lets the calls of a guard rule pass; here it may be refuse or ask`] : [],
      ...layer === "project" && reason !== void 0 ? [`${at}.reason: only the user config words the refusal of a guard rule`] : []
    ];
  })];
}
function guardToolErrors(guard, prefix, layer) {
  const tools = isObject(guard) ? guard["tools"] : void 0;
  if (!isObject(tools)) return [];
  const count = entries(tools).length;
  return [...count > TOOLS ? [`${prefix}guard.tools: a section holds at most ${TOOLS} tools, this one has ${count}`] : [], ...entries(tools).flatMap(([name, entry]) => {
    if (!isObject(entry)) return [];
    const at = `${prefix}guard.tools[${JSON.stringify(shown(name))}]`, judged = entry["command"] !== void 0 || entry["path"] !== void 0;
    return [
      ...!judged && entry["reads"] !== true ? [`${at}: must name the inputs of a command or of a path, or say reads: true`] : [],
      ...judged && entry["reads"] === true ? [`${at}.reads: a tool with a command or a path input does more than read`] : [],
      ...entry["folder"] !== void 0 && entry["command"] === void 0 ? [`${at}.folder: is the folder of a command, so it needs a command input`] : [],
      ...layer !== "user" && entry["reads"] === true ? [`${at}.reads: only the user config's top level says that a tool only reads`] : []
    ];
  })];
}
var ownExampleErrors = (sections) => exampleErrors(sections.flatMap(([at, section]) => {
  const guard = isObject(section) ? section["guard"] : void 0;
  return isObject(guard) && isObject(guard["rules"]) ? entries(guard["rules"]).flatMap(([id, entry]) => isOwn(id) && givesRule(entry) ? [[`${at}guard.rules.${id}`, entry]] : []) : [];
}));
var knownRules = (guard) => isObject(guard) && isObject(guard["rules"]) ? { ...guard, rules: Object.fromEntries(Object.entries(guard["rules"]).filter(([id]) => Object.hasOwn(RULES, id) || isOwn(id))) } : guard;
function rulesOf(layers) {
  const rules = {};
  const top = layers.some(({ layer }) => layer === "lock") ? "lock" : "user";
  for (const { layer, settings } of layers) {
    const { rules: set = {} } = knownRules(settings.guard) ?? {};
    for (const [id, { enabled, action, reason }] of Object.entries(set)) {
      if (isOwn(id)) continue;
      const rule = rules[id] ?? { layers: {} }, { layers: by } = rule;
      if (enabled !== void 0) {
        rule.enabled = enabled;
        by.enabled = layer;
      }
      const off = layer !== top && rule.enabled === false;
      if (action !== void 0 && (layer === top || off || RULE_ACTIONS.indexOf(action) <= RULE_ACTIONS.indexOf(rule.action ?? shippedAnswer(id)))) {
        rule.action = action;
        by.action = layer;
        if (off) {
          delete rule.enabled;
          delete by.enabled;
        }
      }
      if (reason !== void 0) {
        rule.reason = reason;
        by.reason = layer;
      }
      if (Object.keys(by).length) rules[id] = rule;
    }
  }
  return rules;
}
function ownRules(layers) {
  const own = [];
  for (const { layer, settings } of layers) {
    const { rules = {} } = settings.guard ?? {};
    for (const [id, entry] of entries(rules)) {
      if (!isOwn(id)) continue;
      const { enabled, action, description, reason, match, examples } = entry;
      if (description !== void 0 && reason !== void 0 && match && examples) {
        own.push({ id, enabled: enabled ?? true, action: action ?? "refuse", origin: layer, layer, description, reason, match, examples });
        continue;
      }
      for (const rule of own.filter((one) => one.id === id)) {
        if (action !== void 0 && (!rule.enabled || action === "refuse" && rule.action === "ask")) Object.assign(rule, { enabled: true, action, layer });
        else if (enabled && !rule.enabled) Object.assign(rule, { enabled, layer });
      }
    }
  }
  return own;
}
function guardTools(layers) {
  const top = layers.some(({ layer }) => layer === "lock") ? "lock" : "user";
  return layers.flatMap(({ layer, settings }) => {
    const { tools = {} } = settings.guard ?? {};
    return entries(tools).flatMap(([tool, { command, folder, path, reads: reads2 }]) => command || path || reads2 && layer === top ? [{ tool, ...command && { command }, ...folder && { folder }, ...path && { path }, ...reads2 && { reads: reads2 }, layer }] : []);
  });
}
function resolveGuard({ found, owners }, lock) {
  const labels = Object.fromEntries(LABEL_ROLES.map((r) => [r, lastOf(owners, ["labels", r], LABELS[r])]));
  const named22 = (name, prefixed = true) => LABEL_ROLES.some((r) => r !== "vendor" && typeof labels[r] === "string" && (labels[r].toLowerCase() === name || prefixed && ["model", "effort"].includes(r) && name.startsWith(`${labels[r].toLowerCase()}:`)));
  if (named22(LABELS.vendor) && !named22(VENDOR_YIELDS, false) && lastOf(owners, ["labels", "vendor"], void 0) === void 0) labels.vendor = VENDOR_YIELDS;
  const shared = sharedLabels(labels);
  if (shared.length) throw new Refused(shared.map((pair) => `labels: ${pair} share a name over the layers: each role needs its own`).join("\n"), "user");
  const features = featureDefaults();
  for (const key of Object.keys(FEATURES)) {
    const on = found.findLast(({ settings }) => typeof settings["features"]?.[key] === "boolean")?.settings["features"];
    if (on) features[key] = on[key];
  }
  const locked = lock && [{ layer: "lock", settings: lock }];
  return { features, mode: lastOf(found, ["mode"], "here"), dispatchWorkflows: addedUp(found, ["dispatchWorkflows"]), labels, guard: { rules: rulesOf(locked ?? found), own: ownRules([...locked ?? [], ...found]), tools: guardTools([...locked ?? [], ...found]) } };
}
var FEATURE_TITLES = {
  rules: "Working rules in sessions",
  guard: "Command guard",
  away: "Away mode",
  scores: "Score each task",
  judge: "Grade finished jobs",
  bench: "Model benchmarks",
  kaizen: "Kaizen improvements",
  cswap: "Switch Claude accounts",
  ponytail: "Ponytail (less code)"
};
var LABEL_TITLES = {
  ready: "Ready for an agent",
  session: "A worker is on it",
  needsHuman: "Waiting for you",
  decision: "Question for you",
  triage: "Needs sorting",
  shape: "Needs shaping",
  refine: "Text may be rewritten",
  plan: "Plan without starting",
  planAccepted: "Plan you accepted",
  deferred: "Parked for later",
  followUp: "Found during other work",
  removalOk: "Removal allowed",
  fromBacklog: "Planned from backlog",
  fromMaintain: "Planned from maintenance",
  fromImprove: "Planned from Kaizen",
  uncapped: "No usage caps",
  model: "Model override prefix",
  effort: "Effort override prefix",
  vendor: "Vendor override prefix",
  risk: "Risk level prefix"
};
var word = (re, rule, description) => ruled(rule, pattern(re, description));
var examplesOf = (title, description) => named(title, ownRule(`must be a list of 1 to ${OWN_EXAMPLES} examples`, {
  type: "array",
  minItems: 1,
  maxItems: OWN_EXAMPLES,
  items: ruled('must be a command of 1 to 1000 characters, or {"path": "<file>"} for a write of a file', { anyOf: [pattern(EXAMPLE, "A shell command."), { ...fields({ path: named("File", pattern(EXAMPLE, "The file a session writes.")) }, "A write of a file."), required: ["path"] }] }),
  description
}));
var OWN_RULE_FORM = fields({
  enabled: named("Rule is on", { ...bool("false switches the rule off. Only the top level of the user config sets false.", true), "x-on-only": true }),
  description: named("What it is about", word(DESCRIPTION, "must be one line of 1 to 200 characters", 'What the rule is about, as a refusal names it: "a shell on the production database".')),
  match: named("What it matches", ownRule(`must be a list of 1 to ${OWN_ENTRIES} entries`, { type: "array", minItems: 1, maxItems: OWN_ENTRIES, items: fields({
    command: named("Command", word(OWN_COMMAND, "must be a program without its folder and its first words, one blank between two, without an option, at most 200 characters", 'The program and its first words, one glob for each: "terraform destroy". Further words may follow.')),
    option: named("Option", word(OWN_OPTION, "must be one option, with = and a glob for its value where it has one, at most 200 characters", 'One option, with a glob for its value: "--force", "--host=*.prod.example.com".')),
    path: named("File", word(OWN_PATH, "must be a path or a glob from the repository root, / or ~/, without a . or .. folder or a / at its end, at most 200 characters", 'A file a tool or a command writes, as a glob: "infra/**", "~/.aws/*", "/etc/hosts". Without a leading / or ~/ it starts at the repository root.'))
  }, "A call matches where it fits every field the entry names."), description: "What the rule matches: a call that fits one of the entries." })),
  action: named("What the rule does", { enum: ["refuse", "ask"], default: "refuse", description: "refuse: the call does not run. ask: Claude Code asks you in its permission prompt; a session that cannot ask you, and every other agent, refuses the call." }),
  reason: named("Your reason", word(REASON, REASON_RULE, "What the agent reads on a refusal: what to do instead.")),
  examples: named("Examples", { ...fields({
    refused: examplesOf("Calls it refuses", 'Calls the rule matches: a shell command, or {"path": "<file>"} for a write of a file.'),
    passes: examplesOf("Calls it lets pass", "Calls close to these that the rule does not match.")
  }, "Calls the rule is tried on when the config is read. A config whose rule gets one wrong is refused."), required: ["refused", "passes"] })
}, "A rule of your own, by an id that starts with custom-.");
var inputsOf = (title, description) => named(title, ruled(`must be a list of 1 to ${TOOL_INPUTS} input names, as path or files.path`, { type: "array", minItems: 1, maxItems: TOOL_INPUTS, items: pattern(TOOL_INPUT, 'The name of an input, a . before a field inside it: "files.path".'), description }));
var TOOL_FORM = fields({
  command: inputsOf("Command inputs", "The inputs that hold a shell command, judged as one of the shell tool. Several make up one command line, in their order."),
  folder: inputsOf("Folder inputs", "The inputs that hold the folder the command runs in. The first absolute one counts."),
  path: inputsOf("File inputs", "The inputs that hold a file or folder the tool writes, moves or removes, judged as a write of the file tool."),
  reads: named("It only reads", bool("true: the tool changes nothing, so its calls pass. Only the top level of the user config sets it."))
}, "An MCP tool: the inputs the guard judges, or that it only reads.");
var BUILT_IN = /^(?!\/\/|custom-)/;
function ruleMap(builtIn, description) {
  const map = keyed(BUILT_IN, builtIn, description);
  return { ...map, patternProperties: { ...map["patternProperties"], "^custom-": OWN_RULE_FORM } };
}
var guardForms = (d) => ({
  features: named("Hooks and features", inCode("the layer that sets a feature decides", fields(Object.fromEntries(Object.entries(FEATURES).map(([name, f]) => [name, named(FEATURE_TITLES[name], {
    ...bool(`The ${name} feature.`, f.default),
    "x-scopes": ["user", ..."userOnly" in f ? [] : ["owner", "local", ...f.model ? [] : ["project"]]],
    ...f.model || "userOnly" in f ? {} : { "x-on-only": true },
    ...GUARD_EFFECTS[`features.${name}`] ? { "x-effect": GUARD_EFFECTS[`features.${name}`] } : {}
  })])), "The hooks and features, each on or off."))),
  mode: named("How sessions start", { enum: [...MODES], default: d.mode, description: "How a session starts: here (you answer its questions) or away." }),
  labels: named("Issue label names", fields(Object.fromEntries(LABEL_ROLES.map((r) => [r, named(LABEL_TITLES[r], ruled(LABEL_RULE, { ...pattern(LABEL, `The name of the ${r} label.`), default: d.labels[r] }))])), "The name of each label role, each unique, case aside; the user and local configs set them.")),
  guard: named("Guard rules", fields({
    rules: named("Guard rules by id", ruleMap(fields({
      enabled: named("Rule is on", { ...bool("false: the guard no longer refuses what this rule matches. Only the top level of the user config sets false.", true), "x-on-only": true }),
      action: named("What the rule does", { enum: [...RULE_ACTIONS], default: "refuse", description: "What the guard does with a call this rule matches. refuse: the call does not run. ask: Claude Code asks you in its permission prompt; a session that cannot ask you, and every other agent, refuses the call. allow: the call runs, and the action log names the rule. Only the top level of the user config sets allow. After it, a stricter action counts and a looser one changes nothing. A rule that a row of autonomy.actions decides takes no action here." }),
      reason: named("Your reason", ruled(REASON_RULE, pattern(REASON, "What a refusal by this rule tells the agent as your reason, in place of the reason of the rule. Only the user config sets it.")))
    }, "A guard rule by its id, as cedarloom guard list prints it."), "What you change of the built-in guard rules, by id, and the rules you add, as custom-<name>. A locked rule takes no entry.")),
    tools: named("MCP tools by name", keyed(TOOL_NAME, TOOL_FORM, "The MCP tools you tell the guard of, by the name of the tool or <server>/<tool>. Entries add up over the layers and with the built-in table, so none takes an input out of the guard's sight."))
  }, "What the guard refuses or asks about; features.guard switches the whole guard.")),
  dispatchWorkflows: named("Workflows sessions may start", ruled("must be a list of workflow file names as snapshots.yml, without a folder", { type: "array", items: pattern(WORKFLOW_FILE, "A workflow file name, as snapshots.yml."), default: d.dispatchWorkflows, description: "The workflows the guard lets a session dispatch; they add up over the layers." }))
});
var overrideLabel = (o, name) => [...o.model, ...o.effort, ...o.vendor].some((prefix) => fold(name).startsWith(`${prefix}:`));
var riskLabel = (o, name) => o.risk.some((prefix) => fold(name).startsWith(`${prefix}:`));
var sessionRisks = (o) => o.risk.flatMap((prefix) => (`${prefix}:`.includes("::") ? ["critical"] : RISKS).map((risk) => `${prefix}:${risk}`));
var readyClass = (o, labels, added) => (o && labelRisk(labels, o.risk) && labelRisk([...labels, ...added], o.risk)) ?? "critical";
var ownerOnlyLabel = (o, name) => [...o.removalOk, ...o.planAccepted, ...o.uncapped].includes(name) || overrideLabel(o, name) || riskLabel(o, name) && !sessionRisks(o).includes(name);
function ownersOf(env) {
  const doc = readJson(userFile(env)) ?? {};
  const sections = [doc.labels, ...[...Object.values(doc.owners ?? {}), ...Object.values(doc.repos ?? {})].map((entry) => entry?.labels)];
  const names2 = (role) => [...new Set([LABELS[role], ...sections.map((l) => l?.[role])].filter((n) => typeof n === "string").map(fold))];
  return { removalOk: names2("removalOk"), planAccepted: names2("planAccepted"), uncapped: names2("uncapped"), ready: names2("ready"), model: names2("model"), effort: names2("effort"), vendor: [...names2("vendor"), VENDOR_YIELDS], risk: names2("risk") };
}
var OWNER_SETTINGS = ["guard", "rules", "autonomy", "merge", "mergeHours", "trustedAuthors", "reviewBots", "branchRules", "resumeOnReply", "stacks", "sensitivePaths", "generated", "ownerPaths", "dispatchWorkflows", "reviewFindings", "labels", "providers", "agents", "session", "extensions", "workerPermissionMode", "sandbox", "sandboxDomains", "sandboxNetwork", "sandboxRuntime", "terminalCommand", "workers", "notify", "caps", "usage", "watch", "features.guard", "features.rules", "features.kaizen", "features.cswap", "features.ponytail", "flow.gates", "flow.points", "flow.reviewCommand", "flow.triggers.pull-requests"];
var OWNER_PATHS = OWNER_SETTINGS.map((s) => s.split("."));
function settingPath(path) {
  const rest = path[0] === "owners" ? path.slice(2) : path;
  if (rest[0] !== "repos") return rest;
  const at = rest.findIndex((part, i) => i > 0 && REPO_KEYS.includes(part));
  return at < 0 ? [] : rest.slice(at);
}
var startsWith = (path, prefix) => prefix.every((part, i) => path[i] === part);
var ownerPath = (path) => OWNER_PATHS.some((p) => startsWith(settingPath(path), p));
var ownerSetting = (key) => ownerPath(key) || OWNER_PATHS.some((p) => startsWith(p, settingPath(key)));
var GUARD_PATHS = [["guard"], ["features", "guard"]];
var guardSetting = (key) => {
  const path = settingPath(key);
  return GUARD_PATHS.some((p) => startsWith(path, p) || startsWith(p, path));
};

export {
  PLUGIN,
  Refused,
  codeOf,
  isObject,
  entries,
  shown,
  unknownKeys,
  isStrings,
  once,
  PATH,
  isWhole,
  wholeRule,
  ownerOnly,
  oneOf,
  COMMAND,
  GLOB,
  valueAt,
  valuesIn,
  lastOf,
  addedUp,
  setsField,
  RULE,
  OWN_RULE,
  IN_CODE,
  ruled,
  ownRule,
  inCode,
  named,
  bool,
  whole,
  pattern,
  strings,
  fields,
  keyed,
  ABSOLUTE,
  REPOSITORY,
  userFile,
  projectFolder,
  plainFile,
  readFile,
  named2,
  readJson,
  fold,
  diskFold,
  BATCH_RISKS,
  FLOW,
  GATE_FIELDS,
  FLOW_RANGES,
  looser,
  MONITOR_ROLES,
  MODEL_ROLES,
  PROGRAM,
  BUILTIN_TEMPLATES,
  TEMPLATE_ID,
  extensionOf,
  STEP_ID,
  POINT_STEP_KINDS,
  MAX_STEPS,
  POINTS,
  POINT_NAMES,
  AT_NEVER,
  withLock,
  globMatcher,
  PROVIDER_RULES,
  RULES,
  passedBy,
  ruleHolds,
  isOwn,
  SHARED,
  OVER,
  holding,
  held,
  everyHeld,
  onlyHeld,
  passingFor,
  watchedBy,
  isWatched,
  watcherApproves,
  approvalsHeld,
  heldEdit,
  collectingEdits,
  FILLED,
  SPLIT,
  shown2,
  program,
  methodOverride,
  withOverride,
  headerMethods,
  fill,
  filledWrite,
  RUNNERS,
  CLI_FILES,
  CLI_PACKAGE,
  scriptCommand,
  NAMED,
  enters,
  readShell,
  IN_FOLDER,
  RUN_FILL,
  ASSIGNMENT,
  filled,
  unwrap,
  reads,
  onlyReads,
  withoutReads,
  SHELLS,
  GIT_VALUES,
  freshBudget,
  beside,
  charge,
  GIT_START,
  CALL_FILES,
  DEEP_ALIAS,
  pushedIn,
  readCalls,
  known,
  home,
  expand,
  from,
  disk,
  identity,
  whole2,
  namesOwnerFile,
  cdTarget,
  isFolder,
  keepsFolder,
  lostFolder,
  above,
  readings,
  commandFolders,
  places,
  patchFiles,
  writeTargets,
  writesOwnerFile,
  toolPath,
  ownHits,
  REPO_SETTINGS,
  USER_ONLY,
  NOT_PROJECT,
  USER_KEYS,
  REPO_KEYS,
  OWNER_KEYS,
  PROJECT_KEYS,
  OFF_WINS,
  ADDED_UP,
  LABELS,
  LABEL_ROLES,
  FEATURES,
  featureDefaults,
  FEATURE_SOURCES,
  LABEL_SOURCES,
  GUARD_EFFECTS,
  featureErrors,
  labelErrors,
  ownIds,
  guardRuleErrors,
  guardToolErrors,
  ownExampleErrors,
  knownRules,
  resolveGuard,
  guardForms,
  overrideLabel,
  riskLabel,
  sessionRisks,
  readyClass,
  ownerOnlyLabel,
  ownersOf,
  settingPath,
  ownerPath,
  ownerSetting,
  guardSetting
};
