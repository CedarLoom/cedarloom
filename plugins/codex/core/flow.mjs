import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { withLock } from "./lock.mjs";
import { SKILL_NAME } from "./skills.mjs";
import { rank, workerOf } from "../providers/agent/contract.mjs";
const RECHECKS = ["never", "blocking", "always"];
const RISKS = ["routine", "elevated", "critical"];
const ISSUE_RISK = /\bRisk\W{0,6}(routine|elevated|critical)\b/gi;
function issueRisk(body) {
  const found = [...body.matchAll(ISSUE_RISK)].map((m) => (m[1] ?? "").toLowerCase());
  return found.length ? RISKS[Math.max(...found.map((r) => RISKS.indexOf(r)))] : "elevated";
}
const BATCH_LABEL = "cl:batch";
const BATCH_RISKS = ["routine", "elevated"];
const DEFAULT_TEMPLATE = "builtin/plain";
const FLOW = {
  followUps: 2,
  recheckShare: 0.25,
  conflictFollowUps: 3,
  gates: {
    routine: { review: 1, fixRounds: 1, recheck: "blocking", spec: false, securityReview: false },
    elevated: { review: 1, fixRounds: 1, recheck: "blocking", spec: false, securityReview: false },
    critical: { review: 1, fixRounds: 2, recheck: "always", spec: true, securityReview: true }
  },
  points: { ready: { before: [] }, gate: { before: [] }, followUp: { conflict: null, redCi: [] }, merge: { before: [] }, review: { before: [], findings: [] }, pr: { before: [] } },
  default: DEFAULT_TEMPLATE,
  // The shipped rule, last: critical work starts on the full flow, whatever flow.default says. A run's second pick, after a step that writes, leaves it out.
  select: [{ when: { risk: ["critical"] }, template: "builtin/build", layer: "default" }],
  triggers: {},
  batch: { enabled: false, flow: { routine: DEFAULT_TEMPLATE, elevated: DEFAULT_TEMPLATE }, issues: 5, softFiles: 80, hardFiles: 100 }
};
const GATE_FIELDS = Object.keys(FLOW.gates.routine);
const FLOW_RANGES = {
  review: [0, 1],
  fixRounds: [0, 5],
  followUps: [0, 10],
  batchIssues: [2, 20],
  batchFiles: [1, 1e3]
};
function looser(risk, field, value, before, who = "a project config", from = "from the layers before it") {
  if (value === before) return null;
  const than = `is looser than ${String(before)} ${from}`;
  if (field === "fixRounds") return risk !== "critical" ? `differs from ${String(before)} ${from}: the fix rounds of routine and elevated work are the user's to set, in the user or local config` : value < before ? `${than}; ${who} may only raise it` : null;
  const order = field === "recheck" ? RECHECKS : field === "review" ? [0, 1] : [false, true];
  return order.indexOf(value) < order.indexOf(before) ? `${than}; ${who} may only tighten it` : null;
}
const MAX_FLOW_BYTES = 256 * 1024;
const MAX_INSTRUCTION_BYTES = 64 * 1024;
const MAX_INSTRUCTIONS_BYTES = 512 * 1024;
const DEFAULT_FLOW_LOCK_WAIT_MS = 5e3;
const MAX_FLOW_STEPS = 128;
const MAX_PARALLEL_BRANCHES = 16;
const MAX_FANOUT_TARGETS = 16;
const MAX_PARALLEL_DEPTH = 4;
const WRITE_ACCESS_MODES = ["read-only", "workspace"];
const STEP_KINDS = ["skill", "instruction", "script", "gate", "end", "parallel", "fanOut", "merge"];
const MERGE_STRATEGIES = ["pick", "combine"];
const STEP_ROLES = ["spec", "build", "review", "recheck", "securityReview", "fix", "gate", "triage", "judge", "analyze"];
const MONITOR_ROLES = ["judge", "improve", "analyze"];
const MODEL_ROLES = ["build", "review", "verify", "light", ...MONITOR_ROLES];
const GATE_KINDS = ["owner", "checks", "review", "spec", "merged"];
const TERMINAL_OUTCOMES = ["done", "merged", "stopped", "failed", "escalated", "proposals-only", "refine"];
const SHIPPING_OUTCOMES = /* @__PURE__ */ new Set(["done", "merged"]);
const BRANCH_SUCCESS_OUTCOMES = /* @__PURE__ */ new Set(["done", "merged", "proposals-only"]);
const TRANSITION_OUTCOMES = ["ok", "fail", "findings", "approved", "rejected", "escalated", "retry"];
const NO_ARGS = (args) => args.length === 0 ? null : "does not accept custom args";
const PROPOSALS_LIST_STATUSES = /* @__PURE__ */ new Set(["open", "filed", "dismissed", "all"]);
const PROPOSALS_LIST_ORIGINS = /* @__PURE__ */ new Set(["backlog", "kaizen"]);
function validateProposalsListArgs(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--json") continue;
    if (a === "--status") {
      const val = args[++i];
      if (!val || !PROPOSALS_LIST_STATUSES.has(val)) return "invalid --status value";
      continue;
    }
    if (a === "--origin") {
      const val = args[++i];
      if (!val || !PROPOSALS_LIST_ORIGINS.has(val)) return "invalid --origin value";
      continue;
    }
    return `disallowed arg ${a}`;
  }
  return null;
}
const STATIC_SCRIPTS = Object.freeze({
  "risk-classes": Object.freeze({ scriptPath: "skills/workflow/scripts/risk-classes.mjs", fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: true, validateArgs: NO_ARGS, context: null, exits: Object.freeze({ 0: "ok" }) }),
  "ready-check": Object.freeze({ scriptPath: "skills/workflow/scripts/text.mjs", fixedArgs: Object.freeze(["ready"]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "issue-body", exits: Object.freeze({ 0: "ok", 1: "rejected" }) }),
  "stale-check": Object.freeze({ scriptPath: "skills/workflow/scripts/stale.mjs", fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "issue", exits: Object.freeze({ 0: "ok", 1: "rejected" }) }),
  "behavior-free": Object.freeze({ scriptPath: "skills/workflow/scripts/behavior-free.mjs", fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "base", exits: Object.freeze({ 0: "approved", 1: "ok" }) }),
  "wait-checks": Object.freeze({ scriptPath: "skills/workflow/scripts/wait-checks.mjs", fixedArgs: Object.freeze([]), requiredWriteAccess: "read-only", watcherSafe: true, validateArgs: NO_ARGS, context: "pr", exits: Object.freeze({ 0: "approved", 1: "rejected" }) }),
  "threads-list": Object.freeze({ scriptPath: "skills/workflow/scripts/threads.mjs", fixedArgs: Object.freeze(["list"]), requiredWriteAccess: "read-only", watcherSafe: true, validateArgs: NO_ARGS, context: "pr", exits: Object.freeze({ 0: "ok" }) }),
  "review-prep": Object.freeze({ scriptPath: "skills/workflow/scripts/review.mjs", fixedArgs: Object.freeze(["run"]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "agent-output", exits: Object.freeze({ 0: "ok" }) }),
  "backlog-fetch": Object.freeze({ scriptPath: "watcher/backlog.mjs", fixedArgs: Object.freeze(["fetch"]), requiredWriteAccess: "workspace", watcherSafe: false, validateArgs: NO_ARGS, context: "repo", exits: Object.freeze({ 0: "ok" }) }),
  "backlog-propose": Object.freeze({ scriptPath: "watcher/backlog.mjs", fixedArgs: Object.freeze(["propose"]), requiredWriteAccess: "read-only", watcherSafe: false, validateArgs: NO_ARGS, context: "agent-output", exits: Object.freeze({ 0: "ok" }) }),
  "proposals-list": Object.freeze({ scriptPath: "watcher/proposals.mjs", fixedArgs: Object.freeze(["list"]), requiredWriteAccess: "read-only", watcherSafe: true, validateArgs: validateProposalsListArgs, context: null, exits: Object.freeze({ 0: "ok" }) })
});
const STATIC_SCRIPT_IDS = Object.freeze(Object.keys(STATIC_SCRIPTS));
const isAgentStep = (s) => s.kind === "skill" || s.kind === "instruction";
const PROGRAM = /^[A-Za-z0-9_][A-Za-z0-9._+-]{0,99}$/;
const MAX_RUN_WORDS = 64;
const MAX_RUN_WORD = 4096;
const MAX_EXITS = 16;
const exitsOf = (step) => step.run !== void 0 ? step.exits ?? { 0: "ok" } : resolveStaticScript(step.script).exits;
class FlowValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "FlowValidationError";
  }
}
class FlowAccessError extends Error {
  constructor(message) {
    super(message);
    this.name = "FlowAccessError";
  }
}
class FlowPlanHashMismatchError extends Error {
  expectedPlanHash;
  actualPlanHash;
  constructor(expectedPlanHash, actualPlanHash) {
    super(`flow template planHash mismatch: expected ${expectedPlanHash ?? "null"}, actual ${actualPlanHash ?? "null"}`);
    this.name = "FlowPlanHashMismatchError";
    this.expectedPlanHash = expectedPlanHash;
    this.actualPlanHash = actualPlanHash;
  }
}
const BUILTIN_TEMPLATES = ["builtin/build", "builtin/plain", "builtin/shape"];
const TEMPLATE_ID = /^(?:builtin\/)?[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
const STEP_ID = /^[a-z][a-z0-9-]{0,63}$/;
const SINGLE_LINE = /^[^\r\n]+$/;
const SCRIPT_FORBIDDEN_ROLES = /* @__PURE__ */ new Set(["spec", "build", "review", "recheck", "securityReview", "fix", "gate"]);
const END_FORBIDDEN_ROLES = /* @__PURE__ */ new Set(["spec", "build", "review", "recheck", "securityReview", "fix", "gate"]);
const PARALLEL_FORBIDDEN_ROLES = /* @__PURE__ */ new Set(["spec", "build", "review", "recheck", "securityReview", "fix", "gate"]);
const MERGE_CHECKPOINT_ROLES = /* @__PURE__ */ new Set(["review", "recheck", "securityReview"]);
const FINDING_ROLES = ["review", "securityReview", "recheck"];
const TOP_KEYS = /* @__PURE__ */ new Set(["$schema", "schemaVersion", "id", "name", "description", "entry", "gates", "followUps", "watcherReviews", "steps"]);
const SKILL_KEYS = /* @__PURE__ */ new Set(["id", "kind", "writeAccess", "role", "modelRole", "agent", "model", "effort", "skill", "text", "transitions"]);
const INSTRUCTION_KEYS = /* @__PURE__ */ new Set(["id", "kind", "writeAccess", "role", "modelRole", "agent", "model", "effort", "text", "file", "transitions"]);
const SCRIPT_KEYS = /* @__PURE__ */ new Set(["id", "kind", "writeAccess", "role", "script", "args", "run", "exits", "transitions"]);
const GATE_KEYS = /* @__PURE__ */ new Set(["id", "kind", "writeAccess", "role", "gateKind", "transitions"]);
const END_KEYS = /* @__PURE__ */ new Set(["id", "kind", "writeAccess", "role", "outcome"]);
const PARALLEL_KEYS = /* @__PURE__ */ new Set(["id", "kind", "writeAccess", "role", "branches", "transitions"]);
const BRANCH_KEYS = /* @__PURE__ */ new Set(["id", "entry", "steps"]);
const FANOUT_KEYS = /* @__PURE__ */ new Set(["id", "kind", "writeAccess", "role", "skill", "text", "targets", "transitions"]);
const FANOUT_TARGET_KEYS = /* @__PURE__ */ new Set(["agent", "model", "effort"]);
const MERGE_KEYS = /* @__PURE__ */ new Set(["id", "kind", "writeAccess", "role", "from", "strategy", "modelRole", "agent", "model", "effort", "skill", "text", "transitions"]);
const PARTIAL_GATE_KEYS = /* @__PURE__ */ new Set(["review", "fixRounds", "recheck", "spec", "securityReview"]);
const RISK_KEY_SET = new Set(RISKS);
const TRANSITION_SET = new Set(TRANSITION_OUTCOMES);
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isIntInRange = (v, min, max) => typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
function codePointLength(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const cp = s.codePointAt(i);
    if (cp > 65535) i++;
    n++;
  }
  return n;
}
function rejectUnknownKeys(obj, allowed, at) {
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) throw new FlowValidationError(`${at}: unknown key ${k}`);
  }
}
function resolveStaticScript(script) {
  if (!Object.hasOwn(STATIC_SCRIPTS, script)) {
    throw new FlowValidationError(`unknown static script: ${script}`);
  }
  return STATIC_SCRIPTS[script];
}
function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (isObject(value)) {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      if (value[k] !== void 0) out[k] = canonicalValue(value[k]);
    }
    return out;
  }
  return value;
}
function canonicalFlowJson(template) {
  return JSON.stringify(canonicalValue(template));
}
function planHashOf(template) {
  return createHash("sha256").update(canonicalFlowJson(template)).digest("hex");
}
function validateTransitions(raw, at) {
  if (!isObject(raw)) throw new FlowValidationError(`${at}.transitions: must be an object`);
  const entries = Object.entries(raw);
  if (entries.length === 0) throw new FlowValidationError(`${at}.transitions: must have at least one transition`);
  const out = {};
  for (const [k, v] of entries) {
    if (!TRANSITION_SET.has(k)) throw new FlowValidationError(`${at}.transitions: unknown outcome ${k}`);
    if (typeof v !== "string" || !STEP_ID.test(v)) throw new FlowValidationError(`${at}.transitions.${k}: invalid target step id`);
    out[k] = v;
  }
  return out;
}
function validatePartialGate(raw, at) {
  if (!isObject(raw)) throw new FlowValidationError(`${at}: must be an object`);
  rejectUnknownKeys(raw, PARTIAL_GATE_KEYS, at);
  const out = {};
  if (raw["review"] !== void 0) {
    if (!isIntInRange(raw["review"], FLOW_RANGES.review[0], FLOW_RANGES.review[1])) {
      throw new FlowValidationError(`${at}.review: must be ${FLOW_RANGES.review[0]} or ${FLOW_RANGES.review[1]}`);
    }
    out.review = raw["review"];
  }
  if (raw["fixRounds"] !== void 0) {
    if (!isIntInRange(raw["fixRounds"], FLOW_RANGES.fixRounds[0], FLOW_RANGES.fixRounds[1])) {
      throw new FlowValidationError(`${at}.fixRounds: must be ${FLOW_RANGES.fixRounds[0]}..${FLOW_RANGES.fixRounds[1]}`);
    }
    out.fixRounds = raw["fixRounds"];
  }
  if (raw["recheck"] !== void 0) {
    if (typeof raw["recheck"] !== "string" || !RECHECKS.includes(raw["recheck"])) {
      throw new FlowValidationError(`${at}.recheck: must be one of ${RECHECKS.join(", ")}`);
    }
    out.recheck = raw["recheck"];
  }
  if (raw["spec"] !== void 0) {
    if (typeof raw["spec"] !== "boolean") throw new FlowValidationError(`${at}.spec: must be boolean`);
    out.spec = raw["spec"];
  }
  if (raw["securityReview"] !== void 0) {
    if (typeof raw["securityReview"] !== "boolean") throw new FlowValidationError(`${at}.securityReview: must be boolean`);
    out.securityReview = raw["securityReview"];
  }
  return out;
}
const AGGREGATE_TRANSITION_SET = /* @__PURE__ */ new Set(["ok", "fail"]);
const GATE_PASS_OUTCOMES = /* @__PURE__ */ new Set(["ok", "approved"]);
const CHECKPOINT_PASS_OUTCOMES = /* @__PURE__ */ new Set(["ok", "approved", "findings"]);
function validateAggregateTransitions(raw, at) {
  const transitions = validateTransitions(raw, at);
  for (const k of Object.keys(transitions)) {
    if (!AGGREGATE_TRANSITION_SET.has(k)) {
      throw new FlowValidationError(`${at}.transitions: aggregate step only supports ok and fail transitions, got ${k}`);
    }
  }
  if (transitions.ok === void 0) {
    throw new FlowValidationError(`${at}.transitions: aggregate step must define an ok transition`);
  }
  return transitions;
}
const INSTRUCTION_FILE = /^(?:[A-Za-z0-9_][A-Za-z0-9_.-]*\/){0,7}[A-Za-z0-9_][A-Za-z0-9_.-]*\.md$/;
function validateInstructionName(raw, at) {
  if (raw === void 0) return void 0;
  if (typeof raw !== "string" || !isInstructionName(raw)) {
    throw new FlowValidationError(`${at} must be a relative path of plain names ending in .md, without .. or a leading /`);
  }
  return raw;
}
function validateRun(raw, at) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_RUN_WORDS || !raw.every((a) => typeof a === "string" && a.length <= MAX_RUN_WORD && !a.includes("\0"))) {
    throw new FlowValidationError(`${at}: must be a list of 1 to ${MAX_RUN_WORDS} strings without NUL, each at most ${MAX_RUN_WORD} characters`);
  }
  if (!PROGRAM.test(raw[0])) throw new FlowValidationError(`${at}[0]: must be a program's name on PATH`);
  return [...raw];
}
function validateExits(raw, at) {
  if (raw === void 0) return void 0;
  if (!isObject(raw) || Object.keys(raw).length === 0 || Object.keys(raw).length > MAX_EXITS) throw new FlowValidationError(`${at}: must map 1 to ${MAX_EXITS} exit codes to transitions`);
  const exits = {};
  for (const [code, outcome] of Object.entries(raw)) {
    if (!/^(?:0|[1-9][0-9]{0,2})$/.test(code) || Number(code) > 255) throw new FlowValidationError(`${at}.${code}: must be an exit code from 0 to 255`);
    if (typeof outcome !== "string" || !TRANSITION_OUTCOMES.includes(outcome)) throw new FlowValidationError(`${at}.${code}: must be one of ${TRANSITION_OUTCOMES.join(", ")}`);
    exits[code] = outcome;
  }
  return exits;
}
function validateSkillAndText(raw, at) {
  let skill;
  if (raw["skill"] !== void 0) {
    if (typeof raw["skill"] !== "string" || !SKILL_NAME.test(raw["skill"])) {
      throw new FlowValidationError(`${at}.skill: invalid skill name`);
    }
    skill = raw["skill"];
  }
  let text;
  if (raw["text"] !== void 0) {
    if (typeof raw["text"] !== "string" || raw["text"].trim().length === 0) {
      throw new FlowValidationError(`${at}.text: must be a non-empty string`);
    }
    text = raw["text"];
  }
  return {
    ...skill !== void 0 ? { skill } : {},
    ...text !== void 0 ? { text } : {}
  };
}
function validateFanOutTarget(raw, at) {
  if (!isObject(raw)) throw new FlowValidationError(`${at}: must be an object`);
  rejectUnknownKeys(raw, FANOUT_TARGET_KEYS, at);
  const agentName = raw["agent"];
  const model = raw["model"];
  const effort = raw["effort"];
  if (typeof agentName !== "string") throw new FlowValidationError(`${at}.agent: must be a string`);
  if (typeof model !== "string" || model.length === 0) throw new FlowValidationError(`${at}.model: must be a non-empty string`);
  if (effort !== void 0 && (typeof effort !== "string" || effort.length === 0)) {
    throw new FlowValidationError(`${at}.effort: must be a non-empty string`);
  }
  let checked;
  try {
    checked = workerOf({ agent: agentName, model, ...effort !== void 0 ? { effort } : {} });
  } catch (e) {
    throw new FlowValidationError(`${at}: ${e.message}`);
  }
  return {
    agent: checked.agent,
    model: checked.model,
    ...checked.effort !== void 0 ? { effort: checked.effort } : {}
  };
}
function validateStepModel(raw, at) {
  const modelRole = raw["modelRole"];
  if (modelRole !== void 0 && !MODEL_ROLES.includes(modelRole)) {
    throw new FlowValidationError(`${at}.modelRole: must be one of ${MODEL_ROLES.join(", ")}`);
  }
  const own = raw["agent"] === void 0 && raw["model"] === void 0 && raw["effort"] === void 0 ? {} : validateFanOutTarget({ agent: raw["agent"], model: raw["model"], ...raw["effort"] !== void 0 ? { effort: raw["effort"] } : {} }, at);
  return { ...modelRole !== void 0 ? { modelRole } : {}, ...own };
}
function validateStep(raw, idx, prefix, depth, stepBudget) {
  const at = `${prefix}steps[${idx}]`;
  if (!isObject(raw)) throw new FlowValidationError(`${at}: must be an object`);
  const id = raw["id"];
  if (typeof id !== "string" || !STEP_ID.test(id)) throw new FlowValidationError(`${at}.id: invalid step id`);
  const kind = raw["kind"];
  if (typeof kind !== "string" || !STEP_KINDS.includes(kind)) {
    throw new FlowValidationError(`${at}.kind: must be one of ${STEP_KINDS.join(", ")}`);
  }
  const writeAccess = raw["writeAccess"];
  if (typeof writeAccess !== "string" || !WRITE_ACCESS_MODES.includes(writeAccess)) {
    throw new FlowValidationError(`${at}.writeAccess: must be read-only or workspace`);
  }
  let role;
  if (raw["role"] !== void 0) {
    if (typeof raw["role"] !== "string" || !STEP_ROLES.includes(raw["role"])) {
      throw new FlowValidationError(`${at}.role: invalid step role`);
    }
    role = raw["role"];
  }
  switch (kind) {
    case "skill":
    case "instruction": {
      rejectUnknownKeys(raw, kind === "skill" ? SKILL_KEYS : INSTRUCTION_KEYS, at);
      if (role === "gate") throw new FlowValidationError(`${at}.role: ${kind} steps cannot declare role=gate`);
      if (kind === "instruction" && role !== void 0 && FINDING_ROLES.includes(role)) {
        throw new FlowValidationError(`${at}.role: instruction steps cannot declare role=${role}: a review step names its skill`);
      }
      const { skill, text } = validateSkillAndText(raw, at);
      if (kind === "skill" && skill === void 0) throw new FlowValidationError(`${at}.skill: required for a skill step`);
      const file = kind === "instruction" ? validateInstructionName(raw["file"], `${prefix}step ${id}: file`) : void 0;
      if (kind === "instruction" && text === void 0 === (file === void 0)) {
        throw new FlowValidationError(`${prefix}step ${id}: an instruction step takes exactly one of file and text`);
      }
      const runsOn = validateStepModel(raw, at);
      const transitions = validateTransitions(raw["transitions"], at);
      const keys = { id, writeAccess, ...role !== void 0 ? { role } : {}, ...runsOn, transitions };
      if (kind === "skill") return { ...keys, kind, skill, ...text !== void 0 ? { text } : {} };
      return file !== void 0 ? { ...keys, kind: "instruction", file } : { ...keys, kind: "instruction", text };
    }
    case "script": {
      rejectUnknownKeys(raw, SCRIPT_KEYS, at);
      if (role !== void 0 && SCRIPT_FORBIDDEN_ROLES.has(role)) {
        throw new FlowValidationError(`${at}.role: script steps cannot declare role=${role}`);
      }
      if (raw["run"] === void 0 === (raw["script"] === void 0)) {
        throw new FlowValidationError(`${prefix}step ${id}: a script step takes exactly one of script and run`);
      }
      if (raw["run"] !== void 0) {
        if (raw["args"] !== void 0) throw new FlowValidationError(`${at}.args: a run step gives its arguments in run`);
        const run = validateRun(raw["run"], `${at}.run`);
        const exits = validateExits(raw["exits"], `${at}.exits`);
        const transitions2 = validateTransitions(raw["transitions"], at);
        return { id, kind: "script", writeAccess, ...role !== void 0 ? { role } : {}, run, ...exits !== void 0 ? { exits } : {}, transitions: transitions2 };
      }
      if (raw["exits"] !== void 0) throw new FlowValidationError(`${at}.exits: only a run step maps its exit codes`);
      const script = raw["script"];
      if (typeof script !== "string") throw new FlowValidationError(`${at}.script: must be a static script id`);
      const desc = resolveStaticScript(script);
      if (writeAccess !== desc.requiredWriteAccess) {
        throw new FlowValidationError(`${at}: static script ${script} requires writeAccess=${desc.requiredWriteAccess}`);
      }
      let args;
      if (raw["args"] !== void 0) {
        if (!Array.isArray(raw["args"]) || !raw["args"].every((a) => typeof a === "string" && !a.includes("\0"))) {
          throw new FlowValidationError(`${at}.args: must be an array of strings without NUL`);
        }
        args = [...raw["args"]];
      }
      const argErr = desc.validateArgs(args ?? []);
      if (argErr !== null) throw new FlowValidationError(`${at}.args: script ${script} ${argErr}`);
      const transitions = validateTransitions(raw["transitions"], at);
      return {
        id,
        kind: "script",
        writeAccess,
        ...role !== void 0 ? { role } : {},
        script,
        ...args !== void 0 ? { args } : {},
        transitions
      };
    }
    case "gate": {
      rejectUnknownKeys(raw, GATE_KEYS, at);
      if (writeAccess !== "read-only") throw new FlowValidationError(`${at}.writeAccess: gate steps must be read-only`);
      if (role !== void 0 && role !== "gate") {
        throw new FlowValidationError(`${at}.role: gate steps may only declare role=gate`);
      }
      const gateKind = raw["gateKind"];
      if (typeof gateKind !== "string" || !GATE_KINDS.includes(gateKind)) {
        throw new FlowValidationError(`${at}.gateKind: must be one of ${GATE_KINDS.join(", ")}`);
      }
      const transitions = validateTransitions(raw["transitions"], at);
      return {
        id,
        kind: "gate",
        writeAccess: "read-only",
        ...role !== void 0 ? { role } : {},
        gateKind,
        transitions
      };
    }
    case "end": {
      rejectUnknownKeys(raw, END_KEYS, at);
      if (writeAccess !== "read-only") throw new FlowValidationError(`${at}.writeAccess: end steps must be read-only`);
      if (role !== void 0 && END_FORBIDDEN_ROLES.has(role)) {
        throw new FlowValidationError(`${at}.role: end steps cannot declare role=${role}`);
      }
      const outcome = raw["outcome"];
      if (typeof outcome !== "string" || !TERMINAL_OUTCOMES.includes(outcome)) {
        throw new FlowValidationError(`${at}.outcome: must be one of ${TERMINAL_OUTCOMES.join(", ")}`);
      }
      return {
        id,
        kind: "end",
        writeAccess: "read-only",
        ...role !== void 0 ? { role } : {},
        outcome
      };
    }
    case "parallel": {
      rejectUnknownKeys(raw, PARALLEL_KEYS, at);
      if (role !== void 0 && PARALLEL_FORBIDDEN_ROLES.has(role)) {
        throw new FlowValidationError(`${at}.role: parallel steps cannot declare role=${role}`);
      }
      if (depth >= MAX_PARALLEL_DEPTH) {
        throw new FlowValidationError(`${at}: parallel nesting exceeds max depth ${MAX_PARALLEL_DEPTH}`);
      }
      const rawBranches = raw["branches"];
      if (!Array.isArray(rawBranches) || rawBranches.length < 2 || rawBranches.length > MAX_PARALLEL_BRANCHES) {
        throw new FlowValidationError(`${at}.branches: must be an array of 2..${MAX_PARALLEL_BRANCHES} branches`);
      }
      const seenBranchIds = /* @__PURE__ */ new Set();
      const branches = [];
      let writingBranches = 0;
      for (let bi = 0; bi < rawBranches.length; bi++) {
        const bRaw = rawBranches[bi];
        const bAt = `${at}.branches[${bi}]`;
        if (!isObject(bRaw)) throw new FlowValidationError(`${bAt}: must be an object`);
        rejectUnknownKeys(bRaw, BRANCH_KEYS, bAt);
        const bId = bRaw["id"];
        if (typeof bId !== "string" || !STEP_ID.test(bId)) throw new FlowValidationError(`${bAt}.id: invalid branch id`);
        if (seenBranchIds.has(bId)) throw new FlowValidationError(`${at}.branches: duplicate branch id ${bId}`);
        seenBranchIds.add(bId);
        const bEntry = bRaw["entry"];
        if (typeof bEntry !== "string" || !STEP_ID.test(bEntry)) throw new FlowValidationError(`${bAt}.entry: invalid step id`);
        const bSteps = parseStepGraph(bRaw["steps"], bEntry, `${bAt}.`, depth + 1, stepBudget);
        if (bSteps.some((s) => isWorkspaceWriter(s))) writingBranches++;
        branches.push({ id: bId, entry: bEntry, steps: bSteps });
      }
      if (writingBranches > 1) throw new FlowValidationError(`${at}.branches: ${writingBranches} branches write the workspace; at most one may`);
      const requiredAccess = writingBranches > 0 ? "workspace" : "read-only";
      if (writeAccess !== requiredAccess) {
        throw new FlowValidationError(`${at}.writeAccess: parallel step with ${writingBranches > 0 ? "writing" : "read-only"} branches requires writeAccess=${requiredAccess}`);
      }
      const transitions = validateAggregateTransitions(raw["transitions"], at);
      return {
        id,
        kind: "parallel",
        writeAccess: requiredAccess,
        ...role !== void 0 ? { role } : {},
        branches,
        transitions
      };
    }
    case "fanOut": {
      rejectUnknownKeys(raw, FANOUT_KEYS, at);
      if (role === "gate") throw new FlowValidationError(`${at}.role: fanOut steps cannot declare role=gate`);
      const sp = validateSkillAndText(raw, at);
      const rawTargets = raw["targets"];
      if (!Array.isArray(rawTargets) || rawTargets.length < 2 || rawTargets.length > MAX_FANOUT_TARGETS) {
        throw new FlowValidationError(`${at}.targets: must be an array of 2..${MAX_FANOUT_TARGETS} agent/model targets`);
      }
      const targets = rawTargets.map((t, ti) => validateFanOutTarget(t, `${at}.targets[${ti}]`));
      const transitions = validateAggregateTransitions(raw["transitions"], at);
      return {
        id,
        kind: "fanOut",
        writeAccess,
        ...role !== void 0 ? { role } : {},
        ...sp,
        targets,
        transitions
      };
    }
    case "merge": {
      rejectUnknownKeys(raw, MERGE_KEYS, at);
      if (role === "gate") throw new FlowValidationError(`${at}.role: merge steps cannot declare role=gate`);
      const from = raw["from"];
      if (typeof from !== "string" || !STEP_ID.test(from)) {
        throw new FlowValidationError(`${at}.from: must be a valid fanOut step id`);
      }
      const strategy = raw["strategy"];
      if (typeof strategy !== "string" || !MERGE_STRATEGIES.includes(strategy)) {
        throw new FlowValidationError(`${at}.strategy: must be one of ${MERGE_STRATEGIES.join(", ")}`);
      }
      const sp = validateSkillAndText(raw, at);
      const runsOn = validateStepModel(raw, at);
      const transitions = validateTransitions(raw["transitions"], at);
      return {
        id,
        kind: "merge",
        writeAccess,
        ...role !== void 0 ? { role } : {},
        from,
        strategy,
        ...runsOn,
        ...sp,
        transitions
      };
    }
    default:
      throw new FlowValidationError(`${at}.kind: unsupported step kind`);
  }
}
function stepEdges(step) {
  if (step.kind === "end") return [];
  const edges = [];
  for (const [outcome, target] of Object.entries(step.transitions)) {
    if (typeof target === "string") edges.push([outcome, target]);
  }
  return edges;
}
function stepOutgoing(step) {
  return stepEdges(step).map(([, target]) => target);
}
function isShippingEnd(step) {
  return step.kind === "end" && SHIPPING_OUTCOMES.has(step.outcome);
}
function isBranchSuccessEnd(step) {
  return step.kind === "end" && BRANCH_SUCCESS_OUTCOMES.has(step.outcome);
}
function isGatePassEdge(from, outcome) {
  return from.kind === "gate" && from.gateKind === "checks" && from.writeAccess === "read-only" && GATE_PASS_OUTCOMES.has(outcome);
}
function canReach(byId, startId, target, blocked = () => false, blockedEdge = () => false) {
  const visited = /* @__PURE__ */ new Set([startId]);
  const queue = [startId];
  while (queue.length > 0) {
    const curId = queue.shift();
    const step = byId.get(curId);
    if (!step) continue;
    for (const [outcome, nextId] of stepEdges(step)) {
      const next = byId.get(nextId);
      if (!next) continue;
      if (blockedEdge(step, outcome, next)) continue;
      if (target(next)) return true;
      if (blocked(next)) continue;
      if (visited.has(nextId)) continue;
      visited.add(nextId);
      queue.push(nextId);
    }
  }
  return false;
}
function canReachInclusive(byId, startId, target, blocked = () => false, blockedEdge = () => false) {
  const start = byId.get(startId);
  if (!start) return false;
  if (target(start)) return true;
  if (blocked(start)) return false;
  return canReach(byId, startId, target, blocked, blockedEdge);
}
function branchAlwaysWritesNonFix(branch) {
  const byId = new Map(branch.steps.map((s) => [s.id, s]));
  if (!canReachInclusive(byId, branch.entry, isBranchSuccessEnd)) return false;
  const visited = /* @__PURE__ */ new Set();
  const dfsCanSucceedWithoutWrite = (id) => {
    if (visited.has(id)) return false;
    visited.add(id);
    const step = byId.get(id);
    if (!step) return false;
    if (isBranchSuccessEnd(step)) return true;
    if (step.kind !== "parallel" && isGuaranteedNonFixWriter(step)) return false;
    for (const [outcome, nextId] of stepEdges(step)) {
      if (step.kind === "parallel" && outcome === "ok" && isGuaranteedNonFixWriter(step)) continue;
      if (dfsCanSucceedWithoutWrite(nextId)) return true;
    }
    return false;
  };
  return !dfsCanSucceedWithoutWrite(branch.entry);
}
function isGuaranteedNonFixWriter(s) {
  if (s.role === "fix") return false;
  if (s.kind === "parallel") return s.branches.some((b) => branchAlwaysWritesNonFix(b));
  return isWorkspaceWriter(s);
}
function hasFixPreDominanceBypass(byId, entryId, targetId, roles) {
  if (!byId.has(entryId)) return true;
  const visited = /* @__PURE__ */ new Set([`${entryId}|none`]);
  const queue = [[entryId, "none"]];
  for (let head = 0; head < queue.length; head++) {
    const [curId, token] = queue[head];
    if (curId === targetId) {
      if (token !== "ok") return true;
      continue;
    }
    const step = byId.get(curId);
    if (!step) continue;
    for (const [outcome, nextId] of stepEdges(step)) {
      if (!byId.has(nextId)) continue;
      if (token !== "ok" && isReReviewEdge(step, outcome, byId.get(nextId))) continue;
      let nextToken = token;
      if (step.kind === "parallel") {
        if (outcome === "ok" && isGuaranteedNonFixWriter(step)) {
          nextToken = `i:${nextId}`;
        } else if (isWorkspaceWriter(step)) {
          nextToken = token === "none" ? "none" : `i:${nextId}`;
        }
      } else if (isGuaranteedNonFixWriter(step)) {
        nextToken = `w:${step.id}`;
      } else if ((token.startsWith("w:") || token.startsWith("i:")) && CHECKPOINT_PASS_OUTCOMES.has(outcome)) {
        if (isAgentCheckpoint(step, roles)) {
          nextToken = "ok";
        } else if (isMergeCheckpoint(step, byId, roles)) {
          const inclusive = token.startsWith("i:");
          const startId = token.slice(2);
          if (isFreshMergeAfter(byId, startId, inclusive, step, roles)) {
            nextToken = "ok";
          }
        }
      }
      const key = `${nextId}|${nextToken}`;
      if (visited.has(key)) continue;
      visited.add(key);
      queue.push([nextId, nextToken]);
    }
  }
  return false;
}
function parallelHasFixWriter(step) {
  for (const b of step.branches) {
    const bById = new Map(b.steps.map((s) => [s.id, s]));
    const reachable = reachableIds(bById, b.entry);
    for (const s of b.steps) {
      if (!reachable.has(s.id)) continue;
      if (s.kind === "parallel" && parallelHasFixWriter(s)) return true;
      if (isWorkspaceWriter(s) && s.role === "fix") return true;
    }
  }
  return false;
}
function isWorkspaceWriter(s) {
  if (s.writeAccess === "workspace") return true;
  if (s.kind === "script") return s.run === void 0 && resolveStaticScript(s.script).requiredWriteAccess === "workspace";
  if (s.kind === "parallel") return s.branches.some((b) => b.steps.some((bs) => isWorkspaceWriter(bs)));
  return false;
}
const skipsReview = (risk, gate) => risk === "routine" && gate.review > 0 && !gate.securityReview;
const isBehaviorFree = (step) => step.kind === "script" && step.script === "behavior-free";
function stepAt(step, risk, gate) {
  if (step.kind === "end" || step.transitions.approved === void 0 || step.transitions.ok === void 0) return step;
  const kept = step.role === "fix" ? gate.recheck === "blocking" : isBehaviorFree(step) ? skipsReview(risk, gate) : true;
  return kept ? step : { ...step, transitions: { ...step.transitions, approved: step.transitions.ok } };
}
function templateAt(template, risk, floor = FLOW) {
  const gate = risk === void 0 ? FLOW.gates.critical : effectiveGateFor(template, risk, floor);
  const at = (steps) => steps.map((s) => {
    const step = stepAt(s, risk ?? "critical", gate);
    return step.kind === "parallel" ? { ...step, branches: step.branches.map((b) => ({ ...b, steps: at(b.steps) })) } : step;
  });
  return { ...template, steps: at(template.steps) };
}
function effectiveGateFor(template, risk, floor) {
  const base = floor.gates[risk];
  const over = template.gates?.[risk] ?? {};
  for (const field of GATE_FIELDS) {
    const value = over[field];
    const problem = value === void 0 ? null : looser(risk, field, value, base[field], "a flow template", "in the config's flow.gates");
    if (problem !== null) throw new FlowValidationError(`template ${template.id}: gates.${risk}.${field}: ${String(value)} ${problem}`);
  }
  return { ...base, ...Object.fromEntries(Object.entries(over).filter(([, value]) => value !== void 0)) };
}
function reachableIds(byId, entry) {
  const reachable = /* @__PURE__ */ new Set([entry]);
  const bfs = [entry];
  while (bfs.length > 0) {
    const cur = byId.get(bfs.shift());
    if (!cur) continue;
    for (const nextId of stepOutgoing(cur)) {
      if (!reachable.has(nextId)) {
        reachable.add(nextId);
        bfs.push(nextId);
      }
    }
  }
  return reachable;
}
function isAgentCheckpoint(s, roles) {
  return isAgentStep(s) && s.writeAccess === "read-only" && s.role !== void 0 && roles.includes(s.role);
}
function isMergeCheckpoint(s, byId, roles) {
  if (s.kind !== "merge" || s.writeAccess !== "read-only" || s.role === void 0 || !roles.includes(s.role)) return false;
  const src = byId.get(s.from);
  return src !== void 0 && src.kind === "fanOut" && src.writeAccess === "read-only" && src.role === s.role;
}
function isFreshMergeAfter(byId, startId, inclusiveStart, candidate, roles) {
  if (!isMergeCheckpoint(candidate, byId, roles)) return false;
  if (candidate.id === startId) return false;
  const reachesFanOut = inclusiveStart ? canReachInclusive(byId, startId, (n) => n.id === candidate.from) : canReach(byId, startId, (n) => n.id === candidate.from);
  if (!reachesFanOut) return false;
  const bypassesFanOut = inclusiveStart ? canReachInclusive(byId, startId, (n) => n.id === candidate.id, (n) => n.id === candidate.from) : canReach(byId, startId, (n) => n.id === candidate.id, (n) => n.id === candidate.from);
  return !bypassesFanOut;
}
function allWritingBranchesGated(step) {
  for (const branch of step.branches) {
    const byId = new Map(branch.steps.map((s) => [s.id, s]));
    const reachable = reachableIds(byId, branch.entry);
    for (const s of branch.steps) {
      if (!reachable.has(s.id) || !isWorkspaceWriter(s)) continue;
      if (!canReach(byId, s.id, isBranchSuccessEnd)) continue;
      if (s.kind === "parallel") {
        if (s.transitions.ok !== void 0 && !allWritingBranchesGated(s) && canReachInclusive(byId, s.transitions.ok, isBranchSuccessEnd, void 0, isGatePassEdge)) {
          return false;
        }
        for (const [outcome, nextId] of stepEdges(s)) {
          if (outcome === "ok") continue;
          if (canReachInclusive(byId, nextId, isBranchSuccessEnd, void 0, isGatePassEdge)) return false;
        }
      } else if (canReach(byId, s.id, isBranchSuccessEnd, void 0, isGatePassEdge)) {
        return false;
      }
    }
  }
  return true;
}
function verifyGraphDominance(steps, entry, gate, risk, branchPath) {
  const byId = new Map(steps.map((s) => [s.id, stepAt(s, risk, gate)]));
  const reachable = reachableIds(byId, entry);
  const isEnd = branchPath === null ? isShippingEnd : isBranchSuccessEnd;
  const endLabel = branchPath === null ? "shipping" : "branch-success";
  const where = branchPath === null ? `dominance (${risk})` : `dominance (${risk}): writing branch ${branchPath}`;
  const checkpointEdgeFor = (startId, inclusiveStart, roles) => (from, outcome) => {
    const outcomeOk = CHECKPOINT_PASS_OUTCOMES.has(outcome) || from.role === "recheck" && outcome === "escalated";
    return outcomeOk && (isAgentCheckpoint(from, roles) || isFreshMergeAfter(byId, startId, inclusiveStart, from, roles));
  };
  for (const s of steps) {
    if (reachable.has(s.id) && s.kind === "parallel") {
      for (const b of s.branches) {
        const subPath = branchPath === null ? `${s.id}/${b.id}` : `${branchPath}/${s.id}/${b.id}`;
        verifyGraphDominance(b.steps, b.entry, gate, risk, subPath);
      }
    }
  }
  for (const s of steps) {
    if (!reachable.has(s.id) || s.kind !== "gate") continue;
    const passesAgain = (from, outcome) => from.kind === "gate" && from.gateKind === s.gateKind && GATE_PASS_OUTCOMES.has(outcome);
    for (const [outcome, nextId] of stepEdges(s)) {
      if (GATE_PASS_OUTCOMES.has(outcome)) continue;
      if (canReachInclusive(byId, nextId, isEnd, void 0, passesAgain)) {
        throw new FlowValidationError(`${where}: gate step ${s.id} (${outcome} path) can reach a ${endLabel} end step without a passing read-only ${s.gateKind} gate step`);
      }
    }
  }
  if (gate.review > 0 && gate.fixRounds > 0) {
    const fixes = (n) => n.role === "fix" && isWorkspaceWriter(n);
    for (const s of steps) {
      if (!reachable.has(s.id) || s.kind === "end" || s.transitions.findings === void 0) continue;
      if (!isAgentCheckpoint(s, FINDING_ROLES) && !isMergeCheckpoint(s, byId, FINDING_ROLES)) continue;
      if (canReachInclusive(byId, s.transitions.findings, isEnd, fixes)) {
        throw new FlowValidationError(`${where}: ${s.role} step ${s.id} (findings path) can reach a ${endLabel} end step without a fix step that writes`);
      }
    }
  }
  const writers = steps.filter((s) => reachable.has(s.id) && isWorkspaceWriter(s) && canReach(byId, s.id, isEnd));
  for (const w of writers) {
    if (w.kind === "parallel") {
      if (branchPath === null && w.transitions.ok !== void 0 && !allWritingBranchesGated(w)) {
        if (canReachInclusive(byId, w.transitions.ok, isShippingEnd, void 0, isGatePassEdge)) {
          throw new FlowValidationError(`${where}: parallel step ${w.id} can reach a shipping end step without a passing read-only gate step`);
        }
      }
      const hasFix = parallelHasFixWriter(w);
      for (const [outcome, nextId] of stepEdges(w)) {
        if (outcome === "ok") continue;
        if (!canReachInclusive(byId, nextId, isEnd)) continue;
        if (branchPath === null && canReachInclusive(byId, nextId, isShippingEnd, void 0, isGatePassEdge)) {
          throw new FlowValidationError(`${where}: parallel step ${w.id} (${outcome} path) can reach a shipping end step without a passing read-only gate step`);
        }
        if (gate.review > 0 && canReachInclusive(byId, nextId, isEnd, void 0, checkpointEdgeFor(nextId, true, ["review"]))) {
          throw new FlowValidationError(`${where}: parallel step ${w.id} (${outcome} path) can reach a ${endLabel} end step without a passing fresh read-only review step`);
        }
        if (gate.securityReview && canReachInclusive(byId, nextId, isEnd, void 0, checkpointEdgeFor(nextId, true, ["securityReview"]))) {
          throw new FlowValidationError(`${where}: parallel step ${w.id} (${outcome} path) can reach a ${endLabel} end step without a passing fresh read-only securityReview step`);
        }
        if (hasFix && gate.recheck !== "never" && canReachInclusive(byId, nextId, isEnd, void 0, checkpointEdgeFor(nextId, true, ["recheck", "review"]))) {
          throw new FlowValidationError(`${where}: parallel step ${w.id} (${outcome} path) with fix branch can reach a ${endLabel} end step without a passing fresh read-only recheck step`);
        }
      }
      continue;
    }
    if (branchPath === null && canReach(byId, w.id, isShippingEnd, void 0, isGatePassEdge)) {
      throw new FlowValidationError(`${where}: workspace step ${w.id} can reach a shipping end step without a passing read-only gate step`);
    }
    if (w.role === "fix") {
      if (gate.review > 0 && hasFixPreDominanceBypass(byId, entry, w.id, ["review"])) {
        throw new FlowValidationError(`${where}: fix step ${w.id} is reachable without a prior guaranteed workspace write followed by a passing fresh read-only review step`);
      }
      if (gate.securityReview && hasFixPreDominanceBypass(byId, entry, w.id, ["securityReview"])) {
        throw new FlowValidationError(`${where}: fix step ${w.id} is reachable without a prior guaranteed workspace write followed by a passing fresh read-only securityReview step`);
      }
      const fix = byId.get(w.id) ?? w;
      const outcomes = fix.kind === "end" ? {} : fix.transitions;
      const rechecked = (outcomes.approved === void 0 || outcomes.ok !== void 0) && Object.entries(outcomes).filter(([outcome]) => !(gate.recheck === "blocking" && outcome === "approved")).every(([, to]) => typeof to !== "string" || !canReachInclusive(byId, to, isEnd, void 0, checkpointEdgeFor(w.id, false, ["recheck", "review"])));
      if (gate.recheck !== "never" && !rechecked) {
        throw new FlowValidationError(`${where}: fix step ${w.id} can reach a ${endLabel} end step without a read-only recheck step`);
      }
    } else {
      const review = checkpointEdgeFor(w.id, false, ["review"]);
      const verdict = branchPath === null && skipsReview(risk, gate);
      const reviewOrVerdict = (from, outcome) => review(from, outcome) || verdict && isBehaviorFree(from) && outcome === "approved" && from.kind !== "end" && from.transitions.ok !== void 0;
      if (gate.review > 0 && canReach(byId, w.id, isEnd, void 0, reviewOrVerdict)) {
        throw new FlowValidationError(`${where}: workspace step ${w.id} can reach a ${endLabel} end step without a passing fresh read-only review step`);
      }
      if (gate.securityReview && canReach(byId, w.id, isEnd, void 0, checkpointEdgeFor(w.id, false, ["securityReview"]))) {
        throw new FlowValidationError(`${where}: workspace step ${w.id} can reach a ${endLabel} end step without a passing fresh read-only securityReview step`);
      }
    }
  }
}
function verifyWriteDominance(template, opts = {}) {
  const baseFloor = opts.baseFloor ?? FLOW;
  const risksToCheck = opts.risk ? [opts.risk] : RISKS;
  for (const risk of risksToCheck) {
    const floor = effectiveGateFor(template, risk, baseFloor);
    if (template.watcherReviews && floor.securityReview && risk !== "critical") {
      throw new FlowValidationError(`dominance (${risk}): template ${template.id} leaves its reviews to the watcher, which makes a security pass at critical only, and flow.gates.${risk}.securityReview asks for one`);
    }
    const gate = template.watcherReviews ? { ...floor, review: 0, securityReview: false, recheck: "never" } : floor;
    verifyGraphDominance(template.steps, template.entry, gate, risk, null);
  }
}
function stepWorkerDemand(step) {
  switch (step.kind) {
    case "skill":
    case "instruction":
    case "merge":
      return 1;
    case "fanOut":
      return step.targets.length;
    case "parallel":
      return step.branches.reduce((sum, b) => sum + Math.max(1, graphWorkerDemand(b.steps)), 0);
    case "script":
    case "gate":
    case "end":
      return 0;
  }
}
function graphWorkerDemand(steps) {
  let peak = 0;
  for (const s of steps) {
    const demand = stepWorkerDemand(s);
    if (demand > peak) peak = demand;
  }
  return peak;
}
function maxConcurrentWorkers(template) {
  return graphWorkerDemand(template.steps);
}
function verifyNoCommands(steps, prefix) {
  for (const step of steps) {
    if (step.kind === "script" && step.run !== void 0) throw new FlowValidationError(`${prefix}step ${step.id}: a project template cannot run a command (run)`);
    if (step.kind === "parallel") for (const b of step.branches) verifyNoCommands(b.steps, `${prefix}${step.id}/${b.id}: `);
  }
}
function verifyWatcherScripts(steps, prefix) {
  for (const step of steps) {
    if (step.kind === "script" && step.run === void 0) {
      const desc = resolveStaticScript(step.script);
      if (!desc.watcherSafe) {
        throw new FlowValidationError(`${prefix}step ${step.id}: project template cannot run script ${step.script} at a watcher point`);
      }
      if (step.args && step.args.length > 0) {
        throw new FlowValidationError(`${prefix}step ${step.id}: project template cannot pass custom args to script ${step.script} at a watcher point`);
      }
    } else if (step.kind === "parallel") {
      for (const b of step.branches) {
        verifyWatcherScripts(b.steps, `${prefix}${step.id}/${b.id}: `);
      }
    }
  }
}
const roleOf = (role) => role === "review" || role === "securityReview" ? "review" : role === "recheck" ? "verify" : "build";
function verifyProjectModels(steps, prefix, floor) {
  for (const step of steps) {
    if (step.kind === "parallel") for (const b of step.branches) verifyProjectModels(b.steps, `${prefix}${step.id}/${b.id}: `, floor);
    if (!isAgentStep(step) && step.kind !== "fanOut" && step.kind !== "merge") continue;
    const at = `${prefix}step ${step.id}: a project template`;
    const own = step.kind === "fanOut" ? step.targets : step.agent === void 0 ? [] : [{ agent: step.agent, model: step.model, effort: step.effort }];
    const other = own.find((t) => t.agent !== "claude");
    if (other !== void 0) throw new FlowValidationError(`${at} names Claude models only, not ${other.agent}`);
    const modelRole = step.kind === "fanOut" ? void 0 : step.modelRole;
    if (own.length === 0 && modelRole === void 0) continue;
    if (floor === void 0) throw new FlowValidationError(`${at} names a model, and no model floor of the owner's was given to check it against`);
    if (modelRole !== void 0 && MONITOR_ROLES.includes(modelRole)) throw new FlowValidationError(`${at} cannot run a step on the ${modelRole} role`);
    const base = roleOf(step.role);
    const under = floor[base];
    const runs = own.length > 0 ? own : [floor[modelRole]].filter((c) => c !== void 0);
    const low = under === void 0 ? void 0 : runs.find((c) => rank(c) < rank(under));
    if (low !== void 0) throw new FlowValidationError(`${at} runs a step on claude ${[low.model, low.effort].filter(Boolean).join(" ")}, below the owner's ${base} role`);
  }
}
function verifyTightenOnly(template, baseFloor = FLOW, opts = {}) {
  const layer = opts.layer ?? "project";
  if (layer === "project" && template.watcherReviews) throw new FlowValidationError("watcherReviews: a project template cannot leave its reviews to the watcher");
  if (layer !== "builtin" && template.id.startsWith("builtin/")) {
    throw new FlowValidationError(`layer ${layer}: template id ${template.id} must not use reserved builtin/ prefix`);
  }
  if (template.followUps !== void 0 && template.followUps > baseFloor.followUps) {
    throw new FlowValidationError(`followUps ${template.followUps} exceeds floor ${baseFloor.followUps}; a project template may only tighten it`);
  }
  for (const risk of RISKS) effectiveGateFor(template, risk, baseFloor);
  if (layer === "project") {
    verifyNoCommands(template.steps, "");
    verifyProjectModels(template.steps, "", opts.modelFloor);
  }
  if (layer === "project" && opts.watcherContext === true) {
    verifyWatcherScripts(template.steps, "");
  }
}
const isReReviewEdge = (step, outcome, next) => step.kind === "gate" && (step.gateKind === "checks" || step.gateKind === "merged") && (outcome === "findings" && next?.role === "recheck" || outcome === "retry" && next?.role === "review");
function assertAcyclic(byId, entry, prefix) {
  const color = /* @__PURE__ */ new Map();
  const dfs = (id) => {
    color.set(id, 1);
    const step = byId.get(id);
    if (step) {
      for (const [outcome, nextId] of stepEdges(step)) {
        const next = byId.get(nextId);
        if (step.writeAccess === "read-only" && step.role === "recheck" && outcome === "findings" && next?.role === "fix" && isWorkspaceWriter(next)) {
          continue;
        }
        if (isReReviewEdge(step, outcome, next)) continue;
        const c = color.get(nextId) ?? 0;
        if (c === 1) throw new FlowValidationError(`${prefix}step ${id}: cycle detected via ${nextId}`);
        if (c === 0) dfs(nextId);
      }
    }
    color.set(id, 2);
  };
  for (const id of [entry, ...byId.keys()]) if (!color.has(id)) dfs(id);
}
function parseStepGraph(rawSteps, entry, prefix, depth, stepBudget) {
  if (!Array.isArray(rawSteps) || rawSteps.length === 0 || rawSteps.length > MAX_FLOW_STEPS) {
    throw new FlowValidationError(`${prefix}steps: must be a non-empty array of 1..${MAX_FLOW_STEPS} steps`);
  }
  stepBudget.remaining -= rawSteps.length;
  if (stepBudget.remaining < 0) {
    throw new FlowValidationError(`flow.steps: total steps across template and parallel branches exceeds ${MAX_FLOW_STEPS}`);
  }
  const steps = rawSteps.map((s, i) => validateStep(s, i, prefix, depth, stepBudget));
  const byId = /* @__PURE__ */ new Map();
  for (const s of steps) {
    if (byId.has(s.id)) throw new FlowValidationError(`${prefix}duplicate step id: ${s.id}`);
    byId.set(s.id, s);
  }
  if (!byId.has(entry)) throw new FlowValidationError(`${prefix}entry: unknown step ${entry}`);
  for (const s of steps) {
    for (const target of stepOutgoing(s)) {
      if (!byId.has(target)) throw new FlowValidationError(`${prefix}step ${s.id}: transition targets unknown step ${target}`);
    }
  }
  const reachable = reachableIds(byId, entry);
  for (const s of steps) {
    if (!reachable.has(s.id)) throw new FlowValidationError(`${prefix}step ${s.id}: unreachable from entry ${entry}`);
    if (s.kind !== "end" && !canReach(byId, s.id, (t) => t.kind === "end")) {
      throw new FlowValidationError(`${prefix}step ${s.id}: cannot reach any end step`);
    }
  }
  assertAcyclic(byId, entry, prefix);
  for (const s of steps) {
    if (s.kind !== "merge") continue;
    const src = byId.get(s.from);
    if (!src || src.kind !== "fanOut") {
      throw new FlowValidationError(`${prefix}step ${s.id}: merge step requires a fanOut step ${s.from}`);
    }
    if (s.id === entry || s.from !== entry && canReach(byId, entry, (n) => n.id === s.id, (n) => n.id === s.from)) {
      throw new FlowValidationError(`${prefix}step ${s.id}: merge step is reachable without first executing fanOut step ${s.from}`);
    }
    if (s.role !== void 0 && MERGE_CHECKPOINT_ROLES.has(s.role)) {
      if (s.writeAccess !== "read-only" || src.writeAccess !== "read-only" || src.role !== s.role) {
        throw new FlowValidationError(`${prefix}step ${s.id}: merge step with role=${s.role} must be read-only and merge a read-only fanOut with role=${s.role}`);
      }
      if (src.transitions.fail !== void 0 && canReachInclusive(byId, src.transitions.fail, (n) => n.id === s.id)) {
        throw new FlowValidationError(`${prefix}step ${s.id}: checkpoint merge step cannot be reached from ${s.from}.fail`);
      }
    }
  }
  return steps;
}
function parseFlowTemplateStructure(raw) {
  if (!isObject(raw)) throw new FlowValidationError("flow template must be a JSON object");
  rejectUnknownKeys(raw, TOP_KEYS, "flow");
  if (raw["$schema"] !== void 0 && (typeof raw["$schema"] !== "string" || raw["$schema"].length === 0)) {
    throw new FlowValidationError("flow.$schema: must be a non-empty string");
  }
  if (raw["schemaVersion"] !== 1) throw new FlowValidationError("flow.schemaVersion: must be 1");
  if (typeof raw["id"] !== "string" || !TEMPLATE_ID.test(raw["id"])) throw new FlowValidationError("flow.id: invalid template id");
  if (typeof raw["name"] !== "string" || raw["name"].trim().length === 0 || codePointLength(raw["name"]) > 120 || !SINGLE_LINE.test(raw["name"])) {
    throw new FlowValidationError("flow.name: must be one non-empty line of 1..120 characters");
  }
  if (typeof raw["description"] !== "string" || raw["description"].trim().length === 0 || codePointLength(raw["description"]) > 500) {
    throw new FlowValidationError("flow.description: must be a non-empty string of 1..500 characters");
  }
  if (typeof raw["entry"] !== "string" || !STEP_ID.test(raw["entry"])) throw new FlowValidationError("flow.entry: invalid step id");
  let gates;
  if (raw["gates"] !== void 0) {
    if (!isObject(raw["gates"])) throw new FlowValidationError("flow.gates: must be an object");
    rejectUnknownKeys(raw["gates"], RISK_KEY_SET, "flow.gates");
    gates = {};
    for (const r of RISKS) {
      if (raw["gates"][r] !== void 0) gates[r] = validatePartialGate(raw["gates"][r], `flow.gates.${r}`);
    }
  }
  let followUps;
  if (raw["followUps"] !== void 0) {
    if (!isIntInRange(raw["followUps"], FLOW_RANGES.followUps[0], FLOW_RANGES.followUps[1])) {
      throw new FlowValidationError(`flow.followUps: must be ${FLOW_RANGES.followUps[0]}..${FLOW_RANGES.followUps[1]}`);
    }
    followUps = raw["followUps"];
  }
  if (raw["watcherReviews"] !== void 0 && raw["watcherReviews"] !== true) throw new FlowValidationError("flow.watcherReviews: must be true");
  const steps = parseStepGraph(raw["steps"], raw["entry"], "flow.", 0, { remaining: MAX_FLOW_STEPS });
  return {
    ...raw["$schema"] !== void 0 ? { $schema: raw["$schema"] } : {},
    schemaVersion: 1,
    id: raw["id"],
    name: raw["name"],
    description: raw["description"],
    entry: raw["entry"],
    ...gates !== void 0 ? { gates } : {},
    ...followUps !== void 0 ? { followUps } : {},
    ...raw["watcherReviews"] === true ? { watcherReviews: true } : {},
    steps
  };
}
function validateFlowTemplate(raw, opts = {}) {
  const template = parseFlowTemplateStructure(raw);
  if (opts.maxWorkers !== void 0) {
    if (!Number.isSafeInteger(opts.maxWorkers) || opts.maxWorkers < 1) {
      throw new FlowValidationError("maxWorkers must be a positive integer");
    }
    const demand = maxConcurrentWorkers(template);
    if (demand > opts.maxWorkers) {
      throw new FlowValidationError(`flow requires ${demand} concurrent worker slots, exceeding limit ${opts.maxWorkers}`);
    }
  }
  const effectiveFloor = opts.baseFloor ?? FLOW;
  const checkProjectTighten = opts.layer === "project" || opts.layer === void 0 && opts.baseFloor !== void 0;
  if (checkProjectTighten) {
    verifyTightenOnly(template, effectiveFloor, { layer: "project", watcherContext: opts.watcherContext, modelFloor: opts.modelFloor });
  } else {
    if (opts.layer === "user" && template.id.startsWith("builtin/")) throw new FlowValidationError(`layer user: template id ${template.id} must not use reserved builtin/ prefix`);
    for (const risk of RISKS) effectiveGateFor(template, risk, effectiveFloor);
  }
  verifyWriteDominance(template, { risk: opts.risk, baseFloor: effectiveFloor });
  verifyPlaceholders(template.steps, template.entry, "", /* @__PURE__ */ new Map());
  return template;
}
const CHAIN_GO_ON = ["done", "merged"];
const CHAIN_KEYS = ["$schema", "schemaVersion", "id", "name", "description", "chain"];
function validateChain(raw, layer) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new FlowValidationError("a flow chain must be an object");
  const c = raw;
  const extra = Object.keys(c).find((k) => !CHAIN_KEYS.includes(k));
  if (extra !== void 0) throw new FlowValidationError(`flow chain: ${JSON.stringify(extra)}: unknown key, expected one of ${CHAIN_KEYS.join(", ")}`);
  if (c["schemaVersion"] !== 1) throw new FlowValidationError("flow chain: schemaVersion must be 1");
  const { id, name, description, chain } = c;
  if (typeof id !== "string" || !TEMPLATE_ID.test(id)) throw new FlowValidationError("flow chain: id must be a flow id, as builtin/full");
  if (id.startsWith("builtin/") !== (layer === "builtin")) throw new FlowValidationError(`flow chain ${id}: only the builtin layer takes the builtin/ prefix`);
  if (typeof name !== "string" || name.trim().length === 0 || codePointLength(name) > 120 || !SINGLE_LINE.test(name)) throw new FlowValidationError(`flow chain ${id}: name must be one non-empty line of 1..120 characters`);
  if (typeof description !== "string" || description.trim().length === 0 || codePointLength(description) > 500) throw new FlowValidationError(`flow chain ${id}: description must be a non-empty string of 1..500 characters`);
  if (!Array.isArray(chain) || chain.length < 2 || chain.length > 3) throw new FlowValidationError(`flow chain ${id}: chain must list 2 or 3 flow ids`);
  for (const link of chain) {
    if (typeof link !== "string" || !TEMPLATE_ID.test(link)) throw new FlowValidationError(`flow chain ${id}: ${JSON.stringify(link)} is no flow id`);
    if (link === id) throw new FlowValidationError(`flow chain ${id}: names itself`);
  }
  if (new Set(chain).size !== chain.length) throw new FlowValidationError(`flow chain ${id}: names a flow twice`);
  return { ...typeof c["$schema"] === "string" ? { $schema: c["$schema"] } : {}, schemaVersion: 1, id, name, description, chain };
}
function nextStep(graph, currentStepId, outcome) {
  const byId = new Map(graph.steps.map((s) => [s.id, s]));
  const cur = byId.get(currentStepId);
  if (!cur) throw new FlowValidationError(`unknown current step: ${currentStepId}`);
  if (cur.kind === "end") throw new FlowValidationError(`step ${currentStepId} is an end step and has no transitions`);
  if (!Object.hasOwn(cur.transitions, outcome)) {
    throw new FlowValidationError(`step ${currentStepId}: no transition for outcome ${String(outcome)}`);
  }
  const targetId = cur.transitions[outcome];
  if (!targetId) throw new FlowValidationError(`step ${currentStepId}: no transition for outcome ${String(outcome)}`);
  const target = byId.get(targetId);
  if (!target) throw new FlowValidationError(`step ${currentStepId}: unknown transition target ${targetId}`);
  return target;
}
function assertDirMode(path, st, strictGroupWrite) {
  if (st.isSymbolicLink() || !st.isDirectory()) throw new FlowValidationError(`${path}: not a real directory`);
  const forbidden = strictGroupWrite ? 18 : 2;
  if ((st.mode & forbidden) !== 0) {
    throw new FlowValidationError(`${path}: directory has unsafe write permissions`);
  }
  if (typeof process.getuid === "function" && st.uid !== process.getuid()) {
    throw new FlowValidationError(`${path}: directory is not owned by the current user`);
  }
}
function rejectRawTraversal(path) {
  const parts = path.split(/[\\/]/);
  if (parts.includes("..")) {
    throw new FlowValidationError(`${path}: path must not contain .. traversal segments`);
  }
}
function resolveVerifiedFlowFile(file, opts) {
  rejectRawTraversal(file);
  const absFile = resolve(file);
  const fileName = basename(absFile);
  if (!fileName || fileName === "." || fileName === "..") {
    throw new FlowValidationError(`${file}: invalid flow file name`);
  }
  const parent = dirname(absFile);
  if (opts.rootDir !== void 0) {
    rejectRawTraversal(opts.rootDir);
    const absRoot = resolve(opts.rootDir);
    let rootStat;
    try {
      rootStat = lstatSync(absRoot);
    } catch (e) {
      if (!opts.create && e.code === "ENOENT") return null;
      throw e;
    }
    assertDirMode(absRoot, rootStat, opts.strictGroupWrite);
    const relFile = relative(absRoot, absFile);
    if (!relFile || relFile.startsWith("..") || isAbsolute(relFile)) {
      throw new FlowValidationError(`${file}: escapes root ${opts.rootDir}`);
    }
    const relParent = relative(absRoot, parent);
    const segments = relParent ? relParent.split(sep).filter(Boolean) : [];
    const realRoot = realpathSync(absRoot);
    let cur = absRoot;
    let parentStat = rootStat;
    for (const seg of segments) {
      if (seg === "." || seg === "..") throw new FlowValidationError(`${file}: escapes root ${opts.rootDir}`);
      cur = join(cur, seg);
      if (opts.create) {
        try {
          mkdirSync(cur, { mode: 448 });
        } catch (e) {
          if (e.code !== "EEXIST") throw e;
        }
      }
      try {
        parentStat = lstatSync(cur);
      } catch (e) {
        if (!opts.create && e.code === "ENOENT") return null;
        throw e;
      }
      assertDirMode(cur, parentStat, opts.strictGroupWrite);
    }
    const realParent2 = realpathSync(cur);
    if (realParent2 !== realRoot && !realParent2.startsWith(`${realRoot}${sep}`)) {
      throw new FlowValidationError(`${file}: escapes root ${opts.rootDir}`);
    }
    return { file: join(realParent2, fileName), parent: realParent2, dev: parentStat.dev, ino: parentStat.ino, realRoot };
  }
  if (opts.create) {
    mkdirSync(parent, { recursive: true, mode: 448 });
  }
  let st;
  try {
    st = lstatSync(parent);
  } catch (e) {
    if (!opts.create && e.code === "ENOENT") return null;
    throw e;
  }
  assertDirMode(parent, st, opts.strictGroupWrite);
  const realParent = realpathSync(parent);
  return { file: join(realParent, fileName), parent: realParent, dev: st.dev, ino: st.ino, realRoot: null };
}
function assertVerifiedParentUnchanged(originalFile, expected, opts) {
  const rechecked = resolveVerifiedFlowFile(originalFile, {
    rootDir: opts.rootDir,
    create: false,
    strictGroupWrite: opts.strictGroupWrite
  });
  if (rechecked === null || rechecked.file !== expected.file || rechecked.parent !== expected.parent || rechecked.dev !== expected.dev || rechecked.ino !== expected.ino || rechecked.realRoot !== expected.realRoot) {
    throw new FlowValidationError(`${originalFile}: parent directory changed during flow operation`);
  }
}
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
function readBoundedFlowBytes(file, limit = MAX_FLOW_BYTES) {
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) throw new FlowValidationError(`${file}: not a regular file`);
    if (st.size > limit) throw new FlowValidationError(`${file}: exceeds ${limit} byte limit`);
    const chunks = [];
    let total = 0;
    const chunkSize = 65536;
    const scratch = Buffer.allocUnsafe(chunkSize);
    for (; ; ) {
      const remaining = limit + 1 - total;
      const n = readSync(fd, scratch, 0, Math.min(chunkSize, remaining), null);
      if (n === 0) break;
      total += n;
      if (total > limit) throw new FlowValidationError(`${file}: exceeds ${limit} byte limit`);
      chunks.push(Buffer.from(scratch.subarray(0, n)));
    }
    return Buffer.concat(chunks, total);
  } finally {
    closeSync(fd);
  }
}
function inspectExistingFlow(existingBytes) {
  try {
    const parsed = JSON.parse(UTF8_DECODER.decode(existingBytes));
    const template = parseFlowTemplateStructure(parsed);
    return { template, planHash: planHashOf(template) };
  } catch (e) {
    if (e instanceof TypeError || e instanceof SyntaxError || e instanceof FlowValidationError) {
      return {
        template: null,
        planHash: createHash("sha256").update(existingBytes).digest("hex")
      };
    }
    throw e;
  }
}
function formatFlowForDisk(template) {
  const formatted = `${JSON.stringify(canonicalValue(template), null, 2)}
`;
  if (Buffer.byteLength(formatted, "utf8") > MAX_FLOW_BYTES) {
    throw new FlowValidationError(`flow template serialized size exceeds ${MAX_FLOW_BYTES} byte limit`);
  }
  return formatted;
}
const RUN_VARIABLES = ["repo", "issue", "branch", "base", "risk", "run"];
const STEP_VARIABLE_FIELDS = ["outcome", "output", "summary"];
const FIELD_KINDS = {
  outcome: ["skill", "instruction", "script", "gate", "merge"],
  output: ["script"],
  summary: ["skill", "instruction", "merge"]
};
const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;
const STEP_VARIABLE = /^steps\.([a-z][a-z0-9-]{0,63})\.(outcome|output|summary)$/;
function variableOf(name) {
  if (RUN_VARIABLES.includes(name)) return { name, untrusted: false };
  const m = STEP_VARIABLE.exec(name);
  return m ? { name, step: m[1], field: m[2], untrusted: m[2] === "summary" } : null;
}
const placeholdersOf = (text) => [...text.matchAll(PLACEHOLDER)].map((m) => m[1] ?? "");
function namedOutputs(steps, fileText) {
  const named = /* @__PURE__ */ new Set();
  for (const step of steps) {
    if (step.kind === "parallel") for (const b of step.branches) for (const id of namedOutputs(b.steps, fileText)) named.add(id);
    const texts = [...placeholderTexts(step).map(([, text]) => text), ...step.kind === "instruction" && step.file !== void 0 ? [fileText(step.file)] : []];
    for (const name of texts.flatMap(placeholdersOf)) {
      const v = variableOf(name);
      if (v?.field === "output" && v.step !== void 0) named.add(v.step);
    }
  }
  return named;
}
const fillPlaceholders = (text, value) => text.replace(PLACEHOLDER, (_, name) => value(name));
const alwaysBefore = (byId, entry, x, y) => x !== y && !canReachInclusive(byId, entry, (s) => s.id === y, (s) => s.id === x);
function placeholderTexts(step) {
  if ((isAgentStep(step) || step.kind === "fanOut" || step.kind === "merge") && step.text !== void 0) return [["text", step.text]];
  if (step.kind === "script") return step.run !== void 0 ? step.run.slice(1).map((a) => ["run", a]) : (step.args ?? []).map((a) => ["args", a]);
  return [];
}
function verifyPlaceholders(steps, entry, prefix, outer, files = /* @__PURE__ */ new Map(), place = "") {
  const byId = new Map(steps.map((s) => [s.id, s]));
  for (const step of steps) {
    const earlier = new Map([...outer, ...steps.filter((x) => alwaysBefore(byId, entry, x.id, step.id)).map((x) => [x.id, x.kind])]);
    const file = step.kind === "instruction" && step.file !== void 0 ? files.get(`${place}${step.id}`) : void 0;
    const texts = [...placeholderTexts(step), ...file === void 0 ? [] : [["text", file]]];
    for (const [where, text] of texts) {
      for (const name of placeholdersOf(text)) {
        const at = `${prefix}step ${step.id}: {{${name}}}`;
        const v = variableOf(name);
        if (!v) throw new FlowValidationError(`${at} names no variable: one of ${RUN_VARIABLES.join(", ")}, or steps.<id>.${STEP_VARIABLE_FIELDS.join("|")}`);
        if (where === "args") throw new FlowValidationError(`${at}: a registered script's args take no placeholder`);
        if (v.untrusted && where !== "text") throw new FlowValidationError(`${at} is untrusted: only a worker step's text takes it, as data`);
        if (v.step !== void 0 && !earlier.has(v.step)) throw new FlowValidationError(`${at} names step ${v.step}, which does not always run before it`);
        const kind = v.step === void 0 ? void 0 : earlier.get(v.step);
        if (kind !== void 0 && v.field !== void 0 && !FIELD_KINDS[v.field].includes(kind)) throw new FlowValidationError(`${at} names step ${v.step}, a ${kind} step, which records no ${v.field}`);
      }
    }
    if (step.kind === "parallel") for (const b of step.branches) verifyPlaceholders(b.steps, b.entry, `${prefix}${step.id}/${b.id}: `, earlier, files, `${place}${step.id}/${b.id}/`);
  }
}
function instructionFilesOf(steps, prefix = "") {
  return steps.flatMap((s) => s.kind === "parallel" ? s.branches.flatMap((b) => instructionFilesOf(b.steps, `${prefix}${s.id}/${b.id}/`)) : s.kind === "instruction" && s.file !== void 0 ? [{ step: `${prefix}${s.id}`, file: s.file }] : []);
}
function readInstructionFiles(template, opts) {
  const label = (step) => step.includes("/") ? `${step.slice(0, step.lastIndexOf("/"))}: step ${step.slice(step.lastIndexOf("/") + 1)}: ` : `step ${step}: `;
  const read = instructionFilesOf(template.steps).map(({ step, file }) => ({ step, ...readInstructionFile(file, opts, label(step)) }));
  const bytes = [...new Map(read.map((r) => [r.file, Buffer.byteLength(r.text)])).values()].reduce((a, b) => a + b, 0);
  if (bytes > MAX_INSTRUCTIONS_BYTES) throw new FlowValidationError(`the instruction files of template ${template.id} hold ${bytes} bytes together, more than ${MAX_INSTRUCTIONS_BYTES}`);
  verifyPlaceholders(template.steps, template.entry, "", /* @__PURE__ */ new Map(), new Map(read.map((r) => [r.step, r.text])));
  return read;
}
const UNUSABLE_FILE = /* @__PURE__ */ new Set(["EACCES", "EPERM", "ELOOP", "ENOTDIR", "EISDIR", "ENXIO"]);
const isInstructionName = (name) => name.length <= 255 && INSTRUCTION_FILE.test(name);
function readInstructionFile(file, opts, label = "") {
  const path = join(opts.folder, "instructions", ...file.split("/"));
  try {
    const verified = opts.trusted ? null : resolveVerifiedFlowFile(path, { rootDir: opts.rootDir, create: false, strictGroupWrite: opts.strictGroupWrite });
    if (!opts.trusted && verified === null) throw new FlowValidationError("does not exist");
    const bytes = readBoundedFlowBytes(verified?.file ?? path, MAX_INSTRUCTION_BYTES);
    if (verified !== null) assertVerifiedParentUnchanged(path, verified, { rootDir: opts.rootDir, strictGroupWrite: opts.strictGroupWrite });
    if (bytes === null) throw new FlowValidationError("does not exist");
    const text = UTF8_DECODER.decode(bytes);
    if (!/\S/.test(text)) throw new FlowValidationError("holds no text");
    return { file, path, text, sha256: createHash("sha256").update(bytes).digest("hex") };
  } catch (e) {
    if (e instanceof FlowValidationError || e instanceof TypeError || UNUSABLE_FILE.has(String(e.code))) {
      throw new FlowValidationError(`${label}instruction file ${file}: ${e.message}`);
    }
    throw e;
  }
}
function loadFlowTemplate(file, opts = {}) {
  const strictGroupWrite = opts.layer === "user";
  const verified = resolveVerifiedFlowFile(file, { rootDir: opts.rootDir, create: false, strictGroupWrite });
  if (verified === null) throw new FlowValidationError(`${file}: does not exist`);
  const rawBytes = readBoundedFlowBytes(verified.file);
  assertVerifiedParentUnchanged(file, verified, { rootDir: opts.rootDir, strictGroupWrite });
  if (rawBytes === null) throw new FlowValidationError(`${file}: does not exist`);
  let parsed;
  try {
    parsed = JSON.parse(UTF8_DECODER.decode(rawBytes));
  } catch (e) {
    throw new FlowValidationError(`${file}: invalid JSON (${e.message})`);
  }
  const template = validateFlowTemplate(parsed, opts);
  const canonicalJson = canonicalFlowJson(template);
  return { template, planHash: planHashOf(template), canonicalJson };
}
function previewFlowTemplate(raw, opts = {}) {
  const template = validateFlowTemplate(raw, opts);
  formatFlowForDisk(template);
  const nextPlanHash = planHashOf(template);
  let previous = null;
  let previousPlanHash = null;
  if (opts.file !== void 0) {
    const strictGroupWrite = opts.layer === "user";
    const verified = resolveVerifiedFlowFile(opts.file, { rootDir: opts.rootDir, create: false, strictGroupWrite });
    if (verified !== null) {
      const existingBytes = readBoundedFlowBytes(verified.file);
      assertVerifiedParentUnchanged(opts.file, verified, { rootDir: opts.rootDir, strictGroupWrite });
      if (existingBytes !== null) {
        const existing = inspectExistingFlow(existingBytes);
        previous = existing.template;
        previousPlanHash = existing.planHash;
      }
    }
  }
  const prevMap = new Map((previous?.steps ?? []).map((s) => [s.id, JSON.stringify(canonicalValue(s))]));
  const nextMap = new Map(template.steps.map((s) => [s.id, JSON.stringify(canonicalValue(s))]));
  const stepsAdded = [...nextMap.keys()].filter((id) => !prevMap.has(id));
  const stepsRemoved = [...prevMap.keys()].filter((id) => !nextMap.has(id));
  const stepsChanged = [...nextMap.entries()].filter(([id, val]) => prevMap.has(id) && prevMap.get(id) !== val).map(([id]) => id);
  return {
    template,
    previousPlanHash,
    nextPlanHash,
    changed: previous === null || previousPlanHash !== nextPlanHash,
    stepsAdded,
    stepsRemoved,
    stepsChanged
  };
}
function saveFlowTemplate(file, raw, opts) {
  if (opts.layer === "builtin") {
    throw new FlowValidationError("builtin flow templates are read-only and cannot be saved");
  }
  const template = validateFlowTemplate(raw, opts);
  if (template.id.startsWith("builtin/")) {
    throw new FlowValidationError("builtin flow templates are read-only and cannot be saved");
  }
  const formatted = formatFlowForDisk(template);
  const nextPlanHash = planHashOf(template);
  const strictGroupWrite = opts.layer === "user";
  const verified = resolveVerifiedFlowFile(file, { rootDir: opts.rootDir, create: true, strictGroupWrite });
  return withLock(`${verified.file}.lock`, () => {
    assertVerifiedParentUnchanged(file, verified, { rootDir: opts.rootDir, strictGroupWrite });
    const existingBytes = readBoundedFlowBytes(verified.file);
    const currentPlanHash = existingBytes === null ? null : inspectExistingFlow(existingBytes).planHash;
    if (opts.expectedPlanHash !== currentPlanHash) {
      throw new FlowPlanHashMismatchError(opts.expectedPlanHash, currentPlanHash);
    }
    const tmp = `${verified.file}.${process.pid}.${randomUUID()}.tmp`;
    let tmpCreated = false;
    let renamed = false;
    try {
      const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW | NONBLOCK, 384);
      tmpCreated = true;
      try {
        const tmpStat = fstatSync(fd);
        if (!tmpStat.isFile() || tmpStat.dev !== verified.dev) {
          throw new FlowValidationError(`${tmp}: unexpected temporary file target`);
        }
        writeFileSync(fd, formatted);
      } finally {
        closeSync(fd);
      }
      assertVerifiedParentUnchanged(file, verified, { rootDir: opts.rootDir, strictGroupWrite });
      renameSync(tmp, verified.file);
      renamed = true;
    } finally {
      if (tmpCreated && !renamed) rmSync(tmp, { force: true });
    }
    return { file: verified.file, template, previousPlanHash: currentPlanHash, planHash: nextPlanHash };
  }, opts.lockWaitMs ?? DEFAULT_FLOW_LOCK_WAIT_MS);
}
function deleteFlowTemplate(file, opts) {
  const strictGroupWrite = opts.layer === "user";
  const verified = resolveVerifiedFlowFile(file, { rootDir: opts.rootDir, create: false, strictGroupWrite });
  if (verified === null) throw new FlowPlanHashMismatchError(opts.expectedPlanHash, null);
  return withLock(`${verified.file}.lock`, () => {
    assertVerifiedParentUnchanged(file, verified, { rootDir: opts.rootDir, strictGroupWrite });
    const existingBytes = readBoundedFlowBytes(verified.file);
    if (existingBytes === null) throw new FlowPlanHashMismatchError(opts.expectedPlanHash, null);
    const existing = inspectExistingFlow(existingBytes);
    if (existing.template?.id.startsWith("builtin/")) {
      throw new FlowValidationError("builtin flow templates are read-only and cannot be deleted");
    }
    if (existing.planHash !== opts.expectedPlanHash) throw new FlowPlanHashMismatchError(opts.expectedPlanHash, existing.planHash);
    assertVerifiedParentUnchanged(file, verified, { rootDir: opts.rootDir, strictGroupWrite });
    unlinkSync(verified.file);
    return { file: verified.file, deletedPlanHash: existing.planHash };
  }, opts.lockWaitMs ?? DEFAULT_FLOW_LOCK_WAIT_MS);
}
const POINT_STEP_KINDS = ["run", "container", "ext"];
const MAX_STEPS = 5;
const EVERY = ["user", "owner", "local", "project"];
const OWNERS = ["user", "owner", "local"];
const POINTS = {
  "ready.before": { runner: "the watcher, before a ready issue's worker starts", kinds: { run: OWNERS, ext: EVERY }, effects: "a hold", timeout: 30, fails: "closed" },
  "gate.before": { runner: "gate.mjs, before the gate command", kinds: { run: EVERY }, effects: "a failed gate; files it rewrites are named to be committed", timeout: 300, fails: "closed" },
  "review.before": { runner: "review.mjs, before the reviewers", kinds: { run: EVERY, ext: EVERY }, effects: "context for the reviewers", timeout: 300, fails: "open, closed at critical" },
  "review.findings": { runner: "review.mjs findings, after the reviewers", kinds: { run: EVERY, ext: EVERY }, effects: "raised finding severities", timeout: 300, fails: "open, closed at critical" },
  "pr.before": { runner: "gate.mjs, after the gate passed", kinds: { run: EVERY, ext: EVERY }, effects: "a failed gate, so the session opens no pull request", timeout: 300, fails: "closed" },
  "followUp.redCi": { runner: "the watcher, before a follow-up on red checks starts", kinds: { run: OWNERS, ext: EVERY }, effects: "context for the follow-up", timeout: 30, fails: "open" },
  "followUp.conflict": { runner: "the watcher, in the dev container of a conflict in generated files only", kinds: { container: ["project"] }, effects: "regenerated generated files, pushed once its gate passes", timeout: 1800, fails: "open" },
  "merge.before": { runner: "the watcher, after the built-in merge checks", kinds: { run: OWNERS, ext: EVERY }, effects: "a hold", timeout: 30, fails: "closed, atNever per step" }
};
const POINT_NAMES = Object.keys(POINTS);
const AT_NEVER = ["hold", "merge"];
export {
  AT_NEVER,
  BATCH_LABEL,
  BATCH_RISKS,
  BRANCH_SUCCESS_OUTCOMES,
  BUILTIN_TEMPLATES,
  CHAIN_GO_ON,
  DEFAULT_FLOW_LOCK_WAIT_MS,
  FLOW,
  FLOW_RANGES,
  FlowAccessError,
  FlowPlanHashMismatchError,
  FlowValidationError,
  GATE_FIELDS,
  GATE_KINDS,
  MAX_FLOW_BYTES,
  MAX_STEPS,
  MODEL_ROLES,
  MONITOR_ROLES,
  POINTS,
  POINT_NAMES,
  POINT_STEP_KINDS,
  PROGRAM,
  RECHECKS,
  RISKS,
  RUN_VARIABLES,
  STATIC_SCRIPTS,
  STATIC_SCRIPT_IDS,
  STEP_ID,
  STEP_KINDS,
  STEP_ROLES,
  STEP_VARIABLE_FIELDS,
  TEMPLATE_ID,
  TERMINAL_OUTCOMES,
  TRANSITION_OUTCOMES,
  WRITE_ACCESS_MODES,
  canonicalFlowJson,
  canonicalValue,
  deleteFlowTemplate,
  effectiveGateFor,
  exitsOf,
  fillPlaceholders,
  instructionFilesOf,
  isAgentStep,
  isInstructionName,
  issueRisk,
  loadFlowTemplate,
  looser,
  maxConcurrentWorkers,
  namedOutputs,
  nextStep,
  planHashOf,
  previewFlowTemplate,
  readInstructionFile,
  readInstructionFiles,
  resolveStaticScript,
  saveFlowTemplate,
  skipsReview,
  stepAt,
  templateAt,
  validateChain,
  validateFlowTemplate,
  variableOf,
  verifyPlaceholders,
  verifyTightenOnly,
  verifyWriteDominance
};
