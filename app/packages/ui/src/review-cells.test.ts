import { expect, it } from 'vitest';
import {
  cellsFor,
  cellsOf,
  cellWrites,
  type Gate,
  heldOf,
  idleOf,
  looserCells,
  startOf,
  valuesWith,
} from './review-cells.ts';

const gateAt = (key: string, inherited: Gate['inherited']): Gate => ({
  key,
  field: null,
  path: ['flow', 'gates', ...key.split('.')],
  inherited,
  inForce: inherited,
  origin: 'default',
});
const security = [gateAt('securityReview', 'critical')];
const recheck = [gateAt('recheck.from', 'critical'), gateAt('recheck.below', 'blocking')];

it('the check after fixes sets only what differs, and reads back', () => {
  const cells = cellsFor(recheck, { 'recheck.from': 'high', 'recheck.below': 'blocking' });
  expect(cells).toEqual({ 'recheck.from': 'high' });
  expect(heldOf('recheck', cells)).toEqual({ from: 'high' });
  expect(cellsOf('recheck', { from: 'high', '//': 'why' })).toEqual(cells);
  expect(startOf('recheck', valuesWith(recheck, cells))).toEqual({ from: 'high', below: 'blocking' });
  expect(heldOf('recheck', cellsFor(recheck, valuesWith(recheck, {})))).toBeUndefined();
});

it('a step starts no lower than the second agent', () => {
  expect(startOf('securityReview', { securityReview: 'low' }, 'high').from).toBe('high');
  expect(startOf('securityReview', { securityReview: 'critical' }, 'high').from).toBe('critical');
  expect(startOf('securityReview', { securityReview: 'never' }, 'high').from).toBe('never');
});

it('a change is looser by the gates it loosens, and writes the stricter ones first', () => {
  expect(looserCells(security, {}, { securityReview: 'high' })).toBeNull();
  expect(looserCells(security, { securityReview: 'high' }, {})).toEqual({ why: 'security', critical: false });
  expect(looserCells(security, {}, { securityReview: 'never' })).toEqual({ why: 'security', critical: true });
  expect(
    cellWrites(recheck, { 'recheck.below': 'never', 'recheck.from': 'high' }, { 'recheck.from': 'never' }),
  ).toEqual([
    { path: ['flow', 'gates', 'recheck', 'below'], value: null },
    { path: ['flow', 'gates', 'recheck', 'from'], value: 'never' },
  ]);
});

it('a step says why it changes no ticket', () => {
  const none = { byFlow: [], byGate: [] };
  expect([idleOf('spec', none), idleOf('recheck', none)]).toEqual(['flow', 'flow']);
  const skipped = { byFlow: ['critical'], byGate: [] } as const;
  expect([idleOf('spec', skipped), idleOf('recheck', skipped)]).toEqual([null, 'review']);
  expect(idleOf('fixRounds', { byFlow: ['critical'], byGate: ['critical'] })).toBe('flow');
});
