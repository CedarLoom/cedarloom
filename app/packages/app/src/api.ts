import {
  ApplyRefusal,
  type Code,
  DoctorResult,
  Refusal,
  Run,
  RunDiff,
  RunId,
  RunList,
  type RunSummary,
  UndoApplied,
  UndoApply,
  UndoPreview,
} from '@cedarloom/core';
import {
  type DoctorRequest,
  doctor,
  type Opened,
  openRunView,
  openStore,
  previewUndo,
  type RunStore,
  runDiff,
  type RunView,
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
  runs: RunList.meta({ id: 'RunList' }),
  run: Run.meta({ id: 'Run' }),
  diff: RunDiff.meta({ id: 'RunDiff' }),
  preview: UndoPreview.meta({ id: 'UndoPreview' }),
  apply: UndoApply.meta({ id: 'UndoApply' }),
  applied: UndoApplied.meta({ id: 'UndoApplied' }),
  refusal: Refusal.meta({ id: 'Refusal' }),
  applyRefusal: ApplyRefusal.meta({ id: 'ApplyRefusal' }),
};

/** Every error body is a Refusal: the guard and the error handler can answer any route with one; a 500 may name a run. */
export const ERRORS = { '4xx': BODIES.refusal, '5xx': BODIES.applyRefusal } as const;
const RunPath = z.strictObject({ id: RunId });

// A store this process cannot read, or of another version, is no conflict the client can resolve.
const STATUS: Partial<Record<Code, number>> = {
  'run.not-found': 404,
  'store.unreadable': 500,
  'store.version-unsupported': 500,
};

const refuse = (reply: FastifyReply, refusal: ApplyRefusal): FastifyReply =>
  reply.code(STATUS[refusal.code] ?? 409).send(refusal);

const summary = ({ planHash: _plan, operations: _steps, generatedFrom: _from, ...run }: Run): RunSummary => run;

const outside = ({ cwd }: Project): Opened<never> => ({
  ok: false,
  refusal: { code: 'project.none', params: { cwd } },
});

// Per request, as the CLI per command: an open store would hold its lock between requests.
const viewed = <T>(project: Project, read: (view: RunView, root: string) => Opened<T>): Opened<T> => {
  if (project.tree === null) return outside(project);
  const view = openRunView(project.tree.storeDir);
  if (!view.ok) return view;
  try {
    return read(view.value, project.tree.root);
  } finally {
    view.value.close();
  }
};

const stored = <T>(project: Project, use: (store: RunStore, root: string) => T): Opened<T> => {
  if (project.tree === null) return outside(project);
  const store = openStore(project.tree.storeDir, project.clock);
  if (!store.ok) return store;
  try {
    return { ok: true, value: use(store.value, project.tree.root) };
  } finally {
    store.value.close();
  }
};

// Applies the undo only when its fresh plan has the hash the client showed; the recorded undo run and the findings.
const undone = (store: RunStore, request: Parameters<typeof undo>[1]): UndoApplied | ApplyRefusal => {
  const { run, refusal, findings } = undo(store, request);
  if (refusal !== null) return run === null ? refusal : { ...refusal, run };
  const recorded = run === null ? undefined : store.run(run);
  if (recorded === undefined) throw new Error(`undo of ${request.run} recorded no run`);
  return { run: summary(recorded), findings };
};

/**
 * GET /api/doctor, GET /api/runs, GET /api/runs/{id} and GET /api/runs/{id}/diff: the checks of this installation, the
 * project's runs newest first, a run with its steps, and the diff of each step; outside a project, the runs refuse.
 */
const reads = (app: FastifyInstance, project: Project): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/doctor', { schema: { response: { 200: BODIES.doctor, ...ERRORS } } }, async () => {
    const { report, findings } = doctor(project);
    return { ...report, findings };
  });
  routes.get('/api/runs', { schema: { response: { 200: BODIES.runs, ...ERRORS } } }, async (_req, reply) => {
    const runs = viewed(project, (view) => view.runs());
    return runs.ok ? { runs: runs.value } : refuse(reply, runs.refusal);
  });
  const show = { params: RunPath, response: { 200: BODIES.run, ...ERRORS } };
  routes.get('/api/runs/:id', { schema: show }, async ({ params: { id } }, reply) => {
    const run = viewed(project, (view) => view.run(id));
    if (!run.ok) return refuse(reply, run.refusal);
    return run.value ?? refuse(reply, { code: 'run.not-found', params: { run: id } });
  });
  const diff = { params: RunPath, response: { 200: BODIES.diff, ...ERRORS } };
  routes.get('/api/runs/:id/diff', { schema: diff }, async ({ params: { id } }, reply) => {
    const diffed = viewed(project, (view, root) => runDiff(view, { root, run: id }));
    if (!diffed.ok) return refuse(reply, diffed.refusal);
    return diffed.value ?? refuse(reply, { code: 'run.not-found', params: { run: id } });
  });
};

/**
 * GET and POST /api/runs/{id}/undo: the undo plan from a store view, which writes nothing and recovers no run, and its
 * apply for the plan hash the client showed, which recovers first.
 */
const undoRoutes = (app: FastifyInstance, project: Project): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const preview = { params: RunPath, response: { 200: BODIES.preview, ...ERRORS } };
  routes.get('/api/runs/:id/undo', { schema: preview }, async ({ params: { id } }, reply) => {
    const planned = viewed(project, (view, root) => previewUndo(view, { root, run: id }));
    if (!planned.ok) return refuse(reply, planned.refusal);
    const { plan, refusal, findings } = planned.value;
    if (plan !== null) return { planHash: plan.planHash, plan, refusals: [], findings };
    return refusal.code === 'run.not-found'
      ? refuse(reply, refusal)
      : { planHash: null, plan: null, refusals: [refusal], findings };
  });
  const apply = {
    params: RunPath,
    body: BODIES.apply,
    response: { 200: BODIES.applied, ...ERRORS, '4xx': BODIES.applyRefusal },
  };
  routes.post('/api/runs/:id/undo', { schema: apply }, async ({ params: { id }, body }, reply) => {
    const done = stored(project, (store, root) => undone(store, { root, run: id, planHash: body.planHash }));
    if (!done.ok) return refuse(reply, done.refusal);
    return 'code' in done.value ? refuse(reply, done.value) : done.value;
  });
};

/** The routes over the project's runs and the doctor checks. */
export const apiRoutes = (app: FastifyInstance, project: Project): void => {
  reads(app, project);
  undoRoutes(app, project);
};
