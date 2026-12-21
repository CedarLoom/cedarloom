import { BenchAdd, type BenchScope, BenchPromotePicks, RepoName } from '@cedarloom/core';
import {
  benchAdd,
  benchPlan,
  benchPromote,
  benchPromoteApply,
  benchStart,
  benchCandidate,
  benchRuns,
  benchRunState,
  benchSuites,
  type Exec,
  type Opened,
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

// GET /api/bench: the bench's recorded runs. GET /api/bench/suites: the suites of the user suite folder and of the
// project's in the clone of the repository `repo`, without one the user's alone. GET /api/bench/candidate: what adding the
// task of an issue to a suite of a scope would add. POST /api/bench/add: adds it. Both run where benchIn says.
// GET /api/bench/promote: the comparison of a suite's held-out runs in the clone of its repository. POST: applies the models changes
// it suggests now for one risk class, only where they are the ones the client confirmed.
export const promoteRoutes = (app: FastifyInstance, machine: Machine, lists: ReturnType<typeof watchLists>): void => {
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

// POST /api/bench/plan: the runs a bench run of the picks would start. POST /api/bench/run: starts it. Both run in the clone of
// the picks' repository, which bench run needs.
export const benchRoutes = (app: FastifyInstance, machine: Machine, lists: ReturnType<typeof watchLists>): void => {
  const { answer, output, refuse } = replies(machine.version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const paths = { path: machine.bench, statePath: machine.benchState };
  routes.get('/api/bench', read(BODIES.bench), async (_req, reply) =>
    answer(reply, await benchRuns(paths, machine.read, machine.alive)),
  );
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
    const readState = async () => (await benchRunState(machine.benchState, machine.read, machine.alive)).state;
    return answer(reply, await benchStart(machine.startIn(root.value), readState, body));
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
