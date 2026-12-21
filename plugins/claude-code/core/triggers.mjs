import { PROGRAM, STEP_ID, TEMPLATE_ID } from "./flow.mjs";
import { TRIGGER_NAME } from "./journal.mjs";
import { supportsEvent } from "./registry.mjs";
import { FILTER_KEYS, TRIGGER_EVENTS, TRIGGER_KINDS } from "./trigger-events.mjs";
import { isTimezone, SCHEDULE_AT, SCHEDULE_AT_RULE, sooner, wallClock } from "./schedule-time.mjs";
import { HOURS, inHours } from "./grade.mjs";
const FIELDS = ["enabled", "trigger", "at", "count", "filter", "flow", "step", "activeHours", "timezone", "maxRunsPerWindow", "models", "precheck"];
const REQUIRED = ["enabled", "trigger", "flow"];
const FILTER_NAME = /^[^\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}](?:(?:[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|\u200d){0,253}[^\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}])?$/u;
const MAX_FILTER = 50;
const RANGE = { runs: [1, 100], minutes: [1, 10080] };
const COUNT = [1, 100];
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isWhole = (v, [min, max]) => Number.isInteger(v) && v >= min && v <= max;
const bare = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith("//")).map(([k, v]) => [k, isObject(v) ? bare(v) : v]));
const unknownKeys = (value, path, allowed) => Object.keys(value).filter((k) => !allowed.includes(k)).map((k) => `${path}.${JSON.stringify(k)}: unknown key, expected one of ${allowed.join(", ")}`);
function fieldErrors(entry, path) {
  const found = unknownKeys(entry, path, FIELDS);
  const { enabled, trigger, at, count, filter, flow, step, activeHours, timezone, maxRunsPerWindow, models, precheck } = entry;
  if (enabled !== void 0 && typeof enabled !== "boolean") found.push(`${path}.enabled: must be true or false`);
  if (trigger !== void 0 && !TRIGGER_KINDS.includes(trigger)) found.push(`${path}.trigger: must be one of ${TRIGGER_KINDS.join(", ")}`);
  if (at !== void 0 && !(typeof at === "string" && SCHEDULE_AT.test(at))) found.push(`${path}.at: ${SCHEDULE_AT_RULE}`);
  if (models !== void 0 && !(Array.isArray(models) && models.length > 0 && models.every((m) => isObject(m) && typeof m["agent"] === "string" && typeof m["model"] === "string"))) found.push(`${path}.models: must be a non-empty list of candidates { agent, model, effort }`);
  if (precheck !== void 0 && !(Array.isArray(precheck) && precheck.length >= 1 && precheck.length <= MAX_FILTER && PROGRAM.test(String(precheck[0])) && precheck.every((a) => typeof a === "string" && a.length <= 1e3 && !a.includes("\0")))) found.push(`${path}.precheck: must be a program on PATH and its arguments, as ["<program>", "<argument>", ...], at most ${MAX_FILTER} strings`);
  if (count !== void 0 && !isWhole(count, COUNT)) found.push(`${path}.count: must be a whole number from ${COUNT[0]} to ${COUNT[1]}`);
  if (timezone !== void 0 && !isTimezone(timezone)) found.push(`${path}.timezone: must be a time zone name the runtime knows, as "Europe/Berlin" or "UTC"`);
  if (filter !== void 0) {
    if (!isObject(filter)) found.push(`${path}.filter: must be an object`);
    else {
      found.push(...unknownKeys(filter, `${path}.filter`, FILTER_KEYS));
      for (const key of FILTER_KEYS) {
        const names = filter[key];
        if (names === void 0) continue;
        if (!Array.isArray(names) || names.length < 1 || names.length > MAX_FILTER || !names.every((n) => typeof n === "string" && FILTER_NAME.test(n)) || new Set(names).size !== names.length) {
          found.push(`${path}.filter.${key}: must be a list of 1 to ${MAX_FILTER} different names, each 1 to 255 characters without a control or format character (but a zero-width joiner inside it) or a space at either end`);
        }
      }
    }
  }
  if (flow !== void 0 && !(typeof flow === "string" && TEMPLATE_ID.test(flow))) found.push(`${path}.flow: must be a flow id, as builtin/build`);
  if (step !== void 0 && !(typeof step === "string" && STEP_ID.test(step))) found.push(`${path}.step: must be a step id`);
  if (activeHours !== void 0 && !(typeof activeHours === "string" && HOURS.test(activeHours) && activeHours.slice(0, 5) !== activeHours.slice(6))) {
    found.push(`${path}.activeHours: must be a window of time as HH:MM-HH:MM, its start and end different`);
  }
  if (maxRunsPerWindow !== void 0) {
    if (!isObject(maxRunsPerWindow)) found.push(`${path}.maxRunsPerWindow: must be an object`);
    else {
      found.push(...unknownKeys(maxRunsPerWindow, `${path}.maxRunsPerWindow`, Object.keys(RANGE)));
      for (const [key, range] of Object.entries(RANGE)) {
        if (!isWhole(maxRunsPerWindow[key], range)) found.push(`${path}.maxRunsPerWindow.${key}: must be a whole number from ${range[0]} to ${range[1]}`);
      }
    }
  }
  return found;
}
function eventSupport(spec, providers) {
  const { capability } = TRIGGER_EVENTS[spec.trigger];
  if (capability === "clock" || capability === "watcher") return { supported: true, reason: null };
  if (supportsEvent(capability, providers[capability], spec.trigger)) return { supported: true, reason: null };
  return { supported: false, reason: `the ${capability} provider ${providers[capability]} does not report ${spec.trigger}` };
}
function triggerShapeErrors(spec, path) {
  if (!isObject(spec)) return [`${path}: must be an object`];
  const found = fieldErrors(spec, path);
  for (const key of REQUIRED) if (spec[key] === void 0) found.push(`${path}.${key}: required`);
  if (found.length) return found;
  const { trigger, at, count, filter } = spec;
  const event = TRIGGER_EVENTS[trigger];
  if (event.capability === "clock" && at === void 0) found.push(`${path}.at: required for a trigger on ${trigger}`);
  if (event.capability !== "clock" && at !== void 0) found.push(`${path}.at: only for a schedule trigger`);
  if (trigger === "merges" && count === void 0) found.push(`${path}.count: required for a trigger on merges`);
  if (trigger !== "merges" && count !== void 0) found.push(`${path}.count: only for a merges trigger`);
  const declared = event.filter.map((f) => f.key);
  for (const key of Object.keys(filter ?? {})) {
    if (!declared.includes(key)) found.push(`${path}.filter.${key}: a trigger on ${trigger} takes ${declared.length ? `only ${declared.join(", ")}` : "no filter"}`);
  }
  const fields = event.filter;
  for (const field of fields) {
    const names = filter?.[field.key];
    if (names === void 0) {
      if (field.required) found.push(`${path}.filter.${field.key}: required for a trigger on ${trigger}`);
      continue;
    }
    if (field.values === "query" && names.length !== 1) found.push(`${path}.filter.${field.key}: must hold one query`);
    const { options } = field;
    if (options !== void 0 && names.some((n) => !options.includes(n))) found.push(`${path}.filter.${field.key}: must name only ${options.join(", ")}`);
  }
  return found;
}
function validateTrigger(spec, path, providers) {
  const found = triggerShapeErrors(spec, path);
  if (found.length) return found;
  const support = eventSupport(spec, providers);
  if (!support.supported && support.reason !== null) found.push(`${path}.trigger: ${support.reason}`);
  return found;
}
function within(inner, outer) {
  for (let m = 0; m < 1440; m++) {
    const at = new Date(2e3, 0, 1, 0, m);
    if (inHours(inner, at) && !inHours(outer, at)) return false;
  }
  return true;
}
function widening(prior, given, path) {
  const found = [];
  if (given.enabled === true) found.push(`${path}.enabled: a project config may only switch a trigger off; switch it on in the user or local config`);
  for (const key of ["trigger", "flow", "step", "timezone"]) {
    if (given[key] !== void 0 && given[key] !== prior[key]) found.push(`${path}.${key}: a project config may not change it; set it in the user or local config`);
  }
  if (given.models !== void 0) found.push(`${path}.models: a project config may not set it, as its runs spend this machine's usage; set it in the user or local config`);
  if (given.at !== void 0 && prior.at === void 0) found.push(`${path}.at: only for a schedule trigger`);
  else if (given.at !== void 0 && prior.at !== void 0 && sooner(given.at, prior.at)) found.push(`${path}.at: ${given.at} is earlier or more often than ${prior.at} from the layers before it; a project config may only name a later or rarer time`);
  if (given.count !== void 0 && prior.count === void 0) found.push(`${path}.count: only for a merges trigger`);
  else if (given.count !== void 0 && prior.count !== void 0 && given.count < prior.count) found.push(`${path}.count: ${given.count} is lower than ${prior.count} from the layers before it; a project config may only raise it`);
  for (const key of FILTER_KEYS) {
    const names = given.filter?.[key], before2 = prior.filter?.[key];
    if (names && before2 && !names.every((n) => before2.includes(n))) found.push(`${path}.filter.${key}: a project config may only drop names from the list the layers before it give`);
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
        const shipped = DEFAULT_TRIGGERS.join(", "), now = name === "ready" ? " ready is now build." : "";
        errors.push(...missing.map((key) => `${at}.${key}: required for a new trigger; no shipped trigger is named ${name} (${shipped}).${now}`));
        continue;
      }
      triggers[name] = structuredClone(given);
      continue;
    }
    if (layer === "project") {
      const wider = widening(prior, given, at);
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
const LABEL_TRIGGERS = ["build", "shape"];
const RUN_TRIGGERS = { maintain: "builtin/maintain", backlog: "builtin/backlog" };
const runPair = (name) => {
  const base = name.replace(/-merges$/, "");
  return Object.hasOwn(RUN_TRIGGERS, base) ? base : null;
};
const RUN_TIMES = { maintain: "Mon 04:00", backlog: "Thu 04:00" };
const RUN_MERGES = 25;
const DEFAULT_TRIGGERS = [...LABEL_TRIGGERS, "maintain", "backlog", "maintain-merges", "backlog-merges"];
const LABEL_FIELDS = ["enabled", "activeHours"];
const RUN_FIELDS = ["enabled", "activeHours", "timezone", "maxRunsPerWindow", "models", "precheck"];
const BOUND = { trigger: "is its own", filter: "comes from labels.ready or labels.shape", flow: "is its own, or flow.default for build", step: "is the flow's entry", maxRunsPerWindow: "is the worker cap and limits'" };
function defaultTriggers(labels, flow) {
  const runs = Object.entries(RUN_TRIGGERS).flatMap(([name, template]) => [
    [name, { enabled: true, trigger: "schedule", at: RUN_TIMES[name], flow: template }],
    [`${name}-merges`, { enabled: true, trigger: "merges", count: RUN_MERGES, flow: template }]
  ]);
  return {
    build: { enabled: true, trigger: "issue.labeled", filter: { labels: [labels.ready] }, flow },
    shape: { enabled: true, trigger: "issue.labeled", filter: { labels: [labels.shape] }, flow: "builtin/shape" },
    ...Object.fromEntries(runs)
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
    const takes = label ? LABEL_FIELDS : [...RUN_FIELDS, name.endsWith("-merges") ? "count" : "at"];
    for (const key of Object.keys(entry).filter((k) => !takes.includes(k) && !k.startsWith("//"))) {
      const why = (label || key !== "filter" ? BOUND[key] : void 0) ?? (FIELDS.includes(key) ? "does not apply to it" : "is not a trigger field");
      found.push(`${path}.${name}.${key}: the default trigger ${name} takes only ${takes.join(", ")}; its ${key} ${why}`);
    }
  }
  return found;
}
function inActiveHours(spec, now) {
  if (spec.activeHours === void 0) return true;
  const { h, mi } = wallClock(now.getTime(), spec.timezone);
  return inHours(spec.activeHours, new Date(2e3, 0, 1, h, mi));
}
function withinRunWindow(spec, recent, now) {
  if (!spec.maxRunsPerWindow) return true;
  const end = now.getTime(), start = end - spec.maxRunsPerWindow.minutes * 6e4;
  return recent.filter((t) => t.getTime() > start && t.getTime() <= end).length < spec.maxRunsPerWindow.runs;
}
const TRIGGERS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  patternProperties: {
    "^//": {},
    [TRIGGER_NAME.source]: {
      type: "object",
      description: "Definition of one declarative flow trigger.",
      additionalProperties: false,
      patternProperties: { "^//": {} },
      properties: {
        enabled: { type: "boolean", description: "true switches the trigger on: the user, owner and local configs each override the ones before them; a project config may only switch it off." },
        trigger: { enum: [...TRIGGER_KINDS], description: "The event kind that fires this trigger." },
        at: { type: "string", pattern: SCHEDULE_AT.source, description: `Schedule time (${SCHEDULE_AT_RULE}), in timezone.` },
        count: { type: "integer", minimum: COUNT[0], maximum: COUNT[1], description: "For a merges trigger: how many merges to the default branch since the watcher last fired it fire it, bots' merges left out." },
        filter: {
          type: "object",
          additionalProperties: false,
          patternProperties: { "^//": {} },
          properties: Object.fromEntries(FILTER_KEYS.map((key) => [key, {
            type: "array",
            minItems: 1,
            maxItems: MAX_FILTER,
            uniqueItems: true,
            items: { type: "string", pattern: FILTER_NAME.source },
            description: `Names that narrow the events of ${TRIGGER_KINDS.filter((kind) => TRIGGER_EVENTS[kind].filter.some((f) => f.key === key)).join(", ")} (the event catalog).`
          }])),
          description: "Event filters: only the fields the event declares in the event catalog."
        },
        flow: { type: "string", pattern: TEMPLATE_ID.source, description: "The id of the flow to run, as builtin/build." },
        step: { type: "string", pattern: STEP_ID.source, description: "Optional step id to start at." },
        activeHours: { type: "string", pattern: HOURS.source, description: "Time window as HH:MM-HH:MM, in timezone." },
        timezone: { type: "string", description: "IANA time zone of at and activeHours, as Europe/Berlin; without it the watcher machine's local time." },
        maxRunsPerWindow: {
          type: "object",
          description: "Rate limit for how many runs this trigger may start within a rolling window.",
          additionalProperties: false,
          required: ["runs", "minutes"],
          properties: {
            runs: { type: "integer", minimum: RANGE.runs[0], maximum: RANGE.runs[1], description: "Maximum runs allowed in the window." },
            minutes: { type: "integer", minimum: RANGE.minutes[0], maximum: RANGE.minutes[1], description: "Rolling window length in minutes." }
          }
        },
        precheck: {
          type: "array",
          minItems: 1,
          maxItems: MAX_FILTER,
          prefixItems: [{ type: "string", pattern: PROGRAM.source, maxLength: 1e3 }],
          items: { type: "string", maxLength: 1e3 },
          description: "User config only: a program on PATH and its arguments the watcher runs in the repository's clone before a run starts. Exit 0 starts the run, exit 1 skips it, any other end starts it."
        },
        models: {
          type: "array",
          minItems: 1,
          description: "The candidates its runs' build steps run on, as a model override: each { agent, model, effort }, as models.build takes them.",
          items: { type: "object", required: ["agent", "model"], properties: { agent: { type: "string" }, model: { type: "string" }, effort: { type: "string" } }, additionalProperties: false }
        }
      }
    }
  },
  description: "Named declarative flow triggers, the default trigger build on and the others off, merged across the user, owner, local and project layers: the most specific of user, owner and local sets the switch, and the project config only narrows and switches off."
};
export {
  DEFAULT_TRIGGERS,
  LABEL_TRIGGERS,
  TRIGGERS_SCHEMA,
  defaultTriggerErrors,
  defaultTriggers,
  eventSupport,
  inActiveHours,
  mergeTriggers,
  runPair,
  triggerShapeErrors,
  validateTrigger,
  withinRunWindow
};
