// The guard's rules for Azure DevOps.
export const azure = {
  'azure-merge': { kind: 'check' },
  'azure-release': { kind: 'both', action: 'release' },
  'azure-dispatch': { kind: 'both', action: 'dispatch' },
  'azure-admin': { kind: 'both' },
  'azure-token': { kind: 'both' },
  'azure-removal': { kind: 'check', action: 'removals' },
  'azure-body': { kind: 'check', action: 'removals' },
  'azure-owner-label': { kind: 'check' },
  'azure-unread': { kind: 'check' },
} as const;
