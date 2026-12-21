import { appendFileSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { escaped } from "../../core/policy.mjs";
import { FILLED, CLI_MERGE, CLI_SETTINGS, CONFIG_EDIT, DISPATCH, LABEL, MERGE, READY, RELEASE, REMOVALS } from "./categories.mjs";
import { CLIENTS } from "./http.mjs";
import { redact } from "../../core/redact.mjs";
import { stateFolder } from "../../core/state.mjs";
const program = (word) => (word.replaceAll(FILLED, "").split(/[/\\]/).pop() ?? "").toLowerCase().replace(/\.exe$/, "");
const SUB = /^[a-z][a-z0-9-]*$/;
const GIT_VALUES = /* @__PURE__ */ new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env"]);
const CONTAINER_VALUES = /* @__PURE__ */ new Set(["-H", "--host", "--context", "-c", "--config", "-l", "--log-level", "-f", "--file", "-p", "--project-name", "--profile", "--env-file", "--project-directory"]);
const KUBE_VALUES = /* @__PURE__ */ new Set(["-n", "--namespace", "--context", "--kube-context", "--kubeconfig"]);
const TRACKER_VALUES = /* @__PURE__ */ new Set(["-R", "--repo", "--hostname", "-r", "--login", "-l", "--remote", "-H", "--host", "--org", "--organization", "--project", "-p", "--subscription"]);
const VALUES = { git: GIT_VALUES, ...Object.fromEntries(["gh", "glab", "tea", "fj", "gt", "az", "acli"].map((n) => [n, TRACKER_VALUES])), kubectl: KUBE_VALUES, helm: KUBE_VALUES, ...Object.fromEntries(["docker", "podman", "colima", "limactl", "multipass", "vagrant"].map((n) => [n, CONTAINER_VALUES])) };
function lead(name, args) {
  const values = VALUES[name] ?? /* @__PURE__ */ new Set();
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (word.startsWith("-")) {
      if (values.has(word)) i++;
    } else if (SUB.test(word)) out.push(word);
    else break;
  }
  return out;
}
function operands(args, sub, values = /* @__PURE__ */ new Set()) {
  const out = [];
  for (let i = args.indexOf(sub) + 1; i < args.length; i++) {
    if (values.has(args[i])) i++;
    else if (!args[i].startsWith("-")) out.push(args[i]);
  }
  return out;
}
const has = (args, ...options) => args.some((w) => options.some((o) => w === o || w.startsWith(`${o}=`)));
const valueOf = (args, ...options) => {
  for (let i = 0; i < args.length; i++) for (const o of options) {
    if (args[i] === o) return args[i + 1] ?? "";
    if (args[i].startsWith(`${o}=`)) return args[i].slice(o.length + 1);
  }
  return void 0;
};
const endpointAction = (url) => /\/merges?(\?|$)/.test(url) ? "merge" : /\/dispatches(\?|$)/.test(url) ? "dispatch" : /\/releases(\/|\?|$)|\/(git\/refs\/)?tags(\/|\?|$)/.test(url) ? "release" : "unclassified";
function api(args) {
  const method = (valueOf(args, "-X", "--method") ?? (has(args, "-f", "-F", "--field", "--raw-field", "--input") ? "POST" : "GET")).toUpperCase();
  const endpoint = args.find((w) => !w.startsWith("-") && w !== "api" && /\/|^graphql$/.test(w)) ?? "";
  if (endpoint === "graphql") return args.some((w) => /\bmutation\b/.test(w)) ? "unclassified" : null;
  return ["GET", "HEAD"].includes(method) ? null : endpointAction(endpoint);
}
const VERBS = /* @__PURE__ */ new Set(["trigger", "run-trig", "create", "new", "edit", "update", "comment", "note", "close", "reopen", "delete", "remove", "merge", "review", "approve", "ready", "lock", "unlock", "transfer", "pin", "unpin", "transition", "assign", "set", "rename", "archive", "unarchive", "fork", "upload", "run", "rerun", "cancel", "enable", "disable", "add", "sync", "develop"]);
const TRACKERS = /* @__PURE__ */ new Set(["gh", "glab", "tea", "fj", "gt", "az", "acli"]);
const CONTAINERS = /* @__PURE__ */ new Set(["docker", "podman", "colima", "limactl", "multipass", "vagrant"]);
const MANAGED = /* @__PURE__ */ new Set(["compose", "container", "image", "volume", "network", "system", "machine", "buildx", "context"]);
const READS = /* @__PURE__ */ new Set(["ps", "images", "inspect", "logs", "version", "info", "stats", "top", "events", "history", "port", "diff", "search", "ls", "list", "status", "config", "df", "help"]);
const INSTALLS = { npm: ["install", "i", "add"], pnpm: ["install", "i", "add"], yarn: ["add", "install"], bun: ["add", "install", "i"], pip: ["install"], pip3: ["install"], cargo: ["add", "install"], go: ["get", "install"], gem: ["install"], brew: ["install"] };
const PUBLISH = /* @__PURE__ */ new Set(["npm", "pnpm", "yarn", "bun", "cargo"]);
const PIP_FILES = /* @__PURE__ */ new Set(["-r", "--requirement", "-e", "--editable", "-c", "--constraint"]);
function table(name, args) {
  if (TRACKERS.has(name)) {
    const words = lead(name, args);
    if ((name === "gh" || name === "glab") && words[0] === "api") {
      const found = api(args);
      return found === null ? null : [found, ["api"]];
    }
    const at = words.findIndex((w, i) => i >= (name === "tea" ? 0 : 1) && i < (name === "az" || name === "acli" ? 3 : 2) && VERBS.has(w));
    if (at < 0) return null;
    const verb = words[at], noun = words[at - 1] ?? "", kind = words.slice(0, at + 1);
    if (verb === "merge") return ["merge", kind];
    if (/^releases?$/.test(noun)) return ["release", kind];
    if (/^(workflow|ci|schedule|pipelines?)$/.test(noun) && ["run", "run-trig", "trigger"].includes(verb)) return ["dispatch", kind];
    return ["unclassified", kind];
  }
  if (name === "git") {
    const words = lead(name, args);
    const sub = words[0] ?? "", rest = args.slice(args.indexOf(sub) + 1), kind = [sub];
    if (sub === "push") return [has(rest, "--tags", "--follow-tags") || rest.some((w) => /^[+:]?refs\/tags\//.test(w)) ? "release" : "unclassified", kind];
    if (sub === "tag") return has(rest, "-d", "--delete") || !has(rest, "-l", "--list", "-n", "--contains", "--no-contains", "--points-at", "--merged", "--no-merged", "-v", "--verify") && rest.some((w) => !w.startsWith("-")) ? ["release", kind] : null;
    if (sub === "branch") return has(rest, "-d", "-D", "--delete", "-m", "-M", "--move", "-c", "-C", "--copy") ? ["unclassified", kind] : null;
    if (sub === "send-email") return ["unclassified", kind];
    if (sub === "config" && has(rest, "--global", "--system")) {
      const reads = ["get", "list", "get-all", "get-regexp"].includes(words[1] ?? "") || has(rest, "--get", "--get-all", "--get-regexp", "-l", "--list");
      const writes = ["set", "unset", "rename-section", "remove-section", "edit"].includes(words[1] ?? "") || has(rest, "--unset", "--unset-all", "--add", "--replace-all", "--rename-section", "--remove-section", "-e", "--edit");
      return writes || !reads && rest.filter((w) => !w.startsWith("-")).length >= 2 ? ["configEdits", kind] : null;
    }
    return null;
  }
  if (name === "cedarloom") {
    const words = lead(name, args);
    if (words[0] === "config" && words[1] === "set") return ["configEdits", ["config", "set"]];
    if (words[0] === "merge") return [["on", "off"].includes(words[1] ?? "") ? "configEdits" : "merge", ["merge"]];
    return null;
  }
  if (name === "python" || name === "python3") {
    const found = args[0] === "-m" && /^pip3?$/.test(args[1] ?? "") ? table("pip", args.slice(2)) : null;
    return found && [found[0], ["-m", "pip", ...found[1]]];
  }
  if (name === "uv") {
    const words = lead(name, args);
    if (words[0] === "pip" && words[1] === "install") return table("pip", args.slice(args.indexOf("pip") + 1)) && ["dependencies", ["pip", "install"]];
    return words[0] === "add" ? ["dependencies", ["add"]] : null;
  }
  if (INSTALLS[name]) {
    const sub = lead(name, args)[0] ?? "";
    if (PUBLISH.has(name) && sub === "publish") return ["unclassified", [sub]];
    return INSTALLS[name].includes(sub) && operands(args, sub, PIP_FILES).length ? ["dependencies", [sub]] : null;
  }
  if (CONTAINERS.has(name)) {
    const words = lead(name, args);
    const kind = words.slice(0, MANAGED.has(words[0] ?? "") ? 2 : 1);
    const verb = kind[kind.length - 1];
    return verb === void 0 || READS.has(verb) || kind.length === 1 && MANAGED.has(verb) ? null : ["unclassified", kind];
  }
  if (name === "kubectl" || name === "helm") {
    const [sub = ""] = lead(name, args);
    return (name === "kubectl" ? ["apply", "delete", "run", "exec", "create", "patch", "replace", "scale"] : ["install", "upgrade", "uninstall", "delete", "rollback"]).includes(sub) ? ["unclassified", [sub]] : null;
  }
  if (name === "sendmail") return ["unclassified", []];
  if (name === "mail" || name === "mailx") return args.some((w) => !w.startsWith("-")) ? ["unclassified", []] : null;
  if (CLIENTS[name]) {
    const writes = CLIENTS[name](args).requests.filter((r) => !["GET", "HEAD", "OPTIONS"].includes(r.method));
    return writes.length ? [writes.map((r) => endpointAction(r.url)).find((a) => a !== "unclassified") ?? "unclassified", []] : null;
  }
  return null;
}
const COVERS = { [MERGE]: "merge", [CLI_MERGE]: "merge", [RELEASE]: "release", [DISPATCH]: "dispatch", [LABEL]: "ownerLabels", [READY]: "ready", [CLI_SETTINGS]: "configEdits", [CONFIG_EDIT]: "configEdits", ...Object.fromEntries([...REMOVALS].map((c) => [c, "removals"])) };
function actionOf(words, category = null) {
  const name = program(words[0] ?? "");
  const args = words.slice(1);
  const found = table(name, args);
  const action = found && found[0] !== "unclassified" ? found[0] : category !== null && COVERS[category] || found?.[0] || (category === null ? null : "unclassified");
  return action === null ? null : { kind: [name, ...found?.[1] ?? lead(name, args).slice(0, 2)].join(" "), action };
}
const shapeOf = (command, kind) => {
  const [program2 = "", ...rest] = kind.split(" ");
  const subs = rest.filter((w) => !w.startsWith("-"));
  const option = (w) => w.startsWith("--") ? w.replace(/=.*/s, "=\u2026") : w.length > 2 ? `${w.slice(0, 2)}\u2026` : w;
  const words = command.split(" ").slice(1).map((w) => w.startsWith("-") ? option(w) : w === subs[0] ? subs.shift() : "\u2026");
  return [program2, ...words].join(" ").replace(/…( …)+/g, "\u2026");
};
const SECRET_KINDS = /^(gh (secret|variable) set|glab variable (set|update)|(tea|fj|gt) (secrets?|variables?) (set|add|create)|az keyvault secret set|(docker|podman) login)$/;
const watcherDir = (env) => join(stateFolder(env), "watcher");
const privateDir = (env) => {
  const dir = watcherDir(env);
  mkdirSync(dir, { recursive: true, mode: 448 });
  return dir;
};
const FILE = /^actions-(\d{4}-\d{2}-\d{2})\.jsonl$/;
function logActions(entries, env = process.env) {
  if (!entries.length) return;
  const at = (/* @__PURE__ */ new Date()).toISOString();
  try {
    appendFileSync(join(privateDir(env), `actions-${at.slice(0, 10)}.jsonl`), entries.map((e) => `${JSON.stringify({ at, action: e.action, kind: e.kind, refused: e.refused, command: redact(SECRET_KINDS.test(e.kind) ? shapeOf(e.command, e.kind) : e.command).slice(0, 500) })}
`).join(""), { mode: 384 });
  } catch {
  }
}
function days(env, from = "") {
  const dir = watcherDir(env);
  let names = [];
  try {
    names = readdirSync(dir);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  return names.flatMap((n) => {
    const day = FILE.exec(n)?.[1];
    return day && day >= from ? [day] : [];
  }).sort().toReversed().map((day) => ({
    day,
    lines: readFileSync(join(dir, `actions-${day}.jsonl`), "utf8").split("\n").flatMap((l) => {
      try {
        const v = JSON.parse(l);
        return typeof v?.action === "string" && typeof v.kind === "string" && typeof v.command === "string" ? [v] : [];
      } catch {
        return [];
      }
    })
  }));
}
const actionCounts = (from, env = process.env) => ({
  days: days(env, from.slice(0, 10)).map(({ day, lines }) => ({ day, counts: lines.reduce((c, l) => {
    c[l.action] = (c[l.action] ?? 0) + 1;
    return c;
  }, {}) }))
});
function actionNotices(env = process.env) {
  const file = join(watcherDir(env), "action-kinds.json");
  let seen = { read: "", kinds: {} };
  try {
    seen = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const found = /* @__PURE__ */ new Map();
  for (const { lines } of days(env, seen.read).toReversed()) for (const l of lines) {
    if (l.action !== "unclassified" || seen.kinds[l.kind] !== void 0) continue;
    const kind = found.get(l.kind) ?? found.set(l.kind, { count: 0, examples: [] }).get(l.kind);
    kind.count++;
    const shape = shapeOf(l.command, l.kind);
    if (kind.examples.length < 3 && !kind.examples.includes(shape)) kind.examples.push(shape);
  }
  for (const kind of found.keys()) seen.kinds[kind] = now;
  seen.read = now.slice(0, 10);
  privateDir(env);
  writeFileSync(`${file}.tmp`, JSON.stringify(seen), { mode: 384 });
  renameSync(`${file}.tmp`, file);
  return [...found].map(([kind, { count, examples }]) => escaped(`CedarLoom action log: a new unclassified kind \`${kind}\`, seen ${count} ${count === 1 ? "time" : "times"}: ${examples.map((e) => `\`${e.slice(0, 200)}\``).join(", ")}`));
}
export {
  actionCounts,
  actionNotices,
  actionOf,
  logActions,
  shapeOf
};
