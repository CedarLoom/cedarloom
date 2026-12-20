import { z } from 'zod';
import { ConfigLayer, ConfigScope } from './cedarloom.ts';
import type { Refusal } from './finding.ts';

// The agents cedarloom's config schema names.
const KNOWN_AGENTS = ['claude', 'codex', 'antigravity', 'opencode'] as const;

/** The effort levels the Agents editor offers beside empty (not set). */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

// Model roles `cedarloom config show` may list and `cedarloom config set` writes under `models.<role>`.
const ModelRoleName = z.enum(['build', 'light', 'review', 'judge', 'improve', 'analyze']);
type ModelRoleName = z.infer<typeof ModelRoleName>;

// Roles allowed in a repository's project config (cedarloom.json).
const PROJECT_MODEL_ROLES: ReadonlySet<ModelRoleName> = new Set(['build', 'light', 'review']);

// Identifiers that reach `cedarloom config set`: non-empty, printable, no leading dash or whitespace.
const AgentId = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
const ModelId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,199}$/);
const EffortId = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);

// A candidate of a model role: agent, model and optional effort (null when not set).
const RoleCandidate = z.strictObject({
  agent: AgentId,
  model: ModelId,
  effort: EffortId.nullable(),
});

// effort: none for an agent without effort levels.
const ShowCandidate = z.object({ agent: z.string(), model: z.string(), effort: z.string().optional() });
const ShowRole = z.object({ candidates: z.array(ShowCandidate), layer: ConfigLayer });
const ShowRow = z.object({ model: z.string(), effort: z.string().optional() });
// An opencode grade lists several open-weight models.
const ShowGrade = z.union([ShowRow, z.array(ShowRow)]);

/** `cedarloom config show --json`: model roles with layers, grades, verifier and repo. */
export const ConfigShow = z.object({
  repo: z.string().nullable(),
  // error: why the rules hook does not add the layer.
  instructions: z.array(z.object({ name: z.string(), file: z.string(), error: z.string().optional() })),
  agents: z.array(z.string()),
  grades: z.record(z.string(), z.record(z.string(), ShowGrade)),
  models: z.object({
    build: ShowRole,
    light: ShowRole,
    review: z.array(z.union([ShowRole, z.object({ command: z.string(), layer: ConfigLayer })])),
    judge: ShowRole,
    improve: ShowRole,
    analyze: ShowRole,
  }),
  verifier: ShowCandidate,
});
export type ConfigShow = z.infer<typeof ConfigShow>;

const ShownCandidate = z.strictObject({ agent: z.string(), model: z.string(), effort: z.string().nullable() });

/** A model role entry: its candidates in preference order (or a command reviewer's command) and deciding layer. */
export const RoleGroup = z.strictObject({
  role: ModelRoleName,
  /** Zero-based index in `models.review` for review entries; null for single-list roles. */
  reviewer: z.int().nonnegative().nullable(),
  candidates: z.array(ShownCandidate),
  command: z.string().nullable(),
  layer: ConfigLayer,
});
export type RoleGroup = z.infer<typeof RoleGroup>;

/**
 * The Agents tab read: the watched repository whose clone it ran in, which the local and project layers need, known
 * agents and CLI-reported models per agent, each model role's ordered candidates, and the derived verifier.
 */
export const AgentSetup = z.strictObject({
  repo: z.string().nullable(),
  agents: z.array(z.string()),
  knownModels: z.record(z.string(), z.array(z.string())),
  // Each active agent's models per grade, as the grade table lists them.
  grades: z.record(z.string(), z.record(z.string(), z.array(z.string()))),
  roles: z.array(RoleGroup),
  verifier: ShownCandidate,
});
export type AgentSetup = z.infer<typeof AgentSetup>;

/** Replaces a model role's candidates (or one reviewer entry in `models.review`) in a config scope. */
export const AgentRoleEdit = z.strictObject({
  role: ModelRoleName,
  reviewer: z.int().min(0).max(20).nullable().optional(),
  scope: ConfigScope,
  candidates: z.array(RoleCandidate).min(1).max(20),
});
export type AgentRoleEdit = z.infer<typeof AgentRoleEdit>;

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

// Collects known agents and models per agent from grades and current role candidates.
const knownOf = (
  shown: ConfigShow,
  roles: readonly RoleGroup[],
): { agents: string[]; knownModels: Record<string, string[]> } => {
  const agentSet = new Set<string>([...KNOWN_AGENTS, ...shown.agents, ...Object.keys(shown.grades)]);
  const models = new Map<string, string[]>();
  for (const [agent, grades] of Object.entries(shown.grades)) {
    const names = [...GRADE_ORDER.filter((g) => Object.hasOwn(grades, g)), ...Object.keys(grades)];
    for (const grade of names) {
      const entry = grades[grade];
      for (const { model } of [entry ?? []].flat()) remember(models, agent, model);
    }
  }
  const allCandidates = [...roles.flatMap(({ candidates }) => candidates), toCandidate(shown.verifier)];
  for (const { agent, model } of allCandidates) {
    agentSet.add(agent);
    remember(models, agent, model);
  }
  return {
    agents: [...agentSet],
    knownModels: Object.fromEntries([...agentSet].map((agent) => [agent, models.get(agent) ?? []])),
  };
};

const singleRole = (role: Exclude<ModelRoleName, 'review'>, entry: z.infer<typeof ShowRole>): RoleGroup[] => [
  { role, reviewer: null, candidates: entry.candidates.map(toCandidate), command: null, layer: entry.layer },
];

const rolesOf = (models: ConfigShow['models']): RoleGroup[] => {
  const reviews: RoleGroup[] = models.review.map((entry, index) =>
    'command' in entry
      ? { role: 'review', reviewer: index, candidates: [], command: entry.command, layer: entry.layer }
      : {
          role: 'review',
          reviewer: index,
          candidates: entry.candidates.map(toCandidate),
          command: null,
          layer: entry.layer,
        },
  );
  return [
    ...singleRole('build', models.build),
    ...singleRole('light', models.light),
    ...reviews,
    ...singleRole('judge', models.judge),
    ...singleRole('improve', models.improve),
    ...singleRole('analyze', models.analyze),
  ];
};

/** Maps `cedarloom config show --json` into the Agents tab model. */
export const agentSetupOf = (shown: ConfigShow): AgentSetup => {
  const roles = rolesOf(shown.models);
  const { agents, knownModels } = knownOf(shown, roles);
  return {
    repo: shown.repo,
    agents,
    knownModels,
    grades: Object.fromEntries(
      shown.agents.map((agent) => [
        agent,
        Object.fromEntries(
          Object.entries(shown.grades[agent] ?? {}).map(([grade, rows]) => [grade, [rows].flat().map((r) => r.model)]),
        ),
      ]),
    ),
    roles,
    verifier: toCandidate(shown.verifier),
  };
};

/** Whether a model role is allowed in the project config (`cedarloom.json`). */
export const roleAllowedInProject = (role: ModelRoleName): boolean => PROJECT_MODEL_ROLES.has(role);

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

/** Formats role candidates for `cedarloom config set`, omitting empty effort. */
export const formatCandidates = (
  candidates: readonly { agent: string; model: string; effort: string | null }[],
): { agent: string; model: string; effort?: string }[] =>
  candidates.map(({ agent, model, effort }) => (effort === null ? { agent, model } : { agent, model, effort }));

/** Moves the candidate at `from` to `to`, returning a new list; out-of-range indices leave the list unchanged. */
export const reorderCandidates = <T>(candidates: readonly T[], from: number, to: number): T[] => {
  if (from === to || from < 0 || to < 0 || from >= candidates.length || to >= candidates.length) return [...candidates];
  const next = [...candidates];
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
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
  const effort = agent === 'antigravity' ? null : 'medium';
  return [...candidates, { agent, model, effort }];
};

/** Removes the candidate at `index`, keeping at least one candidate as cedarloom's schema requires. */
export const removeCandidate = <T>(candidates: readonly T[], index: number): T[] =>
  candidates.length <= 1 || index < 0 || index >= candidates.length
    ? [...candidates]
    : candidates.filter((_, at) => at !== index);
