import { Handle, type Node, type NodeProps, Position } from '@xyflow/react';
import type { ReactNode } from 'react';
import { branchPlace } from './flow-branches.ts';
import type { PlacedStage, PlacedStep } from './flow-layout.ts';
import { FoldButton, keepEnter, lineOf, StepIcon, StepText, Tasks } from './flow-parts.tsx';
import type { TaskMark } from './flow-runs.ts';
import { stepName } from './flow-step.ts';
import { text } from './message.ts';

/** What a step card shows besides its placed step: running tasks, extension checks and whether it may be edited. */
type StepCardData = {
  placed: PlacedStep;
  marks: readonly TaskMark[];
  checks: number;
  attached: boolean;
  editable: boolean;
  invalid: boolean;
  /** The place of the selected step, which may be one in a branch of this step. */
  selectedId: string | undefined;
  /** The places the picked risk level skips. */
  skipped: ReadonlySet<string>;
  onPick: (place: string) => void;
  /** Opens and folds the box of a parallel step. */
  onToggle: () => void;
};

export type StepCardNode = Node<StepCardData, 'step'>;
export type StageNode = Node<{ stage: PlacedStage; running: number }, 'stage'>;

// The labels beside a step's name: its extension checks, and where it can end the run.
const Notes = ({ data }: { data: StepCardData }): ReactNode => {
  const ends = data.placed.ends.map(stepName).join(', ');
  return (
    <span className="flows-card-notes">
      <FoldButton step={data.placed.step} open={data.placed.box !== null} onToggle={data.onToggle} />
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

// The branches of a parallel step side by side, each step a button that selects it.
const Branches = ({ box, data }: { box: NonNullable<PlacedStep['box']>; data: StepCardData }): ReactNode => (
  <div className="flows-branches" style={{ gridTemplateColumns: `repeat(${String(box.columns)}, minmax(0, 1fr))` }}>
    {box.branches.map((branch) => (
      <div key={branch.id} className="flows-branch" role="group" aria-label={stepName(branch.id)}>
        <span className="flows-branch-name">{stepName(branch.id)}</span>
        {branch.steps.map((step) => {
          const place = branchPlace(data.placed.step.id, branch.id, step.id);
          return (
            <button
              key={step.id}
              type="button"
              className="flows-card flows-inner nodrag nopan"
              data-selected={String(place === data.selectedId)}
              data-skipped={data.skipped.has(place) || undefined}
              aria-current={place === data.selectedId ? 'step' : undefined}
              onClick={(event) => {
                event.stopPropagation();
                data.onPick(place);
              }}
              onKeyDown={keepEnter}
            >
              <StepText step={step} skipped={data.skipped.has(place)} />
            </button>
          );
        })}
      </div>
    ))}
  </div>
);

/**
 * A step on the flow canvas, one size whatever it holds: its icon and name, what it is, where it can end, and its tasks. A
 * parallel step is a box around the steps of its branches while it is open.
 */
export const StepCard = ({ data, selected }: NodeProps<StepCardNode>): ReactNode => {
  const { placed, editable } = data;
  const { step, box } = placed;
  return (
    <div
      className={box === null ? 'flows-card' : 'flows-card flows-box'}
      data-kind={step.kind}
      data-active={String(data.marks.length > 0)}
      data-selected={String(selected)}
      data-invalid={String(data.invalid)}
      data-skipped={data.skipped.has(step.id) || undefined}
      style={{ width: placed.width, height: placed.height }}
    >
      <Handle
        type="target"
        position={Position.Top}
        isConnectable={editable}
        isConnectableStart={false}
        className="flows-card-in"
      />
      <StepIcon kind={step.kind} />
      <span className="flows-card-row">
        <span className="flows-card-title" title={step.id}>
          {stepName(step.id)}
        </span>
        <Notes data={data} />
      </span>
      <span className="flows-card-row">
        <span className="flows-card-line">{data.skipped.has(step.id) ? text('ui.flows.skipped') : lineOf(step)}</span>
        <Tasks marks={data.marks} />
      </span>
      {box !== null && <Branches box={box} data={data} />}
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
