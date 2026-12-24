// The guard's rules for Linear.
export const linear = {
  'linear-admin': { kind: 'both' },
  'linear-removal': { kind: 'both', action: 'removals' },
  'linear-body': { kind: 'check', action: 'removals' },
  'linear-owner-label': { kind: 'both' },
} as const;
