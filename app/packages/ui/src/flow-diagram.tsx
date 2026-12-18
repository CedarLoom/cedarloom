import '@xyflow/react/dist/style.css';
import { Menu } from '@mantine/core';
import {
  Background,
  type CoordinateExtent,
  type Edge,
  type EdgeChangeset,
  type FinalConnectionState,
  getNodesBounds,
  getViewportForBounds,
  MarkerType,
  MiniMap,
  type NodeChangeset,
  ReactFlow,
  type ReactFlowInstance,
  ReactFlowProvider,
  type Viewport,
  type XYPosition,
} from '@xyflow/react';
import {
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { ADD_HANDLE, SIDE_HANDLE, StepCard, type StepCardNode } from './flow-card.tsx';
import type { DraftCheck } from './flow-check.ts';
import { ControlBar, type ControlBarProps, FIT, type HistoryControls, PALETTE_TYPE } from './flow-controls.tsx';
import {
  activeRunPaths,
  checksForStep,
  type FlowCheck,
  type FlowRun,
  type FlowStep,
  freeOutcomes,
  layoutFlow,
  type PlacedEdge,
  type PlacedStep,
} from './flow-layout.ts';
import { FlowOutline } from './flow-outline.tsx';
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
  invalidStep: string | undefined;
  check: DraftCheck;
  history: HistoryControls;
  onResetLayout: () => void;
  onSelect: (stepId: string | undefined) => void;
  onRename: (stepId: string) => void;
  onConnect: (fromId: string, outcome: string, toId: string) => void;
  onDelete: (stepIds: readonly string[], transitions: readonly { from: string; outcome: string }[]) => void;
  onAddStep: (kind: string, position: XYPosition) => void;
}

interface Picking {
  from: string;
  to: string;
  x: number;
  y: number;
}

const NODE_TYPES = { step: StepCard };
const READABLE_ZOOM = 0.7;
const EDGE_INSET = 24;
// Space around the steps in the page view.
const PAGE_PAD = 24;
// Where a step added beside the selected one goes: below it, this far.
const BESIDE_GAP = 28;

const ariaLabels = () => ({
  'node.a11yDescription.default': text('ui.flows.canvas.a11y-node'),
  'node.a11yDescription.keyboardDisabled': text('ui.flows.canvas.a11y-node-static'),
  'node.a11yDescription.ariaLiveMessage': ({ x, y }: { x: number; y: number }) =>
    text('ui.flows.canvas.a11y-moved', { x: Math.round(x), y: Math.round(y) }),
  'edge.a11yDescription.default': text('ui.flows.canvas.a11y-edge'),
  'minimap.ariaLabel': text('ui.flows.canvas.minimap'),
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
      deletable: !p.readOnly,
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
        invalid: id === p.invalidStep,
      },
    };
  });

interface EdgeView {
  focus: ReadonlySet<string>;
  selectedEdge: string | null;
  activeEdges: ReadonlySet<string>;
  yOf: (id: string) => number;
}

const edgeClass = (edge: PlacedEdge, view: EdgeView): string => {
  const back = view.yOf(edge.to) <= view.yOf(edge.from);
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

// Full screen: the whole flow when it fits at a readable zoom; a longer flow opens at that zoom from its entry at the top,
// with the selected step in view.
const openingView = (nodes: readonly StepCardNode[], box: HTMLElement | null): Viewport => {
  const bounds = getNodesBounds([...nodes]);
  const { clientWidth: width, clientHeight: height } = box ?? { clientWidth: 0, clientHeight: 0 };
  const view = getViewportForBounds(bounds, width, height, READABLE_ZOOM, FIT.maxZoom, FIT.padding);
  if (bounds.width * view.zoom <= width && bounds.height * view.zoom <= height) return view;
  const picked = nodes.find((n) => n.selected);
  const top = EDGE_INSET - bounds.y * view.zoom;
  const centered = picked ? height / 2 - (picked.position.y + (picked.height ?? 0) / 2) * view.zoom : top;
  return {
    zoom: view.zoom,
    x: view.x,
    y: Math.min(top, Math.max(centered, height - (bounds.y + bounds.height) * view.zoom - EDGE_INSET)),
  };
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

// Where a step added from the palette goes: under the pointer that dropped it, else below the selected step, else in
// the middle of the window.
type Point = { clientX: number; clientY: number };

const middleOf = (box: HTMLElement | null): Point => {
  const rect = box?.getBoundingClientRect();
  return rect === undefined
    ? { clientX: 0, clientY: 0 }
    : { clientX: rect.left + rect.width / 2, clientY: window.innerHeight / 2 };
};

const placeOf = (
  flow: ReactFlowInstance<StepCardNode> | null,
  box: HTMLElement | null,
  nodes: readonly StepCardNode[],
  point: Point | null,
): XYPosition => {
  const picked = point === null ? nodes.find((n) => n.selected) : undefined;
  if (picked !== undefined) return { x: picked.position.x, y: picked.position.y + (picked.height ?? 0) + BESIDE_GAP };
  const at = point ?? middleOf(box);
  return flow === null ? { x: 0, y: 0 } : flow.screenToFlowPosition({ x: at.clientX, y: at.clientY });
};

// One change for all a Delete removes, so a step and its transitions go together.
const deleteHandler =
  (p: DiagramProps, edges: readonly PlacedEdge[], clearEdge: (ids: ReadonlySet<string>) => void) =>
  ({ nodes, edges: removed }: { nodes: readonly { id: string }[]; edges: readonly { id: string }[] }): void => {
    const ids = new Set(removed.map((e) => e.id));
    clearEdge(ids);
    const transitions = edges.filter((e) => ids.has(e.id)).map((e) => ({ from: e.from, outcome: e.outcome }));
    p.onDelete(
      nodes.map((n) => n.id),
      transitions,
    );
  };

// How long a selected edge may take to be drawn again before its focus is given up.
const REFOCUS_MS = 2000;

// React Flow draws the edges again after one is selected, which drops the keyboard focus; once the selected edge is
// drawn again, this gives the focus back to it.
const refocusEdge = (box: HTMLElement | null, id: string): void => {
  if (box === null) return;
  const selector = `.react-flow__edge[data-id="${CSS.escape(id)}"]`;
  const drawn = box.querySelector(selector);
  const observer = new MutationObserver(() => {
    const edge = box.querySelector(selector);
    if (!(edge instanceof SVGElement) || edge === drawn) return;
    observer.disconnect();
    if (document.activeElement === document.body) edge.focus();
  });
  observer.observe(box, { childList: true, subtree: true });
  setTimeout(() => observer.disconnect(), REFOCUS_MS);
};

const useCanvasEvents = (p: DiagramProps, edges: readonly PlacedEdge[]) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const flowRef = useRef<ReactFlowInstance<StepCardNode> | null>(null);
  useDeleteKey(flowRef, !p.readOnly);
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
      if (change.type !== 'select') continue;
      if (change.selected) {
        setSelectedEdge(change.id);
        refocusEdge(wrapRef.current, change.id);
      } else setSelectedEdge((prev) => (prev === change.id ? null : prev));
    }
  };
  const onDelete = deleteHandler(p, edges, (ids) =>
    setSelectedEdge((prev) => (prev !== null && ids.has(prev) ? null : prev)),
  );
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
    flowRef,
    hovered,
    setHovered,
    selectedEdge,
    picking,
    setPicking,
    onNodesChange,
    onEdgesChange,
    onDelete,
    onConnectEnd,
  };
};

// What Delete removes: the focused kind, or on the page itself (a just-selected transition is being drawn again) the
// selected transitions, else the selected steps. Elsewhere, such as on a button, Delete removes nothing.
const deleteKindOf = (target: EventTarget | null, flow: ReactFlowInstance<StepCardNode>): 'node' | 'edge' | null => {
  if (target === document.body) return flow.getEdges().some((e) => e.selected) ? 'edge' : 'node';
  if (!(target instanceof Element)) return null;
  if (target.closest('.react-flow__edge') !== null) return 'edge';
  return target.closest('.react-flow__node') === null ? null : 'node';
};

// React Flow's own Delete key acts wherever the focus is, so the canvas listens itself and asks deleteKindOf.
const useDeleteKey = (flowRef: RefObject<ReactFlowInstance<StepCardNode> | null>, editable: boolean): void =>
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent): void => {
      const flow = flowRef.current;
      if (!editable || flow === null || (event.key !== 'Delete' && event.key !== 'Backspace')) return;
      const kind = deleteKindOf(event.target, flow);
      if (kind === null) return;
      event.preventDefault();
      void flow.deleteElements(
        kind === 'edge'
          ? { edges: flow.getEdges().filter((e) => e.selected) }
          : { nodes: flow.getNodes().filter((n) => n.selected) },
      );
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [flowRef, editable]);

const onDragOver = (event: DragEvent): void => {
  if (!event.dataTransfer.types.includes(PALETTE_TYPE)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
};

/**
 * The flow diagram: React Flow with a dagre layout, the main path top to bottom. The page view is as tall as the flow,
 * scrolls with the page and has no zoom or pan, with a sticky outline of the steps beside it; Full screen is the zoom
 * and pan canvas with a minimap.
 * Side outcomes into terminal steps show as rows on their step and draw their edges while that step or its target is
 * hovered or selected. Moved steps keep their position for the session; the flow file holds no layout. On an editable
 * draft, steps come from the palette, outcomes connect by drag, and Delete removes the selected steps and transitions.
 */
// The canvas props of an editable draft: Delete, connecting outcomes, and steps added from the palette where they are
// dropped, or with Enter below the selected step.
const editingOf = (p: DiagramProps, ev: ReturnType<typeof useCanvasEvents>, nodes: readonly StepCardNode[]) => {
  const addStep = (kind: string, point: Point | null): void => {
    const at = placeOf(ev.flowRef.current, ev.wrapRef.current, nodes, point);
    p.onAddStep(kind, { x: Math.round(at.x), y: Math.round(at.y) });
  };
  const onDrop = (event: DragEvent): void => {
    const kind = event.dataTransfer.getData(PALETTE_TYPE);
    if (kind === '') return;
    event.preventDefault();
    addStep(kind, event);
  };
  const props = p.readOnly ? {} : { nodesConnectable: true, onDragOver, onDrop };
  return { addStep, props };
};

// The nodes and edges React Flow draws: side edges show while their step or target is hovered or selected.
const modelOf = (p: DiagramProps, layout: ReturnType<typeof layoutFlow>, ev: ReturnType<typeof useCanvasEvents>) => {
  const { activeSteps, activeEdges } = activeRunPaths(p.steps, p.entry, p.runsMap);
  const nodes = toNodes(p, layout.steps, activeSteps);
  const yOf = (id: string): number => nodes.find((n) => n.id === id)?.position.y ?? 0;
  const focus = new Set([ev.hovered, p.selectedId].filter((id): id is string => id !== null && id !== undefined));
  const edges = toEdges(layout.edges, { focus, selectedEdge: ev.selectedEdge, activeEdges, yOf }, !p.readOnly);
  return { activeSteps, nodes, edges };
};

const CANVAS = {
  deleteKeyCode: null,
  minZoom: 0.2,
  maxZoom: 2,
  connectionRadius: 48,
  attributionPosition: 'bottom-left',
} as const;

// Steps stay below and right of the layout's corner, so the page view has nothing to scroll to above or left of it.
const PAGE_EXTENT: CoordinateExtent = [
  [0, 0],
  [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY],
];

// The page view shrinks the flow to its width down to this zoom, then scrolls sideways.
const PAGE_MIN_ZOOM = 0.75;

// In the page view the wheel and touch belong to the page: the viewport stays where the layout put it.
const PAGE_ONLY = {
  zoomOnScroll: false,
  zoomOnPinch: false,
  zoomOnDoubleClick: false,
  panOnDrag: false,
  panOnScroll: false,
  preventScrolling: false,
  autoPanOnNodeFocus: false,
  autoPanOnNodeDrag: false,
  autoPanOnConnect: false,
  minZoom: PAGE_MIN_ZOOM,
  maxZoom: 1,
} as const;

// The page view: the layout's top left corner PAGE_PAD in, shrunk to `avail` pixels of width when it is wider; and the size
// that holds every step, moved ones too. The zoom follows the layout alone, so dragging a step rescales nothing.
const pageViewOf = (steps: readonly PlacedStep[], nodes: readonly StepCardNode[], avail: number) => {
  const wide = Math.max(0, ...steps.map((c) => c.x + c.width)) + 2 * PAGE_PAD;
  const zoom = avail > 0 ? Math.min(1, Math.max(PAGE_MIN_ZOOM, avail / wide)) : 1;
  const right = Math.max(0, ...nodes.map((n) => n.position.x + (n.width ?? 0)));
  const bottom = Math.max(0, ...nodes.map((n) => n.position.y + (n.height ?? 0)));
  return {
    view: { x: PAGE_PAD * zoom, y: PAGE_PAD * zoom, zoom },
    width: (right + 2 * PAGE_PAD) * zoom,
    height: (bottom + 2 * PAGE_PAD) * zoom,
  };
};

// The width of the page view's scroll box.
const useWidth = (ref: RefObject<HTMLElement | null>): number => {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const box = ref.current;
    if (box === null) return undefined;
    const measure = (): void => setWidth(box.clientWidth);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => watch.disconnect();
  }, [ref]);
  return width;
};

// Full screen is the zoom and pan canvas over the page, left with Escape; the page view keeps its viewport otherwise.
const useFullScreen = (
  flowRef: RefObject<ReactFlowInstance<StepCardNode> | null>,
  page: Viewport,
  opening: () => Viewport,
) => {
  const [full, setFull] = useState(false);
  const { x, y, zoom } = page;
  // After the canvas has taken its size and React Flow its zoom limits; the page view follows the width it has.
  useEffect(() => {
    if (full) return undefined;
    const frame = requestAnimationFrame(() => void flowRef.current?.setViewport({ x, y, zoom }));
    return () => cancelAnimationFrame(frame);
  }, [full, x, y, zoom, flowRef]);
  useEffect(() => {
    if (!full) return undefined;
    const onKey = (event: globalThis.KeyboardEvent): void => {
      // A menu or tooltip over the canvas takes its own Escape.
      if (
        event.key === 'Escape' &&
        !(event.target instanceof Element && event.target.closest('[role="menu"], [role="tooltip"]'))
      )
        setFull(false);
    };
    // Captured, so no key handler of the page takes the Escape first.
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [full]);
  const goFull = (next: boolean): void => {
    setFull(next);
    if (next) requestAnimationFrame(() => void flowRef.current?.setViewport(opening()));
  };
  return { full, goFull };
};

const handlersOf = (p: DiagramProps, ev: ReturnType<typeof useCanvasEvents>, rename: (id: string) => void) => ({
  isValidConnection: (c: { source: string; target: string }) => c.source !== c.target,
  ariaLabelConfig: ariaLabels(),
  onNodesChange: ev.onNodesChange,
  onEdgesChange: ev.onEdgesChange,
  onDelete: ev.onDelete,
  onConnectEnd: ev.onConnectEnd,
  onPaneClick: () => p.onSelect(undefined),
  onNodeDoubleClick: (_: unknown, node: { id: string }) => !p.readOnly && rename(node.id),
  onNodeMouseEnter: (_: unknown, node: { id: string }) => ev.setHovered(node.id),
  onNodeMouseLeave: () => ev.setHovered(null),
});

interface SideProps {
  p: DiagramProps;
  nodes: readonly StepCardNode[];
  box: RefObject<HTMLElement | null>;
  view: Viewport;
  full: boolean;
  controls: Pick<ControlBarProps, 'onAdd' | 'onFull' | 'opening'>;
}

// The sidebar that stays in view: the controls, and in the page view the outline of the steps.
const DiagramSide = ({ p, nodes, box, view, full, controls }: SideProps): ReactNode => (
  <div className="flows-side">
    <ControlBar
      editable={!p.readOnly}
      history={p.history}
      check={p.check}
      onPick={p.onSelect}
      onResetLayout={p.onResetLayout}
      full={full}
      {...controls}
    />
    {!full && <FlowOutline nodes={nodes} box={box} view={view} selectedId={p.selectedId} onPick={p.onSelect} />}
  </div>
);

interface CanvasProps {
  p: DiagramProps;
  ev: ReturnType<typeof useCanvasEvents>;
  props: ReturnType<typeof editingOf>['props'];
  nodes: StepCardNode[];
  edges: Edge[];
  full: boolean;
  view: Viewport;
  rename: (id: string) => void;
}

const FlowCanvas = ({ p, ev, props, nodes, edges, full, view, rename }: CanvasProps): ReactNode => (
  <>
    <ReactFlow
      aria-label={text('ui.flows.diagram-label', { name: p.name })}
      nodes={nodes}
      edges={edges}
      nodeTypes={NODE_TYPES}
      onInit={(flow) => {
        ev.flowRef.current = flow;
        void flow.setViewport(view);
      }}
      {...CANVAS}
      {...(full ? {} : { ...PAGE_ONLY, nodeExtent: PAGE_EXTENT })}
      {...props}
      {...handlersOf(p, ev, rename)}
    >
      <Background gap={20} size={1} />
      {full && <MiniMap pannable zoomable className="flows-minimap" nodeColor="var(--cl-ink-2)" />}
    </ReactFlow>
    {ev.picking !== null && (
      <OutcomeMenu picking={ev.picking} steps={p.steps} onConnect={p.onConnect} onClose={() => ev.setPicking(null)} />
    )}
  </>
);

// In Full screen Tab stays on the diagram, and F2 (rename) leaves it for the step panel.
const keepInside = (event: KeyboardEvent<HTMLElement>, leave: () => void): void => {
  if (event.key === 'F2') leave();
  if (event.key !== 'Tab') return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), [tabindex="0"]')];
  const [first, last] = [items[0], items.at(-1)];
  const edge = event.shiftKey ? first : last;
  if (event.target !== edge) return;
  event.preventDefault();
  (event.shiftKey ? last : first)?.focus();
};

// Full screen is a modal dialog over the page.
const fullAttrs = (name: string, full: boolean, goFull: (full: boolean) => void) => ({
  'data-full': String(full),
  role: full ? 'dialog' : undefined,
  'aria-modal': full ? true : undefined,
  'aria-label': full ? text('ui.flows.diagram-label', { name }) : undefined,
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => full && keepInside(event, () => goFull(false)),
});

export const FlowDiagram = (p: DiagramProps): ReactNode => {
  const layout = layoutFlow(p.steps, p.entry, !p.readOnly);
  const ev = useCanvasEvents(p, layout.edges);
  const { activeSteps, nodes, edges } = modelOf(p, layout, ev);
  const editing = editingOf(p, ev, nodes);
  const scrollRef = useRef<HTMLDivElement>(null);
  const page = pageViewOf(layout.steps, nodes, useWidth(scrollRef));
  const opening = () => openingView(toNodes({ ...p, moved: {} }, layout.steps, activeSteps), ev.wrapRef.current);
  const { full, goFull } = useFullScreen(ev.flowRef, page.view, opening);
  const viewFor = (isFull: boolean): Viewport => (isFull ? opening() : page.view);
  // The step panel is behind Full screen: renaming leaves it first.
  const rename = (id: string): void => {
    if (full) goFull(false);
    p.onRename(id);
  };
  const controls = {
    onAdd: (kind: string) => editing.addStep(kind, null),
    onFull: goFull,
    opening: () => viewFor(full),
  };
  return (
    // The provider holds the nodes up front, so the controls beside the canvas share its store and a server render draws it.
    <ReactFlowProvider initialNodes={nodes} initialEdges={edges} initialWidth={page.width} initialHeight={page.height}>
      <div className="flows-diagram" {...fullAttrs(p.name, full, goFull)}>
        <DiagramSide p={p} nodes={nodes} box={ev.wrapRef} view={page.view} full={full} controls={controls} />
        <div className="flows-scroll" ref={scrollRef}>
          <div
            className="flows-canvas"
            ref={ev.wrapRef}
            style={full ? undefined : { width: page.width, height: page.height }}
          >
            <FlowCanvas
              p={p}
              ev={ev}
              props={editing.props}
              nodes={nodes}
              edges={edges}
              full={full}
              view={viewFor(full)}
              rename={rename}
            />
          </div>
        </div>
      </div>
    </ReactFlowProvider>
  );
};
