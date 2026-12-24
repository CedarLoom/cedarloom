// The guard's rules for GitHub.
export const github = {
  'github-merge': { kind: 'both' },
  'github-release': { kind: 'both', action: 'release' },
  'github-dispatch': { kind: 'check', action: 'dispatch' },
  'github-admin': { kind: 'both' },
  'github-token': { kind: 'both' },
  'github-removal': { kind: 'check', action: 'removals' },
  'github-body': { kind: 'check', action: 'removals' },
  'github-owner-label': { kind: 'check' },
  'github-ready': { kind: 'check', action: 'ready' },
} as const;
