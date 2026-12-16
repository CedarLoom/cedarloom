import { expect, it } from 'vitest';
import { type Call, summarizeCalls } from './usage-calls.ts';

const sample: Call[] = [
  {
    repo: 'acme/site',
    kind: 'tool',
    name: 'Bash',
    agent: 'claude',
    count: 40,
    errors: 4,
    tokens: 120_000,
    sessions: 3,
    lastUsed: '2026-12-08T10:00:00.000Z',
  },
  {
    repo: 'acme/docs',
    kind: 'tool',
    name: 'Bash',
    agent: 'claude',
    count: 10,
    errors: 1,
    tokens: 30_000,
    sessions: 2,
    lastUsed: '2026-12-09T14:30:00.000Z',
  },
  {
    repo: 'acme/site',
    kind: 'tool',
    name: 'Read',
    agent: 'claude',
    count: 20,
    errors: 0,
    tokens: 500_000,
    sessions: 4,
    lastUsed: '2026-12-07T08:15:00.000Z',
  },
  {
    repo: 'acme/site',
    kind: 'skill',
    name: 'workflow',
    agent: 'claude',
    count: 3,
    errors: 0,
    tokens: 90_000,
    sessions: 2,
    lastUsed: '2026-12-09T12:00:00.000Z',
  },
];

it('usage calls columns: sums tokens, error rate, sessions and latest last use across repositories', () => {
  expect(summarizeCalls(sample, 'calls', 10)).toEqual([
    {
      key: JSON.stringify(['tool', 'Bash', 'claude']),
      kind: 'tool',
      name: 'Bash',
      agent: 'claude',
      count: 50,
      errors: 5,
      errorRate: 0.1,
      tokens: 150_000,
      sessions: 5,
      lastUsed: '2026-12-09T14:30:00.000Z',
    },
    {
      key: JSON.stringify(['tool', 'Read', 'claude']),
      kind: 'tool',
      name: 'Read',
      agent: 'claude',
      count: 20,
      errors: 0,
      errorRate: 0,
      tokens: 500_000,
      sessions: 4,
      lastUsed: '2026-12-07T08:15:00.000Z',
    },
    {
      key: JSON.stringify(['skill', 'workflow', 'claude']),
      kind: 'skill',
      name: 'workflow',
      agent: 'claude',
      count: 3,
      errors: 0,
      errorRate: 0,
      tokens: 90_000,
      sessions: 2,
      lastUsed: '2026-12-09T12:00:00.000Z',
    },
  ]);
});

it('usage calls sort: ranks each kind by calls or by tokens, keeping rows without tokens last', () => {
  const withUnknown: Call[] = [
    ...sample,
    { repo: 'acme/site', kind: 'tool', name: 'Grep', agent: 'claude', count: 100, errors: 0 },
  ];
  expect(
    summarizeCalls(withUnknown, 'calls', 10)
      .filter(({ kind }) => kind === 'tool')
      .map(({ name }) => name),
  ).toEqual(['Grep', 'Bash', 'Read']);
  expect(
    summarizeCalls(withUnknown, 'tokens', 10)
      .filter(({ kind }) => kind === 'tool')
      .map(({ name }) => name),
  ).toEqual(['Read', 'Bash', 'Grep']);
});

it('usage calls older report: renders calls, errors and error rate with null for absent fields', () => {
  const older: Call[] = [
    { repo: 'acme/site', kind: 'tool', name: 'Bash', agent: 'claude', count: 8, errors: 2 },
    { repo: null, kind: 'tool', name: 'Read', agent: 'codex', count: 2, errors: 0 },
  ];
  expect(summarizeCalls(older, 'calls', 10)).toEqual([
    {
      key: JSON.stringify(['tool', 'Bash', 'claude']),
      kind: 'tool',
      name: 'Bash',
      agent: 'claude',
      count: 8,
      errors: 2,
      errorRate: 0.25,
      tokens: null,
      sessions: null,
      lastUsed: null,
    },
    {
      key: JSON.stringify(['tool', 'Read', 'codex']),
      kind: 'tool',
      name: 'Read',
      agent: 'codex',
      count: 2,
      errors: 0,
      errorRate: 0,
      tokens: null,
      sessions: null,
      lastUsed: null,
    },
  ]);
});
