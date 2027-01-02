import {
  BRANCH_RULE_NAMES,
  joined,
  rulePattern,
  sameRepo
} from "./4MRRK6OZ.mjs";
import {
  OWNER_KINDS,
  OWNER_KIND_NAMES
} from "./3WGFYQCQ.mjs";
import {
  ABSOLUTE,
  ADDED_UP,
  AT_NEVER,
  BATCH_RISKS,
  BELOW,
  BUILTIN_TEMPLATES,
  COMMAND,
  ENTRY_KEYS,
  FEATURE_SOURCES,
  FLOW,
  FLOW_RANGES,
  GATES,
  GATE_FIELDS,
  GATE_KEYS,
  GLOB,
  IN_CODE,
  LABEL_SOURCES,
  MACHINE_LIMITS,
  MAX_STEPS,
  MIGRATE,
  MODEL_ROLES,
  MONITOR_ROLES,
  NOT_PROJECT,
  OFF_ONLY,
  OWNER_KEYS,
  OWN_RULE,
  PATH,
  PLACED,
  PLUGIN,
  POINTS,
  POINT_NAMES,
  POINT_STEP_KINDS,
  PROGRAM,
  PROJECT_KEYS,
  REPOSITORY,
  REPO_KEYS,
  REPO_SETTINGS,
  RULE,
  Refused,
  STARTS,
  STEP_ID,
  TEMPLATE_ID,
  USER_KEYS,
  USER_ONLY,
  addedUp,
  bool,
  codeOf,
  entries,
  extensionOf,
  featureDefaults,
  featureErrors,
  fields,
  gatesByRisk,
  globMatcher,
  guardForms,
  guardRuleErrors,
  guardToolErrors,
  inCode,
  isStrings,
  isWhole,
  keyed,
  knownRules,
  labelErrors,
  lastOf,
  named,
  named2,
  once,
  oneOf,
  ownExampleErrors,
  ownIds,
  ownRule,
  ownerOnly,
  ownersOf,
  pattern,
  readFile,
  readJson,
  resolveGuard,
  ruled,
  setsField,
  settingPath,
  shown,
  strings,
  unknownKeys,
  userFile,
  valueAt,
  valuesIn,
  whole,
  wholeRule
} from "./PNHA5HT7.mjs";
import {
  ACCOUNTS_PROVIDERS,
  CONTAINER_SANDBOXES,
  EXTENSION_PROVIDER,
  FILTER_KEYS,
  HOSTED,
  ID,
  NAME,
  NETWORK,
  PROVIDERS,
  REPO_NAME,
  RUNTIME,
  SANDBOXES,
  TRACKER_KEY,
  TRIGGER_EVENTS,
  TRIGGER_KINDS,
  isExtensionProvider,
  isObject,
  names,
  originRepository,
  parseUrl,
  pickAccountsProvider,
  refusal,
  sourceKey,
  status
} from "./FVBPXEDD.mjs";
import {
  HOST_NAME,
  REPO_VARS,
  escaped,
  gitProgram,
  hookFreeGit,
  noRules,
  program
} from "./XJBSLQNR.mjs";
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
  json,
  opencode,
  rank,
  runsOpenModels
} from "./APZ5PJ7P.mjs";
import {
  userFolder
} from "./Y3U454SA.mjs";
import {
  ANSWERS,
  ASKS_FROM,
  AUTONOMY,
  PROJECT_LEVELS,
  RISKS,
  SIZES,
  belowHigh,
  rankOf
} from "./PKOLFQXU.mjs";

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
var named3 = (record, name) => Object.entries(record ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
var entryOf = (watch, repo) => named3(watch.repos, repo);
var ownerOf = (watch, repo) => named3(watch.owners, repo.split("/")[0] ?? "");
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
var CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;
function gitEnv() {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k)))), GIT_TERMINAL_PROMPT: "0" };
}
var runGit = (git, folder, args2) => execFileSync(git, ["-C", folder, ...args2], { env: gitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 1e4, killSignal: "SIGKILL", windowsHide: true }).trim();
function originRepo(project) {
  const git = gitProgram();
  if (!git) return void 0;
  try {
    return originRepository(runGit(git, project, ["remote", "get-url", "origin"]));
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
  const git = hookFreeGit(folder, bin, 1e4);
  let name = "";
  try {
    const url = git("remote", "get-url", "origin").trim();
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
      const common = git("rev-parse", "--path-format=absolute", "--git-common-dir").trim();
      name = `local/${basename(common) === ".git" ? basename(dirname(common)) : basename(common).replace(/\.git$/, "")}`;
    } catch {
      return void 0;
    }
  }
  return USAGE_REPO.test(name) ? name.toLowerCase() : null;
}

// node_modules/@cedarloom/config/src/guard-lock.mjs
import { accessSync, constants as constants2, existsSync as existsSync3, lstatSync as lstatSync4, statSync as statSync2 } from "node:fs";
import { dirname as dirname4, join as join12 } from "node:path";

// node_modules/@cedarloom/config/src/layers.mjs
import { join as join11, resolve as resolve2 } from "node:path";
import { fileURLToPath as fileURLToPath4 } from "node:url";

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
function validate52(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data === "here" || data === "away")) {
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
function validate54(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern4.test(data)) {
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
function validate53(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(func0.call(schema20.properties, key0) || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.ready !== void 0 && func0.call(data, "ready")) {
      if (!validate54(data.ready, { instancePath: instancePath + "/ready", parentData: data, parentDataProperty: "ready", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.session !== void 0 && func0.call(data, "session")) {
      if (!validate54(data.session, { instancePath: instancePath + "/session", parentData: data, parentDataProperty: "session", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.needsHuman !== void 0 && func0.call(data, "needsHuman")) {
      if (!validate54(data.needsHuman, { instancePath: instancePath + "/needsHuman", parentData: data, parentDataProperty: "needsHuman", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.decision !== void 0 && func0.call(data, "decision")) {
      if (!validate54(data.decision, { instancePath: instancePath + "/decision", parentData: data, parentDataProperty: "decision", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.triage !== void 0 && func0.call(data, "triage")) {
      if (!validate54(data.triage, { instancePath: instancePath + "/triage", parentData: data, parentDataProperty: "triage", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.shape !== void 0 && func0.call(data, "shape")) {
      if (!validate54(data.shape, { instancePath: instancePath + "/shape", parentData: data, parentDataProperty: "shape", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.refine !== void 0 && func0.call(data, "refine")) {
      if (!validate54(data.refine, { instancePath: instancePath + "/refine", parentData: data, parentDataProperty: "refine", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.plan !== void 0 && func0.call(data, "plan")) {
      if (!validate54(data.plan, { instancePath: instancePath + "/plan", parentData: data, parentDataProperty: "plan", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.planAccepted !== void 0 && func0.call(data, "planAccepted")) {
      if (!validate54(data.planAccepted, { instancePath: instancePath + "/planAccepted", parentData: data, parentDataProperty: "planAccepted", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.deferred !== void 0 && func0.call(data, "deferred")) {
      if (!validate54(data.deferred, { instancePath: instancePath + "/deferred", parentData: data, parentDataProperty: "deferred", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.followUp !== void 0 && func0.call(data, "followUp")) {
      if (!validate54(data.followUp, { instancePath: instancePath + "/followUp", parentData: data, parentDataProperty: "followUp", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.removalOk !== void 0 && func0.call(data, "removalOk")) {
      if (!validate54(data.removalOk, { instancePath: instancePath + "/removalOk", parentData: data, parentDataProperty: "removalOk", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.fromBacklog !== void 0 && func0.call(data, "fromBacklog")) {
      if (!validate54(data.fromBacklog, { instancePath: instancePath + "/fromBacklog", parentData: data, parentDataProperty: "fromBacklog", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.fromMaintain !== void 0 && func0.call(data, "fromMaintain")) {
      if (!validate54(data.fromMaintain, { instancePath: instancePath + "/fromMaintain", parentData: data, parentDataProperty: "fromMaintain", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.fromImprove !== void 0 && func0.call(data, "fromImprove")) {
      if (!validate54(data.fromImprove, { instancePath: instancePath + "/fromImprove", parentData: data, parentDataProperty: "fromImprove", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.uncapped !== void 0 && func0.call(data, "uncapped")) {
      if (!validate54(data.uncapped, { instancePath: instancePath + "/uncapped", parentData: data, parentDataProperty: "uncapped", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.hooksOk !== void 0 && func0.call(data, "hooksOk")) {
      if (!validate54(data.hooksOk, { instancePath: instancePath + "/hooksOk", parentData: data, parentDataProperty: "hooksOk", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.model !== void 0 && func0.call(data, "model")) {
      if (!validate54(data.model, { instancePath: instancePath + "/model", parentData: data, parentDataProperty: "model", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.effort !== void 0 && func0.call(data, "effort")) {
      if (!validate54(data.effort, { instancePath: instancePath + "/effort", parentData: data, parentDataProperty: "effort", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.vendor !== void 0 && func0.call(data, "vendor")) {
      if (!validate54(data.vendor, { instancePath: instancePath + "/vendor", parentData: data, parentDataProperty: "vendor", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate54.errors);
        errors = vErrors.length;
      }
    }
    if (data.risk !== void 0 && func0.call(data, "risk")) {
      if (!validate54(data.risk, { instancePath: instancePath + "/risk", parentData: data, parentDataProperty: "risk", rootData, dynamicAnchors })) {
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
function validate77(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern12.test(data)) {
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
function validate81(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern21.test(data)) {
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
function validate80(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data)) {
    if (data.length > 20) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    if (data.length < 1) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    const len0 = data.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data[i0];
      const _errs2 = errors;
      let valid2 = false;
      const _errs3 = errors;
      if (!validate81(data0, { instancePath: instancePath + "/" + i0, parentData: data, parentDataProperty: i0, rootData, dynamicAnchors })) {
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
function validate86(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data)) {
    if (data.length > 20) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    if (data.length < 1) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    const len0 = data.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data[i0];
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
function validate76(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "rules" || key0 === "tools" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.rules !== void 0 && func0.call(data, "rules")) {
      let data0 = data.rules;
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
    if (data.tools !== void 0 && func0.call(data, "tools")) {
      let data18 = data.tools;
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
function validate90(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data)) {
    const len0 = data.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data[i0];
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
function validate91(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "folder" || key0 === "scripts" || key0 === "mishaps" || key0 === "context" || key0 === "issues" || key0 === "otel" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.scripts !== void 0 && func0.call(data, "scripts")) {
      if (typeof data.scripts !== "boolean") {
        const err1 = { instancePath: instancePath + "/scripts", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data.mishaps !== void 0 && func0.call(data, "mishaps")) {
      if (typeof data.mishaps !== "boolean") {
        const err2 = { instancePath: instancePath + "/mishaps", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data.context !== void 0 && func0.call(data, "context")) {
      if (typeof data.context !== "boolean") {
        const err3 = { instancePath: instancePath + "/context", params: {} };
        vErrors = joined2(vErrors, [err3]);
        errors++;
      }
    }
    if (data.issues !== void 0 && func0.call(data, "issues")) {
      if (typeof data.issues !== "boolean") {
        const err4 = { instancePath: instancePath + "/issues", params: {} };
        vErrors = joined2(vErrors, [err4]);
        errors++;
      }
    }
    if (data.otel !== void 0 && func0.call(data, "otel")) {
      if (typeof data.otel !== "boolean") {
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
function validate93(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data == "number" && (!(data % 1) && !isNaN(data)) && isFinite(data))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data == "number" && isFinite(data)) {
    if (data > 9007199254740991 || isNaN(data)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data < 1 || isNaN(data)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate93.errors = vErrors;
  return errors === 0;
}
var pattern34 = new RegExp("^([01]\\d|2[0-3]):([0-5]\\d)-([01]\\d|2[0-3]):([0-5]\\d)$", "u");
function validate95(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern34.test(data)) {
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
function validate92(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "unusedFenceDays" || key0 === "auto" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.unusedFenceDays !== void 0 && func0.call(data, "unusedFenceDays")) {
      let data0 = data.unusedFenceDays;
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
    if (data.auto !== void 0 && func0.call(data, "auto")) {
      let data1 = data.auto;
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
function validate97(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "sample" || key0 === "scorers" || key0 === "off" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.sample !== void 0 && func0.call(data, "sample")) {
      let data0 = data.sample;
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
    if (data.scorers !== void 0 && func0.call(data, "scorers")) {
      let data1 = data.scorers;
      if (Array.isArray(data1)) {
        if (data1.length < 1) {
          const err4 = { instancePath: instancePath + "/scorers", params: {} };
          vErrors = joined2(vErrors, [err4]);
          errors++;
        }
        const len0 = data1.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data2 = data1[i0];
          if (typeof data2 === "string") {
            if (!pattern36.test(data2)) {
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
    if (data.off !== void 0 && func0.call(data, "off")) {
      let data3 = data.off;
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
function validate99(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data == "number" && (!(data % 1) && !isNaN(data)) && isFinite(data))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data == "number" && isFinite(data)) {
    if (data > 99 || isNaN(data)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data < 1 || isNaN(data)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate99.errors = vErrors;
  return errors === 0;
}
function validate102(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data == "number" && (!(data % 1) && !isNaN(data)) && isFinite(data))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data == "number" && isFinite(data)) {
    if (data > 1e3 || isNaN(data)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data < 0 || isNaN(data)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate102.errors = vErrors;
  return errors === 0;
}
function validate104(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data == "number" && (!(data % 1) && !isNaN(data)) && isFinite(data))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data == "number" && isFinite(data)) {
    if (data > 1e3 || isNaN(data)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data < 1 || isNaN(data)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate104.errors = vErrors;
  return errors === 0;
}
function validate98(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "suites" || key0 === "k" || key0 === "maxTokens" || key0 === "retainTrials" || key0 === "regression" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.suites !== void 0 && func0.call(data, "suites")) {
      let data0 = data.suites;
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
    if (data.k !== void 0 && func0.call(data, "k")) {
      if (!validate99(data.k, { instancePath: instancePath + "/k", parentData: data, parentDataProperty: "k", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate99.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxTokens !== void 0 && func0.call(data, "maxTokens")) {
      if (!validate93(data.maxTokens, { instancePath: instancePath + "/maxTokens", parentData: data, parentDataProperty: "maxTokens", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate93.errors);
        errors = vErrors.length;
      }
    }
    if (data.retainTrials !== void 0 && func0.call(data, "retainTrials")) {
      if (!validate102(data.retainTrials, { instancePath: instancePath + "/retainTrials", parentData: data, parentDataProperty: "retainTrials", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate102.errors);
        errors = vErrors.length;
      }
    }
    if (data.regression !== void 0 && func0.call(data, "regression")) {
      if (!validate104(data.regression, { instancePath: instancePath + "/regression", parentData: data, parentDataProperty: "regression", rootData, dynamicAnchors })) {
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
function validate106(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern40.test(data)) {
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
function validate107(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data === "full" || data === "summary")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate107.errors = vErrors;
  return errors === 0;
}
function validate108(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "target" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.target !== void 0 && func0.call(data, "target")) {
      let data0 = data.target;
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
function validate110(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern40.test(data)) {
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
function validate109(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data)) {
    const len0 = data.length;
    for (let i0 = 0; i0 < len0; i0++) {
      if (!validate110(data[i0], { instancePath: instancePath + "/" + i0, parentData: data, parentDataProperty: i0, rootData, dynamicAnchors })) {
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
function validate114(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data)) {
    const len0 = data.length;
    for (let i0 = 0; i0 < len0; i0++) {
      if (!validate110(data[i0], { instancePath: instancePath + "/" + i0, parentData: data, parentDataProperty: i0, rootData, dynamicAnchors })) {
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
function validate113(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "allow" || key0 === "block" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.allow !== void 0 && func0.call(data, "allow")) {
      if (!validate114(data.allow, { instancePath: instancePath + "/allow", parentData: data, parentDataProperty: "allow", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate114.errors);
        errors = vErrors.length;
      }
    }
    if (data.block !== void 0 && func0.call(data, "block")) {
      if (!validate114(data.block, { instancePath: instancePath + "/block", parentData: data, parentDataProperty: "block", rootData, dynamicAnchors })) {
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
function validate112(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "ciPaths" || key0 === "hookPaths" || key0 === "gatePaths" || key0 === "trustPaths" || key0 === "providerPaths" || key0 === "supplyChainPaths" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.ciPaths !== void 0 && func0.call(data, "ciPaths")) {
      if (!validate113(data.ciPaths, { instancePath: instancePath + "/ciPaths", parentData: data, parentDataProperty: "ciPaths", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate113.errors);
        errors = vErrors.length;
      }
    }
    if (data.hookPaths !== void 0 && func0.call(data, "hookPaths")) {
      if (!validate113(data.hookPaths, { instancePath: instancePath + "/hookPaths", parentData: data, parentDataProperty: "hookPaths", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate113.errors);
        errors = vErrors.length;
      }
    }
    if (data.gatePaths !== void 0 && func0.call(data, "gatePaths")) {
      if (!validate113(data.gatePaths, { instancePath: instancePath + "/gatePaths", parentData: data, parentDataProperty: "gatePaths", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate113.errors);
        errors = vErrors.length;
      }
    }
    if (data.trustPaths !== void 0 && func0.call(data, "trustPaths")) {
      if (!validate113(data.trustPaths, { instancePath: instancePath + "/trustPaths", parentData: data, parentDataProperty: "trustPaths", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate113.errors);
        errors = vErrors.length;
      }
    }
    if (data.providerPaths !== void 0 && func0.call(data, "providerPaths")) {
      if (!validate113(data.providerPaths, { instancePath: instancePath + "/providerPaths", parentData: data, parentDataProperty: "providerPaths", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate113.errors);
        errors = vErrors.length;
      }
    }
    if (data.supplyChainPaths !== void 0 && func0.call(data, "supplyChainPaths")) {
      if (!validate113(data.supplyChainPaths, { instancePath: instancePath + "/supplyChainPaths", parentData: data, parentDataProperty: "supplyChainPaths", rootData, dynamicAnchors })) {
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
function validate124(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data)) {
    const len0 = data.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data[i0];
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
function validate125(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data)) {
    const len0 = data.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data[i0];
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
function validate127(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data)) {
    const len0 = data.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data[i0];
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
function validate126(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "logins" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.logins !== void 0 && func0.call(data, "logins")) {
      if (!validate127(data.logins, { instancePath: instancePath + "/logins", parentData: data, parentDataProperty: "logins", rootData, dynamicAnchors })) {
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
function validate129(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data !== "boolean") {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate129.errors = vErrors;
  return errors === 0;
}
function validate130(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data !== "boolean") {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate130.errors = vErrors;
  return errors === 0;
}
function validate131(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data == "number" && (!(data % 1) && !isNaN(data)) && isFinite(data))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data == "number" && isFinite(data)) {
    if (data > 365 || isNaN(data)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data < 0 || isNaN(data)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate131.errors = vErrors;
  return errors === 0;
}
var schema52 = { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "signedCommits": { "type": "boolean" }, "linearHistory": { "type": "boolean" }, "mergeMethods": { "anyOf": [{ "enum": [false] }, { "type": "array", "minItems": 1, "items": { "enum": ["merge", "squash", "rebase"] } }] }, "requiredChecks": { "anyOf": [{ "enum": [false] }, { "$ref": "shared14" }] }, "upToDate": { "type": "boolean" }, "approvals": { "anyOf": [{ "enum": [false] }, { "type": "integer", "minimum": 1, "maximum": 10 }] }, "codeOwners": { "enum": [false] }, "lastPushApproval": { "enum": [false] }, "resolvedThreads": { "type": "boolean" }, "requiredReviewers": { "enum": [false] }, "commitPattern": { "$ref": "shared15" }, "branchPattern": { "$ref": "shared15" }, "pathLimits": { "anyOf": [{ "enum": [false] }, { "type": "object", "additionalProperties": false, "minProperties": 1, "properties": { "paths": { "$ref": "shared14" }, "extensions": { "$ref": "shared14" }, "maxPathLength": { "type": "integer", "minimum": 1, "maximum": 32767 }, "maxFileSize": { "type": "integer", "minimum": 1, "maximum": 1099511627776 } } }] } } };
function validate133(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data)) {
    if (data.length < 1) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    const len0 = data.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data[i0];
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
function validate135(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if (!(data === false)) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (Array.isArray(data)) {
      if (data.length < 1) {
        const err1 = { instancePath, params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
      const len0 = data.length;
      for (let i0 = 0; i0 < len0; i0++) {
        let data0 = data[i0];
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
            let data2 = data0.pattern;
            if (typeof data2 === "string") {
              if (!pattern36.test(data2)) {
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
function validate132(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(func0.call(schema52.properties, key0) || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.signedCommits !== void 0 && func0.call(data, "signedCommits")) {
      if (typeof data.signedCommits !== "boolean") {
        const err1 = { instancePath: instancePath + "/signedCommits", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data.linearHistory !== void 0 && func0.call(data, "linearHistory")) {
      if (typeof data.linearHistory !== "boolean") {
        const err2 = { instancePath: instancePath + "/linearHistory", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data.mergeMethods !== void 0 && func0.call(data, "mergeMethods")) {
      let data2 = data.mergeMethods;
      const _errs7 = errors;
      let valid1 = false;
      const _errs8 = errors;
      if (!(data2 === false)) {
        const err3 = { instancePath: instancePath + "/mergeMethods", params: {} };
        vErrors = joined2(vErrors, [err3]);
        errors++;
      }
      var _valid0 = _errs8 === errors;
      valid1 = valid1 || _valid0;
      if (!valid1) {
        const _errs9 = errors;
        if (Array.isArray(data2)) {
          if (data2.length < 1) {
            const err4 = { instancePath: instancePath + "/mergeMethods", params: {} };
            vErrors = joined2(vErrors, [err4]);
            errors++;
          }
          const len0 = data2.length;
          for (let i0 = 0; i0 < len0; i0++) {
            let data3 = data2[i0];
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
    if (data.requiredChecks !== void 0 && func0.call(data, "requiredChecks")) {
      let data4 = data.requiredChecks;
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
        if (!validate133(data4, { instancePath: instancePath + "/requiredChecks", parentData: data, parentDataProperty: "requiredChecks", rootData, dynamicAnchors })) {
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
    if (data.upToDate !== void 0 && func0.call(data, "upToDate")) {
      if (typeof data.upToDate !== "boolean") {
        const err10 = { instancePath: instancePath + "/upToDate", params: {} };
        vErrors = joined2(vErrors, [err10]);
        errors++;
      }
    }
    if (data.approvals !== void 0 && func0.call(data, "approvals")) {
      let data6 = data.approvals;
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
    if (data.codeOwners !== void 0 && func0.call(data, "codeOwners")) {
      if (!(data.codeOwners === false)) {
        const err16 = { instancePath: instancePath + "/codeOwners", params: {} };
        vErrors = joined2(vErrors, [err16]);
        errors++;
      }
    }
    if (data.lastPushApproval !== void 0 && func0.call(data, "lastPushApproval")) {
      if (!(data.lastPushApproval === false)) {
        const err17 = { instancePath: instancePath + "/lastPushApproval", params: {} };
        vErrors = joined2(vErrors, [err17]);
        errors++;
      }
    }
    if (data.resolvedThreads !== void 0 && func0.call(data, "resolvedThreads")) {
      if (typeof data.resolvedThreads !== "boolean") {
        const err18 = { instancePath: instancePath + "/resolvedThreads", params: {} };
        vErrors = joined2(vErrors, [err18]);
        errors++;
      }
    }
    if (data.requiredReviewers !== void 0 && func0.call(data, "requiredReviewers")) {
      if (!(data.requiredReviewers === false)) {
        const err19 = { instancePath: instancePath + "/requiredReviewers", params: {} };
        vErrors = joined2(vErrors, [err19]);
        errors++;
      }
    }
    if (data.commitPattern !== void 0 && func0.call(data, "commitPattern")) {
      if (!validate135(data.commitPattern, { instancePath: instancePath + "/commitPattern", parentData: data, parentDataProperty: "commitPattern", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate135.errors);
        errors = vErrors.length;
      }
    }
    if (data.branchPattern !== void 0 && func0.call(data, "branchPattern")) {
      if (!validate135(data.branchPattern, { instancePath: instancePath + "/branchPattern", parentData: data, parentDataProperty: "branchPattern", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate135.errors);
        errors = vErrors.length;
      }
    }
    if (data.pathLimits !== void 0 && func0.call(data, "pathLimits")) {
      let data13 = data.pathLimits;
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
function validate140(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(func0.call(schema55.properties, key0) || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.followUps !== void 0 && func0.call(data, "followUps")) {
      let data0 = data.followUps;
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
    if (data.recheckShare !== void 0 && func0.call(data, "recheckShare")) {
      let data1 = data.recheckShare;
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
    if (data.reviewCommand !== void 0 && func0.call(data, "reviewCommand")) {
      if (typeof data.reviewCommand !== "boolean") {
        const err7 = { instancePath: instancePath + "/reviewCommand", params: {} };
        vErrors = joined2(vErrors, [err7]);
        errors++;
      }
    }
    if (data.growth !== void 0 && func0.call(data, "growth")) {
      let data3 = data.growth;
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
    if (data.default !== void 0 && func0.call(data, "default")) {
      let data6 = data.default;
      if (!(data6 === "builtin/implement-review" || data6 === "builtin/implement" || data6 === "builtin/refine" || data6 === "builtin/shape")) {
        const err13 = { instancePath: instancePath + "/default", params: {} };
        vErrors = joined2(vErrors, [err13]);
        errors++;
      }
    }
    if (data.batch !== void 0 && func0.call(data, "batch")) {
      let data7 = data.batch;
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
function validate144(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "minutes" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.minutes !== void 0 && func0.call(data, "minutes")) {
      let data0 = data.minutes;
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
function validate146(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data === "github" || data === "linear" || data === "jira" || data === "gitlab" || data === "gitea" || data === "forgejo" || data === "azure")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate146.errors = vErrors;
  return errors === 0;
}
function validate149(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern33.test(data)) {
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
function validate145(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "repository" || key0 === "issues" || key0 === "issueMap" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.repository !== void 0 && func0.call(data, "repository")) {
      let data0 = data.repository;
      if (!(data0 === "github" || data0 === "gitlab" || data0 === "gitea" || data0 === "forgejo" || data0 === "azure")) {
        const err1 = { instancePath: instancePath + "/repository", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data.issues !== void 0 && func0.call(data, "issues")) {
      if (!validate146(data.issues, { instancePath: instancePath + "/issues", parentData: data, parentDataProperty: "issues", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate146.errors);
        errors = vErrors.length;
      }
    }
    if (data.issueMap !== void 0 && func0.call(data, "issueMap")) {
      let data2 = data.issueMap;
      if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
        for (const key1 of Object.keys(data2)) {
          if (!(pattern3.test(key1) || pattern58.test(key1))) {
            const err2 = { instancePath: instancePath + "/issueMap", params: { additionalProperty: key1 } };
            vErrors = joined2(vErrors, [err2]);
            errors++;
          }
        }
        for (const key3 of Object.keys(data2)) {
          if (pattern58.test(key3)) {
            let data3 = data2[key3];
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
function validate151(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "enabled" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.enabled !== void 0 && func0.call(data, "enabled")) {
      if (typeof data.enabled !== "boolean") {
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
function validate154(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data)) {
    if (data.length < 1) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    const len0 = data.length;
    if (len0 > 0) {
      let data0 = data[0];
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
    const len1 = data.length;
    var valid1 = len1 <= 1;
    if (!valid1) {
      for (let i0 = 1; i0 < len1; i0++) {
        let data1 = data[i0];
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
function validate153(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    if (data.file === void 0 || !func0.call(data, "file")) {
      const err0 = { instancePath, params: { missingProperty: "file" } };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "file")) {
        const err1 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data.file !== void 0 && func0.call(data, "file")) {
      let data0 = data.file;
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
    if (data && typeof data == "object" && !Array.isArray(data)) {
      if (data.command === void 0 || !func0.call(data, "command")) {
        const err5 = { instancePath, params: { missingProperty: "command" } };
        vErrors = joined2(vErrors, [err5]);
        errors++;
      }
      for (const key1 of Object.keys(data)) {
        if (!(key1 === "command")) {
          const err6 = { instancePath, params: { additionalProperty: key1 } };
          vErrors = joined2(vErrors, [err6]);
          errors++;
        }
      }
      if (data.command !== void 0 && func0.call(data, "command")) {
        if (!validate154(data.command, { instancePath: instancePath + "/command", parentData: data, parentDataProperty: "command", rootData, dynamicAnchors })) {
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
function validate152(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "ntfy" || key0 === "chat" || key0 === "heartbeat" || key0 === "command" || key0 === "providers" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.ntfy !== void 0 && func0.call(data, "ntfy")) {
      if (!validate153(data.ntfy, { instancePath: instancePath + "/ntfy", parentData: data, parentDataProperty: "ntfy", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate153.errors);
        errors = vErrors.length;
      }
    }
    if (data.chat !== void 0 && func0.call(data, "chat")) {
      let data1 = data.chat;
      if (Array.isArray(data1)) {
        const len0 = data1.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data2 = data1[i0];
          if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
            if (Object.keys(data2).length > 2) {
              const err1 = { instancePath: instancePath + "/chat/" + i0, params: {} };
              vErrors = joined2(vErrors, [err1]);
              errors++;
            }
            if (Object.keys(data2).length < 2) {
              const err2 = { instancePath: instancePath + "/chat/" + i0, params: {} };
              vErrors = joined2(vErrors, [err2]);
              errors++;
            }
            if (data2.service === void 0 || !func0.call(data2, "service")) {
              const err3 = { instancePath: instancePath + "/chat/" + i0, params: { missingProperty: "service" } };
              vErrors = joined2(vErrors, [err3]);
              errors++;
            }
            for (const key1 of Object.keys(data2)) {
              if (!(key1 === "service" || key1 === "file" || key1 === "command")) {
                const err4 = { instancePath: instancePath + "/chat/" + i0, params: { additionalProperty: key1 } };
                vErrors = joined2(vErrors, [err4]);
                errors++;
              }
            }
            if (data2.service !== void 0 && func0.call(data2, "service")) {
              let data3 = data2.service;
              if (!(data3 === "slack" || data3 === "discord" || data3 === "teams" || data3 === "google-chat")) {
                const err5 = { instancePath: instancePath + "/chat/" + i0 + "/service", params: {} };
                vErrors = joined2(vErrors, [err5]);
                errors++;
              }
            }
            if (data2.file !== void 0 && func0.call(data2, "file")) {
              let data4 = data2.file;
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
            if (data2.command !== void 0 && func0.call(data2, "command")) {
              if (!validate154(data2.command, { instancePath: instancePath + "/chat/" + i0 + "/command", parentData: data2, parentDataProperty: "command", rootData, dynamicAnchors })) {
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
    if (data.heartbeat !== void 0 && func0.call(data, "heartbeat")) {
      if (!validate153(data.heartbeat, { instancePath: instancePath + "/heartbeat", parentData: data, parentDataProperty: "heartbeat", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate153.errors);
        errors = vErrors.length;
      }
    }
    if (data.command !== void 0 && func0.call(data, "command")) {
      if (!validate154(data.command, { instancePath: instancePath + "/command", parentData: data, parentDataProperty: "command", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate154.errors);
        errors = vErrors.length;
      }
    }
    if (data.providers !== void 0 && func0.call(data, "providers")) {
      let data8 = data.providers;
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
function validate162(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern76.test(data)) {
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
function validate166(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern78.test(data)) {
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
function validate160(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "port" || key0 === "sources" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.port !== void 0 && func0.call(data, "port")) {
      let data0 = data.port;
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
    if (data.sources !== void 0 && func0.call(data, "sources")) {
      let data1 = data.sources;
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
            let data2 = data1[key3];
            const _errs9 = errors;
            let valid2 = false;
            const _errs10 = errors;
            if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
              if (data2.standard === void 0 || !func0.call(data2, "standard")) {
                const err5 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { missingProperty: "standard" } };
                vErrors = joined2(vErrors, [err5]);
                errors++;
              }
              if (data2.hmac !== void 0 && func0.call(data2, "hmac")) {
                const err6 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/hmac", params: {} };
                vErrors = joined2(vErrors, [err6]);
                errors++;
              }
              if (data2.token !== void 0 && func0.call(data2, "token")) {
                const err7 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/token", params: {} };
                vErrors = joined2(vErrors, [err7]);
                errors++;
              }
            }
            var _valid0 = _errs10 === errors;
            valid2 = valid2 || _valid0;
            if (!valid2) {
              const _errs15 = errors;
              if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
                if (data2.hmac === void 0 || !func0.call(data2, "hmac")) {
                  const err8 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { missingProperty: "hmac" } };
                  vErrors = joined2(vErrors, [err8]);
                  errors++;
                }
                if (data2.standard !== void 0 && func0.call(data2, "standard")) {
                  const err9 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/standard", params: {} };
                  vErrors = joined2(vErrors, [err9]);
                  errors++;
                }
                if (data2.token !== void 0 && func0.call(data2, "token")) {
                  const err10 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/token", params: {} };
                  vErrors = joined2(vErrors, [err10]);
                  errors++;
                }
              }
              var _valid0 = _errs15 === errors;
              valid2 = valid2 || _valid0;
              if (!valid2) {
                const _errs20 = errors;
                if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
                  if (data2.token === void 0 || !func0.call(data2, "token")) {
                    const err11 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { missingProperty: "token" } };
                    vErrors = joined2(vErrors, [err11]);
                    errors++;
                  }
                  if (data2.standard !== void 0 && func0.call(data2, "standard")) {
                    const err12 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/standard", params: {} };
                    vErrors = joined2(vErrors, [err12]);
                    errors++;
                  }
                  if (data2.hmac !== void 0 && func0.call(data2, "hmac")) {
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
            if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
              if (data2.repo === void 0 || !func0.call(data2, "repo")) {
                const err15 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { missingProperty: "repo" } };
                vErrors = joined2(vErrors, [err15]);
                errors++;
              }
              if (data2.secret === void 0 || !func0.call(data2, "secret")) {
                const err16 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { missingProperty: "secret" } };
                vErrors = joined2(vErrors, [err16]);
                errors++;
              }
              if (data2.title === void 0 || !func0.call(data2, "title")) {
                const err17 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { missingProperty: "title" } };
                vErrors = joined2(vErrors, [err17]);
                errors++;
              }
              for (const key4 of Object.keys(data2)) {
                if (!(key4 === "repo" || key4 === "standard" || key4 === "hmac" || key4 === "token" || key4 === "secret" || key4 === "title" || key4 === "link" || key4 === "alert" || pattern3.test(key4))) {
                  const err18 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: { additionalProperty: key4 } };
                  vErrors = joined2(vErrors, [err18]);
                  errors++;
                }
              }
              if (data2.repo !== void 0 && func0.call(data2, "repo")) {
                if (!validate149(data2.repo, { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/repo", parentData: data2, parentDataProperty: "repo", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate149.errors);
                  errors = vErrors.length;
                }
              }
              if (data2.standard !== void 0 && func0.call(data2, "standard")) {
                if (!(data2.standard === true)) {
                  const err19 = { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/standard", params: {} };
                  vErrors = joined2(vErrors, [err19]);
                  errors++;
                }
              }
              if (data2.hmac !== void 0 && func0.call(data2, "hmac")) {
                if (!validate162(data2.hmac, { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/hmac", parentData: data2, parentDataProperty: "hmac", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate162.errors);
                  errors = vErrors.length;
                }
              }
              if (data2.token !== void 0 && func0.call(data2, "token")) {
                if (!validate162(data2.token, { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/token", parentData: data2, parentDataProperty: "token", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate162.errors);
                  errors = vErrors.length;
                }
              }
              if (data2.secret !== void 0 && func0.call(data2, "secret")) {
                let data13 = data2.secret;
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
              if (data2.title !== void 0 && func0.call(data2, "title")) {
                if (!validate166(data2.title, { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/title", parentData: data2, parentDataProperty: "title", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate166.errors);
                  errors = vErrors.length;
                }
              }
              if (data2.link !== void 0 && func0.call(data2, "link")) {
                if (!validate166(data2.link, { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/link", parentData: data2, parentDataProperty: "link", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate166.errors);
                  errors = vErrors.length;
                }
              }
              if (data2.alert !== void 0 && func0.call(data2, "alert")) {
                if (!validate166(data2.alert, { instancePath: instancePath + "/sources/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/alert", parentData: data2, parentDataProperty: "alert", rootData, dynamicAnchors })) {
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
function validate171(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    if (data.token === void 0 || !func0.call(data, "token")) {
      const err0 = { instancePath, params: { missingProperty: "token" } };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    if (data.account === void 0 || !func0.call(data, "account")) {
      const err1 = { instancePath, params: { missingProperty: "account" } };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "token" || key0 === "account" || pattern3.test(key0))) {
        const err2 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data.token !== void 0 && func0.call(data, "token")) {
      if (!validate153(data.token, { instancePath: instancePath + "/token", parentData: data, parentDataProperty: "token", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate153.errors);
        errors = vErrors.length;
      }
    }
    if (data.account !== void 0 && func0.call(data, "account")) {
      let data1 = data.account;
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
function validate170(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "telegram" || key0 === "discord" || key0 === "slack" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.telegram !== void 0 && func0.call(data, "telegram")) {
      if (!validate171(data.telegram, { instancePath: instancePath + "/telegram", parentData: data, parentDataProperty: "telegram", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate171.errors);
        errors = vErrors.length;
      }
    }
    if (data.discord !== void 0 && func0.call(data, "discord")) {
      if (!validate171(data.discord, { instancePath: instancePath + "/discord", parentData: data, parentDataProperty: "discord", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate171.errors);
        errors = vErrors.length;
      }
    }
    if (data.slack !== void 0 && func0.call(data, "slack")) {
      let data2 = data.slack;
      if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
        if (data2.token === void 0 || !func0.call(data2, "token")) {
          const err1 = { instancePath: instancePath + "/slack", params: { missingProperty: "token" } };
          vErrors = joined2(vErrors, [err1]);
          errors++;
        }
        if (data2.account === void 0 || !func0.call(data2, "account")) {
          const err2 = { instancePath: instancePath + "/slack", params: { missingProperty: "account" } };
          vErrors = joined2(vErrors, [err2]);
          errors++;
        }
        for (const key1 of Object.keys(data2)) {
          if (!(key1 === "token" || key1 === "account" || pattern3.test(key1))) {
            const err3 = { instancePath: instancePath + "/slack", params: { additionalProperty: key1 } };
            vErrors = joined2(vErrors, [err3]);
            errors++;
          }
        }
        if (data2.token !== void 0 && func0.call(data2, "token")) {
          if (!validate153(data2.token, { instancePath: instancePath + "/slack/token", parentData: data2, parentDataProperty: "token", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate153.errors);
            errors = vErrors.length;
          }
        }
        if (data2.account !== void 0 && func0.call(data2, "account")) {
          let data4 = data2.account;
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
function validate178(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern69.test(data)) {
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
function validate177(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if (!(data === "signed-in")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (!validate178(data, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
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
function validate176(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "claude" || key0 === "codex" || key0 === "antigravity" || key0 === "opencode" || key0 === "copilot" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.claude !== void 0 && func0.call(data, "claude")) {
      if (!validate177(data.claude, { instancePath: instancePath + "/claude", parentData: data, parentDataProperty: "claude", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate177.errors);
        errors = vErrors.length;
      }
    }
    if (data.codex !== void 0 && func0.call(data, "codex")) {
      if (!validate177(data.codex, { instancePath: instancePath + "/codex", parentData: data, parentDataProperty: "codex", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate177.errors);
        errors = vErrors.length;
      }
    }
    if (data.antigravity !== void 0 && func0.call(data, "antigravity")) {
      if (!validate177(data.antigravity, { instancePath: instancePath + "/antigravity", parentData: data, parentDataProperty: "antigravity", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate177.errors);
        errors = vErrors.length;
      }
    }
    if (data.opencode !== void 0 && func0.call(data, "opencode")) {
      if (!validate177(data.opencode, { instancePath: instancePath + "/opencode", parentData: data, parentDataProperty: "opencode", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate177.errors);
        errors = vErrors.length;
      }
    }
    if (data.copilot !== void 0 && func0.call(data, "copilot")) {
      if (!validate177(data.copilot, { instancePath: instancePath + "/copilot", parentData: data, parentDataProperty: "copilot", rootData, dynamicAnchors })) {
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
function validate187(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data == "number" && isFinite(data)) {
    if (data > 100 || isNaN(data)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    if (data < 1 || isNaN(data)) {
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
function validate186(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "fiveHour" || key0 === "weekly" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.fiveHour !== void 0 && func0.call(data, "fiveHour")) {
      if (!validate187(data.fiveHour, { instancePath: instancePath + "/fiveHour", parentData: data, parentDataProperty: "fiveHour", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate187.errors);
        errors = vErrors.length;
      }
    }
    if (data.weekly !== void 0 && func0.call(data, "weekly")) {
      if (!validate187(data.weekly, { instancePath: instancePath + "/weekly", parentData: data, parentDataProperty: "weekly", rootData, dynamicAnchors })) {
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
function validate185(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "lines" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.lines !== void 0 && func0.call(data, "lines")) {
      let data0 = data.lines;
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
function validate195(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data === "claude" || data === "codex" || data === "antigravity" || data === "copilot")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate195.errors = vErrors;
  return errors === 0;
}
function validate196(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data === "default" || data === "acceptEdits" || data === "auto" || data === "dontAsk" || data === "bypassPermissions")) {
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
function validate213(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern94.test(data)) {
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
function validate197(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "tokens" || key0 === "models" || key0 === "signingKey" || key0 === "claudeToken" || key0 === "codexToken" || key0 === "antigravityToken" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.tokens !== void 0 && func0.call(data, "tokens")) {
      let data0 = data.tokens;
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
                let data2 = data1.app;
                if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
                  if (data2.client === void 0 || !func0.call(data2, "client")) {
                    const err4 = { instancePath: instancePath + "/tokens/github/app", params: { missingProperty: "client" } };
                    vErrors = joined2(vErrors, [err4]);
                    errors++;
                  }
                  if (data2.key === void 0 || !func0.call(data2, "key")) {
                    const err5 = { instancePath: instancePath + "/tokens/github/app", params: { missingProperty: "key" } };
                    vErrors = joined2(vErrors, [err5]);
                    errors++;
                  }
                  for (const key3 of Object.keys(data2)) {
                    if (!(key3 === "client" || key3 === "key" || key3 === "approve")) {
                      const err6 = { instancePath: instancePath + "/tokens/github/app", params: { additionalProperty: key3 } };
                      vErrors = joined2(vErrors, [err6]);
                      errors++;
                    }
                  }
                  if (data2.client !== void 0 && func0.call(data2, "client")) {
                    let data3 = data2.client;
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
                  if (data2.key !== void 0 && func0.call(data2, "key")) {
                    if (!validate153(data2.key, { instancePath: instancePath + "/tokens/github/app/key", parentData: data2, parentDataProperty: "key", rootData, dynamicAnchors })) {
                      vErrors = joined2(vErrors, validate153.errors);
                      errors = vErrors.length;
                    }
                  }
                  if (data2.approve !== void 0 && func0.call(data2, "approve")) {
                    if (typeof data2.approve !== "boolean") {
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
    if (data.models !== void 0 && func0.call(data, "models")) {
      let data12 = data.models;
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
    if (data.signingKey !== void 0 && func0.call(data, "signingKey")) {
      if (!validate153(data.signingKey, { instancePath: instancePath + "/signingKey", parentData: data, parentDataProperty: "signingKey", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate153.errors);
        errors = vErrors.length;
      }
    }
    if (data.claudeToken !== void 0 && func0.call(data, "claudeToken")) {
      if (!validate153(data.claudeToken, { instancePath: instancePath + "/claudeToken", parentData: data, parentDataProperty: "claudeToken", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate153.errors);
        errors = vErrors.length;
      }
    }
    if (data.codexToken !== void 0 && func0.call(data, "codexToken")) {
      if (!validate153(data.codexToken, { instancePath: instancePath + "/codexToken", parentData: data, parentDataProperty: "codexToken", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate153.errors);
        errors = vErrors.length;
      }
    }
    if (data.antigravityToken !== void 0 && func0.call(data, "antigravityToken")) {
      if (!validate153(data.antigravityToken, { instancePath: instancePath + "/antigravityToken", parentData: data, parentDataProperty: "antigravityToken", rootData, dynamicAnchors })) {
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
function validate221(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if (!(data === "plain" || data === "terminal" || data === "orca")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (!validate178(data, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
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
function validate223(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data === "none" || data === "srt" || data === "podman" || data === "docker")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate223.errors = vErrors;
  return errors === 0;
}
var pattern96 = new RegExp("^(?=.{1,253}$)(?:\\*\\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$", "u");
function validate224(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data)) {
    if (data.length < 1) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    const len0 = data.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data[i0];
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
function validate225(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern97.test(data)) {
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
function validate226(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern97.test(data)) {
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
function validate227(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data)) {
    if (data.length < 1) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    const len0 = data.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data[i0];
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
function validate228(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data !== "boolean") {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate228.errors = vErrors;
  return errors === 0;
}
function validate229(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data === "podman" || data === "docker")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate229.errors = vErrors;
  return errors === 0;
}
function validate231(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data == "number" && (!(data % 1) && !isNaN(data)) && isFinite(data))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data == "number" && isFinite(data)) {
    if (data > 168 || isNaN(data)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data < 1 || isNaN(data)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate231.errors = vErrors;
  return errors === 0;
}
function validate230(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "tokens" || key0 === "outputTokens" || key0 === "minutes" || key0 === "waits" || key0 === "progress" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.tokens !== void 0 && func0.call(data, "tokens")) {
      if (typeof data.tokens !== "boolean") {
        const err1 = { instancePath: instancePath + "/tokens", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data.outputTokens !== void 0 && func0.call(data, "outputTokens")) {
      if (typeof data.outputTokens !== "boolean") {
        const err2 = { instancePath: instancePath + "/outputTokens", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data.minutes !== void 0 && func0.call(data, "minutes")) {
      if (typeof data.minutes !== "boolean") {
        const err3 = { instancePath: instancePath + "/minutes", params: {} };
        vErrors = joined2(vErrors, [err3]);
        errors++;
      }
    }
    if (data.waits !== void 0 && func0.call(data, "waits")) {
      let data3 = data.waits;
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
        if (!validate231(data3, { instancePath: instancePath + "/waits", parentData: data, parentDataProperty: "waits", rootData, dynamicAnchors })) {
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
    if (data.progress !== void 0 && func0.call(data, "progress")) {
      if (typeof data.progress !== "boolean") {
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
function validate234(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data == "number" && (!(data % 1) && !isNaN(data)) && isFinite(data))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data == "number" && isFinite(data)) {
    if (data > 128 || isNaN(data)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data < 1 || isNaN(data)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate234.errors = vErrors;
  return errors === 0;
}
function validate233(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if ("auto" !== data) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (!validate234(data, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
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
function validate236(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data == "number" && (!(data % 1) && !isNaN(data)) && isFinite(data))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data == "number" && isFinite(data)) {
    if (data > 1e3 || isNaN(data)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data < 1 || isNaN(data)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate236.errors = vErrors;
  return errors === 0;
}
function validate237(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data == "number" && (!(data % 1) && !isNaN(data)) && isFinite(data))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data == "number" && isFinite(data)) {
    if (data > 1e3 || isNaN(data)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data < 1 || isNaN(data)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate237.errors = vErrors;
  return errors === 0;
}
function validate238(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if (false !== data) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (!validate93(data, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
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
function validate240(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if (false !== data) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (!validate95(data, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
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
function validate242(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data == "number" && (!(data % 1) && !isNaN(data)) && isFinite(data))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data == "number" && isFinite(data)) {
    if (data > 168 || isNaN(data)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data < 1 || isNaN(data)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate242.errors = vErrors;
  return errors === 0;
}
var pattern102 = new RegExp("^([01]\\d|2[0-3]):[0-5]\\d$", "u");
function validate243(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "cleanupTime" || key0 === "logLevel" || key0 === "logDays" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.cleanupTime !== void 0 && func0.call(data, "cleanupTime")) {
      let data0 = data.cleanupTime;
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
    if (data.logLevel !== void 0 && func0.call(data, "logLevel")) {
      let data1 = data.logLevel;
      if (!(data1 === "off" || data1 === "error" || data1 === "warn" || data1 === "info" || data1 === "debug")) {
        const err3 = { instancePath: instancePath + "/logLevel", params: {} };
        vErrors = joined2(vErrors, [err3]);
        errors++;
      }
    }
    if (data.logDays !== void 0 && func0.call(data, "logDays")) {
      let data2 = data.logDays;
      if (!(typeof data2 == "number" && (!(data2 % 1) && !isNaN(data2)) && isFinite(data2))) {
        const err4 = { instancePath: instancePath + "/logDays", params: {} };
        vErrors = joined2(vErrors, [err4]);
        errors++;
      }
      if (typeof data2 == "number" && isFinite(data2)) {
        if (data2 > 365 || isNaN(data2)) {
          const err5 = { instancePath: instancePath + "/logDays", params: {} };
          vErrors = joined2(vErrors, [err5]);
          errors++;
        }
        if (data2 < 7 || isNaN(data2)) {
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
function validate244(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "stalePollMinutes" || key0 === "failedTaskHours" || key0 === "usageNearPoints" || key0 === "stuckMinutes" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.stalePollMinutes !== void 0 && func0.call(data, "stalePollMinutes")) {
      if (!validate93(data.stalePollMinutes, { instancePath: instancePath + "/stalePollMinutes", parentData: data, parentDataProperty: "stalePollMinutes", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate93.errors);
        errors = vErrors.length;
      }
    }
    if (data.failedTaskHours !== void 0 && func0.call(data, "failedTaskHours")) {
      let data1 = data.failedTaskHours;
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
    if (data.usageNearPoints !== void 0 && func0.call(data, "usageNearPoints")) {
      if (!validate99(data.usageNearPoints, { instancePath: instancePath + "/usageNearPoints", parentData: data, parentDataProperty: "usageNearPoints", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate99.errors);
        errors = vErrors.length;
      }
    }
    if (data.stuckMinutes !== void 0 && func0.call(data, "stuckMinutes")) {
      if (!validate93(data.stuckMinutes, { instancePath: instancePath + "/stuckMinutes", parentData: data, parentDataProperty: "stuckMinutes", rootData, dynamicAnchors })) {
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
function validate248(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data === "high" || data === "normal" || data === "low")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate248.errors = vErrors;
  return errors === 0;
}
function validate249(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "maxWorkers" || key0 === "maxOpenPullRequests" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.maxWorkers !== void 0 && func0.call(data, "maxWorkers")) {
      if (!validate234(data.maxWorkers, { instancePath: instancePath + "/maxWorkers", parentData: data, parentDataProperty: "maxWorkers", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate234.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxOpenPullRequests !== void 0 && func0.call(data, "maxOpenPullRequests")) {
      if (!validate104(data.maxOpenPullRequests, { instancePath: instancePath + "/maxOpenPullRequests", parentData: data, parentDataProperty: "maxOpenPullRequests", rootData, dynamicAnchors })) {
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
function validate253(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data === "all" || data === "mine" || data === "mine-and-shared")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate253.errors = vErrors;
  return errors === 0;
}
function validate255(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if (!(data === "plain" || data === "terminal" || data === "orca")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (!validate178(data, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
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
function validate258(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if ("auto" !== data) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (!validate234(data, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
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
function validate262(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  const _errs0 = errors;
  let valid0 = false;
  const _errs1 = errors;
  if (false !== data) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  var _valid0 = _errs1 === errors;
  valid0 = valid0 || _valid0;
  if (!valid0) {
    const _errs2 = errors;
    if (!validate93(data, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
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
function validate252(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "workMode" || key0 === "whoseWork" || key0 === "priority" || key0 === "autonomy" || key0 === "session" || key0 === "maxWorkers" || key0 === "maxOpenPullRequests" || key0 === "maxTokensPerWeek" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.workMode !== void 0 && func0.call(data, "workMode")) {
      let data0 = data.workMode;
      if (!(data0 === "off" || data0 === "maintain" || data0 === "active")) {
        const err1 = { instancePath: instancePath + "/workMode", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data.whoseWork !== void 0 && func0.call(data, "whoseWork")) {
      if (!validate253(data.whoseWork, { instancePath: instancePath + "/whoseWork", parentData: data, parentDataProperty: "whoseWork", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate253.errors);
        errors = vErrors.length;
      }
    }
    if (data.priority !== void 0 && func0.call(data, "priority")) {
      let data2 = data.priority;
      if (!(data2 === "high" || data2 === "normal" || data2 === "low")) {
        const err2 = { instancePath: instancePath + "/priority", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data.session !== void 0 && func0.call(data, "session")) {
      if (!validate255(data.session, { instancePath: instancePath + "/session", parentData: data, parentDataProperty: "session", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate255.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxWorkers !== void 0 && func0.call(data, "maxWorkers")) {
      if (!validate258(data.maxWorkers, { instancePath: instancePath + "/maxWorkers", parentData: data, parentDataProperty: "maxWorkers", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate258.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxOpenPullRequests !== void 0 && func0.call(data, "maxOpenPullRequests")) {
      if (!validate104(data.maxOpenPullRequests, { instancePath: instancePath + "/maxOpenPullRequests", parentData: data, parentDataProperty: "maxOpenPullRequests", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate104.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxTokensPerWeek !== void 0 && func0.call(data, "maxTokensPerWeek")) {
      if (!validate262(data.maxTokensPerWeek, { instancePath: instancePath + "/maxTokensPerWeek", parentData: data, parentDataProperty: "maxTokensPerWeek", rootData, dynamicAnchors })) {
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
function validate265(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(func0.call(schema105.properties, key0) || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.watched !== void 0 && func0.call(data, "watched")) {
      if (typeof data.watched !== "boolean") {
        const err1 = { instancePath: instancePath + "/watched", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data.workMode !== void 0 && func0.call(data, "workMode")) {
      let data1 = data.workMode;
      if (!(data1 === "off" || data1 === "maintain" || data1 === "active")) {
        const err2 = { instancePath: instancePath + "/workMode", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data.whoseWork !== void 0 && func0.call(data, "whoseWork")) {
      if (!validate253(data.whoseWork, { instancePath: instancePath + "/whoseWork", parentData: data, parentDataProperty: "whoseWork", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate253.errors);
        errors = vErrors.length;
      }
    }
    if (data.priority !== void 0 && func0.call(data, "priority")) {
      let data3 = data.priority;
      if (!(data3 === "high" || data3 === "normal" || data3 === "low")) {
        const err3 = { instancePath: instancePath + "/priority", params: {} };
        vErrors = joined2(vErrors, [err3]);
        errors++;
      }
    }
    if (data.session !== void 0 && func0.call(data, "session")) {
      if (!validate255(data.session, { instancePath: instancePath + "/session", parentData: data, parentDataProperty: "session", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate255.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxWorkers !== void 0 && func0.call(data, "maxWorkers")) {
      if (!validate258(data.maxWorkers, { instancePath: instancePath + "/maxWorkers", parentData: data, parentDataProperty: "maxWorkers", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate258.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxOpenPullRequests !== void 0 && func0.call(data, "maxOpenPullRequests")) {
      if (!validate104(data.maxOpenPullRequests, { instancePath: instancePath + "/maxOpenPullRequests", parentData: data, parentDataProperty: "maxOpenPullRequests", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate104.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxTokensPerWeek !== void 0 && func0.call(data, "maxTokensPerWeek")) {
      if (!validate262(data.maxTokensPerWeek, { instancePath: instancePath + "/maxTokensPerWeek", parentData: data, parentDataProperty: "maxTokensPerWeek", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate262.errors);
        errors = vErrors.length;
      }
    }
    if (data.try !== void 0 && func0.call(data, "try")) {
      let data8 = data.try;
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
function validate272(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "maxWorkers" || key0 === "maxOpenPullRequests" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.maxWorkers !== void 0 && func0.call(data, "maxWorkers")) {
      if (!validate258(data.maxWorkers, { instancePath: instancePath + "/maxWorkers", parentData: data, parentDataProperty: "maxWorkers", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate258.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxOpenPullRequests !== void 0 && func0.call(data, "maxOpenPullRequests")) {
      if (!validate104(data.maxOpenPullRequests, { instancePath: instancePath + "/maxOpenPullRequests", parentData: data, parentDataProperty: "maxOpenPullRequests", rootData, dynamicAnchors })) {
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
function validate276(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern113.test(data)) {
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
function validate278(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern114.test(data)) {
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
function validate275(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data)) {
    if (data.length > 50) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    const len0 = data.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data[i0];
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
              let data2 = data1.risk;
              if (Array.isArray(data2)) {
                if (data2.length > 50) {
                  const err5 = { instancePath: instancePath + "/" + i0 + "/when/risk", params: {} };
                  vErrors = joined2(vErrors, [err5]);
                  errors++;
                }
                if (data2.length < 1) {
                  const err6 = { instancePath: instancePath + "/" + i0 + "/when/risk", params: {} };
                  vErrors = joined2(vErrors, [err6]);
                  errors++;
                }
                const len1 = data2.length;
                for (let i1 = 0; i1 < len1; i1++) {
                  let data3 = data2[i1];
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
                let i2 = data2.length;
                if (i2 > 1) {
                  const indices0 = Object.create(emptyObj0);
                  for (; i2--; ) {
                    let item0 = data2[i2];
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
function validate281(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(typeof data == "number" && (!(data % 1) && !isNaN(data)) && isFinite(data))) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  if (typeof data == "number" && isFinite(data)) {
    if (data > 100 || isNaN(data)) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    if (data < 1 || isNaN(data)) {
      const err2 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err2]);
      errors++;
    }
  }
  validate281.errors = vErrors;
  return errors === 0;
}
var pattern118 = new RegExp("^[^\\s\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}](?:(?:[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]|\\u200d){0,253}[^\\s\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}])?$", "u");
function validate283(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data)) {
    if (data.length > 50) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
    if (data.length < 1) {
      const err1 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err1]);
      errors++;
    }
    const len0 = data.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data[i0];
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
    let i1 = data.length;
    if (i1 > 1) {
      const indices0 = Object.create(emptyObj0);
      for (; i1--; ) {
        let item0 = data[i1];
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
function validate280(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(func0.call(schema110.properties, key0) || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.enabled !== void 0 && func0.call(data, "enabled")) {
      if (typeof data.enabled !== "boolean") {
        const err1 = { instancePath: instancePath + "/enabled", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data.trigger !== void 0 && func0.call(data, "trigger")) {
      let data1 = data.trigger;
      if (!(data1 === "issue.opened" || data1 === "issue.labeled" || data1 === "issue.unlabeled" || data1 === "issue.assigned" || data1 === "issue.commented" || data1 === "issue.closed" || data1 === "issue.reopened" || data1 === "issue.status-changed" || data1 === "issue.matched" || data1 === "pr.opened" || data1 === "pr.ready" || data1 === "pr.review-requested" || data1 === "pr.reviewed" || data1 === "pr.checks-failed" || data1 === "pr.checks-passed" || data1 === "pr.conflicted" || data1 === "pr.needs-care" || data1 === "pr.merged" || data1 === "pr.closed" || data1 === "release.published" || data1 === "workflow.completed" || data1 === "branch.pushed" || data1 === "branch.red" || data1 === "alert.opened" || data1 === "run.ended" || data1 === "merges" || data1 === "schedule")) {
        const err2 = { instancePath: instancePath + "/trigger", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data.at !== void 0 && func0.call(data, "at")) {
      let data2 = data.at;
      if (typeof data2 === "string") {
        if (!pattern116.test(data2)) {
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
    if (data.count !== void 0 && func0.call(data, "count")) {
      if (!validate281(data.count, { instancePath: instancePath + "/count", parentData: data, parentDataProperty: "count", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate281.errors);
        errors = vErrors.length;
      }
    }
    if (data.filter !== void 0 && func0.call(data, "filter")) {
      let data4 = data.filter;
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
    if (data.flow !== void 0 && func0.call(data, "flow")) {
      if (!validate276(data.flow, { instancePath: instancePath + "/flow", parentData: data, parentDataProperty: "flow", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate276.errors);
        errors = vErrors.length;
      }
    }
    if (data.step !== void 0 && func0.call(data, "step")) {
      if (!validate278(data.step, { instancePath: instancePath + "/step", parentData: data, parentDataProperty: "step", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate278.errors);
        errors = vErrors.length;
      }
    }
    if (data.activeHours !== void 0 && func0.call(data, "activeHours")) {
      if (!validate95(data.activeHours, { instancePath: instancePath + "/activeHours", parentData: data, parentDataProperty: "activeHours", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate95.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxRunsPerWindow !== void 0 && func0.call(data, "maxRunsPerWindow")) {
      let data20 = data.maxRunsPerWindow;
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
    if (data.precheck !== void 0 && func0.call(data, "precheck")) {
      let data23 = data.precheck;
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
    if (data.waitHours !== void 0 && func0.call(data, "waitHours")) {
      let data26 = data.waitHours;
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
    const held = RULE in form ? void 0 : heldBy(form, key);
    if (!held) break;
    place += form["type"] === "array" ? `[${key}]` : `.${shown(key)}`;
    form = held;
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

// node_modules/@cedarloom/config/src/flow-select.mjs
var MAX_RULES = 50;
var MAX_LIST = 50;
var RULES = `must be a list of at most ${MAX_RULES} rules`;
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
var SELECT_SCHEMA = ownRule(RULES, {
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
  if (Array.isArray(override) && override.length > MAX_RULES) return { rules: [...base], errors: [`${path}: ${RULES}`] };
  const errors = [.../* @__PURE__ */ new Set([
    ...Array.isArray(override) ? override.flatMap((rule, i) => ruleErrors(rule, `${path}[${i}]`, layer)) : [],
    ...formErrors("flow.select", SELECT_SCHEMA, override, path, { ignored })
  ])];
  if (errors.length) return { rules: [...base], errors };
  const known = (o, allowed) => Object.keys(o).every((k) => k.startsWith("//") || allowed.includes(k));
  const kept = override.filter((r) => known(r, ["when", "template", "step"]) && known(r.when, Object.keys(WHEN)));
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
  accounts: named("Account usage readers", fields(Object.fromEntries(AGENTS.map((agent2) => [agent2, named(`${AGENT_NAMES[agent2]} usage reader`, ruled(providerRule, { anyOf: [{ enum: [...ACCOUNTS_PROVIDERS] }, pattern(EXTENSION_PROVIDER, "An accounts provider of an approved extension, <extension id>/<provider>.")], description: `The accounts provider that reads ${agent2} account usage.` }))])), "The accounts provider per worker agent.")),
  usage: named("Account usage limits", fields({ lines: named("Usage limits per agent", fields(Object.fromEntries(AGENTS.map((agent2) => [agent2, named(`${AGENT_NAMES[agent2]} limits`, fields(Object.fromEntries(Object.entries(USAGE_LINES).map(([w, pct]) => [w, named(`${AGENT_NAMES[agent2]}: ${WINDOW_TITLES[w]}`, ruled(`must be a percent from ${RANGE.usageLine[0]} to ${RANGE.usageLine[1]}`, { type: "number", minimum: RANGE.usageLine[0], maximum: RANGE.usageLine[1], default: pct, description: `The used percent of the ${w} window at which the watcher starts no more workers.` }))])), `The ${agent2} account's lines.`))])), "The usage lines per agent.")) }, "The usage of this machine's accounts."))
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
  const from = ASKS_FROM[level];
  return from !== null && rankOf(risk, RISKS) >= rankOf(from, RISKS);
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
  const block = rows.flatMap((r) => r.block ?? []);
  return { allow: allow === void 0 ? [] : [allow], block: block.filter((e, i) => block.findIndex((o) => same(o, e)) === i) };
}
var everywhere = (doc, a, current2) => {
  const scopes = [current2, ...contextsOf(doc).map(([level, layers2]) => scopeOf(a, [settingOf(doc).levels?.[level], ...layers2.map(([, l]) => l)]))];
  const block = scopes.flatMap((s) => s.block);
  return { allow: scopes.flatMap((s) => s.allow), block: block.filter((e, i) => block.findIndex((o) => same(o, e)) === i) };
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
  const risks = risksOf(a), row = merged[0], takes = `${path}: takes "ask" or the highest risk class it answers at, not an answer per class`;
  const open = risks.find((r) => merged.some((m) => m[r] !== row[r]));
  if (open) return `${takes}; ${open} has no match: it is left to the level, which answers it differently in your owners and repos entries; set "upTo" in each`;
  const at = risks.findIndex((r, i) => i > 0 && row[r] !== "ask" && row[r] !== row[risks[i - 1]]);
  if (at > 0) return `${takes}; ${risks[at]} has no match: it answers ${row[risks[at]]} where ${risks[at - 1]} answers ${row[risks[at - 1]]}, and a row gives one answer up to a class and asks above it`;
  const lists = isObject(value) && isScoped(a) ? Object.fromEntries((project ? ["block"] : ["allow", "block"]).filter((l) => value[l] !== void 0).map((l) => [l, value[l]])) : {};
  const form = upToOf(a, row);
  return `${takes}; write "${a}": ${shown(JSON.stringify(Object.keys(lists).length ? { ...form === "ask" ? { answer: form } : form, ...lists } : form))}`;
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
      const places = [...isBuiltIn2 ? [] : [[`autonomy.levels.${level}`, levels[level]]], ...layers2];
      for (const [i, [path, set]] of places.entries()) {
        const value = set?.[a];
        row = over(row, value);
        if (!isPerClassRow(value) || places.slice(i + 1).some(([, later]) => answers(later?.[a]))) continue;
        const at = `${path}.${a}`, held = found.get(at) ?? { a, value, merged: [] };
        held.merged.push(row);
        found.set(at, held);
      }
    }
  }
  return [...found].map(([path, { a, value, merged }]) => rowRefusal(path, a, value, merged, false));
}
var isPerClassGates = holdsClasses;
function gatesOver(rows, gates) {
  if (!isObject(gates)) return rows;
  const from = RISKS.find((r) => rows[r].recheck === "always") ?? "never", { recheck } = rows.low, own2 = isObject(gates["recheck"]) ? gates["recheck"] : {};
  const starts = (key) => {
    const set = gates[key];
    return STARTS.includes(set) ? { [key]: set } : {};
  };
  const next = gatesByRisk({ ...GATES, ...starts("review"), ...starts("spec"), ...starts("securityReview"), ...typeof gates["fixRounds"] === "number" ? { fixRounds: gates["fixRounds"] } : {}, ...typeof gates["criticalFixRounds"] === "number" ? { criticalFixRounds: gates["criticalFixRounds"] } : {}, recheck: { from, below: recheck === "always" ? "blocking" : recheck, ...own2 } });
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
    const from = RISKS.findIndex((r) => rows[r][field2]), gap = from < 0 ? void 0 : RISKS.slice(from).find((r) => !rows[r][field2]);
    if (gap) none.push(`${field2} of ${gap}, which is off where ${RISKS[from]} has it on`);
    else form[field2] = RISKS[from] ?? "never";
  }
  if (sets("recheck")) {
    const always = RISKS.findIndex((r) => rows[r].recheck === "always"), from = always < 0 ? RISKS.length : always, { recheck: below } = rows.low;
    const gap = RISKS.find((r, i) => i >= from ? rows[r].recheck !== "always" : rows[r].recheck !== below);
    if (gap) none.push(`recheck of ${gap}, which is ${rows[gap].recheck} where ${RISKS[RISKS.indexOf(gap) - 1]} is ${rows[RISKS[RISKS.indexOf(gap) - 1]].recheck}`);
    else form.recheck = { from: RISKS[from] ?? "never", ...from > 0 ? { below } : {} };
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
var matches = (entry, thing, unread) => Object.entries(entry).every(([field2, glob]) => {
  const value = thing[field2];
  return value === void 0 ? false : value === null ? unread : [value].flat().some((v) => hit(field2, glob, v));
});
function inScope(scope, value, nested = false) {
  if (value === void 0) return !scope.allow.length && !scope.block.length;
  if (typeof value === "object") return !scope.block.some((e) => matches(e, value, true)) && scope.allow.every((list3) => list3.some((e) => matches(e, value, false)));
  const glob = (e) => Object.values(e)[0];
  const parts = value.split(".");
  const keys = nested ? parts.map((_, i) => parts.slice(0, i + 1).join(".")) : [value];
  const hits = (e) => keys.some((k) => globMatcher(glob(e))(k));
  const below = (e) => {
    const g = glob(e);
    const head = g.split(/[*?]/)[0];
    return nested && (head.startsWith(`${value}.`) || head !== g && `${value}.`.startsWith(head));
  };
  return !scope.block.some((e) => hits(e) || below(e)) && scope.allow.every((list3) => list3.some(hits));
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
  const places = [["user", settingOf(user)], ...repo ? [["owner", ownerOf(watch, repo)?.autonomy], ["local", entryOf(watch, repo)?.autonomy]] : []];
  const lastThat = (sets) => places.findLast(([, its]) => its !== void 0 && sets(its))?.[0] ?? "default";
  const mergeLayer = RISKS.some((r) => answers2.merge[r] !== untightened[r]) ? "project" : lastThat((its) => its.level !== void 0 || its.actions?.merge !== void 0);
  const from = places.findLast(([, its]) => its?.approvePlans !== void 0)?.[1]?.approvePlans ?? "never", asked = tighten.approvePlans ?? "never";
  const isEarlier = rankOf(asked, STARTS) < rankOf(from, STARTS);
  return {
    settings: {
      autonomy: { level: tighter ?? own2, approvePlans: isEarlier ? asked : from },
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
    const { answers: answers2, readyAt, scopes, known } = settingsOf(line.repo);
    const would = action === "ready" ? readyAt[risk] : answers2[action][risk];
    const scope = SCOPED.includes(action) ? scopes[action] : null;
    if (would !== "ask" && (!known || scope?.allow.length || scope?.block.length)) result.notReplayable++;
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
  return { type: "object", propertyNames: { enum: [...ACTIONS] }, additionalProperties: { anyOf: [answer, row(RISKS), ...SCOPED.map(scopedRow)] }, allOf: [{ type: "object", properties: Object.fromEntries(ACTIONS.map((a) => [a, named(ACTION_TITLES[a], rowOf(a))])) }], description };
}
var LEVEL_FORM = named("How much runs without you", { anyOf: [{ enum: [...AUTONOMY] }, { type: "string", description: "A name of levels." }], description: "The highest risk CedarLoom decides without you: none, low, medium, high, or full for every risk; or a level of levels." });
var APPROVE_FORM = named("Approve plans first", { enum: [...STARTS], description: "The risk class from which no build starts before you accept the ticket's text with the planAccepted label: that class and every higher one, at every level; never asks for none." });
var entryAutonomy = () => named("What runs without you", inCode("it may name a level of the config's own levels, and settings-actions.mjs checks the rows of every layer", fields({
  level: LEVEL_FORM,
  approvePlans: APPROVE_FORM,
  actions: named("What runs without asking", actionsForm("Rows over its level's, per action; the repository's entry's over its owner's."))
}, "What CedarLoom does there without you, over the user config's autonomy.")));
var actionForms = () => ({
  autonomy: named("What runs without you", inCode("it may name a level of its own levels, and a row's things and classes differ per action", fields({
    level: LEVEL_FORM,
    approvePlans: { ...APPROVE_FORM, default: "never" },
    actions: named("What runs without asking", actionsForm("What CedarLoom does without you, per action: ask, notify or allow; for questions, merge, cappedStop and ready ask, or the highest risk class it is done at (upTo), over the level's rows in every repository; an owner's or a repository's entry goes over these.")),
    levels: named("Your own levels", { type: "object", additionalProperties: actionsForm("A level's rows per action; a row it leaves out asks."), description: "Your own levels by name: tables of what CedarLoom does without you per action." })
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
  pluginAgent: named("Agent for plugin installs", { enum: [...PLUGIN_AGENTS], default: d.pluginAgent, description: "The agent whose plugin install the cedarloom command runs." }),
  workerPermissionMode: named("Claude worker permissions", { enum: [...WORKER_MODES], default: d.workerPermissionMode, description: "The permission mode a Claude worker runs in." }),
  workers: named("Worker credentials", fields({
    tokens: named("Code and issue tokens", fields(Object.fromEntries(TOKEN_PROVIDERS.map((name) => [name, named(`${TOKEN_TITLES[name]} token`, name === "github" ? ruled(GITHUB_TOKEN_RULE, { anyOf: [secretSchema("A sandboxed worker's token for the github provider, narrowed to the watched repositories."), exactly({ app: APP_FORM }, "A GitHub App credential.")], description: "A sandboxed worker's GitHub token source: a secret file/command or a GitHub App { app: { client, key, approve } }." }) : secretSchema(`The token for the ${name} provider, narrowed to the watched repositories: a sandboxed worker's, and the watcher's where its environment has none.`))])), "The token of each repository and issue provider, by provider name: a sandboxed worker gets those of its repository, and the watcher reads those its environment lacks.")),
    models: named("Open model keys", fields(Object.fromEntries(Object.entries(MODEL_ENV).map(([name, env2]) => [name, named(MODEL_TITLES[name], "baseUrl" in env2 ? endpointSchema("The address of your own OpenAI-compatible endpoint, as OpenCode workers and the watcher reach it, with its key where it takes one.") : secretSchema(`The API key of the ${name} route, for the watcher's route check and its OpenCode workers.`))])), "The key of each open-model route, by its OpenCode provider id: the watcher checks the route with it where its environment has none, and hands it to OpenCode workers and to no other agent.")),
    ...Object.fromEntries(SECRETS.map((key) => [key, named(SECRET_TITLES[key], secretSchema(SECRET_DESCRIPTIONS[key]))]))
  }, "The credentials of a sandboxed worker, and the keys of the open-model routes.")),
  session: named("Where sessions run", { ...SESSION_FORM, default: d.session }),
  sandbox: named("Worker sandbox", { enum: [...SANDBOXES], default: d.sandbox, description: "What a plain session worker runs inside: none, srt (macOS and Linux, Claude workers only), or podman or docker, a container of the repository's shared dev container image (Claude, Codex or experimental Antigravity workers)." }),
  // An empty list would read as no hosts and open the network: only a missing key means open.
  sandboxDomains: named("Hosts sandbox may reach", ruled("must be a non-empty list of host names, as api.example.com or *.example.com, with no scheme, port or path; leave it out for the open network", { type: "array", minItems: 1, items: pattern(HOST_NAME, "A host name, as api.example.com or *.example.com."), description: "The only hosts a worker with sandbox srt reaches; unset, its network stays open." })),
  sandboxNetwork: named("Container network", ruled("must be the name of an engine network, as none, of letters, digits, ., _ and -", { ...pattern(NETWORK, "An engine network name, as none."), description: "The engine network a worker in a container sandbox joins, as none; unset, the engine's own, which is open." })),
  sandboxRuntime: named("Container runtime", ruled("must be the name of a runtime the engine knows, as runsc, of letters, digits, ., _ and -", { ...pattern(RUNTIME, "The name of a runtime the engine knows, as runsc."), description: "The OCI runtime a worker in a container sandbox runs under, as runsc for gVisor, experimental but for runsc on Docker; unset, the engine's default." })),
  terminalCommand: named("Command opening a terminal", ruled("must be a list of non-empty strings, the program first", { type: "array", items: strings, minItems: 1, description: "The command that opens a terminal, the program first; the platform default when unset." })),
  worktreesBesideClone: named("Worktrees beside the clone", bool("On puts worker worktrees beside the clone.", d.worktreesBesideClone)),
  containerEngine: named("Container engine to check", ruled(`must be ${CONTAINER_SANDBOXES.map((e) => `"${e}"`).join(" or ")}, the engines the machine checks know`, { enum: [...CONTAINER_SANDBOXES], description: "The container engine whose failure holds the watcher's starts; with sandbox podman or docker, that same one." }))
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
  alerts: named("Security alerts", fields({
    enabled: named("Read security alerts", bool("Off keeps the watcher from reading the repository's security alerts.", d.alerts.enabled))
  }, "The watcher's security alerts; flow.triggers.alerts starts their fixes.")),
  notify: named("Where notifications go", fields({
    ntfy: named("Notify through ntfy", secretSchema("The https URL of an ntfy topic, which is a secret: a file that holds it or a command that prints it.")),
    chat: named("Chats to notify", { type: "array", items: ruled(CHAT_RULE, {
      type: "object",
      additionalProperties: false,
      required: ["service"],
      minProperties: 2,
      maxProperties: 2,
      properties: { service: { enum: [...CHATS], description: "The chat service." }, file: SECRET_FILE, command: SECRET_COMMAND }
    }), description: "Chats that get every notification, each by its service and the https URL of its incoming webhook, which is a secret: a file that holds it or a command that prints it." }),
    heartbeat: named("Heartbeat check address", secretSchema("The https ping URL of a heartbeat check, which is a secret: a file that holds it or a command that prints it.")),
    command: named("Program to notify with", ruled("must be a list of non-empty strings, the absolute path of the program first", { type: "array", minItems: 1, prefixItems: [pattern(ABSOLUTE, "The absolute path of the program.")], items: strings, description: "A program and its arguments, run with no shell, that gets each notification as one JSON line on stdin." })),
    providers: named("Extensions to notify with", ruled("must be a list of <extension id>/<provider>, each once", { type: "array", uniqueItems: true, items: pattern(EXTENSION_PROVIDER, "A notify provider of an approved extension, as <extension id>/<provider>."), description: "Notify providers of approved extensions, each of which gets every notification." }))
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
  branchRules: named("Branch rule checks", fields({
    signedCommits: named("Require signed commits", bool("Each commit needs a verified signature. Its worker re-signs.")),
    linearHistory: named("Forbid merge commits", bool("No merge commit lands on the branch.")),
    mergeMethods: named("Allowed merge methods", orOff("a non-empty list of merge, squash and rebase", list2({ enum: [...METHODS] }), "The merge methods allowed, squash among them, as CedarLoom merges by squash only.")),
    requiredChecks: named("Required green checks", orOff("a non-empty list of check names", list2(strings), "Checks that must be green, by name.")),
    upToDate: named("Require up-to-date branch", bool("The head must hold the tip of the branch it merges into.")),
    approvals: named("Required approvals", orOff(`a whole number from ${RANGE2.approvals[0]} to ${RANGE2.approvals[1]}`, whole(RANGE2.approvals, "The approvals."), "The approving reviews a pull request needs.")),
    codeOwners: named("Code owner review", offOnly("Off: a missing code owner review is not named.")),
    lastPushApproval: named("Approval after last push", offOnly("Off: a missing approval after the last push is not named.")),
    resolvedThreads: named("Require resolved review threads", bool("Every review thread must be resolved.")),
    requiredReviewers: named("Required team reviews", offOnly("Off: a missing review of a team the host requires by path is not named.")),
    commitPattern: named("Commit message pattern", orOff(PATTERNS, patterns, "What each commit message must match, or with negate must not. A regex is RE2, as GitHub reads it.")),
    branchPattern: named("Branch name pattern", orOff(PATTERNS, patterns, "What the name of a pushed branch must match, or with negate must not.")),
    pathLimits: named("File and path limits", orOff("an object of paths, extensions, maxPathLength and maxFileSize", { type: "object", additionalProperties: false, minProperties: 1, properties: { paths: list2(strings), extensions: list2(strings), maxPathLength: whole(RANGE2.maxPathLength, "Characters."), maxFileSize: whole(RANGE2.maxFileSize, "Bytes.") } }, "Path globs and extensions no commit may change, the longest path in characters and the largest file in bytes."))
  }, "The checks of the host's branch rules. Unset, a rule is checked where the host has it; off turns its check off; any other value is checked beside the host's, and the stricter of the two holds. A project config only adds."))
});

// node_modules/@cedarloom/config/src/settings-flow.mjs
import { isDeepStrictEqual } from "node:util";

// node_modules/@cedarloom/hosts/src/agent/antigravity.mjs
import { execFileSync as execFileSync2 } from "node:child_process";

// node_modules/@cedarloom/hosts/src/agent/installs.mjs
import { spawnSync } from "node:child_process";
import { existsSync as existsSync2, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname as dirname2, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// node_modules/@cedarloom/shared/src/codex-cache.mjs
import { readdirSync } from "node:fs";
var SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
var order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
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
function codexVersions(cache) {
  let names2;
  try {
    names2 = readdirSync(cache, { withFileTypes: true }).filter((e) => e.isDirectory() && /^[\w.+-]+$/.test(e.name) && !/^\.\.?$/.test(e.name)).map((e) => e.name);
  } catch {
    return [];
  }
  return names2.sort((a, b) => Number(b === "local") - Number(a === "local") || compareVersions(b, a));
}

// node_modules/@cedarloom/hosts/src/agent/installs.mjs
var servesHost = (folder, agent2) => existsSync2(join(folder, HOSTS[agent2].hookFile));
var absolute = (p) => typeof p === "string" && isAbsolute(p);
function agyInstall(env2) {
  const listed = spawnSync("agy", ["plugin", "list", "--json"], { env: env2, encoding: "utf8", timeout: 15e3, killSignal: "SIGKILL", windowsHide: true });
  try {
    const plugins = listed.status === 0 ? JSON.parse(listed.stdout) : [];
    const entry = Array.isArray(plugins) ? plugins.find((p) => p?.name === "cedarloom") : void 0;
    return entry && { ...absolute(entry.path) ? { path: entry.path } : {}, enabled: entry.enabled === true };
  } catch {
    return void 0;
  }
}
var openCodeConfigs = (env2) => ["opencode.json", "opencode.jsonc"].map((name) => join(HOSTS.opencode.stateFolder(env2), name));
var openCodeConfig = (env2) => {
  const files = openCodeConfigs(env2);
  return files.findLast((file) => existsSync2(file)) ?? files[0];
};
function openCodePlugin(text2, file, env2, serves) {
  const name = "cedarloom", config = json(text2.replace(/^\uFEFF/, ""));
  const list3 = (key) => {
    const value = isObject(config) ? config[key] : void 0;
    return Array.isArray(value) ? value : [];
  };
  const entries2 = [
    ...list3("plugin").map((e) => Array.isArray(e) && e.length === 2 ? { package: e[0], options: e[1] } : typeof e === "string" ? e : void 0),
    ...list3("plugins")
  ];
  const folderOf = (e) => {
    if (!/^(\.{0,2}\/|~\/|file:\/\/)/.test(e)) return void 0;
    try {
      return e.startsWith("~/") ? join(env2["HOME"] || homedir(), e.slice(2)) : resolve(dirname2(file), e.startsWith("file://") ? fileURLToPath(e) : e);
    } catch {
      return void 0;
    }
  };
  const ours = (folder) => {
    if (!serves(folder)) return false;
    try {
      return JSON.parse(readFileSync(join(folder, "package.json"), "utf8")).name === name;
    } catch {
      return false;
    }
  };
  const matches2 = (p) => p === "*" || p === name || p.endsWith(".*") && name.startsWith(p.slice(0, -1));
  let path, enabled;
  for (const e of entries2) {
    const off = typeof e === "string" && e.startsWith("-");
    const target = isObject(e) ? e["options"] === void 0 || isObject(e["options"]) ? e["package"] : void 0 : off ? e.slice(1) : e;
    if (typeof target !== "string") continue;
    const folder = off ? void 0 : folderOf(target);
    if (folder === void 0) {
      if (matches2(target)) enabled = !off;
    } else if (ours(folder)) {
      path ??= folder;
      enabled = true;
    }
  }
  return { path, enabled };
}
function openCodeInstall(env2, serves = (folder) => servesHost(folder, "opencode")) {
  let found, on;
  for (const file of openCodeConfigs(env2)) {
    let text2;
    try {
      text2 = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const { path, enabled } = openCodePlugin(text2, file, env2, serves);
    if (path !== void 0) found ??= { path, file };
    on = enabled ?? on;
  }
  return found && { ...found, enabled: on === true };
}

// node_modules/@cedarloom/hosts/src/agent/usage.mjs
import { execFile, spawn } from "node:child_process";
import { homedir as homedir2 } from "node:os";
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
var json2 = (text2, what) => {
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
var env = () => ({ LC_ALL: "C", HOME: homedir2(), PATH: process.env["PATH"] ?? "", ...process.env["CODEX_HOME"] ? { CODEX_HOME: process.env["CODEX_HOME"] } : {} });
var call = async (file, args2) => (await promisify(execFile)(file, args2, { encoding: "utf8", env: env(), timeout: CALL_MS, killSignal: "SIGKILL", maxBuffer: 16 << 20, windowsHide: true })).stdout;
function converse(file, args2, childEnv, name, first, reply) {
  const child = spawn(file, args2, { cwd: homedir2(), env: childEnv, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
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
  const open = name.endsWith(")") ? name.indexOf("(", name.lastIndexOf(")", name.length - 2) + 1) : -1;
  return open < 0 ? name : name.slice(0, open).trimEnd();
};
function parseAgyUsage(usageText, modelsText) {
  const doc = json2(usageText, "agy usage");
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
  let whole2 = "";
  for (let i = at; i < events.length; i++) {
    if (events[i]?.["event"] === "result") return { text: whole2, parts };
    const step = stepOf(events[i]);
    if (step?.["conversation_id"] !== first["conversation_id"]) continue;
    if (Number(step?.["step_index"]) > Number(first["step_index"])) return { text: whole2, parts };
    if (step?.["step_index"] !== first["step_index"]) continue;
    whole2 += text(step?.["text_delta"]);
    parts.push(i);
    if (step?.["state"] === "DONE") return { text: whole2, parts };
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
  const after = (from) => nextClock(from, Number(hour), Number(minute), half, day);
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
  const runs = [];
  for (const line of output.split("\n")) {
    let v;
    try {
      v = JSON.parse(line);
    } catch {
      continue;
    }
    if (v?.type !== "result") continue;
    if (Number(v.result_index) > 0) runs.pop();
    runs.push({ session: typeof v.session_id === "string" && SESSION_ID.test(v.session_id) ? v.session_id : null, stopped: Number(v.subagent_stats?.killed?.system) > 0 });
  }
  return runs;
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
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync as readdirSync2, readFileSync as readFileSync3 } from "node:fs";
import { createHash } from "node:crypto";
import { basename as basename2, join as join4, relative } from "node:path";
import { createInterface as createInterface2 } from "node:readline";

// node_modules/@cedarloom/hosts/src/agent/guard-probe.mjs
import { spawnSync as spawnSync2 } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as join2 } from "node:path";
var input = (cwd) => JSON.stringify({ hook_event_name: "PreToolUse", session_id: "cedarloom-probe", cwd, tool_name: "Bash", tool_input: { command: "gh pr merge 1 --squash" }, permission_mode: "default" });
function guardProblem(script, args2 = []) {
  const node = program("node");
  if (!node) return "node is not on the PATH";
  const state = mkdtempSync(join2(tmpdir(), "cedarloom-guard-"));
  try {
    const out = spawnSync2(node, [script, ...args2], { cwd: state, env: { ...process.env, XDG_STATE_HOME: state, CEDARLOOM_STATE_DIR: "", CLAUDE_PLUGIN_DATA: state }, input: input(state), encoding: "utf8", timeout: 3e4, killSignal: "SIGKILL" });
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
  let open;
  for (const line of text2.split("\n").map((l) => l.trim())) {
    if (open !== void 0) {
      if (open === "'''" ? line.includes(open) : /(?<!\\)"""/.test(line)) open = void 0;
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
    if (multi !== void 0 && code.split(multi).length === 2) open = multi;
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
      const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        const stat = fstatSync(fd);
        if (stat.isDirectory()) {
          hash2.update("directory");
          pending.push(...readdirSync2(path).sort((a, b) => Buffer.compare(Buffer.from(b), Buffer.from(a))).map((entry) => join4(path, entry)));
        } else if (stat.isFile() && path !== root) {
          const bytes = readFileSync3(fd);
          if (bytes.length !== stat.size) return null;
          hash2.update("file").update(length(stat.size)).update(bytes);
        } else return null;
      } finally {
        closeSync(fd);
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
    const fd = openSync(join4(folder, "hooks", "codex.json"), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      if (fstatSync(fd).isFile()) hooks = JSON.parse(readFileSync3(fd, "utf8")).hooks ?? {};
    } finally {
      closeSync(fd);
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
      lstatSync(path);
      return true;
    } catch {
      return false;
    }
  };
  const holds = (checkout) => {
    const dir = join4(checkout, ".codex");
    return there(dir) && (!lstatSync(dir).isDirectory() || CODEX_HOOK_FILES.some((name) => there(join4(dir, name))));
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
  const doc = json2(text2, "codex-auth");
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
  const from = m[1] === void 0 ? at : new Date(Number(m[3]), month, Number(m[2])).getTime() - 1;
  return { resetsAt: boundedReset(nextClock(from, Number(m[4]), Number(m[5]), m[6]), at) };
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
import { spawnSync as spawnSync3 } from "node:child_process";
import { lstatSync as lstatSync2, readdirSync as readdirSync3, readFileSync as readFileSync4 } from "node:fs";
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
    return readdirSync3(folder, { withFileTypes: true }).some((entry) => {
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
      return lstatSync2(path);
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
  const listed = spawnSync3(copilot.program, ["plugin", "list", "--json"], { env: env2, encoding: "utf8", timeout: 15e3, killSignal: "SIGKILL", windowsHide: true });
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
    const data = lastJson(output, (v) => v["type"] === "session.error" && v["agentId"] === void 0)?.["data"];
    return isObject(data) && ["quota", "rate_limit"].includes(data["errorType"]) ? { resetsAt: null } : null;
  },
  // By the events its SDK documents (https://github.com/github/copilot-sdk/blob/main/docs/features/streaming-events.md).
  said: ({ type, data }) => !isObject(data) ? [] : type === "assistant.message" ? [text(data["content"])] : type === "tool.execution_start" ? [toolCall(data["toolName"], data["arguments"])] : type === "session.error" ? [text(data["message"])] : [],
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
import { lstatSync as lstatSync3 } from "node:fs";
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
      lstatSync3(path);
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
  const run = reviews ? agent(name).reviewRun?.(model, effort) : void 0;
  return { agent: name, model, ...effort === void 0 ? {} : { effort }, ...run ? { run } : {} };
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
  const applyListRole = (target, targetFloors, roleName, raw, layer, at, lowered, stays) => {
    if (raw === void 0) return;
    const byRisk = isObject(raw) && !isSpec(raw);
    const items = byRisk ? entries(raw).filter(([k]) => RISKS.includes(k)).map(([k, v]) => [k, v, `${at}.${roleName}.${k}`]) : RISKS.map((r) => [r, raw, `${at}.${roleName}`]);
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
    models: named("Models by role", inCode("modelErrors holds each model and effort to its agent and names the grade, list or class it reads", fields({
      build: named("Models that build", { anyOf: [buildEntry, riskMap(buildEntry)] }),
      review: named("Models that review", { anyOf: [reviewEntry, riskMap(reviewEntry)] }),
      verify: named("Models that verify", { anyOf: [role, riskMap(role)] }),
      fableFallback: named("When Fable is full", { anyOf: [{ const: "wait" }, candidate2()], default: "wait", description: `What runs when every account's Fable bucket is full: "wait" (default) or a candidate of the same risk level.` }),
      light: named("Model for light tasks", role),
      ...Object.fromEntries(MONITOR_ROLES.map((r) => [r, named(MONITOR_TITLES[r], { ...role, default: shipped[r] })]))
    }, "The model of each role: a grade, candidates { agent, model, effort }, or a per-risk-level map for build, review and verify; a reviewer may also be a command. The loader checks each model and effort for its agent."))),
    agents: named("Agents for graded roles", inCode("each agent needs its grades row", { type: "array", items: { enum: [...AGENTS] }, minItems: 1, uniqueItems: true, default: d.agents, description: "The agents a graded role runs on, in order; each needs a grades row." })),
    grades: named("Models behind each grade", inCode("as models", fields(Object.fromEntries(AGENTS.map((agent2) => [agent2, named(`${AGENT_NAMES[agent2]} models`, HOSTS[agent2].grade === "openModels" ? fields(Object.fromEntries(GRADES.map((g) => [g, named(`${AGENT_NAMES[agent2]}, ${g} grade: models`, { type: "array", minItems: 1, items: { type: "object", required: ["model"], additionalProperties: false, properties: { model: { type: "string", pattern: OPEN_MODEL.source } } } })])), "The open models of each grade, each by its Hugging Face repo id, first one first; each runs on the first model provider that takes it.") : HOSTS[agent2].grade === "models" ? fields(Object.fromEntries(GRADES.map((g) => [g, named(`${AGENT_NAMES[agent2]}, ${g} grade: models`, { type: "array", minItems: 1, items: { type: "object", required: ["model"], additionalProperties: false, properties: { model: { type: "string" } } } })])), "The antigravity models of each grade, each scored against its own quota group.") : fields(Object.fromEntries(GRADES.map((g) => [g, named(GRADE_TITLES[g], { type: "object", required: ["model"], properties: { model: named(`${AGENT_NAMES[agent2]}, ${g} grade: model`, { type: "string" }), effort: named(`${AGENT_NAMES[agent2]}, ${g} grade: effort`, { type: "string" }) } })])), `The ${agent2} model and effort of each grade.`))])), "The model and effort of each grade per agent, over the defaults; Antigravity's models and OpenCode's open models.")))
  };
}

// node_modules/@cedarloom/shared/src/run-files.mjs
var TRIGGER_NAME = /^[a-z][a-z0-9-]{0,62}[a-z0-9]$/;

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
  const from = Number(h1) * 60 + Number(m1), to = Number(h2) * 60 + Number(m2), at = now.getHours() * 60 + now.getMinutes();
  return from < to ? at >= from && at < to : at >= from || at < to;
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
  const runs = given.maxRunsPerWindow, before = prior.maxRunsPerWindow;
  if (runs && before && (runs.runs > before.runs || runs.minutes < before.minutes)) {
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
  const runs = Object.entries(RUN_TRIGGERS).flatMap(([name, template]) => [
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
    ...Object.fromEntries(runs),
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
    const takes = name === "alerts" ? [...EVENT_FIELDS, "waitHours"] : READ_TRIGGERS.includes(name) ? EVENT_FIELDS : [...RUN_FIELDS.filter((f) => !ownRole || f !== "models"), ...name === "triage-opened" ? [] : [name.endsWith("-merges") ? "count" : "at"]];
    for (const key of Object.keys(entry).filter((k) => !takes.includes(k) && !k.startsWith("//"))) {
      const why = (label || key !== "filter" ? BOUND[key] : void 0) ?? (Object.hasOwn(TRIGGER["properties"], key) ? "does not apply to it" : "is not a trigger field");
      found.push(`${path}.${name}.${key}: the default trigger ${name} takes only ${takes.join(", ")}; its ${key} ${why}`);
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
  enabled: named("Trigger is on", bool("On switches the trigger on: the user, owner and local configs each override the ones before them; a project config may only switch it off.")),
  trigger: named("Event that starts it", { enum: [...TRIGGER_KINDS], description: "The event kind that fires this trigger." }),
  at: named("When it runs", ruled(SCHEDULE_AT_RULE, pattern(SCHEDULE_AT, `Schedule time (${SCHEDULE_AT_RULE}), in timezone.`))),
  count: named("Merges before it fires", whole(COUNT, "For a merges trigger: how many merges to the default branch since the watcher last fired it fire it, bots' merges left out.")),
  filter: named("Which events count", fields(Object.fromEntries(FILTER_KEYS.map((key) => [key, named(FILTER_TITLES[key], ruled(`must be a list of 1 to ${MAX_FILTER} different names, each 1 to 255 characters without a control or format character (but a zero-width joiner inside it) or a space at either end`, {
    type: "array",
    minItems: 1,
    maxItems: MAX_FILTER,
    uniqueItems: true,
    items: { type: "string", pattern: FILTER_NAME.source },
    description: `Names that narrow the events of ${TRIGGER_KINDS.filter((kind) => TRIGGER_EVENTS[kind].filter.some((f) => f.key === key)).join(", ")} (the event catalog).`
  }))])), "Event filters: only the fields the event declares in the event catalog.")),
  flow: named("Flow it starts", ruled("must be a flow id, as builtin/implement-review", pattern(TEMPLATE_ID, "The id of the flow to run, as builtin/implement-review."))),
  step: named("Step to start at", ruled("must be a step id", pattern(STEP_ID, "Optional step id to start at."))),
  activeHours: named("Hours it may run", ruled(HOURS_RULE, pattern(HOURS, "Time window as HH:MM-HH:MM, in timezone."))),
  timezone: named("Time zone", inCode("the runtime says which zones it knows", { type: "string", description: "IANA time zone of at and activeHours, as Europe/Berlin; without it the watcher machine's local time." })),
  maxRunsPerWindow: named("Limit on its runs", { ...fields({
    runs: named("Most runs", whole(RANGE3.runs, "Maximum runs allowed in the window.")),
    minutes: named("Within this many minutes", whole(RANGE3.minutes, "Rolling window length in minutes."))
  }, "Rate limit for how many runs this trigger may start within a rolling window."), required: ["runs", "minutes"] }),
  models: named("Models for its runs", inCode("candidateErrors holds each candidate to its agent, as models.build", {
    type: "array",
    minItems: 1,
    description: "The candidates its runs' build steps run on, as a model override: each { agent, model, effort }, as models.build takes them.",
    items: { type: "object", required: ["agent", "model"], properties: { agent: { type: "string" }, model: { type: "string" }, effort: { type: "string" } }, additionalProperties: false }
  })),
  precheck: named("Command that checks first", ruled(`must be a program on PATH and its arguments, as ["<program>", "<argument>", ...], at most ${MAX_FILTER} strings`, {
    type: "array",
    minItems: 1,
    maxItems: MAX_FILTER,
    prefixItems: [{ type: "string", pattern: PROGRAM.source }],
    items: { type: "string", pattern: ARGUMENT.source },
    description: "User config only: a program on PATH and its arguments the watcher runs in the repository's clone before a run starts. Exit 0 starts the run, exit 1 skips it, any other end starts it."
  })),
  waitHours: named("Hours to wait first", whole(WAIT_HOURS, "For the trigger alerts: the hours after an alert in which Dependabot may open its own fix pull request before a fix run starts; 0 waits for none."))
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
  const { run, files } = step;
  return [
    ...atNever,
    ...programLine(run) ? [] : [`${at}.run: must be a list of strings, the first a program's name on PATH`],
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
  const before = once2(found.filter(({ layer }) => layer !== "default").flatMap(({ layer, settings }) => (at(settings, "gate", "before") ?? []).map(({ run, files }) => ({ run, ...files ? { files } : {}, layer }))));
  const conflict = at(found.find(({ layer }) => layer === "project")?.settings ?? {}, "followUp", "conflict");
  const merge = once2(found.filter(({ layer }) => layer !== "default").flatMap(({ layer, settings }) => (at(settings, "merge", "before") ?? []).map(({ run, ext, atNever }) => ({ ...run ? { run } : { ext }, layer, atNever: atNever ?? "hold" }))));
  const steps = (step, point) => once2(found.filter(({ layer }) => layer !== "default").flatMap(({ layer, settings }) => (at(settings, step, point) ?? []).map(({ run, ext }) => ({ ...run ? { run } : { ext }, layer }))));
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
    const raw = valueAt(settings, ["flow", "triggers"]);
    if (raw === void 0) continue;
    const key = `${at.slice(0, -"models".length)}flow.triggers`;
    const res = mergeTriggers(mergedTriggers, raw, layer, key);
    res.errors.push(...defaultTriggerErrors(raw, key, defaultsSwitched));
    const lines = res.errors.map((e) => `${path}: ${e}`);
    if (lines.length && layer === "project") throw new Refused(lines.join("\n"), "project");
    refusedTriggers.push(...lines);
    for (const [k, v] of Object.entries(res.triggers)) mergedTriggers[k] = v;
    if (isObject(raw)) {
      for (const name of Object.keys(raw)) {
        if (!Object.hasOwn(mergedTriggers, name)) continue;
        triggerLayer.set(name, layer);
        triggerPath.set(name, path);
        triggerSources.push([`flow.triggers.${name}`, layer]);
        const entry = raw[name];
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
    const from = owners.filter(({ settings }) => valueAt(settings, ["flow", "triggers", name, "models"]) !== void 0).at(-1);
    if (badModels.length) throw new Refused(badModels.map((e) => `${from?.path ?? "cedarloom.json"}: ${e}`).join("\n"), "user");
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
  const clash = (from) => {
    const startIn = (key) => lastOf(from, ["flow", "gates", key], GATES[key]), review = startIn("review"), security = startIn("securityReview");
    if (rankOf(security, STARTS) >= rankOf(review, STARTS)) return null;
    const last = from.findLast(({ settings }) => ["review", "securityReview"].some((key) => valueAt(settings, ["flow", "gates", key]) !== void 0));
    return `${last.path}: ${last.at.slice(0, -"models".length)}flow.gates: securityReview starts at ${security} and review at ${review}, and no security review runs where no review does: set securityReview to ${review}, or review to ${security}`;
  };
  const own2 = clash(owners), merged = own2 ?? clash(found);
  if (loosened.length && repoFile) throw new Refused(loosened.map((e) => `${repoFile.path}: ${e}`).join("\n"), "project");
  if (merged) throw new Refused(merged, own2 ? "user" : "project");
  return { settings: { flow, gates, gate: { minutes: lastOf(found, ["gate", "minutes"], GATE_MINUTES) } }, sources: [...triggerSources, ...fieldSources] };
}
var start = (title, description, value) => named(title, { enum: [...STARTS], default: value, description });
var flowForms = (d) => ({
  flow: named("Review and run flow", fields({
    gates: named("Review gates", inCode("it names the form that means the same as an object per risk class", fields({
      review: start("Review from risk", "The risk class a change is reviewed from, and every higher one: low reviews every change, never none, which also skips the fix rounds. It counts in the workflow skill, in a flow with a review step, and for the review the watcher starts on such a flow's open pull request before it merges it.", d.gates.review),
      recheck: named("Review again after fixes", fields({
        from: start("Recheck every fix from risk", "The risk class every fix round is reviewed again from, and every higher one.", d.gates.recheck.from),
        below: named("Recheck fixes below that risk", { enum: [...BELOW], default: d.gates.recheck.below, description: "When a fix round below that class is reviewed again: never, or blocking (only after it fixed a Blocking finding or rejected a finding or review bot comment)." })
      }, "When a fix round is reviewed again: always from one risk class up, and what holds below it.")),
      spec: start("Write a spec first from risk", "The risk class a spec with an acceptance table comes first from, and every higher one.", d.gates.spec),
      securityReview: start("Add a security review from risk", "The risk class a change also gets a security review from, and every higher one: none below the class review starts from. It counts in the workflow skill, in a flow with a security review step, and in the review the watcher starts on an open pull request.", d.gates.securityReview),
      fixRounds: named("Fix rounds after review", whole(RANGE4.fixRounds, "The fix rounds after the review of a low, medium or high change, in the workflow skill, in a flow with a fix step and after the review the watcher starts on an open pull request.", d.gates.fixRounds)),
      criticalFixRounds: named("Fix rounds for critical risk", whole(RANGE4.fixRounds, "The fix rounds after the review of a critical change, in the workflow skill, in a flow with a fix step and after the review the watcher starts on an open pull request.", d.gates.criticalFixRounds))
    }, "The review gates, each with the risk class it starts from."))),
    followUps: named("Follow-ups per pull request", whole(RANGE4.followUps, "The follow-ups a pull request gets before the watcher hands it to you.", d.flow.followUps)),
    recheckShare: named("Largest change to recheck", { type: "number", minimum: 0, maximum: 1, default: d.flow.recheckShare, description: "The most of a pull request's changed lines, lockfiles left out, a new head may move and still get a recheck of the moved files in place of a full review." }),
    reviewCommand: named("Review with the agent's own command", bool("On: a review or security review step uses its agent's own review command where the agent has one; off: CedarLoom's skill makes the review. A step's own reviewCommand wins.", d.flow.reviewCommand)),
    growth: named("Growth per fix round", fields({
      percent: named("Growth in percent", whole(RANGE4.growthPercent, "A fix round that makes the change larger by more than this percentage, and by more than the lines below, stops and asks whether to keep, split or cut it.", d.flow.growth.percent)),
      lines: named("Growth in lines", whole(RANGE4.growthLines, "A fix round that adds more changed lines than this to the change, and more than the percentage above, stops and asks whether to keep, split or cut it.", d.flow.growth.lines))
    }, "How much one fix round may add to a change before it stops and asks. Both limits must be passed; generated files and lockfiles do not count.")),
    points: named("Extra steps in flows", inCode("POINTS says which layer sets which kind of step at which point", fields({
      ready: named("Before work starts", fields({ before: named("Checks on ready issues", { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments, which reads the issue as JSON on stdin and prints its verdict." }, ext: pattern(EXTENSION_PROVIDER, "An approved extension's check, <extension id>/<check>.") }, "A run or ext step."), oneOf: [{ required: ["run"] }, { required: ["ext"] }] }, description: `Checks the watcher runs before a ready issue's worker starts, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS["ready.before"].timeout} seconds, and one that does not pass holds the start.` }) }, "The ready step's points.")),
      gate: named("Around the gate", fields({
        before: named("Checks before the gate", { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments; the changed files follow." }, files: { type: "array", minItems: 1, items: strings, description: "Git pathspecs of the changed files the step takes; all without it." } }, "A run step."), required: ["run"] }, description: `Checks gate.mjs runs in order before the gate on the changed files, the project config's after them; each stops after ${POINTS["gate.before"].timeout / 60} minutes and a failure fails the gate.` })
      }, "The gate step's points.")),
      followUp: named("Around follow-ups", fields({
        redCi: named("Checks on red CI", { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments, which reads the red checks as JSON on stdin and prints its verdict." }, ext: pattern(EXTENSION_PROVIDER, "An approved extension's check, <extension id>/<check>.") }, "A run or ext step."), oneOf: [{ required: ["run"] }, { required: ["ext"] }] }, description: `Checks the watcher runs before a follow-up on red checks starts, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS["followUp.redCi"].timeout} seconds. The text of each that passes goes to the follow-up's brief; one that does not pass is logged.` }),
        ...Object.fromEntries(["redCiFix", "conflictFix"].map((point) => [point, named(point === "redCiFix" ? "Commands that fix red CI" : "Commands that solve a conflict", { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments, run in the pull request's worktree, which reads the pull request as JSON on stdin." } }, "A run step."), required: ["run"] }, description: `${point === "redCiFix" ? "Commands the watcher runs before the agent where red checks are the only reason for a follow-up. Where each exits 0 and files changed, it commits and pushes them" : "Commands the watcher runs before the agent where a merge conflicts only in generated files, on the default branch's side of each. Where each exits 0 and changed only those files, it pushes the merge"}, and no agent starts; else the agent starts and is told why. They run on this machine as you, outside any sandbox and on the pull request's files; each stops after ${POINTS[`followUp.${point}`].timeout / 60} minutes.` })]))
      }, "The follow-up step's points; conflict is the project config's alone.")),
      merge: named("Around merging", fields({
        before: named("Checks before merging", { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments, which reads the merge as JSON on stdin and prints its verdict." }, ext: pattern(EXTENSION_PROVIDER, "An approved extension's check, <extension id>/<check>."), atNever: { enum: [...AT_NEVER], default: "hold", description: "Where the merge row does not ask at critical risk: hold keeps the pull request open on its hold; merge merges past it and names the step." } }, "A run or ext step."), oneOf: [{ required: ["run"] }, { required: ["ext"] }] }, description: `Checks the watcher runs after its built-in merge checks, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS["merge.before"].timeout} seconds and a failure holds the merge.` })
      }, "The merge step's points.")),
      review: named("Around reviews", fields(Object.fromEntries(["before", "findings"].map((point) => [point, named(point === "before" ? "Checks before reviews" : "Checks on review findings", { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments, which reads the review as JSON on stdin and prints its verdict." }, ext: pattern(EXTENSION_PROVIDER, "An approved extension's check, <extension id>/<check>.") }, "A run or ext step."), oneOf: [{ required: ["run"] }, { required: ["ext"] }] }, description: point === "before" ? `Checks review.mjs before runs before the reviewers, whose text goes to them as context; each stops after ${POINTS["review.before"].timeout / 60} minutes. One that fails is a warning, and stops the review of a critical change.` : `Checks review.mjs findings runs after the reviewers, which may raise a finding to Important or Blocking, never lower one; each stops after ${POINTS["review.findings"].timeout / 60} minutes. One that fails is a warning, and fails the call for a critical change.` })])), "The review step's points.")),
      pr: named("Around pull requests", fields({ before: named("Checks before pull requests", { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments, which reads the branch as JSON on stdin and prints its verdict." }, ext: pattern(EXTENSION_PROVIDER, "An approved extension's check, <extension id>/<check>.") }, "A run or ext step."), oneOf: [{ required: ["run"] }, { required: ["ext"] }] }, description: `Checks gate.mjs runs after the gate passed, on the committed head; each stops after ${POINTS["pr.before"].timeout / 60} minutes. One that does not pass fails the gate, so the session opens no pull request.` }) }, "The pull request step's points."))
    }, "Steps at the flow's hook points (packages/config/src/flow.mts POINTS); followUp.conflict is the project config's alone."))),
    default: named("Flow used by default", ruled(`must be a shipped flow template: ${BUILTIN_TEMPLATES.join(", ")}`, { enum: [...BUILTIN_TEMPLATES], description: "The flow template a run follows when neither its trigger nor a rule names one; the user and local configs set it.", default: d.flow.default })),
    select: named("Rules that pick flows", inCode("mergeSelectRules checks it, by the form flow.select", SELECT_SCHEMA)),
    triggers: named("What starts flows", inCode("mergeTriggers checks each trigger, by the form flow.triggers", TRIGGERS_SCHEMA)),
    batch: named("Building issues together", fields({
      enabled: named("Build related issues together", bool("On: the watcher builds related ready issues as one flow run and one pull request that closes each; a critical issue keeps its own run. Issues group by a cl:batch:<name> label or milestone first, else by the area their text names.", d.flow.batch.enabled)),
      flow: named("Flow for batches", inCode("its text tells one id from one per class", { oneOf: [pattern(TEMPLATE_ID, "The flow template or chain id every batch follows, as builtin/implement-review."), fields(Object.fromEntries(BATCH_RISKS.map((r) => [r, pattern(TEMPLATE_ID, `The flow template or chain id a batch of ${r} issues follows.`)])), "A flow id per class of the batch, its highest; a critical issue never batches.")], default: d.flow.batch.flow, description: `The flow template or chain id a batch follows, one for every class or one per class (${BATCH_RISKS.join(", ")}); a class that names none follows the implement trigger's flow, else your first flow.select rule for its class alone, else flow.default.` })),
      issues: named("Most issues per batch", whole(RANGE4.batchIssues, "The most issues in one batch.", d.flow.batch.issues)),
      softFiles: named("Files that fill a batch", whole(RANGE4.batchFiles, "The files the issues of a batch name together before it takes no more issues.", d.flow.batch.softFiles)),
      hardFiles: named("Most files per batch", whole(RANGE4.batchFiles, "The most files a batch may change: a run past it opens no pull request and gives its issues back.", d.flow.batch.hardFiles))
    }, "Batches of related ready issues; the user, owner and local configs set it."))
  }, "The review gates, the follow-up cap and the hook points' steps; a project config may only tighten the gates and add steps.")),
  gate: named("Gate commands", fields({
    minutes: named("Time limit per command", whole(RANGE4.gateMinutes, "The minutes one gate command of the workflow may run before it is ended.", d.gate.minutes))
  }, "The workflow's gate commands."))
});

// node_modules/@cedarloom/config/src/settings-chat.mjs
var ACCOUNTS = { telegram: /^[1-9]\d{0,19}$/, discord: /^[1-9]\d{0,19}$/, slack: /^T[A-Z0-9]{2,20}:[UW][A-Z0-9]{2,20}$/ };
var CHAT_EFFECTS = { chat: ["security"] };
var resolveChat = ({ user }) => ({ chat: chatOf(user) });
var chatOf = (doc) => {
  const chat = isObject(doc) ? doc["chat"] : void 0;
  return Object.fromEntries((isObject(chat) ? entries(chat) : []).filter((e) => isObject(e[1]) && isSecret(e[1]["token"]) && ACCOUNTS[e[0]]?.test(String(e[1]["account"])) === true));
};
var service = (name, title, bot, token, rule, account) => named(title, {
  ...fields({
    token: named(`Token of the ${title} bot`, secretSchema(token)),
    account: named(`Your ${title} account`, ruled(`must be ${rule}, which cedarloom chat connect ${name} writes`, pattern(ACCOUNTS[name], account)))
  }, `${bot} cedarloom chat connect ${name} sets it up.`),
  required: ["token", "account"]
});
var chatForms = () => ({
  chat: named("Answers by message", fields({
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
var field = (title, description) => named(title, ruled(FIELD_RULE, pattern(FIELD, description)));
var header = (title, description) => named(title, ruled("must be the name of a header", pattern(HEADER, description)));
var hookForms = (d) => ({
  hooks: named("Tickets from alerts", fields({
    port: named("Port for alerts", whole(PORT.range, "The port on 127.0.0.1 that takes deliveries, while a source is set.", d.hooks.port)),
    sources: named("Senders of alerts", keyed(HOOK_NAME, ownRule("must be an object with exactly one of standard, hmac and token", {
      ...fields({
        repo: named("Repository of its tickets", ruled("must be a repository as owner/repo", pattern(REPOSITORY, "The repository whose tickets its alerts become, as owner/repo."))),
        // One of these three, as fields beside the others, so the app's Settings page edits a sender as a row.
        standard: named("Standard Webhooks", ruled("must be true", { enum: [true], description: "On: a delivery is signed as Standard Webhooks says." })),
        hmac: header("Header of the signature", "The header that holds the HMAC-SHA256 of the raw body in hex."),
        token: header("Header of the token", "The header that holds the secret itself."),
        secret: named("Shared secret", ruled(SECRET_RULE, { type: "object", additionalProperties: false, minProperties: 1, maxProperties: 1, properties: {
          file: named("File with the secret", pattern(ABSOLUTE, "The absolute path of a file only you can read.")),
          command: named("Command that prints the secret", { type: "array", minItems: 1, prefixItems: [pattern(ABSOLUTE, "The absolute path of the program.")], items: strings, description: "A program and its arguments, run with no shell, that prints the secret." })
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
  reviewSpecs: named("Behavior specs folder", ruled("expected a repository-relative folder", pattern(PATH, "Folder of intended behavior specs for review."))),
  reviewFindings: named("Detail in posted findings", { enum: [...REVIEW_FINDINGS], description: 'How the watcher posts the findings of its review follow-ups: "full", or "summary", which leaves out the details of security findings. Unset: summary on a public repository, full on a private one.' }),
  decisions: named("Decision records", fields({
    target: named("Where records go", { enum: [...DECISION_TARGETS], default: d.decisions.target, description: 'Where flow runs write numbered decision records: "off" (default) or "repo" (docs/decisions/).' })
  }, "Opt-in decision records for spec steps, critical runs and issue groups.")),
  sensitivePaths: named("Paths only you merge", paths("Paths whose changes the watcher leaves to you by default, besides its built-in list; they add up over the layers.", d.sensitivePaths)),
  ownerPaths: named("Protected path lists", fields(Object.fromEntries(OWNER_KIND_NAMES.map((kind) => [kind, named(KIND_TITLES[kind], fields({
    allow: named(`${KIND_TITLES[kind]}: no longer held`, paths(`Built-in ${kind} entries the watcher no longer holds, at or under each path; they add up over the layers. A project config may not set it.`, d.ownerPaths[kind].allow)),
    block: named(`${KIND_TITLES[kind]}: more to hold`, paths(`Paths held as ${kind} besides the built-in ones; they add up over the layers, a project config's too.`, d.ownerPaths[kind].block))
  }, `The built-in owner-only list of the ${kind} kind (${OWNER_KINDS[kind].paths.length} paths, ${OWNER_KINDS[kind].names.length} names): the row autonomy.actions.${kind} decides it.`))])), "The allow and block lists of each kind of the built-in owner-only list.")),
  generated: named("Files tools generate", ruled("must be a list of path globs from the repository root, such as **/*-snapshots/*.png, without a leading / or ./, a trailing / or . or .. segments", { type: "array", items: pattern(GLOB, "A path glob from the repository root: * and ? within a segment, ** across segments."), default: d.generated, description: "Path globs of generated files, besides the built-in lockfiles, *.generated.* files and screenshot folders: a conflict in these files alone starts a regenerate job instead of a worker; they add up over the layers." })),
  trustedAuthors: named("Authors you trust", logins("Logins whose review text the watcher acts on and whose pull requests it may merge; they add up over the layers.", d.trustedAuthors)),
  reviewBots: named("Review bots to follow", fields({
    logins: named("Bot account names", logins("The review bots whose threads and texts the watcher's follow-ups fix; the lists the layers set add up in place of the default, and an empty one alone names no bot.", d.reviewBots.logins))
  }, "The review bots whose findings follow-ups fix.")),
  resumeOnReply: named("Resume when you reply", bool("On lets your reply to a worker's question resume it.", d.resumeOnReply)),
  stacks: named("Stack pull requests", bool("Off keeps the watcher from stacking pull requests here: an issue behind one with an open pull request waits for it to merge, and every pull request goes against the default branch.", d.stacks)),
  daysKept: named("Days to keep worktrees", whole(RANGE5.daysKept, "The days the watcher keeps finished worktrees and their logs.", d.daysKept))
});

// node_modules/@cedarloom/config/src/settings-models.mjs
import { execFileSync as execFileSync3 } from "node:child_process";
import { homedir as homedir3 } from "node:os";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var ownUrl2 = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/config/src/settings-models.mjs";
var defaultModel = (agent2) => `the ${AGENT_NAMES[agent2]} default model`;
var AGENT_RUN = fileURLToPath2(new URL("../../hosts/src/agent/run.mjs", ownUrl2));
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
      const known = lists.get(c.agent);
      if (known && known.length > 0 && !known.includes(c.model)) unlisted.push(`${path}: ${key}.model: ${AGENT_NAMES[c.agent]} lists no model ${c.model}`);
    }
  }
  const userFound = found.find(({ layer }) => layer === "user");
  const { agents, grades } = userFound?.settings ?? {};
  const table = gradeTable(defaults, grades);
  for (const agent2 of agents ?? []) {
    if (HOSTS[agent2].grade === "openModels") continue;
    for (const grade of GRADES) {
      if (!lists.has(agent2)) lists.set(agent2, listedModels(agent2, env2));
      const known = lists.get(agent2);
      const listForm = Array.isArray(table[agent2]?.[grade]);
      for (const [i, { model }] of rowsOf(table, agent2, grade).entries()) {
        if (known && known.length > 0 && !known.includes(model)) unlisted.push(`${userFound?.path}: grades.${agent2}.${grade}${listForm ? `[${i}]` : ""}.model: ${AGENT_NAMES[agent2]} lists no model ${model}; set that row in the user config`);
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
  modelServers: named("Extension model servers", inCode("a key that is no provider id is named by a text of its own", keyed(MODEL_SERVER_ID, pattern(EXTENSION_PROVIDER, "A model server of an approved extension, <extension id>/<provider>."), "The model servers of approved extensions by the OpenCode provider id whose candidates run on them: a low or medium job's candidate <provider id>/<model> starts its server.")))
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
  const userOnly = (value, key, why) => {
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
    userOnly(bench["retainTrials"], "bench.retainTrials", "the bench stores worker transcripts there");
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
  monitor: named("Usage and mishap monitoring", fields({
    folder: named("Mishap log folder", inCode("mishap-folder.mjs reads and checks it alone, and no other key fails for it", pattern(ABSOLUTE, "The absolute path of the mishap log's folder."))),
    ...Object.fromEntries(Object.keys(MONITOR).map((k) => [k, named(SWITCH_TITLES[k], bool(`The monitor's ${k} switch.`, d.monitor[k]))]))
  }, "The monitor's switches and the mishap log's folder.")),
  kaizen: named("Kaizen", fields({
    unusedFenceDays: named("Days until removal proposed", whole(RANGE6.unusedFenceDays, "The days a flow point step runs without a hold before kaizen.mjs --propose proposes its removal.", d.kaizen.unusedFenceDays)),
    auto: named("Kaizen by itself", { ...fields({
      tokensPerWeek: named("Weekly token limit", ruled(TOKENS_RULE, whole(RANGE6.tokens, "The tokens Kaizen may spend by itself in any 7 days; it stops there."))),
      actions: named("Work it does", ruled("must be a non-empty list of score and causes, each once", { type: "array", items: { type: "string", enum: [...AUTO_ACTIONS] }, minItems: 1, maxItems: AUTO_ACTIONS.length, uniqueItems: true, default: [...AUTO_ACTIONS], description: "What it does: score grades finished tasks (with features.judge on), causes finds the causes of a project's failures (with features.kaizen on)." })),
      repos: named("Repositories it works on", ruled("must be a non-empty list of owner/repo names, each once", { type: "array", items: pattern(REPOSITORY, "A repository as owner/repo."), minItems: 1, uniqueItems: true, description: "The repositories it works on; all when unset." })),
      hours: named("Hours it runs in", ruled(HOURS_RULE, pattern(HOURS, "The hours it runs in, as HH:MM-HH:MM of this machine's time; any time when unset.")))
    }, "Lets the watcher do Kaizen's paid work by itself, within these rules; nothing runs without a click while it is unset. It never files an issue."), required: ["tokensPerWeek"] })
  }, "Kaizen's settings.")),
  scoring: named("Job grading", fields({
    sample: named("Share of jobs graded", whole(RANGE6.sample, "The percent of finished jobs the judge grades.", d.scoring.sample)),
    scorers: named("Scorers to run", ruled(SCORERS, { type: "array", items: strings, minItems: 1, uniqueItems: true, description: "The rubric scorers the judge runs, by name; all of them when unset." })),
    off: named("Scorers switched off", ruled(OFF, { type: "array", items: strings, uniqueItems: true, description: "The scorers that grade no job, by name. Only the user config sets it." }))
  }, "The judge's grading.")),
  bench: named("Benchmark runs", fields({
    suites: named("Test suites to run", ruled("must be a non-empty list of suite names, each once, of letters, digits, - and _", { type: "array", items: pattern(SUITE_NAME, "A suite name."), minItems: 1, uniqueItems: true, default: d.bench.suites, description: "The suites a bench run takes." })),
    k: named("Runs per task", whole(RANGE6.benchK, "The runs per task and configuration.", d.bench.k)),
    maxTokens: named("Token budget per run", ruled(TOKENS_RULE, whole(RANGE6.tokens, "The tokens one bench run may spend; no budget when unset."))),
    retainTrials: named("Run transcripts to keep", whole(RANGE6.retainTrials, "The newest runs per suite whose diff, check output and secret-redacted transcript the bench keeps for diagnosis and cedarloom bench rescore; 0 keeps none. Only the user config sets it.", d.bench.retainTrials)),
    regression: named("Regression threshold", whole(RANGE6.regression, "The percent a bench run may raise the tokens or cost per solved task over the previous run before it is a regression.", d.bench.regression))
  }, "What a bench run takes."))
});

// node_modules/@cedarloom/contracts/src/built-in.mjs
import { createHash as createHash2 } from "node:crypto";
import { readdirSync as readdirSync4, readFileSync as readFileSync5, realpathSync } from "node:fs";
import { dirname as dirname3, join as join7 } from "node:path";
import { fileURLToPath as fileURLToPath3 } from "node:url";
var BUILT_IN_EXTENSIONS = ["cswap", "ponytail"];
var isBuiltIn = (id) => BUILT_IN_EXTENSIONS.includes(id);
var builtInFolder = (id) => dirname3(realpathSync(fileURLToPath3(import.meta.resolve(`@cedarloom/extension-${id}/package.json`))));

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
var inside = (...parts) => String.raw`\( *${parts.join(" +")}(?: */ *${PART})? *\)`;
var COLOR = new RegExp(`^(?:#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgb${inside(PART, PART, PART)}|hsl${inside(HUE, `${NUMBER}%`, `${NUMBER}%`)}|oklab${inside(PART, PART, PART)}|oklch${inside(PART, PART, HUE)})$`);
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
var inFolder = (v) => typeof v === "string" && v.length > 0 && !UNSAFE_TEXT.test(v) && !v.includes("\\") && !v.startsWith("/") && !/^[A-Za-z]:/.test(v) && !v.endsWith("/") && v.split("/").every((part) => part.length > 0 && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
var argvRule = (v) => Array.isArray(v) && v.length > 0 && v.every((s) => typeof s === "string" && !s.includes("\0")) && inFolder(v[0]);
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
var RULES2 = {
  description: [descriptionRule, "must be one non-blank line of 1 to 300 characters with no control or format characters"],
  argv: [argvRule, "must be a program in the extension folder (a relative path with no . or .. segment) and its arguments"],
  output: [isObject, "must be a JSON Schema object"],
  input: [isObject, "must be a JSON Schema object"],
  schema: [isObject, "must be a JSON Schema object"],
  kind: [(v) => typeof v === "string" && VIEW_KINDS.includes(v), `must be one of ${VIEW_KINDS.join(", ")}`],
  command: [(v, m) => typeof v === "string" && validNames(own(m, "commands")).has(v), "must name one of the extension's commands"],
  view: [(v, m) => typeof v === "string" && validNames(own(m, "views")).has(v), "must name one of the extension's views"],
  capability: [(v) => typeof v === "string" && PROVIDER_CAPABILITIES.includes(v), `must be one of ${PROVIDER_CAPABILITIES.join(", ")}`],
  path: [inFolder, "must be a folder in the extension folder (a relative path with no . or .. segment)"],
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
  description: RULES2["description"][1]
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
    ...[...keys, ...OPTIONAL_POINTS[point] ?? []].map((key) => ({ key, required: keys.includes(key), rule: KEY_RULES[`${point}.${key}`] ?? RULES2[key]?.[1] ?? "" }))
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
  providers: named("Code and issue hosts", fields({
    ...Object.fromEntries(HOSTED.map((c) => [c, named(HOST_TITLES[c], { enum: [...names(c)], default: d.providers[c], description: `The ${c} provider.` })])),
    issueMap: named("Outside issue trackers", ruled(ISSUE_MAP, keyed(TRACKER_KEY, { ...fields({ issues: named("Tracker service", { enum: [...names("issues")], description: "The issue provider that serves the tracker." }), repo: named("Repository that builds them", pattern(REPOSITORY, "The watched repository its issues build in, as owner/repo.")) }, "An outside tracker."), required: ["issues", "repo"] }, "Each key of an outside tracker (a team or project key, as ENG, or a tracker path) with its issue provider and the watched repository its issues build in, each repository once.")))
  }, "The repository and issue providers of the repository; the watcher starts no worker on one the guard does not cover."))
});

// node_modules/@cedarloom/config/src/settings-rules.mjs
import { readFileSync as readFileSync6, realpathSync as realpathSync2 } from "node:fs";
import { isAbsolute as isAbsolute2, join as join9, relative as relative2 } from "node:path";

// node_modules/@cedarloom/config/src/hook-config.mjs
import { join as join8 } from "node:path";
var RULES3 = join8(PLUGIN, "instructions/global.md");
async function hookConfig(hook, project = ".", env2 = process.env, quiet = false, lock) {
  let reason;
  let config;
  try {
    config = await import("./AJPOTCNQ.mjs");
    const settings = config.hookSettings(project, env2, lock);
    if (settings.error === void 0) return { config, settings };
    reason = settings.error;
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error);
  }
  const warning = `cedarloom: the ${hook} hook could not load its config: ${reason.split("\n")[0]}`;
  if (!quiet) process.stderr.write(`${warning}
`);
  return { warning, notice: `CedarLoom: the ${hook} hook could not load its config and ran on its defaults; its warning names the error.`, config };
}

// node_modules/@cedarloom/config/src/settings-rules.mjs
var RULES_EFFECTS = { rules: ["security"] };
var rulesFolder = (env2) => join9(userFolder(env2), "rules");
function rulesErrors(rules, folder) {
  const bad = unknownKeys(rules, "rules", ["extra"]);
  if (bad.length || !isObject(rules)) return bad;
  const extra = rules["extra"];
  if (extra === void 0) return [];
  if (typeof extra !== "string" || !isAbsolute2(extra)) return ["rules.extra: must be the absolute path of a rules file"];
  return folder === void 0 || inFolder2(extra, folder) ? [] : [`rules.extra: must name a file in ${shown(folder)}`];
}
var inFolder2 = (file, folder) => {
  const below = relative2(folder, file);
  return below !== "" && !/^\.\.(?:[/\\]|$)/.test(below) && !isAbsolute2(below);
};
var rulesForms = () => ({
  rules: named("Extra rules", inCode("a hook reads and checks it alone (organizationRules), and the platform says what an absolute path is", fields({ extra: named("Rules file to add", pattern(ABSOLUTE, "The absolute path of a rules file in the folder rules of the CedarLoom config folder: in the user config the organization's, added to each session; in a repos section that repository's local one, added to its sessions alone.")) }, "The organization's or a repository's local rules.")))
});
var CONTEXT_CAP = 9500;
var ORGANIZATION_HEADING = "# Organization rules\n\n";
var LOCAL_HEADING = "# Local rules\n\n";
function userRulesDoc(user) {
  let raw;
  try {
    raw = readFile(user);
  } catch (error) {
    if (codeOf(error) === "ENOENT") return void 0;
    return { error: error instanceof Refused ? error.message : `${shown(user)}: cannot be read: ${codeOf(error) ?? error.message}` };
  }
  try {
    return { doc: JSON.parse(raw) };
  } catch {
    return { error: `${shown(user)}: not valid JSON, so its rules.extra cannot be read`, raw };
  }
}
function rulesText(file, folder, room) {
  let text2;
  try {
    const real = realpathSync2(file);
    if (!inFolder2(real, realpathSync2(folder))) return { file, error: `${shown(file)}: is a link to a file outside ${shown(folder)}` };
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
    const bytes = Buffer.byteLength(readFileSync6(RULES3, "utf8"));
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
  return [{ name: "working rules", file: RULES3, ...workingRulesSize() }, ...extra];
}

// node_modules/@cedarloom/config/src/settings-watch.mjs
import { isAbsolute as isAbsolute3 } from "node:path";

// node_modules/@cedarloom/shared/src/log.mjs
import { copyFileSync, readdirSync as readdirSync5, readFileSync as readFileSync7, statSync, truncateSync, unlinkSync } from "node:fs";
import { join as join10 } from "node:path";
var LEVELS = ["off", "error", "warn", "info", "debug"];
var stamp = (level, text2) => `${(/* @__PURE__ */ new Date()).toISOString()} ${level} ${text2}`;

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
var weekForm = (where) => named("Weekly token limit", ruled("must be false or a whole number of tokens of 1 or more", { anyOf: [{ const: false }, whole(RANGE7.positive, "Tokens")], default: false, description: `The tokens used ${where} in any 7 days, weighed by price, at which no new work starts there; a red default branch and security alerts are still fixed. Off: no limit.` }));
var LIMIT_FORMS = { maxWorkers: named("Most workers at once", workersForm("The most workers the watcher runs at once there. auto: no limit of its own, this machine's decides.")), maxOpenPullRequests: named("Most open pull requests", whole([1, MAX_OPEN], "The most open pull requests there at which the watcher still starts a build; without it, this machine's maxOpenPullRequests holds.")) };
var AREA_LIMITS = fields(LIMIT_FORMS, "The watcher's limits of an area.");
var LIMITS2 = fields({ ...LIMIT_FORMS, maxWorkers: named("Most workers at once", whole([1, MAX_WORKERS], "The most workers the watcher runs at once there.")) }, "The watcher's limits of a repository.");
var OWNER_FORMS = {
  workMode: named("What the watcher does", ruled(`must be one of ${MODES.join(", ")}; to rewrite the words of an earlier form, with a backup: ${MIGRATE}`, { enum: [...MODES], description: "Set, the watcher polls it, an owner's with each of its repositories. What it does there: off, it is shown, nothing starts or merges, and a running agent finishes its task; maintain, only open pull requests and a red default branch are worked on, merged where the level of autonomy allows it, security alerts fixed only with the trigger alerts, and issues with the refine label refined; active, everything, new issues included. A repository's own beats its owner's; maintain where neither sets one." })),
  whoseWork: named("Whose work it takes", { enum: [...WHOSE_WORK], description: "Whose work the watcher takes there, and your lists show: all, everyone's; mine, the issues assigned to its login and the pull requests of its login or its GitHub App; mine-and-shared, also the ready issues assigned to nobody and the work for the whole repository, such as a red default branch. A repository's own beats its owner's; all where neither sets one." }),
  priority: named("Start priority", { enum: [...PRIORITY], description: "Its priority in the watcher's start order." }),
  autonomy: entryAutonomy(),
  session: named("Where sessions run", SESSION_FORM),
  ...LIMIT_FORMS,
  maxTokensPerWeek: weekForm("there")
};
var AREA_PATHS = { type: "array", minItems: 1, items: { type: "string", pattern: GLOB.source }, description: "Path globs from the repository root, such as apps/web/**." };
var REPO_FORMS = {
  path: named("Local clone folder", inCode("the platform says what an absolute path is", pattern(ABSOLUTE, "The absolute path of the repository's clone, which has the watcher poll it too."))),
  watched: named("Watched", bool("false leaves the repository alone, whatever its owner's entry says: the watcher does not poll it, and no list shows it.", true)),
  ...OWNER_FORMS,
  areas: named("Code areas", inCode("an area is a list or an object, and its text names which", keyed(AREA, { anyOf: [AREA_PATHS, { ...fields({ paths: named("Paths", AREA_PATHS), ...LIMIT_FORMS }, "An area with limits of its own."), required: ["paths"] }] }, "Areas of the repository, each a list of path globs or { paths, maxWorkers, maxOpenPullRequests }."))),
  try: named("Commands to try a pull request", ruled("must be a list of 1 or more commands, each a list of a program and its arguments", { type: "array", minItems: 1, items: { type: "array", minItems: 1, items: { type: "string", minLength: 1 }, description: "A program and its arguments, run without a shell." }, description: "The commands cedarloom try runs a pull request with on this machine, in their order, outside any sandbox; the last one may keep running. {port} becomes a free port, whose page opens once it answers." }))
};
var OWNER_ENTRY = fields(OWNER_FORMS, "What the watcher reads of an owner's entry.");
var REPO_ENTRY = fields(REPO_FORMS, "What the watcher reads of a repository's entry.");
var ENTRY_FORMS = { owners: OWNER_FORMS, repos: REPO_FORMS };
var ENTRY_PARTS = { ownerEntry: OWNER_ENTRY, repoEntry: REPO_ENTRY, areas: AREA_LIMITS };
var POSITIVE = "must be a whole number of 1 or more";
var CAP_TITLES = { tokens: "Stop at token cap", outputTokens: "Stop at output cap", minutes: "Stop at time cap" };
function watchForms(d) {
  return {
    caps: named("Usage caps per job", fields({
      ...Object.fromEntries(METRICS.map((m) => [m, named(CAP_TITLES[m], bool(`On stops a job at its ${m} cap.`, d.caps[m]))])),
      waits: named("Longest wait per job", ruled(`must be false or a whole number of hours from ${RANGE7.hours[0]} to ${RANGE7.hours[1]}`, { anyOf: [{ const: false }, whole(RANGE7.hours, "Hours")], default: d.caps.waits, description: "The hours of waits after which the watcher sets a job aside; off: never." })),
      progress: named("Stop stalled workers", bool("On stops a worker that makes no progress.", d.caps.progress))
    }, "The usage caps that stop a job.")),
    maxWorkers: named("Most workers at once", workersForm("The most workers the watcher runs at once on this machine.")),
    maxOpenPullRequests: named("Most open pull requests", whole([1, MAX_OPEN], "The most open pull requests on this machine at which the watcher still starts a build.", d.maxOpenPullRequests)),
    maxNeedsOwner: named("Most waiting on you", whole([1, MAX_OPEN], "The open pull requests of the watcher's workers with the needs-human label at which no ready issue starts.", d.maxNeedsOwner)),
    maxTokensPerWeek: weekForm("on this machine"),
    mergeHours: named("Hours for merging", ruled(WINDOW, { anyOf: [{ const: false }, pattern(HOURS, "The window, HH:MM-HH:MM.")], default: d.mergeHours, description: "The daily window of local time, HH:MM-HH:MM, in which a pull request of merge grade medium merges; an end before the start runs across midnight. Off: at any hour." })),
    sessionHours: named("Hours before releasing claims", whole(RANGE7.hours, "The hours a pull request with cl:session and no worker, or an issue claim without a heartbeat, keeps the label.", d.sessionHours)),
    watch: named("Watcher and its logs", fields({
      cleanupTime: named("Daily cleanup time", ruled("must be a time of day as HH:MM, 00:00 to 23:59", { ...pattern(TIME_OF_DAY, "The daily cleanup's time, HH:MM."), default: d.watch.cleanupTime })),
      logLevel: named("Log detail", { enum: [...LEVELS], default: d.watch.logLevel, description: "The watcher's log level." }),
      logDays: named("Days to keep logs", whole(RANGE7.logDays, "The days the watcher keeps its log and task records.", d.watch.logDays))
    }, "When the watcher cleans up and how it logs.")),
    app: named("Home page warnings", fields({
      stalePollMinutes: named("Minutes until watcher red", ruled(POSITIVE, whole(RANGE7.positive, "The minutes without a sign of life from the watcher after which Home marks it red.", d.app.stalePollMinutes))),
      failedTaskHours: named("Hours failures stay red", ruled(`${wholeRule(RANGE7.failedHours)}, as the watcher keeps its task records for a year at most`, whole(RANGE7.failedHours, "The hours within which Home marks a task that gave up red, a year at most.", d.app.failedTaskHours))),
      usageNearPoints: named("Warn this close to a limit", ruled(`${wholeRule(RANGE7.nearPoints)}: from 100 on, every account shows amber at any use`, whole(RANGE7.nearPoints, "The points below its usage line within which Home marks an account amber.", d.app.usageNearPoints))),
      stuckMinutes: named("Minutes until a task is stuck", ruled(POSITIVE, whole(RANGE7.positive, "The minutes without output from its agent after which the app calls a running task stuck.", d.app.stuckMinutes)))
    }, "The thresholds of the app's Home.")),
    priority: named("Start priority", { enum: [...PRIORITY] }),
    limits: named("Watcher limits", LIMITS2)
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
var DEFAULTS = fileURLToPath4(new URL("models.json", ownUrl4));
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
var mergeKeyError = (places, fix = MIGRATE) => places.length ? `${places.join(", ")}: no setting: the row autonomy.actions.merge alone decides what merges by itself; to keep what merges now: ${fix}` : null;
var placedError = (watch) => {
  const held = isObject(watch) ? PLACED.filter((key) => watch[key] !== void 0).map((key) => `watch.${key}`) : [];
  return held.length ? `${held.join(", ")}: no setting: each project has one place, its entry of owners or repos; to move it there, with a backup and the same settings in force: ${MIGRATE}` : null;
};
var mergeKeys = (doc) => [
  ...doc["merge"] === void 0 ? [] : ["merge"],
  ...["owners", "repos"].flatMap((key) => (isObject(doc[key]) ? entries(doc[key]) : []).flatMap(([name, entry]) => isObject(entry) && entry["merge"] !== void 0 ? [`${key}[${JSON.stringify(shown(name))}].merge`] : []))
];
function userErrors(given, rulesIn) {
  if (!isObject(given)) return ["must be a JSON object"];
  const doc = isObject(given["watch"]) ? { ...given, watch: Object.fromEntries(Object.entries(given["watch"]).filter(([key]) => !PLACED.includes(key))) } : given;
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
  const userOnly = USER_KEYS.filter((k) => doc[k] !== void 0 && !PROJECT_KEYS.includes(k) && !NOT_PROJECT.includes(k)).map((k) => `${k}: user config only, set it there`);
  const held = mergeKeyError(doc["merge"] === void 0 ? [] : ["merge"], `${MIGRATE} --scope project`);
  const errors = [...held === null ? [] : [held], ...userOnly, ...autonomyErrors(doc["autonomy"], "autonomy", "project", [], ignored), ...extensionsErrors(doc["extensions"], ignored), ...settingErrors(doc, "", "project", ignored, before), ...doc["models"] === void 0 ? [] : modelErrors(doc["models"], "models", true, ignored)];
  return errors.length ? errors : ownExampleErrors([["", doc]]);
}
function readProject(path, text2, before) {
  try {
    const doc = readJson(path, text2);
    if (doc === void 0) return void 0;
    if (!isObject(doc)) throw new Refused(`${named2(path)}: must be a JSON object`);
    const ignored = [];
    const errors = projectErrors(doc, ignored, before);
    if (errors.length) throw new Refused(errors.map((e) => `${named2(path)}: ${e}`).join("\n"));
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
  const projectPath = skipProject ? void 0 : given ?? (project ? join11(resolve2(project), "cedarloom.json") : void 0);
  const read = projectPath ? readProject(projectPath, text2, found.map(({ settings }) => settings)) : void 0;
  if (projectPath && read) found.push({ layer: "project", path: named2(projectPath), at: "models", models: read.doc["models"] ?? {}, settings: read.doc, ignored: read.ignored });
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
  const { uid: owner, gid, mode } = statSync2(path);
  if (owner === uid || (mode & 2) !== 0 || (mode & 16) !== 0 && gid !== 0) return true;
  try {
    accessSync(path, constants2.W_OK);
    return true;
  } catch {
    return false;
  }
}
function lockedSettings(file, folder = LOCK_FOLDER) {
  try {
    const doc = readJson(file);
    if (doc === void 0) return { settings: {}, problem: `${file}: cannot be read: ENOENT` };
    const places = dirname4(file) === folder ? [folder, file] : [];
    const link = places.find((path) => lstatSync4(path).isSymbolicLink()), loose = places.find(changeable);
    if (link !== void 0) return { settings: {}, problem: `${link}: is a link, so it loosens nothing` };
    if (loose !== void 0) return { settings: {}, problem: `${loose}: this user can change it, so it loosens nothing` };
    const [first] = lockErrors(doc);
    return first === void 0 ? { settings: doc, problem: null } : { settings: {}, problem: `${file}: ${first}` };
  } catch (error) {
    return { settings: {}, problem: error.message };
  }
}
var guardOn = (set, file) => set || file !== void 0 && lockedSettings(file).settings.features?.guard !== false;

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
function replayAs(lines, level, at, textOf, env2) {
  const user = layers({ project: null, env: env2 }).find(({ layer }) => layer === "user")?.settings ?? {};
  return replay(lines, user, level, at, (repo) => {
    const text2 = textOf(repo);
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
    return { agents, features, monitor, mode, dispatchWorkflows, passes, ready, watches, approves, rules: warnings.length ? Object.fromEntries(Object.entries(result.guard.rules).filter(([, { layers: layers2 }]) => Object.values(layers2).includes("lock"))) : result.guard.rules, own: result.guard.own, tools: result.guard.tools.filter(({ reads, layer }) => !reads || !warnings.length || layer === "lock"), owners: user ? null : ownersOf(env2), actionLayers, leftOut: warnings.map((w) => w.shown) };
  } catch (error) {
    return { agents: [DEFAULT_AGENT], features: featureDefaults(), monitor: monitorDefaults(), mode: "here", dispatchWorkflows: [], passes: () => false, ready: () => ({ answer: "ask", level: "none" }), owners: null, watches: () => true, approves: true, rules: {}, own: [], tools: [], actionLayers: NOTHING_PASSES.actionLayers, leftOut: [], error: error instanceof Error ? error.message : String(error) };
  }
}

export {
  sessionOf,
  gitEnv,
  runGit,
  originRepo,
  originOnce,
  USAGE_REPO,
  usageRepo,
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
  openCodePlugin,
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
  BUILT_IN_EXTENSIONS,
  builtInFolder,
  PROVIDER_EFFECTS,
  RULES_EFFECTS,
  CONTEXT_CAP,
  ORGANIZATION_HEADING,
  LOCAL_HEADING,
  organizationRules,
  localRules,
  instructionLayers,
  stamp,
  METRICS,
  MAX_WORKERS,
  LOGIN,
  WATCH_EFFECTS,
  ENTRY_FORMS,
  settingForms,
  DEFAULTS,
  userErrors,
  lockFile,
  guardOn,
  resolveConfig,
  resolveProviders,
  resolveFull,
  replayAs,
  cut,
  leftOut,
  removalOkFor,
  hookSettings,
  hookConfig
};
