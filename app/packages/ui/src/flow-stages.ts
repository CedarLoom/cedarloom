import { Graph, layout } from '@dagrejs/dagre';
import { type FlowStep, stepField, stepName, transitionsOf } from './flow-step.ts';
import { text } from './message.ts';

/** The lines from one step to another: every outcome that leads there. */
export interface StepLink {
  from: string;
  to: string;
  outcomes: string[];
}

/** Steps shown together under one name, in order. */
export interface StepStage {
  name: string;
  steps: FlowStep[];
}

/** The links between `steps`, one per pair of steps. */
export const linksOf = (steps: readonly FlowStep[]): StepLink[] => {
  const ids = new Set(steps.map((step) => step.id));
  return steps.flatMap((step) => {
    const links = new Map<string, StepLink>();
    for (const [outcome, to] of transitionsOf(step)) {
      if (!ids.has(to)) continue;
      const link = links.get(to) ?? { from: step.id, to, outcomes: [] };
      link.outcomes.push(outcome);
      links.set(to, link);
    }
    return [...links.values()];
  });
};

/** A way from a step that is not the one to the next step: back to an earlier one, or past the next ones. */
export interface StepWay extends StepLink {
  back: boolean;
}

/** The ways back and past the next step among `ordered` steps, by the step they leave. */
export const waysOf = (ordered: readonly FlowStep[]): Map<string, StepWay[]> => {
  const place = new Map(ordered.map((step, index) => [step.id, index]));
  const ways = linksOf(ordered).flatMap((link): StepWay[] => {
    const ahead = (place.get(link.to) ?? 0) - (place.get(link.from) ?? 0);
    return ahead === 1 ? [] : [{ ...link, back: ahead <= 0 }];
  });
  return Map.groupBy(ways, (way) => way.from);
};

/** A way in words: its outcomes, and the step it leads to. */
export const wayText = (link: StepLink): string => `${link.outcomes.join(', ')}: ${stepName(link.to)}`;

// dagre turns around the lines that lead back to a step still on its walk. It walks a step's lines as they were added, so the
// longest way goes first: through findings and their fix, then ok, and last approved, which skips what the others pass.
const WALK = ['findings', 'rejected', 'escalated', 'retry', 'fail', 'ok', 'approved'];
const walkOrder = (link: StepLink): number => Math.min(...link.outcomes.map((outcome) => WALK.indexOf(outcome)));

const reachedFrom = (entry: string, links: readonly StepLink[]): Set<string> => {
  const reached = new Set([entry]);
  // A set takes what is added while it is walked.
  for (const id of reached) for (const link of links) if (link.from === id) reached.add(link.to);
  return reached;
};

/** `steps` in the order a run that takes the longest way meets them; steps no run reaches come last. */
export const inOrder = (steps: readonly FlowStep[], entry: string): FlowStep[] => {
  const links = linksOf(steps);
  const reached = reachedFrom(entry, links);
  const graph = new Graph();
  graph.setGraph({ rankdir: 'TB' });
  graph.setDefaultEdgeLabel(() => ({}));
  const known = steps.filter((step) => reached.has(step.id));
  for (const step of known.toSorted((a, b) => Number(b.id === entry) - Number(a.id === entry)))
    graph.setNode(step.id, { width: 1, height: 1 });
  for (const link of links.toSorted((a, b) => walkOrder(a) - walkOrder(b)))
    if (link.from !== link.to && graph.hasNode(link.from)) graph.setEdge(link.from, link.to);
  layout(graph);
  return [
    ...known.toSorted((a, b) => graph.node(a.id).y - graph.node(b.id).y),
    ...steps.filter((step) => !reached.has(step.id)),
  ];
};

const TYPES = ['prepare', 'build', 'review', 'merge'] as const;
const ROLE_TYPE: Readonly<Record<string, number>> = {
  spec: 0,
  build: 1,
  review: 2,
  securityReview: 2,
  fix: 2,
  recheck: 2,
};

// The stage a step's type puts it in at the earliest; 0 where its type says nothing, such as a script's.
const typeOf = (step: FlowStep): number => {
  if (step.kind === 'gate') return ['checks', 'merged'].includes(stepField(step, 'gateKind') ?? '') ? 3 : 0;
  return ROLE_TYPE[stepField(step, 'role') ?? ''] ?? (step.writeAccess === 'workspace' ? 1 : 0);
};

// Each step's stage: its own name, else that of the step before it; in a flow that names none, the type of its steps, which
// never goes back to an earlier stage.
const stageNames = (steps: readonly FlowStep[]): string[] => {
  let name = steps.map((step) => stepField(step, 'stage')).find((stage) => stage !== undefined);
  if (name !== undefined) return steps.map((step) => (name = stepField(step, 'stage') ?? name) ?? '');
  let type = 0;
  return steps.map((step) => {
    type = Math.max(type, typeOf(step));
    return text('ui.flows.stage', { stage: TYPES[type] ?? '' });
  });
};

/** The stages of a flow in the order a run meets them, without its end steps. */
export const stagesOf = (steps: readonly FlowStep[], entry: string): StepStage[] => {
  const ordered = inOrder(
    steps.filter((step) => step.kind !== 'end'),
    entry,
  );
  const names = stageNames(ordered);
  return [...Map.groupBy(ordered, (_, index) => names[index] ?? '')].map(([name, grouped]) => ({
    name,
    steps: grouped,
  }));
};
