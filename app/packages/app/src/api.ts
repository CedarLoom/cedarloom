import {
  ApplyRefusal,
  type Code,
  DoctorResult,
  Refusal,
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
  type StoreClock,
  undo,
} from '@cedarloom/use-cases';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

/** What the API routes act on: the project the server started in, its store, and the inputs of the doctor checks. */
export interface Project extends DoctorRequest {
  /** The top folder of the Git working tree the server started in and its store folder; null outside one. */
  tree: { root: string; storeDir: string } | null;
  clock: StoreClock;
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

// A store this process cannot read, or of another version, is no conflict the client can resolve.
const STATUS: Partial<Record<Code, number>> = {
  'change.not-found': 404,
  'store.unreadable': 500,
  'store.version-unsupported': 500,
};

const refuse = (reply: FastifyReply, refusal: ApplyRefusal): FastifyReply =>
  reply.code(STATUS[refusal.code] ?? 409).send(refusal);

const summary = ({ planHash: _plan, operations: _steps, generatedFrom: _from, ...change }: Change): ChangeSummary =>
  change;

const outside = ({ cwd }: Project): Opened<never> => ({
  ok: false,
  refusal: { code: 'project.none', params: { cwd } },
});

// Per request, as the CLI per command: an open store would hold its lock between requests.
const viewed = <T>(project: Project, read: (view: ChangeView, root: string) => Opened<T>): Opened<T> => {
  if (project.tree === null) return outside(project);
  const view = openChangeView(project.tree.storeDir);
  if (!view.ok) return view;
  try {
    return read(view.value, project.tree.root);
  } finally {
    view.value.close();
  }
};

const stored = <T>(project: Project, use: (store: ChangeStore, root: string) => T): Opened<T> => {
  if (project.tree === null) return outside(project);
  const store = openStore(project.tree.storeDir, project.clock);
  if (!store.ok) return store;
  try {
    return { ok: true, value: use(store.value, project.tree.root) };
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
 * steps, and the diff of each step; outside a project, the changes refuse.
 */
const reads = (app: FastifyInstance, project: Project, exec: Exec): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/doctor', { schema: { response: { 200: BODIES.doctor, ...ERRORS } } }, async () => {
    const { report, findings } = doctor(project);
    return { ...report, findings };
  });
  routes.get('/api/changes', { schema: { response: { 200: BODIES.changes, ...ERRORS } } }, async (_req, reply) => {
    const changes = viewed(project, (view) => view.changes());
    return changes.ok ? { changes: changes.value, repo: await originRepo(exec) } : refuse(reply, changes.refusal);
  });
  const show = { params: ChangePath, response: { 200: BODIES.change, ...ERRORS } };
  routes.get('/api/changes/:id', { schema: show }, async ({ params: { id } }, reply) => {
    const change = viewed(project, (view) => view.change(id));
    if (!change.ok) return refuse(reply, change.refusal);
    return change.value ?? refuse(reply, { code: 'change.not-found', params: { change: id } });
  });
  const diff = { params: ChangePath, response: { 200: BODIES.diff, ...ERRORS } };
  routes.get('/api/changes/:id/diff', { schema: diff }, async ({ params: { id } }, reply) => {
    const diffed = viewed(project, (view, root) => changeDiff(view, { root, change: id }));
    if (!diffed.ok) return refuse(reply, diffed.refusal);
    return diffed.value ?? refuse(reply, { code: 'change.not-found', params: { change: id } });
  });
};

/**
 * GET and POST /api/changes/{id}/undo: the undo plan from a store view, which writes nothing and recovers no change, and its
 * apply for the plan hash the client showed, which recovers first. POST /api/changes/settle: the recovery alone, so an
 * interrupted change no longer stops the preview.
 */
const undoRoutes = (app: FastifyInstance, project: Project): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const preview = { params: ChangePath, response: { 200: BODIES.preview, ...ERRORS } };
  routes.get('/api/changes/:id/undo', { schema: preview }, async ({ params: { id } }, reply) => {
    const planned = viewed(project, (view, root) => previewUndo(view, { root, change: id }));
    if (!planned.ok) return refuse(reply, planned.refusal);
    const { plan, refusal, findings } = planned.value;
    if (plan !== null) return { planHash: plan.planHash, plan, refusals: [], findings };
    return refusal.code === 'change.not-found'
      ? refuse(reply, refusal)
      : { planHash: null, plan: null, refusals: [refusal], findings };
  });
  const apply = {
    params: ChangePath,
    body: BODIES.apply,
    response: { 200: BODIES.applied, ...ERRORS, '4xx': BODIES.applyRefusal },
  };
  routes.post('/api/changes/:id/undo', { schema: apply }, async ({ params: { id }, body }, reply) => {
    const done = stored(project, (store, root) => undone(store, { root, change: id, planHash: body.planHash }));
    if (!done.ok) return refuse(reply, done.refusal);
    return 'code' in done.value ? refuse(reply, done.value) : done.value;
  });
  routes.post(
    '/api/changes/settle',
    { schema: { response: { 200: BODIES.settled, ...ERRORS } } },
    async (_req, reply) => {
      const settled = stored(project, (store, root) => recover(store, root));
      return settled.ok ? { findings: settled.value } : refuse(reply, settled.refusal);
    },
  );
};

/** The routes over the project's changes and the doctor checks. */
export const apiRoutes = (app: FastifyInstance, project: Project, exec: Exec): void => {
  reads(app, project, exec);
  undoRoutes(app, project);
};
