import {
  ACCOUNTS_PROVIDERS,
  ANSWERS,
  ASKS_FROM,
  AT_NEVER,
  AUTONOMY,
  BATCH_RISKS,
  BELOW,
  BRANCH_RULE_NAMES,
  BUILTIN_TEMPLATES,
  CONTAINER_SANDBOXES,
  EXTENSION_PROVIDER,
  FILTER_KEYS,
  FLOW,
  FLOW_RANGES,
  GATES,
  GATE_FIELDS,
  GATE_KEYS,
  HOSTED,
  HOST_NAME,
  ID,
  MAX_STEPS,
  MODEL_ROLES,
  MONITOR_ROLES,
  NAME,
  NETWORK,
  OWNER_KINDS,
  OWNER_KIND_NAMES,
  POINTS,
  POINT_NAMES,
  POINT_STEP_KINDS,
  PROGRAM,
  PROJECT_LEVELS,
  PROVIDERS,
  REPO_NAME,
  RISKS,
  RUNTIME,
  SANDBOXES,
  SIZES,
  STARTS,
  STEP_ID,
  TEMPLATE_ID,
  TRACKER_KEY,
  TRIGGER_EVENTS,
  TRIGGER_KINDS,
  TRIGGER_NAME,
  belowHigh,
  diskFold,
  extensionOf,
  fold,
  gatesByRisk,
  isExtensionProvider,
  joined,
  labelRisk,
  names,
  noRules,
  originRepository,
  parseUrl,
  pickAccountsProvider,
  rankOf,
  refusal,
  rulePattern,
  sameRepo,
  sourceKey,
  status
} from "./5O4CG7XA.mjs";
import {
  REPO_VARS,
  escaped,
  gitProgram,
  hookFreeGit,
  program
} from "./I3IHVGOD.mjs";
import {
  agyInstall,
  openCodeConfig,
  openCodeInstall
} from "./R5OIHJPR.mjs";
import {
  codexVersions
} from "./PD5TPPX6.mjs";
import {
  isObject
} from "./7DLZ5W4G.mjs";
import {
  AGENTS,
  CODEX_EFFORTS,
  COPILOT_EFFORTS,
  DEFAULT_AGENT,
  EFFORTS,
  FABLE,
  HOSTS,
  LOCK_FOLDER,
  LOW,
  MODELS,
  OPENCODE_MODEL,
  PLUGIN_ID,
  VENDOR_MODEL,
  WORKER_MODES,
  WORKFLOW_TOOLS,
  antigravity,
  claude,
  codex,
  copilot,
  hooksDisabled,
  opencode,
  rank,
  runsOpenModels
} from "./P563DZFK.mjs";
import {
  userFolder
} from "./T7VP4S2Y.mjs";
import {
  RULES
} from "./NCRAAE6U.mjs";

// node_modules/@cedarloom/shared/src/order.mjs
var PRIORITY = ["high", "normal", "low"];
var MODES = ["off", "maintain", "active"];
var WHOSE_WORK = ["all", "mine", "mine-and-shared"];
function entriesIn(doc) {
  const of = (map) => Object.fromEntries(Object.entries(map ?? {}).filter(([key, entry]) => !key.startsWith("//") && entry !== null && typeof entry === "object"));
  return { owners: of(doc["owners"]), repos: of(doc["repos"]) };
}
var watchesOwner = (entry) => entry?.workMode !== void 0;
var watchesRepo = (entry) => entry?.watched !== false && (entry?.workMode !== void 0 || entry?.path !== void 0);
var watchedEntries = (watch) => Object.entries(watch.repos).filter(([, entry]) => watchesRepo(entry));
var named = (record, name) => Object.entries(record ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
var entryOf = (watch, repo) => named(watch.repos, repo);
var ownerOf = (watch, repo) => named(watch.owners, repo.split("/")[0] ?? "");
var autonomyOf = (watch, repo) => entryOf(watch, repo)?.autonomy?.level ?? ownerOf(watch, repo)?.autonomy?.level;
var actionsOf = (watch, repo) => [ownerOf(watch, repo)?.autonomy?.actions, entryOf(watch, repo)?.autonomy?.actions];
function entryValue(watch, repo, key) {
  return entryOf(watch, repo)?.[key] ?? ownerOf(watch, repo)?.[key];
}
var isLeftAlone = (watch, repo) => entryOf(watch, repo)?.watched === false;
var modeOf = (watch, repo) => isLeftAlone(watch, repo) ? "off" : entryValue(watch, repo, "workMode") ?? "maintain";
var sessionOf = (watch, repo, fallback) => entryValue(watch, repo, "session") ?? fallback;
var SHARED = "shared";
var HOST_OPEN = 20;
function limitsOf(watch, repo, hostOpen) {
  const of = (entry) => ({ maxWorkers: entry?.maxWorkers ?? "auto", maxOpenPullRequests: entry?.maxOpenPullRequests ?? hostOpen });
  return { owner: of(ownerOf(watch, repo)), repo: of(entryOf(watch, repo)) };
}

// node_modules/@cedarloom/config/src/origin.mjs
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname } from "node:path";

// node_modules/@cedarloom/config/src/values.mjs
var Refused = class extends Error {
  file;
  constructor(message2, file) {
    super(message2);
    this.file = file;
  }
};
var MIGRATE = "cedarloom config migrate";
var codeOf = (error) => error instanceof Error && "code" in error ? String(error.code) : void 0;
var entries = (o) => Object.entries(o).filter(([k]) => !k.startsWith("//"));
var shown = (key) => key.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?");
function unknownKeys(value, path, allowed, ignored) {
  if (!isObject(value)) return [`${path}: must be an object`];
  const unknown2 = entries(value).filter(([k]) => !allowed.includes(k)).map(([k]) => `${path}.${shown(k)}`);
  if (ignored) {
    for (const at of unknown2) ignored.push(at);
    return [];
  }
  return unknown2.map((at) => `${at}: unknown key, expected one of ${allowed.join(", ")}`);
}
var isStrings = (v) => Array.isArray(v) && v.every((s) => typeof s === "string" && s.length > 0);
var once = (list3) => new Set(list3.map((s) => s.toLowerCase())).size === list3.length;
var PATH = /^(?!\/)(?!(?:.*\/)?\.{1,2}(?:\/|$))(?!.*\/\/)[^*?\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u;
var isWhole = (v, [min, max]) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
var wholeRule = ([min, max]) => `must be a whole number from ${min} to ${max}`;
var ownerOnly = (value, path, inProject) => inProject && value !== void 0 ? [`${path}: set it in the user or local config`] : [];
var oneOf = (value, list3, path) => value !== void 0 && !list3.includes(value) ? [`${path}: must be one of ${list3.join(", ")}`] : [];
var COMMAND = /^(?=.*\S)[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,1000}$/u;
var GLOB = /^(?!\/)(?!.*\/$)(?!(?:.*\/)?\.{1,2}(?:\/|$))(?!.*\/\/)[^\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u;
var valueAt = (settings, keys) => keys.reduce((o, k) => isObject(o) ? o[k] : void 0, settings);
var valuesIn = (layers2, keys) => layers2.flatMap(({ settings }) => {
  const value = valueAt(settings, keys);
  return value === void 0 ? [] : [value];
});
var lastOf = (layers2, keys, fallback) => valuesIn(layers2, keys).at(-1) ?? fallback;
var addedUp = (layers2, keys) => [...new Set(valuesIn(layers2, keys).flat())];
var setsField = (value) => isObject(value) ? Object.values(value).some(setsField) : value !== void 0;
var RULE = /* @__PURE__ */ Symbol("rule");
var OWN_RULE = /* @__PURE__ */ Symbol("own rule");
var IN_CODE = /* @__PURE__ */ Symbol("in code");
var ruled = (rule, form) => ({ ...form, [RULE]: rule });
var ownRule = (rule, form) => ({ ...form, [OWN_RULE]: rule });
var inCode = (why, form) => ({ ...form, [IN_CODE]: why });
var named2 = (title, form) => ({ title, ...form });
var bool = (description, value) => ({ type: "boolean", ...value === void 0 ? {} : { default: value }, description });
var whole = ([minimum, maximum], description, value) => ({ type: "integer", minimum, maximum, ...value === void 0 ? {} : { default: value }, description });
var pattern = (re, description) => ({ type: "string", pattern: re.source, description });
var strings = { type: "string", minLength: 1 };
var fields = (properties, description) => ({ type: "object", additionalProperties: false, patternProperties: { "^//": {} }, properties, description });
var keyed = (key, form, description) => ({ type: "object", additionalProperties: false, patternProperties: { "^//": {}, [key.source]: form }, description });
var ABSOLUTE = /^\//;
var REPOSITORY = REPO_NAME;

// node_modules/@cedarloom/config/src/origin.mjs
var CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;
function gitEnv() {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k)))), GIT_TERMINAL_PROMPT: "0" };
}
var runGit = (git2, folder, args2) => execFileSync(git2, ["-C", folder, ...args2], { env: gitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 1e4, killSignal: "SIGKILL", windowsHide: true }).trim();
function originRepo(project) {
  const git2 = gitProgram();
  if (!git2) return void 0;
  try {
    return originRepository(runGit(git2, project, ["remote", "get-url", "origin"]));
  } catch (error) {
    const status2 = error.status;
    if (status2 === 2 || status2 === 128) return void 0;
    throw new Refused(`${project}: git could not read origin's URL: ${shown(error.message.split("\n")[0] ?? "")}`);
  }
}
function originOnce(project) {
  let read;
  return () => (read ??= { repo: originRepo(project) }).repo;
}
var USAGE_REPO = /^(?!\.\.?\/)[\w.-]{1,100}(?:\/(?!\.\.?(?:\/|$))[\w.-]{1,100}){1,20}$/;
function usageRepo(folder) {
  const bin = gitProgram();
  if (!bin || !existsSync(folder)) return void 0;
  const git2 = hookFreeGit(folder, bin, 1e4);
  let name = "";
  try {
    const url = git2("remote", "get-url", "origin").trim();
    const path = /^(?!file:)[a-z][a-z0-9+.-]*:\/\/[^/?#\\]*\/(.*)$/i.exec(url)?.[1] ?? (/^[a-z][a-z0-9+.-]*:\/\/|^file:|^[a-z]:[\\/]/i.test(url) ? void 0 : /^(?:[^@/:\s]+@)?[^@/:\s]+:(.*)$/.exec(url)?.[1]);
    if (path !== void 0) {
      const parts = path.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "").split("/");
      if (parts.length < 2) return null;
      name = originRepository(url) ?? parts.slice(-2).join("/");
    }
  } catch (error) {
    if (error.status !== 2) return void 0;
  }
  if (!name) {
    try {
      const common = git2("rev-parse", "--path-format=absolute", "--git-common-dir").trim();
      name = `local/${basename(common) === ".git" ? basename(dirname(common)) : basename(common).replace(/\.git$/, "")}`;
    } catch {
      return void 0;
    }
  }
  return USAGE_REPO.test(name) ? name.toLowerCase() : null;
}

// node_modules/@cedarloom/config/src/guard-lock.mjs
import { accessSync as accessSync3, constants as constants5, existsSync as existsSync3, lstatSync as lstatSync7, statSync as statSync4 } from "node:fs";
import { dirname as dirname5, join as join12 } from "node:path";

// node_modules/@cedarloom/config/src/files.mjs
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readSync } from "node:fs";
import { join } from "node:path";
var userFile = (env2) => join(userFolder(env2), "cedarloom.json");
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
function readFile(path, { link = true } = {}) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (link ? 0 : constants.O_NOFOLLOW ?? 0));
  } catch (e) {
    if (!link && codeOf(e) === "ELOOP") throw new FileRefused(path, "link");
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) throw new FileRefused(path, "kind");
    const buffer = Buffer.alloc(MAX_FILE + 1);
    let size = 0;
    for (let read = 1; read > 0 && size < buffer.length; size += read) read = readSync(fd, buffer, size, buffer.length - size, null);
    if (size > MAX_FILE) throw new FileRefused(path, "size");
    return buffer.toString("utf8", 0, size);
  } finally {
    closeSync(fd);
  }
}
var named3 = (path) => path === "-" ? "cedarloom.json" : path;
function readJson(path, given) {
  let text2;
  try {
    text2 = given ?? (path === "-" ? readFileSync(0, "utf8") : readFile(path));
  } catch (error) {
    if (error instanceof Refused) throw error;
    if (codeOf(error) === "ENOENT") return void 0;
    throw new Refused(`${named3(path)}: cannot be read: ${codeOf(error) ?? error.message}`);
  }
  try {
    return JSON.parse(text2);
  } catch (error) {
    const at = /at position \d+(?: \(line \d+ column \d+\))?/.exec(error.message)?.[0];
    throw new Refused(`${named3(path)}: not valid JSON${at ? ` ${at}` : ""}`);
  }
}

// node_modules/@cedarloom/config/src/layers.mjs
import { join as join11, resolve as resolve4 } from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";

// node_modules/@cedarloom/config/src/check.mjs
import { hash } from "node:crypto";

// node_modules/@cedarloom/config/src/validators.mjs
var validators = {
  "mode": { form: "0bb58be5d6f022892054d9944a3b7e7b95bb807e0e084f52b435e4b5b0ce0d36", check: validate52 },
  "labels": { form: "35c47144bc10ac7105b9f971f9920ef92e277b35987e2505ab3fad147038b7fb", check: validate53 },
  "guard": { form: "4452a5c5e85b1ed9c2c280b91b977dca69380d4be65b09c4de25d57078824ce0", check: validate76 },
  "dispatchWorkflows": { form: "314b7b774741837defce363d9c2a1f2a8f99e5c7420a9174520a9cc7cd364886", check: validate90 },
  "monitor": { form: "c1db19d9ab75e619f0b30454efbe5f3f21e86b92fd52bab249b418262f2cceff", check: validate91 },
  "kaizen": { form: "02324c0264d29acd4e99c9977e7a9213e17e0eb92434a31aba98cb8e11d7d571", check: validate92 },
  "scoring": { form: "3af9144ad558c3844eeed092ed36b32245aa4a7c56eebc395b9b87649208d7c5", check: validate97 },
  "bench": { form: "bce2ff81278b29461ba645973bd60b8e39dffe4afc8b741a0f028c44ba5f1124", check: validate98 },
  "reviewSpecs": { form: "bc481abc2d4ebc5c6fa4c2d2c118bf817aab845973199f10ca6d3f9ebbbc70a7", check: validate106 },
  "reviewFindings": { form: "c19b2a5c4c6983a6ecb8403f125db826800d7c9c898b9da5ad8b2f8787bfc0e8", check: validate107 },
  "decisions": { form: "f79ebf4db3e07c2590881e693f463e530e873013728e03a241a90136a903e9ad", check: validate108 },
  "sensitivePaths": { form: "c752fba4fe1fb241282bfe55f37640e82cc87aa298cf186d422a6d2f7adefa4a", check: validate109 },
  "ownerPaths": { form: "6191cfd89ee42e3771675cff07e4c1e832e7b2c4861dfcda0253215e44b9253f", check: validate112 },
  "generated": { form: "7b4fe825e3fdfd5c40f0a33bdacdfc3d4f9a66d7841e03e257b2af3ef0136913", check: validate124 },
  "trustedAuthors": { form: "5697569021e2570bc711adc92aa8dc0c90d76d6dc515f09f2c9a737b35c750e6", check: validate125 },
  "reviewBots": { form: "620c1070f0b61a2aa09977f70b7b548abca8105f3df62a0803014e5194834909", check: validate126 },
  "resumeOnReply": { form: "7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553", check: validate129 },
  "stacks": { form: "7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553", check: validate130 },
  "daysKept": { form: "5d897f94fe07db823ebd186c3a74e6b4b970b744140bc24179590b419472276c", check: validate131 },
  "branchRules": { form: "485893b0c70b5fa8440f25c392bd54c906d6e87af19b3a5d4c1653432fa6bb10", check: validate132 },
  "flow": { form: "b14d8d1151f611402e12a40aad305e9a3af14ae3761cfb7a0e8dac302c407e3d", check: validate140 },
  "gate": { form: "a913c52ebb240d38eb7115fbfacbf16df7f864489ee0aa436e91cc0bd8be120a", check: validate144 },
  "providers": { form: "94ffb2fc00ea0d7b1c4e8ac1fa9e17293c6ab5af22442be7131a68165511df57", check: validate145 },
  "alerts": { form: "9abe83b9dfb9f693682a9ab0b729027b34c8142e2401a49ab9f50a0ae8f3d46e", check: validate151 },
  "notify": { form: "1f1df9585047f0b2901d312a304036b2a79f3ebdb53de1e98bd79febdea5d897", check: validate152 },
  "hooks": { form: "9aab4ace35b690749c832728819c1010c4b9070f948f76fe4f8c9c2ba8e521a2", check: validate160 },
  "chat": { form: "001ed66c43afb0e696db28cc303f29d9766a893fc083acc1ec64e5aa924ef921", check: validate170 },
  "accounts": { form: "5fba2fb68bb226fa979746ed25d80578facf563446ef77cc5ae23ce2f30d9344", check: validate176 },
  "usage": { form: "0572ed5154c0599e97681d1658997f8bd7aa21ee1b6e416e7008531f70f2a102", check: validate185 },
  "pluginAgent": { form: "bee2cf06cc74454f96f01939eb419167fcb5295b1740f83761a984a3978c7071", check: validate195 },
  "workerPermissionMode": { form: "2173dcbfdc1015e51c425acf9e9d5072874a28ad295ed9c02cec8c16d7a06fd8", check: validate196 },
  "workers": { form: "0f3dffcf5183ca9cb967090353d23e9f34486d36083ab118bfa5351eaeba46c9", check: validate197 },
  "session": { form: "1ebf1555b2944c4cc4a585c1b3c82cf19488458f73b5dabc01c7ef64cb4aee6e", check: validate221 },
  "sandbox": { form: "9f4b391a05f6d099ffd6fc9b5f41f052115263e13be5ef0f4e46c8686d08df12", check: validate223 },
  "sandboxDomains": { form: "b73a933165952216e79c96f78f7e2a11bb79d8b0bb2098fd2df4b84514eb55c4", check: validate224 },
  "sandboxNetwork": { form: "4243c250ede3bc8b331d46d55f2f18e74a943c8f5ed1797283507b5f9194ef49", check: validate225 },
  "sandboxRuntime": { form: "4243c250ede3bc8b331d46d55f2f18e74a943c8f5ed1797283507b5f9194ef49", check: validate226 },
  "terminalCommand": { form: "b596b806f48c2b5d2afd77db3d3aff79964cefcf157d6b992ecdcddffc0ca877", check: validate227 },
  "worktreesBesideClone": { form: "7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553", check: validate228 },
  "containerEngine": { form: "3541b71a0c686aa81e732b0615316b520b1dab175c8a77eb90bc43ebadce2fdd", check: validate229 },
  "caps": { form: "e36c1c6c1a2a36d91ad82a10e0df5776a91421f6b2032e132d2f2423bff0b9cd", check: validate230 },
  "maxWorkers": { form: "7f0e8767488f652292c08c4294e60d8e12853448bd2c764aba5a822b03eae20b", check: validate233 },
  "maxOpenPullRequests": { form: "6d892361aa31ee8d9b24f2664292e55b80ec39d415f24249d2d8cfe58d469b4d", check: validate236 },
  "maxNeedsOwner": { form: "6d892361aa31ee8d9b24f2664292e55b80ec39d415f24249d2d8cfe58d469b4d", check: validate237 },
  "maxTokensPerWeek": { form: "28e50e3381c9c2461c7ea8d5fb293b9519c9aa3709cdbaeeb4e8e01d2627c8e9", check: validate238 },
  "mergeHours": { form: "4a12e7f678110fdeda2938081187cbe2c38581ffd5a89a9e6b437a700ccfd10e", check: validate240 },
  "sessionHours": { form: "cb548d4e5187862c7e69cabe9e832ae03cec853dc2a272ddbfa924c2e89a6996", check: validate242 },
  "watch": { form: "ea88d4af95ffe196ca4ac655a29a429d31337c87798c7ed372630726a411c0e6", check: validate243 },
  "app": { form: "dae1bbc8a2d968a277a0f9bf78a474963aadf2349dac050f08d7a7866ac4a530", check: validate244 },
  "priority": { form: "4d415d799e8d8a6fe205d517f6eb0f7e0acae5055e2f23465d4b99211d54d5d9", check: validate248 },
  "limits": { form: "5177a88a1847e2bf2cb0d29db4073c88c093c821939279615dc2dd994576cc04", check: validate249 },
  "ownerEntry": { form: "95cf414a73a43902209e7ec8334076d935d12806c730a8b53b4cb2f442163f94", check: validate252 },
  "repoEntry": { form: "14dc49aaa1599ff0dfef7ff2848238b124d9045eef61878aa7881469f7079b16", check: validate265 },
  "areas": { form: "652032964bb689194326f624db24cf15f16f0c9ce06633492739e451738298f3", check: validate272 },
  "flow.select": { form: "7a705f7118687491ff9c155160b4f6b28923046d73e38e5351ef3878d2712a4e", check: validate275 },
  "flow.triggers": { form: "88e95e6b743519ab0762bbec5b65b34a5b2eea15b5fc2227ef88f98c48048942", check: validate280 }
};
function joined2(all, more) {
  if (all === null) return more;
  for (const failure of more) all.push(failure);
  return all;
}
function validate52(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data2 === "here" || data2 === "away")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate52.errors = vErrors;
  return errors === 0;
}
var schema20 = { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "ready": { "$ref": "shared0" }, "session": { "$ref": "shared0" }, "needsHuman": { "$ref": "shared0" }, "decision": { "$ref": "shared0" }, "triage": { "$ref": "shared0" }, "shape": { "$ref": "shared0" }, "refine": { "$ref": "shared0" }, "plan": { "$ref": "shared0" }, "planAccepted": { "$ref": "shared0" }, "deferred": { "$ref": "shared0" }, "followUp": { "$ref": "shared0" }, "removalOk": { "$ref": "shared0" }, "fromBacklog": { "$ref": "shared0" }, "fromMaintain": { "$ref": "shared0" }, "fromImprove": { "$ref": "shared0" }, "uncapped": { "$ref": "shared0" }, "hooksOk": { "$ref": "shared0" }, "model": { "$ref": "shared0" }, "effort": { "$ref": "shared0" }, "vendor": { "$ref": "shared0" }, "risk": { "$ref": "shared0" } } };
var func0 = Object.prototype.hasOwnProperty;
var pattern3 = new RegExp("^//", "u");
var pattern4 = new RegExp("^(?![\\s-])(?!.*\\s$)[^,\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,50}$", "u");
function validate54(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 === "string") {
    if (!pattern4.test(data2)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate54.errors = vErrors;
  return errors === 0;
}
function validate53(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(func0.call(schema20.properties, key0) || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.ready !== void 0 && func0.call(data2, "ready")) {
      if (!validate54(data2.ready, { instancePath: instancePath + "/ready", parentData: data2, parentDataProperty: "ready", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.session !== void 0 && func0.call(data2, "session")) {
      if (!validate54(data2.session, { instancePath: instancePath + "/session", parentData: data2, parentDataProperty: "session", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.needsHuman !== void 0 && func0.call(data2, "needsHuman")) {
      if (!validate54(data2.needsHuman, { instancePath: instancePath + "/needsHuman", parentData: data2, parentDataProperty: "needsHuman", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.decision !== void 0 && func0.call(data2, "decision")) {
      if (!validate54(data2.decision, { instancePath: instancePath + "/decision", parentData: data2, parentDataProperty: "decision", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.triage !== void 0 && func0.call(data2, "triage")) {
      if (!validate54(data2.triage, { instancePath: instancePath + "/triage", parentData: data2, parentDataProperty: "triage", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.shape !== void 0 && func0.call(data2, "shape")) {
      if (!validate54(data2.shape, { instancePath: instancePath + "/shape", parentData: data2, parentDataProperty: "shape", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.refine !== void 0 && func0.call(data2, "refine")) {
      if (!validate54(data2.refine, { instancePath: instancePath + "/refine", parentData: data2, parentDataProperty: "refine", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.plan !== void 0 && func0.call(data2, "plan")) {
      if (!validate54(data2.plan, { instancePath: instancePath + "/plan", parentData: data2, parentDataProperty: "plan", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.planAccepted !== void 0 && func0.call(data2, "planAccepted")) {
      if (!validate54(data2.planAccepted, { instancePath: instancePath + "/planAccepted", parentData: data2, parentDataProperty: "planAccepted", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.deferred !== void 0 && func0.call(data2, "deferred")) {
      if (!validate54(data2.deferred, { instancePath: instancePath + "/deferred", parentData: data2, parentDataProperty: "deferred", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.followUp !== void 0 && func0.call(data2, "followUp")) {
      if (!validate54(data2.followUp, { instancePath: instancePath + "/followUp", parentData: data2, parentDataProperty: "followUp", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.removalOk !== void 0 && func0.call(data2, "removalOk")) {
      if (!validate54(data2.removalOk, { instancePath: instancePath + "/removalOk", parentData: data2, parentDataProperty: "removalOk", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.fromBacklog !== void 0 && func0.call(data2, "fromBacklog")) {
      if (!validate54(data2.fromBacklog, { instancePath: instancePath + "/fromBacklog", parentData: data2, parentDataProperty: "fromBacklog", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.fromMaintain !== void 0 && func0.call(data2, "fromMaintain")) {
      if (!validate54(data2.fromMaintain, { instancePath: instancePath + "/fromMaintain", parentData: data2, parentDataProperty: "fromMaintain", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.fromImprove !== void 0 && func0.call(data2, "fromImprove")) {
      if (!validate54(data2.fromImprove, { instancePath: instancePath + "/fromImprove", parentData: data2, parentDataProperty: "fromImprove", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.uncapped !== void 0 && func0.call(data2, "uncapped")) {
      if (!validate54(data2.uncapped, { instancePath: instancePath + "/uncapped", parentData: data2, parentDataProperty: "uncapped", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.hooksOk !== void 0 && func0.call(data2, "hooksOk")) {
      if (!validate54(data2.hooksOk, { instancePath: instancePath + "/hooksOk", parentData: data2, parentDataProperty: "hooksOk", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.model !== void 0 && func0.call(data2, "model")) {
      if (!validate54(data2.model, { instancePath: instancePath + "/model", parentData: data2, parentDataProperty: "model", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.effort !== void 0 && func0.call(data2, "effort")) {
      if (!validate54(data2.effort, { instancePath: instancePath + "/effort", parentData: data2, parentDataProperty: "effort", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.vendor !== void 0 && func0.call(data2, "vendor")) {
      if (!validate54(data2.vendor, { instancePath: instancePath + "/vendor", parentData: data2, parentDataProperty: "vendor", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data2.risk !== void 0 && func0.call(data2, "risk")) {
      if (!validate54(data2.risk, { instancePath: instancePath + "/risk", parentData: data2, parentDataProperty: "risk", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate53.errors = vErrors;
  return errors === 0;
}
var pattern7 = new RegExp("^(?!\\/\\/|custom-)", "u");
var pattern8 = new RegExp("^custom-", "u");
var pattern15 = new RegExp("^(?=.*\\S)[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,200}$", "u");
var pattern17 = new RegExp("^(?=.{1,200}$)(?![-!])[^\\s\\\\/$`'\"{}[\\]()=\\p{Cc}\\p{Cf}]+(?: (?!-)[^\\s\\\\$`'\"{}[\\]()\\p{Cc}\\p{Cf}]+)*$", "u");
var pattern18 = new RegExp("^(?=.{1,200}$)--?[^\\s=\\p{Cc}\\p{Cf}-][^\\s=\\p{Cc}\\p{Cf}]*(?:=[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]*)?$", "u");
var pattern19 = new RegExp("^(?=.{1,200}$)(?:~?\\/)?(?![/~!])(?!(?:.*\\/)?\\.{1,2}(?:\\/|$))(?!.*\\/(?:\\/|$))[^\\\\{}\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+$", "u");
var pattern24 = new RegExp("^[\\w.-]{1,128}(?:\\/[\\w.-]{1,128})?$", "u");
var pattern12 = new RegExp("^(?=.*\\S)[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,500}$", "u");
function validate77(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 === "string") {
    if (!pattern12.test(data2)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate77.errors = vErrors;
  return errors === 0;
}
var pattern21 = new RegExp("^(?=[^]*\\S)[^\\0]{1,1000}$", "u");
function validate81(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 === "string") {
    if (!pattern21.test(data2)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate81.errors = vErrors;
  return errors === 0;
}
function validate80(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data2)) {
    if (data2.length > 20) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    if (data2.length < 1) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    const len0 = data2.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data2[i0];
      const _errs2 = errors;
      let valid2 = false;
      const _errs3 = errors;
      if (!validate81(data0, { instancePath: instancePath + "/" + i0, parentData: data2, parentDataProperty: i0, rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate81.errors);
        errors = vErrors.length;
      }
      var _valid0 = _errs3 === errors;
      valid2 = valid2 || _valid0;
      if (!valid2) {
        const _errs4 = errors;
        if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
          if (data0.path === void 0 || !func0.call(data0, "path")) {
            const err2 = { instancePath: instancePath + "/" + i0, params: { missingProperty: "path" } };
            vErrors = joined2(vErrors, [err2]);
            errors++;
          }
          for (const key0 of Object.keys(data0)) {
            if (!(key0 === "path" || pattern3.test(key0))) {
              const err3 = { instancePath: instancePath + "/" + i0, params: { additionalProperty: key0 } };
              vErrors = joined2(vErrors, [err3]);
              errors++;
            }
          }
          if (data0.path !== void 0 && func0.call(data0, "path")) {
            if (!validate81(data0.path, { instancePath: instancePath + "/" + i0 + "/path", parentData: data0, parentDataProperty: "path", rootData, dynamicAnchors })) {
              vErrors = joined2(vErrors, validate81.errors);
              errors = vErrors.length;
            }
          }
        } else {
          const err4 = { instancePath: instancePath + "/" + i0, params: {} };
          vErrors = joined2(vErrors, [err4]);
          errors++;
        }
        var _valid0 = _errs4 === errors;
        valid2 = valid2 || _valid0;
      }
      if (!valid2) {
        const err5 = { instancePath: instancePath + "/" + i0, params: {} };
        vErrors = joined2(vErrors, [err5]);
        errors++;
      } else {
        errors = _errs2;
        if (vErrors !== null) {
          if (_errs2) {
            vErrors.length = _errs2;
          } else {
            vErrors = null;
          }
        }
      }
    }
  } else {
    const err6 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err6]);
    errors++;
  }
  validate80.errors = vErrors;
  return errors === 0;
}
var pattern28 = new RegExp("^(?=.{1,200}$)[\\w$-]+(?:\\.[\\w$-]+)*$", "u");
function validate86(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data2)) {
    if (data2.length > 20) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    if (data2.length < 1) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    const len0 = data2.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data2[i0];
      if (typeof data0 === "string") {
        if (!pattern28.test(data0)) {
          const err2 = { instancePath: instancePath + "/" + i0, params: {} };
          vErrors = joined2(vErrors, [err2]);
          errors++;
        }
      } else {
        const err3 = { instancePath: instancePath + "/" + i0, params: {} };
        vErrors = joined2(vErrors, [err3]);
        errors++;
      }
    }
  } else {
    const err4 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err4]);
    errors++;
  }
  validate86.errors = vErrors;
  return errors === 0;
}
function validate76(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "rules" || key0 === "tools" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.rules !== void 0 && func0.call(data2, "rules")) {
      let data0 = data2.rules;
      if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
        for (const key1 of Object.keys(data0)) {
          if (!(pattern3.test(key1) || pattern7.test(key1) || pattern8.test(key1))) {
            const err1 = { instancePath: instancePath + "/rules", params: { additionalProperty: key1 } };
            vErrors = joined2(vErrors, [err1]);
            errors++;
          }
        }
        for (const key3 of Object.keys(data0)) {
          if (pattern7.test(key3)) {
            let data1 = data0[key3];
            if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
              for (const key4 of Object.keys(data1)) {
                if (!(key4 === "enabled" || key4 === "action" || key4 === "reason" || pattern3.test(key4))) {
                  const err2 = { instancePath: instancePath + "/rules/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { additionalProperty: key4 } };
                  vErrors = joined2(vErrors, [err2]);
                  errors++;
                }
              }
              if (data1.enabled !== void 0 && func0.call(data1, "enabled")) {
                if (typeof data1.enabled !== "boolean") {
                  const err3 = { instancePath: instancePath + "/rules/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/enabled", params: {} };
                  vErrors = joined2(vErrors, [err3]);
                  errors++;
                }
              }
              if (data1.action !== void 0 && func0.call(data1, "action")) {
                let data3 = data1.action;
                if (!(data3 === "refuse" || data3 === "ask" || data3 === "allow")) {
                  const err4 = { instancePath: instancePath + "/rules/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/action", params: {} };
                  vErrors = joined2(vErrors, [err4]);
                  errors++;
                }
              }
              if (data1.reason !== void 0 && func0.call(data1, "reason")) {
                if (!validate77(data1.reason, { instancePath: instancePath + "/rules/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/reason", parentData: data1, parentDataProperty: "reason", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate77.errors);
                  errors = vErrors.length;
                }
              }
            } else {
              const err5 = { instancePath: instancePath + "/rules/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: {} };
              vErrors = joined2(vErrors, [err5]);
              errors++;
            }
          }
        }
        for (const key5 of Object.keys(data0)) {
          if (pattern8.test(key5)) {
            let data5 = data0[key5];
            if (data5 && typeof data5 == "object" && !Array.isArray(data5)) {
              for (const key6 of Object.keys(data5)) {
                if (!(key6 === "enabled" || key6 === "description" || key6 === "match" || key6 === "action" || key6 === "reason" || key6 === "examples" || pattern3.test(key6))) {
                  const err6 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1"), params: { additionalProperty: key6 } };
                  vErrors = joined2(vErrors, [err6]);
                  errors++;
                }
              }
              if (data5.enabled !== void 0 && func0.call(data5, "enabled")) {
                if (typeof data5.enabled !== "boolean") {
                  const err7 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/enabled", params: {} };
                  vErrors = joined2(vErrors, [err7]);
                  errors++;
                }
              }
              if (data5.description !== void 0 && func0.call(data5, "description")) {
                let data7 = data5.description;
                if (typeof data7 === "string") {
                  if (!pattern15.test(data7)) {
                    const err8 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/description", params: {} };
                    vErrors = joined2(vErrors, [err8]);
                    errors++;
                  }
                } else {
                  const err9 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/description", params: {} };
                  vErrors = joined2(vErrors, [err9]);
                  errors++;
                }
              }
              if (data5.match !== void 0 && func0.call(data5, "match")) {
                let data8 = data5.match;
                if (Array.isArray(data8)) {
                  if (data8.length > 50) {
                    const err10 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/match", params: {} };
                    vErrors = joined2(vErrors, [err10]);
                    errors++;
                  }
                  if (data8.length < 1) {
                    const err11 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/match", params: {} };
                    vErrors = joined2(vErrors, [err11]);
                    errors++;
                  }
                  const len0 = data8.length;
                  for (let i0 = 0; i0 < len0; i0++) {
                    let data9 = data8[i0];
                    if (data9 && typeof data9 == "object" && !Array.isArray(data9)) {
                      for (const key7 of Object.keys(data9)) {
                        if (!(key7 === "command" || key7 === "option" || key7 === "path" || pattern3.test(key7))) {
                          const err12 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/match/" + i0, params: { additionalProperty: key7 } };
                          vErrors = joined2(vErrors, [err12]);
                          errors++;
                        }
                      }
                      if (data9.command !== void 0 && func0.call(data9, "command")) {
                        let data10 = data9.command;
                        if (typeof data10 === "string") {
                          if (!pattern17.test(data10)) {
                            const err13 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/match/" + i0 + "/command", params: {} };
                            vErrors = joined2(vErrors, [err13]);
                            errors++;
                          }
                        } else {
                          const err14 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/match/" + i0 + "/command", params: {} };
                          vErrors = joined2(vErrors, [err14]);
                          errors++;
                        }
                      }
                      if (data9.option !== void 0 && func0.call(data9, "option")) {
                        let data11 = data9.option;
                        if (typeof data11 === "string") {
                          if (!pattern18.test(data11)) {
                            const err15 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/match/" + i0 + "/option", params: {} };
                            vErrors = joined2(vErrors, [err15]);
                            errors++;
                          }
                        } else {
                          const err16 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/match/" + i0 + "/option", params: {} };
                          vErrors = joined2(vErrors, [err16]);
                          errors++;
                        }
                      }
                      if (data9.path !== void 0 && func0.call(data9, "path")) {
                        let data12 = data9.path;
                        if (typeof data12 === "string") {
                          if (!pattern19.test(data12)) {
                            const err17 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/match/" + i0 + "/path", params: {} };
                            vErrors = joined2(vErrors, [err17]);
                            errors++;
                          }
                        } else {
                          const err18 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/match/" + i0 + "/path", params: {} };
                          vErrors = joined2(vErrors, [err18]);
                          errors++;
                        }
                      }
                    } else {
                      const err19 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/match/" + i0, params: {} };
                      vErrors = joined2(vErrors, [err19]);
                      errors++;
                    }
                  }
                } else {
                  const err20 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/match", params: {} };
                  vErrors = joined2(vErrors, [err20]);
                  errors++;
                }
              }
              if (data5.action !== void 0 && func0.call(data5, "action")) {
                let data13 = data5.action;
                if (!(data13 === "refuse" || data13 === "ask")) {
                  const err21 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/action", params: {} };
                  vErrors = joined2(vErrors, [err21]);
                  errors++;
                }
              }
              if (data5.reason !== void 0 && func0.call(data5, "reason")) {
                if (!validate77(data5.reason, { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/reason", parentData: data5, parentDataProperty: "reason", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate77.errors);
                  errors = vErrors.length;
                }
              }
              if (data5.examples !== void 0 && func0.call(data5, "examples")) {
                let data15 = data5.examples;
                if (data15 && typeof data15 == "object" && !Array.isArray(data15)) {
                  if (data15.refused === void 0 || !func0.call(data15, "refused")) {
                    const err22 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/examples", params: { missingProperty: "refused" } };
                    vErrors = joined2(vErrors, [err22]);
                    errors++;
                  }
                  if (data15.passes === void 0 || !func0.call(data15, "passes")) {
                    const err23 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/examples", params: { missingProperty: "passes" } };
                    vErrors = joined2(vErrors, [err23]);
                    errors++;
                  }
                  for (const key8 of Object.keys(data15)) {
                    if (!(key8 === "refused" || key8 === "passes" || pattern3.test(key8))) {
                      const err24 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/examples", params: { additionalProperty: key8 } };
                      vErrors = joined2(vErrors, [err24]);
                      errors++;
                    }
                  }
                  if (data15.refused !== void 0 && func0.call(data15, "refused")) {
                    if (!validate80(data15.refused, { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/examples/refused", parentData: data15, parentDataProperty: "refused", rootData, dynamicAnchors })) {
                      vErrors = joined2(vErrors, validate80.errors);
                      errors = vErrors.length;
                    }
                  }
                  if (data15.passes !== void 0 && func0.call(data15, "passes")) {
                    if (!validate80(data15.passes, { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/examples/passes", parentData: data15, parentDataProperty: "passes", rootData, dynamicAnchors })) {
                      vErrors = joined2(vErrors, validate80.errors);
                      errors = vErrors.length;
                    }
                  }
                } else {
                  const err25 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/examples", params: {} };
                  vErrors = joined2(vErrors, [err25]);
                  errors++;
                }
              }
            } else {
              const err26 = { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1"), params: {} };
              vErrors = joined2(vErrors, [err26]);
              errors++;
            }
          }
        }
      } else {
        const err27 = { instancePath: instancePath + "/rules", params: {} };
        vErrors = joined2(vErrors, [err27]);
        errors++;
      }
    }
    if (data2.tools !== void 0 && func0.call(data2, "tools")) {
      let data18 = data2.tools;
      if (data18 && typeof data18 == "object" && !Array.isArray(data18)) {
        for (const key9 of Object.keys(data18)) {
          if (!(pattern3.test(key9) || pattern24.test(key9))) {
            const err28 = { instancePath: instancePath + "/tools", params: { additionalProperty: key9 } };
            vErrors = joined2(vErrors, [err28]);
            errors++;
          }
        }
        for (const key11 of Object.keys(data18)) {
          if (pattern24.test(key11)) {
            let data19 = data18[key11];
            if (data19 && typeof data19 == "object" && !Array.isArray(data19)) {
              for (const key12 of Object.keys(data19)) {
                if (!(key12 === "command" || key12 === "folder" || key12 === "path" || key12 === "reads" || pattern3.test(key12))) {
                  const err29 = { instancePath: instancePath + "/tools/" + key11.replace(/~/g, "~0").replace(/\//g, "~1"), params: { additionalProperty: key12 } };
                  vErrors = joined2(vErrors, [err29]);
                  errors++;
                }
              }
              if (data19.command !== void 0 && func0.call(data19, "command")) {
                if (!validate86(data19.command, { instancePath: instancePath + "/tools/" + key11.replace(/~/g, "~0").replace(/\//g, "~1") + "/command", parentData: data19, parentDataProperty: "command", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate86.errors);
                  errors = vErrors.length;
                }
              }
              if (data19.folder !== void 0 && func0.call(data19, "folder")) {
                if (!validate86(data19.folder, { instancePath: instancePath + "/tools/" + key11.replace(/~/g, "~0").replace(/\//g, "~1") + "/folder", parentData: data19, parentDataProperty: "folder", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate86.errors);
                  errors = vErrors.length;
                }
              }
              if (data19.path !== void 0 && func0.call(data19, "path")) {
                if (!validate86(data19.path, { instancePath: instancePath + "/tools/" + key11.replace(/~/g, "~0").replace(/\//g, "~1") + "/path", parentData: data19, parentDataProperty: "path", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate86.errors);
                  errors = vErrors.length;
                }
              }
              if (data19.reads !== void 0 && func0.call(data19, "reads")) {
                if (typeof data19.reads !== "boolean") {
                  const err30 = { instancePath: instancePath + "/tools/" + key11.replace(/~/g, "~0").replace(/\//g, "~1") + "/reads", params: {} };
                  vErrors = joined2(vErrors, [err30]);
                  errors++;
                }
              }
            } else {
              const err31 = { instancePath: instancePath + "/tools/" + key11.replace(/~/g, "~0").replace(/\//g, "~1"), params: {} };
              vErrors = joined2(vErrors, [err31]);
              errors++;
            }
          }
        }
      } else {
        const err32 = { instancePath: instancePath + "/tools", params: {} };
        vErrors = joined2(vErrors, [err32]);
        errors++;
      }
    }
  } else {
    const err33 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err33]);
    errors++;
  }
  validate76.errors = vErrors;
  return errors === 0;
}
var pattern29 = new RegExp("^[A-Za-z0-9_][A-Za-z0-9._-]*\\.ya?ml$", "u");
function validate90(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data2)) {
    const len0 = data2.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data2[i0];
      if (typeof data0 === "string") {
        if (!pattern29.test(data0)) {
          const err0 = { instancePath: instancePath + "/" + i0, params: {} };
          vErrors = joined2(vErrors, [err0]);
          errors++;
        }
      } else {
        const err1 = { instancePath: instancePath + "/" + i0, params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
  } else {
    const err2 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err2]);
    errors++;
  }
  validate90.errors = vErrors;
  return errors === 0;
}
function validate91(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "folder" || key0 === "scripts" || key0 === "mishaps" || key0 === "context" || key0 === "issues" || key0 === "otel" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.scripts !== void 0 && func0.call(data2, "scripts")) {
      if (typeof data2.scripts !== "boolean") {
        const err1 = { instancePath: instancePath + "/scripts", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data2.mishaps !== void 0 && func0.call(data2, "mishaps")) {
      if (typeof data2.mishaps !== "boolean") {
        const err2 = { instancePath: instancePath + "/mishaps", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data2.context !== void 0 && func0.call(data2, "context")) {
      if (typeof data2.context !== "boolean") {
        const err3 = { instancePath: instancePath + "/context", params: {} };
        vErrors = joined2(vErrors, [err3]);
        errors++;
      }
    }
    if (data2.issues !== void 0 && func0.call(data2, "issues")) {
      if (typeof data2.issues !== "boolean") {
        const err4 = { instancePath: instancePath + "/issues", params: {} };
        vErrors = joined2(vErrors, [err4]);
        errors++;
      }
    }
    if (data2.otel !== void 0 && func0.call(data2, "otel")) {
      if (typeof data2.otel !== "boolean") {
        const err5 = { instancePath: instancePath + "/otel", params: {} };
        vErrors = joined2(vErrors, [err5]);
        errors++;
      }
    }
  } else {
    const err6 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err6]);
    errors++;
  }
  validate91.errors = vErrors;
  return errors === 0;
}
var pattern33 = new RegExp("^(?!.*\\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\\/(?!\\.\\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,20}$", "u");
function validate93(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data2 == "number" && (!(data2 % 1) && !isNaN(data2)) && isFinite(data2))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data2 == "number" && isFinite(data2)) {
    if (data2 > 9007199254740991 || isNaN(data2)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data2 < 1 || isNaN(data2)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate93.errors = vErrors;
  return errors === 0;
}
var pattern34 = new RegExp("^([01]\\d|2[0-3]):([0-5]\\d)-([01]\\d|2[0-3]):([0-5]\\d)$", "u");
function validate95(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 === "string") {
    if (!pattern34.test(data2)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate95.errors = vErrors;
  return errors === 0;
}
var emptyObj0 = /* @__PURE__ */ Object.create(null);
function validate92(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "unusedFenceDays" || key0 === "auto" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.unusedFenceDays !== void 0 && func0.call(data2, "unusedFenceDays")) {
      let data0 = data2.unusedFenceDays;
      if (!(typeof data0 == "number" && (!(data0 % 1) && !isNaN(data0)) && isFinite(data0))) {
        const err1 = { instancePath: instancePath + "/unusedFenceDays", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
      if (typeof data0 == "number" && isFinite(data0)) {
        if (data0 > 365 || isNaN(data0)) {
          const err2 = { instancePath: instancePath + "/unusedFenceDays", params: {} };
          vErrors = joined2(vErrors, [err2]);
          errors++;
        }
        if (data0 < 1 || isNaN(data0)) {
          const err3 = { instancePath: instancePath + "/unusedFenceDays", params: {} };
          vErrors = joined2(vErrors, [err3]);
          errors++;
        }
      }
    }
    if (data2.auto !== void 0 && func0.call(data2, "auto")) {
      let data1 = data2.auto;
      if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
        if (data1.tokensPerWeek === void 0 || !func0.call(data1, "tokensPerWeek")) {
          const err4 = { instancePath: instancePath + "/auto", params: { missingProperty: "tokensPerWeek" } };
          vErrors = joined2(vErrors, [err4]);
          errors++;
        }
        for (const key1 of Object.keys(data1)) {
          if (!(key1 === "tokensPerWeek" || key1 === "actions" || key1 === "repos" || key1 === "hours" || pattern3.test(key1))) {
            const err5 = { instancePath: instancePath + "/auto", params: { additionalProperty: key1 } };
            vErrors = joined2(vErrors, [err5]);
            errors++;
          }
        }
        if (data1.tokensPerWeek !== void 0 && func0.call(data1, "tokensPerWeek")) {
          if (!validate93(data1.tokensPerWeek, { instancePath: instancePath + "/auto/tokensPerWeek", parentData: data1, parentDataProperty: "tokensPerWeek", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate93.errors);
            errors = vErrors.length;
          }
        }
        if (data1.actions !== void 0 && func0.call(data1, "actions")) {
          let data3 = data1.actions;
          if (Array.isArray(data3)) {
            if (data3.length > 2) {
              const err6 = { instancePath: instancePath + "/auto/actions", params: {} };
              vErrors = joined2(vErrors, [err6]);
              errors++;
            }
            if (data3.length < 1) {
              const err7 = { instancePath: instancePath + "/auto/actions", params: {} };
              vErrors = joined2(vErrors, [err7]);
              errors++;
            }
            const len0 = data3.length;
            for (let i0 = 0; i0 < len0; i0++) {
              let data4 = data3[i0];
              if (typeof data4 !== "string") {
                const err8 = { instancePath: instancePath + "/auto/actions/" + i0, params: {} };
                vErrors = joined2(vErrors, [err8]);
                errors++;
              }
              if (!(data4 === "score" || data4 === "causes")) {
                const err9 = { instancePath: instancePath + "/auto/actions/" + i0, params: {} };
                vErrors = joined2(vErrors, [err9]);
                errors++;
              }
            }
            let i1 = data3.length;
            if (i1 > 1) {
              const indices0 = Object.create(emptyObj0);
              for (; i1--; ) {
                let item0 = data3[i1];
                if (typeof item0 !== "string") {
                  continue;
                }
                if (typeof indices0[item0] == "number") {
                  const err10 = { instancePath: instancePath + "/auto/actions", params: {} };
                  vErrors = joined2(vErrors, [err10]);
                  errors++;
                  break;
                }
                indices0[item0] = i1;
              }
            }
          } else {
            const err11 = { instancePath: instancePath + "/auto/actions", params: {} };
            vErrors = joined2(vErrors, [err11]);
            errors++;
          }
        }
        if (data1.repos !== void 0 && func0.call(data1, "repos")) {
          let data5 = data1.repos;
          if (Array.isArray(data5)) {
            if (data5.length < 1) {
              const err12 = { instancePath: instancePath + "/auto/repos", params: {} };
              vErrors = joined2(vErrors, [err12]);
              errors++;
            }
            const len1 = data5.length;
            for (let i2 = 0; i2 < len1; i2++) {
              let data6 = data5[i2];
              if (typeof data6 === "string") {
                if (!pattern33.test(data6)) {
                  const err13 = { instancePath: instancePath + "/auto/repos/" + i2, params: {} };
                  vErrors = joined2(vErrors, [err13]);
                  errors++;
                }
              } else {
                const err14 = { instancePath: instancePath + "/auto/repos/" + i2, params: {} };
                vErrors = joined2(vErrors, [err14]);
                errors++;
              }
            }
            let i3 = data5.length;
            if (i3 > 1) {
              const indices1 = Object.create(emptyObj0);
              for (; i3--; ) {
                let item1 = data5[i3];
                if (typeof item1 !== "string") {
                  continue;
                }
                if (typeof indices1[item1] == "number") {
                  const err15 = { instancePath: instancePath + "/auto/repos", params: {} };
                  vErrors = joined2(vErrors, [err15]);
                  errors++;
                  break;
                }
                indices1[item1] = i3;
              }
            }
          } else {
            const err16 = { instancePath: instancePath + "/auto/repos", params: {} };
            vErrors = joined2(vErrors, [err16]);
            errors++;
          }
        }
        if (data1.hours !== void 0 && func0.call(data1, "hours")) {
          if (!validate95(data1.hours, { instancePath: instancePath + "/auto/hours", parentData: data1, parentDataProperty: "hours", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate95.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err17 = { instancePath: instancePath + "/auto", params: {} };
        vErrors = joined2(vErrors, [err17]);
        errors++;
      }
    }
  } else {
    const err18 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err18]);
    errors++;
  }
  validate92.errors = vErrors;
  return errors === 0;
}
var pattern36 = new RegExp("[^]", "u");
function validate97(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "sample" || key0 === "scorers" || key0 === "off" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.sample !== void 0 && func0.call(data2, "sample")) {
      let data0 = data2.sample;
      if (!(typeof data0 == "number" && (!(data0 % 1) && !isNaN(data0)) && isFinite(data0))) {
        const err1 = { instancePath: instancePath + "/sample", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
      if (typeof data0 == "number" && isFinite(data0)) {
        if (data0 > 100 || isNaN(data0)) {
          const err2 = { instancePath: instancePath + "/sample", params: {} };
          vErrors = joined2(vErrors, [err2]);
          errors++;
        }
        if (data0 < 0 || isNaN(data0)) {
          const err3 = { instancePath: instancePath + "/sample", params: {} };
          vErrors = joined2(vErrors, [err3]);
          errors++;
        }
      }
    }
    if (data2.scorers !== void 0 && func0.call(data2, "scorers")) {
      let data1 = data2.scorers;
      if (Array.isArray(data1)) {
        if (data1.length < 1) {
          const err4 = { instancePath: instancePath + "/scorers", params: {} };
          vErrors = joined2(vErrors, [err4]);
          errors++;
        }
        const len0 = data1.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data22 = data1[i0];
          if (typeof data22 === "string") {
            if (!pattern36.test(data22)) {
              const err5 = { instancePath: instancePath + "/scorers/" + i0, params: {} };
              vErrors = joined2(vErrors, [err5]);
              errors++;
            }
          } else {
            const err6 = { instancePath: instancePath + "/scorers/" + i0, params: {} };
            vErrors = joined2(vErrors, [err6]);
            errors++;
          }
        }
        let i1 = data1.length;
        if (i1 > 1) {
          const indices0 = Object.create(emptyObj0);
          for (; i1--; ) {
            let item0 = data1[i1];
            if (typeof item0 !== "string") {
              continue;
            }
            if (typeof indices0[item0] == "number") {
              const err7 = { instancePath: instancePath + "/scorers", params: {} };
              vErrors = joined2(vErrors, [err7]);
              errors++;
              break;
            }
            indices0[item0] = i1;
          }
        }
      } else {
        const err8 = { instancePath: instancePath + "/scorers", params: {} };
        vErrors = joined2(vErrors, [err8]);
        errors++;
      }
    }
    if (data2.off !== void 0 && func0.call(data2, "off")) {
      let data3 = data2.off;
      if (Array.isArray(data3)) {
        const len1 = data3.length;
        for (let i2 = 0; i2 < len1; i2++) {
          let data4 = data3[i2];
          if (typeof data4 === "string") {
            if (!pattern36.test(data4)) {
              const err9 = { instancePath: instancePath + "/off/" + i2, params: {} };
              vErrors = joined2(vErrors, [err9]);
              errors++;
            }
          } else {
            const err10 = { instancePath: instancePath + "/off/" + i2, params: {} };
            vErrors = joined2(vErrors, [err10]);
            errors++;
          }
        }
        let i3 = data3.length;
        if (i3 > 1) {
          const indices1 = Object.create(emptyObj0);
          for (; i3--; ) {
            let item1 = data3[i3];
            if (typeof item1 !== "string") {
              continue;
            }
            if (typeof indices1[item1] == "number") {
              const err11 = { instancePath: instancePath + "/off", params: {} };
              vErrors = joined2(vErrors, [err11]);
              errors++;
              break;
            }
            indices1[item1] = i3;
          }
        }
      } else {
        const err12 = { instancePath: instancePath + "/off", params: {} };
        vErrors = joined2(vErrors, [err12]);
        errors++;
      }
    }
  } else {
    const err13 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err13]);
    errors++;
  }
  validate97.errors = vErrors;
  return errors === 0;
}
var pattern39 = new RegExp("^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$", "u");
function validate99(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data2 == "number" && (!(data2 % 1) && !isNaN(data2)) && isFinite(data2))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data2 == "number" && isFinite(data2)) {
    if (data2 > 99 || isNaN(data2)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data2 < 1 || isNaN(data2)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate99.errors = vErrors;
  return errors === 0;
}
function validate102(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data2 == "number" && (!(data2 % 1) && !isNaN(data2)) && isFinite(data2))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data2 == "number" && isFinite(data2)) {
    if (data2 > 1e3 || isNaN(data2)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data2 < 0 || isNaN(data2)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate102.errors = vErrors;
  return errors === 0;
}
function validate104(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data2 == "number" && (!(data2 % 1) && !isNaN(data2)) && isFinite(data2))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data2 == "number" && isFinite(data2)) {
    if (data2 > 1e3 || isNaN(data2)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data2 < 1 || isNaN(data2)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate104.errors = vErrors;
  return errors === 0;
}
function validate98(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "suites" || key0 === "k" || key0 === "maxTokens" || key0 === "retainTrials" || key0 === "regression" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.suites !== void 0 && func0.call(data2, "suites")) {
      let data0 = data2.suites;
      if (Array.isArray(data0)) {
        if (data0.length < 1) {
          const err1 = { instancePath: instancePath + "/suites", params: {} };
          vErrors = joined2(vErrors, [err1]);
          errors++;
        }
        const len0 = data0.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data1 = data0[i0];
          if (typeof data1 === "string") {
            if (!pattern39.test(data1)) {
              const err2 = { instancePath: instancePath + "/suites/" + i0, params: {} };
              vErrors = joined2(vErrors, [err2]);
              errors++;
            }
          } else {
            const err3 = { instancePath: instancePath + "/suites/" + i0, params: {} };
            vErrors = joined2(vErrors, [err3]);
            errors++;
          }
        }
        let i1 = data0.length;
        if (i1 > 1) {
          const indices0 = Object.create(emptyObj0);
          for (; i1--; ) {
            let item0 = data0[i1];
            if (typeof item0 !== "string") {
              continue;
            }
            if (typeof indices0[item0] == "number") {
              const err4 = { instancePath: instancePath + "/suites", params: {} };
              vErrors = joined2(vErrors, [err4]);
              errors++;
              break;
            }
            indices0[item0] = i1;
          }
        }
      } else {
        const err5 = { instancePath: instancePath + "/suites", params: {} };
        vErrors = joined2(vErrors, [err5]);
        errors++;
      }
    }
    if (data2.k !== void 0 && func0.call(data2, "k")) {
      if (!validate99(data2.k, { instancePath: instancePath + "/k", parentData: data2, parentDataProperty: "k", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate99.errors);
        errors = vErrors.length;
      }
    }
    if (data2.maxTokens !== void 0 && func0.call(data2, "maxTokens")) {
      if (!validate93(data2.maxTokens, { instancePath: instancePath + "/maxTokens", parentData: data2, parentDataProperty: "maxTokens", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate93.errors);
        errors = vErrors.length;
      }
    }
    if (data2.retainTrials !== void 0 && func0.call(data2, "retainTrials")) {
      if (!validate102(data2.retainTrials, { instancePath: instancePath + "/retainTrials", parentData: data2, parentDataProperty: "retainTrials", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate102.errors);
        errors = vErrors.length;
      }
    }
    if (data2.regression !== void 0 && func0.call(data2, "regression")) {
      if (!validate104(data2.regression, { instancePath: instancePath + "/regression", parentData: data2, parentDataProperty: "regression", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate104.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err6 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err6]);
    errors++;
  }
  validate98.errors = vErrors;
  return errors === 0;
}
var pattern40 = new RegExp("^(?!\\/)(?!(?:.*\\/)?\\.{1,2}(?:\\/|$))(?!.*\\/\\/)[^*?\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+$", "u");
function validate106(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 === "string") {
    if (!pattern40.test(data2)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate106.errors = vErrors;
  return errors === 0;
}
function validate107(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data2 === "full" || data2 === "summary")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate107.errors = vErrors;
  return errors === 0;
}
function validate108(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "target" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.target !== void 0 && func0.call(data2, "target")) {
      let data0 = data2.target;
      if (!(data0 === "off" || data0 === "repo")) {
        const err1 = { instancePath: instancePath + "/target", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
  } else {
    const err2 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err2]);
    errors++;
  }
  validate108.errors = vErrors;
  return errors === 0;
}
function validate110(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 === "string") {
    if (!pattern40.test(data2)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate110.errors = vErrors;
  return errors === 0;
}
function validate109(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data2)) {
    const len0 = data2.length;
    for (let i0 = 0; i0 < len0; i0++) {
      if (!validate110(data2[i0], { instancePath: instancePath + "/" + i0, parentData: data2, parentDataProperty: i0, rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate110.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate109.errors = vErrors;
  return errors === 0;
}
function validate114(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data2)) {
    const len0 = data2.length;
    for (let i0 = 0; i0 < len0; i0++) {
      if (!validate110(data2[i0], { instancePath: instancePath + "/" + i0, parentData: data2, parentDataProperty: i0, rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate110.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate114.errors = vErrors;
  return errors === 0;
}
function validate113(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "allow" || key0 === "block" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.allow !== void 0 && func0.call(data2, "allow")) {
      if (!validate114(data2.allow, { instancePath: instancePath + "/allow", parentData: data2, parentDataProperty: "allow", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate114.errors);
        errors = vErrors.length;
      }
    }
    if (data2.block !== void 0 && func0.call(data2, "block")) {
      if (!validate114(data2.block, { instancePath: instancePath + "/block", parentData: data2, parentDataProperty: "block", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate114.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate113.errors = vErrors;
  return errors === 0;
}
function validate112(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "ciPaths" || key0 === "hookPaths" || key0 === "gatePaths" || key0 === "trustPaths" || key0 === "providerPaths" || key0 === "supplyChainPaths" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.ciPaths !== void 0 && func0.call(data2, "ciPaths")) {
      if (!validate113(data2.ciPaths, { instancePath: instancePath + "/ciPaths", parentData: data2, parentDataProperty: "ciPaths", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate113.errors);
        errors = vErrors.length;
      }
    }
    if (data2.hookPaths !== void 0 && func0.call(data2, "hookPaths")) {
      if (!validate113(data2.hookPaths, { instancePath: instancePath + "/hookPaths", parentData: data2, parentDataProperty: "hookPaths", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate113.errors);
        errors = vErrors.length;
      }
    }
    if (data2.gatePaths !== void 0 && func0.call(data2, "gatePaths")) {
      if (!validate113(data2.gatePaths, { instancePath: instancePath + "/gatePaths", parentData: data2, parentDataProperty: "gatePaths", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate113.errors);
        errors = vErrors.length;
      }
    }
    if (data2.trustPaths !== void 0 && func0.call(data2, "trustPaths")) {
      if (!validate113(data2.trustPaths, { instancePath: instancePath + "/trustPaths", parentData: data2, parentDataProperty: "trustPaths", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate113.errors);
        errors = vErrors.length;
      }
    }
    if (data2.providerPaths !== void 0 && func0.call(data2, "providerPaths")) {
      if (!validate113(data2.providerPaths, { instancePath: instancePath + "/providerPaths", parentData: data2, parentDataProperty: "providerPaths", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate113.errors);
        errors = vErrors.length;
      }
    }
    if (data2.supplyChainPaths !== void 0 && func0.call(data2, "supplyChainPaths")) {
      if (!validate113(data2.supplyChainPaths, { instancePath: instancePath + "/supplyChainPaths", parentData: data2, parentDataProperty: "supplyChainPaths", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate113.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate112.errors = vErrors;
  return errors === 0;
}
var pattern45 = new RegExp("^(?!\\/)(?!.*\\/$)(?!(?:.*\\/)?\\.{1,2}(?:\\/|$))(?!.*\\/\\/)[^\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+$", "u");
function validate124(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data2)) {
    const len0 = data2.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data2[i0];
      if (typeof data0 === "string") {
        if (!pattern45.test(data0)) {
          const err0 = { instancePath: instancePath + "/" + i0, params: {} };
          vErrors = joined2(vErrors, [err0]);
          errors++;
        }
      } else {
        const err1 = { instancePath: instancePath + "/" + i0, params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
  } else {
    const err2 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err2]);
    errors++;
  }
  validate124.errors = vErrors;
  return errors === 0;
}
function validate125(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data2)) {
    const len0 = data2.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data2[i0];
      if (typeof data0 === "string") {
        if (!pattern36.test(data0)) {
          const err0 = { instancePath: instancePath + "/" + i0, params: {} };
          vErrors = joined2(vErrors, [err0]);
          errors++;
        }
      } else {
        const err1 = { instancePath: instancePath + "/" + i0, params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
  } else {
    const err2 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err2]);
    errors++;
  }
  validate125.errors = vErrors;
  return errors === 0;
}
function validate127(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data2)) {
    const len0 = data2.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data2[i0];
      if (typeof data0 === "string") {
        if (!pattern36.test(data0)) {
          const err0 = { instancePath: instancePath + "/" + i0, params: {} };
          vErrors = joined2(vErrors, [err0]);
          errors++;
        }
      } else {
        const err1 = { instancePath: instancePath + "/" + i0, params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
  } else {
    const err2 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err2]);
    errors++;
  }
  validate127.errors = vErrors;
  return errors === 0;
}
function validate126(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "logins" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.logins !== void 0 && func0.call(data2, "logins")) {
      if (!validate127(data2.logins, { instancePath: instancePath + "/logins", parentData: data2, parentDataProperty: "logins", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate127.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate126.errors = vErrors;
  return errors === 0;
}
function validate129(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 !== "boolean") {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate129.errors = vErrors;
  return errors === 0;
}
function validate130(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 !== "boolean") {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate130.errors = vErrors;
  return errors === 0;
}
function validate131(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data2 == "number" && (!(data2 % 1) && !isNaN(data2)) && isFinite(data2))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data2 == "number" && isFinite(data2)) {
    if (data2 > 365 || isNaN(data2)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data2 < 0 || isNaN(data2)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate131.errors = vErrors;
  return errors === 0;
}
var schema52 = { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "signedCommits": { "type": "boolean" }, "linearHistory": { "type": "boolean" }, "mergeMethods": { "anyOf": [{ "enum": [false] }, { "type": "array", "minItems": 1, "items": { "enum": ["merge", "squash", "rebase"] } }] }, "requiredChecks": { "anyOf": [{ "enum": [false] }, { "$ref": "shared14" }] }, "upToDate": { "type": "boolean" }, "approvals": { "anyOf": [{ "enum": [false] }, { "type": "integer", "minimum": 1, "maximum": 10 }] }, "codeOwners": { "enum": [false] }, "lastPushApproval": { "enum": [false] }, "resolvedThreads": { "type": "boolean" }, "requiredReviewers": { "enum": [false] }, "commitPattern": { "$ref": "shared15" }, "branchPattern": { "$ref": "shared15" }, "pathLimits": { "anyOf": [{ "enum": [false] }, { "type": "object", "additionalProperties": false, "minProperties": 1, "properties": { "paths": { "$ref": "shared14" }, "extensions": { "$ref": "shared14" }, "maxPathLength": { "type": "integer", "minimum": 1, "maximum": 32767 }, "maxFileSize": { "type": "integer", "minimum": 1, "maximum": 1099511627776 } } }] } } };
function validate133(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data2)) {
    if (data2.length < 1) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    const len0 = data2.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data2[i0];
      if (typeof data0 === "string") {
        if (!pattern36.test(data0)) {
          const err1 = { instancePath: instancePath + "/" + i0, params: {} };
          vErrors = joined2(vErrors, [err1]);
          errors++;
        }
      } else {
        const err2 = { instancePath: instancePath + "/" + i0, params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
  } else {
    const err3 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err3]);
    errors++;
  }
  validate133.errors = vErrors;
  return errors === 0;
}
function validate135(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if (!(data2 === false)) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (Array.isArray(data2)) {
      if (data2.length < 1) {
        const err1 = { instancePath, params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
      const len0 = data2.length;
      for (let i0 = 0; i0 < len0; i0++) {
        let data0 = data2[i0];
        if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
          if (data0.operator === void 0 || !func0.call(data0, "operator")) {
            const err2 = { instancePath: instancePath + "/" + i0, params: { missingProperty: "operator" } };
            vErrors = joined2(vErrors, [err2]);
            errors++;
          }
          if (data0.pattern === void 0 || !func0.call(data0, "pattern")) {
            const err3 = { instancePath: instancePath + "/" + i0, params: { missingProperty: "pattern" } };
            vErrors = joined2(vErrors, [err3]);
            errors++;
          }
          for (const key0 of Object.keys(data0)) {
            if (!(key0 === "operator" || key0 === "pattern" || key0 === "negate")) {
              const err4 = { instancePath: instancePath + "/" + i0, params: { additionalProperty: key0 } };
              vErrors = joined2(vErrors, [err4]);
              errors++;
            }
          }
          if (data0.operator !== void 0 && func0.call(data0, "operator")) {
            let data1 = data0.operator;
            if (!(data1 === "starts_with" || data1 === "ends_with" || data1 === "contains" || data1 === "regex")) {
              const err5 = { instancePath: instancePath + "/" + i0 + "/operator", params: {} };
              vErrors = joined2(vErrors, [err5]);
              errors++;
            }
          }
          if (data0.pattern !== void 0 && func0.call(data0, "pattern")) {
            let data22 = data0.pattern;
            if (typeof data22 === "string") {
              if (!pattern36.test(data22)) {
                const err6 = { instancePath: instancePath + "/" + i0 + "/pattern", params: {} };
                vErrors = joined2(vErrors, [err6]);
                errors++;
              }
            } else {
              const err7 = { instancePath: instancePath + "/" + i0 + "/pattern", params: {} };
              vErrors = joined2(vErrors, [err7]);
              errors++;
            }
          }
          if (data0.negate !== void 0 && func0.call(data0, "negate")) {
            if (typeof data0.negate !== "boolean") {
              const err8 = { instancePath: instancePath + "/" + i0 + "/negate", params: {} };
              vErrors = joined2(vErrors, [err8]);
              errors++;
            }
          }
        } else {
          const err9 = { instancePath: instancePath + "/" + i0, params: {} };
          vErrors = joined2(vErrors, [err9]);
          errors++;
        }
      }
    } else {
      const err10 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err10]);
      errors++;
    }
    var _valid0 = _errs2 === errors;
    valid0 = valid0 || _valid0;
  }
  if (!valid0) {
    const err11 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err11]);
    errors++;
  } else {
    errors = _errs0;
    if (vErrors !== null) {
      if (_errs0) {
        vErrors.length = _errs0;
      } else {
        vErrors = null;
      }
    }
  }
  validate135.errors = vErrors;
  return errors === 0;
}
function validate132(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(func0.call(schema52.properties, key0) || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.signedCommits !== void 0 && func0.call(data2, "signedCommits")) {
      if (typeof data2.signedCommits !== "boolean") {
        const err1 = { instancePath: instancePath + "/signedCommits", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data2.linearHistory !== void 0 && func0.call(data2, "linearHistory")) {
      if (typeof data2.linearHistory !== "boolean") {
        const err2 = { instancePath: instancePath + "/linearHistory", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data2.mergeMethods !== void 0 && func0.call(data2, "mergeMethods")) {
      let data22 = data2.mergeMethods;
      const _errs7 = errors;
      let valid1 = false;
      const _errs8 = errors;
      if (!(data22 === false)) {
        const err3 = { instancePath: instancePath + "/mergeMethods", params: {} };
        vErrors = joined2(vErrors, [err3]);
        errors++;
      }
      var _valid0 = _errs8 === errors;
      valid1 = valid1 || _valid0;
      if (!valid1) {
        const _errs9 = errors;
        if (Array.isArray(data22)) {
          if (data22.length < 1) {
            const err4 = { instancePath: instancePath + "/mergeMethods", params: {} };
            vErrors = joined2(vErrors, [err4]);
            errors++;
          }
          const len0 = data22.length;
          for (let i0 = 0; i0 < len0; i0++) {
            let data3 = data22[i0];
            if (!(data3 === "merge" || data3 === "squash" || data3 === "rebase")) {
              const err5 = { instancePath: instancePath + "/mergeMethods/" + i0, params: {} };
              vErrors = joined2(vErrors, [err5]);
              errors++;
            }
          }
        } else {
          const err6 = { instancePath: instancePath + "/mergeMethods", params: {} };
          vErrors = joined2(vErrors, [err6]);
          errors++;
        }
        var _valid0 = _errs9 === errors;
        valid1 = valid1 || _valid0;
      }
      if (!valid1) {
        const err7 = { instancePath: instancePath + "/mergeMethods", params: {} };
        vErrors = joined2(vErrors, [err7]);
        errors++;
      } else {
        errors = _errs7;
        if (vErrors !== null) {
          if (_errs7) {
            vErrors.length = _errs7;
          } else {
            vErrors = null;
          }
        }
      }
    }
    if (data2.requiredChecks !== void 0 && func0.call(data2, "requiredChecks")) {
      let data4 = data2.requiredChecks;
      const _errs13 = errors;
      let valid4 = false;
      const _errs14 = errors;
      if (!(data4 === false)) {
        const err8 = { instancePath: instancePath + "/requiredChecks", params: {} };
        vErrors = joined2(vErrors, [err8]);
        errors++;
      }
      var _valid1 = _errs14 === errors;
      valid4 = valid4 || _valid1;
      if (!valid4) {
        const _errs15 = errors;
        if (!validate133(data4, { instancePath: instancePath + "/requiredChecks", parentData: data2, parentDataProperty: "requiredChecks", rootData, dynamicAnchors })) {
          vErrors = joined2(vErrors, validate133.errors);
          errors = vErrors.length;
        }
        var _valid1 = _errs15 === errors;
        valid4 = valid4 || _valid1;
      }
      if (!valid4) {
        const err9 = { instancePath: instancePath + "/requiredChecks", params: {} };
        vErrors = joined2(vErrors, [err9]);
        errors++;
      } else {
        errors = _errs13;
        if (vErrors !== null) {
          if (_errs13) {
            vErrors.length = _errs13;
          } else {
            vErrors = null;
          }
        }
      }
    }
    if (data2.upToDate !== void 0 && func0.call(data2, "upToDate")) {
      if (typeof data2.upToDate !== "boolean") {
        const err10 = { instancePath: instancePath + "/upToDate", params: {} };
        vErrors = joined2(vErrors, [err10]);
        errors++;
      }
    }
    if (data2.approvals !== void 0 && func0.call(data2, "approvals")) {
      let data6 = data2.approvals;
      const _errs19 = errors;
      let valid5 = false;
      const _errs20 = errors;
      if (!(data6 === false)) {
        const err11 = { instancePath: instancePath + "/approvals", params: {} };
        vErrors = joined2(vErrors, [err11]);
        errors++;
      }
      var _valid2 = _errs20 === errors;
      valid5 = valid5 || _valid2;
      if (!valid5) {
        const _errs21 = errors;
        if (!(typeof data6 == "number" && (!(data6 % 1) && !isNaN(data6)) && isFinite(data6))) {
          const err12 = { instancePath: instancePath + "/approvals", params: {} };
          vErrors = joined2(vErrors, [err12]);
          errors++;
        }
        if (typeof data6 == "number" && isFinite(data6)) {
          if (data6 > 10 || isNaN(data6)) {
            const err13 = { instancePath: instancePath + "/approvals", params: {} };
            vErrors = joined2(vErrors, [err13]);
            errors++;
          }
          if (data6 < 1 || isNaN(data6)) {
            const err14 = { instancePath: instancePath + "/approvals", params: {} };
            vErrors = joined2(vErrors, [err14]);
            errors++;
          }
        }
        var _valid2 = _errs21 === errors;
        valid5 = valid5 || _valid2;
      }
      if (!valid5) {
        const err15 = { instancePath: instancePath + "/approvals", params: {} };
        vErrors = joined2(vErrors, [err15]);
        errors++;
      } else {
        errors = _errs19;
        if (vErrors !== null) {
          if (_errs19) {
            vErrors.length = _errs19;
          } else {
            vErrors = null;
          }
        }
      }
    }
    if (data2.codeOwners !== void 0 && func0.call(data2, "codeOwners")) {
      if (!(data2.codeOwners === false)) {
        const err16 = { instancePath: instancePath + "/codeOwners", params: {} };
        vErrors = joined2(vErrors, [err16]);
        errors++;
      }
    }
    if (data2.lastPushApproval !== void 0 && func0.call(data2, "lastPushApproval")) {
      if (!(data2.lastPushApproval === false)) {
        const err17 = { instancePath: instancePath + "/lastPushApproval", params: {} };
        vErrors = joined2(vErrors, [err17]);
        errors++;
      }
    }
    if (data2.resolvedThreads !== void 0 && func0.call(data2, "resolvedThreads")) {
      if (typeof data2.resolvedThreads !== "boolean") {
        const err18 = { instancePath: instancePath + "/resolvedThreads", params: {} };
        vErrors = joined2(vErrors, [err18]);
        errors++;
      }
    }
    if (data2.requiredReviewers !== void 0 && func0.call(data2, "requiredReviewers")) {
      if (!(data2.requiredReviewers === false)) {
        const err19 = { instancePath: instancePath + "/requiredReviewers", params: {} };
        vErrors = joined2(vErrors, [err19]);
        errors++;
      }
    }
    if (data2.commitPattern !== void 0 && func0.call(data2, "commitPattern")) {
      if (!validate135(data2.commitPattern, { instancePath: instancePath + "/commitPattern", parentData: data2, parentDataProperty: "commitPattern", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate135.errors);
        errors = vErrors.length;
      }
    }
    if (data2.branchPattern !== void 0 && func0.call(data2, "branchPattern")) {
      if (!validate135(data2.branchPattern, { instancePath: instancePath + "/branchPattern", parentData: data2, parentDataProperty: "branchPattern", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate135.errors);
        errors = vErrors.length;
      }
    }
    if (data2.pathLimits !== void 0 && func0.call(data2, "pathLimits")) {
      let data13 = data2.pathLimits;
      const _errs31 = errors;
      let valid6 = false;
      const _errs32 = errors;
      if (!(data13 === false)) {
        const err20 = { instancePath: instancePath + "/pathLimits", params: {} };
        vErrors = joined2(vErrors, [err20]);
        errors++;
      }
      var _valid3 = _errs32 === errors;
      valid6 = valid6 || _valid3;
      if (!valid6) {
        const _errs33 = errors;
        if (data13 && typeof data13 == "object" && !Array.isArray(data13)) {
          if (Object.keys(data13).length < 1) {
            const err21 = { instancePath: instancePath + "/pathLimits", params: {} };
            vErrors = joined2(vErrors, [err21]);
            errors++;
          }
          for (const key1 of Object.keys(data13)) {
            if (!(key1 === "paths" || key1 === "extensions" || key1 === "maxPathLength" || key1 === "maxFileSize")) {
              const err22 = { instancePath: instancePath + "/pathLimits", params: { additionalProperty: key1 } };
              vErrors = joined2(vErrors, [err22]);
              errors++;
            }
          }
          if (data13.paths !== void 0 && func0.call(data13, "paths")) {
            if (!validate133(data13.paths, { instancePath: instancePath + "/pathLimits/paths", parentData: data13, parentDataProperty: "paths", rootData, dynamicAnchors })) {
              vErrors = joined2(vErrors, validate133.errors);
              errors = vErrors.length;
            }
          }
          if (data13.extensions !== void 0 && func0.call(data13, "extensions")) {
            if (!validate133(data13.extensions, { instancePath: instancePath + "/pathLimits/extensions", parentData: data13, parentDataProperty: "extensions", rootData, dynamicAnchors })) {
              vErrors = joined2(vErrors, validate133.errors);
              errors = vErrors.length;
            }
          }
          if (data13.maxPathLength !== void 0 && func0.call(data13, "maxPathLength")) {
            let data16 = data13.maxPathLength;
            if (!(typeof data16 == "number" && (!(data16 % 1) && !isNaN(data16)) && isFinite(data16))) {
              const err23 = { instancePath: instancePath + "/pathLimits/maxPathLength", params: {} };
              vErrors = joined2(vErrors, [err23]);
              errors++;
            }
            if (typeof data16 == "number" && isFinite(data16)) {
              if (data16 > 32767 || isNaN(data16)) {
                const err24 = { instancePath: instancePath + "/pathLimits/maxPathLength", params: {} };
                vErrors = joined2(vErrors, [err24]);
                errors++;
              }
              if (data16 < 1 || isNaN(data16)) {
                const err25 = { instancePath: instancePath + "/pathLimits/maxPathLength", params: {} };
                vErrors = joined2(vErrors, [err25]);
                errors++;
              }
            }
          }
          if (data13.maxFileSize !== void 0 && func0.call(data13, "maxFileSize")) {
            let data17 = data13.maxFileSize;
            if (!(typeof data17 == "number" && (!(data17 % 1) && !isNaN(data17)) && isFinite(data17))) {
              const err26 = { instancePath: instancePath + "/pathLimits/maxFileSize", params: {} };
              vErrors = joined2(vErrors, [err26]);
              errors++;
            }
            if (typeof data17 == "number" && isFinite(data17)) {
              if (data17 > 1099511627776 || isNaN(data17)) {
                const err27 = { instancePath: instancePath + "/pathLimits/maxFileSize", params: {} };
                vErrors = joined2(vErrors, [err27]);
                errors++;
              }
              if (data17 < 1 || isNaN(data17)) {
                const err28 = { instancePath: instancePath + "/pathLimits/maxFileSize", params: {} };
                vErrors = joined2(vErrors, [err28]);
                errors++;
              }
            }
          }
        } else {
          const err29 = { instancePath: instancePath + "/pathLimits", params: {} };
          vErrors = joined2(vErrors, [err29]);
          errors++;
        }
        var _valid3 = _errs33 === errors;
        valid6 = valid6 || _valid3;
      }
      if (!valid6) {
        const err30 = { instancePath: instancePath + "/pathLimits", params: {} };
        vErrors = joined2(vErrors, [err30]);
        errors++;
      } else {
        errors = _errs31;
        if (vErrors !== null) {
          if (_errs31) {
            vErrors.length = _errs31;
          } else {
            vErrors = null;
          }
        }
      }
    }
  } else {
    const err31 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err31]);
    errors++;
  }
  validate132.errors = vErrors;
  return errors === 0;
}
var schema55 = { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "gates": {}, "followUps": { "type": "integer", "minimum": 0, "maximum": 10 }, "recheckShare": { "type": "number", "minimum": 0, "maximum": 1 }, "reviewCommand": { "type": "boolean" }, "growth": { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "percent": { "$ref": "shared8" }, "lines": { "type": "integer", "minimum": 0, "maximum": 1e4 } } }, "points": {}, "default": { "enum": ["builtin/implement-review", "builtin/implement", "builtin/refine", "builtin/shape"] }, "select": {}, "triggers": {}, "batch": { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "enabled": { "type": "boolean" }, "flow": {}, "issues": { "type": "integer", "minimum": 2, "maximum": 20 }, "softFiles": { "$ref": "shared9" }, "hardFiles": { "$ref": "shared9" } } } } };
function validate140(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(func0.call(schema55.properties, key0) || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.followUps !== void 0 && func0.call(data2, "followUps")) {
      let data0 = data2.followUps;
      if (!(typeof data0 == "number" && (!(data0 % 1) && !isNaN(data0)) && isFinite(data0))) {
        const err1 = { instancePath: instancePath + "/followUps", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
      if (typeof data0 == "number" && isFinite(data0)) {
        if (data0 > 10 || isNaN(data0)) {
          const err2 = { instancePath: instancePath + "/followUps", params: {} };
          vErrors = joined2(vErrors, [err2]);
          errors++;
        }
        if (data0 < 0 || isNaN(data0)) {
          const err3 = { instancePath: instancePath + "/followUps", params: {} };
          vErrors = joined2(vErrors, [err3]);
          errors++;
        }
      }
    }
    if (data2.recheckShare !== void 0 && func0.call(data2, "recheckShare")) {
      let data1 = data2.recheckShare;
      if (typeof data1 == "number" && isFinite(data1)) {
        if (data1 > 1 || isNaN(data1)) {
          const err4 = { instancePath: instancePath + "/recheckShare", params: {} };
          vErrors = joined2(vErrors, [err4]);
          errors++;
        }
        if (data1 < 0 || isNaN(data1)) {
          const err5 = { instancePath: instancePath + "/recheckShare", params: {} };
          vErrors = joined2(vErrors, [err5]);
          errors++;
        }
      } else {
        const err6 = { instancePath: instancePath + "/recheckShare", params: {} };
        vErrors = joined2(vErrors, [err6]);
        errors++;
      }
    }
    if (data2.reviewCommand !== void 0 && func0.call(data2, "reviewCommand")) {
      if (typeof data2.reviewCommand !== "boolean") {
        const err7 = { instancePath: instancePath + "/reviewCommand", params: {} };
        vErrors = joined2(vErrors, [err7]);
        errors++;
      }
    }
    if (data2.growth !== void 0 && func0.call(data2, "growth")) {
      let data3 = data2.growth;
      if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
        for (const key1 of Object.keys(data3)) {
          if (!(key1 === "percent" || key1 === "lines" || pattern3.test(key1))) {
            const err8 = { instancePath: instancePath + "/growth", params: { additionalProperty: key1 } };
            vErrors = joined2(vErrors, [err8]);
            errors++;
          }
        }
        if (data3.percent !== void 0 && func0.call(data3, "percent")) {
          if (!validate102(data3.percent, { instancePath: instancePath + "/growth/percent", parentData: data3, parentDataProperty: "percent", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate102.errors);
            errors = vErrors.length;
          }
        }
        if (data3.lines !== void 0 && func0.call(data3, "lines")) {
          let data5 = data3.lines;
          if (!(typeof data5 == "number" && (!(data5 % 1) && !isNaN(data5)) && isFinite(data5))) {
            const err9 = { instancePath: instancePath + "/growth/lines", params: {} };
            vErrors = joined2(vErrors, [err9]);
            errors++;
          }
          if (typeof data5 == "number" && isFinite(data5)) {
            if (data5 > 1e4 || isNaN(data5)) {
              const err10 = { instancePath: instancePath + "/growth/lines", params: {} };
              vErrors = joined2(vErrors, [err10]);
              errors++;
            }
            if (data5 < 0 || isNaN(data5)) {
              const err11 = { instancePath: instancePath + "/growth/lines", params: {} };
              vErrors = joined2(vErrors, [err11]);
              errors++;
            }
          }
        }
      } else {
        const err12 = { instancePath: instancePath + "/growth", params: {} };
        vErrors = joined2(vErrors, [err12]);
        errors++;
      }
    }
    if (data2.default !== void 0 && func0.call(data2, "default")) {
      let data6 = data2.default;
      if (!(data6 === "builtin/implement-review" || data6 === "builtin/implement" || data6 === "builtin/refine" || data6 === "builtin/shape")) {
        const err13 = { instancePath: instancePath + "/default", params: {} };
        vErrors = joined2(vErrors, [err13]);
        errors++;
      }
    }
    if (data2.batch !== void 0 && func0.call(data2, "batch")) {
      let data7 = data2.batch;
      if (data7 && typeof data7 == "object" && !Array.isArray(data7)) {
        for (const key2 of Object.keys(data7)) {
          if (!(key2 === "enabled" || key2 === "flow" || key2 === "issues" || key2 === "softFiles" || key2 === "hardFiles" || pattern3.test(key2))) {
            const err14 = { instancePath: instancePath + "/batch", params: { additionalProperty: key2 } };
            vErrors = joined2(vErrors, [err14]);
            errors++;
          }
        }
        if (data7.enabled !== void 0 && func0.call(data7, "enabled")) {
          if (typeof data7.enabled !== "boolean") {
            const err15 = { instancePath: instancePath + "/batch/enabled", params: {} };
            vErrors = joined2(vErrors, [err15]);
            errors++;
          }
        }
        if (data7.issues !== void 0 && func0.call(data7, "issues")) {
          let data9 = data7.issues;
          if (!(typeof data9 == "number" && (!(data9 % 1) && !isNaN(data9)) && isFinite(data9))) {
            const err16 = { instancePath: instancePath + "/batch/issues", params: {} };
            vErrors = joined2(vErrors, [err16]);
            errors++;
          }
          if (typeof data9 == "number" && isFinite(data9)) {
            if (data9 > 20 || isNaN(data9)) {
              const err17 = { instancePath: instancePath + "/batch/issues", params: {} };
              vErrors = joined2(vErrors, [err17]);
              errors++;
            }
            if (data9 < 2 || isNaN(data9)) {
              const err18 = { instancePath: instancePath + "/batch/issues", params: {} };
              vErrors = joined2(vErrors, [err18]);
              errors++;
            }
          }
        }
        if (data7.softFiles !== void 0 && func0.call(data7, "softFiles")) {
          if (!validate104(data7.softFiles, { instancePath: instancePath + "/batch/softFiles", parentData: data7, parentDataProperty: "softFiles", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate104.errors);
            errors = vErrors.length;
          }
        }
        if (data7.hardFiles !== void 0 && func0.call(data7, "hardFiles")) {
          if (!validate104(data7.hardFiles, { instancePath: instancePath + "/batch/hardFiles", parentData: data7, parentDataProperty: "hardFiles", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate104.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err19 = { instancePath: instancePath + "/batch", params: {} };
        vErrors = joined2(vErrors, [err19]);
        errors++;
      }
    }
  } else {
    const err20 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err20]);
    errors++;
  }
  validate140.errors = vErrors;
  return errors === 0;
}
function validate144(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "minutes" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.minutes !== void 0 && func0.call(data2, "minutes")) {
      let data0 = data2.minutes;
      if (!(typeof data0 == "number" && (!(data0 % 1) && !isNaN(data0)) && isFinite(data0))) {
        const err1 = { instancePath: instancePath + "/minutes", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
      if (typeof data0 == "number" && isFinite(data0)) {
        if (data0 > 1440 || isNaN(data0)) {
          const err2 = { instancePath: instancePath + "/minutes", params: {} };
          vErrors = joined2(vErrors, [err2]);
          errors++;
        }
        if (data0 < 1 || isNaN(data0)) {
          const err3 = { instancePath: instancePath + "/minutes", params: {} };
          vErrors = joined2(vErrors, [err3]);
          errors++;
        }
      }
    }
  } else {
    const err4 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err4]);
    errors++;
  }
  validate144.errors = vErrors;
  return errors === 0;
}
var pattern58 = new RegExp("^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,99}|(?!.*\\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\\/(?!\\.\\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,20})$", "u");
function validate146(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data2 === "github" || data2 === "linear" || data2 === "jira" || data2 === "gitlab" || data2 === "gitea" || data2 === "forgejo" || data2 === "azure")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate146.errors = vErrors;
  return errors === 0;
}
function validate149(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 === "string") {
    if (!pattern33.test(data2)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate149.errors = vErrors;
  return errors === 0;
}
function validate145(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "repository" || key0 === "issues" || key0 === "issueMap" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.repository !== void 0 && func0.call(data2, "repository")) {
      let data0 = data2.repository;
      if (!(data0 === "github" || data0 === "gitlab" || data0 === "gitea" || data0 === "forgejo" || data0 === "azure")) {
        const err1 = { instancePath: instancePath + "/repository", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data2.issues !== void 0 && func0.call(data2, "issues")) {
      if (!validate146(data2.issues, { instancePath: instancePath + "/issues", parentData: data2, parentDataProperty: "issues", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate146.errors);
        errors = vErrors.length;
      }
    }
    if (data2.issueMap !== void 0 && func0.call(data2, "issueMap")) {
      let data22 = data2.issueMap;
      if (data22 && typeof data22 == "object" && !Array.isArray(data22)) {
        for (const key1 of Object.keys(data22)) {
          if (!(pattern3.test(key1) || pattern58.test(key1))) {
            const err2 = { instancePath: instancePath + "/issueMap", params: { additionalProperty: key1 } };
            vErrors = joined2(vErrors, [err2]);
            errors++;
          }
        }
        for (const key3 of Object.keys(data22)) {
          if (pattern58.test(key3)) {
            let data3 = data22[key3];
            if (data3 && typeof data3 == "object" && !Array.isArray(data3)) {
              if (data3.issues === void 0 || !func0.call(data3, "issues")) {
                const err3 = { instancePath: instancePath + "/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { missingProperty: "issues" } };
                vErrors = joined2(vErrors, [err3]);
                errors++;
              }
              if (data3.repo === void 0 || !func0.call(data3, "repo")) {
                const err4 = { instancePath: instancePath + "/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { missingProperty: "repo" } };
                vErrors = joined2(vErrors, [err4]);
                errors++;
              }
              for (const key4 of Object.keys(data3)) {
                if (!(key4 === "issues" || key4 === "repo" || pattern3.test(key4))) {
                  const err5 = { instancePath: instancePath + "/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { additionalProperty: key4 } };
                  vErrors = joined2(vErrors, [err5]);
                  errors++;
                }
              }
              if (data3.issues !== void 0 && func0.call(data3, "issues")) {
                if (!validate146(data3.issues, { instancePath: instancePath + "/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/issues", parentData: data3, parentDataProperty: "issues", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate146.errors);
                  errors = vErrors.length;
                }
              }
              if (data3.repo !== void 0 && func0.call(data3, "repo")) {
                if (!validate149(data3.repo, { instancePath: instancePath + "/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/repo", parentData: data3, parentDataProperty: "repo", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate149.errors);
                  errors = vErrors.length;
                }
              }
            } else {
              const err6 = { instancePath: instancePath + "/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: {} };
              vErrors = joined2(vErrors, [err6]);
              errors++;
            }
          }
        }
      } else {
        const err7 = { instancePath: instancePath + "/issueMap", params: {} };
        vErrors = joined2(vErrors, [err7]);
        errors++;
      }
    }
  } else {
    const err8 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err8]);
    errors++;
  }
  validate145.errors = vErrors;
  return errors === 0;
}
function validate151(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "enabled" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.enabled !== void 0 && func0.call(data2, "enabled")) {
      if (typeof data2.enabled !== "boolean") {
        const err1 = { instancePath: instancePath + "/enabled", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
  } else {
    const err2 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err2]);
    errors++;
  }
  validate151.errors = vErrors;
  return errors === 0;
}
var pattern65 = new RegExp("^\\/", "u");
var pattern69 = new RegExp("^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])\\/)[a-z][a-z0-9-]{0,62}[a-z0-9]\\/(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$", "u");
function validate154(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data2)) {
    if (data2.length < 1) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    const len0 = data2.length;
    if (len0 > 0) {
      let data0 = data2[0];
      if (typeof data0 === "string") {
        if (!pattern65.test(data0)) {
          const err1 = { instancePath: instancePath + "/0", params: {} };
          vErrors = joined2(vErrors, [err1]);
          errors++;
        }
      } else {
        const err2 = { instancePath: instancePath + "/0", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    const len1 = data2.length;
    var valid1 = len1 <= 1;
    if (!valid1) {
      for (let i0 = 1; i0 < len1; i0++) {
        let data1 = data2[i0];
        const _errs3 = errors;
        if (typeof data1 === "string") {
          if (!pattern36.test(data1)) {
            const err3 = { instancePath: instancePath + "/" + i0, params: {} };
            vErrors = joined2(vErrors, [err3]);
            errors++;
          }
        } else {
          const err4 = { instancePath: instancePath + "/" + i0, params: {} };
          vErrors = joined2(vErrors, [err4]);
          errors++;
        }
      }
    }
  } else {
    const err5 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err5]);
    errors++;
  }
  validate154.errors = vErrors;
  return errors === 0;
}
function validate153(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    if (data2.file === void 0 || !func0.call(data2, "file")) {
      const err0 = { instancePath, params: { missingProperty: "file" } };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "file")) {
        const err1 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data2.file !== void 0 && func0.call(data2, "file")) {
      let data0 = data2.file;
      if (typeof data0 === "string") {
        if (!pattern65.test(data0)) {
          const err2 = { instancePath: instancePath + "/file", params: {} };
          vErrors = joined2(vErrors, [err2]);
          errors++;
        }
      } else {
        const err3 = { instancePath: instancePath + "/file", params: {} };
        vErrors = joined2(vErrors, [err3]);
        errors++;
      }
    }
  } else {
    const err4 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err4]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs6 = errors;
    if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
      if (data2.command === void 0 || !func0.call(data2, "command")) {
        const err5 = { instancePath, params: { missingProperty: "command" } };
        vErrors = joined2(vErrors, [err5]);
        errors++;
      }
      for (const key1 of Object.keys(data2)) {
        if (!(key1 === "command")) {
          const err6 = { instancePath, params: { additionalProperty: key1 } };
          vErrors = joined2(vErrors, [err6]);
          errors++;
        }
      }
      if (data2.command !== void 0 && func0.call(data2, "command")) {
        if (!validate154(data2.command, { instancePath: instancePath + "/command", parentData: data2, parentDataProperty: "command", rootData, dynamicAnchors })) {
          vErrors = joined2(vErrors, validate154.errors);
          errors = vErrors.length;
        }
      }
    } else {
      const err7 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err7]);
      errors++;
    }
    var _valid0 = _errs6 === errors;
    valid0 = valid0 || _valid0;
  }
  if (!valid0) {
    const err8 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err8]);
    errors++;
  } else {
    errors = _errs0;
    if (vErrors !== null) {
      if (_errs0) {
        vErrors.length = _errs0;
      } else {
        vErrors = null;
      }
    }
  }
  validate153.errors = vErrors;
  return errors === 0;
}
function validate152(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "ntfy" || key0 === "chat" || key0 === "heartbeat" || key0 === "command" || key0 === "providers" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.ntfy !== void 0 && func0.call(data2, "ntfy")) {
      if (!validate153(data2.ntfy, { instancePath: instancePath + "/ntfy", parentData: data2, parentDataProperty: "ntfy", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate153.errors);
        errors = vErrors.length;
      }
    }
    if (data2.chat !== void 0 && func0.call(data2, "chat")) {
      let data1 = data2.chat;
      if (Array.isArray(data1)) {
        const len0 = data1.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data22 = data1[i0];
          if (data22 && typeof data22 == "object" && !Array.isArray(data22)) {
            if (Object.keys(data22).length > 2) {
              const err1 = { instancePath: instancePath + "/chat/" + i0, params: {} };
              vErrors = joined2(vErrors, [err1]);
              errors++;
            }
            if (Object.keys(data22).length < 2) {
              const err2 = { instancePath: instancePath + "/chat/" + i0, params: {} };
              vErrors = joined2(vErrors, [err2]);
              errors++;
            }
            if (data22.service === void 0 || !func0.call(data22, "service")) {
              const err3 = { instancePath: instancePath + "/chat/" + i0, params: { missingProperty: "service" } };
              vErrors = joined2(vErrors, [err3]);
              errors++;
            }
            for (const key1 of Object.keys(data22)) {
              if (!(key1 === "service" || key1 === "file" || key1 === "command")) {
                const err4 = { instancePath: instancePath + "/chat/" + i0, params: { additionalProperty: key1 } };
                vErrors = joined2(vErrors, [err4]);
                errors++;
              }
            }
            if (data22.service !== void 0 && func0.call(data22, "service")) {
              let data3 = data22.service;
              if (!(data3 === "slack" || data3 === "discord" || data3 === "teams" || data3 === "google-chat")) {
                const err5 = { instancePath: instancePath + "/chat/" + i0 + "/service", params: {} };
                vErrors = joined2(vErrors, [err5]);
                errors++;
              }
            }
            if (data22.file !== void 0 && func0.call(data22, "file")) {
              let data4 = data22.file;
              if (typeof data4 === "string") {
                if (!pattern65.test(data4)) {
                  const err6 = { instancePath: instancePath + "/chat/" + i0 + "/file", params: {} };
                  vErrors = joined2(vErrors, [err6]);
                  errors++;
                }
              } else {
                const err7 = { instancePath: instancePath + "/chat/" + i0 + "/file", params: {} };
                vErrors = joined2(vErrors, [err7]);
                errors++;
              }
            }
            if (data22.command !== void 0 && func0.call(data22, "command")) {
              if (!validate154(data22.command, { instancePath: instancePath + "/chat/" + i0 + "/command", parentData: data22, parentDataProperty: "command", rootData, dynamicAnchors })) {
                vErrors = joined2(vErrors, validate154.errors);
                errors = vErrors.length;
              }
            }
          } else {
            const err8 = { instancePath: instancePath + "/chat/" + i0, params: {} };
            vErrors = joined2(vErrors, [err8]);
            errors++;
          }
        }
      } else {
        const err9 = { instancePath: instancePath + "/chat", params: {} };
        vErrors = joined2(vErrors, [err9]);
        errors++;
      }
    }
    if (data2.heartbeat !== void 0 && func0.call(data2, "heartbeat")) {
      if (!validate153(data2.heartbeat, { instancePath: instancePath + "/heartbeat", parentData: data2, parentDataProperty: "heartbeat", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate153.errors);
        errors = vErrors.length;
      }
    }
    if (data2.command !== void 0 && func0.call(data2, "command")) {
      if (!validate154(data2.command, { instancePath: instancePath + "/command", parentData: data2, parentDataProperty: "command", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate154.errors);
        errors = vErrors.length;
      }
    }
    if (data2.providers !== void 0 && func0.call(data2, "providers")) {
      let data8 = data2.providers;
      if (Array.isArray(data8)) {
        const len1 = data8.length;
        for (let i1 = 0; i1 < len1; i1++) {
          let data9 = data8[i1];
          if (typeof data9 === "string") {
            if (!pattern69.test(data9)) {
              const err10 = { instancePath: instancePath + "/providers/" + i1, params: {} };
              vErrors = joined2(vErrors, [err10]);
              errors++;
            }
          } else {
            const err11 = { instancePath: instancePath + "/providers/" + i1, params: {} };
            vErrors = joined2(vErrors, [err11]);
            errors++;
          }
        }
        let i2 = data8.length;
        if (i2 > 1) {
          const indices0 = Object.create(emptyObj0);
          for (; i2--; ) {
            let item0 = data8[i2];
            if (typeof item0 !== "string") {
              continue;
            }
            if (typeof indices0[item0] == "number") {
              const err12 = { instancePath: instancePath + "/providers", params: {} };
              vErrors = joined2(vErrors, [err12]);
              errors++;
              break;
            }
            indices0[item0] = i2;
          }
        }
      } else {
        const err13 = { instancePath: instancePath + "/providers", params: {} };
        vErrors = joined2(vErrors, [err13]);
        errors++;
      }
    }
  } else {
    const err14 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err14]);
    errors++;
  }
  validate152.errors = vErrors;
  return errors === 0;
}
var pattern72 = new RegExp("^[a-z][a-z0-9-]{0,62}[a-z0-9]$", "u");
var pattern76 = new RegExp("^[A-Za-z][A-Za-z0-9-]{0,63}$", "u");
function validate162(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 === "string") {
    if (!pattern76.test(data2)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate162.errors = vErrors;
  return errors === 0;
}
var pattern78 = new RegExp("^[\\w-]{1,64}(?:\\.[\\w-]{1,64}){0,15}$", "u");
function validate166(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 === "string") {
    if (!pattern78.test(data2)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate166.errors = vErrors;
  return errors === 0;
}
function validate160(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "port" || key0 === "sources" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.port !== void 0 && func0.call(data2, "port")) {
      let data0 = data2.port;
      if (!(typeof data0 == "number" && (!(data0 % 1) && !isNaN(data0)) && isFinite(data0))) {
        const err1 = { instancePath: instancePath + "/port", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
      if (typeof data0 == "number" && isFinite(data0)) {
        if (data0 > 65535 || isNaN(data0)) {
          const err2 = { instancePath: instancePath + "/port", params: {} };
          vErrors = joined2(vErrors, [err2]);
          errors++;
        }
        if (data0 < 1024 || isNaN(data0)) {
          const err3 = { instancePath: instancePath + "/port", params: {} };
          vErrors = joined2(vErrors, [err3]);
          errors++;
        }
      }
    }
    if (data2.sources !== void 0 && func0.call(data2, "sources")) {
      let data1 = data2.sources;
      if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
        for (const key1 of Object.keys(data1)) {
          if (!(pattern3.test(key1) || pattern72.test(key1))) {
            const err4 = { instancePath: instancePath + "/sources", params: { additionalProperty: key1 } };
            vErrors = joined2(vErrors, [err4]);
            errors++;
          }
        }
        for (const key3 of Object.keys(data1)) {
          if (pattern72.test(key3)) {
            let data22 = data1[key3];
            const _errs9 = errors;
            let valid2 = false;
            const _errs10 = errors;
            if (data22 && typeof data22 == "object" && !Array.isArray(data22)) {
              if (data22.standard === void 0 || !func0.call(data22, "standard")) {
                const err5 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { missingProperty: "standard" } };
                vErrors = joined2(vErrors, [err5]);
                errors++;
              }
              if (data22.hmac !== void 0 && func0.call(data22, "hmac")) {
                const err6 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/hmac", params: {} };
                vErrors = joined2(vErrors, [err6]);
                errors++;
              }
              if (data22.token !== void 0 && func0.call(data22, "token")) {
                const err7 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/token", params: {} };
                vErrors = joined2(vErrors, [err7]);
                errors++;
              }
            }
            var _valid0 = _errs10 === errors;
            valid2 = valid2 || _valid0;
            if (!valid2) {
              const _errs15 = errors;
              if (data22 && typeof data22 == "object" && !Array.isArray(data22)) {
                if (data22.hmac === void 0 || !func0.call(data22, "hmac")) {
                  const err8 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { missingProperty: "hmac" } };
                  vErrors = joined2(vErrors, [err8]);
                  errors++;
                }
                if (data22.standard !== void 0 && func0.call(data22, "standard")) {
                  const err9 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/standard", params: {} };
                  vErrors = joined2(vErrors, [err9]);
                  errors++;
                }
                if (data22.token !== void 0 && func0.call(data22, "token")) {
                  const err10 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/token", params: {} };
                  vErrors = joined2(vErrors, [err10]);
                  errors++;
                }
              }
              var _valid0 = _errs15 === errors;
              valid2 = valid2 || _valid0;
              if (!valid2) {
                const _errs20 = errors;
                if (data22 && typeof data22 == "object" && !Array.isArray(data22)) {
                  if (data22.token === void 0 || !func0.call(data22, "token")) {
                    const err11 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { missingProperty: "token" } };
                    vErrors = joined2(vErrors, [err11]);
                    errors++;
                  }
                  if (data22.standard !== void 0 && func0.call(data22, "standard")) {
                    const err12 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/standard", params: {} };
                    vErrors = joined2(vErrors, [err12]);
                    errors++;
                  }
                  if (data22.hmac !== void 0 && func0.call(data22, "hmac")) {
                    const err13 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/hmac", params: {} };
                    vErrors = joined2(vErrors, [err13]);
                    errors++;
                  }
                }
                var _valid0 = _errs20 === errors;
                valid2 = valid2 || _valid0;
              }
            }
            if (!valid2) {
              const err14 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: {} };
              vErrors = joined2(vErrors, [err14]);
              errors++;
            } else {
              errors = _errs9;
              if (vErrors !== null) {
                if (_errs9) {
                  vErrors.length = _errs9;
                } else {
                  vErrors = null;
                }
              }
            }
            if (data22 && typeof data22 == "object" && !Array.isArray(data22)) {
              if (data22.repo === void 0 || !func0.call(data22, "repo")) {
                const err15 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { missingProperty: "repo" } };
                vErrors = joined2(vErrors, [err15]);
                errors++;
              }
              if (data22.secret === void 0 || !func0.call(data22, "secret")) {
                const err16 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { missingProperty: "secret" } };
                vErrors = joined2(vErrors, [err16]);
                errors++;
              }
              if (data22.title === void 0 || !func0.call(data22, "title")) {
                const err17 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { missingProperty: "title" } };
                vErrors = joined2(vErrors, [err17]);
                errors++;
              }
              for (const key4 of Object.keys(data22)) {
                if (!(key4 === "repo" || key4 === "standard" || key4 === "hmac" || key4 === "token" || key4 === "secret" || key4 === "title" || key4 === "link" || key4 === "alert" || pattern3.test(key4))) {
                  const err18 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { additionalProperty: key4 } };
                  vErrors = joined2(vErrors, [err18]);
                  errors++;
                }
              }
              if (data22.repo !== void 0 && func0.call(data22, "repo")) {
                if (!validate149(data22.repo, { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/repo", parentData: data22, parentDataProperty: "repo", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate149.errors);
                  errors = vErrors.length;
                }
              }
              if (data22.standard !== void 0 && func0.call(data22, "standard")) {
                if (!(data22.standard === true)) {
                  const err19 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/standard", params: {} };
                  vErrors = joined2(vErrors, [err19]);
                  errors++;
                }
              }
              if (data22.hmac !== void 0 && func0.call(data22, "hmac")) {
                if (!validate162(data22.hmac, { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/hmac", parentData: data22, parentDataProperty: "hmac", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate162.errors);
                  errors = vErrors.length;
                }
              }
              if (data22.token !== void 0 && func0.call(data22, "token")) {
                if (!validate162(data22.token, { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/token", parentData: data22, parentDataProperty: "token", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate162.errors);
                  errors = vErrors.length;
                }
              }
              if (data22.secret !== void 0 && func0.call(data22, "secret")) {
                let data13 = data22.secret;
                if (data13 && typeof data13 == "object" && !Array.isArray(data13)) {
                  if (Object.keys(data13).length > 1) {
                    const err20 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/secret", params: {} };
                    vErrors = joined2(vErrors, [err20]);
                    errors++;
                  }
                  if (Object.keys(data13).length < 1) {
                    const err21 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/secret", params: {} };
                    vErrors = joined2(vErrors, [err21]);
                    errors++;
                  }
                  for (const key5 of Object.keys(data13)) {
                    if (!(key5 === "file" || key5 === "command")) {
                      const err22 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/secret", params: { additionalProperty: key5 } };
                      vErrors = joined2(vErrors, [err22]);
                      errors++;
                    }
                  }
                  if (data13.file !== void 0 && func0.call(data13, "file")) {
                    let data14 = data13.file;
                    if (typeof data14 === "string") {
                      if (!pattern65.test(data14)) {
                        const err23 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/secret/file", params: {} };
                        vErrors = joined2(vErrors, [err23]);
                        errors++;
                      }
                    } else {
                      const err24 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/secret/file", params: {} };
                      vErrors = joined2(vErrors, [err24]);
                      errors++;
                    }
                  }
                  if (data13.command !== void 0 && func0.call(data13, "command")) {
                    if (!validate154(data13.command, { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/secret/command", parentData: data13, parentDataProperty: "command", rootData, dynamicAnchors })) {
                      vErrors = joined2(vErrors, validate154.errors);
                      errors = vErrors.length;
                    }
                  }
                } else {
                  const err25 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/secret", params: {} };
                  vErrors = joined2(vErrors, [err25]);
                  errors++;
                }
              }
              if (data22.title !== void 0 && func0.call(data22, "title")) {
                if (!validate166(data22.title, { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/title", parentData: data22, parentDataProperty: "title", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate166.errors);
                  errors = vErrors.length;
                }
              }
              if (data22.link !== void 0 && func0.call(data22, "link")) {
                if (!validate166(data22.link, { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/link", parentData: data22, parentDataProperty: "link", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate166.errors);
                  errors = vErrors.length;
                }
              }
              if (data22.alert !== void 0 && func0.call(data22, "alert")) {
                if (!validate166(data22.alert, { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/alert", parentData: data22, parentDataProperty: "alert", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate166.errors);
                  errors = vErrors.length;
                }
              }
            } else {
              const err26 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: {} };
              vErrors = joined2(vErrors, [err26]);
              errors++;
            }
          }
        }
      } else {
        const err27 = { instancePath: instancePath + "/sources", params: {} };
        vErrors = joined2(vErrors, [err27]);
        errors++;
      }
    }
  } else {
    const err28 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err28]);
    errors++;
  }
  validate160.errors = vErrors;
  return errors === 0;
}
var pattern83 = new RegExp("^T[A-Z0-9]{2,20}:[UW][A-Z0-9]{2,20}$", "u");
var pattern81 = new RegExp("^[1-9]\\d{0,19}$", "u");
function validate171(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    if (data2.token === void 0 || !func0.call(data2, "token")) {
      const err0 = { instancePath, params: { missingProperty: "token" } };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    if (data2.account === void 0 || !func0.call(data2, "account")) {
      const err1 = { instancePath, params: { missingProperty: "account" } };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "token" || key0 === "account" || pattern3.test(key0))) {
        const err2 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data2.token !== void 0 && func0.call(data2, "token")) {
      if (!validate153(data2.token, { instancePath: instancePath + "/token", parentData: data2, parentDataProperty: "token", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate153.errors);
        errors = vErrors.length;
      }
    }
    if (data2.account !== void 0 && func0.call(data2, "account")) {
      let data1 = data2.account;
      if (typeof data1 === "string") {
        if (!pattern81.test(data1)) {
          const err3 = { instancePath: instancePath + "/account", params: {} };
          vErrors = joined2(vErrors, [err3]);
          errors++;
        }
      } else {
        const err4 = { instancePath: instancePath + "/account", params: {} };
        vErrors = joined2(vErrors, [err4]);
        errors++;
      }
    }
  } else {
    const err5 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err5]);
    errors++;
  }
  validate171.errors = vErrors;
  return errors === 0;
}
function validate170(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "telegram" || key0 === "discord" || key0 === "slack" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.telegram !== void 0 && func0.call(data2, "telegram")) {
      if (!validate171(data2.telegram, { instancePath: instancePath + "/telegram", parentData: data2, parentDataProperty: "telegram", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate171.errors);
        errors = vErrors.length;
      }
    }
    if (data2.discord !== void 0 && func0.call(data2, "discord")) {
      if (!validate171(data2.discord, { instancePath: instancePath + "/discord", parentData: data2, parentDataProperty: "discord", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate171.errors);
        errors = vErrors.length;
      }
    }
    if (data2.slack !== void 0 && func0.call(data2, "slack")) {
      let data22 = data2.slack;
      if (data22 && typeof data22 == "object" && !Array.isArray(data22)) {
        if (data22.token === void 0 || !func0.call(data22, "token")) {
          const err1 = { instancePath: instancePath + "/slack", params: { missingProperty: "token" } };
          vErrors = joined2(vErrors, [err1]);
          errors++;
        }
        if (data22.account === void 0 || !func0.call(data22, "account")) {
          const err2 = { instancePath: instancePath + "/slack", params: { missingProperty: "account" } };
          vErrors = joined2(vErrors, [err2]);
          errors++;
        }
        for (const key1 of Object.keys(data22)) {
          if (!(key1 === "token" || key1 === "account" || pattern3.test(key1))) {
            const err3 = { instancePath: instancePath + "/slack", params: { additionalProperty: key1 } };
            vErrors = joined2(vErrors, [err3]);
            errors++;
          }
        }
        if (data22.token !== void 0 && func0.call(data22, "token")) {
          if (!validate153(data22.token, { instancePath: instancePath + "/slack/token", parentData: data22, parentDataProperty: "token", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate153.errors);
            errors = vErrors.length;
          }
        }
        if (data22.account !== void 0 && func0.call(data22, "account")) {
          let data4 = data22.account;
          if (typeof data4 === "string") {
            if (!pattern83.test(data4)) {
              const err4 = { instancePath: instancePath + "/slack/account", params: {} };
              vErrors = joined2(vErrors, [err4]);
              errors++;
            }
          } else {
            const err5 = { instancePath: instancePath + "/slack/account", params: {} };
            vErrors = joined2(vErrors, [err5]);
            errors++;
          }
        }
      } else {
        const err6 = { instancePath: instancePath + "/slack", params: {} };
        vErrors = joined2(vErrors, [err6]);
        errors++;
      }
    }
  } else {
    const err7 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err7]);
    errors++;
  }
  validate170.errors = vErrors;
  return errors === 0;
}
function validate178(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 === "string") {
    if (!pattern69.test(data2)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate178.errors = vErrors;
  return errors === 0;
}
function validate177(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if (!(data2 === "signed-in")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (!validate178(data2, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
      vErrors = joined2(vErrors, validate178.errors);
      errors = vErrors.length;
    }
    var _valid0 = _errs2 === errors;
    valid0 = valid0 || _valid0;
  }
  if (!valid0) {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  } else {
    errors = _errs0;
    if (vErrors !== null) {
      if (_errs0) {
        vErrors.length = _errs0;
      } else {
        vErrors = null;
      }
    }
  }
  validate177.errors = vErrors;
  return errors === 0;
}
function validate176(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "claude" || key0 === "codex" || key0 === "antigravity" || key0 === "opencode" || key0 === "copilot" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.claude !== void 0 && func0.call(data2, "claude")) {
      if (!validate177(data2.claude, { instancePath: instancePath + "/claude", parentData: data2, parentDataProperty: "claude", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate177.errors);
        errors = vErrors.length;
      }
    }
    if (data2.codex !== void 0 && func0.call(data2, "codex")) {
      if (!validate177(data2.codex, { instancePath: instancePath + "/codex", parentData: data2, parentDataProperty: "codex", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate177.errors);
        errors = vErrors.length;
      }
    }
    if (data2.antigravity !== void 0 && func0.call(data2, "antigravity")) {
      if (!validate177(data2.antigravity, { instancePath: instancePath + "/antigravity", parentData: data2, parentDataProperty: "antigravity", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate177.errors);
        errors = vErrors.length;
      }
    }
    if (data2.opencode !== void 0 && func0.call(data2, "opencode")) {
      if (!validate177(data2.opencode, { instancePath: instancePath + "/opencode", parentData: data2, parentDataProperty: "opencode", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate177.errors);
        errors = vErrors.length;
      }
    }
    if (data2.copilot !== void 0 && func0.call(data2, "copilot")) {
      if (!validate177(data2.copilot, { instancePath: instancePath + "/copilot", parentData: data2, parentDataProperty: "copilot", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate177.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate176.errors = vErrors;
  return errors === 0;
}
function validate187(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 == "number" && isFinite(data2)) {
    if (data2 > 100 || isNaN(data2)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    if (data2 < 1 || isNaN(data2)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
  } else {
    const err2 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err2]);
    errors++;
  }
  validate187.errors = vErrors;
  return errors === 0;
}
function validate186(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "fiveHour" || key0 === "weekly" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.fiveHour !== void 0 && func0.call(data2, "fiveHour")) {
      if (!validate187(data2.fiveHour, { instancePath: instancePath + "/fiveHour", parentData: data2, parentDataProperty: "fiveHour", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate187.errors);
        errors = vErrors.length;
      }
    }
    if (data2.weekly !== void 0 && func0.call(data2, "weekly")) {
      if (!validate187(data2.weekly, { instancePath: instancePath + "/weekly", parentData: data2, parentDataProperty: "weekly", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate187.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate186.errors = vErrors;
  return errors === 0;
}
function validate185(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "lines" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.lines !== void 0 && func0.call(data2, "lines")) {
      let data0 = data2.lines;
      if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
        for (const key1 of Object.keys(data0)) {
          if (!(key1 === "claude" || key1 === "codex" || key1 === "antigravity" || key1 === "opencode" || key1 === "copilot" || pattern3.test(key1))) {
            const err1 = { instancePath: instancePath + "/lines", params: { additionalProperty: key1 } };
            vErrors = joined2(vErrors, [err1]);
            errors++;
          }
        }
        if (data0.claude !== void 0 && func0.call(data0, "claude")) {
          if (!validate186(data0.claude, { instancePath: instancePath + "/lines/claude", parentData: data0, parentDataProperty: "claude", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate186.errors);
            errors = vErrors.length;
          }
        }
        if (data0.codex !== void 0 && func0.call(data0, "codex")) {
          if (!validate186(data0.codex, { instancePath: instancePath + "/lines/codex", parentData: data0, parentDataProperty: "codex", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate186.errors);
            errors = vErrors.length;
          }
        }
        if (data0.antigravity !== void 0 && func0.call(data0, "antigravity")) {
          if (!validate186(data0.antigravity, { instancePath: instancePath + "/lines/antigravity", parentData: data0, parentDataProperty: "antigravity", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate186.errors);
            errors = vErrors.length;
          }
        }
        if (data0.opencode !== void 0 && func0.call(data0, "opencode")) {
          if (!validate186(data0.opencode, { instancePath: instancePath + "/lines/opencode", parentData: data0, parentDataProperty: "opencode", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate186.errors);
            errors = vErrors.length;
          }
        }
        if (data0.copilot !== void 0 && func0.call(data0, "copilot")) {
          if (!validate186(data0.copilot, { instancePath: instancePath + "/lines/copilot", parentData: data0, parentDataProperty: "copilot", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate186.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err2 = { instancePath: instancePath + "/lines", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
  } else {
    const err3 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err3]);
    errors++;
  }
  validate185.errors = vErrors;
  return errors === 0;
}
function validate195(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data2 === "claude" || data2 === "codex" || data2 === "antigravity" || data2 === "copilot")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate195.errors = vErrors;
  return errors === 0;
}
function validate196(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data2 === "default" || data2 === "acceptEdits" || data2 === "auto" || data2 === "dontAsk" || data2 === "bypassPermissions")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate196.errors = vErrors;
  return errors === 0;
}
var pattern91 = new RegExp("^Iv[0-9A-Za-z.]{2,64}$", "u");
var pattern93 = new RegExp("^https?:\\/\\/[A-Za-z0-9._:\\[\\]-]+(?:\\/[A-Za-z0-9._~!$&'()*+,;=:@%\\/-]*)?$", "u");
var pattern94 = new RegExp("^(?:https:\\/\\/[A-Za-z0-9._:\\[\\]-]+|http:\\/\\/(?:localhost|127\\.0\\.0\\.1|\\[::1\\])(?::\\d{1,5})?)(?:\\/[A-Za-z0-9._~!$&'()*+,;=:@%\\/-]*)?$", "u");
function validate213(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 === "string") {
    if (!pattern94.test(data2)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate213.errors = vErrors;
  return errors === 0;
}
function validate197(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "tokens" || key0 === "models" || key0 === "signingKey" || key0 === "claudeToken" || key0 === "codexToken" || key0 === "antigravityToken" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.tokens !== void 0 && func0.call(data2, "tokens")) {
      let data0 = data2.tokens;
      if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
        for (const key1 of Object.keys(data0)) {
          if (!(key1 === "github" || key1 === "gitlab" || key1 === "gitea" || key1 === "forgejo" || key1 === "azure" || key1 === "linear" || key1 === "jira" || pattern3.test(key1))) {
            const err1 = { instancePath: instancePath + "/tokens", params: { additionalProperty: key1 } };
            vErrors = joined2(vErrors, [err1]);
            errors++;
          }
        }
        if (data0.github !== void 0 && func0.call(data0, "github")) {
          let data1 = data0.github;
          const _errs6 = errors;
          let valid2 = false;
          const _errs7 = errors;
          if (!validate153(data1, { instancePath: instancePath + "/tokens/github", parentData: data0, parentDataProperty: "github", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate153.errors);
            errors = vErrors.length;
          }
          var _valid0 = _errs7 === errors;
          valid2 = valid2 || _valid0;
          if (!valid2) {
            const _errs8 = errors;
            if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
              if (data1.app === void 0 || !func0.call(data1, "app")) {
                const err2 = { instancePath: instancePath + "/tokens/github", params: { missingProperty: "app" } };
                vErrors = joined2(vErrors, [err2]);
                errors++;
              }
              for (const key2 of Object.keys(data1)) {
                if (!(key2 === "app")) {
                  const err3 = { instancePath: instancePath + "/tokens/github", params: { additionalProperty: key2 } };
                  vErrors = joined2(vErrors, [err3]);
                  errors++;
                }
              }
              if (data1.app !== void 0 && func0.call(data1, "app")) {
                let data22 = data1.app;
                if (data22 && typeof data22 == "object" && !Array.isArray(data22)) {
                  if (data22.client === void 0 || !func0.call(data22, "client")) {
                    const err4 = { instancePath: instancePath + "/tokens/github/app", params: { missingProperty: "client" } };
                    vErrors = joined2(vErrors, [err4]);
                    errors++;
                  }
                  if (data22.key === void 0 || !func0.call(data22, "key")) {
                    const err5 = { instancePath: instancePath + "/tokens/github/app", params: { missingProperty: "key" } };
                    vErrors = joined2(vErrors, [err5]);
                    errors++;
                  }
                  for (const key3 of Object.keys(data22)) {
                    if (!(key3 === "client" || key3 === "key" || key3 === "approve")) {
                      const err6 = { instancePath: instancePath + "/tokens/github/app", params: { additionalProperty: key3 } };
                      vErrors = joined2(vErrors, [err6]);
                      errors++;
                    }
                  }
                  if (data22.client !== void 0 && func0.call(data22, "client")) {
                    let data3 = data22.client;
                    if (typeof data3 === "string") {
                      if (!pattern91.test(data3)) {
                        const err7 = { instancePath: instancePath + "/tokens/github/app/client", params: {} };
                        vErrors = joined2(vErrors, [err7]);
                        errors++;
                      }
                    } else {
                      const err8 = { instancePath: instancePath + "/tokens/github/app/client", params: {} };
                      vErrors = joined2(vErrors, [err8]);
                      errors++;
                    }
                  }
                  if (data22.key !== void 0 && func0.call(data22, "key")) {
                    if (!validate153(data22.key, { instancePath: instancePath + "/tokens/github/app/key", parentData: data22, parentDataProperty: "key", rootData, dynamicAnchors })) {
                      vErrors = joined2(vErrors, validate153.errors);
                      errors = vErrors.length;
                    }
                  }
                  if (data22.approve !== void 0 && func0.call(data22, "approve")) {
                    if (typeof data22.approve !== "boolean") {
                      const err9 = { instancePath: instancePath + "/tokens/github/app/approve", params: {} };
                      vErrors = joined2(vErrors, [err9]);
                      errors++;
                    }
                  }
                } else {
                  const err10 = { instancePath: instancePath + "/tokens/github/app", params: {} };
                  vErrors = joined2(vErrors, [err10]);
                  errors++;
                }
              }
            } else {
              const err11 = { instancePath: instancePath + "/tokens/github", params: {} };
              vErrors = joined2(vErrors, [err11]);
              errors++;
            }
            var _valid0 = _errs8 === errors;
            valid2 = valid2 || _valid0;
          }
          if (!valid2) {
            const err12 = { instancePath: instancePath + "/tokens/github", params: {} };
            vErrors = joined2(vErrors, [err12]);
            errors++;
          } else {
            errors = _errs6;
            if (vErrors !== null) {
              if (_errs6) {
                vErrors.length = _errs6;
              } else {
                vErrors = null;
              }
            }
          }
        }
        if (data0.gitlab !== void 0 && func0.call(data0, "gitlab")) {
          if (!validate153(data0.gitlab, { instancePath: instancePath + "/tokens/gitlab", parentData: data0, parentDataProperty: "gitlab", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate153.errors);
            errors = vErrors.length;
          }
        }
        if (data0.gitea !== void 0 && func0.call(data0, "gitea")) {
          if (!validate153(data0.gitea, { instancePath: instancePath + "/tokens/gitea", parentData: data0, parentDataProperty: "gitea", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate153.errors);
            errors = vErrors.length;
          }
        }
        if (data0.forgejo !== void 0 && func0.call(data0, "forgejo")) {
          if (!validate153(data0.forgejo, { instancePath: instancePath + "/tokens/forgejo", parentData: data0, parentDataProperty: "forgejo", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate153.errors);
            errors = vErrors.length;
          }
        }
        if (data0.azure !== void 0 && func0.call(data0, "azure")) {
          if (!validate153(data0.azure, { instancePath: instancePath + "/tokens/azure", parentData: data0, parentDataProperty: "azure", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate153.errors);
            errors = vErrors.length;
          }
        }
        if (data0.linear !== void 0 && func0.call(data0, "linear")) {
          if (!validate153(data0.linear, { instancePath: instancePath + "/tokens/linear", parentData: data0, parentDataProperty: "linear", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate153.errors);
            errors = vErrors.length;
          }
        }
        if (data0.jira !== void 0 && func0.call(data0, "jira")) {
          if (!validate153(data0.jira, { instancePath: instancePath + "/tokens/jira", parentData: data0, parentDataProperty: "jira", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate153.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err13 = { instancePath: instancePath + "/tokens", params: {} };
        vErrors = joined2(vErrors, [err13]);
        errors++;
      }
    }
    if (data2.models !== void 0 && func0.call(data2, "models")) {
      let data12 = data2.models;
      if (data12 && typeof data12 == "object" && !Array.isArray(data12)) {
        for (const key4 of Object.keys(data12)) {
          if (!(key4 === "openrouter" || key4 === "deepseek" || key4 === "moonshotai" || key4 === "zai" || key4 === "minimax" || key4 === "alibaba" || key4 === "mistral" || key4 === "openai-compatible" || pattern3.test(key4))) {
            const err14 = { instancePath: instancePath + "/models", params: { additionalProperty: key4 } };
            vErrors = joined2(vErrors, [err14]);
            errors++;
          }
        }
        if (data12.openrouter !== void 0 && func0.call(data12, "openrouter")) {
          if (!validate153(data12.openrouter, { instancePath: instancePath + "/models/openrouter", parentData: data12, parentDataProperty: "openrouter", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate153.errors);
            errors = vErrors.length;
          }
        }
        if (data12.deepseek !== void 0 && func0.call(data12, "deepseek")) {
          if (!validate153(data12.deepseek, { instancePath: instancePath + "/models/deepseek", parentData: data12, parentDataProperty: "deepseek", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate153.errors);
            errors = vErrors.length;
          }
        }
        if (data12.moonshotai !== void 0 && func0.call(data12, "moonshotai")) {
          if (!validate153(data12.moonshotai, { instancePath: instancePath + "/models/moonshotai", parentData: data12, parentDataProperty: "moonshotai", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate153.errors);
            errors = vErrors.length;
          }
        }
        if (data12.zai !== void 0 && func0.call(data12, "zai")) {
          if (!validate153(data12.zai, { instancePath: instancePath + "/models/zai", parentData: data12, parentDataProperty: "zai", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate153.errors);
            errors = vErrors.length;
          }
        }
        if (data12.minimax !== void 0 && func0.call(data12, "minimax")) {
          if (!validate153(data12.minimax, { instancePath: instancePath + "/models/minimax", parentData: data12, parentDataProperty: "minimax", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate153.errors);
            errors = vErrors.length;
          }
        }
        if (data12.alibaba !== void 0 && func0.call(data12, "alibaba")) {
          if (!validate153(data12.alibaba, { instancePath: instancePath + "/models/alibaba", parentData: data12, parentDataProperty: "alibaba", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate153.errors);
            errors = vErrors.length;
          }
        }
        if (data12.mistral !== void 0 && func0.call(data12, "mistral")) {
          if (!validate153(data12.mistral, { instancePath: instancePath + "/models/mistral", parentData: data12, parentDataProperty: "mistral", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate153.errors);
            errors = vErrors.length;
          }
        }
        if (data12["openai-compatible"] !== void 0 && func0.call(data12, "openai-compatible")) {
          let data20 = data12["openai-compatible"];
          const _errs36 = errors;
          let valid6 = false;
          const _errs37 = errors;
          if (data20 && typeof data20 == "object" && !Array.isArray(data20)) {
            if (data20.baseUrl === void 0 || !func0.call(data20, "baseUrl")) {
              const err15 = { instancePath: instancePath + "/models/openai-compatible", params: { missingProperty: "baseUrl" } };
              vErrors = joined2(vErrors, [err15]);
              errors++;
            }
            for (const key5 of Object.keys(data20)) {
              if (!(key5 === "baseUrl")) {
                const err16 = { instancePath: instancePath + "/models/openai-compatible", params: { additionalProperty: key5 } };
                vErrors = joined2(vErrors, [err16]);
                errors++;
              }
            }
            if (data20.baseUrl !== void 0 && func0.call(data20, "baseUrl")) {
              let data21 = data20.baseUrl;
              if (typeof data21 === "string") {
                if (!pattern93.test(data21)) {
                  const err17 = { instancePath: instancePath + "/models/openai-compatible/baseUrl", params: {} };
                  vErrors = joined2(vErrors, [err17]);
                  errors++;
                }
              } else {
                const err18 = { instancePath: instancePath + "/models/openai-compatible/baseUrl", params: {} };
                vErrors = joined2(vErrors, [err18]);
                errors++;
              }
            }
          } else {
            const err19 = { instancePath: instancePath + "/models/openai-compatible", params: {} };
            vErrors = joined2(vErrors, [err19]);
            errors++;
          }
          var _valid1 = _errs37 === errors;
          valid6 = valid6 || _valid1;
          if (!valid6) {
            const _errs42 = errors;
            if (data20 && typeof data20 == "object" && !Array.isArray(data20)) {
              if (data20.baseUrl === void 0 || !func0.call(data20, "baseUrl")) {
                const err20 = { instancePath: instancePath + "/models/openai-compatible", params: { missingProperty: "baseUrl" } };
                vErrors = joined2(vErrors, [err20]);
                errors++;
              }
              if (data20.file === void 0 || !func0.call(data20, "file")) {
                const err21 = { instancePath: instancePath + "/models/openai-compatible", params: { missingProperty: "file" } };
                vErrors = joined2(vErrors, [err21]);
                errors++;
              }
              for (const key6 of Object.keys(data20)) {
                if (!(key6 === "baseUrl" || key6 === "file")) {
                  const err22 = { instancePath: instancePath + "/models/openai-compatible", params: { additionalProperty: key6 } };
                  vErrors = joined2(vErrors, [err22]);
                  errors++;
                }
              }
              if (data20.baseUrl !== void 0 && func0.call(data20, "baseUrl")) {
                if (!validate213(data20.baseUrl, { instancePath: instancePath + "/models/openai-compatible/baseUrl", parentData: data20, parentDataProperty: "baseUrl", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate213.errors);
                  errors = vErrors.length;
                }
              }
              if (data20.file !== void 0 && func0.call(data20, "file")) {
                let data23 = data20.file;
                if (typeof data23 === "string") {
                  if (!pattern65.test(data23)) {
                    const err23 = { instancePath: instancePath + "/models/openai-compatible/file", params: {} };
                    vErrors = joined2(vErrors, [err23]);
                    errors++;
                  }
                } else {
                  const err24 = { instancePath: instancePath + "/models/openai-compatible/file", params: {} };
                  vErrors = joined2(vErrors, [err24]);
                  errors++;
                }
              }
            } else {
              const err25 = { instancePath: instancePath + "/models/openai-compatible", params: {} };
              vErrors = joined2(vErrors, [err25]);
              errors++;
            }
            var _valid1 = _errs42 === errors;
            valid6 = valid6 || _valid1;
            if (!valid6) {
              const _errs48 = errors;
              if (data20 && typeof data20 == "object" && !Array.isArray(data20)) {
                if (data20.baseUrl === void 0 || !func0.call(data20, "baseUrl")) {
                  const err26 = { instancePath: instancePath + "/models/openai-compatible", params: { missingProperty: "baseUrl" } };
                  vErrors = joined2(vErrors, [err26]);
                  errors++;
                }
                if (data20.command === void 0 || !func0.call(data20, "command")) {
                  const err27 = { instancePath: instancePath + "/models/openai-compatible", params: { missingProperty: "command" } };
                  vErrors = joined2(vErrors, [err27]);
                  errors++;
                }
                for (const key7 of Object.keys(data20)) {
                  if (!(key7 === "baseUrl" || key7 === "command")) {
                    const err28 = { instancePath: instancePath + "/models/openai-compatible", params: { additionalProperty: key7 } };
                    vErrors = joined2(vErrors, [err28]);
                    errors++;
                  }
                }
                if (data20.baseUrl !== void 0 && func0.call(data20, "baseUrl")) {
                  if (!validate213(data20.baseUrl, { instancePath: instancePath + "/models/openai-compatible/baseUrl", parentData: data20, parentDataProperty: "baseUrl", rootData, dynamicAnchors })) {
                    vErrors = joined2(vErrors, validate213.errors);
                    errors = vErrors.length;
                  }
                }
                if (data20.command !== void 0 && func0.call(data20, "command")) {
                  if (!validate154(data20.command, { instancePath: instancePath + "/models/openai-compatible/command", parentData: data20, parentDataProperty: "command", rootData, dynamicAnchors })) {
                    vErrors = joined2(vErrors, validate154.errors);
                    errors = vErrors.length;
                  }
                }
              } else {
                const err29 = { instancePath: instancePath + "/models/openai-compatible", params: {} };
                vErrors = joined2(vErrors, [err29]);
                errors++;
              }
              var _valid1 = _errs48 === errors;
              valid6 = valid6 || _valid1;
            }
          }
          if (!valid6) {
            const err30 = { instancePath: instancePath + "/models/openai-compatible", params: {} };
            vErrors = joined2(vErrors, [err30]);
            errors++;
          } else {
            errors = _errs36;
            if (vErrors !== null) {
              if (_errs36) {
                vErrors.length = _errs36;
              } else {
                vErrors = null;
              }
            }
          }
        }
      } else {
        const err31 = { instancePath: instancePath + "/models", params: {} };
        vErrors = joined2(vErrors, [err31]);
        errors++;
      }
    }
    if (data2.signingKey !== void 0 && func0.call(data2, "signingKey")) {
      if (!validate153(data2.signingKey, { instancePath: instancePath + "/signingKey", parentData: data2, parentDataProperty: "signingKey", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate153.errors);
        errors = vErrors.length;
      }
    }
    if (data2.claudeToken !== void 0 && func0.call(data2, "claudeToken")) {
      if (!validate153(data2.claudeToken, { instancePath: instancePath + "/claudeToken", parentData: data2, parentDataProperty: "claudeToken", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate153.errors);
        errors = vErrors.length;
      }
    }
    if (data2.codexToken !== void 0 && func0.call(data2, "codexToken")) {
      if (!validate153(data2.codexToken, { instancePath: instancePath + "/codexToken", parentData: data2, parentDataProperty: "codexToken", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate153.errors);
        errors = vErrors.length;
      }
    }
    if (data2.antigravityToken !== void 0 && func0.call(data2, "antigravityToken")) {
      if (!validate153(data2.antigravityToken, { instancePath: instancePath + "/antigravityToken", parentData: data2, parentDataProperty: "antigravityToken", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate153.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err32 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err32]);
    errors++;
  }
  validate197.errors = vErrors;
  return errors === 0;
}
function validate221(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if (!(data2 === "plain" || data2 === "terminal" || data2 === "orca")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (!validate178(data2, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
      vErrors = joined2(vErrors, validate178.errors);
      errors = vErrors.length;
    }
    var _valid0 = _errs2 === errors;
    valid0 = valid0 || _valid0;
  }
  if (!valid0) {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  } else {
    errors = _errs0;
    if (vErrors !== null) {
      if (_errs0) {
        vErrors.length = _errs0;
      } else {
        vErrors = null;
      }
    }
  }
  validate221.errors = vErrors;
  return errors === 0;
}
function validate223(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data2 === "none" || data2 === "srt" || data2 === "podman" || data2 === "docker")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate223.errors = vErrors;
  return errors === 0;
}
var pattern96 = new RegExp("^(?=.{1,253}$)(?:\\*\\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$", "u");
function validate224(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data2)) {
    if (data2.length < 1) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    const len0 = data2.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data2[i0];
      if (typeof data0 === "string") {
        if (!pattern96.test(data0)) {
          const err1 = { instancePath: instancePath + "/" + i0, params: {} };
          vErrors = joined2(vErrors, [err1]);
          errors++;
        }
      } else {
        const err2 = { instancePath: instancePath + "/" + i0, params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
  } else {
    const err3 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err3]);
    errors++;
  }
  validate224.errors = vErrors;
  return errors === 0;
}
var pattern97 = new RegExp("^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$", "u");
function validate225(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 === "string") {
    if (!pattern97.test(data2)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate225.errors = vErrors;
  return errors === 0;
}
function validate226(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 === "string") {
    if (!pattern97.test(data2)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate226.errors = vErrors;
  return errors === 0;
}
function validate227(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data2)) {
    if (data2.length < 1) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    const len0 = data2.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data2[i0];
      if (typeof data0 === "string") {
        if (!pattern36.test(data0)) {
          const err1 = { instancePath: instancePath + "/" + i0, params: {} };
          vErrors = joined2(vErrors, [err1]);
          errors++;
        }
      } else {
        const err2 = { instancePath: instancePath + "/" + i0, params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
  } else {
    const err3 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err3]);
    errors++;
  }
  validate227.errors = vErrors;
  return errors === 0;
}
function validate228(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 !== "boolean") {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate228.errors = vErrors;
  return errors === 0;
}
function validate229(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data2 === "podman" || data2 === "docker")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate229.errors = vErrors;
  return errors === 0;
}
function validate231(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data2 == "number" && (!(data2 % 1) && !isNaN(data2)) && isFinite(data2))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data2 == "number" && isFinite(data2)) {
    if (data2 > 168 || isNaN(data2)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data2 < 1 || isNaN(data2)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate231.errors = vErrors;
  return errors === 0;
}
function validate230(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "tokens" || key0 === "outputTokens" || key0 === "minutes" || key0 === "waits" || key0 === "progress" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.tokens !== void 0 && func0.call(data2, "tokens")) {
      if (typeof data2.tokens !== "boolean") {
        const err1 = { instancePath: instancePath + "/tokens", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data2.outputTokens !== void 0 && func0.call(data2, "outputTokens")) {
      if (typeof data2.outputTokens !== "boolean") {
        const err2 = { instancePath: instancePath + "/outputTokens", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data2.minutes !== void 0 && func0.call(data2, "minutes")) {
      if (typeof data2.minutes !== "boolean") {
        const err3 = { instancePath: instancePath + "/minutes", params: {} };
        vErrors = joined2(vErrors, [err3]);
        errors++;
      }
    }
    if (data2.waits !== void 0 && func0.call(data2, "waits")) {
      let data3 = data2.waits;
      const _errs9 = errors;
      let valid1 = false;
      const _errs10 = errors;
      if (false !== data3) {
        const err4 = { instancePath: instancePath + "/waits", params: {} };
        vErrors = joined2(vErrors, [err4]);
        errors++;
      }
      var _valid0 = _errs10 === errors;
      valid1 = valid1 || _valid0;
      if (!valid1) {
        const _errs11 = errors;
        if (!validate231(data3, { instancePath: instancePath + "/waits", parentData: data2, parentDataProperty: "waits", rootData, dynamicAnchors })) {
          vErrors = joined2(vErrors, validate231.errors);
          errors = vErrors.length;
        }
        var _valid0 = _errs11 === errors;
        valid1 = valid1 || _valid0;
      }
      if (!valid1) {
        const err5 = { instancePath: instancePath + "/waits", params: {} };
        vErrors = joined2(vErrors, [err5]);
        errors++;
      } else {
        errors = _errs9;
        if (vErrors !== null) {
          if (_errs9) {
            vErrors.length = _errs9;
          } else {
            vErrors = null;
          }
        }
      }
    }
    if (data2.progress !== void 0 && func0.call(data2, "progress")) {
      if (typeof data2.progress !== "boolean") {
        const err6 = { instancePath: instancePath + "/progress", params: {} };
        vErrors = joined2(vErrors, [err6]);
        errors++;
      }
    }
  } else {
    const err7 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err7]);
    errors++;
  }
  validate230.errors = vErrors;
  return errors === 0;
}
function validate234(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data2 == "number" && (!(data2 % 1) && !isNaN(data2)) && isFinite(data2))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data2 == "number" && isFinite(data2)) {
    if (data2 > 128 || isNaN(data2)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data2 < 1 || isNaN(data2)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate234.errors = vErrors;
  return errors === 0;
}
function validate233(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if ("auto" !== data2) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (!validate234(data2, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
      vErrors = joined2(vErrors, validate234.errors);
      errors = vErrors.length;
    }
    var _valid0 = _errs2 === errors;
    valid0 = valid0 || _valid0;
  }
  if (!valid0) {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  } else {
    errors = _errs0;
    if (vErrors !== null) {
      if (_errs0) {
        vErrors.length = _errs0;
      } else {
        vErrors = null;
      }
    }
  }
  validate233.errors = vErrors;
  return errors === 0;
}
function validate236(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data2 == "number" && (!(data2 % 1) && !isNaN(data2)) && isFinite(data2))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data2 == "number" && isFinite(data2)) {
    if (data2 > 1e3 || isNaN(data2)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data2 < 1 || isNaN(data2)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate236.errors = vErrors;
  return errors === 0;
}
function validate237(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data2 == "number" && (!(data2 % 1) && !isNaN(data2)) && isFinite(data2))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data2 == "number" && isFinite(data2)) {
    if (data2 > 1e3 || isNaN(data2)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data2 < 1 || isNaN(data2)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate237.errors = vErrors;
  return errors === 0;
}
function validate238(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if (false !== data2) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (!validate93(data2, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
      vErrors = joined2(vErrors, validate93.errors);
      errors = vErrors.length;
    }
    var _valid0 = _errs2 === errors;
    valid0 = valid0 || _valid0;
  }
  if (!valid0) {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  } else {
    errors = _errs0;
    if (vErrors !== null) {
      if (_errs0) {
        vErrors.length = _errs0;
      } else {
        vErrors = null;
      }
    }
  }
  validate238.errors = vErrors;
  return errors === 0;
}
function validate240(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if (false !== data2) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (!validate95(data2, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
      vErrors = joined2(vErrors, validate95.errors);
      errors = vErrors.length;
    }
    var _valid0 = _errs2 === errors;
    valid0 = valid0 || _valid0;
  }
  if (!valid0) {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  } else {
    errors = _errs0;
    if (vErrors !== null) {
      if (_errs0) {
        vErrors.length = _errs0;
      } else {
        vErrors = null;
      }
    }
  }
  validate240.errors = vErrors;
  return errors === 0;
}
function validate242(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data2 == "number" && (!(data2 % 1) && !isNaN(data2)) && isFinite(data2))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data2 == "number" && isFinite(data2)) {
    if (data2 > 168 || isNaN(data2)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data2 < 1 || isNaN(data2)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate242.errors = vErrors;
  return errors === 0;
}
var pattern102 = new RegExp("^([01]\\d|2[0-3]):[0-5]\\d$", "u");
function validate243(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "cleanupTime" || key0 === "logLevel" || key0 === "logDays" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.cleanupTime !== void 0 && func0.call(data2, "cleanupTime")) {
      let data0 = data2.cleanupTime;
      if (typeof data0 === "string") {
        if (!pattern102.test(data0)) {
          const err1 = { instancePath: instancePath + "/cleanupTime", params: {} };
          vErrors = joined2(vErrors, [err1]);
          errors++;
        }
      } else {
        const err2 = { instancePath: instancePath + "/cleanupTime", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data2.logLevel !== void 0 && func0.call(data2, "logLevel")) {
      let data1 = data2.logLevel;
      if (!(data1 === "off" || data1 === "error" || data1 === "warn" || data1 === "info" || data1 === "debug")) {
        const err3 = { instancePath: instancePath + "/logLevel", params: {} };
        vErrors = joined2(vErrors, [err3]);
        errors++;
      }
    }
    if (data2.logDays !== void 0 && func0.call(data2, "logDays")) {
      let data22 = data2.logDays;
      if (!(typeof data22 == "number" && (!(data22 % 1) && !isNaN(data22)) && isFinite(data22))) {
        const err4 = { instancePath: instancePath + "/logDays", params: {} };
        vErrors = joined2(vErrors, [err4]);
        errors++;
      }
      if (typeof data22 == "number" && isFinite(data22)) {
        if (data22 > 365 || isNaN(data22)) {
          const err5 = { instancePath: instancePath + "/logDays", params: {} };
          vErrors = joined2(vErrors, [err5]);
          errors++;
        }
        if (data22 < 7 || isNaN(data22)) {
          const err6 = { instancePath: instancePath + "/logDays", params: {} };
          vErrors = joined2(vErrors, [err6]);
          errors++;
        }
      }
    }
  } else {
    const err7 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err7]);
    errors++;
  }
  validate243.errors = vErrors;
  return errors === 0;
}
function validate244(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "stalePollMinutes" || key0 === "failedTaskHours" || key0 === "usageNearPoints" || key0 === "stuckMinutes" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.stalePollMinutes !== void 0 && func0.call(data2, "stalePollMinutes")) {
      if (!validate93(data2.stalePollMinutes, { instancePath: instancePath + "/stalePollMinutes", parentData: data2, parentDataProperty: "stalePollMinutes", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate93.errors);
        errors = vErrors.length;
      }
    }
    if (data2.failedTaskHours !== void 0 && func0.call(data2, "failedTaskHours")) {
      let data1 = data2.failedTaskHours;
      if (!(typeof data1 == "number" && (!(data1 % 1) && !isNaN(data1)) && isFinite(data1))) {
        const err1 = { instancePath: instancePath + "/failedTaskHours", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
      if (typeof data1 == "number" && isFinite(data1)) {
        if (data1 > 8760 || isNaN(data1)) {
          const err2 = { instancePath: instancePath + "/failedTaskHours", params: {} };
          vErrors = joined2(vErrors, [err2]);
          errors++;
        }
        if (data1 < 1 || isNaN(data1)) {
          const err3 = { instancePath: instancePath + "/failedTaskHours", params: {} };
          vErrors = joined2(vErrors, [err3]);
          errors++;
        }
      }
    }
    if (data2.usageNearPoints !== void 0 && func0.call(data2, "usageNearPoints")) {
      if (!validate99(data2.usageNearPoints, { instancePath: instancePath + "/usageNearPoints", parentData: data2, parentDataProperty: "usageNearPoints", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate99.errors);
        errors = vErrors.length;
      }
    }
    if (data2.stuckMinutes !== void 0 && func0.call(data2, "stuckMinutes")) {
      if (!validate93(data2.stuckMinutes, { instancePath: instancePath + "/stuckMinutes", parentData: data2, parentDataProperty: "stuckMinutes", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate93.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err4 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err4]);
    errors++;
  }
  validate244.errors = vErrors;
  return errors === 0;
}
function validate248(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data2 === "high" || data2 === "normal" || data2 === "low")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate248.errors = vErrors;
  return errors === 0;
}
function validate249(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "maxWorkers" || key0 === "maxOpenPullRequests" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.maxWorkers !== void 0 && func0.call(data2, "maxWorkers")) {
      if (!validate234(data2.maxWorkers, { instancePath: instancePath + "/maxWorkers", parentData: data2, parentDataProperty: "maxWorkers", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate234.errors);
        errors = vErrors.length;
      }
    }
    if (data2.maxOpenPullRequests !== void 0 && func0.call(data2, "maxOpenPullRequests")) {
      if (!validate104(data2.maxOpenPullRequests, { instancePath: instancePath + "/maxOpenPullRequests", parentData: data2, parentDataProperty: "maxOpenPullRequests", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate104.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate249.errors = vErrors;
  return errors === 0;
}
function validate253(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data2 === "all" || data2 === "mine" || data2 === "mine-and-shared")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate253.errors = vErrors;
  return errors === 0;
}
function validate255(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if (!(data2 === "plain" || data2 === "terminal" || data2 === "orca")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (!validate178(data2, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
      vErrors = joined2(vErrors, validate178.errors);
      errors = vErrors.length;
    }
    var _valid0 = _errs2 === errors;
    valid0 = valid0 || _valid0;
  }
  if (!valid0) {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  } else {
    errors = _errs0;
    if (vErrors !== null) {
      if (_errs0) {
        vErrors.length = _errs0;
      } else {
        vErrors = null;
      }
    }
  }
  validate255.errors = vErrors;
  return errors === 0;
}
function validate258(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if ("auto" !== data2) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (!validate234(data2, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
      vErrors = joined2(vErrors, validate234.errors);
      errors = vErrors.length;
    }
    var _valid0 = _errs2 === errors;
    valid0 = valid0 || _valid0;
  }
  if (!valid0) {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  } else {
    errors = _errs0;
    if (vErrors !== null) {
      if (_errs0) {
        vErrors.length = _errs0;
      } else {
        vErrors = null;
      }
    }
  }
  validate258.errors = vErrors;
  return errors === 0;
}
function validate262(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if (false !== data2) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (!validate93(data2, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
      vErrors = joined2(vErrors, validate93.errors);
      errors = vErrors.length;
    }
    var _valid0 = _errs2 === errors;
    valid0 = valid0 || _valid0;
  }
  if (!valid0) {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  } else {
    errors = _errs0;
    if (vErrors !== null) {
      if (_errs0) {
        vErrors.length = _errs0;
      } else {
        vErrors = null;
      }
    }
  }
  validate262.errors = vErrors;
  return errors === 0;
}
function validate252(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "workMode" || key0 === "whoseWork" || key0 === "priority" || key0 === "autonomy" || key0 === "session" || key0 === "maxWorkers" || key0 === "maxOpenPullRequests" || key0 === "maxTokensPerWeek" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.workMode !== void 0 && func0.call(data2, "workMode")) {
      let data0 = data2.workMode;
      if (!(data0 === "off" || data0 === "maintain" || data0 === "active")) {
        const err1 = { instancePath: instancePath + "/workMode", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data2.whoseWork !== void 0 && func0.call(data2, "whoseWork")) {
      if (!validate253(data2.whoseWork, { instancePath: instancePath + "/whoseWork", parentData: data2, parentDataProperty: "whoseWork", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate253.errors);
        errors = vErrors.length;
      }
    }
    if (data2.priority !== void 0 && func0.call(data2, "priority")) {
      let data22 = data2.priority;
      if (!(data22 === "high" || data22 === "normal" || data22 === "low")) {
        const err2 = { instancePath: instancePath + "/priority", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data2.session !== void 0 && func0.call(data2, "session")) {
      if (!validate255(data2.session, { instancePath: instancePath + "/session", parentData: data2, parentDataProperty: "session", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate255.errors);
        errors = vErrors.length;
      }
    }
    if (data2.maxWorkers !== void 0 && func0.call(data2, "maxWorkers")) {
      if (!validate258(data2.maxWorkers, { instancePath: instancePath + "/maxWorkers", parentData: data2, parentDataProperty: "maxWorkers", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate258.errors);
        errors = vErrors.length;
      }
    }
    if (data2.maxOpenPullRequests !== void 0 && func0.call(data2, "maxOpenPullRequests")) {
      if (!validate104(data2.maxOpenPullRequests, { instancePath: instancePath + "/maxOpenPullRequests", parentData: data2, parentDataProperty: "maxOpenPullRequests", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate104.errors);
        errors = vErrors.length;
      }
    }
    if (data2.maxTokensPerWeek !== void 0 && func0.call(data2, "maxTokensPerWeek")) {
      if (!validate262(data2.maxTokensPerWeek, { instancePath: instancePath + "/maxTokensPerWeek", parentData: data2, parentDataProperty: "maxTokensPerWeek", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate262.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err3 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err3]);
    errors++;
  }
  validate252.errors = vErrors;
  return errors === 0;
}
var schema105 = { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "path": {}, "watched": { "type": "boolean" }, "workMode": { "enum": ["off", "maintain", "active"] }, "whoseWork": { "$ref": "shared30" }, "priority": { "enum": ["high", "normal", "low"] }, "autonomy": {}, "session": { "$ref": "shared31" }, "maxWorkers": { "$ref": "shared32" }, "maxOpenPullRequests": { "$ref": "shared9" }, "maxTokensPerWeek": { "$ref": "shared33" }, "areas": {}, "try": { "type": "array", "minItems": 1, "items": { "$ref": "shared14" } } } };
function validate265(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(func0.call(schema105.properties, key0) || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.watched !== void 0 && func0.call(data2, "watched")) {
      if (typeof data2.watched !== "boolean") {
        const err1 = { instancePath: instancePath + "/watched", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data2.workMode !== void 0 && func0.call(data2, "workMode")) {
      let data1 = data2.workMode;
      if (!(data1 === "off" || data1 === "maintain" || data1 === "active")) {
        const err2 = { instancePath: instancePath + "/workMode", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data2.whoseWork !== void 0 && func0.call(data2, "whoseWork")) {
      if (!validate253(data2.whoseWork, { instancePath: instancePath + "/whoseWork", parentData: data2, parentDataProperty: "whoseWork", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate253.errors);
        errors = vErrors.length;
      }
    }
    if (data2.priority !== void 0 && func0.call(data2, "priority")) {
      let data3 = data2.priority;
      if (!(data3 === "high" || data3 === "normal" || data3 === "low")) {
        const err3 = { instancePath: instancePath + "/priority", params: {} };
        vErrors = joined2(vErrors, [err3]);
        errors++;
      }
    }
    if (data2.session !== void 0 && func0.call(data2, "session")) {
      if (!validate255(data2.session, { instancePath: instancePath + "/session", parentData: data2, parentDataProperty: "session", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate255.errors);
        errors = vErrors.length;
      }
    }
    if (data2.maxWorkers !== void 0 && func0.call(data2, "maxWorkers")) {
      if (!validate258(data2.maxWorkers, { instancePath: instancePath + "/maxWorkers", parentData: data2, parentDataProperty: "maxWorkers", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate258.errors);
        errors = vErrors.length;
      }
    }
    if (data2.maxOpenPullRequests !== void 0 && func0.call(data2, "maxOpenPullRequests")) {
      if (!validate104(data2.maxOpenPullRequests, { instancePath: instancePath + "/maxOpenPullRequests", parentData: data2, parentDataProperty: "maxOpenPullRequests", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate104.errors);
        errors = vErrors.length;
      }
    }
    if (data2.maxTokensPerWeek !== void 0 && func0.call(data2, "maxTokensPerWeek")) {
      if (!validate262(data2.maxTokensPerWeek, { instancePath: instancePath + "/maxTokensPerWeek", parentData: data2, parentDataProperty: "maxTokensPerWeek", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate262.errors);
        errors = vErrors.length;
      }
    }
    if (data2.try !== void 0 && func0.call(data2, "try")) {
      let data8 = data2.try;
      if (Array.isArray(data8)) {
        if (data8.length < 1) {
          const err4 = { instancePath: instancePath + "/try", params: {} };
          vErrors = joined2(vErrors, [err4]);
          errors++;
        }
        const len0 = data8.length;
        for (let i0 = 0; i0 < len0; i0++) {
          if (!validate133(data8[i0], { instancePath: instancePath + "/try/" + i0, parentData: data8, parentDataProperty: i0, rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate133.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err5 = { instancePath: instancePath + "/try", params: {} };
        vErrors = joined2(vErrors, [err5]);
        errors++;
      }
    }
  } else {
    const err6 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err6]);
    errors++;
  }
  validate265.errors = vErrors;
  return errors === 0;
}
function validate272(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(key0 === "maxWorkers" || key0 === "maxOpenPullRequests" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.maxWorkers !== void 0 && func0.call(data2, "maxWorkers")) {
      if (!validate258(data2.maxWorkers, { instancePath: instancePath + "/maxWorkers", parentData: data2, parentDataProperty: "maxWorkers", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate258.errors);
        errors = vErrors.length;
      }
    }
    if (data2.maxOpenPullRequests !== void 0 && func0.call(data2, "maxOpenPullRequests")) {
      if (!validate104(data2.maxOpenPullRequests, { instancePath: instancePath + "/maxOpenPullRequests", parentData: data2, parentDataProperty: "maxOpenPullRequests", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate104.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate272.errors = vErrors;
  return errors === 0;
}
var pattern111 = new RegExp("^(?!\\/)[^\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,200}$", "u");
var pattern112 = new RegExp("^[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,100}$", "u");
var pattern113 = new RegExp("^(?:[a-z][a-z0-9-]{0,62}[a-z0-9]\\/)?[a-z][a-z0-9-]{0,62}[a-z0-9]$", "u");
function validate276(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 === "string") {
    if (!pattern113.test(data2)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate276.errors = vErrors;
  return errors === 0;
}
var pattern114 = new RegExp("^[a-z][a-z0-9-]{0,63}$", "u");
function validate278(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data2 === "string") {
    if (!pattern114.test(data2)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate278.errors = vErrors;
  return errors === 0;
}
function validate275(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data2)) {
    if (data2.length > 50) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    const len0 = data2.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data2[i0];
      if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
        if (data0.when === void 0 || !func0.call(data0, "when")) {
          const err1 = { instancePath: instancePath + "/" + i0, params: { missingProperty: "when" } };
          vErrors = joined2(vErrors, [err1]);
          errors++;
        }
        if (data0.template === void 0 || !func0.call(data0, "template")) {
          const err2 = { instancePath: instancePath + "/" + i0, params: { missingProperty: "template" } };
          vErrors = joined2(vErrors, [err2]);
          errors++;
        }
        for (const key0 of Object.keys(data0)) {
          if (!(key0 === "when" || key0 === "template" || key0 === "step" || pattern3.test(key0))) {
            const err3 = { instancePath: instancePath + "/" + i0, params: { additionalProperty: key0 } };
            vErrors = joined2(vErrors, [err3]);
            errors++;
          }
        }
        if (data0.when !== void 0 && func0.call(data0, "when")) {
          let data1 = data0.when;
          if (data1 && typeof data1 == "object" && !Array.isArray(data1)) {
            for (const key1 of Object.keys(data1)) {
              if (!(key1 === "risk" || key1 === "repo" || key1 === "paths" || key1 === "labels" || pattern3.test(key1))) {
                const err4 = { instancePath: instancePath + "/" + i0 + "/when", params: { additionalProperty: key1 } };
                vErrors = joined2(vErrors, [err4]);
                errors++;
              }
            }
            if (data1.risk !== void 0 && func0.call(data1, "risk")) {
              let data22 = data1.risk;
              if (Array.isArray(data22)) {
                if (data22.length > 50) {
                  const err5 = { instancePath: instancePath + "/" + i0 + "/when/risk", params: {} };
                  vErrors = joined2(vErrors, [err5]);
                  errors++;
                }
                if (data22.length < 1) {
                  const err6 = { instancePath: instancePath + "/" + i0 + "/when/risk", params: {} };
                  vErrors = joined2(vErrors, [err6]);
                  errors++;
                }
                const len1 = data22.length;
                for (let i1 = 0; i1 < len1; i1++) {
                  let data3 = data22[i1];
                  if (typeof data3 !== "string") {
                    const err7 = { instancePath: instancePath + "/" + i0 + "/when/risk/" + i1, params: {} };
                    vErrors = joined2(vErrors, [err7]);
                    errors++;
                  }
                  if (!(data3 === "low" || data3 === "medium" || data3 === "high" || data3 === "critical")) {
                    const err8 = { instancePath: instancePath + "/" + i0 + "/when/risk/" + i1, params: {} };
                    vErrors = joined2(vErrors, [err8]);
                    errors++;
                  }
                }
                let i2 = data22.length;
                if (i2 > 1) {
                  const indices0 = Object.create(emptyObj0);
                  for (; i2--; ) {
                    let item0 = data22[i2];
                    if (typeof item0 !== "string") {
                      continue;
                    }
                    if (typeof indices0[item0] == "number") {
                      const err9 = { instancePath: instancePath + "/" + i0 + "/when/risk", params: {} };
                      vErrors = joined2(vErrors, [err9]);
                      errors++;
                      break;
                    }
                    indices0[item0] = i2;
                  }
                }
              } else {
                const err10 = { instancePath: instancePath + "/" + i0 + "/when/risk", params: {} };
                vErrors = joined2(vErrors, [err10]);
                errors++;
              }
            }
            if (data1.repo !== void 0 && func0.call(data1, "repo")) {
              let data4 = data1.repo;
              if (Array.isArray(data4)) {
                if (data4.length > 50) {
                  const err11 = { instancePath: instancePath + "/" + i0 + "/when/repo", params: {} };
                  vErrors = joined2(vErrors, [err11]);
                  errors++;
                }
                if (data4.length < 1) {
                  const err12 = { instancePath: instancePath + "/" + i0 + "/when/repo", params: {} };
                  vErrors = joined2(vErrors, [err12]);
                  errors++;
                }
                const len2 = data4.length;
                for (let i3 = 0; i3 < len2; i3++) {
                  let data5 = data4[i3];
                  if (typeof data5 === "string") {
                    if (!pattern33.test(data5)) {
                      const err13 = { instancePath: instancePath + "/" + i0 + "/when/repo/" + i3, params: {} };
                      vErrors = joined2(vErrors, [err13]);
                      errors++;
                    }
                  } else {
                    const err14 = { instancePath: instancePath + "/" + i0 + "/when/repo/" + i3, params: {} };
                    vErrors = joined2(vErrors, [err14]);
                    errors++;
                  }
                }
                let i4 = data4.length;
                if (i4 > 1) {
                  const indices1 = Object.create(emptyObj0);
                  for (; i4--; ) {
                    let item1 = data4[i4];
                    if (typeof item1 !== "string") {
                      continue;
                    }
                    if (typeof indices1[item1] == "number") {
                      const err15 = { instancePath: instancePath + "/" + i0 + "/when/repo", params: {} };
                      vErrors = joined2(vErrors, [err15]);
                      errors++;
                      break;
                    }
                    indices1[item1] = i4;
                  }
                }
              } else {
                const err16 = { instancePath: instancePath + "/" + i0 + "/when/repo", params: {} };
                vErrors = joined2(vErrors, [err16]);
                errors++;
              }
            }
            if (data1.paths !== void 0 && func0.call(data1, "paths")) {
              let data6 = data1.paths;
              if (Array.isArray(data6)) {
                if (data6.length > 50) {
                  const err17 = { instancePath: instancePath + "/" + i0 + "/when/paths", params: {} };
                  vErrors = joined2(vErrors, [err17]);
                  errors++;
                }
                if (data6.length < 1) {
                  const err18 = { instancePath: instancePath + "/" + i0 + "/when/paths", params: {} };
                  vErrors = joined2(vErrors, [err18]);
                  errors++;
                }
                const len3 = data6.length;
                for (let i5 = 0; i5 < len3; i5++) {
                  let data7 = data6[i5];
                  if (typeof data7 === "string") {
                    if (!pattern111.test(data7)) {
                      const err19 = { instancePath: instancePath + "/" + i0 + "/when/paths/" + i5, params: {} };
                      vErrors = joined2(vErrors, [err19]);
                      errors++;
                    }
                  } else {
                    const err20 = { instancePath: instancePath + "/" + i0 + "/when/paths/" + i5, params: {} };
                    vErrors = joined2(vErrors, [err20]);
                    errors++;
                  }
                }
                let i6 = data6.length;
                if (i6 > 1) {
                  const indices2 = Object.create(emptyObj0);
                  for (; i6--; ) {
                    let item2 = data6[i6];
                    if (typeof item2 !== "string") {
                      continue;
                    }
                    if (typeof indices2[item2] == "number") {
                      const err21 = { instancePath: instancePath + "/" + i0 + "/when/paths", params: {} };
                      vErrors = joined2(vErrors, [err21]);
                      errors++;
                      break;
                    }
                    indices2[item2] = i6;
                  }
                }
              } else {
                const err22 = { instancePath: instancePath + "/" + i0 + "/when/paths", params: {} };
                vErrors = joined2(vErrors, [err22]);
                errors++;
              }
            }
            if (data1.labels !== void 0 && func0.call(data1, "labels")) {
              let data8 = data1.labels;
              if (Array.isArray(data8)) {
                if (data8.length > 50) {
                  const err23 = { instancePath: instancePath + "/" + i0 + "/when/labels", params: {} };
                  vErrors = joined2(vErrors, [err23]);
                  errors++;
                }
                if (data8.length < 1) {
                  const err24 = { instancePath: instancePath + "/" + i0 + "/when/labels", params: {} };
                  vErrors = joined2(vErrors, [err24]);
                  errors++;
                }
                const len4 = data8.length;
                for (let i7 = 0; i7 < len4; i7++) {
                  let data9 = data8[i7];
                  if (typeof data9 === "string") {
                    if (!pattern112.test(data9)) {
                      const err25 = { instancePath: instancePath + "/" + i0 + "/when/labels/" + i7, params: {} };
                      vErrors = joined2(vErrors, [err25]);
                      errors++;
                    }
                  } else {
                    const err26 = { instancePath: instancePath + "/" + i0 + "/when/labels/" + i7, params: {} };
                    vErrors = joined2(vErrors, [err26]);
                    errors++;
                  }
                }
                let i8 = data8.length;
                if (i8 > 1) {
                  const indices3 = Object.create(emptyObj0);
                  for (; i8--; ) {
                    let item3 = data8[i8];
                    if (typeof item3 !== "string") {
                      continue;
                    }
                    if (typeof indices3[item3] == "number") {
                      const err27 = { instancePath: instancePath + "/" + i0 + "/when/labels", params: {} };
                      vErrors = joined2(vErrors, [err27]);
                      errors++;
                      break;
                    }
                    indices3[item3] = i8;
                  }
                }
              } else {
                const err28 = { instancePath: instancePath + "/" + i0 + "/when/labels", params: {} };
                vErrors = joined2(vErrors, [err28]);
                errors++;
              }
            }
          } else {
            const err29 = { instancePath: instancePath + "/" + i0 + "/when", params: {} };
            vErrors = joined2(vErrors, [err29]);
            errors++;
          }
        }
        if (data0.template !== void 0 && func0.call(data0, "template")) {
          if (!validate276(data0.template, { instancePath: instancePath + "/" + i0 + "/template", parentData: data0, parentDataProperty: "template", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate276.errors);
            errors = vErrors.length;
          }
        }
        if (data0.step !== void 0 && func0.call(data0, "step")) {
          if (!validate278(data0.step, { instancePath: instancePath + "/" + i0 + "/step", parentData: data0, parentDataProperty: "step", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate278.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err30 = { instancePath: instancePath + "/" + i0, params: {} };
        vErrors = joined2(vErrors, [err30]);
        errors++;
      }
    }
  } else {
    const err31 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err31]);
    errors++;
  }
  validate275.errors = vErrors;
  return errors === 0;
}
var schema110 = { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "enabled": { "type": "boolean" }, "trigger": { "enum": ["issue.opened", "issue.labeled", "issue.unlabeled", "issue.assigned", "issue.commented", "issue.closed", "issue.reopened", "issue.status-changed", "issue.matched", "pr.opened", "pr.ready", "pr.review-requested", "pr.reviewed", "pr.checks-failed", "pr.checks-passed", "pr.conflicted", "pr.needs-care", "pr.merged", "pr.closed", "release.published", "workflow.completed", "branch.pushed", "branch.red", "alert.opened", "run.ended", "merges", "schedule"] }, "at": { "type": "string", "pattern": "^(?:every (?:[1-46]|8|12|24)h|(?:daily|weekdays|(?:2w )?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)|1st|2nd|3rd|[4-9]th|1\\dth|20th|21st|22nd|23rd|2[4-8]th) (?:[01]\\d|2[0-3]):[0-5]\\d)$" }, "count": { "$ref": "shared36" }, "filter": { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "labels": { "$ref": "shared37" }, "authors": { "$ref": "shared37" }, "assignees": { "$ref": "shared37" }, "statuses": { "$ref": "shared37" }, "query": { "$ref": "shared37" }, "branches": { "$ref": "shared37" }, "reviewers": { "$ref": "shared37" }, "states": { "$ref": "shared37" }, "workflows": { "$ref": "shared37" }, "conclusions": { "$ref": "shared37" }, "templates": { "$ref": "shared37" }, "outcomes": { "$ref": "shared37" } } }, "flow": { "$ref": "shared34" }, "step": { "$ref": "shared35" }, "activeHours": { "$ref": "shared6" }, "timezone": {}, "maxRunsPerWindow": { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "runs": { "$ref": "shared36" }, "minutes": { "type": "integer", "minimum": 1, "maximum": 10080 } }, "required": ["runs", "minutes"] }, "models": {}, "precheck": { "type": "array", "minItems": 1, "maxItems": 50, "prefixItems": [{ "type": "string", "pattern": "^[A-Za-z0-9_][A-Za-z0-9._+-]{0,99}$" }], "items": { "type": "string", "pattern": "^[^\\0]{0,1000}$" } }, "waitHours": { "type": "integer", "minimum": 0, "maximum": 168 } } };
var pattern116 = new RegExp("^(?:every (?:[1-46]|8|12|24)h|(?:daily|weekdays|(?:2w )?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)|1st|2nd|3rd|[4-9]th|1\\dth|20th|21st|22nd|23rd|2[4-8]th) (?:[01]\\d|2[0-3]):[0-5]\\d)$", "u");
var pattern120 = new RegExp("^[A-Za-z0-9_][A-Za-z0-9._+-]{0,99}$", "u");
var pattern121 = new RegExp("^[^\\0]{0,1000}$", "u");
function validate281(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data2 == "number" && (!(data2 % 1) && !isNaN(data2)) && isFinite(data2))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data2 == "number" && isFinite(data2)) {
    if (data2 > 100 || isNaN(data2)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data2 < 1 || isNaN(data2)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate281.errors = vErrors;
  return errors === 0;
}
var pattern118 = new RegExp("^[^\\s\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}](?:(?:[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]|\\u200d){0,253}[^\\s\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}])?$", "u");
function validate283(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data2)) {
    if (data2.length > 50) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    if (data2.length < 1) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    const len0 = data2.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data2[i0];
      if (typeof data0 === "string") {
        if (!pattern118.test(data0)) {
          const err2 = { instancePath: instancePath + "/" + i0, params: {} };
          vErrors = joined2(vErrors, [err2]);
          errors++;
        }
      } else {
        const err3 = { instancePath: instancePath + "/" + i0, params: {} };
        vErrors = joined2(vErrors, [err3]);
        errors++;
      }
    }
    let i1 = data2.length;
    if (i1 > 1) {
      const indices0 = Object.create(emptyObj0);
      for (; i1--; ) {
        let item0 = data2[i1];
        if (typeof item0 !== "string") {
          continue;
        }
        if (typeof indices0[item0] == "number") {
          const err4 = { instancePath, params: {} };
          vErrors = joined2(vErrors, [err4]);
          errors++;
          break;
        }
        indices0[item0] = i1;
      }
    }
  } else {
    const err5 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err5]);
    errors++;
  }
  validate283.errors = vErrors;
  return errors === 0;
}
function validate280(data2, { instancePath = "", parentData, parentDataProperty, rootData = data2, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
    for (const key0 of Object.keys(data2)) {
      if (!(func0.call(schema110.properties, key0) || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data2.enabled !== void 0 && func0.call(data2, "enabled")) {
      if (typeof data2.enabled !== "boolean") {
        const err1 = { instancePath: instancePath + "/enabled", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data2.trigger !== void 0 && func0.call(data2, "trigger")) {
      let data1 = data2.trigger;
      if (!(data1 === "issue.opened" || data1 === "issue.labeled" || data1 === "issue.unlabeled" || data1 === "issue.assigned" || data1 === "issue.commented" || data1 === "issue.closed" || data1 === "issue.reopened" || data1 === "issue.status-changed" || data1 === "issue.matched" || data1 === "pr.opened" || data1 === "pr.ready" || data1 === "pr.review-requested" || data1 === "pr.reviewed" || data1 === "pr.checks-failed" || data1 === "pr.checks-passed" || data1 === "pr.conflicted" || data1 === "pr.needs-care" || data1 === "pr.merged" || data1 === "pr.closed" || data1 === "release.published" || data1 === "workflow.completed" || data1 === "branch.pushed" || data1 === "branch.red" || data1 === "alert.opened" || data1 === "run.ended" || data1 === "merges" || data1 === "schedule")) {
        const err2 = { instancePath: instancePath + "/trigger", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data2.at !== void 0 && func0.call(data2, "at")) {
      let data22 = data2.at;
      if (typeof data22 === "string") {
        if (!pattern116.test(data22)) {
          const err3 = { instancePath: instancePath + "/at", params: {} };
          vErrors = joined2(vErrors, [err3]);
          errors++;
        }
      } else {
        const err4 = { instancePath: instancePath + "/at", params: {} };
        vErrors = joined2(vErrors, [err4]);
        errors++;
      }
    }
    if (data2.count !== void 0 && func0.call(data2, "count")) {
      if (!validate281(data2.count, { instancePath: instancePath + "/count", parentData: data2, parentDataProperty: "count", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate281.errors);
        errors = vErrors.length;
      }
    }
    if (data2.filter !== void 0 && func0.call(data2, "filter")) {
      let data4 = data2.filter;
      if (data4 && typeof data4 == "object" && !Array.isArray(data4)) {
        for (const key1 of Object.keys(data4)) {
          if (!(func0.call(schema110.properties.filter.properties, key1) || pattern3.test(key1))) {
            const err5 = { instancePath: instancePath + "/filter", params: { additionalProperty: key1 } };
            vErrors = joined2(vErrors, [err5]);
            errors++;
          }
        }
        if (data4.labels !== void 0 && func0.call(data4, "labels")) {
          if (!validate283(data4.labels, { instancePath: instancePath + "/filter/labels", parentData: data4, parentDataProperty: "labels", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate283.errors);
            errors = vErrors.length;
          }
        }
        if (data4.authors !== void 0 && func0.call(data4, "authors")) {
          if (!validate283(data4.authors, { instancePath: instancePath + "/filter/authors", parentData: data4, parentDataProperty: "authors", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate283.errors);
            errors = vErrors.length;
          }
        }
        if (data4.assignees !== void 0 && func0.call(data4, "assignees")) {
          if (!validate283(data4.assignees, { instancePath: instancePath + "/filter/assignees", parentData: data4, parentDataProperty: "assignees", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate283.errors);
            errors = vErrors.length;
          }
        }
        if (data4.statuses !== void 0 && func0.call(data4, "statuses")) {
          if (!validate283(data4.statuses, { instancePath: instancePath + "/filter/statuses", parentData: data4, parentDataProperty: "statuses", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate283.errors);
            errors = vErrors.length;
          }
        }
        if (data4.query !== void 0 && func0.call(data4, "query")) {
          if (!validate283(data4.query, { instancePath: instancePath + "/filter/query", parentData: data4, parentDataProperty: "query", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate283.errors);
            errors = vErrors.length;
          }
        }
        if (data4.branches !== void 0 && func0.call(data4, "branches")) {
          if (!validate283(data4.branches, { instancePath: instancePath + "/filter/branches", parentData: data4, parentDataProperty: "branches", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate283.errors);
            errors = vErrors.length;
          }
        }
        if (data4.reviewers !== void 0 && func0.call(data4, "reviewers")) {
          if (!validate283(data4.reviewers, { instancePath: instancePath + "/filter/reviewers", parentData: data4, parentDataProperty: "reviewers", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate283.errors);
            errors = vErrors.length;
          }
        }
        if (data4.states !== void 0 && func0.call(data4, "states")) {
          if (!validate283(data4.states, { instancePath: instancePath + "/filter/states", parentData: data4, parentDataProperty: "states", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate283.errors);
            errors = vErrors.length;
          }
        }
        if (data4.workflows !== void 0 && func0.call(data4, "workflows")) {
          if (!validate283(data4.workflows, { instancePath: instancePath + "/filter/workflows", parentData: data4, parentDataProperty: "workflows", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate283.errors);
            errors = vErrors.length;
          }
        }
        if (data4.conclusions !== void 0 && func0.call(data4, "conclusions")) {
          if (!validate283(data4.conclusions, { instancePath: instancePath + "/filter/conclusions", parentData: data4, parentDataProperty: "conclusions", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate283.errors);
            errors = vErrors.length;
          }
        }
        if (data4.templates !== void 0 && func0.call(data4, "templates")) {
          if (!validate283(data4.templates, { instancePath: instancePath + "/filter/templates", parentData: data4, parentDataProperty: "templates", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate283.errors);
            errors = vErrors.length;
          }
        }
        if (data4.outcomes !== void 0 && func0.call(data4, "outcomes")) {
          if (!validate283(data4.outcomes, { instancePath: instancePath + "/filter/outcomes", parentData: data4, parentDataProperty: "outcomes", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate283.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err6 = { instancePath: instancePath + "/filter", params: {} };
        vErrors = joined2(vErrors, [err6]);
        errors++;
      }
    }
    if (data2.flow !== void 0 && func0.call(data2, "flow")) {
      if (!validate276(data2.flow, { instancePath: instancePath + "/flow", parentData: data2, parentDataProperty: "flow", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate276.errors);
        errors = vErrors.length;
      }
    }
    if (data2.step !== void 0 && func0.call(data2, "step")) {
      if (!validate278(data2.step, { instancePath: instancePath + "/step", parentData: data2, parentDataProperty: "step", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate278.errors);
        errors = vErrors.length;
      }
    }
    if (data2.activeHours !== void 0 && func0.call(data2, "activeHours")) {
      if (!validate95(data2.activeHours, { instancePath: instancePath + "/activeHours", parentData: data2, parentDataProperty: "activeHours", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate95.errors);
        errors = vErrors.length;
      }
    }
    if (data2.maxRunsPerWindow !== void 0 && func0.call(data2, "maxRunsPerWindow")) {
      let data20 = data2.maxRunsPerWindow;
      if (data20 && typeof data20 == "object" && !Array.isArray(data20)) {
        if (data20.runs === void 0 || !func0.call(data20, "runs")) {
          const err7 = { instancePath: instancePath + "/maxRunsPerWindow", params: { missingProperty: "runs" } };
          vErrors = joined2(vErrors, [err7]);
          errors++;
        }
        if (data20.minutes === void 0 || !func0.call(data20, "minutes")) {
          const err8 = { instancePath: instancePath + "/maxRunsPerWindow", params: { missingProperty: "minutes" } };
          vErrors = joined2(vErrors, [err8]);
          errors++;
        }
        for (const key2 of Object.keys(data20)) {
          if (!(key2 === "runs" || key2 === "minutes" || pattern3.test(key2))) {
            const err9 = { instancePath: instancePath + "/maxRunsPerWindow", params: { additionalProperty: key2 } };
            vErrors = joined2(vErrors, [err9]);
            errors++;
          }
        }
        if (data20.runs !== void 0 && func0.call(data20, "runs")) {
          if (!validate281(data20.runs, { instancePath: instancePath + "/maxRunsPerWindow/runs", parentData: data20, parentDataProperty: "runs", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate281.errors);
            errors = vErrors.length;
          }
        }
        if (data20.minutes !== void 0 && func0.call(data20, "minutes")) {
          let data22 = data20.minutes;
          if (!(typeof data22 == "number" && (!(data22 % 1) && !isNaN(data22)) && isFinite(data22))) {
            const err10 = { instancePath: instancePath + "/maxRunsPerWindow/minutes", params: {} };
            vErrors = joined2(vErrors, [err10]);
            errors++;
          }
          if (typeof data22 == "number" && isFinite(data22)) {
            if (data22 > 10080 || isNaN(data22)) {
              const err11 = { instancePath: instancePath + "/maxRunsPerWindow/minutes", params: {} };
              vErrors = joined2(vErrors, [err11]);
              errors++;
            }
            if (data22 < 1 || isNaN(data22)) {
              const err12 = { instancePath: instancePath + "/maxRunsPerWindow/minutes", params: {} };
              vErrors = joined2(vErrors, [err12]);
              errors++;
            }
          }
        }
      } else {
        const err13 = { instancePath: instancePath + "/maxRunsPerWindow", params: {} };
        vErrors = joined2(vErrors, [err13]);
        errors++;
      }
    }
    if (data2.precheck !== void 0 && func0.call(data2, "precheck")) {
      let data23 = data2.precheck;
      if (Array.isArray(data23)) {
        if (data23.length > 50) {
          const err14 = { instancePath: instancePath + "/precheck", params: {} };
          vErrors = joined2(vErrors, [err14]);
          errors++;
        }
        if (data23.length < 1) {
          const err15 = { instancePath: instancePath + "/precheck", params: {} };
          vErrors = joined2(vErrors, [err15]);
          errors++;
        }
        const len0 = data23.length;
        if (len0 > 0) {
          let data24 = data23[0];
          if (typeof data24 === "string") {
            if (!pattern120.test(data24)) {
              const err16 = { instancePath: instancePath + "/precheck/0", params: {} };
              vErrors = joined2(vErrors, [err16]);
              errors++;
            }
          } else {
            const err17 = { instancePath: instancePath + "/precheck/0", params: {} };
            vErrors = joined2(vErrors, [err17]);
            errors++;
          }
        }
        const len1 = data23.length;
        var valid4 = len1 <= 1;
        if (!valid4) {
          for (let i0 = 1; i0 < len1; i0++) {
            let data25 = data23[i0];
            const _errs36 = errors;
            if (typeof data25 === "string") {
              if (!pattern121.test(data25)) {
                const err18 = { instancePath: instancePath + "/precheck/" + i0, params: {} };
                vErrors = joined2(vErrors, [err18]);
                errors++;
              }
            } else {
              const err19 = { instancePath: instancePath + "/precheck/" + i0, params: {} };
              vErrors = joined2(vErrors, [err19]);
              errors++;
            }
          }
        }
      } else {
        const err20 = { instancePath: instancePath + "/precheck", params: {} };
        vErrors = joined2(vErrors, [err20]);
        errors++;
      }
    }
    if (data2.waitHours !== void 0 && func0.call(data2, "waitHours")) {
      let data26 = data2.waitHours;
      if (!(typeof data26 == "number" && (!(data26 % 1) && !isNaN(data26)) && isFinite(data26))) {
        const err21 = { instancePath: instancePath + "/waitHours", params: {} };
        vErrors = joined2(vErrors, [err21]);
        errors++;
      }
      if (typeof data26 == "number" && isFinite(data26)) {
        if (data26 > 168 || isNaN(data26)) {
          const err22 = { instancePath: instancePath + "/waitHours", params: {} };
          vErrors = joined2(vErrors, [err22]);
          errors++;
        }
        if (data26 < 0 || isNaN(data26)) {
          const err23 = { instancePath: instancePath + "/waitHours", params: {} };
          vErrors = joined2(vErrors, [err23]);
          errors++;
        }
      }
    }
  } else {
    const err24 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err24]);
    errors++;
  }
  validate280.errors = vErrors;
  return errors === 0;
}

// node_modules/@cedarloom/config/src/check.mjs
var METADATA = /* @__PURE__ */ new Set(["title", "description", "default", "examples"]);
function checkedPart(form, names2 = false) {
  if (Array.isArray(form)) return form.map((item) => checkedPart(item));
  if (!isObject(form)) return form;
  if (IN_CODE in form) return {};
  return Object.fromEntries(Object.entries(form).filter(([key]) => names2 || !(METADATA.has(key) || key.startsWith("x-"))).map(([key, value]) => key === "minLength" && value === 1 && !names2 ? ["pattern", "[^]"] : [key, checkedPart(value, !names2 && (key === "properties" || key === "patternProperties"))]));
}
var formHash = (form) => hash("sha256", JSON.stringify(checkedPart(form)));
var current = /* @__PURE__ */ new Set();
function validatorOf(name, form) {
  const found = Object.hasOwn(validators, name) ? validators[name] : void 0;
  if (!current.has(name)) {
    if (typeof found?.check !== "function" || found.form !== formHash(form)) throw new Error(`packages/config/src/validators.mts has no current check of ${name}, so no config is read: reinstall the plugin, or in a checkout run node .github/scripts/skills-doc.mjs`);
    current.add(name);
  }
  return found.check;
}
var stepsOf = (pointer) => pointer.split("/").slice(1).map((step) => step.replaceAll("~1", "/").replaceAll("~0", "~"));
function heldBy(form, key) {
  const { prefixItems, items, properties, patternProperties } = form;
  if (form["type"] === "array") return prefixItems?.[Number(key)] ?? items;
  if (properties && Object.hasOwn(properties, key)) return properties[key];
  return Object.entries(patternProperties ?? {}).find(([pattern2]) => new RegExp(pattern2, "u").test(key))?.[1];
}
function ruleOf(form, value) {
  const own2 = form[RULE] ?? form[OWN_RULE];
  if (typeof own2 === "function") return own2(value);
  if (typeof own2 === "string") return own2;
  if (isStrings(form["enum"])) return `must be one of ${form["enum"].join(", ")}`;
  const { type, minimum, maximum } = form;
  if (type === "boolean") return "must be true or false";
  if (type === "object") return "must be an object";
  if (type === "integer") return wholeRule([minimum, maximum]);
  return `must be a ${String(type ?? "value")} ${minimum === void 0 ? "as the schema gives it" : `from ${String(minimum)} to ${String(maximum)}`}`;
}
function errorOf(root, value, path, failure, { ignored, quoted }) {
  let form = root, place = path, at = value;
  for (const key of stepsOf(failure.instancePath)) {
    const held3 = RULE in form ? void 0 : heldBy(form, key);
    if (!held3) break;
    place += form["type"] === "array" ? `[${key}]` : `.${shown(key)}`;
    form = held3;
    at = at[key];
  }
  if (RULE in form) return `${place}: ${ruleOf(form, at)}`;
  const { additionalProperty: extra, missingProperty: missing } = failure.params;
  if (extra !== void 0) {
    place += `.${quoted ? JSON.stringify(extra) : shown(extra)}`;
    if (ignored) {
      ignored.push(place);
      return void 0;
    }
    return `${place}: unknown key, expected one of ${Object.keys(form["properties"]).join(", ")}`;
  }
  return missing === void 0 ? `${place}: ${ruleOf(form)}` : `${place}.${missing}: ${ruleOf(heldBy(form, missing) ?? form)}`;
}
function formErrors(name, form, value, path, options = {}) {
  const check = validatorOf(name, form);
  if (check(value)) return [];
  const failures = check.errors?.length ? check.errors : [{ instancePath: "", params: {} }];
  return [...new Set(failures.flatMap((failure) => errorOf(form, value, path, failure, options) ?? []))];
}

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

// node_modules/@cedarloom/config/src/flow-select.mjs
var MAX_RULES = 50;
var MAX_LIST = 50;
var RULES2 = `must be a list of at most ${MAX_RULES} rules`;
var GLOB2 = /^(?!\/)[^\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,200}$/u;
var LABEL = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,100}$/u;
var normalizeLabels = (labels) => [...new Set(labels.map((l) => l.normalize("NFKC").trim().toLowerCase()).filter(Boolean))];
var list = (what, items, description) => ruled(`must be a list of 1 to ${MAX_LIST} different values, each ${what}`, { type: "array", minItems: 1, maxItems: MAX_LIST, uniqueItems: true, items: { type: "string", ...items }, description });
var A_LABEL = "a label of 1 to 100 characters";
var WHEN = {
  risk: list(`a risk class (${RISKS.join(", ")})`, { enum: [...RISKS] }, "The risk classes the rule picks for."),
  repo: list("a repository as owner/repo, group/team/project on GitLab or org/project/repo on Azure DevOps", { pattern: REPO_NAME.source }, "The repositories the rule picks for, as owner/repo, group/team/project on GitLab or org/project/repo on Azure DevOps."),
  paths: list("a path glob from the repository root (* within a folder, ** across), without a leading /", { pattern: GLOB2.source }, "Path globs from the repository root: the rule picks for a change to a path one matches."),
  labels: list(A_LABEL, { pattern: LABEL.source }, "Labels: the rule picks for an issue or pull request with one of them, compared in lowercase.")
};
var SELECT_SCHEMA = ownRule(RULES2, {
  type: "array",
  maxItems: MAX_RULES,
  items: {
    ...fields({
      when: fields(WHEN, "What a run must match, each list by any of its values; none matches every run."),
      template: ruled("must be a flow template id", pattern(TEMPLATE_ID, "The flow template the run follows.")),
      step: ruled("must be a step id", pattern(STEP_ID, "The step of the template the run starts at; not in the project config."))
    }, "One rule."),
    required: ["when", "template"]
  },
  description: "Rules that pick the flow template a run follows, the first that matches winning, each layer's before the ones of the layers before it; a project rule may pick only a template that runs the same or tighter gates and no more follow-ups than the owner's pick, and names no step and no extension's flow."
});
function ruleErrors(rule, path, layer) {
  if (!isObject(rule)) return [];
  const labels = isObject(rule["when"]) ? rule["when"]["labels"] : void 0;
  return [
    ...isStrings(labels) && labels.some((label) => !normalizeLabels([label]).length) ? [`${path}.when.labels: must be a list of 1 to ${MAX_LIST} different values, each ${A_LABEL}`] : [],
    // A run started at a later step would skip the reviews before it.
    // An approved extension's flow still runs on the owner's pick alone: a repository starts none of an outsider's.
    ...layer === "project" && typeof rule["template"] === "string" && extensionOf(rule["template"]) !== null ? [`${path}.template: only the user's, owner's or local config picks an extension's flow`] : [],
    ...rule["step"] !== void 0 && layer === "project" ? [`${path}.step: only the user's or local config picks the step a run starts at`] : []
  ];
}
function mergeSelectRules(base, override, layer, ignored, path = "flow.select") {
  if (override === void 0) return { rules: [...base], errors: [] };
  if (Array.isArray(override) && override.length > MAX_RULES) return { rules: [...base], errors: [`${path}: ${RULES2}`] };
  const errors = [.../* @__PURE__ */ new Set([
    ...Array.isArray(override) ? override.flatMap((rule, i) => ruleErrors(rule, `${path}[${i}]`, layer)) : [],
    ...formErrors("flow.select", SELECT_SCHEMA, override, path, { ignored })
  ])];
  if (errors.length) return { rules: [...base], errors };
  const known2 = (o, allowed) => Object.keys(o).every((k) => k.startsWith("//") || allowed.includes(k));
  const kept = override.filter((r) => known2(r, ["when", "template", "step"]) && known2(r.when, Object.keys(WHEN)));
  const rules = kept.map(({ when, template, step }) => ({
    // The conditions alone: a comment key stays out.
    when: Object.fromEntries(Object.keys(WHEN).filter((k) => when[k] !== void 0).map((k) => [k, k === "labels" ? normalizeLabels(when.labels ?? []) : when[k]])),
    template,
    ...step !== void 0 ? { step } : {},
    layer
  }));
  return { rules: [...rules, ...base], errors: [] };
}

// node_modules/@cedarloom/config/src/agent-names.mjs
var AGENT_NAMES = { claude: "Claude", codex: "Codex", antigravity: "Antigravity", opencode: "OpenCode", copilot: "Copilot CLI" };

// node_modules/@cedarloom/config/src/settings-accounts.mjs
var USAGE_LINES = { fiveHour: 90, weekly: 95 };
var RANGE = { usageLine: [1, 100] };
var resolveAccounts = ({ user }) => ({
  accounts: Object.fromEntries(AGENTS.map((agent2) => {
    const set = user["accounts"]?.[agent2];
    return [agent2, { provider: pickAccountsProvider(agent2, { [agent2]: set }), layer: set === void 0 ? "default" : "user" }];
  })),
  usage: { lines: Object.fromEntries(AGENTS.map((agent2) => {
    const set = user["usage"]?.lines?.[agent2];
    return [agent2, { fiveHour: set?.fiveHour ?? USAGE_LINES.fiveHour, weekly: set?.weekly ?? USAGE_LINES.weekly, layer: set?.fiveHour !== void 0 || set?.weekly !== void 0 ? "user" : "default" }];
  })) }
});
var accountsMap = (accounts) => accounts ? Object.fromEntries(AGENTS.map((a) => [a, accounts[a].provider])) : void 0;
var providerRule = (provider) => `must be ${ACCOUNTS_PROVIDERS.join(", ")} or an accounts provider of an approved extension, <extension id>/<provider>${typeof provider === "string" && ID.test(provider) ? `, such as ${provider}/${provider}` : ""}`;
var WINDOW_TITLES = { fiveHour: "Five-hour window", weekly: "Weekly window" };
var accountForms = () => ({
  accounts: named2("Account usage readers", fields(Object.fromEntries(AGENTS.map((agent2) => [agent2, named2(`${AGENT_NAMES[agent2]} usage reader`, ruled(providerRule, { anyOf: [{ enum: [...ACCOUNTS_PROVIDERS] }, pattern(EXTENSION_PROVIDER, "An accounts provider of an approved extension, <extension id>/<provider>.")], description: `The accounts provider that reads ${agent2} account usage.` }))])), "The accounts provider per worker agent.")),
  usage: named2("Account usage limits", fields({ lines: named2("Usage limits per agent", fields(Object.fromEntries(AGENTS.map((agent2) => [agent2, named2(`${AGENT_NAMES[agent2]} limits`, fields(Object.fromEntries(Object.entries(USAGE_LINES).map(([w, pct]) => [w, named2(`${AGENT_NAMES[agent2]}: ${WINDOW_TITLES[w]}`, ruled(`must be a percent from ${RANGE.usageLine[0]} to ${RANGE.usageLine[1]}`, { type: "number", minimum: RANGE.usageLine[0], maximum: RANGE.usageLine[1], default: pct, description: `The used percent of the ${w} window at which the watcher starts no more workers.` }))])), `The ${agent2} account's lines.`))])), "The usage lines per agent.")) }, "The usage of this machine's accounts."))
});

// node_modules/@cedarloom/config/src/action-rows.mjs
var ACTIONS = ["questions", "merge", "sensitivePaths", ...OWNER_KIND_NAMES, "closes", "removals", "cappedStop", "release", "dispatch", "dependencies", "configEdits", "ready", "plans"];
var READ_AT = {
  sensitivePaths: "critical",
  ciPaths: "critical",
  hookPaths: "critical",
  gatePaths: "critical",
  trustPaths: "critical",
  providerPaths: "critical",
  supplyChainPaths: "critical",
  closes: "critical",
  removals: "critical",
  release: "critical",
  dispatch: "critical",
  dependencies: "critical",
  configEdits: "critical",
  plans: "high"
};
var risksOf = (a) => {
  const at = READ_AT[a];
  return at ? [at] : a === "cappedStop" ? ["medium", "critical"] : RISKS;
};
var GUARDED = ["removals", "release", "dispatch", "configEdits"];
var MATCH_FIELDS = { dependencies: ["package"], configEdits: ["key"], dispatch: ["workflow"], release: ["tag", "provider", "branch", "label", "title"], ready: ["repo", "label"], plans: ["kind"] };
var SCOPED = Object.keys(MATCH_FIELDS);
var BUILT_IN = AUTONOMY;
var OPT_IN = ["release", "plans", ...OWNER_KIND_NAMES];
var asksAt = (level, risk) => {
  const from2 = ASKS_FROM[level];
  return from2 !== null && rankOf(risk, RISKS) >= rankOf(from2, RISKS);
};
var presetRow = (level) => Object.fromEntries(RISKS.map((r) => [r, asksAt(level, r) ? "ask" : "notify"]));
var levelOf = (row) => AUTONOMY.find((l) => ASKS_FROM[l] === (RISKS.find((r) => row[r] === "ask") ?? null));
var mergesItself = (answers2) => answers2.merge.low !== "ask";
var MERGES = { none: "nothing", low: "low risk", medium: "up to medium risk", high: "up to high risk", full: "everything" };
var rowOver = (base, set = {}) => {
  const { answer, upTo } = typeof set === "string" ? { answer: set } : set;
  if (answer === void 0 && upTo === void 0) return base;
  return Object.fromEntries(RISKS.map((r) => [r, upTo !== void 0 && rankOf(r, RISKS) > rankOf(upTo, RISKS) ? "ask" : answer ?? "notify"]));
};
var upToOf = (a, row) => {
  const upTo = risksOf(a).findLast((r) => row[r] !== "ask");
  return upTo === void 0 ? "ask" : { upTo, ...row[upTo] === "allow" ? { answer: "allow" } : {} };
};
var stricter = (a, b) => rankOf(a, ANSWERS) >= rankOf(b, ANSWERS) ? a : b;
var mergedRow = (level, levels, overrides, a) => overrides.reduce((r, layer) => rowOver(r, layer?.[a]), BUILT_IN.includes(level) ? presetRow(OPT_IN.includes(a) ? "none" : level) : rowOver(presetRow("none"), levels[level]?.[a]));
var settingOf = (doc) => doc?.["autonomy"] ?? {};
function contextsOf(doc) {
  const { level: top = "none", actions } = settingOf(doc);
  const watch = entriesIn(doc);
  const own2 = (key) => Object.entries(watch[key]).filter(([, entry]) => entry.autonomy !== void 0).map(([name]) => name);
  const pathOf = (key, name) => `${key}[${JSON.stringify(name)}].autonomy.actions`;
  return [[top, [["autonomy.actions", actions]]], ...[...own2("repos"), ...own2("owners")].map((name) => {
    const isRepo = name.includes("/"), repo = isRepo ? name : `${name}/*`;
    const [owner, its] = actionsOf(watch, repo);
    return [autonomyOf(watch, repo) ?? top, [["autonomy.actions", actions], [pathOf("owners", repo.split("/")[0]), owner], ...isRepo ? [[pathOf("repos", name), its]] : []], name, true];
  })];
}
var same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([field2, glob]) => b[field2] === glob);
function scopeOf(a, layers2) {
  const rows = layers2.map((l) => l?.[a]).filter((r) => isObject(r));
  const allow = rows.findLast((r) => r.allow !== void 0)?.allow;
  const block2 = rows.flatMap((r) => r.block ?? []);
  return { allow: allow === void 0 ? [] : [allow], block: block2.filter((e, i) => block2.findIndex((o) => same(o, e)) === i) };
}
var everywhere = (doc, a, current2) => {
  const scopes = [current2, ...contextsOf(doc).map(([level, layers2]) => scopeOf(a, [settingOf(doc).levels?.[level], ...layers2.map(([, l]) => l)]))];
  const block2 = scopes.flatMap((s) => s.block);
  return { allow: scopes.flatMap((s) => s.allow), block: block2.filter((e, i) => block2.findIndex((o) => same(o, e)) === i) };
};
var isScoped = (a) => a in MATCH_FIELDS;
var isLevelName = (name) => !BUILT_IN.includes(name) && /^[a-z][A-Za-z0-9-]{0,31}$/.test(name);
var ownLevels = (doc) => {
  const levels = isObject(doc["autonomy"]) ? doc["autonomy"]["levels"] : void 0;
  return isObject(levels) ? Object.keys(levels).filter((name) => !name.startsWith("//")) : [];
};
var ACTION_TITLES = {
  questions: "Decide worker questions",
  merge: "Merges by itself",
  sensitivePaths: "Merge sensitive paths",
  ciPaths: "Merge CI changes",
  hookPaths: "Merge hook changes",
  gatePaths: "Merge gate changes",
  trustPaths: "Merge access changes",
  providerPaths: "Merge provider changes",
  supplyChainPaths: "Merge update bot changes",
  closes: "Close finished issues",
  removals: "Close, delete or trim issues",
  cappedStop: "Continue after a cap",
  release: "Publish releases and tags",
  dispatch: "Start other workflows",
  dependencies: "Add new dependencies",
  configEdits: "Change CedarLoom settings",
  ready: "Mark issues ready",
  plans: "Accept backlog and maintain proposals"
};

// node_modules/@cedarloom/config/src/per-class.mjs
var holdsClasses = (value) => isObject(value) && RISKS.some((r) => value[r] !== void 0);
var isAnswer = (v) => ANSWERS.includes(v);
var isPerClassRow = (value) => value === "allow" || value === "notify" || holdsClasses(value) && value["upTo"] === void 0 && value["answer"] === void 0;
var over = (row, value) => holdsClasses(value) ? Object.fromEntries(RISKS.map((r) => [r, isAnswer(value[r]) ? value[r] : row[r]])) : rowOver(row, value);
var answers = (value) => typeof value === "string" || isObject(value) && ["upTo", "answer", ...RISKS].some((key) => value[key] !== void 0);
function rowRefusal(path, a, value, merged, project) {
  const risks = risksOf(a), row = merged[0], takes2 = `${path}: takes "ask" or the highest risk class it answers at, not an answer per class`;
  const open3 = risks.find((r) => merged.some((m) => m[r] !== row[r]));
  if (open3) return `${takes2}; ${open3} has no match: it is left to the level, which answers it differently in your owners and repos entries; set "upTo" in each`;
  const at = risks.findIndex((r, i) => i > 0 && row[r] !== "ask" && row[r] !== row[risks[i - 1]]);
  if (at > 0) return `${takes2}; ${risks[at]} has no match: it answers ${row[risks[at]]} where ${risks[at - 1]} answers ${row[risks[at - 1]]}, and a row gives one answer up to a class and asks above it`;
  const lists = isObject(value) && isScoped(a) ? Object.fromEntries((project ? ["block"] : ["allow", "block"]).filter((l) => value[l] !== void 0).map((l) => [l, value[l]])) : {};
  const form = upToOf(a, row);
  return `${takes2}; write "${a}": ${shown(JSON.stringify(Object.keys(lists).length ? { ...form === "ask" ? { answer: form } : form, ...lists } : form))}`;
}
function projectRowRefusal(path, a, value) {
  const row = over(rowOver(presetRow("full"), "allow"), value);
  let below = "allow";
  return rowRefusal(path, a, value, [Object.fromEntries(RISKS.map((r) => [r, below = stricter(row[r], below)]))], true);
}
function rowRefusals(doc) {
  const { levels = {} } = settingOf(doc);
  const found = /* @__PURE__ */ new Map();
  for (const a of ACTIONS.filter((one) => !READ_AT[one])) {
    for (const [level, layers2] of [...Object.keys(levels).filter((name) => !name.startsWith("//")).map((name) => [name, []]), ...contextsOf(doc)]) {
      const isBuiltIn2 = BUILT_IN.includes(level);
      let row = presetRow(isBuiltIn2 ? level : "none");
      const places2 = [...isBuiltIn2 ? [] : [[`autonomy.levels.${level}`, levels[level]]], ...layers2];
      for (const [i, [path, set]] of places2.entries()) {
        const value = set?.[a];
        row = over(row, value);
        if (!isPerClassRow(value) || places2.slice(i + 1).some(([, later]) => answers(later?.[a]))) continue;
        const at = `${path}.${a}`, held3 = found.get(at) ?? { a, value, merged: [] };
        held3.merged.push(row);
        found.set(at, held3);
      }
    }
  }
  return [...found].map(([path, { a, value, merged }]) => rowRefusal(path, a, value, merged, false));
}
var isPerClassGates = holdsClasses;
function gatesOver(rows, gates) {
  if (!isObject(gates)) return rows;
  const from2 = RISKS.find((r) => rows[r].recheck === "always") ?? "never", { recheck } = rows.low, own2 = isObject(gates["recheck"]) ? gates["recheck"] : {};
  const starts2 = (key) => {
    const set = gates[key];
    return STARTS.includes(set) ? { [key]: set } : {};
  };
  const next = gatesByRisk({ ...GATES, ...starts2("review"), ...starts2("spec"), ...starts2("securityReview"), ...typeof gates["fixRounds"] === "number" ? { fixRounds: gates["fixRounds"] } : {}, ...typeof gates["criticalFixRounds"] === "number" ? { criticalFixRounds: gates["criticalFixRounds"] } : {}, recheck: { from: from2, below: recheck === "always" ? "blocking" : recheck, ...own2 } });
  return Object.fromEntries(RISKS.map((risk) => {
    const cells = isObject(gates[risk]) ? gates[risk] : {};
    return [risk, Object.fromEntries(GATE_FIELDS.map((field2) => {
      if (typeof cells[field2] === typeof rows[risk][field2]) return [field2, cells[field2]];
      return [field2, gates[field2 === "fixRounds" && risk === "critical" ? "criticalFixRounds" : field2] === void 0 ? rows[risk][field2] : next[risk][field2]];
    }))];
  }));
}
function gatesRefusal(value, path, before, project) {
  const rows = [...before.map((section) => isObject(section) ? valueAt(section, ["flow", "gates"]) : void 0), value].reduce(gatesOver, FLOW.gates);
  const sets = (field2, risks = RISKS) => risks.some((r) => valueAt(value, [r, field2]) !== void 0);
  const form = Object.fromEntries(GATE_KEYS.filter((key) => value[key] !== void 0).map((key) => [key, value[key]])), none = [];
  for (const field2 of ["review", "spec", "securityReview"]) {
    if (!sets(field2)) continue;
    const from2 = RISKS.findIndex((r) => rows[r][field2]), gap = from2 < 0 ? void 0 : RISKS.slice(from2).find((r) => !rows[r][field2]);
    if (gap) none.push(`${field2} of ${gap}, which is off where ${RISKS[from2]} has it on`);
    else form[field2] = RISKS[from2] ?? "never";
  }
  if (sets("recheck")) {
    const always = RISKS.findIndex((r) => rows[r].recheck === "always"), from2 = always < 0 ? RISKS.length : always, { recheck: below } = rows.low;
    const gap = RISKS.find((r, i) => i >= from2 ? rows[r].recheck !== "always" : rows[r].recheck !== below);
    if (gap) none.push(`recheck of ${gap}, which is ${rows[gap].recheck} where ${RISKS[RISKS.indexOf(gap) - 1]} is ${rows[RISKS[RISKS.indexOf(gap) - 1]].recheck}`);
    else form.recheck = { from: RISKS[from2] ?? "never", ...from2 > 0 ? { below } : {} };
  }
  if (sets("fixRounds", ["low", "medium", "high"])) {
    const gap = ["medium", "high"].find((r) => rows[r].fixRounds !== rows.low.fixRounds);
    if (project) none.push("fixRounds of low, medium and high, which only the user or local config sets");
    else if (gap) none.push(`fixRounds of ${gap}, which is ${rows[gap].fixRounds} where low is ${rows.low.fixRounds}`);
    else form.fixRounds = rows.low.fixRounds;
  }
  if (sets("fixRounds", ["critical"])) form.criticalFixRounds = rows.critical.fixRounds;
  const write = Object.keys(form).length ? `write "gates": ${shown(JSON.stringify(form))}` : none.length ? "" : "leave it out, as it sets nothing";
  return `${path}: takes one value per gate, not an object per risk class; ${[write, ...none.map((gate) => `no match for ${gate}`)].filter(Boolean).join("; ")}`;
}

// node_modules/@cedarloom/config/src/settings-actions.mjs
var CASE_BLIND = ["repo", "label", "provider"];
var hit = (field2, glob, value) => CASE_BLIND.includes(field2) ? globMatcher(glob.toLowerCase())(value.toLowerCase()) : globMatcher(glob)(value);
var matches = (entry, thing, unread2) => Object.entries(entry).every(([field2, glob]) => {
  const value = thing[field2];
  return value === void 0 ? false : value === null ? unread2 : [value].flat().some((v) => hit(field2, glob, v));
});
function inScope(scope, value, nested = false) {
  if (value === void 0) return !scope.allow.length && !scope.block.length;
  if (typeof value === "object") return !scope.block.some((e) => matches(e, value, true)) && scope.allow.every((list3) => list3.some((e) => matches(e, value, false)));
  const glob = (e) => Object.values(e)[0];
  const parts = value.split(".");
  const keys = nested ? parts.map((_, i) => parts.slice(0, i + 1).join(".")) : [value];
  const hits2 = (e) => keys.some((k) => globMatcher(glob(e))(k));
  const below = (e) => {
    const g = glob(e);
    const head = g.split(/[*?]/)[0];
    return nested && (head.startsWith(`${value}.`) || head !== g && `${value}.`.startsWith(head));
  };
  return !scope.block.some((e) => hits2(e) || below(e)) && scope.allow.every((list3) => list3.some(hits2));
}
var passesIn = (doc, action) => ([level, layers2]) => mergedRow(level, settingOf(doc).levels ?? {}, layers2.map(([, l]) => l), action).critical !== "ask";
var passesEverywhere = (doc, action) => contextsOf(doc).every(passesIn(doc, action));
var ALLOW_ROW = rowOver(presetRow("full"), "allow");
function answersOf(level, levels, overrides, tighten = {}) {
  return Object.fromEntries(ACTIONS.map((a) => {
    const row = mergedRow(level, levels, overrides, a);
    const floor = tighten.level === void 0 ? ALLOW_ROW : presetRow(tighten.level);
    const own2 = rowOver(ALLOW_ROW, tighten.actions?.[a]);
    return [a, Object.fromEntries(RISKS.map((r) => [r, stricter(stricter(row[r], floor[r]), own2[r])]))];
  }));
}
var ASKS_ALL = answersOf("none", {}, []);
var answerAt = (answers2, action, risk) => answers2[action][risk];
var takenAt = (answers2, action, risk) => answerAt(answers2, action, risk) === "ask" ? null : levelOf(answers2[action]);
var shapeOf = (a) => `{ ${MATCH_FIELDS[a].map((f) => `"${f}": "<glob>"`).join(", ")} }${MATCH_FIELDS[a].length > 1 ? " of one or more of these fields" : ""}`;
var listErrors = (value, path, a) => Array.isArray(value) && value.every((e) => isObject(e) && Object.keys(e).length > 0 && Object.entries(e).every(([field2, glob]) => MATCH_FIELDS[a].includes(field2) && typeof glob === "string" && glob !== "" && (a !== "dispatch" && a !== "plans" || glob === glob.toLowerCase())) && (a !== "release" || !("tag" in e) || Object.keys(e).length === 1)) ? [] : [`${path}: must be a list of objects ${shapeOf(a)}${a === "dispatch" || a === "plans" ? ", each glob in lower case" : ""}${a === "release" ? ", an entry of tag naming no other field" : ""}`];
function perClassError(row, path, a, at, project) {
  const read = project ? RISKS.slice(0, RISKS.indexOf(at) + 1) : [at];
  const answer = ["answer", ...read.toReversed()].map((k) => row[k]).find((v) => ANSWERS.some((one) => one === v));
  const lists = Object.fromEntries((project ? ["block"] : ["allow", "block"]).filter((l) => row[l] !== void 0).map((l) => [l, row[l]]));
  const line = Object.keys(lists).length ? { ...answer === void 0 ? {} : { answer }, ...lists } : answer;
  const instead = line === void 0 ? `leave "${a}" out, as the answers here were never read, or write "${a}": "<${ANSWERS.join(" | ")}>"` : `write "${a}": ${shown(JSON.stringify(line))}`;
  return `${path}: takes one answer, not one per risk class, as it is always judged at ${at}; ${instead}`;
}
function rowErrors(value, path, a, project = false) {
  const scoped = SCOPED.includes(a) ? a : null, at = READ_AT[a];
  if (at && isObject(value) && RISKS.some((r) => value[r] !== void 0)) return [perClassError(value, path, a, at, project)];
  if (!at && isPerClassRow(value)) {
    const wrong = isObject(value) ? [...unknownKeys(value, path, [...RISKS, ...scoped ? ["allow", "block"] : []]), ...RISKS.flatMap((r) => oneOf(value[r], ANSWERS, `${path}.${r}`))] : [];
    return wrong.length ? wrong : project ? [projectRowRefusal(path, a, value)] : [];
  }
  if (!at && !isObject(value)) return value === "ask" ? [] : [`${path}: must be "ask" or an object with upTo, one of ${risksOf(a).join(", ")}`];
  if (typeof value === "string" || at && !scoped) return oneOf(value, ANSWERS, path);
  const keys = at ? ["answer"] : ["upTo", "answer"];
  const bad = unknownKeys(value, path, [...keys, ...scoped ? ["allow", "block"] : []]);
  if (bad.length || !isObject(value)) return bad;
  const { upTo, answer } = value;
  const isUpTo = !at && !(upTo === void 0 && (answer === void 0 || answer === "ask"));
  const answers2 = [...isUpTo ? oneOf(upTo ?? null, risksOf(a), `${path}.upTo`) : [], ...oneOf(answer, isUpTo ? ANSWERS.filter((one) => one !== "ask") : ANSWERS, `${path}.answer`)];
  const lists = scoped ? ["allow", "block"].flatMap((l) => value[l] === void 0 ? [] : listErrors(value[l], `${path}.${l}`, scoped)) : [];
  return [...answers2, ...lists, ...project && value["allow"] !== void 0 ? [`${path}.allow: a project config may only add to the block list; set allow in the user config`] : []];
}
var actionsErrors = (value, path, project = false) => {
  if (value === void 0) return [];
  const bad = unknownKeys(value, path, [...ACTIONS]);
  return bad.length || !isObject(value) ? bad : entries(value).flatMap(([a, row]) => rowErrors(row, `${path}.${a}`, a, project));
};
var levelsErrors = (value, path) => {
  if (value === void 0) return [];
  if (!isObject(value)) return [`${path}: must be an object of level names to their actions`];
  return entries(value).flatMap(([name, table]) => !isLevelName(name) ? [`${path}[${JSON.stringify(shown(name))}]: must be a name of letters, digits and - that starts with a lowercase letter and is not ${BUILT_IN.join(", ")}`] : actionsErrors(table, `${path}.${name}`));
};
var levelErrors = (value, list3, path, project) => project && value === "full" ? [`${path}: "full" is set only in the user config`] : oneOf(value, list3, path);
function autonomyErrors(value, path, layer, own2, ignored) {
  if (value === void 0) return [];
  const bad = unknownKeys(value, path, ["level", "approvePlans", "actions", ...layer === "entry" ? [] : ["levels"]], ignored);
  if (bad.length || !isObject(value)) return bad.length ? bad : [`${path}: must be an object`];
  const project = layer === "project";
  return [
    ...levelErrors(value["level"], project ? PROJECT_LEVELS : [...AUTONOMY, ...own2], `${path}.level`, project),
    ...oneOf(value["approvePlans"], STARTS, `${path}.approvePlans`),
    ...project && value["levels"] !== void 0 ? [`${path}.levels: user config only, set it there`] : levelsErrors(value["levels"], `${path}.levels`),
    ...actionsErrors(value["actions"], `${path}.actions`, project)
  ];
}
var ACTION_EFFECTS = { autonomy: ["security", "merging"] };
function resolveActions({ user, repo, repoFile }) {
  const { level: top, levels = {}, actions } = settingOf(user), tighten = settingOf(repoFile?.settings), watch = entriesIn(user);
  const own2 = (repo ? autonomyOf(watch, repo) : void 0) ?? top ?? "none";
  const tighter = tighten.level !== void 0 && BUILT_IN.includes(own2) && rankOf(tighten.level, AUTONOMY) < rankOf(own2, AUTONOMY) ? tighten.level : void 0;
  const layers2 = [actions, ...repo ? actionsOf(watch, repo) : []];
  const answers2 = answersOf(own2, levels, layers2, tighten);
  const scopeLayers = [levels[own2], ...layers2, tighten.actions];
  const layerOf = (a) => {
    const blocked = a === "ready" && scopeOf(a, [tighten.actions]).block.length > 0;
    if (passesEverywhere(user, a) && (answers2[a].critical === "ask" || blocked)) return "project";
    return passesIn(user, a)(contextsOf(user)[0]) || [levels[top ?? ""], actions].some((r) => r?.[a] !== void 0) ? "user" : "default";
  };
  const scopes = Object.fromEntries(SCOPED.map((a) => [a, a === "dependencies" || a === "plans" ? scopeOf(a, scopeLayers) : everywhere(user, a, scopeOf(a, scopeLayers))]));
  const untightened = answersOf(own2, levels, layers2).merge;
  const places2 = [["user", settingOf(user)], ...repo ? [["owner", ownerOf(watch, repo)?.autonomy], ["local", entryOf(watch, repo)?.autonomy]] : []];
  const lastThat = (sets) => places2.findLast(([, its]) => its !== void 0 && sets(its))?.[0] ?? "default";
  const mergeLayer = RISKS.some((r) => answers2.merge[r] !== untightened[r]) ? "project" : lastThat((its) => its.level !== void 0 || its.actions?.merge !== void 0);
  const from2 = places2.findLast(([, its]) => its?.approvePlans !== void 0)?.[1]?.approvePlans ?? "never", asked = tighten.approvePlans ?? "never";
  const isEarlier = rankOf(asked, STARTS) < rankOf(from2, STARTS);
  return {
    settings: {
      autonomy: { level: tighter ?? own2, approvePlans: isEarlier ? asked : from2 },
      answers: answers2,
      passes: Object.fromEntries(GUARDED.map((a) => [a, answers2[a].critical !== "ask" && passesEverywhere(user, a)])),
      scopes,
      readyAt: Object.fromEntries(RISKS.map((r) => [r, [answers2.ready[r], ...contextsOf(user).map(([level, layers22]) => mergedRow(level, levels, layers22.map(([, l]) => l), "ready")[r])].reduce(stricter)])),
      actionLayers: Object.fromEntries([...GUARDED, "ready"].map((a) => [a, layerOf(a)]))
    },
    sources: [["autonomy.level", tighter !== void 0 ? "project" : lastThat((its) => its.level !== void 0)], ["autonomy.approvePlans", isEarlier ? "project" : lastThat((its) => its.approvePlans !== void 0)], ["autonomy.actions.merge", mergeLayer]]
  };
}
function withLevel(doc, level, at) {
  const next = structuredClone(doc);
  const repos = next["repos"] ??= {};
  const place = at === void 0 ? next : repos[Object.keys(repos).find((k) => sameRepo(k, at)) ?? at] ??= {};
  place.autonomy = { ...place.autonomy, level };
  return next;
}
function replay(lines, doc, level, at, projectOf) {
  const errors = oneOf(level, [...AUTONOMY, ...ownLevels(doc)], "--as");
  if (errors.length) throw new Refused(errors.join("\n"));
  const user = withLevel(doc, level, at);
  const resolved = /* @__PURE__ */ new Map();
  const settingsOf = (repo) => {
    const key = repo.toLowerCase(), kept = resolved.get(key);
    if (kept) return kept;
    const repoFile = projectOf(repo);
    const read = { ...resolveActions({ user, repo, repoFile: repoFile ?? void 0 }).settings, known: repoFile !== void 0 };
    resolved.set(key, read);
    return read;
  };
  const result = { changed: [], same: 0, notReplayable: 0 };
  for (const { row, ...line } of lines) {
    const action = ACTIONS.find((a) => a === row?.action), risk = RISKS.find((r) => r === row?.risk), answer = ANSWERS.find((a) => a === row?.answer);
    if (line.repo === null || !action || !risk || !answer) {
      result.notReplayable++;
      continue;
    }
    const { answers: answers2, readyAt, scopes, known: known2 } = settingsOf(line.repo);
    const would = action === "ready" ? readyAt[risk] : answers2[action][risk];
    const scope = SCOPED.includes(action) ? scopes[action] : null;
    if (would !== "ask" && (!known2 || scope?.allow.length || scope?.block.length)) result.notReplayable++;
    else if (would === answer) result.same++;
    else result.changed.push({ ...line, action, risk, answer, would });
  }
  return result;
}
function actionsForm(description) {
  const answer = { enum: [...ANSWERS] };
  const upTo = (risks) => ({
    upTo: { enum: [...risks], description: "The highest risk class this is done at without you; a higher one asks." },
    answer: { ...answer, description: "What is done up to that class, notify where it is left out; ask, without upTo, at none." }
  });
  const ROW = "An answer up to a risk class, and ask above it.";
  const match = (names2) => ({ type: "array", items: { type: "object", additionalProperties: false, minProperties: 1, properties: Object.fromEntries(names2.map((field2) => [field2, { type: "string", minLength: 1, ...field2 === "workflow" ? { pattern: "^[^A-Z]*$" } : {}, description: `A glob of the ${field2}.` }])) } });
  const scopedRow = (a) => ({ anyOf: [READ_AT[a] ? answer : { enum: ["ask"] }, fields({
    ...READ_AT[a] ? { answer: { ...answer, description: `What ${a} does in scope of its lists.` } } : upTo(risksOf(a)),
    allow: { ...match(MATCH_FIELDS[a]), description: `The ${MATCH_FIELDS[a].join(" and ")} ${a} may take without the owner; any other is asked. An entry names one or more of these fields and matches a thing that matches each. The nearest layer's list replaces the others'; a project config may not set it.` },
    block: { ...match(MATCH_FIELDS[a]), description: `The ${MATCH_FIELDS[a].join(" and ")} of ${a} that are always asked; block wins over allow. The lists add up over the layers, a project config's too.` }
  }, `${READ_AT[a] ? "One answer." : ROW} allow and block scope it by ${MATCH_FIELDS[a].join(" and ")}.`)] });
  const row = (risks) => ({ anyOf: [{ enum: ["ask"] }, fields(upTo(risks), ROW)] });
  const rowOf = (a) => a in MATCH_FIELDS ? scopedRow(a) : READ_AT[a] ? answer : row(risksOf(a));
  return { type: "object", propertyNames: { enum: [...ACTIONS] }, additionalProperties: { anyOf: [answer, row(RISKS), ...SCOPED.map(scopedRow)] }, allOf: [{ type: "object", properties: Object.fromEntries(ACTIONS.map((a) => [a, named2(ACTION_TITLES[a], rowOf(a))])) }], description };
}
var LEVEL_FORM = named2("How much runs without you", { anyOf: [{ enum: [...AUTONOMY] }, { type: "string", description: "A name of levels." }], description: "The highest risk CedarLoom decides without you: none, low, medium, high, or full for every risk; or a level of levels." });
var APPROVE_FORM = named2("Approve plans first", { enum: [...STARTS], description: "The risk class from which no build starts before you accept the ticket's text with the planAccepted label: that class and every higher one, at every level; never asks for none." });
var entryAutonomy = () => named2("What runs without you", inCode("it may name a level of the config's own levels, and settings-actions.mjs checks the rows of every layer", fields({
  level: LEVEL_FORM,
  approvePlans: APPROVE_FORM,
  actions: named2("What runs without asking", actionsForm("Rows over its level's, per action; the repository's entry's over its owner's."))
}, "What CedarLoom does there without you, over the user config's autonomy.")));
var actionForms = () => ({
  autonomy: named2("What runs without you", inCode("it may name a level of its own levels, and a row's things and classes differ per action", fields({
    level: LEVEL_FORM,
    approvePlans: { ...APPROVE_FORM, default: "never" },
    actions: named2("What runs without asking", actionsForm("What CedarLoom does without you, per action: ask, notify or allow; for questions, merge, cappedStop and ready ask, or the highest risk class it is done at (upTo), over the level's rows in every repository; an owner's or a repository's entry goes over these.")),
    levels: named2("Your own levels", { type: "object", additionalProperties: actionsForm("A level's rows per action; a row it leaves out asks."), description: "Your own levels by name: tables of what CedarLoom does without you per action." })
  }, "How much CedarLoom does without you, in every repository; an owner's or a repository's entry goes over it, and a project config only asks more.")))
});

// node_modules/@cedarloom/contracts/src/notify.mjs
var CHATS = ["slack", "discord", "teams", "google-chat"];

// node_modules/@cedarloom/contracts/src/model.mjs
var MODEL_ENV = {
  openrouter: { key: "OPENROUTER_API_KEY" },
  deepseek: { key: "DEEPSEEK_API_KEY" },
  moonshotai: { key: "MOONSHOT_API_KEY" },
  zai: { key: "ZHIPU_API_KEY" },
  minimax: { key: "MINIMAX_API_KEY" },
  alibaba: { key: "DASHSCOPE_API_KEY" },
  mistral: { key: "MISTRAL_API_KEY" },
  "openai-compatible": { key: "OPENAI_COMPATIBLE_API_KEY", baseUrl: "OPENAI_COMPATIBLE_BASE_URL" }
};

// node_modules/@cedarloom/config/src/settings-session.mjs
var PLUGIN_AGENTS = ["claude", "codex", "antigravity", "copilot"];
var SECRETS = ["signingKey", "claudeToken", "codexToken", "antigravityToken"];
var TOKEN_PROVIDERS = [...new Set(HOSTED.flatMap((c) => names(c)))];
var APP_CLIENT = /^Iv[0-9A-Za-z.]{2,64}$/;
var SECRET_RULE = 'must be { "file": "<absolute path>" } or { "command": ["<absolute program>", "<arg>", ...] }, which name the secret and never hold it';
var isSecret = (v) => isObject(v) && Object.keys(v).length === 1 && (typeof v["file"] === "string" ? ABSOLUTE.test(v["file"]) : isStrings(v["command"]) && ABSOLUTE.test(v["command"][0] ?? ""));
var GITHUB_TOKEN_RULE = `${SECRET_RULE}, or { "app": { "client": "<GitHub App client ID>", "key": <file or command>, "approve": <true or false, optional> } }`;
var AT = "(?:\\/[A-Za-z0-9._~!$&'()*+,;=:@%\\/-]*)?$";
var HOST = "[A-Za-z0-9._:\\[\\]-]+";
var ADDRESS = new RegExp(`^https?:\\/\\/${HOST}${AT}`);
var KEYED_ADDRESS = new RegExp(`^(?:https:\\/\\/${HOST}|http:\\/\\/(?:localhost|127\\.0\\.0\\.1|\\[::1\\])(?::\\d{1,5})?)${AT}`);
var ENDPOINT_RULE = 'must be { "baseUrl": "<http:// or https:// address>" }, where the server takes a key with { "file": "<absolute path>" } or { "command": ["<absolute program>", "<arg>", ...] } beside it, which name the key and never hold it; the address has no user, query or fragment, and with a key it is https:// outside this machine';
var SESSION_EFFECTS = Object.fromEntries(["workerPermissionMode", "workers", "session", "sandbox", "sandboxDomains", "sandboxNetwork", "sandboxRuntime", "terminalCommand"].map((key) => [key, ["security"]]));
function approvingApp({ workers, providers }) {
  const source = workers.tokens["github"];
  return providers.repository === "github" && source && "app" in source && source.app.approve === true ? source.app : null;
}
function sandboxSessionWhy(sandbox, session, platform = process.platform) {
  const name = session ?? "plain";
  if (sandbox === "none" || name === "plain") return null;
  if (name === "terminal" && sandbox === "srt") return platform === "linux" ? null : `srt holds a terminal session's worker on Linux only, as on ${platform} it would reach every terminal of the user: use session plain for a sandboxed worker there`;
  return `${sandbox} runs the plain session provider's workers only${name === "terminal" ? ", and the terminal one's under srt on Linux" : ""}`;
}
function sandboxErrors(doc) {
  const { sandbox: box, session, containerEngine: engine } = doc;
  const found = [];
  if (typeof box === "string" && box !== "none" && refusal("sandbox", box) === null) {
    const why = sandboxSessionWhy(box, session === void 0 ? void 0 : String(session));
    if (why) found.push(`sandbox: ${why}, and session is ${shown(String(session))}`);
    if (box === "srt" && process.platform !== "darwin" && process.platform !== "linux") found.push(`sandbox: srt runs workers on macOS and Linux only, and this machine runs ${process.platform}`);
    if (box === "srt" && Array.isArray(doc["agents"]) && !doc["agents"].includes("claude")) found.push("sandbox: srt runs Claude Code workers only, and agents holds no claude");
  }
  const isEngine = (name) => CONTAINER_SANDBOXES.includes(name);
  if (isEngine(box) && isEngine(engine) && box !== engine) found.push(`containerEngine: the machine checks would watch ${engine}, and sandbox runs the workers on ${box}: set containerEngine to ${box}, or sandbox to ${engine}`);
  if (doc["sandboxDomains"] !== void 0 && box !== "srt") found.push('sandboxDomains: only a worker with sandbox "srt" is held to these hosts; set sandbox to "srt" or remove the list');
  if (doc["sandboxNetwork"] !== void 0 && !CONTAINER_SANDBOXES.includes(box)) found.push(`sandboxNetwork: only a worker in a container sandbox (${CONTAINER_SANDBOXES.join(", ")}) joins this network; set sandbox to one or remove the key`);
  if (doc["sandboxRuntime"] !== void 0 && !CONTAINER_SANDBOXES.includes(box)) found.push(`sandboxRuntime: only a worker in a container sandbox (${CONTAINER_SANDBOXES.join(", ")}) runs under this runtime; set sandbox to one or remove the key`);
  return found;
}
function resolveSession({ user, repo }) {
  const defaultSession = user["session"] ?? "plain";
  const session = repo ? sessionOf(entriesIn(user), repo, defaultSession) : defaultSession;
  return {
    settings: {
      pluginAgent: user["pluginAgent"] ?? DEFAULT_AGENT,
      workerPermissionMode: user["workerPermissionMode"] ?? "auto",
      workers: { tokens: Object.fromEntries(entries(user["workers"]?.tokens ?? {})), models: Object.fromEntries(entries(user["workers"]?.models ?? {})), ...Object.fromEntries(SECRETS.map((key) => [key, user["workers"]?.[key] ?? null])) },
      session,
      sandbox: user["sandbox"] ?? "none",
      sandboxDomains: user["sandboxDomains"] ?? [],
      sandboxNetwork: user["sandboxNetwork"] ?? null,
      sandboxRuntime: user["sandboxRuntime"] ?? null,
      terminalCommand: user["terminalCommand"] ?? null,
      containerEngine: user["containerEngine"] ?? null,
      worktreesBesideClone: user["worktreesBesideClone"] === true
    },
    defaultSession
  };
}
var SECRET_DESCRIPTIONS = {
  signingKey: "The private SSH key a sandboxed worker signs commits with, without a passphrase.",
  claudeToken: "A sandboxed Claude worker's token, from claude setup-token.",
  codexToken: "A container-sandboxed Codex worker's OpenAI API key, billed at API rates.",
  antigravityToken: "A container-sandboxed Antigravity worker's Gemini API key, billed at API rates (experimental, untested live)."
};
var TOKEN_TITLES = { github: "GitHub", gitlab: "GitLab", gitea: "Gitea", forgejo: "Forgejo", azure: "Azure DevOps", linear: "Linear", jira: "Jira" };
var SECRET_TITLES = { signingKey: "Commit signing key", claudeToken: "Claude worker token", codexToken: "Codex API key", antigravityToken: "Antigravity API key" };
var exactly = (properties, description) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties, ...description === void 0 ? {} : { description } });
var SECRET_FILE = pattern(ABSOLUTE, "The absolute path of a file only you can read.");
var SECRET_COMMAND = { type: "array", minItems: 1, prefixItems: [pattern(ABSOLUTE, "The absolute path of the program.")], items: strings, description: "A program and its arguments, run with no shell, that prints the secret." };
var secretSchema = (description) => ruled(SECRET_RULE, { anyOf: [exactly({ file: SECRET_FILE }), exactly({ command: SECRET_COMMAND })], description });
var endpointSchema = (description) => {
  const keyed2 = pattern(KEYED_ADDRESS, "The address, https:// outside this machine.");
  return ruled(ENDPOINT_RULE, { anyOf: [exactly({ baseUrl: pattern(ADDRESS, "The address of a server that takes no key.") }), exactly({ baseUrl: keyed2, file: SECRET_FILE }), exactly({ baseUrl: keyed2, command: SECRET_COMMAND })], description });
};
var MODEL_TITLES = { openrouter: "OpenRouter key", deepseek: "DeepSeek key", moonshotai: "Moonshot AI key", zai: "Z.ai key", minimax: "MiniMax key", alibaba: "Alibaba Cloud key", mistral: "Mistral key", "openai-compatible": "Your own model endpoint" };
var APP_FORM = { ...exactly({ client: pattern(APP_CLIENT, "The GitHub App client ID."), key: secretSchema("The GitHub App RSA private key."), approve: bool("On lets the watcher open a flow run's pull request as the App and approve it under your login once it may merge it, where the branch asks for one approval.", false) }, "A GitHub App that mints short-lived repository-scoped tokens."), required: ["client", "key"] };
var SESSION_FORM = ruled(refusal("session", void 0).replace(/^session: /, ""), { anyOf: [{ enum: [...PROVIDERS] }, pattern(EXTENSION_PROVIDER, "A session provider of an approved extension, <extension id>/<provider>.")], description: "Where the watcher runs a worker's session." });
var sessionForms = (d) => ({
  pluginAgent: named2("Agent for plugin installs", { enum: [...PLUGIN_AGENTS], default: d.pluginAgent, description: "The agent whose plugin install the cedarloom command runs." }),
  workerPermissionMode: named2("Claude worker permissions", { enum: [...WORKER_MODES], default: d.workerPermissionMode, description: "The permission mode a Claude worker runs in." }),
  workers: named2("Worker credentials", fields({
    tokens: named2("Code and issue tokens", fields(Object.fromEntries(TOKEN_PROVIDERS.map((name) => [name, named2(`${TOKEN_TITLES[name]} token`, name === "github" ? ruled(GITHUB_TOKEN_RULE, { anyOf: [secretSchema("A sandboxed worker's token for the github provider, narrowed to the watched repositories."), exactly({ app: APP_FORM }, "A GitHub App credential.")], description: "A sandboxed worker's GitHub token source: a secret file/command or a GitHub App { app: { client, key, approve } }." }) : secretSchema(`The token for the ${name} provider, narrowed to the watched repositories: a sandboxed worker's, and the watcher's where its environment has none.`))])), "The token of each repository and issue provider, by provider name: a sandboxed worker gets those of its repository, and the watcher reads those its environment lacks.")),
    models: named2("Open model keys", fields(Object.fromEntries(Object.entries(MODEL_ENV).map(([name, env2]) => [name, named2(MODEL_TITLES[name], "baseUrl" in env2 ? endpointSchema("The address of your own OpenAI-compatible endpoint, as OpenCode workers and the watcher reach it, with its key where it takes one.") : secretSchema(`The API key of the ${name} route, for the watcher's route check and its OpenCode workers.`))])), "The key of each open-model route, by its OpenCode provider id: the watcher checks the route with it where its environment has none, and hands it to OpenCode workers and to no other agent.")),
    ...Object.fromEntries(SECRETS.map((key) => [key, named2(SECRET_TITLES[key], secretSchema(SECRET_DESCRIPTIONS[key]))]))
  }, "The credentials of a sandboxed worker, and the keys of the open-model routes.")),
  session: named2("Where sessions run", { ...SESSION_FORM, default: d.session }),
  sandbox: named2("Worker sandbox", { enum: [...SANDBOXES], default: d.sandbox, description: "What a plain session worker runs inside: none, srt (macOS and Linux, Claude workers only), or podman or docker, a container of the repository's shared dev container image (Claude, Codex or experimental Antigravity workers)." }),
  // An empty list would read as no hosts and open the network: only a missing key means open.
  sandboxDomains: named2("Hosts sandbox may reach", ruled("must be a non-empty list of host names, as api.example.com or *.example.com, with no scheme, port or path; leave it out for the open network", { type: "array", minItems: 1, items: pattern(HOST_NAME, "A host name, as api.example.com or *.example.com."), description: "The only hosts a worker with sandbox srt reaches; unset, its network stays open." })),
  sandboxNetwork: named2("Container network", ruled("must be the name of an engine network, as none, of letters, digits, ., _ and -", { ...pattern(NETWORK, "An engine network name, as none."), description: "The engine network a worker in a container sandbox joins, as none; unset, the engine's own, which is open." })),
  sandboxRuntime: named2("Container runtime", ruled("must be the name of a runtime the engine knows, as runsc, of letters, digits, ., _ and -", { ...pattern(RUNTIME, "The name of a runtime the engine knows, as runsc."), description: "The OCI runtime a worker in a container sandbox runs under, as runsc for gVisor, experimental but for runsc on Docker; unset, the engine's default." })),
  terminalCommand: named2("Command opening a terminal", ruled("must be a list of non-empty strings, the program first", { type: "array", items: strings, minItems: 1, description: "The command that opens a terminal, the program first; the platform default when unset." })),
  worktreesBesideClone: named2("Worktrees beside the clone", bool("On puts worker worktrees beside the clone.", d.worktreesBesideClone)),
  containerEngine: named2("Container engine to check", ruled(`must be ${CONTAINER_SANDBOXES.map((e) => `"${e}"`).join(" or ")}, the engines the machine checks know`, { enum: [...CONTAINER_SANDBOXES], description: "The container engine whose failure holds the watcher's starts; with sandbox podman or docker, that same one." }))
});

// node_modules/@cedarloom/config/src/settings-alerts.mjs
var isNotifyCommand = (v) => isStrings(v) && v[0]?.startsWith("/") === true;
var isNotifyProviders = (v) => Array.isArray(v) && v.every((p) => typeof p === "string" && EXTENSION_PROVIDER.test(p)) && new Set(v).size === v.length;
var CHAT_RULE = `must be { "service": "<${CHATS.join(" | ")}>" } with "file": "<absolute path>" or "command": ["<absolute program>", "<arg>", ...], which name the chat's address and never hold it`;
var ALERT_SOURCES = ["alerts.enabled"];
var ALERT_EFFECTS = { notify: ["security"] };
function resolveAlerts({ found }) {
  return { alerts: { enabled: lastOf(found, ["alerts", "enabled"], true) } };
}
var alertForms = (d) => ({
  alerts: named2("Security alerts", fields({
    enabled: named2("Read security alerts", bool("Off keeps the watcher from reading the repository's security alerts.", d.alerts.enabled))
  }, "The watcher's security alerts; flow.triggers.alerts starts their fixes.")),
  notify: named2("Where notifications go", fields({
    ntfy: named2("Notify through ntfy", secretSchema("The https URL of an ntfy topic, which is a secret: a file that holds it or a command that prints it.")),
    chat: named2("Chats to notify", { type: "array", items: ruled(CHAT_RULE, {
      type: "object",
      additionalProperties: false,
      required: ["service"],
      minProperties: 2,
      maxProperties: 2,
      properties: { service: { enum: [...CHATS], description: "The chat service." }, file: SECRET_FILE, command: SECRET_COMMAND }
    }), description: "Chats that get every notification, each by its service and the https URL of its incoming webhook, which is a secret: a file that holds it or a command that prints it." }),
    heartbeat: named2("Heartbeat check address", secretSchema("The https ping URL of a heartbeat check, which is a secret: a file that holds it or a command that prints it.")),
    command: named2("Program to notify with", ruled("must be a list of non-empty strings, the absolute path of the program first", { type: "array", minItems: 1, prefixItems: [pattern(ABSOLUTE, "The absolute path of the program.")], items: strings, description: "A program and its arguments, run with no shell, that gets each notification as one JSON line on stdin." })),
    providers: named2("Extensions to notify with", ruled("must be a list of <extension id>/<provider>, each once", { type: "array", uniqueItems: true, items: pattern(EXTENSION_PROVIDER, "A notify provider of an approved extension, as <extension id>/<provider>."), description: "Notify providers of approved extensions, each of which gets every notification." }))
  }, "Where the watcher sends notifications."))
});

// node_modules/@cedarloom/config/src/settings-branch-rules.mjs
var BRANCH_RULE_EFFECTS = { branchRules: ["merging"] };
var BRANCH_RULE_SOURCES = BRANCH_RULE_NAMES.map((name) => `branchRules.${name}`);
var OPERATORS = ["starts_with", "ends_with", "contains", "regex"];
var METHODS = ["merge", "squash", "rebase"];
var RANGE2 = { approvals: [1, 10], maxPathLength: [1, 32767], maxFileSize: [1, 1024 ** 4] };
function branchRuleErrors(value, prefix, layer) {
  if (!isObject(value)) return [];
  const patterns2 = ["commitPattern", "branchPattern"].flatMap((name) => (Array.isArray(value[name]) ? value[name] : []).flatMap((p, i) => isObject(p) && p["operator"] === "regex" && typeof p["pattern"] === "string" && !rulePattern(p["pattern"]) ? [`${prefix}branchRules.${name}[${i}].pattern: no regular expression the check can run`] : []));
  const methods = value["mergeMethods"];
  const unmergeable = Array.isArray(methods) && !methods.includes("squash") ? [`${prefix}branchRules.mergeMethods: CedarLoom merges by squash only, so a list without squash holds every merge: add squash, or remove branchRules.mergeMethods`] : [];
  return [...layer === "project" ? entries(value).filter(([, v]) => v === false).map(([name]) => `branchRules.${name}: a project config may only add to the rules; turn one off in the user or local config`) : [], ...patterns2, ...unmergeable];
}
function ruleOf2(name, value) {
  if (name === "commitPattern" || name === "branchPattern") return { [name]: value.map((p) => ({ operator: p.operator, pattern: p.pattern, negate: p.negate === true })) };
  if (name === "pathLimits") return { pathLimits: { ...noRules().pathLimits, ...Object.fromEntries(entries(value)) } };
  return { [name]: value };
}
var valueIn = (layer, name) => layer?.settings["branchRules"]?.[name];
function resolveBranchRules({ owners, repoFile }) {
  const own2 = BRANCH_RULE_NAMES.map((name) => [name, owners.map((layer) => valueIn(layer, name)).findLast((v) => v !== void 0)]);
  const added = own2.flatMap(([name, value]) => value === void 0 || value === false ? [] : [ruleOf2(name, value)]);
  const project = BRANCH_RULE_NAMES.flatMap((name) => {
    const value = valueIn(repoFile, name);
    return value === void 0 ? [] : [ruleOf2(name, value)];
  });
  return { branchRules: { off: own2.flatMap(([name, value]) => value === false ? [name] : []), add: [...added, ...project].reduce(joined, {}) } };
}
var orOff = (rule, form, description) => ruled(`must be false or ${rule}`, { anyOf: [{ enum: [false] }, form], description });
var offOnly = (description) => ruled("must be false", { enum: [false], description });
var list2 = (items) => ({ type: "array", minItems: 1, items });
var patterns = list2({ type: "object", additionalProperties: false, required: ["operator", "pattern"], properties: { operator: { enum: [...OPERATORS] }, pattern: strings, negate: { type: "boolean" } } });
var PATTERNS = 'a non-empty list of { "operator", "pattern", "negate" }, the operator starts_with, ends_with, contains or regex';
var branchRuleForms = () => ({
  branchRules: named2("Branch rule checks", fields({
    signedCommits: named2("Require signed commits", bool("Each commit needs a verified signature. Its worker re-signs.")),
    linearHistory: named2("Forbid merge commits", bool("No merge commit lands on the branch.")),
    mergeMethods: named2("Allowed merge methods", orOff("a non-empty list of merge, squash and rebase", list2({ enum: [...METHODS] }), "The merge methods allowed, squash among them, as CedarLoom merges by squash only.")),
    requiredChecks: named2("Required green checks", orOff("a non-empty list of check names", list2(strings), "Checks that must be green, by name.")),
    upToDate: named2("Require up-to-date branch", bool("The head must hold the tip of the branch it merges into.")),
    approvals: named2("Required approvals", orOff(`a whole number from ${RANGE2.approvals[0]} to ${RANGE2.approvals[1]}`, whole(RANGE2.approvals, "The approvals."), "The approving reviews a pull request needs.")),
    codeOwners: named2("Code owner review", offOnly("Off: a missing code owner review is not named.")),
    lastPushApproval: named2("Approval after last push", offOnly("Off: a missing approval after the last push is not named.")),
    resolvedThreads: named2("Require resolved review threads", bool("Every review thread must be resolved.")),
    requiredReviewers: named2("Required team reviews", offOnly("Off: a missing review of a team the host requires by path is not named.")),
    commitPattern: named2("Commit message pattern", orOff(PATTERNS, patterns, "What each commit message must match, or with negate must not. A regex is RE2, as GitHub reads it.")),
    branchPattern: named2("Branch name pattern", orOff(PATTERNS, patterns, "What the name of a pushed branch must match, or with negate must not.")),
    pathLimits: named2("File and path limits", orOff("an object of paths, extensions, maxPathLength and maxFileSize", { type: "object", additionalProperties: false, minProperties: 1, properties: { paths: list2(strings), extensions: list2(strings), maxPathLength: whole(RANGE2.maxPathLength, "Characters."), maxFileSize: whole(RANGE2.maxFileSize, "Bytes.") } }, "Path globs and extensions no commit may change, the longest path in characters and the largest file in bytes."))
  }, "The checks of the host's branch rules. Unset, a rule is checked where the host has it; off turns its check off; any other value is checked beside the host's, and the stricter of the two holds. A project config only adds."))
});

// node_modules/@cedarloom/config/src/settings-flow.mjs
import { isDeepStrictEqual } from "node:util";

// node_modules/@cedarloom/hosts/src/agent/antigravity.mjs
import { execFileSync as execFileSync2 } from "node:child_process";

// node_modules/@cedarloom/hosts/src/agent/usage.mjs
import { execFile, spawn } from "node:child_process";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
var CALL_MS = 1e4;
var LIST_MS = 12e3;
var percent = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;
var SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
var sessions = (output, read, form) => output.split("\n").flatMap((line) => {
  let v;
  try {
    v = JSON.parse(line);
  } catch {
    return [];
  }
  const id = isObject(v) ? read(v) : void 0;
  return typeof id === "string" && form.test(id) ? [id] : [];
});
var firstSession = (...of) => sessions(...of)[0] ?? null;
var json = (text2, what) => {
  try {
    return JSON.parse(text2);
  } catch {
    throw new Error(`${what} printed no JSON`);
  }
};
var seconds = (v, what) => {
  if (v === void 0 || v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`${what} printed an unreadable reset time`);
  return v > 0 ? v * 1e3 : null;
};
var iso = (v, what) => {
  if (v === void 0 || v === null) return null;
  const at = Date.parse(String(v));
  if (Number.isNaN(at)) throw new Error(`${what} printed an unreadable reset time`);
  return at > 0 ? at : null;
};
var blank = () => ({ five: null, seven: null });
var env = () => ({ LC_ALL: "C", HOME: homedir(), PATH: process.env["PATH"] ?? "", ...process.env["CODEX_HOME"] ? { CODEX_HOME: process.env["CODEX_HOME"] } : {} });
var call = async (file, args2) => (await promisify(execFile)(file, args2, { encoding: "utf8", env: env(), timeout: CALL_MS, killSignal: "SIGKILL", maxBuffer: 16 << 20, windowsHide: true })).stdout;
function converse(file, args2, childEnv, name, first, reply) {
  const child = spawn(file, args2, { cwd: homedir(), env: childEnv, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  const send = (message2) => child.stdin.write(`${JSON.stringify(message2)}
`);
  const lines = createInterface({ input: child.stdout });
  let timer;
  return new Promise((done, fail) => {
    child.on("error", fail);
    child.stdin.on("error", fail);
    timer = setTimeout(() => fail(new Error(`${name} ran past 10 s`)), CALL_MS);
    child.on("exit", () => fail(new Error(`${name} ended before it answered`)));
    lines.on("line", (line) => {
      let message2;
      try {
        message2 = JSON.parse(line);
      } catch {
        return;
      }
      if (!isObject(message2)) return;
      try {
        const answer = reply(message2, send);
        if (answer !== void 0) done(answer);
      } catch (e) {
        fail(e);
      }
    });
    send(first);
  }).finally(() => {
    clearTimeout(timer);
    lines.close();
    child.stdin.destroy();
    child.stdout.destroy();
    child.kill("SIGKILL");
  });
}
var failed = (e, name) => e.code === "ETIMEDOUT" || e.killed ? `${name} ran past 10 s` : e.message.startsWith(name) ? e.message : `${name} failed`;
var unknown = (agent2, reader, why) => ({ agent: agent2, reader, state: "unknown", why });
async function reading(agent2, reader, read) {
  try {
    return { agent: agent2, reader, state: "read", accounts: await read() };
  } catch (e) {
    return unknown(agent2, reader, failed(e, reader.split(" ")[0]));
  }
}
function lastJson(output, keep) {
  const object = (text2) => {
    let v;
    try {
      v = JSON.parse(text2);
    } catch {
      return null;
    }
    return typeof v === "object" && v !== null && !Array.isArray(v) && keep(v) ? v : null;
  };
  return output.split("\n").map(object).filter((o) => o !== null).at(-1) ?? object(output) ?? void 0;
}
var text = (v) => typeof v === "string" ? v : "";
var TARGETS = ["command", "CommandLine", "pattern", "query", "url", "file_path", "filePath", "path", "Path", "description"];
function toolCall(name, input2) {
  const target = isObject(input2) ? TARGETS.map((key) => text(input2[key])).find(Boolean) ?? (Object.keys(input2).length ? JSON.stringify(input2) : "") : text(input2);
  return target ? `${text(name)}: ${target}` : text(name);
}
var TEXT_PREFIX = "(?:^|\\n)[ \\t\\u2502\\u2503|\\u2022\\u25cf\\u23fa\\u25a0\\u25aa\\u25b8\\u25b9\\u276f\\u203a>!\\u2717\\u2715\\u2716\\u26a0\\u2500-]{0,8}(?:Error:\\s*)?";
var MAX_RESET_MS = 14 * 864e5;
var boundedReset = (resetsAt, at) => resetsAt !== null && Number.isFinite(resetsAt) && resetsAt > at && resetsAt <= at + MAX_RESET_MS ? resetsAt : null;
var MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
var DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
function nextClock(at, hour, minute, half, day) {
  if (hour < 1 || hour > 12 || minute > 59) return null;
  const t = new Date(at);
  t.setHours(hour % 12 + (half.toLowerCase() === "pm" ? 12 : 0), minute, 0, 0);
  const weekday = day === void 0 ? -1 : DAYS.indexOf(day.toLowerCase());
  while (t.getTime() <= at || weekday >= 0 && t.getDay() !== weekday) t.setDate(t.getDate() + 1);
  return t.getTime();
}

// node_modules/@cedarloom/hosts/src/agent/antigravity.mjs
var flags = ({ mode, model }) => [...mode === "auto" ? ["--mode", "auto"] : mode === "bypassPermissions" ? ["--dangerously-skip-permissions"] : [], ...model === void 0 ? [] : ["--model", model]];
var unbracketed = (name) => {
  const open3 = name.endsWith(")") ? name.indexOf("(", name.lastIndexOf(")", name.length - 2) + 1) : -1;
  return open3 < 0 ? name : name.slice(0, open3).trimEnd();
};
function parseAgyUsage(usageText, modelsText) {
  const doc = json(usageText, "agy usage");
  const groups = isObject(doc) && isObject(doc["command"]) && isObject(doc["command"]["data"]) ? doc["command"]["data"]["groups"] : void 0;
  if (!isObject(doc) || doc["status"] !== "SUCCESS" || !Array.isArray(groups)) throw new Error("agy usage printed no groups");
  const slugs = modelsText.split("\n").flatMap((line) => {
    const m = /^(\S+)\t(.+)$/.exec(line);
    return m ? [{ slug: m[1].toLowerCase(), name: m[2].trim() }] : [];
  });
  const models2 = {};
  for (const g of groups) {
    if (!isObject(g) || !Array.isArray(g["buckets"])) throw new Error("agy usage printed a group without buckets");
    const windows = blank();
    for (const b of g["buckets"]) {
      if (!isObject(b) || typeof b["remaining_fraction"] !== "number" || !(b["remaining_fraction"] >= 0 && b["remaining_fraction"] <= 1)) throw new Error("agy usage printed a bucket without a remaining fraction");
      const window = { pct: (1 - b["remaining_fraction"]) * 100, resetsAt: iso(b["reset_time"], "agy usage") };
      if (b["window"] === "5h") windows.five = window;
      else if (b["window"] === "weekly") windows.seven = window;
    }
    const listed = /Models within this group:\s*([^\n]*)/.exec(String(g["description"] ?? ""))?.[1]?.split(",").map((n) => n.trim()) ?? [];
    const group = typeof g["name"] === "string" ? { group: g["name"] } : {};
    for (const { slug, name } of slugs) if (listed.includes(name) || listed.includes(unbracketed(name))) models2[slug] = { ...windows, ...group };
  }
  if (!Object.keys(models2).length) throw new Error("agy usage matched no model of agy models");
  return { agent: "antigravity", id: "signed-in", active: true, disabled: false, status: "ok", age: 0, five: null, seven: null, models: models2 };
}
async function readUsage() {
  const agy = program("agy");
  return agy ? reading("antigravity", "agy usage", async () => {
    const [usage, models2] = await Promise.all([call(agy, ["usage", "--json"]), call(agy, ["models"])]);
    return [parseAgyUsage(usage, models2)];
  }) : unknown("antigravity", "agy usage", "agy not on PATH");
}
var REVIEW_PROMPT = "Read the file review.txt in the current folder in full with your file read tool, not a shell command. It holds a review brief and then the diff to review, which is all this run gets: it denies every other tool, and a denied tool ends it with no review. So read no other file and run no command, even where the brief asks for one, and name in the review what you could not check. Do what the brief asks and reply with the review as text: write no plan or other file.";
var LIMIT = /TerminalQuotaError|(?:You\s+have\s+)?exhausted\s+your\s+capacity|(?:Individual\s+)?quota\s+reached/i;
var TEXT_LIMIT = new RegExp(`${TEXT_PREFIX}(?:RESOURCE_EXHAUSTED:\\s*)?(?:${LIMIT.source})`, "gi");
var RESETS = /\breset(?:s)?\s+(?:after|in)\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i;
function limitMessage(said22, at, fromText) {
  let hit2;
  let prevEnd = 0;
  for (const m2 of said22.matchAll(fromText ? TEXT_LIMIT : new RegExp(LIMIT.source, "gi"))) {
    if (hit2) prevEnd = hit2.index + hit2[0].length;
    hit2 = m2;
  }
  if (!hit2) return null;
  if (!/TerminalQuotaError|quota\s+reached/i.test(hit2[0])) {
    const matchStart = said22[hit2.index] === "\n" ? hit2.index + 1 : hit2.index;
    const blank2 = said22.lastIndexOf("\n\n", matchStart);
    const blockStart = Math.max(prevEnd, blank2 < 0 ? 0 : blank2 + 2);
    const lineEnd = said22.indexOf("\n", hit2.index + hit2[0].length);
    if (/RetryableQuotaError/i.test(said22.slice(blockStart, lineEnd < 0 ? void 0 : lineEnd))) return null;
  }
  const m = RESETS.exec(said22.slice(hit2.index));
  const wait = m && (m[1] || m[2] || m[3]) ? ((Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0)) * 1e3 : null;
  return { resetsAt: wait === null ? null : boundedReset(at + wait, at) };
}
function resultOf(output) {
  const last = lastJson(output, (v) => v["event"] === void 0 || v["event"] === "result");
  return last?.["event"] === void 0 ? last : isObject(last["result"]) ? last["result"] : void 0;
}
function errorOf2(result) {
  const error = result?.["error"];
  return typeof error === "string" ? { message: error } : isObject(error) ? error : void 0;
}
var stepOf = (event) => event?.["event"] === "step_update" && isObject(event["step_update"]) ? event["step_update"] : void 0;
function message(events, at) {
  const first = stepOf(events[at]);
  if (first?.["step_type"] !== "agent_response") return void 0;
  const parts = [];
  let whole3 = "";
  for (let i = at; i < events.length; i++) {
    if (events[i]?.["event"] === "result") return { text: whole3, parts };
    const step = stepOf(events[i]);
    if (step?.["conversation_id"] !== first["conversation_id"]) continue;
    if (Number(step?.["step_index"]) > Number(first["step_index"])) return { text: whole3, parts };
    if (step?.["step_index"] !== first["step_index"]) continue;
    whole3 += text(step?.["text_delta"]);
    parts.push(i);
    if (step?.["state"] === "DONE") return { text: whole3, parts };
  }
  return null;
}
function said(event) {
  if (event["event"] === "result") return [text(errorOf2(isObject(event["result"]) ? event["result"] : void 0)?.["message"])];
  const step = stepOf(event);
  return step?.["step_type"] === "tool" && step["state"] === "ACTIVE" ? [toolCall(step["tool_name"], isObject(step["tool_info"]) ? step["tool_info"]["parameters"] : void 0)] : [];
}
var antigravity2 = {
  program: antigravity.program,
  token: antigravity.token,
  models: async (file) => {
    const out = execFileSync2(file, ["models"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: LIST_MS, killSignal: "SIGKILL", windowsHide: true });
    return out.split("\n").flatMap((line) => /^(\S+)\t/.exec(line)?.[1] ?? []);
  },
  flags,
  // agy's -p takes the prompt as its value.
  args: (w, how, text2) => [...how === "print" ? ["--output-format", "stream-json"] : [], ...flags(w), how === "print" ? "-p" : "-i", text2],
  // Each run's init event names its conversation, a resumed run's the same one again.
  turns: (output) => sessions(output, (v) => v["event"] === "init" ? v["conversation_id"] : void 0, SESSION_ID).map((session) => ({ session, stopped: false })),
  resume: (w, session, text2) => ["--output-format", "stream-json", ...flags(w), "--conversation", session, "-p", text2],
  prompt: (text2) => text2,
  // agy takes its prompt as an argument, never from stdin, so the reviewer reads review.txt itself. Plan mode is read-only: it denies a
  // command or a file write even where the user's settings allow it.
  reviewRun: (model, effort) => ["agy", "--output-format", "json", "--mode", "plan", "--model", model, ...effort === void 0 ? [] : ["--effort", effort], "-p", REVIEW_PROMPT],
  // The response of its last object that has one.
  reviewAnswer: (output) => {
    const r = lastJson(output, (v) => typeof v["response"] === "string");
    return typeof r?.["response"] === "string" ? r["response"] : null;
  },
  // Its last JSON object's error names a model it does not offer now: agy's list of models changes by itself, so the next candidate runs.
  unoffered: (output) => /is not recognized as a known model/.test(text(lastJson(output, () => true)?.["error"])),
  // The error of its result; only this error record counts, never the model's own text.
  limitOf: (output, at) => {
    const e = errorOf2(resultOf(output));
    if (!e || e["type"] === "RetryableQuotaError") return null;
    return limitMessage(`${text(e["type"])}
${text(e["message"])}`, at, false);
  },
  said,
  message,
  limitInText: (output, at) => limitMessage(output, at, true),
  readUsage,
  refuseBranchHooks: () => {
  },
  // Its hooks, the scripts beside them, its MCP servers and the project's plugins.
  hookFiles: /^\.agents(?:\/(?:hooks\.json|mcp_config\.json|(?:hooks|plugins)(?:\/.*)?))?$/,
  // agy runs a --mode the signed-in account lacks in its default mode, which denies a headless worker every file read, with one stderr
  // warning. A print run cut off after 1 ms prints that warning and spends no tokens.
  modeCheck: (w) => w.mode !== "auto" ? null : {
    args: ["--print-timeout", "1ms", "--output-format", "json", ...flags(w), "-p", "Reply OK."],
    problem: (stderr) => {
      const warned = /--mode \S+ is not available for this account/.exec(stderr);
      return warned ? `agy says ${warned[0]}, and its default mode lets a headless worker read no file` : null;
    }
  },
  // In a sandbox it does not read the machine's plugins: the container mounts CedarLoom as its own.
  refuseHooksOff: (boxed = false) => {
    if (boxed) return;
    const install = agyInstall(process.env);
    if (!install?.enabled) throw new Error(`an Antigravity worker would run without the CedarLoom hooks, the guard among them: ${install ? "turn the plugin on with agy plugin enable cedarloom" : "agy plugin list --json names no cedarloom plugin: install it with cedarloom setup"}`);
  }
};

// node_modules/@cedarloom/hosts/src/agent/claude.mjs
var flags2 = ({ mode, model, effort }) => [...mode === void 0 ? [] : ["--permission-mode", mode], ...model === void 0 ? [] : ["--model", model], ...effort === void 0 ? [] : ["--effort", effort]];
function parseClaudeUsage(answer) {
  const limits = isObject(answer) && answer["rate_limits_available"] === true ? answer["rate_limits"] : void 0;
  if (!isObject(limits)) throw new Error("claude has no plan rate limits for the signed-in account");
  const window = (w, key) => {
    if (w === void 0 || w === null) return null;
    if (!isObject(w) || !percent(w[key])) throw new Error("claude sent a window without a percentage");
    return { pct: w[key], resetsAt: iso(w["resets_at"], "claude") };
  };
  const models2 = {};
  for (const l of Array.isArray(limits["limits"]) ? limits["limits"] : []) {
    if (!isObject(l) || l["kind"] !== "weekly_scoped" || !isObject(l["scope"]) || !isObject(l["scope"]["model"])) continue;
    const model = l["scope"]["model"]["display_name"];
    if (typeof model !== "string" || !model) throw new Error("claude sent a model window without a name");
    models2[model.toLowerCase()] = { five: null, seven: window(l, "percent") };
  }
  const five = window(limits["five_hour"], "utilization"), seven = window(limits["seven_day"], "utilization");
  return { agent: "claude", id: "signed-in", active: true, disabled: false, status: five && seven ? "ok" : "no_data", age: 0, five, seven, models: models2 };
}
var USAGE_ARGS = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--setting-sources", "user", "--strict-mcp-config", "--settings", '{"disableAllHooks":true}'];
var claudeUsage = (file) => converse(file, USAGE_ARGS, process.env, "claude", { type: "control_request", request_id: "usage", request: { subtype: "get_usage", skip_behaviors: true } }, (message2) => {
  const response = message2["type"] === "control_response" && isObject(message2["response"]) && message2["response"]["request_id"] === "usage" ? message2["response"] : void 0;
  if (!response) return void 0;
  if (response["subtype"] !== "success") throw new Error("claude refused the usage read");
  return response["response"] ?? null;
});
async function readUsage2() {
  const file = program("claude");
  return file ? reading("claude", "claude get_usage", async () => [parseClaudeUsage(await claudeUsage(file))]) : unknown("claude", "claude get_usage", "claude is not on PATH");
}
var LIMIT2 = new RegExp(`You['\u2019]ve\\s+hit\\s+your\\s+(?:(?:session|weekly|usage|5-hour|${MODELS.join("|")})\\s+)?limit\\b`, "i");
var ANCHORED_LIMIT = new RegExp(`^${LIMIT2.source}`, "i");
var TEXT_LIMIT2 = new RegExp(`${TEXT_PREFIX}${LIMIT2.source}`, "gi");
var RESETS2 = new RegExp(`\\bresets\\s+(?:(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\\s+|(${MONTHS.join("|")})\\s+(\\d{1,2})(?:,\\s+(\\d{4}))?\\s+at\\s+)?(\\d{1,2})(?::(\\d{2}))?\\s?(am|pm)\\b(?:\\s*\\(([^)]+)\\))?`, "i");
function resetTime(m, at) {
  const [, day, month, date, named4, hour, minute = "0", half] = m;
  const after = (from2) => nextClock(from2, Number(hour), Number(minute), half, day);
  if (month === void 0) return after(at);
  const on = (year2) => after(new Date(year2, MONTHS.indexOf(month.toLowerCase()), Number(date)).getTime() - 1);
  if (named4 !== void 0) return on(Number(named4));
  const year = new Date(at).getFullYear(), here = on(year);
  return here !== null && here <= at ? on(year + 1) : here;
}
function limitMessage2(said22, at, anchored) {
  let index = -1;
  if (anchored) {
    if (!ANCHORED_LIMIT.test(said22)) return null;
    index = 0;
  } else {
    for (const hit2 of said22.matchAll(TEXT_LIMIT2)) index = hit2.index;
    if (index < 0) return null;
  }
  const m = RESETS2.exec(said22.slice(index));
  const local = !m?.[8] || m[8] === Intl.DateTimeFormat().resolvedOptions().timeZone;
  const parsed = m && local ? resetTime(m, at) : null;
  return { resetsAt: boundedReset(parsed, at) };
}
function turns(output) {
  const runs3 = [];
  for (const line of output.split("\n")) {
    let v;
    try {
      v = JSON.parse(line);
    } catch {
      continue;
    }
    if (v?.type !== "result") continue;
    if (Number(v.result_index) > 0) runs3.pop();
    runs3.push({ session: typeof v.session_id === "string" && SESSION_ID.test(v.session_id) ? v.session_id : null, stopped: Number(v.subagent_stats?.killed?.system) > 0 });
  }
  return runs3;
}
function said2(event) {
  if (event["type"] === "result") return event["is_error"] === true ? [text(event["result"]), ...Array.isArray(event["errors"]) ? event["errors"].map(text) : []] : [];
  const content = event["type"] === "assistant" && isObject(event["message"]) ? event["message"]["content"] : void 0;
  return (Array.isArray(content) ? content : []).filter(isObject).flatMap((b) => b["type"] === "text" ? [text(b["text"])] : b["type"] === "tool_use" ? [toolCall(b["name"], b["input"])] : []);
}
var args = (w, how, text2, extra = []) => [...how === "print" ? ["-p", "--output-format", "stream-json", "--verbose"] : [], ...flags2(w), ...extra, text2];
var claude2 = {
  program: claude.program,
  token: claude.token,
  flags: flags2,
  args,
  // Read-only by its tools: it reads, greps and globs, and starts no MCP server, whose tools --tools does not cover. --add-dir alone
  // would load the checkout's skills, so only the user's settings count. --add-dir takes every word up to the next option.
  reviewRun: (model, effort, checkout) => ["claude", "-p", "--output-format", "json", "--strict-mcp-config", "--tools", "Read,Grep,Glob", ...checkout === void 0 ? [] : ["--setting-sources", "user", "--add-dir", checkout], ...flags2({ agent: "claude", model, ...effort === void 0 ? {} : { effort } })],
  // The text of its last result object that is no error.
  reviewAnswer: (output) => {
    const r = lastJson(output, (v) => v["type"] === "result");
    return r?.["is_error"] !== true && typeof r?.["result"] === "string" ? r["result"] : null;
  },
  prompt: (text2) => text2,
  // The last result object, with is_error; only this error record counts, never the model's own text.
  limitOf: (output, at) => {
    const r = lastJson(output, (v) => v["type"] === "result");
    return limitMessage2(r?.["is_error"] === true ? text(r["result"]) : "", at, true);
  },
  said: said2,
  limitInText: (output, at) => limitMessage2(output, at, false),
  readUsage: readUsage2,
  refuseBranchHooks: () => {
  },
  // Its settings, the hook scripts beside them, its MCP servers, and in its skills folder a skill that is a plugin.
  hookFiles: /^(?:\.mcp\.json|\.claude(?:\/(?:settings(?:\.local)?\.json|hooks(?:\/.*)?|skills(?:\/[^/]+(?:\/(?:\.claude-plugin(?:\/.*)?|hooks(?:\/.*)?|\.mcp\.json))?)?))?)$/,
  session: { id: (output) => turns(output).findLast((r) => r.session !== null)?.session ?? null, open: (id) => ["--resume", id], container: true },
  turns,
  resume: (w, session, text2, extra = []) => args(w, "print", text2, [...extra, "--resume", session, "--allow-account-switch"])
};

// node_modules/@cedarloom/hosts/src/agent/codex.mjs
import { spawn as spawn2 } from "node:child_process";
import { closeSync as closeSync2, constants as constants2, fstatSync as fstatSync2, lstatSync as lstatSync2, openSync as openSync2, readdirSync, readFileSync as readFileSync3 } from "node:fs";
import { createHash } from "node:crypto";
import { basename as basename2, join as join4, relative } from "node:path";
import { createInterface as createInterface2 } from "node:readline";

// node_modules/@cedarloom/hosts/src/agent/guard-probe.mjs
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as join2 } from "node:path";
var input = (cwd) => JSON.stringify({ hook_event_name: "PreToolUse", session_id: "cedarloom-probe", cwd, tool_name: "Bash", tool_input: { command: "gh pr merge 1 --squash" }, permission_mode: "default" });
function guardProblem(script, args2 = []) {
  const node = program("node");
  if (!node) return "node is not on the PATH";
  const state = mkdtempSync(join2(tmpdir(), "cedarloom-guard-"));
  try {
    const out = spawnSync(node, [script, ...args2], { cwd: state, env: { ...process.env, XDG_STATE_HOME: state, CEDARLOOM_STATE_DIR: "", CLAUDE_PLUGIN_DATA: state }, input: input(state), encoding: "utf8", timeout: 3e4, killSignal: "SIGKILL" });
    if (out.error) return `node did not run it: ${out.error.message}`;
    const lines = out.stderr.split("\n").filter(Boolean);
    if (out.status !== 0) return `it exited with ${out.status ?? out.signal}: ${lines.find((l) => /^\w*Error\b/.test(l)) ?? lines[0] ?? "no error printed"}`;
    if (!`${out.stdout}${out.stderr}`.includes("[guard-error]")) return null;
    return `it could not check a call: ${lines.find((l) => l.includes("[guard-error]")) ?? "no reason printed"}`;
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
}

// node_modules/@cedarloom/hosts/src/short-answers.mjs
import { readFileSync as readFileSync2 } from "node:fs";
import { join as join3 } from "node:path";
function shortAnswersOf(name, project, env2) {
  const host = HOSTS[name];
  if (host.shortAnswers === null) return null;
  const { key, value, own: own2, gone, project: files } = host.shortAnswers;
  const file = join3(host.stateFolder(env2), host.shortAnswers.file);
  const found = { key, value, file, old: gone, set: [], gone: [], unread: [] };
  const paths2 = project === void 0 || files === void 0 ? [] : [
    ...project.main === void 0 ? [] : [join3(project.main, files.local)],
    ...project.local === false ? [] : [join3(project.folder, files.local)],
    join3(project.folder, files.shared)
  ];
  for (const path of [...paths2, file]) {
    try {
      const current2 = own2(readFileSync2(path, "utf8"));
      if (current2 !== void 0) found[current2 === gone ? "gone" : "set"].push(path);
    } catch (e) {
      if (e.code !== "ENOENT") found.unread.push(path);
    }
  }
  return found;
}
function startShortAnswers(name, project) {
  const s = shortAnswersOf(name, project, process.env);
  return s === null || s.set.length || s.unread.length ? null : { key: s.key, value: s.value };
}

// node_modules/@cedarloom/hosts/src/agent/codex.mjs
var uncommented = (line) => line.replace(/("[^"]*"|'[^']*')|#.*/g, (_, quoted) => quoted ?? "");
function tomlTables(text2) {
  const tables = /* @__PURE__ */ new Map();
  let at = {};
  let open3;
  for (const line of text2.split("\n").map((l) => l.trim())) {
    if (open3 !== void 0) {
      if (open3 === "'''" ? line.includes(open3) : /(?<!\\)"""/.test(line)) open3 = void 0;
      continue;
    }
    if (line.startsWith("[")) {
      const header2 = /^\[((?:[^[\]"']|"[^"]*"|'[^']*')+)\]$/.exec(uncommented(line).trim())?.[1]?.trim();
      at = {};
      if (header2 !== void 0) tables.set(header2, at = tables.get(header2) ?? at);
      continue;
    }
    const pair = /^(?:"([\w-]+)"|'([\w-]+)'|([\w-]+))\s*=\s*(?:"([^"]*)"|'([^']*)'|([^#\s]*))/.exec(line);
    if (pair) at[pair[1] ?? pair[2] ?? pair[3] ?? ""] = pair[6] ?? `"${pair[4] ?? pair[5] ?? ""}"`;
    const code = uncommented(line);
    const multi = /[=[,]\s*("""|''')/.exec(code)?.[1];
    if (multi !== void 0 && code.split(multi).length === 2) open3 = multi;
  }
  return tables;
}
function fingerprint(root) {
  const hash2 = createHash("sha256").update("codex-plugin-bundle-v1");
  const length = (n) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(n));
    return b;
  };
  try {
    const pending = [root];
    for (let path = pending.pop(); path !== void 0; path = pending.pop()) {
      const name = Buffer.from(relative(root, path));
      if (path !== root && /^(__pycache__|\.venv)$|\.(pyc|egg-info)$/.test(basename2(path))) continue;
      hash2.update(length(name.length)).update(name);
      const fd = openSync2(path, constants2.O_RDONLY | (constants2.O_NOFOLLOW ?? 0) | (constants2.O_NONBLOCK ?? 0));
      try {
        const stat = fstatSync2(fd);
        if (stat.isDirectory()) {
          hash2.update("directory");
          pending.push(...readdirSync(path).sort((a, b) => Buffer.compare(Buffer.from(b), Buffer.from(a))).map((entry) => join4(path, entry)));
        } else if (stat.isFile() && path !== root) {
          const bytes = readFileSync3(fd);
          if (bytes.length !== stat.size) return null;
          hash2.update("file").update(length(stat.size)).update(bytes);
        } else return null;
      } finally {
        closeSync2(fd);
      }
    }
  } catch {
    return null;
  }
  return `sha256:${hash2.digest("hex")}`;
}
function pluginFolder(codexHome) {
  const cache = join4(codexHome, "plugins", "cache", "cedarloom", "cedarloom");
  const [version] = codexVersions(cache);
  return version === void 0 ? void 0 : join4(cache, version);
}
function hooksOn(codexHome, systemConfig) {
  const folder = pluginFolder(codexHome);
  if (folder === void 0) return { trusted: null, fix: `install the cedarloom plugin in Codex (no plugin folder in ${codexHome})` };
  let hooks = {};
  try {
    const fd = openSync2(join4(folder, "hooks", "codex.json"), constants2.O_RDONLY | (constants2.O_NOFOLLOW ?? 0) | (constants2.O_NONBLOCK ?? 0));
    try {
      if (fstatSync2(fd).isFile()) hooks = JSON.parse(readFileSync3(fd, "utf8")).hooks ?? {};
    } finally {
      closeSync2(fd);
    }
  } catch {
  }
  const keys = Object.entries(hooks).flatMap(([event, groups]) => groups.flatMap((g, i) => (g.hooks ?? []).map((_, k) => `hooks.state."${PLUGIN_ID}:hooks/codex.json:${event.replace(/(?<=.)([A-Z])/g, "_$1").toLowerCase()}:${i}:${k}"`)));
  if (!keys.length) return { trusted: null, fix: `hooks/codex.json not read in ${folder}: codex plugin remove ${PLUGIN_ID} && codex plugin add ${PLUGIN_ID}` };
  const configFile = join4(codexHome, "config.toml");
  let text2 = "";
  try {
    text2 = readFileSync3(configFile, "utf8");
  } catch {
  }
  let system = "";
  try {
    system = readFileSync3(systemConfig, "utf8");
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
    return read.includes(`${PLUGIN_ID}:hooks/codex.json`) && (read !== code || !/^\[hooks\.state\."[^"]+"\]$/.test(code));
  })) {
    return { trusted: false, fix: `write each CedarLoom hook's state as a [hooks.state."<hook>"] table in ${configFile}, or set it again in Codex: /hooks` };
  }
  const tables = tomlTables(text2);
  if (tables.get(`plugins."${PLUGIN_ID}"`)?.["enabled"] !== "true") return { trusted: false, fix: `set enabled = true under [plugins."${PLUGIN_ID}"] in ${configFile}` };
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
var shortAnswers = () => {
  const s = startShortAnswers("codex");
  return s === null ? [] : ["-c", `${s.key}="${s.value}"`];
};
var flags3 = ({ mode, model, effort }) => [
  // auto: Codex's auto-reviewer answers approvals in the workspace-write sandbox, with the network a push and gh need.
  ...mode === "auto" ? ["--approve-for-me", "-c", "sandbox_workspace_write.network_access=true"] : mode === "bypassPermissions" ? ["--dangerously-bypass-approvals-and-sandbox"] : [],
  // Codex does not run an enabled plugin hook once its plugin's files changed since the user last trusted it, the guard's neither.
  "--dangerously-bypass-hook-trust",
  ...model === void 0 ? [] : ["-m", model],
  ...effort === void 0 ? [] : ["-c", `model_reasoning_effort="${effort}"`],
  ...shortAnswers()
];
var prompt = (text2) => `${text2}

If the sandbox refuses a git command that writes (add, commit, push), as it keeps this worktree's git folder read-only, rerun it with escalated permissions.`;
var CODEX_HOOK_FILES = ["hooks.json", "hooks", "config.toml"];
function refuseGuardDown() {
  const folder = pluginFolder(codex.stateFolder(process.env));
  const problem = folder === void 0 ? null : guardProblem(join4(folder, "hooks", "guard", "guard.mjs"), ["--agent", "codex"]);
  if (problem) throw new Error(`a Codex worker would run its calls unguarded, as its guard hook does not run: ${problem}; cedarloom update repairs the install, cedarloom doctor shows it under hooks:codex`);
}
function refuseBranchHooks(branch, main) {
  const there = (path) => {
    try {
      lstatSync2(path);
      return true;
    } catch {
      return false;
    }
  };
  const holds = (checkout) => {
    const dir = join4(checkout, ".codex");
    return there(dir) && (!lstatSync2(dir).isDirectory() || CODEX_HOOK_FILES.some((name) => there(join4(dir, name))));
  };
  const inTree = ({ commit, lsTree }) => {
    const entries2 = (tree) => lsTree(tree).split("\0").filter(Boolean).map((entry) => {
      const [meta = "", name = ""] = entry.split("	");
      const [, type, object = ""] = meta.split(" ");
      return { type, object, name: name.toUpperCase().toLowerCase() };
    });
    return entries2(commit).some((e) => e.name === ".codex" && (e.type !== "tree" || entries2(e.object).some((c) => CODEX_HOOK_FILES.includes(c.name) || /[^\x20-\x7e]/.test(c.name))));
  };
  for (const [has, what] of [[typeof branch === "string" ? holds(branch) : inTree(branch), "the branch"], [holds(main), "the main checkout"]]) {
    if (has) throw new Error(`${what} has a .codex that is no folder, or .codex/hooks.json, .codex/hooks or .codex/config.toml, which could run hooks unreviewed in a Codex worker or turn its CedarLoom hooks off: start it on another agent`);
  }
}
var FIVE_MIN = 300;
var SEVEN_MIN = 10080;
function codexWindows(windows, keys, what) {
  const found = blank();
  for (const w of windows) {
    if (w === void 0 || w === null) continue;
    if (!isObject(w) || !percent(w[keys.pct])) throw new Error(`${what} printed a window without a percentage`);
    const window = { pct: w[keys.pct], resetsAt: seconds(w[keys.resets], what) };
    if (w[keys.minutes] === FIVE_MIN) found.five = window;
    else if (w[keys.minutes] === SEVEN_MIN) found.seven = window;
    else if (Number.isSafeInteger(w[keys.minutes]) && w[keys.minutes] > 0) (found.others ??= []).push({ ...window, minutes: w[keys.minutes] });
  }
  return found;
}
var hasWindow = (w) => Boolean(w.five || w.seven || w.others?.length);
function parseCodexAuth(text2, now) {
  const doc = json(text2, "codex-auth");
  if (!isObject(doc) || doc["schema_version"] !== 1 || !Array.isArray(doc["accounts"])) throw new Error("codex-auth printed no accounts of schema_version 1");
  return doc["accounts"].map((a) => {
    if (!isObject(a) || typeof a["account_key"] !== "string" || !a["account_key"] || typeof a["active"] !== "boolean") throw new Error("codex-auth printed an account without account_key or active");
    const usage = isObject(a["usage"]) ? a["usage"] : {};
    const windows = codexWindows([usage["primary"], usage["secondary"]], { pct: "used_percent", minutes: "window_minutes", resets: "resets_at" }, "codex-auth");
    const updated = usage["updated_at"];
    const age = typeof updated === "number" && Number.isFinite(updated) ? Math.max(0, now / 1e3 - updated) : Infinity;
    const status2 = usage["source"] === "none" || !hasWindow(windows) ? "no_data" : "ok";
    return { agent: "codex", id: a["account_key"], active: a["active"], disabled: false, status: status2, age, ...windows, models: {} };
  });
}
function parseCodexRateLimits(result) {
  if (!isObject(result)) throw new Error("codex app-server sent no rate limits");
  const listed = isObject(result["rateLimitsByLimitId"]) ? Object.values(result["rateLimitsByLimitId"]) : [];
  const byId = listed.length ? listed : [result["rateLimits"]];
  const keys = { pct: "usedPercent", minutes: "windowDurationMins", resets: "resetsAt" };
  let own2 = blank();
  const models2 = {};
  for (const limit of byId) {
    if (!isObject(limit)) throw new Error("codex app-server sent a limit that is no object");
    const windows = codexWindows([limit["primary"], limit["secondary"]], keys, "codex app-server");
    if (typeof limit["normalModelSlug"] === "string" && limit["normalModelSlug"]) models2[limit["normalModelSlug"].toLowerCase()] = windows;
    else {
      const others = [...own2.others ?? [], ...(windows.others ?? []).filter((w) => !own2.others?.some((o) => o.minutes === w.minutes))];
      own2 = { five: own2.five ?? windows.five, seven: own2.seven ?? windows.seven, ...others.length ? { others } : {} };
    }
  }
  const id = typeof result["accountId"] === "string" && result["accountId"] ? result["accountId"] : "signed-in";
  return { agent: "codex", id, active: true, disabled: false, status: hasWindow(own2) ? "ok" : "no_data", age: 0, ...own2, models: models2 };
}
var appServer = (file) => converse(file, ["app-server"], env(), "codex app-server", { jsonrpc: "2.0", id: 1, method: "initialize", params: { clientInfo: { name: "cedarloom", version: "0" } } }, (message2, send) => {
  if (message2["error"] !== void 0 && (message2["id"] === 1 || message2["id"] === 2)) throw new Error("codex app-server refused the rate limits read");
  if (message2["id"] === 1) {
    send({ jsonrpc: "2.0", method: "initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "account/rateLimits/read" });
  }
  return message2["id"] === 2 ? message2["result"] ?? null : void 0;
});
async function readUsage3(now) {
  const auth = program("codex-auth"), file = program("codex");
  if (auth) return reading("codex", "codex-auth", async () => parseCodexAuth(await call(auth, ["list", "--json", "--skip-api"]), now));
  return file ? reading("codex", "codex app-server", async () => [parseCodexRateLimits(await appServer(file))]) : unknown("codex", "codex app-server", "neither codex-auth nor codex on PATH");
}
function models(file) {
  const child = spawn2(file, ["app-server"], { stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
  const send = (message2) => child.stdin.write(`${JSON.stringify(message2)}
`);
  const names2 = [];
  let id = 1;
  return new Promise((done, fail) => {
    child.on("error", fail);
    child.stdin.on("error", fail);
    setTimeout(() => fail(new Error("codex app-server did not list the models in time")), LIST_MS).unref();
    child.on("exit", () => fail(new Error("codex app-server ended before it listed the models")));
    createInterface2({ input: child.stdout }).on("line", (line) => {
      let message2;
      try {
        message2 = JSON.parse(line);
      } catch {
        return;
      }
      if (message2.id !== id) return;
      if (message2.error !== void 0 || !message2.result) return fail(new Error(`codex app-server: ${JSON.stringify(message2.error)}`));
      if (id > 1) {
        for (const m of message2.result.data ?? []) if (typeof m.model === "string") names2.push(m.model);
        if (typeof message2.result.nextCursor !== "string" || !message2.result.nextCursor) return done(names2);
      } else send({ jsonrpc: "2.0", method: "initialized" });
      const cursor = id > 1 ? { cursor: message2.result.nextCursor } : {};
      send({ jsonrpc: "2.0", id: ++id, method: "model/list", params: { includeHidden: true, ...cursor } });
    });
    send({ jsonrpc: "2.0", id, method: "initialize", params: { clientInfo: { name: "cedarloom", version: "0" } } });
  }).finally(() => child.kill("SIGKILL"));
}
var LIMIT3 = /You['’]ve\s+hit\s+your\s+usage\s+limit\b/;
var ANCHORED_LIMIT2 = new RegExp(`^${LIMIT3.source}`);
var TEXT_LIMIT3 = new RegExp(`${TEXT_PREFIX}${LIMIT3.source}`, "g");
var RESETS3 = /\bagain\s+at\s+(?:([A-Z][a-z]{2})\s+(\d{1,2})(?:st|nd|rd|th),\s+(\d{4})\s+)?(\d{1,2}):(\d{2})\s+([AP]M)\b/;
function limitMessage3(said22, at, anchored) {
  let index = -1;
  if (anchored) {
    if (!ANCHORED_LIMIT2.test(said22)) return null;
    index = 0;
  } else {
    for (const hit2 of said22.matchAll(TEXT_LIMIT3)) index = hit2.index;
    if (index < 0) return null;
  }
  const m = RESETS3.exec(said22.slice(index));
  const month = m?.[1] === void 0 ? -1 : MONTHS.indexOf(m[1].toLowerCase());
  if (!m || m[1] !== void 0 && month < 0) return { resetsAt: null };
  const from2 = m[1] === void 0 ? at : new Date(Number(m[3]), month, Number(m[2])).getTime() - 1;
  return { resetsAt: boundedReset(nextClock(from2, Number(m[4]), Number(m[5]), m[6]), at) };
}
function said3(event) {
  if (event["type"] === "error") return [text(event["message"])];
  if (event["type"] === "turn.failed") return [isObject(event["error"]) ? text(event["error"]["message"]) : ""];
  const item = event["item"];
  if (!isObject(item)) return [];
  if (event["type"] === "item.started") {
    if (item["type"] === "command_execution") return [toolCall("command", item["command"])];
    if (item["type"] === "mcp_tool_call") return [toolCall(`${text(item["server"])}.${text(item["tool"])}`, item["arguments"])];
    if (item["type"] === "collab_tool_call") return [toolCall(item["tool"], item["prompt"])];
  }
  if (event["type"] !== "item.completed") return [];
  if (item["type"] === "agent_message") return [text(item["text"])];
  if (item["type"] === "error") return [text(item["message"])];
  if (item["type"] === "web_search") return [toolCall("web_search", item["query"])];
  if (item["type"] === "file_change" && Array.isArray(item["changes"])) return [toolCall("file_change", item["changes"].filter(isObject).map((c) => text(c["path"])).join(", "))];
  return [];
}
var thread = (v) => v["type"] === "thread.started" ? v["thread_id"] : void 0;
var codex2 = {
  program: codex.program,
  token: codex.token,
  models,
  reviewRun: (model, effort) => ["codex", "exec", "--json", "--sandbox", "read-only", "--skip-git-repo-check", "-m", model, ...effort === void 0 ? [] : ["-c", `model_reasoning_effort="${effort}"`], "-"],
  // The text of its last agent_message.
  reviewAnswer: (output) => {
    const m = lastJson(output, (v) => v["type"] === "item.completed" && v["item"]?.["type"] === "agent_message")?.["item"];
    return typeof m?.["text"] === "string" ? m["text"] : null;
  },
  flags: flags3,
  args: (w, how, text2) => [...how === "print" ? ["exec", "--json"] : [], ...flags3(w), prompt(text2)],
  prompt,
  // The last of its error, turn.failed and turn.completed events; only this error record counts, never the model's own text.
  limitOf: (output, at) => {
    const e = lastJson(output, (v) => v["type"] === "error" || v["type"] === "turn.failed" || v["type"] === "turn.completed");
    const said22 = e?.["type"] === "error" ? text(e["message"]) : text(e?.["error"]?.["message"]);
    return limitMessage3(said22, at, true);
  },
  said: said3,
  limitInText: (output, at) => limitMessage3(output, at, false),
  readUsage: readUsage3,
  // The thread of its thread.started event. A container worker's session and key are in the container's CODEX_HOME, which Codex on this
  // machine cannot resume.
  session: { id: (output) => firstSession(output, thread, SESSION_ID), open: (id) => ["resume", id], container: false },
  turns: (output) => sessions(output, thread, SESSION_ID).map((session) => ({ session, stopped: false })),
  // codex exec resume takes the options of exec, such as --approve-for-me, only before its name.
  resume: (w, session, text2) => ["exec", "--json", ...flags3(w), "resume", session, prompt(text2)],
  refuseBranchHooks,
  // Throws while Codex would run no CedarLoom hook, even with --dangerously-bypass-hook-trust, or its guard hook would not run.
  refuseHooksOff: () => {
    const fix = codexHooksOff(codex.stateFolder(process.env));
    if (fix) throw new Error(`a Codex worker would run without the CedarLoom hooks, the guard among them: ${fix}`);
    refuseGuardDown();
  },
  // Throws while Codex would not run a CedarLoom hook, or its guard hook would not run.
  refuseUntrustedHooks: () => {
    const { trusted, fix } = codexHooks(codex.stateFolder(process.env));
    if (trusted !== true) throw new Error(`Codex would not run the CedarLoom hooks in a worker, the guard among them: ${fix}`);
    refuseGuardDown();
  }
};
if (false) console.log(JSON.stringify(codexHooks(codex.stateFolder(process.env))));

// node_modules/@cedarloom/hosts/src/agent/copilot.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import { lstatSync as lstatSync3, readdirSync as readdirSync2, readFileSync as readFileSync4 } from "node:fs";
import { createRequire } from "node:module";
import { join as join5 } from "node:path";
var ownUrl = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/hosts/src/agent/copilot.mjs";
var flags4 = ({ mode, model, effort }) => [
  "--no-ask-user",
  `--excluded-tools=${WORKFLOW_TOOLS.join(",")}`,
  ...mode === "auto" ? ["--assisted-approval"] : mode === "bypassPermissions" ? ["--allow-all"] : [],
  ...model === void 0 ? [] : [`--model=${model}`],
  ...effort === void 0 ? [] : [`--effort=${effort}`]
];
var ROOT_FILES = [".mcp.json", ".copilot"];
var PROJECT_FILES = { ".github": ["hooks", "copilot", "mcp.json", "lsp.json", "extensions"], ".claude": ["settings.json", "settings.local.json"] };
var DECLARES = /^(?:mcp[-_]?servers|hooks|<<)$/i;
var DECLARES_TEXT = /(?:^\s*(?:\?\s*)?|[{,]\s*)(?:(?:!|&\S)\S*\s+)*["']?(?:mcp[-_]?servers|hooks)["']?\s*:|^\s*\?\s*(?:(?:!|&\S)\S*\s+)*["']?(?:mcp[-_]?servers|hooks)["']?\s*(?:#|$)|^\s*(?:\?\s*)?\*\S+\s*:|\\[xuU][\da-fA-F]/im;
var MOST_TEXT = 8192;
var load = createRequire(ownUrl);
function declares(file) {
  const text2 = file.replace(/^\uFEFF?\s*/, "").replace(/^---[ \t]*\r?\n/, "---\n");
  if (!text2.startsWith("---")) return false;
  const { readFrontMatter } = load("@cedarloom/shared/front-matter");
  const read = readFrontMatter(text2);
  if (!("error" in read)) return Object.keys(read.data).some((key) => DECLARES.test(key));
  const front = /^---\n([^]*?)\n---[ \t]*\r?(?:\n|$)/.exec(text2)?.[1] ?? text2;
  return front.length > MOST_TEXT || DECLARES_TEXT.test(front);
}
var agentsDeclare = (folder) => {
  try {
    return readdirSync2(folder, { withFileTypes: true }).some((entry) => {
      const path = join5(folder, entry.name);
      return entry.isDirectory() ? agentsDeclare(path) : entry.isSymbolicLink() || /\.md$/i.test(entry.name) && declares(readFileSync4(path, "utf8"));
    });
  } catch {
    return true;
  }
};
function refuseBranchHooks2(branch, main) {
  const at = (path) => {
    try {
      return lstatSync3(path);
    } catch {
      return void 0;
    }
  };
  const holds = (checkout) => ROOT_FILES.some((name) => at(join5(checkout, name)) !== void 0) || Object.entries(PROJECT_FILES).some(([folder, names2]) => {
    const found = at(join5(checkout, folder));
    return found !== void 0 && (!found.isDirectory() || names2.some((name) => at(join5(checkout, folder, name)) !== void 0) || at(join5(checkout, folder, "agents")) !== void 0 && agentsDeclare(join5(checkout, folder, "agents")));
  });
  const inTree = ({ commit, lsTree }) => {
    const entries2 = (tree) => lsTree(tree).split("\0").filter(Boolean).map((entry) => {
      const [meta = "", name = ""] = entry.split("	");
      const [, type, object = ""] = meta.split(" ");
      return { type, object, name: name.toUpperCase().toLowerCase() };
    });
    return entries2(commit).some((e) => {
      const names2 = PROJECT_FILES[e.name];
      return ROOT_FILES.includes(e.name) || names2 !== void 0 && (e.type !== "tree" || entries2(e.object).some((c) => names2.includes(c.name) || c.name === "agents" || /[^\x20-\x7e]/.test(c.name)));
    });
  };
  for (const [has, what] of [[typeof branch === "string" ? holds(branch) : inTree(branch), "the branch"], [holds(main), "the main checkout"]]) {
    if (has) throw new Error(`${what} has ${ROOT_FILES.join(", ")}, .claude/settings.json, one of ${PROJECT_FILES[".github"]?.join(", ")} in .github, or an agent with MCP servers or hooks in .github/agents or .claude/agents, which could run commands unreviewed in a Copilot worker or turn its CedarLoom hooks off: start it on another agent`);
  }
}
function hooksOff(env2) {
  const listed = spawnSync2(copilot.program, ["plugin", "list", "--json"], { env: env2, encoding: "utf8", timeout: 15e3, killSignal: "SIGKILL", windowsHide: true });
  let plugins;
  try {
    plugins = listed.status === 0 ? JSON.parse(listed.stdout) : void 0;
  } catch {
    plugins = void 0;
  }
  const own2 = Array.isArray(plugins) ? plugins.find((p) => isObject(p) && p["name"] === "cedarloom" && p["marketplace"] === "cedarloom") : void 0;
  if (!isObject(own2)) return `copilot plugin list --json names no cedarloom plugin of the marketplace cedarloom: (${copilot.install("stable").join(" && ")})`;
  if (own2["enabled"] !== true) return "turn the plugin on with copilot plugin enable cedarloom";
  const { off, file } = hooksDisabled(copilot.stateFolder(env2), null);
  return off === null ? `make ${file} readable as plain JSON without comments` : off ? `remove disableAllHooks or disable_all_hooks from ${file}` : null;
}
var copilot2 = {
  program: copilot.program,
  flags: flags4,
  args: (w, how, text2) => [...how === "print" ? ["--output-format=json"] : [], ...flags4(w), "-p", text2],
  prompt: (text2) => text2,
  // Its last session.error, by the error type GitHub's SDK names (session-events.ts); only this record counts, never the model's own text.
  // It names no reset time. An error of a subagent (agentId) ends no run.
  limitOf: (output) => {
    const data2 = lastJson(output, (v) => v["type"] === "session.error" && v["agentId"] === void 0)?.["data"];
    return isObject(data2) && ["quota", "rate_limit"].includes(data2["errorType"]) ? { resetsAt: null } : null;
  },
  // By the events its SDK documents (https://github.com/github/copilot-sdk/blob/main/docs/features/streaming-events.md).
  said: ({ type, data: data2 }) => !isObject(data2) ? [] : type === "assistant.message" ? [text(data2["content"])] : type === "tool.execution_start" ? [toolCall(data2["toolName"], data2["arguments"])] : type === "session.error" ? [text(data2["message"])] : [],
  readUsage: () => Promise.resolve(unknown("copilot", "copilot", "Copilot CLI has no command that prints its usage")),
  // The session of its session.start event.
  session: { id: (output) => firstSession(output, (v) => v["type"] === "session.start" && isObject(v["data"]) ? v["data"]["sessionId"] : void 0, SESSION_ID), open: (id) => [`--resume=${id}`], container: false },
  refuseBranchHooks: refuseBranchHooks2,
  // Either would take the place of the stored sign-in; COPILOT_GITHUB_TOKEN, which is Copilot's alone, stays
  // (https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli).
  unset: ["GH_TOKEN", "GITHUB_TOKEN"],
  refuseHooksOff: () => {
    const fix = hooksOff(process.env);
    if (fix) throw new Error(`a Copilot worker would run without the CedarLoom hooks, the guard among them: ${fix}`);
  }
};

// node_modules/@cedarloom/hosts/src/agent/opencode.mjs
import { lstatSync as lstatSync4 } from "node:fs";
import { join as join6 } from "node:path";
var LIMITS = [
  "provider.rate-limit",
  "provider.quota",
  "provider.free-limit",
  "provider.go-active",
  "provider.go-limit",
  "provider.budget-limit",
  "provider.model-budget-limit",
  "provider.chatgpt-limit",
  "provider.chatgpt-workspace-limit"
];
var PROJECT_CONFIG = [".opencode", "opencode.json", "opencode.jsonc"];
var flags5 = ({ mode, model, effort }) => [...mode === "auto" || mode === "bypassPermissions" ? ["--auto"] : [], ...model === void 0 ? [] : ["--model", `${model}${effort === void 0 ? "" : `#${effort}`}`]];
var readUsage4 = () => reading("opencode", "opencode", () => Promise.resolve([{ agent: "opencode", id: "api-keys", active: true, disabled: false, kind: "api-key", status: "ok", age: 0, five: null, seven: null, models: {} }]));
function refuseBranchHooks3(branch, main) {
  const there = (path) => {
    try {
      lstatSync4(path);
      return true;
    } catch {
      return false;
    }
  };
  const holds = (checkout) => PROJECT_CONFIG.some((name) => there(join6(checkout, name)));
  const inTree = ({ commit, lsTree }) => lsTree(commit).split("\0").some((entry) => PROJECT_CONFIG.includes((entry.split("	")[1] ?? "").toLowerCase()));
  for (const [has, what] of [[typeof branch === "string" ? holds(branch) : inTree(branch), "the branch"], [holds(main), "the main checkout"]]) {
    if (has) throw new Error(`${what} has ${PROJECT_CONFIG.join(", ")} or one of them, which OpenCode loads as project config that could run plugins unreviewed in an OpenCode worker or turn its CedarLoom hooks off: start it on another agent`);
  }
}
function hooksOff2(env2) {
  const install = openCodeInstall(env2);
  if (!install) return `add the plugin's OpenCode folder to plugins in ${openCodeConfig(env2)}: cedarloom setup does`;
  return install.enabled ? null : `add "cedarloom" at the end of plugins in ${openCodeConfig(env2)}`;
}
var opencode2 = {
  program: opencode.program,
  flags: flags5,
  // --standalone starts a server of the run's own: the user's shared one keeps the environment it started with.
  // --archived keeps a worker's sessions out of the user's session lists.
  args: (w, how, text2) => ["run", "--standalone", ...how === "print" ? ["--format", "json"] : [], "--archived", ...flags5(w), text2],
  prompt: (text2) => text2,
  // The error record of its last JSON line, of a usage-limit type, with the wait it names (retryAfterMs) where it names one; only
  // this record counts, never the model's own text.
  limitOf: (output, at) => {
    const e = lastJson(output, (v) => v["type"] === "error")?.["error"];
    if (!isObject(e) || !LIMITS.includes(text(e["type"]))) return null;
    const wait = e["retryAfterMs"];
    return { resetsAt: typeof wait === "number" && Number.isFinite(wait) && wait >= 0 ? at + wait : null };
  },
  // It prints a text and a tool call once each ended.
  said: ({ type, part, error }) => {
    if (type === "error" && isObject(error)) return [text(error["message"]) || (isObject(error["data"]) ? text(error["data"]["message"]) : "") || text(error["name"])];
    if (!isObject(part)) return [];
    return type === "text" ? [text(part["text"])] : type === "tool_use" ? [toolCall(part["tool"], isObject(part["state"]) ? part["state"]["input"] : void 0)] : [];
  },
  readUsage: readUsage4,
  // The sessionID of its first event, in the form a shell word may hold.
  session: { id: (output) => firstSession(output, (v) => v["sessionID"], /^ses_[A-Za-z0-9]{1,64}$/), open: (id) => ["--session", id], container: true },
  refuseBranchHooks: refuseBranchHooks3,
  refuseHooksOff: () => {
    const fix = hooksOff2(process.env);
    if (fix) throw new Error(`an OpenCode worker would run without the CedarLoom hooks, the guard among them: ${fix}`);
  }
};

// node_modules/@cedarloom/hosts/src/agent/contract.mjs
var PROVIDERS2 = { claude: claude2, codex: codex2, antigravity: antigravity2, opencode: opencode2, copilot: copilot2 };
var agent = (name) => PROVIDERS2[name];

// node_modules/@cedarloom/config/src/account-usage.mjs
var LOOK_AHEAD_MS = 2 * 36e5;
var STALE_S = 15 * 60;
var PAIR_MIN_MS = 10 * 6e4;
var PAIR_MAX_MS = 60 * 6e4;
var DAY_MIN = 24 * 60;
var counted = (accounts) => accounts.filter((a) => a.status === "ok" && a.age <= STALE_S);
var reachable = (accounts) => counted(accounts).filter((a) => !a.held && (a.active || !a.disabled));
function byLine(w) {
  const all = [...w?.five ? [{ ...w.five, minutes: 300 }] : [], ...w?.seven ? [{ ...w.seven, minutes: 10080 }] : [], ...w?.others ?? []];
  return { short: all.filter((x) => x.minutes < DAY_MIN), long: all.filter((x) => x.minutes >= DAY_MIN) };
}
var every = (w) => {
  const { short, long } = byLine(w);
  return [...short, ...long];
};
function roomOf(usage, { agent: agent2, model }) {
  const reading2 = usage.state === "on" ? usage.agents.find((h) => h.agent === agent2) : void 0;
  const a = reading2?.state === "read" ? counted(reading2.accounts).find((x) => x.active) : void 0;
  const used = [...every(a), ...every(a?.models[model.toLowerCase()])].map((w) => w.pct);
  return used.length ? 100 - Math.max(...used) : null;
}
function urgencyOf(usage, c, now) {
  const room = roomOf(usage, c);
  if (room === null || room <= 0) return room;
  const reading2 = usage.state === "on" ? usage.agents.find((h) => h.agent === c.agent) : void 0;
  const per = (reading2?.state === "read" ? reachable(reading2.accounts) : []).flatMap((a) => {
    const w = [...byLine(a).long, ...byLine(a.models[c.model.toLowerCase()]).long].reduce((x, y) => !x || y.pct > x.pct ? y : x, null);
    return w && w.resetsAt !== null ? [Math.max(0, 100 - w.pct) / Math.max(1, (w.resetsAt - now) / 36e5)] : [];
  });
  return per.length ? per.reduce((sum, x) => sum + x, 0) : null;
}
var UNREAD_PAUSE = 60 * 6e4;

// node_modules/@cedarloom/config/src/model-pick.mjs
var sameModel = (a, b) => a.agent === b.agent && a.model.toLowerCase() === b.model.toLowerCase();
function onlyInLowerLevel(levels, risk, candidate2) {
  const idx = rankOf(risk, RISKS);
  if (idx <= 0) return false;
  const lower = RISKS.slice(0, idx).flatMap((r) => levels[r] ?? []);
  const atOrAbove = RISKS.slice(idx).flatMap((r) => levels[r] ?? []);
  return lower.some((c) => sameModel(c, candidate2)) && !atOrAbove.some((c) => sameModel(c, candidate2));
}

// node_modules/@cedarloom/config/src/settings-roles.mjs
var GRADES = ["fast", "standard", "frontier"];
var ROLES = [...MODEL_ROLES, "fableFallback"];
var LIST_ROLES = ["build", "light", ...MONITOR_ROLES];
var OPEN_MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
var BENCH = /^(?=.*\S)[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,200}$/u;
var BENCH_SIZES = SIZES.filter((s) => s !== "L");
var ROLE_EFFECTS = { models: ["security"], agents: ["security"] };
var ranked = (agent2) => HOSTS[agent2].rank !== null;
var isGrade = (v) => GRADES.includes(v);
var isSpec = (v) => isObject(v) && "grade" in v;
var isGraded = (v) => isGrade(v) || isSpec(v);
var gradeOf = (v) => isGrade(v) ? v : v.grade;
var rangeOf = (v) => {
  if (isGrade(v)) return void 0;
  const [low = "", high = low] = [v.effort].flat();
  return { low, high };
};
var GRADE_RULE = `a grade (${GRADES.join(", ")})`;
function specErrors(value, path) {
  if (isGrade(value)) return [];
  const bad = unknownKeys(value, path, ["grade", "effort"]);
  if (bad.length) return bad;
  const { grade, effort } = value;
  const found = isGrade(grade) ? [] : [`${path}.grade: must be one of ${GRADES.join(", ")}`];
  const named22 = (e) => EFFORTS.includes(e);
  if (!Array.isArray(effort)) return named22(effort) ? found : [...found, `${path}.effort: must be one of ${EFFORTS.join(", ")}, or a range [low, high] of them`];
  if (effort.length !== 2 || !effort.every(named22)) return [...found, `${path}.effort: a range is [low, high], each one of ${EFFORTS.join(", ")}`];
  return EFFORTS.indexOf(effort[0]) > EFFORTS.indexOf(effort[1]) ? [...found, `${path}.effort: the range ${effort.join(" to ")} is inverted, name the lower effort first`] : found;
}
function reviewErrors(value, path, inProject, ignored) {
  if (isGraded(value)) return specErrors(value, path);
  if (!Array.isArray(value) || !value.length) return [`${path}: must be ${GRADE_RULE} or a non-empty list of reviewers, each a grade, a candidate list or { command }`];
  const found = [];
  for (const [i, entry] of value.entries()) {
    const at = `${path}[${i}]`;
    if (isGraded(entry)) {
      found.push(...specErrors(entry, at));
      continue;
    }
    if (Array.isArray(entry)) {
      found.push(...candidateErrors(entry, at, inProject, ignored));
      continue;
    }
    if (!isObject(entry) || entry["command"] === void 0) {
      found.push(`${at}: must be ${GRADE_RULE}, a candidate list or { command }`);
      continue;
    }
    found.push(...unknownKeys(entry, at, ["command"]));
    if (!(typeof entry["command"] === "string" && COMMAND.test(entry["command"]))) found.push(`${at}.command: must be a command line of 1 to 1000 characters, not only spaces, without a control character`);
    if (inProject) found.push(`${at}.command: a project config adds Claude reviewers only, set it in the user or local config`);
  }
  return found;
}
function modelOnAgent(agent2, entry, at, row = false, ignored) {
  const rules = HOSTS[agent2].candidate;
  const bad = unknownKeys(entry, at, [...row ? [] : ["agent"], "model", ...rules.effort ? ["effort"] : []], ignored);
  if (bad.length) return bad;
  return [...rules.model(entry["model"]).map((e) => `${at}.model: ${e}`), ...(rules.effort?.(entry["effort"]) ?? []).map((e) => `${at}.effort: ${e}`)];
}
function sizeErrors(size, bench, at) {
  if (size === void 0) return bench === void 0 ? [] : [`${at}.bench: cites the bench run of a size's candidate, set size`];
  return [
    ...BENCH_SIZES.includes(size) ? [] : [`${at}.size: must be one of ${BENCH_SIZES.join(", ")}`],
    ...typeof bench === "string" && BENCH.test(bench) ? [] : [`${at}.bench: must cite the bench run that chose the candidate for its size, one line of 1 to 200 characters`]
  ];
}
function candidateErrors(value, path, inProject, ignored, graded2 = true, sized = false) {
  if (!Array.isArray(value) || !value.length) return [`${path}: must be ${graded2 ? `${GRADE_RULE} or ` : ""}a non-empty list of candidates { agent, model, effort }`];
  const found = [];
  for (const [i, given] of value.entries()) {
    const at = `${path}[${i}]`;
    if (!isObject(given)) {
      found.push(`${at}: must be an object`);
      continue;
    }
    const { size, bench, ...rest } = given;
    const entry = sized ? rest : given;
    if (sized) found.push(...sizeErrors(size, bench, at));
    const agent2 = entry["agent"];
    const unknown2 = refusal("agent", agent2);
    if (unknown2) {
      found.push(`${at}.${unknown2}`);
      continue;
    }
    if (inProject && !ranked(agent2)) {
      found.push(`${at}.agent: a project config names Claude candidates only, set it in the user or local config`);
      continue;
    }
    found.push(...modelOnAgent(agent2, entry, at, false, ignored));
  }
  if (sized && value.every((c) => isObject(c) && c["size"] !== void 0)) found.push(`${path}: needs a candidate without size, which the issues of every other size start on`);
  return found;
}
function singleCandidateErrors(value, path, inProject, ignored) {
  if (!isObject(value)) return [`${path}: must be "wait" or a candidate { agent, model, effort }`];
  const agent2 = value["agent"];
  const unknown2 = refusal("agent", agent2);
  if (unknown2) return [`${path}.${unknown2}`];
  if (inProject && !ranked(agent2)) return [`${path}.agent: a project config names Claude candidates only, set it in the user or local config`];
  return modelOnAgent(agent2, value, path, false, ignored);
}
function riskRoleErrors(value, path, ignored, checkEntry) {
  if (!isObject(value) || isSpec(value)) return checkEntry(value, path);
  const present = entries(value).filter(([k]) => RISKS.includes(k));
  if (!present.length && ("agent" in value || "model" in value)) return checkEntry(value, path);
  const bad = unknownKeys(value, path, [...RISKS], ignored);
  if (!bad.length && !present.length) return [`${path}: must set at least one risk level (${RISKS.join(", ")})`];
  return [...bad, ...present.flatMap(([risk, entry]) => checkEntry(entry, `${path}.${risk}`))];
}
function modelErrors(models2, path, inProject = false, ignored) {
  const found = unknownKeys(models2, path, [...ROLES], ignored);
  if (!isObject(models2)) return found;
  if (models2["review"] !== void 0) found.push(...riskRoleErrors(models2["review"], `${path}.review`, ignored, (e, at) => reviewErrors(e, at, inProject, ignored)));
  if (models2["build"] !== void 0) found.push(...riskRoleErrors(models2["build"], `${path}.build`, ignored, (e, at) => isGraded(e) ? specErrors(e, at) : candidateErrors(e, at, inProject, ignored, true, true)));
  if (models2["verify"] !== void 0) found.push(...riskRoleErrors(models2["verify"], `${path}.verify`, ignored, (e, at) => isGraded(e) ? specErrors(e, at) : candidateErrors(e, at, inProject, ignored, true, false)));
  for (const role of LIST_ROLES.filter((r) => r !== "build")) if (models2[role] !== void 0) found.push(...isGraded(models2[role]) ? specErrors(models2[role], `${path}.${role}`) : candidateErrors(models2[role], `${path}.${role}`, inProject, ignored, true, false));
  if (models2["fableFallback"] !== void 0) {
    if (inProject) found.push(`${path}.fableFallback: a project config may not set it, as it spends this machine's usage; set it in the user or local config`);
    else if (models2["fableFallback"] !== "wait") found.push(...singleCandidateErrors(models2["fableFallback"], `${path}.fableFallback`, false, ignored));
  }
  if (inProject) {
    for (const role of MONITOR_ROLES) if (models2[role] !== void 0) found.push(`${path}.${role}: a project config may not set it, as it spends this machine's usage; set it in the user or local config`);
  }
  return found;
}
function openErrors(row, at) {
  if (!Array.isArray(row) || !row.length) return [`${at}: must be a non-empty list of open models { model }`];
  return row.flatMap((entry, i) => {
    const bad = unknownKeys(entry, `${at}[${i}]`, ["model"]);
    if (bad.length || !isObject(entry)) return bad;
    return typeof entry["model"] === "string" && OPEN_MODEL.test(entry["model"]) ? [] : [`${at}[${i}].model: must be a Hugging Face repo id, owner/name of letters, digits, ., _ and -`];
  });
}
function gradeErrors(grades, path) {
  const bad = unknownKeys(grades, path, [...AGENTS]);
  if (bad.length || !isObject(grades)) return bad;
  return entries(grades).flatMap(([agent2, rows]) => {
    const badRows = unknownKeys(rows, `${path}.${agent2}`, [...GRADES]);
    if (badRows.length || !isObject(rows)) return badRows;
    return entries(rows).flatMap(([grade, row]) => {
      const at = `${path}.${agent2}.${grade}`;
      const form = HOSTS[agent2].grade;
      if (form === "openModels") return openErrors(row, at);
      if (form === "models") {
        if (!Array.isArray(row) || !row.length) return [`${at}: must be a non-empty list of models { model }`];
        return row.flatMap((entry, i) => isObject(entry) ? modelOnAgent(agent2, entry, `${at}[${i}]`, true) : [`${at}[${i}]: must be an object { model }`]);
      }
      if (!isObject(row)) return [`${at}: must be an object { model, effort }`];
      return modelOnAgent(agent2, row, at, true);
    });
  });
}
function agentsErrors(agents, path) {
  return Array.isArray(agents) && agents.length > 0 && agents.every((h) => AGENTS.includes(h)) && new Set(agents).size === agents.length ? [] : [`${path}: must be a non-empty list of agents from ${AGENTS.join(", ")}, each once`];
}
function gradeTable(defaults, user) {
  const table = structuredClone(defaults);
  for (const [agent2, rows] of entries(isObject(user) ? user : {})) table[agent2] = { ...table[agent2], ...rows };
  return table;
}
var rowsOf = (table, agent2, grade) => {
  const row = table[agent2]?.[grade];
  return row === void 0 ? [] : Array.isArray(row) ? row : [row];
};
var graded = (grade, agents, table) => agents.flatMap((agent2) => HOSTS[agent2].grade === "openModels" ? [] : rowsOf(table, agent2, grade).map((row) => ({ ...row, agent: agent2 })));
function candidatesOf(models2, path) {
  const section = models2;
  const out = [];
  const pushList = (at, list3) => {
    if (Array.isArray(list3)) for (const [i, c] of list3.entries()) out.push([`${at}[${i}]`, c]);
  };
  const pushReview = (at, value) => {
    if (Array.isArray(value)) {
      for (const [i, entry] of value.entries()) if (Array.isArray(entry)) pushList(`${at}[${i}]`, entry);
    }
  };
  for (const role of ["build", "verify"]) {
    const v = section[role];
    if (isObject(v) && !isSpec(v)) for (const [risk, entry] of entries(v)) pushList(`${path}.${role}.${risk}`, entry);
    else pushList(`${path}.${role}`, v);
  }
  const rev = section["review"];
  if (isObject(rev) && !isSpec(rev)) for (const [risk, entry] of entries(rev)) pushReview(`${path}.review.${risk}`, entry);
  else pushReview(`${path}.review`, rev);
  for (const role of LIST_ROLES.filter((r) => r !== "build")) pushList(`${path}.${role}`, section[role]);
  if (isObject(section["fableFallback"])) out.push([`${path}.fableFallback`, section["fableFallback"]]);
  return out;
}
var firstClaude = (list3) => list3.find((c) => ranked(c.agent));
function modelFloors(models2) {
  const strongest = (list3) => list3.reduce((a, b) => b === void 0 || a !== void 0 && rank(a) >= rank(b) ? a : b, void 0);
  const claudeOf = (reviewers) => reviewers.flatMap((r) => "candidates" in r ? r.candidates.filter((c) => ranked(c.agent)) : []);
  const floors = {
    build: strongest(RISKS.map((risk) => firstClaude(models2.levels.build[risk].candidates))),
    review: strongest(RISKS.flatMap((risk) => claudeOf(models2.levels.review[risk]))),
    verify: strongest(RISKS.map((risk) => firstClaude(models2.levels.verify[risk].candidates))),
    light: firstClaude(models2.light.candidates)
  };
  return Object.fromEntries(Object.entries(floors).filter(([, c]) => c !== void 0));
}
var described = (c) => [c.agent, c.model, c.effort].filter(Boolean).join(" ");
function buildFor(build, size) {
  const own2 = (build.sized ?? []).filter((c) => c.size === size);
  return own2.length ? { candidates: own2 } : build;
}
function withEffort(c, effort) {
  const { efforts } = HOSTS[c.agent];
  return efforts ? { ...c, effort: efforts.includes(effort) ? effort : efforts.at(-1) } : c;
}
function candidatesAt(role, up) {
  const { effort, candidates } = role;
  if (!up || !effort) return candidates;
  const next = EFFORTS[Math.min(EFFORTS.indexOf(effort.low) + 1, EFFORTS.indexOf(effort.high))] ?? effort.high;
  return candidates.map((c) => c.effort === withEffort(c, effort.low).effort ? withEffort(c, next) : c);
}
function candidate({ agent: name, model, effort }, reviews = false) {
  const run2 = reviews ? agent(name).reviewRun?.(model, effort) : void 0;
  return { agent: name, model, ...effort === void 0 ? {} : { effort }, ...run2 ? { run: run2 } : {} };
}
var reviewerKey = (r, agents, grades) => JSON.stringify("command" in r ? r.command : [r.candidates.map(({ agent: a, model, effort }) => ({ agent: a, model, effort })), agents.flatMap((a) => r.grade && HOSTS[a].grade === "openModels" ? rowsOf(grades, a, r.grade).map((row) => row.model) : [])]);
var sameReviewer = (a, b, agents, grades) => "command" in a === "command" in b && reviewerKey(a, agents, grades) === reviewerKey(b, agents, grades);
function resolveRoles({ found, user }) {
  const agents = user["agents"] ?? [DEFAULT_AGENT];
  const grades = gradeTable(found[0]?.settings["grades"], user["grades"]);
  const resolved = (value, layer, reviews = false, build = false) => {
    if (isGraded(value)) {
      const effort = rangeOf(value);
      return { grade: gradeOf(value), ...effort ? { effort } : {}, candidates: graded(gradeOf(value), agents, grades).map((c) => candidate(effort ? withEffort(c, effort.low) : c, reviews)), layer };
    }
    const sized = build ? value.flatMap((c) => c.size === void 0 ? [] : [{ ...candidate(c), size: c.size, bench: c.bench }]) : [];
    return { candidates: value.filter((c) => !build || c.size === void 0).map((c) => candidate(c, reviews && layer !== "project")), layer, ...sized.length ? { sized } : {} };
  };
  const leftOut2 = /* @__PURE__ */ new Set();
  const unchosen = (value, layer, key) => {
    if (layer !== "project" || !Array.isArray(value) || value.some((c) => agents.includes(c.agent))) return false;
    leftOut2.add(key);
    return true;
  };
  const reviewer = (entry, layer) => isGraded(entry) || Array.isArray(entry) ? resolved(entry, layer, true) : { command: entry.command, run: `test -r review.txt && cat review.txt | sh -c '${entry.command.replaceAll("'", "'\\''")}'`, layer };
  const label = (c, grade2) => grade2 ? `${grade2} (${c.model} ${c.effort})` : `${c.model} ${c.effort}`;
  const models2 = {};
  const floors = {};
  const buildLevels = {};
  const buildFloors = {};
  const verifyLevels = {};
  const verifyFloors = {};
  const reviewLevels = { low: [], medium: [], high: [], critical: [] };
  const reviewDefaults = { low: [], medium: [], high: [], critical: [] };
  let fableFallback = "wait";
  let fableFallbackAt = null;
  const claudeOf = (list3) => list3.flatMap((r) => "candidates" in r ? r.candidates.filter((c) => ranked(c.agent)).map((c) => ({ c, layer: r.layer })) : []);
  const low = [];
  const lowLayers = [];
  const keptStricter = [];
  const applyListRole = (target, targetFloors, roleName, raw2, layer, at, lowered, stays) => {
    if (raw2 === void 0) return;
    const byRisk = isObject(raw2) && !isSpec(raw2);
    const items = byRisk ? entries(raw2).filter(([k]) => RISKS.includes(k)).map(([k, v]) => [k, v, `${at}.${roleName}.${k}`]) : RISKS.map((r) => [r, raw2, `${at}.${roleName}`]);
    const repoLayer = layer === "owner" || layer === "local" || layer === "project";
    const critical = [];
    let elsewhere = false;
    for (const [risk, value, keyPath] of items) {
      if (unchosen(value, layer, keyPath)) continue;
      const next = resolved(value, layer, false, roleName === "build");
      const floor = targetFloors[risk];
      const below = !floor || !repoLayer ? [] : isGraded(value) ? next.candidates.filter((c) => ranked(c.agent) && rank(c) < rank(floor.c)).map((c) => `${keyPath} is ${label(c, gradeOf(value))}, below ${floor.name} from the ${floor.layer} layer`) : value.flatMap((c, i) => ranked(c.agent) && rank(c) < rank(floor.c) ? [`${keyPath}[${i}] is ${label(c)}, below ${floor.name} from the ${floor.layer} layer`] : []);
      if (below.length) {
        if (byRisk) lowered.push(...below);
        else if (risk === "critical") critical.push(...below);
        else elsewhere = true;
        continue;
      }
      const kept = layer === "project" ? (target[risk]?.candidates ?? []).filter((c) => !next.candidates.some((n) => n.agent === c.agent)) : [];
      target[risk] = { ...next, candidates: [...next.candidates, ...kept], ...byRisk ? { byRisk: true } : {} };
      const first2 = firstClaude(next.candidates);
      if (first2) targetFloors[risk] = { c: first2, name: label(first2, next.grade), layer };
    }
    if (roleName === "build" && !elsewhere) stays.push(...critical);
    else lowered.push(...critical);
  };
  for (const { layer, path, at, models: section } of found) {
    const sec = section;
    const listed = sec["review"];
    if (listed !== void 0) {
      const byRisk = isObject(listed) && !isSpec(listed);
      const revItems = byRisk ? entries(listed).filter(([k]) => RISKS.includes(k)).map(([k, v]) => [k, v]) : RISKS.map((r) => [r, listed]);
      for (const [risk, value] of revItems) {
        const list3 = reviewLevels[risk];
        if (layer === "default" || layer === "user") list3.length = 0;
        for (const r of (Array.isArray(value) ? value : [value]).filter((e) => !unchosen(e, layer, `${at}.review`)).map((e) => {
          const item = reviewer(e, layer);
          return byRisk ? { ...item, byRisk: true } : item;
        })) {
          const same2 = list3.find((s) => sameReviewer(s, r, agents, grades));
          if (same2 === void 0) list3.push(r);
          else if (layer !== "default" && layer !== "user") same2.shadowed = true;
        }
        if (layer === "default") reviewDefaults[risk] = [...list3];
      }
    }
    const lowered = [];
    const stays = [];
    applyListRole(buildLevels, buildFloors, "build", sec["build"], layer, at, lowered, stays);
    applyListRole(verifyLevels, verifyFloors, "verify", sec["verify"], layer, at, lowered, stays);
    keptStricter.push(...stays.map((why) => `${path}: ${why}: critical work keeps the stricter model`));
    for (const role of LIST_ROLES.filter((r) => r !== "build")) {
      const value = section[role];
      if (!value || unchosen(value, layer, `${at}.${role}`)) continue;
      const next = resolved(value, layer, false, false);
      const floor = floors[role];
      const repoLayer = layer === "owner" || layer === "local" || layer === "project";
      const below = !floor || !repoLayer ? [] : isGraded(value) ? next.candidates.filter((c) => ranked(c.agent) && rank(c) < rank(floor.c)).map((c) => `${at}.${role} is ${label(c, gradeOf(value))}, below ${floor.name} from the ${floor.layer} layer`) : value.flatMap((c, i) => ranked(c.agent) && rank(c) < rank(floor.c) ? [`${at}.${role}[${i}] is ${label(c)}, below ${floor.name} from the ${floor.layer} layer`] : []);
      if (below.length) {
        lowered.push(...below);
        continue;
      }
      const kept = layer === "project" ? (models2[role]?.candidates ?? []).filter((c) => !next.candidates.some((n) => n.agent === c.agent)) : [];
      models2[role] = { ...next, candidates: [...next.candidates, ...kept] };
      const first2 = firstClaude(next.candidates);
      if (first2) floors[role] = { c: first2, name: label(first2, next.grade), layer };
    }
    if (sec["fableFallback"] !== void 0) {
      const fb = sec["fableFallback"];
      fableFallback = fb === "wait" ? "wait" : candidate(fb);
      fableFallbackAt = { path, at: `${at}.fableFallback`, layer };
    }
    if (leftOut2.size) keptStricter.push(`${path}: ${[...leftOut2].join(", ")}: left out, as it names Claude candidates and the user config's agents hold no claude`);
    leftOut2.clear();
    if (lowered.length) {
      low.push(`${path}: ${lowered.join("; ")}: a repo config cannot lower a role`);
      lowLayers.push(layer);
    }
  }
  if (low.length) throw new Refused(low.join("\n"), lowLayers.every((l) => l === "project") ? "project" : "user");
  models2.build = buildLevels.critical;
  const verifierOf = (risk) => {
    const own2 = claudeOf(reviewLevels[risk]);
    const pool = (own2.some(({ layer }) => layer !== "project") ? own2 : [...claudeOf(reviewDefaults[risk]), ...own2]).map(({ c }) => c);
    if (pool.length) return { candidates: [pool.reduce((a, b) => rank(b) > rank(a) ? b : a)], layer: "default" };
    const { grade: grade2, effort, candidates } = [...reviewLevels[risk], ...reviewDefaults[risk]].find((r) => "candidates" in r);
    return { ...grade2 ? { grade: grade2 } : {}, ...effort ? { effort } : {}, candidates: candidates.map((c) => candidate(c)), layer: "default" };
  };
  const resolvedVerify = Object.fromEntries(RISKS.map((risk) => [risk, verifyLevels[risk] ?? verifierOf(risk)]));
  if (verifyLevels.critical) models2.verify = verifyLevels.critical;
  const byReview = verifierOf("critical");
  const { grade = "frontier", candidates: [first] } = resolvedVerify.critical;
  const verifier = [...verifyLevels.critical?.candidates ?? [], ...byReview.candidates].find((c) => ranked(c.agent)) ?? first ?? { agent: agents[0], ...rowsOf(grades, agents[0], grade)[0] };
  if (fableFallback !== "wait" && fableFallbackAt) {
    const buildMap = Object.fromEntries(RISKS.map((r) => [r, buildLevels[r].candidates]));
    const verifyMap = Object.fromEntries(RISKS.map((r) => [r, resolvedVerify[r].candidates]));
    for (const [roleName, map] of [["build", buildMap], ["verify", verifyMap]]) {
      for (const risk of RISKS) {
        if (map[risk].some((c) => sameModel(c, FABLE)) && onlyInLowerLevel(map, risk, fableFallback)) {
          throw new Refused(`${fableFallbackAt.path}: ${fableFallbackAt.at}: ${described(fableFallback)} is listed only in a lower risk level than ${roleName}.${risk}; a level never uses a model only a lower level lists`, "user");
        }
      }
    }
  }
  models2.levels = { build: buildLevels, review: reviewLevels, verify: resolvedVerify };
  models2.fableFallback = fableFallback;
  return { settings: { agents, grades, models: { ...models2, review: reviewLevels.critical }, verifier: candidate(verifier) }, errors: keptStricter };
}
var MONITOR_TITLES = { judge: "Model that grades jobs", improve: "Model for Kaizen", analyze: "Model for weekly analysis", triage: "Model that sorts issues" };
var GRADE_TITLES = { fast: "Fast grade", standard: "Standard grade", frontier: "Frontier grade" };
function roleForms(d, shipped) {
  const effortName = { enum: [...EFFORTS] };
  const grade = { anyOf: [{ enum: [...GRADES] }, { type: "object", required: ["grade", "effort"], additionalProperties: false, properties: { grade: { enum: [...GRADES] }, effort: { anyOf: [effortName, { type: "array", minItems: 2, maxItems: 2, items: effortName }] } } }], description: `a grade (${GRADES.join(", ")}), or { grade, effort } with one effort or a range [low, high] a step starts at the low end of` };
  const candidate2 = (extra = {}) => ({ type: "object", required: ["agent", "model"], properties: { agent: { enum: [...AGENTS] }, model: { type: "string" }, effort: { type: "string" }, ...extra } });
  const candidates = (extra) => ({ type: "array", minItems: 1, items: candidate2(extra) });
  const role = { anyOf: [grade, candidates()] };
  const riskMap = (entry) => fields(Object.fromEntries(RISKS.map((r) => [r, entry])), `One entry per risk level (${RISKS.join(", ")}).`);
  const buildEntry = { anyOf: [grade, candidates({ size: { enum: [...BENCH_SIZES] }, bench: { type: "string" } })] };
  const reviewEntry = { anyOf: [grade, { type: "array", minItems: 1, items: { anyOf: [grade, candidates(), fields({ command: pattern(COMMAND, "A command line that reads the brief on stdin.") }, "A command reviewer.")] } }] };
  return {
    models: named2("Models by role", inCode("modelErrors holds each model and effort to its agent and names the grade, list or class it reads", fields({
      build: named2("Models that build", { anyOf: [buildEntry, riskMap(buildEntry)] }),
      review: named2("Models that review", { anyOf: [reviewEntry, riskMap(reviewEntry)] }),
      verify: named2("Models that verify", { anyOf: [role, riskMap(role)] }),
      fableFallback: named2("When Fable is full", { anyOf: [{ const: "wait" }, candidate2()], default: "wait", description: `What runs when every account's Fable bucket is full: "wait" (default) or a candidate of the same risk level.` }),
      light: named2("Model for light tasks", role),
      ...Object.fromEntries(MONITOR_ROLES.map((r) => [r, named2(MONITOR_TITLES[r], { ...role, default: shipped[r] })]))
    }, "The model of each role: a grade, candidates { agent, model, effort }, or a per-risk-level map for build, review and verify; a reviewer may also be a command. The loader checks each model and effort for its agent."))),
    agents: named2("Agents for graded roles", inCode("each agent needs its grades row", { type: "array", items: { enum: [...AGENTS] }, minItems: 1, uniqueItems: true, default: d.agents, description: "The agents a graded role runs on, in order; each needs a grades row." })),
    grades: named2("Models behind each grade", inCode("as models", fields(Object.fromEntries(AGENTS.map((agent2) => [agent2, named2(`${AGENT_NAMES[agent2]} models`, HOSTS[agent2].grade === "openModels" ? fields(Object.fromEntries(GRADES.map((g) => [g, named2(`${AGENT_NAMES[agent2]}, ${g} grade: models`, { type: "array", minItems: 1, items: { type: "object", required: ["model"], additionalProperties: false, properties: { model: { type: "string", pattern: OPEN_MODEL.source } } } })])), "The open models of each grade, each by its Hugging Face repo id, first one first; each runs on the first model provider that takes it.") : HOSTS[agent2].grade === "models" ? fields(Object.fromEntries(GRADES.map((g) => [g, named2(`${AGENT_NAMES[agent2]}, ${g} grade: models`, { type: "array", minItems: 1, items: { type: "object", required: ["model"], additionalProperties: false, properties: { model: { type: "string" } } } })])), "The antigravity models of each grade, each scored against its own quota group.") : fields(Object.fromEntries(GRADES.map((g) => [g, named2(GRADE_TITLES[g], { type: "object", required: ["model"], properties: { model: named2(`${AGENT_NAMES[agent2]}, ${g} grade: model`, { type: "string" }), effort: named2(`${AGENT_NAMES[agent2]}, ${g} grade: effort`, { type: "string" }) } })])), `The ${agent2} model and effort of each grade.`))])), "The model and effort of each grade per agent, over the defaults; Antigravity's models and OpenCode's open models.")))
  };
}

// node_modules/@cedarloom/shared/src/schedule-time.mjs
var WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
var SCHEDULE_AT = /^(?:every (?:[1-46]|8|12|24)h|(?:daily|weekdays|(?:2w )?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)|1st|2nd|3rd|[4-9]th|1\dth|20th|21st|22nd|23rd|2[4-8]th) (?:[01]\d|2[0-3]):[0-5]\d)$/;
var SCHEDULE_AT_RULE = 'must be every N hours from midnight as "every 4h" (1, 2, 3, 4, 6, 8, 12 or 24), every day as "daily 04:00", Monday to Friday as "weekdays 09:00", a weekday as "Mon 04:00", every 2 weeks as "2w Tue 04:00", or a day of the month from 1st to 28th as "1st 04:00", time 00:00 to 23:59';
var KINDS = ["hours", "daily", "weekdays", "weekly", "biweekly", "monthly"];
function placed(at) {
  const parts = at.split(" ");
  const head = parts[0] ?? "";
  if (head === "every") {
    const every2 = parseInt(parts[1] ?? "", 10);
    return { kind: "hours", place: every2, time: 0, day: every2 };
  }
  const [hours = 0, minutes = 0] = (parts.at(-1) ?? "").split(":").map(Number);
  const time = hours * 60 + minutes;
  if (head === "daily" || head === "weekdays") return { kind: head, place: time, time, day: 0 };
  if (head !== "2w" && /^\d/.test(head)) {
    const date = parseInt(head, 10);
    return { kind: "monthly", place: date * 1440 + time, time, day: date };
  }
  const day = WEEK.indexOf(parts.at(-2) ?? "");
  return { kind: head === "2w" ? "biweekly" : "weekly", place: day * 1440 + time, time, day };
}
function sooner(at, than) {
  const a = placed(at), b = placed(than);
  return KINDS.indexOf(a.kind) < KINDS.indexOf(b.kind) || a.kind === b.kind && a.place < b.place;
}
function isTimezone(name) {
  if (typeof name !== "string" || !/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(name)) return false;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: name }).resolvedOptions().timeZone !== "";
  } catch {
    return false;
  }
}
var WEEK_MS = 7 * 864e5;

// node_modules/@cedarloom/config/src/grade.mjs
var RATED = { low: "low", medium: "medium", high: "high" };
var LINES = [
  ["Alignment", RATED, "the risk it misses what was asked"],
  ["Impact", RATED, "how much breaks if it is wrong"],
  ["Verification", RATED, "the risk its checks missed a fault"],
  ["Door", { "two-way": "low", "one-way": "high" }, "whether a revert undoes it"],
  ["Error detection", RATED, "the risk a fault goes unnoticed"]
];
var MERGE_RISK_FORM = `five lines, in this order, each \`<label>: <rating> - <one line why>\` and each rating a risk, so low is safe: ${LINES.map(([label, ratings, rates]) => `${label}: ${Object.keys(ratings).join(" | ")} (${rates})`).join(", ")}`;
var HOURS = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;
var HOURS_RULE = "must be a window of time as HH:MM-HH:MM, its start and end different";
function inHours(window, now) {
  const [, h1, m1, h2, m2] = HOURS.exec(window) ?? [];
  const from2 = Number(h1) * 60 + Number(m1), to = Number(h2) * 60 + Number(m2), at = now.getHours() * 60 + now.getMinutes();
  return from2 < to ? at >= from2 && at < to : at >= from2 || at < to;
}

// node_modules/@cedarloom/config/src/triggers.mjs
var REQUIRED = ["enabled", "trigger", "flow"];
var FILTER_NAME = /^[^\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}](?:(?:[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|\u200d){0,253}[^\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}])?$/u;
var MAX_FILTER = 50;
var ARGUMENT = /^[^\0]{0,1000}$/u;
var RANGE3 = { runs: [1, 100], minutes: [1, 10080] };
var COUNT = [1, 100];
var WAIT_HOURS = [0, 168];
var bare = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith("//")).map(([k, v]) => [k, isObject(v) ? bare(v) : v]));
var MODELS_RULE = "must be a non-empty list of candidates { agent, model, effort }";
function fieldErrors(entry, path) {
  const { timezone, activeHours, models: models2 } = entry;
  return [
    ...formErrors("flow.triggers", TRIGGER, entry, path, { quoted: true }),
    ...models2 !== void 0 && !(Array.isArray(models2) && models2.length > 0 && models2.every((m) => isObject(m) && typeof m["agent"] === "string" && typeof m["model"] === "string")) ? [`${path}.models: ${MODELS_RULE}`] : [],
    ...timezone !== void 0 && !isTimezone(timezone) ? [`${path}.timezone: must be a time zone name the runtime knows, as "Europe/Berlin" or "UTC"`] : [],
    ...typeof activeHours === "string" && HOURS.test(activeHours) && activeHours.slice(0, 5) === activeHours.slice(6) ? [`${path}.activeHours: ${HOURS_RULE}`] : []
  ];
}
function triggerShapeErrors(spec, path) {
  if (!isObject(spec)) return [`${path}: must be an object`];
  const found = fieldErrors(spec, path);
  for (const key of REQUIRED) if (spec[key] === void 0) found.push(`${path}.${key}: required`);
  if (found.length) return found;
  const { trigger, at, count, filter, waitHours } = spec;
  const event = TRIGGER_EVENTS[trigger];
  if (event.capability === "clock" && at === void 0) found.push(`${path}.at: required for a trigger on ${trigger}`);
  if (event.capability !== "clock" && at !== void 0) found.push(`${path}.at: only for a schedule trigger`);
  if (trigger === "merges" && count === void 0) found.push(`${path}.count: required for a trigger on merges`);
  if (trigger !== "merges" && count !== void 0) found.push(`${path}.count: only for a merges trigger`);
  if (trigger !== "alert.opened" && waitHours !== void 0) found.push(`${path}.waitHours: only for the trigger alerts`);
  const declared = event.filter.map((f) => f.key);
  for (const key of Object.keys(filter ?? {})) {
    if (!declared.includes(key)) found.push(`${path}.filter.${key}: a trigger on ${trigger} takes ${declared.length ? `only ${declared.join(", ")}` : "no filter"}`);
  }
  const fields2 = event.filter;
  for (const field2 of fields2) {
    const names2 = filter?.[field2.key];
    if (names2 === void 0) {
      if (field2.required) found.push(`${path}.filter.${field2.key}: required for a trigger on ${trigger}`);
      continue;
    }
    if (field2.values === "query" && names2.length !== 1) found.push(`${path}.filter.${field2.key}: must hold one query`);
    const { options } = field2;
    if (options !== void 0 && names2.some((n) => !options.includes(n))) found.push(`${path}.filter.${field2.key}: must name only ${options.join(", ")}`);
  }
  return found;
}
var ownedEvent = (event, name) => {
  const { shipped } = TRIGGER_EVENTS[event];
  return shipped === void 0 || shipped === name ? null : `${event} is for the shipped trigger ${shipped} alone, as a second trigger on it would start a second fix; set flow.triggers.${shipped}.flow to run another flow`;
};
function within(inner, outer) {
  for (let m = 0; m < 1440; m++) {
    const at = new Date(2e3, 0, 1, 0, m);
    if (inHours(inner, at) && !inHours(outer, at)) return false;
  }
  return true;
}
function widening(prior, given, path, shipped) {
  const found = [];
  if (given.enabled === true) found.push(`${path}.enabled: a project config may only switch a trigger off; switch it on in the user or local config`);
  for (const key of ["trigger", "flow", "step", "timezone", "waitHours"]) {
    if (given[key] !== void 0 && (given[key] !== prior[key] || shipped && key === "flow")) found.push(`${path}.${key}: a project config may not change it; set it in the user or local config`);
  }
  if (given.models !== void 0) found.push(`${path}.models: a project config may not set it, as its runs spend this machine's usage; set it in the user or local config`);
  if (given.at !== void 0 && prior.at === void 0) found.push(`${path}.at: only for a schedule trigger`);
  else if (given.at !== void 0 && prior.at !== void 0 && sooner(given.at, prior.at)) found.push(`${path}.at: ${given.at} is earlier or more often than ${prior.at} from the layers before it; a project config may only name a later or rarer time`);
  if (given.count !== void 0 && prior.count === void 0) found.push(`${path}.count: only for a merges trigger`);
  else if (given.count !== void 0 && prior.count !== void 0 && given.count < prior.count) found.push(`${path}.count: ${given.count} is lower than ${prior.count} from the layers before it; a project config may only raise it`);
  for (const key of FILTER_KEYS) {
    const names2 = given.filter?.[key], before2 = prior.filter?.[key];
    if (names2 && before2 && !names2.every((n) => before2.includes(n))) found.push(`${path}.filter.${key}: a project config may only drop names from the list the layers before it give`);
  }
  if (given.activeHours !== void 0 && prior.activeHours !== void 0 && !within(given.activeHours, prior.activeHours)) {
    found.push(`${path}.activeHours: ${given.activeHours} reaches outside ${prior.activeHours} from the layers before it; a project config may only narrow it`);
  }
  const runs3 = given.maxRunsPerWindow, before = prior.maxRunsPerWindow;
  if (runs3 && before && (runs3.runs > before.runs || runs3.minutes < before.minutes)) {
    found.push(`${path}.maxRunsPerWindow: a project config may only lower runs (${before.runs}) and raise minutes (${before.minutes})`);
  }
  return found;
}
function mergeTriggers(base, override, layer, path = "flow.triggers") {
  const triggers = { ...base };
  if (override === void 0) return { triggers, errors: [] };
  if (!isObject(override)) return { triggers, errors: [`${path}: must be an object`] };
  const errors = [];
  for (const [name, entry] of Object.entries(bare(override))) {
    if (!TRIGGER_NAME.test(name)) {
      errors.push(`${path}.${JSON.stringify(name)}: a trigger name is 2 to 64 lowercase letters, digits and -, from a letter to a letter or digit`);
      continue;
    }
    const at = `${path}.${name}`;
    if (!isObject(entry)) {
      errors.push(`${at}: must be an object`);
      continue;
    }
    const bad = fieldErrors(entry, at);
    if (entry["precheck"] !== void 0 && layer !== "user") bad.push(`${at}.precheck: only the user config sets it, as it runs a command on this machine`);
    const owned = bad.length || entry["trigger"] === void 0 ? null : ownedEvent(entry["trigger"], name);
    if (owned !== null) bad.push(`${at}.trigger: ${owned}`);
    errors.push(...bad);
    const prior = Object.hasOwn(triggers, name) ? triggers[name] : void 0;
    const off = () => {
      if (prior && entry["enabled"] === false) triggers[name] = { ...prior, enabled: false };
    };
    if (bad.length) {
      off();
      continue;
    }
    const given = entry;
    if (!prior) {
      if (layer === "project") {
        errors.push(`${at}: a project config may not add a trigger; add it in the user, owner or local config`);
        continue;
      }
      const missing = REQUIRED.filter((key) => given[key] === void 0);
      if (missing.length) {
        const shipped = DEFAULT_TRIGGERS.join(", ");
        errors.push(...missing.map((key) => `${at}.${key}: required for a new trigger; no shipped trigger is named ${name} (${shipped})`));
        continue;
      }
      triggers[name] = structuredClone(given);
      continue;
    }
    if (layer === "project") {
      const wider = widening(prior, given, at, isShipped(name));
      if (wider.length) {
        errors.push(...wider);
        off();
        continue;
      }
    }
    const filter = prior.filter || given.filter ? { ...prior.filter, ...given.filter } : void 0;
    const merged = structuredClone({ ...prior, ...given, ...filter ? { filter } : {}, enabled: layer === "project" ? prior.enabled && (given.enabled ?? true) : given.enabled ?? prior.enabled });
    if (given.trigger !== void 0 && given.trigger !== prior.trigger) {
      const event = TRIGGER_EVENTS[merged.trigger];
      if (event.capability !== "clock" && given.at === void 0) delete merged.at;
      if (merged.trigger !== "merges" && given.count === void 0) delete merged.count;
      const declared = event.filter.map((f) => f.key);
      for (const key of FILTER_KEYS) if (!declared.includes(key) && given.filter?.[key] === void 0) delete merged.filter?.[key];
      if (merged.filter && Object.keys(merged.filter).length === 0) delete merged.filter;
    }
    triggers[name] = merged;
  }
  return { triggers, errors };
}
var LABEL_TRIGGERS = ["implement", "refine", "shape"];
var ON_TRIGGERS = ["implement", "refine", "red-main", "pull-requests"];
var FIX_TRIGGERS = ["red-main", "alerts"];
var READ_TRIGGERS = [...LABEL_TRIGGERS, ...FIX_TRIGGERS, "pull-requests"];
var RUN_TRIGGERS = { maintain: "builtin/maintain", backlog: "builtin/backlog" };
var RUN_TIMES = { maintain: "Mon 04:00", backlog: "Thu 04:00" };
var RUN_MERGES = 25;
var REFINE_FLOW = "builtin/refine";
var TRIAGE_FLOW = "builtin/triage";
var ANALYZE_FLOW = "builtin/analyze";
var ROLE_TRIGGERS = {
  triage: { enabled: true, trigger: "schedule", at: "daily 05:00", flow: TRIAGE_FLOW },
  "triage-opened": { enabled: true, trigger: "issue.opened", flow: TRIAGE_FLOW },
  analyze: { enabled: true, trigger: "schedule", at: "Sat 04:00", flow: ANALYZE_FLOW }
};
var DEFAULT_TRIGGERS = [...LABEL_TRIGGERS, ...FIX_TRIGGERS, "pull-requests", "maintain", "backlog", "maintain-merges", "backlog-merges", "triage", "triage-opened", "analyze"];
var isShipped = (name) => DEFAULT_TRIGGERS.includes(name);
var EVENT_FIELDS = ["enabled", "flow", "activeHours"];
var RUN_FIELDS = [...EVENT_FIELDS, "timezone", "maxRunsPerWindow", "models", "precheck"];
var BOUND = { trigger: "is its own", filter: "comes from labels.ready, labels.refine or labels.shape", step: "is the flow's entry", maxRunsPerWindow: "is the worker cap and limits'" };
function defaultTriggers(labels, flow) {
  const runs3 = Object.entries(RUN_TRIGGERS).flatMap(([name, template]) => [
    [name, { enabled: true, trigger: "schedule", at: RUN_TIMES[name], flow: template }],
    [`${name}-merges`, { enabled: true, trigger: "merges", count: RUN_MERGES, flow: template }]
  ]);
  return {
    implement: { enabled: true, trigger: "issue.labeled", filter: { labels: [labels.ready] }, flow },
    refine: { enabled: true, trigger: "issue.labeled", filter: { labels: [labels.refine] }, flow: REFINE_FLOW },
    shape: { enabled: true, trigger: "issue.labeled", filter: { labels: [labels.shape] }, flow: "builtin/shape" },
    "red-main": { enabled: true, trigger: "branch.red", flow },
    alerts: { enabled: true, trigger: "alert.opened", flow, waitHours: 2 },
    "pull-requests": { enabled: true, trigger: "pr.needs-care", flow: "builtin/fix-pull-request" },
    ...Object.fromEntries(runs3),
    ...structuredClone(ROLE_TRIGGERS)
  };
}
function defaultTriggerErrors(override, path, switched) {
  if (!isObject(override)) return [];
  const found = [];
  for (const name of DEFAULT_TRIGGERS) {
    const entry = override[name];
    if (!isObject(entry)) continue;
    if (typeof entry["enabled"] === "boolean") switched.add(name);
    const label = LABEL_TRIGGERS.includes(name);
    const ownRole = Object.hasOwn(ROLE_TRIGGERS, name);
    const takes2 = name === "alerts" ? [...EVENT_FIELDS, "waitHours"] : READ_TRIGGERS.includes(name) ? EVENT_FIELDS : [...RUN_FIELDS.filter((f) => !ownRole || f !== "models"), ...name === "triage-opened" ? [] : [name.endsWith("-merges") ? "count" : "at"]];
    for (const key of Object.keys(entry).filter((k) => !takes2.includes(k) && !k.startsWith("//"))) {
      const why = (label || key !== "filter" ? BOUND[key] : void 0) ?? (Object.hasOwn(TRIGGER["properties"], key) ? "does not apply to it" : "is not a trigger field");
      found.push(`${path}.${name}.${key}: the default trigger ${name} takes only ${takes2.join(", ")}; its ${key} ${why}`);
    }
  }
  return found;
}
var MAINTAIN_MODE = [...FIX_TRIGGERS, "pull-requests"];
var FILTER_TITLES = {
  labels: "Matching labels",
  branches: "Matching branches",
  authors: "Matching authors",
  assignees: "Matching assignees",
  reviewers: "Matching reviewers",
  states: "Matching review states",
  statuses: "Matching statuses",
  workflows: "Matching workflows",
  conclusions: "Matching run results",
  query: "Tracker search query",
  templates: "Matching flows",
  outcomes: "Matching run outcomes"
};
var TRIGGER = fields({
  enabled: named2("Trigger is on", bool("On switches the trigger on: the user, owner and local configs each override the ones before them; a project config may only switch it off.")),
  trigger: named2("Event that starts it", { enum: [...TRIGGER_KINDS], description: "The event kind that fires this trigger." }),
  at: named2("When it runs", ruled(SCHEDULE_AT_RULE, pattern(SCHEDULE_AT, `Schedule time (${SCHEDULE_AT_RULE}), in timezone.`))),
  count: named2("Merges before it fires", whole(COUNT, "For a merges trigger: how many merges to the default branch since the watcher last fired it fire it, bots' merges left out.")),
  filter: named2("Which events count", fields(Object.fromEntries(FILTER_KEYS.map((key) => [key, named2(FILTER_TITLES[key], ruled(`must be a list of 1 to ${MAX_FILTER} different names, each 1 to 255 characters without a control or format character (but a zero-width joiner inside it) or a space at either end`, {
    type: "array",
    minItems: 1,
    maxItems: MAX_FILTER,
    uniqueItems: true,
    items: { type: "string", pattern: FILTER_NAME.source },
    description: `Names that narrow the events of ${TRIGGER_KINDS.filter((kind) => TRIGGER_EVENTS[kind].filter.some((f) => f.key === key)).join(", ")} (the event catalog).`
  }))])), "Event filters: only the fields the event declares in the event catalog.")),
  flow: named2("Flow it starts", ruled("must be a flow id, as builtin/implement-review", pattern(TEMPLATE_ID, "The id of the flow to run, as builtin/implement-review."))),
  step: named2("Step to start at", ruled("must be a step id", pattern(STEP_ID, "Optional step id to start at."))),
  activeHours: named2("Hours it may run", ruled(HOURS_RULE, pattern(HOURS, "Time window as HH:MM-HH:MM, in timezone."))),
  timezone: named2("Time zone", inCode("the runtime says which zones it knows", { type: "string", description: "IANA time zone of at and activeHours, as Europe/Berlin; without it the watcher machine's local time." })),
  maxRunsPerWindow: named2("Limit on its runs", { ...fields({
    runs: named2("Most runs", whole(RANGE3.runs, "Maximum runs allowed in the window.")),
    minutes: named2("Within this many minutes", whole(RANGE3.minutes, "Rolling window length in minutes."))
  }, "Rate limit for how many runs this trigger may start within a rolling window."), required: ["runs", "minutes"] }),
  models: named2("Models for its runs", inCode("candidateErrors holds each candidate to its agent, as models.build", {
    type: "array",
    minItems: 1,
    description: "The candidates its runs' build steps run on, as a model override: each { agent, model, effort }, as models.build takes them.",
    items: { type: "object", required: ["agent", "model"], properties: { agent: { type: "string" }, model: { type: "string" }, effort: { type: "string" } }, additionalProperties: false }
  })),
  precheck: named2("Command that checks first", ruled(`must be a program on PATH and its arguments, as ["<program>", "<argument>", ...], at most ${MAX_FILTER} strings`, {
    type: "array",
    minItems: 1,
    maxItems: MAX_FILTER,
    prefixItems: [{ type: "string", pattern: PROGRAM.source }],
    items: { type: "string", pattern: ARGUMENT.source },
    description: "User config only: a program on PATH and its arguments the watcher runs in the repository's clone before a run starts. Exit 0 starts the run, exit 1 skips it, any other end starts it."
  })),
  waitHours: named2("Hours to wait first", whole(WAIT_HOURS, "For the trigger alerts: the hours after an alert in which Dependabot may open its own fix pull request before a fix run starts; 0 waits for none."))
}, "Definition of one declarative flow trigger.");
var TRIGGERS_SCHEMA = keyed(TRIGGER_NAME, TRIGGER, "Named declarative flow triggers, the default triggers implement, refine, red-main and pull-requests on and the others off, merged across the user, owner, local and project layers: the most specific of user, owner and local sets the switch and the flow, and the project config only narrows and switches off.");

// node_modules/@cedarloom/config/src/settings-flow.mjs
var GATE_MINUTES = 60;
var RANGE4 = { ...FLOW_RANGES, gateMinutes: [1, 1440] };
var FLOW_SOURCES = [
  "gate.minutes",
  "flow.followUps",
  "flow.recheckShare",
  "flow.reviewCommand",
  "flow.growth.percent",
  "flow.growth.lines",
  "flow.default",
  "flow.batch.enabled",
  "flow.batch.flow",
  "flow.batch.issues",
  "flow.batch.softFiles",
  "flow.batch.hardFiles",
  ...GATE_KEYS.flatMap((key) => key === "recheck" ? ["flow.gates.recheck.from", "flow.gates.recheck.below"] : [`flow.gates.${key}`])
];
var FLOW_EFFECTS = { flow: ["security", "merging"] };
function flowErrors(flow, path, layer, ignored, before = []) {
  if (!isObject(flow)) return [];
  return [
    // A cloned repository does not pick the flow its own changes follow, nor what its own issues build together.
    ...ownerOnly(flow["default"], `${path}.default`, layer === "project"),
    ...ownerOnly(flow["batch"], `${path}.batch`, layer === "project"),
    ...flow["gates"] === void 0 ? [] : gatesErrors(flow["gates"], `${path}.gates`, layer, before, ignored),
    ...layer === "project" ? [] : batchErrors(flow["batch"], `${path}.batch`),
    ...flow["points"] === void 0 ? [] : pointsErrors(flow["points"], `${path}.points`, layer, ignored),
    // A project's rules pick among the templates a flow run follows; selectTemplate holds them to the owner's pick.
    ...mergeSelectRules([], flow["select"], layer, ignored, `${path}.select`).errors,
    ...flow["triggers"] === void 0 || isObject(flow["triggers"]) ? [] : [`${path}.triggers: must be an object`]
  ];
}
function gatesErrors(gates, path, layer, before, ignored) {
  if (isPerClassGates(gates)) return [gatesRefusal(gates, path, before, layer === "project")];
  const bad = unknownKeys(gates, path, [...GATE_KEYS], ignored);
  if (bad.length || !isObject(gates)) return bad;
  const { recheck } = gates;
  const rounds = (key) => gates[key] === void 0 || isWhole(gates[key], RANGE4.fixRounds) ? [] : [`${path}.${key}: ${wholeRule(RANGE4.fixRounds)}`];
  return [
    ...["review", "spec", "securityReview"].flatMap((key) => oneOf(gates[key], STARTS, `${path}.${key}`)),
    ...recheck === void 0 ? [] : unknownKeys(recheck, `${path}.recheck`, ["from", "below"], ignored),
    ...isObject(recheck) ? [...oneOf(recheck["from"], STARTS, `${path}.recheck.from`), ...oneOf(recheck["below"], BELOW, `${path}.recheck.below`)] : [],
    ...rounds("fixRounds"),
    ...rounds("criticalFixRounds"),
    // More critical fix rounds are a tighter gate; for another class they are neither tighter nor looser.
    ...ownerOnly(gates["fixRounds"], `${path}.fixRounds`, layer === "project")
  ];
}
function batchErrors(batch, path) {
  if (!isObject(batch)) return [];
  const { softFiles, hardFiles, flow } = batch;
  const found = isWhole(softFiles, RANGE4.batchFiles) && isWhole(hardFiles, RANGE4.batchFiles) && softFiles > hardFiles ? [`${path}.softFiles: must not be more than hardFiles`] : [];
  const id = (v) => typeof v === "string" && TEMPLATE_ID.test(v);
  if (isObject(flow)) {
    found.push(...unknownKeys(flow, `${path}.flow`, [...BATCH_RISKS]));
    for (const r of BATCH_RISKS) if (flow[r] !== void 0 && !id(flow[r])) found.push(`${path}.flow.${r}: must be a flow id, as builtin/implement-review`);
  } else if (flow !== void 0 && !id(flow)) found.push(`${path}.flow: must be a flow id, as builtin/implement-review, or an object with one for low, medium and high`);
  return found;
}
function pointsErrors(points, path, layer, ignored) {
  const steps = [...new Set(POINT_NAMES.map((n) => n.split(".")[0]))];
  const bad = unknownKeys(points, path, steps, ignored);
  if (bad.length || !isObject(points)) return bad;
  const found = [];
  for (const [step, value] of entries(points)) {
    if (!steps.includes(step)) continue;
    const names2 = POINT_NAMES.filter((n) => n.startsWith(`${step}.`));
    const badStep = unknownKeys(value, `${path}.${step}`, names2.map((n) => n.split(".")[1]), ignored);
    if (badStep.length || !isObject(value)) {
      found.push(...badStep);
      continue;
    }
    for (const [point, set] of entries(value)) {
      const name = `${step}.${point}`;
      if (!Object.hasOwn(POINTS, name)) continue;
      const at = `${path}.${name}`;
      if (name === "followUp.conflict") {
        found.push(...conflictErrors(set, at, layer, ignored));
        continue;
      }
      if (!Array.isArray(set) || set.length > MAX_STEPS) {
        found.push(`${at}: must be a list of at most ${MAX_STEPS} steps`);
        continue;
      }
      found.push(...set.flatMap((s, i) => stepErrors(name, s, `${at}[${i}]`, layer, ignored)));
    }
  }
  return found;
}
function stepErrors(point, step, at, layer, ignored) {
  if (!isObject(step)) return [`${at}: must be an object`];
  const kinds = POINT_STEP_KINDS.filter((k) => step[k] !== void 0);
  if (kinds.length !== 1) return [`${at}: must set one of ${POINT_STEP_KINDS.join(", ")}`];
  const kind = kinds[0];
  const rule = POINTS[point].kinds;
  if (!rule[kind]?.includes(layer)) return [`${at}.${kind}: ${point} takes no ${kind} step from the ${layer} config${kind === "run" && layer === "project" && POINTS[point].runner.startsWith("the watcher") ? "; a cloned repository must not choose a command the watcher runs on this machine" : ""}`];
  if (kind === "container") return [...unknownKeys(step, at, ["container"], ignored), ...containerLine(step["container"]) ? [] : [`${at}.container: must be ${CONTAINER_RULE}`]];
  const merge = point === "merge.before";
  const atNever = merge && step["atNever"] !== void 0 && !AT_NEVER.includes(step["atNever"]) ? [`${at}.atNever: must be one of ${AT_NEVER.join(", ")}`] : [];
  if (kind === "ext") return [...unknownKeys(step, at, ["ext", ...merge ? ["atNever"] : []], ignored), ...atNever, ...typeof step["ext"] === "string" && EXTENSION_PROVIDER.test(step["ext"]) ? [] : [`${at}.ext: must be an approved extension's check, <extension id>/<check>`]];
  const bad = unknownKeys(step, at, ["run", ...point === "gate.before" ? ["files"] : [], ...merge ? ["atNever"] : []], ignored);
  if (bad.length) return bad;
  const { run: run2, files } = step;
  return [
    ...atNever,
    ...programLine(run2) ? [] : [`${at}.run: must be a list of strings, the first a program's name on PATH`],
    ...files === void 0 || isStrings(files) && files.length > 0 ? [] : [`${at}.files: must be a non-empty list of git pathspecs`]
  ];
}
var programLine = (v) => Array.isArray(v) && typeof v[0] === "string" && PROGRAM.test(v[0]) && v.every((a) => typeof a === "string");
var CONTAINER_LENGTH = 500;
var containerLine = (v) => typeof v === "string" && v.length <= CONTAINER_LENGTH && COMMAND.test(v);
var CONTAINER_RULE = `a command line of 1 to ${CONTAINER_LENGTH} characters, not only spaces, without a control character`;
function conflictErrors(value, at, layer, ignored) {
  const bad = unknownKeys(value, at, ["steps", "gate"], ignored);
  if (bad.length || !isObject(value)) return bad;
  const { steps, gate } = value;
  const found = Array.isArray(steps) && steps.length >= 1 && steps.length <= MAX_STEPS ? steps.flatMap((s, i) => stepErrors("followUp.conflict", s, `${at}.steps[${i}]`, layer, ignored)) : [`${at}.steps: must be a list of 1 to ${MAX_STEPS} container steps`];
  return [...found, ...gate === void 0 ? [`${at}.gate: must be a container step`] : stepErrors("followUp.conflict", gate, `${at}.gate`, layer, ignored)];
}
function pointsOf(found) {
  const at = (settings, step, point) => {
    const flow = settings["flow"], points = isObject(flow) ? flow["points"] : void 0, steps2 = isObject(points) ? points[step] : void 0;
    return isObject(steps2) ? steps2[point] : void 0;
  };
  const once2 = (all) => all.filter((step) => step.layer === "project" || !all.some((other) => other.layer === "project" && isDeepStrictEqual({ ...other, layer: step.layer }, step)));
  const before = once2(found.filter(({ layer }) => layer !== "default").flatMap(({ layer, settings }) => (at(settings, "gate", "before") ?? []).map(({ run: run2, files }) => ({ run: run2, ...files ? { files } : {}, layer }))));
  const conflict = at(found.find(({ layer }) => layer === "project")?.settings ?? {}, "followUp", "conflict");
  const merge = once2(found.filter(({ layer }) => layer !== "default").flatMap(({ layer, settings }) => (at(settings, "merge", "before") ?? []).map(({ run: run2, ext, atNever }) => ({ ...run2 ? { run: run2 } : { ext }, layer, atNever: atNever ?? "hold" }))));
  const steps = (step, point) => once2(found.filter(({ layer }) => layer !== "default").flatMap(({ layer, settings }) => (at(settings, step, point) ?? []).map(({ run: run2, ext }) => ({ ...run2 ? { run: run2 } : { ext }, layer }))));
  return { ready: { before: steps("ready", "before") }, gate: { before }, followUp: { conflict: conflict ? { steps: conflict.steps.map(({ container }) => ({ container })), gate: { container: conflict.gate.container }, layer: "project" } : null, redCi: steps("followUp", "redCi"), redCiFix: steps("followUp", "redCiFix"), conflictFix: steps("followUp", "conflictFix") }, merge: { before: merge }, review: { before: steps("review", "before"), findings: steps("review", "findings") }, pr: { before: steps("pr", "before") } };
}
function resolveFlow({ found, owners, repoFile }, labels) {
  const loosened = [];
  const flowValue = (keys, fallback, why) => {
    const before = lastOf(owners, ["flow", ...keys], fallback);
    const value = repoFile ? lastOf([repoFile], ["flow", ...keys], before) : before;
    const reason = why(value, before);
    if (reason) loosened.push(`flow.${keys.join(".")}: ${String(value)} ${reason}`);
    return value;
  };
  const defaultFlow = lastOf(owners, ["flow", "default"], FLOW.default);
  const select = found.filter(({ layer }) => layer !== "default").reduce((rules, { layer, settings }) => mergeSelectRules(rules, valueAt(settings, ["flow", "select"]), layer, layer === "project" ? [] : void 0).rules, []);
  const batchOf = () => {
    const own22 = (key) => lastOf(owners, ["flow", "batch", key], FLOW.batch[key]);
    const flows = valuesIn(owners, ["flow", "batch", "flow"]);
    const implementSet = fieldSources.some(([key, layer]) => key === "flow.triggers.implement.flow" && layer !== "default");
    const ruleOf3 = (risk) => select.find(({ when, step, layer }) => layer !== "project" && step === void 0 && Object.keys(when).every((k) => k === "risk") && (when.risk ?? [risk]).includes(risk))?.template;
    const flowOf = (risk) => flows.map((f) => typeof f === "string" ? f : isObject(f) ? f[risk] : void 0).findLast((f) => typeof f === "string") ?? (implementSet ? void 0 : ruleOf3(risk)) ?? mergedTriggers["implement"].flow;
    const hardFiles = own22("hardFiles");
    return { enabled: own22("enabled"), flow: Object.fromEntries(BATCH_RISKS.map((r) => [r, flowOf(r)])), issues: own22("issues"), softFiles: Math.min(own22("softFiles"), hardFiles), hardFiles };
  };
  const mergedTriggers = defaultTriggers(labels, defaultFlow);
  const triggerLayer = /* @__PURE__ */ new Map();
  const triggerPath = /* @__PURE__ */ new Map();
  const triggerSources = Object.keys(mergedTriggers).map((name) => [`flow.triggers.${name}`, "default"]);
  const fieldSources = Object.keys(mergedTriggers).flatMap((name) => ["enabled", "flow"].map((key) => [`flow.triggers.${name}.${key}`, "default"]));
  const defaultsSwitched = /* @__PURE__ */ new Set();
  const refusedTriggers = [];
  for (const { layer, path, at, settings } of found) {
    if (layer === "default") continue;
    if (layer === "project" && refusedTriggers.length) break;
    const raw2 = valueAt(settings, ["flow", "triggers"]);
    if (raw2 === void 0) continue;
    const key = `${at.slice(0, -"models".length)}flow.triggers`;
    const res = mergeTriggers(mergedTriggers, raw2, layer, key);
    res.errors.push(...defaultTriggerErrors(raw2, key, defaultsSwitched));
    const lines = res.errors.map((e) => `${path}: ${e}`);
    if (lines.length && layer === "project") throw new Refused(lines.join("\n"), "project");
    refusedTriggers.push(...lines);
    for (const [k, v] of Object.entries(res.triggers)) mergedTriggers[k] = v;
    if (isObject(raw2)) {
      for (const name of Object.keys(raw2)) {
        if (!Object.hasOwn(mergedTriggers, name)) continue;
        triggerLayer.set(name, layer);
        triggerPath.set(name, path);
        triggerSources.push([`flow.triggers.${name}`, layer]);
        const entry = raw2[name];
        if (!isObject(entry)) continue;
        if (typeof entry["enabled"] === "boolean") fieldSources.push([`flow.triggers.${name}.enabled`, layer]);
        if (typeof entry["flow"] === "string" && layer !== "project") fieldSources.push([`flow.triggers.${name}.flow`, layer]);
      }
    }
  }
  if (refusedTriggers.length) throw new Refused(refusedTriggers.join("\n"), "user");
  for (const name of DEFAULT_TRIGGERS) if (!ON_TRIGGERS.includes(name) && !defaultsSwitched.has(name)) mergedTriggers[name].enabled = false;
  for (const [name, spec] of Object.entries(mergedTriggers)) {
    const errs = triggerShapeErrors(spec, `flow.triggers.${name}`);
    if (errs.length) throw new Refused(errs.map((e) => `${triggerPath.get(name) ?? "cedarloom.json"}: ${e}`).join("\n"), triggerLayer.get(name) === "project" ? "project" : "user");
    const badModels = spec.models === void 0 ? [] : candidateErrors(spec.models, `flow.triggers.${name}.models`, false, void 0, false);
    const from2 = owners.filter(({ settings }) => valueAt(settings, ["flow", "triggers", name, "models"]) !== void 0).at(-1);
    if (badModels.length) throw new Refused(badModels.map((e) => `${from2?.path ?? "cedarloom.json"}: ${e}`).join("\n"), "user");
  }
  const onlyLower = (value, before) => value > before ? `is looser than ${before} from the layers before it; a project config may only lower it` : null;
  const tighterIn = (list3, loose) => (value, before) => (loose === "later" ? rankOf(value, list3) > rankOf(before, list3) : rankOf(value, list3) < rankOf(before, list3)) ? `is looser than ${before} from the layers before it; a project config may only tighten it` : null;
  const startOf = (key) => flowValue(["gates", key], GATES[key], tighterIn(STARTS, "later"));
  const gates = {
    review: startOf("review"),
    recheck: { from: flowValue(["gates", "recheck", "from"], GATES.recheck.from, tighterIn(STARTS, "later")), below: flowValue(["gates", "recheck", "below"], GATES.recheck.below, tighterIn(BELOW, "earlier")) },
    spec: startOf("spec"),
    securityReview: startOf("securityReview"),
    fixRounds: flowValue(["gates", "fixRounds"], GATES.fixRounds, () => null),
    criticalFixRounds: flowValue(["gates", "criticalFixRounds"], GATES.criticalFixRounds, (value, before) => value < before ? `is looser than ${before} from the layers before it; a project config may only raise it` : null)
  };
  const flow = {
    followUps: flowValue(["followUps"], FLOW.followUps, onlyLower),
    recheckShare: flowValue(["recheckShare"], FLOW.recheckShare, onlyLower),
    growth: { percent: flowValue(["growth", "percent"], FLOW.growth.percent, onlyLower), lines: flowValue(["growth", "lines"], FLOW.growth.lines, onlyLower) },
    reviewCommand: flowValue(["reviewCommand"], FLOW.reviewCommand, (value, before) => value === before ? null : `differs from ${String(before)} of the layers before it; only your user or local config changes it`),
    gates: gatesByRisk(gates),
    points: pointsOf(found),
    default: defaultFlow,
    select,
    triggers: mergedTriggers,
    batch: batchOf()
  };
  const clash = (from2) => {
    const startIn = (key) => lastOf(from2, ["flow", "gates", key], GATES[key]), review = startIn("review"), security = startIn("securityReview");
    if (rankOf(security, STARTS) >= rankOf(review, STARTS)) return null;
    const last = from2.findLast(({ settings }) => ["review", "securityReview"].some((key) => valueAt(settings, ["flow", "gates", key]) !== void 0));
    return `${last.path}: ${last.at.slice(0, -"models".length)}flow.gates: securityReview starts at ${security} and review at ${review}, and no security review runs where no review does: set securityReview to ${review}, or review to ${security}`;
  };
  const own2 = clash(owners), merged = own2 ?? clash(found);
  if (loosened.length && repoFile) throw new Refused(loosened.map((e) => `${repoFile.path}: ${e}`).join("\n"), "project");
  if (merged) throw new Refused(merged, own2 ? "user" : "project");
  return { settings: { flow, gates, gate: { minutes: lastOf(found, ["gate", "minutes"], GATE_MINUTES) } }, sources: [...triggerSources, ...fieldSources] };
}
var start = (title, description, value) => named2(title, { enum: [...STARTS], default: value, description });
var flowForms = (d) => ({
  flow: named2("Review and run flow", fields({
    gates: named2("Review gates", inCode("it names the form that means the same as an object per risk class", fields({
      review: start("Review from risk", "The risk class a change is reviewed from, and every higher one: low reviews every change, never none, which also skips the fix rounds. It counts in the workflow skill, in a flow with a review step, and for the review the watcher starts on such a flow's open pull request before it merges it.", d.gates.review),
      recheck: named2("Review again after fixes", fields({
        from: start("Recheck every fix from risk", "The risk class every fix round is reviewed again from, and every higher one.", d.gates.recheck.from),
        below: named2("Recheck fixes below that risk", { enum: [...BELOW], default: d.gates.recheck.below, description: "When a fix round below that class is reviewed again: never, or blocking (only after it fixed a Blocking finding or rejected a finding or review bot comment)." })
      }, "When a fix round is reviewed again: always from one risk class up, and what holds below it.")),
      spec: start("Write a spec first from risk", "The risk class a spec with an acceptance table comes first from, and every higher one.", d.gates.spec),
      securityReview: start("Add a security review from risk", "The risk class a change also gets a security review from, and every higher one: none below the class review starts from. It counts in the workflow skill, in a flow with a security review step, and in the review the watcher starts on an open pull request.", d.gates.securityReview),
      fixRounds: named2("Fix rounds after review", whole(RANGE4.fixRounds, "The fix rounds after the review of a low, medium or high change, in the workflow skill, in a flow with a fix step and after the review the watcher starts on an open pull request.", d.gates.fixRounds)),
      criticalFixRounds: named2("Fix rounds for critical risk", whole(RANGE4.fixRounds, "The fix rounds after the review of a critical change, in the workflow skill, in a flow with a fix step and after the review the watcher starts on an open pull request.", d.gates.criticalFixRounds))
    }, "The review gates, each with the risk class it starts from."))),
    followUps: named2("Follow-ups per pull request", whole(RANGE4.followUps, "The follow-ups a pull request gets before the watcher hands it to you.", d.flow.followUps)),
    recheckShare: named2("Largest change to recheck", { type: "number", minimum: 0, maximum: 1, default: d.flow.recheckShare, description: "The most of a pull request's changed lines, lockfiles left out, a new head may move and still get a recheck of the moved files in place of a full review." }),
    reviewCommand: named2("Review with the agent's own command", bool("On: a review or security review step uses its agent's own review command where the agent has one; off: CedarLoom's skill makes the review. A step's own reviewCommand wins.", d.flow.reviewCommand)),
    growth: named2("Growth per fix round", fields({
      percent: named2("Growth in percent", whole(RANGE4.growthPercent, "A fix round that makes the change larger by more than this percentage, and by more than the lines below, stops and asks whether to keep, split or cut it.", d.flow.growth.percent)),
      lines: named2("Growth in lines", whole(RANGE4.growthLines, "A fix round that adds more changed lines than this to the change, and more than the percentage above, stops and asks whether to keep, split or cut it.", d.flow.growth.lines))
    }, "How much one fix round may add to a change before it stops and asks. Both limits must be passed; generated files and lockfiles do not count.")),
    points: named2("Extra steps in flows", inCode("POINTS says which layer sets which kind of step at which point", fields({
      ready: named2("Before work starts", fields({ before: named2("Checks on ready issues", { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments, which reads the issue as JSON on stdin and prints its verdict." }, ext: pattern(EXTENSION_PROVIDER, "An approved extension's check, <extension id>/<check>.") }, "A run or ext step."), oneOf: [{ required: ["run"] }, { required: ["ext"] }] }, description: `Checks the watcher runs before a ready issue's worker starts, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS["ready.before"].timeout} seconds, and one that does not pass holds the start.` }) }, "The ready step's points.")),
      gate: named2("Around the gate", fields({
        before: named2("Checks before the gate", { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments; the changed files follow." }, files: { type: "array", minItems: 1, items: strings, description: "Git pathspecs of the changed files the step takes; all without it." } }, "A run step."), required: ["run"] }, description: `Checks gate.mjs runs in order before the gate on the changed files, the project config's after them; each stops after ${POINTS["gate.before"].timeout / 60} minutes and a failure fails the gate.` })
      }, "The gate step's points.")),
      followUp: named2("Around follow-ups", fields({
        redCi: named2("Checks on red CI", { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments, which reads the red checks as JSON on stdin and prints its verdict." }, ext: pattern(EXTENSION_PROVIDER, "An approved extension's check, <extension id>/<check>.") }, "A run or ext step."), oneOf: [{ required: ["run"] }, { required: ["ext"] }] }, description: `Checks the watcher runs before a follow-up on red checks starts, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS["followUp.redCi"].timeout} seconds. The text of each that passes goes to the follow-up's brief; one that does not pass is logged.` }),
        ...Object.fromEntries(["redCiFix", "conflictFix"].map((point) => [point, named2(point === "redCiFix" ? "Commands that fix red CI" : "Commands that solve a conflict", { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments, run in the pull request's worktree, which reads the pull request as JSON on stdin." } }, "A run step."), required: ["run"] }, description: `${point === "redCiFix" ? "Commands the watcher runs before the agent where red checks are the only reason for a follow-up. Where each exits 0 and files changed, it commits and pushes them" : "Commands the watcher runs before the agent where a merge conflicts only in generated files, on the default branch's side of each. Where each exits 0 and changed only those files, it pushes the merge"}, and no agent starts; else the agent starts and is told why. They run on this machine as you, outside any sandbox and on the pull request's files; each stops after ${POINTS[`followUp.${point}`].timeout / 60} minutes.` })]))
      }, "The follow-up step's points; conflict is the project config's alone.")),
      merge: named2("Around merging", fields({
        before: named2("Checks before merging", { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments, which reads the merge as JSON on stdin and prints its verdict." }, ext: pattern(EXTENSION_PROVIDER, "An approved extension's check, <extension id>/<check>."), atNever: { enum: [...AT_NEVER], default: "hold", description: "Where the merge row does not ask at critical risk: hold keeps the pull request open on its hold; merge merges past it and names the step." } }, "A run or ext step."), oneOf: [{ required: ["run"] }, { required: ["ext"] }] }, description: `Checks the watcher runs after its built-in merge checks, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS["merge.before"].timeout} seconds and a failure holds the merge.` })
      }, "The merge step's points.")),
      review: named2("Around reviews", fields(Object.fromEntries(["before", "findings"].map((point) => [point, named2(point === "before" ? "Checks before reviews" : "Checks on review findings", { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments, which reads the review as JSON on stdin and prints its verdict." }, ext: pattern(EXTENSION_PROVIDER, "An approved extension's check, <extension id>/<check>.") }, "A run or ext step."), oneOf: [{ required: ["run"] }, { required: ["ext"] }] }, description: point === "before" ? `Checks review.mjs before runs before the reviewers, whose text goes to them as context; each stops after ${POINTS["review.before"].timeout / 60} minutes. One that fails is a warning, and stops the review of a critical change.` : `Checks review.mjs findings runs after the reviewers, which may raise a finding to Important or Blocking, never lower one; each stops after ${POINTS["review.findings"].timeout / 60} minutes. One that fails is a warning, and fails the call for a critical change.` })])), "The review step's points.")),
      pr: named2("Around pull requests", fields({ before: named2("Checks before pull requests", { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments, which reads the branch as JSON on stdin and prints its verdict." }, ext: pattern(EXTENSION_PROVIDER, "An approved extension's check, <extension id>/<check>.") }, "A run or ext step."), oneOf: [{ required: ["run"] }, { required: ["ext"] }] }, description: `Checks gate.mjs runs after the gate passed, on the committed head; each stops after ${POINTS["pr.before"].timeout / 60} minutes. One that does not pass fails the gate, so the session opens no pull request.` }) }, "The pull request step's points."))
    }, "Steps at the flow's hook points (packages/config/src/flow.mts POINTS); followUp.conflict is the project config's alone."))),
    default: named2("Flow used by default", ruled(`must be a shipped flow template: ${BUILTIN_TEMPLATES.join(", ")}`, { enum: [...BUILTIN_TEMPLATES], description: "The flow template a run follows when neither its trigger nor a rule names one; the user and local configs set it.", default: d.flow.default })),
    select: named2("Rules that pick flows", inCode("mergeSelectRules checks it, by the form flow.select", SELECT_SCHEMA)),
    triggers: named2("What starts flows", inCode("mergeTriggers checks each trigger, by the form flow.triggers", TRIGGERS_SCHEMA)),
    batch: named2("Building issues together", fields({
      enabled: named2("Build related issues together", bool("On: the watcher builds related ready issues as one flow run and one pull request that closes each; a critical issue keeps its own run. Issues group by a cl:batch:<name> label or milestone first, else by the area their text names.", d.flow.batch.enabled)),
      flow: named2("Flow for batches", inCode("its text tells one id from one per class", { oneOf: [pattern(TEMPLATE_ID, "The flow template or chain id every batch follows, as builtin/implement-review."), fields(Object.fromEntries(BATCH_RISKS.map((r) => [r, pattern(TEMPLATE_ID, `The flow template or chain id a batch of ${r} issues follows.`)])), "A flow id per class of the batch, its highest; a critical issue never batches.")], default: d.flow.batch.flow, description: `The flow template or chain id a batch follows, one for every class or one per class (${BATCH_RISKS.join(", ")}); a class that names none follows the implement trigger's flow, else your first flow.select rule for its class alone, else flow.default.` })),
      issues: named2("Most issues per batch", whole(RANGE4.batchIssues, "The most issues in one batch.", d.flow.batch.issues)),
      softFiles: named2("Files that fill a batch", whole(RANGE4.batchFiles, "The files the issues of a batch name together before it takes no more issues.", d.flow.batch.softFiles)),
      hardFiles: named2("Most files per batch", whole(RANGE4.batchFiles, "The most files a batch may change: a run past it opens no pull request and gives its issues back.", d.flow.batch.hardFiles))
    }, "Batches of related ready issues; the user, owner and local configs set it."))
  }, "The review gates, the follow-up cap and the hook points' steps; a project config may only tighten the gates and add steps.")),
  gate: named2("Gate commands", fields({
    minutes: named2("Time limit per command", whole(RANGE4.gateMinutes, "The minutes one gate command of the workflow may run before it is ended.", d.gate.minutes))
  }, "The workflow's gate commands."))
});

// node_modules/@cedarloom/guard/src/own-rules.mjs
import { existsSync as existsSync2, lstatSync as lstatSync6, readdirSync as readdirSync3, readlinkSync as readlinkSync2 } from "node:fs";
import { basename as basename4, dirname as dirname3, resolve as resolve3 } from "node:path";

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
  "cedarloom-try": { kind: "pattern" },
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
  "outside-line": { kind: "check" },
  "guard-error": { kind: "check", locked: true },
  "guard-files": { kind: "both", locked: true },
  "guard-switch": { kind: "check", locked: true },
  "guard-path": { kind: "check", locked: true },
  "guard-shell": { kind: "check", locked: true },
  "owner-files": { kind: "both" },
  "opencode-api": { kind: "check" },
  "copilot-workflow": { kind: "check" },
  "antigravity-workflow": { kind: "check" },
  "mcp-unclassified": { kind: "check", answer: "allow" }
};

// node_modules/@cedarloom/config/src/guard-rules/git.mjs
var git = {
  "git-alias-unread": { kind: "check" },
  "git-credentials": { kind: "pattern" },
  "git-tag-push": { kind: "check", action: "release" },
  // A push that may hold a tag, where the guard cannot tell (packages/guard/src/git-push.mts): it passes as a release does.
  "git-push-unread": { kind: "check", action: "release" },
  "git-push-elsewhere": { kind: "check" }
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
var RULES3 = { ...general, ...git, ...cedarloom, ...github, ...gitlab, ...gitea, ...azure, ...jira, ...linear };
var RULE_ACTIONS = ["refuse", "ask", "allow"];
var shippedAnswer = (id) => RULES3[id].answer ?? "refuse";
var isOwn = (id) => id.startsWith("custom-");

// node_modules/@cedarloom/config/src/guard-names.mjs
var OVER = new Error("over budget");
var FILLED = "\0";
var SPLIT = "";
var shown2 = (text2) => text2.replaceAll(FILLED, "").replaceAll(SPLIT, "");
var GNU = /^g(?=(?:env|nohup|time|nice|stdbuf|timeout|xargs|find|parallel|chmod|chown|chgrp|mv|rm|rmdir|unlink|cp|ln|install|tee|touch|truncate|dd|patch|shred|sed)$)/;
var program2 = (word2) => fold(shown2(word2).split(/[/\\]/).pop() ?? "").replace(/\.exe$/, "").replace(GNU, "");
var fill = (text2) => /[$`]/.test(text2) || text2.includes(FILLED);
var RUNNERS = /* @__PURE__ */ new Set(["node", "tsx", "npx", "bunx", "pnpm", "npm", "yarn", "bun", "deno"]);
var SCRIPT_EXTENSIONS = [".mts", ".mjs", ".js"];
var CLI_FILES = /* @__PURE__ */ new Set(["cedarloom", ...SCRIPT_EXTENSIONS.map((e) => `cedarloom${e}`)]);
var CLI_PACKAGE = /^@cedarloom\/cli(@|$)/i;
var SCRIPTS = { ext: ["ext"], backlog: ["backlog", "src", "watcher", "packages"], flow: ["flows", "src", "flow", "packages"], issue: ["issue", "tracker", "src", "providers", "packages"], scorer: ["scorer", "src", "monitor"], try: ["try", "src", "watcher", "packages"] };
function scriptCommand(word2) {
  const name = program2(word2), end = SCRIPT_EXTENSIONS.find((e) => name.endsWith(e));
  if (!end) return void 0;
  const folders = shown2(word2).split(/[/\\]/).slice(0, -1).filter((f) => f && f !== ".").toReversed();
  const open3 = folders.findIndex((f) => f === ".." || fill(f));
  return Object.entries(SCRIPTS).find(([, [file, ...up]]) => file === name.slice(0, -end.length) && up.every((f, k) => open3 >= 0 && k >= open3 || f === fold(folders[k] ?? "")))?.[0];
}

// node_modules/@cedarloom/guard/src/read-shell.mjs
import { accessSync, constants as constants3, statSync } from "node:fs";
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
var NAME2 = /^[A-Za-z_]\w*$/;
var CLOSERS = /* @__PURE__ */ new Map([["if", ["then"]], ["then", ["elif", "else", "fi"]], ["elif", ["then"]], ["else", ["fi"]], ["while", ["do"]], ["until", ["do"]], ["for", ["do"]], ["do", ["done"]], ["{", ["}"]]]);
var OPENS_NEXT = /* @__PURE__ */ new Set(["then", "elif", "else", "do"]);
var ENDS_BLOCK = /* @__PURE__ */ new Set(["fi", "done", "}"]);
var textOf = (word2) => word2 && word2.pieces.every((p) => typeof p === "string") ? word2.pieces.join("") : null;
var enters = (cwd, home2) => (to) => {
  const path = resolve(cwd, home2 !== void 0 && /^~(?=\/|$)/.test(to) ? `${home2}${to.slice(1)}` : to);
  try {
    accessSync(path, constants3.X_OK);
    return !to.startsWith("-") && statSync(path).isDirectory();
  } catch {
    return false;
  }
};
function readShell(command, folder = () => false) {
  if (/[$&|<>;(){`]\\\n|\$\{?\w+\\\n|\0/.test(command)) return null;
  const reading2 = { statements: [], sets: /* @__PURE__ */ new Map(), uses: [], programs: [], assigned: /* @__PURE__ */ new Map(), loops: [] };
  const frames = [];
  let i = 0;
  let tick = false;
  let commands2 = 0;
  const open3 = (block2) => {
    if (frames.length >= DEEPEST) unread();
    frames.push({ block: block2, ran: /* @__PURE__ */ new Set(), list: /* @__PURE__ */ new Map(), passed: /* @__PURE__ */ new Set(), after: false, skipped: false });
  };
  const loopOf = (name) => {
    const loop2 = frames.findLast((f) => f.loop !== void 0 && reading2.loops[f.loop].name === name)?.loop;
    return loop2 === void 0 ? {} : { loop: loop2 };
  };
  const allRan = () => new Set(frames.flatMap((f) => [...f.ran, ...f.list.keys()]));
  const set = (name, value, loop2 = false) => {
    if (name === "IFS") unread();
    if (!loop2) reading2.assigned.set(name, (reading2.assigned.get(name) ?? 0) + 1);
    const was = reading2.sets.get(name);
    reading2.sets.set(name, value === null || was === null || shellsOwn(name) ? null : [...was ?? [], value]);
  };
  const endList = (frame, background = false) => {
    if (!background) {
      for (const [what, always] of frame.list) if (always) frame.ran.add(what);
    }
    Object.assign(frame, { list: /* @__PURE__ */ new Map(), passed: /* @__PURE__ */ new Set(), after: false, skipped: false });
  };
  function expansion(within3) {
    const rest = command.slice(i);
    if (rest.startsWith("`")) {
      const end = command.indexOf("`", i + 1);
      if (tick || end < 0 || command.slice(i, end).includes("\\")) unread();
      i++;
      list3("`");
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
      list3(")");
      return null;
    }
    const plain = /^\$(?:\{([A-Za-z_]\w*)(?::-([\w@%+=:,./-]*))?\}|([A-Za-z_]\w*))/.exec(rest);
    if (plain) {
      const name = plain[1] ?? plain[3];
      const from2 = i;
      i += plain[0].length;
      if (plain[3] !== void 0 && /^(?:\[|:[A-Za-z&])/.test(command.slice(i))) return null;
      if (plain[2] !== void 0 && shellsOwn(name)) return null;
      const ref = { name, sure: allRan().has(`$${name}`), ...loopOf(name), ...plain[2] === void 0 ? {} : { fallback: plain[2] } };
      if (plain[2] === void 0 && !/[<>]/.test(command[i] ?? "")) reading2.uses.push({ ...ref, from: from2, to: i, quoted: within3 });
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
    const start2 = i;
    if (command[i] === "#") unread();
    const pieces = [];
    let bare2 = "";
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
        list3(")");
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
        if (plain) bare2 += c;
        i++;
      }
    }
    if (braced2) reading2.uses = reading2.uses.filter((use) => use.from < start2);
    return i === start2 || !pieces.length && !quoted ? null : { from: start2, to: i, pieces, bare: bare2, quoted, splits, braced: braced2 };
  }
  function bodies(docs) {
    for (const doc of docs.splice(0)) {
      const start2 = i;
      for (; ; ) {
        if (i >= command.length) unread();
        const at = i;
        const end = command.indexOf("\n", at) < 0 ? command.length : command.indexOf("\n", at);
        const row = command.slice(at, end);
        i = Math.min(end + 1, command.length);
        if ((doc.strip ? row.replace(/^\t+/, "") : row) === doc.delimiter) {
          Object.assign(doc, { body: command.slice(start2, at), from: start2 });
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
      const { length } = reading2.uses;
      for (i = start2; i < start2 + doc.body.length; ) {
        if (command[i] === "\\") i += 2;
        else if (command[i] === "`" || command.startsWith("$(", i)) unread();
        else if (command[i] === "$") expansion(true);
        else i++;
      }
      reading2.uses.length = length;
      i = next;
      if (command[i] === "\n") i++;
    }
  }
  function list3(until) {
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
        reading2.statements.push(statement);
        names2.push(String(reading2.statements.length - 1));
      }
      const [name, to] = statement.words;
      const sure = !negated && name === "cd" && words.length === 2 && reading2.statements[0] === statement && !redirects2.length && !reading2.sets.has("HOME") && typeof to === "string" && (words[1].bare === to || !to.startsWith("~")) && folder(to);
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
        const text22 = textOf(to);
        if (/^<<-?$/.test(op2)) {
          if (text22 === null || !/^[\w.-]+$/.test(text22) || to.pieces.length !== 1) return unread();
          const doc = { delimiter: text22, strip: op2 === "<<-", quoted: to.quoted, body: "", from: 0 };
          docs.push(doc);
          redirects2.push({ fd: arrow[1] ?? "", op: "<<", to: null, doc });
        } else redirects2.push({ fd: arrow[1] ?? "", op: op2, to: text22 });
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
        list3(")");
        if (!array) block2 = true;
        continue;
      }
      const w = word2() ?? unread();
      if (w.braced && /[<>]/.test(command[i] ?? "")) unread();
      const text2 = textOf(w);
      if (test) {
        if (text2 === "]]" && !w.quoted) {
          test = false;
          words.push(w);
        } else if (text2 === null ? w.pieces.some((p) => typeof p === "string" && p.includes("=")) : /[\w\]]=|^-(?:eq|ne|lt|le|gt|ge|v|t)$/.test(text2)) unread();
        continue;
      }
      if (block2) unread();
      if (!words.length) {
        if (!w.quoted && !given.length && text2 !== null) {
          if (text2 === "!") {
            negated = true;
            continue;
          }
          if (text2 === "time") {
            timed = true;
            continue;
          }
          const last = frames.at(-1);
          if (CLOSERS.get(last.block)?.includes(text2)) {
            frames.pop();
            if (!OPENS_NEXT.has(text2)) {
              block2 = true;
              continue;
            }
            open3(text2);
            if (last.block === "for") Object.assign(frames.at(-1), { ran: last.ran, loop: last.loop });
            return { op: "open", pipe: false, names: [], compound: true };
          }
          if (text2 === "for") {
            loop();
            return { op: ";", pipe: false, names: [], compound: true };
          }
          if (OPENS_NEXT.has(text2) || ENDS_BLOCK.has(text2)) unread();
          if (CLOSERS.has(text2)) {
            open3(text2);
            return { op: "open", pipe: false, names: [], compound: true };
          }
          if (text2 === "[[") {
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
    const blank2 = () => {
      while (/[ \t]/.test(command[i] ?? "")) i++;
    };
    blank2();
    const name = textOf(word2() ?? unread());
    blank2();
    if (name === null || !NAME2.test(name) || textOf(word2() ?? unread()) !== "in") return unread();
    const words = [];
    if (loopOf(name).loop !== void 0) set(name, null);
    for (blank2(); !/[;\n]/.test(command[i] ?? unread()); blank2()) {
      words.push(word2() ?? unread());
      set(name, words.at(-1), true);
    }
    if (command[i + 1] === ";" || !words.length) unread();
    i++;
    open3("for");
    frames.at(-1).loop = reading2.loops.push({ name, words }) - 1;
    frames.at(-1).list.set(`$${name}`, true);
    while (/[ \t\n]/.test(command[i] ?? "")) i++;
  }
  function run2([program3, ...args2], prefixed) {
    const name = textOf(program3);
    const texts = args2.map(textOf);
    for (const n of prefixed) if (n !== "IFS" || name !== "read") set(n, null);
    if (program3.braced) unread();
    if (name === null) {
      reading2.programs.push(program3);
      return [];
    }
    if (!/^(?:[:[]|\[\[|(?!-)[\w@%+,.~-]*\w)$/.test(name) && !/\/[^/]*[^/.]$/.test(name)) unread();
    if (!NAMED.has(name) || name === "[[") return [];
    if (SETS_NOTHING.has(name)) return (/^(?:break|continue|exit|return)$/.test(name) ? texts.every((t) => /^\d+$/.test(t ?? "")) : !/^(?:\[|test)$/.test(name) || texts.every((t, k) => t === null ? BINARY.test(texts[k + 1] ?? "") || texts[k + 1] === ")" || k + (name === "[" ? 2 : 1) >= texts.length && (k > 0 || !args2[k].splits) : t !== "-t" && t !== "-v")) ? [] : unread();
    if (args2.some((w) => w.braced)) unread();
    const own2 = (n) => NAME2.test(n) ? n : unread();
    if (name === "command" || name === "exec") {
      if (args2.length && !/^-[vV]$/.test(texts[0] ?? "") && (NAMED.has(texts[0] ?? "-") || !/^[\w./~]/.test(texts[0]))) unread();
    } else if (name === "read" || name === "unset") {
      for (const t of texts) if (t !== (name === "read" ? "-r" : "-v")) set(own2(t ?? unread()), null);
    } else if ((name === "export" || name === "readonly") && program3.bare === name) {
      const done = [];
      for (const w of args2) {
        const [first, ...tail] = w.pieces;
        const [, n = "", op, value = ""] = /^(\w+)(?:(\+?=)([\s\S]*))?$/.exec(typeof first === "string" ? first : unread()) ?? [];
        if (!op) {
          if (tail.length) unread();
          own2(n);
        } else {
          set(own2(n), op === "=" && !w.splits ? { ...w, pieces: [value, ...tail] } : null);
          if (w.splits && w.pieces.some((p) => p === null || typeof p === "object" && (p.fallback !== void 0 || !["HOME", "PATH"].includes(p.name) || reading2.sets.has(p.name)))) unread();
          done.push(`$${n}`);
        }
      }
      return done;
    } else if (name === "printf") {
      if (!/^(?:[^%-]|%(?:-?\d*[sbq]|%))(?:[^%]|%(?:-?\d*[sbq]|%))*$/.test(texts[0] ?? "-")) unread();
    } else if (name === "wait") {
      if (args2.some((w) => !/^"?\$!"?$/.test(command.slice(w.from, w.to)))) unread();
    } else if (name === "cd" || name === "pushd" || name === "popd") for (const n of ["PWD", "OLDPWD"]) set(n, null);
    else if (name !== "set" || !texts.every((t) => /^(?:[-+][euxvfC]*o?|pipefail|errexit|nounset|xtrace)$/.test(t ?? ""))) unread();
    return [];
  }
  try {
    list3("");
  } catch (error) {
    if (error !== UNREAD) throw error;
    return null;
  }
  return reading2;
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
  const read = (is, given) => is && given === void 0 ? { take: 2, is, value: next ?? "" } : { take: 1, is, value: given ?? "" };
  if (word2.startsWith("--")) {
    const [written4 = "", given] = word2.split(/=(.*)/s);
    return read(valued[written4] ?? (written4.length > 2 ? valued[Object.keys(valued).find((name) => name.startsWith(written4)) ?? ""] : void 0), given);
  }
  for (let k = 1; word2.startsWith("-") && k < word2.length; k++) if (valued[word2[k]]) return read(valued[word2[k]], word2.slice(k + 1) || void 0);
  return read(void 0, void 0);
}
var RUN_FILL = `$${SPLIT}`;
var XARGS_SWITCHES = /* @__PURE__ */ new Set(["--null", "--no-run-if-empty", "--verbose", "--interactive", "--open-tty", "--exit", "--show-limits", "--help", "--version"]);
function xargsOption(word2, next) {
  if (word2.startsWith("--")) {
    const [written4 = "", value] = word2.split(/=(.*)/s);
    const named4 = (names2) => [...names2].filter((n) => n.startsWith(written4));
    const values2 = named4(WRAPPERS.get("xargs"));
    const switches = named4(XARGS_SWITCHES);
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
    const name = program2(word2);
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
          const { take, is, value } = option(words[i] ?? "", words[i + 1], valued);
          i += take;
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
var reads = (words) => READERS.has(program2(words[0] ?? "")) || program2(words[0] ?? "") === "git" && GIT_READS.has(words.slice(1).find((w) => !w.startsWith("-")) ?? "") && !words.some((w) => w.startsWith("--output"));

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
  const name = program2(words[0] ?? "");
  return name === "gh" || CLI_FILES.has(name) || name === "git" && /^(?:add|commit)$/.test(words[1] ?? "");
};
var INSTALLED = /^(?:\/|~\/)(?:[^/]+\/)*\.?bin\/[^/]+$|(?:^|\/)(?:node_modules\/\.bin\/[^/]+|\.?venv\/bin\/python[\d.]*)$/;
var PROJECT = /(?:^|\/)(?:node_modules\/\.|\.?venv\/)bin\//;
var INSTALLERS = /* @__PURE__ */ new Set(["npm", "npx", "pnpm", "yarn", "bun", "bunx", "corepack", "uv", "uvx", "pip", "pip3", "poetry", "tar", "unzip"]);
function installed(path, before) {
  if (!INSTALLED.test(path)) return false;
  charge(before.length);
  const above2 = (w) => {
    const named4 = w.replace(/^-+[\w-]*=?/, "");
    return named4.length > 1 && (path.startsWith(named4) || named4.includes(path));
  };
  const writers = before.filter((c) => !reads(c) && c[0] !== path && !c.every((w) => ASSIGNMENT.test(w)));
  const names2 = (c) => INSTALLERS.has(program2(c[0] ?? "")) && PROJECT.test(path) || c.some((w, i) => filled(w) || /(?:^|\/)\.?bin\/?$/.test(w) || i > 0 && (program2(w) === program2(path) || above2(w)));
  return !redirects.some((to) => filled(to) || program2(to) === program2(path)) && !writers.some(names2) && !(writers.length && before.some((c) => program2(c[0] ?? "") === "cd" && above2(c[1] ?? "")));
}
var STEERS = /^(?:(?:f|cd|module_)?path|IFS|ENV|HOME|ZDOTDIR|PS4|PROMPT_COMMAND|XDG_\w*|BASH_\w*|LD_\w*|DYLD_\w*|GIT_\w*|NODE_\w*|PYTHON\w*|PERL\w*|AWK\w*|LESS\w*|\w*(?:SHELL|PAGER|EDITOR|VISUAL|BROWSER|OPTS|OPTIONS))\+?=/i;
var OWN_CODE = /^(?:XDG_|NODE_|PYTHON)\w*\+?=(?:[^$`<>()]|\$\w|\$\{\w+\})*$/;
function looped(word2, words, before) {
  const apart = words[0] !== "do", [loop = [], alone2 = []] = before.slice(apart ? -2 : -1), run2 = apart ? [...alone2, ...words] : words;
  const [first, name = "", of, ...turns2] = loop.slice(loop.findIndex((w) => !KEYWORDS.has(w)));
  return run2[0] === "do" && run2[1] === "export" && first === "for" && of === "in" && [`$${name}`, `\${${name}}`].includes(word2.replaceAll(SPLIT, "")) && turns2.every((w) => /^[A-Za-z_]\w*(?:=[^\s\0\u0001]*)?$/.test(w) && !STEERS.test(w));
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
var ansiC = (body) => body.replace(/\\(?:([0-7]{1,3})|x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8})|c([\s\S])|([\s\S]))/g, (all, octal, hex, u, U, control, other) => {
  const point = octal !== void 0 ? parseInt(octal, 8) & 255 : hex !== void 0 ? parseInt(hex, 16) : parseInt(u ?? U ?? "x", 16);
  if (!Number.isNaN(point)) return point <= 1114111 ? String.fromCodePoint(point) : all;
  if (control !== void 0) return String.fromCharCode(control.charCodeAt(0) & 31);
  return LETTERS[other] ?? all;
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
          const text2 = line.slice(row, end);
          k = end;
          row = end + 1;
          if ((doc.strip ? text2.replace(/^\t+/, "") : text2) === doc.delimiter) break;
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
  let target = false;
  let writing = false;
  let delimiter = false;
  let strip = false;
  let code = !skip;
  let keep = false;
  let unknown2 = false;
  let fed = false;
  let own2 = [];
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
  const apart = (text2, skips) => {
    found.push({ text: text2, skip: skips });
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
    const skips = ASSIGNMENT.test(word2) && !redirection && !target;
    found.push({ text: line.slice(from2, k), skip: skips });
    if (end2 !== k) apart(line.slice(from2, end2), skips);
    return Math.min(end2, line.length - 1);
  };
  const heredoc = (delim, dash) => {
    if (dollar || !/^[\w.-]+$/.test(delim)) keep = true;
    else {
      own2.push({ delim, strip: dash, quoted, body: "" });
      pending.push(own2.at(-1));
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
      target = !quoted && operator === word2.length;
      const op = /(^|[^<])<<(-?)$/.exec(word2.slice(0, operator));
      delimiter = op !== null && target;
      strip = op?.[2] === "-";
      if (op && !target) heredoc(word2.slice(operator), strip);
      if (!target) redirect(word2.slice(operator));
    } else if (word2 || quoted) {
      const kept = word2.includes(CUT) ? word2.slice(0, word2.indexOf(CUT)) : word2;
      while (!cli && seen < words.length) cli = CLI_FILES.has(program2(words[seen])) || CLI_PACKAGE.test(shown2(words[seen++]));
      if (!target && starts2(kept)) command();
      if (!target) words.push((filled2 && (/query:?=|"query"/.test(kept) || cli) ? kept + FILLED : kept) + (split ? SPLIT : ""));
      else if (delimiter) heredoc(word2, strip);
      else redirect(kept);
      target = false;
    }
    word2 = "";
    quoted = false;
    dollar = false;
    redirection = false;
    filled2 = false;
    split = false;
  };
  const cut2 = () => {
    end();
    target = false;
    command();
  };
  const command = () => {
    if (words.length) {
      const run2 = unwrap(words);
      const lead = typeof run2 === "string" ? words : words.slice(0, words.length - run2.filter((w) => w !== RUN_FILL).length);
      const head = typeof run2 === "string" ? "" : run2[0] ?? "";
      const steers = typeof run2 === "string" || lead.some((w, k) => w.startsWith("-") && !(head && w === "-n" && lead[k - 1] === "nice" && /^\d+$/.test(lead[k + 1] ?? ""))) || steered(words, head, out) || head.includes("/") && !installed(head, out);
      if (steers || !(SAFE.has(program2(head)) || !head && lead.length)) {
        if (steers || fed || SHELLS.has(program2(head)) || NAMED.has(head) || [...lead, ...run2].some((w) => /[$`*?[{]/.test(w))) code = true;
        else unknown2 = true;
        if (skip && typeof run2 !== "string" && !SAFE.has(program2(head))) beside ||= [head, ...SHELLS.has(program2(head)) ? run2.slice(1, 2) : []].map((w) => shown2(w).split("/").pop()).join(" ");
      }
      if (typeof run2 !== "string") {
        const sub = run2.findIndex((w, k) => k > 0 && !w.startsWith("-") && !GIT_VALUES.has(run2[k - 1]));
        if (program2(head) === "git" && run2.slice(0, sub < 0 ? void 0 : sub).some((w) => w.startsWith("-c") || w.startsWith("--config-env"))) code = true;
        if (["find", "set"].includes(program2(head)) && run2.some((w) => /^-(?:exec|ok)/.test(w))) code = true;
        if (["npx", "pnpm", "npm", "uv", "uvx", "set"].includes(program2(head)) && run2.some((w) => SHELLS.has(program2(w)) || /^(?:-c|--call|--shell-mode)/.test(w))) code = true;
        if (program2(head) === "tar" && tarRuns(run2)) code = true;
      }
      out.push(words);
      const [to = ""] = outputs;
      if (words.length === 1 && words[0] === "cat" && outputs.length === 1 && MARKDOWN.test(to)) {
        for (const doc of own2) if (doc.quoted) doc.file = fold(shown2(to).split("/").pop());
      }
    }
    own2 = [];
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
      const start2 = from2;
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
      doc.body = line.slice(start2, stop);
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
      const start2 = i + (ansi ? 2 : 1);
      let j = start2;
      for (; j < line.length && line[j] !== "'"; j++) if (ansi && line[j] === "\\") j++;
      let stop = Math.min(j, line.length);
      if (j >= line.length) {
        charge(j - i);
        stop = rowEnd(i);
        j = stop - 1;
      }
      const body = ansi ? ansiC(line.slice(start2, stop)) : line.slice(start2, stop);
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
          found.push({ text: line.slice(j + 2, k), skip: !redirection && !target });
          const end2 = closer(line, j + 2, "(", ")");
          if (end2 !== k) apart(line.slice(j + 2, end2), !redirection && !target);
          word2 += line.slice(j, k + 1);
          fill2();
          j = k;
          continue;
        } else if (line[j] === "`") {
          const close = line.indexOf("`", j + 1);
          const stop = close < 0 ? line.length : close;
          found.push({ text: line.slice(j + 1, stop), skip: !redirection && !target });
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
          found.push({ text: line.slice(j + (line[j + 2] === "|" ? 3 : 2), k), skip: !redirection && !target });
          const end2 = closer(line, j + 2, "{", "}");
          if (end2 !== k) apart(line.slice(j + (line[j + 2] === "|" ? 3 : 2), end2), !redirection && !target);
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
      found.push({ text: line.slice(i + 1, stop), skip: ASSIGNMENT.test(word2) && !redirection && !target });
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
      const joined3 = open3(/[<>]$/);
      if (!joined3) {
        if (quoted || redirection || !shell.prefix.test(word2)) end();
        redirection = true;
      }
      word2 += c;
      operator = word2.length;
      tail = ((joined3 ? tail : "") + c).slice(-3);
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
      cut2();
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
  cut2();
  for (const sub of found) subs.push({ text: sub.text, skip: sub.skip && !code && !unknown2 });
  const passedOn = (file) => {
    const names2 = (w) => fold(shown2(w)).includes(file);
    return out.some((call2) => !KEEPS(call2) && call2.some(names2)) || redirects.filter(names2).length > written.filter(names2).length;
  };
  for (const doc of docs) {
    const read = code || keep || unknown2 && (!doc.file || passedOn(doc.file));
    if (!read) data = true;
    if (read || scripts) for (const words2 of commands(doc.body, subs, shell, false)) out.push(words2);
    if (!read && !doc.quoted) {
      for (const m of doc.body.matchAll(/\\[\s\S]|\$\(|\$\{(?![A-Za-z_][A-Za-z0-9_]*\})|`/g)) if (!m[0].startsWith("\\")) for (const words2 of commands(doc.body.slice(m.index + m[0].length), subs, shell, false)) out.push(words2);
    }
  }
  return out;
}

// node_modules/@cedarloom/guard/src/shell-text.mjs
var LONG = /^--?(?:debug|debugger|dump-po-strings|dump-strings|help|init-file|login|noediting|noprofile|norc|posix|pretty-print|protected|rcfile|restricted|verbose|version|wordexp)$/;
var VALUED2 = /^--?(?:init-file|rcfile)$/;
function values(letters, next, shell) {
  if (shell === "bash" || shell === "dash") return letters.replace(shell === "bash" ? /[^oO]/g : /[^o]/g, "").length;
  const named4 = letters.endsWith("o") && letters.indexOf("o") === letters.length - 1 && !(shell === "ksh" && /^[-+]/.test(next));
  return named4 || shell === "ksh" && letters.endsWith("T") ? 1 : 0;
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
      const own2 = shell === "ksh" || shell === "zsh" ? word2.replace(/o.*$/s, "o") : word2;
      command ||= own2.includes("c");
      taken = values(own2 === word2 ? word2.slice(1) : "", words[k + 1] ?? "", shell);
      if (shell === "zsh" && (own2.includes("b") || own2.endsWith("-"))) {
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
  const named4 = words.findIndex((w, k) => k > 0 && /^-[A-Za-z]*$/.test(w) && w.includes("c"));
  const next = named4 < 0 ? 0 : words[named4 + 1] === "--" ? named4 + 2 : named4 + 1;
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
var NAME3 = /^[A-Za-z_]\w*$/;
var ASSIGNED = /^([A-Za-z_]\w*)=(.*)$/s;
var DECLARES2 = /* @__PURE__ */ new Set(["", "declare", "export", "local", "readonly", "typeset"]);
var DEEPEST2 = 6;
var MOST_ROUNDS = 48;
function held(name, values2) {
  for (let at = values2; at; at = PLACE.test(name) ? null : at.outer) if (at.own.has(name)) return at.own.get(name);
  return void 0;
}
function written2(name, values2) {
  const words = held(name, values2);
  if (words) charge(words.reduce((sum, w) => sum + w.length + 1, 0));
  return words;
}
function fillIn(word2, values2) {
  const bare2 = word2.replaceAll(SPLIT, ""), all = /^\$(?:@|\{@\})$/.test(bare2) ? written2("@", values2) : void 0;
  if (all) return all;
  const long = /[\s(]/.test(bare2);
  const text2 = bare2.replace(EXPANSION2, (as, plain, braced2) => {
    const name = plain ?? braced2;
    return PLACE.test(name) || !long ? written2(name, values2)?.join(" ") ?? as : as;
  });
  if (text2 === bare2) return [word2];
  charge(text2.length);
  return !word2.includes(SPLIT) ? [text2] : filled(text2) ? [text2 + SPLIT] : text2.split(/\s+/).filter(Boolean);
}
function hand(values2, args2) {
  charge(args2.length);
  for (let k = 0; k < 9; k++) values2.own.set(`${k + 1}`, args2[k] === void 0 || filled(args2[k]) ? void 0 : [args2[k]]);
  const all = args2.map((arg, k) => filled(arg) ? `$${k + 1}` : arg);
  for (const name of "@*") values2.own.set(name, all);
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
  const within3 = new Set([...bodies.values()].flat());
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
  const read = (list3, values2, depth, rounds) => {
    for (let k = 0; k < list3.length; k++) {
      const words = list3[k];
      if (depth || rounds > 1) charge(words.length);
      const given = words.flatMap((w) => fillIn(w, values2));
      const cli = given.findIndex((w) => CLI_FILES.has(program2(w)) || CLI_PACKAGE.test(w));
      const known2 = cli < 0 ? !words.some((w) => ALL.test(w)) || !held("@", values2)?.some(filled) : !filled(given[cli + 1] ?? "");
      if (known2 && (depth || words.some((w) => USES.test(w))) && (given.length !== words.length || given.some((w, n) => w !== words[n]))) {
        if (given.some((w) => /\bpush\b/.test(w))) charge(GIT_START);
        out.push(given);
      }
      const run2 = unwrap(given);
      if (typeof run2 === "string") continue;
      const [name = "", ...args2] = run2, commands2 = bodies.get(name), dashes = args2.indexOf("--");
      if (name === "for" && NAME3.test(args2[0] ?? "") && args2[1] === "in") {
        const loop = list3[k + 1]?.[0] === "do" ? block(list3, k + 1, loops) : null, turns2 = args2.slice(2);
        const few = loop && turns2.length * rounds <= MOST_ROUNDS && !turns2.some(filled);
        for (const turn of few ? turns2 : [void 0]) {
          set(values2, args2[0], turn);
          if (few) read(loop, values2, depth, rounds * turns2.length);
        }
        if (few) k += loop.length;
        continue;
      }
      if (DECLARES2.has(name)) for (const w of given) {
        const [, to, value = ""] = ASSIGNED.exec(w.replaceAll(SPLIT, "")) ?? [];
        if (to) set(values2, to, value);
      }
      const handed = name === "shift" ? (held("@", values2) ?? []).slice(Number(args2[0] ?? 1)) : name === "set" && (dashes >= 0 || /^[^-+]/.test(args2[0] ?? "")) ? args2.slice(dashes + 1) : null;
      if (handed) {
        hand(values2, handed);
        change(values2, "@", handed);
      }
      if (!commands2 || !args2.length || depth >= DEEPEST2) continue;
      const key = `${depth} ${values2.state} ${rounds} ${run2.join("\n")}`;
      charge(key.length);
      if (seen.has(key)) continue;
      seen.add(key);
      read(commands2, hand({ own: /* @__PURE__ */ new Map(), outer: values2, state: values2.state }, args2), depth + 1, rounds);
    }
  };
  read(calls.filter((words) => !within3.has(words)), { own: /* @__PURE__ */ new Map(), outer: null, state: 0 }, 0, 1);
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
  const read = (text2) => guardLine(text2, depth + 1, false);
  const shows = maybe.flatMap((text2) => read(text2.replace(/^(?:\$[\w{}$:,./-]*\s+)+(?=\$)/, "")));
  return [...script ? [words] : [], ...texts.flatMap(read), ...shows.filter((call2) => call2[0] === RUN_FILL || !filled(call2[0] ?? ""))];
}
var runFolders = (words, wide = false) => words.flatMap((word2, k) => {
  const { take, is, value } = option(word2, words[k + 1], wide ? { ...RUN_IN, D: "folder", "--chdir": "folder" } : RUN_IN);
  const own2 = take === 1 && !word2.startsWith("--") ? value.replace(/^=/, "") : value;
  return is !== "folder" ? [] : wide && own2 !== value ? [own2, value] : [own2];
});
var MOST_READ = 16;
var IN_ENVIRONMENT = /^(?:direnv|pipenv)$/;
function runs(words) {
  const starts2 = [], name = program2(words[0]);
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
  const starts2 = runs(words), read = /* @__PURE__ */ new Set();
  if (starts2.length && depth > 6) throw OVER;
  return starts2.flatMap((k) => {
    charge(words.length - k);
    const calls = inside(runFolders(words.slice(0, k)), () => guarded(words.slice(k), depth + 1));
    return words.lastIndexOf("exec", k) > 0 || SHELLS.has(program2(words[k])) ? calls : calls.filter(([run2 = ""]) => !filled(run2));
  }).filter((call2) => {
    const key = call2.join("\n");
    return /^(?:cd|pushd)$/.test(program2(call2[0] ?? "")) || call2[0] === IN_FOLDER || !read.has(key) && read.add(key);
  });
}
var gitFolders = (options) => options.flatMap((w, k) => w === "-C" ? [options[k + 1] ?? ""] : []);
var inFolder = (folder) => [IN_FOLDER, folder];
var within2 = [];
var pushed = [];
function inside(folders, read) {
  const outer = within2;
  if (folders.length) within2 = [...outer, ...folders];
  try {
    return read();
  } finally {
    within2 = outer;
  }
}
function guarded(words, depth) {
  raw.push(words);
  const folders = [], rest = unwrap(words, folders);
  if (within2.length && /^(?:cd|pushd)$/.test(program2(rest[0] ?? ""))) within2.push(rest.slice(1).find((w) => !w.startsWith("-")) ?? "~");
  return [...folders.map(inFolder), ...inside(folders, () => ran(rest, depth))];
}
var SETTINGS = /^(?:chat|config|flow|hooks|merge|triggers|watch)$/;
var marked = (words, at, own2 = true) => {
  const settings = words.slice(at).some((w) => SETTINGS.test(w));
  return words.map((w, k) => filled(w) && (k === at ? own2 : k > at && settings) ? w + FILLED : w);
};
var RUNS = /^(?:-(?!F$|-(?:filter|check|test)$).*|exec|x|dlx|run|tsx)$/s;
var SEARCH = /^(?:[ef]?grep|rg)$/;
function ran(rest, depth) {
  if (typeof rest === "string") return guardLine(rest, depth + 1, false);
  const name = program2(rest[0] ?? ""), sub = rest.findIndex((w, k) => k > 0 && !w.startsWith("-") && !GIT_VALUES.has(rest[k - 1]));
  if ((name === "git" || filled(rest[0] ?? "")) && shown2(rest[sub] ?? "").toLowerCase() === "push") pushed.push([...within2]);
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
      const placed2 = line.replace(/\{[^{}\s]*\}/g, "$P");
      return guardLine(placed2 === line ? `${line} $P` : placed2, depth + 1, false);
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
    const runner = /^(?:p?np[mx]|yarn|bunx?|corepack|tsx)\b/.test(program2(rest[script] ?? ""));
    for (let k = 1; k < rest.length; k++) {
      const w = rest[k];
      if (script > 0 && k > script && !runner && w === "CedarLoom") continue;
      if (CALL_FILES.includes(program2(w))) {
        charge(rest.length);
        out.push(rest.slice(k));
      }
      const isPkg = CLI_PACKAGE.test(shown2(w)) && !/^(-p|--package)$/.test(rest[k - 1] ?? "");
      if (CLI_FILES.has(program2(w)) || isPkg) {
        charge(rest.length);
        let next = k + 1;
        while (rest[next]?.startsWith("-") || CLI_FILES.has(program2(rest[next] ?? ""))) next += 1;
        const before = rest.slice(1, k), search = before.some((p, i) => SEARCH.test(program2(p)) && !/^-(?!(?:-|y|-yes|q|-quiet)$)/.test(before[i - 1] ?? ""));
        const call2 = search ? rest : marked(rest, next, before.every((p) => RUNS.test(p) || CLI_PACKAGE.test(p)));
        pushWithNpmVariants(["cedarloom"], call2.slice(next), npmEnd - next);
        if (npmLike && k < npmEnd && next > k + 1) pushWithNpmVariants(["cedarloom"], call2.slice(k + 1), npmEnd - (k + 1));
      }
      const command = scriptCommand(w);
      if (command) charge(rest.length);
      if (command && (command === "ext" || rest.slice(1, k).every((p, i) => RUNS.test(p) || RUNNERS.has(program2(p.replace(/(?<=.)@[^/@]*$/, ""))) || !p.startsWith("-") && rest[i].startsWith("-") && !alone(rest[i])))) {
        let next = k + 1;
        while (command !== "scorer" && rest[next]?.startsWith("-")) next += 1;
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
  return runs22.flatMap(([value, options, args2]) => value.startsWith("!") ? inside(gitFolders(options), () => guardLine([value.slice(1), ...args2].join(" "), depth + 1, false)) : guarded(["git", ...options, ...aliasWords(value), ...args2], depth + 1));
}
function arithmetic(sub) {
  if (!/^\([\s\S]*\)$/.test(sub.text)) return [sub];
  const inner = [];
  const sum = sub.text.slice(1, -1).replace(/\$\(([^()]*)\)|\$\{?\w+\}?/g, (_, text2) => {
    if (text2 !== void 0) inner.push({ text: text2, skip: false });
    return "0";
  });
  return /^[\w\s()+*/%<>=!&|^~?:,-]*$/.test(sum) && !/[\w)]\s+[\w(]|\w\(/.test(sum) ? inner : [sub];
}
function guardLine(line, depth, skip, scripts = false) {
  if (depth > 6) throw OVER;
  const found = [];
  const lines = line.includes("\\\n") ? [line, line.replaceAll("\\\n", "")] : [line];
  const calls = lines.flatMap((text2) => READINGS.flatMap((shell) => withArguments(commands(text2, found, shell, skip, scripts)))).flatMap((words) => guarded(words, depth));
  const subs = /* @__PURE__ */ new Map();
  for (const sub of found.flatMap(arithmetic)) subs.set(sub.text, (subs.get(sub.text) ?? true) && sub.skip);
  return [...calls, ...[...subs].flatMap(([text2, free]) => guardLine(text2, depth + 1, free, scripts))];
}
var BIN = /(?:^|[/=]|^-\w*C)\.?bin\/*$/;
var IN_BIN = /(?:^|[/=])\.?bin\/[^/]+$/;
var PUTS = /* @__PURE__ */ new Set(["chmod", "cp", "install", "ln", "mv"]);
var IN_FILLED = /[$`].*\/[\w.-]+$/;
var BUILTINS = /* @__PURE__ */ new Set(["cd", "echo", "false", "kill", "printf", "pwd", "test", "true"]);
var PAGE = /^(?!-)(?:[^:#?*[\]{}`$()\0\u0001]|\$\w|\$\{\w+\})+\.html$/i;
function runsWritten() {
  const names2 = (words) => words.map(program2).filter((file) => !/^(?:\d*|-.*|null)$/.test(file));
  const files = /* @__PURE__ */ new Set(["stdin", ...names2([...written, ...raw.flatMap((words) => words.slice(words.findIndex((w) => program2(w) === "tee") + 1 || words.length))])]);
  const calls = raw.map((words) => unwrap(words)).filter((run2) => typeof run2 !== "string").map((run2) => run2.map(shown2));
  const leads = raw.flatMap((words) => {
    const run2 = unwrap(words);
    return typeof run2 === "string" ? words : [...words.slice(0, Math.max(0, words.length - run2.length)), run2[0] ?? ""];
  });
  const programs = new Set(leads.filter((w) => !w.includes("/")).map(program2));
  const builtin = (file) => BUILTINS.has(file) && raw.every((words) => !words.slice(words.findIndex((w) => !KEYWORDS.has(w)) + 1).includes(file));
  const runs22 = (words) => names2(words).some((file) => programs.has(file) || /[$`{*?[]/.test(file));
  const moved = calls.some(([head = "", ...args2]) => /^(?:cd|pushd)$/.test(head) && args2.some((w) => BIN.test(w)));
  if (runs22(written.filter((to) => IN_BIN.test(to) || moved && !to.includes("/")))) return true;
  const links = calls.some(([head = "", ...args2]) => program2(head) === "ln" || program2(head) === "cp" && args2.some((w) => /^-\w*s|^--s/.test(w)));
  const opened = raw.flatMap((words) => {
    const run2 = unwrap(words);
    return typeof run2 !== "string" && program2(run2[0] ?? "") === "open" ? [run2.slice(1)] : [];
  });
  if (opened.some((args2) => links || !args2.length || args2.some((w) => !PAGE.test(w) || !files.has(program2(w))))) return true;
  return calls.some((words) => {
    const [head = "", ...args2] = words, name = program2(head), into = moved || args2.some((w) => BIN.test(w));
    if (name === "tar" && into && args2.some((w, k) => (k ? /^-\w*x|^--(?:extract|get)$/ : /^-?\w*x|^--(?:extract|get)$/).test(w))) return true;
    if (!reads(words) && runs22(into ? args2 : args2.filter((w) => IN_BIN.test(w)))) return true;
    if (PUTS.has(name) && runs22(args2.slice(-1).filter((w) => IN_FILLED.test(w) && !builtin(program2(w))))) return true;
    if (SHELLS.has(name) && args2.every((w) => /^[-+](?!-(?:version|help)$)/.test(w))) return true;
    return SHELLS.has(name) || head === "." || head === "source" ? args2.some((w) => files.has(program2(w))) : head.includes("/") && files.has(name);
  });
}
function readCalls(command) {
  const read = (scripts) => {
    forgetRedirects();
    raw = [];
    return guardLine(command, 0, true, scripts);
  };
  const calls = read(false);
  return { calls: data && runsWritten() ? read(true) : calls, raw, redirects, written };
}
function plainCalls(words) {
  forgetRedirects();
  raw = [];
  return { calls: guarded(words, 0), raw, redirects, written };
}

// node_modules/@cedarloom/guard/src/known-values.mjs
var PLAIN = /^[\w@%+=:,./ -]*$/;
var ONE_WORD = /^[\w@%+:,./-][\w@%+=:,./-]*$/;
var runs2 = (value) => value.trim() !== "" && value.trim().split(/ +/).every((word2) => ONE_WORD.test(word2));
var MOST = 48;
var MOST_CHARACTERS = 1e5;
var MOST_WORDS = 1e4;
function known(command, env2, cwd) {
  const read = command.includes("$") ? readShell(command, enters(cwd, env2["HOME"])) : null;
  if (!read) return [command];
  const { sets, uses, programs, assigned, loops: loops2 } = read;
  let words = 0;
  const inLoop = ({ name, loop }) => loop !== void 0 && !assigned.has(name);
  const given = (pieces, seen) => {
    if (++words > MOST_WORDS) return null;
    let out = [""];
    for (const piece of pieces) {
      const values2 = piece === null ? null : typeof piece === "string" ? [piece] : piece.fallback === void 0 ? valuesOf(piece, seen) : sets.has(piece.name) ? null : [piece.fallback, ...env2[piece.name] ? [env2[piece.name]] : []];
      if (!values2) return null;
      out = out.flatMap((text2) => values2.map((value) => text2 + value));
      if (out.length > MOST || out.some((text2) => text2.length > MOST_CHARACTERS)) return null;
    }
    return out.every((text2) => PLAIN.test(text2)) ? out : null;
  };
  function valuesOf({ name, sure, loop }, seen = []) {
    const held3 = sets.get(name) && inLoop({ name, loop }) ? loops2[loop].words : sets.get(name);
    if (held3 === void 0) return name === "HOME" && env2["HOME"] && PLAIN.test(env2["HOME"]) ? [env2["HOME"]] : null;
    if (!held3 || !sure || seen.includes(name)) return null;
    const out = [];
    for (const w of held3) {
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

// node_modules/@cedarloom/guard/src/owner-files.mjs
import { accessSync as accessSync2, constants as constants4, lstatSync as lstatSync5, readlinkSync, realpathSync, statSync as statSync2 } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { basename as basename3, dirname as dirname2, isAbsolute, join as join7, normalize, relative as relative2, resolve as resolve2 } from "node:path";
var home = (env2) => env2["HOME"] || homedir2();
var expand = (word2, env2, depth = 0) => {
  if (depth > 20) throw OVER;
  const text2 = word2.replace(/^~(?=\/|$)/, home(env2));
  const last = text2.lastIndexOf("}");
  let out = "", at = 0;
  for (let dollar = text2.indexOf("$"); dollar >= 0; dollar = text2.indexOf("$", at)) {
    out += text2.slice(at, dollar);
    const braced2 = text2[dollar + 1] === "{";
    const start2 = dollar + (braced2 ? 2 : 1);
    const name = run(/\w+/y, text2, start2);
    let end = start2 + name.length, how = "", other = "";
    if (braced2 && name) {
      how = run(/:?[-+=]/y, text2, end);
      const from2 = end + how.length;
      const close = last < from2 ? -1 : how ? closing(text2, from2, last) : text2[end] === "}" || /[%#/^,:@]/.test(text2[end]) ? text2.indexOf("}", end) : -1;
      other = how && text2.slice(from2, close);
      end = close + 1;
    }
    if (!name || !end) {
      out += "$";
      at = dollar + 1;
      continue;
    }
    at = end;
    const value = name === "HOME" ? home(env2) : env2[name];
    if (how.endsWith("+")) out += value ? expand(other, env2, depth + 1) : "";
    else out += value || (how ? expand(other, env2, depth + 1) : text2.slice(dollar, end));
  }
  return out + text2.slice(at);
};
var run = (pattern2, text2, from2) => {
  pattern2.lastIndex = from2;
  return pattern2.exec(text2)?.[0] ?? "";
};
function closing(text2, from2, last) {
  for (let i = from2; i <= last; i++) {
    if (text2[i] === "}") return i;
    if (text2[i] !== "$" || text2[i + 1] !== "{") continue;
    let brace = i + 2;
    while (text2[brace] !== "{" && text2[brace] !== "}") brace++;
    if (text2[brace] === "}") i = brace;
  }
  return last;
}
var from = (folder, path) => isAbsolute(path) ? path : `${folder}/${path}`;
var LONGEST = 2 * 4096;
var FOLDERS = 200;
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
  new RegExp(`(?:\\.config|xdg_config_home)\\}?${S}cedarloom${S}(?:flows|scorers)(?![\\w.-])`, "i"),
  new RegExp(`(?:\\.local${S}state|xdg_state_home(?::?-[^}]*)?)\\}?["']?${S}cedarloom${S}watcher${S}(?:overrides|caps|unsandboxed|host|retries|watch-removed)\\.json`, "i"),
  new RegExp(`(?:\\.local${S}state|xdg_state_home(?::?-[^}]*)?)\\}?["']?${S}cedarloom${S}extensions(?![\\w.-])`, "i"),
  new RegExp(`cedarloom_state_dir(?::?-[^}]*)?\\}?["']?${S}watcher${S}(?:overrides|caps|unsandboxed|host|retries|watch-removed)\\.json`, "i"),
  new RegExp(`cedarloom_state_dir(?::?-[^}]*)?\\}?["']?${S}extensions(?![\\w.-])`, "i")
];
var LOCK = {
  files: [...["guard.json", "guard.sh", "node"].map((name) => join7(LOCK_FOLDER, name)), ...Object.values(HOSTS).flatMap(({ lock }) => lock?.file(process.platform) ?? [])],
  folders: [join7(LOCK_FOLDER, "plugin")]
};
var whole2 = (path) => {
  try {
    return realpathSync.native(path);
  } catch {
    try {
      return resolve2(realpathSync.native(dirname2(path)), basename3(path));
    } catch {
      return path;
    }
  }
};
var attached = (word2) => Array.from(/^-(\w{1,255})./.exec(word2)?.[1] ?? "", (_, i) => word2.slice(i + 2)).filter(Boolean);
var led = (to, at) => to === null ? [] : [...new Set(at.flatMap((folder) => [resolve2(folder, to), from(folder, to)]).filter(isFolder).map(whole2))];
function standing(text2, { calls, folders, starts: starts2 }, env2) {
  const rest = text2.replace(/\\.|'[^']*'|"[^"$`]*"|\{\}|\|\|\s*(?:exit|return)\b/gs, " ");
  const moves = calls.filter((call2) => cdTarget(call2, env2) !== null).length, seen = rest.match(/(?:^|[;\n]|&&)\s*cd(?=\s)/g)?.length ?? 0;
  const size = calls.length * seen / moves;
  if (!size || !Number.isInteger(size) || BACK.test(rest) || /[()`{}]|<<|(?<![&>])&(?![&>])|\b(?:then|else|do|case)\b|\bcd\b[^;\n&]*\||\|\s*\n\s*cd\b|&&\s*cd\b[^;\n]*[;\n]/.test(rest) || calls.some((call2, i) => call2.join("\n") !== calls[i % size].join("\n"))) return calls.map(() => folders);
  let at = starts2;
  const stands = calls.slice(0, size).map((call2) => {
    const to = led(cdTarget(call2, env2), at);
    return to.length ? at = to : at;
  });
  return calls.map((_, i) => stands[i % size]);
}
var cdTarget = ([name = "", ...args2], env2) => {
  if (name === IN_FOLDER) return expand(shown2(args2[0] ?? ""), env2);
  if (!["cd", "pushd"].includes(program2(name))) return null;
  const dashes = args2.indexOf("--");
  return expand(shown2((dashes < 0 ? args2.find((a) => !a.startsWith("-")) : args2[dashes + 1]) ?? "~"), env2);
};
var isFolder = (path) => {
  try {
    return statSync2(path).isDirectory();
  } catch {
    return false;
  }
};
var keepsFolder = (env2) => env2["CEDARLOOM_SHELL_FOLDER"] === "kept";
var PLACED = /^\s*cd[ \t]+(?:--[ \t]+)?(?:"([^"$`\\]*)"|'([^']*)'|([^\s;&|()<>$`'"\\*?[{]+))[ \t]*(?:&&|;|\n)/;
var BACK = /\b(?:popd|OLDPWD|DIRSTACK)\b|(?<![^\s=:;&|(])~[-+\d]|\b(?:cd|pushd)\s+(?:-[-\w]+\s+)*[-+]\d*(?=[\s;&|)<>]|$)|\bpushd[ \t]*(?:$|[;&|)<>\n])/;
var enters2 = (path) => {
  try {
    accessSync2(path, constants4.X_OK);
    return isFolder(path);
  } catch {
    return false;
  }
};
function lostFolder(command, env2) {
  if (!keepsFolder(env2)) return false;
  const [, double, single, bare2 = ""] = PLACED.exec(command) ?? [];
  const to = double ?? single ?? bare2.replace(/^~(?=\/|$)/, home(env2));
  return !isAbsolute(to) || !enters2(to) || BACK.test(command.replace(/["'\\]/g, ""));
}
var above = (paths2) => [...new Set(paths2.flatMap((path) => [path, whole2(path)]).flatMap((path) => {
  const folders = [];
  for (let at = dirname2(path); at !== folders.at(-1); at = dirname2(at)) folders.push(at);
  return folders.filter(isFolder).map(whole2);
}))];
var down = (word2) => word2.replace(/^((?:-{0,2}[\w-]+=)?)(?:~[-+]\d*|~\d+|\$(?:OLD)?PWD|\$\{(?:OLD)?PWD[^}]*\}|\$\(\s*pwd\b[^()]*\)|`\s*pwd\b[^`]*`)(?=\/|$)/, "$1.").replace(/^((?:-{0,2}[\w-]+=)?|-\w{1,16})((?:[^=]*\/)?\.\.(?:\/[^]*)?)$/, (all2, head, path) => /^[/~$]/.test(path) ? all2 : head + (normalize(path).replace(/^(?:\.\.(?:\/|$))+/, "") || "."));
function readings(command, calls, targets, start2, env2, others) {
  const near = { calls, targets, folders: commandFolders(calls, start2, env2), starts: [start2], lost: false };
  if (!lostFolder(command, env2)) return [near];
  const lower = calls.map((call2) => call2.map((word2) => down(shown2(word2)))), starts2 = others();
  return [near, { calls: lower, targets: targets.map((word2) => down(shown2(word2))), folders: commandFolders(lower, start2, env2, starts2), starts: starts2, lost: true }];
}
function commandFolders(calls, start2, env2, others) {
  const folders = new Set(others ?? [start2]), followed = /* @__PURE__ */ new Map();
  for (const call2 of calls) {
    const to = cdTarget(call2, env2);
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
var PUTS2 = /* @__PURE__ */ new Set(["mv", "cp", "ln", "install", "rsync", "ditto"]);
var EDITS = /* @__PURE__ */ new Set(["tee", "touch", "truncate", "dd", "sponge", "patch", "shred"]);
var IN_PLACE = /* @__PURE__ */ new Set(["sed", "perl", "ruby"]);
function places([name = "", ...args2], folders, env2) {
  const run2 = program2(name);
  if (run2 === "git") {
    const sub = args2.findIndex((w, k) => !w.startsWith("-") && !GIT_VALUES.has(args2[k - 1] ?? ""));
    const cached = args2.indexOf("--cached"), names2 = args2.indexOf("--");
    return ["rm", "mv"].includes(args2[sub] ?? "") && (cached < 0 || args2.some((w) => w.startsWith("--no-c")) || names2 >= 0 && names2 < cached) ? places(args2.slice(sub), folders, env2) : { gone: [], made: [] };
  }
  const words = args2.map((w) => expand(run2 === "dd" ? shown2(w).replace(/^of=/, "") : shown2(w), env2));
  const operands = words.filter((w) => w !== "" && !w.startsWith("-"));
  const paths2 = (list3) => folders.flatMap((folder) => list3.map((path) => from(folder, path)));
  if (EDITS.has(run2) || IN_PLACE.has(run2) && words.some((w) => /^(?:-\w*i|--in-place)/.test(w))) return { gone: [], made: paths2(operands) };
  if (run2 === "zcompile") return { gone: [], made: words.slice(0, words.findIndex((w) => !w.startsWith("-"))).includes("-t") ? [] : paths2(operands.slice(0, 1).map((w) => w.endsWith(".zwc") ? w : `${w}.zwc`)) };
  if (!PUTS2.has(run2)) return { gone: REMOVES.has(run2) ? paths2(operands) : [], made: [] };
  const into = words.flatMap((w, i) => /^(?:-t|--target-directory)$/.test(w) ? [words[i + 1] ?? ""] : /^(?:-t|--target-directory=)(.+)$/.exec(w)?.slice(1) ?? []).at(-1);
  const sources = into === void 0 ? operands.slice(0, Math.max(1, operands.length - 1)) : operands.filter((w) => w !== into);
  const to = into ?? (operands.length > 1 ? operands.at(-1) : run2 === "ln" ? "." : void 0);
  const letter = (letters) => words.some((w) => letters.test(w));
  const instead = run2 === "ditto" || run2 !== "rsync" && letter(/^(?:-\w*T|--no-target-directory$)/);
  const slash = run2 === "rsync" || run2 === "cp" && process.platform !== "linux";
  const overLink = run2 === "ln" && letter(/^(?:-\w*[nh]|--no-dereference$)/);
  const made = to === void 0 ? [] : paths2([to]).flatMap((target2) => {
    let folder = false;
    try {
      folder = !instead && statSync2(target2).isDirectory() && !(overLink && lstatSync5(target2).isSymbolicLink());
    } catch {
    }
    return sources.flatMap((source) => {
      const contents = /(?:^|\/)\.{1,2}$/.test(source) || slash && source.endsWith("/");
      return [...folder && !contents ? [] : [target2], ...contents ? [] : [`${target2}/${basename3(source)}`]];
    });
  });
  return { gone: run2 === "mv" ? paths2(sources) : [], made };
}
var PATCH_SPACE = /[\s\u0085]/;
var patchFiles = (patch) => patch.split(/[\r\n\u2028\u2029]/).flatMap((line) => {
  const header2 = /^[\s\u0085]*\*\*\* (Add File|Delete File|Update File|Move to):/.exec(line);
  if (!header2) return [];
  let from2 = header2[0].length, to = line.length;
  while (from2 < to - 1 && PATCH_SPACE.test(line[from2])) from2++;
  while (to > from2 + 1 && PATCH_SPACE.test(line[to - 1])) to--;
  return from2 < to ? [{ kind: header2[1], file: line.slice(from2, to) }] : [];
});
var toolPath = (target2, cwd, env2) => from(resolve2(cwd), target2.replace(/^local:(?=[/~])/, "").replace(/^~(?=\/|$)/, home(env2)));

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
function globOf(text2) {
  let glob = compiled.get(text2);
  if (!glob) {
    const parts = text2.split(/\*\*\/?|\*|\?/), start2 = parts[0], end = parts.at(-1), wild = text2.slice(start2.length, text2.length - end.length);
    let matches2;
    const ends = parts.length === 2 && /^\*\*?$/.test(wild) ? (of) => of.length >= start2.length + end.length && of.startsWith(start2) && of.endsWith(end) && (wild === "**" || !of.slice(start2.length, of.length - end.length).includes("/")) : null;
    compiled.set(text2, glob = { text: text2, start: start2, end, holds: parts.reduce((a, b) => b.length > a.length ? b : a), matches: (of, spend) => ends && !OPEN.test(of) ? ends(of) : (matches2 ??= globMatcher(text2))(of, spend) });
  }
  return glob;
}
var textOf2 = (text2) => {
  const at = text2.search(OPEN);
  return { text: text2, sure: at < 0 ? text2 : text2.slice(0, at), last: at < 0 ? text2 : text2.slice(Math.max(text2.lastIndexOf(ANY_TEXT), text2.lastIndexOf(ANY_NAME)) + 1) };
};
function fits({ text: glob, start: start2, end, holds, matches: matches2 }, { text: text2, sure, last }) {
  charge2(2);
  if (!start2.startsWith(sure) && !sure.startsWith(start2) || !end.endsWith(last) && !last.endsWith(end)) return false;
  if (sure === text2 && start2 === glob) return glob === text2;
  charge2(text2.length >> 3);
  if (sure === text2 && !text2.includes(holds)) return false;
  charge2(20);
  return matches2(text2, charge2);
}
function closing2(word2, start2, close) {
  let depth = 1;
  for (let i = start2; i < word2.length; i++) {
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
    const [, before = "", list3, after = ""] = /^(.*?)\{([^{}\s'"`]*,[^{}\s'"`]*)\}(.*)$/s.exec(words[at]) ?? [];
    if (list3 === void 0 || words[at].endsWith("$", before.length)) at++;
    else words = [...words.slice(0, at), ...list3.split(",").map((one) => before + one + after), ...words.slice(at + 1)];
    if (words.length > 50) return ["$@"];
  }
  return words.filter(Boolean);
}
var flat = (text2) => text2.replaceAll("/", "");
var wordOf = (word2) => {
  const read = open2(word2);
  return { ...textOf2(flat(read)), word: read, split: word2.includes(SPLIT) || /\$@|\$\{@|\[@\]/.test(word2) };
};
var isOption = ({ text: text2 }) => text2.startsWith("-");
var takes = (words, k) => k > 0 && isOption(words[k]) && !words[k].text.includes("=") && words[k].text !== "--";
function entryOf2({ command, option: option2, path }) {
  const [first = "", ...rest] = command?.split(" ") ?? [], cut2 = option2?.indexOf("=") ?? -1, name = cut2 < 0 ? option2 ?? "" : option2.slice(0, cut2);
  return {
    command: command === void 0 ? null : [program2(first), ...rest].map((word2) => globOf(flat(word2))),
    option: option2 === void 0 ? null : { whole: globOf(flat(option2)), name: globOf(flat(name)), value: cut2 < 0 ? null : globOf(flat(option2.slice(cut2 + 1))), letter: /^-[^-*?]$/.test(name) ? name[1] : null },
    path
  };
}
var formOf = (words) => ({ name: textOf2(flat(program2(words[0]?.word ?? ""))), words });
function commandFits([first, ...globs], { name, words }) {
  if (!words.length || !words[0].split && !fits(first, name)) return false;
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
      if (!(k < last && word2.text.startsWith(ANY_TEXT) && takes(words, k - 1)) && fits(glob, word2)) next.add(k + 1);
      if (isOption(word2) || word2.text.startsWith(ANY_TEXT)) reach.push(k + 1);
      if (takes(words, k)) reach.push(k + 2);
    }
    if (!next.size) return false;
    at = next;
  }
  return true;
}
function lettersOf(words, text2) {
  const [, letters = "", name] = /^-([A-Za-z\d]+)(=|-\w)?/.exec(text2) ?? [];
  if (words[0].text === "git" && words.some((word2) => word2.text === "commit")) return letters.replace(/(?<=[mFCc]).*/, "");
  return name ? "" : letters;
}
function optionFits({ whole: whole3, name, value, letter }, words) {
  return words.some((word2, k) => {
    if (!k) return false;
    const { text: text2, split } = word2;
    if (split) return true;
    if (!isOption(word2)) return false;
    const at = text2.indexOf("="), named4 = at < 0 ? word2 : textOf2(text2.slice(0, at));
    if (value === null) return fits(name, named4) || letter !== null && lettersOf(words, text2).includes(letter);
    const next = words[k + 1], given = (rest) => rest ? fits(value, textOf2(rest)) : next !== void 0 && (next.split || fits(value, next));
    if (fits(whole3, word2) || at < 0 && fits(name, word2) && given("")) return true;
    const by = letter === null ? -1 : text2.indexOf(letter);
    return by > 0 && /^-[A-Za-z\d]*$/.test(text2.slice(0, by)) && given(text2.slice(by + 1));
  });
}
var STARTERS = /^(?:\.|source|doas|python[\d.]*|ruby|perl|php|uvx?|pipx|pipenv|poetry|pdm|hatch|bundle|mise|asdf|direnv|dotenvx?|cross-env|corepack|conda|mamba|nix|coproc|unbuffer|chronic|strace|ionice|busybox|systemd-run)$/;
var VERBS = /^(?:exec|run|x|dlx|tool|recursive|workspace|develop|shell)$/;
var starts = (name) => RUNNERS.has(name) || SHELLS.has(name) || STARTERS.test(name);
var unversioned = (word2) => ({ ...word2, word: word2.word.replace(/(?<=[^/])@[^/@]*$/, "") });
function startsIn(words) {
  const out = words.flatMap(({ text: text2 }, k) => k && text2 === "--" && k + 1 < words.length ? [k + 1] : []), name = program2(words[0]?.word ?? "");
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
      else if (ASSIGNMENT.test(word2.word) || starts(program2(word2.word))) reach.push(k + 1);
    }
  }
  return out;
}
var forms = (words) => [formOf(words), ...startsIn(words).map((k) => formOf([unversioned(words[k]), ...words.slice(k + 1)]))];
var HELD = 1e3;
var NOT_OWN = /\/(?:node_modules|\.git)(?:\/|$)/;
function diskOf({ start: start2, env: env2, disk }) {
  const reals = /* @__PURE__ */ new Map(), gone = /* @__PURE__ */ new Set();
  const real = (path, hops = 40) => {
    const kept = reals.get(path);
    if (kept !== void 0) return kept;
    const up = dirname3(path), name = basename4(path);
    let to = path;
    if (up !== path) {
      const folder = real(up, hops), at = `${folder === "/" ? "" : folder}/${name}`;
      to = name === ".." ? dirname3(folder) : name === "." ? folder : at;
      if (gone.has(folder)) {
        if (to === at) gone.add(at);
      } else if (to === at && hops) {
        charge2(LOOK);
        try {
          const found = lstatSync6(at, { throwIfNoEntry: false });
          if (!found) gone.add(at);
          else if (found.isSymbolicLink()) to = real(from(folder, readlinkSync2(at)), hops - 1);
        } catch {
        }
      }
    }
    reals.set(path, to);
    return to;
  };
  const led2 = (path) => disk && path.length < 8192 ? real(path) : resolve3(path);
  const roots = /* @__PURE__ */ new Map();
  const above2 = (folder) => {
    let found = roots.get(folder);
    if (found) return found;
    const there = disk && !gone.has(folder);
    if (there) charge2(LOOK);
    roots.set(folder, found = [...there && existsSync2(`${folder}/.git`) ? [folder] : [], ...dirname3(folder) === folder ? [] : above2(dirname3(folder))]);
    return found;
  };
  const inside3 = /* @__PURE__ */ new Map();
  const heldBy2 = (folder) => {
    let found = inside3.get(folder);
    if (found) return found;
    inside3.set(folder, found = { paths: [], whole: disk });
    const open22 = disk && !NOT_OWN.test(folder) ? [folder] : [];
    for (const at of open22) {
      try {
        for (const one of readdirSync3(at, { withFileTypes: true })) {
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
  const folderAt = (path) => disk ? isFolder(path) : !basename4(path).includes(".");
  const own2 = above2(led2(start2)), bases = own2.length ? own2 : [led2(start2)];
  const globs = /* @__PURE__ */ new Map();
  const upOf = (folder) => [globOf(folder), ...dirname3(folder) === folder ? [] : upOf(dirname3(folder))];
  const globsOf = (glob, base) => {
    let of = globs.get(base);
    if (!of) globs.set(base, of = /* @__PURE__ */ new Map());
    let found = of.get(glob);
    if (!found) {
      const parts = (glob.startsWith("~/") ? `${home(env2)}${glob.slice(1)}` : glob.startsWith("/") ? glob : `${base}/${glob}`).split("/");
      const wild = parts.findIndex((part) => /[*?]/.test(part) && !base.includes(part)), cut2 = wild < 0 ? parts.length - 1 : wild;
      const folder = parts.slice(0, cut2).join("/") || "/", rest = parts.slice(cut2).join("/");
      const at = (to) => ({ folder: diskFold(to), up: upOf(diskFold(to)), whole: globOf(diskFold(`${to === "/" ? "" : to}/${rest}`)) });
      const all = [at(folder), at(led2(folder))];
      if (wild < 0) all.push({ ...all[1], whole: globOf(diskFold(led2(`${folder}/${rest}`))) });
      of.set(glob, found = [...new Map(all.map((one) => [one.whole, one])).values()]);
    }
    return found;
  };
  const targetOf = ({ path: given, tree, named: named4, folder }) => {
    let end = given.length;
    while (end > 1 && given[end - 1] === "/") end--;
    const path = given.slice(0, end), at = path.search(OPEN), sure = at < 0 ? path : path.slice(0, path.lastIndexOf("/", at) + 1), rest = path.slice(sure.length);
    const texts = sure ? [...new Set([resolve3(sure), led2(sure)].map((one) => rest ? `${one === "/" ? "" : one}/${rest}` : one))] : [path];
    const starts2 = [.../* @__PURE__ */ new Set([...texts.flatMap((text2) => sure ? above2(dirname3(text2)) : []), ...bases])];
    const seen = texts.map((raw2) => {
      const text2 = diskFold(raw2), open22 = at >= 0, dir = open22 || Boolean(tree || folder) && folderAt(raw2);
      return {
        text: textOf2(text2),
        slashed: dir ? textOf2(`${text2 === "/" ? "" : text2}/`) : null,
        before: open22 ? text2.slice(0, text2.search(OPEN)) : "",
        held: tree && dir && sure ? () => heldBy2(open22 ? raw2.slice(0, raw2.lastIndexOf("/", raw2.search(OPEN))) || "/" : raw2) : null,
        within: globOf(`${text2.replaceAll(ANY_TEXT, "**").replaceAll(ANY_NAME, "*")}/**`)
      };
    });
    return (glob) => (/^[~/]/.test(glob) ? [""] : starts2).some((base) => globsOf(glob, base).some(({ folder: top, up, whole: whole3 }) => seen.some(({ text: text2, slashed, before, held: held3, within: within3 }) => {
      if (named4 && at >= 0 && !before.startsWith(`${top}/`)) return false;
      if (fits(whole3, text2) || slashed && fits(whole3, slashed)) return true;
      if (!tree) return false;
      if (at < 0 ? top === text2.text || top.startsWith(text2.text === "/" ? "/" : `${text2.text}/`) : up.some((one) => fits(one, text2))) return true;
      if (!held3) return false;
      const { paths: paths2, whole: all } = held3();
      return paths2.some((one) => fits(whole3, one) && fits(within3, one)) || !all && !/^(?:~?\/)?[^/]*[*?]/.test(glob) && text2.text.startsWith(`${top}/`) && fits(whole3, textOf2(`${text2.text}/${ANY_TEXT}`));
    })));
  };
  return { rootOf: (folder) => above2(led2(folder))[0] ?? led2(folder), targetOf };
}
var pathWord = (word2, env2, wild = ANY_NAME) => open2(expand(word2, env2)).replace(/\*\*|\{[^{}]*\}/g, ANY_TEXT).replace(/[*?]|\[[^\]/]*\]/g, wild);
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
var copied = (args2) => {
  const k = args2.indexOf("cp");
  return k < 0 || args2.slice(0, k).some((w, i) => /^(?:run|exec)$/.test(w) && !/^-[^=]*$/.test(args2[i - 1] ?? "")) ? null : args2.slice(k + 1);
};
var OUTPUT = /^(?:-o|--?(?:out|junit|dest|declarationDir)[\w-]*)(?:=(.+))?$/i;
var GIT_WRITES = /* @__PURE__ */ new Set(["checkout", "restore", "clean", "stash"]);
var GIT_KEEPS = /* @__PURE__ */ new Set(["add", "reset", "commit", "push", "fetch", "pull", "merge", "switch", "rebase", "cherry-pick", "revert", "remote", "config", "describe", "reflog", "ls-remote", "ls-tree", "diff", "log", "show", "status", "blame", "grep", "ls-files", "cat-file", "rev-parse", "rev-list", "merge-base", "branch", "tag", "check-ignore"]);
var WRITERS = /* @__PURE__ */ new Set(["mv", "rm", "rmdir", "unlink", "trash", "cp", "ln", "install", "rsync", "ditto", "tee", "touch", "truncate", "dd", "sponge", "patch", "shred", "zcompile"]);
var OWN_WORDS = /^(?:git|gh|glab|sed|perl|ruby|find|[gmn]?awk|tar|unzip|rimraf|apply_?patch)$/;
var tokens = (text2) => text2.split(/[\s'"`(),;=<>|&{}[\]]+/).filter((one) => one && !/^[a-z][\w+.-]*:\/\//i.test(one));
var patched = (text2) => [...patchFiles(text2).map(({ file }) => file), ...Array.from(text2.matchAll(/^(?:\+\+\+|---|rename to) (?:[ab]\/)?([^\t\r\n]+)/gm), ([, file]) => file)];
var applies = (call2) => /^(?:patch|apply_patch|applypatch)$/.test(program2(call2[0] ?? "")) || program2(call2[0] ?? "") === "git" && call2.some((w) => w === "apply" || w === "am");
function looks([first = "", ...args2], whole3) {
  const name = program2(first);
  if (LOOKERS.test(name) || WRITERS.has(name) || OWN_WORDS.test(name)) return LOOKERS.test(name);
  if (SENDS.test(name)) return name === "helm" ? !args2.some((w) => BRINGS.test(w)) : !copied(args2);
  const task = PACKAGES.test(name) ? args2.find((w, i) => !w.startsWith("-") && w !== "run" && !ELSEWHERE.test(args2[i - 1] ?? "")) : args2[0];
  return (TEST.test(name) || whole3 && TEST.test(task ?? "") || LINTS.test(name) || args2.some((w) => TRIES.test(w))) && !args2.some((w) => FIXES.test(w) && !(w === "-w" && PACKAGES.test(name)));
}
function writes(call2, folders, env2, wild) {
  if (!call2.length) return [];
  const starts2 = [0, ...startsIn(call2.map(wordOf))].map((k) => {
    charge2(10 * (call2.length - k));
    return { k, only: looks(call2.slice(k), !k) };
  });
  const first = Math.min(...starts2.filter(({ only }) => only).map(({ k }) => k), call2.length);
  const outputs = first === call2.length ? [] : call2.flatMap((w, i) => {
    const [all, value = call2[i + 1]] = OUTPUT.exec(w) ?? [];
    return i > first && all && value ? folders.map((folder) => ({ path: from(folder, pathWord(value, env2)), folder: true })) : [];
  });
  return [...outputs, ...starts2.flatMap(({ k, only }) => {
    if (k < first) return written3(call2.slice(k, first), folders, env2, wild);
    const name = program2(call2[k]);
    return first && !only && (WRITERS.has(name) || OWN_WORDS.test(name) || INTERPRETER.test(name)) ? written3(call2.slice(k), folders, env2, wild) : [];
  })];
}
function written3(call2, folders, env2, wild) {
  const words = call2.flatMap(braced).map((w) => pathWord(w, env2, wild(w, program2(call2[0]), folders)));
  const name = program2(words[0] ?? ""), args2 = words.slice(1);
  const joined3 = (path) => {
    const folder = folders.find((one) => path.startsWith(`${one}/${ANY_TEXT}`));
    return folder === void 0 ? path : path.slice(folder.length + 1);
  };
  const placed2 = (call22) => {
    const { gone, made } = places(call22, folders, env2);
    return [...gone, ...made].map((path) => ({ path: joined3(path), tree: true }));
  };
  const at = (word2, more) => folders.map((folder) => ({ path: joined3(from(folder, word2)), ...more }));
  const code = (of) => call2.slice(1).filter(of).flatMap(tokens).map((w) => pathWord(w, env2));
  const named4 = () => {
    const first = INTERPRETER.test(name) || SHELLS.has(name) || name === "source" || name === "." ? args2.findIndex((w) => w === "-" || !w.startsWith("-")) : -1, script = args2.slice(0, Math.max(first, 0)).some((w) => CODE.test(w)) ? -1 : first;
    const operands = args2.filter((_, k) => k !== script);
    return [...operands.flatMap((w) => [...w.startsWith("-") ? attached(w) : [w], ...w.includes("=") ? [w.slice(w.indexOf("=") + 1)] : []]).filter((one) => one && !one.includes("://")), ...INTERPRETER.test(name) ? code((w) => script < 0 || pathWord(w, env2) !== args2[script]) : []].flatMap((one) => at(one, { named: true, folder: one.includes("/") }));
  };
  if (name === "git") {
    const k = args2.findIndex((w, i) => !w.startsWith("-") && !GIT_VALUES.has(args2[i - 1] ?? "")), sub = args2[k] ?? "";
    if (sub === "rm" || sub === "mv") return placed2(words);
    const dashes = args2.indexOf("--");
    const [branch = "", ...more] = args2.slice(k + 1), file2 = (path) => existsSync2(path) || basename4(path).includes(".") && !/(?:^|[-_@])v?\d+(?:\.\d+)+(?:-[a-z]+(?:\.\d+)?)?$/.test(basename4(path)) && existsSync2(dirname3(path));
    if (sub === "checkout" && (args2.some((w) => /^(?:-[bB]|--orphan)$/.test(w)) || branch !== "--" && !more.length && !OPEN.test(branch) && !folders.some((folder) => file2(from(folder, branch))))) return [];
    const names2 = args2.slice(k + 1).filter((w, i, all) => !w.startsWith("-") && !/^(?:-f|--file)$/.test(all[i - 1] ?? ""));
    const asked = names2.length === 1 && call2.at(-1) === names2[0] && names2[0] !== "edit" && !args2.some((w) => /^(?:-e$|--(?:unset|re|edit))/.test(w));
    if (sub === "config" && !asked && !args2.some((w) => /^(?:--get\S*|--list|-l)$/.test(w)) && !/^(?:get|list)$/.test(names2[0] ?? "")) return args2.flatMap((w, i) => /^(?:-f|--file)$/.test(args2[i - 1] ?? "") ? at(w, {}) : w.startsWith("--file=") ? at(w.slice(7), {}) : []);
    if (sub === "restore" && args2.some((w) => /^(?:-S|--staged)$/.test(w)) && !args2.some((w) => /^(?:-W|--worktree)$/.test(w))) return [];
    const globs = new Set(call2.flatMap(braced).filter((w) => /[*?]/.test(w) && !/[$`]/.test(w)).map((w) => pathWord(w, env2, wild(w, name, folders))));
    if (GIT_WRITES.has(sub)) return args2.slice(k + 1).flatMap((w, i) => w.startsWith("-") ? [] : at(w, { tree: true, named: !globs.has(w) && (dashes < 0 || k + 1 + i < dashes) }));
    return GIT_KEEPS.has(sub) ? args2.flatMap((w) => w.startsWith("--output=") ? at(w.slice(9), {}) : []) : named4();
  }
  if (WRITERS.has(name)) return placed2(words);
  if (name === "rimraf") return placed2(["rm", ...args2]);
  if (name === "xxd" || name === "uniq") return args2.filter((w) => w === "-" || !/^(?:-|\d+$)/.test(w)).slice(1).flatMap((w) => at(w, {}));
  if (SENDS.test(name) && name !== "helm") {
    const names2 = (copied(args2) ?? []).filter((w) => !w.startsWith("-")), source = Math.max(names2.findIndex((w) => w.includes(":")), 0);
    return names2.slice(source + 1).flatMap((to) => [to, `${to}/${basename4(names2[source])}`]).flatMap((one) => at(one, { folder: true }));
  }
  if (applies(call2)) return call2.flatMap(patched).flatMap((w) => at(w, {}));
  if (name === "gh" || name === "glab") return args2.some((w) => w === "download" || w === "clone") ? named4() : [];
  if (name === "sed" || name === "perl" || name === "ruby") {
    const script = args2.some((w) => /^(?:-[A-Za-z]*[ef]|--(?:expression|file))/.test(w)) ? -1 : words.findIndex((w, k) => k > 0 && w !== "" && !w.startsWith("-"));
    const edited = placed2(words.filter((_, k) => k !== script));
    if (edited.length || name === "sed") return edited;
  }
  if (name === "find") {
    if (!args2.some((w, k) => w === "-delete" || /^-f(?:print|ls)/.test(w) || /^-(?:exec|ok)(?:dir)?$/.test(w) && !reads(args2.slice(k + 1)))) return [];
    const test = args2.findIndex((w) => /^[-(!]/.test(w) && !/^-(?:[EHLPXdsx]+|O\d)$/.test(w)), starts2 = args2.slice(0, test < 0 ? void 0 : test).filter((w) => !w.startsWith("-"));
    const by = args2.indexOf("-name"), only = by >= 0 && !args2.some((w) => /^(?:-o|-or|,|!|-not|[()])$/.test(w)) ? args2[by + 1] ?? "" : "";
    return (starts2.length ? starts2 : ["."]).flatMap((w) => at(`${w}/${ANY_TEXT}${only}`, { tree: true }));
  }
  if (/^[gmn]?awk$/.test(name)) return args2.includes("inplace") ? named4() : code((w) => w.includes(">")).flatMap((w) => at(w, { named: true }));
  const letters = args2[0] ?? "", file = /^\w*f/.test(letters) ? 1 + letters.slice(0, letters.indexOf("f")).replace(/[^bCTX]/g, "").length : -1;
  if (name === "tar" && !args2.some((w, i) => (i ? /^-\w*x|^--(?:extract|get)$/ : /^-?\w*x|^--(?:extract|get)$/).test(w))) return args2.flatMap((w, i) => /^(?:-\w*f|--file)$/.test(args2[i - 1] ?? "") || i === file ? at(w, {}) : /^(?:--file=|-\w*f)(.+)$/.exec(w)?.slice(1).flatMap((one) => at(one, {})) ?? []);
  if (name === "tar" || name === "unzip") return args2.flatMap((w) => w.startsWith("--") ? [w.slice(w.indexOf("=") + 1)] : w.startsWith("-") ? attached(w) : [w]).flatMap((w) => at(w, { tree: true, named: true }));
  return name === IN_FOLDER || !name || reads(words) ? [] : named4();
}
var TARGET = 300;
var PLAIN2 = /^[\w@%+=:,./~-]+(?: [\w@%+=:,./~-]+)*$/;
function documents(command) {
  const texts = Array.from(command.matchAll(/(?<![^\s;&|(])[A-Za-z_]\w*=(\S+)/g), ([, value]) => value), lines = command.split("\n");
  let read = 0;
  for (let i = 0; i < lines.length; i++) {
    const [, tabs, , end] = /(?<!<)<<(-?)[ \t]*\\?(['"]?)([\w.-]+)\2/.exec(lines[i]) ?? [], from2 = i + 1;
    if (end === void 0) continue;
    read++;
    do
      i++;
    while (i < lines.length && (tabs ? lines[i].replace(/^\t+/, "") : lines[i]) !== end);
    texts.push(lines.slice(from2, i).join("\n"));
  }
  return read === command.match(/(?<!<)<<(?!<)/g)?.length ? texts.join("\n") : command;
}
var TOP = "$(git rev-parse --show-toplevel)";
var TEMP = /\$\(mktemp(?: -d)?\)/g;
function readCommand(given, place, others) {
  const { start: start2, env: env2 } = place, disk = diskOf(place);
  const rootBehind = (before) => {
    const at = /* @__PURE__ */ new Set([start2]), text2 = before.replaceAll(`"${TOP}"`, ".").replaceAll(TOP, ".").replace(/(?:\b(?:cd|pushd)\s+)?["']?$/, "");
    let last = start2, plain = !/[()`'"|{}\\]|\b(?:do|then)\b|(?<!&)&(?!&)/.test(text2);
    for (const [, to = ""] of text2.matchAll(/\b(?:cd|pushd)\b\s*["']?([^\s;&|"'()]*)/g)) {
      if (!/^(?!-)[\w@%+=:,./-]+$/.test(to) || at.size > 50) return null;
      if (!isFolder(from(last, to)) && !/\bmkdir\b/.test(text2)) plain = false;
      for (const folder of plain ? [last] : [...at]) at.add(last = from(folder, to));
    }
    const roots = new Set([...at].map(disk.rootOf)), [root = ""] = roots;
    return roots.size === 1 && /^[\w@%+=:,./-]+$/.test(root) ? root : null;
  };
  const command = given.replaceAll(TOP, (all, i) => rootBehind(given.slice(0, i)) ?? all).replace(TEMP, (all) => given.includes("TMPDIR") ? all : "/tmp/tmp.new");
  const texts = !place.disk && PLAIN2.test(command) ? [plainCalls(command.split(" "))] : known(command, env2, start2).map(readCalls);
  if (command !== given) texts.push(plainCalls(["git", "rev-parse", "--show-toplevel"]), plainCalls(["mktemp"]));
  const set = new Set([...command.matchAll(/(\$\{?[!#]?)?\b([A-Za-z_]\w*)/g)].flatMap(([, use, name]) => use === void 0 ? [name] : []));
  const kept = Object.fromEntries(Object.entries(env2).filter(([name]) => !set.has(name)));
  const named4 = (by) => Array.from(command.matchAll(by), ([, name = ""]) => name);
  const loops2 = Map.groupBy(named4(/\bfor ([A-Za-z_]\w*) in\b/g), (name) => name), other = /* @__PURE__ */ new Set([...named4(/\b([A-Za-z_]\w*)\+?=/g), ...named4(/\$\{([A-Za-z_]\w*)[^}\w]/g)]);
  if (!/\bread\b|\bprintf\s+-v/.test(command)) {
    for (const [, name = "", list3 = ""] of command.matchAll(/\bfor ([A-Za-z_]\w*) in ([\w./*?-]+)\s*[;\n]\s*do\b/g)) if (loops2.get(name)?.length === 1 && !other.has(name)) kept[name] = list3;
  }
  const dots = DOTS.test(command), literal = /\bset\s+-\w*f|noglob/.test(command), bare2 = new Set(command.split(/[\s;&|()<>]+/));
  const met = (word2, folders) => {
    const at = word2.lastIndexOf("/") + 1, folder = word2.slice(0, at), fits2 = globMatcher(word2.slice(at));
    return !place.disk || !/[*?[$`~]/.test(folder) && !word2.includes("[", at) && folders.some((one) => {
      charge2(LOOK);
      try {
        const names2 = readdirSync3(from(one, folder || "."));
        charge2(names2.length);
        return names2.some((name) => !name.startsWith(".") && fits2(name));
      } catch {
        return false;
      }
    });
  };
  const quoted = (word2) => {
    charge2(command.length >> 3);
    return literal || !bare2.has(word2) || command.includes(word2 + "'") || command.includes(word2 + '"');
  };
  const wild = (word2, name, folders) => dots || name === "git" && /[*?[]/.test(word2) && (quoted(word2) || !met(word2, folders)) ? ANY_TEXT : ANY_NAME;
  const paths2 = /* @__PURE__ */ new Map();
  const once2 = (read) => {
    let found;
    return () => found ??= [...new Set(read().map((target) => {
      const key = JSON.stringify(target);
      if (!paths2.has(key)) {
        charge2(TARGET + 3 * target.path.length);
        paths2.set(key, disk.targetOf(target));
      }
      return paths2.get(key);
    }))];
  };
  return texts.flatMap(({ calls: read, raw: raw2, written: written22 }) => {
    const size = read.length / READINGS.length, calls = Number.isInteger(size) && read.every((call2, i) => call2.join("\n") === read[i % size]?.join("\n")) ? read.slice(0, size) : read;
    let stands;
    const standsOf = () => stands ??= readings(command, calls, written22, start2, kept, others).map((reading2) => {
      const further = [];
      let at = reading2.starts[0] ?? start2;
      for (const call2 of reading2.calls) {
        const to = cdTarget(call2.map((w) => pathWord(w, kept)), kept);
        if (to === null) continue;
        at = to.startsWith(ANY_TEXT) ? to : from(at, to);
        if (!reading2.folders.includes(at) && !further.includes(at) && further.length < 200) further.push(at);
      }
      return { calls: reading2.calls, at: standing(command, reading2, kept).map((folders) => [...folders, ...further]), files: reading2.targets, all: [...reading2.folders, ...further] };
    });
    const writesOf = (i) => standsOf().flatMap((one) => writes(one.calls[i], one.at[i], kept, wild));
    const redirected = once2(() => standsOf().flatMap(({ files, all }) => files.filter((file) => !/^&?(?:\d+|-)$/.test(file)).flatMap((file) => {
      const path = pathWord(file, kept);
      return path.startsWith(ANY_TEXT) ? [{ path }] : all.map((folder) => ({ path: from(folder, path) }));
    })));
    const readOf = (words, by) => {
      const all = words.flatMap(braced).map(wordOf);
      return { said: words.map(shown2), words: all, forms: forms(all), writes: by, redirected };
    };
    const same2 = Map.groupBy(calls.flatMap(([name], i) => name === IN_FOLDER ? [] : [i]), (i) => calls[i].join("\n"));
    const ran2 = [...same2.values()].map((of) => readOf(calls[of[0]], once2(() => of.flatMap(writesOf))));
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
      const patches = calls.some(applies) ? standsOf().flatMap(({ all }) => patched(command).flatMap((one) => all.map((folder) => ({ path: from(folder, one) })))) : [];
      if (!calls.some((call2) => [0, ...startsIn(call2.map(wordOf))].some((k) => INTERPRETER.test(program2(call2[k] ?? ""))))) return patches;
      return standsOf().flatMap(({ all }) => [...new Set(tokens(documents(command)))].flatMap((one) => all.map((folder) => ({ path: from(folder, one), named: true })))).concat(patches);
    };
    return [...ran2, ...wrapped, { said: null, words: [], forms: [], writes: once2(code), redirected }];
  });
}
var FILLS = /[$`]/;
function hits(rules, call2, place) {
  if (!rules.length) return [];
  const globs = rules.flatMap(({ match }) => match.flatMap(({ path }) => path ?? []));
  const others = () => above(globs.map((glob) => resolve3(place.start, glob.replace(/^~(?=\/)/, home(place.env)).replace(/[^/]*[*?].*$/, "x"))));
  const disk = "paths" in call2 ? diskOf(place) : null;
  const read = "command" in call2 ? readCommand(call2.command, place, others) : [{ said: null, words: [], forms: [], writes: () => call2.paths.map((path) => disk.targetOf({ path: toolPath(path, place.start, place.env) })), redirected: () => [] }];
  const matches2 = ({ command, option: option2, path }, { said: said4, words, forms: all, writes: own2, redirected }) => (!command || all.some((form) => commandFits(command, form))) && (!option2 || optionFits(option2, words)) && (path === void 0 || own2().some((one) => one(path)) || (said4 === null || command || option2) && redirected().some((one) => one(path)));
  return rules.flatMap((rule) => {
    const entries2 = rule.match.map(entryOf2), found = read.filter((one) => entries2.some((entry) => matches2(entry, one)));
    if (!found.length) return [];
    const calls = found.flatMap(({ said: said4 }) => said4 ? [said4] : []);
    return [{ rule, calls, filled: "command" in call2 && [...calls.flat(), ...calls.length && !entries2.some(({ path }) => path !== void 0) ? [] : [call2.command]].some((text2) => FILLS.test(text2)) }];
  });
}
function plainly(entries2, command) {
  const words = command.split(" ").map(wordOf), form = formOf(words);
  if (entries2.some(({ command: globs, option: option2, path }) => path === void 0 && (!globs || commandFits(globs, form)) && (!option2 || optionFits(option2, words)))) return true;
  const programs = words.map((word2) => formOf([unversioned(word2)]).name);
  const may = ({ command: globs, option: option2 }) => !globs?.some((glob, i) => !(i ? words : programs).some((word2) => fits(glob, word2))) && (!option2 || optionFits(option2, words));
  return entries2.some(may) || /alias|cedarloom/i.test(command) ? null : false;
}
function plainFile2(entries2, path) {
  const own2 = entries2.flatMap(({ command, option: option2, path: glob }) => command || option2 || glob === void 0 ? [] : [glob]);
  if (!/^[\w@%+=:,.-]+(?:\/[\w@%+=:,.-]+)*$/.test(path) || /(?:^|\/)\.\.?(?:\/|$)/.test(path) || own2.some((glob) => /^[~/]/.test(glob))) return null;
  const text2 = textOf2(diskFold(path));
  return own2.some((glob) => fits(globOf(diskFold(glob)), text2));
}
var REPOSITORY2 = "/cedarloom-example";
function exampleErrors(rules) {
  const place = { start: REPOSITORY2, env: { HOME: home(process.env) }, disk: false };
  left = WORK;
  try {
    return rules.flatMap(([key, rule]) => {
      const entries2 = rule.match.map(entryOf2);
      return ["refused", "passes"].flatMap((list3) => rule.examples[list3].flatMap((example, i) => {
        const text2 = typeof example === "string" ? `the command ${JSON.stringify(shown2(example))}` : `a write of ${JSON.stringify(shown2(example.path))}`, at = `${key}.examples.${list3}[${i}]`;
        let matched;
        try {
          freshBudget();
          matched = (typeof example !== "string" ? plainFile2(entries2, example.path) : PLAIN2.test(example) ? plainly(entries2, example) : null) ?? readExample(rule, example, place);
        } catch (error) {
          if (error === SPENT) throw error;
          return [`${at}: ${text2} is too long or nested too deep to read`];
        }
        return matched === (list3 === "refused") ? [] : [`${at}: ${matched ? `the rule matches ${text2}, which should pass` : `the rule does not match ${text2}, which it should refuse`}`];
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

// node_modules/@cedarloom/config/src/setting-keys.mjs
var REPO_SETTINGS = ["features", "guard", "mode", "reviewSpecs", "reviewFindings", "decisions", "sensitivePaths", "generated", "ownerPaths", "trustedAuthors", "reviewBots", "branchRules", "alerts", "resumeOnReply", "stacks", "daysKept", "dispatchWorkflows", "scoring", "bench", "providers", "labels", "flow", "gate"];
var USER_ONLY = ["agents", "accounts", "grades", "pluginAgent", "usage", "caps", "maxWorkers", "maxOpenPullRequests", "maxNeedsOwner", "maxTokensPerWeek", "mergeHours", "workerPermissionMode", "workers", "session", "sandbox", "sandboxDomains", "sandboxNetwork", "sandboxRuntime", "terminalCommand", "worktreesBesideClone", "sessionHours", "watch", "notify", "hooks", "chat", "containerEngine", "modelServers", "app"];
var NOT_PROJECT = [...USER_ONLY, "daysKept", "mode", "reviewFindings", "dispatchWorkflows", "bench", "providers", "labels", "rules", "try"];
var USER_KEYS = ["$schema", "models", "monitor", "owners", "repos", "rules", "autonomy", "kaizen", ...REPO_SETTINGS, ...USER_ONLY];
var SHARED_KEYS = ["models", "rules", ...REPO_SETTINGS];
var ENTRY_KEYS = ["path", "watched", "workMode", "whoseWork", "priority", "autonomy", "session", "maxWorkers", "maxOpenPullRequests", "maxTokensPerWeek", "areas", "try"];
var REPO_KEYS = [...SHARED_KEYS, ...ENTRY_KEYS];
var OWNER_KEYS = REPO_KEYS.filter((k) => !["rules", "path", "watched", "areas", "try"].includes(k));
var MACHINE_LIMITS = ["maxWorkers", "maxOpenPullRequests", "maxTokensPerWeek"];
var PLACED2 = ["owners", "repos", "paused"];
var PROJECT_KEYS = ["$schema", "priority", "autonomy", "extensions", ...SHARED_KEYS.filter((k) => !NOT_PROJECT.includes(k)), "limits"];
var OFF_ONLY = ["alerts.enabled", "resumeOnReply", "stacks"];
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
  hooksOk: "cl:hooks-ok",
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
var MODES2 = ["here", "away"];
var WORKFLOW_FILE = /^[A-Za-z0-9_][A-Za-z0-9._-]*\.ya?ml$/;
var LABEL2 = /^(?![\s-])(?!.*\s$)[^,\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,50}$/u;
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
  const own2 = entries(rules).filter(([id]) => isOwn(id)).length;
  return [...own2 > OWN_RULES ? [`${prefix}guard.rules: a section holds at most ${OWN_RULES} own rules, this one has ${own2}`] : [], ...entries(rules).flatMap(([id, entry]) => {
    const at = `${prefix}guard.rules.${shown(id)}`;
    if (isOwn(id)) return isObject(entry) ? ownErrors(id, entry, at, layer, before) : [];
    if (!Object.hasOwn(RULES3, id)) {
      if (ignored) {
        ignored.push(at);
        return [];
      }
      const closest = Object.keys(RULES3).map((known2) => ({ known: known2, edits: editsTo(id, known2) })).sort((a, b) => a.edits - b.edits).slice(0, 3);
      return [`${at}: no guard rule has this id, the closest are ${closest.map(({ known: known2 }) => known2).join(", ")}; cedarloom guard list prints them all, and the id of an own rule starts with custom-`];
    }
    const { locked, action: row } = RULES3[id];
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
var knownRules = (guard) => isObject(guard) && isObject(guard["rules"]) ? { ...guard, rules: Object.fromEntries(Object.entries(guard["rules"]).filter(([id]) => Object.hasOwn(RULES3, id) || isOwn(id))) } : guard;
function rulesOf(layers2) {
  const rules = {};
  const top = layers2.some(({ layer }) => layer === "lock") ? "lock" : "user";
  for (const { layer, settings } of layers2) {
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
function ownRules(layers2) {
  const own2 = [];
  for (const { layer, settings } of layers2) {
    const { rules = {} } = settings.guard ?? {};
    for (const [id, entry] of entries(rules)) {
      if (!isOwn(id)) continue;
      const { enabled, action, description, reason, match, examples } = entry;
      if (description !== void 0 && reason !== void 0 && match && examples) {
        own2.push({ id, enabled: enabled ?? true, action: action ?? "refuse", origin: layer, layer, description, reason, match, examples });
        continue;
      }
      for (const rule of own2.filter((one) => one.id === id)) {
        if (action !== void 0 && (!rule.enabled || action === "refuse" && rule.action === "ask")) Object.assign(rule, { enabled: true, action, layer });
        else if (enabled && !rule.enabled) Object.assign(rule, { enabled, layer });
      }
    }
  }
  return own2;
}
function guardTools(layers2) {
  const top = layers2.some(({ layer }) => layer === "lock") ? "lock" : "user";
  return layers2.flatMap(({ layer, settings }) => {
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
  hooksOk: "Changed hooks may run",
  model: "Model override prefix",
  effort: "Effort override prefix",
  vendor: "Vendor override prefix",
  risk: "Risk level prefix"
};
var word = (re, rule, description) => ruled(rule, pattern(re, description));
var examplesOf = (title, description) => named2(title, ownRule(`must be a list of 1 to ${OWN_EXAMPLES} examples`, {
  type: "array",
  minItems: 1,
  maxItems: OWN_EXAMPLES,
  items: ruled('must be a command of 1 to 1000 characters, or {"path": "<file>"} for a write of a file', { anyOf: [pattern(EXAMPLE, "A shell command."), { ...fields({ path: named2("File", pattern(EXAMPLE, "The file a session writes.")) }, "A write of a file."), required: ["path"] }] }),
  description
}));
var OWN_RULE_FORM = fields({
  enabled: named2("Rule is on", { ...bool("A rule that is off refuses nothing. Only the top level of the user config switches it off.", true), "x-on-only": true }),
  description: named2("What it is about", word(DESCRIPTION, "must be one line of 1 to 200 characters", 'What the rule is about, as a refusal names it: "a shell on the production database".')),
  match: named2("What it matches", ownRule(`must be a list of 1 to ${OWN_ENTRIES} entries`, { type: "array", minItems: 1, maxItems: OWN_ENTRIES, items: fields({
    command: named2("Command", word(OWN_COMMAND, "must be a program without its folder and its first words, one blank between two, without an option, at most 200 characters", 'The program and its first words, one glob for each: "terraform destroy". Further words may follow.')),
    option: named2("Option", word(OWN_OPTION, "must be one option, with = and a glob for its value where it has one, at most 200 characters", 'One option, with a glob for its value: "--force", "--host=*.prod.example.com".')),
    path: named2("File", word(OWN_PATH, "must be a path or a glob from the repository root, / or ~/, without a . or .. folder or a / at its end, at most 200 characters", 'A file a tool or a command writes, as a glob: "infra/**", "~/.aws/*", "/etc/hosts". Without a leading / or ~/ it starts at the repository root.'))
  }, "A call matches where it fits every field the entry names."), description: "What the rule matches: a call that fits one of the entries." })),
  action: named2("What the rule does", { enum: ["refuse", "ask"], default: "refuse", description: "refuse: the call does not run. ask: Claude Code asks you in its permission prompt; a session that cannot ask you, and every other agent, refuses the call." }),
  reason: named2("Your reason", word(REASON, REASON_RULE, "What the agent reads on a refusal: what to do instead.")),
  examples: named2("Examples", { ...fields({
    refused: examplesOf("Calls it refuses", 'Calls the rule matches: a shell command, or {"path": "<file>"} for a write of a file.'),
    passes: examplesOf("Calls it lets pass", "Calls close to these that the rule does not match.")
  }, "Calls the rule is tried on when the config is read. A config whose rule gets one wrong is refused."), required: ["refused", "passes"] })
}, "A rule of your own, by an id that starts with custom-.");
var inputsOf = (title, description) => named2(title, ruled(`must be a list of 1 to ${TOOL_INPUTS} input names, as path or files.path`, { type: "array", minItems: 1, maxItems: TOOL_INPUTS, items: pattern(TOOL_INPUT, 'The name of an input, a . before a field inside it: "files.path".'), description }));
var TOOL_FORM = fields({
  command: inputsOf("Command inputs", "The inputs that hold a shell command, judged as one of the shell tool. Several make up one command line, in their order."),
  folder: inputsOf("Folder inputs", "The inputs that hold the folder the command runs in. The first absolute one counts."),
  path: inputsOf("File inputs", "The inputs that hold a file or folder the tool writes, moves or removes, judged as a write of the file tool."),
  reads: named2("It only reads", bool("On: the tool changes nothing, so its calls pass. Only the top level of the user config sets it."))
}, "An MCP tool: the inputs the guard judges, or that it only reads.");
var BUILT_IN2 = /^(?!\/\/|custom-)/;
function ruleMap(builtIn, description) {
  const map = keyed(BUILT_IN2, builtIn, description);
  return { ...map, patternProperties: { ...map["patternProperties"], "^custom-": OWN_RULE_FORM } };
}
var guardForms = (d) => ({
  features: named2("Hooks and features", inCode("the layer that sets a feature decides", fields(Object.fromEntries(Object.entries(FEATURES).map(([name, f]) => [name, named2(FEATURE_TITLES[name], {
    ...bool(`The ${name} feature.`, f.default),
    "x-scopes": ["user", ..."userOnly" in f ? [] : ["owner", "local", ...f.model ? [] : ["project"]]],
    ...f.model || "userOnly" in f ? {} : { "x-on-only": true },
    ...GUARD_EFFECTS[`features.${name}`] ? { "x-effect": GUARD_EFFECTS[`features.${name}`] } : {}
  })])), "The hooks and features, each on or off."))),
  mode: named2("How sessions start", { enum: [...MODES2], default: d.mode, description: "How a session starts: here (you answer its questions) or away." }),
  labels: named2("Issue label names", fields(Object.fromEntries(LABEL_ROLES.map((r) => [r, named2(LABEL_TITLES[r], ruled(LABEL_RULE, { ...pattern(LABEL2, `The name of the ${r} label.`), default: d.labels[r] }))])), "The name of each label role, each unique, case aside; the user and local configs set them.")),
  guard: named2("Guard rules", fields({
    rules: named2("Guard rules by id", ruleMap(fields({
      enabled: named2("Rule is on", { ...bool("Off: the guard no longer refuses what this rule matches. Only the top level of the user config switches it off.", true), "x-on-only": true }),
      action: named2("What the rule does", { enum: [...RULE_ACTIONS], default: "refuse", description: "What the guard does with a call this rule matches. refuse: the call does not run. ask: Claude Code asks you in its permission prompt; a session that cannot ask you, and every other agent, refuses the call. allow: the call runs, and the action log names the rule. Only the top level of the user config sets allow. After it, a stricter action counts and a looser one changes nothing. A rule that a row of autonomy.actions decides takes no action here." }),
      reason: named2("Your reason", ruled(REASON_RULE, pattern(REASON, "What a refusal by this rule tells the agent as your reason, in place of the reason of the rule. Only the user config sets it.")))
    }, "A guard rule by its id, as cedarloom guard list prints it."), "What you change of the built-in guard rules, by id, and the rules you add, as custom-<name>. A locked rule takes no entry.")),
    tools: named2("MCP tools by name", keyed(TOOL_NAME, TOOL_FORM, "The MCP tools you tell the guard of, by the name of the tool or <server>/<tool>. Entries add up over the layers and with the built-in table, so none takes an input out of the guard's sight."))
  }, "What the guard refuses or asks about; features.guard switches the whole guard.")),
  dispatchWorkflows: named2("Workflows sessions may start", ruled("must be a list of workflow file names as snapshots.yml, without a folder", { type: "array", items: pattern(WORKFLOW_FILE, "A workflow file name, as snapshots.yml."), default: d.dispatchWorkflows, description: "The workflows the guard lets a session dispatch; they add up over the layers." }))
});
var overrideLabel = (o, name) => [...o.model, ...o.effort, ...o.vendor].some((prefix) => fold(name).startsWith(`${prefix}:`));
var riskLabel = (o, name) => o.risk.some((prefix) => fold(name).startsWith(`${prefix}:`));
var sessionRisks = (o) => o.risk.flatMap((prefix) => (`${prefix}:`.includes("::") ? ["critical"] : RISKS).map((risk) => `${prefix}:${risk}`));
var readyClass = (o, labels, added) => (o && labelRisk(labels, o.risk) && labelRisk([...labels, ...added], o.risk)) ?? "critical";
var ownerOnlyLabel = (o, name) => [...o.removalOk, ...o.planAccepted, ...o.uncapped, ...o.hooksOk].includes(name) || overrideLabel(o, name) || riskLabel(o, name) && !sessionRisks(o).includes(name);
function ownersOf(env2) {
  const doc = readJson(userFile(env2)) ?? {};
  const sections = [doc.labels, ...[...Object.values(doc.owners ?? {}), ...Object.values(doc.repos ?? {})].map((entry) => entry?.labels)];
  const names2 = (role) => [...new Set([LABELS[role], ...sections.map((l) => l?.[role])].filter((n) => typeof n === "string").map(fold))];
  return { removalOk: names2("removalOk"), planAccepted: names2("planAccepted"), uncapped: names2("uncapped"), hooksOk: names2("hooksOk"), ready: names2("ready"), model: names2("model"), effort: names2("effort"), vendor: [...names2("vendor"), VENDOR_YIELDS], risk: names2("risk") };
}
var OWNER_SETTINGS = ["guard", "rules", "autonomy", "merge", "mergeHours", "trustedAuthors", "reviewBots", "branchRules", "resumeOnReply", "stacks", "sensitivePaths", "generated", "ownerPaths", "dispatchWorkflows", "reviewFindings", "labels", "providers", "agents", "session", "extensions", "workerPermissionMode", "sandbox", "sandboxDomains", "sandboxNetwork", "sandboxRuntime", "terminalCommand", "workers", "notify", "caps", "usage", "watch", "path", "watched", "workMode", "whoseWork", "priority", "areas", "try", "features.guard", "features.rules", "features.kaizen", "features.cswap", "features.ponytail", "flow.gates", "flow.points", "flow.reviewCommand", "flow.triggers.pull-requests"];
var OWNER_PATHS = OWNER_SETTINGS.map((s) => s.split("."));
var ownerPathsOf = (path) => ["owners", "repos"].includes(path[0] ?? "") ? [...OWNER_PATHS, ...MACHINE_LIMITS.map((key) => [key])] : OWNER_PATHS;
function settingPath(path) {
  const rest = path[0] === "owners" ? path.slice(2) : path;
  if (rest[0] !== "repos") return rest;
  const at = rest.findIndex((part, i) => i > 0 && REPO_KEYS.includes(part));
  return at < 0 ? [] : rest.slice(at);
}
var startsWith = (path, prefix) => prefix.every((part, i) => path[i] === part);
var ownerPath = (path) => ownerPathsOf(path).some((p) => startsWith(settingPath(path), p));
var ownerSetting = (key) => ownerPath(key) || ownerPathsOf(key).some((p) => startsWith(p, settingPath(key)));

// node_modules/@cedarloom/config/src/settings-chat.mjs
var ACCOUNTS = { telegram: /^[1-9]\d{0,19}$/, discord: /^[1-9]\d{0,19}$/, slack: /^T[A-Z0-9]{2,20}:[UW][A-Z0-9]{2,20}$/ };
var CHAT_EFFECTS = { chat: ["security"] };
var resolveChat = ({ user }) => ({ chat: chatOf(user) });
var chatOf = (doc) => {
  const chat = isObject(doc) ? doc["chat"] : void 0;
  return Object.fromEntries((isObject(chat) ? entries(chat) : []).filter((e) => isObject(e[1]) && isSecret(e[1]["token"]) && ACCOUNTS[e[0]]?.test(String(e[1]["account"])) === true));
};
var service = (name, title, bot, token, rule, account) => named2(title, {
  ...fields({
    token: named2(`Token of the ${title} bot`, secretSchema(token)),
    account: named2(`Your ${title} account`, ruled(`must be ${rule}, which cedarloom chat connect ${name} writes`, pattern(ACCOUNTS[name], account)))
  }, `${bot} cedarloom chat connect ${name} sets it up.`),
  required: ["token", "account"]
});
var chatForms = () => ({
  chat: named2("Answers by message", fields({
    telegram: service("telegram", "Telegram", "Your Telegram bot.", "The token of your Telegram bot: a file that holds it or a command that prints it.", "the number of a Telegram account in quotes", "The number of the one account whose messages count."),
    discord: service("discord", "Discord", "Your Discord bot.", "The token of your Discord bot: a file that holds it or a command that prints it.", "the number of a Discord account in quotes", "The number of the one account whose messages count."),
    slack: service("slack", "Slack", "Your Slack app.", "The app-level token and the bot token of your Slack app: a file that holds both or a command that prints both.", '"<workspace ID>:<user ID>"', "The one user whose messages count, in the one workspace.")
  }, "Experimental. The messaging services in which you answer questions and file ideas."))
});

// node_modules/@cedarloom/config/src/settings-hooks.mjs
var PORT = { range: [1024, 65535], default: 8790 };
var HOOK_NAME = TRIGGER_NAME;
var HEADER = /^[A-Za-z][A-Za-z0-9-]{0,63}$/;
var FIELD = /^[\w-]{1,64}(?:\.[\w-]{1,64}){0,15}$/;
var HOOK_EFFECTS = { hooks: ["security"] };
function resolveHooks({ user }) {
  const set = user["hooks"];
  return { hooks: { port: set?.port ?? PORT.default, sources: Object.fromEntries(entries(set?.sources ?? {}).map(([name, source]) => [name, Object.fromEntries(entries(source))])) } };
}
var intakeText = (doc) => {
  const hooks = isObject(doc) ? doc["hooks"] : void 0, chat = chatOf(doc);
  const listens = isObject(hooks) && isObject(hooks["sources"]) && entries(hooks["sources"]).length > 0;
  return listens || entries(chat).length ? JSON.stringify([listens ? hooks : null, chat]) : "";
};
var FIELD_RULE = "must be the place of a field in the JSON body, its keys joined by dots, as data.event.title";
var field = (title, description) => named2(title, ruled(FIELD_RULE, pattern(FIELD, description)));
var header = (title, description) => named2(title, ruled("must be the name of a header", pattern(HEADER, description)));
var hookForms = (d) => ({
  hooks: named2("Tickets from alerts", fields({
    port: named2("Port for alerts", whole(PORT.range, "The port on 127.0.0.1 that takes deliveries, while a source is set.", d.hooks.port)),
    sources: named2("Senders of alerts", keyed(HOOK_NAME, ownRule("must be an object with exactly one of standard, hmac and token", {
      ...fields({
        repo: named2("Repository of its tickets", ruled("must be a repository as owner/repo", pattern(REPOSITORY, "The repository whose tickets its alerts become, as owner/repo."))),
        // One of these three, as fields beside the others, so the app's Settings page edits a sender as a row.
        standard: named2("Standard Webhooks", ruled("must be true", { enum: [true], description: "On: a delivery is signed as Standard Webhooks says." })),
        hmac: header("Header of the signature", "The header that holds the HMAC-SHA256 of the raw body in hex."),
        token: header("Header of the token", "The header that holds the secret itself."),
        secret: named2("Shared secret", ruled(SECRET_RULE, { type: "object", additionalProperties: false, minProperties: 1, maxProperties: 1, properties: {
          file: named2("File with the secret", pattern(ABSOLUTE, "The absolute path of a file only you can read.")),
          command: named2("Command that prints the secret", { type: "array", minItems: 1, prefixItems: [pattern(ABSOLUTE, "The absolute path of the program.")], items: strings, description: "A program and its arguments, run with no shell, that prints the secret." })
        }, description: "The secret shared with the sender: a file that holds it or a command that prints it." })),
        title: field("Field of the title", "Where the ticket's title stands in the JSON body."),
        link: field("Field of the link", "Where the alert's link stands in the JSON body."),
        alert: field("Field that names the alert", "What tells one alert from another in the JSON body; the link when unset, else the title.")
      }, "A sender of alerts."),
      required: ["repo", "secret", "title"],
      // Each choice forbids the other two. A oneOf says the same, but its validator holds an assignment nothing reads, which code scanning reports.
      anyOf: [
        { required: ["standard"], properties: { hmac: { not: {} }, token: { not: {} } } },
        { required: ["hmac"], properties: { standard: { not: {} }, token: { not: {} } } },
        { required: ["token"], properties: { standard: { not: {} }, hmac: { not: {} } } }
      ]
    }), "The senders of alerts, by name."))
  }, "Experimental. The services and scripts whose alerts the watcher files as tickets."))
});

// node_modules/@cedarloom/config/src/settings-merge.mjs
var REVIEW_FINDINGS = ["full", "summary"];
var DECISION_TARGETS = ["off", "repo"];
var DAYS_KEPT = 7;
var REVIEW_BOTS = ["coderabbitai[bot]"];
var RANGE5 = { daysKept: [0, 365] };
var DECISION_SOURCES = ["decisions.target"];
var REVIEW_BOT_SOURCES = ["reviewBots.logins"];
var MERGE_EFFECTS = {
  reviewSpecs: ["merging"],
  reviewFindings: ["security"],
  sensitivePaths: ["merging"],
  ownerPaths: ["security", "merging"],
  generated: ["merging"],
  trustedAuthors: ["security", "merging"],
  reviewBots: ["merging"],
  resumeOnReply: ["merging"],
  stacks: ["merging"]
};
function ownerPathErrors(section, layer) {
  const owned = section["ownerPaths"];
  if (layer !== "project" || !isObject(owned)) return [];
  return entries(owned).filter(([, lists]) => isObject(lists) && lists["allow"] !== void 0).map(([kind]) => `ownerPaths.${kind}.allow: a project config may only add to the block list; set allow in the user or local config`);
}
function resolveMerge({ found }) {
  return {
    reviewSpecs: lastOf(found, ["reviewSpecs"], ""),
    reviewFindings: lastOf(found, ["reviewFindings"], null),
    decisions: { target: lastOf(found, ["decisions", "target"], "off") },
    sensitivePaths: addedUp(found, ["sensitivePaths"]),
    ownerPaths: Object.fromEntries(OWNER_KIND_NAMES.map((kind) => [kind, { allow: addedUp(found, ["ownerPaths", kind, "allow"]), block: addedUp(found, ["ownerPaths", kind, "block"]) }])),
    generated: addedUp(found, ["generated"]),
    trustedAuthors: addedUp(found, ["trustedAuthors"]),
    reviewBots: { logins: valuesIn(found, ["reviewBots", "logins"]).length ? addedUp(found, ["reviewBots", "logins"]) : REVIEW_BOTS },
    daysKept: lastOf(found, ["daysKept"], DAYS_KEPT),
    resumeOnReply: lastOf(found, ["resumeOnReply"], true),
    stacks: lastOf(found, ["stacks"], true)
  };
}
var paths = (description, value) => ruled("must be a list of paths from the repository root, without a leading / or ./, . or .. segments or wildcards", { type: "array", items: pattern(PATH, "A path from the repository root."), default: value, description });
var logins = (description, value) => ruled("must be a list of non-empty strings", { type: "array", items: strings, default: value, description });
var KIND_TITLES = {
  ciPaths: "CI files",
  hookPaths: "Hooks and agent settings",
  gatePaths: "Merge gate and guard",
  trustPaths: "Access and config files",
  providerPaths: "Files that decide who is trusted",
  supplyChainPaths: "Update and release files"
};
var mergeForms = (d) => ({
  reviewSpecs: named2("Behavior specs folder", ruled("expected a repository-relative folder", pattern(PATH, "Folder of intended behavior specs for review."))),
  reviewFindings: named2("Detail in posted findings", { enum: [...REVIEW_FINDINGS], description: 'How the watcher posts the findings of its review follow-ups: "full", or "summary", which leaves out the details of security findings. Unset: summary on a public repository, full on a private one.' }),
  decisions: named2("Decision records", fields({
    target: named2("Where records go", { enum: [...DECISION_TARGETS], default: d.decisions.target, description: 'Where flow runs write numbered decision records: "off" (default) or "repo" (docs/decisions/).' })
  }, "Opt-in decision records for spec steps, critical runs and issue groups.")),
  sensitivePaths: named2("Paths only you merge", paths("Paths whose changes the watcher leaves to you by default, besides its built-in list; they add up over the layers.", d.sensitivePaths)),
  ownerPaths: named2("Protected path lists", fields(Object.fromEntries(OWNER_KIND_NAMES.map((kind) => [kind, named2(KIND_TITLES[kind], fields({
    allow: named2(`${KIND_TITLES[kind]}: no longer held`, paths(`Built-in ${kind} entries the watcher no longer holds, at or under each path; they add up over the layers. A project config may not set it.`, d.ownerPaths[kind].allow)),
    block: named2(`${KIND_TITLES[kind]}: more to hold`, paths(`Paths held as ${kind} besides the built-in ones; they add up over the layers, a project config's too.`, d.ownerPaths[kind].block))
  }, `The built-in owner-only list of the ${kind} kind (${OWNER_KINDS[kind].paths.length} paths, ${OWNER_KINDS[kind].names.length} names): the row autonomy.actions.${kind} decides it.`))])), "The allow and block lists of each kind of the built-in owner-only list.")),
  generated: named2("Files tools generate", ruled("must be a list of path globs from the repository root, such as **/*-snapshots/*.png, without a leading / or ./, a trailing / or . or .. segments", { type: "array", items: pattern(GLOB, "A path glob from the repository root: * and ? within a segment, ** across segments."), default: d.generated, description: "Path globs of generated files, besides the built-in lockfiles, *.generated.* files and screenshot folders: a conflict in these files alone starts a regenerate job instead of a worker; they add up over the layers." })),
  trustedAuthors: named2("Authors you trust", logins("Logins whose review text the watcher acts on and whose pull requests it may merge; they add up over the layers.", d.trustedAuthors)),
  reviewBots: named2("Review bots to follow", fields({
    logins: named2("Bot account names", logins("The review bots whose threads and texts the watcher's follow-ups fix; the lists the layers set add up in place of the default, and an empty one alone names no bot.", d.reviewBots.logins))
  }, "The review bots whose findings follow-ups fix.")),
  resumeOnReply: named2("Resume when you reply", bool("On lets your reply to a worker's question resume it.", d.resumeOnReply)),
  stacks: named2("Stack pull requests", bool("Off keeps the watcher from stacking pull requests here: an issue behind one with an open pull request waits for it to merge, and every pull request goes against the default branch.", d.stacks)),
  daysKept: named2("Days to keep worktrees", whole(RANGE5.daysKept, "The days the watcher keeps finished worktrees and their logs.", d.daysKept))
});

// node_modules/@cedarloom/config/src/settings-models.mjs
import { execFileSync as execFileSync3 } from "node:child_process";
import { homedir as homedir3 } from "node:os";
import { fileURLToPath } from "node:url";
var ownUrl2 = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/config/src/settings-models.mjs";
var defaultModel = (agent2) => `the ${AGENT_NAMES[agent2]} default model`;
var AGENT_RUN = fileURLToPath(new URL("../../hosts/src/agent/run.mjs", ownUrl2));
var MODEL_SERVER_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
function listedModels(name, env2, timeoutMs = 15e3) {
  const provider = agent(name);
  const file = provider.models && program(provider.program, env2["PATH"] ?? "");
  if (!file) return void 0;
  try {
    const parsed = JSON.parse(execFileSync3(process.execPath, [AGENT_RUN, "models", name, file], { env: env2, cwd: homedir3(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: timeoutMs, killSignal: "SIGKILL", windowsHide: true }));
    return Array.isArray(parsed) && parsed.length > 0 && parsed.every((m) => typeof m === "string" && m.length > 0) ? parsed : void 0;
  } catch {
    return void 0;
  }
}
function refuseUnlisted(found, defaults, lists, env2) {
  const unlisted = [];
  for (const { path, at, models: models2 } of found) {
    for (const [key, c] of candidatesOf(models2, at)) {
      if (!lists.has(c.agent)) lists.set(c.agent, listedModels(c.agent, env2));
      const known2 = lists.get(c.agent);
      if (known2 && known2.length > 0 && !known2.includes(c.model)) unlisted.push(`${path}: ${key}.model: ${AGENT_NAMES[c.agent]} lists no model ${c.model}`);
    }
  }
  const userFound = found.find(({ layer }) => layer === "user");
  const { agents, grades } = userFound?.settings ?? {};
  const table = gradeTable(defaults, grades);
  for (const agent2 of agents ?? []) {
    if (HOSTS[agent2].grade === "openModels") continue;
    for (const grade of GRADES) {
      if (!lists.has(agent2)) lists.set(agent2, listedModels(agent2, env2));
      const known2 = lists.get(agent2);
      const listForm = Array.isArray(table[agent2]?.[grade]);
      for (const [i, { model }] of rowsOf(table, agent2, grade).entries()) {
        if (known2 && known2.length > 0 && !known2.includes(model)) unlisted.push(`${userFound?.path}: grades.${agent2}.${grade}${listForm ? `[${i}]` : ""}.model: ${AGENT_NAMES[agent2]} lists no model ${model}; set that row in the user config`);
      }
    }
  }
  if (unlisted.length) throw new Refused(unlisted.join("\n"), "user");
}
function modelServerErrors(servers) {
  if (servers === void 0) return [];
  const found = [];
  if (!isObject(servers)) found.push("modelServers: must map an OpenCode provider id to a model server of an approved extension, <extension id>/<provider>");
  else for (const [id, ref] of entries(servers)) {
    if (!MODEL_SERVER_ID.test(id)) found.push(`modelServers: ${escaped(id.slice(0, 80))} is no OpenCode provider id`);
    else if (!isExtensionProvider(ref)) found.push(`modelServers.${id}: must be a model server of an approved extension, <extension id>/<provider>`);
  }
  return found;
}
function serverBuildErrors(models2, path, servers) {
  const build = isObject(models2) ? models2["build"] : void 0;
  if (!isObject(servers)) return [];
  const lists = isObject(build) ? RISKS.filter((risk) => !belowHigh(risk)).map((risk) => [`${path}.build.${risk}`, build[risk]]) : [[`${path}.build`, build]];
  return lists.flatMap(([at, list3]) => (Array.isArray(list3) ? list3 : []).flatMap((c, i) => {
    const id = isObject(c) && runsOpenModels(c["agent"]) && typeof c["model"] === "string" ? c["model"].split("/")[0] : "";
    return Object.hasOwn(servers, id) ? [`${at}[${i}]: runs on modelServers.${id}, and high and critical work never runs on a model server: list it in ${path}.build.low and ${path}.build.medium only`] : [];
  }));
}
var resolveModels = (user) => ({
  modelServers: Object.fromEntries(entries(user["modelServers"] ?? {}))
});
var modelForms = () => ({
  modelServers: named2("Extension model servers", inCode("a key that is no provider id is named by a text of its own", keyed(MODEL_SERVER_ID, pattern(EXTENSION_PROVIDER, "A model server of an approved extension, <extension id>/<provider>."), "The model servers of approved extensions by the OpenCode provider id whose candidates run on them: a low or medium job's candidate <provider id>/<model> starts its server.")))
});
var VENDOR_MODEL_NOT_LOW = `^(?!(?:.*-)?(?:[Mm][Ii][Nn][Ii][Mm][Aa][Ll]|[Ll][Oo][Ww])$)${VENDOR_MODEL.source.slice(1)}`;
function agentModelsOf(defaults, lists) {
  const gradeModels = (a) => [...new Set(GRADES.flatMap((g) => rowsOf(defaults, a, g).map((r) => r.model)))];
  const listed = (a, keep = () => true) => {
    const found = lists?.get(a)?.filter(keep);
    return found?.length ? [...new Set(found)] : gradeModels(a);
  };
  return {
    claude: { models: [...MODELS], efforts: [...EFFORTS] },
    codex: { models: listed("codex"), efforts: [...CODEX_EFFORTS], modelPattern: VENDOR_MODEL.source },
    antigravity: { models: listed("antigravity", (m) => !LOW.test(m)), efforts: [], modelPattern: VENDOR_MODEL_NOT_LOW },
    opencode: { models: [], efforts: null, modelPattern: OPENCODE_MODEL.source, effortPattern: VENDOR_MODEL_NOT_LOW },
    copilot: { models: gradeModels("copilot"), efforts: [...COPILOT_EFFORTS], modelPattern: VENDOR_MODEL.source }
  };
}

// node_modules/@cedarloom/config/src/settings-monitor.mjs
var SAMPLE = 20;
var BENCH_DEFAULTS = { suites: ["default"], k: 3, retainTrials: 100, regression: 20 };
var SUITE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
var MONITOR = { scripts: true, mishaps: true, context: true, issues: false, otel: false };
var AUTO_ACTIONS = ["score", "causes"];
var UNUSED_FENCE_DAYS = 30;
var RANGE6 = { unusedFenceDays: [1, 365], sample: [0, 100], benchK: [1, 99], retainTrials: [0, 1e3], tokens: [1, Number.MAX_SAFE_INTEGER], regression: [1, 1e3] };
var BENCH_SOURCES = ["bench.suites", "bench.k", "bench.maxTokens", "bench.retainTrials", "bench.regression"];
var MONITOR_SOURCES = Object.keys(MONITOR).map((k) => `monitor.${k}`);
var MONITOR_EFFECTS = { monitor: ["security"] };
var monitorDefaults = () => ({ ...MONITOR });
var TOKENS_RULE = "must be a whole number of tokens above 0";
var SCORERS = "must be a non-empty list of scorer names, each once";
var OFF = "must be a list of scorer names, each once";
function benchErrors(section, prefix, layer) {
  const { scoring, bench, kaizen } = section;
  const found = [];
  const userOnly2 = (value, key, why) => {
    if (value !== void 0 && layer !== "user") found.push(`${prefix}${key}: only the user config sets it: ${why}`);
  };
  if (isObject(scoring)) {
    found.push(...ownerOnly(scoring["sample"], `${prefix}scoring.sample`, layer === "project"));
    if (isStrings(scoring["scorers"]) && !once(scoring["scorers"])) found.push(`${prefix}scoring.scorers: ${SCORERS}`);
    found.push(...ownerOnly(scoring["off"], `${prefix}scoring.off`, layer === "project"));
    if (isStrings(scoring["off"]) && !once(scoring["off"])) found.push(`${prefix}scoring.off: ${OFF}`);
  }
  const hours = isObject(kaizen) && isObject(kaizen["auto"]) ? kaizen["auto"]["hours"] : void 0;
  if (typeof hours === "string" && HOURS.test(hours) && hours.slice(0, 5) === hours.slice(6)) found.push(`${prefix}kaizen.auto.hours: ${HOURS_RULE}`);
  if (isObject(bench) && layer !== "project") {
    userOnly2(bench["retainTrials"], "bench.retainTrials", "the bench stores worker transcripts there");
  }
  return found;
}
function resolveMonitor({ found, user }) {
  const scoring = { sample: lastOf(found, ["scoring", "sample"], SAMPLE), scorers: lastOf(found, ["scoring", "scorers"], null), off: lastOf(found, ["scoring", "off"], []) };
  const bench = { suites: lastOf(found, ["bench", "suites"], BENCH_DEFAULTS.suites), k: lastOf(found, ["bench", "k"], BENCH_DEFAULTS.k), maxTokens: lastOf(found, ["bench", "maxTokens"], null), retainTrials: lastOf(found, ["bench", "retainTrials"], BENCH_DEFAULTS.retainTrials), regression: lastOf(found, ["bench", "regression"], BENCH_DEFAULTS.regression) };
  const monitorSet = user["monitor"];
  const monitor = Object.fromEntries(Object.entries(MONITOR).map(([key, on]) => [key, monitorSet?.[key] ?? on]));
  const own2 = user["kaizen"];
  const auto = own2?.auto ? { tokensPerWeek: own2.auto.tokensPerWeek, actions: own2.auto.actions ?? [...AUTO_ACTIONS], repos: own2.auto.repos ?? null, hours: own2.auto.hours ?? null } : null;
  const kaizen = { unusedFenceDays: own2?.unusedFenceDays ?? UNUSED_FENCE_DAYS, auto };
  return { monitor, kaizen, scoring, bench };
}
var SWITCH_TITLES = {
  scripts: "Usage tracking scripts",
  mishaps: "Mishap line in sessions",
  context: "Context size measurement",
  issues: "Issues for health checks",
  otel: "Worker telemetry collection"
};
var monitorForms = (d) => ({
  monitor: named2("Usage and mishap monitoring", fields({
    folder: named2("Mishap log folder", inCode("mishap-folder.mjs reads and checks it alone, and no other key fails for it", pattern(ABSOLUTE, "The absolute path of the mishap log's folder."))),
    ...Object.fromEntries(Object.keys(MONITOR).map((k) => [k, named2(SWITCH_TITLES[k], bool(`The monitor's ${k} switch.`, d.monitor[k]))]))
  }, "The monitor's switches and the mishap log's folder.")),
  kaizen: named2("Kaizen", fields({
    unusedFenceDays: named2("Days until removal proposed", whole(RANGE6.unusedFenceDays, "The days a flow point step runs without a hold before kaizen.mjs --propose proposes its removal.", d.kaizen.unusedFenceDays)),
    auto: named2("Kaizen by itself", { ...fields({
      tokensPerWeek: named2("Weekly token limit", ruled(TOKENS_RULE, whole(RANGE6.tokens, "The tokens Kaizen may spend by itself in any 7 days; it stops there."))),
      actions: named2("Work it does", ruled("must be a non-empty list of score and causes, each once", { type: "array", items: { type: "string", enum: [...AUTO_ACTIONS] }, minItems: 1, maxItems: AUTO_ACTIONS.length, uniqueItems: true, default: [...AUTO_ACTIONS], description: "What it does: score grades finished tasks (with features.judge on), causes finds the causes of a project's failures (with features.kaizen on)." })),
      repos: named2("Repositories it works on", ruled("must be a non-empty list of owner/repo names, each once", { type: "array", items: pattern(REPOSITORY, "A repository as owner/repo."), minItems: 1, uniqueItems: true, description: "The repositories it works on; all when unset." })),
      hours: named2("Hours it runs in", ruled(HOURS_RULE, pattern(HOURS, "The hours it runs in, as HH:MM-HH:MM of this machine's time; any time when unset.")))
    }, "Lets the watcher do Kaizen's paid work by itself, within these rules; nothing runs without a click while it is unset. It never files an issue."), required: ["tokensPerWeek"] })
  }, "Kaizen's settings.")),
  scoring: named2("Job grading", fields({
    sample: named2("Share of jobs graded", whole(RANGE6.sample, "The percent of finished jobs the judge grades.", d.scoring.sample)),
    scorers: named2("Scorers to run", ruled(SCORERS, { type: "array", items: strings, minItems: 1, uniqueItems: true, description: "The rubric scorers the judge runs, by name; all of them when unset." })),
    off: named2("Scorers switched off", ruled(OFF, { type: "array", items: strings, uniqueItems: true, description: "The scorers that grade no job, by name. Only the user config sets it." }))
  }, "The judge's grading.")),
  bench: named2("Benchmark runs", fields({
    suites: named2("Test suites to run", ruled("must be a non-empty list of suite names, each once, of letters, digits, - and _", { type: "array", items: pattern(SUITE_NAME, "A suite name."), minItems: 1, uniqueItems: true, default: d.bench.suites, description: "The suites a bench run takes." })),
    k: named2("Runs per task", whole(RANGE6.benchK, "The runs per task and configuration.", d.bench.k)),
    maxTokens: named2("Token budget per run", ruled(TOKENS_RULE, whole(RANGE6.tokens, "The tokens one bench run may spend; no budget when unset."))),
    retainTrials: named2("Run transcripts to keep", whole(RANGE6.retainTrials, "The newest runs per suite whose diff, check output and secret-redacted transcript the bench keeps for diagnosis and cedarloom bench rescore; 0 keeps none. Only the user config sets it.", d.bench.retainTrials)),
    regression: named2("Regression threshold", whole(RANGE6.regression, "The percent a bench run may raise the tokens or cost per solved task over the previous run before it is a regression.", d.bench.regression))
  }, "What a bench run takes."))
});

// node_modules/@cedarloom/contracts/src/built-in.mjs
import { createHash as createHash2 } from "node:crypto";
import { readdirSync as readdirSync4, readFileSync as readFileSync5, realpathSync as realpathSync2 } from "node:fs";
import { dirname as dirname4, join as join8 } from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var BUILT_IN_EXTENSIONS = ["cswap", "ponytail"];
var isBuiltIn = (id) => BUILT_IN_EXTENSIONS.includes(id);

// node_modules/@cedarloom/contracts/src/schema.mjs
import { createRequire as createRequire2 } from "node:module";
var ownUrl3 = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/contracts/src/schema.mjs";
var MAX_SCHEMA_BYTES = 64 * 1024;
var load2 = createRequire2(ownUrl3);

// node_modules/@cedarloom/contracts/src/manifest.mjs
var FULL_SHA = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/;
var PROVIDER_CAPABILITIES = ["session", "notify", "accounts", "batch", "model"];
var VERSION = /^[\x21-\x7e]{1,64}$/;
var UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
var VIEW_KINDS = ["table", "list", "stat", "chart", "cards"];
var FLOW_POINTS = ["ready.before", "gate.before", "review.before", "review.findings", "pr.before", "followUp.redCi", "followUp.conflict", "merge.before"];
var REPO_SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
var MAX_WHEN_VALUES = 16;
var COLOR_TOKENS = [
  "page",
  "surface",
  "raised",
  "line",
  "control-line",
  "ink",
  "ink-2",
  "accent",
  "accent-hover",
  "accent-soft",
  "on-accent",
  "accent-node",
  "focus",
  "danger",
  "danger-text",
  "danger-fill",
  "warn-fill",
  "warn-line",
  "warn-text",
  "success",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "chart-6"
];
var SCHEMES = ["light", "dark"];
var NUMBER = String.raw`-?(?:\d*\.)?\d+`;
var PART = `${NUMBER}%?`;
var HUE = `${NUMBER}(?:deg)?`;
var inside2 = (...parts) => String.raw`\( *${parts.join(" +")}(?: */ *${PART})? *\)`;
var COLOR = new RegExp(`^(?:#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgb${inside2(PART, PART, PART)}|hsl${inside2(HUE, `${NUMBER}%`, `${NUMBER}%`)}|oklab${inside2(PART, PART, PART)}|oklch${inside2(PART, PART, HUE)})$`);
var UI_SLOTS = {
  "accounts.header": {
    viewKinds: ["stat"],
    rowKey: null,
    settings: true,
    whenKeys: ["provider", "agent", "vendor"],
    roles: []
  },
  "accounts.section": {
    viewKinds: ["table", "list", "stat", "chart", "cards"],
    rowKey: null,
    settings: true,
    whenKeys: ["provider", "agent", "vendor"],
    roles: []
  },
  "accounts.row": {
    viewKinds: [],
    rowKey: "id",
    settings: false,
    whenKeys: ["provider", "agent", "vendor"],
    roles: ["use", "turn-on", "turn-off", "set-limit", "reset-limit", "sign-in", "remove"]
  },
  "home.widgets": {
    viewKinds: ["table", "list", "stat", "chart", "cards"],
    rowKey: null,
    settings: false,
    whenKeys: [],
    roles: []
  },
  "projects.toolbar": {
    viewKinds: ["stat"],
    rowKey: null,
    settings: false,
    whenKeys: ["repo"],
    roles: []
  },
  "task.detail": {
    viewKinds: ["table", "list", "stat", "chart", "cards"],
    rowKey: null,
    settings: false,
    whenKeys: ["repo", "risk", "status"],
    roles: []
  },
  "settings.section": {
    viewKinds: ["table", "list", "stat", "chart", "cards"],
    rowKey: null,
    settings: true,
    whenKeys: ["repo"],
    roles: []
  }
};
var SLOT_IDS = Object.keys(UI_SLOTS);
var VIEW_SLOTS = SLOT_IDS.filter((s) => UI_SLOTS[s].viewKinds.length > 0);
var SETTING_SLOTS = SLOT_IDS.filter((s) => UI_SLOTS[s].settings);
var WHEN_VALUE_RULES = {
  provider: [(v) => NAME.test(v) || EXTENSION_PROVIDER.test(v), "must be a provider name or <extension>/<provider>"],
  agent: [(v) => NAME.test(v), "must be an agent name (1 to 64 lower-case letters, digits and hyphens)"],
  vendor: [(v) => NAME.test(v), "must be a vendor name (1 to 64 lower-case letters, digits and hyphens)"],
  repo: [(v) => REPO_SLUG.test(v) && !v.includes(".."), "must be an owner/repo slug"],
  risk: [(v) => RISKS.includes(v), `must be one of ${RISKS.join(", ")}`],
  status: [(v) => NAME.test(v), "must be a status name (1 to 64 lower-case letters, digits and hyphens)"]
};
var POINTS2 = {
  commands: ["description", "argv", "output"],
  views: ["kind", "command"],
  actions: ["description", "argv", "output"],
  settings: ["description", "schema"],
  providers: ["capability", "argv"],
  agentPlugins: ["path"],
  checks: ["points", "argv", "output"],
  flows: [],
  themes: ["title", "scheme", "colors"]
};
var REFRESH_MINUTES = [5, 1440];
var ACTION_TIMEOUT_SECONDS = [1, 3600];
var OPTIONAL_POINTS = {
  commands: ["repos"],
  views: ["slot", "refresh"],
  actions: ["view", "slot", "when", "input", "row", "role", "timeout", "reply"],
  settings: ["slot"]
};
var own = (o, key) => Object.hasOwn(o, key) ? o[key] : void 0;
var descriptionRule = (v) => typeof v === "string" && v.length > 0 && v.length <= 300 && v.trim().length > 0 && !UNSAFE_TEXT.test(v);
var inFolder2 = (v) => typeof v === "string" && v.length > 0 && !UNSAFE_TEXT.test(v) && !v.includes("\\") && !v.startsWith("/") && !/^[A-Za-z]:/.test(v) && !v.endsWith("/") && v.split("/").every((part) => part.length > 0 && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
var argvRule = (v) => Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === "string" && !s.includes("\0")) && inFolder2(v[0]);
var pointsRule = (v) => Array.isArray(v) && v.length > 0 && v.every((p) => typeof p === "string" && FLOW_POINTS.includes(p)) && new Set(v).size === v.length;
var validNames = (list3) => {
  const out = /* @__PURE__ */ new Set();
  if (!Array.isArray(list3)) return out;
  for (const entry of list3) {
    if (!isObject(entry)) continue;
    const name = own(entry, "name");
    if (typeof name === "string" && NAME.test(name)) out.add(name);
  }
  return out;
};
var tableViews = (manifest) => {
  const views = own(manifest, "views");
  return new Set(Array.isArray(views) ? views.flatMap((v) => isObject(v) && own(v, "kind") === "table" && typeof own(v, "name") === "string" ? [own(v, "name")] : []) : []);
};
var RULES4 = {
  description: [descriptionRule, "must be one non-blank line of 1 to 300 characters with no control or format characters"],
  argv: [argvRule, "must be a program in the extension folder (a relative path with no . or .. segment) and its arguments"],
  output: [isObject, "must be a JSON Schema object"],
  input: [isObject, "must be a JSON Schema object"],
  schema: [isObject, "must be a JSON Schema object"],
  kind: [(v) => typeof v === "string" && VIEW_KINDS.includes(v), `must be one of ${VIEW_KINDS.join(", ")}`],
  command: [(v, m) => typeof v === "string" && validNames(own(m, "commands")).has(v), "must name one of the extension's commands"],
  view: [(v, m) => typeof v === "string" && validNames(own(m, "views")).has(v), "must name one of the extension's views"],
  capability: [(v) => typeof v === "string" && PROVIDER_CAPABILITIES.includes(v), `must be one of ${PROVIDER_CAPABILITIES.join(", ")}`],
  path: [inFolder2, "must be a folder in the extension folder (a relative path with no . or .. segment)"],
  points: [pointsRule, `must be a non-empty list of unique flow point names (${FLOW_POINTS.join(", ")})`],
  title: [descriptionRule, "must be one non-blank line of 1 to 300 characters with no control or format characters"],
  scheme: [(v) => SCHEMES.includes(v), `must be ${SCHEMES.join(" or ")}`],
  colors: [isObject, "must be a JSON object of color tokens and their colors"],
  row: [(v, m, e) => descriptionRule(v) && tableViews(m).has(own(e, "view")), "must name a column of a table view: the action's view must be of kind table, and the column 1 to 300 characters with no control or format characters"]
};
var NAME_RULE = "must be 1 to 64 lower-case letters, digits and hyphens, starting with a letter and not ending with a hyphen";
var TOP_RULES = {
  schemaVersion: "must be 1",
  id: "must be 2 to 64 lower-case letters, digits and hyphens, starting with a letter, not ending with a hyphen, and neither a device name such as con nor builtin",
  version: "must be 1 to 64 non-whitespace printable ASCII characters",
  description: RULES4["description"][1]
};
var KEY_RULES = {
  "commands.repos": "must be true, or left out",
  "views.slot": `must be one of ${VIEW_SLOTS.join(", ")}`,
  "views.refresh": `must be a whole number of minutes from ${REFRESH_MINUTES[0]} to ${REFRESH_MINUTES[1]}`,
  "actions.slot": `must be one of ${SLOT_IDS.join(", ")}`,
  "actions.timeout": `must be a whole number of seconds from ${ACTION_TIMEOUT_SECONDS[0]} to ${ACTION_TIMEOUT_SECONDS[1]}`,
  "actions.reply": "must be a JSON Schema object",
  "settings.slot": `must be one of ${SETTING_SLOTS.join(", ")}`
};
var CONTRACT = {
  top: TOP_RULES,
  points: Object.fromEntries(Object.entries(POINTS2).map(([point, keys]) => [point, [
    { key: "name", required: true, rule: NAME_RULE },
    ...[...keys, ...OPTIONAL_POINTS[point] ?? []].map((key) => ({ key, required: keys.includes(key), rule: KEY_RULES[`${point}.${key}`] ?? RULES4[key]?.[1] ?? "" }))
  ]])),
  slots: UI_SLOTS,
  when: Object.fromEntries(Object.entries(WHEN_VALUE_RULES).map(([key, [, rule]]) => [key, rule])),
  maxWhenValues: MAX_WHEN_VALUES,
  viewKinds: VIEW_KINDS,
  flowPoints: FLOW_POINTS,
  refreshMinutes: REFRESH_MINUTES,
  timeoutSeconds: ACTION_TIMEOUT_SECONDS,
  schemes: SCHEMES,
  colorTokens: COLOR_TOKENS,
  color: COLOR,
  version: VERSION,
  repo: REPO_SLUG
};

// node_modules/@cedarloom/config/src/settings-providers.mjs
var PROVIDER_SOURCES = ["providers.repository", "providers.issues", "providers.issueMap"];
var PROVIDER_EFFECTS = { providers: ["security", "merging"], extensions: ["security"] };
var ISSUE_MAP = `must map tracker keys (a team or project key, as ENG, or a tracker path, as owner/repo) to { "issues": <issue provider>, "repo": <owner/repo> }, each repository once and never as a key; issues: one of ${names("issues").join(", ")}`;
function issueMapErrors(providers, prefix) {
  const map = isObject(providers) && isObject(providers["issueMap"]) ? entries(providers["issueMap"]) : [];
  const repos = map.flatMap(([, entry]) => isObject(entry) && typeof entry["repo"] === "string" ? [entry["repo"]] : []);
  return once(repos) && !map.some(([key]) => repos.some((repo) => sameRepo(repo, key))) ? [] : [`${prefix}providers.issueMap: ${ISSUE_MAP}`];
}
var outsideEntry = (source) => `{ "source": ${JSON.stringify(source)}, "commit": "<full commit id>" }`;
var ENTRY = `${BUILT_IN_EXTENSIONS.join(", ")} or ${outsideEntry("<git url>")}`;
var isSource = (value) => typeof value === "string" && value.length <= 1e3 && parseUrl(value) !== null;
function extensionsErrors(value, ignored) {
  if (value === void 0) return [];
  if (!Array.isArray(value)) return [`extensions: must be a list, each ${ENTRY}`];
  const seen = /* @__PURE__ */ new Set();
  return value.flatMap((entry, i) => {
    const at = `extensions[${i}]`;
    if (isSource(entry)) return [`${at}: a git URL alone names no version, write ${outsideEntry(entry)}`];
    if (!isObject(entry) && !(typeof entry === "string" && isBuiltIn(entry))) return [`${at}: must be ${ENTRY}`];
    const errors = [];
    let name = String(entry);
    if (isObject(entry)) {
      const { source, commit } = entry;
      errors.push(...unknownKeys(entry, at, ["source", "commit"], ignored));
      if (typeof commit !== "string" || !FULL_SHA.test(commit)) errors.push(`${at}.commit: must be a full commit id, 40 or 64 lowercase hex characters`);
      if (!isSource(source)) return [`${at}.source: must be a git URL`, ...errors];
      name = source;
    }
    const key = sourceKey(name);
    if (seen.has(key)) errors.push(`${at}: duplicate extension request ${shown(name)}`);
    seen.add(key);
    return errors;
  });
}
function resolveProviderSettings({ found, repoFile }) {
  const providers = Object.fromEntries(HOSTED.map((c) => [c, found.findLast(({ settings }) => isObject(settings["providers"]) && settings["providers"][c] !== void 0)?.settings["providers"]?.[c] ?? "github"]));
  return {
    providers,
    issueMap: Object.fromEntries(entries(found.findLast(({ settings }) => setsField(valueAt(settings, ["providers", "issueMap"])))?.settings["providers"]?.issueMap ?? {}).map(([key, entry]) => [key, { issues: entry.issues, repo: entry.repo }])),
    experimental: HOSTED.filter((c) => status(c, providers[c]).experimental),
    extensions: (repoFile?.settings["extensions"] ?? []).map((e) => typeof e === "string" ? e : { source: e.source, commit: e.commit })
  };
}
var HOST_TITLES = { repository: "Code host", issues: "Issue tracker" };
var providerForms = (d) => ({
  providers: named2("Code and issue hosts", fields({
    ...Object.fromEntries(HOSTED.map((c) => [c, named2(HOST_TITLES[c], { enum: [...names(c)], default: d.providers[c], description: `The ${c} provider.` })])),
    issueMap: named2("Outside issue trackers", ruled(ISSUE_MAP, keyed(TRACKER_KEY, { ...fields({ issues: named2("Tracker service", { enum: [...names("issues")], description: "The issue provider that serves the tracker." }), repo: named2("Repository that builds them", pattern(REPOSITORY, "The watched repository its issues build in, as owner/repo.")) }, "An outside tracker."), required: ["issues", "repo"] }, "Each key of an outside tracker (a team or project key, as ENG, or a tracker path) with its issue provider and the watched repository its issues build in, each repository once.")))
  }, "The repository and issue providers of the repository; the watcher starts no worker on one the guard does not cover."))
});

// node_modules/@cedarloom/config/src/settings-rules.mjs
import { readFileSync as readFileSync6, realpathSync as realpathSync3 } from "node:fs";
import { isAbsolute as isAbsolute2, join as join9, relative as relative3 } from "node:path";
var RULES_EFFECTS = { rules: ["security"] };
var rulesFolder = (env2) => join9(userFolder(env2), "rules");
function rulesErrors(rules, folder) {
  const bad = unknownKeys(rules, "rules", ["extra"]);
  if (bad.length || !isObject(rules)) return bad;
  const extra = rules["extra"];
  if (extra === void 0) return [];
  if (typeof extra !== "string" || !isAbsolute2(extra)) return ["rules.extra: must be the absolute path of a rules file"];
  return folder === void 0 || inFolder3(extra, folder) ? [] : [`rules.extra: must name a file in ${shown(folder)}`];
}
var inFolder3 = (file, folder) => {
  const below = relative3(folder, file);
  return below !== "" && !/^\.\.(?:[/\\]|$)/.test(below) && !isAbsolute2(below);
};
var rulesForms = () => ({
  rules: named2("Extra rules", inCode("a hook reads and checks it alone (organizationRules), and the platform says what an absolute path is", fields({ extra: named2("Rules file to add", pattern(ABSOLUTE, "The absolute path of a rules file in the folder rules of the CedarLoom config folder: in the user config the organization's, added to each session; in a repos section that repository's local one, added to its sessions alone.")) }, "The organization's or a repository's local rules.")))
});
var CONTEXT_CAP = 9500;
var ORGANIZATION_HEADING = "# Organization rules\n\n";
var LOCAL_HEADING = "# Local rules\n\n";
function userRulesDoc(user) {
  let raw2;
  try {
    raw2 = readFile(user);
  } catch (error) {
    if (codeOf(error) === "ENOENT") return void 0;
    return { error: error instanceof Refused ? error.message : `${shown(user)}: cannot be read: ${codeOf(error) ?? error.message}` };
  }
  try {
    return { doc: JSON.parse(raw2) };
  } catch {
    return { error: `${shown(user)}: not valid JSON, so its rules.extra cannot be read`, raw: raw2 };
  }
}
function rulesText(file, folder, room) {
  let text2;
  try {
    const real = realpathSync3(file);
    if (!inFolder3(real, realpathSync3(folder))) return { file, error: `${shown(file)}: is a link to a file outside ${shown(folder)}` };
    text2 = readFile(real);
  } catch (error) {
    return { file, error: error instanceof Refused ? error.message : `${shown(file)}: cannot be read: ${codeOf(error) ?? error.message}` };
  }
  const size = Buffer.byteLength(text2);
  if (size > room) return { file, bytes: size, room: 0, error: `${shown(file)}: has ${size} bytes, more than the ${room} the session context has room for beside the working rules` };
  return { file, text: text2, bytes: size, room: room - size };
}
function workingRulesSize() {
  try {
    const bytes = Buffer.byteLength(readFileSync6(RULES, "utf8"));
    return { bytes, room: CONTEXT_CAP - 1 - bytes };
  } catch {
    return {};
  }
}
var rulesRoom = () => workingRulesSize().room ?? CONTEXT_CAP - 1;
function organizationRules(env2 = process.env, user = userFile(env2)) {
  const read = userRulesDoc(user);
  if (!read) return void 0;
  if ("error" in read) {
    if (read.raw === void 0) return { file: user, error: read.error };
    const namesRules = /"rules"/.test(read.raw.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))));
    return namesRules ? { file: user, error: read.error } : void 0;
  }
  const rules = isObject(read.doc) ? read.doc["rules"] : void 0;
  if (rules === void 0) return void 0;
  const errors = rulesErrors(rules, rulesFolder(env2));
  if (errors.length) return { file: user, error: `${shown(user)}: ${errors.join("; ")}` };
  const file = rules.extra;
  return file === void 0 ? void 0 : rulesText(file, rulesFolder(env2), rulesRoom() - Buffer.byteLength(ORGANIZATION_HEADING));
}
function localRules(repo, env2 = process.env, user = userFile(env2)) {
  const read = userRulesDoc(user);
  if (!read || "error" in read || !isObject(read.doc) || !isObject(read.doc["repos"])) return void 0;
  const repos = read.doc["repos"];
  if (!Object.entries(repos).some(([k, entry2]) => !k.startsWith("//") && isObject(entry2) && entry2["rules"] !== void 0)) return void 0;
  let name;
  try {
    name = repo();
  } catch (error) {
    return { file: user, error: `the repository's origin could not be read, so its local rules file cannot be picked: ${error.message.split("\n")[0] ?? ""}` };
  }
  if (!name) return void 0;
  const key = Object.keys(repos).find((k) => !k.startsWith("//") && sameRepo(k, name));
  const entry = key === void 0 ? void 0 : repos[key];
  const rules = isObject(entry) ? entry["rules"] : void 0;
  if (rules === void 0) return void 0;
  const at = `repos[${JSON.stringify(key)}]`;
  const errors = rulesErrors(rules, rulesFolder(env2));
  if (errors.length) return { file: user, error: `${shown(user)}: ${errors.map((e) => `${at}.${e}`).join("; ")}` };
  const file = rules.extra;
  if (file === void 0) return void 0;
  const org = organizationRules(env2, user);
  const used = org && "text" in org ? Buffer.byteLength(ORGANIZATION_HEADING) + Buffer.byteLength(org.text) + 1 : 0;
  return rulesText(file, rulesFolder(env2), rulesRoom() - used - Buffer.byteLength(LOCAL_HEADING));
}
function instructionLayers(features, env2, repo, user) {
  if (!features.rules) return [];
  const extra = [["organization", organizationRules(env2, user)], ["local", localRules(() => repo, env2, user)]].flatMap(([name, layer]) => {
    if (!layer) return [];
    const { file, bytes, room } = layer;
    return [{ name, file, ...bytes === void 0 || room === void 0 ? {} : { bytes, room }, ..."error" in layer ? { error: layer.error } : {} }];
  });
  return [{ name: "working rules", file: RULES, ...workingRulesSize() }, ...extra];
}

// node_modules/@cedarloom/config/src/settings-watch.mjs
import { isAbsolute as isAbsolute3 } from "node:path";

// node_modules/@cedarloom/shared/src/log.mjs
import { copyFileSync, readdirSync as readdirSync5, readFileSync as readFileSync7, statSync as statSync3, truncateSync, unlinkSync } from "node:fs";
import { join as join10 } from "node:path";
var LEVELS = ["off", "error", "warn", "info", "debug"];

// node_modules/@cedarloom/shared/src/metrics.mjs
var METRICS = ["tokens", "outputTokens", "minutes"];
var CAPS = { tokens: true, outputTokens: false, minutes: true };
var WAIT_HOURS2 = 24;
var NAMES = { tokens: "tokens", outputTokens: "output tokens", minutes: "active minutes" };
var PART2 = `[0-9]+ of [0-9]+ (${Object.values(NAMES).join("|")})`;
var METER_LINE = `Used so far: ${PART2}(, ${PART2})*`;

// node_modules/@cedarloom/config/src/settings-watch.mjs
var CLEANUP_TIME = "03:00";
var LOG_DAYS = 90;
var LOG_LEVEL = "info";
var SESSION_HOURS = 2;
var APP_THRESHOLDS = { stalePollMinutes: 10, failedTaskHours: 24, usageNearPoints: 5, stuckMinutes: 30 };
var APP_KEYS = Object.keys(APP_THRESHOLDS);
var MAX_WORKERS = 128;
var MAX_OPEN = 1e3;
var NEEDS_OWNER_MAX = 10;
var RANGE7 = { hours: [1, 168], logDays: [7, 365], failedHours: [1, 8760], nearPoints: [1, 99], positive: [1, Number.MAX_SAFE_INTEGER] };
var TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
var LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
var WATCH_EFFECTS = { mergeHours: ["merging"], path: ["security"], try: ["security"], watched: ["security", "merging"], workMode: ["security", "merging"], whoseWork: ["security", "merging"] };
function repoKeyErrors(repos, path, value) {
  if (!isObject(repos)) return [`${path}: must be an object`];
  const found = [];
  const seen = /* @__PURE__ */ new Map();
  for (const [name, entry] of entries(repos)) {
    const at = `${path}[${JSON.stringify(shown(name))}]`;
    if (!REPO_NAME.test(name)) {
      found.push(`${at}: must name a repository as owner/repo, without .git`);
      continue;
    }
    const twin = seen.get(name.toLowerCase());
    if (twin !== void 0) found.push(`${at}: names the same repository as ${path}[${JSON.stringify(twin)}]`);
    seen.set(name.toLowerCase(), name);
    found.push(...value(entry, at, name));
  }
  return found;
}
var AREA = /^(?![Ss][Hh][Aa][Rr][Ee][Dd]$)[A-Za-z0-9][A-Za-z0-9_-]{0,49}$/;
function areaErrors(areas, path) {
  if (!isObject(areas)) return [`${path}: must be an object of areas, each a list of path globs`];
  return entries(areas).flatMap(([name, area]) => {
    const at = `${path}[${JSON.stringify(shown(name))}]`;
    if (!AREA.test(name)) return [`${at}: must be a name of 1 to 50 letters, digits, - and _ that starts with a letter or digit, other than ${SHARED}, which holds the paths outside every area`];
    const bad = Array.isArray(area) ? [] : unknownKeys(area, at, ["paths", "maxWorkers", "maxOpenPullRequests"]);
    if (bad.length) return bad;
    const paths2 = Array.isArray(area) ? area : area["paths"];
    return [
      ...isStrings(paths2) && paths2.length && paths2.every((g) => GLOB.test(g)) ? [] : [`${at}${Array.isArray(area) ? "" : ".paths"}: must be a list of path globs from the repository root, such as apps/web/**, without a leading / or ./, a trailing / or . or .. segments`],
      ...isObject(area) ? formErrors("areas", AREA_LIMITS, Object.fromEntries(Object.entries(area).filter(([key]) => key !== "paths")), at) : []
    ];
  });
}
function entryErrors(entry, path, key, doc) {
  const read = Object.fromEntries(entries(entry).filter(([k]) => ENTRY_KEYS.includes(k) && (key === "repos" || OWNER_KEYS.includes(k))));
  const { session, path: clone, areas } = read, box = doc["sandbox"];
  const why = typeof box === "string" && refusal("sandbox", box) === null && session !== void 0 && refusal("session", session) === null ? sandboxSessionWhy(box, String(session)) : null;
  return [
    ...key === "owners" ? formErrors("ownerEntry", OWNER_ENTRY, read, path) : formErrors("repoEntry", REPO_ENTRY, read, path),
    ...autonomyErrors(read["autonomy"], `${path}.autonomy`, "entry", ownLevels(doc)),
    ...why ? [`sandbox: ${why}, and ${path}.session is ${shown(String(session))}`] : [],
    ...clone !== void 0 && !(typeof clone === "string" && isAbsolute3(clone)) ? [`${path}.path: must be the absolute path of the repository's clone`] : [],
    ...areas !== void 0 ? areaErrors(areas, `${path}.areas`) : []
  ];
}
var WINDOW = "must be false or a window of local time as HH:MM-HH:MM, its start and end different";
var mergeHoursErrors = (hours) => typeof hours === "string" && HOURS.test(hours) && hours.slice(0, 5) === hours.slice(6) ? [`mergeHours: ${WINDOW}`] : [];
function resolveWatch({ user, repo, repoFile }) {
  const given = user["watch"] ?? {};
  const set = entriesIn(user);
  const read = (entry) => Object.fromEntries(Object.entries(entry).filter(([key]) => ENTRY_KEYS.includes(key)));
  const owners = Object.fromEntries(Object.entries(set.owners).filter(([, entry]) => watchesOwner(entry)).map(([login, entry]) => [login, read(entry)]));
  const repos = Object.fromEntries(Object.entries(set.repos).map(([name, entry]) => [name, read(entry)]).filter(([name, entry]) => Object.keys(entry).length > 0 && (watchesRepo(entry) || ownerOf({ owners, repos: {} }, name) !== void 0)));
  const hostOpen = user["maxOpenPullRequests"] ?? HOST_OPEN;
  const lowered = repoFile?.settings["limits"];
  const limits = repo ? limitsOf(set, repo, hostOpen).repo : null;
  const limitSources = limits && repo ? ["maxWorkers", "maxOpenPullRequests"].map((key) => {
    const value = lowered?.[key], own2 = limits[key];
    if (value !== void 0 && (own2 === "auto" || value <= own2)) {
      limits[key] = value;
      return [`limits.${key}`, "project"];
    }
    return [`limits.${key}`, entryOf(set, repo)?.[key] !== void 0 ? "local" : key === "maxOpenPullRequests" && user[key] !== void 0 ? "user" : "default"];
  }) : [];
  const machineSources = MACHINE_LIMITS.map((key) => [key, user[key] === void 0 ? "default" : "user"]);
  return {
    settings: {
      caps: { ...Object.fromEntries(METRICS.map((m) => [m, user["caps"]?.[m] ?? CAPS[m]])), waits: user["caps"]?.waits ?? WAIT_HOURS2, progress: user["caps"]?.progress ?? true },
      maxWorkers: user["maxWorkers"] ?? "auto",
      maxOpenPullRequests: hostOpen,
      maxNeedsOwner: user["maxNeedsOwner"] ?? NEEDS_OWNER_MAX,
      maxTokensPerWeek: user["maxTokensPerWeek"] ?? false,
      mergeHours: user["mergeHours"] ?? false,
      sessionHours: user["sessionHours"] ?? SESSION_HOURS,
      app: Object.fromEntries(APP_KEYS.map((key) => [key, user["app"]?.[key] ?? APP_THRESHOLDS[key]])),
      priority: repoFile?.settings["priority"] ?? null,
      workMode: repo ? modeOf(set, repo) : null,
      limits,
      owners,
      repos,
      watch: { cleanupTime: given.cleanupTime ?? CLEANUP_TIME, logLevel: given.logLevel ?? LOG_LEVEL, logDays: given.logDays ?? LOG_DAYS }
    },
    sources: [...limitSources, ...machineSources, ["priority", repoFile?.settings["priority"] === void 0 ? "default" : "project"]]
  };
}
var workersForm = (description) => ruled(`must be "auto" or a whole number from 1 to ${MAX_WORKERS}`, { anyOf: [{ const: "auto" }, whole([1, MAX_WORKERS], "Workers")], default: "auto", description });
var weekForm = (where) => named2("Weekly token limit", ruled("must be false or a whole number of tokens of 1 or more", { anyOf: [{ const: false }, whole(RANGE7.positive, "Tokens")], default: false, description: `The tokens used ${where} in any 7 days, weighed by price, at which no new work starts there; a red default branch and security alerts are still fixed. Off: no limit.` }));
var LIMIT_FORMS = { maxWorkers: named2("Most workers at once", workersForm("The most workers the watcher runs at once there. auto: no limit of its own, this machine's decides.")), maxOpenPullRequests: named2("Most open pull requests", whole([1, MAX_OPEN], "The most open pull requests there at which the watcher still starts a build; without it, this machine's maxOpenPullRequests holds.")) };
var AREA_LIMITS = fields(LIMIT_FORMS, "The watcher's limits of an area.");
var LIMITS2 = fields({ ...LIMIT_FORMS, maxWorkers: named2("Most workers at once", whole([1, MAX_WORKERS], "The most workers the watcher runs at once there.")) }, "The watcher's limits of a repository.");
var OWNER_FORMS = {
  workMode: named2("What the watcher does", ruled(`must be one of ${MODES.join(", ")}; to rewrite the words of an earlier form, with a backup: ${MIGRATE}`, { enum: [...MODES], description: "Set, the watcher polls it, an owner's with each of its repositories. What it does there: off, it is shown, nothing starts or merges, and a running agent finishes its task; maintain, only open pull requests and a red default branch are worked on, merged where the level of autonomy allows it, security alerts fixed only with the trigger alerts, and issues with the refine label refined; active, everything, new issues included. A repository's own beats its owner's; maintain where neither sets one." })),
  whoseWork: named2("Whose work it takes", { enum: [...WHOSE_WORK], description: "Whose work the watcher takes there, and your lists show: all, everyone's; mine, the issues assigned to its login and the pull requests of its login or its GitHub App; mine-and-shared, also the ready issues assigned to nobody and the work for the whole repository, such as a red default branch. A repository's own beats its owner's; all where neither sets one." }),
  priority: named2("Start priority", { enum: [...PRIORITY], description: "Its priority in the watcher's start order." }),
  autonomy: entryAutonomy(),
  session: named2("Where sessions run", SESSION_FORM),
  ...LIMIT_FORMS,
  maxTokensPerWeek: weekForm("there")
};
var AREA_PATHS = { type: "array", minItems: 1, items: { type: "string", pattern: GLOB.source }, description: "Path globs from the repository root, such as apps/web/**." };
var REPO_FORMS = {
  path: named2("Local clone folder", inCode("the platform says what an absolute path is", pattern(ABSOLUTE, "The absolute path of the repository's clone, which has the watcher poll it too."))),
  watched: named2("Watched", bool("false leaves the repository alone, whatever its owner's entry says: the watcher does not poll it, and no list shows it.", true)),
  ...OWNER_FORMS,
  areas: named2("Code areas", inCode("an area is a list or an object, and its text names which", keyed(AREA, { anyOf: [AREA_PATHS, { ...fields({ paths: named2("Paths", AREA_PATHS), ...LIMIT_FORMS }, "An area with limits of its own."), required: ["paths"] }] }, "Areas of the repository, each a list of path globs or { paths, maxWorkers, maxOpenPullRequests }."))),
  try: named2("Commands to try a pull request", ruled("must be a list of 1 or more commands, each a list of a program and its arguments", { type: "array", minItems: 1, items: { type: "array", minItems: 1, items: { type: "string", minLength: 1 }, description: "A program and its arguments, run without a shell." }, description: "The commands cedarloom try runs a pull request with on this machine, in their order, outside any sandbox; the last one may keep running. {port} becomes a free port, whose page opens once it answers." }))
};
var OWNER_ENTRY = fields(OWNER_FORMS, "What the watcher reads of an owner's entry.");
var REPO_ENTRY = fields(REPO_FORMS, "What the watcher reads of a repository's entry.");
var ENTRY_FORMS = { owners: OWNER_FORMS, repos: REPO_FORMS };
var ENTRY_PARTS = { ownerEntry: OWNER_ENTRY, repoEntry: REPO_ENTRY, areas: AREA_LIMITS };
var POSITIVE = "must be a whole number of 1 or more";
var CAP_TITLES = { tokens: "Stop at token cap", outputTokens: "Stop at output cap", minutes: "Stop at time cap" };
function watchForms(d) {
  return {
    caps: named2("Usage caps per job", fields({
      ...Object.fromEntries(METRICS.map((m) => [m, named2(CAP_TITLES[m], bool(`On stops a job at its ${m} cap.`, d.caps[m]))])),
      waits: named2("Longest wait per job", ruled(`must be false or a whole number of hours from ${RANGE7.hours[0]} to ${RANGE7.hours[1]}`, { anyOf: [{ const: false }, whole(RANGE7.hours, "Hours")], default: d.caps.waits, description: "The hours of waits after which the watcher sets a job aside; off: never." })),
      progress: named2("Stop stalled workers", bool("On stops a worker that makes no progress.", d.caps.progress))
    }, "The usage caps that stop a job.")),
    maxWorkers: named2("Most workers at once", workersForm("The most workers the watcher runs at once on this machine.")),
    maxOpenPullRequests: named2("Most open pull requests", whole([1, MAX_OPEN], "The most open pull requests on this machine at which the watcher still starts a build.", d.maxOpenPullRequests)),
    maxNeedsOwner: named2("Most waiting on you", whole([1, MAX_OPEN], "The open pull requests of the watcher's workers with the needs-human label at which no ready issue starts.", d.maxNeedsOwner)),
    maxTokensPerWeek: weekForm("on this machine"),
    mergeHours: named2("Hours for merging", ruled(WINDOW, { anyOf: [{ const: false }, pattern(HOURS, "The window, HH:MM-HH:MM.")], default: d.mergeHours, description: "The daily window of local time, HH:MM-HH:MM, in which a pull request of merge grade medium merges; an end before the start runs across midnight. Off: at any hour." })),
    sessionHours: named2("Hours before releasing claims", whole(RANGE7.hours, "The hours a pull request with cl:session and no worker, or an issue claim without a heartbeat, keeps the label.", d.sessionHours)),
    watch: named2("Watcher and its logs", fields({
      cleanupTime: named2("Daily cleanup time", ruled("must be a time of day as HH:MM, 00:00 to 23:59", { ...pattern(TIME_OF_DAY, "The daily cleanup's time, HH:MM."), default: d.watch.cleanupTime })),
      logLevel: named2("Log detail", { enum: [...LEVELS], default: d.watch.logLevel, description: "The watcher's log level." }),
      logDays: named2("Days to keep logs", whole(RANGE7.logDays, "The days the watcher keeps its log and task records.", d.watch.logDays))
    }, "When the watcher cleans up and how it logs.")),
    app: named2("Home page warnings", fields({
      stalePollMinutes: named2("Minutes until watcher red", ruled(POSITIVE, whole(RANGE7.positive, "The minutes without a sign of life from the watcher after which Home marks it red.", d.app.stalePollMinutes))),
      failedTaskHours: named2("Hours failures stay red", ruled(`${wholeRule(RANGE7.failedHours)}, as the watcher keeps its task records for a year at most`, whole(RANGE7.failedHours, "The hours within which Home marks a task that gave up red, a year at most.", d.app.failedTaskHours))),
      usageNearPoints: named2("Warn this close to a limit", ruled(`${wholeRule(RANGE7.nearPoints)}: from 100 on, every account shows amber at any use`, whole(RANGE7.nearPoints, "The points below its usage line within which Home marks an account amber.", d.app.usageNearPoints))),
      stuckMinutes: named2("Minutes until a task is stuck", ruled(POSITIVE, whole(RANGE7.positive, "The minutes without output from its agent after which the app calls a running task stuck.", d.app.stuckMinutes)))
    }, "The thresholds of the app's Home.")),
    priority: named2("Start priority", { enum: [...PRIORITY] }),
    limits: named2("Watcher limits", LIMITS2)
  };
}

// node_modules/@cedarloom/config/src/forms.mjs
var settingForms = (d, shipped) => ({
  ...roleForms(d, shipped),
  ...guardForms(d),
  ...monitorForms(d),
  ...mergeForms(d),
  ...branchRuleForms(),
  ...flowForms(d),
  ...providerForms(d),
  ...alertForms(d),
  ...hookForms(d),
  ...chatForms(),
  ...accountForms(),
  ...rulesForms(),
  ...sessionForms(d),
  ...watchForms(d),
  ...modelForms(),
  ...actionForms()
});
var NONE = new Proxy({}, { get: () => NONE });
var checked;
var checkedForms = () => checked ??= {
  ...Object.fromEntries(Object.entries(settingForms(NONE, {})).filter(([, form]) => !(IN_CODE in form))),
  ...ENTRY_PARTS,
  "flow.select": SELECT_SCHEMA,
  "flow.triggers": TRIGGER
};

// node_modules/@cedarloom/config/src/layers.mjs
var ownUrl4 = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/config/src/layers.mjs";
var DEFAULTS = fileURLToPath3(new URL("models.json", ownUrl4));
var formsErrors = (section, prefix, keys, ignored) => keys.flatMap((key) => {
  const form = section[key] === void 0 ? void 0 : checkedForms()[key];
  return form ? formErrors(key, form, section[key], `${prefix}${key}`, { ignored }) : [];
});
var switchErrors = (section, layer) => (layer === "project" ? OFF_ONLY : []).filter((key) => valueAt(section, key.split(".")) === true).map((key) => `${key}: a project config may only switch it off; switch it on in the user or local config`);
function settingErrors(section, prefix, layer, ignored, before = []) {
  const refused = layer === "project" ? NOT_PROJECT.filter((key) => section[key] !== void 0) : [];
  const unfit = formsErrors(ignored ? { ...section, guard: knownRules(section["guard"]) } : section, prefix, layer === "project" ? PROJECT_KEYS : REPO_SETTINGS, ignored);
  return [
    ...featureErrors(section, prefix, layer, ignored),
    ...guardRuleErrors(section["guard"], prefix, layer, ignored, layer === "project" ? [] : before.flatMap(({ guard }) => ownIds(guard))),
    ...guardToolErrors(section["guard"], prefix, layer),
    ...ownerPathErrors(section, layer),
    ...branchRuleErrors(section["branchRules"], prefix, layer),
    ...section["flow"] === void 0 ? [] : flowErrors(section["flow"], `${prefix}flow`, layer, ignored, before),
    ...issueMapErrors(section["providers"], prefix),
    ...switchErrors(section, layer),
    ...layer === "project" ? [] : labelErrors(section["labels"], prefix),
    ...benchErrors(section, prefix, layer),
    ...refused.map((key) => `${key}: ${USER_ONLY.includes(key) ? "user-only, set it in the user config" : ENTRY_KEYS.includes(key) ? "only the repository's entry in repos of the user config may set it" : "set it in the user or local config"}`),
    // Last, so a key the layer may not set is named as such before what its value lacks.
    ...unfit
  ];
}
var mergeKeyError = (places2, fix = MIGRATE) => places2.length ? `${places2.join(", ")}: no setting: the row autonomy.actions.merge alone decides what merges by itself; to keep what merges now: ${fix}` : null;
var placedError = (watch) => {
  const held3 = isObject(watch) ? PLACED2.filter((key) => watch[key] !== void 0).map((key) => `watch.${key}`) : [];
  return held3.length ? `${held3.join(", ")}: no setting: each project has one place, its entry of owners or repos; to move it there, with a backup and the same settings in force: ${MIGRATE}` : null;
};
var mergeKeys = (doc) => [
  ...doc["merge"] === void 0 ? [] : ["merge"],
  ...["owners", "repos"].flatMap((key) => (isObject(doc[key]) ? entries(doc[key]) : []).flatMap(([name, entry]) => isObject(entry) && entry["merge"] !== void 0 ? [`${key}[${JSON.stringify(shown(name))}].merge`] : []))
];
function userErrors(given, rulesIn) {
  if (!isObject(given)) return ["must be a JSON object"];
  const doc = isObject(given["watch"]) ? { ...given, watch: Object.fromEntries(Object.entries(given["watch"]).filter(([key]) => !PLACED2.includes(key))) } : given;
  const errors = [
    ...[placedError(given["watch"]), mergeKeyError(mergeKeys(doc))].filter((e) => e !== null),
    ...entries(doc).filter(([k]) => k !== "merge" && !USER_KEYS.includes(k)).map(([k]) => `${shown(k)}: unknown key, expected one of ${USER_KEYS.join(", ")}`),
    ...doc["models"] === void 0 ? [] : modelErrors(doc["models"], "models"),
    ...doc["grades"] === void 0 ? [] : gradeErrors(doc["grades"], "grades"),
    ...doc["agents"] === void 0 ? [] : agentsErrors(doc["agents"], "agents"),
    ...settingErrors(doc, "", "user"),
    ...formsErrors(doc, "", USER_KEYS.filter((key) => !REPO_SETTINGS.includes(key))),
    ...doc["rules"] === void 0 ? [] : rulesErrors(doc["rules"], rulesIn),
    ...mergeHoursErrors(doc["mergeHours"]),
    ...sandboxErrors(doc),
    ...autonomyErrors(doc["autonomy"], "autonomy", "user", ownLevels(doc)),
    ...modelServerErrors(doc["modelServers"]),
    ...serverBuildErrors(doc["models"], "models", doc["modelServers"]),
    ...doc["owners"] === void 0 ? [] : ownerKeyErrors(doc["owners"], (entry, at) => sectionErrors(entry, at, "owner", doc, [doc])),
    ...doc["repos"] === void 0 ? [] : repoKeyErrors(doc["repos"], "repos", (entry, at, name) => sectionErrors(entry, at, "local", doc, [doc, ownerSection(doc["owners"], name)?.[1]].filter(isObject), rulesIn))
  ];
  if (!errors.some((e) => /^(autonomy|watch|(owners|repos)\[.*\]\.autonomy)/.test(e))) errors.push(...rowRefusals(doc));
  return errors.length ? errors : ownExampleErrors([["", doc], ...["owners", "repos"].flatMap((key) => isObject(doc[key]) ? entries(doc[key]).map(([name, entry]) => [`${key}[${JSON.stringify(shown(name))}].`, entry]) : [])]);
}
var ownerSection = (owners, repo) => isObject(owners) ? entries(owners).find(([login]) => login.toLowerCase() === repo?.split("/")[0].toLowerCase()) : void 0;
function sectionErrors(entry, at, layer, doc, before, rulesIn) {
  const bad = unknownKeys(isObject(entry) ? Object.fromEntries(entries(entry).filter(([k]) => k !== "merge")) : entry, at, layer === "owner" ? OWNER_KEYS : REPO_KEYS);
  if (bad.length || !isObject(entry)) return bad;
  return [...entry["models"] !== void 0 ? modelErrors(entry["models"], `${at}.models`) : [], ...serverBuildErrors(entry["models"], `${at}.models`, doc["modelServers"]), ...entry["rules"] !== void 0 ? rulesErrors(entry["rules"], rulesIn).map((e) => `${at}.${e}`) : [], ...settingErrors(entry, `${at}.`, layer, void 0, before), ...entryErrors(entry, at, layer === "owner" ? "owners" : "repos", doc)];
}
function ownerKeyErrors(owners, value) {
  if (!isObject(owners)) return ["owners: must be an object"];
  const seen = /* @__PURE__ */ new Map();
  return entries(owners).flatMap(([login, entry]) => {
    const at = `owners[${JSON.stringify(shown(login))}]`;
    if (!LOGIN.test(login)) return [`${at}: must name a GitHub user or organization login`];
    const twin = seen.get(login.toLowerCase());
    seen.set(login.toLowerCase(), login);
    return [...twin === void 0 ? [] : [`${at}: names the same owner as owners[${JSON.stringify(twin)}]`], ...value(entry, at)];
  });
}
function projectErrors(doc, ignored, before) {
  for (const [k] of entries(doc)) if (k !== "merge" && !PROJECT_KEYS.includes(k) && !USER_KEYS.includes(k)) ignored.push(shown(k));
  const userOnly2 = USER_KEYS.filter((k) => doc[k] !== void 0 && !PROJECT_KEYS.includes(k) && !NOT_PROJECT.includes(k)).map((k) => `${k}: user config only, set it there`);
  const held3 = mergeKeyError(doc["merge"] === void 0 ? [] : ["merge"], `${MIGRATE} --scope project`);
  const errors = [...held3 === null ? [] : [held3], ...userOnly2, ...autonomyErrors(doc["autonomy"], "autonomy", "project", [], ignored), ...extensionsErrors(doc["extensions"], ignored), ...settingErrors(doc, "", "project", ignored, before), ...doc["models"] === void 0 ? [] : modelErrors(doc["models"], "models", true, ignored)];
  return errors.length ? errors : ownExampleErrors([["", doc]]);
}
function readProject(path, text2, before) {
  try {
    const doc = readJson(path, text2);
    if (doc === void 0) return void 0;
    if (!isObject(doc)) throw new Refused(`${named3(path)}: must be a JSON object`);
    const ignored = [];
    const errors = projectErrors(doc, ignored, before);
    if (errors.length) throw new Refused(errors.map((e) => `${named3(path)}: ${e}`).join("\n"));
    return { doc, ignored };
  } catch (error) {
    throw error instanceof Refused ? new Refused(error.message, "project") : error;
  }
}
function layers({ project, repository: given, text: text2, repo, env: env2, userAt, skipUser, skipProject, listAgents, lists = /* @__PURE__ */ new Map(), origin = project ? originOnce(project) : () => void 0 }) {
  const defaults = readJson(DEFAULTS);
  const found = [{ layer: "default", path: DEFAULTS, at: "models", models: defaults.models, settings: { grades: defaults.grades } }];
  const user = env2 && !skipUser ? userAt ?? userFile(env2) : void 0;
  let userDoc;
  try {
    userDoc = user ? readJson(user) : void 0;
  } catch (error) {
    throw error instanceof Refused ? new Refused(error.message, "user") : error;
  }
  if (user && userDoc !== void 0) {
    const errors2 = userErrors(userDoc, rulesFolder(env2));
    if (errors2.length) throw new Refused(errors2.map((e) => `${user}: ${e}`).join("\n"), "user");
    const { models: models2, owners, repos } = userDoc;
    found.push({ layer: "user", path: user, at: "models", models: models2 ?? {}, settings: userDoc });
    const sections = (map) => Object.keys(map ?? {}).filter((k) => !k.startsWith("//"));
    const ownerNames = sections(owners), names2 = sections(repos);
    const name = ownerNames.length || names2.length ? repo ?? origin() : void 0;
    const login = name?.split("/")[0];
    const ownerKey = login && ownerNames.find((k) => k.toLowerCase() === login.toLowerCase());
    if (ownerKey) found.push({ layer: "owner", path: user, at: `owners[${JSON.stringify(ownerKey)}].models`, models: owners[ownerKey]["models"] ?? {}, settings: owners[ownerKey] });
    const key = name && names2.find((k) => sameRepo(k, name));
    const entry = key ? repos?.[key] : void 0;
    if (key && entry) found.push({ layer: "local", path: user, at: `repos[${JSON.stringify(key)}].models`, models: entry["models"] ?? {}, settings: entry });
  }
  const projectPath = skipProject ? void 0 : given ?? (project ? join11(resolve4(project), "cedarloom.json") : void 0);
  const read = projectPath ? readProject(projectPath, text2, found.map(({ settings }) => settings)) : void 0;
  if (projectPath && read) found.push({ layer: "project", path: named3(projectPath), at: "models", models: read.doc["models"] ?? {}, settings: read.doc, ignored: read.ignored });
  const errors = found.flatMap(({ layer, path, at, models: models2 }) => layer === "project" ? [] : modelErrors(models2, at).map((e) => `${path}: ${e}`));
  if (errors.length) throw new Refused(errors.join("\n"));
  if (listAgents) refuseUnlisted(found, defaults.grades, lists, env2 ?? {});
  return found;
}

// node_modules/@cedarloom/config/src/guard-lock.mjs
var lockFile = () => existsSync3(LOCK_FOLDER) ? join12(LOCK_FOLDER, "guard.json") : void 0;
var KEYS = ["features", "guard"];
function lockErrors(doc) {
  if (!isObject(doc)) return ["must be a JSON object"];
  const extra = entries(doc).filter(([key]) => !KEYS.includes(key)).map(([key]) => `${shown(key)}: unknown key, expected one of ${KEYS.join(", ")}`);
  const errors = [...extra, ...doc["features"] === void 0 ? [] : unknownKeys(doc["features"], "features", ["guard"]), ...settingErrors({ features: doc["features"], guard: doc["guard"] }, "", "user")];
  return errors.length ? errors : ownExampleErrors([["", doc]]);
}
function changeable(path) {
  const uid = process.getuid?.();
  if (!uid) return false;
  const { uid: owner, gid, mode } = statSync4(path);
  if (owner === uid || (mode & 2) !== 0 || (mode & 16) !== 0 && gid !== 0) return true;
  try {
    accessSync3(path, constants5.W_OK);
    return true;
  } catch {
    return false;
  }
}
function lockedSettings(file, folder = LOCK_FOLDER) {
  try {
    const doc = readJson(file);
    if (doc === void 0) return { settings: {}, problem: `${file}: cannot be read: ENOENT` };
    const places2 = dirname5(file) === folder ? [folder, file] : [];
    const link = places2.find((path) => lstatSync7(path).isSymbolicLink()), loose = places2.find(changeable);
    if (link !== void 0) return { settings: {}, problem: `${link}: is a link, so it loosens nothing` };
    if (loose !== void 0) return { settings: {}, problem: `${loose}: this user can change it, so it loosens nothing` };
    const [first] = lockErrors(doc);
    return first === void 0 ? { settings: doc, problem: null } : { settings: {}, problem: `${file}: ${first}` };
  } catch (error) {
    return { settings: {}, problem: error.message };
  }
}

// node_modules/@cedarloom/config/src/resolve.mjs
var SOURCE_KEYS = [
  ...FEATURE_SOURCES,
  ...REPO_SETTINGS.filter((k) => !["features", "guard", "alerts", "bench", "providers", "labels", "reviewBots", "branchRules", "flow", "gate", "decisions"].includes(k)),
  ...DECISION_SOURCES,
  ...FLOW_SOURCES,
  ...PROVIDER_SOURCES,
  ...LABEL_SOURCES,
  ...REVIEW_BOT_SOURCES,
  ...BRANCH_RULE_SOURCES,
  ...BENCH_SOURCES,
  ...ALERT_SOURCES,
  ...USER_ONLY,
  "workMode",
  ...MONITOR_SOURCES
];
function resolveConfig(lookup = {}) {
  return resolveFull(lookup).result;
}
function resolveProviders(lookup = {}) {
  try {
    return resolveConfig(lookup).providers;
  } catch (e) {
    if (!(e instanceof Refused) || e.file !== "user") throw e;
    console.error(`warning: user config refused, the default providers apply: ${escaped((e.message.split("\n")[0] ?? "").trim())}`);
    return resolveConfig({ ...lookup, skipUser: true }).providers;
  }
}
function resolveFull(lookup = {}) {
  const { project = ".", repo, env: env2 = process.env, lock = lockFile() } = lookup;
  const found = layers({ ...lookup, project, env: env2 });
  const user = found.find(({ layer }) => layer === "user")?.settings ?? {};
  const files = {};
  for (const { layer, path, at } of found) files[layer] = layer === "owner" || layer === "local" ? `${path} ${at.replace(/\.models$/, "")}` : path;
  const repoFile = found.find(({ layer }) => layer === "project");
  const all = { found, user, owners: found.filter(({ layer }) => layer !== "project"), repoFile, repo, env: env2 };
  const roles = resolveRoles(all);
  const guard = resolveGuard(all, lock === void 0 ? void 0 : lockedSettings(lock).settings);
  const flow = resolveFlow(all, guard.labels);
  const watch = resolveWatch(all);
  const session = resolveSession(all);
  const actions = resolveActions(all);
  const sourceOf = (key) => {
    const keys = key.split(".");
    const set = found.filter(({ layer, settings }) => {
      const value = valueAt(settings, keys);
      return layer !== "default" && (ADDED_UP.includes(key) ? Array.isArray(value) && value.length > 0 : setsField(value));
    });
    if (key === "reviewBots.logins" && set.length === 0) return found.findLast(({ layer, settings }) => layer !== "default" && Array.isArray(valueAt(settings, keys)))?.layer ?? "default";
    return set.at(-1)?.layer ?? "default";
  };
  return {
    defaultSession: session.defaultSession,
    result: {
      files,
      sources: Object.fromEntries([...SOURCE_KEYS.map((key) => [key, sourceOf(key)]), ...watch.sources, ...actions.sources, ...flow.sources, ...Object.entries(guard.guard.rules).flatMap(([id, rule]) => Object.entries(rule.layers).flatMap(([key, layer]) => layer === "lock" ? [] : [[`guard.rules.${id}.${key}`, layer]])), ...guard.guard.own.flatMap(({ id, layer }) => layer === "lock" ? [] : [[`guard.rules.${id}`, layer]])]),
      ignored: repoFile?.ignored ?? [],
      errors: roles.errors,
      ...roles.settings,
      ...guard,
      ...resolveMonitor(all),
      ...resolveMerge(all),
      ...resolveBranchRules(all),
      ...flow.settings,
      ...resolveProviderSettings(all),
      ...resolveAlerts(all),
      ...resolveHooks(all),
      ...resolveChat(all),
      ...resolveAccounts(all),
      ...watch.settings,
      ...session.settings,
      ...resolveModels(user),
      ...actions.settings
    }
  };
}
function replayAs(lines, level, at, textOf3, env2) {
  const user = layers({ project: null, env: env2 }).find(({ layer }) => layer === "user")?.settings ?? {};
  return replay(lines, user, level, at, (repo) => {
    const text2 = textOf3(repo);
    if (typeof text2 !== "string") return text2;
    try {
      return layers({ project: null, repo, repository: "-", text: text2, env: env2 }).find(({ layer }) => layer === "project");
    } catch (e) {
      if (e instanceof Refused) return void 0;
      throw e;
    }
  });
}

// node_modules/@cedarloom/config/src/hook-settings.mjs
var cut = (text2) => text2.length > 300 ? `${text2.slice(0, 300)}...` : text2;
function leftOut(project, env2 = process.env, lock) {
  const origin = originOnce(project);
  const skip = { skipUser: false, skipProject: false };
  const warnings = [];
  for (; ; ) {
    try {
      return { result: resolveConfig({ project, env: env2, origin, lock, ...skip }), warnings };
    } catch (error) {
      const key = error instanceof Refused && error.file ? error.file === "user" ? "skipUser" : "skipProject" : void 0;
      if (!key || skip[key]) throw error;
      skip[key] = true;
      const first = (error.message.split("\n")[0] ?? "").trim();
      warnings.push({ shown: `CedarLoom config: left out ${cut(first)}. Fix that file; the other config layers apply.`, layer: error.file });
    }
  }
}
function removalOkFor(repo, env2 = process.env) {
  try {
    return resolveConfig({ project: ".", repo, skipProject: true, env: env2 }).labels.removalOk.toLowerCase();
  } catch {
    return null;
  }
}
var NOTHING_PASSES = {
  passes: Object.fromEntries(GUARDED.map((a) => [a, false])),
  readyAt: Object.fromEntries(RISKS.map((r) => [r, "ask"])),
  scopes: Object.fromEntries(SCOPED.map((a) => [a, { allow: [], block: [] }])),
  actionLayers: Object.fromEntries([...GUARDED, "ready"].map((a) => [a, "default"]))
};
function hookSettings(project = ".", env2 = process.env, lock) {
  try {
    const { result, warnings } = leftOut(project, env2, lock);
    const { agents, features, monitor, mode, dispatchWorkflows } = result;
    const user = warnings.some((w) => w.layer === "user");
    const { passes: allowed, scopes, readyAt, actionLayers } = warnings.length ? NOTHING_PASSES : result;
    const passes = (action, thing) => {
      const named4 = action === "configEdits" && typeof thing === "string" ? settingPath(thing.split(".")).join(".") || void 0 : thing;
      if (!allowed[action]) return false;
      if (named4 === null || !(action in MATCH_FIELDS)) return true;
      return inScope(scopes[action], action === "release" && typeof named4 === "string" ? { tag: named4 } : named4, action === "configEdits");
    };
    const ready = (thing, risk) => ({ answer: inScope(scopes.ready, thing) ? readyAt[risk] : "ask", level: levelOf(readyAt) });
    const owned = Object.keys(result.owners).map((o) => o.toLowerCase());
    const entries2 = watchedEntries(result).map(([r]) => r);
    const any = entries2.length > 0 || owned.length > 0;
    const watches = (repo) => user || (repo === void 0 ? any : !isLeftAlone(result, repo) && (owned.includes(repo.split("/")[0].toLowerCase()) || entries2.some((r) => sameRepo(r, repo))));
    const approves = user || approvingApp({ workers: result.workers, providers: { repository: "github" } }) !== null;
    return { agents, features, monitor, mode, dispatchWorkflows, passes, ready, watches, approves, rules: warnings.length ? Object.fromEntries(Object.entries(result.guard.rules).filter(([, { layers: layers2 }]) => Object.values(layers2).includes("lock"))) : result.guard.rules, own: result.guard.own, tools: result.guard.tools.filter(({ reads: reads2, layer }) => !reads2 || !warnings.length || layer === "lock"), owners: user ? null : ownersOf(env2), actionLayers, leftOut: warnings.map((w) => w.shown) };
  } catch (error) {
    return { agents: [DEFAULT_AGENT], features: featureDefaults(), monitor: monitorDefaults(), mode: "here", dispatchWorkflows: [], passes: () => false, ready: () => ({ answer: "ask", level: "none" }), owners: null, watches: () => true, approves: true, rules: {}, own: [], tools: [], actionLayers: NOTHING_PASSES.actionLayers, leftOut: [], error: error instanceof Error ? error.message : String(error) };
  }
}

export {
  sessionOf,
  Refused,
  MIGRATE,
  codeOf,
  entries,
  shown,
  named2 as named,
  fields,
  keyed,
  REPOSITORY,
  gitEnv,
  runGit,
  originRepo,
  originOnce,
  USAGE_REPO,
  usageRepo,
  projectFolder,
  plainFile,
  readFile,
  readJson,
  accountsMap,
  ACTIONS,
  READ_AT,
  MATCH_FIELDS,
  levelOf,
  mergesItself,
  MERGES,
  upToOf,
  inScope,
  ASKS_ALL,
  answerAt,
  takenAt,
  ACTION_EFFECTS,
  SECRETS,
  SECRET_RULE,
  isSecret,
  SESSION_EFFECTS,
  approvingApp,
  sandboxSessionWhy,
  isNotifyCommand,
  isNotifyProviders,
  CHAT_RULE,
  ALERT_EFFECTS,
  BRANCH_RULE_EFFECTS,
  agent,
  roomOf,
  urgencyOf,
  GRADES,
  LIST_ROLES,
  ROLE_EFFECTS,
  modelOnAgent,
  rowsOf,
  modelFloors,
  described,
  buildFor,
  withEffort,
  candidatesAt,
  candidate,
  FLOW_EFFECTS,
  programLine,
  containerLine,
  USER_KEYS,
  REPO_KEYS,
  OWNER_KEYS,
  PROJECT_KEYS,
  LABELS,
  LABEL_ROLES,
  FEATURES,
  GUARD_EFFECTS,
  overrideLabel,
  riskLabel,
  readyClass,
  ownerOnlyLabel,
  ownerPath,
  ownerSetting,
  CHAT_EFFECTS,
  chatOf,
  HOOK_NAME,
  HEADER,
  FIELD,
  HOOK_EFFECTS,
  intakeText,
  MERGE_EFFECTS,
  defaultModel,
  listedModels,
  agentModelsOf,
  SUITE_NAME,
  MONITOR_EFFECTS,
  PROVIDER_EFFECTS,
  RULES_EFFECTS,
  CONTEXT_CAP,
  ORGANIZATION_HEADING,
  LOCAL_HEADING,
  organizationRules,
  localRules,
  instructionLayers,
  METRICS,
  MAX_WORKERS,
  LOGIN,
  WATCH_EFFECTS,
  ENTRY_FORMS,
  settingForms,
  DEFAULTS,
  userErrors,
  resolveConfig,
  resolveProviders,
  resolveFull,
  replayAs,
  cut,
  leftOut,
  removalOkFor,
  hookSettings
};
