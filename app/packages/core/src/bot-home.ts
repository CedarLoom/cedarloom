import { z } from 'zod';
import { Loosening } from './permission-loosening.ts';
import { PlanPreview } from './plan.ts';
import { RunId } from './run.ts';

/** The name of an agent home, `~/.orca/bots/<name>/`; no setting widens it. */
export const AgentName = z.string().regex(/^cl-[a-z0-9-]+$/);

/** A snapshot of an agent home, named by the UTC time it was taken, with "-" for ":" and ".". */
export const SnapshotId = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/);

/**
 * The --json result of bots install, snapshot, restore and undo: the plan for the agent home, with paths relative to the
 * account's home folder, how it loosens the home's permissions, and the run once applied.
 */
export const BotHomeRun = z.strictObject({
  name: AgentName,
  action: z.enum(['install', 'snapshot', 'restore', 'undo']),
  /** The snapshot a snapshot run writes or a restore reads; null for install and undo. */
  snapshot: SnapshotId.nullable(),
  plan: PlanPreview,
  loosening: z.array(Loosening),
  applied: z.boolean(),
  /** The run's id once it is recorded, also when it failed. */
  run: RunId.nullable(),
});
export type BotHomeRun = z.infer<typeof BotHomeRun>;
