import { expect, it } from 'vitest';
import { checkGroups, heldBars, scopeLimits } from './health-measures.ts';

const checks = [
  { id: 'gh', status: 'pass', text: 'gh: logged in' },
  { id: 'rulesets', status: 'warn', text: 'acme/site: no ruleset' },
  { id: 'cswap', status: 'skipped', text: 'cswap: not on the PATH' },
  { id: 'disk', status: 'fail', text: 'free disk 12 GiB' },
  { id: 'models', status: 'advice', text: 'set a light model' },
  { id: 'watcher', status: 'pass', text: 'watcher: running' },
];

// The host under its caps; acme/site full with two workers of two, and one open and one starting of three pull requests.
const overview = {
  health: { running: true, pid: 4242, polled: null, ended: null, runtime: 'plain', maxWorkers: 4 },
  limits: [
    { name: 'host', workers: 2, open: 3, starting: 1, maxOpenPullRequests: 10 },
    { name: 'repo acme/site', workers: 2, open: 1, starting: 1, maxWorkers: 2, maxOpenPullRequests: 3 },
    { name: 'owner acme', workers: 0 },
  ],
};

it('the health view lists the failed check first, gives the meters of a full scope and ranks the held reasons', () => {
  const { problems, shown, folded } = checkGroups(checks);
  expect(problems.map(({ id }) => id)).toEqual(['disk', 'rulesets']);
  expect(shown.map(({ id }) => id)).toEqual(['disk', 'rulesets', 'cswap']);
  expect(folded.map(({ id }) => id)).toEqual(['gh', 'models', 'watcher']);

  expect(scopeLimits(overview)).toEqual([
    { scope: 'host', workers: { used: 2, cap: 4 }, pulls: { used: 4, cap: 10 } },
    { scope: 'repo acme/site', workers: { used: 2, cap: 2 }, pulls: { used: 2, cap: 3 } },
    { scope: 'owner acme', workers: { used: 0, cap: null }, pulls: null },
  ]);

  expect(heldBars({ blocked: 2, 'worker cap': 5, usage: 0, limit: 2 })).toEqual([
    { reason: 'worker cap', count: 5, share: 1 },
    { reason: 'blocked', count: 2, share: 0.4 },
    { reason: 'limit', count: 2, share: 0.4 },
  ]);
});
