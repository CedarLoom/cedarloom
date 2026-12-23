// The guard's rules for Linear.
export const linear = {
  'linear-admin': { kind: 'pattern' },
  'linear-removal': { kind: 'pattern', action: 'removals' },
  'linear-body': { kind: 'pattern', action: 'removals' },
  'linear-owner-label': { kind: 'pattern' },
} as const;
