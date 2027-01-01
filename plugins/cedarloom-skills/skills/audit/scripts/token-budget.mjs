#!/usr/bin/env node
// Token budget for instruction files and docs: estimated tokens per file, protected spans, cuts by line range, dead references.
// Usage: node token-budget.mjs <measure|protect|cut|baseline|check> [options]   (USAGE below; exit 0 ok, 1 check failed, 2 usage error or a failure such as git's)


// plugins/cedarloom-skills/skills/audit/scripts/token-budget.mts
import { createHash } from "node:crypto";
import { closeSync as closeSync2, constants as constants2, ftruncateSync, lstatSync as lstatSync2, mkdirSync, readFileSync as readFileSync2, realpathSync as realpathSync2, statSync as statSync2, writeFileSync } from "node:fs";
import { basename, dirname as dirname2, join as join2, posix, relative as relative2, resolve as resolve2, sep as sep2 } from "node:path";
import { parseArgs } from "node:util";

// plugins/cedarloom-skills/lib/git.mts
import { execFileSync, spawnSync } from "node:child_process";
import { accessSync, closeSync, constants, lstatSync, openSync, readdirSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

// packages/shared/src/child.mts
var REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/i;
var REPOSITORY_VARS = { gh: "GH_REPO", glab: "GITLAB_REPO" };
var ELSEWHERE = new Set(Object.values(REPOSITORY_VARS));

// plugins/cedarloom-skills/lib/git.mts
function openNoFollow(path, flags, mode) {
  const refuseLink = () => {
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw Object.assign(new Error(`ELOOP: ${path} is a link`), { code: "ELOOP" });
  };
  refuseLink();
  const fd = openSync(path, flags | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), mode);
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
function isIgnored(root, path, gitBin = GIT) {
  if (!gitBin) return false;
  const r = spawnSync(gitBin, [...NO_FSMONITOR, "check-ignore", "-q", "--", path], {
    ...gitOptions(),
    cwd: root,
    stdio: "ignore"
  });
  return r.status === 0;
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

// packages/shared/src/glob.mts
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
    const out = /* @__PURE__ */ new Set(), open = [...states];
    for (const id of open) {
      if (out.has(id)) continue;
      out.add(id);
      const step = steps[id];
      if (step === void 0 || typeof step === "string" && step !== "one") continue;
      if (typeof step === "object" && name && (step.char === "/" || first && step.char === "." && states.has(id) && !["name", "all"].includes(steps[id - 1]))) continue;
      const next = /* @__PURE__ */ new Set();
      enter(next, id + 1);
      open.push(...next);
    }
    return out;
  };
  return (path, filled) => {
    let states = /* @__PURE__ */ new Set(), before = "/";
    enter(states, 0);
    for (const c of path.split("")) {
      const first = before === "/";
      before = c;
      filled?.(states.size);
      if (filled && (c === ANY_TEXT || c === ANY_NAME)) {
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

// packages/shared/src/is-object.mts
var isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

// plugins/cedarloom-skills/skills/audit/scripts/token-budget.mts
var USAGE = `node token-budget.mjs <command> [--root <dir>]
  measure [files...] [--json]        lines, bytes, estimated, always-loaded and listed tokens and sha256 per file
  protect --suggest [files...]       candidate spans that must stay, as JSON line ranges
  protect --add <file>:<start>-<end> ...   copy these lines into the protect list of the config
  cut --plan <plan.json> [--apply]   check a cut plan; write the cuts only with --apply
  baseline [--write]                 print the current counts; --write stores them in the config
  check [--against <measure.json>]   token change, protected spans, dead references, budgets
        [--budget-only]              fail only above a budget; the rest becomes a warning`;
var CONFIG = ".github/token-budget.json";
var INCLUDE = [
  "**/CLAUDE.md",
  "**/AGENTS.md",
  ".claude/rules/**/*.md",
  ".claude/skills/**/*.md",
  ".claude/agents/**/*.md",
  ".claude/commands/**/*.md",
  "skills/**/*.md",
  ".agents/skills/**/*.md",
  "plugins/*/skills/**/*.md",
  "plugins/*/agents/**/*.md",
  "plugins/*/rules/**/*.md",
  "docs/agents/**/*.md"
];
var EXCLUDE = ["**/node_modules/**", "**/CHANGELOG.md"];
var tokensOf = (text) => Math.ceil(Buffer.byteLength(text, "utf8") / 4);
var sha256 = (text) => createHash("sha256").update(text).digest("hex");
var norm = (s) => s.replace(/\s+/g, " ").trim();
var linesOf = (text) => text === "" ? [] : text.replace(/\r?\n$/, "").split(/\r?\n/);
var sum = (values) => values.reduce((n, v) => n + v, 0);
var byCodeUnit = (a, b) => Number(a > b) - Number(a < b);
var pathExists = (p) => statSync2(p, { throwIfNoEntry: false }) !== void 0;
var isFile = (p) => Boolean(statSync2(p, { throwIfNoEntry: false })?.isFile());
function loadConfig(root) {
  const file = join2(root, CONFIG);
  let raw = {};
  let realFile;
  try {
    realFile = realpathSync2(file);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    if (lstatSync2(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`${CONFIG}: a symlink or in a symlinked folder: not read`);
    }
  }
  if (realFile !== void 0) {
    if (realFile !== join2(realpathSync2(root), CONFIG)) throw new Error(`${CONFIG}: a symlink or in a symlinked folder: not read`);
    raw = JSON.parse(readFileSync2(realFile, "utf8"));
  }
  const protect = (raw.protect ?? []).map((p) => ({ ...p, file: posix.normalize(p.file) }));
  return { raw, include: raw.include ?? INCLUDE, exclude: raw.exclude ?? EXCLUDE, budget: raw.budget ?? {}, alwaysLoadedFiles: raw.alwaysLoadedFiles ?? [], protect, baseline: raw.baseline ?? {}, ignoreRefs: raw.ignoreRefs ?? [] };
}
function saveConfig(root, raw) {
  const dir = dirname2(join2(root, CONFIG));
  mkdirSync(dir, { recursive: true });
  const realDir = realpathSync2(dir);
  if (realDir !== join2(realpathSync2(root), dirname2(CONFIG))) throw new Error(`${dirname2(CONFIG)}: a symlink or in a symlinked folder: not written`);
  let fd;
  try {
    fd = openNoFollow(join2(realDir, basename(CONFIG)), constants2.O_WRONLY | constants2.O_CREAT, 420);
  } catch (e) {
    if (e.code === "ELOOP") throw new Error(`${CONFIG}: a symlink or in a symlinked folder: not written`);
    throw e;
  }
  try {
    ftruncateSync(fd);
    writeFileSync(fd, `${JSON.stringify(raw, null, 2)}
`);
  } finally {
    closeSync2(fd);
  }
}
function inRepo(root, path) {
  try {
    const top = realpathSync2(root);
    const real = realpathSync2(join2(root, path));
    if (!real.startsWith(top + sep2) || !statSync2(real).isFile()) return false;
    const target = relative2(top, real).split(sep2).join("/");
    return real === join2(top, path) || !target.split("/").includes(".git") && !isIgnored(root, target);
  } catch {
    return false;
  }
}
function named(root, paths) {
  return paths.map((p) => {
    if (!inRepo(root, p)) throw new Error(`${p}: not a regular file in the repository`);
    return posix.normalize(p);
  });
}
function selected(root, cfg) {
  const inc = cfg.include.map(globMatcher);
  const exc = cfg.exclude.map(globMatcher);
  return [...new Set(repoFiles(root))].filter((p) => inc.some((match) => match(p)) && !exc.some((match) => match(p)) && pathExists(join2(root, p))).sort(byCodeUnit);
}
var scope = (root, cfg) => selected(root, cfg).filter((p) => inRepo(root, p));
function frontMatter(lines) {
  if (lines[0] !== "---") return { fields: {}, end: 0 };
  const close = lines.indexOf("---", 1);
  if (close < 0) return { fields: {}, end: 0 };
  const fields = {};
  let last;
  for (let i = 1; i < close; i++) {
    const kv = /^([A-Za-z][\w-]*):(.*)$/.exec(lines[i]);
    if (kv) last = fields[kv[1]] = { parts: [kv[2].trim()], line: i + 1, end: i + 1 };
    else if (last && /^\s+\S/.test(lines[i])) {
      last.parts.push(lines[i].trim());
      last.end = i + 1;
    }
  }
  for (const f of Object.values(fields)) {
    const parts = /^[|>][1-9+-]*$/.test(f.parts[0]) ? f.parts.slice(1) : f.parts;
    f.value = parts.join(" ").replace(/^(["'])(.*)\1$/, "$2");
    delete f.parts;
  }
  return { fields, end: close + 1 };
}
var SKILL = /(^|\/)skills\/[^/]+\/SKILL\.md$/;
var AGENT = /(^|\/)(\.claude|plugins\/[^/]+(\/claude-code)?)\/agents\/.+\.md$/;
var COMMAND = /^\.claude\/commands\/.+\.md$/;
function yamlChild(text, map, key) {
  let inMap = false;
  let indent;
  for (const line of linesOf(text)) {
    if (/^\s*(#|$)/.test(line)) continue;
    const lead = /^ */.exec(line)[0].length;
    if (!lead) {
      inMap = line.replace(/\s*(#.*)?$/, "") === `${map}:`;
      indent = void 0;
      continue;
    }
    if (!inMap || lead !== (indent ??= lead)) continue;
    const value = /^\s*([\w-]+):\s*("(?:[^"\\]|\\.)*"|.*?)(?:\s+#.*)?\s*$/.exec(line);
    if (value?.[1] === key) return value[2];
  }
  return void 0;
}
function codexHides(root, path) {
  if (path.startsWith(".claude/")) return true;
  const yaml = join2(dirname2(path), "agents", "openai.yaml");
  return inRepo(root, yaml) && yamlChild(readFileSync2(join2(root, yaml), "utf8"), "policy", "allow_implicit_invocation") === "false";
}
function routing(path, lines, root) {
  const { fields } = frontMatter(lines);
  const hidden = fields["disable-model-invocation"]?.value === "true";
  const listed = SKILL.test(path) && !(hidden && codexHides(root, path)) || COMMAND.test(path) && !hidden || AGENT.test(path);
  return listed && fields["description"] ? fields : null;
}
function listedTokens(path, lines, root = ".") {
  const fields = routing(path, lines, root);
  if (!fields) return 0;
  const text = [fields["description"].value, fields["when_to_use"]?.value].filter(Boolean).join(" ");
  const command = COMMAND.test(path);
  return tokensOf(`${command ? posix.basename(path, ".md") : fields["name"]?.value ?? ""}: ${SKILL.test(path) || command ? text.slice(0, 1536) : text}`);
}
var ROOT_INSTRUCTIONS = /^(\.claude\/)?(CLAUDE|AGENTS)\.md$/;
var IMPORT = /(^|\s)@([\w./-]*[/.][\w/-]+)/g;
var importsOf = (path, text) => [...prose(linesOf(text))].flatMap(([, line]) => [...line.replace(/`[^`]*`/g, " ").matchAll(IMPORT)].map((m) => posix.join(posix.dirname(path), m[2])));
function classify(root, cfg, files, texts) {
  const extra = cfg.alwaysLoadedFiles.map(globMatcher);
  const unscopedRule = (p) => /^\.claude\/rules\/.+\.md$/.test(p) && !("paths" in frontMatter(linesOf(texts[p])).fields);
  const paths = Object.keys(files);
  const unmeasured = cfg.alwaysLoadedFiles.filter((_, i) => !paths.some((p) => extra[i](p))).map((g) => `alwaysLoadedFiles ${g} matches no measured file`);
  let hop = paths.filter((p) => ROOT_INSTRUCTIONS.test(p) || unscopedRule(p) || extra.some((match) => match(p)));
  const whole = new Set(hop);
  for (let depth = 0; depth < 4 && hop.length; depth++) {
    const next = /* @__PURE__ */ new Set();
    for (const from of hop) {
      for (const p of importsOf(from, texts[from])) {
        if (Object.hasOwn(files, p)) {
          if (!whole.has(p)) next.add(p);
        } else if (!p.startsWith("../") && isFile(join2(root, p)) && !isIgnored(root, p)) unmeasured.push(`${p}: loads every session (imported by ${from}) but is not measured (include, exclude)`);
      }
    }
    hop = [...next];
    for (const p of hop) whole.add(p);
  }
  const seen = /* @__PURE__ */ new Set();
  const listedOnce = /* @__PURE__ */ new Set();
  for (const [p, f] of Object.entries(files)) {
    const target = realpathSync2(join2(root, p));
    if (listedOnce.has(target)) f.listed = 0;
    else if (f.listed > 0) listedOnce.add(target);
    const real = whole.has(p) ? target : null;
    f.always = real && !seen.has(real) ? f.tokens : f.listed;
    if (real) seen.add(real);
  }
  return [...new Set(unmeasured)];
}
function measure(root, cfg, only = []) {
  const files = {};
  const texts = {};
  const picked = only.length ? named(root, only) : selected(root, cfg);
  const refused = picked.filter((p) => !inRepo(root, p));
  for (const path of picked.filter((p) => !refused.includes(p))) {
    const text = texts[path] = readFileSync2(join2(root, path), "utf8");
    files[path] = { lines: linesOf(text).length, bytes: Buffer.byteLength(text, "utf8"), tokens: tokensOf(text), listed: listedTokens(path, linesOf(text), root), sha256: sha256(text) };
  }
  const unmeasured = [...refused.map((p) => `${p}: not measured: a link out of the repository, into .git, to a file git ignores or to no regular file`), ...classify(root, cfg, files, texts)];
  const all = Object.values(files);
  return { files, total: sum(all.map((f) => f.tokens)), listed: sum(all.map((f) => f.listed)), alwaysLoaded: sum(all.map((f) => f.always)), unmeasured };
}
function locate(lines, span) {
  const starts = [];
  let joined = "";
  lines.forEach((line, i) => {
    const n = norm(line);
    if (!n) return;
    if (joined) joined += " ";
    starts.push([joined.length, i + 1]);
    joined += n;
  });
  const at = joined.indexOf(span);
  if (at < 0) return null;
  const lineAt = (offset) => starts.findLast(([o]) => o <= offset)[1];
  return { start: lineAt(at), end: lineAt(at + span.length - 1) };
}
function* prose(lines) {
  let fence;
  let item = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const [, indent, mark] = /^([ \t]*)(`{3,}|~{3,})?/.exec(line);
    if (mark && (indent.length <= 3 || item)) {
      if (!fence) fence = mark;
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = void 0;
      continue;
    }
    if (fence) continue;
    const marker = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/.exec(line)?.[0];
    if (marker) item = marker.length;
    else if (line.trim() && indent.length < item) item = 0;
    yield [i + 1, line];
  }
}
var RULE = /\b(never|must not|do not|don't|may not|forbidden|prohibited)\b/i;
var LEGAL = /\b(licen[sc]e[sd]?|copyright|SPDX-License-Identifier|warranty|liabilit(y|ies)|trademarks?)\b/i;
var SECTION = /\b(never|safety|security|legal|licen[sc]e|constraints?|rules|decisions?)\b/i;
var ITEM = /^\s*([-*+]|\d+[.)])\s/;
var HEADING = /^ {0,3}(#{1,6})[ \t](.*)$/;
function suggest(lines, path = "", root = ".") {
  const ranges = [];
  const text = (n) => lines[n - 1] ?? "";
  const description = routing(path, lines, root)?.["description"];
  if (description) ranges.push({ start: description.line, end: description.end, reason: "routing description" });
  for (const [no, line] of prose(lines)) {
    const h = HEADING.exec(line);
    if (h && h[1].length > 1 && SECTION.test(h[2])) {
      let end = no;
      while (end < lines.length && !((HEADING.exec(text(end + 1))?.[1].length ?? Infinity) <= h[1].length)) end++;
      while (end > no && !text(end).trim()) end--;
      ranges.push({ start: no, end, reason: `section "${h[2].trim()}"` });
    } else if (!h && (RULE.test(line) || LEGAL.test(line))) {
      let start = no;
      let end = no;
      while (start > 1 && !ITEM.test(text(start)) && text(start - 1).trim() && !HEADING.test(text(start - 1))) start--;
      while (end < lines.length && text(end + 1).trim() && !ITEM.test(text(end + 1)) && !HEADING.test(text(end + 1))) end++;
      ranges.push({ start, end, reason: RULE.test(line) ? "prohibition" : "legal or license text" });
    }
  }
  ranges.sort((a, b) => a.start - b.start || b.end - a.end);
  const merged = [];
  for (const r of ranges) {
    const last = merged.at(-1);
    if (last && r.start <= last.end + 1) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return merged;
}
function addProtected(root, cfg, refs) {
  const protect = [...cfg.protect];
  const files = scope(root, cfg);
  for (const ref of refs) {
    const m = /^(.+):(\d+)-(\d+)$/.exec(ref);
    if (!m) throw new Error(`protect --add takes <file>:<start>-<end>, got ${ref}`);
    const [, typed, start, end] = m;
    const file = posix.normalize(typed);
    if (!files.includes(file)) throw new Error(`${ref}: not a measured file (include, exclude)`);
    const lines = linesOf(readFileSync2(join2(root, file), "utf8"));
    if (+start < 1 || +end > lines.length || +start > +end) throw new Error(`${ref}: the file has ${lines.length} lines`);
    const text = norm(lines.slice(+start - 1, +end).join(" "));
    if (text && !protect.some((p) => p.file === file && p.text === text)) protect.push({ file, text });
  }
  saveConfig(root, { ...cfg.raw, protect });
  return protect;
}
function lostSpans(root, cfg, contents = {}) {
  const files = scope(root, cfg);
  const read = (path) => contents[path] ?? readFileSync2(join2(root, path), "utf8");
  return cfg.protect.flatMap((entry) => {
    const { file, text } = entry;
    const quote = `"${text.slice(0, 80)}"`;
    if (!files.includes(file)) return [{ entry, message: `${file}: the protected file is not measured (include, exclude): ${quote}` }];
    if (locate(linesOf(read(file)), text)) return [];
    const moved = files.find((p) => p !== file && locate(linesOf(read(p)), text));
    return [{ entry, message: `${file}: protected text is gone${moved ? ` (found in ${moved}: change the entry's file if the move is intended)` : ""}: ${quote}` }];
  });
}
function planCuts(root, cfg, plan) {
  const errors = [];
  const warnings = [];
  const contents = {};
  const rows = [];
  const inScope = new Set(scope(root, cfg));
  const original = {};
  const byFile = Map.groupBy(plan.cuts ?? [], (c) => c.file);
  for (const [file, cuts] of byFile) {
    if (!inScope.has(file) || file === CONFIG) {
      errors.push(`${file}: not an instruction file or doc in scope`);
      continue;
    }
    if (realpathSync2(join2(root, file)) !== join2(realpathSync2(root), file)) {
      errors.push(`${file}: a symlink or in a symlinked folder: cut the file it points to`);
      continue;
    }
    const text = original[file] = readFileSync2(join2(root, file), "utf8");
    const lines = linesOf(text);
    const raw = text.split(/(?<=\n)/).filter(Boolean);
    cuts.sort((a, b) => a.start - b.start);
    const head = frontMatter(lines).end;
    const inFile = (c) => Number.isInteger(c.start) && Number.isInteger(c.end) && c.start >= 1 && c.end <= lines.length && c.start <= c.end;
    for (const [i, c] of cuts.entries()) {
      const at = `${file}:${c.start}-${c.end}`;
      if (!inFile(c)) errors.push(`${at}: not a line range of this file (${lines.length} lines)`);
      if (c.start <= head) errors.push(`${at}: cuts into the front matter (lines 1-${head}); a description or setting changes through a reviewed rewrite, not a cut`);
      if (!c.reason?.trim()) errors.push(`${at}: no reason`);
      if (!c.sha256) errors.push(`${at}: no sha256: take it from measure --json`);
      else if (c.sha256 !== sha256(text)) errors.push(`${at}: the file changed since the plan was made; measure again`);
      if (i && c.start <= cuts[i - 1].end) errors.push(`${at}: overlaps ${file}:${cuts[i - 1].start}-${cuts[i - 1].end}`);
    }
    const drop = new Set(cuts.filter(inFile).flatMap((c) => Array.from({ length: Math.max(0, c.end - c.start + 1) }, (_, k) => c.start + k)));
    const kept = lines.filter((_, i) => !drop.has(i + 1));
    contents[file] = raw.filter((_, i) => !drop.has(i + 1)).join("");
    for (const c of cuts) rows.push({ file, start: c.start, end: c.end, freed: tokensOf(raw.slice(c.start - 1, c.end).join("")), reason: c.reason });
    if (!kept.some((l) => l.trim())) errors.push(`${file}: every line would be cut; this tool does not empty or delete files`);
  }
  const goneBefore = new Set(lostSpans(root, cfg, original).map((l) => l.entry));
  const cutsCopy = (text) => Object.keys(contents).some((p) => locate(linesOf(original[p]), text) && !locate(linesOf(contents[p]), text));
  for (const { entry, message } of lostSpans(root, cfg, contents)) {
    if (!inScope.has(entry.file)) errors.push(`refused, a protect entry guards no measured file:${message}`);
    else if (goneBefore.has(entry) && !cutsCopy(entry.text)) warnings.push(`already gone before this plan: ${message}`);
    else errors.push(`refused, a cut removes protected text: ${message}`);
  }
  const before = measure(root, cfg);
  const after = { ...Object.fromEntries(Object.entries(before.files).map(([p, f]) => [p, f.tokens])), ...Object.fromEntries(Object.entries(contents).filter(([p]) => before.files[p]).map(([p, t]) => [p, tokensOf(t)])) };
  const floor = sum([...Map.groupBy(cfg.protect.filter((p) => before.files[p.file]), (p) => p.file)].map(([file, spans]) => {
    const lines = linesOf(readFileSync2(join2(root, file), "utf8"));
    const keep = new Set(spans.map((p) => locate(lines, p.text)).filter((r) => r !== null).flatMap((r) => Array.from({ length: r.end - r.start + 1 }, (_, k) => r.start + k)));
    return tokensOf(lines.filter((_, i) => keep.has(i + 1)).map((l) => `${l}
`).join(""));
  }));
  return { errors, warnings, contents, rows, before: before.total, after: sum(Object.values(after)), floor };
}
var headingText = (text) => {
  const t = text.trim();
  let end = t.length;
  while (end > 0 && t[end - 1] === "#") end--;
  return t.slice(0, end).trimEnd();
};
var slug = (heading) => heading.replace(/\[([^[\]]*)\]\([^()]*\)/g, "$1").replace(/[`*]/g, "").trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, "").replace(/ /g, "-");
function anchorsOf(text) {
  const out = /* @__PURE__ */ new Set();
  const seen = /* @__PURE__ */ new Map();
  for (const [, line] of prose(linesOf(text))) {
    for (const [, id] of line.matchAll(/<[a-z]+\s[^<>]*\b(?:name|id)="([^"]+)"/g)) out.add(id.toLowerCase());
    const h = HEADING.exec(line);
    if (!h) continue;
    const base = slug(headingText(h[2]));
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    out.add(n ? `${base}-${n}` : base);
  }
  return out;
}
var decode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
function pathOf(token) {
  let end = token.length;
  while (end > 0 && ".,;:".includes(token[end - 1])) end--;
  const t = token.slice(0, end);
  const hash = t.indexOf("#");
  if (hash >= 0) return t.slice(0, hash);
  const colon = t.lastIndexOf(":");
  return colon >= 0 && /^\d+(?:-\d+)?$/.test(t.slice(colon + 1)) ? t.slice(0, colon) : t;
}
var CHAR = String.raw`\\.|[^()\s\\]`;
var nest = (inner) => String.raw`\((?:${CHAR}${inner})*\)`;
var DESTINATION = String.raw`(?:<((?:\\.|[^<>\n\\])*)>|(?!<)((?:${CHAR}|${nest(`|${nest(`|${nest("")}`)}`)})+))`;
var TITLE = String.raw`(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\))`;
var INLINE = new RegExp(String.raw`\]\(\s*${DESTINATION}(?:\s+${TITLE})?\s*\)`, "g");
var DEFINITION = new RegExp(String.raw`^ {0,3}\[(?!\^)[^\]]+\]:\s*${DESTINATION}(?:\s+${TITLE})?\s*$`);
var unescape = (s) => s.replace(/\\([!-/:-@[-`{-~])/g, "$1");
var PLUGIN_ROOT = "${CLAUDE_PLUGIN_ROOT}/";
function pluginFolder(root, dir) {
  for (let d = dir; ; d = dirname2(d)) {
    if (pathExists(join2(d, ".claude-plugin", "plugin.json")) || basename(dirname2(d)) === "plugins") return d;
    if (d === root || d === dirname2(d)) return void 0;
  }
}
var blankCode = (line) => line.replace(/`[^`]*`/g, (m) => " ".repeat(m.length));
var LABEL = /^ {0,3}\[(?!\^)[^\]]+\]:\s*$/;
var lineLinks = (plain, next) => {
  const definition = DEFINITION.exec(next !== void 0 && LABEL.test(plain) ? `${plain} ${next}` : plain);
  return [...plain.matchAll(INLINE), ...definition ? [definition] : []].map((m) => unescape(m[1] ?? m[2]));
};
var rowLinks = (rows, j) => lineLinks(blankCode(rows[j][1]), rows[j + 1]?.[0] === rows[j][0] + 1 ? blankCode(rows[j + 1][1]) : void 0);
var links = (text) => {
  const rows = [...prose(linesOf(text))];
  return rows.flatMap(([line], j) => rowLinks(rows, j).map((target) => [line, target]));
};
function deadRefs(root, cfg, paths = scope(root, cfg)) {
  const out = [];
  const anchors = /* @__PURE__ */ new Map();
  const anchorsIn = (abs) => anchors.get(abs) ?? anchors.set(abs, anchorsOf(readFileSync2(abs, "utf8"))).get(abs);
  for (const file of paths) {
    const abs = join2(root, file);
    const dir = dirname2(abs);
    const imports = /(^|\/)CLAUDE(\.local)?\.md$/.test(file);
    const rows = [...prose(linesOf(readFileSync2(abs, "utf8")))];
    for (const [j, [line, raw]] of rows.entries()) {
      const plain = blankCode(raw);
      const dead = (kind, target, level = "error") => {
        if (!cfg.ignoreRefs.includes(target)) out.push({ file, line, kind, target, level });
      };
      for (const target of rowLinks(rows, j)) {
        if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(target)) continue;
        const [path, fragment] = target.split("#");
        const clean = decode(path.split("?")[0]);
        const plugin = clean.startsWith(PLUGIN_ROOT) && pluginFolder(root, dir);
        const to = !clean ? abs : plugin ? join2(plugin, clean.slice(PLUGIN_ROOT.length)) : clean.startsWith("/") ? join2(root, clean) : join2(dir, clean);
        if (!pathExists(to)) dead("link", target);
        else if (fragment && to.endsWith(".md") && inRepo(root, relative2(root, to)) && !anchorsIn(to).has(decode(fragment).toLowerCase())) dead("anchor", target);
      }
      if (imports) {
        for (const [, , target] of plain.matchAll(IMPORT)) if (!pathExists(join2(dir, target))) dead("import", `@${target}`);
      }
      for (const [, token] of raw.matchAll(/`([^`\s]+)`/g)) {
        const path = pathOf(token);
        if (!/^(\.{1,2}\/)?[\w@.-]+(\/[\w@.-]+)+\/?$/.test(path)) continue;
        if ([dir, root].some((base) => pathExists(join2(base, path)))) continue;
        const first = path.split("/")[0];
        if (first === ".git" || first === ".cedarloom") continue;
        if (first.startsWith(".") ? /^\.{1,2}$/.test(first) || pathExists(join2(root, first)) : [dir, root].some((base) => pathExists(join2(base, first)))) dead("path", token, "warning");
      }
    }
  }
  return out;
}
var signed = (n) => n > 0 ? `+${n}` : `${n}`;
var isNumber = (v) => typeof v === "number" && Number.isFinite(v);
function measuredSkills(root, files) {
  return Object.fromEntries(Object.keys(files).filter((p) => SKILL.test(p)).map((p) => {
    const lines = linesOf(readFileSync2(join2(root, p), "utf8"));
    return [p, tokensOf(lines.slice(frontMatter(lines).end).join("\n"))];
  }));
}
var isPaths = (v) => Array.isArray(v) && v.every((f) => typeof f === "string");
var readFirstTokens = (root, entry) => sum((isPaths(entry["readFirst"]) ? entry["readFirst"] : []).filter((f) => inRepo(root, f)).map((f) => tokensOf(readFileSync2(join2(root, f), "utf8"))));
var suggested = (tokens) => Math.ceil(tokens * 11 / 1e3) * 100;
var entryHint = (p, tokens) => `"${p}": { "max": ${suggested(tokens)} } in budget.skills`;
var BUDGET_KEYS = ["alwaysLoaded", "listed", "files", "skills"];
var SKILL_KEYS = ["max", "readFirst"];
var DEFAULT = "default";
var limitErrors = (at, max) => !isNumber(max) ? [`${at} is not a number`] : max < 0 ? [`${at} is negative`] : [];
function budgetErrors(root, budget, files, skills) {
  if (!isObject(budget)) return ["budget is not an object"];
  const out = Object.keys(budget).filter((k) => !BUDGET_KEYS.includes(k)).map((k) => `budget.${k} is not a budget key (${BUDGET_KEYS.join(", ")})`);
  out.push(...["alwaysLoaded", "listed"].filter((k) => k in budget && !isNumber(budget[k])).map((k) => `budget.${k} is not a number`));
  if ("files" in budget && !isObject(budget["files"])) out.push("budget.files is not an object");
  for (const [p, max] of Object.entries(isObject(budget["files"]) ? budget["files"] : {})) {
    out.push(...limitErrors(`budget.files ${p}`, max));
    if (!Object.hasOwn(files, p)) out.push(`budget.files ${p} is not a measured file`);
  }
  if (!("skills" in budget)) return out;
  const skillEntries = budget["skills"];
  if (!isObject(skillEntries)) return [...out, "budget.skills is not an object"];
  for (const [p, entry] of Object.entries(skillEntries)) {
    const at = `budget.skills ${p}`;
    const keys = p === DEFAULT ? ["max"] : SKILL_KEYS;
    if (p !== DEFAULT && !Object.hasOwn(skills, p)) out.push(`${at} is not a measured skill`);
    if (!isObject(entry)) {
      out.push(`${at} is not an object`);
      continue;
    }
    out.push(...Object.keys(entry).filter((k) => !keys.includes(k)).map((k) => `${at}: ${k} is not a key (${keys.join(", ")})`));
    out.push(...limitErrors(`${at}: max`, entry["max"]));
    if (!("readFirst" in entry) || p === DEFAULT) continue;
    if (!isPaths(entry["readFirst"])) out.push(`${at}: readFirst is not a list of paths`);
    else out.push(...entry["readFirst"].filter((f) => !inRepo(root, f)).map((f) => `${at}: read-first file ${f} is not a regular file in the repository`));
  }
  if (!Object.hasOwn(skillEntries, DEFAULT)) {
    out.push(...Object.entries(skills).filter(([p]) => !Object.hasOwn(skillEntries, p)).map(([p, tokens]) => `${p}: ${tokens} on invocation and no budget.skills entry or default; add ${entryHint(p, tokens)}`));
  }
  return out;
}
var change = (before, now) => `${before == null ? "" : `${before} before, `}${now} now`;
function check(root, cfg, against, budgetOnly = false) {
  const now = measure(root, cfg);
  const prev = against ? Object.fromEntries(Object.entries(against.files).map(([p, f]) => [p, f.tokens])) : cfg.baseline;
  const known = Object.keys(prev).length > 0;
  const paths = [.../* @__PURE__ */ new Set([...Object.keys(prev), ...Object.keys(now.files)])].sort(byCodeUnit);
  const changed = paths.filter((p) => (prev[p] ?? 0) !== (now.files[p]?.tokens ?? 0));
  const before = sum(Object.values(prev));
  const out = ["### Token budget", ""];
  if (!known) out.push(`No baseline: ${now.total} estimated tokens in ${paths.length} files. Store one with \`baseline --write\`.`);
  else {
    out.push("| File | Before | After | Change |", "| --- | ---: | ---: | ---: |");
    for (const p of changed) out.push(`| ${p} | ${prev[p] ?? 0} | ${now.files[p]?.tokens ?? 0} | ${signed((now.files[p]?.tokens ?? 0) - (prev[p] ?? 0))} |`);
    out.push(`| **Text agents load (${paths.length} files)** | ${before} | ${now.total} | ${signed(now.total - before)} |`);
  }
  const refs = deadRefs(root, cfg);
  const broken = [...lostSpans(root, cfg).map((l) => l.message), ...refs.filter((r) => r.level === "error").map((r) => `${r.file}:${r.line}: dead ${r.kind} ${r.target}`)];
  const skills = measuredSkills(root, now.files);
  const entries = isObject(cfg.budget.skills) ? cfg.budget.skills : {};
  const fallback = isObject(entries[DEFAULT]) ? entries[DEFAULT] : void 0;
  const loads = Object.keys(skills).flatMap((p) => {
    const own = Object.hasOwn(entries, p) && isObject(entries[p]) ? entries[p] : void 0;
    const entry = own ?? fallback;
    const tokens = skills[p] + (own ? readFirstTokens(root, own) : 0);
    const fix = own ? `raise its max in budget.skills to ${suggested(tokens)}` : `add ${entryHint(p, tokens)}`;
    return entry ? [{ path: p, tokens, max: entry["max"], by: own ? "its budget" : "the default budget", fix }] : [];
  });
  const failures = [
    // The raw value: loadConfig reads a null budget as none.
    ...Object.hasOwn(cfg.raw, "budget") ? budgetErrors(root, cfg.raw.budget, now.files, skills) : [],
    ...now.unmeasured,
    ...budgetOnly ? [] : broken,
    ...cfg.budget.alwaysLoaded != null && now.alwaysLoaded > cfg.budget.alwaysLoaded ? [`always loaded ${now.alwaysLoaded} is above the budget ${cfg.budget.alwaysLoaded}`] : [],
    ...cfg.budget.listed != null && now.listed > cfg.budget.listed ? [`listed ${now.listed} is above the budget ${cfg.budget.listed}`] : [],
    ...Object.entries(cfg.budget.files ?? {}).filter(([p, max]) => max >= 0 && Object.hasOwn(now.files, p) && now.files[p].tokens > max).map(([p, max]) => `${p}: ${now.files[p].tokens} is above its budget ${max}`),
    ...loads.filter((l) => l.max >= 0 && l.tokens > l.max).map((l) => `${l.path}: ${l.tokens} on invocation is above ${l.by} ${l.max}; to raise it, ${l.fix}`)
  ];
  const warnings = [...budgetOnly ? broken : [], ...refs.filter((r) => r.level === "warning").map((r) => `${r.file}:${r.line}: path ${r.target} not found`)];
  out.push("", `Always loaded: ${change(against?.alwaysLoaded, now.alwaysLoaded)}${cfg.budget.alwaysLoaded == null ? "" : `, budget ${cfg.budget.alwaysLoaded}`}.`);
  out.push(`Skill and agent descriptions, part of always loaded: ${change(against?.listed, now.listed)}${cfg.budget.listed == null ? "" : `, budget ${cfg.budget.listed}`}.`);
  const largest = loads.toSorted((a, b) => b.tokens - a.tokens)[0];
  if (largest) out.push(`Largest skill when invoked: ${largest.path} ${largest.tokens}, budget ${largest.max}.`);
  if (cfg.protect.length) out.push(`Protected spans: ${cfg.protect.length}.`);
  out.push("Counts are estimates at 4 bytes per token.");
  if (failures.length) out.push("", "**Failed**", ...failures.map((f) => `- ${f}`));
  if (warnings.length) out.push("", "Warnings", ...warnings.map((w) => `- ${w}`));
  return { ok: failures.length === 0, failures, warnings, text: out.join("\n"), total: now.total };
}
function options(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      root: { type: "string" },
      plan: { type: "string" },
      against: { type: "string" },
      json: { type: "boolean" },
      suggest: { type: "boolean" },
      add: { type: "boolean" },
      apply: { type: "boolean" },
      write: { type: "boolean" },
      "budget-only": { type: "boolean" }
    }
  });
  for (const name of ["root", "plan", "against"]) if (values[name] === "") throw new Error(`--${name} requires a value`);
  return { ...values, _: positionals };
}
function run(argv, print = console.log) {
  const [command, ...rest] = argv;
  let opts;
  try {
    opts = options(rest);
  } catch (e) {
    print(`${e.message}

${USAGE}`);
    return 2;
  }
  const root = resolve2(opts.root ?? ".");
  const cfg = loadConfig(root);
  if (command === "measure") {
    const m = measure(root, cfg, opts._);
    if (opts.json) print(JSON.stringify(m, null, 2));
    else {
      for (const [path, f] of Object.entries(m.files).sort((a, b) => b[1].tokens - a[1].tokens)) print(`${String(f.tokens).padStart(7)}  ${String(f.lines).padStart(5)} lines  ${path}`);
      print(`${String(m.total).padStart(7)}  estimated tokens in ${Object.keys(m.files).length} files`);
      print(`${String(m.alwaysLoaded).padStart(7)}  of them always loaded in every session`);
      print(`${String(m.listed).padStart(7)}  of them listed in every session (descriptions of agents and of skills an agent lists)`);
    }
    return 0;
  }
  if (command === "protect" && opts.suggest) {
    const out = (opts._.length ? named(root, opts._) : scope(root, cfg)).flatMap((file) => {
      const lines = linesOf(readFileSync2(join2(root, file), "utf8"));
      return suggest(lines, file, root).map((r) => ({ file, ...r, text: norm(lines.slice(r.start - 1, r.end).join(" ")).slice(0, 100) }));
    });
    print(JSON.stringify(out, null, 2));
    return 0;
  }
  if (command === "protect" && opts.add) {
    print(`${addProtected(root, cfg, opts._).length} protected spans in ${CONFIG}`);
    return 0;
  }
  if (command === "cut" && opts.plan) {
    const plan = JSON.parse(readFileSync2(opts.plan, "utf8"));
    const p = planCuts(root, cfg, plan);
    for (const r of p.rows) print(`${String(-r.freed).padStart(7)}  ${r.file}:${r.start}-${r.end}  ${r.reason ?? ""}`);
    print(`total ${p.before} -> ${p.after} estimated tokens; protected floor ${p.floor}`);
    for (const w of p.warnings) print(`warning: ${w}`);
    for (const e of p.errors) print(`error: ${e}`);
    if (p.errors.length) return 1;
    if (!opts.apply) {
      print("dry run: nothing written (add --apply)");
      return 0;
    }
    const changed = Object.keys(p.contents).filter((file) => sha256(readFileSync2(join2(root, file), "utf8")) !== plan.cuts.find((c) => c.file === file).sha256);
    for (const file of changed) print(`error: ${file}: the file changed since the plan was checked; measure again`);
    if (changed.length) return 1;
    for (const [file, text] of Object.entries(p.contents)) {
      let fd;
      try {
        fd = openNoFollow(join2(root, file), constants2.O_WRONLY);
      } catch (e) {
        if (e.code === "ELOOP") {
          print(`error: ${file}: a symlink or in a symlinked folder: cut the file it points to`);
          return 1;
        }
        throw e;
      }
      try {
        ftruncateSync(fd);
        writeFileSync(fd, text);
      } finally {
        closeSync2(fd);
      }
    }
    print(`${p.rows.length} cuts written; run check`);
    return 0;
  }
  if (command === "baseline") {
    const m = measure(root, cfg);
    const baseline = Object.fromEntries(Object.entries(m.files).map(([p, f]) => [p, f.tokens]));
    if (opts.write) saveConfig(root, { ...cfg.raw, baseline });
    print(opts.write ? `baseline of ${m.total} estimated tokens written to ${CONFIG}` : JSON.stringify(baseline, null, 2));
    return 0;
  }
  if (command === "check") {
    const c = check(root, cfg, opts.against ? JSON.parse(readFileSync2(opts.against, "utf8")) : void 0, opts["budget-only"]);
    print(c.text);
    return c.ok ? 0 : 1;
  }
  print(USAGE);
  return 2;
}
if (import.meta.main && !help(import.meta.url, process.argv.slice(2), USAGE)) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (error) {
    console.error(error.message.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?"));
    process.exitCode = 2;
  }
}
export {
  AGENT,
  COMMAND,
  PLUGIN_ROOT,
  RULE,
  SKILL,
  check,
  deadRefs,
  importsOf,
  inRepo,
  linesOf,
  links,
  loadConfig,
  measure,
  prose,
  run,
  scope,
  tokensOf
};
