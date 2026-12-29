import { expect, it } from 'vitest';
import { type ActionsOf, actionTable, levelChange, withList } from './autonomy-tables.ts';
import type { JsonValue } from './canonical-json.ts';
import type { SettingValues } from './settings.ts';

const site = ['watch', 'owners', 'acme', 'repos', 'acme/site'];
const user: SettingValues = {
  autonomy: {
    level: 'medium',
    actions: { merge: { high: 'notify' } },
    levels: { careful: { merge: { low: 'allow' } } },
  },
  watch: {
    owners: {
      acme: {
        autonomy: { actions: { merge: { low: 'ask', medium: 'ask', high: 'ask' } } },
        repos: { 'acme/site': {} },
      },
    },
  },
};
const table = (of: ActionsOf, actions?: JsonValue) => actionTable(user, of, actions);
const merge = (of: ActionsOf, actions?: JsonValue) =>
  table(of, actions)
    .rows.find(({ action }) => action === 'merge')
    ?.cells.map(({ answer, isOwn }) => (isOwn ? `${answer}*` : answer));
const at = (level?: string): ActionsOf => ({ kind: 'project', path: ['watch', 'repos', 'other/app'], level });
const first = (of: ActionsOf, actions: JsonValue) =>
  table(of, actions)
    .answers('merge', 'low')
    .map(({ answer, first: before }) => [answer, before?.risk ?? null]);

it('the actions of a watch entry stand over those of its organization and of the user config', () => {
  expect(merge({ kind: 'entry', path: ['watch', 'owners', 'acme'] }, undefined)).toEqual([
    'notify',
    'notify',
    'notify',
    'ask',
  ]);
  expect(merge({ kind: 'entry', path: site }, undefined)).toEqual(['ask', 'ask', 'ask', 'ask']);
  expect(merge({ kind: 'entry', path: site }, { merge: { low: 'notify' } })).toEqual(['notify*', 'ask', 'ask', 'ask']);
});

it('an own level asks where it leaves an action or a risk out', () => {
  expect(merge({ kind: 'level', name: 'careful' }, { merge: { low: 'allow' } })).toEqual([
    'allow*',
    'ask',
    'ask',
    'ask',
  ]);
  expect(merge({ kind: 'level', name: 'careful' }, {})).toEqual(['ask', 'ask', 'ask', 'ask']);
});

it('cedarloom.json shows its own answers over what applies without it, stricter by its level', () => {
  expect(merge(at(), undefined)).toEqual(['notify', 'notify', 'notify', 'ask']);
  expect(merge(at('low'), undefined)).toEqual(['notify', 'ask', 'ask', 'ask']);
  expect(merge(at(), { merge: { medium: 'ask' } })).toEqual(['notify', 'ask*', 'ask', 'ask']);
});

it('cedarloom.json lets no more merge than what applies without it, whatever it holds', () => {
  expect([at(), at('low'), at('none')].map((of) => table(of).mergesUpTo)).toEqual(['high', 'low', 'none']);
  expect(merge({ kind: 'project', path: site, level: undefined }, { merge: 'notify' })).toEqual([
    'ask*',
    'ask*',
    'ask*',
    'ask*',
  ]);
});

it('an answer that would leave a higher risk looser names the risk to change first, in each kind of table', () => {
  const held = { merge: { low: 'notify', medium: 'notify' } };
  const refused = [
    ['ask', 'medium'],
    ['notify', null],
    ['allow', null],
  ];
  expect(first({ kind: 'entry', path: site }, held)).toEqual(refused);
  expect(first({ kind: 'level', name: 'careful' }, held)).toEqual(refused);
  expect(first({ kind: 'project', path: site, level: undefined }, held)).toEqual(refused);
});

it('a level names the answers over it that would be out of order, where they are set', () => {
  const autonomy = { level: 'careful', actions: { merge: { high: 'notify' } }, levels: { careful: {} } };
  const { answers } = actionTable(
    { autonomy },
    { kind: 'level', name: 'careful' },
    { merge: { low: 'notify', medium: 'notify', high: 'notify' } },
  );
  expect(answers('merge', 'medium')[0]).toEqual({ answer: 'ask', first: { risk: 'high', of: null } });
  expect(
    actionTable(
      { autonomy },
      { kind: 'level', name: 'careful' },
      { merge: { low: 'notify', medium: 'notify' } },
    ).answers('merge', 'medium')[0],
  ).toEqual({ answer: 'ask', first: { risk: 'high', of: 'autonomy.actions' } });
});

it('an entry that lets the guard pass an action says that it asks where another place asks', () => {
  const entry = { kind: 'entry', path: site } as const;
  const narrowed = (action: string, actions: JsonValue) =>
    table(entry, actions).rows.find((row) => row.action === action)?.narrowed;
  expect(narrowed('dispatch', { dispatch: 'notify' })).toBe(true);
  expect(narrowed('dispatch', {})).toBe(false);
  expect(narrowed('merge', { merge: 'notify' })).toBe(false);
});

it('a list is written beside the answers of its action, and an emptied one goes with an action that holds nothing else', () => {
  const items = [{ workflow: 'deploy.yml' }];
  const block = { action: 'dispatch', list: 'block', items } as const;
  expect(withList({ dispatch: 'notify', merge: 'ask' }, block)).toEqual({
    merge: 'ask',
    dispatch: { low: 'notify', medium: 'notify', high: 'notify', critical: 'notify', block: items },
  });
  expect(withList({ dispatch: { block: items }, merge: 'ask' }, { ...block, items: [] })).toEqual({ merge: 'ask' });
});

it('a change of the own levels names the one level it adds, changes or takes out', () => {
  const careful = { merge: 'ask' };
  expect(levelChange({ careful }, { careful, bold: {} })).toEqual({ name: 'bold', before: undefined, after: {} });
  expect(levelChange({ careful }, { careful: {} })).toEqual({ name: 'careful', before: careful, after: {} });
  expect(levelChange({ careful }, {})).toEqual({ name: 'careful', before: careful, after: undefined });
  expect(levelChange({ '//': 'mine', careful }, { careful })).toBeNull();
});
