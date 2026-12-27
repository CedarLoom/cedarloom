import { Group } from '@mantine/core';
import { RotateCcw } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { KIND_ICON } from './flow-controls.tsx';
import { isKind, whenLabels } from './flow-draft.ts';
import { TASK_MARKS, type TaskMark } from './flow-runs.ts';
import { type StepWay, wayText } from './flow-stages.ts';
import { branchesOf, type FlowStep, stepField, stepName } from './flow-step.ts';
import { text } from './message.ts';

// What the step is, in a few words: the message's case and count.
const wordOf = (step: FlowStep): { step: string; count: number } => {
  if (step.kind === 'skill' || step.kind === 'instruction')
    return { step: step.writeAccess === 'workspace' ? 'writer' : 'agent', count: 0 };
  if (step.kind === 'gate') return { step: `gate_${stepField(step, 'gateKind') ?? ''}`, count: 0 };
  const targets = Array.isArray(step['targets']) ? step['targets'].length : 0;
  return { step: step.kind, count: step.kind === 'parallel' ? branchesOf(step).length : targets };
};

/** A step's one line: what does it, and whether only some tickets run it. */
export const lineOf = (step: FlowStep): string => {
  const line = text('ui.flows.step-line', wordOf(step));
  const some = whenLabels(step, 'has').length + whenLabels(step, 'lacks').length > 0;
  return some ? text('ui.flows.step-line-when', { line }) : line;
};

export const StepIcon = ({ kind }: { kind: string }): ReactNode => (
  <span className="flows-card-icon">{isKind(kind) && KIND_ICON[kind]}</span>
);

/** A step's icon, name and line. */
export const StepText = ({ step, skipped = false }: { step: FlowStep; skipped?: boolean }): ReactNode => (
  <>
    <StepIcon kind={step.kind} />
    <span className="flows-card-title" title={step.id}>
      {stepName(step.id)}
    </span>
    <span className="flows-card-line">{skipped ? text('ui.flows.skipped') : lineOf(step)}</span>
  </>
);

/** The most task squares a step draws; the rest are counted. */
const MAX_SQUARES = 8;

/** The tasks at a step as squares, the stuck ones first, then how many more there are and how many are stuck. */
export const Tasks = ({ marks }: { marks: readonly TaskMark[] }): ReactNode => {
  const stuck = marks.filter((mark) => mark === 'stuck').length;
  return (
    <span className="flows-tasks" aria-hidden="true">
      {marks.slice(0, MAX_SQUARES).map((mark, index) => (
        <span key={index} className="flows-task" data-mark={mark} />
      ))}
      {marks.length > MAX_SQUARES && <span>+{marks.length - MAX_SQUARES}</span>}
      {stuck > 0 && <span className="flows-tasks-stuck">{text('ui.flows.stuck', { count: stuck })}</span>}
    </span>
  );
};

/** How many tasks run in the flow, and what their squares say. */
export const TasksLegend = ({ count }: { count: number }): ReactNode => (
  <Group gap="sm" className="flows-legend">
    <span className="flows-card-note">{text('ui.flows.tasks', { count })}</span>
    {TASK_MARKS.toReversed().map((mark) => (
      <span key={mark}>
        <span className="flows-task" data-mark={mark} aria-hidden="true" />
        {text('ui.flows.mark', { mark })}
      </span>
    ))}
  </Group>
);

/** The ways from a step back to an earlier one and past the next ones, each with its outcomes and its target. */
export const Ways = ({ ways }: { ways: readonly StepWay[] }): ReactNode =>
  ways.length > 0 && (
    <span className="flows-ways">
      {ways.map((way) => (
        <span key={way.to} className="flows-card-note" title={wayText(way)}>
          {way.back && <RotateCcw size={10} aria-hidden="true" />}
          {wayText(way)}
        </span>
      ))}
    </span>
  );

/** From this many branches on, a parallel step's box is folded until it is opened. */
const FOLDED_FROM = 5;

/** Whether the box of the parallel step at `place` shows its branches: as the reader left it, else with few or a selected step in it. */
export const isBoxOpen = (
  step: FlowStep,
  place: string,
  opened: ReadonlyMap<string, boolean>,
  selected: string | undefined,
): boolean =>
  step.kind === 'parallel' &&
  (opened.get(place) ?? (branchesOf(step).length < FOLDED_FROM || selected?.startsWith(`${place}/`) === true));

/** The boxes of parallel steps a reader opened or folded, by the step's place. */
export const useOpened = () => {
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(new Map());
  const setOpen = (place: string, open: boolean): void => setOpened(new Map(opened).set(place, open));
  return { opened, setOpen };
};

/** Opens and folds the box of a parallel step with many branches; nothing on one with few. */
export const FoldButton = ({
  step,
  open,
  onToggle,
}: {
  step: FlowStep;
  open: boolean;
  onToggle: () => void;
}): ReactNode =>
  branchesOf(step).length >= FOLDED_FROM && (
    <button
      type="button"
      className="flows-fold nodrag nopan"
      aria-expanded={open}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      onKeyDown={keepEnter}
    >
      {text('ui.flows.branches-shown', { open: String(open) })}
    </button>
  );

/** Keeps Enter and Space on a button inside a canvas step from also selecting that step. */
export const keepEnter = (event: { key: string; stopPropagation: () => void }): void => {
  if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
};
