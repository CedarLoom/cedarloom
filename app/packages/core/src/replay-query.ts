import { z } from 'zod';
import { RepoName } from './watcher-control.ts';

/**
 * A replay of the decisions of the last 30 days: the level, one of cedarloom's or by the name of the user's own, and the one
 * repository it is set for, none for the top level.
 */
export const ReplayQuery = z.strictObject({
  as: z.string().regex(/^[a-z][A-Za-z0-9-]{0,31}$/),
  repo: RepoName.optional(),
});
export type ReplayQuery = z.infer<typeof ReplayQuery>;
