import { z } from 'zod';
import { RepoName, WorkMode } from './watcher-control.ts';

/** What `cedarloom watch plan --json` prints: what watching a repository or an owner would bring; it wrote nothing. */
export const WatchPlan = z.object({
  target: z.string(),
  path: z.string().nullable(),
  watched: z.boolean(),
  workMode: WorkMode.nullable(),
  repos: z.array(z.string()),
  leftOut: z.array(z.object({ repo: z.string(), why: z.enum(['archived', 'fork', 'excluded', 'readonly']) })),
  ownModes: z.array(z.object({ repo: z.string(), workMode: WorkMode })),
  labels: z.array(z.object({ repo: z.string(), names: z.array(z.string()) })),
  unread: z.array(z.string()),
});
export type WatchPlan = z.infer<typeof WatchPlan>;

// An owner or a repository; never an option of the command line.
const Target = z.string().regex(/^[A-Za-z0-9_.][A-Za-z0-9_.-]*(\/[A-Za-z0-9_.-]+)*$/);
// As the plan gives it: an absolute path, so no `~`, which `cedarloom watch add` takes for a folder's name.
const Folder = z
  .string()
  .max(4096)
  .regex(/^(\/|[A-Za-z]:[\\/])/);

/** What to plan: a repository or an owner by `name`, or the repository of `folder`; without both, the start folder. */
export const ProjectPlanQuery = z.strictObject({
  folder: z.string().max(4096).optional(),
  // Never an option of the command line.
  name: z.string().max(300).regex(/^[^-]/).optional(),
});

/** Adds a project or an owner, removes one, puts a removed one back, or sets the folder of one. */
export const ProjectChange = z.discriminatedUnion('change', [
  z.strictObject({
    change: z.literal('add'),
    target: Target,
    path: Folder.nullable(),
    workMode: z.enum(['off', 'maintain', 'active']),
  }),
  z.strictObject({ change: z.literal('remove'), target: Target }),
  z.strictObject({ change: z.literal('restore'), target: Target }),
  z.strictObject({ change: z.literal('folder'), target: RepoName, path: Folder }),
]);
export type ProjectChange = z.infer<typeof ProjectChange>;
