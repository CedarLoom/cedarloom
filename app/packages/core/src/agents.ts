import { AGENTS, TAKES_EFFORT } from '@cedarloom/hosts/agents';
import { EFFORT_ORDER } from '@cedarloom/shared/ranks';
import { z } from 'zod';
import { ChoiceRisk } from './choices.ts';
import { ConfigLayer, type ConfigScope } from './config.ts';
import type { Refusal } from './finding.ts';

/** The agents cedarloom's config schema names. */
export const KnownAgent = z.enum(AGENTS);

export { AGENT_NAMES } from '@cedarloom/config/agent-names';
export { inSession, INSTALL_PAGES, SESSION_MARKS } from '@cedarloom/hosts/agents';

/** The effort levels to pick beside empty (not set), the least first. */
export const EFFORT_LEVELS = EFFORT_ORDER;

/** The grades a model role may name, the weakest first. */
export const ModelGrade = z.enum(['fast', 'standard', 'frontier']);
export type ModelGrade = z.infer<typeof ModelGrade>;

/** Every model role the config knows, as `models.<role>`. */
export const ModelRole = z.enum([
  'build',
  'review',
  'verify',
  'light',
  'judge',
  'improve',
  'analyze',
  'triage',
  'fableFallback',
]);
export type ModelRole = z.infer<typeof ModelRole>;

// Roles a repository's project config (cedarloom.json) may set; the others spend this machine's usage.
const PROJECT_MODEL_ROLES: ReadonlySet<ModelRole> = new Set(['build', 'review', 'verify', 'light']);

// effort: none for an agent without effort levels.
const ShowCandidate = z.object({ agent: z.string(), model: z.string(), effort: z.string().optional() });
// grade and effort: set where the role names a grade, effort where it names one for it.
const ShowRole = z.object({
  grade: z.string().optional(),
  effort: z.object({ low: z.string(), high: z.string() }).optional(),
  candidates: z.array(ShowCandidate),
  layer: ConfigLayer,
});
const ShowReviewer = z.union([ShowRole, z.object({ command: z.string(), layer: ConfigLayer })]);
const perRisk = <T extends z.ZodType>(entry: T) =>
  z.object({ low: entry, medium: entry, high: entry, critical: entry });
const ShowRow = z.object({ model: z.string(), effort: z.string().optional() });
// An opencode grade lists several open-weight models.
const ShowGrade = z.union([ShowRow, z.array(ShowRow)]);

/** `cedarloom config show --json`: model roles with layers, grades and repo. */
export const ConfigShow = z.object({
  repo: z.string().nullable(),
  // bytes: the file's size; room: the bytes it leaves of instructionLimit, neither for a file that cannot be read. error: why the
  // rules hook does not add the layer.
  instructions: z.array(
    z.object({
      name: z.string(),
      file: z.string(),
      bytes: z.number().optional(),
      room: z.number().optional(),
      error: z.string().optional(),
    }),
  ),
  instructionLimit: z.number(),
  agents: z.array(z.string()),
  grades: z.record(z.string(), z.record(z.string(), ShowGrade)),
  models: z.object({
    // build, review and verifier: the app reads `levels`, the JSON contract promises them to other readers.
    build: ShowRole,
    review: z.array(ShowReviewer),
    light: ShowRole,
    judge: ShowRole,
    improve: ShowRole,
    analyze: ShowRole,
    triage: ShowRole,
    levels: z.object({
      build: perRisk(ShowRole),
      review: perRisk(z.array(ShowReviewer)),
      verify: perRisk(ShowRole),
    }),
    fableFallback: z.union([z.literal('wait'), ShowCandidate]),
  }),
  verifier: ShowCandidate,
});
export type ConfigShow = z.infer<typeof ConfigShow>;

const ShownCandidate = z.strictObject({ agent: z.string(), model: z.string(), effort: z.string().nullable() });

// One model or reviewer in effect: its grade where it names one, its candidates in preference order (or a command
// reviewer's command) and the deciding layer.
const ModelInEffect = z.strictObject({
  layer: ConfigLayer,
  grade: z.string().nullable(),
  /** The upper end of the grade's effort range; the candidates hold the lower one. */
  effortTo: z.string().nullable(),
  candidates: z.array(ShownCandidate),
  command: z.string().nullable(),
});
export type ModelInEffect = z.infer<typeof ModelInEffect>;

/** What a role runs for a risk class; `risk` null where every class runs the same. */
const RoleInEffect = z.strictObject({
  role: ModelRole.exclude(['fableFallback']),
  risk: ChoiceRisk.nullable(),
  models: z.array(ModelInEffect),
});
type RoleInEffect = z.infer<typeof RoleInEffect>;

/**
 * The read of the models topic of Settings: the watched repository whose clone it ran in, which the local and project layers need, known
 * agents and CLI-reported models per agent, what each model role runs and what follows a full Fable bucket (null waits).
 */
export const AgentSetup = z.strictObject({
  repo: z.string().nullable(),
  agents: z.array(z.string()),
  knownModels: z.record(z.string(), z.array(z.string())),
  inEffect: z.array(RoleInEffect),
  fableFallback: ShownCandidate.nullable(),
});
export type AgentSetup = z.infer<typeof AgentSetup>;

const GRADE_ORDER = ['frontier', 'standard', 'fast'] as const;

const toCandidate = ({ agent, model, effort }: z.infer<typeof ShowCandidate>) => ({
  agent,
  model,
  effort: effort ?? null,
});

// Adds `value` to a per-key ordered set if absent.
const remember = (map: Map<string, string[]>, key: string, value: string): void => {
  const list = map.get(key) ?? [];
  if (!list.includes(value)) list.push(value);
  map.set(key, list);
};

// Collects known agents and models per agent from grades and the candidates in effect.
const knownOf = (
  shown: ConfigShow,
  candidates: readonly z.infer<typeof ShownCandidate>[],
): { agents: string[]; knownModels: Record<string, string[]> } => {
  const agentSet = new Set<string>([...KnownAgent.options, ...shown.agents, ...Object.keys(shown.grades)]);
  const models = new Map<string, string[]>();
  for (const [agent, grades] of Object.entries(shown.grades)) {
    const names = [...GRADE_ORDER.filter((g) => Object.hasOwn(grades, g)), ...Object.keys(grades)];
    for (const grade of names) {
      const entry = grades[grade];
      for (const { model } of [entry ?? []].flat()) remember(models, agent, model);
    }
  }
  for (const { agent, model } of candidates) {
    agentSet.add(agent);
    remember(models, agent, model);
  }
  return {
    agents: [...agentSet],
    knownModels: Object.fromEntries([...agentSet].map((agent) => [agent, models.get(agent) ?? []])),
  };
};

const modelInEffect = (entry: z.infer<typeof ShowReviewer>): ModelInEffect =>
  'command' in entry
    ? { layer: entry.layer, grade: null, effortTo: null, candidates: [], command: entry.command }
    : {
        layer: entry.layer,
        grade: entry.grade ?? null,
        effortTo: entry.effort === undefined || entry.effort.high === entry.effort.low ? null : entry.effort.high,
        candidates: entry.candidates.map(toCandidate),
        command: null,
      };

// One entry per risk class, or one for all of them where they run the same.
const perClass = (
  role: RoleInEffect['role'],
  levels: Record<ChoiceRisk, z.infer<typeof ShowReviewer>[]>,
): RoleInEffect[] => {
  const classes = ChoiceRisk.options.map((risk) => ({ role, risk, models: levels[risk].map(modelInEffect) }));
  const same = new Set(classes.map(({ models }) => JSON.stringify(models))).size === 1;
  return same ? [{ role, risk: null, models: classes[0]?.models ?? [] }] : classes;
};

const single = (role: RoleInEffect['role'], entry: z.infer<typeof ShowRole>): RoleInEffect => ({
  role,
  risk: null,
  models: [modelInEffect(entry)],
});

const inEffectOf = (models: ConfigShow['models']): RoleInEffect[] => {
  const { build, review, verify } = models.levels;
  const listed = (levels: typeof build) => ({
    low: [levels.low],
    medium: [levels.medium],
    high: [levels.high],
    critical: [levels.critical],
  });
  return [
    ...perClass('build', listed(build)),
    ...perClass('review', review),
    ...perClass('verify', listed(verify)),
    single('light', models.light),
    single('judge', models.judge),
    single('improve', models.improve),
    single('analyze', models.analyze),
    single('triage', models.triage),
  ];
};

/** Maps `cedarloom config show --json` into the model of Settings' models topic. */
export const agentSetupOf = (shown: ConfigShow): AgentSetup => {
  const inEffect = inEffectOf(shown.models);
  const fallback = shown.models.fableFallback;
  const fableFallback = fallback === 'wait' ? null : toCandidate(fallback);
  const candidates = [
    ...inEffect.flatMap(({ models }) => models.flatMap((model) => model.candidates)),
    ...(fableFallback === null ? [] : [fableFallback]),
  ];
  return { repo: shown.repo, ...knownOf(shown, candidates), inEffect, fableFallback };
};

/** Whether a model role is allowed in the project config (`cedarloom.json`). */
export const roleAllowedInProject = (role: ModelRole): boolean => PROJECT_MODEL_ROLES.has(role);

/** Why a write to `scope` for `key` is refused here, or null when allowed. */
export const agentScopeRefusal = (
  repo: string | null,
  scope: ConfigScope,
  key: string,
  projectAllowed = true,
): Refusal | null => {
  let reason: string | null = null;
  if (scope !== 'user' && repo === null) reason = 'no_repo';
  else if (scope === 'project' && !projectAllowed) reason = 'schema';
  return reason === null ? null : { code: 'config.scope', params: { key, scope, reason, layer: null } };
};

/** Moves the candidate at `from` to `to`, returning a new list; out-of-range indices leave the list unchanged. */
export const reorderCandidates = <T>(candidates: readonly T[], from: number, to: number): T[] => {
  if (from === to || from < 0 || to < 0 || from >= candidates.length || to >= candidates.length) return [...candidates];
  const next = [...candidates];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
};

/** Whether a candidate on the agent takes an effort; one cedarloom does not know does. */
export const takesEffort = (agent: string): boolean => {
  const known = KnownAgent.safeParse(agent);
  return !known.success || TAKES_EFFORT[known.data];
};

/** Appends a new candidate, preferring an agent not yet in the role and its first known model. */
export const addCandidate = (
  candidates: readonly { agent: string; model: string; effort: string | null }[],
  agents: readonly string[],
  knownModels: Record<string, readonly string[]>,
): { agent: string; model: string; effort: string | null }[] => {
  const used = new Set(candidates.map(({ agent }) => agent));
  const agent = agents.find((one) => !used.has(one)) ?? agents[0] ?? 'claude';
  const model = knownModels[agent]?.[0] ?? '';
  const effort = takesEffort(agent) ? 'medium' : null;
  return [...candidates, { agent, model, effort }];
};

/** Removes the candidate at `index`, keeping at least one candidate as cedarloom's schema requires. */
export const removeCandidate = <T>(candidates: readonly T[], index: number): T[] =>
  candidates.length <= 1 || index < 0 || index >= candidates.length
    ? [...candidates]
    : candidates.filter((_, at) => at !== index);
