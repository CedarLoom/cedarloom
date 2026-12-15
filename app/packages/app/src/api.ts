import {
  ApplyRefusal,
  type Code,
  DoctorResult,
  Refusal,
  RepoName,
  Change,
  ChangeDiff,
  ChangeId,
  ChangeList,
  type ChangeSummary,
  Settled,
  UndoApplied,
  UndoApply,
  UndoPreview,
} from '@cedarloom/core';
import {
  type DoctorRequest,
  doctor,
  type Opened,
  openChangeView,
  openStore,
  previewUndo,
  recover,
  type ChangeStore,
  changeDiff,
  type Exec,
  originRepo,
  type ChangeView,
  changeRoots,
  resolvedStoreDir,
  rootOf,
  type StoreClock,
  undo,
  watchedRepos,
  type WatchedClones,
} from '@cedarloom/use-cases';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Remembered } from './last-answer.ts';
import { replies } from './replies.ts';
import type { Machine } from './watcher-api.ts';

/** What the API routes act on: the project the server started in, its store, and the inputs of the doctor checks. */
export interface Project extends DoctorRequest {
  /** The top folder of the Git working tree the server started in and its store folder; null outside one. */
  tree: { root: string; storeDir: string } | null;
  /** The store folder of a project root. */
  storeDir: (root: string) => string;
  clock: StoreClock;
}

// The working tree a request acts on and its store folder; the repository a watched clone was picked by.
type Tree = NonNullable<Project['tree']> & { repo?: string };

/**
 * What the changes routes act on: the project, the watched repositories from memory for a read and read now for a write,
 * and the refusal of a failed read of them, as the watcher routes refuse it.
 */
interface Where {
  project: Project;
  remembered: Remembered<WatchedClones>;
  exec: Exec;
  refuseList: (reply: FastifyReply, refusal: Refusal) => FastifyReply;
}

// Named components of the OpenAPI document, so the client generated from it names its types.
const BODIES = {
  doctor: DoctorResult.meta({ id: 'DoctorResult' }),
  changes: ChangeList.meta({ id: 'ChangeList' }),
  change: Change.meta({ id: 'Change' }),
  diff: ChangeDiff.meta({ id: 'ChangeDiff' }),
  preview: UndoPreview.meta({ id: 'UndoPreview' }),
  apply: UndoApply.meta({ id: 'UndoApply' }),
  applied: UndoApplied.meta({ id: 'UndoApplied' }),
  settled: Settled.meta({ id: 'Settled' }),
  refusal: Refusal.meta({ id: 'Refusal' }),
  applyRefusal: ApplyRefusal.meta({ id: 'ApplyRefusal' }),
};

/** Every error body is a Refusal: the guard and the error handler can answer any route with one; a 500 may name a change. */
export const ERRORS = { '4xx': BODIES.refusal, '5xx': BODIES.applyRefusal } as const;
const ChangePath = z.strictObject({ id: ChangeId });
const CloneQuery = z.strictObject({
  clone: RepoName.meta({
    description:
      'Outside a Git working tree: the watched repository whose clone the request acts on, from GET /api/watcher/repos.',
  }).optional(),
});

// A store this process cannot read, or of another version, is no conflict the client can resolve.
const STATUS: Partial<Record<Code, number>> = {
  'change.not-found': 404,
  'project.clone-unknown': 404,
  'project.clone-unused': 409,
  'store.unreadable': 500,
  'store.version-unsupported': 500,
};

const refuse = (reply: FastifyReply, refusal: ApplyRefusal): FastifyReply =>
  reply.code(STATUS[refusal.code] ?? 409).send(refusal);

const summary = ({ planHash: _plan, operations: _steps, generatedFrom: _from, ...change }: Change): ChangeSummary =>
  change;

const outside = ({ cwd }: Project): Refusal => ({ code: 'project.none', params: { cwd } });

/**
 * The tree a request acts on: the one the server started in, or outside one the watched clone `clone` names in the list
 * `listed` gives, at the real path of its working tree's top; null once the request is refused.
 */
const located = async (
  where: Where,
  reply: FastifyReply,
  clone: string | undefined,
  listed: () => Promise<Opened<WatchedClones>>,
): Promise<Tree | null> => {
  const { project } = where;
  const refused = (refusal: Refusal): null => {
    refuse(reply, refusal);
    return null;
  };
  if (project.tree !== null) {
    return clone === undefined ? project.tree : refused({ code: 'project.clone-unused', params: { clone } });
  }
  if (clone === undefined) return refused(outside(project));
  const list = await listed();
  if (!list.ok) {
    where.refuseList(reply, list.refusal);
    return null;
  }
  const named = list.value.repos.filter(({ repo }) => repo.toLowerCase() === clone.toLowerCase());
  const [found] = changeRoots(named, rootOf);
  if (found === undefined) return refused({ code: 'project.clone-unknown', params: { clone } });
  const storeDir = resolvedStoreDir(found.root, project.storeDir);
  return typeof storeDir === 'string' ? { root: found.root, storeDir, repo: found.repo } : refused(storeDir);
};

// A read takes the watched repositories from memory; a write reads them now, so a clone no longer watched writes nothing.
const forRead = (where: Where, reply: FastifyReply, clone: string | undefined): Promise<Tree | null> =>
  located(where, reply, clone, async () => (await where.remembered()).answer);
const forWrite = (where: Where, reply: FastifyReply, clone: string | undefined): Promise<Tree | null> =>
  located(where, reply, clone, () => watchedRepos(where.exec));

// Per request, as the CLI per command: an open store would hold its lock between requests.
const viewed = <T>(tree: Tree, read: (view: ChangeView, root: string) => Opened<T>): Opened<T> => {
  const view = openChangeView(tree.storeDir);
  if (!view.ok) return view;
  try {
    return read(view.value, tree.root);
  } finally {
    view.value.close();
  }
};

const stored = <T>(clock: StoreClock, tree: Tree, use: (store: ChangeStore, root: string) => T): Opened<T> => {
  const store = openStore(tree.storeDir, clock);
  if (!store.ok) return store;
  try {
    return { ok: true, value: use(store.value, tree.root) };
  } finally {
    store.value.close();
  }
};

// Applies the undo only when its fresh plan has the hash the client showed; the recorded undo change and the findings.
const undone = (store: ChangeStore, request: Parameters<typeof undo>[1]): UndoApplied | ApplyRefusal => {
  const { change, refusal, findings } = undo(store, request);
  if (refusal !== null) return change === null ? refusal : { ...refusal, change };
  const recorded = change === null ? undefined : store.change(change);
  if (recorded === undefined) throw new Error(`undo of ${request.change} recorded no change`);
  return { change: summary(recorded), findings };
};

/**
 * GET /api/doctor, GET /api/changes, GET /api/changes/{id} and GET /api/changes/{id}/diff: the checks of this installation, the
 * project's changes newest first with the repository of its folder's origin, which `exec` asks git for, a change with its
 * steps, and the diff of each step. Outside a project, the changes are those of the watched clone `clone` names, with its
 * repository, and refuse without one.
 */
const reads = (app: FastifyInstance, where: Where): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/doctor', { schema: { response: { 200: BODIES.doctor, ...ERRORS } } }, async () => {
    const { report, findings } = doctor(where.project);
    return { ...report, findings };
  });
  const list = { querystring: CloneQuery, response: { 200: BODIES.changes, ...ERRORS } };
  routes.get('/api/changes', { schema: list }, async ({ query }, reply) => {
    const tree = await forRead(where, reply, query.clone);
    if (tree === null) return reply;
    const changes = viewed(tree, (view) => view.changes());
    if (!changes.ok) return refuse(reply, changes.refusal);
    return { changes: changes.value, repo: tree.repo ?? (await originRepo(where.exec)) };
  });
  const show = { params: ChangePath, querystring: CloneQuery, response: { 200: BODIES.change, ...ERRORS } };
  routes.get('/api/changes/:id', { schema: show }, async ({ params: { id }, query }, reply) => {
    const tree = await forRead(where, reply, query.clone);
    if (tree === null) return reply;
    const change = viewed(tree, (view) => view.change(id));
    if (!change.ok) return refuse(reply, change.refusal);
    return change.value ?? refuse(reply, { code: 'change.not-found', params: { change: id } });
  });
  const diff = { params: ChangePath, querystring: CloneQuery, response: { 200: BODIES.diff, ...ERRORS } };
  routes.get('/api/changes/:id/diff', { schema: diff }, async ({ params: { id }, query }, reply) => {
    const tree = await forRead(where, reply, query.clone);
    if (tree === null) return reply;
    const diffed = viewed(tree, (view, root) => changeDiff(view, { root, change: id }));
    if (!diffed.ok) return refuse(reply, diffed.refusal);
    return diffed.value ?? refuse(reply, { code: 'change.not-found', params: { change: id } });
  });
};

/**
 * GET and POST /api/changes/{id}/undo: the undo plan from a store view, which writes nothing and recovers no change, and its
 * apply for the plan hash the client showed, which recovers first. POST /api/changes/settle: the recovery alone, so an
 * interrupted change no longer stops the preview. Each takes the watched clone `clone` as the reads do.
 */
const undoRoutes = (app: FastifyInstance, where: Where): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { clock } = where.project;
  const preview = { params: ChangePath, querystring: CloneQuery, response: { 200: BODIES.preview, ...ERRORS } };
  routes.get('/api/changes/:id/undo', { schema: preview }, async ({ params: { id }, query }, reply) => {
    const tree = await forRead(where, reply, query.clone);
    if (tree === null) return reply;
    const planned = viewed(tree, (view, root) => previewUndo(view, { root, change: id }));
    if (!planned.ok) return refuse(reply, planned.refusal);
    const { plan, refusal, findings } = planned.value;
    if (plan !== null) return { planHash: plan.planHash, plan, refusals: [], findings };
    return refusal.code === 'change.not-found'
      ? refuse(reply, refusal)
      : { planHash: null, plan: null, refusals: [refusal], findings };
  });
  const apply = {
    params: ChangePath,
    querystring: CloneQuery,
    body: BODIES.apply,
    response: { 200: BODIES.applied, ...ERRORS, '4xx': BODIES.applyRefusal },
  };
  routes.post('/api/changes/:id/undo', { schema: apply }, async ({ params: { id }, query, body }, reply) => {
    const tree = await forWrite(where, reply, query.clone);
    if (tree === null) return reply;
    const done = stored(clock, tree, (store, root) => undone(store, { root, change: id, planHash: body.planHash }));
    if (!done.ok) return refuse(reply, done.refusal);
    return 'code' in done.value ? refuse(reply, done.value) : done.value;
  });
  const settle = { querystring: CloneQuery, response: { 200: BODIES.settled, ...ERRORS } };
  routes.post('/api/changes/settle', { schema: settle }, async ({ query }, reply) => {
    const tree = await forWrite(where, reply, query.clone);
    if (tree === null) return reply;
    const settled = stored(clock, tree, (store, root) => recover(store, root));
    return settled.ok ? { findings: settled.value } : refuse(reply, settled.refusal);
  });
};

/**
 * The routes over the changes and the doctor checks; outside a project, over the clone of a watched repository, from the
 * watch list `remembered` keeps.
 */
export const apiRoutes = (
  app: FastifyInstance,
  project: Project,
  { exec, version }: Machine,
  remembered: Remembered<WatchedClones>,
): void => {
  const where = { project, remembered, exec, refuseList: replies(version).refuse };
  reads(app, where);
  undoRoutes(app, where);
};
