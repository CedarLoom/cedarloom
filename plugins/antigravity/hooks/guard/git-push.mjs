import { devNull, homedir } from "node:os";
import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { gitProgram, hookFreeGit } from "../../core/git.mjs";
import { sh } from "../../core/policy.mjs";
import { plainTag } from "./github.mjs";
const VALUES = /* @__PURE__ */ new Set(["-o", "--push-option", "--receive-pack", "--exec", "--repo"]);
const ALL_TAGS = ["--tags", "--follow-tags", "--mirror"];
const pushesAllTags = (option) => option.length > 2 && ALL_TAGS.some((name) => name.startsWith(option.split("=", 1)[0]));
const deletes = (option) => option.startsWith("--") ? option.length > 3 && "--delete".startsWith(option.split("=", 1)[0]) : /^-[a-z0-9]*d[a-z0-9]*$/i.test(option);
let session = ".";
const known = /* @__PURE__ */ new Map();
function folder(path) {
  session = path;
  known.clear();
  pushUrls.clear();
}
const sessionFolder = () => session;
const physical = (dir, path) => path.split("/").reduce((here, part) => {
  if (part === "..") {
    try {
      return dirname(realpathSync(here));
    } catch {
      return resolve(here, part);
    }
  }
  return part === "" || part === "." ? here : resolve(here, part);
}, isAbsolute(path) ? "/" : dir);
const FILLED_WORD = /[\0$`]/;
const unplaced = (word) => word.length > 2048 || FILLED_WORD.test(word) || /[*?[{\\]|^~[^/]|^-$/.test(word);
const unquoted = (word) => word.replace(/["']/g, "");
const homed = (path) => path === "" || path === "~" ? homedir() : path.startsWith("~/") ? resolve(homedir(), path.slice(2)) : path;
const reach = (dirs, word) => {
  const path = unquoted(word);
  if (unplaced(path)) return null;
  return [...new Set(dirs.flatMap((dir) => [resolve(dir, homed(path)), physical(dir, homed(path))]))];
};
function repositoryFolders(options, from, values = []) {
  let moved = [from];
  const found = [from];
  const given = new Set(values);
  for (let i = 0; i < options.length; i++) {
    const a = options[i];
    const [, name = "", value] = /^(-C|--git-dir|--work-tree)$/.test(a) ? [a, a, options[++i] ?? ""] : /^(--git-dir|--work-tree)=(.*)$/s.exec(a) ?? [];
    if (value === void 0) continue;
    if (name === "-C") {
      const there = reach(moved, value);
      if (there === null) return null;
      moved = there;
      found.push(...there);
    } else given.add(value);
  }
  const stages = [...new Set(found)];
  for (const value of given) {
    const there = reach(stages, value);
    if (there === null) return null;
    found.push(...there);
  }
  const all = [...new Set(found)];
  return all.length <= MOST ? all : null;
}
const CD = /(?<![\w./~$@-])(?:cd|pushd|chdir)(?![\w./@-])((?:[0-9]*[<>]&[0-9-]+|[^;&|\n)])*)/g;
const ENV_CD = /\benv\b[^;&|\n]*?\s(?:-[a-zA-Z]*C\s*|--ch\w*[=\s])((?:"[^"]*"|'[^']*'|[^\s"';&|)])+)/g;
const GIT_ENV = /\bGIT_(?:DIR|WORK_TREE|COMMON_DIR)=((?:"[^"]*"|'[^']*'|[^\s"';&|)])*)/g;
const TARGET = /^\s*(?:(?:-[A-Za-z@]+|--)\s+)*((?:"[^"]*"|'[^']*'|[^\s"'])*)/;
const MOST = 64;
const TOP = /(?<=^|[\s;&|(])"?\$\(git rev-parse --show-toplevel\)"?(?=[\s;&|)]|$)/g;
const REDIRECT = /\s*[0-9]*[<>]+\S*/g;
const MOST_TEXT = 4096;
function lookupFolders(command) {
  if (/\bCDPATH=/.test(command.replace(/["'\\]/g, ""))) return null;
  let dirs = [session];
  const envs = [];
  const add = (word) => {
    const there = reach(dirs, word);
    if (there === null) return false;
    dirs = [.../* @__PURE__ */ new Set([...dirs, ...there])];
    return dirs.length <= MOST;
  };
  const top = command.replace(TOP, ".");
  const stripped = top.replace(/["'\\]/g, "");
  const count = (text) => [...text.matchAll(CD), ...text.matchAll(GIT_ENV), ...text.matchAll(ENV_CD)].length;
  let read = 0;
  for (const text of count(stripped) > count(top) ? [top, stripped] : [top]) {
    for (const found of text.matchAll(CD)) {
      const words = (found[1] ?? "").replace(REDIRECT, " ");
      const operand = TARGET.exec(words);
      const target = operand?.[1] ?? "";
      const after = words.slice(operand?.[0].length ?? 0).replace(/["']/g, "").trim();
      read += words.length;
      if (target === "" && /[^\s"']/.test(words) || after !== "" && !after.startsWith("#") || /[$`\\]/.test(words) || read > MOST_TEXT || !add(target)) return null;
    }
    for (const [, value = ""] of [...text.matchAll(GIT_ENV), ...text.matchAll(ENV_CD)]) {
      envs.push(value);
      read += value.length;
      if (read > MOST_TEXT || !add(value)) return null;
    }
  }
  return { dirs, envs };
}
function pushFolders(command, options) {
  const found = lookupFolders(command);
  if (found === null) return null;
  const placed = found.dirs.map((dir) => repositoryFolders(options, dir, found.envs));
  if (placed.includes(null)) return null;
  const all = [...new Set(placed.flat())];
  return all.every((dir) => existsSync(dir)) ? all : null;
}
const nothing = (error, no, repository = true) => {
  const { status } = error;
  return status === no || repository && status === 128;
};
const reads = (dir, args, timeout = 5e3) => {
  const git = gitProgram();
  if (!git) throw new Error("git is in no absolute folder of PATH");
  return sh(dir, git, ["--no-optional-locks", "--no-replace-objects", "-c", `core.hooksPath=${devNull}`, "-c", "core.fsmonitor=false", ...args], timeout, { LC_ALL: "C" });
};
function ask(dir, args, no, env, repository = true) {
  const key = JSON.stringify([dir, args]);
  if (!known.has(key)) {
    try {
      if (args[0] === "ls-remote") hookFreeGit(dir, gitProgram(), 5e3, env)(...args);
      else reads(dir, args);
      known.set(key, true);
    } catch (error) {
      known.set(key, nothing(error, no, repository) ? false : null);
    }
  }
  return known.get(key) ?? null;
}
const localTag = (name, dir) => FILLED_WORD.test(name) ? false : ask(dir, ["show-ref", "--verify", "--quiet", `refs/tags/${name}`], 1);
const pushUrls = /* @__PURE__ */ new Map();
function pushTargets(remote, dir) {
  const key = JSON.stringify([dir, remote]);
  if (!pushUrls.has(key)) {
    try {
      if (remote === "") {
        const names = reads(dir, ["remote"]).split("\n").filter(Boolean);
        const each = names.length > 8 ? null : names.map((name) => pushTargets(name, dir));
        pushUrls.set(key, each === null || each.includes(null) ? null : each.flat());
      } else pushUrls.set(key, reads(dir, ["remote", "get-url", "--push", "--all", "--", remote]).split("\n").filter(Boolean));
    } catch (error) {
      pushUrls.set(key, remote !== "" && error.status === 2 ? [remote] : null);
    }
  }
  return pushUrls.get(key) ?? null;
}
const isRepository = (dir) => ask(dir, ["rev-parse", "--git-dir"], 128, void 0, false);
function remoteTag(name, remote, dir) {
  if (FILLED_WORD.test(name + remote)) return false;
  const repository = isRepository(dir);
  if (repository !== true) return repository === false ? false : null;
  const urls = pushTargets(remote, dir);
  if (urls === null || urls.some((url) => url.startsWith("-"))) return null;
  const found = urls.map((url) => ask(dir, ["ls-remote", "--exit-code", "--tags", "--", url, `refs/tags/${name}`], 2, { GIT_TERMINAL_PROMPT: "0" }, false));
  return found.includes(true) ? true : found.includes(null) ? null : false;
}
const FALSE = /^(?:false|no|off|[+-]?0+[kmg]?)$/i;
function configured(dirs) {
  const specs = [];
  let all = false;
  for (const dir of dirs) {
    let listed;
    try {
      listed = reads(dir, ["config", "--null", "--get-regexp", "^(push\\.followtags|remote\\..*\\.(push|mirror))$"]);
    } catch (error) {
      if (!nothing(error, 1, false)) all = true;
      continue;
    }
    for (const record of listed.split("\0").filter(Boolean)) {
      const [key = "", ...rest] = record.split("\n");
      const value = rest.join("\n");
      if (/\.push$/i.test(key)) specs.push(value);
      else if (rest.length === 0 || !FALSE.test(value.trim()) && value.trim() !== "") all = true;
    }
  }
  return { all, specs };
}
const TAGS = /^(?:refs\/)?tags\//;
function kind(word, name) {
  if (TAGS.test(word)) return { tag: word.replace(TAGS, "") };
  if (word.includes("*")) {
    const fixed = word.slice(0, word.indexOf("*"));
    return ["refs/tags/", "tags/"].some((tags) => tags.startsWith(fixed) || fixed.startsWith(tags)) ? "unread" : "other";
  }
  return word.startsWith("refs/") ? "other" : name(word);
}
function pushedTags(rest, dirs, fresh, set = false) {
  const words = [];
  let all = set;
  let remove = false;
  let force = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--") {
      words.push(...rest.slice(i + 1));
      break;
    }
    if (!a.startsWith("-") || a === "-") {
      words.push(a);
      continue;
    }
    if (pushesAllTags(a)) all = true;
    if (!/^-o./.test(a)) {
      if (deletes(a)) remove = true;
      if (/^--force/.test(a) || /^-[a-z0-9]*f[a-z0-9]*$/i.test(a)) force = true;
    }
    if (VALUES.has(a)) i++;
  }
  const tags = [];
  let unread = all;
  let named = all;
  const take = (ref) => {
    if (ref === "other") return;
    named = true;
    const name = ref === "unread" ? void 0 : plainTag(ref.tag);
    if (name === void 0) unread = true;
    else tags.push(name);
  };
  const local = (name) => {
    if (fresh || dirs === null) return "unread";
    const found = dirs.map((dir) => localTag(name, dir));
    return found.includes(true) ? { tag: name } : found.includes(null) ? "unread" : "other";
  };
  const remote = words[0] ?? "";
  const remoteOrLocal = (name) => {
    const here = local(name);
    if (dirs === null || here !== "other") return here;
    if (unread) return "other";
    const found = [];
    for (const dir of dirs) {
      found.push(remoteTag(name, remote, dir));
      if (found.at(-1) !== false) break;
    }
    return found.includes(true) ? { tag: name } : found.includes(null) ? "unread" : "other";
  };
  const none = () => "other";
  const specs = words.slice(1);
  const parse = (list, names) => {
    for (let i = 0; i < list.length; i++) {
      const forced = force || list[i].startsWith("+");
      const spec = list[i].replace(/^\+/, "");
      if (spec === "tag" && i + 1 < list.length) {
        take({ tag: list[++i].replace(/^\+/, "") });
        continue;
      }
      const colon = spec.indexOf(":");
      if (colon < 0) {
        take(kind(spec, names));
        continue;
      }
      const src = spec.slice(0, colon);
      const dst = spec.slice(colon + 1);
      if (src === "") take(kind(dst, remoteOrLocal));
      else {
        const to = kind(dst, none);
        if (to !== "other" || dst.startsWith("refs/") || dst.includes("*")) take(to);
        else {
          const from = kind(src, local);
          take(from === "other" ? forced ? remoteOrLocal(dst) : local(dst) : from === "unread" ? "unread" : { tag: dst });
        }
      }
    }
  };
  parse(specs, remove ? remoteOrLocal : local);
  if (dirs === null) {
    unread = true;
    named = true;
  } else {
    const found = configured(dirs);
    if (found.all) {
      unread = true;
      named = true;
    }
    if (!specs.length) parse(found.specs, local);
  }
  return named ? { tags, unread } : null;
}
export {
  folder,
  pushFolders,
  pushedTags,
  sessionFolder
};
