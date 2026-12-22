// Flow: the review gates, the hook points' steps, and the templates and triggers of flow runs (flow), and the gate commands (gate).
import { EXTENSION_PROVIDER } from '@cedarloom/contracts/names';
import { RECHECKS, RISKS } from '@cedarloom/shared/ranks';
import { AT_NEVER, type Batch, BATCH_RISKS, BUILTIN_TEMPLATES, type Conflict, FLOW, type Flow, FLOW_RANGES, GATE_FIELDS, looser, MAX_STEPS, type MergeStep, POINT_NAMES, POINT_STEP_KINDS, type PointLayer, type PointName, POINTS, type Points, type PointStep, PROGRAM, type RunStep, TEMPLATE_ID } from './flow.mts';
import { type LayeredRule, mergeSelectRules, SELECT_SCHEMA, type SelectLayer } from './flow-select.mts';
import type { Labels } from './settings-guard.mts';
import { candidateErrors, HOLDS } from './settings-roles.mts';
import { served } from './skipped-candidates.mts';
import { DEFAULT_TRIGGERS, defaultTriggerErrors, defaultTriggers, mergeTriggers, type TriggerLayer, TRIGGERS_SCHEMA, triggerShapeErrors, type TriggerSpec } from './triggers.mts';
import { bool, COMMAND, type Effect, entries, fields, isObject, isStrings, isWhole, lastOf, type Layer, type Layers, oneOf, ownerOnly, pattern, Refused, type Schema, type Sources, strings, unknownKeys, valueAt, valuesIn, whole, wholeRule } from './values.mts';

// The minutes one gate command of the workflow may run (skills/workflow/scripts/gate.mts).
const GATE_MINUTES = 60;
const RANGE = { ...FLOW_RANGES, gateMinutes: [1, 1440] } as const;
export type FlowSettings = {
  // The review gates per risk class and the follow-up cap (packages/config/src/flow.mts), field by field from the last layer that sets it; the steps
  // of each point, each with its layer: gate.before's from every layer in order, followUp.conflict's from the project config alone.
  flow: Flow;
  // The minutes one gate command of the workflow may run before it is ended.
  gate: { minutes: number };
};
export const FLOW_SOURCES = [
  'gate.minutes',
  'flow.followUps', 'flow.recheckShare', 'flow.default', 'flow.batch.enabled', 'flow.batch.flow', 'flow.batch.issues', 'flow.batch.softFiles', 'flow.batch.hardFiles', ...RISKS.flatMap((r) => GATE_FIELDS.map((f) => `flow.gates.${r}.${f}`)),
];
export const FLOW_EFFECTS: Record<string, Effect[]> = { flow: ['security', 'merging'] };

// The errors of flow at path; ignored takes the project config's unknown keys (unknownKeys). Whether a project config's value is
// tighter is checked against the layers before it on resolving.
export function flowErrors(flow: unknown, path: string, layer: PointLayer, ignored?: string[]): string[] {
  const bad = unknownKeys(flow, path, ['gates', 'followUps', 'recheckShare', 'points', 'default', 'select', 'triggers', 'batch'], ignored);
  if (bad.length || !isObject(flow)) return bad;
  const found = flow['followUps'] === undefined || isWhole(flow['followUps'], RANGE.followUps) ? [] : [`${path}.followUps: ${wholeRule(RANGE.followUps)}`];
  const share = flow['recheckShare'];
  if (share !== undefined && !(typeof share === 'number' && share >= 0 && share <= 1)) found.push(`${path}.recheckShare: must be a number from 0 to 1`);
  // A cloned repository does not pick the flow its own changes follow.
  const template = flow['default'];
  if (layer === 'project') found.push(...ownerOnly(template, `${path}.default`, true));
  else if (template !== undefined && (typeof template !== 'string' || !BUILTIN_TEMPLATES.includes(template))) found.push(`${path}.default: must be a shipped flow template: ${BUILTIN_TEMPLATES.join(', ')}`);
  found.push(...batchErrors(flow['batch'], `${path}.batch`, layer, ignored));
  if (flow['points'] !== undefined) found.push(...pointsErrors(flow['points'], `${path}.points`, layer, ignored));
  // A project's rules pick among the templates a flow run follows; selectTemplate holds them to the owner's pick.
  found.push(...mergeSelectRules([], flow['select'], layer, (v, at, allowed) => unknownKeys(v, at, allowed, ignored), `${path}.select`).errors);
  if (flow['triggers'] !== undefined && !isObject(flow['triggers'])) found.push(`${path}.triggers: must be an object`);
  const gates = flow['gates'];
  if (gates === undefined) return found;
  const badGates = unknownKeys(gates, `${path}.gates`, [...RISKS], ignored);
  if (badGates.length || !isObject(gates)) return [...found, ...badGates];
  for (const risk of RISKS.filter((r) => gates[r] !== undefined)) {
    const gate = gates[risk];
    const at = `${path}.gates.${risk}`;
    const badGate = unknownKeys(gate, at, GATE_FIELDS, ignored);
    if (badGate.length || !isObject(gate)) { found.push(...badGate); continue; }
    for (const key of ['review', 'fixRounds'] as const) if (gate[key] !== undefined && !isWhole(gate[key], RANGE[key])) found.push(`${at}.${key}: ${wholeRule(RANGE[key])}`);
    for (const key of ['spec', 'securityReview'] as const) if (gate[key] !== undefined && typeof gate[key] !== 'boolean') found.push(`${at}.${key}: must be true or false`);
    found.push(...oneOf(gate['recheck'], RECHECKS, `${at}.recheck`));
  }
  return found;
}

// The errors of flow.batch at path: the owner's settings, which a cloned repository must not set, as it would choose what its own
// issues build together. flow is one template or chain id, or one per class that batches.
function batchErrors(batch: unknown, path: string, layer: PointLayer, ignored?: string[]): string[] {
  if (batch === undefined) return [];
  if (layer === 'project') return ownerOnly(batch, path, true);
  const bad = unknownKeys(batch, path, ['enabled', 'flow', 'issues', 'softFiles', 'hardFiles'], ignored);
  if (bad.length || !isObject(batch)) return bad;
  const found: string[] = [];
  if (batch['enabled'] !== undefined && typeof batch['enabled'] !== 'boolean') found.push(`${path}.enabled: must be true or false`);
  if (batch['issues'] !== undefined && !isWhole(batch['issues'], RANGE.batchIssues)) found.push(`${path}.issues: ${wholeRule(RANGE.batchIssues)}`);
  for (const key of ['softFiles', 'hardFiles'] as const) if (batch[key] !== undefined && !isWhole(batch[key], RANGE.batchFiles)) found.push(`${path}.${key}: ${wholeRule(RANGE.batchFiles)}`);
  if (isWhole(batch['softFiles'], RANGE.batchFiles) && isWhole(batch['hardFiles'], RANGE.batchFiles) && (batch['softFiles'] as number) > (batch['hardFiles'] as number)) found.push(`${path}.softFiles: must not be more than hardFiles`);
  const id = (v: unknown) => typeof v === 'string' && TEMPLATE_ID.test(v);
  const flow = batch['flow'];
  if (isObject(flow)) {
    found.push(...unknownKeys(flow, `${path}.flow`, [...BATCH_RISKS], ignored));
    for (const r of BATCH_RISKS) if (flow[r] !== undefined && !id(flow[r])) found.push(`${path}.flow.${r}: must be a flow id, as builtin/build`);
  } else if (flow !== undefined && !id(flow)) found.push(`${path}.flow: must be a flow id, as builtin/build, or an object with one for routine and elevated`);
  return found;
}

// The errors of flow.points at path from layer: each point a list of at most MAX_STEPS steps of the kinds POINTS lets that layer set,
// followUp.conflict { steps, gate } instead; a step of a kind its layer may not set there is refused.
function pointsErrors(points: unknown, path: string, layer: PointLayer, ignored?: string[]): string[] {
  const steps = [...new Set(POINT_NAMES.map((n) => n.split('.')[0] as string))];
  const bad = unknownKeys(points, path, steps, ignored);
  if (bad.length || !isObject(points)) return bad;
  const found: string[] = [];
  for (const [step, value] of entries(points)) {
    if (!steps.includes(step)) continue;
    const names = POINT_NAMES.filter((n) => n.startsWith(`${step}.`));
    const badStep = unknownKeys(value, `${path}.${step}`, names.map((n) => n.split('.')[1] as string), ignored);
    if (badStep.length || !isObject(value)) { found.push(...badStep); continue; }
    for (const [point, set] of entries(value)) {
      const name = `${step}.${point}` as PointName;
      if (!Object.hasOwn(POINTS, name)) continue;
      const at = `${path}.${name}`;
      if (name === 'followUp.conflict') { found.push(...conflictErrors(set, at, layer, ignored)); continue; }
      if (!Array.isArray(set) || set.length > MAX_STEPS) { found.push(`${at}: must be a list of at most ${MAX_STEPS} steps`); continue; }
      found.push(...set.flatMap((s: unknown, i) => stepErrors(name, s, `${at}[${i}]`, layer, ignored)));
    }
  }
  return found;
}

// The errors of one step of point at path from layer: exactly one kind, one POINTS lets layer set there.
function stepErrors(point: PointName, step: unknown, at: string, layer: PointLayer, ignored?: string[]): string[] {
  if (!isObject(step)) return [`${at}: must be an object`];
  const kinds = POINT_STEP_KINDS.filter((k) => step[k] !== undefined);
  if (kinds.length !== 1) return [`${at}: must set one of ${POINT_STEP_KINDS.join(', ')}`];
  const kind = kinds[0]!;
  const rule: Partial<Record<string, readonly PointLayer[]>> = POINTS[point].kinds;
  if (!rule[kind]?.includes(layer)) return [`${at}.${kind}: ${point} takes no ${kind} step from the ${layer} config${kind === 'run' && layer === 'project' && POINTS[point].runner.startsWith('the watcher') ? '; a cloned repository must not choose a command the watcher runs on this machine' : ''}`];
  if (kind === 'container') return [...unknownKeys(step, at, ['container'], ignored), ...(containerLine(step['container']) ? [] : [`${at}.container: must be ${CONTAINER_RULE}`])];
  // A merge.before step's own key: its atNever (AT_NEVER); only gate.before passes changed files.
  const merge = point === 'merge.before';
  const atNever = merge && step['atNever'] !== undefined && !(AT_NEVER as readonly unknown[]).includes(step['atNever']) ? [`${at}.atNever: must be one of ${AT_NEVER.join(', ')}`] : [];
  if (kind === 'ext') return [...unknownKeys(step, at, ['ext', ...(merge ? ['atNever'] : [])], ignored), ...atNever, ...(typeof step['ext'] === 'string' && EXTENSION_PROVIDER.test(step['ext']) ? [] : [`${at}.ext: must be an approved extension's check, <extension id>/<check>`])];
  const bad = unknownKeys(step, at, ['run', ...(point === 'gate.before' ? ['files'] : []), ...(merge ? ['atNever'] : [])], ignored);
  if (bad.length) return bad;
  const { run, files } = step;
  return [
    ...atNever,
    ...(Array.isArray(run) && typeof run[0] === 'string' && PROGRAM.test(run[0]) && run.every((a) => typeof a === 'string') ? [] : [`${at}.run: must be a list of strings, the first a program's name on PATH`]),
    ...(files === undefined || (isStrings(files) && (files as string[]).length > 0) ? [] : [`${at}.files: must be a non-empty list of git pathspecs`]),
  ];
}
// A container step's command line, which the plain provider's regenerate command checks again.
const CONTAINER_LENGTH = 500;
export const containerLine = (v: unknown) => typeof v === 'string' && v.length <= CONTAINER_LENGTH && COMMAND.test(v);
const CONTAINER_RULE = `a command line of 1 to ${CONTAINER_LENGTH} characters, not only spaces, without a control character`;

// The errors of followUp.conflict at path: { steps, gate }, 1 to MAX_STEPS container steps that regenerate the files, and the gate's.
function conflictErrors(value: unknown, at: string, layer: PointLayer, ignored?: string[]): string[] {
  const bad = unknownKeys(value, at, ['steps', 'gate'], ignored);
  if (bad.length || !isObject(value)) return bad;
  const { steps, gate } = value;
  const found = Array.isArray(steps) && steps.length >= 1 && steps.length <= MAX_STEPS ? steps.flatMap((s: unknown, i) => stepErrors('followUp.conflict', s, `${at}.steps[${i}]`, layer, ignored)) : [`${at}.steps: must be a list of 1 to ${MAX_STEPS} container steps`];
  return [...found, ...(gate === undefined ? [`${at}.gate: must be a container step`] : stepErrors('followUp.conflict', gate, `${at}.gate`, layer, ignored))];
}

// The steps of the points over the checked layers, each with its fields alone (a comment key goes) and its layer.
function pointsOf(found: { layer: Layer; settings: Record<string, unknown> }[]): Points {
  const at = (settings: Record<string, unknown>, step: string, point: string): unknown => {
    const flow = settings['flow'], points = isObject(flow) ? flow['points'] : undefined, steps = isObject(points) ? points[step] : undefined;
    return isObject(steps) ? steps[point] : undefined;
  };
  const before = found.filter(({ layer }) => layer !== 'default').flatMap(({ layer, settings }) => ((at(settings, 'gate', 'before') as RunStep[] | undefined) ?? [])
    .map(({ run, files }) => ({ run, ...(files ? { files } : {}), layer: layer as PointLayer })));
  const conflict = at(found.find(({ layer }) => layer === 'project')?.settings ?? {}, 'followUp', 'conflict') as Conflict | undefined;
  const merge = found.filter(({ layer }) => layer !== 'default').flatMap(({ layer, settings }) => ((at(settings, 'merge', 'before') as ({ run?: string[]; ext?: string; atNever?: MergeStep['atNever'] })[] | undefined) ?? [])
    .map(({ run, ext, atNever }) => ({ ...(run ? { run } : { ext: ext as string }), layer: layer as PointLayer, atNever: atNever ?? 'hold' })));
  // A run or ext step of step.point from every layer, its fields alone.
  const steps = (step: string, point: string): PointStep[] => found.filter(({ layer }) => layer !== 'default').flatMap(({ layer, settings }) => ((at(settings, step, point) as ({ run?: string[]; ext?: string })[] | undefined) ?? [])
    .map(({ run, ext }) => ({ ...(run ? { run } : { ext: ext as string }), layer: layer as PointLayer })));
  return { ready: { before: steps('ready', 'before') }, gate: { before }, followUp: { conflict: conflict ? { steps: conflict.steps.map(({ container }) => ({ container })), gate: { container: conflict.gate.container }, layer: 'project' } : null, redCi: steps('followUp', 'redCi') }, merge: { before: merge }, review: { before: steps('review', 'before'), findings: steps('review', 'findings') }, pr: { before: steps('pr', 'before') } };
}

export function gateErrors(gate: unknown, prefix: string, ignored?: string[]): string[] {
  if (gate === undefined) return [];
  const found: string[] = [];
  const bad = unknownKeys(gate, `${prefix}gate`, ['minutes'], ignored);
  if (bad.length || !isObject(gate)) found.push(...bad);
  else if (gate['minutes'] !== undefined && !isWhole(gate['minutes'], RANGE.gateMinutes)) found.push(`${prefix}gate.minutes: ${wholeRule(RANGE.gateMinutes)}`);
  return found;
}

// emptied: the triggers whose every model candidate is skipped (skipped-candidates.mts), each by its file and key.
export function resolveFlow({ found, owners, repoFile }: Layers, labels: Labels, modelServers: Record<string, string>): { settings: FlowSettings; sources: Sources; emptied: string[] } {
  // The project config only tightens the flow: each of its values is held against the value of the layers before it.
  const loosened: string[] = [];
  const flowValue = <T,>(keys: string[], fallback: T, why: (value: T, before: T) => string | null): T => {
    const before = lastOf(owners, ['flow', ...keys], fallback);
    const value = repoFile ? lastOf([repoFile], ['flow', ...keys], before) : before;
    const reason = why(value, before);
    if (reason) loosened.push(`flow.${keys.join('.')}: ${String(value)} ${reason}`);
    return value;
  };
  const defaultFlow = lastOf(owners, ['flow', 'default'], FLOW.default);
  // flow.batch from the owner layers, each field the last layer's; flow gives one id to every class or one per class, the last layer's
  // own class first, else flow.default; softFiles never passes hardFiles.
  const batchOf = (): Batch => {
    const own = <K extends 'enabled' | 'issues' | 'softFiles' | 'hardFiles'>(key: K) => lastOf<Batch[K]>(owners, ['flow', 'batch', key], FLOW.batch[key]);
    const flows = valuesIn(owners, ['flow', 'batch', 'flow']);
    const flowOf = (risk: (typeof BATCH_RISKS)[number]) => flows.map((f) => (typeof f === 'string' ? f : isObject(f) ? f[risk] : undefined)).findLast((f): f is string => typeof f === 'string') ?? defaultFlow;
    const hardFiles = own('hardFiles');
    return { enabled: own('enabled'), flow: { routine: flowOf('routine'), elevated: flowOf('elevated') }, issues: own('issues'), softFiles: Math.min(own('softFiles'), hardFiles), hardFiles };
  };
  const mergedTriggers: Record<string, TriggerSpec> = defaultTriggers(labels, defaultFlow);
  const triggerLayer = new Map<string, TriggerLayer>();
  const triggerPath = new Map<string, string>();
  const triggerSources: [string, Layer][] = Object.keys(mergedTriggers).map((name) => [`flow.triggers.${name}`, 'default']);
  const triggerEnabledSources: [string, Layer][] = Object.keys(mergedTriggers).map((name) => [`flow.triggers.${name}.enabled`, 'default']);
  const defaultsSwitched = new Set<string>();
  // The user config's refused triggers of every layer, so one refusal names them all.
  const refusedTriggers: string[] = [];
  for (const { layer, path, at, settings } of found) {
    if (layer === 'default') continue;
    // The project config is another file, read only once the user config's triggers pass.
    if (layer === 'project' && refusedTriggers.length) break;
    const raw = valueAt(settings, ['flow', 'triggers']);
    if (raw === undefined) continue;
    // An owners or repos section is named before its key (at ends in models), so a refusal says which one holds it.
    const key = `${at.slice(0, -'models'.length)}flow.triggers`;
    const res = mergeTriggers(mergedTriggers, raw, layer, key);
    res.errors.push(...defaultTriggerErrors(raw, key, defaultsSwitched));
    const lines = res.errors.map((e) => `${path}: ${e}`);
    if (lines.length && layer === 'project') throw new Refused(lines.join('\n'), 'project');
    refusedTriggers.push(...lines);
    for (const [k, v] of Object.entries(res.triggers)) mergedTriggers[k] = v;
    if (isObject(raw)) {
      for (const name of Object.keys(raw)) {
        if (!Object.hasOwn(mergedTriggers, name)) continue;
        triggerLayer.set(name, layer);
        triggerPath.set(name, path);
        triggerSources.push([`flow.triggers.${name}`, layer]);
        if (isObject(raw[name]) && typeof raw[name]['enabled'] === 'boolean') triggerEnabledSources.push([`flow.triggers.${name}.enabled`, layer]);
      }
    }
  }
  if (refusedTriggers.length) throw new Refused(refusedTriggers.join('\n'), 'user');
  // Every default trigger but build, which ships on, is off until a layer switches it.
  for (const name of DEFAULT_TRIGGERS) if (name !== 'build' && !defaultsSwitched.has(name)) mergedTriggers[name]!.enabled = false;
  const emptied: string[] = [];
  for (const [name, spec] of Object.entries(mergedTriggers)) {
    const errs = triggerShapeErrors(spec, `flow.triggers.${name}`);
    if (errs.length) throw new Refused(errs.map((e) => `${triggerPath.get(name) ?? 'cedarloom.json'}: ${e}`).join('\n'), triggerLayer.get(name) === 'project' ? 'project' : 'user');
    // Models come from the user, owner or local config alone: a bad one names the last of them that set it.
    const badModels = spec.models === undefined ? [] : candidateErrors(spec.models, `flow.triggers.${name}.models`, false, undefined, false);
    const from = owners.filter(({ settings }) => valueAt(settings, ['flow', 'triggers', name, 'models']) !== undefined).at(-1);
    if (badModels.length) throw new Refused(badModels.map((e) => `${from?.path ?? 'cedarloom.json'}: ${e}`).join('\n'), 'user');
    // A trigger whose every candidate is skipped stays off: without models, its runs would build on the default ones.
    if (spec.models) {
      const left = served(spec.models, `flow.triggers.${name}.models`, modelServers);
      mergedTriggers[name] = { ...spec, models: left, enabled: spec.enabled && left.length > 0 };
      if (!left.length && from) emptied.push(`${from.path}: ${from.at.slice(0, -'models'.length)}flow.triggers.${name}.models: ${HOLDS}`);
    }
  }
  const flow: Flow = {
    followUps: flowValue(['followUps'], FLOW.followUps, (value, before) => (value > before ? `is looser than ${String(before)} from the layers before it; a project config may only lower it` : null)),
    recheckShare: flowValue(['recheckShare'], FLOW.recheckShare, (value, before) => (value > before ? `is looser than ${String(before)} from the layers before it; a project config may only lower it` : null)),
    gates: Object.fromEntries(RISKS.map((risk) => [risk, Object.fromEntries(GATE_FIELDS.map((field) => [field, flowValue(['gates', risk, field], FLOW.gates[risk][field], (value, before) => looser(risk, field, value, before))]))])) as Flow['gates'],
    points: pointsOf(found),
    default: defaultFlow,
    select: found.filter(({ layer }) => layer !== 'default').reduce<LayeredRule[]>((rules, { layer, settings }) => mergeSelectRules(rules, valueAt(settings, ['flow', 'select']), layer as SelectLayer, (v, at, allowed) => unknownKeys(v, at, allowed, layer === 'project' ? [] : undefined)).rules, []),
    triggers: mergedTriggers,
    batch: batchOf(),
  };
  if (loosened.length && repoFile) throw new Refused(loosened.map((e) => `${repoFile.path}: ${e}`).join('\n'), 'project');
  return { settings: { flow, gate: { minutes: lastOf(found, ['gate', 'minutes'], GATE_MINUTES) } }, sources: [...triggerSources, ...triggerEnabledSources], emptied };
}

export const flowForms = (d: FlowSettings): Record<string, Schema> => ({
  flow: fields({
    gates: fields(Object.fromEntries(RISKS.map((r) => [r, fields({
      review: whole(RANGE.review, `The reviews of ${r === 'elevated' ? 'an' : 'a'} ${r} change: 0 skips the review and its fix rounds.`, d.flow.gates[r].review),
      fixRounds: whole(RANGE.fixRounds, `The fix rounds after the review of ${r === 'elevated' ? 'an' : 'a'} ${r} change.`, d.flow.gates[r].fixRounds),
      recheck: { enum: [...RECHECKS], default: d.flow.gates[r].recheck, description: 'When a fix round is reviewed again: never, blocking (only after it fixed a Blocking finding or rejected a finding or review bot comment) or always.' },
      spec: bool('true: a spec with an acceptance table comes first.', d.flow.gates[r].spec),
      securityReview: bool('true: a Claude reviewer adds the security review command.', d.flow.gates[r].securityReview),
    }, `The gates of ${r === 'elevated' ? 'an' : 'a'} ${r} change.`)])), 'The review gates per risk class.'),
    followUps: whole(RANGE.followUps, 'The follow-ups a pull request gets before the watcher hands it to you.', d.flow.followUps),
    recheckShare: { type: 'number', minimum: 0, maximum: 1, default: d.flow.recheckShare, description: 'The most of a pull request\'s changed lines, lockfiles left out, a new head may move and still get a recheck of the moved files in place of a full review.' },
    default: { enum: [...BUILTIN_TEMPLATES], description: 'The flow template a run follows when no rule picks another; the user and local configs set it.', default: d.flow.default },
    batch: fields({
      enabled: bool('true: the watcher builds related ready issues as one flow run and one pull request that closes each; a critical issue keeps its own run. Issues group by a cl:batch:<name> label or milestone first, else by the area their text names.', d.flow.batch.enabled),
      flow: { oneOf: [pattern(TEMPLATE_ID, 'The flow template or chain id every batch follows, as builtin/build.'), fields(Object.fromEntries(BATCH_RISKS.map((r) => [r, pattern(TEMPLATE_ID, `The flow template or chain id a batch of ${r} issues follows.`)])), 'A flow id per class of the batch, its highest; a critical issue never batches.')], default: d.flow.batch.flow, description: 'The flow template or chain id a batch follows, one for every class or one per class (routine, elevated); a class that names none follows flow.default.' },
      issues: whole(RANGE.batchIssues, 'The most issues in one batch.', d.flow.batch.issues),
      softFiles: whole(RANGE.batchFiles, 'The files the issues of a batch name together before it takes no more issues.', d.flow.batch.softFiles),
      hardFiles: whole(RANGE.batchFiles, 'The most files a batch may change: a run past it opens no pull request and gives its issues back.', d.flow.batch.hardFiles),
    }, 'Batches of related ready issues; the user, owner and local configs set it.'),
    select: SELECT_SCHEMA,
    triggers: TRIGGERS_SCHEMA,
    points: fields({
      ready: fields({ before: { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments, which reads the issue as JSON on stdin and prints its verdict.' }, ext: pattern(EXTENSION_PROVIDER, 'An approved extension\'s check, <extension id>/<check>.') }, 'A run or ext step.'), oneOf: [{ required: ['run'] }, { required: ['ext'] }] }, description: `Checks the watcher runs before a ready issue's worker starts, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS['ready.before'].timeout} seconds, and one that does not pass holds the start.` } }, 'The ready step\'s points.'),
      gate: fields({
        before: { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments; the changed files follow.' }, files: { type: 'array', minItems: 1, items: strings, description: 'Git pathspecs of the changed files the step takes; all without it.' } }, 'A run step.'), required: ['run'] }, description: `Checks gate.mts runs in order before the gate on the changed files, the project config's after them; each stops after ${POINTS['gate.before'].timeout / 60} minutes and a failure fails the gate.` },
      }, 'The gate step\'s points.'),
      followUp: fields({ redCi: { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments, which reads the red checks as JSON on stdin and prints its verdict.' }, ext: pattern(EXTENSION_PROVIDER, 'An approved extension\'s check, <extension id>/<check>.') }, 'A run or ext step.'), oneOf: [{ required: ['run'] }, { required: ['ext'] }] }, description: `Checks the watcher runs before a follow-up on red checks starts, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS['followUp.redCi'].timeout} seconds. The text of each that passes goes to the follow-up's brief; one that does not pass is logged.` } }, 'The follow-up step\'s points; conflict is the project config\'s alone.'),
      merge: fields({
        before: { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments, which reads the merge as JSON on stdin and prints its verdict.' }, ext: pattern(EXTENSION_PROVIDER, 'An approved extension\'s check, <extension id>/<check>.'), atNever: { enum: [...AT_NEVER], default: 'hold', description: 'At needsHuman never: hold keeps the pull request open on its hold; merge merges past it and names the step.' } }, 'A run or ext step.'), oneOf: [{ required: ['run'] }, { required: ['ext'] }] }, description: `Checks the watcher runs after its built-in merge checks, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS['merge.before'].timeout} seconds and a failure holds the merge.` },
      }, 'The merge step\'s points.'),
      review: fields(Object.fromEntries((['before', 'findings'] as const).map((point) => [point, { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments, which reads the review as JSON on stdin and prints its verdict.' }, ext: pattern(EXTENSION_PROVIDER, 'An approved extension\'s check, <extension id>/<check>.') }, 'A run or ext step.'), oneOf: [{ required: ['run'] }, { required: ['ext'] }] }, description: point === 'before' ? `Checks review.mts before runs before the reviewers, whose text goes to them as context; each stops after ${POINTS['review.before'].timeout / 60} minutes. One that fails is a warning, and stops the review of a critical change.` : `Checks review.mts findings runs after the reviewers, which may raise a finding to Important or Blocking, never lower one; each stops after ${POINTS['review.findings'].timeout / 60} minutes. One that fails is a warning, and fails the call for a critical change.` }])), 'The review step\'s points.'),
      pr: fields({ before: { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments, which reads the branch as JSON on stdin and prints its verdict.' }, ext: pattern(EXTENSION_PROVIDER, 'An approved extension\'s check, <extension id>/<check>.') }, 'A run or ext step.'), oneOf: [{ required: ['run'] }, { required: ['ext'] }] }, description: `Checks gate.mts runs after the gate passed, on the committed head; each stops after ${POINTS['pr.before'].timeout / 60} minutes. One that does not pass fails the gate, so the session opens no pull request.` } }, 'The pull request step\'s points.'),
    }, 'Steps at the flow\'s hook points (packages/config/src/flow.mts POINTS); followUp.conflict is the project config\'s alone.'),
  }, 'The review gates per risk class, the follow-up cap and the hook points\' steps; a project config may only tighten the gates and add steps.'),
  gate: fields({
    minutes: whole(RANGE.gateMinutes, 'The minutes one gate command of the workflow may run before it is ended.', d.gate.minutes),
  }, 'The workflow\'s gate commands.'),
});
