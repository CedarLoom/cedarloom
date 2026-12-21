import { Refusal, RepoName } from '@cedarloom/core';
import { z } from 'zod';

// Named components of the OpenAPI document, so the client generated from it names its types.
const BODIES = {
  refusal: Refusal.meta({ id: 'Refusal' }),
};

/** Every error body is a Refusal: the guard and the error handler can answer any route with one. */
export const ERRORS = { '4xx': BODIES.refusal, '5xx': BODIES.refusal } as const;
const Clone = RepoName.meta({
  description: 'The watched repository whose clone the request acts on, from GET /api/watcher/repos.',
});
/** A config request's watched repository; without one it acts on the user config alone. */
export const CloneQuery = z.strictObject({ clone: Clone.optional() });
