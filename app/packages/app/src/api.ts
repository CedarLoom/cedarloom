import { DoctorResult, Refusal, RepoName } from '@cedarloom/core';
import { type DoctorRequest, doctor } from '@cedarloom/use-cases';
import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

/** What the API routes act on: the inputs of the doctor checks. */
export type Project = DoctorRequest;

// Named components of the OpenAPI document, so the client generated from it names its types.
const BODIES = {
  doctor: DoctorResult.meta({ id: 'DoctorResult' }),
  refusal: Refusal.meta({ id: 'Refusal' }),
};

/** Every error body is a Refusal: the guard and the error handler can answer any route with one. */
export const ERRORS = { '4xx': BODIES.refusal, '5xx': BODIES.refusal } as const;
const Clone = RepoName.meta({
  description: 'The watched repository whose clone the request acts on, from GET /api/watcher/repos.',
});
/** A config request's watched repository; without one it acts on the user config alone. */
export const CloneQuery = z.strictObject({ clone: Clone.optional() });

/** GET /api/doctor: the checks of this installation. */
export const apiRoutes = (app: FastifyInstance, project: Project): void => {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  routes.get('/api/doctor', { schema: { response: { 200: BODIES.doctor, ...ERRORS } } }, async () => {
    const { report, findings } = doctor(project);
    return { ...report, findings };
  });
};
