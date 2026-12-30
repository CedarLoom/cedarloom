// The guard's rules that hold for every program, provider and tool.
export const general = {
  'shell-budget': { kind: 'check', locked: true },
  'shell-unread': { kind: 'check' },
  'api-path-unread': { kind: 'check' },
  'graphql-unread': { kind: 'check' },
  'comment-unmarked': { kind: 'check' },
  'outside-line': { kind: 'check' },
  'guard-error': { kind: 'check', locked: true },
  'guard-files': { kind: 'both', locked: true },
  'guard-switch': { kind: 'check', locked: true },
  'guard-path': { kind: 'check', locked: true },
  'guard-shell': { kind: 'check', locked: true },
  'owner-files': { kind: 'both' },
  'opencode-api': { kind: 'check' },
  'copilot-workflow': { kind: 'check' },
  'antigravity-workflow': { kind: 'check' },
  'mcp-unclassified': { kind: 'check', answer: 'allow' },
} as const;
