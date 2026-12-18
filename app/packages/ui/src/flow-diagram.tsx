import '@xyflow/react/dist/style.css';
import { ActionIcon, Menu, Tooltip } from '@mantine/core';
import {
  Background,
  type Edge,
  type EdgeChangeset,
  type FinalConnectionState,
  getNodesBounds,
  getViewportForBounds,
  MarkerType,
  MiniMap,
  type NodeChangeset,
  Panel,
  ReactFlow,
  useReactFlow,
  type Viewport,
  type XYPosition,
} from '@xyflow/react';
import { Maximize, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import { type ReactNode, useRef, useState } from 'react';
import { ADD_HANDLE, SIDE_HANDLE, StepCard, type StepCardNode } from './flow-card.tsx';
import {
  activeRunPaths,
  checksForStep,
  type FlowCheck,
  type FlowRun,
  type FlowStep,
  freeOutcomes,
  layoutFlow,
  type PlacedEdge,
} from './flow-layout.ts';
import { text } from './message.ts';

interface DiagramProps {
  name: string;
  steps: readonly FlowStep[];
  entry: string;
  selectedId: string | undefined;
  checks: readonly FlowCheck[];
  runsMap: ReadonlyMap<string, FlowRun[]>;
  readOnly: boolean;
  moved: Readonly<Record<string, XYPosition>>;
  onMove: (stepId: string, position: XYPosition) => void;
  onResetLayout: () => void;
  onSelect: (stepId: string) => void;
  onConnect: (fromId: string, outcome: string, toId: string) => void;
  onDisconnect: (fromId: string, outcome: string) => void;
}

interface Picking {
  from: string;
  to: string;
  x: number;
  y: number;
}

const NODE_TYPES = { step: StepCard };
const FIT = { padding: 0.08, maxZoom: 1, duration: 200 } as const;
const READABLE_ZOOM = 0.7;
const EDGE_INSET = 24;
// Below the control bar.
const TOP_INSET = 80;
const STEP = { duration: 200 } as const;

const ariaLabels = () => ({
  'node.a11yDescription.default': text('ui.flows.canvas.a11y-node'),
  'node.a11yDescription.keyboardDisabled': text('ui.flows.canvas.a11y-node-static'),
  'node.a11yDescription.ariaLiveMessage': ({ x, y }: { x: number; y: number }) =>
    text('ui.flows.canvas.a11y-moved', { x: Math.round(x), y: Math.round(y) }),
  'edge.a11yDescription.default': text('ui.flows.canvas.a11y-edge'),
  'minimap.ariaLabel': text('ui.flows.canvas.minimap'),
  'handle.ariaLabel': text('ui.flows.canvas.handle'),
});

const toNodes = (p: DiagramProps, placed: ReturnType<typeof layoutFlow>['steps'], active: ReadonlySet<string>) =>
  placed.map((card): StepCardNode => {
    const id = card.step.id;
    const stepChecks = checksForStep(p.checks, card.step);
    const runCount = p.runsMap.get(id)?.length ?? 0;
    return {
      id,
      type: 'step',
      position: p.moved[id] ?? { x: card.x, y: card.y },
      width: card.width,
      height: card.height,
      selected: id === p.selectedId,
      deletable: false,
      connectable: !p.readOnly,
      ariaLabel: text('ui.flows.node-label', { id, kind: card.step.kind, runs: runCount, checks: stepChecks.length }),
      data: {
        placed: card,
        runCount,
        checks: stepChecks.length,
        attached: stepChecks.some((c) => c.attached),
        active: active.has(id),
        entry: id === p.entry,
        editable: !p.readOnly,
        canAdd: !p.readOnly && freeOutcomes(card.step).length > 0,
      },
    };
  });

interface EdgeView {
  focus: ReadonlySet<string>;
  selectedEdge: string | null;
  activeEdges: ReadonlySet<string>;
  xOf: (id: string) => number;
}

const edgeClass = (edge: PlacedEdge, view: EdgeView): string => {
  const back = view.xOf(edge.to) <= view.xOf(edge.from);
  return ['flows-edge', edge.side ? 'flows-edge-side' : '', back ? 'flows-edge-back' : ''].filter(Boolean).join(' ');
};

const toEdges = (edges: readonly PlacedEdge[], view: EdgeView, editable: boolean): Edge[] =>
  edges.map((edge) => {
    const hidden = edge.side && !view.focus.has(edge.from) && !view.focus.has(edge.to);
    return {
      id: edge.id,
      source: edge.from,
      sourceHandle: edge.outcome,
      target: edge.to,
      targetHandle: edge.side ? SIDE_HANDLE : 'in',
      type: edge.side ? 'default' : 'smoothstep',
      hidden,
      selected: !hidden && edge.id === view.selectedEdge,
      selectable: editable,
      deletable: editable && !hidden,
      focusable: editable && !hidden,
      animated: view.activeEdges.has(edge.id),
      className: edgeClass(edge, view),
      markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14 },
      ariaLabel: text('ui.flows.canvas.edge', { from: edge.from, outcome: edge.outcome, to: edge.to }),
    };
  });

// The whole flow when it fits at a readable zoom; a longer flow opens at that zoom from its entry side, with the
// selected step in view.
const openingView = (nodes: readonly StepCardNode[], box: HTMLElement | null): Viewport => {
  const bounds = getNodesBounds([...nodes]);
  const { clientWidth: width, clientHeight: height } = box ?? { clientWidth: 0, clientHeight: 0 };
  const view = getViewportForBounds(bounds, width, height, READABLE_ZOOM, FIT.maxZoom, FIT.padding);
  if (bounds.width * view.zoom <= width && bounds.height * view.zoom <= height) return view;
  const left = EDGE_INSET - bounds.x * view.zoom;
  const picked = nodes.find((n) => n.selected);
  const centered = picked ? width / 2 - (picked.position.x + (picked.width ?? 0) / 2) * view.zoom : left;
  return { zoom: view.zoom, x: Math.min(left, centered), y: TOP_INSET - bounds.y * view.zoom };
};

const ControlBar = ({ onResetLayout, opening }: { onResetLayout: () => void; opening: () => Viewport }): ReactNode => {
  const flow = useReactFlow();
  const buttons = [
    { label: text('ui.flows.canvas.zoom-out'), icon: <ZoomOut size={16} />, run: () => void flow.zoomOut(STEP) },
    { label: text('ui.flows.canvas.zoom-in'), icon: <ZoomIn size={16} />, run: () => void flow.zoomIn(STEP) },
    { label: text('ui.flows.canvas.fit'), icon: <Maximize size={16} />, run: () => void flow.fitView(FIT) },
    {
      label: text('ui.flows.canvas.reset-layout'),
      icon: <RotateCcw size={16} />,
      run: () => {
        onResetLayout();
        void flow.setViewport(opening(), STEP);
      },
    },
  ];
  return (
    <Panel position="top-left" className="flows-controls">
      <ActionIcon.Group aria-label={text('ui.flows.canvas.controls')}>
        {buttons.map((b) => (
          <Tooltip key={b.label} label={b.label} withArrow>
            <ActionIcon variant="default" size="lg" aria-label={b.label} onClick={b.run}>
              {b.icon}
            </ActionIcon>
          </Tooltip>
        ))}
      </ActionIcon.Group>
    </Panel>
  );
};

const OutcomeMenu = ({
  picking,
  steps,
  onConnect,
  onClose,
}: {
  picking: Picking;
  steps: readonly FlowStep[];
  onConnect: DiagramProps['onConnect'];
  onClose: () => void;
}): ReactNode => {
  const source = steps.find((s) => s.id === picking.from);
  return (
    <Menu opened onChange={(opened) => !opened && onClose()} position="bottom-start" withinPortal>
      <Menu.Target>
        <span className="flows-menu-anchor" style={{ left: picking.x, top: picking.y }} />
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{text('ui.flows.canvas.pick-outcome', { from: picking.from, to: picking.to })}</Menu.Label>
        {(source === undefined ? [] : freeOutcomes(source)).map((outcome) => (
          <Menu.Item
            key={outcome}
            onClick={() => {
              onConnect(picking.from, outcome, picking.to);
              onClose();
            }}
          >
            {outcome}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
};

const pointerOf = (event: MouseEvent | TouchEvent): { clientX: number; clientY: number } =>
  'changedTouches' in event ? (event.changedTouches[0] ?? { clientX: 0, clientY: 0 }) : event;

// The finished connection a drag made, from an outcome handle to another step.
const linkOf = (state: FinalConnectionState): { from: string; outcome: string; to: string } | null => {
  const outcome = state.fromHandle?.id;
  if (state.isValid !== true || state.fromHandle?.type !== 'source' || state.fromNode === null || state.toNode === null)
    return null;
  if (!outcome) return null;
  return { from: state.fromNode.id, outcome, to: state.toNode.id };
};

const useCanvasEvents = (p: DiagramProps, edges: readonly PlacedEdge[]) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [picking, setPicking] = useState<Picking | null>(null);
  const onNodesChange = (changes: NodeChangeset<StepCardNode>): void => {
    for (const change of changes) {
      if (change.type === 'position' && change.position !== undefined) p.onMove(change.id, change.position);
      if (change.type === 'select' && change.selected) p.onSelect(change.id);
    }
  };
  const onEdgesChange = (changes: EdgeChangeset): void => {
    for (const change of changes) {
      if (change.type === 'select' && change.selected) setSelectedEdge(change.id);
      if (change.type === 'select' && !change.selected) setSelectedEdge((prev) => (prev === change.id ? null : prev));
      if (change.type !== 'remove') continue;
      setSelectedEdge((prev) => (prev === change.id ? null : prev));
      const removed = edges.find((e) => e.id === change.id);
      if (removed !== undefined) p.onDisconnect(removed.from, removed.outcome);
    }
  };
  const onConnectEnd = (event: MouseEvent | TouchEvent, state: FinalConnectionState): void => {
    const link = linkOf(state);
    if (link === null) return;
    if (link.outcome !== ADD_HANDLE) return p.onConnect(link.from, link.outcome, link.to);
    const box = wrapRef.current?.getBoundingClientRect();
    const { clientX, clientY } = pointerOf(event);
    setPicking({ from: link.from, to: link.to, x: clientX - (box?.left ?? 0), y: clientY - (box?.top ?? 0) });
  };
  return {
    wrapRef,
    hovered,
    setHovered,
    selectedEdge,
    picking,
    setPicking,
    onNodesChange,
    onEdgesChange,
    onConnectEnd,
  };
};

/**
 * The flow canvas: React Flow with a dagre layout, the main path left to right, zoom, pan, a minimap and a control bar.
 * Side outcomes into terminal steps show as rows on their step and draw their edges while that step or its target is
 * hovered or selected. Moved steps keep their position for the session; the flow file holds no layout.
 */
export const FlowDiagram = (p: DiagramProps): ReactNode => {
  const layout = layoutFlow(p.steps, p.entry, !p.readOnly);
  const ev = useCanvasEvents(p, layout.edges);
  const { activeSteps, activeEdges } = activeRunPaths(p.steps, p.entry, p.runsMap);
  const nodes = toNodes(p, layout.steps, activeSteps);
  const xOf = (id: string): number => nodes.find((n) => n.id === id)?.position.x ?? 0;
  const focus = new Set([ev.hovered, p.selectedId].filter((id): id is string => id !== null && id !== undefined));
  const edges = toEdges(layout.edges, { focus, selectedEdge: ev.selectedEdge, activeEdges, xOf }, !p.readOnly);
  return (
    <div className="flows-canvas" ref={ev.wrapRef}>
      <ReactFlow
        role="group"
        aria-label={text('ui.flows.diagram-label', { name: p.name })}
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        onInit={(flow) => void flow.setViewport(openingView(nodes, ev.wrapRef.current))}
        minZoom={0.2}
        maxZoom={2}
        connectionRadius={48}
        deleteKeyCode={p.readOnly ? null : ['Delete', 'Backspace']}
        nodesConnectable={!p.readOnly}
        isValidConnection={(c) => c.source !== c.target}
        ariaLabelConfig={ariaLabels()}
        attributionPosition="bottom-left"
        onNodesChange={ev.onNodesChange}
        onEdgesChange={ev.onEdgesChange}
        onConnectEnd={ev.onConnectEnd}
        onNodeMouseEnter={(_, node) => ev.setHovered(node.id)}
        onNodeMouseLeave={() => ev.setHovered(null)}
      >
        <Background gap={20} size={1} />
        <ControlBar
          onResetLayout={p.onResetLayout}
          opening={() => openingView(toNodes({ ...p, moved: {} }, layout.steps, activeSteps), ev.wrapRef.current)}
        />
        <MiniMap pannable zoomable className="flows-minimap" nodeColor="var(--cl-ink-2)" />
      </ReactFlow>
      {ev.picking !== null && (
        <OutcomeMenu picking={ev.picking} steps={p.steps} onConnect={p.onConnect} onClose={() => ev.setPicking(null)} />
      )}
    </div>
  );
};
