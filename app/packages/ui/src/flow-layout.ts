import { lineOf } from './flow-parts.tsx';
import { inOrder, linksOf, stagesOf, type StepLink, wayText } from './flow-stages.ts';
import { branchesOf, type FlowStep, stepName, transitionsOf } from './flow-step.ts';
import { text } from './message.ts';

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlacedStep extends Box {
  step: FlowStep;
  /** The end steps it can end the run at by another outcome than `fail`. */
  ends: string[];
  /** The branches a parallel step's box shows side by side, null for a card. */
  box: { columns: number; branches: BoxBranch[] } | null;
}

/** A branch as a box shows it: its steps in order, without its end steps. */
export interface BoxBranch {
  id: string;
  steps: FlowStep[];
}

/** A stage's box around its steps. */
export interface PlacedStage extends Box {
  name: string;
  steps: string[];
}

/** A line from step to step: straight down to the next one, back up in a lane on the left, or past steps in one on the right. */
export interface PlacedEdge extends StepLink {
  id: string;
  route: 'straight' | 'back' | 'skip';
  points: [number, number][];
  /** Its outcomes, and for a lane its target, in a box of this place and width; none on a step's only line. */
  label: { text: string; x: number; y: number; width: number } | null;
}

export interface FlowLayout {
  stages: PlacedStage[];
  steps: PlacedStep[];
  edges: PlacedEdge[];
  width: number;
  height: number;
}

/** Sizes of the cards and stage boxes; flows.css draws them at the same sizes. */
const CARD = { min: 300, max: 440, height: 60 } as const;
const STAGE = { head: 40, pad: 16, gap: 12, steps: 28 } as const;
/** A parallel step's box: its head, and the cards of its branches, at most `columns` branches beside each other. */
const BOX = { head: 48, name: 20, card: 48, gap: 8, pad: 12, branch: 168, columns: 4 } as const;
/** The lanes: the room between two, and the free height between two lines in one. */
const LANE = { gap: 14, clear: 8 } as const;
/** The room for the words on a lane's line, between the stages and the lanes. */
const WORDS = { letter: 6.8, pad: 20 } as const;
/** The room a card's words take, by their letters, so none is cut: the icon and padding, its tasks and its labels. */
const TEXT = { title: 8, line: 6.8, around: 66, tasks: 130, note: 24, checks: 90, fold: 70 } as const;

type Side = 'back' | 'skip';
interface Lane {
  link: StepLink;
  side: Side;
  leaves: number;
  enters: number;
  at: number;
}

// Where the lines of one side meet each card. All lines into a card share one place; those that leave it are ordered so that
// a longer lane never runs through a shorter one of the same card.
const portsOf = (cards: readonly PlacedStep[], links: readonly StepLink[], side: Side) => {
  const ports = new Map<string, number>();
  for (const { step, y, height } of cards) {
    const leaves = links.filter((link) => link.from === step.id).map((link) => `to ${link.to}`);
    const enters = links.some((link) => link.to === step.id) ? ['in'] : [];
    const down = side === 'back' ? [...leaves, ...enters] : [...enters, ...leaves.toReversed()];
    for (const [index, port] of down.entries())
      ports.set(`${step.id} ${port}`, y + (height * (index + 1)) / (down.length + 1));
  }
  return ports;
};

// The lanes of one side, the shortest line nearest the stages, each in the first lane that is free along its height.
const lanesOf = (cards: readonly PlacedStep[], links: readonly StepLink[], side: Side): Lane[] => {
  const place = new Map(cards.map((card, index) => [card.step.id, index]));
  const span = (link: StepLink): number => Math.abs((place.get(link.to) ?? 0) - (place.get(link.from) ?? 0));
  const short = links.toSorted((a, b) => span(a) - span(b));
  const ports = portsOf(cards, short, side);
  const lanes: Lane[] = [];
  for (const link of short) {
    const leaves = ports.get(`${link.from} to ${link.to}`) ?? 0;
    const enters = ports.get(`${link.to} in`) ?? 0;
    const [top, bottom] = [Math.min(leaves, enters) - LANE.clear, Math.max(leaves, enters) + LANE.clear];
    const taken = new Set(
      lanes
        .filter((lane) => Math.min(lane.leaves, lane.enters) < bottom && Math.max(lane.leaves, lane.enters) > top)
        .map((lane) => lane.at),
    );
    let at = 0;
    while (taken.has(at)) at += 1;
    lanes.push({ link, side, leaves, enters, at });
  }
  return lanes;
};

const wordsWidth = (lanes: readonly Lane[]): number =>
  Math.max(...lanes.map(({ link }) => wayText(link).length)) * WORDS.letter + WORDS.pad;

const titleWidth = (step: FlowStep): number => stepName(step.id).length * TEXT.title;
// The words of a skipped step have their room from the start, so picking a risk level moves and cuts nothing.
const lineWidth = (step: FlowStep): number =>
  Math.max(lineOf(step).length, step.kind === 'end' ? 0 : text('ui.flows.skipped').length) * TEXT.line;

const cardNeed = ({ step, ends }: PlacedStep): number => {
  const names = ends.map(stepName).join(', ');
  const notes =
    (names === '' ? 0 : text('ui.flows.ends', { ends: names }).length * TEXT.line + TEXT.note) +
    TEXT.checks +
    (step.kind === 'parallel' ? TEXT.fold : 0);
  return TEXT.around + Math.max(titleWidth(step) + notes, lineWidth(step) + TEXT.tasks);
};

// The width of one branch of a parallel step's box.
const branchWidth = (branches: readonly BoxBranch[]): number =>
  Math.ceil(
    Math.max(
      BOX.branch,
      ...branches.flatMap((branch) => [
        stepName(branch.id).length * TEXT.line,
        ...branch.steps.map((step) => TEXT.around - 8 + Math.max(titleWidth(step), lineWidth(step))),
      ]),
    ),
  );

// The room one side takes: the words, then the lanes.
const sideOf = (lanes: readonly Lane[]): { words: number; width: number } => {
  if (lanes.length === 0) return { words: 0, width: 0 };
  const words = wordsWidth(lanes);
  return { words, width: words + (Math.max(...lanes.map((lane) => lane.at)) + 1) * LANE.gap };
};

const edgeOf = (link: StepLink) => ({ ...link, id: `${link.from}:${link.to}` });

// A lane's line leaves its card sideways, runs outside every stage and comes back in.
const laneEdge = (lane: Lane, stage: Box, [from, to]: readonly [Box, Box], words: number): PlacedEdge => {
  const { link, side, leaves, enters } = lane;
  const back = side === 'back';
  const edgeAt = (card: Box): number => (back ? card.x : card.x + card.width);
  const box = back ? stage.x : stage.x + stage.width;
  const out = words + (lane.at + 0.5) * LANE.gap;
  const x = back ? box - out : box + out;
  return {
    ...edgeOf(link),
    route: side,
    points: [
      [edgeAt(from), leaves],
      [x, leaves],
      [x, enters],
      [edgeAt(to), enters],
    ],
    label: { text: wayText(link), x: back ? box - words : box, y: leaves, width: words },
  };
};

const straightEdge = (link: StepLink, from: PlacedStep, to: PlacedStep, only: boolean): PlacedEdge => {
  const x = from.x + from.width / 2;
  const bottom = from.y + from.height;
  return {
    ...edgeOf(link),
    route: 'straight',
    points: [
      [x, bottom],
      [x, to.y],
    ],
    label: only
      ? null
      : { text: link.outcomes.join(', '), x: x + 6, y: bottom + STAGE.steps / 2 - 1, width: from.width / 2 - 6 },
  };
};

const endsOf = (step: FlowStep, ends: ReadonlySet<string>): string[] => [
  ...new Set(
    transitionsOf(step).flatMap(([outcome, target]) => (outcome !== 'fail' && ends.has(target) ? [target] : [])),
  ),
];

/** A parallel step's branches, each with its steps in order. */
export const boxBranches = (step: FlowStep): BoxBranch[] =>
  branchesOf(step).map(({ id, entry, steps }) => ({
    id,
    steps: inOrder(
      steps.filter((inner) => inner.kind !== 'end'),
      entry,
    ),
  }));

const boxHeight = (branches: readonly BoxBranch[], columns: number): number => {
  let height = BOX.head + BOX.pad - BOX.gap;
  for (let row = 0; row < branches.length; row += columns) {
    const most = Math.max(...branches.slice(row, row + columns).map((branch) => branch.steps.length));
    height += BOX.name + most * (BOX.card + BOX.gap);
  }
  return height;
};

// A step's card, or the box of an open parallel step, which is as wide as its branches need.
const sizeOf = (step: FlowStep, open: boolean): Pick<PlacedStep, 'box' | 'width' | 'height'> => {
  const branches = open ? boxBranches(step) : [];
  const columns = Math.min(BOX.columns, branches.length);
  return columns === 0
    ? { box: null, width: 0, height: CARD.height }
    : {
        box: { columns, branches },
        width: columns * (branchWidth(branches) + BOX.gap) - BOX.gap + 2 * BOX.pad,
        height: boxHeight(branches, columns),
      };
};

type IsOpen = (step: FlowStep) => boolean;

// The stages and their cards from top to bottom, before the lanes say how far from the left they stand.
const stacked = (steps: readonly FlowStep[], entry: string, editable: boolean, isOpen: IsOpen) => {
  const endSteps = steps.filter((step) => step.kind === 'end');
  const ends = new Set(endSteps.map((step) => step.id));
  const groups = stagesOf(steps, entry);
  // A draft shows its ends as cards too, to select, connect and remove them.
  if (editable && endSteps.length > 0) groups.push({ name: text('ui.flows.stage-ends'), steps: endSteps });
  const stages: PlacedStage[] = [];
  const cards: PlacedStep[] = [];
  let y = 0;
  for (const { name, steps: inside } of groups) {
    let top = y + STAGE.head;
    for (const step of inside) {
      const size = sizeOf(step, isOpen(step));
      cards.push({ step, ends: endsOf(step, ends), x: 0, y: top, ...size });
      top += size.height + STAGE.steps;
    }
    const height = top - STAGE.steps + STAGE.pad - y;
    stages.push({ name, steps: inside.map((step) => step.id), x: 0, y, width: 0, height });
    y += height + STAGE.gap;
  }
  return { stages, cards, height: Math.max(0, y - STAGE.gap) };
};

/**
 * Lays a flow out as one column of stages within `room` pixels of width, as far as its cards may shrink. The way that meets the
 * most steps runs straight down; a way back runs in a lane on the left, a way past steps in one on the right, so no line
 * crosses a card. End steps are no cards but names on the steps that lead there, except in an editable draft. `isOpen` says
 * which parallel steps show their branches.
 */
export const layoutFlow = (
  { steps, entry, editable, isOpen }: { steps: readonly FlowStep[]; entry: string; editable: boolean; isOpen: IsOpen },
  room: number,
): FlowLayout => {
  const { stages, cards, height } = stacked(steps, entry, editable, isOpen);
  const inFlow = cards.filter((card) => card.step.kind !== 'end');
  const place = new Map(inFlow.map((card, index) => [card.step.id, index]));
  const ahead = (link: StepLink): number => (place.get(link.to) ?? 0) - (place.get(link.from) ?? 0);
  const links = linksOf(inFlow.map((card) => card.step));
  const back = lanesOf(
    inFlow,
    links.filter((link) => ahead(link) <= 0),
    'back',
  );
  const skip = lanesOf(
    inFlow,
    links.filter((link) => ahead(link) > 1),
    'skip',
  );
  const [left, right] = [sideOf(back), sideOf(skip)];
  const cardWidth = Math.ceil(
    Math.max(
      Math.min(CARD.max, Math.max(CARD.min, room - left.width - right.width - 2 * STAGE.pad)),
      ...cards.filter((card) => card.box === null).map(cardNeed),
    ),
  );
  const width = Math.max(cardWidth, ...cards.map((card) => card.width));
  for (const stage of stages) Object.assign(stage, { x: left.width, width: width + 2 * STAGE.pad });
  for (const card of cards) {
    const own = card.box === null ? cardWidth : width;
    Object.assign(card, { x: left.width + STAGE.pad + (width - own) / 2, width: own });
  }
  const [stage] = stages;
  const byId = new Map(cards.map((card) => [card.step.id, card]));
  const edges = inFlow.flatMap((from, index) => {
    const to = inFlow[index + 1];
    const leaving = links.filter((link) => link.from === from.step.id);
    const link = leaving.find((one) => one.to === to?.step.id);
    return link === undefined || to === undefined ? [] : [straightEdge(link, from, to, leaving.length === 1)];
  });
  for (const lane of [...back, ...skip]) {
    const [from, to] = [byId.get(lane.link.from), byId.get(lane.link.to)];
    if (stage === undefined || from === undefined || to === undefined) continue;
    edges.push(laneEdge(lane, stage, [from, to], lane.side === 'back' ? left.words : right.words));
  }
  return { stages, steps: cards, edges, width: left.width + width + 2 * STAGE.pad + right.width, height };
};
