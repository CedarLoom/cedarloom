// Whose text the watcher trusts (docs/watcher/follow-ups.md#trusted-text): the repository owner, a trustedAuthors login, or a member or collaborator with write access.

// MEMBER is any member of the owning organization and COLLABORATOR any invited collaborator: either may have only the Read role, so each counts only with write access.
const ASSOCIATED = ['MEMBER', 'COLLABORATOR'];

// Safe author identifier: a plain or dotted username (GitHub, GitLab, Gitea, Jira) or an email-shaped identifier (Linear, Jira Cloud, Azure DevOps).
// Rejects empty strings, leading `-` or `.`, trailing `.`, consecutive dots (`..`), whitespace, slashes, backslashes, `?`, `#`, `%`, brackets, and non-ASCII or control/format characters.
const USERNAME = /^[A-Za-z0-9_][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*$/;
const EMAIL = /^[A-Za-z0-9_][A-Za-z0-9_+-]*(?:\.[A-Za-z0-9_+-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/;
const MAX_LOGIN_LENGTH = 256;

export const validLogin = (login: unknown): login is string => typeof login === 'string' && login.length <= MAX_LOGIN_LENGTH && (USERNAME.test(login) || EMAIL.test(login));

// writes(login): true when the login has write access, as the REST API's legacy permission (maintain reads as write) that permission(login) gives or throws on; a failed lookup throws, so nobody counts on a guess.
export const writers = (permission: (login: string) => string): ((login: string | undefined) => boolean) => {
  const known = new Map<string, boolean>();
  return (login) => {
    if (!validLogin(login)) return false;
    const cached = known.get(login);
    if (cached !== undefined) return cached;
    const writes = ['admin', 'write'].includes(permission(login));
    known.set(login, writes);
    return writes;
  };
};

// Canonical lower-case author login, turning a GitHub App's app/<slug> into <slug>[bot]; empty for a missing or deleted account.
export const authorLogin = (login: string | null | undefined): string => (login ?? '').replace(/^app\/(.+)$/i, '$1[bot]').toLowerCase();

// The trust decision for a post (providers/tracker/issues-contract.mts Post: an issue's body or a comment): its author is the repository owner, a trustedAuthors login, or a member or collaborator with write access.
export const trusts = (policy: { trustedAuthors?: string[] }, writes: (login: string | undefined) => boolean): ((post: { author: string | null; association: string }) => boolean) => {
  const trusted = new Set((policy.trustedAuthors ?? []).map(authorLogin).filter(Boolean));
  return (p) => {
    const author = authorLogin(p.author);
    return p.association === 'OWNER' || (author !== '' && trusted.has(author)) || (ASSOCIATED.includes(p.association) && writes(p.author ?? undefined));
  };
};
