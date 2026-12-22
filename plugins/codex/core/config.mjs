import { execFileSync } from "node:child_process";
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gitProgram, hookFreeGit, program } from "./git.mjs";
import { escaped } from "./policy.mjs";
import { OWNER_KIND_NAMES, OWNER_KINDS } from "./owner-paths.mjs";
import { EXTENSION_PROVIDER, ID, isExtensionProvider, parseUrl } from "../extensions/manifest.mjs";
import { PROVIDERS } from "../providers/session/contract.mjs";
import { CONTAINER_SANDBOXES, NETWORK, SANDBOXES } from "../providers/sandbox/contract.mjs";
import { HOST_NAME } from "../providers/sandbox/srt.mjs";
import { host as githubHost } from "../providers/tracker/github/repository.mjs";
import { HOSTED, names, originRepository, refusal, REPO_NAME, status, TRACKER_KEY } from "./registry.mjs";
import { DEFAULT_TRIGGERS, defaultTriggerErrors, defaultTriggers, mergeTriggers, TRIGGERS_SCHEMA, triggerShapeErrors } from "./triggers.mjs";
import { RULES, styleBody, withSharedRiskClasses } from "./hook-config.mjs";
import { roomOf, urgencyOf } from "../shared/account-usage.mjs";
import { fold } from "../shared/fold.mjs";
import { onlyInLowerLevel } from "../shared/model-pick.mjs";
import { AGENT_ACCOUNTS_PROVIDERS, pickAccountsProvider } from "../providers/accounts/contract.mjs";
import { readAccounts } from "../providers/accounts/run.mjs";
import { openRoutes } from "../providers/model/run.mjs";
import { AGENTS, agent, CODEX_EFFORTS, EFFORTS, LOW, MODELS, OPENCODE_MODEL, rank, VENDOR_MODEL, WORKER_MODES } from "../providers/agent/contract.mjs";
import { CAPS, METRICS, WAIT_HOURS } from "../shared/metrics.mjs";
import { LEVELS } from "../shared/log.mjs";
import { HOURS, MERGE_HOURS } from "./grade.mjs";
import { actionsOf, HOST_OPEN, limitsOf, NEEDS_HUMAN, needsHumanOf, PRIORITY, rankOf, REPO_LEVELS, sessionOf, SHARED } from "../shared/order.mjs";
import { mergeSelectRules, SELECT_SCHEMA } from "./flow-select.mjs";
import { globMatcher } from "./glob.mjs";
import { AT_NEVER, FLOW, FLOW_RANGES, GATE_FIELDS, issueRisk, looser, MAX_STEPS, MODEL_ROLES, MONITOR_ROLES, POINT_NAMES, POINTS, PROGRAM, RECHECKS, RISKS, POINT_STEP_KINDS, BATCH_RISKS, BUILTIN_TEMPLATES, TEMPLATE_ID } from "./flow.mjs";
import { configHome, userFolder } from "./state.mjs";
import { sameRepo } from "../shared/repository.mjs";
const GRADES = ["fast", "standard", "frontier"];
const ROLES = [...MODEL_ROLES, "fableFallback"];
const LIST_ROLES = ["build", "light", ...MONITOR_ROLES];
const OPEN_MODEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const COMMAND = /^(?=.*\S)[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,1000}$/u;
const BENCH = /^(?=.*\S)[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,200}$/u;
const AGENT_NAMES = { claude: "Claude", codex: "Codex", antigravity: "Antigravity", opencode: "OpenCode" };
const defaultModel = (agent2) => `the ${AGENT_NAMES[agent2]} default model`;
const DEFAULTS = fileURLToPath(new URL("models.json", import.meta.url));
const PLUGIN_VERSION = JSON.parse(readFileSync(new URL("release.json", import.meta.url), "utf8")).version;
const SKILLS_DIR = fileURLToPath(new URL("../skills", import.meta.url));
const AGENT_RUN = fileURLToPath(new URL("../providers/agent/run.mjs", import.meta.url));
const LABELS = {
  ready: "cl:ready-for-agent",
  session: "cl:session",
  needsHuman: "cl:needs-human",
  decision: "cl:needs-decision",
  triage: "cl:needs-triage",
  shape: "cl:shape",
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
const VENDOR_YIELDS = "cl:vendor-pick";
const LABEL_ROLES = Object.keys(LABELS);
const REPO_SETTINGS = ["features", "mode", "merge", "reviewSpecs", "decisions", "sensitivePaths", "generated", "ownerPaths", "trustedAuthors", "reviewBots", "alerts", "resumeOnReply", "stacks", "daysKept", "dispatchWorkflows", "scoring", "bench", "providers", "labels", "flow"];
const USER_ONLY = ["agents", "accounts", "grades", "pluginAgent", "usage", "caps", "maxWorkers", "maxOpenPullRequests", "maxNeedsOwner", "mergeHours", "workerPermissionMode", "workers", "session", "sandbox", "sandboxDomains", "sandboxNetwork", "terminalCommand", "worktreesBesideClone", "levels", "scheduleHours", "sessionHours", "watch", "notify", "containerEngine", "modelServers", "app"];
const NOT_PROJECT = [...USER_ONLY, "daysKept", "mode", "dispatchWorkflows", "bench", "providers", "labels", "rules"];
const FEATURES = {
  rules: { default: true, model: false },
  guard: { default: true, model: false },
  away: { default: true, model: false },
  scores: { default: true, model: false },
  judge: { default: false, model: true, parts: ["scoring.auto"] },
  bench: { default: false, model: true, parts: ["bench.auto"] },
  kaizen: { default: false, model: true, userOnly: true }
};
const featureDefaults = () => Object.fromEntries(Object.entries(FEATURES).map(([key, f]) => [key, f.default]));
const SAMPLE = 20;
const BENCH_DEFAULTS = { suites: ["default"], k: 3, retainTrials: 100 };
const SUITE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const MONITOR = { scripts: true, mishaps: false, analyze: false, context: true, issues: false };
const UNUSED_FENCE_DAYS = 30;
const MODES = ["here", "away"];
const DECISION_TARGETS = ["off", "repo"];
const USER_KEYS = ["$schema", "models", "monitor", "owners", "repos", "rules", "needsHuman", "actions", "kaizen", ...REPO_SETTINGS, ...USER_ONLY];
const REPO_KEYS = ["models", "rules", ...REPO_SETTINGS];
const OWNER_KEYS = REPO_KEYS.filter((k) => k !== "rules");
const PROJECT_KEYS = ["$schema", "priority", "needsHuman", "actions", "extensions", ...REPO_KEYS.filter((k) => !NOT_PROJECT.includes(k)), "limits"];
const SOURCE_KEYS = [
  ...Object.keys(FEATURES).map((k) => `features.${k}`),
  ...REPO_SETTINGS.filter((k) => !["features", "alerts", "bench", "providers", "labels", "reviewBots", "flow", "decisions"].includes(k)),
  "decisions.target",
  "flow.followUps",
  "flow.recheckShare",
  "flow.default",
  "flow.batch.enabled",
  "flow.batch.flow",
  "flow.batch.issues",
  "flow.batch.softFiles",
  "flow.batch.hardFiles",
  ...RISKS.flatMap((r) => GATE_FIELDS.map((f) => `flow.gates.${r}.${f}`)),
  "providers.repository",
  "providers.issues",
  "providers.issueMap",
  ...Object.keys(LABELS).map((r) => `labels.${r}`),
  "reviewBots.logins",
  ...RISKS.map((r) => `reviewBots.fix.${r}`),
  "bench.suites",
  "bench.k",
  "bench.maxTokens",
  "bench.auto",
  "bench.retainTrials",
  "scoring.auto",
  "alerts.enabled",
  "alerts.fix",
  ...USER_ONLY,
  "priority",
  ...Object.keys(MONITOR).map((k) => `monitor.${k}`)
];
const OFF_WINS = ["merge", "alerts.enabled", "alerts.fix", "resumeOnReply", "stacks", ...RISKS.map((r) => `reviewBots.fix.${r}`)];
const ADDED_UP = ["sensitivePaths", "generated", "trustedAuthors", "reviewBots.logins", "dispatchWorkflows"];
const DAYS_KEPT = 7;
const CLEANUP_TIME = "03:00";
const LOG_DAYS = 90;
const LOG_LEVEL = "info";
const SCHEDULE_HOURS = 8;
const SESSION_HOURS = 2;
const APP_THRESHOLDS = { stalePollMinutes: 10, failedTaskHours: 24, usageNearPoints: 5 };
const APP_KEYS = Object.keys(APP_THRESHOLDS);
const PLUGIN_AGENTS = ["claude", "codex", "antigravity"];
const USAGE_LINES = { fiveHour: 90, weekly: 95 };
const MAX_WORKERS = 64;
const MAX_OPEN = 1e3;
const NEEDS_OWNER_MAX = 10;
const RANGE = { ...FLOW_RANGES, unusedFenceDays: [1, 365], sample: [0, 100], benchK: [1, 99], daysKept: [0, 365], retainTrials: [0, 1e3], usageLine: [1, 100], hours: [1, 168], logDays: [7, 365], maxTokens: [1, Number.MAX_SAFE_INTEGER], positive: [1, Number.MAX_SAFE_INTEGER] };
const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
const SECRETS = ["signingKey", "claudeToken", "codexToken", "antigravityToken"];
const TOKEN_PROVIDERS = [...new Set(HOSTED.flatMap((c) => names(c)))];
const APP_CLIENT = /^Iv[0-9A-Za-z.]{2,64}$/;
const SECRET_RULE = 'must be { "file": "<absolute path>" } or { "command": ["<absolute program>", "<arg>", ...] }, which name the secret and never hold it';
const GITHUB_TOKEN_RULE = `${SECRET_RULE}, or { "app": { "client": "<GitHub App client ID>", "key": <file or command> } }`;
const isSecret = (v) => isObject(v) && Object.keys(v).length === 1 && (typeof v["file"] === "string" && v["file"].startsWith("/") || isStrings(v["command"]) && v["command"][0]?.startsWith("/") === true);
const isAppSource = (v) => isObject(v) && Object.keys(v).length === 1 && isObject(v["app"]) && Object.keys(v["app"]).length === 2 && typeof v["app"]["client"] === "string" && APP_CLIENT.test(v["app"]["client"]) && isSecret(v["app"]["key"]);
const isNotifyCommand = (v) => isStrings(v) && v[0]?.startsWith("/") === true;
const isNotifyProviders = (v) => Array.isArray(v) && v.every((p) => typeof p === "string" && EXTENSION_PROVIDER.test(p)) && new Set(v).size === v.length;
const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const WORKFLOW_FILE = /^[A-Za-z0-9_][A-Za-z0-9._-]*\.ya?ml$/;
const LABEL = /^(?![\s-])(?!.*\s$)[^,\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,50}$/u;
const LABEL_RULE = "must be a label name of 1 to 50 characters, without a comma, a control character, a leading - or a space at either end";
const sharedLabels = (labels) => LABEL_ROLES.flatMap((a, i) => LABEL_ROLES.slice(i + 1).flatMap((b) => {
  const [x, y] = [labels[a], labels[b]];
  return typeof x === "string" && typeof y === "string" && x.toLowerCase() === y.toLowerCase() ? [`${a} and ${b}`] : [];
}));
const SIZES = ["S", "M"];
class Refused extends Error {
  file;
  constructor(message, file) {
    super(message);
    this.file = file;
  }
}
const userFile = (env) => join(userFolder(env), "cedarloom.json");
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
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const MODEL_SERVER_ID = /^(?!colab$)[a-z0-9][a-z0-9_-]{0,63}$/;
const entries = (o) => Object.entries(o).filter(([k]) => !k.startsWith("//"));
const shown = (key) => key.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?");
function unknownKeys(value, path, allowed, ignored) {
  if (!isObject(value)) return [`${path}: must be an object`];
  const unknown = entries(value).filter(([k]) => !allowed.includes(k)).map(([k]) => `${path}.${shown(k)}`);
  if (ignored) {
    for (const at of unknown) ignored.push(at);
    return [];
  }
  return unknown.map((at) => `${at}: unknown key, expected one of ${allowed.join(", ")}`);
}
const isGrade = (v) => GRADES.includes(v);
const isSpec = (v) => isObject(v) && "grade" in v;
const isGraded = (v) => isGrade(v) || isSpec(v);
const gradeOf = (v) => isGrade(v) ? v : v.grade;
const rangeOf = (v) => {
  if (isGrade(v)) return void 0;
  const [low = "", high = low] = [v.effort].flat();
  return { low, high };
};
const GRADE_RULE = `a grade (${GRADES.join(", ")})`;
function specErrors(value, path) {
  if (isGrade(value)) return [];
  const bad = unknownKeys(value, path, ["grade", "effort"]);
  if (bad.length) return bad;
  const { grade, effort } = value;
  const found = isGrade(grade) ? [] : [`${path}.grade: must be one of ${GRADES.join(", ")}`];
  const named2 = (e) => EFFORTS.includes(e);
  if (!Array.isArray(effort)) return named2(effort) ? found : [...found, `${path}.effort: must be one of ${EFFORTS.join(", ")}, or a range [low, high] of them`];
  if (effort.length !== 2 || !effort.every(named2)) return [...found, `${path}.effort: a range is [low, high], each one of ${EFFORTS.join(", ")}`];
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
  const bad = unknownKeys(entry, at, [...row ? [] : ["agent"], "model", ...agent2 === "antigravity" ? [] : ["effort"]], ignored);
  if (bad.length) return bad;
  const { model, effort } = entry;
  if (agent2 === "claude") return [
    ...MODELS.includes(model) ? [] : [`${at}.model: must be one of ${MODELS.join(", ")}`],
    ...EFFORTS.includes(effort) ? [] : [`${at}.effort: must be one of ${EFFORTS.join(", ")}`]
  ];
  if (agent2 === "opencode") return [
    ...typeof model === "string" && OPENCODE_MODEL.test(model) ? [] : [`${at}.model: must be provider/model of letters, digits, ., _, :, - and /`],
    ...effort === void 0 || typeof effort === "string" && VENDOR_MODEL.test(effort) && !LOW.test(effort) ? [] : [`${at}.effort: must be a variant name of letters, digits, ., _, : and -, not below medium`]
  ];
  const found = typeof model === "string" && VENDOR_MODEL.test(model) ? [] : [`${at}.model: must be a model name of letters, digits, ., _, : and -`];
  if (agent2 === "antigravity" && typeof model === "string" && LOW.test(model)) found.push(`${at}.model: names an effort below medium`);
  if (agent2 === "codex" && !CODEX_EFFORTS.includes(effort)) found.push(`${at}.effort: must be one of ${CODEX_EFFORTS.join(", ")}`);
  return found;
}
function sizeErrors(size, bench, at) {
  if (size === void 0) return bench === void 0 ? [] : [`${at}.bench: cites the bench run of a size's candidate, set size`];
  return [
    ...SIZES.includes(size) ? [] : [`${at}.size: must be one of ${SIZES.join(", ")}`],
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
    const unknown = refusal("agent", agent2);
    if (unknown) {
      found.push(`${at}.${unknown}`);
      continue;
    }
    if (inProject && agent2 !== "claude") {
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
  const unknown = refusal("agent", agent2);
  if (unknown) return [`${path}.${unknown}`];
  if (inProject && agent2 !== "claude") return [`${path}.agent: a project config names Claude candidates only, set it in the user or local config`];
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
function modelErrors(models, path, inProject = false, ignored) {
  const found = unknownKeys(models, path, [...ROLES], ignored);
  if (!isObject(models)) return found;
  if (models["review"] !== void 0) found.push(...riskRoleErrors(models["review"], `${path}.review`, ignored, (e, at) => reviewErrors(e, at, inProject, ignored)));
  if (models["build"] !== void 0) found.push(...riskRoleErrors(models["build"], `${path}.build`, ignored, (e, at) => isGraded(e) ? specErrors(e, at) : candidateErrors(e, at, inProject, ignored, true, true)));
  if (models["verify"] !== void 0) found.push(...riskRoleErrors(models["verify"], `${path}.verify`, ignored, (e, at) => isGraded(e) ? specErrors(e, at) : candidateErrors(e, at, inProject, ignored, true, false)));
  for (const role of LIST_ROLES.filter((r) => r !== "build")) if (models[role] !== void 0) found.push(...isGraded(models[role]) ? specErrors(models[role], `${path}.${role}`) : candidateErrors(models[role], `${path}.${role}`, inProject, ignored, true, false));
  if (models["fableFallback"] !== void 0) {
    if (inProject) found.push(`${path}.fableFallback: a project config may not set it, as it spends this machine's usage; set it in the user or local config`);
    else if (models["fableFallback"] !== "wait") found.push(...singleCandidateErrors(models["fableFallback"], `${path}.fableFallback`, false, ignored));
  }
  if (inProject) {
    for (const role of MONITOR_ROLES) if (models[role] !== void 0) found.push(`${path}.${role}: a project config may not set it, as it spends this machine's usage; set it in the user or local config`);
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
      if (agent2 === "opencode") return openErrors(row, at);
      if (agent2 === "antigravity") {
        if (!Array.isArray(row) || !row.length) return [`${at}: must be a non-empty list of models { model }`];
        return row.flatMap((entry, i) => isObject(entry) ? modelOnAgent("antigravity", entry, `${at}[${i}]`, true) : [`${at}[${i}]: must be an object { model }`]);
      }
      if (!isObject(row)) return [`${at}: must be an object { model, effort }`];
      return modelOnAgent(agent2, row, at, true);
    });
  });
}
function agentsErrors(agents, path) {
  return Array.isArray(agents) && agents.every((h) => AGENTS.includes(h)) && new Set(agents).size === agents.length && agents.includes("claude") ? [] : [`${path}: must be a list of agents from ${AGENTS.join(", ")}, each once, claude among them`];
}
function gradeTable(defaults, user) {
  const table = structuredClone(defaults);
  for (const [agent2, rows] of entries(isObject(user) ? user : {})) table[agent2] = { ...table[agent2], ...rows };
  return table;
}
const rowsOf = (table, agent2, grade) => {
  const row = table[agent2]?.[grade];
  return row === void 0 ? [] : Array.isArray(row) ? row : [row];
};
const graded = (grade, agents, table) => agents.flatMap((agent2) => agent2 === "opencode" ? [] : rowsOf(table, agent2, grade).map((row) => ({ ...row, agent: agent2 })));
function rowsOn(table, agent2, grade, routes) {
  if (agent2 !== "opencode") return rowsOf(table, agent2, grade).map((row) => ({ ...row, agent: agent2 }));
  const rows = table.opencode?.[grade] ?? [];
  if (!rows.length) return [];
  const found = routes(rows.map((r) => r.model));
  const model = rows.map((r) => found[r.model]).find((m) => typeof m === "string");
  return model ? [{ agent: agent2, model }] : [];
}
function candidatesOf(models, path) {
  const section = models;
  const out = [];
  const pushList = (at, list) => {
    if (Array.isArray(list)) for (const [i, c] of list.entries()) out.push([`${at}[${i}]`, c]);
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
function listedModels(name, env, timeoutMs = 15e3) {
  const provider = agent(name);
  const file = provider.models && program(provider.program, env["PATH"] ?? "");
  if (!file) return void 0;
  try {
    const parsed = JSON.parse(execFileSync(process.execPath, [AGENT_RUN, "models", name, file], { env, cwd: homedir(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: timeoutMs, killSignal: "SIGKILL", windowsHide: true }));
    return Array.isArray(parsed) && parsed.length > 0 && parsed.every((m) => typeof m === "string" && m.length > 0) ? parsed : void 0;
  } catch {
    return void 0;
  }
}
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
    found.push(...value(entry, at));
  }
  return found;
}
const isStrings = (v) => Array.isArray(v) && v.every((s) => typeof s === "string" && s.length > 0);
const once = (list) => new Set(list.map((s) => s.toLowerCase())).size === list.length;
const PATH = /^(?!\/)(?!(?:.*\/)?\.{1,2}(?:\/|$))(?!.*\/\/)[^*?\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u;
const isPaths = (v) => isStrings(v) && v.every((p) => PATH.test(p));
const PATHS = "must be a list of paths from the repository root, without a leading / or ./, . or .. segments or wildcards";
const isWhole = (v, [min, max]) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const wholeRule = ([min, max]) => `must be a whole number from ${min} to ${max}`;
const switchErrors = (value, path, inProject) => value === void 0 ? [] : typeof value !== "boolean" ? [`${path}: must be true or false`] : inProject && value ? [`${path}: a project config may only switch off; switch it on in the user or local config`] : [];
const ownerOnly = (value, path, inProject) => inProject && value !== void 0 ? [`${path}: set it in the user or local config`] : [];
function flowErrors(flow, path, layer, ignored) {
  const bad = unknownKeys(flow, path, ["gates", "followUps", "recheckShare", "points", "default", "select", "triggers", "batch"], ignored);
  if (bad.length || !isObject(flow)) return bad;
  const found = flow["followUps"] === void 0 || isWhole(flow["followUps"], RANGE.followUps) ? [] : [`${path}.followUps: ${wholeRule(RANGE.followUps)}`];
  const share = flow["recheckShare"];
  if (share !== void 0 && !(typeof share === "number" && share >= 0 && share <= 1)) found.push(`${path}.recheckShare: must be a number from 0 to 1`);
  const template = flow["default"];
  if (layer === "project") found.push(...ownerOnly(template, `${path}.default`, true));
  else if (template !== void 0 && (typeof template !== "string" || !BUILTIN_TEMPLATES.includes(template))) found.push(`${path}.default: must be a shipped flow template: ${BUILTIN_TEMPLATES.join(", ")}`);
  found.push(...batchErrors(flow["batch"], `${path}.batch`, layer, ignored));
  if (flow["points"] !== void 0) found.push(...pointsErrors(flow["points"], `${path}.points`, layer, ignored));
  found.push(...mergeSelectRules([], flow["select"], layer, (v, at, allowed) => unknownKeys(v, at, allowed, ignored), `${path}.select`).errors);
  if (flow["triggers"] !== void 0 && !isObject(flow["triggers"])) found.push(`${path}.triggers: must be an object`);
  const gates = flow["gates"];
  if (gates === void 0) return found;
  const badGates = unknownKeys(gates, `${path}.gates`, [...RISKS], ignored);
  if (badGates.length || !isObject(gates)) return [...found, ...badGates];
  for (const risk of RISKS.filter((r) => gates[r] !== void 0)) {
    const gate = gates[risk];
    const at = `${path}.gates.${risk}`;
    const badGate = unknownKeys(gate, at, GATE_FIELDS, ignored);
    if (badGate.length || !isObject(gate)) {
      found.push(...badGate);
      continue;
    }
    for (const key of ["review", "fixRounds"]) if (gate[key] !== void 0 && !isWhole(gate[key], RANGE[key])) found.push(`${at}.${key}: ${wholeRule(RANGE[key])}`);
    for (const key of ["spec", "securityReview"]) if (gate[key] !== void 0 && typeof gate[key] !== "boolean") found.push(`${at}.${key}: must be true or false`);
    found.push(...oneOf(gate["recheck"], RECHECKS, `${at}.recheck`));
  }
  return found;
}
function batchErrors(batch, path, layer, ignored) {
  if (batch === void 0) return [];
  if (layer === "project") return ownerOnly(batch, path, true);
  const bad = unknownKeys(batch, path, ["enabled", "flow", "issues", "softFiles", "hardFiles"], ignored);
  if (bad.length || !isObject(batch)) return bad;
  const found = [];
  if (batch["enabled"] !== void 0 && typeof batch["enabled"] !== "boolean") found.push(`${path}.enabled: must be true or false`);
  if (batch["issues"] !== void 0 && !isWhole(batch["issues"], RANGE.batchIssues)) found.push(`${path}.issues: ${wholeRule(RANGE.batchIssues)}`);
  for (const key of ["softFiles", "hardFiles"]) if (batch[key] !== void 0 && !isWhole(batch[key], RANGE.batchFiles)) found.push(`${path}.${key}: ${wholeRule(RANGE.batchFiles)}`);
  if (isWhole(batch["softFiles"], RANGE.batchFiles) && isWhole(batch["hardFiles"], RANGE.batchFiles) && batch["softFiles"] > batch["hardFiles"]) found.push(`${path}.softFiles: must not be more than hardFiles`);
  const id = (v) => typeof v === "string" && TEMPLATE_ID.test(v);
  const flow = batch["flow"];
  if (isObject(flow)) {
    found.push(...unknownKeys(flow, `${path}.flow`, [...BATCH_RISKS], ignored));
    for (const r of BATCH_RISKS) if (flow[r] !== void 0 && !id(flow[r])) found.push(`${path}.flow.${r}: must be a flow id, as builtin/build`);
  } else if (flow !== void 0 && !id(flow)) found.push(`${path}.flow: must be a flow id, as builtin/build, or an object with one for routine and elevated`);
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
    ...Array.isArray(run) && typeof run[0] === "string" && PROGRAM.test(run[0]) && run.every((a) => typeof a === "string") ? [] : [`${at}.run: must be a list of strings, the first a program's name on PATH`],
    ...files === void 0 || isStrings(files) && files.length > 0 ? [] : [`${at}.files: must be a non-empty list of git pathspecs`]
  ];
}
const CONTAINER_LENGTH = 500;
const containerLine = (v) => typeof v === "string" && v.length <= CONTAINER_LENGTH && COMMAND.test(v);
const CONTAINER_RULE = `a command line of 1 to ${CONTAINER_LENGTH} characters, not only spaces, without a control character`;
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
  return { ready: { before: steps("ready", "before") }, gate: { before }, followUp: { conflict: conflict ? { steps: conflict.steps.map(({ container }) => ({ container })), gate: { container: conflict.gate.container }, layer: "project" } : null, redCi: steps("followUp", "redCi") }, merge: { before: merge }, review: { before: steps("review", "before"), findings: steps("review", "findings") }, pr: { before: steps("pr", "before") } };
}
function settingErrors(section, prefix, layer, ignored) {
  const found = [];
  const features = section["features"];
  if (features !== void 0) {
    const bad = unknownKeys(features, `${prefix}features`, [...Object.keys(FEATURES), "improve"], ignored);
    if (bad.length || !isObject(features)) found.push(...bad);
    else for (const [key, on] of entries(features).filter(([k]) => Object.hasOwn(FEATURES, k))) {
      if (typeof on !== "boolean") found.push(`${prefix}features.${key}: must be true or false`);
      else if (layer !== "user" && "userOnly" in FEATURES[key]) found.push(`${prefix}features.${key}: only the user config may set it, as it files issues from this machine`);
      else if (layer === "project" && FEATURES[key].model) found.push(`features.${key}: a project config may not set it, as it spends this machine's usage; set it in the user or local config`);
      else if (layer === "project" && !on) found.push(`features.${key}: a project config may only turn a feature on; turn it off in the user or local config`);
    }
  }
  if (section["mode"] !== void 0 && !MODES.includes(section["mode"])) found.push(`${prefix}mode: must be one of ${MODES.join(", ")}`);
  if (section["merge"] !== void 0 && typeof section["merge"] !== "boolean") found.push(`${prefix}merge: must be true or false`);
  if (section["reviewSpecs"] !== void 0 && (typeof section["reviewSpecs"] !== "string" || !PATH.test(section["reviewSpecs"]))) found.push(`${prefix}reviewSpecs: expected a repository-relative folder`);
  const decisions = section["decisions"];
  if (decisions !== void 0) {
    const bad = unknownKeys(decisions, `${prefix}decisions`, ["target"], ignored);
    if (bad.length || !isObject(decisions)) found.push(...bad);
    else found.push(...oneOf(decisions["target"], DECISION_TARGETS, `${prefix}decisions.target`));
  }
  if (section["sensitivePaths"] !== void 0 && !isPaths(section["sensitivePaths"])) found.push(`${prefix}sensitivePaths: ${PATHS}`);
  const owned = section["ownerPaths"];
  if (owned !== void 0) {
    const bad = unknownKeys(owned, `${prefix}ownerPaths`, [...OWNER_KIND_NAMES], ignored);
    if (bad.length || !isObject(owned)) found.push(...bad);
    else for (const [kind, lists] of entries(owned)) {
      const worse = unknownKeys(lists, `${prefix}ownerPaths.${kind}`, ["allow", "block"], ignored);
      if (worse.length || !isObject(lists)) {
        found.push(...worse);
        continue;
      }
      for (const [list, paths] of entries(lists)) if ((list === "allow" || list === "block") && !isPaths(paths)) found.push(`${prefix}ownerPaths.${kind}.${list}: ${PATHS}`);
      if (layer === "project" && lists["allow"] !== void 0) found.push(`ownerPaths.${kind}.allow: a project config may only add to the block list; set allow in the user or local config`);
    }
  }
  if (section["generated"] !== void 0 && !(isStrings(section["generated"]) && section["generated"].every((g) => GLOB.test(g)))) found.push(`${prefix}generated: must be a list of path globs from the repository root, such as **/*-snapshots/*.png, without a leading / or ./, a trailing / or . or .. segments`);
  if (section["trustedAuthors"] !== void 0 && !isStrings(section["trustedAuthors"])) found.push(`${prefix}trustedAuthors: must be a list of non-empty strings`);
  const dispatch = section["dispatchWorkflows"];
  if (dispatch !== void 0 && !(Array.isArray(dispatch) && dispatch.every((f) => typeof f === "string" && WORKFLOW_FILE.test(f)))) found.push(`${prefix}dispatchWorkflows: must be a list of workflow file names as snapshots.yml, without a folder`);
  const bots = section["reviewBots"];
  if (bots !== void 0) {
    const bad = unknownKeys(bots, `${prefix}reviewBots`, ["logins", "fix"], ignored);
    if (bad.length || !isObject(bots)) found.push(...bad);
    else {
      if (bots["logins"] !== void 0 && !isStrings(bots["logins"])) found.push(`${prefix}reviewBots.logins: must be a list of non-empty strings`);
      const fix = bots["fix"];
      if (fix !== void 0) {
        const badFix = unknownKeys(fix, `${prefix}reviewBots.fix`, [...RISKS], ignored);
        if (badFix.length || !isObject(fix)) found.push(...badFix);
        else for (const r of RISKS) if (fix[r] !== void 0 && typeof fix[r] !== "boolean") found.push(`${prefix}reviewBots.fix.${r}: must be true or false`);
      }
    }
  }
  if (section["flow"] !== void 0) found.push(...flowErrors(section["flow"], `${prefix}flow`, layer, ignored));
  const providers = section["providers"];
  if (providers !== void 0) {
    const bad = unknownKeys(providers, `${prefix}providers`, [...HOSTED, "issueMap"], ignored);
    if (bad.length || !isObject(providers)) found.push(...bad);
    else {
      for (const c of HOSTED) if (providers[c] !== void 0) {
        const why = refusal(c, providers[c]);
        if (why) found.push(`${prefix}providers.${why}`);
      }
      const map = providers["issueMap"];
      const tracker = (key, entry) => isObject(entry) && !unknownKeys(entry, `${prefix}providers.issueMap.${shown(key)}`, ["issues", "repo"], ignored).length && refusal("issues", entry["issues"]) === null && typeof entry["repo"] === "string" && REPO_NAME.test(entry["repo"]);
      if (map !== void 0 && !(isObject(map) && entries(map).every(([key, entry]) => TRACKER_KEY.test(key) && tracker(key, entry)) && once(entries(map).map(([, entry]) => entry.repo)) && !entries(map).some(([key]) => entries(map).some(([, entry]) => sameRepo(entry.repo, key))))) {
        found.push(`${prefix}providers.issueMap: must map tracker keys (a team or project key, as ENG, or a tracker path, as owner/repo) to { "issues": <issue provider>, "repo": <owner/repo> }, each repository once and never as a key; issues: one of ${names("issues").join(", ")}`);
      }
    }
  }
  if (section["resumeOnReply"] !== void 0 && typeof section["resumeOnReply"] !== "boolean") found.push(`${prefix}resumeOnReply: must be true or false`);
  if (section["stacks"] !== void 0 && typeof section["stacks"] !== "boolean") found.push(`${prefix}stacks: must be true or false`);
  const days = section["daysKept"];
  const inProject = layer === "project";
  const alerts = section["alerts"];
  if (alerts !== void 0) {
    const bad = unknownKeys(alerts, `${prefix}alerts`, ["enabled", "fix"], ignored);
    if (bad.length || !isObject(alerts)) found.push(...bad);
    else found.push(...switchErrors(alerts["enabled"], `${prefix}alerts.enabled`, inProject), ...switchErrors(alerts["fix"], `${prefix}alerts.fix`, inProject));
  }
  const labels = section["labels"];
  if (labels !== void 0 && !inProject) {
    const bad = unknownKeys(labels, `${prefix}labels`, LABEL_ROLES, ignored);
    if (bad.length || !isObject(labels)) found.push(...bad);
    else {
      for (const r of LABEL_ROLES) if (labels[r] !== void 0 && !(typeof labels[r] === "string" && LABEL.test(labels[r]))) found.push(`${prefix}labels.${r}: ${LABEL_RULE}`);
      for (const pair of sharedLabels(labels)) found.push(`${prefix}labels: ${pair} share a name: each role needs its own`);
    }
  }
  const scoring = section["scoring"];
  if (scoring !== void 0) {
    const bad = unknownKeys(scoring, `${prefix}scoring`, ["sample", "scorers", "auto"], ignored);
    if (bad.length || !isObject(scoring)) found.push(...bad);
    else {
      found.push(...ownerOnly(scoring["sample"], `${prefix}scoring.sample`, inProject));
      if (scoring["auto"] !== void 0 && layer !== "user") found.push(`${prefix}scoring.auto: only the user config sets it: the watcher reads it there`);
      else if (scoring["auto"] !== void 0 && typeof scoring["auto"] !== "boolean") found.push(`${prefix}scoring.auto: must be true or false`);
      if (scoring["sample"] !== void 0 && !isWhole(scoring["sample"], RANGE.sample)) found.push(`${prefix}scoring.sample: ${wholeRule(RANGE.sample)}`);
      const scorers = scoring["scorers"];
      if (scorers !== void 0 && !(isStrings(scorers) && scorers.length > 0 && once(scorers))) found.push(`${prefix}scoring.scorers: must be a non-empty list of scorer names, each once`);
    }
  }
  const bench = section["bench"];
  if (bench !== void 0 && !inProject) {
    const bad = unknownKeys(bench, `${prefix}bench`, ["suites", "k", "maxTokens", "auto", "retainTrials"]);
    if (bad.length || !isObject(bench)) found.push(...bad);
    else {
      const suites = bench["suites"];
      if (suites !== void 0 && !(Array.isArray(suites) && suites.length > 0 && suites.every((n) => typeof n === "string" && SUITE_NAME.test(n)) && new Set(suites).size === suites.length)) found.push(`${prefix}bench.suites: must be a non-empty list of suite names, each once, of letters, digits, - and _`);
      if (bench["k"] !== void 0 && !isWhole(bench["k"], RANGE.benchK)) found.push(`${prefix}bench.k: ${wholeRule(RANGE.benchK)}`);
      if (bench["maxTokens"] !== void 0 && !isWhole(bench["maxTokens"], RANGE.maxTokens)) found.push(`${prefix}bench.maxTokens: must be a whole number of tokens above 0`);
      if (bench["auto"] !== void 0 && layer !== "user") found.push(`${prefix}bench.auto: only the user config sets it: the watcher reads it there`);
      else if (bench["auto"] !== void 0 && typeof bench["auto"] !== "boolean") found.push(`${prefix}bench.auto: must be true or false`);
      if (bench["retainTrials"] !== void 0 && layer !== "user") found.push(`${prefix}bench.retainTrials: only the user config sets it: the bench stores worker transcripts there`);
      else if (bench["retainTrials"] !== void 0 && !isWhole(bench["retainTrials"], RANGE.retainTrials)) found.push(`${prefix}bench.retainTrials: ${wholeRule(RANGE.retainTrials)}`);
    }
  }
  if (days !== void 0 && !isWhole(days, RANGE.daysKept)) found.push(`${prefix}daysKept: ${wholeRule(RANGE.daysKept)}`);
  if (layer === "project") {
    for (const key of NOT_PROJECT) if (section[key] !== void 0) found.push(`${key}: ${USER_ONLY.includes(key) ? "user-only, set it in the user config" : "set it in the user or local config"}`);
  }
  return found;
}
function secretUrl(value) {
  if (typeof value !== "string" || /[?#\s\p{Cc}]/u.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && /[^/]/.test(url.pathname);
}
const limitErrors = (entry, path) => [
  ...entry["maxWorkers"] !== void 0 && !isWhole(entry["maxWorkers"], [1, MAX_WORKERS]) ? [`${path}.maxWorkers: must be a whole number from 1 to ${MAX_WORKERS}`] : [],
  ...entry["maxOpenPullRequests"] !== void 0 && !isWhole(entry["maxOpenPullRequests"], [1, MAX_OPEN]) ? [`${path}.maxOpenPullRequests: must be a whole number from 1 to ${MAX_OPEN}`] : []
];
const GLOB = /^(?!\/)(?!.*\/$)(?!(?:.*\/)?\.{1,2}(?:\/|$))(?!.*\/\/)[^\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u;
const AREA = /^[A-Za-z0-9][A-Za-z0-9_-]{0,49}$/;
function areaErrors(areas, path) {
  if (!isObject(areas)) return [`${path}: must be an object of areas, each a list of path globs`];
  return entries(areas).flatMap(([name, area]) => {
    const at = `${path}[${JSON.stringify(shown(name))}]`;
    if (!AREA.test(name) || name.toLowerCase() === SHARED) return [`${at}: must be a name of 1 to 50 letters, digits, - and _ that starts with a letter or digit, other than ${SHARED}, which holds the paths outside every area`];
    const bad = Array.isArray(area) ? [] : unknownKeys(area, at, ["paths", "maxWorkers", "maxOpenPullRequests"]);
    if (bad.length) return bad;
    const paths = Array.isArray(area) ? area : area["paths"];
    return [
      ...isStrings(paths) && paths.length && paths.every((g) => GLOB.test(g)) ? [] : [`${at}${Array.isArray(area) ? "" : ".paths"}: must be a list of path globs from the repository root, such as apps/web/**, without a leading / or ./, a trailing / or . or .. segments`],
      ...Array.isArray(area) ? [] : limitErrors(area, at)
    ];
  });
}
const oneOf = (value, list, path) => value !== void 0 && !list.includes(value) ? [`${path}: must be one of ${list.join(", ")}`] : [];
const askErrors = (value, path, named2 = []) => value === "never" ? [`${path}: "never" is set only as the user config's top-level needsHuman`] : value === "every" && !named2.includes(value) ? [`${path}: "every" is now "always"`] : oneOf(value, [...REPO_LEVELS, ...named2], path);
const ACTIONS = ["questions", "merge", "sensitivePaths", ...OWNER_KIND_NAMES, "closes", "removals", "cappedStop", "release", "dispatch", "dependencies", "configEdits", "ready", "plans"];
const GUARDED = ["removals", "release", "dispatch", "configEdits"];
const ANSWERS = ["allow", "notify", "ask"];
const MATCH_FIELDS = { dependencies: ["package"], configEdits: ["key"], dispatch: ["workflow"], release: ["tag", "provider", "branch", "label", "title"], ready: ["repo", "label"], plans: ["kind"] };
const SCOPED = Object.keys(MATCH_FIELDS);
const BUILT_IN = NEEDS_HUMAN;
const OPT_IN = ["release", "plans", ...OWNER_KIND_NAMES];
const presetRow = (level) => Object.fromEntries(RISKS.map((r, i) => [r, i >= rankOf(level) ? "ask" : "notify"]));
const rowOver = (base, set) => set === void 0 ? base : typeof set === "string" ? Object.fromEntries(RISKS.map((r) => [r, set])) : Object.fromEntries(RISKS.map((r) => [r, set[r] ?? base[r]]));
const ALLOW_ROW = rowOver(presetRow("never"), "allow");
const stricter = (a, b) => ANSWERS.indexOf(a) >= ANSWERS.indexOf(b) ? a : b;
const mergedRow = (level, levels, overrides, a) => overrides.reduce((r, layer) => rowOver(r, layer?.[a]), BUILT_IN.includes(level) ? presetRow(OPT_IN.includes(a) ? "always" : level) : rowOver(presetRow("always"), levels[level]?.[a]));
const disorder = (row, path) => RISKS.some((r, i) => i > 0 && ANSWERS.indexOf(row[r]) < ANSWERS.indexOf(row[RISKS[i - 1]])) ? `${path}: resolves to ${RISKS.map((r) => `${r} ${row[r]}`).join(", ")}, a higher risk class looser than a lower one; set the lower classes too` : null;
function contextsOf(doc) {
  const top = doc["needsHuman"];
  const watch = { owners: {}, repos: {}, ...doc["watch"] };
  const entries2 = [
    ...Object.keys(watch.repos).map((r) => [r, `watch.repos[${JSON.stringify(r)}]`]),
    ...Object.entries(watch.owners).flatMap(([login, o]) => [[`${login}/*`, `watch.owners[${JSON.stringify(login)}]`], ...Object.keys(o.repos ?? {}).map((r) => [r, `watch.owners[${JSON.stringify(login)}].repos[${JSON.stringify(r)}]`])])
  ];
  return [[top ?? "always", [["actions", doc["actions"]]]], ...entries2.map(([repo, path]) => {
    const [owner, own] = actionsOf(watch, repo);
    return [top ?? needsHumanOf(watch, repo), [["actions", doc["actions"]], [`watch.owners[${JSON.stringify(repo.split("/")[0])}].actions`, owner], [`${path}.actions`, own]]];
  })];
}
function rowOrderErrors(doc) {
  const levels = doc["levels"] ?? {};
  const found = /* @__PURE__ */ new Set();
  for (const [level, layers2] of [...Object.keys(levels).map((name) => [name, []]), ...contextsOf(doc)]) {
    for (const a of ACTIONS) {
      const by = layers2.findLast(([, l]) => l?.[a] !== void 0)?.[0] ?? `levels.${level}`;
      const error = disorder(mergedRow(level, levels, layers2.map(([, l]) => l), a), `${by}.${a}`);
      if (error) found.add(error);
    }
  }
  return [...found];
}
const same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([field, glob]) => b[field] === glob);
function scopeOf(a, layers2) {
  const rows = layers2.map((l) => l?.[a]).filter((r) => isObject(r));
  const allow = rows.findLast((r) => r.allow !== void 0)?.allow;
  const block = rows.flatMap((r) => r.block ?? []);
  return { allow: allow === void 0 ? [] : [allow], block: block.filter((e, i) => block.findIndex((o) => same(o, e)) === i) };
}
const everywhere = (doc, a, current) => {
  const scopes = [current, ...contextsOf(doc).map(([level, layers2]) => scopeOf(a, [(doc["levels"] ?? {})[level], ...layers2.map(([, l]) => l)]))];
  const block = scopes.flatMap((s) => s.block);
  return { allow: scopes.flatMap((s) => s.allow), block: block.filter((e, i) => block.findIndex((o) => same(o, e)) === i) };
};
const CASE_BLIND = ["repo", "label", "provider"];
const hit = (field, glob, value) => CASE_BLIND.includes(field) ? globMatcher(glob.toLowerCase())(value.toLowerCase()) : globMatcher(glob)(value);
const matches = (entry, thing, unread) => Object.entries(entry).every(([field, glob]) => {
  const value = thing[field];
  return value === void 0 ? false : value === null ? unread : [value].flat().some((v) => hit(field, glob, v));
});
function inScope(scope, value, nested = false) {
  if (value === void 0) return !scope.allow.length && !scope.block.length;
  if (typeof value === "object") return !scope.block.some((e) => matches(e, value, true)) && scope.allow.every((list) => list.some((e) => matches(e, value, false)));
  const glob = (e) => Object.values(e)[0];
  const parts = value.split(".");
  const keys = nested ? parts.map((_, i) => parts.slice(0, i + 1).join(".")) : [value];
  const hits = (e) => keys.some((k) => globMatcher(glob(e))(k));
  const below = (e) => {
    const g = glob(e);
    const head = g.split(/[*?]/)[0];
    return nested && (head.startsWith(`${value}.`) || head !== g && `${value}.`.startsWith(head));
  };
  return !scope.block.some((e) => hits(e) || below(e)) && scope.allow.every((list) => list.some(hits));
}
const passesEverywhere = (doc, action) => contextsOf(doc).every(([level, layers2]) => mergedRow(level, doc["levels"] ?? {}, layers2.map(([, l]) => l), action).critical !== "ask");
function answersOf(level, levels, overrides, tighten = {}) {
  return Object.fromEntries(ACTIONS.map((a) => {
    const row = mergedRow(level, levels, overrides, a);
    const floor = tighten.needsHuman === void 0 ? ALLOW_ROW : presetRow(tighten.needsHuman);
    const own = rowOver(ALLOW_ROW, tighten.actions?.[a]);
    let below = "allow";
    return [a, Object.fromEntries(RISKS.map((r) => [r, below = stricter(stricter(stricter(row[r], floor[r]), own[r]), below)]))];
  }));
}
const rowLevel = (row) => {
  const from = RISKS.findIndex((r) => row[r] === "ask");
  return NEEDS_HUMAN[from < 0 ? RISKS.length : from];
};
const levelFor = (answers, action) => rowLevel(answers[action]);
const levelAt = (level, risk) => rankOf(level) <= RISKS.indexOf(risk) ? "always" : level;
const shapeOf = (a) => `{ ${MATCH_FIELDS[a].map((f) => `"${f}": "<glob>"`).join(", ")} }${MATCH_FIELDS[a].length > 1 ? " of one or more of these fields" : ""}`;
const listErrors = (value, path, a) => Array.isArray(value) && value.every((e) => isObject(e) && Object.keys(e).length > 0 && Object.entries(e).every(([field, glob]) => MATCH_FIELDS[a].includes(field) && typeof glob === "string" && glob !== "" && (a !== "dispatch" && a !== "plans" || glob === glob.toLowerCase())) && (a !== "release" || !("tag" in e) || Object.keys(e).length === 1)) ? [] : [`${path}: must be a list of objects ${shapeOf(a)}${a === "dispatch" || a === "plans" ? ", each glob in lower case" : ""}${a === "release" ? ", an entry of tag naming no other field" : ""}`];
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
const actionsErrors = (value, path, project = false) => {
  if (value === void 0) return [];
  const bad = unknownKeys(value, path, [...ACTIONS]);
  return bad.length || !isObject(value) ? bad : entries(value).flatMap(([a, row]) => rowErrors(row, `${path}.${a}`, a, project));
};
const levelsErrors = (value) => {
  if (value === void 0) return [];
  if (!isObject(value)) return ["levels: must be an object of level names to their actions"];
  return entries(value).flatMap(([name, table]) => BUILT_IN.includes(name) || !/^[a-z][A-Za-z0-9-]{0,31}$/.test(name) ? [`levels[${JSON.stringify(shown(name))}]: must be a name of letters, digits and - that starts with a lowercase letter and is not ${BUILT_IN.join(", ")}`] : actionsErrors(table, `levels.${name}`));
};
function sandboxSessionWhy(sandbox, session, platform = process.platform) {
  const name = session ?? "plain";
  if (sandbox === "none" || name === "plain") return null;
  if (name === "terminal" && sandbox === "srt") return platform === "linux" ? null : `srt holds a terminal session's worker on Linux only, as on ${platform} it would reach every terminal of the user: use session plain for a sandboxed worker there`;
  return `${sandbox} runs the plain session provider's workers only${name === "terminal" ? ", and the terminal one's under srt on Linux" : ""}`;
}
function watchEntryErrors(entry, path, allowed, named2, sandbox) {
  const bad = unknownKeys(entry, path, allowed);
  if (bad.length || !isObject(entry)) return bad;
  const sessionWhy = entry["session"] === void 0 ? null : refusal("session", entry["session"]);
  const why = !sessionWhy && sandbox !== void 0 && entry["session"] !== void 0 ? sandboxSessionWhy(sandbox, String(entry["session"])) : null;
  const sandboxWhy = why ? `sandbox: ${why}, and ${path}.session is ${shown(String(entry["session"]))}` : null;
  return [
    ...oneOf(entry["priority"], PRIORITY, `${path}.priority`),
    ...askErrors(entry["needsHuman"], `${path}.needsHuman`, named2),
    ...actionsErrors(entry["actions"], `${path}.actions`),
    ...entry["enabled"] !== void 0 && typeof entry["enabled"] !== "boolean" ? [`${path}.enabled: must be true or false`] : [],
    ...sessionWhy ? [`${path}.${sessionWhy}`] : [],
    ...sandboxWhy ? [sandboxWhy] : [],
    ...limitErrors(entry, path),
    ...entry["path"] !== void 0 && !(typeof entry["path"] === "string" && isAbsolute(entry["path"])) ? [`${path}.path: must be the absolute path of the repository's clone`] : [],
    ...entry["areas"] !== void 0 ? areaErrors(entry["areas"], `${path}.areas`) : []
  ];
}
function userErrors(doc) {
  if (!isObject(doc)) return ["must be a JSON object"];
  const found = entries(doc).filter(([k]) => !USER_KEYS.includes(k)).map(([k]) => `${shown(k)}: unknown key, expected one of ${USER_KEYS.join(", ")}`);
  if (doc["models"] !== void 0) found.push(...modelErrors(doc["models"], "models"));
  if (doc["grades"] !== void 0) found.push(...gradeErrors(doc["grades"], "grades"));
  if (doc["agents"] !== void 0) found.push(...agentsErrors(doc["agents"], "agents"));
  found.push(...settingErrors(doc, "", "user"));
  if (doc["rules"] !== void 0) found.push(...rulesErrors(doc["rules"]));
  const monitor = doc["monitor"];
  if (monitor !== void 0) {
    const bad = unknownKeys(monitor, "monitor", ["folder", ...Object.keys(MONITOR)]);
    if (bad.length || !isObject(monitor)) found.push(...bad);
    else for (const key of Object.keys(MONITOR)) if (monitor[key] !== void 0 && typeof monitor[key] !== "boolean") found.push(`monitor.${key}: must be true or false`);
  }
  const kaizen = doc["kaizen"];
  if (kaizen !== void 0) {
    const bad = unknownKeys(kaizen, "kaizen", ["unusedFenceDays"]);
    if (bad.length || !isObject(kaizen)) found.push(...bad);
    else if (kaizen["unusedFenceDays"] !== void 0 && !isWhole(kaizen["unusedFenceDays"], RANGE.unusedFenceDays)) found.push(`kaizen.unusedFenceDays: ${wholeRule(RANGE.unusedFenceDays)}`);
  }
  if (doc["pluginAgent"] !== void 0 && !PLUGIN_AGENTS.includes(doc["pluginAgent"])) found.push(`pluginAgent: must be one of ${PLUGIN_AGENTS.join(", ")}`);
  const accounts = doc["accounts"];
  if (accounts !== void 0) {
    const badAgents = unknownKeys(accounts, "accounts", [...AGENTS]);
    found.push(...badAgents);
    for (const [agent2, provider] of badAgents.length ? [] : entries(accounts)) {
      const allowed = AGENT_ACCOUNTS_PROVIDERS[agent2];
      if (typeof provider !== "string" || !(allowed.includes(provider) || EXTENSION_PROVIDER.test(provider))) found.push(`accounts.${agent2}: must be one of ${allowed.join(", ")}, or an accounts provider of an approved extension, <extension id>/<provider>`);
    }
  }
  const usage = doc["usage"];
  if (usage !== void 0) {
    const bad = unknownKeys(usage, "usage", ["lines"]);
    const lines = isObject(usage) ? usage["lines"] : void 0;
    if (bad.length || lines === void 0) found.push(...bad);
    else {
      const badAgents = unknownKeys(lines, "usage.lines", [...AGENTS]);
      found.push(...badAgents);
      for (const [agent2, entry] of badAgents.length ? [] : entries(lines)) {
        const badLines = unknownKeys(entry, `usage.lines.${agent2}`, ["fiveHour", "weekly"]);
        found.push(...badLines);
        if (!badLines.length) {
          for (const [key, pct] of entries(entry)) if (!(typeof pct === "number" && pct >= RANGE.usageLine[0] && pct <= RANGE.usageLine[1])) found.push(`usage.lines.${agent2}.${key}: must be a percent from ${RANGE.usageLine[0]} to ${RANGE.usageLine[1]}`);
        }
      }
    }
  }
  const caps = doc["caps"];
  if (caps !== void 0) {
    const bad = unknownKeys(caps, "caps", [...METRICS, "waits", "progress"]);
    if (bad.length || !isObject(caps)) found.push(...bad);
    else {
      for (const key of [...METRICS, "progress"]) if (caps[key] !== void 0 && typeof caps[key] !== "boolean") found.push(`caps.${key}: must be true or false`);
      if (caps["waits"] !== void 0 && caps["waits"] !== false && !isWhole(caps["waits"], RANGE.hours)) found.push(`caps.waits: must be false or a whole number of hours from ${RANGE.hours[0]} to ${RANGE.hours[1]}`);
    }
  }
  const max = doc["maxWorkers"];
  if (max !== void 0 && max !== "auto" && !(typeof max === "number" && Number.isInteger(max) && max >= 1 && max <= MAX_WORKERS)) found.push(`maxWorkers: must be "auto" or a whole number from 1 to ${MAX_WORKERS}`);
  if (doc["maxOpenPullRequests"] !== void 0 && !isWhole(doc["maxOpenPullRequests"], [1, MAX_OPEN])) found.push(`maxOpenPullRequests: must be a whole number from 1 to ${MAX_OPEN}`);
  if (doc["maxNeedsOwner"] !== void 0 && !isWhole(doc["maxNeedsOwner"], [1, MAX_OPEN])) found.push(`maxNeedsOwner: must be a whole number from 1 to ${MAX_OPEN}`);
  const hours = doc["mergeHours"];
  if (hours !== void 0 && !(typeof hours === "string" && HOURS.test(hours) && hours.slice(0, 5) !== hours.slice(6))) found.push("mergeHours: must be a window of local time as HH:MM-HH:MM, its start and end different");
  const mode = doc["workerPermissionMode"];
  if (mode !== void 0 && !WORKER_MODES.includes(mode)) found.push(`workerPermissionMode: must be one of ${WORKER_MODES.join(", ")}`);
  const workers = doc["workers"];
  if (workers !== void 0) {
    const bad = unknownKeys(workers, "workers", ["tokens", ...SECRETS]);
    if (bad.length || !isObject(workers)) found.push(...bad);
    else {
      for (const key of SECRETS) if (workers[key] !== void 0 && !isSecret(workers[key])) found.push(`workers.${key}: ${SECRET_RULE}`);
      const tokens = workers["tokens"];
      if (tokens !== void 0) {
        const badTokens = unknownKeys(tokens, "workers.tokens", TOKEN_PROVIDERS);
        if (badTokens.length || !isObject(tokens)) found.push(...badTokens);
        else for (const [name, source] of entries(tokens)) if (!(isSecret(source) || name === "github" && isAppSource(source))) found.push(`workers.tokens.${name}: ${name === "github" ? GITHUB_TOKEN_RULE : SECRET_RULE}`);
      }
    }
  }
  const session = doc["session"];
  const unknownSession = session === void 0 ? null : refusal("session", session);
  if (unknownSession) found.push(unknownSession);
  const box = doc["sandbox"];
  const unknownBox = box === void 0 ? null : refusal("sandbox", box);
  if (unknownBox) found.push(unknownBox);
  else if (box !== void 0 && box !== "none") {
    const why = sandboxSessionWhy(box, session === void 0 ? void 0 : String(session));
    if (why) found.push(`sandbox: ${why}, and session is ${shown(String(session))}`);
    if (box === "srt" && process.platform !== "darwin" && process.platform !== "linux") found.push(`sandbox: srt runs workers on macOS and Linux only, and this machine runs ${process.platform}`);
  }
  const domains = doc["sandboxDomains"];
  if (domains !== void 0 && !(Array.isArray(domains) && domains.length > 0 && domains.every((d) => typeof d === "string" && HOST_NAME.test(d)))) found.push("sandboxDomains: must be a non-empty list of host names, as api.example.com or *.example.com, with no scheme, port or path; leave it out for the open network");
  else if (domains !== void 0 && box !== "srt") found.push('sandboxDomains: only a worker with sandbox "srt" is held to these hosts; set sandbox to "srt" or remove the list');
  const network = doc["sandboxNetwork"];
  if (network !== void 0 && !(typeof network === "string" && NETWORK.test(network))) found.push("sandboxNetwork: must be the name of an engine network, as none, of letters, digits, ., _ and -");
  else if (network !== void 0 && !CONTAINER_SANDBOXES.includes(box)) found.push(`sandboxNetwork: only a worker in a container sandbox (${CONTAINER_SANDBOXES.join(", ")}) joins this network; set sandbox to one or remove the key`);
  if (doc["terminalCommand"] !== void 0 && !(isStrings(doc["terminalCommand"]) && doc["terminalCommand"].length > 0)) found.push("terminalCommand: must be a list of non-empty strings, the program first");
  if (doc["worktreesBesideClone"] !== void 0 && typeof doc["worktreesBesideClone"] !== "boolean") found.push("worktreesBesideClone: must be true or false");
  found.push(...levelsErrors(doc["levels"]), ...actionsErrors(doc["actions"], "actions"));
  const named2 = isObject(doc["levels"]) ? Object.keys(doc["levels"]) : [];
  if (doc["needsHuman"] !== void 0 && doc["needsHuman"] !== "never" && !named2.includes(doc["needsHuman"])) found.push(`needsHuman: the user config takes only "never" or a level of levels here; set a repository's level on its watch entry`);
  for (const key of ["scheduleHours", "sessionHours"]) {
    const hours2 = doc[key];
    if (hours2 !== void 0 && !isWhole(hours2, RANGE.hours)) found.push(`${key}: ${wholeRule(RANGE.hours)}`);
  }
  const app = doc["app"];
  if (app !== void 0) {
    const bad = unknownKeys(app, "app", APP_KEYS);
    if (bad.length || !isObject(app)) found.push(...bad);
    else for (const key of APP_KEYS) if (app[key] !== void 0 && !isWhole(app[key], RANGE.positive)) found.push(`app.${key}: must be a whole number of 1 or more`);
  }
  if (doc["containerEngine"] !== void 0 && !CONTAINER_SANDBOXES.includes(doc["containerEngine"])) found.push(`containerEngine: must be ${CONTAINER_SANDBOXES.map((e) => `"${e}"`).join(" or ")}, the engines the machine checks know`);
  const servers = doc["modelServers"];
  if (servers !== void 0) {
    if (!isObject(servers)) found.push("modelServers: must map an OpenCode provider id to a model server of an approved extension, <extension id>/<provider>");
    else for (const [id, ref] of entries(servers)) {
      if (!MODEL_SERVER_ID.test(id)) found.push(`modelServers: ${escaped(id.slice(0, 80))} is no OpenCode provider id, or names colab, whose server is built in`);
      else if (!isExtensionProvider(ref)) found.push(`modelServers.${id}: must be a model server of an approved extension, <extension id>/<provider>`);
    }
  }
  const notify = doc["notify"];
  if (notify !== void 0) {
    const bad = unknownKeys(notify, "notify", ["ntfy", "heartbeat", "command", "providers"]);
    if (bad.length || !isObject(notify)) found.push(...bad);
    else {
      if (notify["ntfy"] !== void 0 && !secretUrl(notify["ntfy"])) found.push("notify.ntfy: must be the https URL of an ntfy topic, as https://ntfy.sh/<topic>");
      if (notify["heartbeat"] !== void 0 && !secretUrl(notify["heartbeat"])) found.push("notify.heartbeat: must be the https ping URL of a heartbeat check, as https://hc-ping.com/<uuid>");
      if (notify["command"] !== void 0 && !isNotifyCommand(notify["command"])) found.push("notify.command: must be a list of non-empty strings, the absolute path of the program first");
      if (notify["providers"] !== void 0 && !isNotifyProviders(notify["providers"])) found.push("notify.providers: must be a list of <extension id>/<provider>, each once");
    }
  }
  const watch = doc["watch"];
  if (watch !== void 0) {
    const bad = unknownKeys(watch, "watch", ["owners", "repos", "paused", "cleanupTime", "logLevel", "logDays"]);
    if (bad.length || !isObject(watch)) found.push(...bad);
    else {
      if (watch["cleanupTime"] !== void 0 && !(typeof watch["cleanupTime"] === "string" && TIME_OF_DAY.test(watch["cleanupTime"]))) found.push("watch.cleanupTime: must be a time of day as HH:MM, 00:00 to 23:59");
      if (watch["logLevel"] !== void 0 && !LEVELS.includes(watch["logLevel"])) found.push(`watch.logLevel: must be one of ${LEVELS.join(", ")}`);
      const days = watch["logDays"];
      if (days !== void 0 && !isWhole(days, RANGE.logDays)) found.push(`watch.logDays: ${wholeRule(RANGE.logDays)}`);
      const owners = /* @__PURE__ */ new Set();
      const activeBox = unknownBox ? void 0 : typeof box === "string" ? box : void 0;
      const repoEntries = (repos, at, owner) => repoKeyErrors(repos, at, (entry, where) => watchEntryErrors(entry, where, ["path", "priority", "needsHuman", "actions", "enabled", "session", "maxWorkers", "maxOpenPullRequests", "areas"], named2, activeBox)).concat(isObject(repos) ? entries(repos).flatMap(([name]) => owner === void 0 || name.toLowerCase().startsWith(`${owner.toLowerCase()}/`) ? [] : [`${at}[${JSON.stringify(shown(name))}]: not a repository of ${shown(owner)}`]) : []);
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
        found.push(...watchEntryErrors(entry, at, ["priority", "needsHuman", "actions", "enabled", "session", "maxWorkers", "maxOpenPullRequests", "repos"], named2, activeBox));
        if (isObject(entry) && entry["repos"] !== void 0) found.push(...repoEntries(entry["repos"], `${at}.repos`, login));
      }
      if (watch["repos"] !== void 0) {
        found.push(...repoEntries(watch["repos"], "watch.repos"));
        for (const [name] of isObject(watch["repos"]) ? entries(watch["repos"]) : []) {
          const owner = name.split("/")[0] ?? "";
          if (owners.has(owner.toLowerCase())) found.push(`watch.repos[${JSON.stringify(shown(name))}]: its owner is in watch.owners, put it under watch.owners[${JSON.stringify(shown(owner))}].repos`);
        }
      }
      const paused = watch["paused"];
      if (paused !== void 0 && !(isStrings(paused) && paused.every((r) => REPO_NAME.test(r)) && once(paused))) found.push("watch.paused: must be a list of repositories as owner/repo, without .git, each once");
    }
  }
  if (doc["owners"] !== void 0) found.push(...ownerKeyErrors(doc["owners"], (entry, at) => sectionErrors(entry, at, "owner")));
  if (doc["repos"] === void 0) return found;
  return [...found, ...repoKeyErrors(doc["repos"], "repos", (entry, at) => sectionErrors(entry, at, "local"))];
}
function sectionErrors(entry, at, layer) {
  const bad = unknownKeys(entry, at, layer === "owner" ? OWNER_KEYS : REPO_KEYS);
  if (bad.length || !isObject(entry)) return bad;
  return [...entry["models"] !== void 0 ? modelErrors(entry["models"], `${at}.models`) : [], ...entry["rules"] !== void 0 ? rulesErrors(entry["rules"]).map((e) => `${at}.${e}`) : [], ...settingErrors(entry, `${at}.`, layer)];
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
function rulesErrors(rules) {
  const bad = unknownKeys(rules, "rules", ["extra"]);
  if (bad.length || !isObject(rules)) return bad;
  return rules["extra"] === void 0 || typeof rules["extra"] === "string" && isAbsolute(rules["extra"]) ? [] : ["rules.extra: must be the absolute path of a rules file"];
}
const MAX_FILE = 1e6;
function readFile(path) {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const refused = new Refused(`${path}: is no regular file of at most ${MAX_FILE} bytes`);
    if (!fstatSync(fd).isFile()) throw refused;
    const buffer = Buffer.alloc(MAX_FILE + 1);
    let size = 0;
    for (let read = 1; read > 0 && size < buffer.length; size += read) read = readSync(fd, buffer, size, buffer.length - size, null);
    if (size > MAX_FILE) throw refused;
    return buffer.toString("utf8", 0, size);
  } finally {
    closeSync(fd);
  }
}
const codeOf = (error) => error instanceof Error && "code" in error ? String(error.code) : void 0;
const named = (path) => path === "-" ? "cedarloom.json from stdin" : path;
function readJson(path, given) {
  let text;
  try {
    text = given ?? (path === "-" ? readFileSync(0, "utf8") : readFile(path));
  } catch (error) {
    if (error instanceof Refused) throw error;
    if (codeOf(error) === "ENOENT") return void 0;
    throw new Refused(`${named(path)}: cannot be read: ${codeOf(error) ?? error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    const at = /at position \d+(?: \(line \d+ column \d+\))?/.exec(error.message)?.[0];
    throw new Refused(`${named(path)}: not valid JSON${at ? ` ${at}` : ""}`);
  }
}
const REPO_VARS = /^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|PREFIX)$/;
const CONFIG_VARS = /^GIT_CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)$/;
function gitEnv() {
  const fromHook = Object.keys(process.env).some((k) => REPO_VARS.test(k));
  return { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !REPO_VARS.test(k) && !(fromHook && CONFIG_VARS.test(k)))), GIT_TERMINAL_PROMPT: "0" };
}
const runGit = (git, folder, args) => execFileSync(git, ["-C", folder, ...args], { env: gitEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 1e4, killSignal: "SIGKILL", windowsHide: true }).trim();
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
const USAGE_REPO = /^(?!\.\.?\/)[\w.-]{1,100}\/(?!\.\.?$)[\w.-]{1,100}$/;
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
function projectErrors(doc, ignored) {
  for (const [k] of entries(doc)) if (!PROJECT_KEYS.includes(k) && !USER_KEYS.includes(k)) ignored.push(shown(k));
  const userOnly = USER_KEYS.filter((k) => doc[k] !== void 0 && !PROJECT_KEYS.includes(k) && !NOT_PROJECT.includes(k)).map((k) => `${k}: user config only, set it there`);
  const limits = doc["limits"] === void 0 ? [] : unknownKeys(doc["limits"], "limits", ["maxWorkers", "maxOpenPullRequests"], ignored);
  if (!limits.length && isObject(doc["limits"])) limits.push(...limitErrors(doc["limits"], "limits"));
  return [...userOnly, ...oneOf(doc["priority"], PRIORITY, "priority"), ...askErrors(doc["needsHuman"], "needsHuman"), ...actionsErrors(doc["actions"], "actions", true), ...extensionsErrors(doc["extensions"]), ...limits, ...settingErrors(doc, "", "project", ignored), ...doc["models"] === void 0 ? [] : modelErrors(doc["models"], "models", true, ignored)];
}
function extensionsErrors(value) {
  if (value === void 0) return [];
  if (!Array.isArray(value)) return ["extensions: must be a list of extension catalog ids or git URLs"];
  const errors = [];
  const seen = /* @__PURE__ */ new Set();
  value.forEach((entry, i) => {
    const at = `extensions[${i}]`;
    if (typeof entry !== "string" || !entry.length || entry.length > 1e3) {
      errors.push(`${at}: must be an extension catalog id or git URL`);
      return;
    }
    if (!ID.test(entry) && parseUrl(entry) === null) {
      errors.push(`${at}: must be an extension catalog id or git URL`);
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
function readProject(path, text) {
  try {
    const doc = readJson(path, text);
    if (doc === void 0) return void 0;
    if (!isObject(doc)) throw new Refused(`${named(path)}: must be a JSON object`);
    const ignored = [];
    const errors = projectErrors(doc, ignored);
    if (errors.length) throw new Refused(errors.map((e) => `${named(path)}: ${e}`).join("\n"));
    return { doc, ignored };
  } catch (error) {
    throw error instanceof Refused ? new Refused(error.message, "project") : error;
  }
}
const CONTEXT_CAP = 9500;
const ORGANIZATION_HEADING = "# Organization rules\n\n";
const LOCAL_HEADING = "# Local rules\n\n";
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
function rulesText(file, room) {
  let text;
  try {
    text = readFile(file);
  } catch (error) {
    return { file, error: error instanceof Refused ? error.message : `${shown(file)}: cannot be read: ${codeOf(error) ?? error.message}` };
  }
  const size = Buffer.byteLength(text);
  if (size > room) return { file, error: `${shown(file)}: has ${size} bytes, more than the ${room} the session context has room for beside the working rules` };
  return { file, text };
}
function rulesRoom() {
  let room = CONTEXT_CAP - 1;
  try {
    room -= Buffer.byteLength(withSharedRiskClasses(readFileSync(RULES, "utf8"))) + 1 + Buffer.byteLength(styleBody());
  } catch {
  }
  return room;
}
function organizationRules(env = process.env) {
  const user = userFile(env);
  const read = userRulesDoc(user);
  if (!read) return void 0;
  if ("error" in read) {
    if (read.raw === void 0) return { file: user, error: read.error };
    const namesRules = /"rules"/.test(read.raw.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))));
    return namesRules ? { file: user, error: read.error } : void 0;
  }
  const rules = isObject(read.doc) ? read.doc["rules"] : void 0;
  if (rules === void 0) return void 0;
  const errors = rulesErrors(rules);
  if (errors.length) return { file: user, error: `${shown(user)}: ${errors.join("; ")}` };
  const file = rules.extra;
  return file === void 0 ? void 0 : rulesText(file, rulesRoom() - Buffer.byteLength(ORGANIZATION_HEADING));
}
function localRules(repo, env = process.env) {
  const user = userFile(env);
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
  const errors = rulesErrors(rules);
  if (errors.length) return { file: user, error: `${shown(user)}: ${errors.map((e) => `${at}.${e}`).join("; ")}` };
  const file = rules.extra;
  if (file === void 0) return void 0;
  const org = organizationRules(env);
  const used = org && "text" in org ? Buffer.byteLength(ORGANIZATION_HEADING) + Buffer.byteLength(org.text) + 1 : 0;
  return rulesText(file, rulesRoom() - used - Buffer.byteLength(LOCAL_HEADING));
}
function instructionLayers(features, env, repo) {
  if (!features.rules) return [];
  const extra = [["organization", organizationRules(env)], ["local", localRules(() => repo, env)]].filter(([, layer]) => layer);
  return [{ name: "working rules", file: fileURLToPath(RULES) }, ...extra.map(([name, layer]) => ({ name, file: layer.file, ..."error" in layer ? { error: layer.error } : {} }))];
}
function layers({ project, repository: given, text, repo, env, skipUser, skipProject, listAgents, lists = /* @__PURE__ */ new Map() }) {
  const defaults = readJson(DEFAULTS);
  const found = [{ layer: "default", path: DEFAULTS, at: "models", models: defaults.models, settings: { grades: defaults.grades } }];
  const user = env && !skipUser ? userFile(env) : void 0;
  let userDoc;
  try {
    userDoc = user ? readJson(user) : void 0;
  } catch (error) {
    throw error instanceof Refused ? new Refused(error.message, "user") : error;
  }
  if (user && userDoc !== void 0) {
    const shape = userErrors(userDoc);
    const errors2 = shape.length ? shape : rowOrderErrors(userDoc);
    if (errors2.length) throw new Refused(errors2.map((e) => `${user}: ${e}`).join("\n"), "user");
    const { models, owners, repos } = userDoc;
    found.push({ layer: "user", path: user, at: "models", models: models ?? {}, settings: userDoc });
    const sections = (map) => Object.keys(map ?? {}).filter((k) => !k.startsWith("//"));
    const ownerNames = sections(owners), names2 = sections(repos);
    const name = ownerNames.length || names2.length ? repo ?? (project ? originRepo(project) : void 0) : void 0;
    const login = name?.split("/")[0];
    const ownerKey = login && ownerNames.find((k) => k.toLowerCase() === login.toLowerCase());
    if (ownerKey) found.push({ layer: "owner", path: user, at: `owners[${JSON.stringify(ownerKey)}].models`, models: owners[ownerKey]["models"] ?? {}, settings: owners[ownerKey] });
    const key = name && names2.find((k) => sameRepo(k, name));
    const entry = key ? repos?.[key] : void 0;
    if (key && entry) found.push({ layer: "local", path: user, at: `repos[${JSON.stringify(key)}].models`, models: entry["models"] ?? {}, settings: entry });
  }
  const projectPath = skipProject ? void 0 : given ?? (project ? join(resolve(project), "cedarloom.json") : void 0);
  const read = projectPath ? readProject(projectPath, text) : void 0;
  if (projectPath && read) found.push({ layer: "project", path: named(projectPath), at: "models", models: read.doc["models"] ?? {}, settings: read.doc, ignored: read.ignored });
  const errors = found.flatMap(({ layer, path, at, models }) => layer === "project" ? [] : modelErrors(models, at).map((e) => `${path}: ${e}`));
  if (errors.length) throw new Refused(errors.join("\n"));
  if (!listAgents) return found;
  const unlisted = [];
  for (const { path, at, models } of found) {
    for (const [key, c] of candidatesOf(models, at)) {
      if (c.agent === "claude") continue;
      if (!lists.has(c.agent)) lists.set(c.agent, listedModels(c.agent, env ?? {}));
      const known = lists.get(c.agent);
      if (known && known.length > 0 && !known.includes(c.model)) unlisted.push(`${path}: ${key}.model: ${AGENT_NAMES[c.agent]} lists no model ${c.model}`);
    }
  }
  const userFound = found.find(({ layer }) => layer === "user");
  const { agents, grades } = userFound?.settings ?? {};
  const table = gradeTable(defaults.grades, grades);
  for (const agent2 of (agents ?? []).filter((h) => h !== "claude" && h !== "opencode")) {
    for (const grade of GRADES) {
      if (!lists.has(agent2)) lists.set(agent2, listedModels(agent2, env ?? {}));
      const known = lists.get(agent2);
      const listForm = Array.isArray(table[agent2]?.[grade]);
      for (const [i, { model }] of rowsOf(table, agent2, grade).entries()) {
        if (known && known.length > 0 && !known.includes(model)) unlisted.push(`${userFound?.path}: grades.${agent2}.${grade}${listForm ? `[${i}]` : ""}.model: ${AGENT_NAMES[agent2]} lists no model ${model}; set that row in the user config`);
      }
    }
  }
  if (unlisted.length) throw new Refused(unlisted.join("\n"), "user");
  return found;
}
const firstClaude = (list) => list.find((c) => c.agent === "claude");
function modelFloors(models) {
  const strongest = (list) => list.reduce((a, b) => b === void 0 || a !== void 0 && rank(a) >= rank(b) ? a : b, void 0);
  const claudeOf = (reviewers) => reviewers.flatMap((r) => "candidates" in r ? r.candidates.filter((c) => c.agent === "claude") : []);
  const floors = {
    build: strongest(RISKS.map((risk) => firstClaude(models.levels.build[risk].candidates))),
    review: strongest(RISKS.flatMap((risk) => claudeOf(models.levels.review[risk]))),
    verify: strongest(RISKS.map((risk) => firstClaude(models.levels.verify[risk].candidates))),
    light: firstClaude(models.light.candidates)
  };
  return Object.fromEntries(Object.entries(floors).filter(([, c]) => c !== void 0));
}
const described = (c) => [c.agent, c.model, c.effort].filter(Boolean).join(" ");
const commandLabel = (r) => `command \`${shown(r.command.length > 100 ? `${r.command.slice(0, 100)}...` : r.command)}\``;
const NESTED = ["codex", "antigravity"];
const SANDBOXED_REVIEW = "cannot run inside the sandbox, which holds neither Codex's nor Antigravity's own sandbox";
function pickReviewer(r, agent2, grades, read = readAccounts, env = process.env, routes = (models) => openRoutes(models, env)) {
  const runs = (c) => !env["CEDARLOOM_SANDBOX"] || !NESTED.includes(c.agent) || c.agent === agent2;
  if (r.grade === void 0) {
    const found = r.candidates.filter((c) => c.agent === agent2 || c.run);
    const runnable2 = found.filter(runs);
    if (!runnable2.length) return found.length ? null : void 0;
    if (!r.byRisk || runnable2.length < 2) return runnable2[0];
    const now = Date.now();
    const usage2 = { state: "on", agents: read([...new Set(runnable2.map((c) => c.agent))]) };
    const room2 = (c) => roomOf(usage2, c);
    const available = runnable2.filter((c) => room2(c) !== 0);
    if (!available.length) return runnable2[0];
    const pace = (c) => urgencyOf(usage2, c, now);
    const knownPace = available.filter((c) => pace(c) !== null);
    if (knownPace.length) {
      const most3 = Math.max(...knownPace.map((c) => pace(c)));
      return knownPace.find((c) => pace(c) === most3) ?? available[0];
    }
    const known = available.filter((c) => room2(c) !== null);
    if (!known.length) return available[0];
    const most2 = Math.max(...known.map((c) => room2(c)));
    return known.find((c) => room2(c) === most2) ?? available[0];
  }
  const own = rowsOn(grades, agent2, r.grade, routes).map((c) => candidate(r.effort ? withEffort(c, r.effort.low) : c));
  const all = [...own, ...r.candidates.filter((c) => c.agent !== agent2 && c.run)];
  const [first, ...others] = all.filter(runs);
  if (!first) return all.length ? null : void 0;
  if (!others.length) return first;
  const runnable = [first, ...others];
  const usage = { state: "on", agents: read([...new Set(runnable.map((c) => c.agent))]) };
  const room = (c) => roomOf(usage, c);
  const base = room(first);
  if (base === null) return first;
  const most = Math.max(base, ...others.flatMap((c) => room(c) ?? []));
  const vendorOf = (c) => c.agent === "antigravity" && /^claude-/i.test(c.model) ? "claude" : c.agent;
  return others.find((c) => c.agent !== agent2 && vendorOf(c) !== vendorOf(first) && room(c) === most) ?? runnable.find((c) => room(c) === most) ?? first;
}
function buildFor(build, size) {
  const own = (build.sized ?? []).filter((c) => c.size === size);
  return own.length ? { candidates: own } : build;
}
const withEffort = (c, effort) => c.agent === "claude" ? { ...c, effort } : c.agent === "codex" ? { ...c, effort: CODEX_EFFORTS.includes(effort) ? effort : CODEX_EFFORTS.at(-1) } : c;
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
const reviewerKey = (r, agents, grades) => JSON.stringify("command" in r ? r.command : [r.candidates.map(({ agent: a, model, effort }) => ({ agent: a, model, effort })), r.grade && agents.includes("opencode") ? (grades.opencode?.[r.grade] ?? []).map((row) => row.model) : []]);
const sameReviewer = (a, b, agents, grades) => "command" in a === "command" in b && reviewerKey(a, agents, grades) === reviewerKey(b, agents, grades);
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
function resolveFull({ project = ".", repository, text, repo, env = process.env, skipUser, skipProject, listAgents, lists } = {}) {
  const found = layers({ project, repository, text, repo, env, skipUser, skipProject, listAgents, lists });
  const user = found.find(({ layer }) => layer === "user")?.settings ?? {};
  const agents = user["agents"] ?? ["claude"];
  const grades = gradeTable(found[0]?.settings["grades"], user["grades"]);
  const resolved = (value, layer, reviews = false, build = false) => {
    if (isGraded(value)) {
      const effort = rangeOf(value);
      return { grade: gradeOf(value), ...effort ? { effort } : {}, candidates: graded(gradeOf(value), agents, grades).map((c) => candidate(effort ? withEffort(c, effort.low) : c, reviews)), layer };
    }
    const sized = build ? value.flatMap((c) => c.size === void 0 ? [] : [{ ...candidate(c), size: c.size, bench: c.bench }]) : [];
    return { candidates: value.filter((c) => !build || c.size === void 0).map((c) => candidate(c, reviews && layer !== "project")), layer, ...sized.length ? { sized } : {} };
  };
  const reviewer = (entry, layer) => isGraded(entry) || Array.isArray(entry) ? resolved(entry, layer, true) : { command: entry.command, run: `test -r review.txt && cat review.txt | sh -c '${entry.command.replaceAll("'", "'\\''")}'`, layer };
  const label = (c, grade) => grade ? `${grade} (${c.model} ${c.effort})` : `${c.model} ${c.effort}`;
  const models = {};
  const floors = {};
  const buildLevels = {};
  const buildFloors = {};
  const verifyLevels = {};
  const verifyFloors = {};
  const reviewLevels = { routine: [], elevated: [], critical: [] };
  const reviewDefaults = { routine: [], elevated: [], critical: [] };
  let fableFallback = "wait";
  let fableFallbackAt = null;
  const claudeOf = (list) => list.flatMap((r) => "candidates" in r ? r.candidates.filter((c) => c.agent === "claude").map((c) => ({ c, layer: r.layer })) : []);
  const low = [];
  const lowLayers = [];
  const keptStricter = [];
  const applyListRole = (target, targetFloors, roleName, raw, layer, at, lowered2, stays) => {
    if (raw === void 0) return;
    const byRisk = isObject(raw) && !isSpec(raw);
    const items = byRisk ? entries(raw).filter(([k]) => RISKS.includes(k)).map(([k, v]) => [k, v, `${at}.${roleName}.${k}`]) : RISKS.map((r) => [r, raw, `${at}.${roleName}`]);
    const repoLayer = layer === "owner" || layer === "local" || layer === "project";
    const critical = [];
    let elsewhere = false;
    for (const [risk, value, keyPath] of items) {
      const next = resolved(value, layer, false, roleName === "build");
      const floor = targetFloors[risk];
      const below = !floor || !repoLayer ? [] : isGraded(value) ? next.candidates.filter((c) => c.agent === "claude" && rank(c) < rank(floor.c)).map((c) => `${keyPath} is ${label(c, gradeOf(value))}, below ${floor.name} from the ${floor.layer} layer`) : value.flatMap((c, i) => c.agent === "claude" && rank(c) < rank(floor.c) ? [`${keyPath}[${i}] is ${label(c)}, below ${floor.name} from the ${floor.layer} layer`] : []);
      if (below.length) {
        if (byRisk) lowered2.push(...below);
        else if (risk === "critical") critical.push(...below);
        else elsewhere = true;
        continue;
      }
      const kept = layer === "project" ? (target[risk]?.candidates ?? []).filter((c) => !next.candidates.some((n) => n.agent === c.agent)) : [];
      target[risk] = { ...next, candidates: [...next.candidates, ...kept], ...byRisk ? { byRisk: true } : {} };
      const first = firstClaude(next.candidates);
      if (first) targetFloors[risk] = { c: first, name: label(first, next.grade), layer };
    }
    if (roleName === "build" && !elsewhere) stays.push(...critical);
    else lowered2.push(...critical);
  };
  for (const { layer, path, at, models: section } of found) {
    const sec = section;
    const listed = sec["review"];
    if (listed !== void 0) {
      const byRisk = isObject(listed) && !isSpec(listed);
      const revItems = byRisk ? entries(listed).filter(([k]) => RISKS.includes(k)).map(([k, v]) => [k, v]) : RISKS.map((r) => [r, listed]);
      for (const [risk, value] of revItems) {
        const list = reviewLevels[risk];
        if (layer === "default" || layer === "user") list.length = 0;
        for (const r of (Array.isArray(value) ? value : [value]).map((e) => {
          const item = reviewer(e, layer);
          return byRisk ? { ...item, byRisk: true } : item;
        })) {
          const same2 = list.find((s) => sameReviewer(s, r, agents, grades));
          if (same2 === void 0) list.push(r);
          else if (layer !== "default" && layer !== "user") same2.shadowed = true;
        }
        if (layer === "default") reviewDefaults[risk] = claudeOf(list).map(({ c }) => c);
      }
    }
    const lowered2 = [];
    const stays = [];
    applyListRole(buildLevels, buildFloors, "build", sec["build"], layer, at, lowered2, stays);
    applyListRole(verifyLevels, verifyFloors, "verify", sec["verify"], layer, at, lowered2, stays);
    keptStricter.push(...stays.map((why) => `${path}: ${why}: critical work keeps the stricter model`));
    for (const role of LIST_ROLES.filter((r) => r !== "build")) {
      const value = section[role];
      if (!value) continue;
      const next = resolved(value, layer, false, false);
      const floor = floors[role];
      const repoLayer = layer === "owner" || layer === "local" || layer === "project";
      const below = !floor || !repoLayer ? [] : isGraded(value) ? next.candidates.filter((c) => c.agent === "claude" && rank(c) < rank(floor.c)).map((c) => `${at}.${role} is ${label(c, gradeOf(value))}, below ${floor.name} from the ${floor.layer} layer`) : value.flatMap((c, i) => c.agent === "claude" && rank(c) < rank(floor.c) ? [`${at}.${role}[${i}] is ${label(c)}, below ${floor.name} from the ${floor.layer} layer`] : []);
      if (below.length) {
        lowered2.push(...below);
        continue;
      }
      const kept = layer === "project" ? (models[role]?.candidates ?? []).filter((c) => !next.candidates.some((n) => n.agent === c.agent)) : [];
      models[role] = { ...next, candidates: [...next.candidates, ...kept] };
      const first = firstClaude(next.candidates);
      if (first) floors[role] = { c: first, name: label(first, next.grade), layer };
    }
    if (sec["fableFallback"] !== void 0) {
      const fb = sec["fableFallback"];
      fableFallback = fb === "wait" ? "wait" : candidate(fb);
      fableFallbackAt = { path, at: `${at}.fableFallback`, layer };
    }
    if (lowered2.length) {
      low.push(`${path}: ${lowered2.join("; ")}: a repo config cannot lower a role`);
      lowLayers.push(layer);
    }
  }
  if (low.length) throw new Refused(low.join("\n"), lowLayers.every((l) => l === "project") ? "project" : "user");
  models.build = buildLevels.critical;
  const review = reviewLevels.critical;
  const verifierOf = (risk) => {
    const claude = claudeOf(reviewLevels[risk]);
    const pool = claude.some(({ layer }) => layer !== "project") ? claude.map(({ c }) => c) : [...reviewDefaults[risk], ...claude.map(({ c }) => c)];
    return pool.reduce((a, b) => rank(b) > rank(a) ? b : a);
  };
  const resolvedVerify = Object.fromEntries(RISKS.map((risk) => [risk, verifyLevels[risk] ?? { candidates: [verifierOf(risk)], layer: "default" }]));
  if (verifyLevels.critical) models.verify = verifyLevels.critical;
  const verifier = firstClaude(verifyLevels.critical?.candidates ?? []) ?? verifierOf("critical");
  if (fableFallback !== "wait" && fableFallbackAt) {
    const buildMap = Object.fromEntries(RISKS.map((r) => [r, buildLevels[r].candidates]));
    const verifyMap = Object.fromEntries(RISKS.map((r) => [r, resolvedVerify[r].candidates]));
    for (const [roleName, map] of [["build", buildMap], ["verify", verifyMap]]) {
      for (const risk of RISKS) {
        if (map[risk].some((c) => c.agent === "claude" && c.model.toLowerCase() === "fable") && onlyInLowerLevel(map, risk, fableFallback)) {
          throw new Refused(`${fableFallbackAt.path}: ${fableFallbackAt.at}: ${described(fableFallback)} is listed only in a lower risk level than ${roleName}.${risk}; a level never uses a model only a lower level lists`, "user");
        }
      }
    }
  }
  models.levels = { build: buildLevels, review: reviewLevels, verify: resolvedVerify };
  models.fableFallback = fableFallback;
  const files = {};
  for (const { layer, path, at } of found) files[layer] = layer === "owner" || layer === "local" ? `${path} ${at.replace(/\.models$/, "")}` : path;
  const merges = found.flatMap(({ layer, settings }) => typeof settings["merge"] === "boolean" ? [{ layer, on: settings["merge"] }] : []);
  const merge = merges.some(({ layer, on }) => on && layer !== "project") && merges.every(({ on }) => on);
  const valueAt = (settings, keys) => keys.reduce((o, k) => isObject(o) ? o[k] : void 0, settings);
  const valuesIn = (layers2, keys) => layers2.flatMap(({ settings }) => {
    const value = valueAt(settings, keys);
    return value === void 0 ? [] : [value];
  });
  const switched = (keys, fallback) => {
    const set = valuesIn(found, keys);
    return set.includes(false) ? false : set.includes(true) || fallback;
  };
  const lastOf = (layers2, keys, fallback) => valuesIn(layers2, keys).at(-1) ?? fallback;
  const owners = found.filter(({ layer }) => layer !== "project");
  const repoFile = found.find(({ layer }) => layer === "project");
  const loosened = [];
  const flowValue = (keys, fallback, why) => {
    const before = lastOf(owners, ["flow", ...keys], fallback);
    const value = repoFile ? lastOf([repoFile], ["flow", ...keys], before) : before;
    const reason = why(value, before);
    if (reason) loosened.push(`flow.${keys.join(".")}: ${String(value)} ${reason}`);
    return value;
  };
  const labels = Object.fromEntries(LABEL_ROLES.map((r) => [r, lastOf(owners, ["labels", r], LABELS[r])]));
  const named2 = (name, prefixed = true) => LABEL_ROLES.some((r) => r !== "vendor" && typeof labels[r] === "string" && (labels[r].toLowerCase() === name || prefixed && ["model", "effort"].includes(r) && name.startsWith(`${labels[r].toLowerCase()}:`)));
  if (named2(LABELS.vendor) && !named2(VENDOR_YIELDS, false) && lastOf(owners, ["labels", "vendor"], void 0) === void 0) labels.vendor = VENDOR_YIELDS;
  const shared = sharedLabels(labels);
  if (shared.length) throw new Refused(shared.map((pair) => `labels: ${pair} share a name over the layers: each role needs its own`).join("\n"), "user");
  const defaultFlow = lastOf(owners, ["flow", "default"], FLOW.default);
  const batchOf = () => {
    const own2 = (key) => lastOf(owners, ["flow", "batch", key], FLOW.batch[key]);
    const flows = valuesIn(owners, ["flow", "batch", "flow"]);
    const flowOf = (risk) => flows.map((f) => typeof f === "string" ? f : isObject(f) ? f[risk] : void 0).findLast((f) => typeof f === "string") ?? defaultFlow;
    const hardFiles = own2("hardFiles");
    return { enabled: own2("enabled"), flow: { routine: flowOf("routine"), elevated: flowOf("elevated") }, issues: own2("issues"), softFiles: Math.min(own2("softFiles"), hardFiles), hardFiles };
  };
  const mergedTriggers = defaultTriggers(labels, defaultFlow);
  const triggerLayer = /* @__PURE__ */ new Map();
  const triggerPath = /* @__PURE__ */ new Map();
  const triggerSources = Object.keys(mergedTriggers).map((name) => [`flow.triggers.${name}`, "default"]);
  const triggerEnabledSources = Object.keys(mergedTriggers).map((name) => [`flow.triggers.${name}.enabled`, "default"]);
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
        if (isObject(raw[name]) && typeof raw[name]["enabled"] === "boolean") triggerEnabledSources.push([`flow.triggers.${name}.enabled`, layer]);
      }
    }
  }
  if (refusedTriggers.length) throw new Refused(refusedTriggers.join("\n"), "user");
  for (const name of DEFAULT_TRIGGERS) if (name !== "build" && !defaultsSwitched.has(name)) mergedTriggers[name].enabled = false;
  for (const [name, spec] of Object.entries(mergedTriggers)) {
    const errs = triggerShapeErrors(spec, `flow.triggers.${name}`);
    if (errs.length) throw new Refused(errs.map((e) => `${triggerPath.get(name) ?? "cedarloom.json"}: ${e}`).join("\n"), triggerLayer.get(name) === "project" ? "project" : "user");
    const badModels = spec.models === void 0 ? [] : candidateErrors(spec.models, `flow.triggers.${name}.models`, false, void 0, false);
    if (badModels.length) {
      const from = owners.filter(({ settings }) => valueAt(settings, ["flow", "triggers", name, "models"]) !== void 0).at(-1);
      throw new Refused(badModels.map((e) => `${from?.path ?? "cedarloom.json"}: ${e}`).join("\n"), "user");
    }
  }
  const flow = {
    followUps: flowValue(["followUps"], FLOW.followUps, (value, before) => value > before ? `is looser than ${String(before)} from the layers before it; a project config may only lower it` : null),
    recheckShare: flowValue(["recheckShare"], FLOW.recheckShare, (value, before) => value > before ? `is looser than ${String(before)} from the layers before it; a project config may only lower it` : null),
    gates: Object.fromEntries(RISKS.map((risk) => [risk, Object.fromEntries(GATE_FIELDS.map((field) => [field, flowValue(["gates", risk, field], FLOW.gates[risk][field], (value, before) => looser(risk, field, value, before))]))])),
    points: pointsOf(found),
    default: defaultFlow,
    select: found.filter(({ layer }) => layer !== "default").reduce((rules, { layer, settings }) => mergeSelectRules(rules, valueAt(settings, ["flow", "select"]), layer, (v, at, allowed) => unknownKeys(v, at, allowed, layer === "project" ? [] : void 0)).rules, []),
    triggers: mergedTriggers,
    batch: batchOf()
  };
  const given = user["watch"] ?? {};
  const watch = {
    owners: Object.fromEntries(entries(given.owners ?? {}).map(([login, o]) => {
      const { repos, ...rest } = o;
      return [login, { ...rest, repos: Object.fromEntries(entries(repos ?? {})) }];
    })),
    repos: Object.fromEntries(entries(given.repos ?? {})),
    paused: given.paused ?? [],
    cleanupTime: given.cleanupTime ?? CLEANUP_TIME,
    logLevel: given.logLevel ?? LOG_LEVEL,
    logDays: given.logDays ?? LOG_DAYS
  };
  const lowered = repoFile?.settings["limits"];
  const limits = repo ? limitsOf(watch, repo, repoFile?.settings["priority"]).repo : null;
  for (const key of ["maxWorkers", "maxOpenPullRequests"]) {
    const value = lowered?.[key];
    if (limits && value !== void 0) limits[key] = Math.min(limits[key], value);
  }
  const refused = loosened;
  if (refused.length && repoFile) throw new Refused(refused.map((e) => `${repoFile.path}: ${e}`).join("\n"), "project");
  const scoring = { sample: lastOf(found, ["scoring", "sample"], SAMPLE), scorers: lastOf(found, ["scoring", "scorers"], null), auto: lastOf(found, ["scoring", "auto"], false) };
  const bench = { suites: lastOf(found, ["bench", "suites"], BENCH_DEFAULTS.suites), k: lastOf(found, ["bench", "k"], BENCH_DEFAULTS.k), maxTokens: lastOf(found, ["bench", "maxTokens"], null), auto: lastOf(found, ["bench", "auto"], false), retainTrials: lastOf(found, ["bench", "retainTrials"], BENCH_DEFAULTS.retainTrials) };
  const features = featureDefaults();
  for (const key of Object.keys(FEATURES)) {
    const on = found.findLast(({ settings }) => typeof settings["features"]?.[key] === "boolean")?.settings["features"];
    if (on) features[key] = on[key];
  }
  const monitorSet = user["monitor"];
  const monitor = Object.fromEntries(Object.entries(MONITOR).map(([key, on]) => [key, monitorSet?.[key] ?? on]));
  const kaizen = { unusedFenceDays: user["kaizen"]?.unusedFenceDays ?? UNUSED_FENCE_DAYS };
  const mode = found.findLast(({ settings }) => settings["mode"] !== void 0)?.settings["mode"] ?? "here";
  const sensitivePaths = [...new Set(found.flatMap(({ settings }) => settings["sensitivePaths"] ?? []))];
  const ownerPaths = Object.fromEntries(OWNER_KIND_NAMES.map((kind) => [kind, Object.fromEntries(["allow", "block"].map((list) => [list, [...new Set(found.flatMap(({ settings }) => settings["ownerPaths"]?.[kind]?.[list] ?? []))]]))]));
  const generated = [...new Set(found.flatMap(({ settings }) => settings["generated"] ?? []))];
  const trustedAuthors = [...new Set(found.flatMap(({ settings }) => settings["trustedAuthors"] ?? []))];
  const reviewBots = {
    logins: [...new Set(found.flatMap(({ settings }) => settings["reviewBots"]?.logins ?? []))],
    fix: Object.fromEntries(RISKS.map((r) => [r, found.every(({ settings }) => settings["reviewBots"]?.fix?.[r] !== false)]))
  };
  const dispatchWorkflows = [...new Set(found.flatMap(({ settings }) => settings["dispatchWorkflows"] ?? []))];
  const alerts = { enabled: switched(["alerts", "enabled"], true), fix: switched(["alerts", "fix"], false) };
  const resumeOnReply = found.every(({ settings }) => settings["resumeOnReply"] !== false);
  const stacks = found.every(({ settings }) => settings["stacks"] !== false);
  const setsField = (value) => isObject(value) ? Object.values(value).some(setsField) : value !== void 0;
  const sourceOf = (key) => {
    const keys = key.split(".");
    const set = found.filter(({ layer, settings }) => {
      const value = valueAt(settings, keys);
      return layer !== "default" && (ADDED_UP.includes(key) ? Array.isArray(value) && value.length > 0 : setsField(value));
    });
    const off = OFF_WINS.includes(key) ? set.find(({ settings }) => valueAt(settings, keys) === false) : void 0;
    return (off ?? set.findLast(({ layer }) => key !== "merge" || layer !== "project"))?.layer ?? "default";
  };
  const committed = repoFile?.settings["priority"];
  const none = { owners: {}, repos: {} };
  const limitSources = limits && repo ? ["maxWorkers", "maxOpenPullRequests"].map((key) => {
    const value = lowered?.[key];
    const layer = value !== void 0 && value === limits[key] ? "project" : limitsOf(none, repo, committed).repo[key] !== limitsOf(watch, repo, committed).repo[key] ? "user" : limitsOf(none, repo, committed).repo[key] !== limitsOf(none, repo).repo[key] ? "project" : "default";
    return [`limits.${key}`, layer];
  }) : [];
  const asked = repoFile?.settings["needsHuman"];
  const top = user["needsHuman"];
  const own = repo ? needsHumanOf(watch, repo) : null;
  const level = top ?? (own !== null && asked !== void 0 && REPO_LEVELS.includes(own) && rankOf(asked) < rankOf(own) ? asked : own);
  const askSource = top !== void 0 ? [["needsHuman", "user"]] : own !== null ? [["needsHuman", level !== own ? "project" : own !== needsHumanOf(none, repo ?? "") ? "user" : "default"]] : [];
  const answers = answersOf(
    top ?? own ?? "always",
    user["levels"] ?? {},
    [user["actions"], ...repo ? actionsOf(watch, repo) : []],
    { ...top === void 0 && asked !== void 0 ? { needsHuman: asked } : {}, ...repoFile?.settings["actions"] === void 0 ? {} : { actions: repoFile.settings["actions"] } }
  );
  const levelName = top ?? own ?? "always";
  const scopeLayers = [(user["levels"] ?? {})[levelName], user["actions"], ...repo ? actionsOf(watch, repo) : [], repoFile?.settings["actions"]];
  const scopes = Object.fromEntries(SCOPED.map((a) => [a, a === "dependencies" || a === "plans" ? scopeOf(a, scopeLayers) : everywhere(user, a, scopeOf(a, scopeLayers))]));
  const defaultSession = user["session"] ?? "plain";
  const session = repo ? sessionOf(watch, repo, defaultSession) : defaultSession;
  const sessionSource = repo && session !== defaultSession ? [["session", "user"]] : [];
  const sources = Object.fromEntries([...SOURCE_KEYS.map((key) => [key, sourceOf(key)]), ...limitSources, ...askSource, ...sessionSource, ...triggerSources, ...triggerEnabledSources]);
  const daysKept = found.findLast(({ settings }) => settings["daysKept"] !== void 0)?.settings["daysKept"] ?? DAYS_KEPT;
  const providers = Object.fromEntries(HOSTED.map((c) => [c, found.findLast(({ settings }) => isObject(settings["providers"]) && settings["providers"][c] !== void 0)?.settings["providers"]?.[c] ?? "github"]));
  return {
    defaultSession,
    result: {
      files,
      sources,
      ignored: repoFile?.ignored ?? [],
      errors: [...keptStricter, ...found.flatMap(({ path, at, settings }) => isObject(settings["features"]) && Object.hasOwn(settings["features"], "improve") ? [`${path}: ${at.replace(/models$/, "")}features.improve: no such key, ignored; the kaizen skill's switch is features.kaizen`] : [])],
      agents,
      grades,
      models: { ...models, review },
      verifier: candidate(verifier),
      features,
      monitor,
      kaizen,
      mode,
      merge,
      reviewSpecs: lastOf(found, ["reviewSpecs"], ""),
      decisions: { target: lastOf(found, ["decisions", "target"], "off") },
      sensitivePaths,
      ownerPaths,
      generated,
      trustedAuthors,
      reviewBots,
      dispatchWorkflows,
      flow,
      providers,
      issueMap: Object.fromEntries(entries(found.findLast(({ settings }) => setsField(valueAt(settings, ["providers", "issueMap"])))?.settings["providers"]?.issueMap ?? {}).map(([key, entry]) => [key, { issues: entry.issues, repo: entry.repo }])),
      experimental: HOSTED.filter((c) => status(c, providers[c]).experimental),
      alerts,
      daysKept,
      pluginAgent: user["pluginAgent"] ?? "claude",
      accounts: Object.fromEntries(AGENTS.map((agent2) => {
        const set = user["accounts"]?.[agent2];
        const configured = set === void 0 ? void 0 : { [agent2]: set };
        return [agent2, { provider: pickAccountsProvider(agent2, configured, env["PATH"] ?? ""), layer: set === void 0 ? "default" : "user" }];
      })),
      usage: { lines: Object.fromEntries(AGENTS.map((agent2) => {
        const set = user["usage"]?.lines?.[agent2];
        return [agent2, { fiveHour: set?.fiveHour ?? USAGE_LINES.fiveHour, weekly: set?.weekly ?? USAGE_LINES.weekly, layer: set?.fiveHour !== void 0 || set?.weekly !== void 0 ? "user" : "default" }];
      })) },
      caps: { ...Object.fromEntries(METRICS.map((m) => [m, user["caps"]?.[m] ?? CAPS[m]])), waits: user["caps"]?.waits ?? WAIT_HOURS, progress: user["caps"]?.progress ?? true },
      maxWorkers: user["maxWorkers"] ?? "auto",
      maxOpenPullRequests: user["maxOpenPullRequests"] ?? HOST_OPEN,
      maxNeedsOwner: user["maxNeedsOwner"] ?? NEEDS_OWNER_MAX,
      mergeHours: user["mergeHours"] ?? MERGE_HOURS,
      workerPermissionMode: user["workerPermissionMode"] ?? "auto",
      workers: { tokens: Object.fromEntries(entries(user["workers"]?.tokens ?? {})), ...Object.fromEntries(SECRETS.map((key) => [key, user["workers"]?.[key] ?? null])) },
      session,
      sandbox: user["sandbox"] ?? "none",
      sandboxDomains: user["sandboxDomains"] ?? [],
      sandboxNetwork: user["sandboxNetwork"] ?? null,
      terminalCommand: user["terminalCommand"] ?? null,
      containerEngine: user["containerEngine"] ?? null,
      modelServers: Object.fromEntries(entries(user["modelServers"] ?? {})),
      worktreesBesideClone: user["worktreesBesideClone"] === true,
      scheduleHours: user["scheduleHours"] ?? SCHEDULE_HOURS,
      sessionHours: user["sessionHours"] ?? SESSION_HOURS,
      app: Object.fromEntries(APP_KEYS.map((key) => [key, user["app"]?.[key] ?? APP_THRESHOLDS[key]])),
      resumeOnReply,
      stacks,
      labels,
      priority: repoFile?.settings["priority"] ?? null,
      needsHuman: level,
      answers,
      passes: Object.fromEntries(GUARDED.map((a) => [a, answers[a].critical !== "ask" && passesEverywhere(user, a)])),
      scopes,
      readyAt: Object.fromEntries(RISKS.map((r) => [r, [answers.ready[r], ...contextsOf(user).map(([level2, layers2]) => mergedRow(level2, user["levels"] ?? {}, layers2.map(([, l]) => l), "ready")[r])].reduce(stricter)])),
      extensions: repoFile?.settings["extensions"] ?? [],
      scoring,
      bench,
      limits,
      watch
    }
  };
}
const modelOf = (c) => [c.model, c.effort].filter(Boolean).join(" ");
const accountsMap = (accounts) => accounts ? Object.fromEntries(AGENTS.map((a) => [a, accounts[a].provider])) : void 0;
function modelLine(result, agent2, read = (agents) => readAccounts(agents, accountsMap(result.accounts)), routes = openRoutes) {
  const fallback = defaultModel(agent2);
  let found;
  const routed = () => found ??= routes([...new Set(GRADES.flatMap((g) => (result.grades.opencode?.[g] ?? []).map((r) => r.model)))]);
  const onAgent = (r) => {
    const [c] = r.grade === void 0 ? r.candidates.filter((c2) => c2.agent === agent2) : rowsOn(result.grades, agent2, r.grade, routed).map((c2) => r.effort ? withEffort(c2, r.effort.low) : c2);
    return c ? modelOf(c) : fallback;
  };
  const readings = /* @__PURE__ */ new Map();
  let unread = false;
  const once2 = (agents) => {
    const got = read(agents.filter((h) => !readings.has(h)));
    if (!got) {
      unread = true;
      return agents.map((h) => ({ agent: h, reader: "none", state: "unknown", why: "not read" }));
    }
    for (const h of got) readings.set(h.agent, h);
    return agents.map((h) => readings.get(h));
  };
  const runs = (r) => {
    if (!("candidates" in r)) return commandLabel(r);
    unread = false;
    const c = pickReviewer(r, agent2, result.grades, once2, process.env, routed);
    if (c === null) return `${r.grade ? `${r.grade}: ` : ""}${r.candidates.map(described).join(" or ")} ${SANDBOXED_REVIEW}`;
    if (unread) return `${r.grade}: ${r.candidates.map(described).join(" or ")}, picked by usage room at review time`;
    return c ? described(c) : `review agent ${fallback}`;
  };
  const verifier = agent2 === "claude" ? modelOf(result.verifier) : fallback;
  const levels = RISKS.map((r) => onAgent(result.models.levels.build[r]));
  const build = new Set(levels).size === 1 ? levels[0] : levels[0] === levels[1] ? `routine and elevated ${levels[0]}, critical ${levels[2]}` : `routine ${levels[0]}, elevated ${levels[1]}, critical ${levels[2]}`;
  return `CedarLoom model roles: build ${build} (a session CedarLoom starts; yours runs on your model), reviewers ${result.models.review.map(runs).join("; ")} (each reviews: one on a model of this agent or as review agent in a review subagent; the others by their run lines, all in one review.mjs run), verifier ${verifier} (verify, and the recheck when critical), light ${onAgent(result.models.light)} (research). Critical work runs this agent's reviewers and the verifier at effort high, or their own when higher.`;
}
function activeSkills(features) {
  try {
    return readdirSync(SKILLS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory() && (e.name !== "away" || features.away)).map((e) => e.name).sort((a, b) => a.localeCompare(b));
  } catch (error) {
    if (codeOf(error) === "ENOENT") return [];
    throw error;
  }
}
function capabilitiesOf(result) {
  return {
    active: true,
    version: PLUGIN_VERSION,
    features: result.features,
    providers: result.providers,
    skills: activeSkills(result.features),
    githubHost: githubHost()
  };
}
function activeLine(result) {
  const on = Object.entries(result.features).filter(([, enabled]) => enabled).map(([key]) => key);
  return `CedarLoom: active (v${PLUGIN_VERSION}; skills: ${activeSkills(result.features).join(", ") || "none"}; tracker: ${result.providers.issues}; features: ${on.join(", ") || "none"})`;
}
function writeClaudeEnv(env) {
  const file = env["CLAUDE_ENV_FILE"];
  if (!file) return void 0;
  let fd;
  try {
    fd = openSync(file, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), 384);
    if (!fstatSync(fd).isFile()) return `CedarLoom config: could not write CLAUDE_ENV_FILE: ${shown(file)} is not a regular file`;
    writeFileSync(fd, "export CEDARLOOM_ACTIVE=1\n", "utf8");
    return void 0;
  } catch (error) {
    return `CedarLoom config: could not write CLAUDE_ENV_FILE: ${error.message}`;
  } finally {
    if (fd !== void 0) closeSync(fd);
  }
}
const gatesLine = ({ gates }) => `CedarLoom gates: ${RISKS.map((r) => {
  const { review, fixRounds, recheck, spec, securityReview } = gates[r];
  return `${r} review ${review}, fixRounds ${fixRounds}, recheck ${recheck}${spec ? ", spec" : ""}${securityReview ? ", securityReview" : ""}`;
}).join("; ")}.`;
const OWNER_STEPS = "A critical-risk task, and a question on security, data, money, publishing, access or a gate, still goes in `question`.";
const ASK_RULES = {
  always: "a question goes in `question`.",
  elevated: `a question about reading the issue's text (a done check's path or wording, the scope a done check settles) that has a reversible recommendation is not asked: build that reading and write it as \`default\` in the result file. ${OWNER_STEPS}`,
  critical: `as elevated, and a reversible product choice with a recommendation is taken the same way, as \`default\`. ${OWNER_STEPS}`,
  never: "ask nothing: build your recommendation, else the safest reversible choice, and write it as `default` in the result file. Only work the owner alone can do (secrets, settings, removals while actions.removals asks, files the guard keeps from you) goes in `question`."
};
function configFacts(result, agent2, usage) {
  const read = (agents) => {
    const got = agents.map((h) => usage.state === "on" ? usage.agents.find((u) => u.agent === h) : void 0);
    return got.every((u) => u !== void 0) ? got : null;
  };
  const reviewer = (r) => "candidates" in r ? `${r.grade ? `${r.grade}: ` : ""}${r.candidates.map((c) => `${described(c)} ${c.run && c.agent !== agent2 ? `by run line \`${c.run.join(" ")}\`` : "as review agent"}`).join(" or ")}` : `${commandLabel(r)} by run line \`${r.run}\``;
  return [
    "Config facts, from the user config and the default branch's `cedarloom.json`; `node <workflow skill folder>/../../core/config.mjs . --get <key>` prints any other value:",
    `- ${modelLine(result, agent2, read)}`,
    `- ${gatesLine(result.flow)}`,
    ...result.models.review.map((r) => `- Reviewer ${reviewer(r)}`),
    `- trustedAuthors: ${result.trustedAuthors.join(", ") || "none"}`,
    `- reviewBots: ${result.reviewBots.logins.join(", ") || "none"}; follow-ups fix their findings at ${RISKS.filter((r) => result.reviewBots.fix[r]).join(", ") || "no risk class"}`,
    `- needsHuman: ${result.needsHuman ?? "always"}: ${ASK_RULES[levelFor(result.answers, "questions")]}`,
    `- actions.removals: ${result.passes.removals ? "on: the guard lets you remove an issue or a Done when item without the consent label; first comment on the issue what you remove and why." : "off: a removal of an issue or a Done when item is the owner's."}`
  ].join("\n");
}
const cut = (text) => text.length > 300 ? `${text.slice(0, 300)}...` : text;
const ignoredLine = (result) => `CedarLoom config: ${result.files.project}: keys this plugin version does not know, ignored: ${cut(result.ignored.join(", "))}. A newer version's setting needs a plugin update; remove a stale key.`;
function leftOut(project, env = process.env) {
  const skip = { skipUser: false, skipProject: false };
  const warnings = [];
  for (; ; ) {
    try {
      return { result: resolveConfig({ project, env, ...skip }), warnings };
    } catch (error) {
      const key = error instanceof Refused && error.file ? error.file === "user" ? "skipUser" : "skipProject" : void 0;
      if (!key || skip[key]) throw error;
      skip[key] = true;
      const first = (error.message.split("\n")[0] ?? "").trim();
      warnings.push({ shown: `CedarLoom config: left out ${cut(first)}. Fix that file; the other config layers apply.`, layer: error.file });
    }
  }
}
const overrideLabel = (o, name) => [...o.model, ...o.effort, ...o.vendor].some((prefix) => fold(name).startsWith(`${prefix}:`));
const riskLabel = (o, name) => o.risk.some((prefix) => fold(name).startsWith(`${prefix}:`));
const riskIndexes = (o, labels) => labels.flatMap((l) => (o?.risk ?? []).map((p) => fold(l).startsWith(`${p}:`) ? RISKS.indexOf(fold(l).slice(p.length + 1)) : -1)).filter((i) => i >= 0);
const readyClass = (o, labels, body) => {
  const found = riskIndexes(o, labels);
  return found.length ? RISKS[Math.max(...found, RISKS.indexOf(issueRisk(body)))] : "critical";
};
const ownerOnlyLabel = (o, name) => [...o.removalOk, ...o.planAccepted, ...o.uncapped].includes(name) || overrideLabel(o, name) || riskLabel(o, name) && !o.risk.some((prefix) => name === `${prefix}:critical`);
function ownersOf(env) {
  const doc = readJson(userFile(env)) ?? {};
  const sections = [doc.labels, ...[...Object.values(doc.owners ?? {}), ...Object.values(doc.repos ?? {})].map((entry) => entry?.labels)];
  const names2 = (role) => [...new Set([LABELS[role], ...sections.map((l) => l?.[role])].filter((n) => typeof n === "string").map(fold))];
  return { removalOk: names2("removalOk"), planAccepted: names2("planAccepted"), uncapped: names2("uncapped"), ready: names2("ready"), model: names2("model"), effort: names2("effort"), vendor: [...names2("vendor"), VENDOR_YIELDS], risk: names2("risk") };
}
function removalOkFor(repo, env = process.env) {
  try {
    return resolveConfig({ project: ".", repo, skipProject: true, env }).labels.removalOk.toLowerCase();
  } catch {
    return null;
  }
}
function hookSettings(project = ".", env = process.env) {
  try {
    const { result: { features, monitor, mode, dispatchWorkflows }, warnings } = leftOut(project, env);
    const user = warnings.some((w) => w.layer === "user");
    let read;
    const passes = (action, thing) => {
      read ??= passesIn(project, env);
      const named2 = action === "configEdits" && typeof thing === "string" ? settingPath(thing.split(".")).join(".") || void 0 : thing;
      if (!read.passes[action]) return false;
      if (named2 === null || !(action in MATCH_FIELDS)) return true;
      return inScope(read.scopes[action], action === "release" && typeof named2 === "string" ? { tag: named2 } : named2, action === "configEdits");
    };
    const ready = (thing, risk) => {
      read ??= passesIn(project, env);
      return { answer: user || !inScope(read.scopes.ready, thing) ? "ask" : read.readyAt[risk], level: rowLevel(read.readyAt) };
    };
    return { features, monitor, mode, dispatchWorkflows, passes: (action, thing) => !user && passes(action, thing), ready, owners: user ? null : ownersOf(env) };
  } catch (error) {
    return { features: featureDefaults(), monitor: { ...MONITOR }, mode: "here", dispatchWorkflows: [], passes: () => false, ready: () => ({ answer: "ask", level: "always" }), owners: null, error: error instanceof Error ? error.message : String(error) };
  }
}
function passesIn(project, env) {
  try {
    const { passes, scopes, readyAt } = resolveConfig({ project, env });
    return { passes, scopes, readyAt };
  } catch {
    return { passes: Object.fromEntries(GUARDED.map((a) => [a, false])), readyAt: Object.fromEntries(RISKS.map((r) => [r, "ask"])), scopes: Object.fromEntries(SCOPED.map((a) => [a, { allow: [], block: [] }])) };
  }
}
const VENDOR_MODEL_NOT_LOW = `^(?!(?:.*-)?(?:[Mm][Ii][Nn][Ii][Mm][Aa][Ll]|[Ll][Oo][Ww])$)${VENDOR_MODEL.source.slice(1)}`;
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
    opencode: { models: [], efforts: null, modelPattern: OPENCODE_MODEL.source, effortPattern: VENDOR_MODEL_NOT_LOW }
  };
}
function printedOf(result, repo, lists) {
  const instructions = instructionLayers(result.features, process.env, repo);
  const USER_SCOPE = ["user"];
  const OWNER_SCOPES = ["user", "owner", "local"];
  const ALL_SCOPES = ["user", "owner", "local", "project"];
  const partOf = (key, scopes, project) => ({
    key,
    value: key.split(".").reduce((o, k) => isObject(o) ? o[k] : void 0, result) === true,
    default: false,
    layer: result.sources[key] ?? "default",
    model: true,
    scopes,
    project,
    offWins: OFF_WINS.includes(key)
  });
  const scheduleParts = ["maintain", "backlog", "maintain-merges", "backlog-merges"].map((name) => ({
    key: `flow.triggers.${name}.enabled`,
    value: result.flow.triggers[name]?.enabled === true,
    default: false,
    layer: result.sources[`flow.triggers.${name}.enabled`] ?? "default",
    model: true,
    scopes: ALL_SCOPES,
    project: "off-only",
    offWins: false
  }));
  const featureDetails = {
    ...Object.fromEntries(Object.entries(FEATURES).map(([key, f]) => {
      const scopes = "userOnly" in f ? USER_SCOPE : f.model ? OWNER_SCOPES : ALL_SCOPES;
      const project = f.model || "userOnly" in f ? null : "on-only";
      return [key, { key: `features.${key}`, value: result.features[key], default: f.default, layer: result.sources[`features.${key}`], model: f.model, scopes, project, offWins: false, parts: ("parts" in f ? f.parts : []).map((p) => partOf(p, USER_SCOPE, null)) }];
    })),
    alerts: {
      key: "alerts.enabled",
      value: result.alerts.enabled,
      default: true,
      layer: result.sources["alerts.enabled"],
      model: false,
      scopes: ALL_SCOPES,
      project: "off-only",
      offWins: true,
      parts: [partOf("alerts.fix", ALL_SCOPES, "off-only")]
    },
    monitor: {
      key: "monitor.scripts",
      value: result.monitor.scripts,
      default: true,
      layer: result.sources["monitor.scripts"],
      model: false,
      scopes: USER_SCOPE,
      project: null,
      offWins: false,
      parts: [partOf("monitor.analyze", USER_SCOPE, null)]
    },
    schedules: {
      key: null,
      value: scheduleParts.some((p) => p.value),
      default: false,
      layer: "default",
      model: false,
      scopes: [],
      project: null,
      offWins: false,
      parts: scheduleParts
    }
  };
  const shownSecret = (source) => source && "command" in source ? { command: source.command[0] ?? "" } : source;
  const shownSource = (source) => source && "app" in source ? { app: { client: source.app.client, key: shownSecret(source.app.key) } } : shownSecret(source);
  const workers = { ...result.workers, tokens: Object.fromEntries(Object.entries(result.workers.tokens).map(([name, source]) => [name, shownSource(source)])), ...Object.fromEntries(SECRETS.map((key) => [key, shownSecret(result.workers[key])])) };
  const defaults = readJson(DEFAULTS).grades;
  return { ...result, workers, featureDetails, agentModels: agentModelsOf(defaults, lists), instructions, repo: repo ?? null };
}
function printRepos(usage, alone) {
  if (!alone) throw new Refused(`--repos: takes no other argument
${usage}`);
  let input;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch (error) {
    throw new Refused(`--repos: stdin is no JSON: ${error.message}
${usage}`);
  }
  if (!isObject(input) || !Object.entries(input).every(([name, text]) => REPO_NAME.test(name) && (text === null || typeof text === "string"))) throw new Refused(`--repos: stdin must be an object of owner/repo keys, each the text of its cedarloom.json or null
${usage}`);
  const printed = Object.fromEntries(Object.entries(input).map(([repo, text]) => {
    try {
      const result = resolveConfig({ project: null, repo, ...text === null ? {} : { repository: "-", text } });
      for (const e of result.errors) console.error(`error: ${repo}: ${e}`);
      return [repo, printedOf(result, repo)];
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return [repo, { error: error.message }];
    }
  }));
  console.log(JSON.stringify(printed));
}
function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { repository: { type: "string" }, repo: { type: "string" }, repos: { type: "boolean" }, schema: { type: "boolean" }, capabilities: { type: "boolean" }, json: { type: "boolean" }, get: { type: "string" }, hook: { type: "boolean" }, models: { type: "boolean" }, agent: { type: "string", default: "claude" } }
  });
  const { repository, repo, repos, schema, capabilities, json, get, hook, models, agent: name } = values;
  const usage = 'usage: node config.mjs [<project path> | [--repository <file>] [--repo <owner/repo>]] [--models] [--json | --get <key>] | node config.mjs --repos | node config.mjs --schema | node config.mjs [<project path>] --capabilities | node config.mjs [<project path>] --hook [--agent claude|codex|antigravity|opencode]\n<key>: a dotted path into the --json object, such as trustedAuthors or labels.ready\n--models: ask the CLI of each other agent for its model list and refuse a model it does not list (slow; config show and doctor pass it)\n--repos: stdin holds { "<owner/repo>": <its cedarloom.json text or null> }';
  if (schema) {
    if (process.argv.length > 3) throw new Refused(`--schema: takes no other argument
${usage}`);
    return console.log(JSON.stringify(configSchema(), null, 2));
  }
  if (repos) return printRepos(usage, !positionals.length && repository === void 0 && repo === void 0 && !capabilities && !json && get === void 0 && !hook && !models && name === "claude");
  if (positionals.length > 1 || (repository !== void 0 || repo !== void 0) && positionals.length || json && get !== void 0 || hook && (repository !== void 0 || repo !== void 0 || capabilities || json || get !== void 0 || models) || capabilities && (repository !== void 0 || repo !== void 0 || json || get !== void 0 || models) || !AGENTS.includes(name) || !hook && name !== "claude") throw new Refused(usage);
  if (repo !== void 0 && !REPO_NAME.test(repo)) throw new Refused(`--repo: must name a repository as owner/repo
${usage}`);
  const project = positionals[0] ?? null;
  if (capabilities) {
    const result2 = resolveConfig({ project: project ?? ".", env: process.env, listAgents: false });
    for (const e of result2.errors) console.error(`error: ${e}`);
    return console.log(JSON.stringify(capabilitiesOf(result2), null, 2));
  }
  const lookup = { project, repository, repo: repo ?? (project && !hook ? originRepo(project) : void 0) };
  const lists = /* @__PURE__ */ new Map();
  const { result, warnings, defaultSession } = hook ? { ...leftOut(lookup.project ?? ".", process.env), defaultSession: "plain" } : { ...resolveFull({ ...lookup, listAgents: models === true, lists }), warnings: [] };
  if (hook) {
    const envWarning = name === "claude" ? writeClaudeEnv(process.env) : void 0;
    const roles = modelLine(result, name);
    const notes = readFileSync(fileURLToPath(new URL(`../providers/agent/${name}-notes.md`, import.meta.url)), "utf8").trim();
    const additionalContext = [...warnings.map(({ layer }) => `CedarLoom config: the ${layer} config was refused and left out.`), activeLine(result), roles, gatesLine(result.flow), notes].join("\n");
    const messages = [...warnings.map(({ shown: shown2 }) => shown2), ...envWarning ? [envWarning] : [], ...result.errors.map((e) => `CedarLoom config: ${e}`), ...result.ignored.length ? [ignoredLine(result)] : []];
    return console.log(JSON.stringify({ ...messages.length ? { systemMessage: messages.join("\n") } : {}, hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }));
  }
  for (const e of result.errors) console.error(`error: ${e}`);
  const printed = printedOf(result, lookup.repo, lists);
  const { instructions } = printed;
  if (json) return console.log(JSON.stringify(printed, null, 2));
  if (get !== void 0) {
    const value = get.split(".").reduce((o, k) => isObject(o) && Object.hasOwn(o, k) ? o[k] : void 0, printed);
    if (value === void 0) {
      console.error(`${shown(get)}: no such key
${usage}`);
      process.exitCode = 2;
      return;
    }
    const plain = (v) => typeof v === "string" ? v : JSON.stringify(v);
    for (const line of Array.isArray(value) ? value : [value]) console.log(plain(line));
    return;
  }
  console.log(`Files: ${Object.entries(result.files).map(([layer, path]) => `${layer} ${path}`).join("; ")}`);
  console.log(`instructions: ${instructions.length ? instructions.map((l) => `${l.name} ${shown(l.file)}${l.error ? ` (not added: ${l.error})` : ""}`).join("; ") : "none, the rules feature is off"}`);
  if (result.ignored.length) console.log(ignoredLine(result));
  const ranked = (candidates) => candidates.map(described).join(" or ");
  const shownRole = (r) => `${r.grade ? `${r.grade}${r.effort ? ` ${r.effort.low === r.effort.high ? r.effort.low : `${r.effort.low} to ${r.effort.high}`}` : ""}: ` : ""}${ranked(r.candidates)}${(r.sized ?? []).map((c) => `; size ${c.size}: ${described(c)} (bench ${shown(c.bench)})`).join("")}`;
  console.log(`agents: ${result.agents.join(", ")}`);
  for (const role of LIST_ROLES) console.log(`${role}: ${shownRole(result.models[role])} (${result.models[role].layer})`);
  console.log(`review: ${result.models.review.map((r) => `${"candidates" in r ? shownRole(r) : commandLabel(r)} (${r.layer})`).join(", ")}`);
  console.log(`verifier: ${modelOf(result.verifier)}`);
  const levelLines = ["build", "review", "verify"].flatMap((role) => RISKS.map((risk) => {
    const level = [result.models.levels[role][risk]].flat();
    return { role, risk, level };
  }));
  for (const { role, risk, level } of levelLines) console.log(`${role}.${risk}: ${level.map((r) => `${"candidates" in r ? shownRole(r) : commandLabel(r)} (${r.layer})`).join(", ")}`);
  const list = (values2) => values2.length ? values2.map(shown).join(", ") : "none";
  console.log(`features: ${Object.entries(result.features).map(([key, on2]) => `${key} ${on2 ? "on" : "off"}`).join(", ")}`);
  console.log(`monitor: ${Object.entries(result.monitor).map(([key, on2]) => `${key} ${on2 ? "on" : "off"}`).join(", ")}`);
  console.log(`kaizen: unusedFenceDays ${result.kaizen.unusedFenceDays}`);
  console.log(`mode: ${result.mode}`);
  console.log(`merge: ${result.merge ? "on" : "off"}`);
  console.log(`decisions: target ${result.decisions.target}`);
  console.log(`sensitivePaths, besides the built-in list: ${list(result.sensitivePaths)}`);
  for (const kind of OWNER_KIND_NAMES) console.log(`ownerPaths.${kind}: allow ${list(result.ownerPaths[kind].allow)}; block ${list(result.ownerPaths[kind].block)}`);
  console.log(`generated, besides the built-in list: ${list(result.generated)}`);
  console.log(`trustedAuthors: ${list(result.trustedAuthors)}`);
  console.log(`reviewBots: ${list(result.reviewBots.logins)}; fix at ${RISKS.map((r) => `${r} ${result.reviewBots.fix[r] ? "on" : "off"}`).join(", ")}`);
  const layerOf = (key) => result.sources[`flow.${key}`];
  console.log(`flow: followUps ${result.flow.followUps} (${layerOf("followUps")}), recheckShare ${result.flow.recheckShare} (${layerOf("recheckShare")})`);
  console.log(`flow.default: ${result.flow.default} (${layerOf("default")})`);
  const batch = result.flow.batch;
  console.log(`flow.batch: ${batch.enabled ? "on" : "off"} (${layerOf("batch.enabled")}), flow routine ${batch.flow.routine}, elevated ${batch.flow.elevated} (${layerOf("batch.flow")}), at most ${batch.issues} issues (${layerOf("batch.issues")}), soft ${batch.softFiles} (${layerOf("batch.softFiles")}) and hard ${batch.hardFiles} files (${layerOf("batch.hardFiles")})`);
  for (const [i, r] of result.flow.select.entries()) {
    const when = Object.entries(r.when).map(([k, v]) => `${k} ${v.map(shown).join(", ")}`).join("; ") || "any run";
    console.log(`flow.select[${i}] (${r.layer}): ${when} -> ${r.template}${r.step !== void 0 ? ` at ${r.step}` : ""}`);
  }
  for (const [name2, t] of Object.entries(result.flow.triggers)) {
    console.log(`flow.triggers.${name2} (${result.sources[`flow.triggers.${name2}`]}): ${t.enabled ? "on" : "off"}, ${t.trigger}${t.at ? ` ${t.at}` : ""}${t.count === void 0 ? "" : ` ${t.count}`}${t.filter?.labels ? ` ${t.filter.labels.map(shown).join(", ")}` : ""} -> ${t.flow}${t.models ? `, models ${t.models.map((c) => `${c.agent}/${c.model}${c.effort ? ` ${c.effort}` : ""}`).join(", ")}` : ""}`);
  }
  for (const r of RISKS) console.log(`flow.gates.${r}: ${GATE_FIELDS.map((f) => `${f} ${result.flow.gates[r][f]} (${layerOf(`gates.${r}.${f}`)})`).join(", ")}`);
  const p = result.flow.points, { before } = p.gate, { conflict } = p.followUp;
  for (const name2 of POINT_NAMES) {
    const steps = name2 === "gate.before" ? before.map((s) => `run ${s.run.map(shown).join(" ")}${s.files ? ` on ${s.files.map(shown).join(" ")}` : ""} (${s.layer})`) : name2 === "followUp.conflict" && conflict ? [...conflict.steps.map((s) => `container ${shown(s.container)} (project)`), `gate container ${shown(conflict.gate.container)} (project)`] : name2 === "merge.before" ? p.merge.before.map((s) => `${"run" in s ? `run ${s.run.map(shown).join(" ")}` : `ext ${s.ext}`}, atNever ${s.atNever} (${s.layer})`) : name2 === "followUp.conflict" ? [] : { "ready.before": p.ready.before, "followUp.redCi": p.followUp.redCi, "review.before": p.review.before, "review.findings": p.review.findings, "pr.before": p.pr.before }[name2].map((s) => `${"run" in s ? `run ${s.run.map(shown).join(" ")}` : `ext ${s.ext}`} (${s.layer})`);
    console.log(`flow.points.${name2}: ${steps.length ? steps.join("; ") : "none"}`);
  }
  console.log(`dispatchWorkflows: ${list(result.dispatchWorkflows)}`);
  console.log(`providers: ${HOSTED.map((c) => `${c} ${result.providers[c]}${result.experimental.includes(c) ? " (experimental)" : ""}`).join(", ")}`);
  console.log(`alerts: ${result.alerts.enabled ? "on" : "off"}, fix ${result.alerts.fix ? "on" : "off"}`);
  console.log(`daysKept: ${result.daysKept}`);
  console.log(`pluginAgent: ${result.pluginAgent}`);
  console.log(`accounts: ${Object.entries(result.accounts).map(([agent2, a]) => `${agent2} ${a.provider} (${a.layer})`).join(", ")}`);
  console.log(`usage.lines: ${Object.entries(result.usage.lines).map(([agent2, l]) => `${agent2} ${l.fiveHour}/${l.weekly} (${l.layer})`).join(", ")}`);
  console.log(`caps: ${METRICS.map((m) => `${m} ${result.caps[m] ? "on" : "off"}`).join(", ")}, waits ${result.caps.waits === false ? "off" : `${result.caps.waits} hours`}, progress ${result.caps.progress ? "on" : "off"}`);
  console.log(`maxWorkers: ${result.maxWorkers}`);
  console.log(`maxOpenPullRequests: ${result.maxOpenPullRequests}`);
  console.log(`maxNeedsOwner: ${result.maxNeedsOwner}`);
  console.log(`mergeHours: ${result.mergeHours}`);
  if (result.limits) console.log(`limits: maxWorkers ${result.limits.maxWorkers}, maxOpenPullRequests ${result.limits.maxOpenPullRequests}`);
  console.log(`workerPermissionMode: ${result.workerPermissionMode}`);
  const experimentalSecrets = new Set(AGENTS.flatMap((a) => {
    const t = agent(a).token;
    return t?.experimental ? [t.key] : [];
  }));
  const form = (source) => !source ? "not set" : "app" in source ? `app ${shown(source.app.client)} (${form(source.app.key)})` : "file" in source ? `file ${shown(source.file)}` : `command ${shown(source.command[0] ?? "")}`;
  for (const key of SECRETS) console.log(`workers.${key}: ${form(result.workers[key])}${result.workers[key] && experimentalSecrets.has(key) ? " (experimental)" : ""}`);
  const tokens = Object.entries(result.workers.tokens);
  if (!tokens.length) console.log("workers.tokens: none");
  for (const [name2, source] of tokens) console.log(`workers.tokens.${name2}: ${form(source)}`);
  console.log(`session: ${shown(result.session)}`);
  console.log(`sandbox: ${result.sandbox}`);
  console.log(`sandboxDomains: ${result.sandboxDomains.length ? list(result.sandboxDomains) : "open network"}`);
  console.log(`sandboxNetwork: ${result.sandboxNetwork ?? "the engine's own"}`);
  console.log(`terminalCommand: ${result.terminalCommand ? result.terminalCommand.map(shown).join(" ") : "the platform default"}`);
  console.log(`containerEngine: ${result.containerEngine ?? "none"}`);
  const servers = Object.entries(result.modelServers);
  console.log(`modelServers: ${servers.length ? servers.map(([id, ref]) => `${id} ${ref}`).join(", ") : "none"}`);
  console.log(`worktreesBesideClone: ${result.worktreesBesideClone ? "on" : "off"}`);
  console.log(`scheduleHours: ${result.scheduleHours}`);
  console.log(`sessionHours: ${result.sessionHours}`);
  console.log(`app: stalePollMinutes ${result.app.stalePollMinutes}, failedTaskHours ${result.app.failedTaskHours}, usageNearPoints ${result.app.usageNearPoints}`);
  console.log(`resumeOnReply: ${result.resumeOnReply ? "on" : "off"}`);
  console.log(`stacks: ${result.stacks ? "on" : "off"}`);
  const on = (value) => value ? "on" : "off";
  console.log(`labels: ${LABEL_ROLES.map((r) => `${r} ${shown(result.labels[r])}`).join(", ")}`);
  console.log(`priority, the project config's: ${result.priority ?? "none"}`);
  if (result.needsHuman) console.log(`needsHuman: ${result.needsHuman}`);
  const matchText = (e) => Object.keys(e).length === 1 ? Object.values(e)[0] : Object.entries(e).map(([k, v]) => `${k}=${v}`).join(" ");
  const scoped = (a) => a in MATCH_FIELDS ? `; allow ${result.scopes[a].allow.map((l) => list(l.map(matchText))).join(" and ") || "any"}; block ${list(result.scopes[a].block.map(matchText))}` : "";
  for (const a of ACTIONS) console.log(`actions.${a}: ${RISKS.map((r) => `${r} ${result.answers[a][r]}`).join(", ")}${scoped(a)}`);
  console.log(`scoring: sample ${result.scoring.sample}%, scorers ${result.scoring.scorers ? list(result.scoring.scorers) : "all"}, auto ${on(result.scoring.auto)}`);
  console.log(`bench: suites ${list(result.bench.suites)}, k ${result.bench.k}, maxTokens ${result.bench.maxTokens ?? "none"}, auto ${on(result.bench.auto)}, retainTrials ${result.bench.retainTrials}`);
  console.log(`watch.cleanupTime: ${result.watch.cleanupTime}`);
  console.log(`watch.logLevel: ${result.watch.logLevel}`);
  console.log(`watch.logDays: ${result.watch.logDays}`);
  const entry = (name2, e, resolvedSession) => [name2, e.enabled === void 0 ? "" : e.enabled ? "on" : "off", e.priority, e.needsHuman === void 0 ? "" : `needsHuman ${e.needsHuman}`, (resolvedSession ?? e.session) === void 0 ? "" : `session ${shown(resolvedSession ?? e.session)}`, e.maxWorkers === void 0 ? "" : `maxWorkers ${e.maxWorkers}`, e.maxOpenPullRequests === void 0 ? "" : `maxOpenPullRequests ${e.maxOpenPullRequests}`, e.path, Object.keys(e.areas ?? {}).filter((k) => !k.startsWith("//")).map(shown).join(", ").replace(/^(?=.)/, "areas ")].filter(Boolean).join(" ");
  console.log(`watch.owners: ${list(Object.entries(result.watch.owners).map(([login, o]) => `${entry(login, o)}${Object.keys(o.repos ?? {}).length ? ` (${Object.entries(o.repos ?? {}).map(([r, e]) => entry(r, e, sessionOf(result.watch, r, defaultSession))).join(", ")})` : ""}`))}`);
  console.log(`watch.repos: ${list(Object.entries(result.watch.repos).map(([repo2, e]) => entry(repo2, e, sessionOf(result.watch, repo2, defaultSession))))}`);
  console.log(`watch.paused: ${list(result.watch.paused)}`);
  const modelRoles = [...LIST_ROLES.map((r) => result.models[r]), ...result.models.review, ...result.models.verify ? [result.models.verify] : [], ...levelLines.flatMap(({ level }) => level)];
  const modelLayers = [...new Set(modelRoles.map((r) => r.layer).filter((l) => l !== "default"))].map((layer) => `models (${layer})`);
  console.log(`set outside the defaults: ${list([...Object.entries(result.sources).filter(([, layer]) => layer !== "default").map(([key, layer]) => `${key} (${layer})`), ...modelLayers])}`);
}
const EFFECTS = {
  "features.guard": ["security"],
  "features.rules": ["security"],
  "features.kaizen": ["security"],
  monitor: ["security"],
  models: ["security"],
  agents: ["security"],
  workerPermissionMode: ["security"],
  workers: ["security"],
  session: ["security"],
  sandbox: ["security"],
  sandboxDomains: ["security"],
  sandboxNetwork: ["security"],
  terminalCommand: ["security"],
  notify: ["security"],
  rules: ["security"],
  levels: ["security", "merging"],
  actions: ["security", "merging"],
  dispatchWorkflows: ["security"],
  providers: ["security", "merging"],
  labels: ["security"],
  extensions: ["security"],
  trustedAuthors: ["security", "merging"],
  reviewBots: ["merging"],
  flow: ["security", "merging"],
  merge: ["merging"],
  needsHuman: ["security", "merging"],
  resumeOnReply: ["merging"],
  stacks: ["merging"],
  reviewSpecs: ["merging"],
  sensitivePaths: ["merging"],
  ownerPaths: ["security", "merging"],
  generated: ["merging"],
  mergeHours: ["merging"],
  watch: ["security", "merging"]
};
const OWNER_SETTINGS = ["needsHuman", "levels", "actions", "merge", "mergeHours", "trustedAuthors", "reviewBots", "resumeOnReply", "stacks", "sensitivePaths", "generated", "ownerPaths", "dispatchWorkflows", "labels", "providers", "agents", "session", "extensions", "workerPermissionMode", "sandbox", "sandboxDomains", "sandboxNetwork", "terminalCommand", "workers", "notify", "caps", "usage", "watch", "features.guard", "features.rules", "features.kaizen", "flow.gates", "flow.points"];
const OWNER_PATHS = OWNER_SETTINGS.map((s) => s.split("."));
function settingPath(path) {
  const rest = path[0] === "owners" ? path.slice(2) : path;
  if (rest[0] !== "repos") return rest;
  const at = rest.findIndex((part, i) => i > 0 && REPO_KEYS.includes(part));
  return at < 0 ? [] : rest.slice(at);
}
const startsWith = (path, prefix) => prefix.every((part, i) => path[i] === part);
const ownerPath = (path) => OWNER_PATHS.some((p) => startsWith(settingPath(path), p));
const ownerSetting = (key) => ownerPath(key) || OWNER_PATHS.some((p) => startsWith(p, settingPath(key)));
const SECRET_DESCRIPTIONS = {
  signingKey: "The private SSH key a sandboxed worker signs commits with, without a passphrase.",
  claudeToken: "A sandboxed Claude worker's token, from claude setup-token.",
  codexToken: "A container-sandboxed Codex worker's OpenAI API key, billed at API rates.",
  antigravityToken: "A container-sandboxed Antigravity worker's Gemini API key, billed at API rates (experimental, untested live)."
};
const secretSchema = (description) => ({ anyOf: [
  { type: "object", additionalProperties: false, required: ["file"], properties: { file: pattern(ABSOLUTE, "The absolute path of a file only you can read.") } },
  { type: "object", additionalProperties: false, required: ["command"], properties: { command: { type: "array", minItems: 1, prefixItems: [pattern(ABSOLUTE, "The absolute path of the program.")], items: strings, description: "A program and its arguments, run with no shell, that prints the secret." } } }
], description });
const bool = (description, value) => ({ type: "boolean", ...value === void 0 ? {} : { default: value }, description });
const whole = ([minimum, maximum], description, value) => ({ type: "integer", minimum, maximum, ...value === void 0 ? {} : { default: value }, description });
const pattern = (re, description) => ({ type: "string", pattern: re.source, description });
const strings = { type: "string", minLength: 1 };
const fields = (properties, description) => ({ type: "object", additionalProperties: false, patternProperties: { "^//": {} }, properties, description });
const keyed = (key, form, description) => ({ type: "object", additionalProperties: false, patternProperties: { "^//": {}, [key.source]: form }, description });
const ABSOLUTE = /^\//;
const REPOSITORY = REPO_NAME;
function configSchema() {
  const d = resolveConfig({ project: null, skipUser: true });
  const project = JSON.parse(readFileSync(fileURLToPath(new URL("cedarloom.schema.json", import.meta.url)), "utf8").replaceAll('"#/$defs/', '"#/$defs/project/$defs/'));
  const effortName = { enum: [...EFFORTS] };
  const grade = { anyOf: [{ enum: [...GRADES] }, { type: "object", required: ["grade", "effort"], additionalProperties: false, properties: { grade: { enum: [...GRADES] }, effort: { anyOf: [effortName, { type: "array", minItems: 2, maxItems: 2, items: effortName }] } } }], description: `a grade (${GRADES.join(", ")}), or { grade, effort } with one effort or a range [low, high] a step starts at the low end of` };
  const candidate2 = (extra = {}) => ({ type: "object", required: ["agent", "model"], properties: { agent: { enum: [...AGENTS] }, model: { type: "string" }, effort: { type: "string" }, ...extra } });
  const candidates = (extra) => ({ type: "array", minItems: 1, items: candidate2(extra) });
  const role = { anyOf: [grade, candidates()] };
  const limits = { maxWorkers: whole([1, MAX_WORKERS], "The most workers the watcher runs at once there."), maxOpenPullRequests: whole([1, MAX_OPEN], "The most open pull requests there at which the watcher still starts a build.") };
  const sessionSchema = { anyOf: [{ enum: [...PROVIDERS] }, pattern(EXTENSION_PROVIDER, "A session provider of an approved extension, <extension id>/<provider>.")], description: "Where the watcher runs a worker's session." };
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
  const actions = (description) => ({ type: "object", propertyNames: { enum: [...ACTIONS] }, additionalProperties: { anyOf: [row, ...SCOPED.map(scopedRow)] }, allOf: [{ type: "object", properties: Object.fromEntries(ACTIONS.map((a) => [a, a in MATCH_FIELDS ? scopedRow(a) : row])) }], description });
  const entry = { priority: { enum: [...PRIORITY], description: "Its priority in the watcher's start order." }, needsHuman: { anyOf: [{ enum: [...REPO_LEVELS] }, { type: "string", description: "A name of levels." }], description: `How much the watcher asks the owner there: ${REPO_LEVELS.join(", ")} or a level of levels.` }, actions: actions("Rows over its level's, per action; the repository's entry's over its owner's."), enabled: bool("false switches it off."), session: sessionSchema, ...limits };
  const repoEntry = fields({ path: pattern(ABSOLUTE, "The absolute path of the repository's clone."), ...entry, areas: { type: "object", description: "Areas of the repository, each a list of path globs or { paths, maxWorkers, maxOpenPullRequests }." } }, "A watched repository.");
  const riskMap = (entry2) => fields(Object.fromEntries(RISKS.map((r) => [r, entry2])), "One entry per risk level (routine, elevated, critical).");
  const buildEntry = { anyOf: [grade, candidates({ size: { enum: [...SIZES] }, bench: { type: "string" } })] };
  const reviewEntry = { anyOf: [grade, { type: "array", minItems: 1, items: { anyOf: [grade, candidates(), fields({ command: pattern(COMMAND, "A command line that reads the brief on stdin.") }, "A command reviewer.")] } }] };
  const forms = {
    models: fields({
      build: { anyOf: [buildEntry, riskMap(buildEntry)] },
      review: { anyOf: [reviewEntry, riskMap(reviewEntry)] },
      verify: { anyOf: [role, riskMap(role)] },
      fableFallback: { anyOf: [{ const: "wait" }, candidate2()], default: "wait", description: `What runs when every account's Fable bucket is full: "wait" (default) or a candidate of the same risk level.` },
      ...Object.fromEntries(["light", ...MONITOR_ROLES].map((r) => [r, role]))
    }, "The model of each role: a grade, candidates { agent, model, effort }, or a per-risk-level map for build, review and verify; a reviewer may also be a command. The loader checks each model and effort for its agent."),
    monitor: fields({
      folder: pattern(ABSOLUTE, "The absolute path of the mishap log's folder."),
      ...Object.fromEntries(Object.keys(MONITOR).map((k) => [k, bool(`The monitor's ${k} switch.`, d.monitor[k])]))
    }, "The monitor's switches and the mishap log's folder."),
    kaizen: fields({ unusedFenceDays: whole(RANGE.unusedFenceDays, "The days a flow point step runs without a hold before kaizen.mjs --propose proposes its removal.", d.kaizen.unusedFenceDays) }, "kaizen.mjs's settings."),
    rules: fields({ extra: pattern(ABSOLUTE, "The absolute path of a rules file outside any clone: in the user config the organization's, added to each session; in a repos section that repository's local one, added to its sessions alone.") }, "The organization's or a repository's local rules."),
    needsHuman: { anyOf: [{ enum: ["never"] }, { type: "string", description: "A name of levels." }], description: "never or a level of levels, which overrides every repository's needsHuman level; a repository's level goes on its watch entry or in its project config." },
    actions: actions("What CedarLoom does without you, per action: ask, notify or allow, or one of them per risk class, over the level's rows in every repository; a watch entry's actions go over these."),
    levels: { type: "object", additionalProperties: actions("A level's rows per action; a row or class it leaves out asks."), description: "Your own needsHuman levels by name: tables of what CedarLoom does without you per action and risk class." },
    features: fields(Object.fromEntries(Object.entries(FEATURES).map(([name, f]) => [name, {
      ...bool(`The ${name} feature.`, f.default),
      "x-scopes": ["user", ..."userOnly" in f ? [] : ["owner", "local"], ...f.model ? [] : ["project"]],
      ...f.model ? {} : { "x-on-only": true },
      ...EFFECTS[`features.${name}`] ? { "x-effect": EFFECTS[`features.${name}`] } : {}
    }])), "The hooks and features, each on or off."),
    mode: { enum: [...MODES], default: d.mode, description: "How a session starts: here (you answer its questions) or away." },
    merge: bool("true lets the watcher merge where no layer turns it off.", d.merge),
    reviewSpecs: pattern(PATH, "Folder of intended behavior specs for review."),
    decisions: fields({
      target: { enum: [...DECISION_TARGETS], default: d.decisions.target, description: 'Where flow runs write numbered decision records: "off" (default) or "repo" (docs/decisions/).' }
    }, "Opt-in decision records for spec steps, critical runs and issue groups."),
    sensitivePaths: { type: "array", items: pattern(PATH, "A path from the repository root."), default: d.sensitivePaths, description: "Paths the watcher never merges a change to, besides its built-in list; they add up over the layers." },
    ownerPaths: fields(Object.fromEntries(OWNER_KIND_NAMES.map((kind) => [kind, fields({
      allow: { type: "array", items: pattern(PATH, "A path from the repository root."), default: d.ownerPaths[kind].allow, description: `Built-in ${kind} entries the watcher no longer holds, at or under each path; they add up over the layers. A project config may not set it.` },
      block: { type: "array", items: pattern(PATH, "A path from the repository root."), default: d.ownerPaths[kind].block, description: `Paths held as ${kind} besides the built-in ones; they add up over the layers, a project config's too.` }
    }, `The built-in owner-only list of the ${kind} kind (${OWNER_KINDS[kind].paths.length} paths, ${OWNER_KINDS[kind].names.length} names): the row actions.${kind} decides it.`)])), "The allow and block lists of each kind of the built-in owner-only list."),
    generated: { type: "array", items: pattern(GLOB, "A path glob from the repository root: * and ? within a segment, ** across segments."), default: d.generated, description: "Path globs of generated files, besides the built-in lockfiles, *.generated.* files and screenshot folders: a conflict in these files alone starts a regenerate job instead of a worker; they add up over the layers." },
    trustedAuthors: { type: "array", items: strings, default: d.trustedAuthors, description: "Logins whose review text the watcher acts on and whose pull requests it may merge; they add up over the layers." },
    reviewBots: fields({
      logins: { type: "array", items: strings, default: d.reviewBots.logins, description: "The review bots whose threads and texts the watcher's follow-ups fix; they add up over the layers." },
      fix: fields(Object.fromEntries(RISKS.map((r) => [r, bool(`true: follow-ups fix the review bots' findings on ${r === "elevated" ? "an" : "a"} ${r} pull request; false sends them to you. Off where any layer turns it off.`, d.reviewBots.fix[r])])), "Whether follow-ups fix the review bots' findings, per risk class of the pull request.")
    }, "The review bots and the risk classes at which follow-ups fix their findings."),
    flow: fields({
      gates: fields(Object.fromEntries(RISKS.map((r) => [r, fields({
        review: whole(RANGE.review, `The reviews of ${r === "elevated" ? "an" : "a"} ${r} change: 0 skips the review and its fix rounds.`, d.flow.gates[r].review),
        fixRounds: whole(RANGE.fixRounds, `The fix rounds after the review of ${r === "elevated" ? "an" : "a"} ${r} change.`, d.flow.gates[r].fixRounds),
        recheck: { enum: [...RECHECKS], default: d.flow.gates[r].recheck, description: "When a fix round is reviewed again: never, blocking (only after it fixed a Blocking finding or rejected a finding or review bot comment) or always." },
        spec: bool("true: a spec with an acceptance table comes first.", d.flow.gates[r].spec),
        securityReview: bool("true: a Claude reviewer adds the security review command.", d.flow.gates[r].securityReview)
      }, `The gates of ${r === "elevated" ? "an" : "a"} ${r} change.`)])), "The review gates per risk class."),
      followUps: whole(RANGE.followUps, "The follow-ups a pull request gets before the watcher hands it to you.", d.flow.followUps),
      recheckShare: { type: "number", minimum: 0, maximum: 1, default: d.flow.recheckShare, description: "The most of a pull request's changed lines, lockfiles left out, a new head may move and still get a recheck of the moved files in place of a full review." },
      default: { enum: [...BUILTIN_TEMPLATES], description: "The flow template a run follows when no rule picks another; the user and local configs set it.", default: d.flow.default },
      batch: fields({
        enabled: bool("true: the watcher builds related ready issues as one flow run and one pull request that closes each; a critical issue keeps its own run. Issues group by a cl:batch:<name> label or milestone first, else by the area their text names.", d.flow.batch.enabled),
        flow: { oneOf: [pattern(TEMPLATE_ID, "The flow template or chain id every batch follows, as builtin/build."), fields(Object.fromEntries(BATCH_RISKS.map((r) => [r, pattern(TEMPLATE_ID, `The flow template or chain id a batch of ${r} issues follows.`)])), "A flow id per class of the batch, its highest; a critical issue never batches.")], default: d.flow.batch.flow, description: "The flow template or chain id a batch follows, one for every class or one per class (routine, elevated); a class that names none follows flow.default." },
        issues: whole(RANGE.batchIssues, "The most issues in one batch.", d.flow.batch.issues),
        softFiles: whole(RANGE.batchFiles, "The files the issues of a batch name together before it takes no more issues.", d.flow.batch.softFiles),
        hardFiles: whole(RANGE.batchFiles, "The most files a batch may change: a run past it opens no pull request and gives its issues back.", d.flow.batch.hardFiles)
      }, "Batches of related ready issues; the user, owner and local configs set it."),
      select: SELECT_SCHEMA,
      triggers: TRIGGERS_SCHEMA,
      points: fields({
        ready: fields({ before: { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments, which reads the issue as JSON on stdin and prints its verdict." }, ext: pattern(EXTENSION_PROVIDER, "An approved extension's check, <extension id>/<check>.") }, "A run or ext step."), oneOf: [{ required: ["run"] }, { required: ["ext"] }] }, description: `Checks the watcher runs before a ready issue's worker starts, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS["ready.before"].timeout} seconds, and one that does not pass holds the start.` } }, "The ready step's points."),
        gate: fields({
          before: { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments; the changed files follow." }, files: { type: "array", minItems: 1, items: strings, description: "Git pathspecs of the changed files the step takes; all without it." } }, "A run step."), required: ["run"] }, description: `Checks gate.mjs runs in order before the gate on the changed files, the project config's after them; each stops after ${POINTS["gate.before"].timeout / 60} minutes and a failure fails the gate.` }
        }, "The gate step's points."),
        followUp: fields({ redCi: { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments, which reads the red checks as JSON on stdin and prints its verdict." }, ext: pattern(EXTENSION_PROVIDER, "An approved extension's check, <extension id>/<check>.") }, "A run or ext step."), oneOf: [{ required: ["run"] }, { required: ["ext"] }] }, description: `Checks the watcher runs before a follow-up on red checks starts, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS["followUp.redCi"].timeout} seconds. The text of each that passes goes to the follow-up's brief; one that does not pass is logged.` } }, "The follow-up step's points; conflict is the project config's alone."),
        merge: fields({
          before: { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments, which reads the merge as JSON on stdin and prints its verdict." }, ext: pattern(EXTENSION_PROVIDER, "An approved extension's check, <extension id>/<check>."), atNever: { enum: [...AT_NEVER], default: "hold", description: "At needsHuman never: hold keeps the pull request open on its hold; merge merges past it and names the step." } }, "A run or ext step."), oneOf: [{ required: ["run"] }, { required: ["ext"] }] }, description: `Checks the watcher runs after its built-in merge checks, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS["merge.before"].timeout} seconds and a failure holds the merge.` }
        }, "The merge step's points."),
        review: fields(Object.fromEntries(["before", "findings"].map((point) => [point, { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments, which reads the review as JSON on stdin and prints its verdict." }, ext: pattern(EXTENSION_PROVIDER, "An approved extension's check, <extension id>/<check>.") }, "A run or ext step."), oneOf: [{ required: ["run"] }, { required: ["ext"] }] }, description: point === "before" ? `Checks review.mjs before runs before the reviewers, whose text goes to them as context; each stops after ${POINTS["review.before"].timeout / 60} minutes. One that fails is a warning, and stops the review of a critical change.` : `Checks review.mjs findings runs after the reviewers, which may raise a finding to Important or Blocking, never lower one; each stops after ${POINTS["review.findings"].timeout / 60} minutes. One that fails is a warning, and fails the call for a critical change.` }])), "The review step's points."),
        pr: fields({ before: { type: "array", maxItems: MAX_STEPS, items: { ...fields({ run: { type: "array", minItems: 1, prefixItems: [pattern(PROGRAM, "A program's name on PATH.")], items: { type: "string" }, description: "The program and its arguments, which reads the branch as JSON on stdin and prints its verdict." }, ext: pattern(EXTENSION_PROVIDER, "An approved extension's check, <extension id>/<check>.") }, "A run or ext step."), oneOf: [{ required: ["run"] }, { required: ["ext"] }] }, description: `Checks gate.mjs runs after the gate passed, on the committed head; each stops after ${POINTS["pr.before"].timeout / 60} minutes. One that does not pass fails the gate, so the session opens no pull request.` } }, "The pull request step's points.")
      }, "Steps at the flow's hook points (core/flow.mjs POINTS); followUp.conflict is the project config's alone.")
    }, "The review gates per risk class, the follow-up cap and the hook points' steps; a project config may only tighten the gates and add steps."),
    alerts: fields({
      enabled: bool("false keeps the watcher from reading the repository's security alerts.", d.alerts.enabled),
      fix: bool("true lets the watcher start a fix flow run by itself for each fixable alert, which spends usage; false opens an owner issue for it instead, as for the other alerts.", d.alerts.fix)
    }, "The watcher's security alerts."),
    resumeOnReply: bool("true lets your reply to a worker's question resume it.", d.resumeOnReply),
    stacks: bool("false keeps the watcher from stacking pull requests here: an issue behind one with an open pull request waits for it to merge, and every pull request goes against the default branch.", d.stacks),
    daysKept: whole(RANGE.daysKept, "The days the watcher keeps finished worktrees and their logs.", d.daysKept),
    labels: fields(Object.fromEntries(LABEL_ROLES.map((r) => [r, { ...pattern(LABEL, `The name of the ${r} label.`), default: d.labels[r] }])), "The name of each label role, each unique, case aside; the user and local configs set them."),
    dispatchWorkflows: { type: "array", items: pattern(WORKFLOW_FILE, "A workflow file name, as snapshots.yml."), default: d.dispatchWorkflows, description: "The workflows the guard lets a session dispatch; they add up over the layers." },
    providers: fields({
      ...Object.fromEntries(HOSTED.map((c) => [c, { enum: [...names(c)], default: d.providers[c], description: `The ${c} provider.` }])),
      issueMap: keyed(TRACKER_KEY, { ...fields({ issues: { enum: [...names("issues")], description: "The issue provider that serves the tracker." }, repo: pattern(REPOSITORY, "The watched repository its issues build in, as owner/repo.") }, "An outside tracker."), required: ["issues", "repo"] }, "Each key of an outside tracker (a team or project key, as ENG, or a tracker path) with its issue provider and the watched repository its issues build in, each repository once.")
    }, "The repository and issue providers of the repository; the watcher starts no worker on one the guard does not cover."),
    scoring: fields({
      sample: whole(RANGE.sample, "The percent of finished jobs the judge grades.", d.scoring.sample),
      scorers: { type: "array", items: strings, minItems: 1, uniqueItems: true, description: "The rubric scorers the judge runs, by name; all of them when unset." },
      auto: bool("true lets the watcher start leftover scoring batches by itself, with features.judge on; cedarloom score runs either way. Only the user config sets it.", d.scoring.auto)
    }, "The judge's grading."),
    bench: fields({
      suites: { type: "array", items: pattern(SUITE_NAME, "A suite name."), minItems: 1, uniqueItems: true, default: d.bench.suites, description: "The suites a bench run takes." },
      k: whole(RANGE.benchK, "The runs per task and configuration.", d.bench.k),
      maxTokens: whole(RANGE.maxTokens, "The tokens one bench run may spend; no budget when unset."),
      auto: bool("true lets the watcher start leftover bench runs and a run for each new Claude model by itself, with features.bench on; cedarloom bench run runs either way. Only the user config sets it.", d.bench.auto),
      retainTrials: whole(RANGE.retainTrials, "The newest runs per suite whose diff, check output and secret-redacted transcript the bench keeps for diagnosis and cedarloom bench rescore; 0 keeps none. Only the user config sets it.", d.bench.retainTrials)
    }, "What a bench run takes."),
    agents: { type: "array", items: { enum: [...AGENTS] }, uniqueItems: true, contains: { const: "claude" }, default: d.agents, description: "The agents a graded role runs on, claude among them; each needs a grades row." },
    grades: fields(Object.fromEntries(AGENTS.map((agent2) => [agent2, agent2 === "opencode" ? fields(Object.fromEntries(GRADES.map((g) => [g, { type: "array", minItems: 1, items: { type: "object", required: ["model"], additionalProperties: false, properties: { model: { type: "string", pattern: OPEN_MODEL.source } } } }])), "The open models of each grade, each by its Hugging Face repo id, first one first; each runs on the first model provider that takes it.") : agent2 === "antigravity" ? fields(Object.fromEntries(GRADES.map((g) => [g, { type: "array", minItems: 1, items: { type: "object", required: ["model"], additionalProperties: false, properties: { model: { type: "string" } } } }])), "The antigravity models of each grade, each scored against its own quota group.") : fields(Object.fromEntries(GRADES.map((g) => [g, { type: "object", required: ["model"], properties: { model: { type: "string" }, effort: { type: "string" } } }])), `The ${agent2} model and effort of each grade.`)])), "The model and effort of each grade per agent, over the defaults; Antigravity's models and OpenCode's open models."),
    pluginAgent: { enum: [...PLUGIN_AGENTS], default: d.pluginAgent, description: "The agent whose plugin install the cedarloom command runs." },
    accounts: fields(Object.fromEntries(AGENTS.map((agent2) => [agent2, { anyOf: [{ enum: [...AGENT_ACCOUNTS_PROVIDERS[agent2]] }, pattern(EXTENSION_PROVIDER, "An accounts provider of an approved extension, <extension id>/<provider>.")], description: `The accounts provider that reads ${agent2} account usage.` }])), "The accounts provider per worker agent."),
    usage: fields({ lines: fields(Object.fromEntries(AGENTS.map((agent2) => [agent2, fields(Object.fromEntries(Object.entries(USAGE_LINES).map(([w, pct]) => [w, { type: "number", minimum: RANGE.usageLine[0], maximum: RANGE.usageLine[1], default: pct, description: `The used percent of the ${w} window at which the watcher starts no more workers.` }])), `The ${agent2} account's lines.`)])), "The usage lines per agent.") }, "The usage of this machine's accounts."),
    caps: fields({
      ...Object.fromEntries(METRICS.map((m) => [m, bool(`true stops a job at its ${m} cap.`, d.caps[m])])),
      waits: { anyOf: [{ const: false }, whole(RANGE.hours, "Hours")], default: d.caps.waits, description: "The hours of waits after which the watcher sets a job aside; false: never." },
      progress: bool("true stops a worker that makes no progress.", d.caps.progress)
    }, "The usage caps that stop a job."),
    maxWorkers: { anyOf: [{ const: "auto" }, whole([1, MAX_WORKERS], "Workers")], default: d.maxWorkers, description: "The most workers the watcher runs at once on this machine." },
    maxOpenPullRequests: whole([1, MAX_OPEN], "The most open pull requests per repository at which the watcher still starts a build.", d.maxOpenPullRequests),
    maxNeedsOwner: whole([1, MAX_OPEN], "The open pull requests of the watcher's workers with the needs-human label at which no ready issue starts.", d.maxNeedsOwner),
    mergeHours: { ...pattern(HOURS, "The daily window of local time, HH:MM-HH:MM, in which a pull request of merge grade medium merges; an end before the start runs across midnight."), default: d.mergeHours },
    workerPermissionMode: { enum: [...WORKER_MODES], default: d.workerPermissionMode, description: "The permission mode a Claude worker runs in." },
    workers: fields({
      tokens: fields(Object.fromEntries(TOKEN_PROVIDERS.map((name) => [name, name === "github" ? { anyOf: [secretSchema("A sandboxed worker's token for the github provider, narrowed to the watched repositories."), { ...fields({ app: { ...fields({ client: pattern(APP_CLIENT, "The GitHub App client ID."), key: secretSchema("The GitHub App RSA private key.") }, "A GitHub App that mints short-lived repository-scoped tokens."), required: ["client", "key"] } }, "A GitHub App credential."), required: ["app"] }], description: "A sandboxed worker's GitHub token source: a secret file/command or a GitHub App { app: { client, key } }." } : secretSchema(`A sandboxed worker's token for the ${name} provider, narrowed to the watched repositories.`)])), "A sandboxed worker's token for each repository and issue provider of its repository, by provider name."),
      ...Object.fromEntries(SECRETS.map((key) => [key, secretSchema(SECRET_DESCRIPTIONS[key])]))
    }, "The credentials of a sandboxed worker."),
    session: { ...sessionSchema, default: d.session },
    sandbox: { enum: [...SANDBOXES], default: d.sandbox, description: "What a plain session worker runs inside: none, srt (macOS and Linux, Claude workers only), or podman or docker, a container of the repository's shared dev container image (Claude, Codex or experimental Antigravity workers)." },
    sandboxDomains: { type: "array", minItems: 1, items: pattern(HOST_NAME, "A host name, as api.example.com or *.example.com."), description: "The only hosts a worker with sandbox srt reaches; unset, its network stays open." },
    sandboxNetwork: { ...pattern(NETWORK, "An engine network name, as none."), description: "The engine network a worker in a container sandbox joins, as none; unset, the engine's own, which is open." },
    terminalCommand: { type: "array", items: strings, minItems: 1, description: "The command that opens a terminal, the program first; the platform default when unset." },
    worktreesBesideClone: bool("true puts worker worktrees beside the clone.", d.worktreesBesideClone),
    scheduleHours: whole(RANGE.hours, "The hours a scheduled run runs before the watcher stops it.", d.scheduleHours),
    sessionHours: whole(RANGE.hours, "The hours a pull request with cl:session and no worker, or an issue claim without a heartbeat, keeps the label.", d.sessionHours),
    watch: fields({
      owners: keyed(LOGIN, fields({ ...entry, repos: keyed(REPOSITORY, repoEntry, "Its repositories with settings of their own.") }, "A watched owner."), "The owners whose repositories the watcher polls, by login."),
      repos: keyed(REPOSITORY, repoEntry, "The repositories the watcher polls, by owner/repo."),
      paused: { type: "array", items: pattern(REPOSITORY, "A repository as owner/repo."), uniqueItems: true, description: "The repositories where the watcher starts and merges nothing." },
      cleanupTime: { ...pattern(TIME_OF_DAY, "The daily cleanup's time, HH:MM."), default: d.watch.cleanupTime },
      logLevel: { enum: [...LEVELS], default: d.watch.logLevel, description: "The watcher's log level." },
      logDays: whole(RANGE.logDays, "The days the watcher keeps its log and task records.", d.watch.logDays)
    }, "What the watcher polls and how it logs."),
    notify: fields({ ntfy: pattern(/^https:\/\//, "The https URL of an ntfy topic."), heartbeat: pattern(/^https:\/\//, "The https ping URL of a heartbeat check."), command: { type: "array", minItems: 1, prefixItems: [pattern(ABSOLUTE, "The absolute path of the program.")], items: strings, description: "A program and its arguments, run with no shell, that gets each notification as one JSON line on stdin." }, providers: { type: "array", uniqueItems: true, items: pattern(EXTENSION_PROVIDER, "A notify provider of an approved extension, as <extension id>/<provider>."), description: "Notify providers of approved extensions, each of which gets every notification." } }, "Where the watcher sends notifications."),
    containerEngine: { enum: [...CONTAINER_SANDBOXES], description: "The container engine whose failure holds the watcher's starts." },
    modelServers: keyed(MODEL_SERVER_ID, pattern(EXTENSION_PROVIDER, "A model server of an approved extension, <extension id>/<provider>."), "The model servers of approved extensions by the OpenCode provider id whose candidates run on them: a routine job's candidate <provider id>/<model> starts its server."),
    app: fields({
      stalePollMinutes: whole(RANGE.positive, "The minutes after which Home marks the watcher's last poll red.", d.app.stalePollMinutes),
      failedTaskHours: whole(RANGE.positive, "The hours within which Home marks a task that gave up red.", d.app.failedTaskHours),
      usageNearPoints: whole(RANGE.positive, "The points below its usage line within which Home marks an account amber.", d.app.usageNearPoints)
    }, "The thresholds of the app's Home.")
  };
  forms["repos"] = keyed(REPOSITORY, fields(Object.fromEntries(REPO_KEYS.map((k) => [k, forms[k] ?? {}])), "A repository's settings."), "The local config: each repository's settings, by owner/repo.");
  forms["owners"] = keyed(LOGIN, fields(Object.fromEntries(OWNER_KEYS.map((k) => [k, forms[k] ?? {}])), "An owner's settings, for each of its repositories."), "The owner config: settings each repository of an owner takes, by login, under its repos section.");
  const effects = {
    ...EFFECTS,
    features: [...new Set(Object.keys(FEATURES).flatMap((k) => EFFECTS[`features.${k}`] ?? []))]
  };
  effects["repos"] = [...new Set(REPO_KEYS.flatMap((k) => effects[k] ?? []))];
  effects["owners"] = [...new Set(OWNER_KEYS.flatMap((k) => effects[k] ?? []))];
  const keys = [.../* @__PURE__ */ new Set([...USER_KEYS, ...REPO_KEYS, ...PROJECT_KEYS])].filter((k) => k !== "$schema");
  const named2 = [...keys, ...Object.keys(FEATURES).map((k) => `features.${k}`)];
  for (const key of Object.keys(effects)) if (!named2.includes(key)) throw new Refused(`--schema: EFFECTS names ${key}, which no layer takes`);
  const properties = Object.fromEntries(keys.map((key) => {
    const own = PROJECT_KEYS.includes(key) ? project.properties[key] : void 0;
    if (PROJECT_KEYS.includes(key) && !own) throw new Refused(`--schema: cedarloom.schema.json has no ${key}`);
    const form = USER_KEYS.includes(key) ? forms[key] : { $ref: `#/$defs/project/properties/${key}` };
    if (!form) throw new Refused(`--schema: no definition of ${key}`);
    return [key, {
      ...form,
      "x-scopes": [...USER_KEYS.includes(key) ? ["user"] : [], ...OWNER_KEYS.includes(key) ? ["owner"] : [], ...REPO_KEYS.includes(key) ? ["local"] : [], ...PROJECT_KEYS.includes(key) ? ["project"] : []],
      ...effects[key]?.length ? { "x-effect": effects[key] } : {},
      ...own && USER_KEYS.includes(key) ? { "x-project": { $ref: `#/$defs/project/properties/${key}` } } : {}
    }];
  }));
  for (const key of Object.keys(forms)) if (!keys.includes(key)) throw new Refused(`--schema: a definition of ${key}, which no layer takes`);
  const defs = Object.fromEntries(Object.entries(project).filter(([k]) => !["$schema", "$id", "title"].includes(k)));
  const defaults = readJson(DEFAULTS).grades;
  return { $schema: project["$schema"], title: "CedarLoom config", description: "Every key of the user config, an owner's and a repository's section in it (owner, local) and the project config.", type: "object", "x-agents": agentModelsOf(defaults), $defs: { project: defs }, properties };
}
const isMain = () => {
  try {
    return realpathSync(process.argv[1] ?? "") === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) {
  try {
    main();
  } catch (error) {
    if (!(error instanceof Refused) && codeOf(error) !== "ERR_PARSE_ARGS_UNKNOWN_OPTION" && codeOf(error) !== "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
export {
  ACTIONS,
  ANSWERS,
  FEATURES,
  GRADES,
  GUARDED,
  LABELS,
  LOCAL_HEADING,
  LOGIN,
  MODEL_SERVER_ID,
  ORGANIZATION_HEADING,
  OWNER_SETTINGS,
  Refused,
  SANDBOXED_REVIEW,
  SECRETS,
  SUITE_NAME,
  USAGE_REPO,
  accountsMap,
  answersOf,
  buildFor,
  candidatesAt,
  commandLabel,
  configFacts,
  configHome,
  configSchema,
  containerLine,
  defaultModel,
  described,
  gatesLine,
  gitEnv,
  hookSettings,
  inScope,
  isNotifyCommand,
  isNotifyProviders,
  levelAt,
  levelFor,
  listedModels,
  localRules,
  modelFloors,
  modelLine,
  modelOnAgent,
  organizationRules,
  originRepo,
  overrideLabel,
  ownerOnlyLabel,
  ownerPath,
  ownerSetting,
  pickReviewer,
  plainFile,
  projectFolder,
  readyClass,
  removalOkFor,
  resolveConfig,
  resolveProviders,
  riskLabel,
  rowLevel,
  rowsOn,
  runGit,
  sandboxSessionWhy,
  secretUrl,
  usageRepo,
  userFolder,
  withEffort
};
