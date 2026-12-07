import {
  ApplyRefusal,
  type Code,
  DoctorResult,
  Finding,
  Refusal,
  Run,
  RunDiff,
  RunId,
  RunList,
  type RunSummary,
  UndoApplied,
  UndoApply,
  UndoPreview,
  WorkflowList,
  WorkflowName,
  WorkflowShown,
  WorkflowSource,
} from '@cedarloom/core';
import {
  type DoctorRequest,
  doctor,
  listWorkflows,
  type Opened,
  openRunView,
  openStore,
  previewUndo,
  type RunStore,
  runDiff,
  type RunView,
  type StoreClock,
  showWorkflow,
  undo,
} from '@cedarloom/use-cases';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

/** What the API routes act on: the project the server started in, its store, and the inputs of the doctor checks. */
export interface Project extends DoctorRequest {
  root: string;
  storeDir: string;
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
  workflows: WorkflowList.extend({ findings: z.array(Finding) }).meta({ id: 'WorkflowListResult' }),
  workflow: WorkflowShown.meta({ id: 'WorkflowShown' }),
  refusal: Refusal.meta({ id: 'Refusal' }),
  applyRefusal: ApplyRefusal.meta({ id: 'ApplyRefusal' }),
};

/** Every error body is a Refusal: the guard and the error handler can answer any route with one; a 500 may name a run. */
export const ERRORS = { '4xx': BODIES.refusal, '5xx': BODIES.applyRefusal } as const;
const RunPath = z.strictObject({ id: RunId });
// Both parameters are checked before either reaches a path.
const DefinitionPath = z.strictObject({ source: WorkflowSource, name: WorkflowName });

// A store this process cannot read, or of another version, is no conflict the client can resolve.
const STATUS: Partial<Record<Code, number>> = {
  'definition.not-found': 404,
  'run.not-found': 404,
  'store.unreadable': 500,
  'store.version-unsupported': 500,
};

const refuse = (reply: FastifyReply, refusal: ApplyRefusal): FastifyReply =>
  reply.code(STATUS[refusal.code] ?? 409).send(refusal);

const summary = ({ planHash: _plan, operations: _steps, generatedFrom: _from, ...run }: Run): RunSummary => run;

// Per request, as the CLI per command: an open store would hold its lock between requests.
const viewed = <T>(project: Project, read: (view: RunView) => Opened<T>): Opened<T> => {
  const view = openRunView(project.storeDir);
  if (!view.ok) return view;
  try {
    return read(view.value);
  } finally {
    view.value.close();
  }
};

const stored = <T>(project: Project, use: (store: RunStore) => T): Opened<T> => {
  const store = openStore(project.storeDir, project.clock);
  if (!store.ok) return store;
  try {
    return { ok: true, value: use(store.value) };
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
 * project's runs newest first, a run with its steps, and the diff of each step.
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
    const diffed = viewed(project, (view) => runDiff(view, { root: project.root, run: id }));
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
  const { root } = project;
  const preview = { params: RunPath, response: { 200: BODIES.preview, ...ERRORS } };
  routes.get('/api/runs/:id/undo', { schema: preview }, async ({ params: { id } }, reply) => {
    const planned = viewed(project, (view) => previewUndo(view, { root, run: id }));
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
    const done = stored(project, (store) => undone(store, { root, run: id, planHash: body.planHash }));
    if (!done.ok) return refuse(reply, done.refusal);
    return 'code' in done.value ? refuse(reply, done.value) : done.value;
  });
};

// A workflows verb that gives no result has stopped on at least one refusal; the first is the answer.
const firstOf = ({ refusals: [refusal] }: { refusals: Refusal[] }): Refusal => {
  if (refusal === undefined) throw new Error('a workflows verb gave neither a result nor a refusal');
  return refusal;
};

/** GET /api/workflows and GET /api/workflows/{source}/{name}: the shipped and project definitions, read only. */
const definitionRoutes = (app: FastifyInstance, project: Project): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/workflows', { schema: { response: { 200: BODIES.workflows, ...ERRORS } } }, async () => {
    const listed = listWorkflows(project);
    return { ...listed.result, findings: listed.findings };
  });
  const show = { params: DefinitionPath, response: { 200: BODIES.workflow, ...ERRORS } };
  routes.get('/api/workflows/:source/:name', { schema: show }, async ({ params }, reply) => {
    const shown = showWorkflow(project, params.name, params.source === 'shipped');
    return shown.result ?? refuse(reply, firstOf(shown));
  });
};

/** The routes over the project's runs, its workflow definitions and the doctor checks. */
export const apiRoutes = (app: FastifyInstance, project: Project): void => {
  reads(app, project);
  undoRoutes(app, project);
  definitionRoutes(app, project);
};
