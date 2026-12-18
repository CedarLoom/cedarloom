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
  virtual?: boolean;
  parentId?: string;
  laneTitle?: string;
  laneKind?: 'branch' | 'target';
  branchCount?: number | undefined;
  targetSubtitle?: string | undefined;
}

export interface LayoutEdge {
  id: string;
  from: string;
  to: string;
  label: string;
  back: boolean;
  virtual?: boolean;
  sourceFrom?: string | undefined;
  path: string;
  labelX: number;
  labelY: number;
}

interface LayoutGroup {
  id: string;
  parentId: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface FlowLayout {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  groups: LayoutGroup[];
  width: number;
  height: number;
}

interface LaneSpec {
  id: string;
  parentId: string;
  laneTitle: string;
  laneKind: 'branch' | 'target';
  branchCount?: number | undefined;
  targetSubtitle?: string | undefined;
  writeAccess: FlowStep['writeAccess'];
}

interface PlacedItem {
  step: FlowStep;
  rank: number;
  lane?: LaneSpec;
}

interface EdgeOpts {
  offset: number;
  floorY: number;
  backState: { count: number };
}

const NODE_W = 196;
const NODE_H = 68;
const LANE_H = 54;
const GAP_X = 64;
const GAP_Y = 28;
const PAD = 32;
const GROUP_PAD = 10;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const asRecord = (value: unknown): Record<string, unknown> | null => (isRecord(value) ? value : null);

const asString = (record: Record<string, unknown>, key: string): string => {
  const value = record[key];
  return typeof value === 'string' ? value : '';
};

/** Reads the `transitions` map of a step record as `[outcome, target]` pairs. */
export const transitionsOf = (step: FlowStep): [string, string][] => {
  const raw = asRecord(step['transitions']);
  if (raw === null) return [];
  return Object.entries(raw).filter((pair): pair is [string, string] => typeof pair[1] === 'string');
};

/** Optional string property of a step record, for display in the diagram and inspector. */
export const stepField = (step: FlowStep, key: string): string | undefined => {
  const value = step[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
};

const lanesOf = (step: FlowStep): LaneSpec[] => {
  if (step.kind === 'parallel' && Array.isArray(step['branches'])) {
    return step['branches'].flatMap((entry, index): LaneSpec[] => {
      const rec = asRecord(entry);
      if (rec === null) return [];
      const title = asString(rec, 'id') || `branch-${String(index + 1)}`;
      const count = Array.isArray(rec['steps']) ? rec['steps'].length : 0;
      return [
        {
          id: `${step.id}/${title}`,
          parentId: step.id,
          laneTitle: title,
          laneKind: 'branch',
          branchCount: count,
          writeAccess: step.writeAccess,
        },
      ];
    });
  }
  if (step.kind === 'fanOut' && Array.isArray(step['targets'])) {
    return step['targets'].flatMap((entry, index): LaneSpec[] => {
      const rec = asRecord(entry);
      if (rec === null) return [];
      const agent = asString(rec, 'agent') || `target-${String(index + 1)}`;
      const model = asString(rec, 'model');
      const effort = asString(rec, 'effort');
      const subtitle = [model, effort !== '' ? `(${effort})` : ''].filter(Boolean).join(' ');
      return [
        {
          id: `${step.id}:${agent}:${model}:${String(index)}`,
          parentId: step.id,
          laneTitle: agent,
          laneKind: 'target',
          targetSubtitle: subtitle,
          writeAccess: step.writeAccess,
        },
      ];
    });
  }
  return [];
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

const openLaneColumns = (
  steps: readonly FlowStep[],
  ranks: Map<string, number>,
  lanesMap: ReadonlyMap<string, LaneSpec[]>,
): void => {
  const parents = steps.filter((s) => (lanesMap.get(s.id)?.length ?? 0) > 0);
  parents.sort((a, b) => (ranks.get(a.id) ?? 0) - (ranks.get(b.id) ?? 0));
  for (const parent of parents) {
    const rank = ranks.get(parent.id) ?? 0;
    const hasStepAtNext = [...ranks.values()].some((r) => r === rank + 1);
    if (!hasStepAtNext) continue;
    for (const [id, r] of ranks.entries()) if (r >= rank + 1) ranks.set(id, r + 1);
  }
};

// Breadth-first rank assignment from `entry`, reserving a lane column after parallel/fanOut steps.
const assignRanks = (
  steps: readonly FlowStep[],
  entry: string,
  lanesMap: ReadonlyMap<string, LaneSpec[]>,
): Map<string, number> => {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const state = { ranks: new Map<string, number>(), queue: byId.has(entry) ? [entry] : [] };
  if (state.queue.length > 0) state.ranks.set(entry, 0);
  while (state.queue.length > 0) {
    const id = state.queue.shift() ?? '';
    enqueueNeighbors(byId.get(id), state.ranks.get(id) ?? 0, byId, state);
  }
  const extra = state.ranks.size === 0 ? 0 : Math.max(...state.ranks.values()) + 1;
  for (const step of steps) if (!state.ranks.has(step.id)) state.ranks.set(step.id, extra);
  openLaneColumns(steps, state.ranks, lanesMap);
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

const edgePath = (src: LayoutNode, dst: LayoutNode, opts: EdgeOpts): PathGeom => {
  if (dst.rank > src.rank) {
    const x1 = src.x + src.width;
    const y1 = src.y + src.height / 2 + opts.offset;
    const y2 = dst.y + dst.height / 2 + opts.offset;
    const mid = (x1 + dst.x) / 2;
    return {
      back: false,
      path: `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${dst.x},${y2}`,
      labelX: mid,
      labelY: (y1 + y2) / 2 - 6,
    };
  }
  if (src.rank === dst.rank) return sameColumnPath(src, dst, opts.offset);
  const x1 = src.x + src.width / 2;
  const y1 = src.y + src.height;
  const x2 = dst.x + dst.width / 2;
  const y2 = dst.y + dst.height;
  const dip = Math.max(opts.floorY, y1, y2) + 28 + opts.backState.count * 22 + Math.abs(opts.offset);
  opts.backState.count += 1;
  return {
    back: true,
    path: `M${x1},${y1} C${x1},${dip} ${x2},${dip} ${x2},${y2}`,
    labelX: (x1 + x2) / 2,
    labelY: dip - 4,
  };
};

const toLayoutNode = (item: PlacedItem, x: number, y: number): LayoutNode => {
  if (item.lane === undefined) return { step: item.step, rank: item.rank, x, y, width: NODE_W, height: NODE_H };
  return {
    step: item.step,
    rank: item.rank,
    x,
    y,
    width: NODE_W,
    height: LANE_H,
    virtual: true,
    parentId: item.lane.parentId,
    laneTitle: item.lane.laneTitle,
    laneKind: item.lane.laneKind,
    branchCount: item.lane.branchCount,
    targetSubtitle: item.lane.targetSubtitle,
  };
};

const placeColumn = (rank: number, items: readonly PlacedItem[]): LayoutNode[] => {
  const x = PAD + rank * (NODE_W + GAP_X);
  let y = PAD;
  return items.map((item) => {
    const node = toLayoutNode(item, x, y);
    y += node.height + GAP_Y;
    return node;
  });
};

const placeNodes = (
  steps: readonly FlowStep[],
  ranks: ReadonlyMap<string, number>,
  lanesMap: ReadonlyMap<string, LaneSpec[]>,
): LayoutNode[] => {
  const columns = new Map<number, PlacedItem[]>();
  const push = (rank: number, item: PlacedItem): void => {
    const list = columns.get(rank) ?? [];
    list.push(item);
    columns.set(rank, list);
  };
  for (const step of steps) {
    const rank = ranks.get(step.id) ?? 0;
    push(rank, { step, rank });
    for (const lane of lanesMap.get(step.id) ?? []) {
      const synthetic: FlowStep = { id: lane.id, kind: lane.laneKind, writeAccess: lane.writeAccess };
      push(rank + 1, { step: synthetic, rank: rank + 1, lane });
    }
  }
  return [...columns.entries()].toSorted((a, b) => a[0] - b[0]).flatMap(([rank, items]) => placeColumn(rank, items));
};

const laneOffset = (count: number): number =>
  count === 0 ? 0 : (count % 2 === 1 ? 1 : -1) * Math.ceil(count / 2) * 12;

const joinTargetsOf = (
  step: FlowStep,
  steps: readonly FlowStep[],
  srcRank: number,
  placed: ReadonlyMap<string, LayoutNode>,
): string[] => {
  if (step.kind === 'fanOut') {
    const merges = steps.filter((m) => m.kind === 'merge' && stepField(m, 'from') === step.id).map((m) => m.id);
    if (merges.length > 0) return merges;
  }
  const forward = transitionsOf(step).filter(([, t]) => (placed.get(t)?.rank ?? -1) > srcRank);
  const primary = forward.find(([label]) => label === 'ok' || label === 'approved') ?? forward[0];
  return primary === undefined ? [] : [primary[1]];
};

interface JoinMeta {
  joins: readonly string[];
  parentId: string;
  labels: ReadonlyMap<string, readonly string[]>;
  withLabel: boolean;
}

const joinEdge = (
  ln: LayoutNode,
  dst: LayoutNode,
  spec: { parentId: string; label: string; index: number },
  opts: EdgeOpts,
): LayoutEdge => {
  const jt = dst.step.id;
  const geom = edgePath(ln, dst, { ...opts, offset: laneOffset(spec.index) });
  return {
    id: spec.index === 0 ? `${ln.step.id}::${jt}` : `${ln.step.id}::${spec.label}:${jt}`,
    from: ln.step.id,
    to: jt,
    label: spec.label,
    virtual: true,
    sourceFrom: spec.label === '' ? undefined : spec.parentId,
    back: geom.back,
    path: geom.path,
    labelX: geom.labelX,
    labelY: geom.labelY,
  };
};

const laneJoinEdges = (
  ln: LayoutNode,
  meta: JoinMeta,
  placed: ReadonlyMap<string, LayoutNode>,
  opts: EdgeOpts,
): LayoutEdge[] =>
  meta.joins.flatMap((jt): LayoutEdge[] => {
    const dst = placed.get(jt);
    if (dst === undefined) return [];
    const outcomes = meta.withLabel ? (meta.labels.get(jt) ?? []) : [];
    const list = outcomes.length === 0 ? [''] : outcomes;
    return list.map((label, index) => joinEdge(ln, dst, { parentId: meta.parentId, label, index }, opts));
  });

const buildLaneEdges = (
  steps: readonly FlowStep[],
  lanesMap: ReadonlyMap<string, LaneSpec[]>,
  placed: ReadonlyMap<string, LayoutNode>,
  opts: EdgeOpts,
): { edges: LayoutEdge[]; bypassed: Set<string> } => {
  const edges: LayoutEdge[] = [];
  const bypassed = new Set<string>();
  for (const step of steps) {
    const lanes = lanesMap.get(step.id) ?? [];
    const src = placed.get(step.id);
    if (lanes.length === 0 || src === undefined) continue;
    const joins = joinTargetsOf(step, steps, src.rank, placed);
    const labels = new Map<string, string[]>();
    for (const [outcome, target] of transitionsOf(step)) {
      const list = labels.get(target) ?? [];
      list.push(outcome);
      labels.set(target, list);
    }
    for (const jt of joins) {
      for (const outcome of labels.get(jt) ?? []) bypassed.add(`${step.id}:${outcome}:${jt}`);
    }
    lanes.forEach((lane, index) => {
      const ln = placed.get(lane.id);
      if (ln === undefined) return;
      edges.push({
        id: `${step.id}::${lane.id}`,
        from: step.id,
        to: lane.id,
        label: '',
        virtual: true,
        ...edgePath(src, ln, opts),
      });
      const meta: JoinMeta = { joins, parentId: step.id, labels, withLabel: index === 0 };
      edges.push(...laneJoinEdges(ln, meta, placed, opts));
    });
  }
  return { edges, bypassed };
};

const buildGroups = (nodes: readonly LayoutNode[]): LayoutGroup[] => {
  const byParent = new Map<string, LayoutNode[]>();
  for (const node of nodes) {
    if (node.parentId === undefined) continue;
    const list = byParent.get(node.parentId) ?? [];
    list.push(node);
    byParent.set(node.parentId, list);
  }
  return [...byParent.entries()].map(([parentId, list]) => {
    const minX = Math.min(...list.map((n) => n.x)) - GROUP_PAD;
    const minY = Math.min(...list.map((n) => n.y)) - GROUP_PAD;
    const maxX = Math.max(...list.map((n) => n.x + n.width)) + GROUP_PAD;
    const maxY = Math.max(...list.map((n) => n.y + n.height)) + GROUP_PAD;
    return { id: `group:${parentId}`, parentId, x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  });
};

const edgesForStep = (
  step: FlowStep,
  src: LayoutNode,
  placed: ReadonlyMap<string, LayoutNode>,
  ctx: { floorY: number; backState: { count: number }; bypassed: ReadonlySet<string> },
): LayoutEdge[] => {
  const seen = new Map<string, number>();
  const edges: LayoutEdge[] = [];
  for (const [label, target] of transitionsOf(step)) {
    const dst = placed.get(target);
    if (dst === undefined || (dst.rank > src.rank && ctx.bypassed.has(`${step.id}:${label}:${target}`))) continue;
    const count = seen.get(target) ?? 0;
    seen.set(target, count + 1);
    edges.push({
      id: `${step.id}:${label}:${target}`,
      from: step.id,
      to: target,
      label,
      ...edgePath(src, dst, { offset: laneOffset(count), floorY: ctx.floorY, backState: ctx.backState }),
    });
  }
  return edges;
};

/** Computes a deterministic left-to-right layered SVG layout, expanding parallel branches and fanOut targets into side-by-side lanes. */
export const layoutFlow = (steps: readonly FlowStep[], entry: string): FlowLayout => {
  if (steps.length === 0) return { nodes: [], edges: [], groups: [], width: 320, height: 180 };
  const lanesMap = new Map(steps.map((s) => [s.id, lanesOf(s)]));
  const nodes = placeNodes(steps, assignRanks(steps, entry, lanesMap), lanesMap);
  const placed = new Map(nodes.map((node) => [node.step.id, node]));
  const floorY = Math.max(...nodes.map((n) => n.y + n.height));
  const backState = { count: 0 };
  const { edges: laneEdges, bypassed } = buildLaneEdges(steps, lanesMap, placed, { offset: 0, floorY, backState });
  const ctx = { floorY, backState, bypassed };
  const stepEdges = steps.flatMap((step) => {
    const src = placed.get(step.id);
    return src === undefined ? [] : edgesForStep(step, src, placed, ctx);
  });
  const edges = [...laneEdges, ...stepEdges];
  const width = Math.max(...nodes.map((n) => n.x + n.width), ...edges.map((e) => e.labelX + 24)) + PAD;
  const maxY = Math.max(floorY, ...edges.filter((e) => e.back).map((e) => e.labelY + 14));
  return { nodes, edges, groups: buildGroups(nodes), width, height: maxY + PAD };
};

const bfsParents = (steps: readonly FlowStep[], entry: string): Map<string, { from: string; edgeId: string }> => {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const parent = new Map<string, { from: string; edgeId: string }>();
  const queue = byId.has(entry) ? [entry] : [];
  const seen = new Set(queue);
  while (queue.length > 0) {
    const id = queue.shift() ?? '';
    const step = byId.get(id);
    if (step === undefined) continue;
    for (const [label, target] of transitionsOf(step)) {
      if (!byId.has(target) || seen.has(target)) continue;
      seen.add(target);
      parent.set(target, { from: id, edgeId: `${id}:${label}:${target}` });
      queue.push(target);
    }
  }
  return parent;
};

/** Computes the active step ids and traversed edge ids leading from `entry` to every step holding live runs. */
export const activeRunPaths = (
  steps: readonly FlowStep[],
  entry: string,
  runsMap: ReadonlyMap<string, FlowRun[]>,
): { activeSteps: Set<string>; traversedSteps: Set<string>; activeEdges: Set<string> } => {
  const parent = bfsParents(steps, entry);
  const activeSteps = new Set<string>();
  const traversedSteps = new Set<string>();
  const activeEdges = new Set<string>();
  for (const [stepId, list] of runsMap.entries()) {
    if (list.length === 0) continue;
    activeSteps.add(stepId);
    let cursor: string | undefined = stepId;
    while (cursor !== undefined) {
      traversedSteps.add(cursor);
      const link = parent.get(cursor);
      if (link === undefined) break;
      activeEdges.add(link.edgeId);
      cursor = link.from;
    }
  }
  return { activeSteps, traversedSteps, activeEdges };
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
