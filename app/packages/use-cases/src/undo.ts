import { isUtf8 } from 'node:buffer';
import { dirname, join } from 'node:path';
import {
  type Finding,
  type Hash,
  PlanOperation,
  type PlanPreview,
  planHash,
  type Refusal,
  type Change,
} from '@cedarloom/core';
import { type Applied, type ApplyRequest, type At, apply, fileKey, refusal, sameFile, wayRefusal } from './apply.ts';
import { entryAt, errorCode, type FileFound, fileAt, hashAt, removeEmptyFolder, sha256 } from './project-files.ts';
import { type Operation, recover, unsettledBy } from './recover.ts';
import type { NewChange, Opened, ChangeStore, ChangeView, StoreReads } from './store.ts';
import { blockOnWay, inWriteRoots, isDenied, linkOnWay, type RootKind } from './write-roots.ts';

export interface UndoRequest {
  /** The project root, absolute; the change's paths are relative to it. */
  root: string;
  /** What the root is; a project by default. */
  kind?: RootKind | undefined;
  /** The id of the change to undo, as the caller gave it. */
  change: string;
  /** The hash of the undo plan the caller showed; undo refuses with plan.stale when the plan it makes now differs. */
  planHash?: Hash;
}

/**
 * The undo plan, or the refusal that stops it; findings: what recovery settled first, or could not; modes: the
 * permission bits each create gives back, by its position in the plan.
 */
export type UndoPlan =
  | { plan: PlanPreview; refusal: null; findings: Finding[]; modes: ReadonlyMap<number, number> }
  | { plan: null; refusal: Refusal; findings: Finding[] };

export type Undone = Applied & { plan: PlanPreview | null };

const hashOf = (text: string | null): string | null => (text === null ? null : sha256(Buffer.from(text)));

// A file the undo plan reads that the app may not read, and the folder or file that denies it.
class Denied extends Error {
  readonly path: string;
  readonly denied: string;
  constructor(path: string, denied: string) {
    super();
    this.path = path;
    this.denied = denied;
  }
}

// A text file's text, null for nothing; undefined for anything no step leaves, such as a link, a binary file or one
// larger than a step writes.
const textAt = (root: string, path: string): string | null | undefined => {
  let found: FileFound;
  try {
    found = fileAt(join(root, path));
  } catch (error) {
    if (!isDenied(error)) throw error;
    const block = blockOnWay(root, path);
    throw new Denied(path, block?.found === 'denied' ? block.at : path);
  }
  if (found === 'absent') return null;
  return typeof found === 'object' && isUtf8(found.bytes) ? found.bytes.toString('utf8') : undefined;
};

const kindOf = (before: string | null, after: string | null): PlanOperation['kind'] => {
  if (before === null) return 'create';
  return after === null ? 'delete' : 'replace';
};

/** The operation that takes a path from one text to another, null being no file. */
const operation = (path: string, before: string | null, after: string | null): PlanOperation =>
  PlanOperation.parse({
    kind: kindOf(before, after),
    path,
    beforeHash: hashOf(before),
    afterHash: hashOf(after),
    before,
    after,
  });

interface Walk {
  root: string;
  kind: RootKind | undefined;
  store: StoreReads;
  change: string;
  /** The change's started steps by position, oldest first. */
  started: [number, Operation][];
  /** Each file's text once the undo operations planned so far ran, by the path its first planned operation names. */
  now: Map<string, string | null>;
  operations: PlanOperation[];
  modes: Map<number, number>;
}

// The text the step found, from the backup it made; a create found nothing.
const textBefore = ({ store, change }: Walk, position: number, step: Operation): string | null | Refusal => {
  if (step.beforeHash === null) return null;
  const backup = store.backupPath(change, position);
  const found = fileAt(backup);
  if (found === 'absent') return refusal('undo.backup-missing', step.path);
  // Only a change recorded before the size limit holds a backup this large as the step found it.
  if (found === 'too-large') {
    return refusal(hashAt(backup) === step.beforeHash ? 'plan.not-text' : 'undo.backup-changed', step.path);
  }
  if (typeof found !== 'object' || sha256(found.bytes) !== step.beforeHash) {
    return refusal('undo.backup-changed', step.path);
  }
  return found.bytes.toString('utf8');
};

interface FileState {
  /** The path its text is planned at in Walk.now, or the step's own path. */
  at: string;
  current: string | null | undefined;
  /** The hashes the change's started steps on the file found, oldest first. */
  states: (string | null)[];
}

// The file at path as the undo operations planned so far leave it; the precheck tells which spellings name it.
const fileState = (walk: Walk, path: string): FileState | Refusal => {
  const spellings = new Set<string>();
  const states: (string | null)[] = [];
  for (const [, op] of walk.started) {
    const same = sameFile(walk.root, op.path, path, walk.kind);
    if (typeof same === 'object') return same;
    if (!same) continue;
    spellings.add(op.path);
    states.push(op.beforeHash);
  }
  const at = [...walk.now.keys()].find((each) => spellings.has(each)) ?? path;
  return { at, current: walk.now.has(at) ? walk.now.get(at) : textAt(walk.root, path), states };
};

// A path as before the change's first step on it needs nothing; one that hashes as the step left it is restored, and one
// that hashes as before another step of the change on it needs nothing either.
const visit = (walk: Walk, position: number, step: Operation): Refusal | undefined => {
  const link = wayRefusal(walk.root, step.path);
  if (link !== undefined) return link;
  const state = fileState(walk, step.path);
  if ('code' in state) return state;
  const { at, current, states } = state;
  if (current === undefined) return refusal('undo.file-changed', step.path);
  const hash = hashOf(current);
  if (hash === states[0]) return undefined;
  if (hash !== step.afterHash) return states.includes(hash) ? undefined : refusal('undo.file-changed', step.path);
  const before = textBefore(walk, position, step);
  if (typeof before === 'object' && before !== null) return before;
  if (step.mode !== null) walk.modes.set(walk.operations.length, step.mode);
  walk.operations.push(operation(step.path, current, before));
  walk.now.set(at, before);
  return undefined;
};

// A change is in effect while no done undo change undid it, or the newest one is itself no longer in effect.
const inEffect = (store: StoreReads, change: Change): boolean => {
  const by = change.undoneBy === null ? undefined : store.change(change.undoneBy);
  return by === undefined || !inEffect(store, by);
};

// Names the undo that decides a change's state, and whether that undo is still in effect.
const stale = (store: StoreReads, change: Change): Refusal => {
  const by = change.undoneBy === null ? undefined : store.change(change.undoneBy);
  const code = by !== undefined && inEffect(store, by) ? 'change.already-undone' : 'undo.replaced';
  return { code, params: { change: change.id, by: change.undoneBy } };
};

// Each change down an undo's chain is in effect as the undos above it say: a done undo takes its change out of effect, one that
// did not finish leaves it in effect. While every undo above is done, each is also the newest done undo of its change;
// otherwise a newer undo replaced it, and undoing it would leave the chain's state at odds with its files.
const replaced = (store: StoreReads, change: Change, wanted = true, belowUnfinished = false): Refusal | undefined => {
  const target = change.undoes === null ? undefined : store.change(change.undoes);
  if (target === undefined) return undefined;
  const done = change.status === 'done';
  const want = done ? !wanted : true;
  const current = done && !belowUnfinished ? target.undoneBy === change.id : inEffect(store, target) === want;
  if (!current) return stale(store, target);
  return replaced(store, target, want, belowUnfinished || !done);
};

// A pending step never started, and an untouched one stopped before any change.
const startedOf = (change: Change): [number, Operation][] =>
  [...change.operations.entries()].filter(([, op]) => op.status !== 'pending' && op.status !== 'untouched');

// A file the change's undo `back` did not write still holds a result of the change: it hashes as a started step left it, and
// not as before the change's first step on it. Any other content is not the change's, and no undo of the chain writes it.
// A file `back` wrote holds the change's result only through an undo of `back`: the one this walk restores, or one that
// did not finish and still counts. So does an unfinished undo of the change that `change` itself undid, for the file it wrote.
const kept = (walk: Walk, change: Change, back: Change): Refusal | undefined => {
  const { store } = walk;
  const restored = new Set(startedOf(back).map(([, step]) => fileKey(step.path)));
  const held = (change.undoes === null ? [] : store.unfinishedUndos(change.undoes))
    .filter((undo) => undo.id !== change.id && inEffect(store, undo))
    .flatMap((undo) => startedOf(undo).map(([, step]) => step));
  const started = startedOf(change).map(([, step]) => step);
  const left = started.find((step) => {
    const key = fileKey(step.path);
    if (restored.has(key)) return false;
    const current = textAt(walk.root, step.path);
    const hash = current === undefined ? undefined : hashOf(current);
    if (hash !== step.afterHash || hash === started.find((op) => fileKey(op.path) === key)?.beforeHash) return false;
    return !held.some((op) => fileKey(op.path) === key && op.afterHash === hash);
  });
  return left && { code: 'undo.result-kept', params: { path: left.path, change: change.id } };
};

// Undoing a change brings back the undo it undid, and so every second change down the chain; each one that is done says the change
// it undid left no result. Where it restored nothing it wrote nothing to show that, so those files are read.
const claimed = (walk: Walk, change: Change): Refusal | undefined => {
  const back = change.undoes === null ? undefined : walk.store.change(change.undoes);
  const undid = back?.status === 'done' && back.undoes !== null ? walk.store.change(back.undoes) : undefined;
  if (back === undefined || undid === undefined) return undefined;
  return kept(walk, undid, back) ?? claimed(walk, undid);
};

// Steps are visited newest first, so each path ends as before the change's first step on it.
const walked = (walk: Walk, change: Change): Refusal | undefined => {
  try {
    for (const [position, step] of walk.started.toReversed()) {
      const stop = visit(walk, position, step);
      if (stop !== undefined) return stop;
    }
    return claimed(walk, change);
  } catch (error) {
    if (error instanceof Denied)
      return { code: 'plan.folder-denied', params: { path: error.path, denied: error.denied } };
    throw error;
  }
};

// The undo plan from the store's reads; findings: what a recovery right before reported; unsettled: the refusal of a
// change left unsettled, which stops any plan.
const planFrom = (
  store: StoreReads,
  { root, kind, change: id }: UndoRequest,
  findings: Finding[],
  unsettled: Refusal | undefined,
): UndoPlan => {
  const refused = (stop: Refusal): UndoPlan => ({ plan: null, refusal: stop, findings });
  const change = store.change(id);
  if (change === undefined) return refused({ code: 'change.not-found', params: { change: id } });
  if (!inEffect(store, change))
    return refused({ code: 'change.already-undone', params: { change: change.id, by: change.undoneBy } });
  const blocked = replaced(store, change) ?? unsettled;
  if (blocked !== undefined) return refused(blocked);
  const started = startedOf(change);
  const walk: Walk = {
    root,
    kind,
    store,
    change: change.id,
    started,
    now: new Map(),
    operations: [],
    modes: new Map(),
  };
  const stop = walked(walk, change);
  if (stop !== undefined) return refused(stop);
  const { operations, modes } = walk;
  return { plan: { planHash: planHash(operations, sha256), operations, skipped: [] }, refusal: null, findings, modes };
};

// Plans the undo of a change without applying it. Recovery runs first, so an interrupted change is undone from its settled journal.
const planUndo = (store: ChangeStore, request: UndoRequest): UndoPlan => {
  const findings = recover(store, request.root);
  return planFrom(store, request, findings, unsettledBy(findings));
};

/**
 * Plans the undo of a change from a store view, which writes nothing and runs no recovery: while a change is still marked
 * running, its files may lie on the plan's paths, so the plan is refused with undo.unsettled.
 */
export const previewUndo = (view: ChangeView, request: UndoRequest): Opened<UndoPlan> =>
  view.reads((store, [unsettled]) =>
    planFrom(
      store,
      request,
      [],
      unsettled === undefined ? undefined : { code: 'undo.unsettled', params: { change: request.change, unsettled } },
    ),
  );

// Deepest first, while each is a plain folder that holds nothing; a folder that stays keeps the ones above it.
const removeMadeFolders = (root: string, change: Change, kind: RootKind | undefined): void => {
  for (const { path, madeFolders } of change.operations.toReversed()) {
    // A journal path outside the write roots, as from an edited store, may climb out of the project.
    if (!inWriteRoots(path, kind)) continue;
    let folder = dirname(path);
    // No more than the folders of the path, so a wrong count never reaches the project root.
    for (let left = Math.min(madeFolders, path.split('/').length - 1); left > 0; left -= 1, folder = dirname(folder)) {
      const absolute = join(root, folder);
      const plain = linkOnWay(root, folder) === undefined && entryAt(absolute)?.isDirectory() === true;
      if (!plain || !removeEmptyFolder(absolute)) break;
    }
  }
};

// The undo is done once its files are; a folder the filesystem keeps from it stays.
const tidy = (root: string, change: Change, kind: RootKind | undefined): void => {
  try {
    removeMadeFolders(root, change, kind);
  } catch (error) {
    if (errorCode(error) === undefined) throw error;
  }
};

// Every file is already as before the change: the undo is recorded all the same, so the change is no longer in effect.
const recordDone = (store: ChangeStore, change: Omit<NewChange, 'operations'>): Omit<Applied, 'findings'> => {
  const begun = store.begin({ ...change, operations: [] });
  if (!begun.ok) return { change: null, refusal: begun.refusal };
  store.finish(begun.value, 'done');
  return { change: begun.value, refusal: null };
};

/** Undoes a change as a change of its own: plans the undo, then applies it as any plan, crash-ordered. */
export const undo = (store: ChangeStore, request: UndoRequest, at?: At): Undone => {
  const planned = planUndo(store, request);
  if (planned.plan === null) return { change: null, refusal: planned.refusal, findings: planned.findings, plan: null };
  const change: ApplyRequest['change'] = {
    kind: 'undo',
    action: 'undo',
    subject: request.change,
    undoes: request.change,
    generatedFrom: [],
  };
  const { plan, findings, modes } = planned;
  if (request.planHash !== undefined && request.planHash !== plan.planHash) {
    return { change: null, refusal: { code: 'plan.stale', params: {} }, findings, plan: null };
  }
  const done =
    plan.operations.length === 0
      ? { ...recordDone(store, { ...change, planHash: plan.planHash }), findings }
      : apply(store, { root: request.root, kind: request.kind, plan, change, earlier: findings, modes }, at);
  const undid = store.change(request.change);
  if (done.refusal === null && undid !== undefined) tidy(request.root, undid, request.kind);
  return { ...done, plan };
};
