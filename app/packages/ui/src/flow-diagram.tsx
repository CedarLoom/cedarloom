import type { KeyboardEvent, ReactNode } from 'react';
import {
  checksForStep,
  type FlowCheck,
  type FlowRun,
  type FlowStep,
  type LayoutNode,
  layoutFlow,
  stepField,
} from './flow-layout.ts';
import { text } from './message.ts';

interface DiagramProps {
  name: string;
  steps: readonly FlowStep[];
  entry: string;
  selectedId: string | undefined;
  checks: readonly FlowCheck[];
  runsMap: ReadonlyMap<string, FlowRun[]>;
  onSelect: (stepId: string) => void;
}

interface NodeProps {
  node: LayoutNode;
  selected: boolean;
  runCount: number;
  stepChecks: readonly FlowCheck[];
  onSelect: (stepId: string) => void;
}

const badgeFill = (attached: boolean): string => (attached ? 'var(--cl-accent)' : 'var(--mantine-color-dimmed)');

const subtitleOf = (step: FlowStep): string => {
  const sub =
    stepField(step, 'skill') ??
    stepField(step, 'scriptId') ??
    stepField(step, 'gateKind') ??
    stepField(step, 'outcome') ??
    step.writeAccess;
  return sub === '' ? step.kind : `${step.kind} · ${sub}`;
};

const onActivate = (event: KeyboardEvent<SVGGElement>, run: () => void): void => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  run();
};

const NodeBadges = ({
  width,
  height,
  runCount,
  stepChecks,
}: Omit<NodeProps, 'node' | 'selected' | 'onSelect'> & { width: number; height: number }): ReactNode => (
  <>
    {runCount > 0 && (
      <g transform={`translate(${width - 34}, 10)`}>
        <rect width={24} height={18} rx={9} fill="var(--cl-accent)" />
        <text x={12} y={13} textAnchor="middle" fill="#fff" fontSize={10} fontWeight={600}>
          {runCount}
        </text>
      </g>
    )}
    {stepChecks.length > 0 && (
      <g transform={`translate(12, ${height - 18})`}>
        <circle cx={4} cy={6} r={3.5} fill={badgeFill(stepChecks.some((c) => c.attached))} />
        <text x={12} y={10} className="flows-edge-label">
          {text('ui.flows.checks-count', { count: stepChecks.length })}
        </text>
      </g>
    )}
  </>
);

const StepNode = ({ node, selected, runCount, stepChecks, onSelect }: NodeProps): ReactNode => {
  const { step, x, y, width, height } = node;
  const label = text('ui.flows.node-label', {
    id: step.id,
    kind: step.kind,
    runs: runCount,
    checks: stepChecks.length,
  });
  return (
    <g
      className="flows-node"
      data-kind={step.kind}
      data-selected={String(selected)}
      transform={`translate(${x},${y})`}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={selected}
      onClick={() => onSelect(step.id)}
      onKeyDown={(event) => onActivate(event, () => onSelect(step.id))}
    >
      <rect className="flows-node-box" width={width} height={height} rx={8} ry={8} />
      <text className="flows-node-title" x={12} y={24}>
        {step.id}
      </text>
      <text className="flows-node-meta" x={12} y={42}>
        {subtitleOf(step)}
      </text>
      <NodeBadges width={width} height={height} runCount={runCount} stepChecks={stepChecks} />
    </g>
  );
};

/** Accessible auto-layout SVG DAG diagram for a flow template, with live run badges and extension check indicators. */
export const FlowDiagram = ({ name, steps, entry, selectedId, checks, runsMap, onSelect }: DiagramProps): ReactNode => {
  const { nodes, edges, width, height } = layoutFlow(steps, entry);
  return (
    <div className="flows-canvas-wrap">
      <svg
        className="flows-svg"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="group"
        aria-label={text('ui.flows.diagram-label', { name })}
      >
        <defs>
          <marker
            id="flows-arrow"
            viewBox="0 0 10 10"
            refX={9}
            refY={5}
            markerWidth={6}
            markerHeight={6}
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--mantine-color-dimmed)" />
          </marker>
        </defs>
        {edges.map((edge) => (
          <g key={edge.id}>
            <path className="flows-edge" data-back={String(edge.back)} d={edge.path} markerEnd="url(#flows-arrow)" />
            <text className="flows-edge-label" x={edge.labelX} y={edge.labelY} textAnchor="middle">
              {edge.label}
            </text>
          </g>
        ))}
        {nodes.map((node) => (
          <StepNode
            key={node.step.id}
            node={node}
            selected={node.step.id === selectedId}
            runCount={runsMap.get(node.step.id)?.length ?? 0}
            stepChecks={checksForStep(checks, node.step)}
            onSelect={onSelect}
          />
        ))}
      </svg>
    </div>
  );
};
