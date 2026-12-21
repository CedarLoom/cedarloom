import {
  ExtensionActionPath,
  ExtensionRunPath,
  ExtensionPath,
  ExtensionSettingPath,
  ExtensionViewPath,
} from '@cedarloom/core';
import {
  extensionAction,
  extensionApprove,
  extensionCatalog,
  extensionInstallApproved,
  extensionInstallUrl,
  extensionList,
  extensionRemove,
  extensionSettingSet,
  extensionUpdate,
  extensionView,
  extensionRevoke,
  extensionRunStart,
  extensionRuns,
} from '@cedarloom/use-cases';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ERRORS } from './api.ts';
import { replies } from './replies.ts';
import { type Machine } from './route-context.ts';
import { BODIES, read } from './route-schema.ts';

type Serialize = <T>(run: () => Promise<T>) => Promise<T>;

export const createSerializer = (): Serialize => {
  let queue: Promise<void> = Promise.resolve();
  return <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run, run);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
};

// Extension catalog and serialized lifecycle mutations: install from catalog or URL, approve, update and remove through cedarloom ext.
const extensionManageRoutes = (app: FastifyInstance, { exec, version }: Machine, serialize: Serialize): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/extensions/catalog', read(BODIES.extensionCatalog), async (_req, reply) =>
    answer(reply, await extensionCatalog(exec)),
  );
  const installApproved = {
    schema: { body: BODIES.extensionInstallApproved, response: { 200: BODIES.extensions, ...ERRORS } },
  };
  routes.post('/api/extensions/install-approved', installApproved, async ({ body }, reply) =>
    answer(reply, await serialize(() => extensionInstallApproved(exec, body))),
  );
  const installUrl = {
    schema: { body: BODIES.extensionInstallUrl, response: { 200: BODIES.extensions, ...ERRORS } },
  };
  routes.post('/api/extensions/install-url', installUrl, async ({ body }, reply) =>
    answer(reply, await serialize(() => extensionInstallUrl(exec, body))),
  );
  const approve = {
    schema: { params: ExtensionPath, body: BODIES.extensionApprove, response: { 200: BODIES.extensions, ...ERRORS } },
  };
  routes.post('/api/extensions/:id/approve', approve, async ({ params, body }, reply) =>
    answer(reply, await serialize(() => extensionApprove(exec, params, body))),
  );
  const mutate = {
    schema: { params: ExtensionPath, body: BODIES.extensionConfirm, response: { 200: BODIES.extensions, ...ERRORS } },
  };
  routes.post('/api/extensions/:id/update', mutate, async ({ params }, reply) =>
    answer(reply, await serialize(() => extensionUpdate(exec, params))),
  );
  routes.post('/api/extensions/:id/remove', mutate, async ({ params }, reply) =>
    answer(reply, await serialize(() => extensionRemove(exec, params))),
  );
  const revoke = {
    schema: {
      params: ExtensionActionPath,
      body: BODIES.extensionConfirm,
      response: { 200: BODIES.extensions, ...ERRORS },
    },
  };
  routes.post('/api/extensions/:id/actions/:action/revoke', revoke, async ({ params }, reply) =>
    answer(reply, await serialize(() => extensionRevoke(exec, params))),
  );
};

// POST /api/extensions/{id}/actions/{action}/runs starts a confirmed long-running action as a run the page follows; GET
// /api/extension-runs/{run} reads it, POST /api/extension-runs/{run}/reply answers its question, and /stop stops it.
const extensionRunRoutes = (app: FastifyInstance, { exec, spawn, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const runs = extensionRuns(spawn, randomUUID);
  // A run must not outlive the app: its close, on a stop or a self-restart, stops every run still going.
  app.addHook('onClose', async () => runs.close());
  const state = { 200: BODIES.extensionRunState, ...ERRORS };
  const start = { schema: { params: ExtensionActionPath, body: BODIES.extensionRun, response: state } };
  routes.post('/api/extensions/:id/actions/:action/runs', start, async ({ params, body }, reply) =>
    answer(reply, await extensionRunStart(exec, runs, params, body)),
  );
  routes.get(
    '/api/extension-runs/:run',
    { schema: { params: ExtensionRunPath, response: state } },
    async ({ params }, reply) => answer(reply, runs.read(params.run)),
  );
  const answered = { schema: { params: ExtensionRunPath, body: BODIES.extensionRunReply, response: state } };
  routes.post('/api/extension-runs/:run/reply', answered, async ({ params, body }, reply) =>
    answer(reply, runs.reply(params.run, body.value, body.ask)),
  );
  routes.post(
    '/api/extension-runs/:run/stop',
    { schema: { params: ExtensionRunPath, response: state } },
    async ({ params }, reply) => answer(reply, runs.stop(params.run)),
  );
};

// GET /api/extensions and /api/extensions/catalog: installed extensions and the approved catalog.
// POST /api/extensions/install-approved, /install-url, /{id}/approve, /{id}/update, /{id}/remove and /{id}/settings/{setting}:
// and /{id}/actions/{action}/revoke: serialized mutations through cedarloom ext. GET /api/extensions/{id}/views/{view} and POST
// /api/extensions/{id}/actions/{action}: views and confirmed or granted actions of approved extensions.
export const extensionRoutes = (app: FastifyInstance, machine: Machine): void => {
  const { exec, version } = machine;
  const { answer, output } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const serialize = createSerializer();
  routes.get('/api/extensions', read(BODIES.extensions), async (_req, reply) =>
    answer(reply, await extensionList(exec)),
  );
  extensionManageRoutes(app, machine, serialize);
  // Only an id and a view the list names reach the command line, as the command that view names.
  const view = { schema: { params: ExtensionViewPath, response: { 200: BODIES.extensionView, ...ERRORS } } };
  routes.get('/api/extensions/:id/views/:view', view, async ({ params }, reply) =>
    answer(reply, await extensionView(exec, params)),
  );
  // Only an action the list names runs, and only with the owner's confirmation in the body or its grant for the approved commit.
  const run = {
    schema: { params: ExtensionActionPath, body: BODIES.extensionRun, response: { 200: BODIES.output, ...ERRORS } },
  };
  routes.post('/api/extensions/:id/actions/:action', run, async ({ params, body }, reply) =>
    output(reply, await extensionAction(exec, params, body)),
  );
  extensionRunRoutes(app, machine);
  // Only a setting the list names and a JSON value reach the command line.
  const set = {
    schema: {
      params: ExtensionSettingPath,
      body: BODIES.extensionSet,
      response: { 200: BODIES.extensions, ...ERRORS },
    },
  };
  routes.post('/api/extensions/:id/settings/:setting', set, async ({ params, body }, reply) =>
    answer(reply, await serialize(() => extensionSettingSet(exec, params, body))),
  );
};
