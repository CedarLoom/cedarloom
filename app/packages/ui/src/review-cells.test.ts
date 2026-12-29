import { expect, it } from 'vitest';
import {
  type Cells,
  cellsFrom,
  cellWrites,
  type Gate,
  idleOf,
  looserCells,
  startOf,
  valuesWith,
} from './review-cells.ts';

const RISKS = ['low', 'medium', 'high', 'critical'] as const;
const gatesOf = (gate: string, values: Gate['inherited'][]): Gate[] =>
  RISKS.map((risk, at) => {
    const inherited = values[at] ?? null;
    return { risk, field: null, path: ['flow', 'gates', risk, gate], inherited, inForce: inherited, origin: 'default' };
  });
const security = gatesOf('securityReview', [false, false, false, true]);
const recheck = gatesOf('recheck', ['blocking', 'blocking', 'blocking', 'always']);

it.each([
  ['low', { low: true, medium: true, high: true }],
  ['medium', { medium: true, high: true }],
  ['high', { high: true }],
  ['critical', {}],
  ['never', { critical: false }],
] as const)('a security review from %s sets only the gates that differ, and reads back', (from, cells) => {
  expect(cellsFrom('securityReview', security, { from, below: 'blocking' })).toEqual(cells);
  expect(startOf(valuesWith(security, cells)).from).toBe(from);
});

it('the check after fixes keeps when the risks below are checked', () => {
  const cells = cellsFrom('recheck', recheck, { from: 'high', below: 'never' });
  expect(cells).toEqual({ low: 'never', medium: 'never', high: 'always' });
  expect(startOf(valuesWith(recheck, cells))).toEqual({ from: 'high', below: 'never' });
});

it('gates set by hand that no stop fits have none, and a step starts no lower than the second agent', () => {
  const byHand: Cells = { low: true, medium: false, high: false, critical: true };
  expect(startOf(byHand).from).toBeNull();
  expect(startOf(byHand, 'high').from).toBe('critical');
  expect(startOf({ low: true, medium: true, high: true, critical: true }, 'high').from).toBe('high');
  expect(startOf({ low: 'never', medium: 'blocking', high: 'always', critical: 'always' }).from).toBeNull();
});

it('a change is looser by the gates it loosens, and writes the stricter ones first', () => {
  expect(looserCells(security, {}, { high: true })).toBeNull();
  expect(looserCells(security, { high: true }, {})).toEqual({ why: 'security', critical: false });
  expect(looserCells(security, {}, { critical: false })).toEqual({ why: 'security', critical: true });
  expect(cellWrites(security, { low: true }, { high: true })).toEqual([
    { path: ['flow', 'gates', 'high', 'securityReview'], value: true },
    { path: ['flow', 'gates', 'low', 'securityReview'], value: null },
  ]);
});

it('a step says why it changes no ticket', () => {
  const none = { byFlow: [], byGate: [] };
  expect([idleOf('spec', security, none), idleOf('recheck', recheck, none)]).toEqual(['flow', 'flow']);
  const skipped = { byFlow: ['critical'], byGate: [] };
  expect([idleOf('spec', security, skipped), idleOf('recheck', recheck, skipped)]).toEqual([null, 'review']);
  expect(idleOf('fixRounds', recheck.slice(0, 3), { byFlow: ['critical'], byGate: ['critical'] })).toBe('flow');
});
