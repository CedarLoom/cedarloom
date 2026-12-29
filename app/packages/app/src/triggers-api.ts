import { type ConfigScope, TriggerEvents, TriggerList, TriggerNameParam } from '@cedarloom/core';
import {
  triggerDisable,
  triggerEnable,
  triggerPut,
  triggerRemove,
  triggerRun,
  triggersEvents,
  triggersPreview,
  triggersList,
  triggerTest,
  type Exec,
  type Opened,
} from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { CloneQuery, ERRORS } from './api.ts';
import { createSerializer } from './extensions-api.ts';
import { type Machine, watchLists, type Listed, cloneRoot } from './route-context.ts';
import { BODIES } from './route-schema.ts';
import { replies } from './replies.ts';
import { type Written, userOnlyRefusal, cloneRead, cloneWrite } from './settings-api.ts';

// Runs a trigger command in the watched clone (when named) or the home folder, rejecting non-user writes without a clone.
const triggerExec = async (
  machine: Machine,
  listed: Listed,
  clone: string | undefined,
  written?: Written,
): Promise<Opened<Exec>> => {
  if (clone === undefined) {
    const denied = userOnlyRefusal(written);
    return denied ?? { ok: true, value: machine.exec };
  }
  const root = await cloneRoot(listed, clone);
  return root.ok ? { ok: true, value: machine.execIn(root.value) } : { ok: false, refusal: root.refusal };
};

const triggerNamed = <T extends z.ZodType>(body: T) => ({
  schema: { params: TriggerNameParam, querystring: CloneQuery, response: { 200: body, ...ERRORS } },
});
const triggerNamedWrite = <B extends z.ZodType, T extends z.ZodType>(body: B, answered: T) => ({
  schema: { params: TriggerNameParam, querystring: CloneQuery, body, response: { 200: answered, ...ERRORS } },
});

const triggerRunner =
  (machine: Machine) =>
  async <T>(
    listed: Listed,
    clone: string | undefined,
    use: (exec: Exec) => Promise<Opened<T>>,
    written?: Written,
  ): Promise<Opened<T>> => {
    const exec = await triggerExec(machine, listed, clone, written);
    return exec.ok ? use(exec.value) : { ok: false, refusal: exec.refusal };
  };

const triggerKey = (name: string, scope: ConfigScope, suffix = ''): Written => ({
  key: `flow.triggers.${name}${suffix}`,
  scope,
});

// Without a clone only the default and user-layer triggers apply, and `repo` stays null even when the home folder is a git repository.
const maskUserList = (clone: string | undefined, done: Opened<TriggerList>): Opened<TriggerList> =>
  !done.ok || clone !== undefined
    ? done
    : {
        ok: true,
        value: { repo: null, triggers: done.value.triggers.filter((t) => t.layer === 'default' || t.layer === 'user') },
      };

// Without a clone the CLI runs in the app's own folder: its repository's labels are no user-scope trigger's.
const maskUserEvents = (clone: string | undefined, done: Opened<TriggerEvents>): Opened<TriggerEvents> =>
  !done.ok || clone !== undefined
    ? done
    : { ok: true, value: { ...done.value, repo: null, labels: null, labelsError: null } };

const missingCloneRefusal = (action: 'test' | 'run' | 'preview', name: string): Opened<never> => ({
  ok: false,
  refusal: {
    code: 'trigger.refused',
    params: { name, reason: `a watched repository clone is required to ${action} a trigger` },
  },
});

const triggerInClone =
  (run: ReturnType<typeof triggerRunner>) =>
  <T>(
    listed: Listed,
    clone: string | undefined,
    target: { action: 'test' | 'run' | 'preview'; name: string },
    use: (e: Exec) => Promise<Opened<T>>,
  ) =>
    clone === undefined ? Promise.resolve(missingCloneRefusal(target.action, target.name)) : run(listed, clone, use);

// POST /api/triggers/preview: a draft's matches in a watched clone, as a dry run.
const triggerPreviewRoute = (
  app: FastifyInstance,
  version: string,
  lists: ReturnType<typeof watchLists>,
  run: ReturnType<typeof triggerRunner>,
): void => {
  const { answer } = replies(version);
  const inWatched = triggerInClone(run);
  const route = cloneWrite(BODIES.triggerPreviewBody, BODIES.triggerPreview);
  app
    .withTypeProvider<ZodTypeProvider>()
    .post('/api/triggers/preview', route, async ({ query, body }, reply) =>
      answer(
        reply,
        await inWatched(lists.read, query.clone, { action: 'preview', name: 'preview' }, (e) =>
          triggersPreview(e, body),
        ),
      ),
    );
};

const triggerActionRoutes = (
  app: FastifyInstance,
  version: string,
  lists: ReturnType<typeof watchLists>,
  run: ReturnType<typeof triggerRunner>,
): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const inWatched = triggerInClone(run);
  routes.get('/api/triggers/events', cloneRead(BODIES.triggerEvents), async ({ query }, reply) =>
    answer(reply, maskUserEvents(query.clone, await run(lists.read, query.clone, triggersEvents))),
  );
  routes.post('/api/triggers/:name/test', triggerNamed(BODIES.triggerTest), async ({ params, query }, reply) =>
    answer(
      reply,
      await inWatched(lists.read, query.clone, { action: 'test', name: params.name }, (e) =>
        triggerTest(e, params.name),
      ),
    ),
  );
  routes.post('/api/triggers/:name/run', triggerNamed(BODIES.triggerRun), async ({ params, query }, reply) =>
    answer(
      reply,
      await inWatched(lists.write, query.clone, { action: 'run', name: params.name }, (e) =>
        triggerRun(e, params.name),
      ),
    ),
  );
};

// POST /api/triggers/:name/{enable,disable}.
const triggerToggleRoutes = (
  app: FastifyInstance,
  version: string,
  lists: ReturnType<typeof watchLists>,
  write: ReturnType<typeof triggerRunner>,
): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const on = triggerNamedWrite(BODIES.triggerToggle, BODIES.triggerEnabled);
  const off = triggerNamedWrite(BODIES.triggerToggle, BODIES.triggerDisabled);
  routes.post('/api/triggers/:name/enable', on, async ({ params, query, body }, reply) =>
    answer(
      reply,
      await write(
        lists.write,
        query.clone,
        (e) => triggerEnable(e, params.name, body.scope),
        triggerKey(params.name, body.scope, '.enabled'),
      ),
    ),
  );
  routes.post('/api/triggers/:name/disable', off, async ({ params, query, body }, reply) =>
    answer(
      reply,
      await write(
        lists.write,
        query.clone,
        (e) => triggerDisable(e, params.name, body.scope),
        triggerKey(params.name, body.scope, '.enabled'),
      ),
    ),
  );
};

// The routes that write a trigger run one after another: a save reads the whole entry and writes it back.
const triggerWriteRoutes = (
  app: FastifyInstance,
  machine: Machine,
  lists: ReturnType<typeof watchLists>,
  run: ReturnType<typeof triggerRunner>,
): void => {
  const { answer } = replies(machine.version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const serialize = createSerializer();
  const write: ReturnType<typeof triggerRunner> = (...args) => serialize(() => run(...args));
  const put = triggerNamedWrite(BODIES.triggerPut, BODIES.triggerList);
  const remove = triggerNamedWrite(BODIES.triggerToggle, BODIES.triggerRemoved);
  triggerToggleRoutes(app, machine.version, lists, write);
  routes.put('/api/triggers/:name', put, async ({ params, query, body }, reply) =>
    answer(
      reply,
      maskUserList(
        query.clone,
        await write(
          lists.write,
          query.clone,
          (e) => triggerPut(e, machine.config, params.name, body),
          triggerKey(params.name, body.scope),
        ),
      ),
    ),
  );
  routes.post('/api/triggers/:name/remove', remove, async ({ params, query, body }, reply) =>
    answer(
      reply,
      await write(
        lists.write,
        query.clone,
        (e) => triggerRemove(e, params.name, body.scope),
        triggerKey(params.name, body.scope),
      ),
    ),
  );
};

// GET /api/triggers and /api/triggers/events, POST /api/triggers/preview and /api/triggers/:name/{enable,disable,remove,test,run},
// PUT /api/triggers/:name.
export const triggerRoutes = (app: FastifyInstance, machine: Machine, lists: ReturnType<typeof watchLists>): void => {
  const { answer } = replies(machine.version);
  const run = triggerRunner(machine);
  app
    .withTypeProvider<ZodTypeProvider>()
    .get('/api/triggers', cloneRead(BODIES.triggerList), async ({ query }, reply) =>
      answer(reply, maskUserList(query.clone, await run(lists.read, query.clone, triggersList))),
    );
  triggerWriteRoutes(app, machine, lists, run);
  triggerActionRoutes(app, machine.version, lists, run);
  triggerPreviewRoute(app, machine.version, lists, run);
};
