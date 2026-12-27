// The hook points of the flow and their steps.

// The hook points (docs/decisions/0010-flow-as-code.md), each set as flow.points.<step>.<point>. Per point: runner, where its steps run;
// kinds, the step kinds it takes and the config layers each kind may come from (run: a program and its arguments, container: a command
// line in the repository's dev container, ext: an extension's check); effects, what a step may do; timeout, each step's in seconds;
// fails, whether a failed step stops the step it guards (closed) or is only logged (open).
// A project config takes no run step at a watcher point: a cloned repository must not choose a command the watcher runs on this machine.
// Each layer sets at most MAX_STEPS steps per point.
export const POINT_STEP_KINDS = ['run', 'container', 'ext'] as const;
type PointStepKind = (typeof POINT_STEP_KINDS)[number];
export type PointLayer = 'user' | 'owner' | 'local' | 'project';
type Point = { runner: string; kinds: Partial<Record<PointStepKind, PointLayer[]>>; effects: string; timeout: number; fails: 'closed' | 'open' | 'open, closed at critical' | 'closed, atNever per step' };
export const MAX_STEPS = 5;
const EVERY: PointLayer[] = ['user', 'owner', 'local', 'project'];
const OWNERS: PointLayer[] = ['user', 'owner', 'local'];
export const POINTS = {
  'ready.before': { runner: 'the watcher, before a ready issue\'s worker starts', kinds: { run: OWNERS, ext: EVERY }, effects: 'a hold', timeout: 30, fails: 'closed' },
  'gate.before': { runner: 'gate.mts, before the gate command', kinds: { run: EVERY }, effects: 'a failed gate; files it rewrites are named to be committed', timeout: 300, fails: 'closed' },
  'review.before': { runner: 'review.mts, before the reviewers', kinds: { run: EVERY, ext: EVERY }, effects: 'context for the reviewers', timeout: 300, fails: 'open, closed at critical' },
  'review.findings': { runner: 'review.mts findings, after the reviewers', kinds: { run: EVERY, ext: EVERY }, effects: 'raised finding severities', timeout: 300, fails: 'open, closed at critical' },
  'pr.before': { runner: 'gate.mts, after the gate passed', kinds: { run: EVERY, ext: EVERY }, effects: 'a failed gate, so the session opens no pull request', timeout: 300, fails: 'closed' },
  'followUp.redCi': { runner: 'the watcher, before a follow-up on red checks starts', kinds: { run: OWNERS, ext: EVERY }, effects: 'context for the follow-up', timeout: 30, fails: 'open' },
  'followUp.redCiFix': { runner: 'the watcher, in place of a follow-up on red checks alone', kinds: { run: OWNERS }, effects: 'changed files, committed and pushed once each step passed', timeout: 600, fails: 'open' },
  'followUp.conflictFix': { runner: 'the watcher, in place of a follow-up on a conflict in generated files only', kinds: { run: OWNERS }, effects: 'regenerated generated files, pushed once each step passed', timeout: 600, fails: 'open' },
  'followUp.conflict': { runner: 'the watcher, in the dev container of a conflict in generated files only', kinds: { container: ['project'] }, effects: 'regenerated generated files, pushed once its gate passes', timeout: 1800, fails: 'open' },
  'merge.before': { runner: 'the watcher, after the built-in merge checks', kinds: { run: OWNERS, ext: EVERY }, effects: 'a hold', timeout: 30, fails: 'closed, atNever per step' },
} as const satisfies Record<string, Point>;
export type PointName = keyof typeof POINTS;
export const POINT_NAMES = Object.keys(POINTS) as PointName[];
// A gate.before step: run, a program on PATH and its arguments, gets the changed files its files pathspecs match (all without files).
export type RunStep = { run: string[]; files?: string[] };
// followUp.conflict: steps regenerate the conflicting generated files and may rewrite only them; then gate checks the result and may
// change no tracked file.
type ContainerStep = { container: string };
export type Conflict = { steps: ContainerStep[]; gate: ContainerStep };
// A step of a point packages/flow/src/point-step.mts runs: run, a program on PATH and its arguments, or ext, an approved extension's check
// (<extension id>/<check>), with the layer that set it.
export type PointStep = ({ run: string[] } | { ext: string }) & { layer: PointLayer };
// A step of followUp.redCiFix or followUp.conflictFix, which the job in place of the worker runs in the pull request's worktree.
export type FixStep = { run: string[]; layer: PointLayer };
// A merge.before step's atNever: where the merge row does not ask at critical, whether its hold keeps the pull request open (hold) or the merge goes past it (merge).
export const AT_NEVER = ['hold', 'merge'] as const;
export type MergeStep = PointStep & { atNever: (typeof AT_NEVER)[number] };
// The points as resolved: each step with the layer that set it, the layers in order user, owner, local, project.
export type Points = { ready: { before: PointStep[] }; gate: { before: (RunStep & { layer: PointLayer })[] }; followUp: { conflict: (Conflict & { layer: 'project' }) | null; redCi: PointStep[]; redCiFix: FixStep[]; conflictFix: FixStep[] }; merge: { before: MergeStep[] }; review: { before: PointStep[]; findings: PointStep[] }; pr: { before: PointStep[] } };
