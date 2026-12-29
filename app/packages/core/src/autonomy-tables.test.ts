import { expect, it } from 'vitest';
import { reachOf, withAnswer, withReach } from './autonomy.ts';
import { type ActionsOf, actionTable, levelChange, userTable, withList } from './autonomy-tables.ts';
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
// The place that keeps the merges of a table from each stop, null where they can go there and `file` for a cedarloom.json.
const refusals = ({ rows, refused }: ReturnType<typeof actionTable>, held?: JsonValue) => {
  const row = rows.find(({ action }) => action === 'merge');
  if (row === undefined) throw new Error('no row of merge');
  return (['none', 'low', 'medium', 'high', 'full'] as const).map((reach) => {
    const found = refused('merge', withReach(held, row, reach));
    return found && (found.of ?? 'file');
  });
};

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
  expect(refusals(table(at()))).toEqual([null, null, null, null, 'file']);
  expect(refusals(table(at('low')))).toEqual([null, null, 'file', 'file', 'file']);
  expect(refusals(table(at('none')))).toEqual([null, 'file', 'file', 'file', 'file']);
  const { refused } = table(at('none'));
  expect(refused('closes', withAnswer(undefined, 'closes', 'notify'))).toEqual({ of: null });
  expect(refused('closes', withAnswer(undefined, 'closes', 'ask'))).toBeNull();
  expect(merge({ kind: 'project', path: site, level: undefined }, { merge: 'notify' })).toEqual([
    'ask*',
    'ask*',
    'ask*',
    'ask*',
  ]);
});

it('a stop names the place whose own answers would be out of order with it', () => {
  const autonomy = { level: 'medium', levels: { careful: { merge: 'notify' } } };
  const app = { autonomy: { actions: { merge: { high: 'notify' } } } };
  const watched: SettingValues = { autonomy, watch: { repos: { 'acme/app': app } } };
  expect(refusals(userTable(watched))).toEqual(['acme/app', 'acme/app', null, null, null]);
  const own = { autonomy: { ...autonomy, level: 'careful', actions: { merge: { high: 'notify' } } } };
  const careful = actionTable(own, { kind: 'level', name: 'careful' }, { merge: 'notify' });
  expect(refusals(careful, { merge: 'notify' })).toEqual(['autonomy.actions', 'autonomy.actions', null, null, null]);
  expect(careful.rows.map(({ action, cells }) => action === 'merge' && reachOf({ action, cells }))[0]).toBe('full');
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
    dispatch: { answer: 'notify', block: items },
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
