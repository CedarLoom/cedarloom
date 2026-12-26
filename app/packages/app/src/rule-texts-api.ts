import { ownRuleText, ruleTexts } from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { replies } from './replies.ts';
import { inClone, type Machine, type watchLists } from './route-context.ts';
import { BODIES } from './route-schema.ts';
import { cloneRead, cloneWrite } from './settings-api.ts';

// GET /api/rule-texts: the rule texts a session gets. POST /api/rule-texts/open: opens an own one in its default program; the request
// names which, and the config its file. Both in the clone of the watched repository the query names, or in the home folder without one.
export const ruleTextRoutes = (app: FastifyInstance, machine: Machine, lists: ReturnType<typeof watchLists>): void => {
  const { answer } = replies(machine.version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/rule-texts', cloneRead(BODIES.ruleTexts), async ({ query }, reply) =>
    answer(reply, await inClone(machine, lists.read, query.clone, ruleTexts)),
  );
  routes.post(
    '/api/rule-texts/open',
    cloneWrite(BODIES.ownRuleText, BODIES.ownRuleText),
    async ({ query, body }, reply) => {
      const file = await inClone(machine, lists.read, query.clone, (exec) => ownRuleText(exec, body));
      if (!file.ok) return answer(reply, file);
      if (await machine.open(file.value)) return answer(reply, { ok: true, value: body });
      return answer(reply, { ok: false, refusal: { code: 'rule-text.unopened', params: { file: file.value } } });
    },
  );
};
