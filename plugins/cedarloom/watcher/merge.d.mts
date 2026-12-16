// Types of the merge.mjs exports that TypeScript sources import.
import type { Check, RepositoryLinks } from '../providers/repository/contract.mts';
export const FAILED: string[];
export function checkStates(rollup: Check[] | null | undefined): { name: string; state: 'green' | 'red' | 'pending'; conclusion: string }[];
export function ownChecks(rollup: Check[] | null | undefined, repo: string, headOf: (run: number) => string | null, links: RepositoryLinks): Check[];
