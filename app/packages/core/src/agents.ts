import { z } from 'zod';
import { ConfigScope } from './cedarloom.ts';
import type { Refusal } from './finding.ts';

// The config layer that set a role: default, user, local or project since cedarloom 0.36.0, default, machine, local or committed before.
const Layer = z.string();

// The agents cedarloom's config schema names.
const KNOWN_AGENTS = ['claude', 'codex', 'antigravity', 'opencode'] as const;

/** The effort levels the Agents editor offers beside empty (not set). */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

// Model roles `cedarloom config show` may list and `cedarloom config set` writes under `models.<role>`.
const ModelRoleName = z.enum(['build', 'light', 'review', 'judge', 'improve', 'analyze']);
type ModelRoleName = z.infer<typeof ModelRoleName>;

// Roles allowed in a repository's project config (cedarloom.json).
const PROJECT_MODEL_ROLES: ReadonlySet<ModelRoleName> = new Set(['build', 'light', 'review']);

/** Days of the week, as `schedules.runs.<run>.time.at` names them. */
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

/** Day choices for `schedules.runs.<run>.time.at`: weekly, every two weeks and days 1st to 28th of the month. */
export const MONTHLY_DAYS: readonly string[] = [
  '1st',
  '2nd',
  '3rd',
  '4th',
  '5th',
  '6th',
  '7th',
  '8th',
  '9th',
  '10th',
  '11th',
  '12th',
  '13th',
  '14th',
  '15th',
  '16th',
  '17th',
  '18th',
  '19th',
  '20th',
  '21st',
  '22nd',
  '23rd',
  '24th',
  '25th',
  '26th',
  '27th',
  '28th',
];
export const BIWEEKLY_DAYS: readonly string[] = WEEKDAYS.map((day) => `2w ${day}`);

// Matches `schedules.runs.<run>.time.at` from cedarloom's config schema.
const SCHEDULE_AT =
  /^(?:(2w )?(Mon|Tue|Wed|Thu|Fri|Sat|Sun)|(1st|2nd|3rd|[4-9]th|1\dth|20th|21st|22nd|23rd|2[4-8]th)) ([01]\d|2[0-3]):([0-5]\d)$/;

// Identifiers that reach `cedarloom config set`: non-empty, printable, no leading dash or whitespace.
const AgentId = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
const ModelId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,199}$/);
const EffortId = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
const RunName = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);

// A candidate of a model role: agent, model and optional effort (null when not set).
const RoleCandidate = z.strictObject({
  agent: AgentId,
  model: ModelId,
  effort: EffortId.nullable(),
});

const ShowCandidate = z.object({ agent: z.string(), model: z.string(), effort: z.string().optional() });
const ShowRole = z.object({ candidates: z.array(ShowCandidate), layer: Layer });
const ShowRow = z.object({ model: z.string(), effort: z.string().optional() });
// An opencode grade lists several open-weight models.
const ShowGrade = z.union([ShowRow, z.array(ShowRow)]);

/** `cedarloom config show --json`: model roles with layers, grades, verifier, repo and scheduled runs. */
export const ConfigShow = z.object({
  repo: z.string().nullable().default(null),
  agents: z.array(z.string()).default([]),
  grades: z.record(z.string(), z.record(z.string(), ShowGrade)).default({}),
  models: z.object({
    build: ShowRole,
    light: ShowRole,
    review: z.array(z.union([ShowRole, z.object({ command: z.string(), layer: Layer })])),
    judge: ShowRole.optional(),
    improve: ShowRole.optional(),
    analyze: ShowRole.optional(),
  }),
  verifier: ShowCandidate,
  schedules: z.object({
    enabled: z.boolean(),
    runs: z.record(
      z.string(),
      z.object({
        enabled: z.boolean(),
        time: z.object({ on: z.boolean(), at: z.string() }),
        merges: z.object({ on: z.boolean(), count: z.int() }),
      }),
    ),
  }),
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
  layer: Layer,
});
export type RoleGroup = z.infer<typeof RoleGroup>;

/** A scheduled run: its own enabled switch, effective on state, time trigger state and schedule, and merge trigger count. */
export const AutomationRun = z.strictObject({
  run: z.string(),
  enabled: z.boolean(),
  on: z.boolean(),
  timeOn: z.boolean(),
  time: z.string(),
  merges: z.int().nullable(),
});
export type AutomationRun = z.infer<typeof AutomationRun>;

/**
 * The Agents tab read: repo and top-folder availability for layer picking, known agents and CLI-reported models per
 * agent, each model role's ordered candidates, the derived verifier, and each scheduled run.
 */
export const AgentSetup = z.strictObject({
  repo: z.string().nullable(),
  projectHere: z.boolean(),
  agents: z.array(z.string()),
  knownModels: z.record(z.string(), z.array(z.string())),
  roles: z.array(RoleGroup),
  verifier: ShownCandidate,
  schedulesEnabled: z.boolean(),
  automations: z.array(AutomationRun),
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

const ScheduleAt = z.string().regex(SCHEDULE_AT);

/** Changes a scheduled run's enabled switch, its day and time, or both, in a config scope. */
export const AgentScheduleEdit = z.union([
  z.strictObject({ run: RunName, scope: ConfigScope, enabled: z.boolean(), at: ScheduleAt.optional() }),
  z.strictObject({ run: RunName, scope: ConfigScope, at: ScheduleAt }),
]);
export type AgentScheduleEdit = z.infer<typeof AgentScheduleEdit>;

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

const singleRole = (
  role: Exclude<ModelRoleName, 'review'>,
  entry: z.infer<typeof ShowRole> | undefined,
): RoleGroup[] =>
  entry === undefined
    ? []
    : [{ role, reviewer: null, candidates: entry.candidates.map(toCandidate), command: null, layer: entry.layer }];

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

/** Maps `cedarloom config show --json` and `projectHere` into the Agents tab model. */
export const agentSetupOf = (shown: ConfigShow, projectHere: boolean): AgentSetup => {
  const roles = rolesOf(shown.models);
  const { agents, knownModels } = knownOf(shown, roles);
  const automations: AutomationRun[] = Object.entries(shown.schedules.runs).map(([run, { enabled, time, merges }]) => ({
    run,
    enabled,
    on: shown.schedules.enabled && enabled && (time.on || merges.on),
    timeOn: time.on,
    time: time.at,
    merges: merges.on ? merges.count : null,
  }));
  return {
    repo: shown.repo,
    projectHere,
    agents,
    knownModels,
    roles,
    verifier: toCandidate(shown.verifier),
    schedulesEnabled: shown.schedules.enabled,
    automations,
  };
};

/** Whether a model role is allowed in the project config (`cedarloom.json`). */
export const roleAllowedInProject = (role: ModelRoleName): boolean => PROJECT_MODEL_ROLES.has(role);

/** Why a write to `scope` for `key` is refused here, or null when allowed. */
export const agentScopeRefusal = (
  { repo, projectHere }: { repo: string | null; projectHere: boolean },
  scope: ConfigScope,
  key: string,
  projectAllowed = true,
): Refusal | null => {
  let reason: string | null = null;
  if (scope === 'local' && repo === null) reason = 'no_repo';
  else if (scope === 'project' && !projectHere) reason = 'not_top';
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

/** Splits a `schedules.runs.<run>.time.at` string into its day selector and HH:MM time, or null when invalid. */
export const parseScheduleAt = (at: string): { day: string; time: string } | null => {
  const trimmed = at.trim();
  if (!SCHEDULE_AT.test(trimmed)) return null;
  const split = trimmed.lastIndexOf(' ');
  return { day: trimmed.slice(0, split), time: trimmed.slice(split + 1) };
};

/** Combines a day selector and HH:MM time into a valid `time.at` string, or null when invalid. */
export const formatScheduleAt = (day: string, time: string): string | null => {
  const value = `${day.trim()} ${time.trim()}`;
  return SCHEDULE_AT.test(value) ? value : null;
};
