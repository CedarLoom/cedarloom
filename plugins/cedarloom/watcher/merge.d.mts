// Types of the merge.mjs exports that TypeScript sources import.
import type { Check, CiRun } from '../providers/repository/contract.mts';
export const FAILED: string[];
export function checkStates(checks: Check[]): { name: string; state: 'green' | 'red' | 'pending'; conclusion: string }[];
export function checkKey(check: Check): string;
export function ownChecks(checks: Check[], repo: string, headOf: (run: number) => string | null): Check[];
export function superseded(checks: Check[], runs: CiRun[], repo: string): Check[];
