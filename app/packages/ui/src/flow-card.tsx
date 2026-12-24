import { Handle, type Node, type NodeProps, Position } from '@xyflow/react';
import type { ReactNode } from 'react';
import { KIND_ICON } from './flow-controls.tsx';
import { isKind, whenLabels } from './flow-draft.ts';
import type { PlacedStage, PlacedStep } from './flow-layout.ts';
import type { TaskMark } from './flow-runs.ts';
import { type FlowStep, stepField, stepName } from './flow-step.ts';
import { text } from './message.ts';

/** What a step card shows besides its placed step: running tasks, extension checks and whether it may be edited. */
type StepCardData = {
  placed: PlacedStep;
  marks: readonly TaskMark[];
  checks: number;
  attached: boolean;
  editable: boolean;
  invalid: boolean;
};

export type StepCardNode = Node<StepCardData, 'step'>;
export type StageNode = Node<{ stage: PlacedStage; running: number }, 'stage'>;

const countOf = (step: FlowStep, key: 'branches' | 'targets'): number =>
  Array.isArray(step[key]) ? step[key].length : 0;

// What the step is, in a few words: the message's case and count.
const wordOf = (step: FlowStep): { step: string; count: number } => {
  if (step.kind === 'skill' || step.kind === 'instruction')
    return { step: step.writeAccess === 'workspace' ? 'writer' : 'agent', count: 0 };
  if (step.kind === 'gate') return { step: `gate_${stepField(step, 'gateKind') ?? ''}`, count: 0 };
  return { step: step.kind, count: countOf(step, step.kind === 'parallel' ? 'branches' : 'targets') };
};

/** A step's one line: what does it, and whether only some tickets run it. */
const lineOf = (step: FlowStep): string => {
  const line = text('ui.flows.step-line', wordOf(step));
  const some = whenLabels(step, 'has').length + whenLabels(step, 'lacks').length > 0;
  return some ? text('ui.flows.step-line-when', { line }) : line;
};

/** The most task squares a card draws; the rest are counted. */
const MAX_SQUARES = 8;

/** The tasks at a step as squares, the stuck ones first, then how many more there are and how many are stuck. */
const Tasks = ({ marks }: { marks: readonly TaskMark[] }): ReactNode => {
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

// The labels beside a step's name: its extension checks, and where it can end the run.
const Notes = ({ data }: { data: StepCardData }): ReactNode => {
  const ends = data.placed.ends.map(stepName).join(', ');
  return (
    <span className="flows-card-notes">
      {data.checks > 0 && (
        <span className="flows-card-note" data-attached={String(data.attached)}>
          {text('ui.flows.checks-count', { count: data.checks })}
        </span>
      )}
      {ends !== '' && (
        <span className="flows-card-note" title={ends}>
          {text('ui.flows.ends', { ends })}
        </span>
      )}
    </span>
  );
};

/** A step on the flow canvas, one size whatever it holds: its icon and name, what it is, where it can end, and its tasks. */
export const StepCard = ({ data, selected }: NodeProps<StepCardNode>): ReactNode => {
  const { placed, editable } = data;
  const { step } = placed;
  return (
    <div
      className="flows-card"
      data-kind={step.kind}
      data-active={String(data.marks.length > 0)}
      data-selected={String(selected)}
      data-invalid={String(data.invalid)}
      style={{ width: placed.width, height: placed.height }}
    >
      <Handle
        type="target"
        position={Position.Top}
        isConnectable={editable}
        isConnectableStart={false}
        className="flows-card-in"
      />
      <span className="flows-card-icon">{isKind(step.kind) && KIND_ICON[step.kind]}</span>
      <span className="flows-card-row">
        <span className="flows-card-title" title={step.id}>
          {stepName(step.id)}
        </span>
        <Notes data={data} />
      </span>
      <span className="flows-card-row">
        <span className="flows-card-line">{lineOf(step)}</span>
        <Tasks marks={data.marks} />
      </span>
      {/* Every line starts here; on a draft a drag from it asks which outcome leads to the step it is dropped on. */}
      <Handle
        type="source"
        position={Position.Bottom}
        isConnectable={editable && step.kind !== 'end'}
        className="flows-card-out"
      />
    </div>
  );
};

/** A stage's box behind its steps, with its name and how many tasks run in it. */
export const StageBox = ({ data: { stage, running } }: NodeProps<StageNode>): ReactNode => (
  <div className="flows-stage-box" style={{ width: stage.width, height: stage.height }}>
    <span className="flows-stage-name">{stage.name}</span>
    {running > 0 && <span>{text('ui.flows.running', { count: running })}</span>}
  </div>
);
