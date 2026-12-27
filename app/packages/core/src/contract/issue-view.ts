import { z } from 'zod';

/** `cedarloom issue view <ref> --json`: the parts of an issue the app shows, its text and what blocks it. */
export const IssueView = z.object({
  body: z.string(),
  blockers: z.array(z.object({ repo: z.string(), number: z.int().positive(), state: z.string() })),
});

export type IssueView = z.infer<typeof IssueView>;

export const readers = [IssueView];
