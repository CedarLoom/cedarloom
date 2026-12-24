// The guard's rules for Gitea and Forgejo.
export const gitea = {
  'gitea-merge': { kind: 'both' },
  'gitea-release': { kind: 'both', action: 'release' },
  'gitea-dispatch': { kind: 'pattern', action: 'dispatch' },
  'gitea-admin': { kind: 'both' },
  'gitea-token': { kind: 'both' },
  'gitea-removal': { kind: 'both', action: 'removals' },
  'gitea-body': { kind: 'check', action: 'removals' },
  'gitea-owner-label': { kind: 'check' },
} as const;
