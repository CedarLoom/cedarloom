import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Refusal, Change } from '@cedarloom/core';
import { describe, expect, it } from 'vitest';
import { type At, apply, type Boundary, StepFailed } from './apply.ts';
import {
  create,
  failAt,
  hash,
  listing,
  project,
  replace,
  request,
  change,
  store,
  text,
  thrownBy,
} from './test-fixtures.ts';
import { undo } from './undo.ts';

const PATHS = ['.claude/a.md', '.claude/b.md'];
// Two steps on b.md around a create of a.md.
const PLAN = [
  replace('.claude/b.md', 'A\n', 'B\n'),
  create('.claude/a.md', 'a\n'),
  replace('.claude/b.md', 'B\n', 'C\n'),
];
const HISTORIES = 2;
const DEPTH = 6;

// Another process writes `content` to b.md at `boundary` of the step at `position`, so the change fails there.
const race =
  (boundary: Boundary, position: number, content = 'theirs\n') =>
  (root: string): At =>
  (at, index) => {
    if (at === boundary && index === position) writeFileSync(join(root, '.claude/b.md'), content);
  };

type Tally = Record<string, number>;

interface FirstRun {
  name: string;
  /** The step hook r1 applies PLAN with. */
  ending: (root: string) => At;
  status: Change['status'];
  /** The seed its histories are drawn from. */
  seed: number;
  /** How often each outcome came up in its histories; "nested" ones came after an unfinished undo and a later done one. */
  tally: Tally;
}

const FIRST_RUNS: FirstRun[] = [
  {
    name: 'finishes',
    ending: () => () => undefined,
    status: 'done',
    seed: 27,
    tally: { done: 8, 'nested done': 3, 'nested stopped': 1, stopped: 2, 'undo.replaced': 2 },
  },
  {
    name: 'stops after its first write',
    ending: () => failAt('written', 0),
    status: 'interrupted',
    seed: 1027,
    tally: {
      done: 7,
      'nested done': 5,
      'nested change.already-undone': 1,
      'nested undo.result-kept': 1,
      'change.already-undone': 1,
      stopped: 2,
      'undo.result-kept': 1,
    },
  },
  {
    name: 'stops before its last write',
    ending: () => failAt('temp-written', 2),
    status: 'interrupted',
    seed: 2018,
    tally: { done: 6, 'nested change.already-undone': 2, 'change.already-undone': 2, stopped: 2, 'undo.replaced': 1 },
  },
  {
    name: 'fails at a file written before its first set-aside',
    ending: race('temp-written', 0),
    status: 'failed',
    seed: 3011,
    tally: { done: 7, 'change.already-undone': 3, 'undo.replaced': 1 },
  },
  {
    name: 'fails at a file written after its last set-aside',
    ending: race('set-aside', 2),
    status: 'failed',
    seed: 4001,
    tally: {
      done: 5,
      'nested done': 1,
      'nested change.already-undone': 1,
      'change.already-undone': 1,
      stopped: 1,
      'undo.file-changed': 3,
    },
  },
  {
    name: 'fails at its own result written after its last set-aside',
    ending: race('set-aside', 2, 'C\n'),
    status: 'failed',
    seed: 5025,
    tally: {
      done: 3,
      'nested done': 1,
      'nested change.already-undone': 3,
      'nested undo.file-changed': 1,
      'change.already-undone': 3,
      stopped: 2,
      'undo.file-changed': 1,
    },
  },
];

interface Recorded {
  id: string;
  undoes: string | null;
  done: boolean;
}

// A change is in effect while no done undo of it is in effect.
const inEffect = (changes: Recorded[], id: string): boolean =>
  !changes.some((other) => other.undoes === id && other.done && inEffect(changes, other.id));
const undoneBy = (changes: Recorded[], id: string): string | null =>
  changes.findLast((other) => other.undoes === id && other.done)?.id ?? null;
const chainBelow = (changes: Recorded[], id: string): string[] => {
  const below = changes.find((other) => other.id === id)?.undoes;
  return below ? [below, ...chainBelow(changes, below)] : [];
};
// The first change down the target's chain that does not stand as the changes above it say, or null. While every change above it
// is done, a change stands when its newest done undo is the change just above; from an unfinished undo down, a change stands when
// it is in effect exactly as the change just above says: out of effect under a done undo that stands in effect.
const outOfStep = (changes: Recorded[], id: string): string | null => {
  let above = changes.find((other) => other.id === id);
  let aboveInEffect = true;
  let unfinished = false;
  while (above?.undoes) {
    const below: string = above.undoes;
    unfinished ||= !above.done;
    const belowInEffect: boolean = !(above.done && aboveInEffect);
    const stands = unfinished ? inEffect(changes, below) === belowInEffect : undoneBy(changes, below) === above.id;
    if (!stands) return below;
    above = changes.find((other) => other.id === below);
    aboveInEffect = belowInEffect;
  }
  return null;
};
// An unfinished undo with a done undo recorded after it.
const nestedIn = (changes: Recorded[]): boolean =>
  changes.some((r, at) => r.undoes !== null && !r.done && changes.slice(at + 1).some((later) => later.done));

// Each path's text hash, null for no file.
const hashes = (root: string): Map<string, string | null> =>
  new Map(
    PATHS.map((path) => {
      const content = text(join(root, path));
      return [path, content === null ? null : hash(content)];
    }),
  );

interface History {
  root: string;
  state: string;
  held: ReturnType<typeof store>;
  changes: Recorded[];
  label: string;
}

// The change an undo targets, as its journal and the files before the undo show it.
interface Target {
  id: string;
  started: Change['operations'];
  before: Map<string, string | null>;
  /** The paths of its started steps that hold a text none of them found or left. */
  foreign: string[];
  effect: boolean;
  /** The change down its chain that stands at odds with the undo, as outOfStep gives it. */
  outOfStep: string | null;
  /** Each path and change that would still hold a result once the undo brought back the undos below it. */
  kept: { path: string; change: string }[];
}

const startedOf = (held: History['held'], id: string): Change['operations'] =>
  (held.change(id)?.operations ?? []).filter((op) => !['pending', 'untouched'].includes(op.status));

// Undoing the target brings back the done undo just below it, and with it that undo's word that the change it undid left no
// result; so on for every second change down the chain while the undo brought back is done. A path that undo's started steps
// did not touch breaks the word while it holds the text a started step of the undone change left, not as before that change's
// first step there, unless an unfinished undo of the same change, still in effect, left that text as well.
const keptOf = ({ held, changes }: History, id: string, before: Map<string, string | null>): Target['kept'] => {
  const chain = chainBelow(changes, id);
  for (let at = 0; at + 1 < chain.length && changes.find((r) => r.id === chain[at])?.done; at += 2) {
    const [back, undid] = [String(chain[at]), String(chain[at + 1])];
    const touched = new Set(startedOf(held, back).map((op) => op.path));
    const steps = startedOf(held, undid);
    const below = changes.find((r) => r.id === undid)?.undoes;
    const alike = changes
      .filter((r) => r.undoes === below && r.id !== undid && !r.done && inEffect(changes, r.id))
      .flatMap((r) => startedOf(held, r.id));
    const left = steps.filter((op) => {
      const now = before.get(op.path) ?? null;
      return (
        !touched.has(op.path) &&
        op.afterHash === now &&
        steps.find((first) => first.path === op.path)?.beforeHash !== now &&
        !alike.some((other) => other.path === op.path && other.afterHash === now)
      );
    });
    if (left.length > 0) return left.map((op) => ({ path: op.path, change: undid }));
  }
  return [];
};

const targetOf = (history: History, id: string): Target => {
  const { root, held, changes } = history;
  const started = startedOf(held, id);
  const before = hashes(root);
  const foreign = [...new Set(started.map((op) => op.path))].filter(
    (path) =>
      !started
        .flatMap((op) => (op.path === path ? [op.beforeHash, op.afterHash] : []))
        .includes(before.get(path) ?? null),
  );
  return {
    id,
    started,
    before,
    foreign,
    effect: inEffect(changes, id),
    outOfStep: outOfStep(changes, id),
    kept: keptOf(history, id, before),
  };
};

// An undo that goes ahead, done or stopped, is one no refusal was due for.
const checkUnrefused = (target: Target, label: string): void =>
  expect([target.effect, target.outOfStep, target.foreign, target.kept], label).toEqual([true, null, [], []]);

const checkStopped = ({ state, changes, label }: History, target: Target, thrown: StepFailed): string => {
  checkUnrefused(target, label);
  expect(change(state, thrown.change).status, label).toBe('interrupted');
  changes.push({ id: thrown.change, undoes: target.id, done: false });
  return 'stopped';
};

// Each path the target touched is back as before the target's first started step on it.
const checkDone = ({ root, state, changes, label }: History, target: Target, id: string): string => {
  checkUnrefused(target, label);
  const after = hashes(root);
  for (const path of PATHS) {
    const first = target.started.find((op) => op.path === path);
    if (first !== undefined) expect(after.get(path), `${label}: ${path}`).toBe(first.beforeHash);
  }
  expect(change(state, id).status, label).toBe('done');
  changes.push({ id, undoes: target.id, done: true });
  return 'done';
};

// A refusal changes no file, and is the first one the journal and the files call for, naming what they show.
const checkRefused = ({ root, changes, label }: History, target: Target, { code, params }: Refusal): string => {
  expect(hashes(root), label).toEqual(target.before);
  const { path } = params as { path?: string };
  if (!target.effect) {
    expect({ code, params }, label).toEqual({
      code: 'change.already-undone',
      params: { change: target.id, by: undoneBy(changes, target.id) },
    });
  } else if (target.outOfStep !== null) {
    // The change out of step, named with its newest done undo.
    expect(['change.already-undone', 'undo.replaced'], label).toContain(code);
    expect(params, label).toEqual({ change: target.outOfStep, by: undoneBy(changes, target.outOfStep) });
  } else if (target.foreign.length > 0) {
    expect([code, target.foreign], label).toEqual(['undo.file-changed', expect.arrayContaining([path])]);
  } else {
    expect(code, label).toBe('undo.result-kept');
    expect(target.kept, label).toContainEqual(params);
  }
  return code;
};

// Undoes the target, stopped after its first write when `stop`, and checks the outcome; gives it as done, stopped or
// the refusal code. No path the target's started steps did not touch changes, and no temporary or aside file stays.
const checkedUndo = (history: History, id: string, stop: boolean): string => {
  const { root, held, label } = history;
  const target = targetOf(history, id);
  let undone: ReturnType<typeof undo> | undefined;
  const thrown = thrownBy(() => {
    undone = undo(held, { root, change: id }, stop ? failAt('written', 0) : undefined);
  });
  expect(
    listing(root).filter((name) => !['a.md', 'b.md'].includes(name)),
    label,
  ).toEqual([]);
  const touched = new Set(target.started.map((op) => op.path));
  const after = hashes(root);
  for (const path of PATHS.filter((p) => !touched.has(p))) expect(after.get(path), label).toBe(target.before.get(path));
  if (undone === undefined) {
    // Only an undo asked to stop throws, and only where it stopped.
    if (!stop || !(thrown instanceof StepFailed)) throw new Error(label, { cause: thrown });
    return checkStopped(history, target, thrown);
  }
  if (undone.refusal !== null) {
    expect(undone.change, label).toBeNull();
    return checkRefused(history, target, undone.refusal);
  }
  return checkDone(history, target, String(undone.change));
};

// Mostly an undo of a change in effect, done or stopped after its first write; now and then an undo of any change, or b.md
// put back by hand (null).
const drawAction = (changes: Recorded[], draw: () => number): { id: string; stop: boolean } | null => {
  const kind = draw() % 8;
  if (kind === 7) return null;
  const pool = kind === 6 ? changes : changes.filter((r) => inEffect(changes, r.id));
  return { id: pool[draw() % pool.length]?.id ?? 'r1', stop: kind === 4 || kind === 5 };
};

// r1 applies PLAN and ends as `first` says, then DEPTH drawn actions follow, each undo checked.
const history = ({ name, ending, status }: FirstRun, draw: () => number, tally: Tally): void => {
  const { root, state } = project({ '.claude/b.md': 'A\n' });
  const held = store(state, 'r1', 'u1', 'u2', 'u3', 'u4', 'u5', 'u6');
  thrownBy(() => apply(held, request(root, PLAN), ending(root)));
  expect(change(state, 'r1').status, name).toBe(status);
  const changes: Recorded[] = [{ id: 'r1', undoes: null, done: status === 'done' }];
  const steps: string[] = [];
  for (let depth = 0; depth < DEPTH; depth += 1) {
    const action = drawAction(changes, draw);
    if (action === null) writeFileSync(join(root, '.claude/b.md'), 'A\n');
    steps.push(action === null ? 'b.md put back' : `${action.stop ? 'stopped undo' : 'undo'} of ${action.id}`);
    if (action === null) continue;
    const nested = nestedIn(changes);
    const label = `r1 ${name}, then ${steps.join(', ')}`;
    const outcome = checkedUndo({ root, state, held, changes, label }, action.id, action.stop);
    for (const key of nested ? [outcome, `nested ${outcome}`] : [outcome]) tally[key] = (tally[key] ?? 0) + 1;
  }
};

// Each case flushes the disk a few hundred times, for the store's commits and the files' crash order.
describe('undo over a search of change histories', () => {
  it.each(FIRST_RUNS)('keeps its rules after r1 $name', (first) => {
    // A Lehmer generator from a fixed seed, so each run of the test walks the same histories.
    let next = first.seed;
    const draw = (): number => (next = (next * 48_271) % 2_147_483_647);
    const tally: Tally = {};
    for (let n = 0; n < HISTORIES; n += 1) history(first, draw, tally);
    expect(tally).toEqual(first.tally);
  });
});
