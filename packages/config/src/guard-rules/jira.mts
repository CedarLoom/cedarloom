// The guard's rules for Jira.
export const jira = {
  'jira-admin': { kind: 'pattern' },
  'jira-token': { kind: 'check' },
  'jira-removal': { kind: 'check', action: 'removals' },
  'jira-body': { kind: 'check', action: 'removals' },
  'jira-owner-label': { kind: 'check' },
} as const;
