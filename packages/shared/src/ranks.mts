// The ordered lists that decide what counts as stricter: a gate, the guard, the merge grade or the config loader ranks by them (rankOf).
// Each is defined here once. An owner-only path of this repository (cedarloom.json), so no pull request loosens an order by itself.

// The risk classes, the mildest first.
export const RISKS = ['routine', 'elevated', 'critical'] as const;
export type Risk = (typeof RISKS)[number];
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
// How much the watcher asks the owner, the strictest first (docs/watcher/config.md#needs-human): always for every stop; elevated and
// critical take a recorded default for a capped worker's pull request without a red check and a failed build run (one retry); never,
// which only the user config's top-level needsHuman sets for every repository, a default in place of every stop on an owner ask.
// The built-in level at index i asks from the risk class at index i of RISKS up.
export const NEEDS_HUMAN = ['always', 'elevated', 'critical', 'never'] as const;
export type NeedsHuman = (typeof NEEDS_HUMAN)[number];
// A repository's level: any but never.
export type Level = Exclude<NeedsHuman, 'never'>;
export const REPO_LEVELS = NEEDS_HUMAN.filter((l): l is Level => l !== 'never');

// A value's place in its list, -1 for one it does not hold; without a list, a needs human level's place in NEEDS_HUMAN: the higher, the
// less it asks.
export function rankOf(level: NeedsHuman): number;
export function rankOf(value: string, list: readonly string[]): number;
export function rankOf(value: string, list: readonly string[] = NEEDS_HUMAN) { return list.indexOf(value); }
