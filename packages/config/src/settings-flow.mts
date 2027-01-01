// Flow: the review gates, the hook points' steps, and the templates and triggers of flow runs (flow), and the gate commands (gate).
import { isDeepStrictEqual } from 'node:util';
import { EXTENSION_PROVIDER } from '@cedarloom/contracts/names';
import { rankOf, type Risk } from '@cedarloom/shared/ranks';
import { AT_NEVER, type Batch, BATCH_RISKS, BELOW, BUILTIN_TEMPLATES, type Conflict, type FixStep, FLOW, type Flow, FLOW_RANGES, GATE_KEYS, GATES, type Gates, gatesByRisk, MAX_STEPS, type MergeStep, POINT_NAMES, POINT_STEP_KINDS, type PointLayer, type PointName, POINTS, type Points, type PointStep, PROGRAM, type RunStep, STARTS, TEMPLATE_ID } from './flow.mts';
import { type LayeredRule, mergeSelectRules, SELECT_SCHEMA, type SelectLayer } from './flow-select.mts';
import { gatesRefusal, isPerClassGates } from './per-class.mts';
import type { Labels } from './settings-guard.mts';
import { candidateErrors } from './settings-roles.mts';
import { DEFAULT_TRIGGERS, defaultTriggerErrors, defaultTriggers, mergeTriggers, ON_TRIGGERS, type TriggerLayer, TRIGGERS_SCHEMA, triggerShapeErrors, type TriggerSpec } from './triggers.mts';
import { bool, COMMAND, type Effect, entries, fields, inCode, isStrings, isWhole, lastOf, type Layer, type Layers, named, oneOf, ownerOnly, pattern, Refused, ruled, type Schema, type Sources, strings, unknownKeys, valueAt, valuesIn, whole, wholeRule } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// The minutes one gate command of the workflow may run (skills/workflow/scripts/gate.mts).
const GATE_MINUTES = 60;
const RANGE = { ...FLOW_RANGES, gateMinutes: [1, 1440] } as const;
export type FlowSettings = {
  // The review gates and the follow-up cap (packages/config/src/flow.mts), field by field from the last layer that sets it; the steps
  // of each point, each with its layer: gate.before's from every layer in order, followUp.conflict's from the project config alone.
  flow: Flow;
  // flow.gates as the config writes it, which flow.gates of --json is.
  gates: Gates;
  // The minutes one gate command of the workflow may run before it is ended.
  gate: { minutes: number };
};
export const FLOW_SOURCES = [
  'gate.minutes',
  'flow.followUps', 'flow.recheckShare', 'flow.reviewCommand', 'flow.growth.percent', 'flow.growth.lines', 'flow.default', 'flow.batch.enabled', 'flow.batch.flow', 'flow.batch.issues', 'flow.batch.softFiles', 'flow.batch.hardFiles', ...GATE_KEYS.flatMap((key) => (key === 'recheck' ? ['flow.gates.recheck.from', 'flow.gates.recheck.below'] : [`flow.gates.${key}`])),
];
export const FLOW_EFFECTS: Record<string, Effect[]> = { flow: ['security', 'merging'] };

// What the form of flow cannot state, at path; ignored takes the project config's unknown keys (unknownKeys). before: the
// user config's sections before this one (gatesRefusal). Whether a project config's value is tighter is checked against the layers before it on resolving.
export function flowErrors(flow: unknown, path: string, layer: PointLayer, ignored?: string[], before: Record<string, unknown>[] = []): string[] {
  if (!isObject(flow)) return [];
  return [
    // A cloned repository does not pick the flow its own changes follow, nor what its own issues build together.
    ...ownerOnly(flow['default'], `${path}.default`, layer === 'project'),
    ...ownerOnly(flow['batch'], `${path}.batch`, layer === 'project'),
    ...(flow['gates'] === undefined ? [] : gatesErrors(flow['gates'], `${path}.gates`, layer, before, ignored)),
    ...(layer === 'project' ? [] : batchErrors(flow['batch'], `${path}.batch`)),
    ...(flow['points'] === undefined ? [] : pointsErrors(flow['points'], `${path}.points`, layer, ignored)),
    // A project's rules pick among the templates a flow run follows; selectTemplate holds them to the owner's pick.
    ...mergeSelectRules([], flow['select'], layer, ignored, `${path}.select`).errors,
    ...(flow['triggers'] === undefined || isObject(flow['triggers']) ? [] : [`${path}.triggers: must be an object`]),
  ];
}

// The errors of flow.gates at path from layer.
function gatesErrors(gates: unknown, path: string, layer: PointLayer, before: Record<string, unknown>[], ignored?: string[]): string[] {
  if (isPerClassGates(gates)) return [gatesRefusal(gates, path, before, layer === 'project')];
  const bad = unknownKeys(gates, path, [...GATE_KEYS], ignored);
  if (bad.length || !isObject(gates)) return bad;
  const { recheck } = gates;
  const rounds = (key: 'fixRounds' | 'criticalFixRounds') => (gates[key] === undefined || isWhole(gates[key], RANGE.fixRounds) ? [] : [`${path}.${key}: ${wholeRule(RANGE.fixRounds)}`]);
  return [
    ...(['review', 'spec', 'securityReview'] as const).flatMap((key) => oneOf(gates[key], STARTS, `${path}.${key}`)),
    ...(recheck === undefined ? [] : unknownKeys(recheck, `${path}.recheck`, ['from', 'below'], ignored)),
    ...(isObject(recheck) ? [...oneOf(recheck['from'], STARTS, `${path}.recheck.from`), ...oneOf(recheck['below'], BELOW, `${path}.recheck.below`)] : []),
    ...rounds('fixRounds'), ...rounds('criticalFixRounds'),
    // More critical fix rounds are a tighter gate; for another class they are neither tighter nor looser.
    ...ownerOnly(gates['fixRounds'], `${path}.fixRounds`, layer === 'project'),
  ];
}

// What the form of flow.batch cannot state: softFiles against hardFiles, and flow, one template or chain id or one per class that batches.
function batchErrors(batch: unknown, path: string): string[] {
  if (!isObject(batch)) return [];
  const { softFiles, hardFiles, flow } = batch;
  const found = isWhole(softFiles, RANGE.batchFiles) && isWhole(hardFiles, RANGE.batchFiles) && (softFiles as number) > (hardFiles as number) ? [`${path}.softFiles: must not be more than hardFiles`] : [];
  const id = (v: unknown) => typeof v === 'string' && TEMPLATE_ID.test(v);
  if (isObject(flow)) {
    found.push(...unknownKeys(flow, `${path}.flow`, [...BATCH_RISKS]));
    for (const r of BATCH_RISKS) if (flow[r] !== undefined && !id(flow[r])) found.push(`${path}.flow.${r}: must be a flow id, as builtin/implement-review`);
  } else if (flow !== undefined && !id(flow)) found.push(`${path}.flow: must be a flow id, as builtin/implement-review, or an object with one for low, medium and high`);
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
    ...(programLine(run) ? [] : [`${at}.run: must be a list of strings, the first a program's name on PATH`]),
    ...(files === undefined || (isStrings(files) && (files as string[]).length > 0) ? [] : [`${at}.files: must be a non-empty list of git pathspecs`]),
  ];
}
// A run step's program and its arguments, which the plain provider's regenerate command checks again.
export const programLine = (v: unknown): v is string[] => Array.isArray(v) && typeof v[0] === 'string' && PROGRAM.test(v[0]) && v.every((a) => typeof a === 'string');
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
  // A step the user shared stands in the user's config and in the project's until that is merged: it runs once, in the project's place.
  const once = <T extends { layer: PointLayer }>(all: T[]): T[] => all.filter((step) => step.layer === 'project' || !all.some((other) => other.layer === 'project' && isDeepStrictEqual({ ...other, layer: step.layer }, step)));
  const before = once(found.filter(({ layer }) => layer !== 'default').flatMap(({ layer, settings }) => ((at(settings, 'gate', 'before') as RunStep[] | undefined) ?? [])
    .map(({ run, files }) => ({ run, ...(files ? { files } : {}), layer: layer as PointLayer }))));
  const conflict = at(found.find(({ layer }) => layer === 'project')?.settings ?? {}, 'followUp', 'conflict') as Conflict | undefined;
  const merge = once(found.filter(({ layer }) => layer !== 'default').flatMap(({ layer, settings }) => ((at(settings, 'merge', 'before') as ({ run?: string[]; ext?: string; atNever?: MergeStep['atNever'] })[] | undefined) ?? [])
    .map(({ run, ext, atNever }) => ({ ...(run ? { run } : { ext: ext as string }), layer: layer as PointLayer, atNever: atNever ?? 'hold' }))));
  // A run or ext step of step.point from every layer, its fields alone.
  const steps = (step: string, point: string): PointStep[] => once(found.filter(({ layer }) => layer !== 'default').flatMap(({ layer, settings }) => ((at(settings, step, point) as ({ run?: string[]; ext?: string })[] | undefined) ?? [])
    .map(({ run, ext }) => ({ ...(run ? { run } : { ext: ext as string }), layer: layer as PointLayer }))));
  return { ready: { before: steps('ready', 'before') }, gate: { before }, followUp: { conflict: conflict ? { steps: conflict.steps.map(({ container }) => ({ container })), gate: { container: conflict.gate.container }, layer: 'project' } : null, redCi: steps('followUp', 'redCi'), redCiFix: steps('followUp', 'redCiFix') as FixStep[], conflictFix: steps('followUp', 'conflictFix') as FixStep[] }, merge: { before: merge }, review: { before: steps('review', 'before'), findings: steps('review', 'findings') }, pr: { before: steps('pr', 'before') } };
}

export function resolveFlow({ found, owners, repoFile }: Layers, labels: Labels): { settings: FlowSettings; sources: Sources } {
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
  const select = found.filter(({ layer }) => layer !== 'default').reduce<LayeredRule[]>((rules, { layer, settings }) => mergeSelectRules(rules, valueAt(settings, ['flow', 'select']), layer as SelectLayer, layer === 'project' ? [] : undefined).rules, []);
  // flow.batch from the owner layers, each field the last layer's; flow gives one id to every class or one per class, the last layer's
  // own class first, else the implement trigger's flow where a layer sets it, else the first of the owner's rules of flow.select that asks
  // for nothing but the class, else flow.default; softFiles never passes hardFiles.
  const batchOf = (): Batch => {
    const own = <K extends 'enabled' | 'issues' | 'softFiles' | 'hardFiles'>(key: K) => lastOf<Batch[K]>(owners, ['flow', 'batch', key], FLOW.batch[key]);
    const flows = valuesIn(owners, ['flow', 'batch', 'flow']);
    const implementSet = fieldSources.some(([key, layer]) => key === 'flow.triggers.implement.flow' && layer !== 'default');
    const ruleOf = (risk: Risk) => select.find(({ when, step, layer }) => layer !== 'project' && step === undefined && Object.keys(when).every((k) => k === 'risk') && (when.risk ?? [risk]).includes(risk))?.template;
    const flowOf = (risk: (typeof BATCH_RISKS)[number]) => flows.map((f) => (typeof f === 'string' ? f : isObject(f) ? f[risk] : undefined)).findLast((f): f is string => typeof f === 'string') ?? (implementSet ? undefined : ruleOf(risk)) ?? mergedTriggers['implement']!.flow;
    const hardFiles = own('hardFiles');
    return { enabled: own('enabled'), flow: Object.fromEntries(BATCH_RISKS.map((r) => [r, flowOf(r)])) as Batch['flow'], issues: own('issues'), softFiles: Math.min(own('softFiles'), hardFiles), hardFiles };
  };
  const mergedTriggers: Record<string, TriggerSpec> = defaultTriggers(labels, defaultFlow);
  const triggerLayer = new Map<string, TriggerLayer>();
  const triggerPath = new Map<string, string>();
  const triggerSources: [string, Layer][] = Object.keys(mergedTriggers).map((name) => [`flow.triggers.${name}`, 'default']);
  // The layer that set each trigger's switch and flow, which the project config never sets (triggerState).
  const fieldSources: [string, Layer][] = Object.keys(mergedTriggers).flatMap((name) => (['enabled', 'flow'] as const).map((key): [string, Layer] => [`flow.triggers.${name}.${key}`, 'default']));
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
        const entry = raw[name];
        if (!isObject(entry)) continue;
        if (typeof entry['enabled'] === 'boolean') fieldSources.push([`flow.triggers.${name}.enabled`, layer]);
        if (typeof entry['flow'] === 'string' && layer !== 'project') fieldSources.push([`flow.triggers.${name}.flow`, layer]);
      }
    }
  }
  if (refusedTriggers.length) throw new Refused(refusedTriggers.join('\n'), 'user');
  for (const name of DEFAULT_TRIGGERS) if (!ON_TRIGGERS.includes(name) && !defaultsSwitched.has(name)) mergedTriggers[name]!.enabled = false;
  for (const [name, spec] of Object.entries(mergedTriggers)) {
    const errs = triggerShapeErrors(spec, `flow.triggers.${name}`);
    if (errs.length) throw new Refused(errs.map((e) => `${triggerPath.get(name) ?? 'cedarloom.json'}: ${e}`).join('\n'), triggerLayer.get(name) === 'project' ? 'project' : 'user');
    // Models come from the user, owner or local config alone: a bad one names the last of them that set it.
    const badModels = spec.models === undefined ? [] : candidateErrors(spec.models, `flow.triggers.${name}.models`, false, undefined, false);
    const from = owners.filter(({ settings }) => valueAt(settings, ['flow', 'triggers', name, 'models']) !== undefined).at(-1);
    if (badModels.length) throw new Refused(badModels.map((e) => `${from?.path ?? 'cedarloom.json'}: ${e}`).join('\n'), 'user');
  }
  const onlyLower = (value: number, before: number) => (value > before ? `is looser than ${before} from the layers before it; a project config may only lower it` : null);
  // Why a value that stands later, or earlier, in list than the one before is refused.
  const tighterIn = (list: readonly string[], loose: 'later' | 'earlier') => (value: string, before: string) => (loose === 'later' ? rankOf(value, list) > rankOf(before, list) : rankOf(value, list) < rankOf(before, list)) ? `is looser than ${before} from the layers before it; a project config may only tighten it` : null;
  const startOf = (key: 'review' | 'spec' | 'securityReview') => flowValue<Gates['spec']>(['gates', key], GATES[key], tighterIn(STARTS, 'later'));
  const gates: Gates = {
    review: startOf('review'),
    recheck: { from: flowValue(['gates', 'recheck', 'from'], GATES.recheck.from, tighterIn(STARTS, 'later')), below: flowValue(['gates', 'recheck', 'below'], GATES.recheck.below, tighterIn(BELOW, 'earlier')) },
    spec: startOf('spec'), securityReview: startOf('securityReview'),
    fixRounds: flowValue(['gates', 'fixRounds'], GATES.fixRounds, () => null),
    criticalFixRounds: flowValue(['gates', 'criticalFixRounds'], GATES.criticalFixRounds, (value, before) => (value < before ? `is looser than ${before} from the layers before it; a project config may only raise it` : null)),
  };
  const flow: Flow = {
    followUps: flowValue(['followUps'], FLOW.followUps, onlyLower),
    recheckShare: flowValue(['recheckShare'], FLOW.recheckShare, onlyLower),
    growth: { percent: flowValue(['growth', 'percent'], FLOW.growth.percent, onlyLower), lines: flowValue(['growth', 'lines'], FLOW.growth.lines, onlyLower) },
    reviewCommand: flowValue(['reviewCommand'], FLOW.reviewCommand, (value, before) => (value === before ? null : `differs from ${String(before)} of the layers before it; only your user or local config changes it`)),
    gates: gatesByRisk(gates),
    points: pointsOf(found),
    default: defaultFlow,
    select,
    triggers: mergedTriggers,
    batch: batchOf(),
  };
  // Over all layers, as one may set the review and another the security review: the user config's error where its own layers clash already.
  const clash = (from: Layers['found']): string | null => {
    const startIn = (key: 'review' | 'securityReview') => lastOf(from, ['flow', 'gates', key], GATES[key]), review = startIn('review'), security = startIn('securityReview');
    if (rankOf(security, STARTS) >= rankOf(review, STARTS)) return null;
    const last = from.findLast(({ settings }) => ['review', 'securityReview'].some((key) => valueAt(settings, ['flow', 'gates', key]) !== undefined))!;
    return `${last.path}: ${last.at.slice(0, -'models'.length)}flow.gates: securityReview starts at ${security} and review at ${review}, and no security review runs where no review does: set securityReview to ${review}, or review to ${security}`;
  };
  const own = clash(owners), merged = own ?? clash(found);
  if (loosened.length && repoFile) throw new Refused(loosened.map((e) => `${repoFile.path}: ${e}`).join('\n'), 'project');
  if (merged) throw new Refused(merged, own ? 'user' : 'project');
  return { settings: { flow, gates, gate: { minutes: lastOf(found, ['gate', 'minutes'], GATE_MINUTES) } }, sources: [...triggerSources, ...fieldSources] };
}

const start = (title: string, description: string, value: string): Schema => named(title, { enum: [...STARTS], default: value, description });
export const flowForms = (d: FlowSettings): Record<string, Schema> => ({
  flow: named('Review and run flow', fields({
    gates: named('Review gates', inCode('it names the form that means the same as an object per risk class', fields({
      review: start('Review from risk', 'The risk class a change is reviewed from, and every higher one: low reviews every change, never none, which also skips the fix rounds. It counts in the workflow skill, in a flow with a review step, and for the review the watcher starts on such a flow\'s open pull request before it merges it.', d.gates.review),
      recheck: named('Review again after fixes', fields({
        from: start('Recheck every fix from risk', 'The risk class every fix round is reviewed again from, and every higher one.', d.gates.recheck.from),
        below: named('Recheck fixes below that risk', { enum: [...BELOW], default: d.gates.recheck.below, description: 'When a fix round below that class is reviewed again: never, or blocking (only after it fixed a Blocking finding or rejected a finding or review bot comment).' }),
      }, 'When a fix round is reviewed again: always from one risk class up, and what holds below it.')),
      spec: start('Write a spec first from risk', 'The risk class a spec with an acceptance table comes first from, and every higher one.', d.gates.spec),
      securityReview: start('Add a security review from risk', 'The risk class a change also gets a security review from, and every higher one: none below the class review starts from. It counts in the workflow skill, in a flow with a security review step, and in the review the watcher starts on an open pull request.', d.gates.securityReview),
      fixRounds: named('Fix rounds after review', whole(RANGE.fixRounds, 'The fix rounds after the review of a low, medium or high change, in the workflow skill, in a flow with a fix step and after the review the watcher starts on an open pull request.', d.gates.fixRounds)),
      criticalFixRounds: named('Fix rounds for critical risk', whole(RANGE.fixRounds, 'The fix rounds after the review of a critical change, in the workflow skill, in a flow with a fix step and after the review the watcher starts on an open pull request.', d.gates.criticalFixRounds)),
    }, 'The review gates, each with the risk class it starts from.'))),
    followUps: named('Follow-ups per pull request', whole(RANGE.followUps, 'The follow-ups a pull request gets before the watcher hands it to you.', d.flow.followUps)),
    recheckShare: named('Largest change to recheck', { type: 'number', minimum: 0, maximum: 1, default: d.flow.recheckShare, description: 'The most of a pull request\'s changed lines, lockfiles left out, a new head may move and still get a recheck of the moved files in place of a full review.' }),
    reviewCommand: named('Review with the agent\'s own command', bool('On: a review or security review step uses its agent\'s own review command where the agent has one; off: CedarLoom\'s skill makes the review. A step\'s own reviewCommand wins.', d.flow.reviewCommand)),
    growth: named('Growth per fix round', fields({
      percent: named('Growth in percent', whole(RANGE.growthPercent, 'A fix round that makes the change larger by more than this percentage, and by more than the lines below, stops and asks whether to keep, split or cut it.', d.flow.growth.percent)),
      lines: named('Growth in lines', whole(RANGE.growthLines, 'A fix round that adds more changed lines than this to the change, and more than the percentage above, stops and asks whether to keep, split or cut it.', d.flow.growth.lines)),
    }, 'How much one fix round may add to a change before it stops and asks. Both limits must be passed; generated files and lockfiles do not count.')),
    points: named('Extra steps in flows', inCode('POINTS says which layer sets which kind of step at which point', fields({
      ready: named('Before work starts', fields({ before: named('Checks on ready issues', { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments, which reads the issue as JSON on stdin and prints its verdict.' }, ext: pattern(EXTENSION_PROVIDER, 'An approved extension\'s check, <extension id>/<check>.') }, 'A run or ext step.'), oneOf: [{ required: ['run'] }, { required: ['ext'] }] }, description: `Checks the watcher runs before a ready issue's worker starts, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS['ready.before'].timeout} seconds, and one that does not pass holds the start.` }) }, 'The ready step\'s points.')),
      gate: named('Around the gate', fields({
        before: named('Checks before the gate', { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments; the changed files follow.' }, files: { type: 'array', minItems: 1, items: strings, description: 'Git pathspecs of the changed files the step takes; all without it.' } }, 'A run step.'), required: ['run'] }, description: `Checks gate.mts runs in order before the gate on the changed files, the project config's after them; each stops after ${POINTS['gate.before'].timeout / 60} minutes and a failure fails the gate.` }),
      }, 'The gate step\'s points.')),
      followUp: named('Around follow-ups', fields({ redCi: named('Checks on red CI', { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments, which reads the red checks as JSON on stdin and prints its verdict.' }, ext: pattern(EXTENSION_PROVIDER, 'An approved extension\'s check, <extension id>/<check>.') }, 'A run or ext step.'), oneOf: [{ required: ['run'] }, { required: ['ext'] }] }, description: `Checks the watcher runs before a follow-up on red checks starts, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS['followUp.redCi'].timeout} seconds. The text of each that passes goes to the follow-up's brief; one that does not pass is logged.` }),
        ...Object.fromEntries((['redCiFix', 'conflictFix'] as const).map((point) => [point, named(point === 'redCiFix' ? 'Commands that fix red CI' : 'Commands that solve a conflict', { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments, run in the pull request\'s worktree, which reads the pull request as JSON on stdin.' } }, 'A run step.'), required: ['run'] }, description: `${point === 'redCiFix' ? 'Commands the watcher runs before the agent where red checks are the only reason for a follow-up. Where each exits 0 and files changed, it commits and pushes them' : 'Commands the watcher runs before the agent where a merge conflicts only in generated files, on the default branch\'s side of each. Where each exits 0 and changed only those files, it pushes the merge'}, and no agent starts; else the agent starts and is told why. They run on this machine as you, outside any sandbox and on the pull request's files; each stops after ${POINTS[`followUp.${point}`].timeout / 60} minutes.` })])) }, 'The follow-up step\'s points; conflict is the project config\'s alone.')),
      merge: named('Around merging', fields({
        before: named('Checks before merging', { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments, which reads the merge as JSON on stdin and prints its verdict.' }, ext: pattern(EXTENSION_PROVIDER, 'An approved extension\'s check, <extension id>/<check>.'), atNever: { enum: [...AT_NEVER], default: 'hold', description: 'Where the merge row does not ask at critical risk: hold keeps the pull request open on its hold; merge merges past it and names the step.' } }, 'A run or ext step.'), oneOf: [{ required: ['run'] }, { required: ['ext'] }] }, description: `Checks the watcher runs after its built-in merge checks, the local config's after the user's and the project config's ext steps last; each stops after ${POINTS['merge.before'].timeout} seconds and a failure holds the merge.` }),
      }, 'The merge step\'s points.')),
      review: named('Around reviews', fields(Object.fromEntries((['before', 'findings'] as const).map((point) => [point, named(point === 'before' ? 'Checks before reviews' : 'Checks on review findings', { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments, which reads the review as JSON on stdin and prints its verdict.' }, ext: pattern(EXTENSION_PROVIDER, 'An approved extension\'s check, <extension id>/<check>.') }, 'A run or ext step.'), oneOf: [{ required: ['run'] }, { required: ['ext'] }] }, description: point === 'before' ? `Checks review.mts before runs before the reviewers, whose text goes to them as context; each stops after ${POINTS['review.before'].timeout / 60} minutes. One that fails is a warning, and stops the review of a critical change.` : `Checks review.mts findings runs after the reviewers, which may raise a finding to Important or Blocking, never lower one; each stops after ${POINTS['review.findings'].timeout / 60} minutes. One that fails is a warning, and fails the call for a critical change.` })])), 'The review step\'s points.')),
      pr: named('Around pull requests', fields({ before: named('Checks before pull requests', { type: 'array', maxItems: MAX_STEPS, items: { ...fields({ run: { type: 'array', minItems: 1, prefixItems: [pattern(PROGRAM, 'A program\'s name on PATH.')], items: { type: 'string' }, description: 'The program and its arguments, which reads the branch as JSON on stdin and prints its verdict.' }, ext: pattern(EXTENSION_PROVIDER, 'An approved extension\'s check, <extension id>/<check>.') }, 'A run or ext step.'), oneOf: [{ required: ['run'] }, { required: ['ext'] }] }, description: `Checks gate.mts runs after the gate passed, on the committed head; each stops after ${POINTS['pr.before'].timeout / 60} minutes. One that does not pass fails the gate, so the session opens no pull request.` }) }, 'The pull request step\'s points.')),
    }, 'Steps at the flow\'s hook points (packages/config/src/flow.mts POINTS); followUp.conflict is the project config\'s alone.'))),
    default: named('Flow used by default', ruled(`must be a shipped flow template: ${BUILTIN_TEMPLATES.join(', ')}`, { enum: [...BUILTIN_TEMPLATES], description: 'The flow template a run follows when neither its trigger nor a rule names one; the user and local configs set it.', default: d.flow.default })),
    select: named('Rules that pick flows', inCode('mergeSelectRules checks it, by the form flow.select', SELECT_SCHEMA)),
    triggers: named('What starts flows', inCode('mergeTriggers checks each trigger, by the form flow.triggers', TRIGGERS_SCHEMA)),
    batch: named('Building issues together', fields({
      enabled: named('Build related issues together', bool('On: the watcher builds related ready issues as one flow run and one pull request that closes each; a critical issue keeps its own run. Issues group by a cl:batch:<name> label or milestone first, else by the area their text names.', d.flow.batch.enabled)),
      flow: named('Flow for batches', inCode('its text tells one id from one per class', { oneOf: [pattern(TEMPLATE_ID, 'The flow template or chain id every batch follows, as builtin/implement-review.'), fields(Object.fromEntries(BATCH_RISKS.map((r) => [r, pattern(TEMPLATE_ID, `The flow template or chain id a batch of ${r} issues follows.`)])), 'A flow id per class of the batch, its highest; a critical issue never batches.')], default: d.flow.batch.flow, description: `The flow template or chain id a batch follows, one for every class or one per class (${BATCH_RISKS.join(', ')}); a class that names none follows the implement trigger's flow, else your first flow.select rule for its class alone, else flow.default.` })),
      issues: named('Most issues per batch', whole(RANGE.batchIssues, 'The most issues in one batch.', d.flow.batch.issues)),
      softFiles: named('Files that fill a batch', whole(RANGE.batchFiles, 'The files the issues of a batch name together before it takes no more issues.', d.flow.batch.softFiles)),
      hardFiles: named('Most files per batch', whole(RANGE.batchFiles, 'The most files a batch may change: a run past it opens no pull request and gives its issues back.', d.flow.batch.hardFiles)),
    }, 'Batches of related ready issues; the user, owner and local configs set it.')),
  }, 'The review gates, the follow-up cap and the hook points\' steps; a project config may only tighten the gates and add steps.')),
  gate: named('Gate commands', fields({
    minutes: named('Time limit per command', whole(RANGE.gateMinutes, 'The minutes one gate command of the workflow may run before it is ended.', d.gate.minutes)),
  }, 'The workflow\'s gate commands.')),
});
