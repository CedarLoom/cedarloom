import { spawn } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { basename, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { program } from "../../core/git.mjs";
import { guardProblem } from "../../hooks/guard/probe.mjs";
import { blank, boundedReset, call, converse, env, isObject, json, lastJson, LIST_MS, percent, reading, seconds, text, TEXT_PREFIX, nextClock, unknown } from "./usage.mjs";
const ID = "cedarloom@cedarloom";
const uncommented = (line) => line.replace(/("[^"]*"|'[^']*')|#.*/g, (_, quoted) => quoted ?? "");
function tomlTables(text2) {
  const tables = /* @__PURE__ */ new Map();
  let at = {};
  let open;
  for (const line of text2.split("\n").map((l) => l.trim())) {
    if (open !== void 0) {
      if (open === "'''" ? line.includes(open) : /(?<!\\)"""/.test(line)) open = void 0;
      continue;
    }
    if (line.startsWith("[")) {
      const header = /^\[((?:[^[\]"']|"[^"]*"|'[^']*')+)\]$/.exec(uncommented(line).trim())?.[1]?.trim();
      at = {};
      if (header !== void 0) tables.set(header, at = tables.get(header) ?? at);
      continue;
    }
    const pair = /^(?:"([\w-]+)"|'([\w-]+)'|([\w-]+))\s*=\s*(?:"([^"]*)"|'([^']*)'|([^#\s]*))/.exec(line);
    if (pair) at[pair[1] ?? pair[2] ?? pair[3] ?? ""] = pair[6] ?? `"${pair[4] ?? pair[5] ?? ""}"`;
    const code = uncommented(line);
    const multi = /[=[,]\s*("""|''')/.exec(code)?.[1];
    if (multi !== void 0 && code.split(multi).length === 2) open = multi;
  }
  return tables;
}
function fingerprint(root) {
  const hash = createHash("sha256").update("codex-plugin-bundle-v1");
  const length = (n) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(n));
    return b;
  };
  try {
    const pending = [root];
    for (let path = pending.pop(); path !== void 0; path = pending.pop()) {
      const name = Buffer.from(relative(root, path));
      if (path !== root && /^(__pycache__|\.venv)$|\.(pyc|egg-info)$/.test(basename(path))) continue;
      hash.update(length(name.length)).update(name);
      const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        const stat = fstatSync(fd);
        if (stat.isDirectory()) {
          hash.update("directory");
          pending.push(...readdirSync(path).sort((a, b) => Buffer.compare(Buffer.from(b), Buffer.from(a))).map((entry) => join(path, entry)));
        } else if (stat.isFile() && path !== root) {
          const bytes = readFileSync(fd);
          if (bytes.length !== stat.size) return null;
          hash.update("file").update(length(stat.size)).update(bytes);
        } else return null;
      } finally {
        closeSync(fd);
      }
    }
  } catch {
    return null;
  }
  return `sha256:${hash.digest("hex")}`;
}
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
const order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function identifiers(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const [x, y] = [a[i], b[i]];
    if (x === void 0 || y === void 0) return x === void 0 ? -1 : 1;
    const [nx, ny] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    const [vx, vy] = [x.replace(/^0+(?=\d)/, ""), y.replace(/^0+(?=\d)/, "")];
    const c = nx !== ny ? nx ? -1 : 1 : nx ? vx.length - vy.length || order(vx, vy) : order(x, y);
    if (c) return c;
  }
  return 0;
}
function compareVersions(a, b) {
  const [x, y] = [SEMVER.exec(a), SEMVER.exec(b)];
  if (!x || !y) return order(a, b);
  return identifiers(x.slice(1, 4), y.slice(1, 4)) || (x[4] === void 0 ? y[4] === void 0 ? 0 : 1 : y[4] === void 0 ? -1 : identifiers(x[4].split("."), y[4].split("."))) || identifiers(x[5]?.split(".") ?? [], y[5]?.split(".") ?? []);
}
function pluginFolder(codexHome) {
  const cache = join(codexHome, "plugins", "cache", "cedarloom", "cedarloom");
  let versions;
  try {
    versions = readdirSync(cache, { withFileTypes: true }).filter((e) => e.isDirectory() && /^[\w.+-]+$/.test(e.name) && !/^\.\.?$/.test(e.name)).map((e) => e.name);
  } catch {
    return void 0;
  }
  const version = versions.includes("local") ? "local" : versions.sort(compareVersions).at(-1);
  return version === void 0 ? void 0 : join(cache, version);
}
function hooksOn(codexHome, systemConfig) {
  const folder = pluginFolder(codexHome);
  if (folder === void 0) return { trusted: null, fix: `install the cedarloom plugin in Codex (no plugin folder in ${codexHome})` };
  let hooks = {};
  try {
    const fd = openSync(join(folder, "hooks", "codex.json"), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      if (fstatSync(fd).isFile()) hooks = JSON.parse(readFileSync(fd, "utf8")).hooks ?? {};
    } finally {
      closeSync(fd);
    }
  } catch {
  }
  const keys = Object.entries(hooks).flatMap(([event, groups]) => groups.flatMap((g, i) => (g.hooks ?? []).map((_, k) => `hooks.state."${ID}:hooks/codex.json:${event.replace(/(?<=.)([A-Z])/g, "_$1").toLowerCase()}:${i}:${k}"`)));
  if (!keys.length) return { trusted: null, fix: `hooks/codex.json not read in ${folder}: codex plugin remove ${ID} && codex plugin add ${ID}` };
  const configFile = join(codexHome, "config.toml");
  let text2 = "";
  try {
    text2 = readFileSync(configFile, "utf8");
  } catch {
  }
  let system = "";
  try {
    system = readFileSync(systemConfig, "utf8");
  } catch {
  }
  if (`${system}
${text2}`.split("\n").some((line) => /(^|[\s{,.])["']?(hooks|codex_hooks|plugins)["']?\s*=\s*false\b/.test(uncommented(line)))) {
    return { trusted: false, fix: `turn Codex's hooks and plugins features on: codex features enable hooks && codex features enable plugins, and remove any profile's false value from ${configFile}` };
  }
  const unescaped = (code) => code.replace(/\\u([0-9a-fA-F]{4})|\\U([0-9a-fA-F]{8})/g, (_, short, long) => {
    const n = parseInt(short ?? long ?? "", 16);
    return n > 1114111 ? "\uFFFD" : String.fromCodePoint(n);
  });
  if (text2.split("\n").some((line) => {
    const code = uncommented(line).trim(), read = unescaped(code);
    return read.includes(`${ID}:hooks/codex.json`) && (read !== code || !/^\[hooks\.state\."[^"]+"\]$/.test(code));
  })) {
    return { trusted: false, fix: `write each CedarLoom hook's state as a [hooks.state."<hook>"] table in ${configFile}, or set it again in Codex: /hooks` };
  }
  const tables = tomlTables(text2);
  if (tables.get(`plugins."${ID}"`)?.["enabled"] !== "true") return { trusted: false, fix: `set enabled = true under [plugins."${ID}"] in ${configFile}` };
  if (!keys.every((k) => [void 0, "true"].includes(tables.get(k)?.["enabled"]))) return { trusted: false, fix: "turn the CedarLoom hooks on in Codex: /hooks" };
  return { folder, keys, tables };
}
function codexHooksOff(codexHome, systemConfig = "/etc/codex/config.toml") {
  const on = hooksOn(codexHome, systemConfig);
  return "fix" in on ? on.fix : "";
}
function codexHooks(codexHome, systemConfig = "/etc/codex/config.toml") {
  const on = hooksOn(codexHome, systemConfig);
  if ("fix" in on) return on;
  const { folder, keys, tables } = on;
  const content = fingerprint(folder);
  const trusted = content !== null && keys.every((k) => {
    const state = tables.get(k) ?? {};
    return /^".+"$/.test(state["trusted_hash"] ?? "") && state["trusted_content_hash"] === `"${content}"`;
  });
  return trusted ? { trusted, fix: "" } : { trusted, fix: "trust the CedarLoom hooks in Codex: /hooks" };
}
const flags = ({ mode, model, effort }) => [
  // auto: Codex's auto-reviewer answers approvals in the workspace-write sandbox, with the network a push and gh need.
  ...mode === "auto" ? ["--approve-for-me", "-c", "sandbox_workspace_write.network_access=true"] : mode === "bypassPermissions" ? ["--dangerously-bypass-approvals-and-sandbox"] : [],
  // Codex skips an enabled plugin hook once its plugin's files changed since the user last trusted it, the guard too, and runs the call anyway.
  "--dangerously-bypass-hook-trust",
  ...model === void 0 ? [] : ["-m", model],
  ...effort === void 0 ? [] : ["-c", `model_reasoning_effort="${effort}"`]
];
const prompt = (text2) => `${text2}

If the sandbox refuses a git command that writes (add, commit, push), as it keeps this worktree's git folder read-only, rerun it with escalated permissions.`;
const CODEX_HOOK_FILES = ["hooks.json", "hooks", "config.toml"];
function refuseGuardDown() {
  const folder = pluginFolder(process.env["CODEX_HOME"] || join(homedir(), ".codex"));
  const problem = folder === void 0 ? null : guardProblem(folder, ["--agent", "codex"]);
  if (problem) throw new Error(`a Codex worker would run its calls unguarded, as its guard hook does not run: ${problem}; cedarloom update repairs the install, cedarloom doctor shows it under hooks:codex`);
}
function refuseBranchHooks(branch, main) {
  const there = (path) => {
    try {
      lstatSync(path);
      return true;
    } catch {
      return false;
    }
  };
  const holds = (checkout) => {
    const dir = join(checkout, ".codex");
    return there(dir) && (!lstatSync(dir).isDirectory() || CODEX_HOOK_FILES.some((name) => there(join(dir, name))));
  };
  const inTree = ({ commit, lsTree }) => {
    const entries = (tree) => lsTree(tree).split("\0").filter(Boolean).map((entry) => {
      const [meta = "", name = ""] = entry.split("	");
      const [, type, object = ""] = meta.split(" ");
      return { type, object, name: name.toUpperCase().toLowerCase() };
    });
    return entries(commit).some((e) => e.name === ".codex" && (e.type !== "tree" || entries(e.object).some((c) => CODEX_HOOK_FILES.includes(c.name) || /[^\x20-\x7e]/.test(c.name))));
  };
  for (const [has, what] of [[typeof branch === "string" ? holds(branch) : inTree(branch), "the branch"], [holds(main), "the main checkout"]]) {
    if (has) throw new Error(`${what} has a .codex that is no folder, or .codex/hooks.json, .codex/hooks or .codex/config.toml, which could run hooks unreviewed in a Codex worker or turn its CedarLoom hooks off: start it on another agent`);
  }
}
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const FIVE_MIN = 300, SEVEN_MIN = 10080;
function codexWindows(windows, keys, what) {
  const found = blank();
  for (const w of windows) {
    if (w === void 0 || w === null) continue;
    if (!isObject(w) || !percent(w[keys.pct])) throw new Error(`${what} printed a window without a percentage`);
    const window = { pct: w[keys.pct], resetsAt: seconds(w[keys.resets], what) };
    if (w[keys.minutes] === FIVE_MIN) found.five = window;
    else if (w[keys.minutes] === SEVEN_MIN) found.seven = window;
  }
  return found;
}
function parseCodexAuth(text2, now) {
  const doc = json(text2, "codex-auth");
  if (!isObject(doc) || doc["schema_version"] !== 1 || !Array.isArray(doc["accounts"])) throw new Error("codex-auth printed no accounts of schema_version 1");
  return doc["accounts"].map((a) => {
    if (!isObject(a) || typeof a["account_key"] !== "string" || !a["account_key"] || typeof a["active"] !== "boolean") throw new Error("codex-auth printed an account without account_key or active");
    const usage = isObject(a["usage"]) ? a["usage"] : {};
    const windows = codexWindows([usage["primary"], usage["secondary"]], { pct: "used_percent", minutes: "window_minutes", resets: "resets_at" }, "codex-auth");
    const updated = usage["updated_at"];
    const age = typeof updated === "number" && Number.isFinite(updated) ? Math.max(0, now / 1e3 - updated) : Infinity;
    const status = usage["source"] === "none" || !windows.five || !windows.seven ? "no_data" : "ok";
    return { agent: "codex", id: a["account_key"], active: a["active"], disabled: false, status, age, ...windows, models: {} };
  });
}
function parseCodexRateLimits(result) {
  if (!isObject(result)) throw new Error("codex app-server sent no rate limits");
  const listed = isObject(result["rateLimitsByLimitId"]) ? Object.values(result["rateLimitsByLimitId"]) : [];
  const byId = listed.length ? listed : [result["rateLimits"]];
  const keys = { pct: "usedPercent", minutes: "windowDurationMins", resets: "resetsAt" };
  let own = blank();
  const models2 = {};
  for (const limit of byId) {
    if (!isObject(limit)) throw new Error("codex app-server sent a limit that is no object");
    const windows = codexWindows([limit["primary"], limit["secondary"]], keys, "codex app-server");
    if (typeof limit["normalModelSlug"] === "string" && limit["normalModelSlug"]) models2[limit["normalModelSlug"].toLowerCase()] = windows;
    else own = { five: own.five ?? windows.five, seven: own.seven ?? windows.seven };
  }
  const id = typeof result["accountId"] === "string" && result["accountId"] ? result["accountId"] : "signed-in";
  return { agent: "codex", id, active: true, disabled: false, status: own.five && own.seven ? "ok" : "no_data", age: 0, ...own, models: models2 };
}
const appServer = (file) => converse(file, ["app-server"], env(), "codex app-server", { jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "cedarloom", version: "0" } } }, (message, send) => {
  if (message["error"] !== void 0 && (message["id"] === 1 || message["id"] === 2)) throw new Error("codex app-server refused the rate limits read");
  if (message["id"] === 1) {
    send({ jsonrpc: "2.0", method: "initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "account/rateLimits/read" });
  }
  return message["id"] === 2 ? message["result"] ?? null : void 0;
});
async function readUsage(now) {
  const auth = program("codex-auth"), file = program("codex");
  if (auth) return reading("codex", "codex-auth", async () => parseCodexAuth(await call(auth, ["list", "--json", "--skip-api"]), now));
  return file ? reading("codex", "codex app-server", async () => [parseCodexRateLimits(await appServer(file))]) : unknown("codex", "codex app-server", "neither codex-auth nor codex on PATH");
}
function models(file) {
  const child = spawn(file, ["app-server"], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}
`);
  const names = [];
  let id = 1;
  return new Promise((done, fail) => {
    child.on("error", fail);
    child.stdin.on("error", fail);
    setTimeout(() => fail(new Error("codex app-server did not list the models in time")), LIST_MS).unref();
    child.on("exit", () => fail(new Error("codex app-server ended before it listed the models")));
    createInterface({ input: child.stdout }).on("line", (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return;
      }
      if (message.id !== id) return;
      if (message.error !== void 0 || !message.result) return fail(new Error(`codex app-server: ${JSON.stringify(message.error)}`));
      if (id > 1) {
        for (const m of message.result.data ?? []) if (typeof m.model === "string") names.push(m.model);
        if (typeof message.result.nextCursor !== "string" || !message.result.nextCursor) return done(names);
      } else send({ jsonrpc: "2.0", method: "initialized" });
      const cursor = id > 1 ? { cursor: message.result.nextCursor } : {};
      send({ jsonrpc: "2.0", id: ++id, method: "model/list", params: { includeHidden: true, ...cursor } });
    });
    send({ jsonrpc: "2.0", id, method: "initialize", params: { clientInfo: { name: "cedarloom", version: "0" } } });
  }).finally(() => child.kill("SIGKILL"));
}
const LIMIT = /You['’]ve\s+hit\s+your\s+usage\s+limit\b/;
const ANCHORED_LIMIT = new RegExp(`^${LIMIT.source}`);
const TEXT_LIMIT = new RegExp(`${TEXT_PREFIX}${LIMIT.source}`, "g");
const RESETS = /\bagain\s+at\s+(?:([A-Z][a-z]{2})\s+(\d{1,2})(?:st|nd|rd|th),\s+(\d{4})\s+)?(\d{1,2}):(\d{2})\s+([AP]M)\b/;
function limitMessage(said, at, anchored) {
  let index = -1;
  if (anchored) {
    if (!ANCHORED_LIMIT.test(said)) return null;
    index = 0;
  } else {
    for (const hit of said.matchAll(TEXT_LIMIT)) index = hit.index;
    if (index < 0) return null;
  }
  const m = RESETS.exec(said.slice(index));
  const month = m?.[1] === void 0 ? -1 : MONTHS.indexOf(m[1].toLowerCase());
  if (!m || m[1] !== void 0 && month < 0) return { resetsAt: null };
  const from = m[1] === void 0 ? at : new Date(Number(m[3]), month, Number(m[2])).getTime() - 1;
  return { resetsAt: boundedReset(nextClock(from, Number(m[4]), Number(m[5]), m[6]), at) };
}
const codex = {
  program: "codex",
  token: { key: "codexToken", env: "CODEX_API_KEY" },
  models,
  reviewRun: (model, effort) => ["codex", "exec", "--json", "--sandbox", "read-only", "--skip-git-repo-check", "-m", model, ...effort === void 0 ? [] : ["-c", `model_reasoning_effort="${effort}"`], "-"],
  // The text of its last agent_message.
  reviewAnswer: (output) => {
    const m = lastJson(output, (v) => v["type"] === "item.completed" && v["item"]?.["type"] === "agent_message")?.["item"];
    return typeof m?.["text"] === "string" ? m["text"] : null;
  },
  flags,
  args: (w, how, text2) => [...how === "print" ? ["exec", "--json"] : [], ...flags(w), prompt(text2)],
  prompt,
  // The last of its error, turn.failed and turn.completed events; only this error record counts, never the model's own text.
  limitOf: (output, at) => {
    const e = lastJson(output, (v) => v["type"] === "error" || v["type"] === "turn.failed" || v["type"] === "turn.completed");
    const said = e?.["type"] === "error" ? text(e["message"]) : text(e?.["error"]?.["message"]);
    return limitMessage(said, at, true);
  },
  limitInText: (output, at) => limitMessage(output, at, false),
  readUsage,
  refuseBranchHooks,
  // Throws while Codex would run no CedarLoom hook, even with --dangerously-bypass-hook-trust, or its guard hook would not run.
  refuseHooksOff: () => {
    const fix = codexHooksOff(process.env["CODEX_HOME"] || join(homedir(), ".codex"));
    if (fix) throw new Error(`a Codex worker would run without the CedarLoom hooks, the guard among them: ${fix}`);
    refuseGuardDown();
  },
  // Throws while Codex would skip a CedarLoom hook, or its guard hook would not run.
  refuseUntrustedHooks: () => {
    const { trusted, fix } = codexHooks(process.env["CODEX_HOME"] || join(homedir(), ".codex"));
    if (trusted !== true) throw new Error(`a Codex worker would run without the CedarLoom hooks, the guard among them: ${fix}`);
    refuseGuardDown();
  }
};
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) console.log(JSON.stringify(codexHooks(process.env["CODEX_HOME"] || join(homedir(), ".codex"))));
export {
  codex,
  codexHooks,
  codexHooksOff,
  parseCodexAuth,
  parseCodexRateLimits
};
