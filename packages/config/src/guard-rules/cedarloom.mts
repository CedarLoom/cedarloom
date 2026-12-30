// The guard's rules for the cedarloom command.
export const cedarloom = {
  'cedarloom-merge': { kind: 'check' },
  'guard-settings': { kind: 'pattern', locked: true },
  'cedarloom-app': { kind: 'pattern', locked: true },
  'cedarloom-owner-settings': { kind: 'check' },
  'cedarloom-config-edit': { kind: 'check', action: 'configEdits' },
  'cedarloom-model': { kind: 'check' },
  'cedarloom-tell': { kind: 'check' },
  'cedarloom-retry': { kind: 'pattern' },
  'cedarloom-try': { kind: 'pattern' },
  'cedarloom-ext-approve': { kind: 'pattern' },
  'cedarloom-ext-run': { kind: 'check' },
  'agent-sign-in': { kind: 'pattern' },
  'cedarloom-ready': { kind: 'check', action: 'ready' },
  'cedarloom-owner-label': { kind: 'check' },
  'cedarloom-host-call': { kind: 'check' },
  'cedarloom-plan-unread': { kind: 'check' },
} as const;
