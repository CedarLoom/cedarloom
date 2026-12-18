import { Graph, layout } from '@dagrejs/dagre';
import type { components } from './openapi.d.ts';

export type FlowStep = components['schemas']['FlowShowResult']['template']['steps'][number];
export type FlowCheck = components['schemas']['FlowShowResult']['extensionChecks'][number];
export type FlowRun = components['schemas']['RunList']['runs'][number];

/** One outcome of a step: a side outcome (fail, rejected or escalated into a terminal step) shows as a marker. */
export interface OutcomeRow {
  outcome: string;
  target: string;
  side: boolean;
}

/** A parallel branch (with its step count) or a fanOut target (with its model), drawn as a lane inside its step. */
export type StepLane = { title: string; steps: number } | { title: string; model: string };

export interface PlacedStep {
  step: FlowStep;
  x: number;
  y: number;
  width: number;
  height: number;
  outcomes: OutcomeRow[];
  lanes: StepLane[];
}

export interface PlacedEdge {
  id: string;
  from: string;
  outcome: string;
  to: string;
  side: boolean;
}

interface FlowLayout {
  steps: PlacedStep[];
  edges: PlacedEdge[];
}

/** Sizes of a step card; flows.css draws the card at the same sizes. */
const CARD = { width: 232, head: 52, row: 24, lane: 28, pad: 8 } as const;
const GAP = { node: 28, rank: 72, lane: 56, terminal: 24 } as const;
const SIDE_OUTCOMES = new Set(['fail', 'rejected', 'escalated']);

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
export const stepField = (step: Readonly<Record<string, unknown>>, key: string): string | undefined => {
  const value = step[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
};

const TRANSITION_OUTCOMES = ['ok', 'fail', 'findings', 'approved', 'rejected', 'escalated', 'retry'] as const;
const AGGREGATE_OUTCOMES = ['ok', 'fail'] as const;

/** The schema outcomes `step` may still add: ok and fail for parallel and fanOut steps, none for a terminal step. */
export const freeOutcomes = (step: FlowStep): string[] => {
  if (step.kind === 'terminal') return [];
  const allowed = step.kind === 'parallel' || step.kind === 'fanOut' ? AGGREGATE_OUTCOMES : TRANSITION_OUTCOMES;
  const used = new Set(transitionsOf(step).map(([outcome]) => outcome));
  return allowed.filter((name) => !used.has(name));
};

const branchLane = (entry: unknown, index: number): StepLane[] => {
  const rec = asRecord(entry);
  if (rec === null) return [];
  const count = Array.isArray(rec['steps']) ? rec['steps'].length : 0;
  return [{ title: asString(rec, 'id') || `branch-${String(index + 1)}`, steps: count }];
};

const targetLane = (entry: unknown, index: number): StepLane[] => {
  const rec = asRecord(entry);
  if (rec === null) return [];
  const effort = asString(rec, 'effort');
  const model = [asString(rec, 'model'), effort === '' ? '' : `(${effort})`].filter(Boolean).join(' ');
  return [{ title: asString(rec, 'agent') || `target-${String(index + 1)}`, model }];
};

/** The lanes of a parallel step's branches or a fanOut step's targets. */
const lanesOf = (step: FlowStep): StepLane[] => {
  if (step.kind === 'parallel' && Array.isArray(step['branches'])) return step['branches'].flatMap(branchLane);
  if (step.kind === 'fanOut' && Array.isArray(step['targets'])) return step['targets'].flatMap(targetLane);
  return [];
};

/** The outcomes of each step, a side outcome being fail, rejected or escalated into a terminal step. */
const outcomesOf = (step: FlowStep, terminals: ReadonlySet<string>): OutcomeRow[] =>
  transitionsOf(step).map(([outcome, target]) => ({
    outcome,
    target,
    side: SIDE_OUTCOMES.has(outcome) && terminals.has(target),
  }));

/** Height of a step card: its head, its lanes, one row per outcome and, when `addRow`, the new-outcome row. */
const cardHeight = (step: FlowStep, outcomes: number, lanes: number, addRow: boolean): number => {
  if (step.kind === 'terminal') return CARD.head;
  const laneBlock = lanes === 0 ? 0 : lanes * CARD.lane + CARD.pad;
  return CARD.head + laneBlock + (outcomes + (addRow ? 1 : 0)) * CARD.row + CARD.pad;
};

// dagre breaks cycles in the order nodes were added, so the entry goes first to stay at the top.
const rankedLayout = (cards: readonly PlacedStep[], edges: readonly PlacedEdge[], entry: string): void => {
  const graph = new Graph();
  graph.setGraph({ rankdir: 'TB', nodesep: GAP.node, ranksep: GAP.rank, marginx: 0, marginy: 0 });
  graph.setDefaultEdgeLabel(() => ({}));
  const ordered = cards.toSorted((a, b) => Number(b.step.id === entry) - Number(a.step.id === entry));
  for (const card of ordered) graph.setNode(card.step.id, { width: card.width, height: card.height });
  for (const edge of edges) if (graph.hasNode(edge.from) && graph.hasNode(edge.to)) graph.setEdge(edge.from, edge.to);
  layout(graph);
  for (const card of cards) {
    const { x, y } = graph.node(card.step.id);
    card.x = x - card.width / 2;
    card.y = y - card.height / 2;
  }
};

// Terminal steps that only side outcomes reach sit in one column beside the flow, each level with its topmost source.
const placeTerminalLane = (lane: PlacedStep[], ranked: readonly PlacedStep[], edges: readonly PlacedEdge[]): void => {
  const byId = new Map(ranked.map((card) => [card.step.id, card]));
  const sourceY = (id: string): number =>
    Math.min(...edges.filter((e) => e.to === id).map((e) => byId.get(e.from)?.y ?? Number.POSITIVE_INFINITY));
  const left = ranked.length === 0 ? 0 : Math.max(...ranked.map((c) => c.x + c.width)) + GAP.lane;
  let next = ranked.length === 0 ? 0 : Math.min(...ranked.map((c) => c.y));
  for (const card of lane.toSorted((a, b) => sourceY(a.step.id) - sourceY(b.step.id))) {
    const wanted = sourceY(card.step.id);
    card.x = left;
    card.y = Math.max(next, Number.isFinite(wanted) ? wanted : next);
    next = card.y + card.height + GAP.terminal;
  }
};

/**
 * Lays a flow template out top to bottom with dagre, ranking the steps along their main outcomes, with steps of one rank
 * side by side. Side outcomes into terminal steps take no part in the ranking, and the terminal steps only they reach
 * sit in one column beside the flow. The steps come back in reading order: the ranked ones, then that column.
 */
export const layoutFlow = (steps: readonly FlowStep[], entry: string, editable: boolean): FlowLayout => {
  const ids = new Set(steps.map((s) => s.id));
  const terminals = new Set(steps.filter((s) => s.kind === 'terminal').map((s) => s.id));
  const cards: PlacedStep[] = steps.map((step) => {
    const outcomes = outcomesOf(step, terminals);
    const lanes = lanesOf(step);
    const height = cardHeight(step, outcomes.length, lanes.length, editable && freeOutcomes(step).length > 0);
    return { step, x: 0, y: 0, width: CARD.width, height, outcomes, lanes };
  });
  const edges: PlacedEdge[] = cards.flatMap((card) =>
    card.outcomes
      .filter((row) => ids.has(row.target))
      .map((row) => ({
        id: `${card.step.id}:${row.outcome}:${row.target}`,
        from: card.step.id,
        outcome: row.outcome,
        to: row.target,
        side: row.side,
      })),
  );
  const mainTargets = new Set(edges.filter((e) => !e.side).map((e) => e.to));
  const inLane = (card: PlacedStep): boolean =>
    terminals.has(card.step.id) && !mainTargets.has(card.step.id) && edges.some((e) => e.to === card.step.id);
  const ranked = cards.filter((card) => !inLane(card));
  rankedLayout(
    ranked,
    edges.filter((e) => !e.side),
    entry,
  );
  const lane = cards.filter(inLane);
  placeTerminalLane(lane, ranked, edges);
  // By the middle of the card: dagre centers the cards of one rank, so their top edges differ with their heights.
  const reading = (a: PlacedStep, b: PlacedStep): number => a.y + a.height / 2 - (b.y + b.height / 2) || a.x - b.x;
  return { steps: [...ranked.toSorted(reading), ...lane.toSorted(reading)], edges };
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
): { activeSteps: Set<string>; activeEdges: Set<string> } => {
  const parent = bfsParents(steps, entry);
  const activeSteps = new Set<string>();
  const activeEdges = new Set<string>();
  for (const [stepId, list] of runsMap.entries()) {
    if (list.length === 0) continue;
    activeSteps.add(stepId);
    let cursor: string | undefined = stepId;
    while (cursor !== undefined) {
      const link = parent.get(cursor);
      if (link === undefined) break;
      activeEdges.add(link.edgeId);
      cursor = link.from;
    }
  }
  return { activeSteps, activeEdges };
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
