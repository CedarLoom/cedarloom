// The filters of the task records (docs/monitor.md#task-filters), which `cedarloom tasks` and the app's Tasks page share: each one's name, which
// is the command's option and the address parameter, and the values a task has for it. No Node import, so the app's browser code reads it too.
import { RISKS } from './ranks.mts';
import { type AuthorGroup, KINDS, OUTCOMES } from './task-record.mts';

// What the filters read of a record of `cedarloom tasks --json`.
export type Filterable = {
  repo: string; issue: number | null; pr: number | null; title: string | null; author: string | null; authorGroup: AuthorGroup | null;
  risk: string | null; priority: string | null; flow: string | null; outcome: string | null; reverted: string | null;
  phases: { claimed: unknown; build: unknown; owner: { end: string | null }[]; ci: { result: string }[] };
  counts: { followUps: number; conflicts: number };
  jobs: { kind: string; agent: string | null; tokens: { model: string }[] | null; ownerWaits: unknown[] }[];
};

const UNKNOWN = 'unknown';
const NONE = 'none';
const GROUPS = { team: 'team', outside: 'outside', bot: 'bots' } as const;
const STATUSES = ['queued', 'running', 'owner', ...OUTCOMES] as const;
// The fix rounds from which on a task counts as a problem.
const MANY_ROUNDS = 3;

// The follow-up and conflict workers a task took.
export const rounds = ({ counts }: Pick<Filterable, 'counts'>): number => counts.followUps + counts.conflicts;
// A task's outcome; while it has none, owner when its last needs-owner wait is open, queued while no worker claimed it (the start order
// holding an issue writes its record), else running.
export function statusOf(t: Pick<Filterable, 'outcome' | 'phases'> & { jobs: unknown[] }): string {
  if (t.outcome !== null) return t.outcome;
  if (t.phases.owner.at(-1)?.end === null) return 'owner';
  return t.phases.claimed === null && t.phases.build === null && t.jobs.length === 0 ? 'queued' : 'running';
}
// The models whose tokens a task's workers spent.
const modelsOf = (t: { jobs: Pick<Filterable['jobs'][number], 'tokens'>[] }): string[] => [...new Set(t.jobs.flatMap((j) => j.tokens?.map((r) => r.model) ?? []))];
// A person as a value of created-by: the @ keeps a login apart from a group of that name.
const person = (login: string) => `@${login.toLowerCase()}`;
const some = (values: (string | null)[]): string[] => {
  const found = [...new Set(values.filter((v) => v !== null))];
  return found.length ? found : [NONE];
};

type Spec = {
  // The values it always offers, in this order; every other value comes from the records.
  fixed: readonly string[];
  of: (t: Filterable) => string[];
};
const FILTERS = {
  'created-by': { fixed: [...Object.values(GROUPS), UNKNOWN], of: (t) => [t.authorGroup === null ? UNKNOWN : GROUPS[t.authorGroup], ...(t.author === null ? [] : [person(t.author)])] },
  status: { fixed: STATUSES, of: (t) => [statusOf(t)] },
  model: { fixed: [], of: (t) => some(modelsOf(t)) },
  // cedarloom: a worker was started to write the change; others: CedarLoom only helped or watched.
  'built-by': { fixed: ['cedarloom', 'others'], of: (t) => [t.phases.claimed !== null || t.jobs.some((j) => j.kind === 'build' || j.kind === 'fix') ? 'cedarloom' : 'others'] },
  'work-done': { fixed: KINDS, of: (t) => [...new Set(t.jobs.map((j) => j.kind))] },
  problem: {
    fixed: ['first-checks-red', 'many-fix-rounds', 'waited-for-you', 'reverted'],
    of: (t) => [
      ...(t.phases.ci[0]?.result === 'red' ? ['first-checks-red'] : []),
      ...(rounds(t) >= MANY_ROUNDS ? ['many-fix-rounds'] : []),
      ...(t.phases.owner.length || t.jobs.some((j) => j.ownerWaits.length) ? ['waited-for-you'] : []),
      ...(t.reverted === null ? [] : ['reverted']),
    ],
  },
  agent: { fixed: [], of: (t) => some(t.jobs.map((j) => j.agent)) },
  risk: { fixed: [...RISKS, UNKNOWN], of: (t) => [t.risk ?? UNKNOWN] },
  // A record without its author group was not read from the tracker, so its priority is unknown; one read without a label has none.
  priority: { fixed: [], of: (t) => [t.priority ?? (t.authorGroup === null ? UNKNOWN : NONE)] },
  flow: { fixed: [], of: (t) => some([t.flow]) },
} satisfies Record<string, Spec>;
export type Filter = keyof typeof FILTERS;
export const FILTER_NAMES = Object.keys(FILTERS) as Filter[];
export type Picks = Partial<Record<Filter | 'search', string | undefined>>;

// Each value of a filter with the number of tasks that have it: the fixed ones first, then those the tasks hold, in order.
export function countsOf(tasks: readonly Filterable[], filter: Filter): Map<string, number> {
  const { fixed, of }: Spec = FILTERS[filter];
  const counts = new Map(fixed.map((v) => [v, 0]));
  const found = tasks.flatMap(of);
  for (const v of found.toSorted()) counts.set(v, (counts.get(v) ?? 0) + 1);
  return counts;
}

// The tasks that have every picked value and hold the search in their title or their issue's or pull request's number.
export function pickedBy<T extends Filterable>(tasks: readonly T[], picks: Picks): T[] {
  const search = (picks.search ?? '').trim().toLowerCase();
  const picked = FILTER_NAMES.filter((name) => picks[name]);
  return tasks.filter((t) => {
    const text = `${t.title ?? ''} ${t.repo}#${t.issue ?? ''} ${t.repo}#${t.pr ?? ''}`.toLowerCase();
    return text.includes(search) && picked.every((name) => (FILTERS[name] as Spec).of(t).some((v) => v.toLowerCase() === picks[name]!.toLowerCase()));
  });
}
