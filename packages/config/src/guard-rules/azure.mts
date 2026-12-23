// The guard's rules for Azure DevOps.
export const azure = {
  'azure-merge': { kind: 'check' },
  'azure-release': { kind: 'pattern', action: 'release' },
  'azure-dispatch': { kind: 'pattern', action: 'dispatch' },
  'azure-admin': { kind: 'pattern' },
  'azure-token': { kind: 'pattern' },
  'azure-removal': { kind: 'check', action: 'removals' },
  'azure-body': { kind: 'check', action: 'removals' },
  'azure-owner-label': { kind: 'check' },
  'azure-unread': { kind: 'check' },
} as const;
