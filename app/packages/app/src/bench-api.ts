import {
  BenchAdd,
  BenchExportQuery,
  BenchRunId,
  type BenchScope,
  BenchPromotePicks,
  BenchTryNumber,
  RepoName,
} from '@cedarloom/core';
import {
  benchAdd,
  benchAgain,
  benchPlan,
  benchPromote,
  benchPromoteApply,
  benchStart,
  benchCandidate,
  benchCompare,
  benchExport,
  benchRescore,
  benchRunList,
  benchShow,
  benchShowTry,
  benchStop,
  benchSuites,
  type Exec,
  type Opened,
  type Start,
} from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ERRORS } from './api.ts';
import { replies } from './replies.ts';
import { type Machine, watchLists, type Listed, cloneRoot } from './route-context.ts';
import { BODIES, read } from './route-schema.ts';
import { createSerializer } from './extensions-api.ts';

// The commands in the watched clone of `repo`, whose suite folder the project scope is, or null without one.
const benchClone = async (machine: Machine, listed: Listed, repo: string): Promise<Opened<Exec | null>> => {
  const root = await cloneRoot(listed, repo);
  if (root.ok) return { ok: true, value: machine.execIn(root.value) };
  return root.refusal.code === 'project.clone-unknown' ? { ok: true, value: null } : root;
};

// The commands of a bench route over an issue's repository: in its clone, else in the home folder for the user scope.
const benchIn = async (machine: Machine, listed: Listed, repo: string, scope: BenchScope): Promise<Opened<Exec>> => {
  const cloned = await benchClone(machine, listed, repo);
  if (!cloned.ok) return cloned;
  if (cloned.value !== null) return { ok: true, value: cloned.value };
  if (scope === 'user') return { ok: true, value: machine.exec };
  return {
    ok: false,
    refusal: { code: 'config.scope', params: { key: 'bench', scope, reason: 'no_repo', layer: null } },
  };
};

const repoOf = (issue: string): string => issue.slice(0, issue.indexOf('#'));
const BenchSuitesQuery = z.strictObject({ repo: RepoName });

// GET /api/bench/suites: the suites of the user suite folder and of the
// project's in the clone of the repository `repo`, without one the user's alone. GET /api/bench/candidate: what adding the
// task of an issue to a suite of a scope would add. POST /api/bench/add: adds it. Both run where benchIn says.
// GET /api/bench/promote: the comparison of a suite's held-out runs in the clone of its repository. POST: applies the models changes
// it suggests now for one risk class, only where they are the ones the client confirmed.
const promoteRoutes = (app: FastifyInstance, machine: Machine, lists: ReturnType<typeof watchLists>): void => {
  const { answer } = replies(machine.version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const compare = { schema: { querystring: BenchPromotePicks, response: { 200: BODIES.promote, ...ERRORS } } };
  routes.get('/api/bench/promote', compare, async ({ query }, reply) => {
    const root = await cloneRoot(lists.read, query.repo);
    return answer(reply, root.ok ? await benchPromote(machine.execIn(root.value), query.suite) : root);
  });
  const apply = { schema: { body: BODIES.promoteApply, response: { 200: BODIES.promote, ...ERRORS } } };
  // One Apply at a time, so a request's check and its build and reviewer writes are not interleaved with another's.
  const serialize = createSerializer();
  routes.post('/api/bench/promote', apply, async ({ body }, reply) => {
    const root = await cloneRoot(lists.write, body.repo);
    return answer(reply, root.ok ? await serialize(() => benchPromoteApply(machine.execIn(root.value), body)) : root);
  });
};

const RunPath = z.strictObject({ run: BenchRunId });
// As much as cedarloom bench compare reads.
const COMPARE_BYTES = 8 * 1024 * 1024;
const TryPath = z.strictObject({ run: BenchRunId, try: BenchTryNumber });

// GET /api/bench/runs: every recorded bench run. GET /api/bench/runs/<run> and /tries/<try> below it: one in full, and one of its
// tries. POST /stop below a run: ends it while it runs. POST /again: runs its plan once more, and /rescore: grades its kept tries
// again, each started on its own in the clone of the repository the body names, which both need. GET /export below a run: the file made
// to be shared, which the page shows before it saves it. POST /api/bench/compare: such files and own runs side by side.
export const benchRunRoutes = (app: FastifyInstance, machine: Machine, lists: ReturnType<typeof watchLists>): void => {
  const { answer, output } = replies(machine.version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { exec } = machine;
  routes.get('/api/bench/runs', read(BODIES.benchRuns), async (_req, reply) => answer(reply, await benchRunList(exec)));
  const show = { schema: { params: RunPath, response: { 200: BODIES.benchShow, ...ERRORS } } };
  routes.get('/api/bench/runs/:run', show, async ({ params }, reply) =>
    answer(reply, await benchShow(exec, params.run)),
  );
  const showTry = { schema: { params: TryPath, response: { 200: BODIES.benchShowTry, ...ERRORS } } };
  routes.get('/api/bench/runs/:run/tries/:try', showTry, async ({ params }, reply) =>
    answer(reply, await benchShowTry(exec, params.run, params.try)),
  );
  const file = {
    schema: { params: RunPath, querystring: BenchExportQuery, response: { 200: BODIES.benchExport, ...ERRORS } },
  };
  routes.get('/api/bench/runs/:run/export', file, async ({ params, query }, reply) =>
    answer(reply, await benchExport(exec, params.run, query.titles === 'with')),
  );
  const compare = {
    bodyLimit: COMPARE_BYTES,
    schema: { body: BODIES.benchCompare, response: { 200: BODIES.benchComparison, ...ERRORS } },
  };
  routes.post('/api/bench/compare', compare, async ({ body }, reply) => answer(reply, await benchCompare(exec, body)));
  const stop = { schema: { params: RunPath, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/bench/runs/:run/stop', stop, async ({ params }, reply) =>
    output(reply, await benchStop(exec, params.run)),
  );
  const inClone = {
    schema: { params: RunPath, body: BODIES.benchClone, response: { 200: BODIES.benchStarted, ...ERRORS } },
  };
  const started = async (repo: string, begin: (start: Start) => Promise<Opened<{ started: true }>>) => {
    const root = await cloneRoot(lists.write, repo);
    return root.ok ? begin(machine.startIn(root.value)) : root;
  };
  routes.post('/api/bench/runs/:run/again', inClone, async ({ params, body }, reply) =>
    answer(reply, await started(body.repo, (start) => benchAgain(exec, start, params.run))),
  );
  routes.post('/api/bench/runs/:run/rescore', inClone, async ({ params, body }, reply) =>
    answer(reply, await started(body.repo, (start) => benchRescore(start, params.run))),
  );
  promoteRoutes(app, machine, lists);
};

// POST /api/bench/plan: the runs a bench run of the picks would start. POST /api/bench/run: starts it. Both run in the clone of
// the picks' repository, which bench run needs.
export const benchRoutes = (app: FastifyInstance, machine: Machine, lists: ReturnType<typeof watchLists>): void => {
  const { answer, output, refuse } = replies(machine.version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  // Only checked picks reach the command line.
  const plan = { schema: { body: BODIES.benchPicks, response: { 200: BODIES.benchPlan, ...ERRORS } } };
  routes.post('/api/bench/plan', plan, async ({ body }, reply) => {
    const root = await cloneRoot(lists.read, body.repo);
    return answer(reply, root.ok ? await benchPlan(machine.execIn(root.value), body) : root);
  });
  const start = { schema: { body: BODIES.benchPicks, response: { 200: BODIES.benchStarted, ...ERRORS } } };
  routes.post('/api/bench/run', start, async ({ body }, reply) => {
    const root = await cloneRoot(lists.write, body.repo);
    if (!root.ok) return answer(reply, root);
    return answer(reply, await benchStart(machine.exec, machine.startIn(root.value), body));
  });
  const suites = { schema: { querystring: BenchSuitesQuery, response: { 200: BODIES.suites, ...ERRORS } } };
  routes.get('/api/bench/suites', suites, async ({ query }, reply) => {
    const cloned = await benchClone(machine, lists.read, query.repo);
    if (!cloned.ok) return answer(reply, cloned);
    if (cloned.value !== null) return answer(reply, await benchSuites(cloned.value));
    // Without a clone only the user suites apply, even where the home folder is itself a repository.
    const listed = await benchSuites(machine.exec);
    if (!listed.ok) return answer(reply, listed);
    const user = listed.value.suites.filter(({ scope }) => scope === 'user');
    return answer(reply, { ok: true, value: { ...listed.value, suites: user } });
  });
  // Only a checked issue, suite name and scope reach the command line.
  const candidate = { schema: { querystring: BenchAdd, response: { 200: BODIES.candidate, ...ERRORS } } };
  routes.get('/api/bench/candidate', candidate, async ({ query }, reply) => {
    const exec = await benchIn(machine, lists.read, repoOf(query.issue), query.scope);
    if (!exec.ok) return refuse(reply, exec.refusal);
    return answer(reply, await benchCandidate(exec.value, query));
  });
  const add = { schema: { body: BODIES.benchAdd, response: { 200: BODIES.output, ...ERRORS } } };
  routes.post('/api/bench/add', add, async ({ body }, reply) => {
    const exec = await benchIn(machine, lists.write, repoOf(body.issue), body.scope);
    return output(reply, exec.ok ? await benchAdd(exec.value, body) : exec);
  });
};
