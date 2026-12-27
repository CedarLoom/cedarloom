import { expect, it } from 'vitest';
import { vendorUsage } from './vendor-usage.ts';

const NOW = Date.parse('2026-12-16T12:00:00.000Z');

const account = (number: number, fiveHour: number, sevenDay: number, resets: [string | null, string | null]) => ({
  id: String(number),
  name: null,
  active: false,
  disabled: false,
  kind: 'subscription' as const,
  status: 'ok',
  readAt: null,
  models: {},
  others: [],
  fiveHour: { pct: fiveHour, resetsAt: resets[0] },
  sevenDay: { pct: sevenDay, resetsAt: resets[1] },
  lines: { fiveHour: 95, weekly: 95, from: 'default' as const },
});
const read = { provider: 'signed-in', reader: '', vendor: null, signIn: null, listed: true, state: 'read' as const };

it('picks the account with the most room and says when the first account of a limited agent is free again', () => {
  const report = {
    agents: [
      {
        agent: 'claude',
        ...read,
        accounts: [
          account(2, 93, 68, ['2026-12-16T14:00:00.000Z', '2026-12-18T18:00:00.000Z']),
          account(3, 20, 91, ['2026-12-16T15:00:00.000Z', '2026-12-17T12:00:00.000Z']),
        ],
      },
      {
        agent: 'codex',
        ...read,
        accounts: [
          account(1, 97, 96, ['2026-12-16T13:10:00.000Z', '2026-12-19T09:00:00.000Z']),
          account(2, 99, 50, ['2026-12-16T13:40:00.000Z', '2026-12-19T09:00:00.000Z']),
        ],
      },
      {
        agent: 'antigravity',
        ...read,
        accounts: [account(1, 10, 30, ['2026-12-16T13:10:00.000Z', '2026-12-19T09:00:00.000Z'])],
      },
    ],
  };
  expect(
    vendorUsage(report, 5, NOW).map(({ agent, best, tone, until }) => ({ agent, account: best?.account, tone, until })),
  ).toEqual([
    { agent: 'claude', account: 3, tone: 'near', until: null },
    { agent: 'codex', account: 1, tone: 'limited', until: '2026-12-16T13:40:00.000Z' },
    { agent: 'antigravity', account: 1, tone: 'ok', until: null },
  ]);
});

const none = { fiveHour: null, sevenDay: null };
const quota = (group: string, pct: number) => ({
  fiveHour: null,
  sevenDay: { pct, resetsAt: null },
  others: [],
  group,
});

const signedIn = account(0, 0, 0, [null, null]);
const everyKind = {
  agents: [
    { agent: 'claude', ...read, listed: false, accounts: [signedIn] },
    {
      agent: 'codex',
      ...read,
      accounts: [{ ...signedIn, ...none, others: [{ minutes: 43_200, pct: 0, resetsAt: null }] }],
    },
    {
      agent: 'antigravity',
      ...read,
      accounts: [
        {
          ...signedIn,
          ...none,
          id: 'signed-in',
          models: { a: quota('Claude', 95), b: quota('Gemini', 0), c: quota('Gemini', 0) },
        },
      ],
    },
    { agent: 'opencode', ...read, accounts: [{ ...signedIn, ...none, kind: 'api-key' as const }] },
    { agent: 'copilot', ...read, state: 'unknown' as const, why: 'no command prints it', accounts: [] },
  ],
};

it('keeps every listed agent: a quota per model group, a 30-day window, API keys and a failed reading', () => {
  const rows = vendorUsage(everyKind, 5, NOW).map(({ agent, tone, why, accounts }) => [
    agent,
    tone,
    why,
    accounts.map(({ group, windows }) => [group, ...windows.map(({ window, pct }) => `${window} ${String(pct)}`)]),
  ]);
  expect(rows).toEqual([
    ['codex', 'ok', null, [[null, '30d 0']]],
    [
      'antigravity',
      'ok',
      null,
      [
        ['Gemini', 'sevenDay 0'],
        ['Claude', 'sevenDay 95'],
      ],
    ],
    ['opencode', 'unknown', null, [[null]]],
    ['copilot', 'unknown', 'no command prints it', []],
  ]);
});
