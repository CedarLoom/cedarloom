import { Popover, Text, VisuallyHidden } from '@mantine/core';
import type { ReactNode } from 'react';
import { branchPlace } from './flow-branches.ts';
import { type BoxBranch, boxBranches } from './flow-layout.ts';
import { FoldButton, isBoxOpen, StepText, useOpened, Ways } from './flow-parts.tsx';
import { type FlowRun, type MarkedTask, tasksOf } from './flow-runs.ts';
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
  tasks: readonly MarkedTask[] | null;
  onOpen: (place: string) => void;
}

/** The most squares a card has room for, and how many it draws where the count of the rest takes the last places. */
const ROOM = 8;
const BESIDE_COUNT = 5;

const readTasks = (tasks: readonly MarkedTask[]): string =>
  text('ui.flows.tasks-read', {
    count: tasks.length,
    stuck: tasks.filter(({ mark }) => mark === 'stuck').length,
  });

// A task by its issue, else its pull request; a run of neither by its own id.
const nameOf = ({ repo, issue, pr, runId }: FlowRun): string => {
  const number = issue ?? pr;
  return number === null ? runId : `${repo ?? text('ui.flows.local')}#${String(number)}`;
};

// The tasks a card has no room for, as a count that opens all of the step's tasks over the page.
const MoreTasks = ({ step, tasks }: { step: FlowStep; tasks: readonly MarkedTask[] }): ReactNode => (
  <Popover position="bottom-end" withArrow shadow="md" trapFocus returnFocus transitionProps={{ duration: 0 }}>
    <Popover.Target>
      <button
        type="button"
        className="flows-overview-more"
        aria-label={text('ui.flows.more-tasks', { count: tasks.length - BESIDE_COUNT, step: stepName(step.id) })}
      >
        +{tasks.length - BESIDE_COUNT}
      </button>
    </Popover.Target>
    <Popover.Dropdown role="dialog" aria-label={stepName(step.id)}>
      <Text size="sm" fw={600}>
        {readTasks(tasks)}
      </Text>
      {/* Focusable so the keyboard scrolls it. */}
      <ul className="flows-overview-tasks" tabIndex={0} aria-label={text('ui.flows.active-runs')}>
        {tasks.map(({ run, mark }) => (
          <li key={run.runId}>
            <span className="flows-task" data-mark={mark} aria-hidden="true" />
            {nameOf(run)}
            <span className="flows-card-line">{text('ui.flows.mark', { mark })}</span>
          </li>
        ))}
      </ul>
    </Popover.Dropdown>
  </Popover>
);

// The tasks stand in a place of one size that is there from the start, so a card keeps its height whatever runs.
const OverviewCard = ({ step, place, selectedId, ways, tasks, onOpen }: CardProps): ReactNode => (
  <div className="flows-overview-item">
    <button
      type="button"
      className="flows-card flows-overview-card"
      data-active={String((tasks?.length ?? 0) > 0)}
      data-selected={String(place === selectedId)}
      aria-current={place === selectedId ? 'step' : undefined}
      onClick={() => onOpen(place)}
    >
      <StepText step={step} />
      {tasks !== null && (
        <span className="flows-overview-place" aria-hidden="true">
          {tasks.slice(0, tasks.length > ROOM ? BESIDE_COUNT : ROOM).map(({ run, mark }) => (
            <span key={run.runId} className="flows-task" data-mark={mark} />
          ))}
        </span>
      )}
      <Ways ways={ways} />
      {tasks !== null && <VisuallyHidden>{readTasks(tasks)}</VisuallyHidden>}
    </button>
    {tasks !== null && tasks.length > ROOM && <MoreTasks step={step} tasks={tasks} />}
  </div>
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
          tasks={null}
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
                tasks: tasksOf(runsMap.get(step.id) ?? [], now),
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
