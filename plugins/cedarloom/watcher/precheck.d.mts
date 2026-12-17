// Types of the precheck.mjs exports that TypeScript sources import.
export function validLogin(login: unknown): login is string;
export function authorLogin(login: string | null | undefined): string;
export function writers(permission: (login: string) => string): (login: string | undefined) => boolean;
export function trusts(policy: { trustedAuthors?: string[] }, writes: (login: string | undefined) => boolean): (post: { author: string | null; association: string }) => boolean;
