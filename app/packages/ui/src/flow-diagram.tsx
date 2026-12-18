import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import {
  activeRunPaths,
  checksForStep,
  type FlowCheck,
  type FlowRun,
  type FlowStep,
  type LayoutEdge,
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
  readOnly?: boolean;
  onSelect: (stepId: string) => void;
  onReorderStep?: (stepId: string, targetId: string | null) => void;
  onShiftStep?: (stepId: string, delta: -1 | 1) => void;
  onConnect?: (fromId: string, toId: string) => void;
  onDisconnect?: ((fromId: string, outcome: string) => void) | undefined;
}

interface DragState {
  id: string;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
}

interface NodeViewProps {
  node: LayoutNode;
  selected: boolean;
  active: boolean;
  animated: boolean;
  runCount: number;
  stepChecks: readonly FlowCheck[];
  readOnly: boolean;
  connecting: boolean;
  dropTarget: boolean;
  dragOffset: { dx: number; dy: number } | null;
  onActivateNode: (stepId: string) => void;
  onKeyDownNode: (event: KeyboardEvent<SVGGElement>, step: FlowStep) => void;
  onPointerDownNode: (event: PointerEvent<SVGGElement>, stepId: string) => void;
  onStartConnect: (stepId: string) => void;
}

const DRAG_THRESHOLD = 6;
const badgeFill = (attached: boolean): string => (attached ? 'var(--cl-accent)' : 'var(--mantine-color-dimmed)');

const useReducedMotion = (): boolean => {
  const query = '(prefers-reduced-motion: reduce)';
  const read = (): boolean =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  const [reduced, setReduced] = useState(read);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const media = window.matchMedia(query);
    setReduced(media.matches);
    const onChange = (event: MediaQueryListEvent): void => setReduced(event.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return reduced;
};

const subtitleOf = (node: LayoutNode): string => {
  if (node.laneKind === 'branch') return text('ui.flows.canvas.branch-steps', { count: node.branchCount ?? 0 });
  if (node.laneKind === 'target') return node.targetSubtitle ?? '';
  const { step } = node;
  const sub =
    stepField(step, 'skill') ??
    stepField(step, 'scriptId') ??
    stepField(step, 'gateKind') ??
    stepField(step, 'outcome') ??
    step.writeAccess;
  return sub === '' ? step.kind : `${step.kind} · ${sub}`;
};

const NodeBadges = ({
  width,
  height,
  runCount,
  stepChecks,
}: {
  width: number;
  height: number;
  runCount: number;
  stepChecks: readonly FlowCheck[];
}): ReactNode => (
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

const PortHandle = ({
  stepId,
  width,
  height,
  active,
  onStart,
}: {
  stepId: string;
  width: number;
  height: number;
  active: boolean;
  onStart: (stepId: string) => void;
}): ReactNode => (
  <circle
    className="flows-port"
    data-port={stepId}
    data-connecting={String(active)}
    cx={width}
    cy={height / 2}
    r={6}
    role="button"
    tabIndex={0}
    aria-label={text('ui.flows.canvas.connect-port', { id: stepId })}
    onPointerDown={(e) => e.stopPropagation()}
    onClick={(e) => {
      e.stopPropagation();
      onStart(stepId);
    }}
    onKeyDown={(e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      e.stopPropagation();
      onStart(stepId);
    }}
  />
);

const LaneNode = ({ node }: { node: LayoutNode }): ReactNode => (
  <g
    className="flows-node flows-node-lane"
    data-kind={node.laneKind ?? node.step.kind}
    data-parent={node.parentId}
    data-virtual="true"
    transform={`translate(${node.x},${node.y})`}
  >
    <rect className="flows-node-box" width={node.width} height={node.height} rx={6} ry={6} />
    <text className="flows-node-title" x={12} y={22}>
      {node.laneTitle ?? node.step.id}
    </text>
    <text className="flows-node-meta" x={12} y={39}>
      {subtitleOf(node)}
    </text>
  </g>
);

const StepNode = (p: NodeViewProps): ReactNode => {
  const { node, selected, active, animated, runCount, stepChecks, readOnly, dragOffset } = p;
  const { step, x, y, width, height } = node;
  const tx = x + (dragOffset?.dx ?? 0);
  const ty = y + (dragOffset?.dy ?? 0);
  const label = text('ui.flows.node-label', {
    id: step.id,
    kind: step.kind,
    runs: runCount,
    checks: stepChecks.length,
  });
  const canConnect = !readOnly && step.kind !== 'terminal';
  return (
    <g
      className="flows-node"
      data-step-id={step.id}
      data-kind={step.kind}
      data-selected={String(selected)}
      data-active={String(active)}
      data-animated={String(animated)}
      data-dragging={String(dragOffset !== null)}
      data-drop-target={String(p.dropTarget)}
      data-connecting={String(p.connecting)}
      transform={`translate(${tx},${ty})`}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={selected}
      onClick={() => p.onActivateNode(step.id)}
      onKeyDown={(event) => p.onKeyDownNode(event, step)}
      onPointerDown={(event) => p.onPointerDownNode(event, step.id)}
    >
      <rect className="flows-node-box" width={width} height={height} rx={8} ry={8} />
      <text className="flows-node-title" x={12} y={24}>
        {step.id}
      </text>
      <text className="flows-node-meta" x={12} y={42}>
        {subtitleOf(node)}
      </text>
      <NodeBadges width={width} height={height} runCount={runCount} stepChecks={stepChecks} />
      {canConnect && (
        <PortHandle stepId={step.id} width={width} height={height} active={p.connecting} onStart={p.onStartConnect} />
      )}
    </g>
  );
};

const DISCONNECT_KEYS = new Set(['Delete', 'Backspace', 'Enter', ' ']);

const edgeInteractiveProps = (edge: LayoutEdge, interactive: boolean, trigger: () => void) => {
  if (!interactive) return { className: 'flows-edge-group' };
  return {
    className: 'flows-edge-group flows-edge-btn',
    role: 'button' as const,
    tabIndex: 0,
    'aria-label': text('ui.flows.canvas.disconnect', { label: edge.label, from: edge.from, to: edge.to }),
    onClick: trigger,
    onKeyDown: (e: KeyboardEvent<SVGGElement>) => {
      if (!DISCONNECT_KEYS.has(e.key)) return;
      e.preventDefault();
      trigger();
    },
  };
};

const EdgeItem = ({
  edge,
  active,
  animated,
  editable,
  onDisconnect,
}: {
  edge: LayoutEdge;
  active: boolean;
  animated: boolean;
  editable: boolean;
  onDisconnect: ((fromId: string, outcome: string) => void) | undefined;
}): ReactNode => {
  const interactive = editable && !edge.virtual && edge.label !== '';
  const bind = edgeInteractiveProps(edge, interactive, () => onDisconnect?.(edge.from, edge.label));
  return (
    <g {...bind} data-edge-id={edge.id} data-virtual={String(edge.virtual === true)}>
      {interactive && <path className="flows-edge-hit" d={edge.path} />}
      <path
        className="flows-edge"
        data-back={String(edge.back)}
        data-active={String(active)}
        data-animated={String(animated)}
        d={edge.path}
        markerEnd="url(#flows-arrow)"
      />
      {edge.label !== '' && (
        <text className="flows-edge-label" x={edge.labelX} y={edge.labelY} textAnchor="middle">
          {edge.label}
        </text>
      )}
    </g>
  );
};

/** Finds the non-virtual target step id under a dragged step's center once past the drag threshold. */
export const findDropTarget = (nodes: readonly LayoutNode[], drag: DragState | null): string | null => {
  if (drag === null || Math.hypot(drag.dx, drag.dy) < DRAG_THRESHOLD) return null;
  const src = nodes.find((n) => !n.virtual && n.step.id === drag.id);
  if (src === undefined) return null;
  const cx = src.x + src.width / 2 + drag.dx;
  const cy = src.y + src.height / 2 + drag.dy;
  const hit = nodes.find(
    (n) => !n.virtual && n.step.id !== drag.id && cx >= n.x && cx <= n.x + n.width && cy >= n.y && cy <= n.y + n.height,
  );
  return hit?.step.id ?? null;
};

const isVirtualEdgeActive = (
  edge: LayoutEdge,
  activeSteps: ReadonlySet<string>,
  traversedSteps: ReadonlySet<string>,
  parentByLane: ReadonlyMap<string, string>,
): boolean => {
  if (activeSteps.has(edge.from) || traversedSteps.has(edge.to)) return true;
  const parent = parentByLane.get(edge.to);
  return parent !== undefined && traversedSteps.has(parent) && activeSteps.has(parent);
};

const shiftDelta = (key: string): -1 | 1 | null => {
  if (key === 'ArrowUp' || key === 'ArrowLeft') return -1;
  if (key === 'ArrowDown' || key === 'ArrowRight') return 1;
  return null;
};

/** Handles keyboard activation, connect (`c`), cancel (`Escape`), and reorder (`Alt+Arrow`) on a step node. */
export const handleStepKey = (
  event: Pick<KeyboardEvent<SVGGElement>, 'key' | 'altKey' | 'preventDefault'>,
  step: FlowStep,
  readOnly: boolean,
  actions: {
    activate: (id: string) => void;
    connect: (id: string) => void;
    cancel: () => void;
    shift: (id: string, delta: -1 | 1) => void;
  },
): void => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    return actions.activate(step.id);
  }
  if (event.key === 'Escape') {
    event.preventDefault();
    return actions.cancel();
  }
  if (readOnly) return;
  if (event.key.toLowerCase() === 'c' && step.kind !== 'terminal') {
    event.preventDefault();
    return actions.connect(step.id);
  }
  const delta = event.altKey ? shiftDelta(event.key) : null;
  if (delta !== null) {
    event.preventDefault();
    actions.shift(step.id, delta);
  }
};

const useCanvasDrag = (
  readOnly: boolean,
  nodes: readonly LayoutNode[],
  onReorderStep?: (stepId: string, targetId: string | null) => void,
) => {
  const [drag, setDrag] = useState<DragState | null>(null);
  const movedRef = useRef(false);
  const dropTarget = findDropTarget(nodes, drag);
  const start = (event: PointerEvent<SVGGElement>, stepId: string): void => {
    if (readOnly || event.button !== 0) return;
    movedRef.current = false;
    setDrag({ id: stepId, startX: event.clientX, startY: event.clientY, dx: 0, dy: 0 });
  };
  const move = (event: PointerEvent<SVGSVGElement>): void => {
    if (drag === null) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.hypot(dx, dy) >= DRAG_THRESHOLD) movedRef.current = true;
    setDrag({ ...drag, dx, dy });
  };
  const end = (): void => {
    if (drag === null) return;
    if (dropTarget !== null) onReorderStep?.(drag.id, dropTarget);
    setDrag(null);
  };
  const consumeMoved = (): boolean => {
    if (!movedRef.current) return false;
    movedRef.current = false;
    return true;
  };
  return { drag, dropTarget, start, move, end, consumeMoved };
};

const DiagramEdges = ({
  edges,
  activeSteps,
  traversedSteps,
  activeEdges,
  parentByLane,
  reducedMotion,
  editable,
  onDisconnect,
}: {
  edges: readonly LayoutEdge[];
  activeSteps: ReadonlySet<string>;
  traversedSteps: ReadonlySet<string>;
  activeEdges: ReadonlySet<string>;
  parentByLane: ReadonlyMap<string, string>;
  reducedMotion: boolean;
  editable: boolean;
  onDisconnect: ((fromId: string, outcome: string) => void) | undefined;
}): ReactNode =>
  edges.map((edge) => {
    const active = edge.virtual
      ? isVirtualEdgeActive(edge, activeSteps, traversedSteps, parentByLane)
      : activeEdges.has(edge.id);
    return (
      <EdgeItem
        key={edge.id}
        edge={edge}
        active={active}
        animated={active && !reducedMotion}
        editable={editable}
        onDisconnect={onDisconnect}
      />
    );
  });

const DiagramNodes = ({
  nodes,
  p,
  readOnly,
  activeSteps,
  reducedMotion,
  connectingFrom,
  drag,
  activate,
  toggleConnect,
  keyActions,
}: {
  nodes: readonly LayoutNode[];
  p: DiagramProps;
  readOnly: boolean;
  activeSteps: ReadonlySet<string>;
  reducedMotion: boolean;
  connectingFrom: string | null;
  drag: ReturnType<typeof useCanvasDrag>;
  activate: (id: string) => void;
  toggleConnect: (id: string) => void;
  keyActions: Parameters<typeof handleStepKey>[3];
}): ReactNode =>
  nodes.map((node) =>
    node.virtual ? (
      <LaneNode key={node.step.id} node={node} />
    ) : (
      <StepNode
        key={node.step.id}
        node={node}
        selected={node.step.id === p.selectedId}
        active={activeSteps.has(node.step.id)}
        animated={activeSteps.has(node.step.id) && !reducedMotion}
        runCount={p.runsMap.get(node.step.id)?.length ?? 0}
        stepChecks={checksForStep(p.checks, node.step)}
        readOnly={readOnly}
        connecting={connectingFrom === node.step.id}
        dropTarget={drag.dropTarget === node.step.id}
        dragOffset={drag.drag?.id === node.step.id ? { dx: drag.drag.dx, dy: drag.drag.dy } : null}
        onActivateNode={activate}
        onKeyDownNode={(e, step) => handleStepKey(e, step, readOnly, keyActions)}
        onPointerDownNode={drag.start}
        onStartConnect={toggleConnect}
      />
    ),
  );

const ArrowDefs = (): ReactNode => (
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
);

const useDiagramController = (p: DiagramProps, readOnly: boolean, nodes: readonly LayoutNode[]) => {
  const [connectingFrom, setConnectingFrom] = useState<string | null>(null);
  const drag = useCanvasDrag(readOnly, nodes, p.onReorderStep);
  const activate = (stepId: string): void => {
    if (drag.consumeMoved()) return;
    if (!readOnly && connectingFrom !== null) {
      if (connectingFrom !== stepId) p.onConnect?.(connectingFrom, stepId);
      setConnectingFrom(null);
      return;
    }
    p.onSelect(stepId);
  };
  const toggleConnect = (stepId: string): void => setConnectingFrom((prev) => (prev === stepId ? null : stepId));
  const keyActions = {
    activate,
    connect: toggleConnect,
    cancel: () => setConnectingFrom(null),
    shift: (id: string, delta: -1 | 1) => p.onShiftStep?.(id, delta),
  };
  return { connectingFrom, drag, activate, toggleConnect, keyActions };
};

const GroupRects = ({ groups }: { groups: ReturnType<typeof layoutFlow>['groups'] }): ReactNode =>
  groups.map((g) => (
    <rect
      key={g.id}
      className="flows-lane-group"
      data-group-parent={g.parentId}
      aria-label={text('ui.flows.canvas.lane-group', { id: g.parentId })}
      x={g.x}
      y={g.y}
      width={g.width}
      height={g.height}
      rx={10}
      ry={10}
    />
  ));

const DiagramContent = ({
  p,
  readOnly,
  reducedMotion,
  ctrl,
  layout,
}: {
  p: DiagramProps;
  readOnly: boolean;
  reducedMotion: boolean;
  ctrl: ReturnType<typeof useDiagramController>;
  layout: ReturnType<typeof layoutFlow>;
}): ReactNode => {
  const { activeSteps, traversedSteps, activeEdges } = activeRunPaths(p.steps, p.entry, p.runsMap);
  const parentByLane = new Map(
    layout.nodes.filter((n) => n.parentId !== undefined).map((n) => [n.step.id, n.parentId ?? '']),
  );
  return (
    <>
      <ArrowDefs />
      <GroupRects groups={layout.groups} />
      <DiagramEdges
        edges={layout.edges}
        activeSteps={activeSteps}
        traversedSteps={traversedSteps}
        activeEdges={activeEdges}
        parentByLane={parentByLane}
        reducedMotion={reducedMotion}
        editable={!readOnly}
        onDisconnect={p.onDisconnect}
      />
      <DiagramNodes
        nodes={layout.nodes}
        p={p}
        readOnly={readOnly}
        activeSteps={activeSteps}
        reducedMotion={reducedMotion}
        connectingFrom={ctrl.connectingFrom}
        drag={ctrl.drag}
        activate={ctrl.activate}
        toggleConnect={ctrl.toggleConnect}
        keyActions={ctrl.keyActions}
      />
    </>
  );
};

/** Interactive auto-layout SVG DAG diagram for a flow template, with parallel lanes, drag/keyboard editing, and live run animation. */
export const FlowDiagram = (p: DiagramProps): ReactNode => {
  const readOnly = p.readOnly ?? true;
  const layout = layoutFlow(p.steps, p.entry);
  const reducedMotion = useReducedMotion();
  const ctrl = useDiagramController(p, readOnly, layout.nodes);
  const status = ctrl.connectingFrom === null ? '' : text('ui.flows.canvas.connecting', { id: ctrl.connectingFrom });
  return (
    <div className="flows-canvas-wrap">
      <svg
        className="flows-svg"
        width={layout.width}
        height={layout.height}
        viewBox={`0 0 ${layout.width} ${layout.height}`}
        role="group"
        aria-label={text('ui.flows.diagram-label', { name: p.name })}
        data-reduced-motion={String(reducedMotion)}
        data-connecting-from={ctrl.connectingFrom ?? ''}
        onPointerMove={ctrl.drag.move}
        onPointerUp={ctrl.drag.end}
        onPointerCancel={ctrl.drag.end}
      >
        <DiagramContent p={p} readOnly={readOnly} reducedMotion={reducedMotion} ctrl={ctrl} layout={layout} />
      </svg>
      <span className="flows-sr-only" role="status" aria-live="polite">
        {status}
      </span>
    </div>
  );
};
