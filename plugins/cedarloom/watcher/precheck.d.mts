// Types of the precheck.mjs exports that TypeScript sources import.
export function writers(permission: (login: string) => string): (login: string | undefined) => boolean;
export function trusts(policy: { trustedAuthors?: string[] }, writes: (login: string | undefined) => boolean): (item: { author_association?: string; user?: { login?: string } | null }) => boolean;
