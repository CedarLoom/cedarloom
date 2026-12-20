import { describe, expect, it } from 'vitest';
import { type ChoiceMade, keptChoices } from './choices-kept.ts';

const made = (task: string, risk: ChoiceMade['risk'], ask: ChoiceMade['ask']): ChoiceMade => ({
  at: '2026-12-14T11:20:43.090Z',
  task,
  reason: 'a reason',
  ask,
  asks: 'critical',
  choice: 'merge',
  url: null,
  risk,
});
const choices = [
  made('acme/app#45', 'routine', 'elevated'),
  made('acme/site#7', 'critical', 'never'),
  made('acme/app#89', 'elevated', 'critical'),
  made('beta/api#12', 'critical', 'never'),
];
const tasks = (kept: readonly ChoiceMade[]) => kept.map(({ task }) => task);
const every = () => true;
const acme = (task: string) => task.startsWith('acme/');

describe('choices made: filtered rows', () => {
  it('keeps every choice with no risk, level or repository picked', () => {
    expect(tasks(keptChoices(choices, { risk: undefined, level: undefined }, every))).toEqual([
      'acme/app#45',
      'acme/site#7',
      'acme/app#89',
      'beta/api#12',
    ]);
  });

  it('keeps the critical never choices of the repositories the filter keeps, in their order', () => {
    expect(tasks(keptChoices(choices, { risk: 'critical', level: 'never' }, acme))).toEqual(['acme/site#7']);
    expect(tasks(keptChoices(choices, { risk: undefined, level: 'critical' }, every))).toEqual(['acme/app#89']);
  });
});
