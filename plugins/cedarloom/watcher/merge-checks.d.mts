// Types of the merge-checks.mjs exports that TypeScript sources import.
export function ownerOnly(policy: { merge: { ownerOnlyPaths: string[]; ownerOnlyNames: string[] } }, files: string[], tree: [string, () => string][]): string[];
export function unsafe(files: string[]): string[];
