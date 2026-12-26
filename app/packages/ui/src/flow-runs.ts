import { type FlowStep, transitionsOf } from './flow-step.ts';
import type { components } from './openapi.d.ts';
import { isStuck, longestSilence } from './silence.ts';

type Watched = components['schemas']['WatcherOverview'];

/** An open run; stuck where its agent put nothing out for `app.stuckMinutes` (`withStuck`). */
export type FlowRun = components['schemas']['RunList']['runs'][number] & { stuck?: boolean };

/** How a running task stands at its step, the one that needs someone first. */
export const TASK_MARKS = ['stuck', 'again', 'running'] as const;
export type TaskMark = (typeof TASK_MARKS)[number];

/** The runs of the journal, each marked stuck where the agents at work on its steps, its issue or its pull request are. */
export const withStuck = (
  runs: readonly FlowRun[],
  {
    overview,
    stuckMinutes,
    now,
  }: { overview: Pick<Watched, 'health' | 'inProgress'> | null; stuckMinutes: number | null; now: number },
): FlowRun[] =>
  runs.map((run) => {
    // An outside tracker's issue is no number of the repository.
    const numbers = new Set([run.tracker === null ? run.issue : null, run.pr]);
    const jobs = (overview?.inProgress ?? []).filter(
      (job) =>
        job.run === run.runId ||
        (job.repo.toLowerCase() === run.repo?.toLowerCase() && job.numbers.some((number) => numbers.has(number))),
    );
    return { ...run, stuck: overview !== null && isStuck(longestSilence(overview, jobs, now), stuckMinutes) };
  });

/** Whether the run has not ended. */
export const isRunning = (run: FlowRun): boolean => run.status === undefined || run.status === 'open';

const templateRuns = (runs: readonly FlowRun[], templateId: string): FlowRun[] =>
  runs.filter((run) => run.template === templateId && isRunning(run));

// The step of the flow itself a run's step counts for: a branch's step for its outermost parallel step.
const outerStep = (steps: readonly FlowStep[], ran: { step: string; branchPath?: string[] }): string | undefined => {
  const id = ran.branchPath?.[0]?.split(':')[0] ?? ran.step;
  return steps.some((step) => step.id === id) ? id : undefined;
};

// The step of the flow itself a run is at: the one its agent runs, else the last it started.
const stepOf = (run: FlowRun, steps: readonly FlowStep[]): string | undefined => {
  const last = run.step === null ? run.steps?.at(-1) : run.steps?.findLast(({ step }) => step === run.step);
  const at = last ?? (run.step === null ? undefined : { step: run.step });
  return at === undefined ? undefined : outerStep(steps, at);
};

/** Groups the active runs of `templateId` by the step of `steps` they are at. */
export const runsByStep = (
  runs: readonly FlowRun[],
  templateId: string,
  steps: readonly FlowStep[],
): Map<string, FlowRun[]> => {
  const map = new Map<string, FlowRun[]>();
  for (const run of templateRuns(runs, templateId)) {
    const step = stepOf(run, steps);
    if (step !== undefined) map.set(step, [...(map.get(step) ?? []), run]);
  }
  return map;
};

/** Counts open owner gates on runs of `templateId`. */
export const openGateCount = (runs: readonly FlowRun[], templateId: string): number =>
  templateRuns(runs, templateId).reduce((sum, run) => sum + ownerGates(run), 0);

const ownerGates = (run: FlowRun): number =>
  Object.values(run.gates).filter((gate) => gate.kind === 'owner' && gate.status === 'open').length;

const markOf = (run: FlowRun): TaskMark => {
  if (run.waiting?.kind === 'question' || ownerGates(run) > 0 || run.stuck === true) return 'stuck';
  const last = run.steps?.at(-1);
  if (run.steps === undefined || last === undefined) return 'running';
  return run.steps.filter((step) => step.step === last.step).length > 1 ? 'again' : 'running';
};

/** A running task and how it stands. */
export interface MarkedTask {
  run: FlowRun;
  mark: TaskMark;
}

/** The tasks of `runs`: stuck ones first, then those on another try. */
export const tasksOf = (runs: readonly FlowRun[]): MarkedTask[] =>
  runs
    .map((run) => ({ run, mark: markOf(run) }))
    .toSorted((a, b) => TASK_MARKS.indexOf(a.mark) - TASK_MARKS.indexOf(b.mark));

/** The marks of `runs`, in the order of `tasksOf`. */
export const marksOf = (runs: readonly FlowRun[]): TaskMark[] => tasksOf(runs).map(({ mark }) => mark);

const targetsOf = (byId: ReadonlyMap<string, FlowStep>, id: string): [string, string][] => {
  const step = byId.get(id);
  return step === undefined ? [] : transitionsOf(step);
};

// The lines a run took from one step it ran to the next: the line between them, else the way through the steps its risk level
// leaves out, which pass a run on by approved, else ok (packages/flow/src/flow-plan.mts).
const wayBetween = (byId: ReadonlyMap<string, FlowStep>, from: string, to: string): string[] => {
  const targets = targetsOf(byId, from).map(([, target]) => target);
  if (targets.includes(to)) return [`${from}:${to}`];
  for (const first of targets) {
    const way = [`${from}:${first}`];
    const seen = new Set<string>();
    let at = first;
    while (at !== to && !seen.has(at)) {
      seen.add(at);
      const on = Object.fromEntries(targetsOf(byId, at));
      const next = on['approved'] ?? on['ok'];
      if (next === undefined) break;
      way.push(`${at}:${next}`);
      at = next;
    }
    if (at === to) return way;
  }
  return [];
};

/** The lines, as `from:to`, the active runs took to where they are. */
export const takenLines = (steps: readonly FlowStep[], runsMap: ReadonlyMap<string, FlowRun[]>): Set<string> => {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const lines = [...runsMap.values()].flat().flatMap((run) => {
    const ran = (run.steps ?? [])
      .flatMap((step) => outerStep(steps, step) ?? [])
      .filter((id, index, all) => id !== all[index - 1]);
    return ran.slice(1).flatMap((id, index) => wayBetween(byId, ran[index] ?? '', id));
  });
  return new Set(lines);
};
