// The ordered lists that decide what counts as stricter: a gate, the guard, the merge grade or the config loader ranks by them (rankOf).
// Each is defined here once. An owner-only path of this repository (cedarloom.json), so no pull request loosens an order by itself.

// The risk classes, the mildest first.
export const RISKS = ['low', 'medium', 'high', 'critical'] as const;
export type Risk = (typeof RISKS)[number];
// What each class means, by the worst outcome of a wrong change, and one example.
export const RISK_MEANS: Readonly<Record<Risk, { means: string; example: string }>> = {
  low: { means: 'Nothing runs differently, undone in a minute.', example: 'docs, comments, a test' },
  medium: { means: 'Behavior of one part changes, easy to undo.', example: 'a fix in one view' },
  high: { means: 'Can break the build, the release or another part, or changes shared behavior or a dependency.', example: 'a shared module' },
  critical: { means: 'Can harm people, security, data or money, or cannot be undone.', example: 'the guard, a migration' },
};
// Whether risk is below high: work that may skip a review, take a model server and carry no review follow-up.
export const belowHigh = (risk: Risk) => RISKS.indexOf(risk) < RISKS.indexOf('high');
// The names two classes had while there were three, each with the class it reads as in a stored record. A config or a label may not use them.
export const OLD_RISKS: Readonly<Record<string, Risk>> = { routine: 'medium', elevated: 'high' };
// A risk class as a stored record names it. storedRisks reads the class fields of a record (a run journal's event, a line of tasks.jsonl, choices.jsonl or bench.jsonl, a
// job's role) so.
export const storedRisk = <T,>(value: T): T | Risk => (Object.hasOwn(OLD_RISKS, String(value)) ? OLD_RISKS[String(value)]! : value);
export function storedRisks<T>(record: T): T {
  const fields = record as Record<string, unknown> | null | undefined;
  for (const key of ['risk', 'fromRisk', 'toRisk']) if (typeof fields?.[key] === 'string') fields[key] = storedRisk(fields[key]);
  return record;
}
// A stored table with one value per class: one from before there were four gives low and medium the value of routine and high that of elevated.
export function storedByRisk(table: unknown): unknown {
  const t = table as Record<string, unknown> | null | undefined;
  return typeof t === 'object' && t !== null && Object.keys(OLD_RISKS).every((name) => Object.hasOwn(t, name)) ? { low: t['routine'], medium: t['routine'], high: t['elevated'], critical: t['critical'] } : table;
}
// When a fix round is reviewed again, the loosest first.
export const RECHECKS = ['never', 'blocking', 'always'] as const;
// The answers of an action, the loosest first: allow does it and logs it, notify also lists it in the choices made for the owner, ask
// leaves it to the owner.
export const ANSWERS = ['allow', 'notify', 'ask'] as const;
export type Answer = (typeof ANSWERS)[number];
// Every effort a model candidate may carry, the weakest first: Claude's and Codex's, which share their names.
export const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
// The sizes of a ready spec; L is one coherent change that does not fit S or M and has no independent deliverable to split off.
export const SIZES = ['S', 'M', 'L'] as const;
// The grades of a merge, the safest first (packages/config/src/grade.mts).
export const MERGE_GRADES = ['low', 'medium', 'high'] as const;
// The levels of autonomy, the strictest first, each named after the highest risk class it decides without the owner
// (docs/watcher/config.md#autonomy).
export const AUTONOMY = ['none', 'low', 'medium', 'high', 'full'] as const;
export type Autonomy = (typeof AUTONOMY)[number];
// The risk class each level asks from, that class and up; null: at none.
export const ASKS_FROM: Readonly<Record<Autonomy, Risk | null>> = { none: 'low', low: 'medium', medium: 'high', high: 'critical', full: null };
// The levels a project config may set: any but full.
export type ProjectLevel = Exclude<Autonomy, 'full'>;
export const PROJECT_LEVELS = AUTONOMY.filter((l): l is ProjectLevel => l !== 'full');
// The loosest level that still asks at risk.
export const loosestAsking = (risk: Risk): ProjectLevel => PROJECT_LEVELS.findLast((l) => ASKS_FROM[l] === risk)!;

// A value's place in its list, -1 for one it does not hold.
export const rankOf = (value: string, list: readonly string[]) => list.indexOf(value);
