// The guard's rules for GitHub.
export const github = {
  'github-merge': { kind: 'pattern' },
  'github-release': { kind: 'pattern', action: 'release' },
  'github-dispatch': { kind: 'check', action: 'dispatch' },
  'github-admin': { kind: 'pattern' },
  'github-token': { kind: 'pattern' },
  'github-removal': { kind: 'check', action: 'removals' },
  'github-body': { kind: 'check', action: 'removals' },
  'github-owner-label': { kind: 'check' },
  'github-ready': { kind: 'check', action: 'ready' },
} as const;
