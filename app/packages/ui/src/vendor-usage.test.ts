import { expect, it } from 'vitest';
import { vendorUsage } from './vendor-usage.ts';

const NOW = Date.parse('2026-12-16T12:00:00.000Z');

const account = (number: number, fiveHour: number, sevenDay: number, resets: [string | null, string | null]) => ({
  account: number,
  fiveHour: { pct: fiveHour, resetsAt: resets[0] },
  sevenDay: { pct: sevenDay, resetsAt: resets[1] },
  lines: { fiveHour: 95, weekly: 95 },
});

it('picks the account with the most room and says when the first account of a limited agent is free again', () => {
  const report = {
    agents: [
      {
        agent: 'claude',
        readAt: '2026-12-16T11:58:00.000Z',
        accounts: [
          account(2, 93, 68, ['2026-12-16T14:00:00.000Z', '2026-12-18T18:00:00.000Z']),
          account(3, 20, 91, ['2026-12-16T15:00:00.000Z', '2026-12-17T12:00:00.000Z']),
        ],
      },
      {
        agent: 'codex',
        readAt: '2026-12-16T11:58:00.000Z',
        accounts: [
          account(1, 97, 96, ['2026-12-16T13:10:00.000Z', '2026-12-19T09:00:00.000Z']),
          account(2, 99, 50, ['2026-12-16T13:40:00.000Z', '2026-12-19T09:00:00.000Z']),
        ],
      },
      {
        agent: 'antigravity',
        readAt: '2026-12-16T11:58:00.000Z',
        accounts: [account(1, 10, 30, ['2026-12-16T13:10:00.000Z', '2026-12-19T09:00:00.000Z'])],
      },
    ],
  };
  expect(
    vendorUsage(report, 5, NOW).map(({ agent, best, tone, until }) => ({ agent, account: best.account, tone, until })),
  ).toEqual([
    { agent: 'claude', account: 3, tone: 'near', until: null },
    { agent: 'codex', account: 1, tone: 'limited', until: '2026-12-16T13:40:00.000Z' },
    { agent: 'antigravity', account: 1, tone: 'ok', until: null },
  ]);
});
