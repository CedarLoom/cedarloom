import { expect, it } from 'vitest';
import { adviceGroups, checkList, heldBars, scopeLimits } from './health-measures.ts';

const checks = [
  { id: 'plugin', status: 'pass', text: 'cedarloom plugin installed' },
  { id: 'accounts:claude', status: 'skipped', text: 'claude accounts by cswap/cswap not checked: not approved' },
  { id: 'rulesets', status: 'advice', text: 'add a ruleset' },
  { id: 'disk', status: 'fail', text: 'free disk 12 GiB' },
  { id: 'gh', status: 'pass', text: 'gh: logged in' },
  { id: 'accounts', status: 'warn', text: 'one account' },
];

// The host under its caps; acme/site full with two workers of two, and one open and one starting of three pull requests.
const overview = {
  health: {
    running: true,
    pid: 4242,
    polled: null,
    began: null,
    beat: null,
    ended: null,
    sessionProvider: 'plain',
    maxWorkers: 4,
  },
  limits: [
    { name: 'host', workers: 2, open: 3, starting: 1, maxOpenPullRequests: 10 },
    { name: 'repo acme/site', workers: 2, open: 1, starting: 1, maxWorkers: 2, maxOpenPullRequests: 3 },
    { name: 'owner acme', workers: 0, open: 0, starting: 0, maxWorkers: 4, maxOpenPullRequests: 8 },
  ],
};

it('the health view lists the failed check first, gives the meters of a full scope and ranks the held reasons', () => {
  expect(checkList(checks)).toEqual({
    problems: [checks[3], checks[5]],
    shown: [checks[3], checks[5], checks[1]],
    folded: [checks[0], checks[2], checks[4]],
    passed: 2,
    ran: 4,
  });

  expect(scopeLimits(overview)).toEqual([
    { scope: 'host', workers: { used: 2, cap: 4 }, pulls: { used: 4, cap: 10 } },
    { scope: 'repo acme/site', workers: { used: 2, cap: 2 }, pulls: { used: 2, cap: 3 } },
    { scope: 'owner acme', workers: { used: 0, cap: 4 }, pulls: { used: 0, cap: 8 } },
  ]);

  expect(heldBars({ blocked: 2, 'worker cap': 5, usage: 0, limit: 2 })).toEqual([
    { reason: 'worker cap', count: 5, share: 1 },
    { reason: 'blocked', count: 2, share: 0.4 },
    { reason: 'limit', count: 2, share: 0.4 },
  ]);
});

it('advice of one kind over several projects is one group, and each part and each other check its own', () => {
  const ids = [
    'ruleset:acme/app:tag',
    'otel',
    'ruleset:acme/app',
    'ruleset:acme/site:tag',
    'hooks:codex',
    'hooks:claude',
  ];
  expect(adviceGroups(ids.map((id) => ({ id }))).map((group) => group.map(({ id }) => id))).toEqual([
    ['ruleset:acme/app:tag', 'ruleset:acme/site:tag'],
    ['otel'],
    ['ruleset:acme/app'],
    ['hooks:codex'],
    ['hooks:claude'],
  ]);
});
