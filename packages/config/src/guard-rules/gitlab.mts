// The guard's rules for GitLab.
export const gitlab = {
  'gitlab-merge': { kind: 'both' },
  'gitlab-release': { kind: 'both', action: 'release' },
  'gitlab-dispatch': { kind: 'both', action: 'dispatch' },
  'gitlab-admin': { kind: 'both' },
  'gitlab-token': { kind: 'both' },
  'gitlab-removal': { kind: 'check', action: 'removals' },
  'gitlab-body': { kind: 'check', action: 'removals' },
  'gitlab-owner-label': { kind: 'check' },
  'gitlab-unread': { kind: 'check' },
} as const;
