import { z } from 'zod';
import { Finding, Refusal } from './finding.ts';
import { Hash, PlanPreview } from './plan.ts';
import { ChangeId, ChangeSummary } from './change.ts';
import { RepoName } from './cedarloom.ts';

/** The checks of this installation; the findings carry the details of each failed check. */
export const DoctorReport = z.strictObject({
  checks: z.array(
    z.strictObject({
      id: z.enum(['node', 'project']),
      status: z.enum(['pass', 'warn', 'fail']),
    }),
  ),
});
export type DoctorReport = z.infer<typeof DoctorReport>;

// The bodies of the local server's routes.
export const DoctorResult = DoctorReport.extend({ findings: z.array(Finding) });
/** The project's changes, and the GitHub repository of its folder's origin, which they belong to; null without one. */
export const ChangeList = z.strictObject({ changes: z.array(ChangeSummary), repo: RepoName.nullable() });

/**
 * Each step of a change in plan order: the unified diff from the text it found to the text it wrote, or why none shows:
 * a credentials file, a step that wrote nothing, a text neither the project nor the store still holds, or a diff too
 * large to build.
 */
export const ChangeDiff = z.strictObject({
  steps: z.array(
    z.union([
      z.strictObject({ path: z.string(), diff: z.string() }),
      z.strictObject({ path: z.string(), withheld: z.enum(['credentials', 'unwritten', 'missing', 'oversized']) }),
    ]),
  ),
});
export type ChangeDiff = z.infer<typeof ChangeDiff>;

/**
 * The undo plan of a change, or the undo refusals that stop it; the keys are always present. findings: what a recovery
 * reported, which only an apply runs.
 */
export const UndoPreview = z.strictObject({
  planHash: Hash.nullable(),
  plan: PlanPreview.nullable(),
  refusals: z.array(Refusal),
  findings: z.array(Finding),
});

/** The hash of the undo plan the client showed: only that plan applies. */
export const UndoApply = z.strictObject({ planHash: Hash });
/** The recorded undo change, and what the recovery before it reported. */
export const UndoApplied = z.strictObject({ change: ChangeSummary, findings: z.array(Finding) });
export type UndoApplied = z.infer<typeof UndoApplied>;
/** What a recovery of the interrupted changes reported: each step it settled, and each it could not settle yet. */
export const Settled = z.strictObject({ findings: z.array(Finding) });
/** A refused or failed apply; change: the change it recorded, whose earlier steps may have written. */
export const ApplyRefusal = Refusal.extend({ change: ChangeId.optional() });
export type ApplyRefusal = z.infer<typeof ApplyRefusal>;
