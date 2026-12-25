import { type Exec, guardList, guardTest, type Opened } from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { replies } from './replies.ts';
import { cloneRoot, type Machine, type watchLists } from './route-context.ts';
import { BODIES } from './route-schema.ts';
import { cloneRead, cloneWrite } from './settings-api.ts';

// GET /api/guard: the guard's rules and its lock. POST /api/guard/test: what the guard answers for a command or a path. Both read
// only, in the clone of the watched repository `clone` names, or in the home folder without one.
export const guardRulesRoutes = (
  app: FastifyInstance,
  machine: Machine,
  lists: ReturnType<typeof watchLists>,
): void => {
  const { answer } = replies(machine.version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const inFolder = async <T>(
    clone: string | undefined,
    use: (exec: Exec) => Promise<Opened<T>>,
  ): Promise<Opened<T>> => {
    if (clone === undefined) return use(machine.exec);
    const root = await cloneRoot(lists.read, clone);
    return root.ok ? use(machine.execIn(root.value)) : root;
  };
  routes.get('/api/guard', cloneRead(BODIES.guardList), async ({ query }, reply) =>
    answer(reply, await inFolder(query.clone, guardList)),
  );
  routes.post('/api/guard/test', cloneWrite(BODIES.guardTest, BODIES.guardAnswer), async ({ query, body }, reply) => {
    // The page cancels a test once another text is asked for: its command stops with it.
    const left = new AbortController();
    reply.raw.once('close', () => left.abort());
    return answer(reply, await inFolder(query.clone, (exec) => guardTest(exec, body, left.signal)));
  });
};
