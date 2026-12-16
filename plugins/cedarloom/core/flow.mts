// The flow's defaults (docs/decisions/0010-flow-as-code.md); the flow key of cedarloom.json sets gates and followUps over them
// (config.mts). Per pull request (docs/watcher/follow-ups.md): followUps counted follow-ups, and conflictFollowUps conflict follow-up
// workers over every head of the default branch; past either the watcher hands the pull request to the owner.
// gates: the review depth per risk class (docs/review-loop.md): review, the reviews of the branch, 0 or 1; fixRounds, the fix rounds
// after it; recheck, when a fix round's diff is reviewed again (RECHECKS; 'blocking': only after it fixed a Blocking finding); spec,
// whether a spec with an acceptance table comes first; securityReview, whether a Claude reviewer adds the security review command.
export const RECHECKS = ['never', 'blocking', 'always'] as const;
export type Gate = { review: number; fixRounds: number; recheck: (typeof RECHECKS)[number]; spec: boolean; securityReview: boolean };
export const RISKS = ['routine', 'elevated', 'critical'] as const;
export type Risk = (typeof RISKS)[number];
export type Flow = { followUps: number; gates: Record<Risk, Gate>; points: Points };
export const FLOW: Flow & { conflictFollowUps: number } = {
  followUps: 2,
  conflictFollowUps: 3,
  gates: {
    routine: { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: false },
    elevated: { review: 1, fixRounds: 1, recheck: 'blocking', spec: false, securityReview: false },
    critical: { review: 1, fixRounds: 2, recheck: 'always', spec: true, securityReview: true },
  },
  points: { gate: { before: [] }, followUp: { conflict: null } },
};
export const GATE_FIELDS = Object.keys(FLOW.gates.routine) as (keyof Gate)[];

// Why a project config's value of a gate field of risk is refused against before, the value of the layers before it, as the text after
// the value, or null where it is equal or tighter. Only more critical fix rounds are a tighter gate: for another class they are the user's to set.
export function looser<K extends keyof Gate>(risk: Risk, field: K, value: Gate[K], before: Gate[K]): string | null {
  if (value === before) return null;
  const than = `is looser than ${String(before)} from the layers before it`;
  if (field === 'fixRounds') return risk !== 'critical' ? `differs from ${String(before)} from the layers before it: the fix rounds of routine and elevated work are the user's to set` : value < before ? `${than}; a project config may only raise it` : null;
  const order: readonly unknown[] = field === 'recheck' ? RECHECKS : field === 'review' ? [0, 1] : [false, true];
  return order.indexOf(value) < order.indexOf(before) ? `${than}; a project config may only tighten it` : null;
}

// The hook points (docs/decisions/0010-flow-as-code.md), each set as flow.points.<step>.<point>. Per point: runner, where its steps run;
// kinds, the step kinds it takes and the config layers each kind may come from (run: a program and its arguments, container: a command
// line in the repository's dev container, ext: an extension's check); effects, what a step may do; timeout, each step's in minutes;
// fails, whether a failed step stops the step it guards (closed) or is only logged (open); wired, whether this version runs its steps.
// A project config takes no run step at a watcher point: a cloned repository must not choose a command the watcher runs on this machine.
// Each layer sets at most MAX_STEPS steps per point.
export const POINT_STEP_KINDS = ['run', 'container', 'ext'] as const;
type PointStepKind = (typeof POINT_STEP_KINDS)[number];
export type PointLayer = 'user' | 'local' | 'project';
type Point = { runner: string; kinds: Partial<Record<PointStepKind, PointLayer[]>>; effects: string; timeout: number; fails: 'closed' | 'open' | 'open, closed at critical' | 'closed, bypass per step'; wired: boolean };
export const MAX_STEPS = 5;
const EVERY: PointLayer[] = ['user', 'local', 'project'];
const OWNERS: PointLayer[] = ['user', 'local'];
export const POINTS = {
  'ready.before': { runner: 'the watcher, before a start', kinds: { run: OWNERS, container: EVERY, ext: EVERY }, effects: 'a hold', timeout: 5, fails: 'closed', wired: false },
  'gate.before': { runner: 'gate.mts, before the gate command', kinds: { run: EVERY }, effects: 'a failed gate; files it rewrites are named to be committed', timeout: 5, fails: 'closed', wired: true },
  'review.before': { runner: 'review.mts, before the reviewers', kinds: { run: EVERY, ext: EVERY }, effects: 'context for the reviewers', timeout: 5, fails: 'open, closed at critical', wired: false },
  'review.findings': { runner: 'review.mts, after the reviewers', kinds: { run: EVERY, ext: EVERY }, effects: 'findings', timeout: 5, fails: 'open, closed at critical', wired: false },
  'pr.before': { runner: 'text.mts pr', kinds: { run: EVERY, ext: EVERY }, effects: 'a hold', timeout: 5, fails: 'closed', wired: false },
  'followUp.redCi': { runner: 'the watcher, on a red check', kinds: { run: OWNERS, container: EVERY, ext: EVERY }, effects: 'context for the follow-up', timeout: 5, fails: 'open', wired: false },
  'followUp.conflict': { runner: 'the watcher, in the dev container of a conflict in generated files only', kinds: { container: ['project'] }, effects: 'regenerated generated files, pushed once its gate passes', timeout: 30, fails: 'open', wired: true },
  'merge.before': { runner: 'the watcher, after the built-in merge checks', kinds: { run: OWNERS, container: EVERY, ext: EVERY }, effects: 'a hold', timeout: 5, fails: 'closed, bypass per step', wired: false },
} as const satisfies Record<string, Point>;
export type PointName = keyof typeof POINTS;
export const POINT_NAMES = Object.keys(POINTS) as PointName[];
// A gate.before step: run, a program on PATH and its arguments, gets the changed files its files pathspecs match (all without files).
export type RunStep = { run: string[]; files?: string[] };
// followUp.conflict: steps regenerate the conflicting generated files and may rewrite only them; then gate checks the result and may
// change no tracked file.
type ContainerStep = { container: string };
export type Conflict = { steps: ContainerStep[]; gate: ContainerStep };
// The points as resolved: each step with the layer that set it, the layers in order user, local, project.
export type Points = { gate: { before: (RunStep & { layer: PointLayer })[] }; followUp: { conflict: (Conflict & { layer: 'project' }) | null } };
