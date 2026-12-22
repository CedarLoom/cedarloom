import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { originRepo, resolveConfig } from "../core/config.mjs";
import { loadChainById, loadFlowById } from "../core/flows.mjs";
import { listRuns, TRIGGER_NAME } from "../core/journal.mjs";
import { nextDue } from "../core/schedule-time.mjs";
import { hosted, standalone } from "../core/registry.mjs";
import { TRIGGER_EVENTS, TRIGGER_KINDS } from "../core/trigger-events.mjs";
import { DEFAULT_TRIGGERS, eventSupport, LABEL_TRIGGERS, inActiveHours, validateTrigger, withinRunWindow } from "../core/triggers.mjs";
import { mergesSince } from "./schedules.mjs";
import { help } from "../core/help.mjs";
import { escaped, printableJson } from "../core/policy.mjs";
import { readyHold } from "./start-points.mjs";
import { dropUnstarted, startTriggered, triggerCursor } from "./trigger-state.mjs";
import { cloneOf, watchEntries } from "./common.mjs";
import { newFlowRunId, startFlowRun } from "./flow-runner.mjs";
import { flowHooks } from "./issues.mjs";
import { backedOff, countFrom, failedRow, runsEnded } from "./trigger-runner.mjs";
const USAGE = "usage: node watcher/triggers-cli.mjs list|events [--json] | preview <file|-> [--json] | show|test|run <name> [--json]";
class BadInput extends Error {
}
const shownFlow = (r) => r.flowName === null ? r.flow : `${r.flowName} (${r.flow})`;
function layerOf(sources, name) {
  const found = sources[`flow.triggers.${name}`];
  return found === "owner" || found === "local" || found === "project" || found === "default" ? found : "user";
}
function cleanFilter(filter) {
  return filter === void 0 ? null : Object.fromEntries(Object.entries(filter).map(([key, names]) => [key, [...names]]));
}
const PREVIEW_DAYS = 7;
function preview(source, repo, providers, now) {
  let draft;
  try {
    draft = JSON.parse(readFileSync(source === "-" ? 0 : source, "utf8"));
  } catch (e) {
    throw new BadInput(`${source === "-" ? "stdin" : source}: ${e instanceof SyntaxError ? "not JSON" : e.message}`);
  }
  const errors = validateTrigger(draft, "draft", providers);
  if (errors.length > 0) throw new BadInput(errors.join("\n"));
  const spec = draft;
  const { capability, state } = TRIGGER_EVENTS[spec.trigger];
  if (capability === "clock") {
    return { repo, trigger: spec.trigger, state, since: null, matches: [], nextDue: new Date(nextDue(spec.at ?? "", spec.timezone, now.getTime())).toISOString(), mergesLeft: null };
  }
  if (spec.trigger === "merges") return { repo, trigger: spec.trigger, state, since: null, matches: [], nextDue: null, mergesLeft: spec.count ?? null };
  if (repo === null) throw new Error("no repository found here; run inside a git repository clone");
  const since = new Date(now.getTime() - PREVIEW_DAYS * 864e5).toISOString();
  const matches = spec.trigger === "run.ended" ? runsEnded(repo, "draft", spec.filter ?? {}, since).matches : hosted(providers, standalone())[capability].triggerEvents(repo, spec.trigger, spec.filter ?? {}, since);
  return { repo, trigger: spec.trigger, state, since: state ? null : since, matches, nextDue: null, mergesLeft: null };
}
function buildRows(env, now) {
  const repo = originRepo(process.cwd()) ?? null;
  const cfg = resolveConfig({ project: process.cwd(), ...repo !== null ? { repo } : {}, env });
  const providers = { issues: cfg.providers.issues, repository: cfg.providers.repository };
  const names = /* @__PURE__ */ new Map();
  const flowName = (id) => {
    if (!names.has(id)) {
      try {
        names.set(id, loadChainById(id, { project: null, env })?.chain.name ?? loadFlowById(id, { project: null, owner: true, env }).template.name);
      } catch {
        names.set(id, null);
      }
    }
    return names.get(id) ?? null;
  };
  let branch;
  const history = () => {
    if (branch === void 0) {
      try {
        branch = repo === null ? null : hosted(providers, standalone()).repository.defaultBranch(repo, [])?.head ?? null;
      } catch {
        branch = null;
      }
    }
    return branch;
  };
  const mergesLeft = (name, spec, cursor) => {
    if (spec.trigger !== "merges" || spec.count === void 0) return null;
    if (cursor === null) return spec.count;
    const head = history();
    if (head === null) return null;
    const from = countFrom(repo, name, cursor, head.history);
    if (head.history.length >= 100 && !head.history.some((c) => c.oid === from)) return 0;
    return Math.max(0, spec.count - mergesSince(head.history, from));
  };
  const rows = Object.entries(cfg.flow.triggers).sort(([a], [b]) => a.localeCompare(b)).map(([name, spec]) => {
    const support = eventSupport(spec, providers);
    const cursor = repo === null ? null : triggerCursor(repo, name, spec.trigger, { env });
    return {
      name,
      layer: layerOf(cfg.sources, name),
      builtin: DEFAULT_TRIGGERS.includes(name),
      enabled: spec.enabled,
      supported: support.supported,
      unsupportedReason: support.reason,
      cursor,
      trigger: spec.trigger,
      flow: spec.flow,
      flowName: flowName(spec.flow),
      step: spec.step ?? null,
      at: spec.at ?? null,
      count: spec.count ?? null,
      filter: cleanFilter(spec.filter),
      activeHours: spec.activeHours ?? null,
      timezone: spec.timezone ?? null,
      maxRunsPerWindow: spec.maxRunsPerWindow ?? null,
      models: spec.models ?? null,
      precheck: spec.precheck ?? null,
      // The poll fires the first time after the cursor, at its first read once that time came: a past one is due now.
      nextDue: spec.at === void 0 ? null : new Date(nextDue(spec.at, spec.timezone, Math.min(Date.parse(cursor ?? "") || now.getTime(), now.getTime()))).toISOString(),
      mergesLeft: mergesLeft(name, spec, cursor)
    };
  });
  return { repo, cfg, rows };
}
function recentStartsOf(repo, name, env) {
  if (repo === null) return [];
  const lower = repo.toLowerCase();
  const { runs } = listRuns({ env });
  const dates = [];
  for (const run of runs) {
    if (run.trigger === name && run.repo?.toLowerCase() === lower && run.startedAt !== null) {
      const d = new Date(run.startedAt);
      if (!Number.isNaN(d.getTime())) dates.push(d);
    }
  }
  return dates;
}
function parse(argv) {
  let values;
  let positionals;
  try {
    ({ values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { json: { type: "boolean", default: false } } }));
  } catch {
    throw new BadInput(USAGE);
  }
  const [sub = "", name, ...extra] = positionals;
  if (extra.length > 0) throw new BadInput(USAGE);
  if (sub === "list" || sub === "events") {
    if (name !== void 0) throw new BadInput(USAGE);
    return { sub, name: void 0, json: values.json === true };
  }
  if (sub === "preview") {
    if (name === void 0) throw new BadInput(USAGE);
    return { sub, name, json: values.json === true };
  }
  if (sub === "show" || sub === "test" || sub === "run") {
    if (name === void 0 || !TRIGGER_NAME.test(name)) throw new BadInput(`${USAGE}
trigger name must be 2 to 64 lowercase letters, digits and -`);
    return { sub, name, json: values.json === true };
  }
  throw new BadInput(USAGE);
}
function main(argv = process.argv.slice(2), env = process.env) {
  if (help(import.meta.url, argv)) return;
  const { sub, name, json } = parse(argv);
  const emit = (payload2, lines) => console.log(json ? printableJson(payload2) : lines.map((l) => escaped(l)).join("\n"));
  const now = /* @__PURE__ */ new Date();
  const { repo, cfg, rows } = buildRows(env, now);
  if (sub === "events") {
    const providers = { issues: cfg.providers.issues, repository: cfg.providers.repository };
    const events = TRIGGER_KINDS.map((name2) => {
      const { category, capability, state, description, filter } = TRIGGER_EVENTS[name2];
      const support = eventSupport({ trigger: name2 }, providers);
      return { name: name2, category, capability, state, description, filter: filter.map((f) => ({ ...f })), supported: support.supported, unsupportedReason: support.reason };
    });
    emit({ repo, providers, events }, events.map((e) => `${e.name} (${e.category}): ${e.description}${e.supported ? "" : ` [${e.unsupportedReason ?? "unsupported"}]`}`));
    return;
  }
  if (sub === "preview") {
    const found = preview(name ?? "-", repo, { issues: cfg.providers.issues, repository: cfg.providers.repository }, now);
    const head = found.nextDue !== null ? `${found.trigger}: next at ${found.nextDue}` : found.mergesLeft !== null ? `${found.trigger}: fires after ${found.mergesLeft} merges` : `${found.trigger}: ${found.matches.length} ${found.state ? "match now" : `since ${found.since ?? ""}`}`;
    emit(found, [head, ...found.matches.map((m) => `${m.at} ${m.subject.kind} ${m.subject.number ?? ""} ${m.subject.title ?? ""} ${m.subject.url}`.replace(/ +/g, " "))]);
    return;
  }
  if (sub === "list") {
    const lines = rows.length === 0 ? ["no flow triggers configured"] : rows.map((r) => `${r.name} (${r.layer}): ${r.enabled ? "enabled" : "disabled"}, ${r.trigger}${r.supported ? "" : " [unsupported]"} -> ${shownFlow(r)}${r.step ? `:${r.step}` : ""}${r.cursor ? ` cursor=${r.cursor}` : ""}${r.nextDue ? ` next=${r.nextDue}` : ""}${r.mergesLeft !== null ? ` merges-left=${r.mergesLeft}` : ""}`);
    emit({ repo, triggers: rows }, lines);
    return;
  }
  const row = rows.find((r) => r.name === name);
  const spec = name === void 0 ? void 0 : cfg.flow.triggers[name];
  if (row === void 0 || spec === void 0 || name === void 0) {
    throw new Error(`trigger ${name ?? "(none)"}: not found`);
  }
  if (sub === "show") {
    emit(row, [`${row.name} (${row.layer}): ${row.enabled ? "enabled" : "disabled"}, ${row.trigger} -> ${shownFlow(row)}`]);
    return;
  }
  if (sub === "test") {
    const reasons = [];
    if (repo === null) reasons.push("no repository");
    if (!row.enabled) reasons.push("disabled");
    if (!row.supported && row.unsupportedReason !== null) reasons.push(row.unsupportedReason);
    if (!inActiveHours(spec, now)) reasons.push(`outside activeHours ${spec.activeHours ?? ""}`);
    if (!withinRunWindow(spec, recentStartsOf(repo, name, env), now)) reasons.push("maxRunsPerWindow reached");
    const backoff = repo !== null && spec.trigger === "schedule" && row.nextDue !== null ? backedOff(spec, row.nextDue, failedRow(repo, name, listRuns({ env }).runs)) : null;
    if (backoff !== null) reasons.push(backoff);
    const wouldRun = reasons.length === 0;
    const payload2 = {
      name: row.name,
      repo,
      dryRun: true,
      wouldRun,
      reasons,
      readyChecks: cfg.flow.points.ready.before.length,
      trigger: row.trigger,
      flow: row.flow,
      step: row.step,
      cursor: row.cursor,
      supported: row.supported,
      enabled: row.enabled
    };
    emit(payload2, [`${row.name}: ${wouldRun ? "would run" : `blocked (${reasons.join("; ")})`}`]);
    return;
  }
  if (repo === null) throw new Error(`trigger ${name}: no repository found here; run inside a git repository clone`);
  if (LABEL_TRIGGERS.includes(name)) throw new Error(`trigger ${name}: a label trigger; the watcher's read of labelled issues starts it for each labelled issue`);
  if (!row.enabled) throw new Error(`trigger ${name}: disabled`);
  if (!row.supported) throw new Error(`trigger ${name}: ${row.unsupportedReason ?? "event not supported"}`);
  const runId = newFlowRunId();
  const hold = readyHold(cfg.flow.points.ready.before, {
    repo,
    issue: null,
    title: name,
    labels: spec.filter?.labels ?? [],
    risk: "elevated",
    branch: `cedarloom/${runId}`
  });
  if (hold !== null) throw new Error(`trigger ${name}: held by ${hold}`);
  const at = now.toISOString();
  const dedupKey = `manual:${runId}`;
  const cursor = row.cursor;
  const clone = cloneOf(repo, watchEntries(cfg.watch).get(repo.toLowerCase())?.[1]);
  const base = hosted({ issues: cfg.providers.issues, repository: cfg.providers.repository }, standalone()).repository.repository(repo).defaultBranch;
  let started;
  try {
    started = startTriggered(
      { repo, trigger: name, event: spec.trigger, dedupKey, runId },
      (id) => {
        startFlowRun({ repo, clone, base, branch: `cedarloom/${id}`, issue: null, body: "", risk: "elevated", labels: [], taskKeys: [], template: spec.flow, ...spec.models === void 0 ? {} : { models: { build: { candidates: spec.models, from: "trigger", by: name, asked: [] } } }, ...spec.step === void 0 ? {} : { step: spec.step }, sandbox: cfg.sandbox, files: [], config: cfg, runId: id, trigger: { name, dedupKey } }, flowHooks);
      },
      { env, at }
    );
  } catch (e) {
    try {
      dropUnstarted(repo, name, dedupKey, { env });
    } catch (f) {
      throw new Error(`${e.message}; its key ${dedupKey} was not dropped: ${f.message}`);
    }
    throw e;
  }
  const payload = {
    name,
    repo,
    started: started.started,
    runId: started.runId,
    flow: spec.flow,
    step: spec.step ?? null,
    cursor
  };
  emit(payload, [`${name}: ${started.started ? "started" : "already started"} run ${started.runId}`]);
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
  } catch (e) {
    console.error(escaped(e instanceof Error ? e.message : String(e)));
    process.exitCode = e instanceof BadInput ? 2 : 1;
  }
}
