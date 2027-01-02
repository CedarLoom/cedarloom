import {
  ACTIONS,
  ACTION_EFFECTS,
  ALERT_EFFECTS,
  ASKS_ALL,
  BRANCH_RULE_EFFECTS,
  CHAT_EFFECTS,
  CHAT_RULE,
  CONTEXT_CAP,
  DEFAULTS,
  ENTRY_FORMS,
  FEATURES,
  FIELD,
  FLOW_EFFECTS,
  GRADES,
  GUARD_EFFECTS,
  HEADER,
  HOOK_EFFECTS,
  HOOK_NAME,
  LABELS,
  LABEL_ROLES,
  LIST_ROLES,
  LOGIN,
  MATCH_FIELDS,
  MAX_WORKERS,
  MERGES,
  MERGE_EFFECTS,
  METRICS,
  MIGRATE,
  MONITOR_EFFECTS,
  OWNER_KEYS,
  PROJECT_KEYS,
  PROVIDER_EFFECTS,
  READ_AT,
  REPOSITORY,
  REPO_KEYS,
  ROLE_EFFECTS,
  RULES_EFFECTS,
  Refused,
  SECRETS,
  SECRET_RULE,
  SESSION_EFFECTS,
  SUITE_NAME,
  USAGE_REPO,
  USER_KEYS,
  WATCH_EFFECTS,
  accountsMap,
  agent,
  agentModelsOf,
  answerAt,
  approvingApp,
  buildFor,
  candidate,
  candidatesAt,
  chatOf,
  codeOf,
  containerLine,
  cut,
  defaultModel,
  described,
  entries,
  fields,
  gitEnv,
  hookSettings,
  inScope,
  instructionLayers,
  intakeText,
  isNotifyCommand,
  isNotifyProviders,
  isSecret,
  keyed,
  leftOut,
  levelOf,
  listedModels,
  mergesItself,
  modelFloors,
  modelOnAgent,
  named,
  organizationRules,
  originOnce,
  originRepo,
  overrideLabel,
  ownerOnlyLabel,
  ownerPath,
  ownerSetting,
  plainFile,
  programLine,
  projectFolder,
  readFile,
  readJson,
  readyClass,
  removalOkFor,
  replayAs,
  resolveConfig,
  resolveFull,
  resolveProviders,
  riskLabel,
  roomOf,
  rowsOf,
  runGit,
  sandboxSessionWhy,
  sessionOf,
  settingForms,
  shown,
  takenAt,
  upToOf,
  urgencyOf,
  usageRepo,
  userErrors,
  withEffort
} from "./MCYAYLAF.mjs";
import {
  BATCH_RISKS,
  EFFORT_ORDER,
  GATE_KEYS,
  HOSTED,
  OWNER_KIND_NAMES,
  POINT_NAMES,
  REPO_NAME,
  RISKS,
  experimentalRuntime,
  githubHost
} from "./5O4CG7XA.mjs";
import "./MC5BHU3C.mjs";
import "./QW73MHQH.mjs";
import "./I3IHVGOD.mjs";
import "./R5OIHJPR.mjs";
import "./PD5TPPX6.mjs";
import {
  isObject
} from "./7DLZ5W4G.mjs";
import {
  AGENTS,
  DEFAULT_AGENT,
  HOSTS
} from "./P563DZFK.mjs";
import {
  configHome,
  stateFolder,
  userFolder
} from "./T7VP4S2Y.mjs";
import "./NCRAAE6U.mjs";
import {
  PLUGIN
} from "./M6JZVRGM.mjs";

// node_modules/@cedarloom/config/src/command-line.mjs
import { readFileSync as readFileSync3 } from "node:fs";
import { fileURLToPath as fileURLToPath3 } from "node:url";
import { parseArgs } from "node:util";

// node_modules/@cedarloom/config/src/config-schema.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// node_modules/@cedarloom/config/src/host.mjs
import { join } from "node:path";
var NUMBERS = {
  "memory.reservePct": [0, 90, 10, "Memory kept free", "The percent of the machine's memory kept free."],
  "memory.compressorPct": [1, 90, 25, "Compression that stops starts", "On macOS, the percent of total memory in the VM compressor at or above which no worker starts."],
  "memory.hardCompressorPct": [1, 95, 35, "Compression that pauses follow-ups", "On macOS, the percent of total memory in the VM compressor at or above which running follow-ups pause; at least memory.compressorPct."],
  "memory.minFreeMiB": [0, 65536, 64, "Free memory that stops starts", "The free memory in MiB at or below which no worker starts."],
  "memory.hardMinFreeMiB": [0, 65536, 16, "Free memory that pauses follow-ups", "The free memory in MiB at or below which running follow-ups pause; at most memory.minFreeMiB."],
  "cpu.holdPct": [10, 100, 85, "CPU use that stops starts", "The percent of CPU use above which no worker starts, but one where none runs."],
  "cpu.hardPct": [10, 100, 98, "CPU use that stops every start", "The percent of CPU use above which no worker starts, even where none runs; at least cpu.holdPct."],
  "load.holdPerCore": [0.1, 20, 1, "Load that stops starts", "The 1-minute load average per core at or above which no worker starts, but one where none runs; read only where the CPU use cannot be."],
  "load.hardPerCore": [0.1, 20, 2, "Load that stops every start", "The 1-minute load average per core at or above which no worker starts, even where none runs; at least load.holdPerCore."],
  "containers.idleMinutes": [1, 10080, 60, "Minutes until containers stop", "The minutes a job waits or is set aside after which the containers in its worktree stop."]
};
var NUMBER_KEYS = Object.keys(NUMBERS);
var inParts = (key) => key.startsWith("load.");
var PAIRS = [
  ["memory.hardCompressorPct", "least", "memory.compressorPct"],
  ["memory.hardMinFreeMiB", "most", "memory.minFreeMiB"],
  ["cpu.hardPct", "least", "cpu.holdPct"],
  ["load.hardPerCore", "least", "load.holdPerCore"]
];
var KEYS = [...NUMBER_KEYS, "usage.enabled"];
function valuesOf(text) {
  let doc;
  try {
    doc = JSON.parse(text ?? "{}");
  } catch {
    throw new Error("host.json is no JSON");
  }
  const found = /* @__PURE__ */ new Map();
  const read = (section, at) => {
    if (!isObject(section)) throw new Error(`host.json ${at.slice(0, -1) || "itself"} is no object`);
    for (const [name, value2] of Object.entries(section)) {
      const key = at + name;
      if (!name.includes(".") && KEYS.includes(key)) found.set(key, value2);
      else if (!at && KEYS.some((k) => k.startsWith(`${key}.`))) read(value2, `${key}.`);
      else throw new Error(key === "maxWorkers" ? `host.json maxWorkers: no setting: the user config's maxWorkers alone holds for this machine; to move it there: ${MIGRATE}` : `host.json names no setting ${shown(key)}`);
    }
  };
  read(doc, "");
  const isIn = (v, [min, max], parts = false) => typeof v === "number" && (parts ? Number.isFinite(v) : Number.isSafeInteger(v)) && v >= min && v <= max;
  const value = (key, fallback, fits, rule) => {
    if (!found.has(key)) return fallback;
    if (!fits(found.get(key))) throw new Error(`host.json ${key} must be ${rule}`);
    return found.get(key);
  };
  const values = Object.fromEntries([
    ...NUMBER_KEYS.map((key) => {
      const [min, max, fallback] = NUMBERS[key], parts = inParts(key);
      return [key, value(key, fallback, (v) => isIn(v, NUMBERS[key], parts), `a ${parts ? "" : "whole "}number from ${min} to ${max}`)];
    }),
    ["usage.enabled", value("usage.enabled", "auto", (v) => v === "auto" || v === false, '"auto" or false')]
  ]);
  for (const [hard, rule, hold] of PAIRS) if (rule === "least" ? values[hard] < values[hold] : values[hard] > values[hold]) throw new Error(`host.json ${hard} must be at ${rule} ${hold}`);
  return { values, set: new Set(found.keys()) };
}
function parseHost(text) {
  const { values: v } = valuesOf(text);
  return {
    reservePct: v["memory.reservePct"],
    compressorPct: v["memory.compressorPct"],
    hardCompressorPct: v["memory.hardCompressorPct"],
    minFreeMiB: v["memory.minFreeMiB"],
    hardMinFreeMiB: v["memory.hardMinFreeMiB"],
    holdCpuPct: v["cpu.holdPct"],
    hardCpuPct: v["cpu.hardPct"],
    holdLoadPerCore: v["load.holdPerCore"],
    hardLoadPerCore: v["load.hardPerCore"],
    containerIdleMinutes: v["containers.idleMinutes"],
    usage: v["usage.enabled"]
  };
}
var HOST_DEFAULTS = parseHost(null);
var hostFile = (env = process.env) => join(stateFolder(env), "watcher", "host.json");
function hostShown(env) {
  const file = hostFile(env);
  let text = null;
  try {
    try {
      text = readFile(file);
    } catch (e) {
      if (codeOf(e) !== "ENOENT") throw e;
    }
    const { values, set } = valuesOf(text);
    return { file, settings: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value, layer: set.has(key) ? "host" : "default" }])), error: null };
  } catch (e) {
    return { file, settings: {}, error: e.message };
  }
}
function hostForm() {
  const scoped = (form) => ({ ...form, "x-scopes": ["host"] });
  const object = (properties, description) => ({ type: "object", additionalProperties: false, properties, description });
  const section = (name, heading, description) => scoped(named(heading, object(Object.fromEntries(NUMBER_KEYS.filter((key) => key.startsWith(`${name}.`)).map((key) => {
    const [minimum, maximum, value, title, text] = NUMBERS[key];
    return [key.slice(name.length + 1), named(title, { type: inParts(key) ? "number" : "integer", minimum, maximum, default: value, description: text })];
  })), description)));
  return object({
    memory: section("memory", "Memory limits", "The memory kept free beside the workers."),
    cpu: section("cpu", "CPU limits", "The CPU use above which starts hold."),
    load: section("load", "Load limits", "The load average that decides where the CPU use cannot be read."),
    containers: section("containers", "Containers of waiting workers", "When the containers of a worker that waits stop."),
    usage: scoped(named("Account usage check", object({ enabled: named("Check account usage", { enum: ["auto", false], default: "auto", description: "auto: the watcher reads each agent's account usage and holds starts near its usage lines. Off: it does not." }) }, "The account usage check.")))
  }, "The limits of this machine, in host.json in the watcher's state folder.");
}

// node_modules/@cedarloom/config/src/config-schema.mjs
var ownUrl = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/config/src/config-schema.mjs";
var EFFECTS = {
  ...ROLE_EFFECTS,
  ...GUARD_EFFECTS,
  ...MONITOR_EFFECTS,
  ...MERGE_EFFECTS,
  ...BRANCH_RULE_EFFECTS,
  ...FLOW_EFFECTS,
  ...PROVIDER_EFFECTS,
  ...ALERT_EFFECTS,
  ...HOOK_EFFECTS,
  ...CHAT_EFFECTS,
  ...RULES_EFFECTS,
  ...SESSION_EFFECTS,
  ...WATCH_EFFECTS,
  ...ACTION_EFFECTS
};
function checkTitles(schema, node, at) {
  const ref = node["$ref"];
  const target = ref === void 0 ? node : ref.slice(2).split("/").reduce((o, part) => o[part], schema);
  const settings = Object.assign({}, ...(target["allOf"] ?? []).map((part) => part["properties"]), target["properties"]);
  const taken = /* @__PURE__ */ new Map();
  for (const [key, setting] of entries(settings)) {
    const title = setting["title"];
    if (typeof title !== "string" || !title) throw new Refused(`--schema: ${at}${key} has no title`);
    const twin = taken.get(title);
    if (twin !== void 0) throw new Refused(`--schema: ${at}${key} has the title of ${at}${twin}, ${title}`);
    taken.set(title, key);
    checkTitles(schema, setting, `${at}${key}.`);
  }
  for (const entry of [...Object.values(target["patternProperties"] ?? {}), target["additionalProperties"]]) if (isObject(entry)) checkTitles(schema, entry, `${at}*.`);
}
function configSchema() {
  const d = resolveConfig({ project: null, skipUser: true });
  const defaults = readJson(DEFAULTS);
  const project = JSON.parse(readFileSync(fileURLToPath(new URL("cedarloom.schema.json", ownUrl)), "utf8").replaceAll('"#/$defs/', '"#/$defs/project/$defs/'));
  const forms = settingForms(d, defaults.models);
  forms["repos"] = named("Settings per repository", keyed(REPOSITORY, fields(Object.fromEntries(REPO_KEYS.map((k) => [k, ENTRY_FORMS.repos[k] ?? forms[k] ?? {}])), "A repository's settings."), "The local config: each repository's settings, by owner/repo."));
  forms["owners"] = named("Settings per owner", keyed(LOGIN, fields(Object.fromEntries(OWNER_KEYS.map((k) => [k, ENTRY_FORMS.owners[k] ?? forms[k] ?? {}])), "An owner's settings, for each of its repositories."), "The owner config: settings each repository of an owner takes, by login, under its repos entry."));
  const effects = {
    ...EFFECTS,
    features: [...new Set(Object.keys(FEATURES).flatMap((k) => EFFECTS[`features.${k}`] ?? []))]
  };
  effects["repos"] = [...new Set(REPO_KEYS.flatMap((k) => effects[k] ?? []))];
  effects["owners"] = [...new Set(OWNER_KEYS.flatMap((k) => effects[k] ?? []))];
  const keys = [.../* @__PURE__ */ new Set([...USER_KEYS, ...REPO_KEYS, ...PROJECT_KEYS])].filter((k) => k !== "$schema");
  const known = [...keys, ...Object.keys(FEATURES).map((k) => `features.${k}`)];
  for (const key of Object.keys(effects)) if (!known.includes(key)) throw new Refused(`--schema: EFFECTS names ${key}, which no layer takes`);
  const properties = Object.fromEntries(keys.map((key) => {
    const own = PROJECT_KEYS.includes(key) ? project.properties[key] : void 0;
    if (PROJECT_KEYS.includes(key) && !own) throw new Refused(`--schema: cedarloom.schema.json has no ${key}`);
    const form = USER_KEYS.includes(key) ? forms[key] : ENTRY_FORMS.repos[key] ?? { ...own?.["title"] ? { title: own["title"] } : {}, $ref: `#/$defs/project/properties/${key}` };
    if (!form) throw new Refused(`--schema: no definition of ${key}`);
    return [key, {
      ...form,
      "x-scopes": [...USER_KEYS.includes(key) ? ["user"] : [], ...OWNER_KEYS.includes(key) ? ["owner"] : [], ...REPO_KEYS.includes(key) ? ["local"] : [], ...PROJECT_KEYS.includes(key) ? ["project"] : []],
      ...effects[key]?.length ? { "x-effect": effects[key] } : {},
      ...own && (USER_KEYS.includes(key) || key in ENTRY_FORMS.repos) ? { "x-project": { $ref: `#/$defs/project/properties/${key}` } } : {}
    }];
  }));
  for (const key of Object.keys(forms)) if (!keys.includes(key)) throw new Refused(`--schema: a definition of ${key}, which no layer takes`);
  const defs = Object.fromEntries(Object.entries(project).filter(([k]) => !["$schema", "$id", "title"].includes(k)));
  const host = hostForm();
  const schema = { $schema: project["$schema"], title: "CedarLoom config", description: "Every key of the user config, an owner's and a repository's section in it (owner, local) and the project config.", type: "object", "x-agents": agentModelsOf(defaults.grades), "x-host": host, $defs: { project: defs }, properties };
  checkTitles(schema, schema, "");
  checkTitles(schema, { $ref: "#/$defs/project" }, "project config: ");
  checkTitles(schema, host, "host.json: ");
  return schema;
}

// node_modules/@cedarloom/config/src/hook-output.mjs
import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync as readFileSync2, writeFileSync } from "node:fs";
import { join as join2 } from "node:path";

// node_modules/@cedarloom/config/src/model-override.mjs
var REVIEWS = /* @__PURE__ */ new Set(["review", "recheck", "securityReview"]);
var EFFORT_NAMES = EFFORT_ORDER.slice(1);

// node_modules/@cedarloom/config/src/provider-reads.mjs
import { execFile, execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var ownUrl2 = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/config/src/provider-reads.mjs";
var ACCOUNTS = fileURLToPath2(new URL("../../providers/src/accounts/run.mjs", ownUrl2));
var MODEL = fileURLToPath2(new URL("../../providers/src/model/run.mjs", ownUrl2));
var READ_MS = 2e4;
var ROUTES_MS = 1e4;
var KEYS_MS = 1e4;
function readAccounts(agents, configured) {
  if (!agents.length) return [];
  try {
    return accountsOf(agents, execFileSync(process.execPath, accountsArgs(agents, configured), { ...accountsOptions(), stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    return unknownAccounts(agents, configured);
  }
}
var accountsArgs = (agents, configured) => [ACCOUNTS, "read", ...Object.entries(configured ?? {}).flatMap(([a, p]) => p ? ["--provider", `${a}=${p}`] : []), ...agents];
var accountsOptions = () => ({ encoding: "utf8", cwd: homedir(), env: process.env, timeout: READ_MS, killSignal: "SIGKILL", maxBuffer: 16 << 20, windowsHide: true });
function accountsOf(agents, out) {
  const read = JSON.parse(out);
  if (!Array.isArray(read) || read.length !== agents.length) throw new Error("the accounts readers gave no reading per agent");
  return read;
}
var unknownAccounts = (agents, configured) => agents.map((a) => ({ agent: a, reader: "packages/providers/src/accounts/run.mts", state: "unknown", why: "the accounts readers failed", ...configured?.[a]?.includes("/") ? { hold: true } : {} }));
function openRoutes(models, { env = process.env, references = false } = {}) {
  if (!models.length) return {};
  try {
    const found = JSON.parse(execFileSync(process.execPath, [MODEL, "routes", ...references ? ["--references"] : [], ...models], { encoding: "utf8", cwd: homedir(), env, stdio: ["ignore", "pipe", "ignore"], timeout: ROUTES_MS + (references ? KEYS_MS : 0), killSignal: "SIGKILL", windowsHide: true }));
    return Object.fromEntries(models.map((m) => [m, typeof found[m] === "string" ? found[m] : null]));
  } catch {
    return Object.fromEntries(models.map((m) => [m, null]));
  }
}

// node_modules/@cedarloom/config/src/role-picks.mjs
function rowsOn(table, agent2, grade, routes) {
  if (HOSTS[agent2].grade !== "openModels") return rowsOf(table, agent2, grade).map((row) => ({ ...row, agent: agent2 }));
  const rows = rowsOf(table, agent2, grade);
  if (!rows.length) return [];
  const found = routes(rows.map((r) => r.model));
  const model = rows.map((r) => found[r.model]).find((m) => typeof m === "string");
  return model ? [{ agent: agent2, model }] : [];
}
var commandLabel = (r) => `command \`${shown(r.command.length > 100 ? `${r.command.slice(0, 100)}...` : r.command)}\``;
var NESTED = ["codex", "antigravity"];
var SANDBOXED_REVIEW = "cannot run inside the sandbox, which holds neither Codex's nor Antigravity's own sandbox";
function pickReviewer(r, agent2, grades, read = readAccounts, env = process.env, routes = (models) => openRoutes(models, { env })) {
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
  const vendorOf = (c) => HOSTS[c.agent].vendor(c.model);
  return others.find((c) => c.agent !== agent2 && vendorOf(c) !== vendorOf(first) && room(c) === most) ?? runnable.find((c) => room(c) === most) ?? first;
}

// node_modules/@cedarloom/config/src/hook-output.mjs
var SKILLS_DIR = join2(PLUGIN, "skills");
var classes = (risks) => new Intl.ListFormat("en-GB").format(risks);
var modelOf = (c) => [c.model, c.effort].filter(Boolean).join(" ");
function modelLine(result, agent2, read = (agents) => readAccounts(agents, accountsMap(result.accounts)), routes = openRoutes, risk) {
  const fallback = defaultModel(agent2);
  let found;
  const routed = () => found ??= routes([...new Set(GRADES.flatMap((g) => rowsOf(result.grades, agent2, g).map((r) => r.model)))]);
  const onAgent = (r) => {
    const [c] = r.grade === void 0 ? r.candidates.filter((c2) => c2.agent === agent2) : rowsOn(result.grades, agent2, r.grade, routed).map((c2) => r.effort ? withEffort(c2, r.effort.low) : c2);
    return c ? modelOf(c) : fallback;
  };
  const readings = /* @__PURE__ */ new Map();
  let unread = false;
  const once = (agents) => {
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
    const c = pickReviewer(r, agent2, result.grades, once, process.env, routed);
    if (c === null) return `${r.grade ? `${r.grade}: ` : ""}${r.candidates.map(described).join(" or ")} ${SANDBOXED_REVIEW}`;
    if (unread) return `${r.grade ? `${r.grade}: ` : ""}${r.candidates.map(described).join(" or ")}, picked by usage room at review time`;
    return c ? described(c) : `review agent ${fallback}`;
  };
  const verifier = agent2 === result.verifier.agent ? onAgent(result.models.levels.verify.critical) : fallback;
  const byReviewers = Map.groupBy(risk ? [risk] : RISKS, (r) => result.models.levels.review[r].map(runs).join("; ") || "none");
  const reviewers = [...byReviewers].map(([list, risks]) => byReviewers.size === 1 && !risk ? list : `for ${classes(risks)} ${list}`).join(", ");
  const byModel = Map.groupBy(RISKS, (r) => onAgent(result.models.levels.build[r]));
  const build = [...byModel].map(([model, risks]) => byModel.size === 1 ? model : `${classes(risks)} ${model}`).join(", ");
  return `CedarLoom model roles: build ${build} (a session CedarLoom starts; yours runs on your model), reviewers ${reviewers} (each reviews: one on a model of this agent or as review agent in a review subagent; the others by their run lines, all in one review.mjs run), verifier ${verifier} (verify, and the recheck when critical), light ${onAgent(result.models.light)} (research). Critical work runs this agent's reviewers and the verifier at effort high, or their own when higher.`;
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
    // release.json, the same in every host's bundle. Read here, not at import: the packed CLI bundles this module and has no plugin folder.
    version: JSON.parse(readFileSync2(join2(PLUGIN, "release.json"), "utf8")).version,
    features: result.features,
    providers: result.providers,
    skills: activeSkills(result.features),
    githubHost: githubHost()
  };
}
var SESSION_ENV = ["export CEDARLOOM_ACTIVE=1", 'if [ -n "${ZSH_VERSION:-}" ]; then setopt no_nomatch; fi'];
function writeSessionEnv(variable, env) {
  const file = env[variable];
  if (!file) return void 0;
  let fd;
  try {
    fd = openSync(file, constants.O_RDWR | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0), 384);
    if (!fstatSync(fd).isFile()) return `CedarLoom config: could not write ${variable}: ${shown(file)} is not a regular file`;
    const held = readFileSync2(fd, "utf8").split("\n");
    writeFileSync(fd, SESSION_ENV.filter((line) => !held.includes(line)).map((line) => `${line}
`).join(""), "utf8");
    return void 0;
  } catch (error) {
    return `CedarLoom config: could not write ${variable}: ${error.message}`;
  } finally {
    if (fd !== void 0) closeSync(fd);
  }
}
var gatesLine = ({ gates, reviewCommand }) => `CedarLoom gates: ${RISKS.map((r) => {
  const { review, fixRounds, recheck, spec, securityReview } = gates[r];
  return `${r} review ${review}, fixRounds ${fixRounds}, recheck ${recheck}${spec ? ", spec" : ""}${securityReview ? ", securityReview" : ""}`;
}).join("; ")}${reviewCommand ? "; reviewCommand on" : ""}.`;
var ownerSteps = (risks) => `A question of ${risks} task, and one on security, data, money, publishing, access or a gate, still goes in \`question\`.`;
var READING = "a question on how to read the issue's text (such as a done check's path, wording or scope) with a reversible recommendation is not asked: build that reading and write it as `default`.";
var ASK_RULES = {
  none: "a question goes in `question`.",
  low: `${READING} ${ownerSteps("a medium-, high- or critical-risk")}`,
  medium: `${READING} ${ownerSteps("a high- or critical-risk")}`,
  high: `${READING} So is a reversible product choice with a recommendation. ${ownerSteps("a critical-risk")}`,
  full: "ask nothing: build your recommendation, else the safest reversible choice, and write it as `default`. Only work the owner alone can do (secrets, settings, removals that ask, files the guard keeps from you) goes in `question`."
};
function configFacts(result, agent2, usage, risk, role) {
  const reviews = role === void 0 || role === "follow-up" || REVIEWS.has(role);
  const read = (agents) => {
    const got = agents.map((h) => usage.state === "on" ? usage.agents.find((u) => u.agent === h) : void 0);
    return got.every((u) => u !== void 0) ? got : null;
  };
  const reviewer = (r) => "candidates" in r ? `${r.grade ? `${r.grade}: ` : ""}${r.candidates.map((c) => `${described(c)} ${c.run && c.agent !== agent2 ? `by run line \`${c.run.join(" ")}\`` : "as review agent"}`).join(" or ")}` : `${commandLabel(r)} by run line \`${r.run}\``;
  return [
    'Config facts; `node "' + join2(PLUGIN, "hooks", "config.mjs") + '" . --get <key>` prints any other value:',
    ...reviews ? [
      `- ${modelLine(result, agent2, read, openRoutes, risk)}`,
      `- ${gatesLine(result.flow)}`,
      ...role === "follow-up" ? [] : result.models.levels.review[risk].map((r) => `- Reviewer ${reviewer(r)}`),
      `- trustedAuthors: ${result.trustedAuthors.join(", ") || "none"}`,
      `- reviewBots: ${result.reviewBots.logins.join(", ") || "none"}; follow-ups fix their findings`
    ] : [],
    `- autonomy: ${result.autonomy.level}: ${ASK_RULES[levelOf(result.answers.questions)]}`,
    ...role === "build" || role === "fix" ? [] : [`- autonomy.actions.removals: ${result.passes.removals ? "on: the guard lets you remove an issue or a Done when item without the consent label; first comment on the issue what you remove and why." : "off: a removal of an issue or a Done when item is the owner's."}`]
  ].join("\n");
}

// node_modules/@cedarloom/config/src/command-line.mjs
var ownUrl3 = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/config/src/command-line.mjs";
var ignoredLine = (result) => `CedarLoom config: ${result.files.project}: keys this plugin version does not know, ignored: ${cut(result.ignored.join(", "))}. A newer version's setting needs a plugin update; remove a stale key.`;
function printedOf(result, repo, lists) {
  const instructions = instructionLayers(result.features, process.env, repo, result.files.user);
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
    project
  });
  const triggerPart = (name) => partOf(`flow.triggers.${name}.enabled`, ALL_SCOPES, "off-only");
  const scheduleParts = ["maintain", "backlog", "maintain-merges", "backlog-merges", "triage", "triage-opened", "analyze"].map(triggerPart);
  const featureDetails = {
    ...Object.fromEntries(Object.entries(FEATURES).map(([key, f]) => {
      const scopes = "userOnly" in f ? USER_SCOPE : f.model ? OWNER_SCOPES : ALL_SCOPES;
      const project = f.model || "userOnly" in f ? null : "on-only";
      return [key, { key: `features.${key}`, value: result.features[key], default: f.default, layer: result.sources[`features.${key}`], model: f.model, scopes, project, parts: [] }];
    })),
    alerts: {
      key: "alerts.enabled",
      value: result.alerts.enabled,
      default: true,
      layer: result.sources["alerts.enabled"],
      model: false,
      scopes: ALL_SCOPES,
      project: "off-only",
      parts: [triggerPart("alerts")]
    },
    monitor: {
      key: "monitor.scripts",
      value: result.monitor.scripts,
      default: true,
      layer: result.sources["monitor.scripts"],
      model: false,
      scopes: USER_SCOPE,
      project: null,
      parts: []
    },
    schedules: {
      key: null,
      value: scheduleParts.some((p) => p.value),
      default: false,
      layer: "default",
      model: false,
      scopes: [],
      project: null,
      parts: scheduleParts
    }
  };
  const shownSecret = (source) => source && "command" in source ? { command: source.command[0] ?? "" } : source;
  const shownSource = (source) => source && "app" in source ? { app: { ...source.app, key: shownSecret(source.app.key) } } : shownSecret(source);
  const shownModel = (source) => "command" in source ? { ...source, command: source.command[0] ?? "" } : source;
  const workers = { ...result.workers, models: Object.fromEntries(Object.entries(result.workers.models).map(([name, source]) => [name, shownModel(source)])), tokens: Object.fromEntries(Object.entries(result.workers.tokens).map(([name, source]) => [name, shownSource(source)])), ...Object.fromEntries(SECRETS.map((key) => [key, shownSecret(result.workers[key])])) };
  const hooks = { ...result.hooks, sources: Object.fromEntries(Object.entries(result.hooks.sources).map(([name, source]) => [name, { ...source, secret: shownSecret(source.secret) }])) };
  const chat = Object.fromEntries(Object.entries(result.chat).map(([name, link]) => [name, { ...link, token: shownSecret(link.token) }]));
  const defaults = readJson(DEFAULTS).grades;
  const { gates, ...settings } = result;
  return { ...settings, flow: { ...result.flow, gates }, workers, hooks, chat, featureDetails, agentModels: agentModelsOf(defaults, lists), instructions, instructionLimit: CONTEXT_CAP, repo: repo ?? null };
}
function printRepos(usage, alone) {
  if (!alone) throw new Refused(`--repos: takes no other argument
${usage}`);
  let input;
  try {
    input = JSON.parse(readFileSync3(0, "utf8"));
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
    options: { user: { type: "string" }, repository: { type: "string" }, repo: { type: "string" }, repos: { type: "boolean" }, schema: { type: "boolean" }, capabilities: { type: "boolean" }, json: { type: "boolean" }, get: { type: "string" }, hook: { type: "boolean" }, roles: { type: "boolean" }, notes: { type: "boolean" }, models: { type: "boolean" }, agent: { type: "string", default: DEFAULT_AGENT } }
  });
  const { user, repository, repo, repos, schema, capabilities, json, get, hook, roles, notes, models, agent: name } = values;
  const named2 = user !== void 0 || repository !== void 0 || repo !== void 0;
  const usage = 'usage: node config.mjs [<project path> | [--user <file>] [--repository <file>] [--repo <owner/repo>]] [--models] [--json | --get <key>] | node config.mjs --repos | node config.mjs --schema | node config.mjs [<project path>] --capabilities | node config.mjs [<project path>] --hook | --roles | --notes [--agent claude|codex|antigravity|opencode|copilot]\n<key>: a dotted path into the --json object, such as trustedAuthors or labels.ready\n--models: ask the CLI of each other agent for its model list and refuse a model it does not list (slow; config show and doctor pass it)\n--repos: stdin holds { "<owner/repo>": <its cedarloom.json text or null> }';
  const forSession = [hook, roles, notes].filter(Boolean).length;
  if (schema) {
    if (process.argv.length > 3) throw new Refused(`--schema: takes no other argument
${usage}`);
    return console.log(JSON.stringify(configSchema()));
  }
  if (repos) return printRepos(usage, !positionals.length && !named2 && !capabilities && !json && get === void 0 && !forSession && !models && name === DEFAULT_AGENT);
  if (positionals.length > 1 || named2 && positionals.length || json && get !== void 0 || forSession && (forSession > 1 || named2 || capabilities || json || get !== void 0 || models) || capabilities && (named2 || json || get !== void 0 || models) || !AGENTS.includes(name) || !forSession && name !== DEFAULT_AGENT) throw new Refused(usage);
  if (repo !== void 0 && !REPO_NAME.test(repo)) throw new Refused(`--repo: must name a repository as owner/repo
${usage}`);
  if (notes) return console.log(readFileSync3(fileURLToPath3(new URL(`../../hosts/src/agent/${name}-notes.md`, ownUrl3)), "utf8").trim());
  const project = positionals[0] ?? null;
  if (capabilities) {
    const result2 = resolveConfig({ project: project ?? ".", env: process.env, listAgents: false });
    for (const e of result2.errors) console.error(`error: ${e}`);
    return console.log(JSON.stringify(capabilitiesOf(result2), null, 2));
  }
  const origin = project ? originOnce(project) : void 0;
  const lookup = { project, userAt: user, repository, repo: repo ?? (hook || roles ? void 0 : origin?.()), origin };
  const lists = /* @__PURE__ */ new Map();
  const { result, warnings, defaultSession } = hook || roles ? { ...leftOut(lookup.project ?? ".", process.env), defaultSession: "plain" } : { ...resolveFull({ ...lookup, listAgents: models === true, lists }), warnings: [] };
  if (hook) {
    const { envFile } = HOSTS[name];
    const envWarning = envFile ? writeSessionEnv(envFile, process.env) : void 0;
    const additionalContext = [...warnings.map(({ layer }) => `CedarLoom config: the ${layer} config was refused and left out.`), "CedarLoom: active"].join("\n");
    const messages = [...warnings.map(({ shown: shown2 }) => shown2), ...envWarning ? [envWarning] : [], ...result.errors.map((e) => `CedarLoom config: ${e}`), ...result.ignored.length ? [ignoredLine(result)] : []];
    return console.log(JSON.stringify({ ...messages.length ? { systemMessage: messages.join("\n") } : {}, hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }));
  }
  for (const e of result.errors) console.error(`error: ${e}`);
  if (roles) {
    for (const { shown: text } of warnings) console.error(text);
    return console.log(`${modelLine(result, name)}
${gatesLine(result.flow)}`);
  }
  const host = hostShown(process.env);
  const printed = { ...printedOf(result, lookup.repo, lists), host };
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
  console.log(`instructions: ${instructions.length ? `${instructions.map((l) => `${l.name} ${shown(l.file)}${l.error ? ` (not added: ${l.error})` : l.bytes === void 0 ? "" : ` (${l.bytes} bytes, ${l.room} left)`}`).join("; ")}; limit ${CONTEXT_CAP} bytes` : "none, the rules feature is off"}`);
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
  console.log(`features: ${Object.entries(result.features).map(([key, on]) => `${key} ${on ? "on" : "off"}`).join(", ")}`);
  console.log(`monitor: ${Object.entries(result.monitor).map(([key, on]) => `${key} ${on ? "on" : "off"}`).join(", ")}`);
  const { unusedFenceDays, auto } = result.kaizen;
  console.log(`kaizen: unusedFenceDays ${unusedFenceDays}, auto ${auto ? `${list(auto.actions)}, at most ${auto.tokensPerWeek} tokens in 7 days, repositories ${auto.repos ? list(auto.repos) : "all"}, hours ${auto.hours ?? "any"}` : "off"}`);
  console.log(`mode: ${result.mode}`);
  console.log(`merges by itself: ${MERGES[levelOf(result.answers.merge)]}`);
  console.log(`decisions: target ${result.decisions.target}`);
  console.log(`reviewFindings: ${result.reviewFindings ?? "summary on a public repository, full on a private one"}`);
  console.log(`sensitivePaths, besides the built-in list: ${list(result.sensitivePaths)}`);
  for (const kind of OWNER_KIND_NAMES) console.log(`ownerPaths.${kind}: allow ${list(result.ownerPaths[kind].allow)}; block ${list(result.ownerPaths[kind].block)}`);
  console.log(`generated, besides the built-in list: ${list(result.generated)}`);
  console.log(`trustedAuthors: ${list(result.trustedAuthors)}`);
  console.log(`reviewBots: ${list(result.reviewBots.logins)}`);
  const { off, add } = result.branchRules;
  console.log(`branchRules, beside the host's: off ${list(off)}; added ${Object.keys(add).length ? shown(JSON.stringify(add)) : "none"}`);
  const layerOf = (key) => result.sources[`flow.${key}`];
  console.log(`flow: followUps ${result.flow.followUps} (${layerOf("followUps")}), recheckShare ${result.flow.recheckShare} (${layerOf("recheckShare")}), growth ${result.flow.growth.percent} percent (${layerOf("growth.percent")}) and ${result.flow.growth.lines} lines (${layerOf("growth.lines")})`);
  console.log(`flow.default: ${result.flow.default} (${layerOf("default")})`);
  const batch = result.flow.batch;
  console.log(`flow.batch: ${batch.enabled ? "on" : "off"} (${layerOf("batch.enabled")}), flow ${BATCH_RISKS.map((r) => `${r} ${batch.flow[r]}`).join(", ")} (${layerOf("batch.flow")}), at most ${batch.issues} issues (${layerOf("batch.issues")}), soft ${batch.softFiles} (${layerOf("batch.softFiles")}) and hard ${batch.hardFiles} files (${layerOf("batch.hardFiles")})`);
  for (const [i, r] of result.flow.select.entries()) {
    const when = Object.entries(r.when).map(([k, v]) => `${k} ${v.map(shown).join(", ")}`).join("; ") || "any run";
    console.log(`flow.select[${i}] (${r.layer}): ${when} -> ${r.template}${r.step !== void 0 ? ` at ${r.step}` : ""}`);
  }
  for (const [name2, t] of Object.entries(result.flow.triggers)) {
    console.log(`flow.triggers.${name2} (${result.sources[`flow.triggers.${name2}`]}): ${t.enabled ? "on" : "off"}, ${t.trigger}${t.at ? ` ${t.at}` : ""}${t.count === void 0 ? "" : ` ${t.count}`}${t.filter?.labels ? ` ${t.filter.labels.map(shown).join(", ")}` : ""} -> ${t.flow}${t.models ? `, models ${t.models.map((c) => `${c.agent}/${c.model}${c.effort ? ` ${c.effort}` : ""}`).join(", ")}` : ""}`);
  }
  const { gates } = result;
  console.log(`flow.gates: ${GATE_KEYS.flatMap((key) => key === "recheck" ? [["recheck.from", gates.recheck.from], ["recheck.below", gates.recheck.below]] : [[key, gates[key]]]).map(([key, value]) => `${key} ${String(value)} (${layerOf(`gates.${key}`)})`).join(", ")}`);
  const p = result.flow.points, { before } = p.gate, { conflict } = p.followUp;
  for (const name2 of POINT_NAMES) {
    const steps = name2 === "gate.before" ? before.map((s) => `run ${s.run.map(shown).join(" ")}${s.files ? ` on ${s.files.map(shown).join(" ")}` : ""} (${s.layer})`) : name2 === "followUp.conflict" && conflict ? [...conflict.steps.map((s) => `container ${shown(s.container)} (project)`), `gate container ${shown(conflict.gate.container)} (project)`] : name2 === "merge.before" ? p.merge.before.map((s) => `${"run" in s ? `run ${s.run.map(shown).join(" ")}` : `ext ${s.ext}`}, atNever ${s.atNever} (${s.layer})`) : name2 === "followUp.conflict" ? [] : { "ready.before": p.ready.before, "followUp.redCi": p.followUp.redCi, "followUp.redCiFix": p.followUp.redCiFix, "followUp.conflictFix": p.followUp.conflictFix, "review.before": p.review.before, "review.findings": p.review.findings, "pr.before": p.pr.before }[name2].map((s) => `${"run" in s ? `run ${s.run.map(shown).join(" ")}` : `ext ${s.ext}`} (${s.layer})`);
    console.log(`flow.points.${name2}: ${steps.length ? steps.join("; ") : "none"}`);
  }
  console.log(`guard.rules: ${list(Object.entries(result.guard.rules).map(([id, { enabled, action, reason, layers }]) => `${id} ${[enabled === void 0 ? [] : `${enabled ? "on" : "off"} (${layers.enabled})`, action === void 0 ? [] : `${action} (${layers.action})`, reason === void 0 ? [] : `reason ${JSON.stringify(shown(reason))} (${layers.reason})`].flat().join(", ")}`).concat(result.guard.own.map(({ id, enabled, action, layer }) => `${id} ${enabled ? action : "off"} (${layer})`)))}`);
  console.log(`guard.tools: ${list(result.guard.tools.map(({ tool, command, folder, path, reads, layer }) => `${shown(tool)} ${reads ? "only reads" : Object.entries({ command, folder, path }).flatMap(([key, inputs]) => inputs ? [`${key} ${inputs.join(" ")}`] : []).join(", ")} (${layer})`))}`);
  console.log(`dispatchWorkflows: ${list(result.dispatchWorkflows)}`);
  console.log(`providers: ${HOSTED.map((c) => `${c} ${result.providers[c]}${result.experimental.includes(c) ? " (experimental)" : ""}`).join(", ")}`);
  console.log(`gate: minutes ${result.gate.minutes}`);
  console.log(`alerts: ${result.alerts.enabled ? "on" : "off"} (${result.sources["alerts.enabled"]})`);
  console.log(`daysKept: ${result.daysKept}`);
  console.log(`pluginAgent: ${result.pluginAgent}`);
  console.log(`accounts: ${Object.entries(result.accounts).map(([agent2, a]) => `${agent2} ${a.provider} (${a.layer})`).join(", ")}`);
  console.log(`usage.lines: ${Object.entries(result.usage.lines).map(([agent2, l]) => `${agent2} ${l.fiveHour}/${l.weekly} (${l.layer})`).join(", ")}`);
  console.log(`caps: ${METRICS.map((m) => `${m} ${result.caps[m] ? "on" : "off"}`).join(", ")}, waits ${result.caps.waits === false ? "off" : `${result.caps.waits} hours`}, progress ${result.caps.progress ? "on" : "off"}`);
  console.log(`maxWorkers: ${result.maxWorkers}`);
  console.log(`host.json (${shown(host.file)}): ${host.error ? `${host.error}, so no worker starts` : Object.entries(host.settings).map(([key, { value, layer }]) => `${key} ${value} (${layer})`).join(", ")}`);
  console.log(`maxOpenPullRequests: ${result.maxOpenPullRequests}`);
  console.log(`maxNeedsOwner: ${result.maxNeedsOwner}`);
  console.log(`maxTokensPerWeek: ${result.maxTokensPerWeek || "off"}`);
  console.log(`mergeHours: ${result.mergeHours || "off"}`);
  if (result.limits) console.log(`limits: maxWorkers ${result.limits.maxWorkers}, maxOpenPullRequests ${result.limits.maxOpenPullRequests}`);
  console.log(`workerPermissionMode: ${result.workerPermissionMode}`);
  const experimentalSecrets = new Set(AGENTS.flatMap((a) => {
    const t = agent(a).token;
    return t?.experimental ? [t.key] : [];
  }));
  const form = (source) => !source ? "not set" : "app" in source ? `app ${shown(source.app.client)} (${form(source.app.key)})${source.app.approve ? ", approves what it may merge" : ""}` : "file" in source ? `file ${shown(source.file)}` : `command ${shown(source.command[0] ?? "")}`;
  for (const key of SECRETS) console.log(`workers.${key}: ${form(result.workers[key])}${result.workers[key] && experimentalSecrets.has(key) ? " (experimental)" : ""}`);
  const tokens = Object.entries(result.workers.tokens);
  if (!tokens.length) console.log("workers.tokens: none");
  for (const [name2, source] of tokens) console.log(`workers.tokens.${name2}: ${form(source)}`);
  const routes = Object.entries(result.workers.models);
  if (!routes.length) console.log("workers.models: none");
  for (const [name2, source] of routes) console.log(`workers.models.${name2}: ${["baseUrl" in source ? `at ${shown(source.baseUrl)}` : [], "file" in source || "command" in source ? form(source) : []].flat().join(", ")}`);
  console.log(`session: ${shown(result.session)}`);
  console.log(`sandbox: ${result.sandbox}`);
  console.log(`sandboxDomains: ${result.sandboxDomains.length ? list(result.sandboxDomains) : "open network"}`);
  console.log(`sandboxNetwork: ${result.sandboxNetwork ?? "the engine's own"}`);
  console.log(`sandboxRuntime: ${result.sandboxRuntime ? `${result.sandboxRuntime}${experimentalRuntime(result.sandbox, result.sandboxRuntime) ? " (experimental)" : ""}` : "the engine's default"}`);
  console.log(`terminalCommand: ${result.terminalCommand ? result.terminalCommand.map(shown).join(" ") : "the platform default"}`);
  console.log(`containerEngine: ${result.containerEngine ?? "none"}`);
  const servers = Object.entries(result.modelServers);
  console.log(`modelServers: ${servers.length ? servers.map(([id, ref]) => `${id} ${ref}`).join(", ") : "none"}`);
  console.log(`worktreesBesideClone: ${result.worktreesBesideClone ? "on" : "off"}`);
  console.log(`sessionHours: ${result.sessionHours}`);
  console.log(`app: stalePollMinutes ${result.app.stalePollMinutes}, failedTaskHours ${result.app.failedTaskHours}, usageNearPoints ${result.app.usageNearPoints}, stuckMinutes ${result.app.stuckMinutes}`);
  console.log(`resumeOnReply: ${result.resumeOnReply ? "on" : "off"} (${result.sources["resumeOnReply"]})`);
  console.log(`stacks: ${result.stacks ? "on" : "off"} (${result.sources["stacks"]})`);
  console.log(`labels: ${LABEL_ROLES.map((r) => `${r} ${shown(result.labels[r])}`).join(", ")}`);
  console.log(`priority, the project config's: ${result.priority ?? "none"}`);
  console.log(`autonomy.level: ${shown(result.autonomy.level)}`);
  console.log(`autonomy.approvePlans: ${result.autonomy.approvePlans}`);
  const matchText = (e) => Object.keys(e).length === 1 ? Object.values(e)[0] : Object.entries(e).map(([k, v]) => `${k}=${v}`).join(" ");
  const scoped = (a) => a in MATCH_FIELDS ? `; allow ${result.scopes[a].allow.map((l) => list(l.map(matchText))).join(" and ") || "any"}; block ${list(result.scopes[a].block.map(matchText))}` : "";
  const answerText = (a) => {
    const at = READ_AT[a], row = result.answers[a], form2 = at ? row[at] : upToOf(a, row);
    return typeof form2 === "string" ? form2 : `upTo ${form2.upTo}, answer ${form2.answer ?? "notify"}`;
  };
  for (const a of ACTIONS) console.log(`autonomy.actions.${a}: ${answerText(a)}${scoped(a)}`);
  console.log(`scoring: sample ${result.scoring.sample}%, scorers ${result.scoring.scorers ? list(result.scoring.scorers) : "all"}${result.scoring.off.length ? `, off ${list(result.scoring.off)}` : ""}`);
  console.log(`bench: suites ${list(result.bench.suites)}, k ${result.bench.k}, maxTokens ${result.bench.maxTokens ?? "none"}, retainTrials ${result.bench.retainTrials}, regression ${result.bench.regression}`);
  console.log(`watch.cleanupTime: ${result.watch.cleanupTime}`);
  console.log(`watch.logLevel: ${result.watch.logLevel}`);
  console.log(`watch.logDays: ${result.watch.logDays}`);
  const entry = (name2, e, resolvedSession) => [name2, e.watched === false ? "watched false" : "", e.workMode, e.whoseWork === void 0 ? "" : `whoseWork ${e.whoseWork}`, e.priority, e.autonomy?.level === void 0 ? "" : `autonomy ${e.autonomy.level}`, (resolvedSession ?? e.session) === void 0 ? "" : `session ${shown(resolvedSession ?? e.session)}`, e.maxWorkers === void 0 ? "" : `maxWorkers ${e.maxWorkers}`, e.maxOpenPullRequests === void 0 ? "" : `maxOpenPullRequests ${e.maxOpenPullRequests}`, e.maxTokensPerWeek ? `maxTokensPerWeek ${e.maxTokensPerWeek}` : "", e.path, Object.keys(e.areas ?? {}).filter((k) => !k.startsWith("//")).map(shown).join(", ").replace(/^(?=.)/, "areas ")].filter(Boolean).join(" ");
  console.log(`owners, watched: ${list(Object.entries(result.owners).map(([login, o]) => entry(login, o)))}`);
  console.log(`repos, watched: ${list(Object.entries(result.repos).map(([repo2, e]) => entry(repo2, e, sessionOf(result, repo2, defaultSession))))}`);
  const modelRoles = [...LIST_ROLES.map((r) => result.models[r]), ...result.models.review, ...result.models.verify ? [result.models.verify] : [], ...levelLines.flatMap(({ level }) => level)];
  const modelLayers = [...new Set(modelRoles.map((r) => r.layer).filter((l) => l !== "default"))].map((layer) => `models (${layer})`);
  console.log(`set outside the defaults: ${list([...Object.entries(result.sources).filter(([, layer]) => layer !== "default").map(([key, layer]) => `${key} (${layer})`), ...modelLayers])}`);
}
function runCommand() {
  try {
    main();
  } catch (error) {
    if (!(error instanceof Refused) && codeOf(error) !== "ERR_PARSE_ARGS_UNKNOWN_OPTION" && codeOf(error) !== "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}

// node_modules/@cedarloom/config/src/config.mjs
if (false) runCommand();
export {
  ASKS_ALL,
  CHAT_RULE,
  FEATURES,
  FIELD,
  GRADES,
  HEADER,
  HOOK_NAME,
  LABELS,
  LOGIN,
  MAX_WORKERS,
  Refused,
  SANDBOXED_REVIEW,
  SECRET_RULE,
  SUITE_NAME,
  USAGE_REPO,
  accountsMap,
  answerAt,
  approvingApp,
  buildFor,
  candidatesAt,
  chatOf,
  commandLabel,
  configFacts,
  configHome,
  configSchema,
  containerLine,
  defaultModel,
  described,
  gitEnv,
  hookSettings,
  inScope,
  intakeText,
  isNotifyCommand,
  isNotifyProviders,
  isSecret,
  levelOf,
  listedModels,
  mergesItself,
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
  programLine,
  projectFolder,
  readyClass,
  removalOkFor,
  replayAs,
  resolveConfig,
  resolveProviders,
  riskLabel,
  rowsOn,
  runCommand,
  runGit,
  sandboxSessionWhy,
  takenAt,
  usageRepo,
  userErrors,
  userFolder,
  withEffort
};
