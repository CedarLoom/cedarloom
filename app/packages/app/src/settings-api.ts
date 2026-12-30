import { needsRepo, type SettingScope } from '@cedarloom/core';
import {
  agentSetup,
  featureStates,
  featureSwitch,
  changeRoots,
  rootOf,
  settingOverrides,
  settingSet,
  settingsRead,
  sharedFile,
  type Exec,
  type KeptSchema,
  type Opened,
  type WatchedClones,
} from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { CloneQuery, ERRORS } from './api.ts';
import type { Remembered } from './last-answer.ts';
import { replies } from './replies.ts';
import { type Machine, watchLists, type Listed, cloneRoot, inClone } from './route-context.ts';
import { BODIES, read } from './route-schema.ts';

/** A config write's key and scope, which without a watched repository is one that needs none. */
export interface Written {
  key: string;
  scope: SettingScope;
}

/** Runs a config read, or the write `written`, in a watched repository's clone, or in the home folder without one. */
type InClone = <T extends { repo: string | null }>(
  clone: string | undefined,
  use: (exec: Exec) => Promise<Opened<T>>,
  written?: Written,
) => Promise<Opened<T>>;

export const userOnlyRefusal = (written: Written | undefined): Opened<never> | null =>
  written !== undefined && needsRepo(written.scope)
    ? {
        ok: false,
        refusal: {
          code: 'config.scope',
          params: { key: written.key, scope: written.scope, reason: 'no_repo', layer: null },
        },
      }
    : null;

// Without a watched repository only the user scope applies, even where the home folder is itself a repository.
const userOnly = async <T extends { repo: string | null }>(
  run: () => Promise<Opened<T>>,
  written: Written | undefined,
): Promise<Opened<T>> => {
  const denied = userOnlyRefusal(written);
  if (denied !== null) return denied;
  const done = await run();
  return done.ok ? { ok: true, value: { ...done.value, repo: null } } : done;
};

/**
 * The config routes' commands: in the clone of the watched repository `clone` names, from the watch list in memory for a
 * read and read now for a write; in the home folder without one, where only the user scope applies.
 */
export const inClones = (machine: Machine, lists: ReturnType<typeof watchLists>): { read: InClone; write: InClone } => {
  const inFolder =
    (listed: Listed): InClone =>
    async (clone, use, written) => {
      if (clone === undefined) return userOnly(() => use(machine.exec), written);
      const root = await cloneRoot(listed, clone);
      return root.ok ? use(machine.execIn(root.value)) : root;
    };
  return {
    read: inFolder(lists.read),
    write: inFolder(lists.write),
  };
};

export const cloneRead = <T extends z.ZodType>(body: T) => ({
  schema: { querystring: CloneQuery, response: { 200: body, ...ERRORS } },
});
export const cloneWrite = <B extends z.ZodType, T extends z.ZodType>(body: B, answered: T) => ({
  schema: { querystring: CloneQuery, body, response: { 200: answered, ...ERRORS } },
});

// GET /api/agents: what each model role runs.
export const agentRoutes = (app: FastifyInstance, { version }: Machine, clones: ReturnType<typeof inClones>): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/agents', cloneRead(BODIES.agents), async ({ query }, reply) =>
    answer(reply, await clones.read(query.clone, agentSetup)),
  );
};

// GET /api/features: each feature switch and its state. POST /api/features/switch: turns one on or off in a config scope.
export const featureRoutes = (
  app: FastifyInstance,
  { version }: Machine,
  clones: ReturnType<typeof inClones>,
): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/features', cloneRead(BODIES.features), async ({ query }, reply) =>
    answer(reply, await clones.read(query.clone, featureStates)),
  );
  // Only a feature config show lists or one of its parts, a scope of config set and true or false reach the command line.
  routes.post('/api/features/switch', cloneWrite(BODIES.switch, BODIES.switched), async ({ query, body }, reply) =>
    answer(
      reply,
      await clones.write(query.clone, (exec) => featureSwitch(exec, body), {
        key: body.part ?? `features.${body.feature}`,
        scope: body.scope,
      }),
    ),
  );
};

// GET /api/settings/file: what a clone committed of its cedarloom.json, and what its main branch holds.
export const sharedFileRoute = (app: FastifyInstance, machine: Machine, lists: ReturnType<typeof watchLists>): void => {
  const { answer } = replies(machine.version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  // Without a clone there is no file to tell of.
  routes.get('/api/settings/file', cloneRead(BODIES.sharedFile), async ({ query }, reply) =>
    answer(
      reply,
      query.clone === undefined
        ? { ok: true, value: { committed: null, merged: null } }
        : await inClone(machine, lists.read, query.clone, sharedFile),
    ),
  );
};

// GET /api/settings: cedarloom's config schema and each scope's settings. GET /api/settings/overrides: which watched projects and
// organizations set a key themselves. POST /api/settings: sets or removes one in a scope; one of
// `owners` or `repos` changes the watched repositories, which `stale` drops. An update of cedarloom drops the config schema kept for the writes.
export const settingsRoutes = (
  app: FastifyInstance,
  machine: Machine,
  {
    clones,
    repos,
    stale,
    reset,
  }: {
    clones: ReturnType<typeof inClones>;
    repos: Remembered<WatchedClones>;
    stale: () => void;
    reset: Remembered<unknown>['reset'][];
  },
): void => {
  const { config, version } = machine;
  const { answer } = replies(version);
  // A new one each time, so a read under way at the update leaves its schema in the old one.
  let kept: KeptSchema = {};
  reset.push(() => {
    kept = {};
  });
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/settings', cloneRead(BODIES.settings), async ({ query }, reply) =>
    answer(reply, await clones.read(query.clone, (exec) => settingsRead(exec, config, kept))),
  );
  routes.get('/api/settings/overrides', read(BODIES.overrides), async (_req, reply) => {
    const { answer: list } = await repos();
    if (!list.ok) return answer(reply, list);
    const names = list.value.repos.map(({ repo }) => repo);
    return answer(
      reply,
      await settingOverrides(machine.exec, config, { repos: names, roots: changeRoots(list.value.repos, rootOf) }),
    );
  });
  // Only a key the schema names as a field of the scope or an entry that fits its map, and a JSON value reach the command line.
  routes.post('/api/settings', cloneWrite(BODIES.set, BODIES.settings), async ({ query, body }, reply) => {
    const done = await clones.write(query.clone, (exec) => settingSet(exec, config, kept, body), {
      key: body.path.join('.'),
      scope: body.scope,
    });
    if (done.ok && ['owners', 'repos'].includes(body.path[0] ?? '')) stale();
    return answer(reply, done);
  });
};
