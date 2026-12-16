// Whose text the watcher trusts (docs/watcher/follow-ups.md#trusted-text): the repository owner, a trustedAuthors login, or a member or collaborator with write access.

// MEMBER is any member of the owning organization and COLLABORATOR any invited collaborator: either may have only the Read role, so each counts only with write access.
const ASSOCIATED = ['MEMBER', 'COLLABORATOR'];

// writes(login): true when the login has write access, as the REST API's legacy permission (maintain reads as write) that permission(login) gives or throws on; a failed lookup throws, so nobody counts on a guess.
export const writers = (permission) => {
  const known = new Map();
  return (login) => {
    if (typeof login !== 'string' || !/^[A-Za-z0-9_-]+$/.test(login)) return false;
    if (!known.has(login)) known.set(login, ['admin', 'write'].includes(permission(login)));
    return known.get(login);
  };
};

// The trust decision for a post (providers/issues/contract.mts Post: an issue's body or a comment): its author is the repository owner, a trustedAuthors login, or a member or collaborator with write access.
export const trusts = (policy, writes) => {
  const trusted = new Set(policy.trustedAuthors ?? []);
  return (p) => p.association === 'OWNER' || (p.author !== null && trusted.has(p.author)) || (ASSOCIATED.includes(p.association) && writes(p.author ?? undefined));
};
