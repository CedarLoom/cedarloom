// Types of the merge.mjs exports that TypeScript sources import.
import type { RepositoryLinks } from '../providers/repository/contract.mts';
export type Check = { name?: string; workflowName?: string; context?: string; status?: string; conclusion?: string | null; state?: string; startedAt?: string; completedAt?: string; detailsUrl?: string };
export const FAILED: string[];
export function checkStates(rollup: Check[] | null | undefined): { name: string; state: 'green' | 'red' | 'pending'; conclusion: string }[];
export function ownChecks(rollup: Check[] | null | undefined, repo: string, headOf: (run: number) => string | null, links: RepositoryLinks): Check[];
