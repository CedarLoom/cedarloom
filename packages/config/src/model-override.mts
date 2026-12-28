// A task's model override (docs/watcher/start-order.md#model-override): the vendor (agent), model or grade, and effort its build, review and
// verify steps run on instead of what its risk class picks. Pure: the watcher reads the labels and who added them, and records what
// resolveRunModels gives in the run's start (run.started.models), which each step's start reads.
import { AGENTS, type Agent, HOSTS, workerOf } from '@cedarloom/hosts/registry';
import type { Candidate } from './account-usage.mts';
import { EFFORT_ORDER, rankOf } from '@cedarloom/shared/ranks';
import { escaped } from '@cedarloom/shared/child';
import { type AgentFlowStep, type FlowStep, isAgentStep, type MergeFlowStep } from './flow.mts';
import { type Risk } from '@cedarloom/shared/ranks';
import shipped from './models.json' with { type: 'json' };

const GRADE_ORDER = ['fast', 'standard', 'frontier'] as const;
type Grade = (typeof GRADE_ORDER)[number];
type Row = { model: string; effort?: string };
type Table = { [A in Agent]?: Partial<Record<Grade, Row | Row[]>> };
// The step roles an override names; a label or edit without one names the whole task.
export const OVERRIDE_STEPS = ['build', 'review', 'verify'] as const;
export type OverrideStep = (typeof OVERRIDE_STEPS)[number];
type Scope = OverrideStep | 'task';
// The step roles of a flow step that review a change.
export const REVIEWS = new Set(['review', 'recheck', 'securityReview']);
// The step role of an override a step runs under: its modelRole where that is one, else by its role a review's or security review's
// review, a recheck's verify, any other's build.
export const overrideStep = (step: AgentFlowStep | MergeFlowStep): OverrideStep | null => {
  const role = step.modelRole ?? (step.role === 'recheck' ? 'verify' : REVIEWS.has(step.role ?? '') ? 'review' : 'build');
  return role === 'build' || role === 'review' || role === 'verify' ? role : null;
};
// The step roles of a flow plan that an override sets: those of its skill, instruction and merge steps, parallel branches too, that name no agent and
// model of their own, in the order of OVERRIDE_STEPS.
export function overrideSteps(plan: { steps: readonly FlowStep[] }): OverrideStep[] {
  const found = new Set<OverrideStep>();
  const walk = (steps: readonly FlowStep[]): void => {
    for (const s of steps) {
      if (s.kind === 'parallel') s.branches.forEach((b) => walk(b.steps));
      else if ((isAgentStep(s) || s.kind === 'merge') && !(s.agent !== undefined && s.model !== undefined)) { const role = overrideStep(s); if (role) found.add(role); }
    }
  };
  walk(plan.steps);
  return OVERRIDE_STEPS.filter((s) => found.has(s));
}
// What an override asks of one scope: a target (an agent, a model with or without its agent, or a grade), an effort, a vendor, or any of them.
type Pick = { agent?: Agent; model?: string; grade?: Grade; effort?: string; vendor?: Agent };
// The kinds of override text, each a label prefix (labels.model, labels.effort, labels.vendor) and a stored text's start.
const KINDS = ['model', 'effort', 'vendor'] as const;
export type Kind = (typeof KINDS)[number];
type Asked = Partial<Record<Scope, Pick>>;
// Where an override comes from: a tracker label, the owner's `cedarloom model set` on this machine, from the CLI or the app, or the
// models of the flow trigger that started the run (by: its name).
export const OVERRIDE_SOURCES = ['label', 'cli', 'app', 'trigger'] as const;
export type Source = { from: (typeof OVERRIDE_SOURCES)[number]; by?: string; asked: Asked; text: string[] };
type Model = Candidate & { effort?: string };
// One step's models as the run's start records them: its candidates, where they came from and what asked for them.
type StepModels = { candidates: Model[]; from: Source['from']; by?: string; asked: string[] };
export type RunModels = Partial<Record<OverrideStep, StepModels>> & { ignored?: { what: string; why: string }[] };

// A model name as a label or the CLI gives it: letters, digits, ., _, :, - and / (an OpenCode open model's owner/name).
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;
const isGrade = (v: string): v is Grade => (GRADE_ORDER as readonly string[]).includes(v);
const isAgent = (v: string): v is Agent => (AGENTS as readonly string[]).includes(v);
const isStep = (v: string): v is OverrideStep => (OVERRIDE_STEPS as readonly string[]).includes(v);

// A target (a grade, an agent, agent/model or a model) as a pick, or why it is none.
function targetOf(text: string): Pick | string {
  const t = text.trim();
  if (isGrade(t.toLowerCase())) return { grade: t.toLowerCase() as Grade };
  if (isAgent(t.toLowerCase())) return { agent: t.toLowerCase() as Agent };
  const slash = t.indexOf('/');
  const head = slash > 0 ? t.slice(0, slash).toLowerCase() : '';
  if (isAgent(head)) return MODEL.test(t.slice(slash + 1)) ? { agent: head, model: t.slice(slash + 1) } : `${t} names no model after ${head}/`;
  return MODEL.test(t) ? { model: t } : `${t} is no grade (${GRADE_ORDER.join(', ')}), agent (${AGENTS.join(', ')}), model or agent/model`;
}
// An effort an override may set: one of Claude's or Codex's (low is neither's, and ranks only).
const EFFORT_NAMES: string[] = EFFORT_ORDER.slice(1);
const effortOf = (text: string): string | null => (EFFORT_NAMES.includes(text.trim().toLowerCase()) ? text.trim().toLowerCase() : null);

// The picks of a list of override texts, each `[<step>:]<target>` of kind model, `[<step>:]<effort>` of kind effort or `[<step>:]<agent>`
// of kind vendor, and what each text that counts for nothing is: one that does not parse, and both of two texts that set the same field
// of the same scope.
function picksOf(texts: { kind: Kind; value: string; what: string }[]): { asked: Asked; problems: { what: string; why: string }[] } {
  const asked: Asked = {}, problems: { what: string; why: string }[] = [];
  const seen = new Map<string, string>();
  const dropped = new Set<string>();
  const parsed: { scope: Scope; field: Kind; pick: Pick; what: string }[] = [];
  for (const { kind, value, what } of texts) {
    const at = value.indexOf(':');
    const first = at > 0 ? value.slice(0, at).toLowerCase() : '';
    const scope: Scope = isStep(first) ? first : 'task';
    const rest = scope === 'task' ? value : value.slice(at + 1);
    const field = kind;
    let pick: Pick | string;
    if (kind === 'model') pick = targetOf(rest);
    else if (kind === 'vendor') pick = isAgent(rest.trim().toLowerCase()) ? { vendor: rest.trim().toLowerCase() as Agent } : `${rest} is no vendor (${AGENTS.join(', ')})`;
    else { const e = effortOf(rest); pick = e === null ? `${rest} is no effort (${EFFORT_NAMES.join(', ')})` : { effort: e }; }
    if (typeof pick === 'string') { problems.push({ what, why: pick }); continue; }
    const key = `${scope} ${field}`;
    const other = seen.get(key);
    if (other !== undefined) { dropped.add(key); problems.push({ what, why: `conflicts with ${other}` }); continue; }
    seen.set(key, what);
    parsed.push({ scope, field, pick, what });
  }
  for (const p of parsed) {
    if (dropped.has(`${p.scope} ${p.field}`)) { problems.push({ what: p.what, why: 'conflicts with another of the same scope' }); continue; }
    asked[p.scope] = { ...asked[p.scope], ...p.pick };
  }
  return { asked, problems };
}

// An issue's label as a record shows it: control and format characters replaced, cut at 100 characters.
const shownLabel = (name: string) => escaped(name).slice(0, 100);
// A refusal as a record shows it, within run.started.models' 300 characters a text (packages/flow/src/journal.mts).
export const shownIgnored = ({ what, why }: { what: string; why: string }) => ({ what: escaped(what).slice(0, 300), why: escaped(why).slice(0, 300) });

// The override labels among an issue's labels: each named <prefix>:<value> of the model, effort or vendor prefix (labels.model,
// labels.effort, labels.vendor), case aside. Each counts as a source of its own where its last addition (added, the issue provider's label history) came from a login
// trusted accepts (write access, or trustedAuthors), not while a job of its task ran (ran: a worker acts as the owner's login), and the
// label was not changed after it, as a rename to it would; any other is ignored with why. Of the labels that count, one that does not
// parse is ignored, and so are both of two that set the same field of the same scope (picksOf).
export function labelSources(labels: string[], prefixes: Record<Kind, string>, added: { label: string; at: string; labelUpdatedAt: string; actor: string | null }[], trusted: (login: string) => boolean, ran: (at: string) => boolean): { sources: Source[]; ignored: { what: string; why: string }[] } {
  // The longer prefix wins where one names the other's start (cl and cl:effort).
  const kindOf = (name: string): Kind | null => KINDS.filter((k) => name.toLowerCase().startsWith(`${prefixes[k].toLowerCase()}:`)).sort((a, b) => prefixes[b].length - prefixes[a].length)[0] ?? null;
  const ignored: { what: string; why: string }[] = [];
  const counted: { kind: Kind; value: string; what: string; by: string }[] = [];
  for (const name of labels) {
    const kind = kindOf(name);
    if (!kind) continue;
    const what = shownLabel(name);
    const last = added.filter((e) => e.label.toLowerCase() === name.toLowerCase()).at(-1);
    if (!last) { ignored.push({ what, why: 'its addition is not in the label history read' }); continue; }
    // A provider that cannot date a label's change (GitLab, Gitea, Forgejo) gives a time after any addition: a rename by someone
    // without write access could have made it, so it counts for nothing (packages/contracts/src/tracker.mts LabelHistory).
    if (Date.parse(last.labelUpdatedAt) > Date.parse(last.at)) { ignored.push({ what, why: 'the label was changed after its addition, as a rename to it would' }); continue; }
    if (last.actor === null || !trusted(last.actor)) { ignored.push({ what, why: `added by ${shownLabel(last.actor ?? 'no actor')}, who has no write access` }); continue; }
    if (ran(last.at)) { ignored.push({ what, why: 'added while a job of its task ran, as a worker could have' }); continue; }
    counted.push({ kind, value: name.slice(prefixes[kind].length + 1), what, by: last.actor });
  }
  const { problems } = picksOf(counted);
  const sources = counted.filter((t) => !problems.some((p) => p.what === t.what)).map((t): Source => ({ from: 'label', by: t.by, asked: picksOf([t]).asked, text: [t.what] }));
  return { sources, ignored: [...ignored, ...problems].map(shownIgnored) };
}

// The owner's override of a task as stored on this machine (overrides.json): texts, each model:<value>, effort:<value> or vendor:<value>, a value as a
// label's after its prefix, its kind in any case. Their sources, one per text as a label's, or why one of them makes none.
export function storedSources(texts: string[], from: 'cli' | 'app' = 'cli'): Source[] | { problems: { what: string; why: string }[] } {
  const parsed = texts.map((t) => ({ kind: t.slice(0, t.indexOf(':')).toLowerCase(), value: t.slice(t.indexOf(':') + 1), what: shownLabel(t) }));
  const kinded = parsed.filter((t): t is typeof t & { kind: Kind } => (KINDS as readonly string[]).includes(t.kind) && t.value !== '');
  const bad = parsed.filter((t) => !kinded.includes(t as (typeof kinded)[number])).map((t) => ({ what: t.what, why: 'not model:<value>, effort:<value> or vendor:<value>' }));
  const all = [...bad, ...picksOf(kinded).problems];
  if (all.length || !texts.length) return { problems: all.length ? all : [{ what: '', why: 'no override given' }] };
  return kinded.map((t) => ({ from, asked: picksOf([t]).asked, text: [t.what] }));
}

// Each agent's models per grade, as the grade table lists them: what the app names a grade by.
export const gradeModels = ({ agents, grades }: { agents: Agent[]; grades: Table }): Record<string, Record<string, string[]>> =>
  Object.fromEntries(agents.map((a) => [a, Object.fromEntries(Object.entries(grades[a] ?? {}).map(([g, rows]) => [g, [rows].flat().map((r) => r?.model ?? '')]))]));

// A grade's rows on agent, each a candidate; OpenCode's grade names none, as a role's grade does (settings-roles.mts graded).
const rowsOf = (table: Table, agent: Agent, grade: Grade): Model[] => {
  if (HOSTS[agent].grade === 'openModels') return [];
  const row = table[agent]?.[grade];
  return (row === undefined ? [] : Array.isArray(row) ? row : [row]).map((r) => ({ agent, model: r.model, ...(r.effort === undefined ? {} : { effort: r.effort }) }));
};
// The highest grade whose row on c's agent names c's model, -1 for none.
const gradeIndex = (table: Table, c: Candidate) => GRADE_ORDER.reduce((best, g, i) => (rowsOf(table, c.agent, g).some((r) => r.model.toLowerCase() === c.model.toLowerCase()) ? i : best), -1);
// The grade of c's model on its agent, the highest whose row names it; null for a model no row names, and for each of an agent whose
// grades list open models, whose names there are not the ones it runs.
export const gradeOf = (table: Table, c: Candidate): Grade | null => GRADE_ORDER[gradeIndex(table, c)] ?? null;
const effortIndex = (c: { effort?: string | undefined }) => rankOf(c.effort ?? '', EFFORT_ORDER);
// Whether an agent's candidates carry an effort of their own: Antigravity's and OpenCode's carry it in the model name.
const takesEffort = (agent: Agent) => HOSTS[agent].efforts !== null;
const effortOn = (agent: Agent, effort: string) => HOSTS[agent].efforts?.includes(effort) ?? false;
// Whether the agent's worker takes the model by its own rule (contract.mts workerOf), for a model no grade row lists.
const fits = (agent: Agent, model: string) => {
  try {
    workerOf({ agent, model });
    return true;
  } catch {
    return false;
  }
};

// The candidates pick names: a grade's rows on the config's agents (agent's alone where it names one); a model on the agent that names it
// (the last of agents whose grade table lists it, base's candidate of that agent and model, or the agent it names); an agent alone,
// base's candidates there, else its row of base's grade; an effort alone, base. An effort replaces each candidate's where its agent
// takes it, and leaves out a candidate whose agent takes efforts but not this one; Antigravity's and OpenCode's candidates keep theirs,
// which their model names carry. Why it names none: an agent the user config does not name, a model no grade row lists without its
// agent, or an effort no candidate's agent takes.
function resolvePick(pick: Pick, base: Model[], { agents, grades }: { agents: Agent[]; grades: Table }): Model[] | string {
  if (pick.agent !== undefined && !agents.includes(pick.agent)) return `${pick.agent} is not among the agents of the user config (${agents.join(', ')})`;
  const on = pick.agent === undefined ? agents : [pick.agent];
  let found: Model[];
  if (pick.grade !== undefined) found = on.flatMap((a) => rowsOf(grades, a, pick.grade as Grade));
  else if (pick.model !== undefined) {
    const model = pick.model.toLowerCase();
    const same = (c: Model) => on.includes(c.agent) && c.model.toLowerCase() === model;
    const listed = on.flatMap((a) => GRADE_ORDER.flatMap((g) => rowsOf(grades, a, g))).filter(same);
    const own = base.find(same);
    found = listed.length ? [listed.at(-1)!] : own ? [own] : pick.agent !== undefined ? [{ agent: pick.agent, model: pick.model }] : [];
    if (!found.length) return `${pick.model} is in no grade row of ${on.join(', ')}: name it as agent/model`;
    // A model another agent's grade row lists, and none of this agent's, is one this agent does not serve.
    const serves = pick.agent === undefined || listed.length || own || (fits(pick.agent, pick.model) && !agents.some((a) => a !== pick.agent && GRADE_ORDER.some((g) => rowsOf(grades, a, g).some((r) => r.model.toLowerCase() === model))));
    if (!serves) return `${pick.agent} does not serve ${pick.model}`;
    found = found.map((c) => (c.effort !== undefined || !takesEffort(c.agent) ? c : { ...c, effort: base.find((b) => b.agent === c.agent)?.effort ?? HOSTS[c.agent].defaultEffort ?? 'medium' }));
  } else if (pick.agent !== undefined) {
    const there = base.filter((c) => c.agent === pick.agent);
    const known = Math.max(-1, ...base.map((c) => gradeIndex(grades, c)));
    const level = GRADE_ORDER[known < 0 ? 1 : known] as Grade;
    found = there.length ? there : rowsOf(grades, pick.agent, level);
  } else found = base;
  if (!found.length) return pick.agent !== undefined && pick.grade !== undefined ? `${pick.agent} has no ${pick.grade} model` : `${[pick.agent, pick.grade].filter(Boolean).join(' ')} names no candidate in the grade table`;
  const effort = pick.effort;
  if (effort === undefined) return found;
  const kept = found.flatMap((c) => (!takesEffort(c.agent) ? [c] : effortOn(c.agent, effort) ? [{ ...c, effort }] : []));
  return kept.length ? kept : `effort ${effort} is not one ${[...new Set(found.map((c) => c.agent))].join(' or ')} takes`;
}

// Why candidates run below base, or null: each must rank at least base's strongest of its kind. A candidate of an agent with a rank
// (Claude's: model, then effort) against base's of that agent; any other, and one where base has none, by the grade table (the highest grade
// whose row names its model), then, at base's top grade, by effort where both carry one. A model in no grade row has no known level and
// runs below any floor.
function belowFloor(candidates: Model[], base: Model[], grades: Table): string | null {
  const topGrade = Math.max(-1, ...base.map((c) => gradeIndex(grades, c)));
  const top = base.filter((c) => gradeIndex(grades, c) === topGrade);
  const topEffort = Math.max(-1, ...top.map(effortIndex));
  const shown = (c: Model) => [c.agent, c.model, c.effort].filter(Boolean).join(' ');
  for (const c of candidates) {
    const { rank } = HOSTS[c.agent];
    const strongest = rank && base.filter((b) => b.agent === c.agent).sort((a, b) => rank(b) - rank(a))[0];
    if (strongest) { if (rank(c) < rank(strongest)) return `${shown(c)} ranks below ${shown(strongest)}`; continue; }
    const g = gradeIndex(grades, c);
    if (g < 0) return `${shown(c)} is in no grade row, so its level is not known`;
    if (g < topGrade || (g === topGrade && c.effort !== undefined && effortIndex(c) < topEffort)) return `${shown(c)} ranks below ${shown(top.find((b) => effortIndex(b) === topEffort) ?? top[0]!)}`;
  }
  return null;
}
// Whether a step's override may not go below its class: review and verify always, every step of critical work.
const floored = (step: OverrideStep, risk: Risk) => risk === 'critical' || step !== 'build';
// The floor where a class lists no model: what the shipped config builds that class on (models.json), on every agent of the grade table.
function shippedBuild(risk: Risk, grades: Table): Model[] {
  const { grade, effort } = shipped.models.build[risk];
  return AGENTS.flatMap((agent) => rowsOf(grades, agent, grade as Grade).map((c) => (effortOn(agent, effort[0]!) ? { ...c, effort: effort[0]! } : c)));
}

// The class models of each step role at risk, which floor an override and are the base of an agent or effort alone: review's are its
// reviewers' that run a worker, else build's (command reviewers only); verify's floor also counts review's, as a recheck merge step
// runs on them.
type Reviewer = { candidates: Model[] } | { command: unknown };
export function classModels(models: { build: { candidates: Model[] }; review: Reviewer[]; levels?: { build: Record<Risk, { candidates: Model[] }>; review: Record<Risk, Reviewer[]>; verify: Record<Risk, { candidates: Model[] }> } | undefined }, risk: Risk): { bases: Record<OverrideStep, Model[]>; floors: Record<OverrideStep, Model[]> } {
  const { levels } = models;
  const build = levels?.build[risk].candidates ?? models.build.candidates;
  const reviewers = (levels?.review[risk] ?? models.review).flatMap((r) => ('command' in r ? [] : r.candidates));
  const review = reviewers.length ? reviewers : build;
  const verify = levels?.verify[risk].candidates ?? [];
  return { bases: { build, review, verify }, floors: { build, review, verify: [...verify, ...review] } };
}

// Why a step's stored override runs below its floor at risk, or null: the run's risk can rise after the override was resolved.
export function overrideBelow(step: OverrideStep, candidates: Model[], floors: Record<OverrideStep, Model[]>, risk: Risk, grades: Table): string | null {
  const below = floored(step, risk) ? belowFloor(candidates, floors[step].length ? floors[step] : shippedBuild(risk, grades), grades) : null;
  return below === null ? null : `${below}, the floor of ${step} at ${risk}`;
}

// What a pick sets: its target (agent, model or grade, as one), its effort and its vendor, each a field of its own.
const targetPart = ({ agent, model, grade }: Pick): Pick => ({ ...(agent === undefined ? {} : { agent }), ...(model === undefined ? {} : { model }), ...(grade === undefined ? {} : { grade }) });
const hasTarget = (p: Pick) => Object.keys(targetPart(p)).length > 0;
type Field = { pick: Pick; source: Source; what: string[] };

// Each step's models under the sources, lowest precedence first: per field (target, effort), the step's own pick wins over the task's,
// and within one scope a later source over an earlier one. The candidates its pick resolves to on the step's class candidates (bases),
// unless it names none or, where the step is floored, runs below its floor (floors, by default its class candidates). A step the sources leave alone, or whose pick is refused, keeps
// its class's models and is left out; ignored lists each refusal. from is the source of the step's target, else of its effort.
export function resolveRunModels(sources: Source[], bases: Record<OverrideStep, Model[]>, risk: Risk, cfg: { agents: Agent[]; grades: Table }, floors: Record<OverrideStep, Model[]> = bases, steps: readonly OverrideStep[] = OVERRIDE_STEPS): RunModels {
  const fields = new Map<string, Field>();
  for (const source of sources) for (const [scope, pick] of Object.entries(source.asked) as [Scope, Pick][]) {
    if (hasTarget(pick)) fields.set(`${scope} target`, { pick: targetPart(pick), source, what: source.text });
    if (pick.effort !== undefined) fields.set(`${scope} effort`, { pick: { effort: pick.effort }, source, what: source.text });
    if (pick.vendor !== undefined) fields.set(`${scope} vendor`, { pick: { vendor: pick.vendor }, source, what: source.text });
  }
  const out: RunModels = {};
  const ignored: { what: string; why: string }[] = [];
  for (const step of steps) {
    const target = fields.get(`${step} target`) ?? fields.get('task target');
    const effort = fields.get(`${step} effort`) ?? fields.get('task effort');
    const vendor = fields.get(`${step} vendor`) ?? fields.get('task vendor');
    const source = (target ?? effort ?? vendor)?.source;
    if (!source) continue;
    const pick: Pick = { ...target?.pick, ...effort?.pick };
    const asked = [...new Set([...(target?.what ?? []), ...(effort?.what ?? []), ...(vendor?.what ?? [])])];
    const what = `${step}: ${asked.join(', ')}`;
    if (vendor?.pick.vendor !== undefined) {
      if (pick.agent !== undefined && pick.agent !== vendor.pick.vendor) { ignored.push({ what, why: `vendor ${vendor.pick.vendor} and target ${pick.agent} name two vendors` }); continue; }
      pick.agent = vendor.pick.vendor;
    }
    const base = bases[step];
    const resolved = resolvePick(pick, base, cfg);
    if (typeof resolved === 'string') { ignored.push({ what, why: resolved }); continue; }
    const below = overrideBelow(step, resolved, floors, risk, cfg.grades);
    if (below) { ignored.push({ what, why: below }); continue; }
    out[step] = { candidates: resolved, from: source.from, ...(source.by === undefined ? {} : { by: source.by }), asked };
  }
  if (ignored.length) out.ignored = ignored.map(shownIgnored);
  return out;
}
