import { type BranchRulesRead, RepoName } from '@cedarloom/core';
import { branchRules } from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ERRORS } from './api.ts';
import { replies } from './replies.ts';
import type { Machine } from './route-context.ts';
import { BODIES } from './route-schema.ts';

const InRepo = z.strictObject({ repo: RepoName });

// GET /api/branch-rules: the branch rules of a repository as last read, which asks no host. POST /api/branch-rules: reads them from
// its host now, for a button, as that takes many requests; a read that fails leaves the last one.
export const branchRulesRoutes = (app: FastifyInstance, { exec, version }: Machine): void => {
  const { answer } = replies(version);
  const routes = app.withTypeProvider<ZodTypeProvider>();
  // shortcut: kept until the app stops, as the host is asked again with one press; store it once a restart should keep it.
  const kept = new Map<string, BranchRulesRead>();
  const response = { 200: BODIES.branchRules, ...ERRORS };
  routes.get(
    '/api/branch-rules',
    { schema: { querystring: InRepo, response } },
    async ({ query: { repo } }) => kept.get(repo) ?? { read: null },
  );
  routes.post('/api/branch-rules', { schema: { body: InRepo, response } }, async ({ body: { repo } }, reply) => {
    const done = await branchRules(exec, repo);
    if (done.ok) kept.set(repo, done.value);
    return answer(reply, done);
  });
};
