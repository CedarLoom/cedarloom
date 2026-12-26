import { z } from 'zod';
import { ProjectBranchRules } from './contract/project-branch-rules.ts';

export { ProjectBranchRules };

const { branchRules } = ProjectBranchRules.shape;
export type BranchRule = z.infer<typeof ProjectBranchRules>['branchRules']['rules'][number];

/** The rules a branch may have, each a row whether it was read or not. */
export const BRANCH_RULES = branchRules.shape.rules.element.shape.name.options;

/** The branch rules of a repository as last read from its host, with the time of that read; null until the first. */
export const BranchRulesRead = z.strictObject({
  read: branchRules.extend({ at: z.iso.datetime() }).nullable(),
});
export type BranchRulesRead = z.infer<typeof BranchRulesRead>;
