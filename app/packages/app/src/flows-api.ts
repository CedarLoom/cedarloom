import { FlowId, type FlowScope } from '@cedarloom/core';
import {
  flowCatalog,
  flowChain,
  flowDelete,
  flowList,
  flowPreview,
  flowSave,
  flowShow,
  flowValidate,
  type Exec,
  type Opened,
} from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { CloneQuery, ERRORS } from './api.ts';
import { replies } from './replies.ts';
import { type Machine, watchLists, type Listed, cloneRoot } from './route-context.ts';
import { BODIES } from './route-schema.ts';
import { cloneRead, cloneWrite } from './settings-api.ts';

// The commands of a flow route: in the clone `clone` names (from memory for reads, fresh for writes), else in the home
// folder where only the user scope applies.
const flowExec = async (
  machine: Machine,
  listed: Listed,
  clone: string | undefined,
  scope?: FlowScope,
): Promise<Opened<Exec>> => {
  if (clone !== undefined) {
    const root = await cloneRoot(listed, clone);
    if (!root.ok) return { ok: false, refusal: root.refusal };
    return { ok: true, value: machine.execIn(root.value) };
  }
  if (scope === 'project') {
    return {
      ok: false,
      refusal: { code: 'config.scope', params: { key: 'flows', scope, reason: 'no_repo', layer: null } },
    };
  }
  return { ok: true, value: machine.exec };
};

const FlowShowQuery = CloneQuery.extend({ id: FlowId });

// GET /api/flows, /catalog, /show, /chain and POST /api/flows/validate, /preview, /save, /delete: flow templates and chains via `cedarloom flow`.
export const flowRoutes = (app: FastifyInstance, machine: Machine, lists: ReturnType<typeof watchLists>): void => {
  const { answer } = replies(machine.version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const run = async <T>(
    listed: Listed,
    clone: string | undefined,
    scope: FlowScope | undefined,
    use: (exec: Exec) => Promise<Opened<T>>,
  ): Promise<Opened<T>> => {
    const exec = await flowExec(machine, listed, clone, scope);
    return exec.ok ? use(exec.value) : { ok: false, refusal: exec.refusal };
  };
  routes.get('/api/flows', cloneRead(BODIES.flowList), async ({ query }, reply) =>
    answer(reply, await run(lists.read, query.clone, undefined, flowList)),
  );
  routes.get('/api/flows/catalog', cloneRead(BODIES.flowCatalog), async ({ query }, reply) =>
    answer(reply, await run(lists.read, query.clone, undefined, flowCatalog)),
  );
  const show = { schema: { querystring: FlowShowQuery, response: { 200: BODIES.flowShow, ...ERRORS } } };
  routes.get('/api/flows/show', show, async ({ query }, reply) =>
    answer(reply, await run(lists.read, query.clone, undefined, (exec) => flowShow(exec, query.id))),
  );
  const chain = { schema: { querystring: FlowShowQuery, response: { 200: BODIES.flowChain, ...ERRORS } } };
  routes.get('/api/flows/chain', chain, async ({ query }, reply) =>
    answer(reply, await run(lists.read, query.clone, undefined, (exec) => flowChain(exec, query.id))),
  );
  routes.post(
    '/api/flows/validate',
    cloneWrite(BODIES.flowDraft, BODIES.flowValidate),
    async ({ query, body }, reply) =>
      answer(reply, await run(lists.read, query.clone, body.scope, (exec) => flowValidate(exec, body))),
  );
  routes.post('/api/flows/preview', cloneWrite(BODIES.flowDraft, BODIES.flowPreview), async ({ query, body }, reply) =>
    answer(reply, await run(lists.read, query.clone, body.scope, (exec) => flowPreview(exec, body))),
  );
  routes.post('/api/flows/save', cloneWrite(BODIES.flowSave, BODIES.flowSaved), async ({ query, body }, reply) =>
    answer(reply, await run(lists.write, query.clone, body.scope, (exec) => flowSave(exec, body))),
  );
  routes.post('/api/flows/delete', cloneWrite(BODIES.flowDelete, BODIES.flowDeleted), async ({ query, body }, reply) =>
    answer(reply, await run(lists.write, query.clone, body.scope, (exec) => flowDelete(exec, body))),
  );
};
