// The setup the owner's config gives a task today, what of it changed since the last bench run, and what of the config a run's result
// would change (bench use).
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { git } from '@cedarloom/providers/session/worker';
import { originRepo, Refused, resolveConfig } from '@cedarloom/config/config';
import { localRules, organizationRules } from '@cedarloom/config/hook-settings';
import { type Agent, HOSTS } from '@cedarloom/hosts/registry';
import { escaped } from '@cedarloom/shared/child';
import { entryOf } from '@cedarloom/shared/order';
import { type Risk, RISKS, SIZES } from '@cedarloom/shared/ranks';
import { sameRepo } from '@cedarloom/shared/repository';
import { type Configuration, counts, labelOf, modelLabel, type Run, tokensOf } from '@cedarloom/watcher/bench-lines';
import { median } from '@cedarloom/shared/task-record';
import type { Suite } from '@cedarloom/watcher/bench-suite';
import { BENCH_HOSTS } from './hosts.mts';
import { failsOften, usdOf } from './measures.mts';
import { REGRESSION } from './regression.mts';
import { type Compared, compareRuns, type Held, HELD, pickOf, type ModelPick, shown, table, UNDECIDED } from './report.mts';
import { riskOf } from './suite.mts';
import { isObject } from '@cedarloom/shared/is-object';

type Config = ReturnType<typeof resolveConfig>;
// The flow Implement runs without one named: a replay stands for it, as each is one worker session on the task.
const PLAIN = 'builtin/implement';

// The config of repo's clone: the current one, else the path of its repos entry. undefined without that clone, or with a refused config,
// so its runs still show.
export function configOf(repo: string | null): Config | undefined {
  try {
    if (repo === null) return undefined;
    const project = sameRepo(originRepo(process.cwd()), repo) ? git(process.cwd(), 'rev-parse', '--show-toplevel') : entryOf(resolveConfig({ project: null, repo }), repo)?.path;
    return project === undefined || !existsSync(project) ? undefined : resolveConfig({ project });
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    console.error(`warning: the config is refused, so today's configuration is not marked: ${escaped((e.message.split('\n')[0] ?? '').trim())}`);
    return undefined;
  }
}

// The percent of bench.regression for repo: its clone's config's, else the user config's, REGRESSION with a refused one.
export function regressionPercent(repo: string | null): number {
  const config = configOf(repo);
  if (config !== undefined) return config.bench.regression;
  try { return resolveConfig({ project: null, ...(repo === null ? {} : { repo }) }).bench.regression; } catch (e) { if (!(e instanceof Refused)) throw e; return REGRESSION; }
}

// The flow an issue of risk runs today, by its class alone: the implement trigger's own, else the first flow.select rule that names no
// repository, path or label and takes the class, else flow.default. undefined for the plain one, which a replay stands for.
type SelectRule = Config['flow']['select'][number];
const general = ({ when }: Pick<SelectRule, 'when'>) => when.repo === undefined && when.paths === undefined && when.labels === undefined;
const triggered = (config: Config) => ((config.sources['flow.triggers.implement.flow'] ?? 'default') === 'default' ? undefined : config.flow.triggers['implement']?.flow);
function flowOf(config: Config, risk: Risk): string | undefined {
  const flow = triggered(config) ?? config.flow.select.find((rule) => general(rule) && (rule.when.risk === undefined || rule.when.risk.includes(risk)))?.template ?? config.flow.default;
  return flow === PLAIN ? undefined : flow;
}

// The configuration a task of a risk class runs in today: the build role's first candidate, in the flow of its class.
// shortcut: a candidate models.build names for one issue size alone is not looked at, until a run's advice is given per size.
export type Today = (risk: Risk) => Configuration | undefined;
export const todayOf = (config: Config | undefined): Today => (risk) => {
  const model = config?.models.levels.build[risk].candidates[0], flow = config === undefined ? undefined : flowOf(config, risk);
  return model === undefined ? undefined : { ...pickOf(model), variant: 'full', ...(flow === undefined ? {} : { flow }) };
};

// bench today: the configuration most tasks of suite run in today, by their risk class, medium without one, the lower class on a tie; and the models a run can
// take, those of the build role and of the grades on an agent whose tokens the bench reads, with the efforts each agent takes; k, the tries per task of bench.k; and the prices (pricesOf).
export function todayFor(config: Config, suite: Pick<Suite, 'name' | 'tasks' | 'risk'>, runs: Run[], repo: string | null): { suite: string; today: Configuration | null; levels: Record<Risk, Configuration | null>; models: ModelPick[]; efforts: Partial<Record<Agent, string[]>>; k: number; prices: Price[] } {
  const own = suite.tasks.map((t) => riskOf(t, suite)), count = (risk: Risk) => own.filter((r) => (r === 'unknown' ? 'medium' : r) === risk).length;
  const risk = RISKS.reduce((best, one) => (count(one) > count(best) ? one : best));
  const models = [...RISKS.flatMap((r) => config.models.levels.build[r].candidates.map(pickOf)), ...graded(config)].filter((m) => BENCH_HOSTS[m.agent].unread === undefined);
  const efforts = Object.fromEntries(models.map(({ agent }) => [agent, HOSTS[agent].efforts ?? []]));
  const levels = Object.fromEntries(RISKS.map((r) => [r, todayOf(config)(r) ?? null])) as Record<Risk, Configuration | null>;
  return { suite: suite.name, today: todayOf(config)(risk) ?? null, levels, models: [...new Map(models.map((m) => [modelLabel(m), m])).values()], efforts, k: config.bench.k, prices: pricesOf(runs, repo) };
}
const graded = ({ grades }: Config): ModelPick[] => Object.entries(grades).flatMap(([agent, rows]) => Object.values(rows).flat().map((row) => ({ agent: agent as ModelPick['agent'], ...row })));

// What a try of a model and effort takes on a task of one size (null: a task without one): the medians over its earlier error-free,
// uncontaminated runs in repo, of any suite, variant or flow. usd is null where one of those has no price.
export type Price = ModelPick & { size: string | null; tries: number; usd: number | null; ms: number; tokens: number };
export function pricesOf(runs: Run[], repo: string | null): Price[] {
  const earlier = runs.filter((r) => r.error === null && r.contaminated !== true && tokensOf(r) !== null && sameRepo(r.repo, repo));
  return [...Map.groupBy(earlier, (r) => JSON.stringify([modelLabel(r.configuration), r.size ?? null])).values()].map((own) => {
    const costs = own.map(usdOf);
    return { ...pickOf(own[0]!.configuration), size: own[0]!.size ?? null, tries: own.length, usd: costs.includes(null) ? null : median(costs as number[]), ms: Math.round(median(own.map((r) => r.wallMs))), tokens: Math.round(median(own.map((r) => tokensOf(r)!))) };
  });
}

export function todayLines({ suite, today, models, prices }: ReturnType<typeof todayFor>): string[] {
  const priced = new Set(prices.map(modelLabel)), unpriced = models.map(modelLabel).filter((m) => !priced.has(m));
  return [
    `${escaped(suite)}: ${today === null ? 'the build role names no candidate' : labelOf(today)}`,
    ...(prices.length ? table([['A TRY OF', 'SIZE', 'COST', 'TIME', 'TOKENS', 'RUNS'], ...prices.map((p) => [escaped(modelLabel(p)), escaped(p.size ?? '-'), shown(p.usd, 'usd'), shown(p.ms, 'ms'), shown(p.tokens, 'tokens'), String(p.tries)])]) : ['no earlier run in this repository: no price, time or tokens of a try']),
    ...(prices.length && unpriced.length ? [`no earlier run in this repository: ${escaped(unpriced.join(', '))}`] : []),
  ];
}

// What of the config decides how tasks are built, as a bench run keeps it: hashes of its model roles, its flows and its rules, and the
// models it knows by name.
export type Basis = { models: string; flow: string; rules: string; known: string[] };
export function basisOf(config: Config, repo: string | null): Basis {
  const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);
  return {
    models: hash(config.models), flow: hash([config.flow.default, config.flow.select, config.flow.gates, triggered(config) ?? null]),
    rules: hash([config.features.rules, organizationRules() ?? null, localRules(() => repo ?? undefined) ?? null]), known: [...new Set(graded(config).map((m) => `${m.agent}/${m.model}`))].toSorted(),
  };
}
// What changed since basis was kept: its parts, and the models named since then.
export type Changed = { parts: ('models' | 'flow' | 'rules')[]; models: string[] };
export function changedSince(basis: unknown, config: Config | undefined, repo: string | null): Changed | null {
  if (!isObject(basis) || !Array.isArray(basis['known']) || config === undefined) return null;
  const now = basisOf(config, repo), was = basis['known'] as unknown[];
  const parts = (['models', 'flow', 'rules'] as const).filter((part) => basis[part] !== now[part]), models = now.known.filter((m) => !was.includes(m));
  return parts.length || models.length ? { parts, models } : null;
}

// One value of a setting as bench use names it: a model, for one issue size where it says so; a reviewer that is a command; a flow.
type Used = ModelPick & { size?: string } | { command: string } | { flow: string };
type UsedKey = 'build' | 'review' | 'flow';
type HeldHere = Exclude<Held, 'flow' | 'sized'> | 'trigger';
// What bench use would change for a risk class: its pick; undecided, why its numbers are too thin to be sure of it, with the tries per task (k) that would
// likely decide it; each setting's value now and then; and those it cannot set, with why.
type UseClass = { risk: Risk; tasks: number; pick: string | null; configuration: Configuration | null; undecided: Compared['undecided']; k: number | null; changes: { key: UsedKey; current: Used[]; value: Used[] }[]; held: { key: UsedKey; reason: HeldHere }[] };
// set: the settings that hold those changes, as cedarloom config set takes them.
export type Use = { run: string; classes: UseClass[]; set: { key: string; value: unknown }[] };

const LATER = ['owner', 'local', 'project'];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sizedOf = (role: Config['models']['build']) => (role.sized ?? []).map((c) => ({ ...pickOf(c), size: c.size }));

// The pick of a class for each issue size whose tries decide on another model than the class's own does.
function sizesOf(runs: Run[], pick: Configuration, used: (runs: Run[]) => { compared: Compared; pick: Configuration | null }): (ModelPick & { size: string })[] {
  return SIZES.filter((size) => size !== 'L').flatMap((size) => {
    const { compared, pick: own } = used(runs.filter((r) => r.size === size));
    // A size's own candidate changes its model alone, so all else must be as in the class's pick.
    const swapped = own === null ? null : { ...own, ...pickOf(pick) };
    if (own?.effort !== undefined && pick.effort === undefined) delete swapped!.effort;
    return own !== null && compared.decided && modelLabel(own) !== modelLabel(pick) && labelOf(swapped!) === labelOf(pick) ? [{ ...pickOf(own), size }] : [];
  });
}

// The settings that make the winner of each risk class of runs, those of the bench run id, the one its tasks are built in. A setup that
// fails often wins nothing. The flow changes only where the run compared flows, the model of one size only where that size's tries decide on
// another one. Applies nothing.
export function useOf(id: string, runs: Run[], config: Config): Use {
  const used = (own: Run[]) => {
    const fit = [...Map.groupBy(own.filter(counts), (r) => labelOf(r.configuration)).values()].filter((tries) => !failsOften(tries)).flat();
    const compared = compareRuns(fit);
    return { compared, pick: fit.find((r) => labelOf(r.configuration) === compared.pick)?.configuration ?? null };
  };
  const set: Use['set'] = [], flows: { risk: Risk; template: string }[] = [];
  const classes = RISKS.flatMap((risk): UseClass[] => {
    const own = runs.filter((r) => r.risk === risk && counts(r));
    if (!own.length) return [];
    const { compared, pick } = used(own);
    const about = { risk, tasks: new Set(own.map((r) => r.task)).size, pick: compared.pick, configuration: pick, undecided: compared.undecided, k: compared.k };
    if (pick === null) return [{ ...about, changes: [], held: [] }];
    const { build: { [risk]: build }, review: { [risk]: review } } = config.models.levels;
    const sizes = sizesOf(own, pick, used), wanted: (UseClass['changes'][number] & { held: HeldHere | null; apply: () => void })[] = [];
    const layered = (rows: { layer: string; byRisk?: true; shadowed?: true }[]) => (rows.some((r) => LATER.includes(r.layer) || r.shadowed === true) ? 'layer' as const : rows.some((r) => r.layer === 'user' && r.byRisk !== true) ? 'flat' as const : null);
    const effort = (models: ModelPick[]) => (models.some((m) => BENCH_HOSTS[m.agent].needsEffort && m.effort === undefined) ? 'effort' as const : null);
    const want = (key: UsedKey, current: Used[], value: Used[], held: HeldHere | null, apply: () => void) => { if (!same(current, value)) wanted.push({ key, current, value, held, apply }); };
    const models = [pickOf(pick), ...sizes];
    want('build', [...build.candidates.map(pickOf), ...sizedOf(build)], models, effort(models) ?? layered([build]), () => { set.push({ key: `models.build.${risk}`, value: [pickOf(pick), ...sizes.map((c) => ({ ...c, bench: `bench run ${id}` }))] }); });
    if (pick.review !== undefined) {
      const reviewer = pickOf(pick.review);
      want('review', review.flatMap((r): Used[] => ('candidates' in r ? r.candidates.map(pickOf) : [{ command: r.command }])), [reviewer], effort([reviewer]) ?? layered(review), () => { set.push({ key: `models.review.${risk}`, value: [[reviewer]] }); });
    }
    if (new Set(own.map((r) => r.configuration.flow)).size > 1) {
      const template = pick.flow ?? PLAIN, project = config.flow.select.some((rule) => rule.layer !== 'user' && general(rule) && (rule.when.risk === undefined || rule.when.risk.includes(risk)));
      want('flow', [{ flow: flowOf(config, risk) ?? PLAIN }], [{ flow: template }], triggered(config) !== undefined ? 'trigger' : project ? 'layer' : null, () => { flows.push({ risk, template }); });
    }
    // What the pick differs in that no setting here holds, so its models alone were not measured.
    const more = pick.variant !== 'full' || [pick.version, pick.settings, pick.tokenCap].some((v) => v !== undefined);
    // The settings of a pick were measured together: where one is held, the others are too.
    if (more || wanted.some((w) => w.held !== null)) return [{ ...about, changes: [], held: wanted.map((w) => ({ key: w.key, reason: more ? 'variant' : w.held ?? 'pair' })) }];
    for (const w of wanted) w.apply();
    return [{ ...about, changes: wanted.map(({ key, current, value }) => ({ key, current, value })), held: [] }];
  });
  if (flows.length) set.push({ key: 'flow.select', value: selectWith(config, flows) });
  return { run: id, classes, set };
}

// The user's flow.select with a rule for each class of flows, before the first rule that asks for no repository, path or label, so a rule
// for those still wins; a rule for one of these classes alone goes.
function selectWith(config: Config, flows: { risk: Risk; template: string }[]): object[] {
  const mine = config.flow.select.filter((rule) => rule.layer === 'user' && !(general(rule) && rule.when.risk?.length === 1 && flows.some(({ risk }) => rule.when.risk![0] === risk)));
  const at = mine.findIndex(general), rules = mine.map(({ when, template, step }) => ({ when, template, ...(step === undefined ? {} : { step }) }));
  return rules.toSpliced(at === -1 ? rules.length : at, 0, ...flows.map(({ risk, template }) => ({ when: { risk: [risk] }, template })));
}

const usedLabel = (u: Used) => ('flow' in u ? u.flow : 'command' in u ? u.command : `${modelLabel(u)}${u.size === undefined ? '' : ` for size ${u.size}`}`);
const HELD_HERE = { ...HELD, trigger: 'flow.triggers.implement.flow names the flow of every issue: change it there' };
export function useLines({ classes, set }: Use): string[] {
  if (!classes.length) return ['no try of this run that counts has a risk class'];
  return [
    ...classes.flatMap((c) => [
      `${c.risk}: ${c.pick === null ? 'no configuration solved a task without failing often' : c.pick}`,
      ...(c.undecided === null ? [] : [`  the data is thin: ${UNDECIDED[c.undecided](c.pick!, c.k)}`]),
      ...c.changes.map((x) => `  ${x.key}: ${escaped(x.current.map(usedLabel).join(', ') || 'none')} -> ${escaped(x.value.map(usedLabel).join(', '))}`),
      ...c.held.map((x) => `  no ${x.key} change: ${HELD_HERE[x.reason]}`),
      ...(c.pick !== null && !c.changes.length && !c.held.length ? ['  used today already'] : []),
    ]),
    ...set.map((s) => `cedarloom config set ${s.key} '${JSON.stringify(s.value).replaceAll("'", "'\\''")}'`),
  ];
}
