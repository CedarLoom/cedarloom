import { Handle, type Node, type NodeProps, Position } from '@xyflow/react';
import type { ReactNode } from 'react';
import { kindLabel } from './flow-draft.ts';
import { type FlowStep, type OutcomeRow, type PlacedStep, type StepLane, stepField } from './flow-layout.ts';
import { text } from './message.ts';

/** What a step card shows besides its placed step: live runs, extension checks and whether it may be edited. */
type StepCardData = {
  placed: PlacedStep;
  runCount: number;
  checks: number;
  attached: boolean;
  active: boolean;
  entry: boolean;
  editable: boolean;
  canAdd: boolean;
  invalid: boolean;
};

export type StepCardNode = Node<StepCardData, 'step'>;

/** The handle id a side outcome's edge enters an end step by, from the left. */
export const SIDE_HANDLE = 'side';

/** The handle id of a card's new-outcome row; a connection from it asks which outcome to add. */
export const ADD_HANDLE = '+';

// The one detail line of a step: its command or script id, its skill, its instruction file or first line, or what else it is.
const DETAILS: Record<string, (step: FlowStep) => string | undefined> = {
  script: (step) =>
    stepField(step, 'script') ??
    (Array.isArray(step['run']) ? step['run'].filter((w): w is string => typeof w === 'string').join(' ') : undefined),
  skill: (step) => stepField(step, 'skill'),
  instruction: (step) =>
    stepField(step, 'file') ??
    stepField(step, 'text')
      ?.split('\n')
      .find((line) => line.trim() !== ''),
  fanOut: (step) => stepField(step, 'skill'),
  merge: (step) => stepField(step, 'skill'),
};
const otherDetail = (step: FlowStep): string =>
  stepField(step, 'gateKind') ?? stepField(step, 'outcome') ?? step.writeAccess;
const detailOf = (step: FlowStep): string => (DETAILS[step.kind] ?? otherDetail)(step) ?? '';

const subtitleOf = (placed: PlacedStep): string => `${kindLabel(placed.step.kind)} · ${detailOf(placed.step)}`;

const laneText = (lane: StepLane): string =>
  'steps' in lane ? text('ui.flows.canvas.branch-steps', { count: lane.steps }) : lane.model;

const Badges = ({ data }: { data: StepCardData }): ReactNode => (
  <span className="flows-card-badges">
    {data.runCount > 0 && (
      <span className="flows-card-runs" title={text('ui.flows.active-runs')}>
        {data.runCount}
      </span>
    )}
    {data.checks > 0 && (
      <span className="flows-card-checks" data-attached={String(data.attached)}>
        {text('ui.flows.checks-count', { count: data.checks })}
      </span>
    )}
  </span>
);

const Outcome = ({ row, editable }: { row: OutcomeRow; editable: boolean }): ReactNode => (
  <li className="flows-card-outcome" data-side={String(row.side)}>
    <span>
      {row.side ? text('ui.flows.canvas.side-outcome', { outcome: row.outcome, target: row.target }) : row.outcome}
    </span>
    <Handle type="source" position={Position.Right} id={row.outcome} isConnectable={editable} />
  </li>
);

const Lanes = ({ id, lanes }: { id: string; lanes: readonly StepLane[] }): ReactNode =>
  lanes.length === 0 ? null : (
    <ul className="flows-card-lanes" aria-label={text('ui.flows.canvas.lane-group', { id })}>
      {lanes.map((lane, index) => (
        <li key={`${lane.title}:${String(index)}`}>
          <span>{lane.title}</span>
          <span className="flows-card-meta">{laneText(lane)}</span>
        </li>
      ))}
    </ul>
  );

const Outcomes = ({
  outcomes,
  editable,
  canAdd,
}: {
  outcomes: readonly OutcomeRow[];
  editable: boolean;
  canAdd: boolean;
}): ReactNode =>
  outcomes.length === 0 && !canAdd ? null : (
    <ul className="flows-card-outcomes">
      {outcomes.map((row) => (
        <Outcome key={row.outcome} row={row} editable={editable} />
      ))}
      {canAdd && (
        <li className="flows-card-outcome flows-card-add">
          <span>{text('ui.flows.canvas.add-outcome')}</span>
          <Handle type="source" position={Position.Right} id={ADD_HANDLE} />
        </li>
      )}
    </ul>
  );

/** A step on the flow canvas: its id and kind, its lanes, and one row with a source handle per outcome. */
export const StepCard = ({ data, selected }: NodeProps<StepCardNode>): ReactNode => {
  const { placed, editable } = data;
  const { step, lanes, outcomes } = placed;
  return (
    <div
      className="flows-card"
      data-kind={step.kind}
      data-end-outcome={stepField(step, 'outcome')}
      data-active={String(data.active)}
      data-entry={String(data.entry)}
      data-selected={String(selected)}
      data-invalid={String(data.invalid)}
      style={{ width: placed.width, height: placed.height }}
    >
      <Handle
        type="target"
        position={Position.Top}
        id="in"
        isConnectable={editable}
        isConnectableStart={false}
        className="flows-card-in"
      />
      {step.kind === 'end' && (
        <Handle
          type="target"
          position={Position.Left}
          id={SIDE_HANDLE}
          isConnectable={false}
          className="flows-card-side"
        />
      )}
      <div className="flows-card-head">
        <span className="flows-card-title">{step.id}</span>
        <Badges data={data} />
        <span className="flows-card-meta">{subtitleOf(placed)}</span>
      </div>
      <Lanes id={step.id} lanes={lanes} />
      <Outcomes outcomes={outcomes} editable={editable} canAdd={data.canAdd} />
    </div>
  );
};
