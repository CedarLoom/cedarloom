import { VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';
import { branchPlace } from './flow-branches.ts';
import { type BoxBranch, boxBranches } from './flow-layout.ts';
import { FoldButton, isBoxOpen, lineOf, StepIcon, Tasks, useOpened, Ways } from './flow-parts.tsx';
import { type FlowRun, marksOf, type TaskMark } from './flow-runs.ts';
import { stagesOf, type StepWay, waysOf } from './flow-stages.ts';
import { type FlowStep, stepName } from './flow-step.ts';
import { text } from './message.ts';
import { useNow } from './when.tsx';

interface OverviewProps {
  name: string;
  steps: readonly FlowStep[];
  entry: string;
  selectedId: string | undefined;
  runsMap: ReadonlyMap<string, FlowRun[]>;
  /** Opens a step by its place in the flow. */
  onOpen: (place: string) => void;
}

interface CardProps {
  step: FlowStep;
  place: string;
  selectedId: string | undefined;
  ways: readonly StepWay[];
  /** The tasks at the step, null for a step of a branch, whose parallel step counts them. */
  marks: readonly TaskMark[] | null;
  onOpen: (place: string) => void;
}

const TasksRead = ({ marks }: { marks: readonly TaskMark[] }): ReactNode => (
  <VisuallyHidden>
    {text('ui.flows.tasks-read', {
      count: marks.length,
      stuck: marks.filter((mark) => mark === 'stuck').length,
    })}
  </VisuallyHidden>
);

const OverviewCard = ({ step, place, selectedId, ways, marks, onOpen }: CardProps): ReactNode => (
  <button
    type="button"
    className="flows-card flows-overview-card"
    data-active={String((marks?.length ?? 0) > 0)}
    data-selected={String(place === selectedId)}
    aria-current={place === selectedId ? 'step' : undefined}
    onClick={() => onOpen(place)}
  >
    <StepIcon kind={step.kind} />
    <span className="flows-card-title" title={step.id}>
      {stepName(step.id)}
    </span>
    {/* The tasks share the step's line: a task that starts moves nothing, and the stages fit on one screen. */}
    <span className="flows-card-row">
      <span className="flows-card-line">{lineOf(step)}</span>
      {marks !== null && <Tasks marks={marks} />}
    </span>
    <Ways ways={ways} />
    {marks !== null && <TasksRead marks={marks} />}
  </button>
);

// A branch of a parallel step: its name, then its steps.
const OverviewBranch = ({ branch, place, selectedId, onOpen }: CardProps & { branch: BoxBranch }): ReactNode => {
  const ways = waysOf(branch.steps);
  return (
    <>
      <span className="flows-branch-name">{stepName(branch.id)}</span>
      {branch.steps.map((step) => (
        <OverviewCard
          key={step.id}
          step={step}
          place={branchPlace(place, branch.id, step.id)}
          selectedId={selectedId}
          ways={ways.get(step.id) ?? []}
          marks={null}
          onOpen={onOpen}
        />
      ))}
    </>
  );
};

// A parallel step: a box around the steps that run at the same time, folded while it has many branches.
const OverviewBox = (p: CardProps & { open: boolean; onToggle: () => void }): ReactNode => {
  const { step, open } = p;
  return (
    <div className="flows-overview-box" role="group" aria-label={stepName(step.id)}>
      <OverviewCard {...p} />
      <FoldButton step={step} open={open} onToggle={p.onToggle} />
      {open && boxBranches(step).map((branch) => <OverviewBranch key={branch.id} {...p} branch={branch} />)}
    </div>
  );
};

/**
 * The view Overview: the stages of a flow side by side without lines, each with its steps and the tasks running there. A way
 * back to an earlier step or past the next ones is a label that names its target. A click on a step opens it in the view Steps.
 */
export const FlowOverview = ({ name, steps, entry, selectedId, runsMap, onOpen }: OverviewProps): ReactNode => {
  const now = useNow();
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
                marks: marksOf(runsMap.get(step.id) ?? [], now),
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
