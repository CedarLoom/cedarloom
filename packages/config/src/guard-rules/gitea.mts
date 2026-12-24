// The guard's rules for Gitea and Forgejo.
export const gitea = {
  'gitea-merge': { kind: 'pattern' },
  'gitea-release': { kind: 'pattern', action: 'release' },
  'gitea-dispatch': { kind: 'pattern', action: 'dispatch' },
  'gitea-admin': { kind: 'pattern' },
  'gitea-token': { kind: 'pattern' },
  'gitea-removal': { kind: 'pattern', action: 'removals' },
  'gitea-body': { kind: 'check', action: 'removals' },
  'gitea-owner-label': { kind: 'check' },
} as const;
