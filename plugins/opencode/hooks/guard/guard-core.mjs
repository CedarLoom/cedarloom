import { readlinkSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";
import { hookConfig } from "../../core/hook-config.mjs";
import { labelClass, ownerSetting } from "../../core/config.mjs";
import { ownerFiles, ownerFolders } from "../../core/state.mjs";
import { logReady, readyDecision } from "../../core/ready-label.mjs";
import { logRemoval } from "../../core/removal-log.mjs";
import { actionOf, logActions } from "./action-log.mjs";
import { OPERATIONS } from "../../providers/call.mjs";
import { CALL_WRITE, CLI_EXT_APPROVE, CLI_MERGE, CLI_MODEL, CLI_SETTINGS, CONFIG_EDIT, OWNER_FILE, FILLED, GIT_ALIAS, LABEL, LABEL_UNREAD, NEXT, READY, RELAXED, RELEASE, REMOVAL, REMOVALS, BODY, SHELL_UNREAD, SPLIT, TOKEN, held, passingFor, shown } from "./categories.mjs";
import { consented, dispatchAllowed, firstRefused, ghCategory, optionValues, ownerLabel, ownerLabels, ownersRead, readyLabel, riskLabelIn, runGh } from "./github.mjs";
import { folder, pushedTags, repositoryFolder } from "./git-push.mjs";
import { cedarloomReadyRefs, ghReadyRefs, UNREAD_REF } from "./ready.mjs";
import { azCategory } from "./azure.mjs";
import { fjCategory, gtCategory, teaCategory } from "./gitea.mjs";
import { acliCategory } from "./jira.mjs";
import { glabCategory } from "./gitlab.mjs";
import { azRestCategory, CLIENTS, httpCategory } from "./http.mjs";
const SHELLS = /* @__PURE__ */ new Set(["sh", "bash", "zsh", "dash", "ksh"]);
const EVALS = /* @__PURE__ */ new Set(["eval", "iex", "invoke-expression"]);
const WRAPPERS = new Map(Object.entries({
  env: /* @__PURE__ */ new Set(["-u", "--unset", "-C", "--chdir"]),
  command: /* @__PURE__ */ new Set(),
  exec: /* @__PURE__ */ new Set(["-a"]),
  builtin: /* @__PURE__ */ new Set(),
  nohup: /* @__PURE__ */ new Set(),
  time: /* @__PURE__ */ new Set(["-f", "-o"]),
  nice: /* @__PURE__ */ new Set(["-n"]),
  stdbuf: /* @__PURE__ */ new Set(["-i", "-o", "-e"]),
  watch: /* @__PURE__ */ new Set(["-n", "--interval"]),
  sudo: /* @__PURE__ */ new Set(["-u", "-g", "-C", "-D", "-p", "-h", "-r", "-t", "-R", "-T", "-U"]),
  timeout: /* @__PURE__ */ new Set(["-s", "--signal", "-k", "--kill-after"]),
  // xargs' short options are read letter by letter (xargsOption).
  xargs: /* @__PURE__ */ new Set(["--max-args", "--max-lines", "--max-procs", "--max-chars", "--delimiter", "--eof", "--arg-file", "--process-slot-var"]),
  caffeinate: /* @__PURE__ */ new Set(["-t", "-w"]),
  setsid: /* @__PURE__ */ new Set(),
  arch: /* @__PURE__ */ new Set(["-arch", "-d", "-e"]),
  // flock and script run the command after a file word (flock's lock, script's typescript), or a -c line.
  flock: /* @__PURE__ */ new Set(["-w", "--wait", "--timeout", "-E", "--conflict-exit-code"]),
  script: /* @__PURE__ */ new Set(["-t", "-T", "-E", "--echo", "-I", "--log-in", "-O", "--log-out", "-B", "--log-io", "--log-timing", "-m", "--logging-format", "-o", "--output-limit"])
}));
const RUN_FILL = `$${SPLIT}`;
const XARGS_SWITCHES = /* @__PURE__ */ new Set(["--null", "--no-run-if-empty", "--verbose", "--interactive", "--open-tty", "--exit", "--show-limits", "--help", "--version"]);
function xargsOption(word, next) {
  if (word.startsWith("--")) {
    const [written = "", value] = word.split(/=(.*)/s);
    const named = (names) => [...names].filter((n) => n.startsWith(written));
    const values = named(WRAPPERS.get("xargs"));
    const switches = named(XARGS_SWITCHES);
    if ("--replace".startsWith(written) && written.length > 3 && !values.length && !switches.length) return { take: 1, replace: value || "{}" };
    return { take: values.length && value === void 0 ? 2 : 1 };
  }
  for (let k = 1; k < word.length; k++) {
    const letter = word[k];
    const rest = word.slice(k + 1);
    if (letter === "i") return { take: 1, replace: rest || "{}" };
    if ("el".includes(letter)) return { take: 1 };
    if ("IJ".includes(letter)) return rest ? { take: 1, replace: rest } : { take: 2, replace: next ?? "" };
    if ("adELnPsRS".includes(letter)) return { take: rest ? 1 : 2 };
  }
  return { take: 1 };
}
const DASH_C_VALUES = { script: "EIOBTmot", flock: "wE" };
function dashC(name, word, next) {
  const long = /^--command(?:=(.*))?$/s.exec(word);
  if (long) return long[1] ?? next ?? "";
  if (!/^-[^-]/.test(word)) return null;
  for (let k = 1; k < word.length; k++) {
    if (word[k] === "c") return word.slice(k + 1) || (next ?? "");
    if (DASH_C_VALUES[name]?.includes(word[k])) return null;
  }
  return null;
}
const RUNNERS = /* @__PURE__ */ new Set(["node", "tsx", "npx", "bunx", "pnpm", "npm", "yarn", "bun", "deno"]);
const SCRIPT_EXTENSIONS = [".mts", ".mjs", ".js"];
const CLI_FILES = /* @__PURE__ */ new Set(["cedarloom", ...SCRIPT_EXTENSIONS.map((e) => `cedarloom${e}`)]);
const CALL_FILES = SCRIPT_EXTENSIONS.map((e) => `call${e}`);
const EXT_FILES = new Set(SCRIPT_EXTENSIONS.map((e) => `ext${e}`));
const NPM_BOOL = /* @__PURE__ */ new Set(["-y", "--yes", "--no", "-s", "--silent", "-q", "--quiet", "--verbose", "--offline", "--prefer-offline", "--prefer-online", "--ws", "--workspaces", "--include-workspace-root"]);
const KEYWORDS = /* @__PURE__ */ new Set(["if", "then", "else", "elif", "do", "while", "until", "!", "{", "}"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
const SAFE = /* @__PURE__ */ new Set(["cat", "tee", "gh", "git", "jq", "node", "python", "python3", "cd", "mkdir", "echo", "printf", "true", "false", "test", "ls", "rm", "mv", "cp", "touch", "chmod", "head", "tail", "wc", "grep", "diff"]);
const READINGS = [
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
const DEEP_ALIAS = "\0alias";
const CUT = "\uFFFF";
const EXPANSION = /[A-Za-z_0-9{@*#?$!=~^+-]/;
const FUNSUB = /^[ \t\n|]$/;
const GIT_VALUES = /* @__PURE__ */ new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env", "--shallow-file", "--attr-source"]);
const BUDGET = 2e6;
let scanned = 0;
const OVER = new Error("over budget");
const charge = (n) => {
  if ((scanned += n) > BUDGET) throw OVER;
};
const LETTERS = { a: "\x07", b: "\b", e: "\x1B", E: "\x1B", f: "\f", n: "\n", r: "\r", t: "	", v: "\v", "\\": "\\", "'": "'", '"': '"', "?": "?" };
const ansiC = (body) => body.replace(/\\(?:([0-7]{1,3})|x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|c([\s\S])|([\s\S]))/g, (all, octal, hex, u, U, control, other) => {
  const point = octal !== void 0 ? parseInt(octal, 8) & 255 : hex !== void 0 ? parseInt(hex, 16) : parseInt(u ?? U ?? "x", 16);
  if (!Number.isNaN(point)) return point <= 1114111 ? String.fromCodePoint(point) : all;
  if (control !== void 0) return String.fromCharCode(control.charCodeAt(0) & 31);
  return LETTERS[other] ?? all;
});
const WORD_EDGE = /[\s;&|()]/;
function closer(line, from, open, close) {
  let depth = 1;
  let quote = "";
  const cases = [];
  const docs = [];
  const edge = (at) => at < from || at >= line.length || WORD_EDGE.test(line[at]);
  const word = (at, w) => edge(at - 1) && line.startsWith(w, at) && edge(at + w.length);
  let k = from;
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
    } else if (word(k, "case")) {
      cases.push(depth);
      k += 3;
    } else if (word(k, "esac") && cases.length && /(^|[;&|\n])[ \t]*$/.test(line.slice(Math.max(from, k - 64), k))) {
      cases.pop();
      k += 3;
    } else if (c === open && (open === "(" || edge(k - 1) && edge(k + 1))) depth++;
    else if (c === close && (open === "{" ? cases.length > 0 || !/[;&\n][ \t]*$/.test(line.slice(Math.max(from, k - 64), k)) : cases.at(-1) === depth)) continue;
    else if (c === close && --depth === 0) break;
  }
  charge(k - from);
  return Math.min(k, line.length);
}
function commands(line, subs, shell, skip) {
  charge(line.length);
  const out = [];
  let words = [];
  let word = "";
  let quoted = false;
  let dollar = false;
  let redirection = false;
  let operator = 0;
  let tail = "";
  let target2 = false;
  let delimiter = false;
  let strip = false;
  let code = !skip;
  let keep = false;
  const docs = [];
  let pending = [];
  const found = [];
  let filled2 = false;
  const fill = () => {
    filled2 = true;
  };
  let split = false;
  const spread = () => {
    filled2 = true;
    split = true;
  };
  const substitution = (at, from, open2, close) => {
    let depth = 0;
    let k = at;
    for (; k < line.length; k++) {
      if (line[k] === open2) depth++;
      else if (line[k] === close && --depth === 0) break;
    }
    const end2 = closer(line, from, open2, close);
    found.push({ text: line.slice(from, k), skip: false });
    if (end2 !== k) found.push({ text: line.slice(from, end2), skip: false });
    return Math.min(end2, line.length - 1);
  };
  const heredoc = (delim, dash) => {
    if (dollar || !/^[\w.-]+$/.test(delim)) keep = true;
    else pending.push({ delim, strip: dash, quoted, body: "" });
  };
  const end = () => {
    if (redirection) {
      target2 = !quoted && operator === word.length;
      const op = /(^|[^<])<<(-?)$/.exec(word.slice(0, operator));
      delimiter = op !== null && target2;
      strip = op?.[2] === "-";
      if (op && !target2) heredoc(word.slice(operator), strip);
    } else if (word || quoted) {
      const kept = word.includes(CUT) ? word.slice(0, word.indexOf(CUT)) : word;
      if (!target2) words.push((filled2 && (/query:?=|"query"/.test(kept) || words.some((w) => CLI_FILES.has(program(w)) || CLI_PACKAGE.test(shown(w)))) ? kept + FILLED : kept) + (split ? SPLIT : ""));
      else if (delimiter) heredoc(word, strip);
      target2 = false;
    }
    word = "";
    quoted = false;
    dollar = false;
    redirection = false;
    filled2 = false;
    split = false;
  };
  const cut = () => {
    end();
    target2 = false;
    if (words.length) {
      const run = unwrap(words);
      const lead = typeof run === "string" ? words : words.slice(0, words.length - run.filter((w) => w !== RUN_FILL).length);
      const head = typeof run === "string" ? "" : run[0] ?? "";
      if (lead.some((w) => w.startsWith("-") || ASSIGNMENT.test(w)) || head.includes("/") || !SAFE.has(program(head))) code = true;
      if (typeof run !== "string" && program(head) === "git" && run.some((w) => w === "-c" || w.startsWith("--config-env"))) code = true;
      out.push(words);
    }
    words = [];
  };
  const open = (last) => redirection && !quoted && operator === word.length && last.test(tail);
  const rowEnd = (from) => {
    const n = line.indexOf("\n", from);
    return n < 0 ? line.length : n;
  };
  const bodies = (from) => {
    for (const doc of pending) {
      const start = from;
      let stop = line.length;
      while (from < line.length) {
        const next = rowEnd(from);
        const row = line.slice(from, next);
        if ((doc.strip ? row.replace(/^\t+/, "") : row) === doc.delim) {
          stop = from;
          from = next + 1;
          break;
        }
        if (!doc.quoted && row.endsWith("\\")) keep = true;
        from = next + 1;
      }
      doc.body = line.slice(start, stop);
    }
    for (const doc of pending) docs.push(doc);
    pending = [];
    return from;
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
      word += nul < 0 ? body : shell.zsh ? `${body.slice(0, nul)}${CUT}` : body.slice(0, nul);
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
          if (end2 !== k) found.push({ text: line.slice(j + 2, end2), skip: !redirection && !target2 });
          word += line.slice(j, k + 1);
          fill();
          j = k;
          continue;
        } else if (line[j] === "`") {
          const close = line.indexOf("`", j + 1);
          const stop = close < 0 ? line.length : close;
          found.push({ text: line.slice(j + 1, stop), skip: !redirection && !target2 });
          word += line.slice(j, stop + 1);
          fill();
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
          if (end2 !== k) found.push({ text: line.slice(j + (line[j + 2] === "|" ? 3 : 2), end2), skip: !redirection && !target2 });
          word += line.slice(j, k + 1);
          fill();
          j = k;
          continue;
        } else if (line[j] === "$" && EXPANSION.test(line[j + 1] ?? "")) fill();
        word += line[j];
      }
      if (j >= line.length) {
        charge(j - i);
        j = rowEnd(i) - 1;
      }
      quoted = true;
      i = j;
    } else if (c === "\\") {
      if (line[i + 1] !== void 0 && line[i + 1] !== "\n") {
        word += line[i + 1];
        quoted = true;
      }
      i++;
    } else if (c === "$" && line[i + 1] === '"') {
      dollar = true;
    } else if (c === "$" && (line[i + 1] === "(" || line[i + 1] === "{" && FUNSUB.test(line[i + 2] ?? ""))) {
      code = true;
      spread();
      const brace = line[i + 1] === "{";
      const end2 = brace ? substitution(i + 1, i + (line[i + 2] === "|" ? 3 : 2), "{", "}") : substitution(i + 1, i + 2, "(", ")");
      word += line.slice(i, end2 + 1);
      i = end2;
    } else if (c === "`") {
      code = true;
      spread();
      const close = line.indexOf("`", i + 1);
      const stop = close < 0 ? line.length : close;
      found.push({ text: line.slice(i + 1, stop), skip: false });
      word += line.slice(i, stop + 1);
      i = stop;
    } else if (c === "#" && !word && !quoted) {
      while (i + 1 < line.length && line[i + 1] !== "\n") i++;
    } else if (c === "<" || c === ">") {
      const joined = open(/[<>]$/);
      if (!joined) {
        if (quoted || redirection || !shell.prefix.test(word)) end();
        redirection = true;
      }
      word += c;
      operator = word.length;
      tail = ((joined ? tail : "") + c).slice(-3);
    } else if (c === "&" && open(/[<>]$/) || c === "|" && open(shell.zsh ? />&?$/ : />$/)) {
      word += c;
      operator = word.length;
      tail = (tail + c).slice(-3);
    } else if (c === "&" && shell.amp && line[i + 1] === ">") {
      end();
      word = c;
    } else if (c !== void 0 && ";&|()\n".includes(c)) {
      if ("()".includes(c)) code = true;
      cut();
      if (c === "\n" && skip) i = bodies(i + 1) - 1;
    } else if (c === " " || c === "	") {
      end();
    } else {
      const more = c === "-" && open(/(^|[^<])<<$/) || c === "!" && shell.zsh && open(/(^|[^<])>&?$/);
      if (c === "$" && line[i + 1] === "{" && !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}/.test(line.slice(i, i + 80))) code = true;
      if (c === "$" && EXPANSION.test(line[i + 1] ?? "")) spread();
      word += c;
      if (more) {
        operator = word.length;
        tail = (tail + c).slice(-3);
      }
    }
  }
  cut();
  for (const sub of found) subs.push({ text: sub.text, skip: sub.skip && !code });
  if (found.some((sub) => /['"\\`#]|<<|\bcase\b/.test(sub.text))) keep = true;
  for (const doc of docs) {
    if (code || keep) for (const words2 of commands(doc.body, subs, shell, false)) out.push(words2);
    else if (!doc.quoted) for (const m of doc.body.matchAll(/\$\(|\$\{(?![A-Za-z_][A-Za-z0-9_]*\})|`/g)) for (const words2 of commands(doc.body.slice(m.index + m[0].length), subs, shell, false)) out.push(words2);
  }
  return out;
}
const program = (word) => (shown(word).split(/[/\\]/).pop() ?? "").toLowerCase().replace(/\.exe$/, "");
const filled = (word) => /[$`]/.test(word) || word.includes(FILLED) || word.includes(SPLIT);
const CLI_PACKAGE = /^@cedarloom\/cli(@|$)/i;
function unwrap(words) {
  let i = 0;
  let replace = null;
  let xargs = false;
  const filledIn = (rest) => !xargs || !rest.length ? rest : replace === null ? [...rest, RUN_FILL] : rest.map((w) => w.includes(replace) ? w.replaceAll(replace, "$") + SPLIT : w);
  while (i < words.length) {
    const word = words[i] ?? "";
    const name = program(word);
    const takes = WRAPPERS.get(name);
    if (ASSIGNMENT.test(word) || KEYWORDS.has(word)) i++;
    else if (takes) {
      i++;
      while (i < words.length && ((words[i] ?? "").startsWith("-") || name === "env" && ASSIGNMENT.test(words[i] ?? "") || name === "timeout" && /^\d/.test(words[i] ?? ""))) {
        if (words[i] === "--") {
          i++;
          break;
        }
        const split = /^(?:-S|--split-string)(?:=?(.+))?$/.exec(words[i] ?? "");
        if (name === "env" && split) return [split[1] ?? words[++i] ?? "", ...words.slice(i + 1)].join(" ");
        const line = name === "flock" || name === "script" ? dashC(name, words[i] ?? "", words[i + 1]) : null;
        if (line !== null) return line;
        if (name === "xargs") {
          const option = xargsOption(words[i] ?? "", words[i + 1]);
          if (option.replace !== void 0) replace = option.replace;
          i += option.take;
          continue;
        }
        if (takes.has(words[i] ?? "")) i++;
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
function guarded(words, depth) {
  const rest = unwrap(words);
  if (typeof rest === "string") return guardLine(rest, depth + 1, false);
  const name = program(rest[0] ?? "");
  if (EVALS.has(name)) return guardLine(rest.slice(1).join(" "), depth + 1, false);
  if (filled(rest[0] ?? "")) return [rest, ...guarded(rest.slice(1), depth + 1), ...guarded(["sh", ...rest.slice(1)], depth), ...guarded(["eval", ...rest.slice(1)], depth)];
  if (name === "find") return [rest, ...rest.flatMap((w, k) => {
    if (!/^-(?:exec|execdir|ok|okdir)$/.test(w)) return [];
    const end = rest.findIndex((e, j) => j > k && (e === ";" || e === "+"));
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
  if (SHELLS.has(name)) {
    const flag = rest.findIndex((w, k) => k > 0 && /^-[A-Za-z]*$/.test(w) && w.includes("c"));
    const script = rest[flag + 1] === "--" ? rest[flag + 2] : rest[flag + 1];
    return flag > 0 && script !== void 0 ? guardLine(script, depth + 1, false) : [rest];
  }
  if (/^git-credential(-|$)/.test(name)) return [["git", name.slice(4), ...rest.slice(1)]];
  if (CLI_FILES.has(name)) return [["cedarloom", ...rest.slice(1)]];
  if (EXT_FILES.has(name)) return [["cedarloom", "ext", ...rest.slice(1)]];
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
        if (!w.startsWith("-")) {
          variants = variants.map((v) => [...v, w]);
          continue;
        }
        const unambiguousBool = w.includes("=") || w.startsWith("--no-") || NPM_BOOL.has(w) || /^-[ysqdvgl]+$/.test(w);
        if (unambiguousBool || j + 1 >= head.length || head[j + 1].startsWith("-")) continue;
        const nextWord = head[j + 1];
        const expanded = [];
        for (const v of variants) {
          expanded.push(v);
          if (expanded.length < 16) expanded.push([...v, nextWord]);
        }
        variants = expanded;
        j += 1;
      }
      for (const v of variants) out.push([...prefix, ...v, ...after]);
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
    for (let k = 1; k < rest.length; k++) {
      const w = rest[k];
      if (CALL_FILES.includes(program(w))) out.push(rest.slice(k));
      const isPkg = CLI_PACKAGE.test(shown(w)) && !/^(-p|--package)$/.test(rest[k - 1] ?? "");
      if (CLI_FILES.has(program(w)) || isPkg) {
        let next = k + 1;
        while (rest[next]?.startsWith("-") || CLI_FILES.has(program(rest[next] ?? ""))) next += 1;
        pushWithNpmVariants(["cedarloom"], rest.slice(next), npmEnd - next);
        if (npmLike && k < npmEnd && next > k + 1) pushWithNpmVariants(["cedarloom"], rest.slice(k + 1), npmEnd - (k + 1));
      }
      if (EXT_FILES.has(program(w))) {
        let next = k + 1;
        while (rest[next]?.startsWith("-")) next += 1;
        pushWithNpmVariants(["cedarloom", "ext"], rest.slice(next), npmEnd - next);
        if (npmLike && k < npmEnd && next > k + 1) pushWithNpmVariants(["cedarloom", "ext"], rest.slice(k + 1), npmEnd - (k + 1));
      }
    }
    return [rest, ...out];
  }
  return [rest, ...name === "git" ? aliased(rest, depth) : []];
}
function aliasWords(value) {
  const out = [];
  let word = null;
  let quote = "";
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (!quote && /\s/.test(c)) {
      if (word !== null) out.push(word);
      word = null;
      continue;
    }
    if (!quote && (c === "'" || c === '"')) quote = c;
    else if (c === quote) quote = "";
    else word = (word ?? "") + (c === "\\" && quote !== "'" ? value[++i] ?? "" : c);
    word ??= "";
  }
  return word === null ? out : [...out, word];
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
  const runs = sub === "config" ? words.flatMap((w, k) => k > i && /^alias\./i.test(w) && words[k + 1] !== void 0 ? [[words[k + 1], [], []]] : []) : set.has(sub) ? [[set.get(sub), words.slice(1, i), words.slice(i + 1)]] : [];
  if (runs.length && depth > 3) return [["git", DEEP_ALIAS]];
  return runs.flatMap(([value, options, args]) => value.startsWith("!") ? guardLine([value.slice(1), ...args].join(" "), depth + 1, false) : guarded(["git", ...options, ...aliasWords(value), ...args], depth + 1));
}
function guardLine(line, depth, skip) {
  if (depth > 6) throw OVER;
  const found = [];
  const lines = line.includes("\\\n") ? [line, line.replaceAll("\\\n", "")] : [line];
  const calls = lines.flatMap((text) => READINGS.flatMap((shell) => commands(text, found, shell, skip))).flatMap((words) => guarded(words, depth));
  const subs = /* @__PURE__ */ new Map();
  for (const sub of found) subs.set(sub.text, (subs.get(sub.text) ?? true) && sub.skip);
  return [...calls, ...[...subs].flatMap(([text, free]) => guardLine(text, depth + 1, free))];
}
const GIT_OPTION = String.raw`-\S+(?:\s+(?:"[^"]*"|'[^']*'|[^\s-]\S*))?`;
const MAKES_TAGS = new RegExp(String.raw`\bgit\s+(?:${GIT_OPTION}\s+)*(?:(?:tag|clone)(?=[\s;&|)]|$)|(?:fetch|pull)\s[^;&|\n]*(?:--tags?|-t)(?=[\s;&|)]|$))`);
function gitCategory(args, command) {
  let i = 0;
  const unread = /* @__PURE__ */ new Set();
  for (; (args[i] ?? "").startsWith("-"); i += GIT_VALUES.has(args[i] ?? "") ? 2 : 1) {
    const env = args[i] === "--config-env" ? args[i + 1] : args[i]?.startsWith("--config-env=") ? args[i]?.slice(13) : void 0;
    if (env !== void 0 && /^alias\./i.test(env)) unread.add((env.slice(6).split("=")[0] ?? "").toLowerCase());
  }
  const sub = (args[i] ?? "").toLowerCase();
  if (unread.has(sub) || args[0] === DEEP_ALIAS) return GIT_ALIAS;
  const rest = args.slice(i + 1);
  if (args.slice(0, i).some((a, k) => args[k - 1] === "-c" && filled(a))) return GIT_ALIAS;
  if (sub.startsWith("credential") && (rest.includes(sub === "credential" ? "fill" : "get") || rest.some(filled))) return TOKEN;
  const options = args.slice(0, i);
  const configured = options.some((a, k) => /^(push\.followtags|remote\..*\.(push|mirror))(=|$)/i.test(a) && options[k - 1] === "-c") || options.some((a, k) => /^(push\.followtags|remote\..*\.(push|mirror))=/i.test(options[k - 1] === "--config-env" ? a : a.startsWith("--config-env=") ? a.slice(13) : ""));
  const fresh = MAKES_TAGS.test(command);
  const pushed = sub === "push" ? pushedTags(rest, repositoryFolder(options), fresh) ?? (configured ? { tags: [], unread: true } : null) : null;
  return pushed && [...pushed.tags, ...pushed.unread ? [void 0] : []].some((tag) => held(RELEASE, tag)) ? RELEASE : null;
}
function cliCategory(args) {
  if (args[0] === "merge" && !["on", "off"].includes(args[1] ?? "")) return CLI_MERGE;
  if (args[0] === "merge" && args[1] === "on" || args[0] === "watch" && args[1] === "add" || args[0] === "resume" || args[0] === "cap") return CLI_SETTINGS;
  if ((args[0] ?? "").includes(FILLED) || ["merge", "watch", "config"].includes(args[0] ?? "") && (args[1] ?? "").includes(FILLED)) return CLI_SETTINGS;
  const edit = args[0] === "config" && args[1] === "set" || args[0] === "triggers" && ["enable", "disable", "remove"].includes(args[1] ?? "");
  if (edit) {
    const [scope, key = ""] = scoped(args.slice(2));
    if (scope?.includes(FILLED) || key.includes(FILLED)) return CLI_SETTINGS;
    if (args[0] === "config" && scope !== "project" && ownerSetting(key.split("."))) return CLI_SETTINGS;
    if (scope !== "project" && held(CONFIG_EDIT, args[0] === "config" ? key : void 0)) return CONFIG_EDIT;
  }
  if (args[0] === "flow" && (args[1] === "save" || args[1] === "delete" || (args[1] ?? "").includes(FILLED))) {
    const rest = args.slice(2);
    const scopes = rest.flatMap((a, i) => a === "--scope" ? [rest[i + 1]] : a.startsWith("--scope=") ? [a.slice("--scope=".length)] : []);
    if (scopes.some((scope) => scope === void 0 || scope === "user" || scope.includes(FILLED))) return CLI_SETTINGS;
  }
  if (args[0] === "model" && !["choices", "list"].includes(args.slice(1).find((a) => a !== "--json") ?? "list")) return CLI_MODEL;
  if (args[0] === "ext" && (args[1] === "approve" || args[1] === "grant" || args[1] === "run" && args.slice(2).some((a) => a === "--confirm" || filled(a)) || filled(args[1] ?? ""))) return CLI_EXT_APPROVE;
  if (args[0] === "ready" && !["--help", "-h"].includes(args[1] ?? "")) return READY;
  if (args[0] === "issue" && (args[1] === "edit" || args[1] === "split")) {
    const flag = args[1] === "edit" ? "add-label" : "label";
    const labels = optionValues(args.slice(2), "", flag).flatMap((v) => v.split(/[;,]/));
    if (ownerLabel(labels)) return LABEL;
    if (args[1] === "edit" && riskLabelIn(optionValues(args.slice(2), "", "remove-label"))) return LABEL;
    if (readyLabel(labels)) return READY;
  }
  return null;
}
function readyCall(words) {
  const [name = "", ...args] = words;
  if (program(name) === "gh") return { refs: ghReadyRefs(args), record: true };
  if (program(name) === "cedarloom") return { refs: cedarloomReadyRefs(args), record: args[0] !== "issue" };
  return { refs: [UNREAD_REF], record: true };
}
function readyTargets(refs) {
  const seen = /* @__PURE__ */ new Set();
  return refs.filter((r) => !seen.has(JSON.stringify(r)) && seen.add(JSON.stringify(r))).map(({ repo, n, created, unread }) => {
    if (created) return { repo, n: null, labels: unread ? null : [] };
    if (n === null || repo === null || unread) return { repo, n, labels: null };
    try {
      return { repo, n, labels: JSON.parse(runGh(["issue", "view", n, "-R", repo, "--json", "labels"])).labels.map((l) => l.name) };
    } catch {
      return { repo, n, labels: null };
    }
  });
}
function scoped(rest) {
  const at = rest.flatMap((a, i) => a === "--scope" || a.startsWith("--scope=") ? [i] : []);
  const scopes = at.map((i) => rest[i] === "--scope" ? rest[i + 1] : rest[i]?.slice("--scope=".length));
  const scope = scopes.length ? scopes.find((s) => s !== "project") ?? "project" : "user";
  return [scope, rest.filter((_, i) => !at.some((j) => i === j || rest[j] === "--scope" && i === j + 1))[0]];
}
const callCategory = ([capability = "", operation = ""]) => (capability === "repository" || capability === "issues") && OPERATIONS[capability].writes.includes(operation) ? CALL_WRITE : null;
const COMMAND_WORDS = { gh: 2, glab: 2, gt: 2, fj: 2, tea: 2, az: 3, acli: 3, git: 1 };
const OPTION_VALUES = { gh: /* @__PURE__ */ new Set(["-R", "--repo"]), glab: /* @__PURE__ */ new Set(["-R", "--repo"]), gt: /* @__PURE__ */ new Set(["-R", "--repo", "--host", "--remote", "--cwd"]), tea: /* @__PURE__ */ new Set(["-r", "--repo", "-l", "--login", "-R", "--remote"]), git: GIT_VALUES };
const READS = /* @__PURE__ */ new Set(["view", "list", "ls", "status", "diff", "checks", "show", "search", "watch"]);
function shellCategory(words) {
  const [first = "", ...args] = words;
  if (first.includes(SPLIT)) return SHELL_UNREAD;
  const name = program(first);
  const depth = COMMAND_WORDS[name];
  if (depth === void 0) return name in CLIENTS && args.some((w) => w.includes(SPLIT)) ? SHELL_UNREAD : null;
  const command = [];
  let k = 0;
  while (k < args.length && command.length < depth) {
    const w = args[k++];
    if (w.includes(SPLIT) && (name !== "git" || !w.startsWith("-"))) return SHELL_UNREAD;
    if (w.startsWith("-")) {
      if (!w.includes("=") && OPTION_VALUES[name]?.has(w)) {
        if (name !== "git" && (args[k] ?? "").includes(SPLIT)) return SHELL_UNREAD;
        k++;
      }
      continue;
    }
    command.push(w);
    if (["api", "rest", "invoke"].includes(w)) break;
  }
  if (command.some(filled)) return SHELL_UNREAD;
  if (name === "git" || command.some((w) => READS.has(w))) return null;
  return args.slice(k).some((w) => w.includes(SPLIT)) ? SHELL_UNREAD : null;
}
const JUDGES = {
  gh: ghCategory,
  glab: glabCategory,
  gt: gtCategory,
  fj: fjCategory,
  tea: teaCategory,
  az: (args, command, allow) => azCategory(args, command, allow) ?? azRestCategory(args, command, allow),
  acli: acliCategory,
  git: gitCategory,
  cedarloom: cliCategory,
  ...Object.fromEntries(CALL_FILES.map((name) => [name, callCategory])),
  ...Object.fromEntries(Object.keys(CLIENTS).map((name) => [name, (args, command, allow) => httpCategory(name, args, command, allow)]))
};
const PROGRAMS = Object.entries(JUDGES).filter(([name]) => !CALL_FILES.includes(name)).map(([, judge]) => judge);
const anyJudge = (args, command, allow) => firstRefused(PROGRAMS.map((judge) => judge(args, command, allow)));
const SECRET_OPTION = /^(?:-[HuabU]|--(?:header|user|auth|cookie|proxy-user|proxy-header|oauth2-bearer))$/;
const logged = (words) => shown(words.map((w, i) => SECRET_OPTION.test(words[i - 1] ?? "") ? "[redacted]" : w.replace(/^(-[HuabU]|--(?:header|user|auth|cookie|proxy-user|proxy-header|oauth2-bearer)=).+/s, "$1[redacted]")).join(" "));
function actions(calls, command, refused) {
  const seen = /* @__PURE__ */ new Set();
  const entries = [];
  for (const words of calls) {
    const text = logged(words);
    if (seen.has(text)) continue;
    seen.add(text);
    const found = actionOf(words, JUDGES[program(words[0] ?? "")]?.(words.slice(1), command, false) ?? null);
    if (found) entries.push({ ...found, refused, command: text });
  }
  return entries;
}
const REMOVAL_REPO = /(?:^|\s)(?:-R|--repo)[ =](\S+)|\brepos\/([\w.-]+\/[\w.-]+)|\/\/[^/\s]+\/([\w.-]+\/[\w.-]+)\/(?:-\/)?(?:issues|pull)/;
const REMOVAL_ISSUE = /(?:^|[\s/#=])(\d+|[A-Z][A-Z0-9]*-\d+)(?=$|[\s?/"'])/;
function removalTarget(call, origin) {
  const [, flag, endpoint, url] = REMOVAL_REPO.exec(call) ?? [];
  return [flag ?? endpoint ?? url ?? (/^(?:gh|glab|gt|fj|tea) /.test(call) ? origin() : void 0) ?? "?", REMOVAL_ISSUE.exec(call)?.[1] ?? "?"];
}
async function refusal(command, allow, consent, ready, read, env = process.env, cwd = ".") {
  const removals = /* @__PURE__ */ new Set();
  folder(cwd);
  const readied = /* @__PURE__ */ new Map();
  let marked;
  try {
    marked = guardLine(command, 0, true);
  } catch (error) {
    if (error !== OVER) throw error;
    return { reason: "CedarLoom guard refused a command too long or nested too deep for it to read. Split it into shorter commands, or quote a here-document's delimiter (<<'EOF') where its body needs no expansion.", removals: [], readied: [] };
  }
  const calls = marked.map((words) => words.map((w) => w.replaceAll(SPLIT, "")));
  read.push(...calls);
  if (namesOwnerFile(command, cwd, env) && (WRITE_REDIRECT.test(command.replace(QUIET_REDIRECT, "")) || calls.some((words) => !reads(words)))) {
    return { reason: `CedarLoom guard refused ${OWNER_FILE}: \`${shown(command).slice(0, 120)}\`. ${NEXT[OWNER_FILE]}`, removals: [], readied: [] };
  }
  for (const [n, words] of calls.entries()) {
    const judge = JUDGES[program(words[0] ?? "")] ?? (filled(marked[n][0] ?? "") ? anyJudge : void 0);
    const strict = judge?.(words.slice(1), command, false) ?? null;
    const pass = (category, thing) => RELAXED[category] !== void 0 && allow(RELAXED[category], thing);
    const again = strict !== null && (REMOVALS.has(strict) || RELAXED[strict] !== void 0 && allow(RELAXED[strict], null));
    const allowed = again && allow("removals");
    const rejudge = (removals2) => passingFor(pass, () => judge?.(words.slice(1), command, removals2) ?? null);
    const found = again ? rejudge(allowed) : strict;
    if ((found === REMOVAL || found === BODY) && await consent(calls)) continue;
    let passed = false;
    if (found === READY) {
      const text = logged(words);
      const decided = readied.get(text) ?? ready(words);
      readied.set(text, decided);
      passed = !decided.refused;
    }
    const named = passed ? null : (found === LABEL || found === READY) && !ownersRead() ? LABEL_UNREAD : found;
    if (named) return { reason: `CedarLoom guard refused ${named}: \`${shown(words.join(" ")).slice(0, 120)}\`. ${NEXT[named] ?? "The owner does this themselves."}`, removals: [], readied: [] };
    if (allowed && (REMOVALS.has(strict ?? "") || REMOVALS.has(rejudge(false) ?? ""))) removals.add(logged(words));
  }
  const unread = calls.find((_, n) => shellCategory(marked[n]) !== null);
  if (unread) return { reason: `CedarLoom guard refused ${SHELL_UNREAD}: \`${shown(unread.join(" ")).slice(0, 120)}\`. ${NEXT[SHELL_UNREAD]}`, removals: [], readied: [] };
  return { reason: null, removals: [...removals], readied: [...readied.values()].flatMap((d) => d.refused ? [] : d.passes) };
}
const home = (env) => env["HOME"] || homedir();
const below = (path, from) => {
  const rel = relative(from, path);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : null;
};
const XDG_NAMES = [/(?:\.config|xdg_config_home)\}?\/cedarloom\/cedarloom\.json/i, /(?:\.config|xdg_config_home)\}?\/cedarloom\/flows(?![\w.-])/i, /(?:\.local\/state|xdg_state_home)\}?\/cedarloom\/watcher\/overrides\.json/i, /(?:\.local\/state|xdg_state_home)\}?\/cedarloom\/extensions(?![\w.-])/i];
const fold = (path) => process.platform === "linux" ? path : path.toLowerCase();
function namesOwnerFile(text, cwd, env) {
  const seen = fold(text);
  if (XDG_NAMES.some((name) => name.test(seen))) return true;
  const at = resolve(home(env), cwd.replace(/^~(?=\/|$)/, home(env)));
  if (ownerFolders(env).some((folder2) => below(fold(at), fold(folder2)) !== null || fold(at) === fold(folder2))) return true;
  return [...ownerFiles(env), ...ownerFolders(env)].some((file) => {
    const rel = below(file, home(env));
    const names = [file, whole(file), target(file), rel, below(file, at)].map((name) => name === null ? null : fold(name));
    const parts = rel === null ? [] : fold(rel).split("/");
    return names.some((name) => name !== null && seen.includes(name)) || parts.slice(1).some((_, i) => seen.includes(parts.slice(0, i + 1).join("/")) && seen.includes(parts.slice(i + 1).join("/")));
  });
}
const READERS = /* @__PURE__ */ new Set(["cat", "head", "tail", "less", "more", "grep", "egrep", "rg", "wc", "ls", "stat", "file", "jq", "diff", "cmp", "shasum", "sha256sum", "md5", "md5sum", "test", "[", "realpath", "readlink", "dirname", "basename", "echo", "printf", "cd", "true", "false"]);
const GIT_READS = /* @__PURE__ */ new Set(["diff", "log", "show", "status", "blame", "grep", "ls-files"]);
const reads = (words) => READERS.has(program(words[0] ?? "")) || program(words[0] ?? "") === "git" && GIT_READS.has(words.slice(1).find((w) => !w.startsWith("-")) ?? "") && !words.some((w) => w.startsWith("--output"));
const QUIET_REDIRECT = /\d*>&\d+|\d*>\s*\/dev\/null\b/g;
const WRITE_REDIRECT = />/;
const same = (a, b) => process.platform === "linux" ? a === b : a.toLowerCase() === b.toLowerCase();
const real = (path) => {
  try {
    return resolve(realpathSync(dirname(path)), basename(path));
  } catch {
    return path;
  }
};
const whole = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return real(path);
  }
};
const target = (path) => {
  try {
    return resolve(dirname(path), readlinkSync(path));
  } catch {
    return null;
  }
};
function writesOwnerFile(input, cwd, env) {
  const target2 = [input["file_path"], input["notebook_path"]].find((p) => typeof p === "string");
  if (target2 === void 0) return false;
  const path = resolve(cwd, target2.replace(/^~(?=\/|$)/, home(env)));
  const fold2 = (p) => process.platform === "linux" ? p : p.toLowerCase();
  const inside = (p, folder2) => {
    const rel = relative(fold2(folder2), fold2(p));
    return rel === "" || !rel.startsWith("..") && !isAbsolute(rel);
  };
  return ownerFiles(env).some((file) => same(path, file) || same(whole(path), whole(file))) || ownerFolders(env).some((folder2) => inside(path, folder2) || inside(whole(path), whole(folder2)));
}
async function runGuard(rawInput, options = {}) {
  const loaded = options.loaded ?? await hookConfig("guard", options.cwd ?? ".", options.env ?? process.env, true);
  const stderr = "warning" in loaded ? `${loaded.warning}
` : "";
  const argv = options.argv ?? [];
  const unseen = !["claude", "opencode"].includes(argv.includes("--agent") ? argv[argv.indexOf("--agent") + 1] ?? "" : "claude");
  if (!("warning" in loaded || loaded.settings.features.guard)) return { stdout: "", stderr };
  let reason = null;
  const env = options.env ?? process.env;
  const calls = [];
  let line = null;
  try {
    const input = JSON.parse(typeof rawInput === "function" ? await rawInput() : rawInput);
    const command = input?.tool_input?.command;
    if (typeof command === "string") line = command;
    const folders = [input?.cwd, input?.tool_input?.workdir, input?.tool_input?.cwd];
    const folder2 = typeof input?.cwd === "string" ? input.cwd : options.cwd ?? ".";
    const origin = () => {
      try {
        return "warning" in loaded ? void 0 : loaded.config.originRepo(folder2);
      } catch {
        return void 0;
      }
    };
    const allow = (action, thing) => !("warning" in loaded) && loaded.settings.passes(action, thing);
    ownerLabels("warning" in loaded ? null : loaded.settings.owners);
    let consent;
    if (typeof command === "string" && ("warning" in loaded || unseen || !dispatchAllowed(command, folders, loaded.settings.dispatchWorkflows, loaded.config.runGit, options.cwd ?? ".", env))) {
      const ready = (words) => {
        const call = readyCall(words);
        const owners = "warning" in loaded ? null : loaded.settings.owners;
        const decided = readyDecision(readyTargets(call.refs), logged(words), (labels) => labelClass(owners, labels), (thing, risk) => "warning" in loaded ? { answer: "ask", level: "always" } : loaded.settings.ready(thing, risk));
        return call.record ? decided : { ...decided, passes: [] };
      };
      const found = await refusal(command, allow, (read) => consent ??= consented(command, read, runGh), ready, calls, env, folder2);
      reason = found.reason;
      for (const call of found.removals) logRemoval(...removalTarget(call, origin), call, options.env);
      for (const pass of found.readied) logReady(pass, options.env);
    } else if (typeof command === "string") calls.push(command.trim().split(/ +/));
    const tool = input?.tool_input;
    if (typeof command !== "string" && tool !== null && typeof tool === "object" && writesOwnerFile(tool, typeof input?.cwd === "string" ? input.cwd : options.cwd ?? ".", env)) {
      reason = `CedarLoom guard refused ${OWNER_FILE}. ${NEXT[OWNER_FILE]}`;
    }
  } catch (error) {
    reason = `CedarLoom guard could not check this command (${error.message}), so it is refused.`;
  }
  try {
    if (line !== null) logActions(actions(calls, line, reason !== null), env);
  } catch {
  }
  const warned = "warning" in loaded ? { systemMessage: loaded.warning } : {};
  const denied = reason ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "warning" in loaded ? `${reason} ${loaded.notice}` : reason } } : {};
  const stdout = reason || "warning" in loaded ? JSON.stringify({ ...warned, ...denied }) : "";
  return { stdout, stderr };
}
export {
  runGuard
};
