import { VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';
import { branchPlace } from './flow-branches.ts';
import { type BoxBranch, boxBranches } from './flow-layout.ts';
import { FoldButton, isBoxOpen, StepText, useOpened, Ways } from './flow-parts.tsx';
import { type FlowRun, type MarkedTask, tasksOf } from './flow-runs.ts';
import { stagesOf, type StepWay, waysOf } from './flow-stages.ts';
import { type FlowStep, stepName } from './flow-step.ts';
import { MoreTasks, readTasks, TaskPlace } from './flow-tasks.tsx';
import { text } from './message.ts';

interface OverviewProps {
  name: string;
  steps: readonly FlowStep[];
  entry: string;
  selectedId: string | undefined;
  runsMap: ReadonlyMap<string, FlowRun[]>;
  /** The places the picked risk level skips. */
  skipped: ReadonlySet<string>;
  /** Opens a step by its place in the flow. */
  onOpen: (place: string) => void;
}

interface CardProps {
  step: FlowStep;
  place: string;
  selectedId: string | undefined;
  ways: readonly StepWay[];
  /** The tasks at the step, null for a step of a branch, whose parallel step counts them. */
  tasks: readonly MarkedTask[] | null;
  skipped: ReadonlySet<string>;
  onOpen: (place: string) => void;
}

// The count lies beside the card's button, which can hold no other one.
const OverviewCard = ({ step, place, selectedId, ways, tasks, skipped, onOpen }: CardProps): ReactNode => (
  <div className="flows-overview-item">
    <button
      type="button"
      className="flows-card flows-overview-card"
      data-active={String((tasks?.length ?? 0) > 0)}
      data-selected={String(place === selectedId)}
      data-skipped={skipped.has(place) || undefined}
      aria-current={place === selectedId ? 'step' : undefined}
      onClick={() => onOpen(place)}
    >
      <StepText step={step} skipped={skipped.has(place)} />
      {tasks !== null && <TaskPlace tasks={tasks} />}
      <Ways ways={ways} />
      {tasks !== null && <VisuallyHidden>{readTasks(tasks)}</VisuallyHidden>}
    </button>
    {tasks !== null && <MoreTasks name={stepName(step.id)} tasks={tasks} />}
  </div>
);

// Whether the one step of `branch` tells it from the other branches, so that its name would say nothing more.
const namesItself = (branch: BoxBranch, branches: readonly BoxBranch[]): boolean =>
  branch.steps.length === 1 && !branches.some((b) => b !== branch && b.steps.some((s) => s.id === branch.steps[0]?.id));

// A branch of a parallel step: its name where its steps do not give it, then its steps.
const OverviewBranch = ({
  branch,
  named,
  place,
  selectedId,
  skipped,
  onOpen,
}: CardProps & { branch: BoxBranch; named: boolean }): ReactNode => {
  const ways = waysOf(branch.steps);
  return (
    <>
      {named && <span className="flows-branch-name">{stepName(branch.id)}</span>}
      {branch.steps.map((step) => (
        <OverviewCard
          key={step.id}
          step={step}
          place={branchPlace(place, branch.id, step.id)}
          selectedId={selectedId}
          ways={ways.get(step.id) ?? []}
          tasks={null}
          skipped={skipped}
          onOpen={onOpen}
        />
      ))}
    </>
  );
};

// A parallel step: a box around the steps that run at the same time, folded while it has many branches.
const OverviewBox = (p: CardProps & { open: boolean; onToggle: () => void }): ReactNode => {
  const { step, open } = p;
  const branches = boxBranches(step);
  return (
    <div className="flows-overview-box" role="group" aria-label={stepName(step.id)}>
      <OverviewCard {...p} />
      <FoldButton step={step} open={open} onToggle={p.onToggle} />
      {open &&
        branches.map((branch) => (
          <OverviewBranch key={branch.id} {...p} branch={branch} named={!namesItself(branch, branches)} />
        ))}
    </div>
  );
};

/**
 * The view Overview: the stages of a flow side by side without lines, each with its steps and the tasks running there. A way
 * back to an earlier step or past the next ones is a label that names its target. A click on a step opens it in the view Steps.
 */
export const FlowOverview = ({
  name,
  steps,
  entry,
  selectedId,
  runsMap,
  skipped,
  onOpen,
}: OverviewProps): ReactNode => {
  const { opened, setOpen } = useOpened();
  const stages = stagesOf(steps, entry);
  const ways = waysOf(stages.flatMap((stage) => stage.steps));
  return (
    <div
      className="flows-overview"
      role="group"
      aria-label={text('ui.flows.overview-label', { name })}
      // A flow of few stages keeps them as wide as a stage of a longer one.
      style={{ maxWidth: `${String(stages.length * 26)}rem` }}
    >
      {stages.map((stage) => {
        const running = stage.steps.reduce((sum, step) => sum + (runsMap.get(step.id)?.length ?? 0), 0);
        return (
          <div key={stage.name} className="flows-overview-stage" role="group" aria-label={stage.name}>
            <div className="flows-overview-head">
              <span className="flows-stage-name">{stage.name}</span>
              {running > 0 && <span>{text('ui.flows.running', { count: running })}</span>}
            </div>
            {stage.steps.map((step) => {
              const card = {
                step,
                place: step.id,
                selectedId,
                ways: ways.get(step.id) ?? [],
                tasks: tasksOf(runsMap.get(step.id) ?? []),
                skipped,
                onOpen,
              };
              const open = isBoxOpen(step, step.id, opened, selectedId);
              return step.kind === 'parallel' ? (
                <OverviewBox key={step.id} {...card} open={open} onToggle={() => setOpen(step.id, !open)} />
              ) : (
                <OverviewCard key={step.id} {...card} />
              );
            })}
          </div>
        );
      })}
    </div>
  );
};
