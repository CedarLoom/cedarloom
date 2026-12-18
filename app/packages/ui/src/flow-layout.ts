import type { components } from './openapi.d.ts';

export type FlowStep = components['schemas']['FlowShowResult']['template']['steps'][number];
export type FlowCheck = components['schemas']['FlowShowResult']['extensionChecks'][number];
export type FlowRun = components['schemas']['RunList']['runs'][number];

export interface LayoutNode {
  step: FlowStep;
  x: number;
  y: number;
  width: number;
  height: number;
  rank: number;
}

interface LayoutEdge {
  id: string;
  from: string;
  to: string;
  label: string;
  back: boolean;
  path: string;
  labelX: number;
  labelY: number;
}

interface FlowLayout {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  width: number;
  height: number;
}

const NODE_W = 196;
const NODE_H = 68;
const GAP_X = 64;
const GAP_Y = 28;
const PAD = 32;

/** Reads the `transitions` map of a step record as `[outcome, target]` pairs. */
export const transitionsOf = (step: FlowStep): [string, string][] => {
  const raw = (step as Record<string, unknown>)['transitions'];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [];
  return Object.entries(raw).filter((pair): pair is [string, string] => typeof pair[1] === 'string');
};

/** Optional string property of a step record, for display in the diagram and inspector. */
export const stepField = (step: FlowStep, key: string): string | undefined => {
  const value = (step as Record<string, unknown>)[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
};

const enqueueNeighbors = (
  step: FlowStep | undefined,
  rank: number,
  byId: ReadonlyMap<string, FlowStep>,
  state: { ranks: Map<string, number>; queue: string[] },
): void => {
  if (step === undefined) return;
  for (const [, target] of transitionsOf(step)) {
    if (byId.has(target) && !state.ranks.has(target)) {
      state.ranks.set(target, rank + 1);
      state.queue.push(target);
    }
  }
};

// Breadth-first rank assignment from `entry`, keeping unreachable steps after the deepest rank.
const assignRanks = (steps: readonly FlowStep[], entry: string): Map<string, number> => {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const state = { ranks: new Map<string, number>(), queue: byId.has(entry) ? [entry] : [] };
  if (state.queue.length > 0) state.ranks.set(entry, 0);
  while (state.queue.length > 0) {
    const id = state.queue.shift() ?? '';
    enqueueNeighbors(byId.get(id), state.ranks.get(id) ?? 0, byId, state);
  }
  const extra = state.ranks.size === 0 ? 0 : Math.max(...state.ranks.values()) + 1;
  for (const step of steps) if (!state.ranks.has(step.id)) state.ranks.set(step.id, extra);
  return state.ranks;
};

type PathGeom = Pick<LayoutEdge, 'back' | 'path' | 'labelX' | 'labelY'>;

const sameColumnPath = (src: LayoutNode, dst: LayoutNode, offset: number): PathGeom => {
  if (src.step.id === dst.step.id) {
    const x = src.x + src.width / 2;
    const arc = 34 + Math.abs(offset);
    return {
      back: true,
      path: `M${x - 18},${src.y} C${x - 30},${src.y - arc} ${x + 30},${src.y - arc} ${x + 18},${src.y}`,
      labelX: x,
      labelY: src.y - arc + 6,
    };
  }
  const right = src.x + src.width;
  const y1 = src.y + src.height / 2;
  const y2 = dst.y + dst.height / 2;
  const bow = right + 38 + Math.abs(offset);
  return {
    back: true,
    path: `M${right},${y1} C${bow},${y1} ${bow},${y2} ${right},${y2}`,
    labelX: bow - 4,
    labelY: (y1 + y2) / 2,
  };
};

const edgePath = (src: LayoutNode, dst: LayoutNode, offset: number, floorY: number): PathGeom => {
  if (dst.rank > src.rank) {
    // shortcut: forward edges skipping intermediate ranks curve directly between columns.
    const x1 = src.x + src.width;
    const y1 = src.y + src.height / 2 + offset;
    const y2 = dst.y + dst.height / 2 + offset;
    const mid = (x1 + dst.x) / 2;
    return {
      back: false,
      path: `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${dst.x},${y2}`,
      labelX: mid,
      labelY: (y1 + y2) / 2 - 6,
    };
  }
  if (src.rank === dst.rank) return sameColumnPath(src, dst, offset);
  const x1 = src.x + src.width / 2;
  const y1 = src.y + src.height;
  const x2 = dst.x + dst.width / 2;
  const y2 = dst.y + dst.height;
  const dip = Math.max(floorY, y1, y2) + 28 + Math.abs(offset);
  return {
    back: true,
    path: `M${x1},${y1} C${x1},${dip} ${x2},${dip} ${x2},${y2}`,
    labelX: (x1 + x2) / 2,
    labelY: dip - 4,
  };
};

const placeNodes = (steps: readonly FlowStep[], ranks: ReadonlyMap<string, number>): LayoutNode[] => {
  const columns = new Map<number, FlowStep[]>();
  for (const step of steps) {
    const rank = ranks.get(step.id) ?? 0;
    const list = columns.get(rank) ?? [];
    list.push(step);
    columns.set(rank, list);
  }
  return [...columns.entries()]
    .toSorted((a, b) => a[0] - b[0])
    .flatMap(([rank, list]) =>
      list.map((step, row) => ({
        step,
        rank,
        x: PAD + rank * (NODE_W + GAP_X),
        y: PAD + row * (NODE_H + GAP_Y),
        width: NODE_W,
        height: NODE_H,
      })),
    );
};

const laneOffset = (count: number): number =>
  count === 0 ? 0 : (count % 2 === 1 ? 1 : -1) * Math.ceil(count / 2) * 12;

const edgesForStep = (
  step: FlowStep,
  src: LayoutNode,
  placed: ReadonlyMap<string, LayoutNode>,
  floorY: number,
): LayoutEdge[] => {
  const seen = new Map<string, number>();
  const edges: LayoutEdge[] = [];
  for (const [label, target] of transitionsOf(step)) {
    const dst = placed.get(target);
    if (dst === undefined) continue;
    const count = seen.get(target) ?? 0;
    seen.set(target, count + 1);
    edges.push({
      id: `${step.id}:${label}:${target}`,
      from: step.id,
      to: target,
      label,
      ...edgePath(src, dst, laneOffset(count), floorY),
    });
  }
  return edges;
};

/** Computes a deterministic left-to-right layered SVG layout for a flow template's steps. */
export const layoutFlow = (steps: readonly FlowStep[], entry: string): FlowLayout => {
  if (steps.length === 0) return { nodes: [], edges: [], width: 320, height: 180 };
  const nodes = placeNodes(steps, assignRanks(steps, entry));
  const placed = new Map(nodes.map((node) => [node.step.id, node]));
  const floorY = Math.max(...nodes.map((n) => n.y + n.height));
  const edges = steps.flatMap((step) => {
    const src = placed.get(step.id);
    return src === undefined ? [] : edgesForStep(step, src, placed, floorY);
  });
  const width = Math.max(...nodes.map((n) => n.x + n.width), ...edges.map((e) => e.labelX + 24)) + PAD;
  const maxY = Math.max(floorY, ...edges.filter((e) => e.back).map((e) => e.labelY + 14));
  return { nodes, edges, width, height: maxY + PAD };
};

const templateRuns = (runs: readonly FlowRun[], templateId: string): FlowRun[] =>
  runs.filter((run) => run.template === templateId && (run.status === undefined || run.status === 'open'));

/** Groups active runs of `templateId` by their current step id. */
export const runsByStep = (runs: readonly FlowRun[], templateId: string): Map<string, FlowRun[]> => {
  const map = new Map<string, FlowRun[]>();
  for (const run of templateRuns(runs, templateId)) {
    if (run.step === null) continue;
    const list = map.get(run.step) ?? [];
    list.push(run);
    map.set(run.step, list);
  }
  return map;
};

/** Counts open owner gates on runs of `templateId`. */
export const openGateCount = (runs: readonly FlowRun[], templateId: string): number =>
  templateRuns(runs, templateId).reduce(
    (sum, run) =>
      sum + Object.values(run.gates).filter((gate) => gate.kind === 'owner' && gate.status === 'open').length,
    0,
  );

/** Extension checks whose hook point names this step's id or role. */
export const checksForStep = (checks: readonly FlowCheck[], step: FlowStep): FlowCheck[] => {
  const role = stepField(step, 'role');
  return checks.filter((check) => {
    const head = check.point.split('.')[0];
    return (
      check.point === step.id || head === step.id || (role !== undefined && (check.point === role || head === role))
    );
  });
};
