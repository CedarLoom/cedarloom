import { z } from 'zod';

// The --json results of bots plan, inbox and runs state: read-only views of a project for scripts and integrations.

const Repository = z.string().regex(/^[\w.-]+\/[\w.-]+$/);

/** The Orca bots a project plans, each with its model map task's model and effort. */
export const BotsPlan = z.strictObject({
  project: z.string(),
  /** The fetched default-branch commit read; without a cedarloom.json there it plans no bot. */
  commit: z.string(),
  policyFile: z.boolean(),
  bots: z.array(
    z.strictObject({
      name: z.string().startsWith('cl-'),
      role: z.enum(['project', 'builder', 'reviewer', 'planner', 'maintain']),
      model: z.string(),
      effort: z.string(),
      /** Orca already has the bot. */
      present: z.boolean(),
    }),
  ),
});
export type BotsPlan = z.infer<typeof BotsPlan>;

const Issue = z.strictObject({
  repository: Repository,
  number: z.number().int().positive(),
  title: z.string(),
  url: z.string(),
});

/** One option of an owner question, by the letter an answer names. */
export const ApprovalOption = z.strictObject({
  id: z.string().regex(/^[a-z]$/),
  text: z.string(),
  impact: z.string(),
  tradeOff: z.string(),
  recommended: z.boolean(),
});
export type ApprovalOption = z.infer<typeof ApprovalOption>;

/** The open owner questions: each body in the approval layout, or as its raw text where it does not parse. */
export const Inbox = z.strictObject({
  entries: z.array(
    z.discriminatedUnion('kind', [
      Issue.extend({ kind: z.literal('approval'), what: z.string(), options: z.array(ApprovalOption).min(1) }),
      Issue.extend({ kind: z.literal('text'), text: z.string() }),
    ]),
  ),
});
export type Inbox = z.infer<typeof Inbox>;

export const Priority = z.enum(['urgent', 'high', 'medium', 'low']);
export type Priority = z.infer<typeof Priority>;

/** Per project: its ready issues in pick order, its open pull requests and whether its default branch is red. */
export const RunsState = z.strictObject({
  projects: z.array(
    z.strictObject({
      repository: Repository,
      defaultBranch: z.string(),
      defaultBranchRed: z.boolean(),
      ready: z.array(Issue.omit({ repository: true }).extend({ priority: Priority.nullable() })),
      pullRequests: z.array(
        Issue.omit({ repository: true }).extend({
          draft: z.boolean(),
          checks: z.enum(['passing', 'failing', 'pending', 'none']),
          review: z.enum(['approved', 'changes-requested', 'review-required', 'none']),
        }),
      ),
    }),
  ),
});
export type RunsState = z.infer<typeof RunsState>;
