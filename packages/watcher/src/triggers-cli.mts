// CLI backend for `cedarloom triggers list|events|preview|test|run` (enable/disable mutate config through cli/src/config-write.mts write()).
// Usage: node triggers-cli.mts list [--json]
//        node triggers-cli.mts events [--json]
//        node triggers-cli.mts preview <file|-> [--json]
//        node triggers-cli.mts test <name> [--json]
//        node triggers-cli.mts run <name> [--json]
//        node triggers-cli.mts show <name> [--json]
// Exit 0 ok, 1 unknown trigger, missing repo, unsupported event, a failed read or readyHold refusal, 2 bad input or an invalid draft.
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { originRepo, resolveConfig } from '@cedarloom/config/config';
import { loadChainById, loadFlowById } from '@cedarloom/flow/flows';
import { listRuns } from '@cedarloom/flow/journal';
import { TRIGGER_NAME } from '@cedarloom/shared/run-files';
import { nextDue } from '@cedarloom/shared/schedule-time';
import { hosted, standalone } from '@cedarloom/providers/registry';
import { type EventDeclaration, type EventMatch, TRIGGER_EVENTS, TRIGGER_KINDS, type TriggerEvent } from '@cedarloom/contracts/trigger-events';
import { DEFAULT_TRIGGERS, eventSupport, FIX_TRIGGERS, heldByMine, inActiveHours, inMode, NOT_MINE, READ_TRIGGERS, type TriggerLayer, type TriggerSpec, type TriggerState, triggerState, validateTrigger, withinRunWindow } from '@cedarloom/config/triggers';
import type { Candidate } from '@cedarloom/config/account-usage';
import { onlyMine } from '@cedarloom/shared/order';
import { mergesSince } from './schedules.mts';
import { help } from '@cedarloom/shared/help';
import { escaped, printableJson } from '@cedarloom/shared/child';
import { Failure, report } from '@cedarloom/shared/failure';
import { readyHold } from './start-points.mts';
import { dropUnstarted, startTriggered, triggerCursor } from './trigger-state.mts';
import { cloneOf, watchEntries } from './common.mts';
import { newFlowRunId } from './runs/facts.mts';
import { startFlowRun } from './runs/start.mts';
import { flowHooks } from './runs/ended.mts';
import { backedOff, countFrom, failedRow, runsEnded } from './trigger-runner.mts';

const USAGE = 'usage: node triggers-cli.mts list|events [--json] | preview <file|-> [--json] | show|test|run <name> [--json]';

class BadInput extends Error {}

// layer: the last layer that sets the trigger, default for a default trigger no layer changed; enabledLayer and flowLayer: the layer that
// decides its switch and its flow, a flow of default being flow.select's or flow.default's where the trigger starts a build or a fix; builtin: a default trigger; flowName: the
// flow's display name as a run loads the flow (a builtin or the user's), null when it does not load.
type TriggerRow = {
  name: string;
  layer: TriggerLayer | 'default';
  builtin: boolean;
  enabled: boolean;
  enabledLayer: TriggerState['onLayer'];
  // The repository's work mode where it alone keeps the trigger off, which enabledLayer leaves on; else null.
  workMode: TriggerState['mode'];
  flowLayer: TriggerState['flowLayer'];
  supported: boolean;
  unsupportedReason: string | null;
  cursor: string | null;
  trigger: TriggerSpec['trigger'];
  flow: string;
  flowName: string | null;
  step: string | null;
  at: string | null;
  count: number | null;
  filter: Record<string, string[]> | null;
  activeHours: string | null;
  waitHours: number | null;
  timezone: string | null;
  maxRunsPerWindow: { runs: number; minutes: number } | null;
  models: TriggerSpec['models'] | null;
  precheck: string[] | null;
  nextDue: string | null;
  // A merges trigger's merges to the default branch still to come before it fires, null for another or where the branch was not read.
  mergesLeft: number | null;
};

// A row's flow as text: its display name, then its id.
const shownFlow = (r: TriggerRow) => (r.flowName === null ? r.flow : `${r.flowName} (${r.flow})`);

function layerOf(sources: Record<string, string>, name: string): TriggerRow['layer'] {
  const found = sources[`flow.triggers.${name}`];
  return found === 'owner' || found === 'local' || found === 'project' || found === 'default' ? found : 'user';
}

function cleanFilter(filter: TriggerSpec['filter']): TriggerRow['filter'] {
  return filter === undefined ? null : Object.fromEntries(Object.entries(filter).map(([key, names]) => [key, [...names]]));
}

// The days back a preview looks for an event that happened, as a trigger switched on then would have seen it.
const PREVIEW_DAYS = 7;

// A draft trigger's matches, as a dry run that writes nothing: for a state event what holds now, for another what happened in the
// last PREVIEW_DAYS days, through the provider that reports it, or the run journal for run.ended; for a schedule no match but its next time,
// and for a merges trigger the merges it waits for, all of its count, as it counts from its first sight.
function preview(source: string, repo: string | null, providers: { issues: string; repository: string }, now: Date) {
  let draft: unknown;
  try { draft = JSON.parse(readFileSync(source === '-' ? 0 : source, 'utf8')); } catch (e) {
    throw new BadInput(`${source === '-' ? 'stdin' : source}: ${e instanceof SyntaxError ? 'not JSON' : (e as Error).message}`);
  }
  const errors = validateTrigger(draft, 'draft', providers);
  if (errors.length > 0) throw new BadInput(errors.join('\n'));
  const spec = draft as TriggerSpec;
  const { capability, state } = TRIGGER_EVENTS[spec.trigger];
  if (capability === 'clock') {
    return { repo, trigger: spec.trigger, state, since: null, matches: [] as EventMatch[], nextDue: new Date(nextDue(spec.at ?? '', spec.timezone, now.getTime())).toISOString(), mergesLeft: null };
  }
  if (spec.trigger === 'merges') return { repo, trigger: spec.trigger, state, since: null, matches: [] as EventMatch[], nextDue: null, mergesLeft: spec.count ?? null };
  if (repo === null) throw new Error('no repository found here; run inside a git repository clone');
  const since = new Date(now.getTime() - PREVIEW_DAYS * 86_400_000).toISOString();
  const matches = spec.trigger === 'run.ended' ? runsEnded(repo, 'draft', spec.filter ?? {}, since).matches : hosted(providers, standalone())[capability as 'issues' | 'repository'].triggerEvents(repo, spec.trigger as TriggerEvent, spec.filter ?? {}, since);
  return { repo, trigger: spec.trigger, state, since: state ? null : since, matches, nextDue: null, mergesLeft: null };
}

function buildRows(env: NodeJS.ProcessEnv, now: Date): {
  repo: string | null;
  cfg: ReturnType<typeof resolveConfig>;
  rows: TriggerRow[];
} {
  const repo = originRepo(process.cwd()) ?? null;
  const cfg = resolveConfig({ project: process.cwd(), ...(repo !== null ? { repo } : {}), env });
  const providers = { issues: cfg.providers.issues, repository: cfg.providers.repository };
  const names = new Map<string, string | null>();
  // A builtin, extension or user template, as a run loads it; a project template is the repository's and is not read here. A flow that does not
  // load leaves its trigger listed by id: the list shows the config as it is, a broken flow included.
  const flowName = (id: string) => {
    if (!names.has(id)) { try { names.set(id, loadChainById(id, { project: null, env })?.chain.name ?? loadFlowById(id, { project: null, owner: true, env }).template.name); } catch { names.set(id, null); } }
    return names.get(id) ?? null;
  };
  // The default branch's newest commits, read once for the merges triggers; null where the read fails.
  let branch: { oid: string; history: { oid: string; bot: boolean }[] } | null | undefined;
  const history = () => {
    if (branch === undefined) { try { branch = repo === null ? null : hosted(providers, standalone()).repository.defaultBranch(repo, [])?.head ?? null; } catch { branch = null; } }
    return branch;
  };
  // A trigger seen the first time counts from the head then: all of its count is left.
  const mergesLeft = (name: string, spec: TriggerSpec, cursor: string | null) => {
    if (spec.trigger !== 'merges' || spec.count === undefined) return null;
    if (cursor === null) return spec.count;
    const head = history();
    if (head === null) return null;
    // As the watcher counts: a cursor past a full page of commits is due.
    const from = countFrom(repo!, name, cursor, head.history);
    if (head.history.length >= 100 && !head.history.some((c) => c.oid === from)) return 0;
    return Math.max(0, spec.count - mergesSince(head.history, from));
  };
  const rows = Object.entries(cfg.flow.triggers)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, spec]): TriggerRow => {
      const support = eventSupport(spec, providers);
      const { on, onLayer, mode, flowLayer } = triggerState(cfg, name);
      const cursor = repo === null ? null : triggerCursor(repo, name, spec.trigger, { env });
      return {
        name,
        layer: layerOf(cfg.sources, name),
        builtin: (DEFAULT_TRIGGERS as readonly string[]).includes(name),
        enabled: on,
        enabledLayer: onLayer,
        workMode: mode,
        flowLayer,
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
        waitHours: spec.waitHours ?? null,
        timezone: spec.timezone ?? null,
        maxRunsPerWindow: spec.maxRunsPerWindow ?? null,
        models: spec.models ?? null,
        precheck: spec.precheck ?? null,
        // The poll fires the first time after the cursor, at its first read once that time came: a past one is due now.
        nextDue: spec.at === undefined ? null : new Date(nextDue(spec.at, spec.timezone, Math.min(Date.parse(cursor ?? '') || now.getTime(), now.getTime()))).toISOString(),
        mergesLeft: mergesLeft(name, spec, cursor),
      };
    });
  return { repo, cfg, rows };
}

function recentStartsOf(repo: string | null, name: string, env: NodeJS.ProcessEnv): Date[] {
  if (repo === null) return [];
  const lower = repo.toLowerCase();
  const { runs } = listRuns({ env });
  const dates: Date[] = [];
  for (const run of runs) {
    if (run.trigger === name && run.repo?.toLowerCase() === lower && run.startedAt !== null) {
      const d = new Date(run.startedAt);
      if (!Number.isNaN(d.getTime())) dates.push(d);
    }
  }
  return dates;
}

function parse(argv: string[]): { sub: string; name: string | undefined; json: boolean } {
  let values: { json?: boolean };
  let positionals: string[];
  try {
    ({ values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { json: { type: 'boolean', default: false } } }));
  } catch {
    throw new BadInput(USAGE);
  }
  const [sub = '', name, ...extra] = positionals;
  if (extra.length > 0) throw new BadInput(USAGE);
  if (sub === 'list' || sub === 'events') {
    if (name !== undefined) throw new BadInput(USAGE);
    return { sub, name: undefined, json: values.json === true };
  }
  if (sub === 'preview') {
    if (name === undefined) throw new BadInput(USAGE);
    return { sub, name, json: values.json === true };
  }
  if (sub === 'show' || sub === 'test' || sub === 'run') {
    if (name === undefined || !TRIGGER_NAME.test(name)) throw new BadInput(`${USAGE}\ntrigger name must be 2 to 64 lowercase letters, digits and -`);
    return { sub, name, json: values.json === true };
  }
  throw new BadInput(USAGE);
}

function main(argv = process.argv.slice(2), env = process.env): void {
  if (help(import.meta.url, argv)) return;
  const { sub, name, json } = parse(argv);
  const emit = (payload: unknown, lines: string[]) => console.log(json ? printableJson(payload) : lines.map((l) => escaped(l)).join('\n'));
  const now = new Date();
  const { repo, cfg, rows } = buildRows(env, now);

  if (sub === 'events') {
    // The events a trigger of your own may take, each with whether the providers the config here names report it.
    const providers = { issues: cfg.providers.issues, repository: cfg.providers.repository };
    const events = TRIGGER_KINDS.filter((name) => (TRIGGER_EVENTS[name] as EventDeclaration).shipped === undefined).map((name) => {
      const { category, capability, state, description, filter } = TRIGGER_EVENTS[name];
      const support = eventSupport({ trigger: name }, providers);
      return { name, category, capability, state, description, filter: filter.map((f) => ({ ...f })), supported: support.supported, unsupportedReason: support.reason };
    });
    emit({ repo, providers, events }, events.map((e) => `${e.name} (${e.category}): ${e.description}${e.supported ? '' : ` [${e.unsupportedReason ?? 'unsupported'}]`}`));
    return;
  }

  if (sub === 'preview') {
    const found = preview(name ?? '-', repo, { issues: cfg.providers.issues, repository: cfg.providers.repository }, now);
    const head = found.nextDue !== null ? `${found.trigger}: next at ${found.nextDue}` : found.mergesLeft !== null ? `${found.trigger}: fires after ${found.mergesLeft} merges` : `${found.trigger}: ${found.matches.length} ${found.state ? 'match now' : `since ${found.since ?? ''}`}`;
    emit(found, [head, ...found.matches.map((m) => `${m.at} ${m.subject.kind} ${m.subject.number ?? ''} ${m.subject.title ?? ''} ${m.subject.url}`.replace(/ +/g, ' '))]);
    return;
  }

  if (sub === 'list') {
    const lines = rows.length === 0
      ? ['no flow triggers configured']
      : rows.map((r) => `${r.name} (${r.layer}): ${r.enabled ? 'enabled' : 'disabled'} (${r.workMode ? `work mode ${r.workMode}` : r.enabledLayer}), ${r.trigger}${r.supported ? '' : ' [unsupported]'} -> ${shownFlow(r)}${r.step ? `:${r.step}` : ''}, flow set by ${r.flowLayer}${r.cursor ? ` cursor=${r.cursor}` : ''}${r.nextDue ? ` next=${r.nextDue}` : ''}${r.mergesLeft !== null ? ` merges-left=${r.mergesLeft}` : ''}`);
    emit({ repo, triggers: rows }, lines);
    return;
  }

  const row = rows.find((r) => r.name === name);
  const spec = name === undefined ? undefined : cfg.flow.triggers[name];
  if (row === undefined || spec === undefined || name === undefined) {
    throw new Failure(`trigger ${name ?? '(none)'}: not found`, { code: 'trigger.unknown', params: { name: name ?? '' } });
  }

  const offWhy = row.workMode ? `disabled: ${inMode(row.workMode)}` : 'disabled';

  if (sub === 'show') {
    emit(row, [`${row.name} (${row.layer}): ${row.enabled ? 'enabled' : 'disabled'}${row.workMode ? ` (work mode ${row.workMode})` : ''}, ${row.trigger} -> ${shownFlow(row)}`]);
    return;
  }

  if (sub === 'test') {
    const reasons: string[] = [];
    if (repo === null) reasons.push('no repository');
    if (!row.enabled) reasons.push(offWhy);
    if (repo !== null && onlyMine(cfg.watch, repo) && heldByMine(name)) reasons.push(`held: ${NOT_MINE}`);
    if (name === 'alerts' && !cfg.alerts.enabled) reasons.push(`alerts.enabled is off (${cfg.sources['alerts.enabled'] ?? 'default'})`);
    if (!row.supported && row.unsupportedReason !== null) reasons.push(row.unsupportedReason);
    if (!inActiveHours(spec, now)) reasons.push(`outside activeHours ${spec.activeHours ?? ''}`);
    if (!withinRunWindow(spec, recentStartsOf(repo, name, env), now)) reasons.push('maxRunsPerWindow reached');
    // A schedule backing off after failed runs passes its next due time.
    const backoff = repo !== null && spec.trigger === 'schedule' && row.nextDue !== null ? backedOff(spec, row.nextDue, failedRow(repo, name, listRuns({ env }).runs)) : null;
    if (backoff !== null) reasons.push(backoff);
    const wouldRun = reasons.length === 0;
    const payload = {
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
      enabled: row.enabled,
    };
    emit(payload, [`${row.name}: ${wouldRun ? 'would run' : `blocked (${reasons.join('; ')})`}`]);
    return;
  }

  // sub === 'run': check cheap guards before invoking ready.before hooks.
  if (repo === null) throw new Error(`trigger ${name}: no repository found here; run inside a git repository clone`);
  if (READ_TRIGGERS.includes(name)) throw new Error(`trigger ${name}: ${(FIX_TRIGGERS as readonly string[]).includes(name) || name === 'pull-requests' ? `the watcher's read of the ${name === 'alerts' ? 'security alerts' : name === 'pull-requests' ? 'open pull requests' : 'default branch'} starts it` : 'a label trigger; the watcher\'s read of labelled issues starts it for each labelled issue'}`);
  if (!row.enabled) throw new Error(`trigger ${name}: ${offWhy}`);
  if (!row.supported) throw new Error(`trigger ${name}: ${row.unsupportedReason ?? 'event not supported'}`);
  const runId = newFlowRunId();
  const hold = readyHold(cfg.flow.points.ready.before, {
    repo,
    issue: null,
    title: name,
    labels: spec.filter?.labels ?? [],
    risk: 'high',
    branch: `cedarloom/${runId}`,
  });
  if (hold !== null) throw new Error(`trigger ${name}: held by ${hold}`);
  const at = now.toISOString();
  const dedupKey = `manual:${runId}`;
  // A manual run writes no cursor, so unseen events are not skipped and a cursor the poll moved meanwhile keeps its place.
  const cursor = row.cursor;
  // A flow run of no issue, on a branch of its own from the default branch, in the watched clone, which the watcher's poll advances.
  const clone = cloneOf(repo, watchEntries(cfg.watch).get(repo.toLowerCase())?.[1]);
  const base = hosted({ issues: cfg.providers.issues, repository: cfg.providers.repository }, standalone()).repository.repository(repo).defaultBranch;
  let started: { started: boolean; runId: string };
  try {
    started = startTriggered(
      { repo, trigger: name, event: spec.trigger, dedupKey, runId },
      (id) => {
        startFlowRun({ repo, clone, base, branch: `cedarloom/${id}`, issue: null, body: '', risk: 'high', labels: [], taskKeys: [], template: spec.flow, ...(spec.models === undefined ? {} : { models: { build: { candidates: spec.models as Candidate[], from: 'trigger' as const, by: name, asked: [] } } }), ...(spec.step === undefined ? {} : { step: spec.step }), sandbox: cfg.sandbox, files: [], config: cfg, runId: id, trigger: { name, event: spec.trigger, dedupKey } }, flowHooks);
      },
      { env, at },
    );
  } catch (e) {
    // Its key never comes back as an event: dropped, so it holds back none of the trigger's events.
    try { dropUnstarted(repo, name, dedupKey, { env }); } catch (f) { throw new Error(`${(e as Error).message}; its key ${dedupKey} was not dropped: ${(f as Error).message}`); }
    throw e;
  }
  const payload = {
    name,
    repo,
    started: started.started,
    runId: started.runId,
    flow: spec.flow,
    step: spec.step ?? null,
    cursor,
  };
  emit(payload, [`${name}: ${started.started ? 'started' : 'already started'} run ${started.runId}`]);
}

const isMain = () => {
  try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
};

if (isMain()) {
  try {
    main();
  } catch (e) {
    report(e, e instanceof BadInput);
    for (const line of (e instanceof Error ? e.message : String(e)).split('\n')) console.error(escaped(line));
    process.exitCode = e instanceof BadInput ? 2 : 1;
  }
}
