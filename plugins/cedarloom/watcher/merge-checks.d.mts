// Types of the merge-checks.mjs exports that TypeScript sources import.
export function ownerOnly(policy: { merge: { ownerOnlyPaths: string[]; ownerOnlyNames: string[] } }, files: string[], tree: [string, () => string][]): string[];
export function unsafe(files: string[]): string[];
export function isManifest(path: string): boolean;
export function linkedManifests(files: string[], tree: [string, () => string][]): string[];
export function manifestChanges(files: { path: string; previousPath: string | null; status: string }[], read: (path: string) => { base: string | null; head: string | null }): string[];
export function addedDependencies(files: { path: string; previousPath: string | null; status: string }[], read: (path: string) => { base: string | null; head: string | null }): string[];
