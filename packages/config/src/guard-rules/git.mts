// The guard's rules for git.
export const git = {
  'git-alias-unread': { kind: 'check' },
  'git-credentials': { kind: 'pattern' },
  'git-tag-push': { kind: 'check', action: 'release' },
  // A push that may hold a tag, where the guard cannot tell (packages/guard/src/git-push.mts): it passes as a release does.
  'git-push-unread': { kind: 'check', action: 'release' },
  'git-push-elsewhere': { kind: 'check' },
} as const;
