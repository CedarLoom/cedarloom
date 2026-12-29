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
  BUILTIN_TEMPLATES,
  COMMAND,
  FEATURE_SOURCES,
  FLOW,
  FLOW_RANGES,
  GATE_FIELDS,
  GLOB,
  IN_CODE,
  LABEL_SOURCES,
  MAX_STEPS,
  MODEL_ROLES,
  MONITOR_ROLES,
  NOT_PROJECT,
  OFF_WINS,
  OWNER_KEYS,
  OWN_RULE,
  PATH,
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
  globMatcher,
  guardForms,
  guardRuleErrors,
  guardToolErrors,
  inCode,
  isObject,
  isStrings,
  isWhole,
  keyed,
  knownRules,
  labelErrors,
  lastOf,
  looser,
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
} from "./AMTL4OBL.mjs";
import {
  ACCOUNTS_PROVIDERS,
  CONTAINER_SANDBOXES,
  EXTENSION_PROVIDER,
  FILTER_KEYS,
  HOSTED,
  ID,
  NETWORK,
  PROVIDERS,
  REPO_NAME,
  RUNTIME,
  SANDBOXES,
  TRACKER_KEY,
  TRIGGER_EVENTS,
  TRIGGER_KINDS,
  gitProgram,
  hookFreeGit,
  isExtensionProvider,
  names,
  originRepository,
  parseUrl,
  pickAccountsProvider,
  program,
  refusal,
  status
} from "./HAMG266I.mjs";
import {
  HOST_NAME,
  REPO_VARS,
  escaped,
  noRules
} from "./TJMKJAY3.mjs";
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
  antigravity,
  claude,
  codex,
  copilot,
  hooksDisabled,
  opencode,
  rank
} from "./RW6HHC7D.mjs";
import {
  userFolder
} from "./IVGHOCES.mjs";
import {
  ANSWERS,
  ASKS_FROM,
  AUTONOMY,
  PROJECT_LEVELS,
  RECHECKS,
  RISKS,
  SIZES,
  rankOf
} from "./GSE6EHR3.mjs";

// node_modules/@cedarloom/shared/src/order.mjs
var PRIORITY = ["high", "normal", "low"];
var MODES = ["off", "watch", "fix", "build"];
var named3 = (record, name) => Object.entries(record ?? {}).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
function autonomyOf(watch, repo) {
  return entryOf(watch, repo)?.autonomy?.level ?? named3(watch.owners, repo.split("/")[0] ?? "")?.autonomy?.level;
}
function actionsOf(watch, repo) {
  const owner = named3(watch.owners, repo.split("/")[0] ?? "");
  return [owner?.autonomy?.actions, entryOf(watch, repo)?.autonomy?.actions];
}
function entryValue(watch, repo, key) {
  const owner = named3(watch.owners, repo.split("/")[0] ?? "");
  return named3(owner?.repos, repo)?.[key] ?? named3(watch.repos, repo)?.[key] ?? owner?.[key];
}
var entryOf = (watch, repo) => named3(named3(watch.owners, repo.split("/")[0] ?? "")?.repos, repo) ?? named3(watch.repos, repo);
var modeOf = (watch, repo) => entryValue(watch, repo, "workMode") ?? "fix";
function sessionOf(watch, repo, fallback) {
  return entryValue(watch, repo, "session") ?? fallback;
}
var SHARED = "shared";
var HOST_OPEN = 20;
function limitsOf(watch, repo, hostOpen) {
  const of = (entry) => ({ maxWorkers: entry?.maxWorkers ?? "auto", maxOpenPullRequests: entry?.maxOpenPullRequests ?? hostOpen });
  return { owner: of(named3(watch.owners, repo.split("/")[0] ?? "")), repo: of(entryOf(watch, repo)) };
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
var USAGE_REPO = /^(?!\.\.?\/)[\w.-]{1,100}\/(?!\.\.?$)[\w.-]{1,100}$/;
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
      name = parts.slice(-2).join("/");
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
  "labels": { form: "d5a34de2f7863da291943725d4adadb7c5fccdb23cfbaa922171c50006cf377b", check: validate53 },
  "guard": { form: "4452a5c5e85b1ed9c2c280b91b977dca69380d4be65b09c4de25d57078824ce0", check: validate75 },
  "dispatchWorkflows": { form: "314b7b774741837defce363d9c2a1f2a8f99e5c7420a9174520a9cc7cd364886", check: validate89 },
  "monitor": { form: "c1db19d9ab75e619f0b30454efbe5f3f21e86b92fd52bab249b418262f2cceff", check: validate90 },
  "kaizen": { form: "c90f75cbf1b72ad75a111c0a27f2d2fe57b951d2810ec1354fbb15bb97927731", check: validate91 },
  "scoring": { form: "8043bbf1920f36dff2fedff555c435870f00d2c7e34b3882caa87e11cc88e505", check: validate96 },
  "bench": { form: "bce2ff81278b29461ba645973bd60b8e39dffe4afc8b741a0f028c44ba5f1124", check: validate97 },
  "merge": { form: "7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553", check: validate103 },
  "reviewSpecs": { form: "bc481abc2d4ebc5c6fa4c2d2c118bf817aab845973199f10ca6d3f9ebbbc70a7", check: validate104 },
  "reviewFindings": { form: "c19b2a5c4c6983a6ecb8403f125db826800d7c9c898b9da5ad8b2f8787bfc0e8", check: validate105 },
  "decisions": { form: "f79ebf4db3e07c2590881e693f463e530e873013728e03a241a90136a903e9ad", check: validate106 },
  "sensitivePaths": { form: "c752fba4fe1fb241282bfe55f37640e82cc87aa298cf186d422a6d2f7adefa4a", check: validate107 },
  "ownerPaths": { form: "6191cfd89ee42e3771675cff07e4c1e832e7b2c4861dfcda0253215e44b9253f", check: validate110 },
  "generated": { form: "7b4fe825e3fdfd5c40f0a33bdacdfc3d4f9a66d7841e03e257b2af3ef0136913", check: validate122 },
  "trustedAuthors": { form: "5697569021e2570bc711adc92aa8dc0c90d76d6dc515f09f2c9a737b35c750e6", check: validate123 },
  "reviewBots": { form: "620c1070f0b61a2aa09977f70b7b548abca8105f3df62a0803014e5194834909", check: validate124 },
  "resumeOnReply": { form: "7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553", check: validate127 },
  "stacks": { form: "7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553", check: validate128 },
  "daysKept": { form: "5d897f94fe07db823ebd186c3a74e6b4b970b744140bc24179590b419472276c", check: validate129 },
  "branchRules": { form: "485893b0c70b5fa8440f25c392bd54c906d6e87af19b3a5d4c1653432fa6bb10", check: validate130 },
  "flow": { form: "5d3909567993108399986b29b9bfdc9523e08816c7780cc4b9ab0cb712e158b8", check: validate138 },
  "gate": { form: "a913c52ebb240d38eb7115fbfacbf16df7f864489ee0aa436e91cc0bd8be120a", check: validate147 },
  "providers": { form: "9eb12f0e90b22298fa8104398722dcc3b83c2c7fca66d20566037659580ce700", check: validate148 },
  "alerts": { form: "9abe83b9dfb9f693682a9ab0b729027b34c8142e2401a49ab9f50a0ae8f3d46e", check: validate152 },
  "notify": { form: "3a485b24659359a28f4cf4a673545d4a4a50b0428ae3651bc8c5fb6c99d0d260", check: validate153 },
  "accounts": { form: "5fba2fb68bb226fa979746ed25d80578facf563446ef77cc5ae23ce2f30d9344", check: validate156 },
  "usage": { form: "0572ed5154c0599e97681d1658997f8bd7aa21ee1b6e416e7008531f70f2a102", check: validate165 },
  "pluginAgent": { form: "bee2cf06cc74454f96f01939eb419167fcb5295b1740f83761a984a3978c7071", check: validate175 },
  "workerPermissionMode": { form: "2173dcbfdc1015e51c425acf9e9d5072874a28ad295ed9c02cec8c16d7a06fd8", check: validate176 },
  "workers": { form: "d1b4bb6d7729b907f354247ad587516fe65d18186e14e8380f2dd4ee487bc540", check: validate177 },
  "session": { form: "1ebf1555b2944c4cc4a585c1b3c82cf19488458f73b5dabc01c7ef64cb4aee6e", check: validate192 },
  "sandbox": { form: "9f4b391a05f6d099ffd6fc9b5f41f052115263e13be5ef0f4e46c8686d08df12", check: validate194 },
  "sandboxDomains": { form: "b73a933165952216e79c96f78f7e2a11bb79d8b0bb2098fd2df4b84514eb55c4", check: validate195 },
  "sandboxNetwork": { form: "4243c250ede3bc8b331d46d55f2f18e74a943c8f5ed1797283507b5f9194ef49", check: validate196 },
  "sandboxRuntime": { form: "4243c250ede3bc8b331d46d55f2f18e74a943c8f5ed1797283507b5f9194ef49", check: validate197 },
  "terminalCommand": { form: "b596b806f48c2b5d2afd77db3d3aff79964cefcf157d6b992ecdcddffc0ca877", check: validate198 },
  "worktreesBesideClone": { form: "7cb541e84f226754a46c21c79f131fa2898354e1242456e6fd1c162bce319553", check: validate199 },
  "containerEngine": { form: "3541b71a0c686aa81e732b0615316b520b1dab175c8a77eb90bc43ebadce2fdd", check: validate200 },
  "caps": { form: "e36c1c6c1a2a36d91ad82a10e0df5776a91421f6b2032e132d2f2423bff0b9cd", check: validate201 },
  "maxWorkers": { form: "7f0e8767488f652292c08c4294e60d8e12853448bd2c764aba5a822b03eae20b", check: validate204 },
  "maxOpenPullRequests": { form: "6d892361aa31ee8d9b24f2664292e55b80ec39d415f24249d2d8cfe58d469b4d", check: validate207 },
  "maxNeedsOwner": { form: "6d892361aa31ee8d9b24f2664292e55b80ec39d415f24249d2d8cfe58d469b4d", check: validate208 },
  "maxTokensPerWeek": { form: "28e50e3381c9c2461c7ea8d5fb293b9519c9aa3709cdbaeeb4e8e01d2627c8e9", check: validate209 },
  "mergeHours": { form: "4a12e7f678110fdeda2938081187cbe2c38581ffd5a89a9e6b437a700ccfd10e", check: validate211 },
  "sessionHours": { form: "cb548d4e5187862c7e69cabe9e832ae03cec853dc2a272ddbfa924c2e89a6996", check: validate213 },
  "watch": { form: "6ba81800512b083f6dcded181e22ee1cf7c8270026d5eb4a6a7c803e8ad45ca4", check: validate214 },
  "app": { form: "589d8ee2bf56a6462911305dab7239ce3cce61d162d9eccaaecd5662b84195d7", check: validate215 },
  "priority": { form: "4d415d799e8d8a6fe205d517f6eb0f7e0acae5055e2f23465d4b99211d54d5d9", check: validate220 },
  "limits": { form: "5177a88a1847e2bf2cb0d29db4073c88c093c821939279615dc2dd994576cc04", check: validate221 },
  "watch.owners": { form: "ad20b389341987442382b0b66833b504dce71b3be8cebd5e7b792401f375c7f5", check: validate224 },
  "watch.repos": { form: "3113a5ccf8cc91fc91e11ece285dcaf7fd4f2988df933dd0cd84037663926c52", check: validate235 },
  "watch.areas": { form: "652032964bb689194326f624db24cf15f16f0c9ce06633492739e451738298f3", check: validate240 },
  "flow.select": { form: "91532659abba0451073f97dc39205db8d754f3e071d7e4acf1c7dc3e2cdc9784", check: validate243 },
  "flow.triggers": { form: "88e95e6b743519ab0762bbec5b65b34a5b2eea15b5fc2227ef88f98c48048942", check: validate248 }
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
var schema20 = { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "ready": { "$ref": "shared0" }, "session": { "$ref": "shared0" }, "needsHuman": { "$ref": "shared0" }, "decision": { "$ref": "shared0" }, "triage": { "$ref": "shared0" }, "shape": { "$ref": "shared0" }, "refine": { "$ref": "shared0" }, "plan": { "$ref": "shared0" }, "planAccepted": { "$ref": "shared0" }, "deferred": { "$ref": "shared0" }, "followUp": { "$ref": "shared0" }, "removalOk": { "$ref": "shared0" }, "fromBacklog": { "$ref": "shared0" }, "fromMaintain": { "$ref": "shared0" }, "fromImprove": { "$ref": "shared0" }, "uncapped": { "$ref": "shared0" }, "model": { "$ref": "shared0" }, "effort": { "$ref": "shared0" }, "vendor": { "$ref": "shared0" }, "risk": { "$ref": "shared0" } } };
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
function validate76(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate76.errors = vErrors;
  return errors === 0;
}
var pattern21 = new RegExp("^(?=[^]*\\S)[^\\0]{1,1000}$", "u");
function validate80(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate80.errors = vErrors;
  return errors === 0;
}
function validate79(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
      if (!validate80(data0, { instancePath: instancePath + "/" + i0, parentData: data, parentDataProperty: i0, rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate80.errors);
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
            if (!validate80(data0.path, { instancePath: instancePath + "/" + i0 + "/path", parentData: data0, parentDataProperty: "path", rootData, dynamicAnchors })) {
              vErrors = joined2(vErrors, validate80.errors);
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
  validate79.errors = vErrors;
  return errors === 0;
}
var pattern28 = new RegExp("^(?=.{1,200}$)[\\w$-]+(?:\\.[\\w$-]+)*$", "u");
function validate85(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate85.errors = vErrors;
  return errors === 0;
}
function validate75(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
                if (!validate76(data1.reason, { instancePath: instancePath + "/rules/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/reason", parentData: data1, parentDataProperty: "reason", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate76.errors);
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
                if (!validate76(data5.reason, { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/reason", parentData: data5, parentDataProperty: "reason", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate76.errors);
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
                    if (!validate79(data15.refused, { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/examples/refused", parentData: data15, parentDataProperty: "refused", rootData, dynamicAnchors })) {
                      vErrors = joined2(vErrors, validate79.errors);
                      errors = vErrors.length;
                    }
                  }
                  if (data15.passes !== void 0 && func0.call(data15, "passes")) {
                    if (!validate79(data15.passes, { instancePath: instancePath + "/rules/" + key5.replace(/~/g, "~0").replace(/\//g, "~1") + "/examples/passes", parentData: data15, parentDataProperty: "passes", rootData, dynamicAnchors })) {
                      vErrors = joined2(vErrors, validate79.errors);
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
                if (!validate85(data19.command, { instancePath: instancePath + "/tools/" + key11.replace(/~/g, "~0").replace(/\//g, "~1") + "/command", parentData: data19, parentDataProperty: "command", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate85.errors);
                  errors = vErrors.length;
                }
              }
              if (data19.folder !== void 0 && func0.call(data19, "folder")) {
                if (!validate85(data19.folder, { instancePath: instancePath + "/tools/" + key11.replace(/~/g, "~0").replace(/\//g, "~1") + "/folder", parentData: data19, parentDataProperty: "folder", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate85.errors);
                  errors = vErrors.length;
                }
              }
              if (data19.path !== void 0 && func0.call(data19, "path")) {
                if (!validate85(data19.path, { instancePath: instancePath + "/tools/" + key11.replace(/~/g, "~0").replace(/\//g, "~1") + "/path", parentData: data19, parentDataProperty: "path", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate85.errors);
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
  validate75.errors = vErrors;
  return errors === 0;
}
var pattern29 = new RegExp("^[A-Za-z0-9_][A-Za-z0-9._-]*\\.ya?ml$", "u");
function validate89(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate89.errors = vErrors;
  return errors === 0;
}
function validate90(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate90.errors = vErrors;
  return errors === 0;
}
var pattern33 = new RegExp("^(?!.*\\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\\/(?!\\.\\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2}$", "u");
function validate92(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate92.errors = vErrors;
  return errors === 0;
}
var pattern34 = new RegExp("^([01]\\d|2[0-3]):([0-5]\\d)-([01]\\d|2[0-3]):([0-5]\\d)$", "u");
function validate94(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate94.errors = vErrors;
  return errors === 0;
}
function validate91(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
          if (!validate92(data1.tokensPerWeek, { instancePath: instancePath + "/auto/tokensPerWeek", parentData: data1, parentDataProperty: "tokensPerWeek", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate92.errors);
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
              const indices0 = /* @__PURE__ */ Object.create(null);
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
              const indices1 = /* @__PURE__ */ Object.create(null);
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
          if (!validate94(data1.hours, { instancePath: instancePath + "/auto/hours", parentData: data1, parentDataProperty: "hours", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate94.errors);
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
  validate91.errors = vErrors;
  return errors === 0;
}
var pattern36 = new RegExp("[^]", "u");
function validate96(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "sample" || key0 === "scorers" || pattern3.test(key0))) {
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
          const indices0 = /* @__PURE__ */ Object.create(null);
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
  } else {
    const err9 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err9]);
    errors++;
  }
  validate96.errors = vErrors;
  return errors === 0;
}
var pattern38 = new RegExp("^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$", "u");
function validate99(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate99.errors = vErrors;
  return errors === 0;
}
function validate101(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate101.errors = vErrors;
  return errors === 0;
}
function validate97(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
            if (!pattern38.test(data1)) {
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
          const indices0 = /* @__PURE__ */ Object.create(null);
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
      let data2 = data.k;
      if (!(typeof data2 == "number" && (!(data2 % 1) && !isNaN(data2)) && isFinite(data2))) {
        const err6 = { instancePath: instancePath + "/k", params: {} };
        vErrors = joined2(vErrors, [err6]);
        errors++;
      }
      if (typeof data2 == "number" && isFinite(data2)) {
        if (data2 > 99 || isNaN(data2)) {
          const err7 = { instancePath: instancePath + "/k", params: {} };
          vErrors = joined2(vErrors, [err7]);
          errors++;
        }
        if (data2 < 1 || isNaN(data2)) {
          const err8 = { instancePath: instancePath + "/k", params: {} };
          vErrors = joined2(vErrors, [err8]);
          errors++;
        }
      }
    }
    if (data.maxTokens !== void 0 && func0.call(data, "maxTokens")) {
      if (!validate92(data.maxTokens, { instancePath: instancePath + "/maxTokens", parentData: data, parentDataProperty: "maxTokens", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate92.errors);
        errors = vErrors.length;
      }
    }
    if (data.retainTrials !== void 0 && func0.call(data, "retainTrials")) {
      if (!validate99(data.retainTrials, { instancePath: instancePath + "/retainTrials", parentData: data, parentDataProperty: "retainTrials", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate99.errors);
        errors = vErrors.length;
      }
    }
    if (data.regression !== void 0 && func0.call(data, "regression")) {
      if (!validate101(data.regression, { instancePath: instancePath + "/regression", parentData: data, parentDataProperty: "regression", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate101.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err9 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err9]);
    errors++;
  }
  validate97.errors = vErrors;
  return errors === 0;
}
function validate103(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data !== "boolean") {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate103.errors = vErrors;
  return errors === 0;
}
var pattern39 = new RegExp("^(?!\\/)(?!(?:.*\\/)?\\.{1,2}(?:\\/|$))(?!.*\\/\\/)[^*?\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+$", "u");
function validate104(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern39.test(data)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate104.errors = vErrors;
  return errors === 0;
}
function validate105(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data === "full" || data === "summary")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate105.errors = vErrors;
  return errors === 0;
}
function validate106(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate106.errors = vErrors;
  return errors === 0;
}
function validate108(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern39.test(data)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate108.errors = vErrors;
  return errors === 0;
}
function validate107(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data)) {
    const len0 = data.length;
    for (let i0 = 0; i0 < len0; i0++) {
      if (!validate108(data[i0], { instancePath: instancePath + "/" + i0, parentData: data, parentDataProperty: i0, rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate108.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate107.errors = vErrors;
  return errors === 0;
}
function validate112(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data)) {
    const len0 = data.length;
    for (let i0 = 0; i0 < len0; i0++) {
      if (!validate108(data[i0], { instancePath: instancePath + "/" + i0, parentData: data, parentDataProperty: i0, rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate108.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate112.errors = vErrors;
  return errors === 0;
}
function validate111(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
      if (!validate112(data.allow, { instancePath: instancePath + "/allow", parentData: data, parentDataProperty: "allow", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate112.errors);
        errors = vErrors.length;
      }
    }
    if (data.block !== void 0 && func0.call(data, "block")) {
      if (!validate112(data.block, { instancePath: instancePath + "/block", parentData: data, parentDataProperty: "block", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate112.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate111.errors = vErrors;
  return errors === 0;
}
function validate110(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
      if (!validate111(data.ciPaths, { instancePath: instancePath + "/ciPaths", parentData: data, parentDataProperty: "ciPaths", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate111.errors);
        errors = vErrors.length;
      }
    }
    if (data.hookPaths !== void 0 && func0.call(data, "hookPaths")) {
      if (!validate111(data.hookPaths, { instancePath: instancePath + "/hookPaths", parentData: data, parentDataProperty: "hookPaths", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate111.errors);
        errors = vErrors.length;
      }
    }
    if (data.gatePaths !== void 0 && func0.call(data, "gatePaths")) {
      if (!validate111(data.gatePaths, { instancePath: instancePath + "/gatePaths", parentData: data, parentDataProperty: "gatePaths", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate111.errors);
        errors = vErrors.length;
      }
    }
    if (data.trustPaths !== void 0 && func0.call(data, "trustPaths")) {
      if (!validate111(data.trustPaths, { instancePath: instancePath + "/trustPaths", parentData: data, parentDataProperty: "trustPaths", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate111.errors);
        errors = vErrors.length;
      }
    }
    if (data.providerPaths !== void 0 && func0.call(data, "providerPaths")) {
      if (!validate111(data.providerPaths, { instancePath: instancePath + "/providerPaths", parentData: data, parentDataProperty: "providerPaths", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate111.errors);
        errors = vErrors.length;
      }
    }
    if (data.supplyChainPaths !== void 0 && func0.call(data, "supplyChainPaths")) {
      if (!validate111(data.supplyChainPaths, { instancePath: instancePath + "/supplyChainPaths", parentData: data, parentDataProperty: "supplyChainPaths", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate111.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate110.errors = vErrors;
  return errors === 0;
}
var pattern44 = new RegExp("^(?!\\/)(?!.*\\/$)(?!(?:.*\\/)?\\.{1,2}(?:\\/|$))(?!.*\\/\\/)[^\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+$", "u");
function validate122(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (Array.isArray(data)) {
    const len0 = data.length;
    for (let i0 = 0; i0 < len0; i0++) {
      let data0 = data[i0];
      if (typeof data0 === "string") {
        if (!pattern44.test(data0)) {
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
  validate122.errors = vErrors;
  return errors === 0;
}
function validate123(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate123.errors = vErrors;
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
function validate124(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
      if (!validate125(data.logins, { instancePath: instancePath + "/logins", parentData: data, parentDataProperty: "logins", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate125.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate124.errors = vErrors;
  return errors === 0;
}
function validate127(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data !== "boolean") {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate127.errors = vErrors;
  return errors === 0;
}
function validate128(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data !== "boolean") {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate128.errors = vErrors;
  return errors === 0;
}
function validate129(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate129.errors = vErrors;
  return errors === 0;
}
var schema52 = { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "signedCommits": { "type": "boolean" }, "linearHistory": { "type": "boolean" }, "mergeMethods": { "anyOf": [{ "enum": [false] }, { "type": "array", "minItems": 1, "items": { "enum": ["merge", "squash", "rebase"] } }] }, "requiredChecks": { "anyOf": [{ "enum": [false] }, { "$ref": "shared13" }] }, "upToDate": { "type": "boolean" }, "approvals": { "anyOf": [{ "enum": [false] }, { "type": "integer", "minimum": 1, "maximum": 10 }] }, "codeOwners": { "enum": [false] }, "lastPushApproval": { "enum": [false] }, "resolvedThreads": { "type": "boolean" }, "requiredReviewers": { "enum": [false] }, "commitPattern": { "$ref": "shared14" }, "branchPattern": { "$ref": "shared14" }, "pathLimits": { "anyOf": [{ "enum": [false] }, { "type": "object", "additionalProperties": false, "minProperties": 1, "properties": { "paths": { "$ref": "shared13" }, "extensions": { "$ref": "shared13" }, "maxPathLength": { "type": "integer", "minimum": 1, "maximum": 32767 }, "maxFileSize": { "type": "integer", "minimum": 1, "maximum": 1099511627776 } } }] } } };
function validate131(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate131.errors = vErrors;
  return errors === 0;
}
function validate133(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate133.errors = vErrors;
  return errors === 0;
}
function validate130(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
        if (!validate131(data4, { instancePath: instancePath + "/requiredChecks", parentData: data, parentDataProperty: "requiredChecks", rootData, dynamicAnchors })) {
          vErrors = joined2(vErrors, validate131.errors);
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
      if (!validate133(data.commitPattern, { instancePath: instancePath + "/commitPattern", parentData: data, parentDataProperty: "commitPattern", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate133.errors);
        errors = vErrors.length;
      }
    }
    if (data.branchPattern !== void 0 && func0.call(data, "branchPattern")) {
      if (!validate133(data.branchPattern, { instancePath: instancePath + "/branchPattern", parentData: data, parentDataProperty: "branchPattern", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate133.errors);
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
            if (!validate131(data13.paths, { instancePath: instancePath + "/pathLimits/paths", parentData: data13, parentDataProperty: "paths", rootData, dynamicAnchors })) {
              vErrors = joined2(vErrors, validate131.errors);
              errors = vErrors.length;
            }
          }
          if (data13.extensions !== void 0 && func0.call(data13, "extensions")) {
            if (!validate131(data13.extensions, { instancePath: instancePath + "/pathLimits/extensions", parentData: data13, parentDataProperty: "extensions", rootData, dynamicAnchors })) {
              vErrors = joined2(vErrors, validate131.errors);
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
  validate130.errors = vErrors;
  return errors === 0;
}
var schema55 = { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "gates": { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "low": { "$ref": "shared15" }, "medium": { "$ref": "shared15" }, "high": { "$ref": "shared15" }, "critical": { "$ref": "shared15" } } }, "followUps": { "type": "integer", "minimum": 0, "maximum": 10 }, "recheckShare": { "type": "number", "minimum": 0, "maximum": 1 }, "reviewCommand": { "type": "boolean" }, "growth": { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "percent": { "$ref": "shared7" }, "lines": { "type": "integer", "minimum": 0, "maximum": 1e4 } } }, "points": {}, "default": { "enum": ["builtin/implement-review", "builtin/implement", "builtin/refine", "builtin/shape"] }, "select": {}, "triggers": {}, "batch": { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "enabled": { "type": "boolean" }, "flow": {}, "issues": { "type": "integer", "minimum": 2, "maximum": 20 }, "softFiles": { "$ref": "shared8" }, "hardFiles": { "$ref": "shared8" } } } } };
function validate139(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "review" || key0 === "fixRounds" || key0 === "recheck" || key0 === "spec" || key0 === "securityReview" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.review !== void 0 && func0.call(data, "review")) {
      let data0 = data.review;
      if (!(typeof data0 == "number" && (!(data0 % 1) && !isNaN(data0)) && isFinite(data0))) {
        const err1 = { instancePath: instancePath + "/review", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
      if (typeof data0 == "number" && isFinite(data0)) {
        if (data0 > 1 || isNaN(data0)) {
          const err2 = { instancePath: instancePath + "/review", params: {} };
          vErrors = joined2(vErrors, [err2]);
          errors++;
        }
        if (data0 < 0 || isNaN(data0)) {
          const err3 = { instancePath: instancePath + "/review", params: {} };
          vErrors = joined2(vErrors, [err3]);
          errors++;
        }
      }
    }
    if (data.fixRounds !== void 0 && func0.call(data, "fixRounds")) {
      let data1 = data.fixRounds;
      if (!(typeof data1 == "number" && (!(data1 % 1) && !isNaN(data1)) && isFinite(data1))) {
        const err4 = { instancePath: instancePath + "/fixRounds", params: {} };
        vErrors = joined2(vErrors, [err4]);
        errors++;
      }
      if (typeof data1 == "number" && isFinite(data1)) {
        if (data1 > 5 || isNaN(data1)) {
          const err5 = { instancePath: instancePath + "/fixRounds", params: {} };
          vErrors = joined2(vErrors, [err5]);
          errors++;
        }
        if (data1 < 0 || isNaN(data1)) {
          const err6 = { instancePath: instancePath + "/fixRounds", params: {} };
          vErrors = joined2(vErrors, [err6]);
          errors++;
        }
      }
    }
    if (data.recheck !== void 0 && func0.call(data, "recheck")) {
      let data2 = data.recheck;
      if (!(data2 === "never" || data2 === "blocking" || data2 === "always")) {
        const err7 = { instancePath: instancePath + "/recheck", params: {} };
        vErrors = joined2(vErrors, [err7]);
        errors++;
      }
    }
    if (data.spec !== void 0 && func0.call(data, "spec")) {
      if (typeof data.spec !== "boolean") {
        const err8 = { instancePath: instancePath + "/spec", params: {} };
        vErrors = joined2(vErrors, [err8]);
        errors++;
      }
    }
    if (data.securityReview !== void 0 && func0.call(data, "securityReview")) {
      if (typeof data.securityReview !== "boolean") {
        const err9 = { instancePath: instancePath + "/securityReview", params: {} };
        vErrors = joined2(vErrors, [err9]);
        errors++;
      }
    }
  } else {
    const err10 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err10]);
    errors++;
  }
  validate139.errors = vErrors;
  return errors === 0;
}
function validate138(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
    if (data.gates !== void 0 && func0.call(data, "gates")) {
      let data0 = data.gates;
      if (data0 && typeof data0 == "object" && !Array.isArray(data0)) {
        for (const key1 of Object.keys(data0)) {
          if (!(key1 === "low" || key1 === "medium" || key1 === "high" || key1 === "critical" || pattern3.test(key1))) {
            const err1 = { instancePath: instancePath + "/gates", params: { additionalProperty: key1 } };
            vErrors = joined2(vErrors, [err1]);
            errors++;
          }
        }
        if (data0.low !== void 0 && func0.call(data0, "low")) {
          if (!validate139(data0.low, { instancePath: instancePath + "/gates/low", parentData: data0, parentDataProperty: "low", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate139.errors);
            errors = vErrors.length;
          }
        }
        if (data0.medium !== void 0 && func0.call(data0, "medium")) {
          if (!validate139(data0.medium, { instancePath: instancePath + "/gates/medium", parentData: data0, parentDataProperty: "medium", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate139.errors);
            errors = vErrors.length;
          }
        }
        if (data0.high !== void 0 && func0.call(data0, "high")) {
          if (!validate139(data0.high, { instancePath: instancePath + "/gates/high", parentData: data0, parentDataProperty: "high", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate139.errors);
            errors = vErrors.length;
          }
        }
        if (data0.critical !== void 0 && func0.call(data0, "critical")) {
          if (!validate139(data0.critical, { instancePath: instancePath + "/gates/critical", parentData: data0, parentDataProperty: "critical", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate139.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err2 = { instancePath: instancePath + "/gates", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data.followUps !== void 0 && func0.call(data, "followUps")) {
      let data5 = data.followUps;
      if (!(typeof data5 == "number" && (!(data5 % 1) && !isNaN(data5)) && isFinite(data5))) {
        const err3 = { instancePath: instancePath + "/followUps", params: {} };
        vErrors = joined2(vErrors, [err3]);
        errors++;
      }
      if (typeof data5 == "number" && isFinite(data5)) {
        if (data5 > 10 || isNaN(data5)) {
          const err4 = { instancePath: instancePath + "/followUps", params: {} };
          vErrors = joined2(vErrors, [err4]);
          errors++;
        }
        if (data5 < 0 || isNaN(data5)) {
          const err5 = { instancePath: instancePath + "/followUps", params: {} };
          vErrors = joined2(vErrors, [err5]);
          errors++;
        }
      }
    }
    if (data.recheckShare !== void 0 && func0.call(data, "recheckShare")) {
      let data6 = data.recheckShare;
      if (typeof data6 == "number" && isFinite(data6)) {
        if (data6 > 1 || isNaN(data6)) {
          const err6 = { instancePath: instancePath + "/recheckShare", params: {} };
          vErrors = joined2(vErrors, [err6]);
          errors++;
        }
        if (data6 < 0 || isNaN(data6)) {
          const err7 = { instancePath: instancePath + "/recheckShare", params: {} };
          vErrors = joined2(vErrors, [err7]);
          errors++;
        }
      } else {
        const err8 = { instancePath: instancePath + "/recheckShare", params: {} };
        vErrors = joined2(vErrors, [err8]);
        errors++;
      }
    }
    if (data.reviewCommand !== void 0 && func0.call(data, "reviewCommand")) {
      if (typeof data.reviewCommand !== "boolean") {
        const err9 = { instancePath: instancePath + "/reviewCommand", params: {} };
        vErrors = joined2(vErrors, [err9]);
        errors++;
      }
    }
    if (data.growth !== void 0 && func0.call(data, "growth")) {
      let data8 = data.growth;
      if (data8 && typeof data8 == "object" && !Array.isArray(data8)) {
        for (const key2 of Object.keys(data8)) {
          if (!(key2 === "percent" || key2 === "lines" || pattern3.test(key2))) {
            const err10 = { instancePath: instancePath + "/growth", params: { additionalProperty: key2 } };
            vErrors = joined2(vErrors, [err10]);
            errors++;
          }
        }
        if (data8.percent !== void 0 && func0.call(data8, "percent")) {
          if (!validate99(data8.percent, { instancePath: instancePath + "/growth/percent", parentData: data8, parentDataProperty: "percent", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate99.errors);
            errors = vErrors.length;
          }
        }
        if (data8.lines !== void 0 && func0.call(data8, "lines")) {
          let data10 = data8.lines;
          if (!(typeof data10 == "number" && (!(data10 % 1) && !isNaN(data10)) && isFinite(data10))) {
            const err11 = { instancePath: instancePath + "/growth/lines", params: {} };
            vErrors = joined2(vErrors, [err11]);
            errors++;
          }
          if (typeof data10 == "number" && isFinite(data10)) {
            if (data10 > 1e4 || isNaN(data10)) {
              const err12 = { instancePath: instancePath + "/growth/lines", params: {} };
              vErrors = joined2(vErrors, [err12]);
              errors++;
            }
            if (data10 < 0 || isNaN(data10)) {
              const err13 = { instancePath: instancePath + "/growth/lines", params: {} };
              vErrors = joined2(vErrors, [err13]);
              errors++;
            }
          }
        }
      } else {
        const err14 = { instancePath: instancePath + "/growth", params: {} };
        vErrors = joined2(vErrors, [err14]);
        errors++;
      }
    }
    if (data.default !== void 0 && func0.call(data, "default")) {
      let data11 = data.default;
      if (!(data11 === "builtin/implement-review" || data11 === "builtin/implement" || data11 === "builtin/refine" || data11 === "builtin/shape")) {
        const err15 = { instancePath: instancePath + "/default", params: {} };
        vErrors = joined2(vErrors, [err15]);
        errors++;
      }
    }
    if (data.batch !== void 0 && func0.call(data, "batch")) {
      let data12 = data.batch;
      if (data12 && typeof data12 == "object" && !Array.isArray(data12)) {
        for (const key3 of Object.keys(data12)) {
          if (!(key3 === "enabled" || key3 === "flow" || key3 === "issues" || key3 === "softFiles" || key3 === "hardFiles" || pattern3.test(key3))) {
            const err16 = { instancePath: instancePath + "/batch", params: { additionalProperty: key3 } };
            vErrors = joined2(vErrors, [err16]);
            errors++;
          }
        }
        if (data12.enabled !== void 0 && func0.call(data12, "enabled")) {
          if (typeof data12.enabled !== "boolean") {
            const err17 = { instancePath: instancePath + "/batch/enabled", params: {} };
            vErrors = joined2(vErrors, [err17]);
            errors++;
          }
        }
        if (data12.issues !== void 0 && func0.call(data12, "issues")) {
          let data14 = data12.issues;
          if (!(typeof data14 == "number" && (!(data14 % 1) && !isNaN(data14)) && isFinite(data14))) {
            const err18 = { instancePath: instancePath + "/batch/issues", params: {} };
            vErrors = joined2(vErrors, [err18]);
            errors++;
          }
          if (typeof data14 == "number" && isFinite(data14)) {
            if (data14 > 20 || isNaN(data14)) {
              const err19 = { instancePath: instancePath + "/batch/issues", params: {} };
              vErrors = joined2(vErrors, [err19]);
              errors++;
            }
            if (data14 < 2 || isNaN(data14)) {
              const err20 = { instancePath: instancePath + "/batch/issues", params: {} };
              vErrors = joined2(vErrors, [err20]);
              errors++;
            }
          }
        }
        if (data12.softFiles !== void 0 && func0.call(data12, "softFiles")) {
          if (!validate101(data12.softFiles, { instancePath: instancePath + "/batch/softFiles", parentData: data12, parentDataProperty: "softFiles", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate101.errors);
            errors = vErrors.length;
          }
        }
        if (data12.hardFiles !== void 0 && func0.call(data12, "hardFiles")) {
          if (!validate101(data12.hardFiles, { instancePath: instancePath + "/batch/hardFiles", parentData: data12, parentDataProperty: "hardFiles", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate101.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err21 = { instancePath: instancePath + "/batch", params: {} };
        vErrors = joined2(vErrors, [err21]);
        errors++;
      }
    }
  } else {
    const err22 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err22]);
    errors++;
  }
  validate138.errors = vErrors;
  return errors === 0;
}
function validate147(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate147.errors = vErrors;
  return errors === 0;
}
var pattern59 = new RegExp("^(?:[A-Za-z0-9][A-Za-z0-9_-]{0,99}|(?!.*\\.[Gg][Ii][Tt](?:#|$))[A-Za-z0-9_][A-Za-z0-9._-]*(?:\\/(?!\\.\\.?(?:[/#]|$))[A-Za-z0-9._-]+){1,2})$", "u");
function validate149(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data === "github" || data === "linear" || data === "jira" || data === "gitlab" || data === "gitea" || data === "forgejo" || data === "azure")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate149.errors = vErrors;
  return errors === 0;
}
function validate148(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
      if (!validate149(data.issues, { instancePath: instancePath + "/issues", parentData: data, parentDataProperty: "issues", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate149.errors);
        errors = vErrors.length;
      }
    }
    if (data.issueMap !== void 0 && func0.call(data, "issueMap")) {
      let data2 = data.issueMap;
      if (data2 && typeof data2 == "object" && !Array.isArray(data2)) {
        for (const key1 of Object.keys(data2)) {
          if (!(pattern3.test(key1) || pattern59.test(key1))) {
            const err2 = { instancePath: instancePath + "/issueMap", params: { additionalProperty: key1 } };
            vErrors = joined2(vErrors, [err2]);
            errors++;
          }
        }
        for (const key3 of Object.keys(data2)) {
          if (pattern59.test(key3)) {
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
                if (!validate149(data3.issues, { instancePath: instancePath + "/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/issues", parentData: data3, parentDataProperty: "issues", rootData, dynamicAnchors })) {
                  vErrors = joined2(vErrors, validate149.errors);
                  errors = vErrors.length;
                }
              }
              if (data3.repo !== void 0 && func0.call(data3, "repo")) {
                let data5 = data3.repo;
                if (typeof data5 === "string") {
                  if (!pattern33.test(data5)) {
                    const err6 = { instancePath: instancePath + "/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/repo", params: {} };
                    vErrors = joined2(vErrors, [err6]);
                    errors++;
                  }
                } else {
                  const err7 = { instancePath: instancePath + "/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1") + "/repo", params: {} };
                  vErrors = joined2(vErrors, [err7]);
                  errors++;
                }
              }
            } else {
              const err8 = { instancePath: instancePath + "/issueMap/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"), params: {} };
              vErrors = joined2(vErrors, [err8]);
              errors++;
            }
          }
        }
      } else {
        const err9 = { instancePath: instancePath + "/issueMap", params: {} };
        vErrors = joined2(vErrors, [err9]);
        errors++;
      }
    }
  } else {
    const err10 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err10]);
    errors++;
  }
  validate148.errors = vErrors;
  return errors === 0;
}
function validate152(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate152.errors = vErrors;
  return errors === 0;
}
var pattern68 = new RegExp("^(?!(?:con|nul|aux|prn|com[1-9]|lpt[1-9])\\/)[a-z][a-z0-9-]{0,62}[a-z0-9]\\/(?:[a-z][a-z0-9-]{0,62}[a-z0-9]|[a-z])$", "u");
var pattern66 = new RegExp("^\\/", "u");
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
        if (!pattern66.test(data0)) {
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
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "ntfy" || key0 === "heartbeat" || key0 === "command" || key0 === "providers" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.command !== void 0 && func0.call(data, "command")) {
      if (!validate154(data.command, { instancePath: instancePath + "/command", parentData: data, parentDataProperty: "command", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate154.errors);
        errors = vErrors.length;
      }
    }
    if (data.providers !== void 0 && func0.call(data, "providers")) {
      let data1 = data.providers;
      if (Array.isArray(data1)) {
        const len0 = data1.length;
        for (let i0 = 0; i0 < len0; i0++) {
          let data2 = data1[i0];
          if (typeof data2 === "string") {
            if (!pattern68.test(data2)) {
              const err1 = { instancePath: instancePath + "/providers/" + i0, params: {} };
              vErrors = joined2(vErrors, [err1]);
              errors++;
            }
          } else {
            const err2 = { instancePath: instancePath + "/providers/" + i0, params: {} };
            vErrors = joined2(vErrors, [err2]);
            errors++;
          }
        }
        let i1 = data1.length;
        if (i1 > 1) {
          const indices0 = /* @__PURE__ */ Object.create(null);
          for (; i1--; ) {
            let item0 = data1[i1];
            if (typeof item0 !== "string") {
              continue;
            }
            if (typeof indices0[item0] == "number") {
              const err3 = { instancePath: instancePath + "/providers", params: {} };
              vErrors = joined2(vErrors, [err3]);
              errors++;
              break;
            }
            indices0[item0] = i1;
          }
        }
      } else {
        const err4 = { instancePath: instancePath + "/providers", params: {} };
        vErrors = joined2(vErrors, [err4]);
        errors++;
      }
    }
  } else {
    const err5 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err5]);
    errors++;
  }
  validate153.errors = vErrors;
  return errors === 0;
}
function validate158(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern68.test(data)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate158.errors = vErrors;
  return errors === 0;
}
function validate157(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
    if (!validate158(data, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
      vErrors = joined2(vErrors, validate158.errors);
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
  validate157.errors = vErrors;
  return errors === 0;
}
function validate156(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
      if (!validate157(data.claude, { instancePath: instancePath + "/claude", parentData: data, parentDataProperty: "claude", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate157.errors);
        errors = vErrors.length;
      }
    }
    if (data.codex !== void 0 && func0.call(data, "codex")) {
      if (!validate157(data.codex, { instancePath: instancePath + "/codex", parentData: data, parentDataProperty: "codex", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate157.errors);
        errors = vErrors.length;
      }
    }
    if (data.antigravity !== void 0 && func0.call(data, "antigravity")) {
      if (!validate157(data.antigravity, { instancePath: instancePath + "/antigravity", parentData: data, parentDataProperty: "antigravity", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate157.errors);
        errors = vErrors.length;
      }
    }
    if (data.opencode !== void 0 && func0.call(data, "opencode")) {
      if (!validate157(data.opencode, { instancePath: instancePath + "/opencode", parentData: data, parentDataProperty: "opencode", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate157.errors);
        errors = vErrors.length;
      }
    }
    if (data.copilot !== void 0 && func0.call(data, "copilot")) {
      if (!validate157(data.copilot, { instancePath: instancePath + "/copilot", parentData: data, parentDataProperty: "copilot", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate157.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate156.errors = vErrors;
  return errors === 0;
}
function validate167(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate167.errors = vErrors;
  return errors === 0;
}
function validate166(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
      if (!validate167(data.fiveHour, { instancePath: instancePath + "/fiveHour", parentData: data, parentDataProperty: "fiveHour", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate167.errors);
        errors = vErrors.length;
      }
    }
    if (data.weekly !== void 0 && func0.call(data, "weekly")) {
      if (!validate167(data.weekly, { instancePath: instancePath + "/weekly", parentData: data, parentDataProperty: "weekly", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate167.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate166.errors = vErrors;
  return errors === 0;
}
function validate165(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
          if (!validate166(data0.claude, { instancePath: instancePath + "/lines/claude", parentData: data0, parentDataProperty: "claude", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate166.errors);
            errors = vErrors.length;
          }
        }
        if (data0.codex !== void 0 && func0.call(data0, "codex")) {
          if (!validate166(data0.codex, { instancePath: instancePath + "/lines/codex", parentData: data0, parentDataProperty: "codex", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate166.errors);
            errors = vErrors.length;
          }
        }
        if (data0.antigravity !== void 0 && func0.call(data0, "antigravity")) {
          if (!validate166(data0.antigravity, { instancePath: instancePath + "/lines/antigravity", parentData: data0, parentDataProperty: "antigravity", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate166.errors);
            errors = vErrors.length;
          }
        }
        if (data0.opencode !== void 0 && func0.call(data0, "opencode")) {
          if (!validate166(data0.opencode, { instancePath: instancePath + "/lines/opencode", parentData: data0, parentDataProperty: "opencode", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate166.errors);
            errors = vErrors.length;
          }
        }
        if (data0.copilot !== void 0 && func0.call(data0, "copilot")) {
          if (!validate166(data0.copilot, { instancePath: instancePath + "/lines/copilot", parentData: data0, parentDataProperty: "copilot", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate166.errors);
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
  validate165.errors = vErrors;
  return errors === 0;
}
function validate175(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data === "claude" || data === "codex" || data === "antigravity" || data === "copilot")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate175.errors = vErrors;
  return errors === 0;
}
function validate176(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data === "default" || data === "acceptEdits" || data === "auto" || data === "dontAsk" || data === "bypassPermissions")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate176.errors = vErrors;
  return errors === 0;
}
var pattern77 = new RegExp("^Iv[0-9A-Za-z.]{2,64}$", "u");
function validate178(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
        if (!pattern66.test(data0)) {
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
  validate178.errors = vErrors;
  return errors === 0;
}
function validate177(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "tokens" || key0 === "signingKey" || key0 === "claudeToken" || key0 === "codexToken" || key0 === "antigravityToken" || pattern3.test(key0))) {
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
          if (!validate178(data1, { instancePath: instancePath + "/tokens/github", parentData: data0, parentDataProperty: "github", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate178.errors);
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
                      if (!pattern77.test(data3)) {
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
                    if (!validate178(data2.key, { instancePath: instancePath + "/tokens/github/app/key", parentData: data2, parentDataProperty: "key", rootData, dynamicAnchors })) {
                      vErrors = joined2(vErrors, validate178.errors);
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
          if (!validate178(data0.gitlab, { instancePath: instancePath + "/tokens/gitlab", parentData: data0, parentDataProperty: "gitlab", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate178.errors);
            errors = vErrors.length;
          }
        }
        if (data0.gitea !== void 0 && func0.call(data0, "gitea")) {
          if (!validate178(data0.gitea, { instancePath: instancePath + "/tokens/gitea", parentData: data0, parentDataProperty: "gitea", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate178.errors);
            errors = vErrors.length;
          }
        }
        if (data0.forgejo !== void 0 && func0.call(data0, "forgejo")) {
          if (!validate178(data0.forgejo, { instancePath: instancePath + "/tokens/forgejo", parentData: data0, parentDataProperty: "forgejo", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate178.errors);
            errors = vErrors.length;
          }
        }
        if (data0.azure !== void 0 && func0.call(data0, "azure")) {
          if (!validate178(data0.azure, { instancePath: instancePath + "/tokens/azure", parentData: data0, parentDataProperty: "azure", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate178.errors);
            errors = vErrors.length;
          }
        }
        if (data0.linear !== void 0 && func0.call(data0, "linear")) {
          if (!validate178(data0.linear, { instancePath: instancePath + "/tokens/linear", parentData: data0, parentDataProperty: "linear", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate178.errors);
            errors = vErrors.length;
          }
        }
        if (data0.jira !== void 0 && func0.call(data0, "jira")) {
          if (!validate178(data0.jira, { instancePath: instancePath + "/tokens/jira", parentData: data0, parentDataProperty: "jira", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate178.errors);
            errors = vErrors.length;
          }
        }
      } else {
        const err13 = { instancePath: instancePath + "/tokens", params: {} };
        vErrors = joined2(vErrors, [err13]);
        errors++;
      }
    }
    if (data.signingKey !== void 0 && func0.call(data, "signingKey")) {
      if (!validate178(data.signingKey, { instancePath: instancePath + "/signingKey", parentData: data, parentDataProperty: "signingKey", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate178.errors);
        errors = vErrors.length;
      }
    }
    if (data.claudeToken !== void 0 && func0.call(data, "claudeToken")) {
      if (!validate178(data.claudeToken, { instancePath: instancePath + "/claudeToken", parentData: data, parentDataProperty: "claudeToken", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate178.errors);
        errors = vErrors.length;
      }
    }
    if (data.codexToken !== void 0 && func0.call(data, "codexToken")) {
      if (!validate178(data.codexToken, { instancePath: instancePath + "/codexToken", parentData: data, parentDataProperty: "codexToken", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate178.errors);
        errors = vErrors.length;
      }
    }
    if (data.antigravityToken !== void 0 && func0.call(data, "antigravityToken")) {
      if (!validate178(data.antigravityToken, { instancePath: instancePath + "/antigravityToken", parentData: data, parentDataProperty: "antigravityToken", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate178.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err14 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err14]);
    errors++;
  }
  validate177.errors = vErrors;
  return errors === 0;
}
function validate192(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
    if (!validate158(data, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
      vErrors = joined2(vErrors, validate158.errors);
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
  validate192.errors = vErrors;
  return errors === 0;
}
function validate194(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data === "none" || data === "srt" || data === "podman" || data === "docker")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate194.errors = vErrors;
  return errors === 0;
}
var pattern78 = new RegExp("^(?=.{1,253}$)(?:\\*\\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$", "u");
function validate195(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
        if (!pattern78.test(data0)) {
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
  validate195.errors = vErrors;
  return errors === 0;
}
var pattern79 = new RegExp("^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$", "u");
function validate196(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern79.test(data)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate196.errors = vErrors;
  return errors === 0;
}
function validate197(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern79.test(data)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate197.errors = vErrors;
  return errors === 0;
}
function validate198(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate198.errors = vErrors;
  return errors === 0;
}
function validate199(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data !== "boolean") {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate199.errors = vErrors;
  return errors === 0;
}
function validate200(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data === "podman" || data === "docker")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate200.errors = vErrors;
  return errors === 0;
}
function validate202(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate202.errors = vErrors;
  return errors === 0;
}
function validate201(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
        if (!validate202(data3, { instancePath: instancePath + "/waits", parentData: data, parentDataProperty: "waits", rootData, dynamicAnchors })) {
          vErrors = joined2(vErrors, validate202.errors);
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
  validate201.errors = vErrors;
  return errors === 0;
}
function validate205(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate205.errors = vErrors;
  return errors === 0;
}
function validate204(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
    if (!validate205(data, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
      vErrors = joined2(vErrors, validate205.errors);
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
  validate204.errors = vErrors;
  return errors === 0;
}
function validate207(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate207.errors = vErrors;
  return errors === 0;
}
function validate208(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate208.errors = vErrors;
  return errors === 0;
}
function validate209(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
    if (!validate92(data, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
      vErrors = joined2(vErrors, validate92.errors);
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
  validate209.errors = vErrors;
  return errors === 0;
}
function validate211(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
    if (!validate94(data, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
      vErrors = joined2(vErrors, validate94.errors);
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
  validate211.errors = vErrors;
  return errors === 0;
}
function validate213(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate213.errors = vErrors;
  return errors === 0;
}
var pattern84 = new RegExp("^([01]\\d|2[0-3]):[0-5]\\d$", "u");
function validate214(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(key0 === "owners" || key0 === "repos" || key0 === "cleanupTime" || key0 === "logLevel" || key0 === "logDays" || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.cleanupTime !== void 0 && func0.call(data, "cleanupTime")) {
      let data0 = data.cleanupTime;
      if (typeof data0 === "string") {
        if (!pattern84.test(data0)) {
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
  validate214.errors = vErrors;
  return errors === 0;
}
function validate215(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
      if (!validate92(data.stalePollMinutes, { instancePath: instancePath + "/stalePollMinutes", parentData: data, parentDataProperty: "stalePollMinutes", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate92.errors);
        errors = vErrors.length;
      }
    }
    if (data.failedTaskHours !== void 0 && func0.call(data, "failedTaskHours")) {
      if (!validate92(data.failedTaskHours, { instancePath: instancePath + "/failedTaskHours", parentData: data, parentDataProperty: "failedTaskHours", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate92.errors);
        errors = vErrors.length;
      }
    }
    if (data.usageNearPoints !== void 0 && func0.call(data, "usageNearPoints")) {
      if (!validate92(data.usageNearPoints, { instancePath: instancePath + "/usageNearPoints", parentData: data, parentDataProperty: "usageNearPoints", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate92.errors);
        errors = vErrors.length;
      }
    }
    if (data.stuckMinutes !== void 0 && func0.call(data, "stuckMinutes")) {
      if (!validate92(data.stuckMinutes, { instancePath: instancePath + "/stuckMinutes", parentData: data, parentDataProperty: "stuckMinutes", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate92.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate215.errors = vErrors;
  return errors === 0;
}
function validate220(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (!(data === "high" || data === "normal" || data === "low")) {
    const err0 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err0]);
    errors++;
  }
  validate220.errors = vErrors;
  return errors === 0;
}
function validate221(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
      if (!validate205(data.maxWorkers, { instancePath: instancePath + "/maxWorkers", parentData: data, parentDataProperty: "maxWorkers", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate205.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxOpenPullRequests !== void 0 && func0.call(data, "maxOpenPullRequests")) {
      if (!validate101(data.maxOpenPullRequests, { instancePath: instancePath + "/maxOpenPullRequests", parentData: data, parentDataProperty: "maxOpenPullRequests", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate101.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate221.errors = vErrors;
  return errors === 0;
}
var schema94 = { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "workMode": { "enum": ["off", "watch", "fix", "build"] }, "onlyMine": { "type": "boolean" }, "priority": { "enum": ["high", "normal", "low"] }, "autonomy": {}, "session": { "$ref": "shared25" }, "maxWorkers": { "$ref": "shared26" }, "maxOpenPullRequests": { "$ref": "shared8" }, "maxTokensPerWeek": { "$ref": "shared27" }, "repos": {} } };
function validate225(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
    if (!validate158(data, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
      vErrors = joined2(vErrors, validate158.errors);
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
  validate225.errors = vErrors;
  return errors === 0;
}
function validate228(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
    if (!validate205(data, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
      vErrors = joined2(vErrors, validate205.errors);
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
  validate228.errors = vErrors;
  return errors === 0;
}
function validate232(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
    if (!validate92(data, { instancePath, parentData, parentDataProperty, rootData, dynamicAnchors })) {
      vErrors = joined2(vErrors, validate92.errors);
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
  validate232.errors = vErrors;
  return errors === 0;
}
function validate224(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(func0.call(schema94.properties, key0) || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.workMode !== void 0 && func0.call(data, "workMode")) {
      let data0 = data.workMode;
      if (!(data0 === "off" || data0 === "watch" || data0 === "fix" || data0 === "build")) {
        const err1 = { instancePath: instancePath + "/workMode", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data.onlyMine !== void 0 && func0.call(data, "onlyMine")) {
      if (typeof data.onlyMine !== "boolean") {
        const err2 = { instancePath: instancePath + "/onlyMine", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data.priority !== void 0 && func0.call(data, "priority")) {
      let data2 = data.priority;
      if (!(data2 === "high" || data2 === "normal" || data2 === "low")) {
        const err3 = { instancePath: instancePath + "/priority", params: {} };
        vErrors = joined2(vErrors, [err3]);
        errors++;
      }
    }
    if (data.session !== void 0 && func0.call(data, "session")) {
      if (!validate225(data.session, { instancePath: instancePath + "/session", parentData: data, parentDataProperty: "session", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate225.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxWorkers !== void 0 && func0.call(data, "maxWorkers")) {
      if (!validate228(data.maxWorkers, { instancePath: instancePath + "/maxWorkers", parentData: data, parentDataProperty: "maxWorkers", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate228.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxOpenPullRequests !== void 0 && func0.call(data, "maxOpenPullRequests")) {
      if (!validate101(data.maxOpenPullRequests, { instancePath: instancePath + "/maxOpenPullRequests", parentData: data, parentDataProperty: "maxOpenPullRequests", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate101.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxTokensPerWeek !== void 0 && func0.call(data, "maxTokensPerWeek")) {
      if (!validate232(data.maxTokensPerWeek, { instancePath: instancePath + "/maxTokensPerWeek", parentData: data, parentDataProperty: "maxTokensPerWeek", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate232.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err4 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err4]);
    errors++;
  }
  validate224.errors = vErrors;
  return errors === 0;
}
var schema98 = { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "path": {}, "workMode": { "enum": ["off", "watch", "fix", "build"] }, "onlyMine": { "type": "boolean" }, "priority": { "enum": ["high", "normal", "low"] }, "autonomy": {}, "session": { "$ref": "shared25" }, "maxWorkers": { "$ref": "shared26" }, "maxOpenPullRequests": { "$ref": "shared8" }, "maxTokensPerWeek": { "$ref": "shared27" }, "areas": {} } };
function validate235(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(func0.call(schema98.properties, key0) || pattern3.test(key0))) {
        const err0 = { instancePath, params: { additionalProperty: key0 } };
        vErrors = joined2(vErrors, [err0]);
        errors++;
      }
    }
    if (data.workMode !== void 0 && func0.call(data, "workMode")) {
      let data0 = data.workMode;
      if (!(data0 === "off" || data0 === "watch" || data0 === "fix" || data0 === "build")) {
        const err1 = { instancePath: instancePath + "/workMode", params: {} };
        vErrors = joined2(vErrors, [err1]);
        errors++;
      }
    }
    if (data.onlyMine !== void 0 && func0.call(data, "onlyMine")) {
      if (typeof data.onlyMine !== "boolean") {
        const err2 = { instancePath: instancePath + "/onlyMine", params: {} };
        vErrors = joined2(vErrors, [err2]);
        errors++;
      }
    }
    if (data.priority !== void 0 && func0.call(data, "priority")) {
      let data2 = data.priority;
      if (!(data2 === "high" || data2 === "normal" || data2 === "low")) {
        const err3 = { instancePath: instancePath + "/priority", params: {} };
        vErrors = joined2(vErrors, [err3]);
        errors++;
      }
    }
    if (data.session !== void 0 && func0.call(data, "session")) {
      if (!validate225(data.session, { instancePath: instancePath + "/session", parentData: data, parentDataProperty: "session", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate225.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxWorkers !== void 0 && func0.call(data, "maxWorkers")) {
      if (!validate228(data.maxWorkers, { instancePath: instancePath + "/maxWorkers", parentData: data, parentDataProperty: "maxWorkers", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate228.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxOpenPullRequests !== void 0 && func0.call(data, "maxOpenPullRequests")) {
      if (!validate101(data.maxOpenPullRequests, { instancePath: instancePath + "/maxOpenPullRequests", parentData: data, parentDataProperty: "maxOpenPullRequests", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate101.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxTokensPerWeek !== void 0 && func0.call(data, "maxTokensPerWeek")) {
      if (!validate232(data.maxTokensPerWeek, { instancePath: instancePath + "/maxTokensPerWeek", parentData: data, parentDataProperty: "maxTokensPerWeek", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate232.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err4 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err4]);
    errors++;
  }
  validate235.errors = vErrors;
  return errors === 0;
}
function validate240(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
      if (!validate228(data.maxWorkers, { instancePath: instancePath + "/maxWorkers", parentData: data, parentDataProperty: "maxWorkers", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate228.errors);
        errors = vErrors.length;
      }
    }
    if (data.maxOpenPullRequests !== void 0 && func0.call(data, "maxOpenPullRequests")) {
      if (!validate101(data.maxOpenPullRequests, { instancePath: instancePath + "/maxOpenPullRequests", parentData: data, parentDataProperty: "maxOpenPullRequests", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate101.errors);
        errors = vErrors.length;
      }
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate240.errors = vErrors;
  return errors === 0;
}
var pattern93 = new RegExp("^(?!\\/)[^\\\\\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,200}$", "u");
var pattern94 = new RegExp("^[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]{1,100}$", "u");
var pattern95 = new RegExp("^(?:[a-z][a-z0-9-]{0,62}[a-z0-9]\\/)?[a-z][a-z0-9-]{0,62}[a-z0-9]$", "u");
function validate244(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern95.test(data)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate244.errors = vErrors;
  return errors === 0;
}
var pattern96 = new RegExp("^[a-z][a-z0-9-]{0,63}$", "u");
function validate246(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (typeof data === "string") {
    if (!pattern96.test(data)) {
      const err0 = { instancePath, params: {} };
      vErrors = joined2(vErrors, [err0]);
      errors++;
    }
  } else {
    const err1 = { instancePath, params: {} };
    vErrors = joined2(vErrors, [err1]);
    errors++;
  }
  validate246.errors = vErrors;
  return errors === 0;
}
function validate243(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
                  const indices0 = /* @__PURE__ */ Object.create(null);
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
                  const indices1 = /* @__PURE__ */ Object.create(null);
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
                    if (!pattern93.test(data7)) {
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
                  const indices2 = /* @__PURE__ */ Object.create(null);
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
                    if (!pattern94.test(data9)) {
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
                  const indices3 = /* @__PURE__ */ Object.create(null);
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
          if (!validate244(data0.template, { instancePath: instancePath + "/" + i0 + "/template", parentData: data0, parentDataProperty: "template", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate244.errors);
            errors = vErrors.length;
          }
        }
        if (data0.step !== void 0 && func0.call(data0, "step")) {
          if (!validate246(data0.step, { instancePath: instancePath + "/" + i0 + "/step", parentData: data0, parentDataProperty: "step", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate246.errors);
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
  validate243.errors = vErrors;
  return errors === 0;
}
var schema103 = { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "enabled": { "type": "boolean" }, "trigger": { "enum": ["issue.opened", "issue.labeled", "issue.unlabeled", "issue.assigned", "issue.commented", "issue.closed", "issue.reopened", "issue.status-changed", "issue.matched", "pr.opened", "pr.ready", "pr.review-requested", "pr.reviewed", "pr.checks-failed", "pr.checks-passed", "pr.conflicted", "pr.needs-care", "pr.merged", "pr.closed", "release.published", "workflow.completed", "branch.pushed", "branch.red", "alert.opened", "run.ended", "merges", "schedule"] }, "at": { "type": "string", "pattern": "^(?:every (?:[1-46]|8|12|24)h|(?:daily|weekdays|(?:2w )?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)|1st|2nd|3rd|[4-9]th|1\\dth|20th|21st|22nd|23rd|2[4-8]th) (?:[01]\\d|2[0-3]):[0-5]\\d)$" }, "count": { "$ref": "shared30" }, "filter": { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "labels": { "$ref": "shared31" }, "authors": { "$ref": "shared31" }, "assignees": { "$ref": "shared31" }, "statuses": { "$ref": "shared31" }, "query": { "$ref": "shared31" }, "branches": { "$ref": "shared31" }, "reviewers": { "$ref": "shared31" }, "states": { "$ref": "shared31" }, "workflows": { "$ref": "shared31" }, "conclusions": { "$ref": "shared31" }, "templates": { "$ref": "shared31" }, "outcomes": { "$ref": "shared31" } } }, "flow": { "$ref": "shared28" }, "step": { "$ref": "shared29" }, "activeHours": { "$ref": "shared6" }, "timezone": {}, "maxRunsPerWindow": { "type": "object", "additionalProperties": false, "patternProperties": { "^//": {} }, "properties": { "runs": { "$ref": "shared30" }, "minutes": { "type": "integer", "minimum": 1, "maximum": 10080 } }, "required": ["runs", "minutes"] }, "models": {}, "precheck": { "type": "array", "minItems": 1, "maxItems": 50, "prefixItems": [{ "type": "string", "pattern": "^[A-Za-z0-9_][A-Za-z0-9._+-]{0,99}$" }], "items": { "type": "string", "pattern": "^[^\\0]{0,1000}$" } }, "waitHours": { "type": "integer", "minimum": 0, "maximum": 168 } } };
var pattern98 = new RegExp("^(?:every (?:[1-46]|8|12|24)h|(?:daily|weekdays|(?:2w )?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)|1st|2nd|3rd|[4-9]th|1\\dth|20th|21st|22nd|23rd|2[4-8]th) (?:[01]\\d|2[0-3]):[0-5]\\d)$", "u");
var pattern102 = new RegExp("^[A-Za-z0-9_][A-Za-z0-9._+-]{0,99}$", "u");
var pattern103 = new RegExp("^[^\\0]{0,1000}$", "u");
function validate249(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
  validate249.errors = vErrors;
  return errors === 0;
}
var pattern100 = new RegExp("^[^\\s\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}](?:(?:[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]|\\u200d){0,253}[^\\s\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}])?$", "u");
function validate251(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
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
        if (!pattern100.test(data0)) {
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
      const indices0 = /* @__PURE__ */ Object.create(null);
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
  validate251.errors = vErrors;
  return errors === 0;
}
function validate248(data, { instancePath = "", parentData, parentDataProperty, rootData = data, dynamicAnchors = {} } = {}) {
  let vErrors = null;
  let errors = 0;
  if (data && typeof data == "object" && !Array.isArray(data)) {
    for (const key0 of Object.keys(data)) {
      if (!(func0.call(schema103.properties, key0) || pattern3.test(key0))) {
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
        if (!pattern98.test(data2)) {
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
      if (!validate249(data.count, { instancePath: instancePath + "/count", parentData: data, parentDataProperty: "count", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate249.errors);
        errors = vErrors.length;
      }
    }
    if (data.filter !== void 0 && func0.call(data, "filter")) {
      let data4 = data.filter;
      if (data4 && typeof data4 == "object" && !Array.isArray(data4)) {
        for (const key1 of Object.keys(data4)) {
          if (!(func0.call(schema103.properties.filter.properties, key1) || pattern3.test(key1))) {
            const err5 = { instancePath: instancePath + "/filter", params: { additionalProperty: key1 } };
            vErrors = joined2(vErrors, [err5]);
            errors++;
          }
        }
        if (data4.labels !== void 0 && func0.call(data4, "labels")) {
          if (!validate251(data4.labels, { instancePath: instancePath + "/filter/labels", parentData: data4, parentDataProperty: "labels", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate251.errors);
            errors = vErrors.length;
          }
        }
        if (data4.authors !== void 0 && func0.call(data4, "authors")) {
          if (!validate251(data4.authors, { instancePath: instancePath + "/filter/authors", parentData: data4, parentDataProperty: "authors", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate251.errors);
            errors = vErrors.length;
          }
        }
        if (data4.assignees !== void 0 && func0.call(data4, "assignees")) {
          if (!validate251(data4.assignees, { instancePath: instancePath + "/filter/assignees", parentData: data4, parentDataProperty: "assignees", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate251.errors);
            errors = vErrors.length;
          }
        }
        if (data4.statuses !== void 0 && func0.call(data4, "statuses")) {
          if (!validate251(data4.statuses, { instancePath: instancePath + "/filter/statuses", parentData: data4, parentDataProperty: "statuses", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate251.errors);
            errors = vErrors.length;
          }
        }
        if (data4.query !== void 0 && func0.call(data4, "query")) {
          if (!validate251(data4.query, { instancePath: instancePath + "/filter/query", parentData: data4, parentDataProperty: "query", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate251.errors);
            errors = vErrors.length;
          }
        }
        if (data4.branches !== void 0 && func0.call(data4, "branches")) {
          if (!validate251(data4.branches, { instancePath: instancePath + "/filter/branches", parentData: data4, parentDataProperty: "branches", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate251.errors);
            errors = vErrors.length;
          }
        }
        if (data4.reviewers !== void 0 && func0.call(data4, "reviewers")) {
          if (!validate251(data4.reviewers, { instancePath: instancePath + "/filter/reviewers", parentData: data4, parentDataProperty: "reviewers", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate251.errors);
            errors = vErrors.length;
          }
        }
        if (data4.states !== void 0 && func0.call(data4, "states")) {
          if (!validate251(data4.states, { instancePath: instancePath + "/filter/states", parentData: data4, parentDataProperty: "states", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate251.errors);
            errors = vErrors.length;
          }
        }
        if (data4.workflows !== void 0 && func0.call(data4, "workflows")) {
          if (!validate251(data4.workflows, { instancePath: instancePath + "/filter/workflows", parentData: data4, parentDataProperty: "workflows", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate251.errors);
            errors = vErrors.length;
          }
        }
        if (data4.conclusions !== void 0 && func0.call(data4, "conclusions")) {
          if (!validate251(data4.conclusions, { instancePath: instancePath + "/filter/conclusions", parentData: data4, parentDataProperty: "conclusions", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate251.errors);
            errors = vErrors.length;
          }
        }
        if (data4.templates !== void 0 && func0.call(data4, "templates")) {
          if (!validate251(data4.templates, { instancePath: instancePath + "/filter/templates", parentData: data4, parentDataProperty: "templates", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate251.errors);
            errors = vErrors.length;
          }
        }
        if (data4.outcomes !== void 0 && func0.call(data4, "outcomes")) {
          if (!validate251(data4.outcomes, { instancePath: instancePath + "/filter/outcomes", parentData: data4, parentDataProperty: "outcomes", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate251.errors);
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
      if (!validate244(data.flow, { instancePath: instancePath + "/flow", parentData: data, parentDataProperty: "flow", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate244.errors);
        errors = vErrors.length;
      }
    }
    if (data.step !== void 0 && func0.call(data, "step")) {
      if (!validate246(data.step, { instancePath: instancePath + "/step", parentData: data, parentDataProperty: "step", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate246.errors);
        errors = vErrors.length;
      }
    }
    if (data.activeHours !== void 0 && func0.call(data, "activeHours")) {
      if (!validate94(data.activeHours, { instancePath: instancePath + "/activeHours", parentData: data, parentDataProperty: "activeHours", rootData, dynamicAnchors })) {
        vErrors = joined2(vErrors, validate94.errors);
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
          if (!validate249(data20.runs, { instancePath: instancePath + "/maxRunsPerWindow/runs", parentData: data20, parentDataProperty: "runs", rootData, dynamicAnchors })) {
            vErrors = joined2(vErrors, validate249.errors);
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
            if (!pattern102.test(data24)) {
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
              if (!pattern103.test(data25)) {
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
  validate248.errors = vErrors;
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
  const own = form[RULE] ?? form[OWN_RULE];
  if (typeof own === "function") return own(value);
  if (typeof own === "string") return own;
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
  repo: list("a repository as owner/repo, or org/project/repo for Azure DevOps", { pattern: REPO_NAME.source }, "The repositories the rule picks for, as owner/repo, or org/project/repo for Azure DevOps."),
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
  usage: named("Account usage limits", fields({ lines: named("Usage limits per agent", fields(Object.fromEntries(AGENTS.map((agent2) => [agent2, named(`${AGENT_NAMES[agent2]} limits`, fields(Object.fromEntries(Object.entries(USAGE_LINES).map(([w, pct]) => [w, named(WINDOW_TITLES[w], ruled(`must be a percent from ${RANGE.usageLine[0]} to ${RANGE.usageLine[1]}`, { type: "number", minimum: RANGE.usageLine[0], maximum: RANGE.usageLine[1], default: pct, description: `The used percent of the ${w} window at which the watcher starts no more workers.` }))])), `The ${agent2} account's lines.`))])), "The usage lines per agent.")) }, "The usage of this machine's accounts."))
});

// node_modules/@cedarloom/config/src/action-rows.mjs
var isObject2 = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
var ACTIONS = ["questions", "merge", "sensitivePaths", ...OWNER_KIND_NAMES, "closes", "removals", "cappedStop", "release", "dispatch", "dependencies", "configEdits", "ready", "plans"];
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
var rowOver = (base, set) => set === void 0 ? base : typeof set === "string" ? Object.fromEntries(RISKS.map((r) => [r, set])) : Object.fromEntries(RISKS.map((r) => [r, set[r] ?? base[r]]));
var stricter = (a, b) => rankOf(a, ANSWERS) >= rankOf(b, ANSWERS) ? a : b;
var mergedRow = (level, levels, overrides, a) => overrides.reduce((r, layer) => rowOver(r, layer?.[a]), BUILT_IN.includes(level) ? presetRow(OPT_IN.includes(a) ? "none" : level) : rowOver(presetRow("none"), levels[level]?.[a]));
var disorder = (row, path) => RISKS.some((r, i) => i > 0 && ANSWERS.indexOf(row[r]) < ANSWERS.indexOf(row[RISKS[i - 1]])) ? `${path}: resolves to ${RISKS.map((r) => `${r} ${row[r]}`).join(", ")}, a higher risk class looser than a lower one; set the lower classes too` : null;
var settingOf = (doc) => doc?.["autonomy"] ?? {};
function contextsOf(doc) {
  const { level: top = "none", actions } = settingOf(doc);
  const watch = { owners: {}, repos: {}, ...doc["watch"] };
  const entries2 = [
    ...Object.keys(watch.repos).map((r) => [r, `watch.repos[${JSON.stringify(r)}]`]),
    ...Object.entries(watch.owners).flatMap(([login, o]) => [[`${login}/*`, `watch.owners[${JSON.stringify(login)}]`], ...Object.keys(o.repos ?? {}).map((r) => [r, `watch.owners[${JSON.stringify(login)}].repos[${JSON.stringify(r)}]`])])
  ];
  return [[top, [["autonomy.actions", actions]]], ...entries2.map(([repo, path]) => {
    const [owner, own] = actionsOf(watch, repo);
    return [autonomyOf(watch, repo) ?? top, [["autonomy.actions", actions], [`watch.owners[${JSON.stringify(repo.split("/")[0])}].autonomy.actions`, owner], [`${path}.autonomy.actions`, own]], repo.replace(/\/\*$/, ""), autonomyOf(watch, repo) !== void 0 || owner !== void 0 || own !== void 0];
  })];
}
function rowOrderErrors(doc) {
  const { levels = {} } = settingOf(doc);
  const found = /* @__PURE__ */ new Set();
  for (const [level, layers2] of [...Object.keys(levels).map((name) => [name, []]), ...contextsOf(doc)]) {
    for (const a of ACTIONS) {
      const by = layers2.findLast(([, l]) => l?.[a] !== void 0)?.[0] ?? `autonomy.levels.${level}`;
      const error = disorder(mergedRow(level, levels, layers2.map(([, l]) => l), a), `${by}.${a}`);
      if (error) found.add(error);
    }
  }
  return [...found];
}
var same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([field, glob]) => b[field] === glob);
function scopeOf(a, layers2) {
  const rows = layers2.map((l) => l?.[a]).filter((r) => isObject2(r));
  const allow = rows.findLast((r) => r.allow !== void 0)?.allow;
  const block = rows.flatMap((r) => r.block ?? []);
  return { allow: allow === void 0 ? [] : [allow], block: block.filter((e, i) => block.findIndex((o) => same(o, e)) === i) };
}
var everywhere = (doc, a, current2) => {
  const scopes = [current2, ...contextsOf(doc).map(([level, layers2]) => scopeOf(a, [settingOf(doc).levels?.[level], ...layers2.map(([, l]) => l)]))];
  const block = scopes.flatMap((s) => s.block);
  return { allow: scopes.flatMap((s) => s.allow), block: block.filter((e, i) => block.findIndex((o) => same(o, e)) === i) };
};
var isLevelName = (name) => !BUILT_IN.includes(name) && /^[a-z][A-Za-z0-9-]{0,31}$/.test(name);
var ownLevels = (doc) => {
  const levels = isObject2(doc["autonomy"]) ? doc["autonomy"]["levels"] : void 0;
  return isObject2(levels) ? Object.keys(levels).filter((name) => !name.startsWith("//")) : [];
};
var ACTION_TITLES = {
  questions: "Decide worker questions",
  merge: "Merge risky changes",
  sensitivePaths: "Merge sensitive paths",
  ciPaths: "Merge CI changes",
  hookPaths: "Merge hook changes",
  gatePaths: "Merge gate changes",
  trustPaths: "Merge access changes",
  providerPaths: "Merge provider changes",
  supplyChainPaths: "Merge update bot changes",
  closes: "Close finished issues",
  removals: "Remove files and data",
  cappedStop: "Continue after a cap",
  release: "Publish releases and tags",
  dispatch: "Start other workflows",
  dependencies: "Add new dependencies",
  configEdits: "Change CedarLoom settings",
  ready: "Mark issues ready",
  plans: "Accept proposed plans"
};

// node_modules/@cedarloom/config/src/settings-actions.mjs
var CASE_BLIND = ["repo", "label", "provider"];
var hit = (field, glob, value) => CASE_BLIND.includes(field) ? globMatcher(glob.toLowerCase())(value.toLowerCase()) : globMatcher(glob)(value);
var matches = (entry, thing, unread) => Object.entries(entry).every(([field, glob]) => {
  const value = thing[field];
  return value === void 0 ? false : value === null ? unread : [value].flat().some((v) => hit(field, glob, v));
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
    const own = rowOver(ALLOW_ROW, tighten.actions?.[a]);
    let below = "allow";
    return [a, Object.fromEntries(RISKS.map((r) => [r, below = stricter(stricter(stricter(row[r], floor[r]), own[r]), below)]))];
  }));
}
var ASKS_ALL = answersOf("none", {}, []);
var answerAt = (answers, action, risk) => answers[action][risk];
var levelOf = (row) => AUTONOMY.find((l) => ASKS_FROM[l] === (RISKS.find((r) => row[r] === "ask") ?? null));
var takenAt = (answers, action, risk) => answerAt(answers, action, risk) === "ask" ? null : levelOf(answers[action]);
var shapeOf = (a) => `{ ${MATCH_FIELDS[a].map((f) => `"${f}": "<glob>"`).join(", ")} }${MATCH_FIELDS[a].length > 1 ? " of one or more of these fields" : ""}`;
var listErrors = (value, path, a) => Array.isArray(value) && value.every((e) => isObject(e) && Object.keys(e).length > 0 && Object.entries(e).every(([field, glob]) => MATCH_FIELDS[a].includes(field) && typeof glob === "string" && glob !== "" && (a !== "dispatch" && a !== "plans" || glob === glob.toLowerCase())) && (a !== "release" || !("tag" in e) || Object.keys(e).length === 1)) ? [] : [`${path}: must be a list of objects ${shapeOf(a)}${a === "dispatch" || a === "plans" ? ", each glob in lower case" : ""}${a === "release" ? ", an entry of tag naming no other field" : ""}`];
function rowErrors(value, path, a, project = false) {
  if (typeof value === "string") return oneOf(value, ANSWERS, path);
  const scoped = SCOPED.includes(a) ? a : null;
  const bad = unknownKeys(value, path, [...RISKS, ...scoped ? ["allow", "block"] : []]);
  if (bad.length || !isObject(value)) return bad.length ? bad : [`${path}: must be ${ANSWERS.join(", ")} or an object of ${RISKS.join(", ")}`];
  const set = RISKS.filter((r) => value[r] !== void 0);
  const lists = scoped ? ["allow", "block"].flatMap((l) => value[l] === void 0 ? [] : listErrors(value[l], `${path}.${l}`, scoped)) : [];
  const wrong = [...set.flatMap((r) => oneOf(value[r], ANSWERS, `${path}.${r}`)), ...lists, ...project && value["allow"] !== void 0 ? [`${path}.allow: a project config may only add to the block list; set allow in the user config`] : []];
  if (wrong.length) return wrong;
  return set.some((r, i) => i > 0 && ANSWERS.indexOf(value[r]) < ANSWERS.indexOf(value[set[i - 1]])) ? [`${path}: a higher risk class may not answer looser than a lower one`] : [];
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
function autonomyErrors(value, path, layer, own, ignored) {
  if (value === void 0) return [];
  const bad = unknownKeys(value, path, ["level", "actions", ...layer === "watch" ? [] : ["levels"]], ignored);
  if (bad.length || !isObject(value)) return bad.length ? bad : [`${path}: must be an object`];
  const project = layer === "project";
  return [
    ...levelErrors(value["level"], project ? PROJECT_LEVELS : [...AUTONOMY, ...own], `${path}.level`, project),
    ...project && value["levels"] !== void 0 ? [`${path}.levels: user config only, set it there`] : levelsErrors(value["levels"], `${path}.levels`),
    ...actionsErrors(value["actions"], `${path}.actions`, project)
  ];
}
var ACTION_EFFECTS = { autonomy: ["security", "merging"] };
function resolveActions({ user, repo, repoFile }, watch) {
  const { level: top, levels = {}, actions } = settingOf(user), tighten = settingOf(repoFile?.settings);
  const entry = repo ? autonomyOf(watch, repo) : void 0, own = entry ?? top ?? "none";
  const tighter = tighten.level !== void 0 && BUILT_IN.includes(own) && rankOf(tighten.level, AUTONOMY) < rankOf(own, AUTONOMY) ? tighten.level : void 0;
  const layers2 = [actions, ...repo ? actionsOf(watch, repo) : []];
  const answers = answersOf(own, levels, layers2, tighten);
  const scopeLayers = [levels[own], ...layers2, tighten.actions];
  const layerOf = (a) => {
    const blocked = a === "ready" && scopeOf(a, [tighten.actions]).block.length > 0;
    if (passesEverywhere(user, a) && (answers[a].critical === "ask" || blocked)) return "project";
    return passesIn(user, a)(contextsOf(user)[0]) || [levels[top ?? ""], actions].some((r) => r?.[a] !== void 0) ? "user" : "default";
  };
  const scopes = Object.fromEntries(SCOPED.map((a) => [a, a === "dependencies" || a === "plans" ? scopeOf(a, scopeLayers) : everywhere(user, a, scopeOf(a, scopeLayers))]));
  return {
    settings: {
      autonomy: { level: tighter ?? own },
      answers,
      passes: Object.fromEntries(GUARDED.map((a) => [a, answers[a].critical !== "ask" && passesEverywhere(user, a)])),
      scopes,
      readyAt: Object.fromEntries(RISKS.map((r) => [r, [answers.ready[r], ...contextsOf(user).map(([level, layers22]) => mergedRow(level, levels, layers22.map(([, l]) => l), "ready")[r])].reduce(stricter)])),
      actionLayers: Object.fromEntries([...GUARDED, "ready"].map((a) => [a, layerOf(a)]))
    },
    sources: [["autonomy.level", tighter !== void 0 ? "project" : own === top || entry !== void 0 ? "user" : "default"]]
  };
}
function withLevel(doc, level, at) {
  const next = structuredClone(doc);
  const watch = { owners: {}, repos: {}, ...next["watch"] };
  const place = at === void 0 ? next : entryOf(watch, at) ?? (watch.repos[at] = {});
  place.autonomy = { ...place.autonomy, level };
  return { ...next, watch };
}
function replay(lines, doc, level, at, projectOf) {
  const errors = oneOf(level, [...AUTONOMY, ...ownLevels(doc)], "--as");
  const user = withLevel(doc, level, at);
  if (!errors.length) errors.push(...rowOrderErrors(user));
  if (errors.length) throw new Refused(errors.join("\n"));
  const resolved = /* @__PURE__ */ new Map();
  const settingsOf = (repo) => {
    const key = repo.toLowerCase(), kept = resolved.get(key);
    if (kept) return kept;
    const repoFile = projectOf(repo);
    const read = { ...resolveActions({ user, repo, repoFile: repoFile ?? void 0 }, user.watch).settings, known: repoFile !== void 0 };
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
    const { answers, readyAt, scopes, known } = settingsOf(line.repo);
    const would = action === "ready" ? readyAt[risk] : answers[action][risk];
    const scope = SCOPED.includes(action) ? scopes[action] : null;
    if (would !== "ask" && (!known || scope?.allow.length || scope?.block.length)) result.notReplayable++;
    else if (would === answer) result.same++;
    else result.changed.push({ ...line, action, risk, answer, would });
  }
  return result;
}
function actionsForm(description) {
  const answer = { enum: [...ANSWERS] };
  const risks = Object.fromEntries(RISKS.map((r) => [r, { ...answer, description: `The answer for ${r} work.` }]));
  const ROW = "Answers by risk class; a higher class may not answer looser than a lower one.";
  const match = (names2) => ({ type: "array", items: { type: "object", additionalProperties: false, minProperties: 1, properties: Object.fromEntries(names2.map((field) => [field, { type: "string", minLength: 1, ...field === "workflow" ? { pattern: "^[^A-Z]*$" } : {}, description: `A glob of the ${field}.` }])) } });
  const scopedRow = (a) => ({ anyOf: [answer, fields({
    ...risks,
    allow: { ...match(MATCH_FIELDS[a]), description: `The ${MATCH_FIELDS[a].join(" and ")} ${a} may take without the owner; any other is asked. An entry names one or more of these fields and matches a thing that matches each. The nearest layer's list replaces the others'; a project config may not set it.` },
    block: { ...match(MATCH_FIELDS[a]), description: `The ${MATCH_FIELDS[a].join(" and ")} of ${a} that are always asked; block wins over allow. The lists add up over the layers, a project config's too.` }
  }, `${ROW} allow and block scope it by ${MATCH_FIELDS[a].join(" and ")}.`)] });
  const row = { anyOf: [answer, fields(risks, ROW)] };
  return { type: "object", propertyNames: { enum: [...ACTIONS] }, additionalProperties: { anyOf: [row, ...SCOPED.map(scopedRow)] }, allOf: [{ type: "object", properties: Object.fromEntries(ACTIONS.map((a) => [a, named(ACTION_TITLES[a], a in MATCH_FIELDS ? scopedRow(a) : row)])) }], description };
}
var LEVEL_FORM = named("How much runs without you", { anyOf: [{ enum: [...AUTONOMY] }, { type: "string", description: "A name of levels." }], description: "The highest risk CedarLoom decides without you: none, low, medium, high, or full for every risk; or a level of levels." });
var watchAutonomy = () => named("What runs without you", inCode("it may name a level of the config's own levels, and settings-actions.mjs checks the rows of every layer", fields({
  level: LEVEL_FORM,
  actions: named("What runs without asking", actionsForm("Rows over its level's, per action; the repository's entry's over its owner's."))
}, "What CedarLoom does there without you, over the user config's autonomy.")));
var actionForms = () => ({
  autonomy: named("What runs without you", inCode("it may name a level of its own levels, and a row's things and its order over the classes differ per action", fields({
    level: LEVEL_FORM,
    actions: named("What runs without asking", actionsForm("What CedarLoom does without you, per action: ask, notify or allow, or one of them per risk class, over the level's rows in every repository; a watch entry's actions go over these.")),
    levels: named("Your own levels", { type: "object", additionalProperties: actionsForm("A level's rows per action; a row or class it leaves out asks."), description: "Your own levels by name: tables of what CedarLoom does without you per action and risk class." })
  }, "How much CedarLoom does without you, in every repository; a watch entry's goes over it, and a project config only asks more.")))
});

// node_modules/@cedarloom/config/src/settings-alerts.mjs
var isNotifyCommand = (v) => isStrings(v) && v[0]?.startsWith("/") === true;
var isNotifyProviders = (v) => Array.isArray(v) && v.every((p) => typeof p === "string" && EXTENSION_PROVIDER.test(p)) && new Set(v).size === v.length;
var ALERT_SOURCES = ["alerts.enabled"];
var ALERT_EFFECTS = { notify: ["security"] };
var alertErrors = (alerts, layer) => layer === "project" && isObject(alerts) && alerts["enabled"] === true ? ["alerts.enabled: a project config may only switch off; switch it on in the user or local config"] : [];
function secretUrl(value) {
  if (typeof value !== "string" || /[?#\s\p{Cc}]/u.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && /[^/]/.test(url.pathname);
}
function notifyErrors(notify) {
  if (!isObject(notify)) return [];
  return [
    ...notify["ntfy"] !== void 0 && !secretUrl(notify["ntfy"]) ? ["notify.ntfy: must be the https URL of an ntfy topic, as https://ntfy.sh/<topic>"] : [],
    ...notify["heartbeat"] !== void 0 && !secretUrl(notify["heartbeat"]) ? ["notify.heartbeat: must be the https ping URL of a heartbeat check, as https://hc-ping.com/<uuid>"] : []
  ];
}
function resolveAlerts({ found }) {
  return { alerts: { enabled: !valuesIn(found, ["alerts", "enabled"]).includes(false) } };
}
var alertForms = (d) => ({
  alerts: named("Security alerts", fields({
    enabled: named("Read security alerts", bool("false keeps the watcher from reading the repository's security alerts.", d.alerts.enabled))
  }, "The watcher's security alerts; flow.triggers.alerts starts their fixes.")),
  notify: named("Where notifications go", fields({
    ntfy: named("Notify through ntfy", inCode("the URL parser decides, and the error keeps the secret path out", pattern(/^https:\/\//, "The https URL of an ntfy topic."))),
    heartbeat: named("Heartbeat check address", inCode("as ntfy", pattern(/^https:\/\//, "The https ping URL of a heartbeat check."))),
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
  return [...layer === "project" ? entries(value).filter(([, v]) => v === false).map(([name]) => `branchRules.${name}: a project config may only add to the rules; turn one off in the user or local config`) : [], ...patterns2];
}
function ruleOf2(name, value) {
  if (name === "commitPattern" || name === "branchPattern") return { [name]: value.map((p) => ({ operator: p.operator, pattern: p.pattern, negate: p.negate === true })) };
  if (name === "pathLimits") return { pathLimits: { ...noRules().pathLimits, ...Object.fromEntries(entries(value)) } };
  return { [name]: value };
}
var valueIn = (layer, name) => layer?.settings["branchRules"]?.[name];
function resolveBranchRules({ owners, repoFile }) {
  const own = BRANCH_RULE_NAMES.map((name) => [name, owners.map((layer) => valueIn(layer, name)).findLast((v) => v !== void 0)]);
  const added = own.flatMap(([name, value]) => value === void 0 || value === false ? [] : [ruleOf2(name, value)]);
  const project = BRANCH_RULE_NAMES.flatMap((name) => {
    const value = valueIn(repoFile, name);
    return value === void 0 ? [] : [ruleOf2(name, value)];
  });
  return { branchRules: { off: own.flatMap(([name, value]) => value === false ? [name] : []), add: [...added, ...project].reduce(joined, {}) } };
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
    mergeMethods: named("Allowed merge methods", orOff("a non-empty list of merge, squash and rebase", list2({ enum: [...METHODS] }), "The merge methods allowed; the watcher merges by squash.")),
    requiredChecks: named("Required green checks", orOff("a non-empty list of check names", list2(strings), "Checks that must be green, by name.")),
    upToDate: named("Require up-to-date branch", bool("The head must hold the tip of the branch it merges into.")),
    approvals: named("Required approvals", orOff(`a whole number from ${RANGE2.approvals[0]} to ${RANGE2.approvals[1]}`, whole(RANGE2.approvals, "The approvals."), "The approving reviews a pull request needs.")),
    codeOwners: named("Code owner review", offOnly("false: a missing code owner review is not named.")),
    lastPushApproval: named("Approval after last push", offOnly("false: a missing approval after the last push is not named.")),
    resolvedThreads: named("Require resolved review threads", bool("Every review thread must be resolved.")),
    requiredReviewers: named("Required team reviews", offOnly("false: a missing review of a team the host requires by path is not named.")),
    commitPattern: named("Commit message pattern", orOff(PATTERNS, patterns, "What each commit message must match, or with negate must not. A regex is RE2, as GitHub reads it.")),
    branchPattern: named("Branch name pattern", orOff(PATTERNS, patterns, "What the name of a pushed branch must match, or with negate must not.")),
    pathLimits: named("File and path limits", orOff("an object of paths, extensions, maxPathLength and maxFileSize", { type: "object", additionalProperties: false, minProperties: 1, properties: { paths: list2(strings), extensions: list2(strings), maxPathLength: whole(RANGE2.maxPathLength, "Characters."), maxFileSize: whole(RANGE2.maxFileSize, "Bytes.") } }, "Path globs and extensions no commit may change, the longest path in characters and the largest file in bytes."))
  }, "The checks of the host's branch rules. Unset, a rule is checked where the host has it; false turns its check off; any other value is checked beside the host's, and the stricter of the two holds. A project config only adds."))
});

// node_modules/@cedarloom/hosts/src/agent/antigravity.mjs
import { execFileSync as execFileSync2 } from "node:child_process";

// node_modules/@cedarloom/hosts/src/agent/installs.mjs
import { spawnSync } from "node:child_process";
import { existsSync as existsSync2, readFileSync } from "node:fs";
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

// node_modules/@cedarloom/hosts/src/agent/usage.mjs
import { execFile, spawn } from "node:child_process";
import { homedir } from "node:os";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
var CALL_MS = 1e4;
var LIST_MS = 12e3;
var isObject3 = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var percent = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;
var SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
var sessions = (output, read, form) => output.split("\n").flatMap((line) => {
  let v;
  try {
    v = JSON.parse(line);
  } catch {
    return [];
  }
  const id = isObject3(v) ? read(v) : void 0;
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
      if (!isObject3(message2)) return;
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
  const target = isObject3(input2) ? TARGETS.map((key) => text(input2[key])).find(Boolean) ?? (Object.keys(input2).length ? JSON.stringify(input2) : "") : text(input2);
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
var openCodeConfig = (env2) => join(HOSTS.opencode.stateFolder(env2), "opencode.json");
function openCodeInstall(env2, serves = (folder) => servesHost(folder, "opencode")) {
  const file = openCodeConfig(env2), name = "cedarloom";
  let plugins;
  try {
    plugins = JSON.parse(readFileSync(file, "utf8")).plugins;
  } catch {
    return void 0;
  }
  const entries2 = Array.isArray(plugins) ? plugins : [];
  const folderOf = (entry) => {
    const e = isObject3(entry) ? entry["package"] : entry;
    if (typeof e !== "string" || !/^(\.{0,2}\/|file:\/\/)/.test(e)) return void 0;
    try {
      return resolve(dirname2(file), e.startsWith("file://") ? fileURLToPath(e) : e);
    } catch {
      return void 0;
    }
  };
  const ours = (folder) => {
    if (folder === void 0 || !serves(folder)) return false;
    try {
      return JSON.parse(readFileSync(join(folder, "package.json"), "utf8")).name === name;
    } catch {
      return false;
    }
  };
  const at = entries2.findIndex((e) => ours(folderOf(e)));
  const path = folderOf(entries2[at]);
  if (path === void 0) return void 0;
  const matches2 = (p) => p === "*" || p === name || p.endsWith(".*") && name.startsWith(p.slice(0, -1));
  let enabled = true;
  for (const e of entries2.slice(at + 1)) if (typeof e === "string" && folderOf(e) === void 0 && matches2(e.replace(/^-/, ""))) enabled = !e.startsWith("-");
  return { path, enabled };
}

// node_modules/@cedarloom/hosts/src/agent/antigravity.mjs
var flags = ({ mode, model }) => [...mode === "auto" ? ["--mode", "auto"] : mode === "bypassPermissions" ? ["--dangerously-skip-permissions"] : [], ...model === void 0 ? [] : ["--model", model]];
var unbracketed = (name) => {
  const open = name.endsWith(")") ? name.indexOf("(", name.lastIndexOf(")", name.length - 2) + 1) : -1;
  return open < 0 ? name : name.slice(0, open).trimEnd();
};
function parseAgyUsage(usageText, modelsText) {
  const doc = json(usageText, "agy usage");
  const groups = isObject3(doc) && isObject3(doc["command"]) && isObject3(doc["command"]["data"]) ? doc["command"]["data"]["groups"] : void 0;
  if (!isObject3(doc) || doc["status"] !== "SUCCESS" || !Array.isArray(groups)) throw new Error("agy usage printed no groups");
  const slugs = modelsText.split("\n").flatMap((line) => {
    const m = /^(\S+)\t(.+)$/.exec(line);
    return m ? [{ slug: m[1].toLowerCase(), name: m[2].trim() }] : [];
  });
  const models2 = {};
  for (const g of groups) {
    if (!isObject3(g) || !Array.isArray(g["buckets"])) throw new Error("agy usage printed a group without buckets");
    const windows = blank();
    for (const b of g["buckets"]) {
      if (!isObject3(b) || typeof b["remaining_fraction"] !== "number" || !(b["remaining_fraction"] >= 0 && b["remaining_fraction"] <= 1)) throw new Error("agy usage printed a bucket without a remaining fraction");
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
  return last?.["event"] === void 0 ? last : isObject3(last["result"]) ? last["result"] : void 0;
}
function errorOf2(result) {
  const error = result?.["error"];
  return typeof error === "string" ? { message: error } : isObject3(error) ? error : void 0;
}
var stepOf = (event) => event?.["event"] === "step_update" && isObject3(event["step_update"]) ? event["step_update"] : void 0;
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
  if (event["event"] === "result") return [text(errorOf2(isObject3(event["result"]) ? event["result"] : void 0)?.["message"])];
  const step = stepOf(event);
  return step?.["step_type"] === "tool" && step["state"] === "ACTIVE" ? [toolCall(step["tool_name"], isObject3(step["tool_info"]) ? step["tool_info"]["parameters"] : void 0)] : [];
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
  // A branch's hooks refuse a Codex worker only.
  refuseBranchHooks: () => {
  },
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
  const limits = isObject3(answer) && answer["rate_limits_available"] === true ? answer["rate_limits"] : void 0;
  if (!isObject3(limits)) throw new Error("claude has no plan rate limits for the signed-in account");
  const window = (w, key) => {
    if (w === void 0 || w === null) return null;
    if (!isObject3(w) || !percent(w[key])) throw new Error("claude sent a window without a percentage");
    return { pct: w[key], resetsAt: iso(w["resets_at"], "claude") };
  };
  const models2 = {};
  for (const l of Array.isArray(limits["limits"]) ? limits["limits"] : []) {
    if (!isObject3(l) || l["kind"] !== "weekly_scoped" || !isObject3(l["scope"]) || !isObject3(l["scope"]["model"])) continue;
    const model = l["scope"]["model"]["display_name"];
    if (typeof model !== "string" || !model) throw new Error("claude sent a model window without a name");
    models2[model.toLowerCase()] = { five: null, seven: window(l, "percent") };
  }
  const five = window(limits["five_hour"], "utilization"), seven = window(limits["seven_day"], "utilization");
  return { agent: "claude", id: "signed-in", active: true, disabled: false, status: five && seven ? "ok" : "no_data", age: 0, five, seven, models: models2 };
}
var USAGE_ARGS = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--setting-sources", "user", "--strict-mcp-config", "--settings", '{"disableAllHooks":true}'];
var claudeUsage = (file) => converse(file, USAGE_ARGS, process.env, "claude", { type: "control_request", request_id: "usage", request: { subtype: "get_usage", skip_behaviors: true } }, (message2) => {
  const response = message2["type"] === "control_response" && isObject3(message2["response"]) && message2["response"]["request_id"] === "usage" ? message2["response"] : void 0;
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
  const content = event["type"] === "assistant" && isObject3(event["message"]) ? event["message"]["content"] : void 0;
  return (Array.isArray(content) ? content : []).filter(isObject3).flatMap((b) => b["type"] === "text" ? [text(b["text"])] : b["type"] === "tool_use" ? [toolCall(b["name"], b["input"])] : []);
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
  // A branch's hooks refuse a Codex worker only.
  refuseBranchHooks: () => {
  },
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
  const { key, value, own, gone, project: files } = host.shortAnswers;
  const file = join3(host.stateFolder(env2), host.shortAnswers.file);
  const found = { key, value, file, old: gone, set: [], gone: [], unread: [] };
  const paths2 = project === void 0 || files === void 0 ? [] : [
    ...project.main === void 0 ? [] : [join3(project.main, files.local)],
    ...project.local === false ? [] : [join3(project.folder, files.local)],
    join3(project.folder, files.shared)
  ];
  for (const path of [...paths2, file]) {
    try {
      const current2 = own(readFileSync2(path, "utf8"));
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
    if (!isObject3(w) || !percent(w[keys.pct])) throw new Error(`${what} printed a window without a percentage`);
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
  if (!isObject3(doc) || doc["schema_version"] !== 1 || !Array.isArray(doc["accounts"])) throw new Error("codex-auth printed no accounts of schema_version 1");
  return doc["accounts"].map((a) => {
    if (!isObject3(a) || typeof a["account_key"] !== "string" || !a["account_key"] || typeof a["active"] !== "boolean") throw new Error("codex-auth printed an account without account_key or active");
    const usage = isObject3(a["usage"]) ? a["usage"] : {};
    const windows = codexWindows([usage["primary"], usage["secondary"]], { pct: "used_percent", minutes: "window_minutes", resets: "resets_at" }, "codex-auth");
    const updated = usage["updated_at"];
    const age = typeof updated === "number" && Number.isFinite(updated) ? Math.max(0, now / 1e3 - updated) : Infinity;
    const status2 = usage["source"] === "none" || !hasWindow(windows) ? "no_data" : "ok";
    return { agent: "codex", id: a["account_key"], active: a["active"], disabled: false, status: status2, age, ...windows, models: {} };
  });
}
function parseCodexRateLimits(result) {
  if (!isObject3(result)) throw new Error("codex app-server sent no rate limits");
  const listed = isObject3(result["rateLimitsByLimitId"]) ? Object.values(result["rateLimitsByLimitId"]) : [];
  const byId = listed.length ? listed : [result["rateLimits"]];
  const keys = { pct: "usedPercent", minutes: "windowDurationMins", resets: "resetsAt" };
  let own = blank();
  const models2 = {};
  for (const limit of byId) {
    if (!isObject3(limit)) throw new Error("codex app-server sent a limit that is no object");
    const windows = codexWindows([limit["primary"], limit["secondary"]], keys, "codex app-server");
    if (typeof limit["normalModelSlug"] === "string" && limit["normalModelSlug"]) models2[limit["normalModelSlug"].toLowerCase()] = windows;
    else {
      const others = [...own.others ?? [], ...(windows.others ?? []).filter((w) => !own.others?.some((o) => o.minutes === w.minutes))];
      own = { five: own.five ?? windows.five, seven: own.seven ?? windows.seven, ...others.length ? { others } : {} };
    }
  }
  const id = typeof result["accountId"] === "string" && result["accountId"] ? result["accountId"] : "signed-in";
  return { agent: "codex", id, active: true, disabled: false, status: hasWindow(own) ? "ok" : "no_data", age: 0, ...own, models: models2 };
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
  if (event["type"] === "turn.failed") return [isObject3(event["error"]) ? text(event["error"]["message"]) : ""];
  const item = event["item"];
  if (!isObject3(item)) return [];
  if (event["type"] === "item.started") {
    if (item["type"] === "command_execution") return [toolCall("command", item["command"])];
    if (item["type"] === "mcp_tool_call") return [toolCall(`${text(item["server"])}.${text(item["tool"])}`, item["arguments"])];
    if (item["type"] === "collab_tool_call") return [toolCall(item["tool"], item["prompt"])];
  }
  if (event["type"] !== "item.completed") return [];
  if (item["type"] === "agent_message") return [text(item["text"])];
  if (item["type"] === "error") return [text(item["message"])];
  if (item["type"] === "web_search") return [toolCall("web_search", item["query"])];
  if (item["type"] === "file_change" && Array.isArray(item["changes"])) return [toolCall("file_change", item["changes"].filter(isObject3).map((c) => text(c["path"])).join(", "))];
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
  const own = Array.isArray(plugins) ? plugins.find((p) => isObject3(p) && p["name"] === "cedarloom" && p["marketplace"] === "cedarloom") : void 0;
  if (!isObject3(own)) return `copilot plugin list --json names no cedarloom plugin of the marketplace cedarloom: (${copilot.install("stable").join(" && ")})`;
  if (own["enabled"] !== true) return "turn the plugin on with copilot plugin enable cedarloom";
  const file = join5(copilot.stateFolder(env2), "settings.json"), off = hooksDisabled(env2);
  return off === null ? `make ${file} readable as plain JSON without comments` : off ? `remove disableAllHooks from ${file}` : null;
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
    return isObject3(data) && ["quota", "rate_limit"].includes(data["errorType"]) ? { resetsAt: null } : null;
  },
  // By the events its SDK documents (https://github.com/github/copilot-sdk/blob/main/docs/features/streaming-events.md).
  said: ({ type, data }) => !isObject3(data) ? [] : type === "assistant.message" ? [text(data["content"])] : type === "tool.execution_start" ? [toolCall(data["toolName"], data["arguments"])] : type === "session.error" ? [text(data["message"])] : [],
  readUsage: () => Promise.resolve(unknown("copilot", "copilot", "Copilot CLI has no command that prints its usage")),
  // The session of its session.start event.
  session: { id: (output) => firstSession(output, (v) => v["type"] === "session.start" && isObject3(v["data"]) ? v["data"]["sessionId"] : void 0, SESSION_ID), open: (id) => [`--resume=${id}`], container: false },
  refuseBranchHooks: refuseBranchHooks2,
  refuseHooksOff: () => {
    const fix = hooksOff(process.env);
    if (fix) throw new Error(`a Copilot worker would run without the CedarLoom hooks, the guard among them: ${fix}`);
  }
};

// node_modules/@cedarloom/hosts/src/agent/opencode.mjs
import { lstatSync as lstatSync3 } from "node:fs";
import { join as join6 } from "node:path";
var LIMITS = ["provider.rate-limit", "provider.quota", "provider.free-limit", "provider.go-limit", "provider.model-budget-limit"];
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
  return install.enabled ? null : `add "cedarloom" after the last "-" entry that matches it in plugins in ${openCodeConfig(env2)}`;
}
var opencode2 = {
  program: opencode.program,
  flags: flags5,
  // --archived keeps a worker's sessions out of the user's session lists.
  args: (w, how, text2) => ["run", ...how === "print" ? ["--format", "json"] : [], "--archived", ...flags5(w), text2],
  prompt: (text2) => text2,
  // The error record of its last JSON line, of a usage-limit type, with the wait it names (retryAfterMs) where it names one; only
  // this record counts, never the model's own text.
  limitOf: (output, at) => {
    const e = lastJson(output, (v) => v["type"] === "error")?.["error"];
    if (!isObject3(e) || !LIMITS.includes(text(e["type"]))) return null;
    const wait = e["retryAfterMs"];
    return { resetsAt: typeof wait === "number" && Number.isFinite(wait) && wait >= 0 ? at + wait : null };
  },
  // It prints a text and a tool call once each ended.
  said: ({ type, part, error }) => {
    if (type === "error" && isObject3(error)) return [text(error["message"]) || (isObject3(error["data"]) ? text(error["data"]["message"]) : "") || text(error["name"])];
    if (!isObject3(part)) return [];
    return type === "text" ? [text(part["text"])] : type === "tool_use" ? [toolCall(part["tool"], isObject3(part["state"]) ? part["state"]["input"] : void 0)] : [];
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
  const own = (build.sized ?? []).filter((c) => c.size === size);
  return own.length ? { candidates: own } : build;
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
    const own = claudeOf(reviewLevels[risk]);
    const pool = (own.some(({ layer }) => layer !== "project") ? own : [...claudeOf(reviewDefaults[risk]), ...own]).map(({ c }) => c);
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
    grades: named("Models behind each grade", inCode("as models", fields(Object.fromEntries(AGENTS.map((agent2) => [agent2, named(`${AGENT_NAMES[agent2]} models`, HOSTS[agent2].grade === "openModels" ? fields(Object.fromEntries(GRADES.map((g) => [g, named(GRADE_TITLES[g], { type: "array", minItems: 1, items: { type: "object", required: ["model"], additionalProperties: false, properties: { model: { type: "string", pattern: OPEN_MODEL.source } } } })])), "The open models of each grade, each by its Hugging Face repo id, first one first; each runs on the first model provider that takes it.") : HOSTS[agent2].grade === "models" ? fields(Object.fromEntries(GRADES.map((g) => [g, named(GRADE_TITLES[g], { type: "array", minItems: 1, items: { type: "object", required: ["model"], additionalProperties: false, properties: { model: { type: "string" } } } })])), "The antigravity models of each grade, each scored against its own quota group.") : fields(Object.fromEntries(GRADES.map((g) => [g, named(GRADE_TITLES[g], { type: "object", required: ["model"], properties: { model: named("Model name", { type: "string" }), effort: named("Effort level", { type: "string" }) } })])), `The ${agent2} model and effort of each grade.`))])), "The model and effort of each grade per agent, over the defaults; Antigravity's models and OpenCode's open models.")))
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
  for (const field of fields2) {
    const names2 = filter?.[field.key];
    if (names2 === void 0) {
      if (field.required) found.push(`${path}.filter.${field.key}: required for a trigger on ${trigger}`);
      continue;
    }
    if (field.values === "query" && names2.length !== 1) found.push(`${path}.filter.${field.key}: must hold one query`);
    const { options } = field;
    if (options !== void 0 && names2.some((n) => !options.includes(n))) found.push(`${path}.filter.${field.key}: must name only ${options.join(", ")}`);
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
    refine: { enabled: true, trigger: "issue.labeled", filter: { labels: [labels.refine] }, flow: "builtin/refine" },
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
var FIX_MODE = [...FIX_TRIGGERS, "pull-requests"];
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
  enabled: named("Trigger is on", bool("true switches the trigger on: the user, owner and local configs each override the ones before them; a project config may only switch it off.")),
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
  ...RISKS.flatMap((r) => GATE_FIELDS.map((f) => `flow.gates.${r}.${f}`))
];
var FLOW_EFFECTS = { flow: ["security", "merging"] };
function flowErrors(flow, path, layer, ignored) {
  if (!isObject(flow)) return [];
  return [
    // A cloned repository does not pick the flow its own changes follow, nor what its own issues build together.
    ...ownerOnly(flow["default"], `${path}.default`, layer === "project"),
    ...ownerOnly(flow["batch"], `${path}.batch`, layer === "project"),
    ...layer === "project" ? [] : batchErrors(flow["batch"], `${path}.batch`),
    ...flow["points"] === void 0 ? [] : pointsErrors(flow["points"], `${path}.points`, layer, ignored),
    // A project's rules pick among the templates a flow run follows; selectTemplate holds them to the owner's pick.
    ...mergeSelectRules([], flow["select"], layer, ignored, `${path}.select`).errors,
    ...flow["triggers"] === void 0 || isObject(flow["triggers"]) ? [] : [`${path}.triggers: must be an object`]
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
  const before = found.filter(({ layer }) => layer !== "default").flatMap(({ layer, settings }) => (at(settings, "gate", "before") ?? []).map(({ run, files }) => ({ run, ...files ? { files } : {}, layer })));
  const conflict = at(found.find(({ layer }) => layer === "project")?.settings ?? {}, "followUp", "conflict");
  const merge = found.filter(({ layer }) => layer !== "default").flatMap(({ layer, settings }) => (at(settings, "merge", "before") ?? []).map(({ run, ext, atNever }) => ({ ...run ? { run } : { ext }, layer, atNever: atNever ?? "hold" })));
  const steps = (step, point) => found.filter(({ layer }) => layer !== "default").flatMap(({ layer, settings }) => (at(settings, step, point) ?? []).map(({ run, ext }) => ({ ...run ? { run } : { ext }, layer })));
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
  const batchOf = () => {
    const own = (key) => lastOf(owners, ["flow", "batch", key], FLOW.batch[key]);
    const flows = valuesIn(owners, ["flow", "batch", "flow"]);
    const flowOf = (risk) => flows.map((f) => typeof f === "string" ? f : isObject(f) ? f[risk] : void 0).findLast((f) => typeof f === "string") ?? mergedTriggers["implement"].flow;
    const hardFiles = own("hardFiles");
    return { enabled: own("enabled"), flow: Object.fromEntries(BATCH_RISKS.map((r) => [r, flowOf(r)])), issues: own("issues"), softFiles: Math.min(own("softFiles"), hardFiles), hardFiles };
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
  const flow = {
    followUps: flowValue(["followUps"], FLOW.followUps, onlyLower),
    recheckShare: flowValue(["recheckShare"], FLOW.recheckShare, onlyLower),
    growth: { percent: flowValue(["growth", "percent"], FLOW.growth.percent, onlyLower), lines: flowValue(["growth", "lines"], FLOW.growth.lines, onlyLower) },
    reviewCommand: flowValue(["reviewCommand"], FLOW.reviewCommand, (value, before) => value === before ? null : `differs from ${String(before)} of the layers before it; only your user or local config changes it`),
    gates: Object.fromEntries(RISKS.map((risk) => [risk, Object.fromEntries(GATE_FIELDS.map((field) => [field, flowValue(["gates", risk, field], FLOW.gates[risk][field], (value, before) => looser(risk, field, value, before))]))])),
    points: pointsOf(found),
    default: defaultFlow,
    select: found.filter(({ layer }) => layer !== "default").reduce((rules, { layer, settings }) => mergeSelectRules(rules, valueAt(settings, ["flow", "select"]), layer, layer === "project" ? [] : void 0).rules, []),
    triggers: mergedTriggers,
    batch: batchOf()
  };
  if (loosened.length && repoFile) throw new Refused(loosened.map((e) => `${repoFile.path}: ${e}`).join("\n"), "project");
  return { settings: { flow, gate: { minutes: lastOf(found, ["gate", "minutes"], GATE_MINUTES) } }, sources: [...triggerSources, ...fieldSources] };
}
var flowForms = (d) => ({
  flow: named("Review and run flow", fields({
    gates: named("Review gates per risk", fields(Object.fromEntries(RISKS.map((r) => [r, named(`Gates for ${r} risk`, fields({
      review: named("Number of reviews", whole(RANGE4.review, `The reviews of a ${r} change: 0 skips the review and its fix rounds.`, d.flow.gates[r].review)),
      fixRounds: named("Fix rounds after review", whole(RANGE4.fixRounds, `The fix rounds after the review of a ${r} change.`, d.flow.gates[r].fixRounds)),
      recheck: named("Review again after fixes", { enum: [...RECHECKS], default: d.flow.gates[r].recheck, description: "When a fix round is reviewed again: never, blocking (only after it fixed a Blocking finding or rejected a finding or review bot comment) or always." }),
      spec: named("Write a spec first", bool("true: a spec with an acceptance table comes first.", d.flow.gates[r].spec)),
      securityReview: named("Add a security review", bool("true: the change also gets a security review.", d.flow.gates[r].securityReview))
    }, `The gates of a ${r} change.`))])), "The review gates per risk class.")),
    followUps: named("Follow-ups per pull request", whole(RANGE4.followUps, "The follow-ups a pull request gets before the watcher hands it to you.", d.flow.followUps)),
    recheckShare: named("Largest change to recheck", { type: "number", minimum: 0, maximum: 1, default: d.flow.recheckShare, description: "The most of a pull request's changed lines, lockfiles left out, a new head may move and still get a recheck of the moved files in place of a full review." }),
    reviewCommand: named("Review with the agent's own command", bool("true: a review or security review step uses its agent's own review command where the agent has one; false: CedarLoom's skill makes the review. A step's own reviewCommand wins.", d.flow.reviewCommand)),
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
      enabled: named("Build related issues together", bool("true: the watcher builds related ready issues as one flow run and one pull request that closes each; a critical issue keeps its own run. Issues group by a cl:batch:<name> label or milestone first, else by the area their text names.", d.flow.batch.enabled)),
      flow: named("Flow for batches", inCode("its text tells one id from one per class", { oneOf: [pattern(TEMPLATE_ID, "The flow template or chain id every batch follows, as builtin/implement-review."), fields(Object.fromEntries(BATCH_RISKS.map((r) => [r, pattern(TEMPLATE_ID, `The flow template or chain id a batch of ${r} issues follows.`)])), "A flow id per class of the batch, its highest; a critical issue never batches.")], default: d.flow.batch.flow, description: `The flow template or chain id a batch follows, one for every class or one per class (${BATCH_RISKS.join(", ")}); a class that names none follows the implement trigger's flow, else flow.default.` })),
      issues: named("Most issues per batch", whole(RANGE4.batchIssues, "The most issues in one batch.", d.flow.batch.issues)),
      softFiles: named("Files that fill a batch", whole(RANGE4.batchFiles, "The files the issues of a batch name together before it takes no more issues.", d.flow.batch.softFiles)),
      hardFiles: named("Most files per batch", whole(RANGE4.batchFiles, "The most files a batch may change: a run past it opens no pull request and gives its issues back.", d.flow.batch.hardFiles))
    }, "Batches of related ready issues; the user, owner and local configs set it."))
  }, "The review gates per risk class, the follow-up cap and the hook points' steps; a project config may only tighten the gates and add steps.")),
  gate: named("Gate commands", fields({
    minutes: named("Time limit per command", whole(RANGE4.gateMinutes, "The minutes one gate command of the workflow may run before it is ended.", d.gate.minutes))
  }, "The workflow's gate commands."))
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
  merge: ["merging"],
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
  const merges = found.flatMap(({ layer, settings }) => typeof settings["merge"] === "boolean" ? [{ layer, on: settings["merge"] }] : []);
  const never = (key) => found.some(({ settings }) => settings[key] === false);
  return {
    merge: merges.some(({ layer, on }) => on && layer !== "project") && merges.every(({ on }) => on),
    reviewSpecs: lastOf(found, ["reviewSpecs"], ""),
    reviewFindings: lastOf(found, ["reviewFindings"], null),
    decisions: { target: lastOf(found, ["decisions", "target"], "off") },
    sensitivePaths: addedUp(found, ["sensitivePaths"]),
    ownerPaths: Object.fromEntries(OWNER_KIND_NAMES.map((kind) => [kind, { allow: addedUp(found, ["ownerPaths", kind, "allow"]), block: addedUp(found, ["ownerPaths", kind, "block"]) }])),
    generated: addedUp(found, ["generated"]),
    trustedAuthors: addedUp(found, ["trustedAuthors"]),
    reviewBots: { logins: valuesIn(found, ["reviewBots", "logins"]).length ? addedUp(found, ["reviewBots", "logins"]) : REVIEW_BOTS },
    daysKept: lastOf(found, ["daysKept"], DAYS_KEPT),
    resumeOnReply: !never("resumeOnReply"),
    stacks: !never("stacks")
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
  merge: named("Merge pull requests", bool("true lets the watcher merge where no layer turns it off.", d.merge)),
  reviewSpecs: named("Behavior specs folder", ruled("expected a repository-relative folder", pattern(PATH, "Folder of intended behavior specs for review."))),
  reviewFindings: named("Detail in posted findings", { enum: [...REVIEW_FINDINGS], description: 'How the watcher posts the findings of its review follow-ups: "full", or "summary", which leaves out the details of security findings. Unset: summary on a public repository, full on a private one.' }),
  decisions: named("Decision records", fields({
    target: named("Where records go", { enum: [...DECISION_TARGETS], default: d.decisions.target, description: 'Where flow runs write numbered decision records: "off" (default) or "repo" (docs/decisions/).' })
  }, "Opt-in decision records for spec steps, critical runs and issue groups.")),
  sensitivePaths: named("Paths only you merge", paths("Paths whose changes the watcher leaves to you by default, besides its built-in list; they add up over the layers.", d.sensitivePaths)),
  ownerPaths: named("Protected path lists", fields(Object.fromEntries(OWNER_KIND_NAMES.map((kind) => [kind, named(KIND_TITLES[kind], fields({
    allow: named("Paths no longer held", paths(`Built-in ${kind} entries the watcher no longer holds, at or under each path; they add up over the layers. A project config may not set it.`, d.ownerPaths[kind].allow)),
    block: named("More paths to hold", paths(`Paths held as ${kind} besides the built-in ones; they add up over the layers, a project config's too.`, d.ownerPaths[kind].block))
  }, `The built-in owner-only list of the ${kind} kind (${OWNER_KINDS[kind].paths.length} paths, ${OWNER_KINDS[kind].names.length} names): the row autonomy.actions.${kind} decides it.`))])), "The allow and block lists of each kind of the built-in owner-only list.")),
  generated: named("Files tools generate", ruled("must be a list of path globs from the repository root, such as **/*-snapshots/*.png, without a leading / or ./, a trailing / or . or .. segments", { type: "array", items: pattern(GLOB, "A path glob from the repository root: * and ? within a segment, ** across segments."), default: d.generated, description: "Path globs of generated files, besides the built-in lockfiles, *.generated.* files and screenshot folders: a conflict in these files alone starts a regenerate job instead of a worker; they add up over the layers." })),
  trustedAuthors: named("Authors you trust", logins("Logins whose review text the watcher acts on and whose pull requests it may merge; they add up over the layers.", d.trustedAuthors)),
  reviewBots: named("Review bots to follow", fields({
    logins: named("Bot account names", logins("The review bots whose threads and texts the watcher's follow-ups fix; the lists the layers set add up in place of the default, and an empty one alone names no bot.", d.reviewBots.logins))
  }, "The review bots whose findings follow-ups fix.")),
  resumeOnReply: named("Resume when you reply", bool("true lets your reply to a worker's question resume it.", d.resumeOnReply)),
  stacks: named("Stack pull requests", bool("false keeps the watcher from stacking pull requests here: an issue behind one with an open pull request waits for it to merge, and every pull request goes against the default branch.", d.stacks)),
  daysKept: named("Days to keep worktrees", whole(RANGE5.daysKept, "The days the watcher keeps finished worktrees and their logs.", d.daysKept))
});

// node_modules/@cedarloom/config/src/settings-models.mjs
import { execFileSync as execFileSync3 } from "node:child_process";
import { homedir as homedir2 } from "node:os";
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
    const parsed = JSON.parse(execFileSync3(process.execPath, [AGENT_RUN, "models", name, file], { env: env2, cwd: homedir2(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: timeoutMs, killSignal: "SIGKILL", windowsHide: true }));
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
function benchErrors(section, prefix, layer) {
  const { scoring, bench, kaizen } = section;
  const found = [];
  const userOnly = (value, key, why) => {
    if (value !== void 0 && layer !== "user") found.push(`${prefix}${key}: only the user config sets it: ${why}`);
  };
  if (isObject(scoring)) {
    found.push(...ownerOnly(scoring["sample"], `${prefix}scoring.sample`, layer === "project"));
    if (isStrings(scoring["scorers"]) && !once(scoring["scorers"])) found.push(`${prefix}scoring.scorers: ${SCORERS}`);
  }
  const hours = isObject(kaizen) && isObject(kaizen["auto"]) ? kaizen["auto"]["hours"] : void 0;
  if (typeof hours === "string" && HOURS.test(hours) && hours.slice(0, 5) === hours.slice(6)) found.push(`${prefix}kaizen.auto.hours: ${HOURS_RULE}`);
  if (isObject(bench) && layer !== "project") {
    userOnly(bench["retainTrials"], "bench.retainTrials", "the bench stores worker transcripts there");
  }
  return found;
}
function resolveMonitor({ found, user }) {
  const scoring = { sample: lastOf(found, ["scoring", "sample"], SAMPLE), scorers: lastOf(found, ["scoring", "scorers"], null) };
  const bench = { suites: lastOf(found, ["bench", "suites"], BENCH_DEFAULTS.suites), k: lastOf(found, ["bench", "k"], BENCH_DEFAULTS.k), maxTokens: lastOf(found, ["bench", "maxTokens"], null), retainTrials: lastOf(found, ["bench", "retainTrials"], BENCH_DEFAULTS.retainTrials), regression: lastOf(found, ["bench", "regression"], BENCH_DEFAULTS.regression) };
  const monitorSet = user["monitor"];
  const monitor = Object.fromEntries(Object.entries(MONITOR).map(([key, on]) => [key, monitorSet?.[key] ?? on]));
  const own = user["kaizen"];
  const auto = own?.auto ? { tokensPerWeek: own.auto.tokensPerWeek, actions: own.auto.actions ?? [...AUTO_ACTIONS], repos: own.auto.repos ?? null, hours: own.auto.hours ?? null } : null;
  const kaizen = { unusedFenceDays: own?.unusedFenceDays ?? UNUSED_FENCE_DAYS, auto };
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
    scorers: named("Scorers to run", ruled(SCORERS, { type: "array", items: strings, minItems: 1, uniqueItems: true, description: "The rubric scorers the judge runs, by name; all of them when unset." }))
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

// node_modules/@cedarloom/config/src/settings-providers.mjs
var PROVIDER_SOURCES = ["providers.repository", "providers.issues", "providers.issueMap"];
var PROVIDER_EFFECTS = { providers: ["security", "merging"], extensions: ["security"] };
var ISSUE_MAP = `must map tracker keys (a team or project key, as ENG, or a tracker path, as owner/repo) to { "issues": <issue provider>, "repo": <owner/repo> }, each repository once and never as a key; issues: one of ${names("issues").join(", ")}`;
function issueMapErrors(providers, prefix) {
  const map = isObject(providers) && isObject(providers["issueMap"]) ? entries(providers["issueMap"]) : [];
  const repos = map.flatMap(([, entry]) => isObject(entry) && typeof entry["repo"] === "string" ? [entry["repo"]] : []);
  return once(repos) && !map.some(([key]) => repos.some((repo) => sameRepo(repo, key))) ? [] : [`${prefix}providers.issueMap: ${ISSUE_MAP}`];
}
var ENTRY = `${BUILT_IN_EXTENSIONS.join(", ")} or a git URL`;
function extensionsErrors(value) {
  if (value === void 0) return [];
  if (!Array.isArray(value)) return [`extensions: must be a list, each ${ENTRY}`];
  const errors = [];
  const seen = /* @__PURE__ */ new Set();
  value.forEach((entry, i) => {
    const at = `extensions[${i}]`;
    if (typeof entry !== "string" || !entry.length || entry.length > 1e3) {
      errors.push(`${at}: must be ${ENTRY}`);
      return;
    }
    if (!isBuiltIn(entry) && parseUrl(entry) === null) {
      errors.push(`${at}: must be ${ENTRY}`);
      return;
    }
    const norm = (() => {
      const s = entry.trim().replace(/\/+$/, "").replace(/\.git$/, "");
      const scheme = /^([A-Za-z][A-Za-z0-9+.-]*:\/\/)([^/]*)(.*)$/.exec(s);
      if (scheme) return `${scheme[1].toLowerCase()}${scheme[2].toLowerCase()}${scheme[3]}`;
      const scp = /^([^/:@]+@[^/:]+):(.*)$/.exec(s);
      if (scp) return `${scp[1].toLowerCase()}:${scp[2]}`;
      return s;
    })();
    if (seen.has(norm)) errors.push(`${at}: duplicate extension request ${shown(entry)}`);
    else seen.add(norm);
  });
  return errors;
}
function resolveProviderSettings({ found, repoFile }) {
  const providers = Object.fromEntries(HOSTED.map((c) => [c, found.findLast(({ settings }) => isObject(settings["providers"]) && settings["providers"][c] !== void 0)?.settings["providers"]?.[c] ?? "github"]));
  return {
    providers,
    issueMap: Object.fromEntries(entries(found.findLast(({ settings }) => setsField(valueAt(settings, ["providers", "issueMap"])))?.settings["providers"]?.issueMap ?? {}).map(([key, entry]) => [key, { issues: entry.issues, repo: entry.repo }])),
    experimental: HOSTED.filter((c) => status(c, providers[c]).experimental),
    extensions: repoFile?.settings["extensions"] ?? []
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
var RULES2 = join8(PLUGIN, "instructions/global.md");
async function hookConfig(hook, project = ".", env2 = process.env, quiet = false, lock) {
  let reason;
  let config;
  try {
    config = await import("./Y6DZYBHG.mjs");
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
  return folder === void 0 || inFolder(extra, folder) ? [] : [`rules.extra: must name a file in ${shown(folder)}`];
}
var inFolder = (file, folder) => {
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
    if (!inFolder(real, realpathSync2(folder))) return { file, error: `${shown(file)}: is a link to a file outside ${shown(folder)}` };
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
    const bytes = Buffer.byteLength(readFileSync6(RULES2, "utf8"));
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
  return [{ name: "working rules", file: RULES2, ...workingRulesSize() }, ...extra];
}

// node_modules/@cedarloom/config/src/settings-session.mjs
var PLUGIN_AGENTS = ["claude", "codex", "antigravity", "copilot"];
var SECRETS = ["signingKey", "claudeToken", "codexToken", "antigravityToken"];
var TOKEN_PROVIDERS = [...new Set(HOSTED.flatMap((c) => names(c)))];
var APP_CLIENT = /^Iv[0-9A-Za-z.]{2,64}$/;
var SECRET_RULE = 'must be { "file": "<absolute path>" } or { "command": ["<absolute program>", "<arg>", ...] }, which name the secret and never hold it';
var GITHUB_TOKEN_RULE = `${SECRET_RULE}, or { "app": { "client": "<GitHub App client ID>", "key": <file or command>, "approve": <true or false, optional> } }`;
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
  const { sandbox: box, session } = doc;
  const found = [];
  if (typeof box === "string" && box !== "none" && refusal("sandbox", box) === null) {
    const why = sandboxSessionWhy(box, session === void 0 ? void 0 : String(session));
    if (why) found.push(`sandbox: ${why}, and session is ${shown(String(session))}`);
    if (box === "srt" && process.platform !== "darwin" && process.platform !== "linux") found.push(`sandbox: srt runs workers on macOS and Linux only, and this machine runs ${process.platform}`);
    if (box === "srt" && Array.isArray(doc["agents"]) && !doc["agents"].includes("claude")) found.push("sandbox: srt runs Claude Code workers only, and agents holds no claude");
  }
  if (doc["sandboxDomains"] !== void 0 && box !== "srt") found.push('sandboxDomains: only a worker with sandbox "srt" is held to these hosts; set sandbox to "srt" or remove the list');
  if (doc["sandboxNetwork"] !== void 0 && !CONTAINER_SANDBOXES.includes(box)) found.push(`sandboxNetwork: only a worker in a container sandbox (${CONTAINER_SANDBOXES.join(", ")}) joins this network; set sandbox to one or remove the key`);
  if (doc["sandboxRuntime"] !== void 0 && !CONTAINER_SANDBOXES.includes(box)) found.push(`sandboxRuntime: only a worker in a container sandbox (${CONTAINER_SANDBOXES.join(", ")}) runs under this runtime; set sandbox to one or remove the key`);
  return found;
}
function resolveSession({ user, repo }, watch) {
  const defaultSession = user["session"] ?? "plain";
  const session = repo ? sessionOf(watch, repo, defaultSession) : defaultSession;
  const sessionSource = repo && session !== defaultSession ? [["session", "user"]] : [];
  return {
    settings: {
      pluginAgent: user["pluginAgent"] ?? DEFAULT_AGENT,
      workerPermissionMode: user["workerPermissionMode"] ?? "auto",
      workers: { tokens: Object.fromEntries(entries(user["workers"]?.tokens ?? {})), ...Object.fromEntries(SECRETS.map((key) => [key, user["workers"]?.[key] ?? null])) },
      session,
      sandbox: user["sandbox"] ?? "none",
      sandboxDomains: user["sandboxDomains"] ?? [],
      sandboxNetwork: user["sandboxNetwork"] ?? null,
      sandboxRuntime: user["sandboxRuntime"] ?? null,
      terminalCommand: user["terminalCommand"] ?? null,
      containerEngine: user["containerEngine"] ?? null,
      worktreesBesideClone: user["worktreesBesideClone"] === true
    },
    sources: sessionSource,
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
var secretSchema = (description) => ruled(SECRET_RULE, { anyOf: [
  exactly({ file: pattern(ABSOLUTE, "The absolute path of a file only you can read.") }),
  exactly({ command: { type: "array", minItems: 1, prefixItems: [pattern(ABSOLUTE, "The absolute path of the program.")], items: strings, description: "A program and its arguments, run with no shell, that prints the secret." } })
], description });
var APP_FORM = { ...exactly({ client: pattern(APP_CLIENT, "The GitHub App client ID."), key: secretSchema("The GitHub App RSA private key."), approve: bool("true lets the watcher open a flow run's pull request as the App and approve it under your login once it may merge it, where the branch asks for one approval.", false) }, "A GitHub App that mints short-lived repository-scoped tokens."), required: ["client", "key"] };
var SESSION_FORM = ruled(refusal("session", void 0).replace(/^session: /, ""), { anyOf: [{ enum: [...PROVIDERS] }, pattern(EXTENSION_PROVIDER, "A session provider of an approved extension, <extension id>/<provider>.")], description: "Where the watcher runs a worker's session." });
var sessionForms = (d) => ({
  pluginAgent: named("Agent for plugin installs", { enum: [...PLUGIN_AGENTS], default: d.pluginAgent, description: "The agent whose plugin install the cedarloom command runs." }),
  workerPermissionMode: named("Claude worker permissions", { enum: [...WORKER_MODES], default: d.workerPermissionMode, description: "The permission mode a Claude worker runs in." }),
  workers: named("Sandboxed worker credentials", fields({
    tokens: named("Code and issue tokens", fields(Object.fromEntries(TOKEN_PROVIDERS.map((name) => [name, named(`${TOKEN_TITLES[name]} token`, name === "github" ? ruled(GITHUB_TOKEN_RULE, { anyOf: [secretSchema("A sandboxed worker's token for the github provider, narrowed to the watched repositories."), exactly({ app: APP_FORM }, "A GitHub App credential.")], description: "A sandboxed worker's GitHub token source: a secret file/command or a GitHub App { app: { client, key, approve } }." }) : secretSchema(`The token for the ${name} provider, narrowed to the watched repositories: a sandboxed worker's, and the watcher's where its environment has none.`))])), "The token of each repository and issue provider, by provider name: a sandboxed worker gets those of its repository, and the watcher reads those its environment lacks.")),
    ...Object.fromEntries(SECRETS.map((key) => [key, named(SECRET_TITLES[key], secretSchema(SECRET_DESCRIPTIONS[key]))]))
  }, "The credentials of a sandboxed worker.")),
  session: named("Where sessions run", { ...SESSION_FORM, default: d.session }),
  sandbox: named("Worker sandbox", { enum: [...SANDBOXES], default: d.sandbox, description: "What a plain session worker runs inside: none, srt (macOS and Linux, Claude workers only), or podman or docker, a container of the repository's shared dev container image (Claude, Codex or experimental Antigravity workers)." }),
  // An empty list would read as no hosts and open the network: only a missing key means open.
  sandboxDomains: named("Hosts sandbox may reach", ruled("must be a non-empty list of host names, as api.example.com or *.example.com, with no scheme, port or path; leave it out for the open network", { type: "array", minItems: 1, items: pattern(HOST_NAME, "A host name, as api.example.com or *.example.com."), description: "The only hosts a worker with sandbox srt reaches; unset, its network stays open." })),
  sandboxNetwork: named("Container network", ruled("must be the name of an engine network, as none, of letters, digits, ., _ and -", { ...pattern(NETWORK, "An engine network name, as none."), description: "The engine network a worker in a container sandbox joins, as none; unset, the engine's own, which is open." })),
  sandboxRuntime: named("Container runtime", ruled("must be the name of a runtime the engine knows, as runsc, of letters, digits, ., _ and -", { ...pattern(RUNTIME, "The name of a runtime the engine knows, as runsc."), description: "The OCI runtime a worker in a container sandbox runs under, as runsc for gVisor (experimental); unset, the engine's default." })),
  terminalCommand: named("Command opening a terminal", ruled("must be a list of non-empty strings, the program first", { type: "array", items: strings, minItems: 1, description: "The command that opens a terminal, the program first; the platform default when unset." })),
  worktreesBesideClone: named("Worktrees beside the clone", bool("true puts worker worktrees beside the clone.", d.worktreesBesideClone)),
  containerEngine: named("Container engine to check", ruled(`must be ${CONTAINER_SANDBOXES.map((e) => `"${e}"`).join(" or ")}, the engines the machine checks know`, { enum: [...CONTAINER_SANDBOXES], description: "The container engine whose failure holds the watcher's starts." }))
});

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
var PART = `[0-9]+ of [0-9]+ (${Object.values(NAMES).join("|")})`;
var METER_LINE = `Used so far: ${PART}(, ${PART})*`;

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
var RANGE7 = { hours: [1, 168], logDays: [7, 365], positive: [1, Number.MAX_SAFE_INTEGER] };
var TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
var LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
var WATCH_EFFECTS = { mergeHours: ["merging"], watch: ["security", "merging"] };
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
      ...isObject(area) ? formErrors("watch.areas", AREA_LIMITS, Object.fromEntries(Object.entries(area).filter(([key]) => key !== "paths")), at) : []
    ];
  });
}
function watchEntryErrors(entry, path, form, own, sandbox) {
  const found = formErrors(form, form === "watch.owners" ? WATCH_OWNER : WATCH_REPO, entry, path);
  if (!isObject(entry)) return found;
  const { session } = entry;
  const why = sandbox !== void 0 && session !== void 0 && refusal("session", session) === null ? sandboxSessionWhy(sandbox, String(session)) : null;
  return [
    ...found,
    ...autonomyErrors(entry["autonomy"], `${path}.autonomy`, "watch", own),
    ...why ? [`sandbox: ${why}, and ${path}.session is ${shown(String(session))}`] : [],
    ...form === "watch.repos" && entry["path"] !== void 0 && !(typeof entry["path"] === "string" && isAbsolute3(entry["path"])) ? [`${path}.path: must be the absolute path of the repository's clone`] : [],
    ...form === "watch.repos" && entry["areas"] !== void 0 ? areaErrors(entry["areas"], `${path}.areas`) : []
  ];
}
var WINDOW = "must be false or a window of local time as HH:MM-HH:MM, its start and end different";
var mergeHoursErrors = (hours) => typeof hours === "string" && HOURS.test(hours) && hours.slice(0, 5) === hours.slice(6) ? [`mergeHours: ${WINDOW}`] : [];
function watchErrors(doc) {
  const watch = doc["watch"];
  if (!isObject(watch)) return [];
  const found = [];
  const own = ownLevels(doc);
  const box = doc["sandbox"];
  const activeBox = typeof box === "string" && refusal("sandbox", box) === null ? box : void 0;
  const owners = /* @__PURE__ */ new Set();
  const repoEntries = (repos, at, owner) => repoKeyErrors(repos, at, (entry, where) => watchEntryErrors(entry, where, "watch.repos", own, activeBox)).concat(isObject(repos) ? entries(repos).flatMap(([name]) => owner === void 0 || name.toLowerCase().startsWith(`${owner.toLowerCase()}/`) ? [] : [`${at}[${JSON.stringify(shown(name))}]: not a repository of ${shown(owner)}`]) : []);
  const ownerMap = watch["owners"];
  if (ownerMap !== void 0 && !isObject(ownerMap)) found.push("watch.owners: must be an object keyed by GitHub user or organization login");
  for (const [login, entry] of isObject(ownerMap) ? entries(ownerMap) : []) {
    const at = `watch.owners[${JSON.stringify(shown(login))}]`;
    if (!LOGIN.test(login)) {
      found.push(`${at}: must name a GitHub user or organization login`);
      continue;
    }
    if (owners.has(login.toLowerCase())) found.push(`${at}: names the same owner as another key`);
    owners.add(login.toLowerCase());
    found.push(...watchEntryErrors(entry, at, "watch.owners", own, activeBox));
    if (isObject(entry) && entry["repos"] !== void 0) found.push(...repoEntries(entry["repos"], `${at}.repos`, login));
  }
  if (watch["repos"] !== void 0) {
    found.push(...repoEntries(watch["repos"], "watch.repos"));
    for (const [name] of isObject(watch["repos"]) ? entries(watch["repos"]) : []) {
      const owner = name.split("/")[0] ?? "";
      if (owners.has(owner.toLowerCase())) found.push(`watch.repos[${JSON.stringify(shown(name))}]: its owner is in watch.owners, put it under watch.owners[${JSON.stringify(shown(owner))}].repos`);
    }
  }
  return found;
}
function resolveWatch({ user, repo, repoFile }) {
  const given = user["watch"] ?? {};
  const watch = {
    owners: Object.fromEntries(entries(given.owners ?? {}).map(([login, o]) => {
      const { repos, ...rest } = o;
      return [login, { ...rest, repos: Object.fromEntries(entries(repos ?? {})) }];
    })),
    repos: Object.fromEntries(entries(given.repos ?? {})),
    cleanupTime: given.cleanupTime ?? CLEANUP_TIME,
    logLevel: given.logLevel ?? LOG_LEVEL,
    logDays: given.logDays ?? LOG_DAYS
  };
  const hostOpen = user["maxOpenPullRequests"] ?? HOST_OPEN;
  const lowered = repoFile?.settings["limits"];
  const limits = repo ? limitsOf(watch, repo, hostOpen).repo : null;
  const limitSources = limits && repo ? ["maxWorkers", "maxOpenPullRequests"].map((key) => {
    const value = lowered?.[key], own = limits[key];
    if (value !== void 0 && (own === "auto" || value <= own)) {
      limits[key] = value;
      return [`limits.${key}`, "project"];
    }
    return [`limits.${key}`, entryOf(watch, repo)?.[key] !== void 0 || key === "maxOpenPullRequests" && user[key] !== void 0 ? "user" : "default"];
  }) : [];
  const modeSource = repo ? [["workMode", entryValue(watch, repo, "workMode") === void 0 ? "default" : "user"]] : [];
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
      workMode: repo ? modeOf(watch, repo) : null,
      limits,
      watch
    },
    sources: [...limitSources, ...modeSource]
  };
}
var workersForm = (description) => ruled(`must be "auto" or a whole number from 1 to ${MAX_WORKERS}`, { anyOf: [{ const: "auto" }, whole([1, MAX_WORKERS], "Workers")], default: "auto", description });
var weekForm = (where) => named("Weekly token limit", ruled("must be false or a whole number of tokens of 1 or more", { anyOf: [{ const: false }, whole(RANGE7.positive, "Tokens")], default: false, description: `The tokens used ${where} in any 7 days, weighed by price, at which no new work starts there; a red default branch and security alerts are still fixed. false: no limit.` }));
var LIMIT_FORMS = { maxWorkers: named("Most workers at once", workersForm("The most workers the watcher runs at once there. auto: no limit of its own, this machine's decides.")), maxOpenPullRequests: named("Most open pull requests", whole([1, MAX_OPEN], "The most open pull requests there at which the watcher still starts a build; without it, this machine's maxOpenPullRequests holds.")) };
var AREA_LIMITS = fields(LIMIT_FORMS, "The watcher's limits of an area.");
var LIMITS2 = fields({ ...LIMIT_FORMS, maxWorkers: named("Most workers at once", whole([1, MAX_WORKERS], "The most workers the watcher runs at once there.")) }, "The watcher's limits of a repository.");
var ENTRY2 = {
  workMode: named("What the watcher does", { enum: [...MODES], description: "What the watcher does there: off, it is not watched; watch, it is shown and nothing starts or merges; fix, only open pull requests, a red default branch and security alerts are worked on; build, everything, new issues included. A repository's own beats its owner's; fix where neither sets one." }),
  onlyMine: named("Only my own work", bool("true limits the watcher there to tickets assigned to its login and to pull requests of its login or its GitHub App; work for the whole repository, such as a red default branch, stays with a watcher without it. A repository's own beats its owner's; false where neither sets one.")),
  priority: named("Start priority", { enum: [...PRIORITY], description: "Its priority in the watcher's start order." }),
  autonomy: watchAutonomy(),
  session: named("Where sessions run", SESSION_FORM),
  ...LIMIT_FORMS,
  maxTokensPerWeek: weekForm("there")
};
var AREA_PATHS = { type: "array", minItems: 1, items: { type: "string", pattern: GLOB.source }, description: "Path globs from the repository root, such as apps/web/**." };
var WATCH_REPO = fields({
  path: named("Local clone folder", inCode("the platform says what an absolute path is", pattern(ABSOLUTE, "The absolute path of the repository's clone."))),
  ...ENTRY2,
  areas: named("Code areas", inCode("an area is a list or an object, and its text names which", keyed(AREA, { anyOf: [AREA_PATHS, { ...fields({ paths: named("Paths", AREA_PATHS), ...LIMIT_FORMS }, "An area with limits of its own."), required: ["paths"] }] }, "Areas of the repository, each a list of path globs or { paths, maxWorkers, maxOpenPullRequests }.")))
}, "A watched repository.");
var WATCH_OWNER = fields({ ...ENTRY2, repos: named("Repository overrides", inCode("each repository once, ignoring case, and its owner's", keyed(REPOSITORY, WATCH_REPO, "Its repositories with settings of their own."))) }, "A watched owner.");
var WATCH_PARTS = { "watch.owners": WATCH_OWNER, "watch.repos": WATCH_REPO, "watch.areas": AREA_LIMITS };
var POSITIVE = "must be a whole number of 1 or more";
var CAP_TITLES = { tokens: "Stop at token cap", outputTokens: "Stop at output cap", minutes: "Stop at time cap" };
function watchForms(d) {
  return {
    caps: named("Usage caps per job", fields({
      ...Object.fromEntries(METRICS.map((m) => [m, named(CAP_TITLES[m], bool(`true stops a job at its ${m} cap.`, d.caps[m]))])),
      waits: named("Longest wait per job", ruled(`must be false or a whole number of hours from ${RANGE7.hours[0]} to ${RANGE7.hours[1]}`, { anyOf: [{ const: false }, whole(RANGE7.hours, "Hours")], default: d.caps.waits, description: "The hours of waits after which the watcher sets a job aside; false: never." })),
      progress: named("Stop stalled workers", bool("true stops a worker that makes no progress.", d.caps.progress))
    }, "The usage caps that stop a job.")),
    maxWorkers: named("Most workers at once", workersForm("The most workers the watcher runs at once on this machine.")),
    maxOpenPullRequests: named("Most open pull requests", whole([1, MAX_OPEN], "The most open pull requests on this machine at which the watcher still starts a build.", d.maxOpenPullRequests)),
    maxNeedsOwner: named("Most waiting on you", whole([1, MAX_OPEN], "The open pull requests of the watcher's workers with the needs-human label at which no ready issue starts.", d.maxNeedsOwner)),
    maxTokensPerWeek: weekForm("on this machine"),
    mergeHours: named("Hours for merging", ruled(WINDOW, { anyOf: [{ const: false }, pattern(HOURS, "The window, HH:MM-HH:MM.")], default: d.mergeHours, description: "The daily window of local time, HH:MM-HH:MM, in which a pull request of merge grade medium merges; an end before the start runs across midnight. false: at any hour." })),
    sessionHours: named("Hours before releasing claims", whole(RANGE7.hours, "The hours a pull request with cl:session and no worker, or an issue claim without a heartbeat, keeps the label.", d.sessionHours)),
    watch: named("Watcher and its logs", fields({
      owners: named("Watched owners", inCode("each owner once, ignoring case", keyed(LOGIN, WATCH_OWNER, "The owners whose repositories the watcher polls, by login."))),
      repos: named("Watched repositories", inCode("each repository once, ignoring case, and not of an owner in owners", keyed(REPOSITORY, WATCH_REPO, "The repositories the watcher polls, by owner/repo."))),
      cleanupTime: named("Daily cleanup time", ruled("must be a time of day as HH:MM, 00:00 to 23:59", { ...pattern(TIME_OF_DAY, "The daily cleanup's time, HH:MM."), default: d.watch.cleanupTime })),
      logLevel: named("Log detail", { enum: [...LEVELS], default: d.watch.logLevel, description: "The watcher's log level." }),
      logDays: named("Days to keep logs", whole(RANGE7.logDays, "The days the watcher keeps its log and task records.", d.watch.logDays))
    }, "What the watcher polls and how it logs.")),
    app: named("Home page warnings", fields({
      stalePollMinutes: named("Minutes until watcher red", ruled(POSITIVE, whole(RANGE7.positive, "The minutes without a sign of life from the watcher after which Home marks it red.", d.app.stalePollMinutes))),
      failedTaskHours: named("Hours failures stay red", ruled(POSITIVE, whole(RANGE7.positive, "The hours within which Home marks a task that gave up red.", d.app.failedTaskHours))),
      usageNearPoints: named("Warn this close to a limit", ruled(POSITIVE, whole(RANGE7.positive, "The points below its usage line within which Home marks an account amber.", d.app.usageNearPoints))),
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
  ...WATCH_PARTS,
  "flow.select": SELECT_SCHEMA,
  "flow.triggers": TRIGGER
};

// node_modules/@cedarloom/config/src/layers.mjs
var ownUrl3 = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/config/src/layers.mjs";
var DEFAULTS = fileURLToPath4(new URL("models.json", ownUrl3));
var formsErrors = (section, prefix, keys, ignored) => keys.flatMap((key) => {
  const form = section[key] === void 0 ? void 0 : checkedForms()[key];
  return form ? formErrors(key, form, section[key], `${prefix}${key}`, { ignored }) : [];
});
function settingErrors(section, prefix, layer, ignored, own) {
  const refused = layer === "project" ? NOT_PROJECT.filter((key) => section[key] !== void 0) : [];
  const unfit = formsErrors(ignored ? { ...section, guard: knownRules(section["guard"]) } : section, prefix, layer === "project" ? PROJECT_KEYS : REPO_SETTINGS, ignored);
  return [
    ...featureErrors(section, prefix, layer, ignored),
    ...guardRuleErrors(section["guard"], prefix, layer, ignored, own),
    ...guardToolErrors(section["guard"], prefix, layer),
    ...ownerPathErrors(section, layer),
    ...branchRuleErrors(section["branchRules"], prefix, layer),
    ...section["flow"] === void 0 ? [] : flowErrors(section["flow"], `${prefix}flow`, layer, ignored),
    ...issueMapErrors(section["providers"], prefix),
    ...alertErrors(section["alerts"], layer),
    ...layer === "project" ? [] : labelErrors(section["labels"], prefix),
    ...benchErrors(section, prefix, layer),
    ...refused.map((key) => `${key}: ${USER_ONLY.includes(key) ? "user-only, set it in the user config" : "set it in the user or local config"}`),
    // Last, so a key the layer may not set is named as such before what its value lacks.
    ...unfit
  ];
}
function userErrors(doc, rulesIn) {
  if (!isObject(doc)) return ["must be a JSON object"];
  const errors = [
    ...entries(doc).filter(([k]) => !USER_KEYS.includes(k)).map(([k]) => `${shown(k)}: unknown key, expected one of ${USER_KEYS.join(", ")}`),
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
    ...notifyErrors(doc["notify"]),
    ...watchErrors(doc),
    ...doc["owners"] === void 0 ? [] : ownerKeyErrors(doc["owners"], (entry, at) => sectionErrors(entry, at, "owner", void 0, ownIds(doc["guard"]))),
    ...doc["repos"] === void 0 ? [] : repoKeyErrors(doc["repos"], "repos", (entry, at, name) => sectionErrors(entry, at, "local", rulesIn, [doc, ownerSection(doc["owners"], name)?.[1]].flatMap((section) => isObject(section) ? ownIds(section["guard"]) : [])))
  ];
  return errors.length ? errors : ownExampleErrors([["", doc], ...["owners", "repos"].flatMap((key) => isObject(doc[key]) ? entries(doc[key]).map(([name, entry]) => [`${key}[${JSON.stringify(shown(name))}].`, entry]) : [])]);
}
var ownerSection = (owners, repo) => isObject(owners) ? entries(owners).find(([login]) => login.toLowerCase() === repo?.split("/")[0].toLowerCase()) : void 0;
function sectionErrors(entry, at, layer, rulesIn, own) {
  const bad = unknownKeys(entry, at, layer === "owner" ? OWNER_KEYS : REPO_KEYS);
  if (bad.length || !isObject(entry)) return bad;
  return [...entry["models"] !== void 0 ? modelErrors(entry["models"], `${at}.models`) : [], ...entry["rules"] !== void 0 ? rulesErrors(entry["rules"], rulesIn).map((e) => `${at}.${e}`) : [], ...settingErrors(entry, `${at}.`, layer, void 0, own)];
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
function projectErrors(doc, ignored) {
  for (const [k] of entries(doc)) if (!PROJECT_KEYS.includes(k) && !USER_KEYS.includes(k)) ignored.push(shown(k));
  const userOnly = USER_KEYS.filter((k) => doc[k] !== void 0 && !PROJECT_KEYS.includes(k) && !NOT_PROJECT.includes(k)).map((k) => `${k}: user config only, set it there`);
  const errors = [...userOnly, ...autonomyErrors(doc["autonomy"], "autonomy", "project", [], ignored), ...extensionsErrors(doc["extensions"]), ...settingErrors(doc, "", "project", ignored), ...doc["models"] === void 0 ? [] : modelErrors(doc["models"], "models", true, ignored)];
  return errors.length ? errors : ownExampleErrors([["", doc]]);
}
function readProject(path, text2) {
  try {
    const doc = readJson(path, text2);
    if (doc === void 0) return void 0;
    if (!isObject(doc)) throw new Refused(`${named2(path)}: must be a JSON object`);
    const ignored = [];
    const errors = projectErrors(doc, ignored);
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
    const shape = userErrors(userDoc, rulesFolder(env2));
    const errors2 = shape.length ? shape : rowOrderErrors(userDoc);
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
  const read = projectPath ? readProject(projectPath, text2) : void 0;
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
  "priority",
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
  const session = resolveSession(all, watch.settings.watch);
  const actions = resolveActions(all, watch.settings.watch);
  const sourceOf = (key) => {
    const keys = key.split(".");
    const set = found.filter(({ layer, settings }) => {
      const value = valueAt(settings, keys);
      return layer !== "default" && (ADDED_UP.includes(key) ? Array.isArray(value) && value.length > 0 : setsField(value));
    });
    if (key === "reviewBots.logins" && set.length === 0) return found.findLast(({ layer, settings }) => layer !== "default" && Array.isArray(valueAt(settings, keys)))?.layer ?? "default";
    const off = OFF_WINS.includes(key) ? set.find(({ settings }) => valueAt(settings, keys) === false) : void 0;
    return (off ?? set.findLast(({ layer }) => key !== "merge" || layer !== "project"))?.layer ?? "default";
  };
  return {
    defaultSession: session.defaultSession,
    result: {
      files,
      sources: Object.fromEntries([...SOURCE_KEYS.map((key) => [key, sourceOf(key)]), ...watch.sources, ...actions.sources, ...session.sources, ...flow.sources, ...Object.entries(guard.guard.rules).flatMap(([id, rule]) => Object.entries(rule.layers).flatMap(([key, layer]) => layer === "lock" ? [] : [[`guard.rules.${id}.${key}`, layer]])), ...guard.guard.own.flatMap(({ id, layer }) => layer === "lock" ? [] : [[`guard.rules.${id}`, layer]])]),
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
    const { agents, features, monitor, mode, dispatchWorkflows, watch } = result;
    const user = warnings.some((w) => w.layer === "user");
    const { passes: allowed, scopes, readyAt, actionLayers } = warnings.length ? NOTHING_PASSES : result;
    const passes = (action, thing) => {
      const named4 = action === "configEdits" && typeof thing === "string" ? settingPath(thing.split(".")).join(".") || void 0 : thing;
      if (!allowed[action]) return false;
      if (named4 === null || !(action in MATCH_FIELDS)) return true;
      return inScope(scopes[action], action === "release" && typeof named4 === "string" ? { tag: named4 } : named4, action === "configEdits");
    };
    const ready = (thing, risk) => ({ answer: inScope(scopes.ready, thing) ? readyAt[risk] : "ask", level: levelOf(readyAt) });
    const owned = Object.keys(watch.owners).map((o) => o.toLowerCase());
    const entries2 = [...Object.values(watch.owners).flatMap((o) => Object.keys(o.repos ?? {})), ...Object.keys(watch.repos)].filter((r) => modeOf(watch, r) !== "off");
    const any = entries2.length > 0 || Object.values(watch.owners).some((o) => o.workMode !== "off");
    const watches = (repo) => user || (repo === void 0 ? any : modeOf(watch, repo) !== "off" && (owned.includes(repo.split("/")[0].toLowerCase()) || entries2.some((r) => sameRepo(r, repo))));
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
  MATCH_FIELDS,
  inScope,
  ASKS_ALL,
  answerAt,
  levelOf,
  takenAt,
  ACTION_EFFECTS,
  isNotifyCommand,
  isNotifyProviders,
  ALERT_EFFECTS,
  secretUrl,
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
  SECRETS,
  SESSION_EFFECTS,
  approvingApp,
  sandboxSessionWhy,
  stamp,
  METRICS,
  MAX_WORKERS,
  LOGIN,
  WATCH_EFFECTS,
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
