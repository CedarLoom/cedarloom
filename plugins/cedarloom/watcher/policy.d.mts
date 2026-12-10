// Types of the policy.mjs exports that TypeScript sources import.
export const OWNER_ONLY: string[];
export const OWNER_ONLY_NAMES: string[];
export const RATE_LIMIT: RegExp;
export function escaped(text: string, to?: string | ((c: string) => string)): string;
export function repoOf(url: string, env?: Record<string, string | undefined>): string;
