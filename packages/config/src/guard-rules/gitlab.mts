// The guard's rules for GitLab.
export const gitlab = {
  'gitlab-merge': { kind: 'pattern' },
  'gitlab-release': { kind: 'pattern', action: 'release' },
  'gitlab-dispatch': { kind: 'pattern', action: 'dispatch' },
  'gitlab-admin': { kind: 'pattern' },
  'gitlab-token': { kind: 'pattern' },
  'gitlab-removal': { kind: 'check', action: 'removals' },
  'gitlab-body': { kind: 'check', action: 'removals' },
  'gitlab-owner-label': { kind: 'check' },
  'gitlab-unread': { kind: 'check' },
} as const;
