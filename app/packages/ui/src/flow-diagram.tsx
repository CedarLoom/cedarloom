import '@xyflow/react/dist/style.css';
import { Menu } from '@mantine/core';
import {
  Background,
  type Edge,
  type EdgeChangeset,
  type FinalConnectionState,
  getViewportForBounds,
  MarkerType,
  MiniMap,
  type NodeChangeset,
  ReactFlow,
  type ReactFlowInstance,
  ReactFlowProvider,
  type Viewport,
} from '@xyflow/react';
import { type DragEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { StageBox, type StageNode, StepCard, type StepCardNode } from './flow-card.tsx';
import type { DraftCheck } from './flow-check.ts';
import { ControlBar, FIT, type HistoryControls, PALETTE_TYPE } from './flow-controls.tsx';
import { LaneEdge, type LaneEdgeData } from './flow-edge.tsx';
import { type FlowLayout, layoutFlow, type PlacedEdge, type PlacedStep } from './flow-layout.ts';
import { isBoxOpen, useOpened } from './flow-parts.tsx';
import { type FlowRun, marksOf, takenLines } from './flow-runs.ts';
import { allowedOutcomes, checksForStep, type FlowCheck, type FlowStep, transitionsOf } from './flow-step.ts';
import { text } from './message.ts';

interface DiagramProps {
  name: string;
  steps: readonly FlowStep[];
  entry: string;
  /** The place of the selected step, which may be one in a branch of a parallel step. */
  selectedId: string | undefined;
  checks: readonly FlowCheck[];
  runsMap: ReadonlyMap<string, FlowRun[]>;
  readOnly: boolean;
  invalidStep: string | undefined;
  /** The places the picked risk level skips. */
  skipped: ReadonlySet<string>;
  check: DraftCheck;
  history: HistoryControls;
  onSelect: (stepId: string | undefined) => void;
  onRename: (stepId: string) => void;
  onConnect: (fromId: string, outcome: string, toId: string) => void;
  onDelete: (stepIds: readonly string[], transitions: readonly { from: string; outcome: string }[]) => void;
  onAddStep: (kind: string) => void;
}

interface Picking {
  from: string;
  to: string;
  x: number;
  y: number;
}

type CanvasNode = StepCardNode | StageNode;
type CanvasEdge = Edge<LaneEdgeData, 'lane'>;
type Canvas = ReactFlowInstance<CanvasNode, CanvasEdge>;

const NODE_TYPES = { step: StepCard, stage: StageBox };
const EDGE_TYPES = { lane: LaneEdge };
const READABLE_ZOOM = 0.7;
const EDGE_INSET = 24;
// Space around the steps in the page view.
const PAGE_PAD = 24;

const ariaLabels = () => ({
  'node.a11yDescription.default': text('ui.flows.canvas.a11y-node'),
  'node.a11yDescription.keyboardDisabled': text('ui.flows.canvas.a11y-node-static'),
  'edge.a11yDescription.default': text('ui.flows.canvas.a11y-edge'),
  'minimap.ariaLabel': text('ui.flows.canvas.minimap'),
});

const toNodes = (
  p: DiagramProps,
  layout: FlowLayout,
  setOpen: (place: string, open: boolean) => void,
): CanvasNode[] => [
  ...layout.stages.map(
    (stage, index): StageNode => ({
      id: `stage:${String(index)}`,
      type: 'stage',
      position: { x: stage.x, y: stage.y },
      width: stage.width,
      height: stage.height,
      zIndex: -1,
      selectable: false,
      focusable: false,
      deletable: false,
      connectable: false,
      // The box lets clicks through to the lines and the canvas behind it.
      style: { pointerEvents: 'none' },
      data: { stage, running: stage.steps.reduce((sum, id) => sum + (p.runsMap.get(id)?.length ?? 0), 0) },
    }),
  ),
  ...layout.steps.map((card) => toCard(p, card, () => setOpen(card.step.id, card.box === null))),
];

const toCard = (p: DiagramProps, card: PlacedStep, onToggle: () => void): StepCardNode => {
  const { id, kind } = card.step;
  const stepChecks = checksForStep(p.checks, card.step);
  const marks = marksOf(p.runsMap.get(id) ?? []);
  return {
    id,
    type: 'step',
    // A step that cannot be dragged would else hand its double click to the canvas, which zooms.
    className: 'nopan',
    position: { x: card.x, y: card.y },
    width: card.width,
    height: card.height,
    selected: id === p.selectedId,
    deletable: !p.readOnly,
    connectable: !p.readOnly,
    ariaLabel: text('ui.flows.node-label', {
      id,
      kind,
      runs: marks.length,
      stuck: marks.filter((mark) => mark === 'stuck').length,
      checks: stepChecks.length,
    }),
    data: {
      placed: card,
      marks,
      checks: stepChecks.length,
      attached: stepChecks.some((c) => c.attached),
      editable: !p.readOnly,
      invalid: id === p.invalidStep,
      selectedId: p.selectedId,
      skipped: p.skipped,
      onPick: p.onSelect,
      onToggle,
    },
  };
};

interface EdgeView {
  /** The step whose lines stay while the others fade: the hovered one, else the selected one. */
  focus: string | undefined;
  selectedEdge: string | null;
  taken: ReadonlySet<string>;
}

const arrowColor = (edge: PlacedEdge, view: EdgeView): string => {
  if (view.taken.has(edge.id)) return 'var(--cl-accent)';
  return edge.route === 'back' ? 'var(--cl-warn-text)' : 'var(--cl-ink-2)';
};

const toEdges = (edges: readonly PlacedEdge[], view: EdgeView, editable: boolean): CanvasEdge[] =>
  edges.map((edge) => {
    const faded = view.focus !== undefined && edge.from !== view.focus && edge.to !== view.focus;
    return {
      id: edge.id,
      source: edge.from,
      target: edge.to,
      type: 'lane',
      data: { placed: edge, faded },
      selected: edge.id === view.selectedEdge,
      selectable: editable,
      deletable: editable,
      focusable: editable,
      animated: view.taken.has(edge.id),
      className: `flows-edge-${edge.route}${faded ? ' flows-edge-faded' : ''}`,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        width: 14,
        height: 14,
        // One size, also on a line drawn thicker.
        markerUnits: 'userSpaceOnUse',
        color: arrowColor(edge, view),
      },
      ariaLabel: text('ui.flows.canvas.edge', { from: edge.from, outcome: edge.outcomes.join(', '), to: edge.to }),
    };
  });

// Full screen: the whole flow when it fits at a readable zoom; a longer flow opens at that zoom from its entry at the top,
// with the selected step in view.
const openingView = (layout: FlowLayout, selectedId: string | undefined, box: HTMLElement | null): Viewport => {
  const { clientWidth: width, clientHeight: height } = box ?? { clientWidth: 0, clientHeight: 0 };
  const bounds = { x: 0, y: 0, width: layout.width, height: layout.height };
  const view = getViewportForBounds(bounds, width, height, READABLE_ZOOM, FIT.maxZoom, FIT.padding);
  if (bounds.width * view.zoom <= width && bounds.height * view.zoom <= height) return view;
  const picked = layout.steps.find((card) => card.step.id === selectedId);
  const centered = picked ? height / 2 - (picked.y + picked.height / 2) * view.zoom : EDGE_INSET;
  return {
    zoom: view.zoom,
    x: view.x,
    y: Math.min(EDGE_INSET, Math.max(centered, height - bounds.height * view.zoom - EDGE_INSET)),
  };
};

// The whole flow, however small.
const wholeView = (layout: FlowLayout, box: HTMLElement | null): Viewport =>
  getViewportForBounds(
    { x: 0, y: 0, width: layout.width, height: layout.height },
    box?.clientWidth ?? 0,
    box?.clientHeight ?? 0,
    CANVAS.minZoom,
    FIT.maxZoom,
    FIT.padding,
  );

// Asks which outcome of the step leads to the other: one it has already moves there.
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
  const targets = new Map(source === undefined ? [] : transitionsOf(source));
  return (
    <Menu opened onChange={(opened) => !opened && onClose()} position="bottom-start" withinPortal>
      <Menu.Target>
        <span className="flows-menu-anchor" style={{ left: picking.x, top: picking.y }} />
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{text('ui.flows.canvas.pick-outcome', { from: picking.from, to: picking.to })}</Menu.Label>
        {(source === undefined ? [] : allowedOutcomes(source)).map((outcome) => (
          <Menu.Item
            key={outcome}
            onClick={() => {
              onConnect(picking.from, outcome, picking.to);
              onClose();
            }}
          >
            {targets.has(outcome)
              ? text('ui.flows.canvas.move-outcome', { outcome, target: targets.get(outcome) ?? '' })
              : outcome}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
};

const pointerOf = (event: MouseEvent | TouchEvent): { clientX: number; clientY: number } =>
  'changedTouches' in event ? (event.changedTouches[0] ?? { clientX: 0, clientY: 0 }) : event;

// One change for all a Delete removes, so a step and its transitions go together.
const deleteHandler =
  (p: DiagramProps, edges: readonly PlacedEdge[], clearEdge: (ids: ReadonlySet<string>) => void) =>
  ({ nodes, edges: removed }: { nodes: readonly { id: string }[]; edges: readonly { id: string }[] }): void => {
    const ids = new Set(removed.map((e) => e.id));
    clearEdge(ids);
    const transitions = edges
      .filter((e) => ids.has(e.id))
      .flatMap((e) => e.outcomes.map((outcome) => ({ from: e.from, outcome })));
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
  const flowRef = useRef<Canvas | null>(null);
  useDeleteKey(flowRef, !p.readOnly);
  const [hovered, setHovered] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [picking, setPicking] = useState<Picking | null>(null);
  const onNodesChange = (changes: NodeChangeset<CanvasNode>): void => {
    for (const change of changes) if (change.type === 'select' && change.selected) p.onSelect(change.id);
  };
  const onEdgesChange = (changes: EdgeChangeset<CanvasEdge>): void => {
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
    if (state.isValid !== true || state.fromNode === null || state.toNode === null) return;
    const box = wrapRef.current?.getBoundingClientRect();
    const { clientX, clientY } = pointerOf(event);
    setPicking({
      from: state.fromNode.id,
      to: state.toNode.id,
      x: clientX - (box?.left ?? 0),
      y: clientY - (box?.top ?? 0),
    });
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
const deleteKindOf = (target: EventTarget | null, flow: Canvas): 'node' | 'edge' | null => {
  if (target === document.body) return flow.getEdges().some((e) => e.selected) ? 'edge' : 'node';
  if (!(target instanceof Element)) return null;
  if (target.closest('.react-flow__edge') !== null) return 'edge';
  return target.closest('.react-flow__node') === null ? null : 'node';
};

// React Flow's own Delete key acts wherever the focus is, so the canvas listens itself and asks deleteKindOf.
const useDeleteKey = (flowRef: RefObject<Canvas | null>, editable: boolean): void =>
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

// The canvas props of an editable draft: Delete, connecting steps, and steps added from the palette.
const editingProps = (p: DiagramProps) => {
  const onDrop = (event: DragEvent): void => {
    const kind = event.dataTransfer.getData(PALETTE_TYPE);
    if (kind === '') return;
    event.preventDefault();
    p.onAddStep(kind);
  };
  return p.readOnly ? {} : { nodesConnectable: true, onDragOver, onDrop };
};

const CANVAS = {
  nodesDraggable: false,
  deleteKeyCode: null,
  minZoom: 0.2,
  maxZoom: 2,
  connectionRadius: 48,
  attributionPosition: 'bottom-left',
} as const;

// The page view shrinks the flow to its width down to this zoom, then scrolls sideways.
const PAGE_MIN_ZOOM = 0.75;
const PHONE = 900;

// In the page view the wheel and touch belong to the page: the viewport stays where the layout put it.
const PAGE_ONLY = {
  zoomOnScroll: false,
  zoomOnPinch: false,
  zoomOnDoubleClick: false,
  panOnDrag: false,
  panOnScroll: false,
  preventScrolling: false,
  autoPanOnNodeFocus: false,
  autoPanOnConnect: false,
  minZoom: PAGE_MIN_ZOOM,
  maxZoom: 1,
} as const;

// The page view: the flow in the middle of `avail` pixels of width, shrunk to them when it is wider, and the size that holds it.
const pageViewOf = (layout: FlowLayout, avail: number) => {
  const wide = layout.width + 2 * PAGE_PAD;
  // A phone's page keeps the words at their size and scrolls them.
  const least = globalThis.innerWidth <= PHONE ? 1 : PAGE_MIN_ZOOM;
  const zoom = avail > 0 ? Math.min(1, Math.max(least, avail / wide)) : 1;
  const width = Math.max(avail, wide * zoom);
  const x = (width - layout.width * zoom) / 2;
  return {
    view: { x, y: PAGE_PAD * zoom, zoom },
    // Where the flow is wider than the page, the cards show first and the lanes on their left are a scroll away.
    start: width > avail ? x + (layout.stages[0]?.x ?? 0) * zoom - PAGE_PAD : 0,
    width,
    height: (layout.height + 2 * PAGE_PAD) * zoom,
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

// Tab stays on the diagram and the step panel beside it, which are all Full screen leaves in view.
const FOCUSABLE = ':is(button, input, select, textarea):not(:disabled), [tabindex="0"]';
const keepTab = (event: globalThis.KeyboardEvent): void => {
  const items = [...document.querySelectorAll<HTMLElement>(`:is(.flows-diagram, .flows-inspector) :is(${FOCUSABLE})`)];
  const edge = event.shiftKey ? items[0] : items.at(-1);
  if (event.target !== edge) return;
  event.preventDefault();
  (event.shiftKey ? items.at(-1) : items[0])?.focus();
};

// Full screen is the zoom and pan canvas over the page, left with Escape; the page view keeps its viewport otherwise.
const useFullScreen = (flowRef: RefObject<Canvas | null>, avail: number, opening: () => Viewport) => {
  const [full, setFull] = useState(false);
  const openingRef = useRef(opening);
  openingRef.current = opening;
  // Full screen opens on the flow as it is laid out for the width it then has, once the canvas has taken its size.
  useEffect(() => {
    if (!full) return undefined;
    const frame = requestAnimationFrame(() => void flowRef.current?.setViewport(openingRef.current()));
    return () => cancelAnimationFrame(frame);
  }, [full, avail, flowRef]);
  useEffect(() => {
    if (!full) return undefined;
    const onKey = (event: globalThis.KeyboardEvent): void => {
      // A menu or tooltip over the canvas takes its own Escape.
      const inMenu = event.target instanceof Element && event.target.closest('[role="menu"], [role="tooltip"]');
      if (event.key === 'Escape' && !inMenu) setFull(false);
      if (event.key === 'Tab') keepTab(event);
    };
    // Captured, so no key handler of the page takes the Escape first.
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [full]);
  return { full, setFull };
};

// In braces: a new browser's scrollTo returns a promise, which React would call as the effect's cleanup.
const useScrolledTo = (box: RefObject<HTMLElement | null>, left: number): void =>
  useLayoutEffect(() => {
    box.current?.scrollTo({ left });
  }, [box, left]);

const STATUS_LINE = 40;

// A step selected before the canvas opened, in the overview or by the address, is scrolled into view once; one that is in view
// leaves the page where it is.
const useOpenedAt = (box: RefObject<HTMLElement | null>, stepId: string | undefined): void => {
  const first = useRef(stepId);
  useEffect(() => {
    const id = first.current;
    if (id === undefined) return undefined;
    const frame = requestAnimationFrame(() => {
      const card = box.current?.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
      const at = card?.getBoundingClientRect();
      // Where the page's own scroll padding ends, below the sticky top bar.
      const top = Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
      if (at !== undefined && (at.top < top || at.bottom > innerHeight - STATUS_LINE))
        card?.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, [box]);
};

const handlersOf = (p: DiagramProps, ev: ReturnType<typeof useCanvasEvents>) => ({
  isValidConnection: (c: { source: string; target: string }) => c.source !== c.target,
  ariaLabelConfig: ariaLabels(),
  onNodesChange: ev.onNodesChange,
  onEdgesChange: ev.onEdgesChange,
  onDelete: ev.onDelete,
  onConnectEnd: ev.onConnectEnd,
  onPaneClick: () => p.onSelect(undefined),
  onNodeDoubleClick: (_: unknown, node: { id: string }) => !p.readOnly && p.onRename(node.id),
  onNodeMouseEnter: (_: unknown, node: { id: string }) => ev.setHovered(node.id),
  onNodeMouseLeave: () => ev.setHovered(null),
});

interface CanvasProps {
  p: DiagramProps;
  ev: ReturnType<typeof useCanvasEvents>;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  full: boolean;
  view: Viewport;
}

const FlowCanvas = ({ p, ev, nodes, edges, full, view }: CanvasProps): ReactNode => (
  <>
    <ReactFlow
      aria-label={text('ui.flows.diagram-label', { name: p.name })}
      nodes={nodes}
      edges={edges}
      nodeTypes={NODE_TYPES}
      edgeTypes={EDGE_TYPES}
      onInit={(flow) => {
        ev.flowRef.current = flow;
      }}
      {...CANVAS}
      // Given with the steps, so no frame shows them at another zoom.
      {...(full ? {} : { ...PAGE_ONLY, viewport: view })}
      {...editingProps(p)}
      {...handlersOf(p, ev)}
    >
      <Background gap={20} size={1} />
      {full && <MiniMap pannable zoomable className="flows-minimap" nodeColor="var(--cl-ink-2)" />}
    </ReactFlow>
    {ev.picking !== null && (
      <OutcomeMenu picking={ev.picking} steps={p.steps} onConnect={p.onConnect} onClose={() => ev.setPicking(null)} />
    )}
  </>
);

/**
 * The view Steps: the stages of a flow in one column, laid out by `layoutFlow` and drawn with React Flow. The page view is
 * as tall as the flow and scrolls with the page; Full screen is the zoom and pan canvas with a minimap. Hovering or selecting
 * a step fades the lines of the others, and the lines the running tasks took are marked. On an editable draft, steps come from
 * the palette, a drag from one step to another sets an outcome, and Delete removes the selected step or line.
 */
export const FlowDiagram = (p: DiagramProps): ReactNode => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const avail = useWidth(scrollRef);
  const selectedStep = p.selectedId?.split('/')[0];
  const { opened, setOpen } = useOpened();
  const layout = layoutFlow(
    {
      steps: p.steps,
      entry: p.entry,
      editable: !p.readOnly,
      isOpen: (step) => isBoxOpen(step, step.id, opened, p.selectedId),
    },
    avail === 0 ? Number.POSITIVE_INFINITY : avail - 2 * PAGE_PAD,
  );
  const ev = useCanvasEvents(p, layout.edges);
  const nodes = toNodes(p, layout, setOpen);
  const taken = takenLines(p.steps, p.runsMap);
  const view = { focus: ev.hovered ?? selectedStep, selectedEdge: ev.selectedEdge, taken };
  const edges = toEdges(layout.edges, view, !p.readOnly);
  const page = pageViewOf(layout, avail);
  useScrolledTo(scrollRef, page.start);
  const opening = () => openingView(layout, selectedStep, ev.wrapRef.current);
  useOpenedAt(ev.wrapRef, selectedStep);
  const { full, setFull } = useFullScreen(ev.flowRef, avail, opening);
  return (
    // The provider holds the nodes up front, so the controls above the canvas share its store and a server render draws it.
    <ReactFlowProvider initialNodes={nodes} initialEdges={edges} initialWidth={page.width} initialHeight={page.height}>
      <div className="flows-diagram" data-full={String(full)}>
        <ControlBar
          editable={!p.readOnly}
          history={p.history}
          check={p.check}
          onPick={p.onSelect}
          onAdd={p.onAddStep}
          full={full}
          onFull={setFull}
          whole={() => wholeView(layout, ev.wrapRef.current)}
        />
        <div className="flows-scroll" ref={scrollRef}>
          <div
            className="flows-canvas"
            ref={ev.wrapRef}
            style={full ? undefined : { width: page.width, height: page.height }}
          >
            <FlowCanvas p={p} ev={ev} nodes={nodes} edges={edges} full={full} view={page.view} />
          </div>
        </div>
      </div>
    </ReactFlowProvider>
  );
};
