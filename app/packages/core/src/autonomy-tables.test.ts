import { expect, it } from 'vitest';
import { type ActionsOf, actionTable, levelChange, withList } from './autonomy-tables.ts';
import type { JsonValue } from './canonical-json.ts';
import type { SettingValues } from './settings.ts';

const site = ['watch', 'owners', 'acme', 'repos', 'acme/site'];
const user: SettingValues = {
  autonomy: {
    level: 'medium',
    actions: { merge: { upTo: 'high' } },
    levels: { careful: { merge: { upTo: 'low', answer: 'allow' } } },
  },
  watch: {
    owners: {
      acme: {
        autonomy: { actions: { merge: 'ask' } },
        repos: { 'acme/site': {} },
      },
    },
  },
};
const table = (of: ActionsOf, actions?: JsonValue) => actionTable(user, of, actions);
const merge = (of: ActionsOf, actions?: JsonValue) => {
  const { answer, upTo, isOwn } = table(of, actions).rows.find(({ action }) => action === 'merge') ?? {};
  return [answer, upTo, isOwn];
};
const most = (of: ActionsOf, action: string) => table(of).rows.find((row) => row.action === action)?.most;
const at = (level?: string): ActionsOf => ({ kind: 'project', path: ['watch', 'repos', 'other/app'], level });

it('the actions of a watch entry stand over those of its organization and of the user config', () => {
  expect(merge({ kind: 'entry', path: ['watch', 'owners', 'acme'] })).toEqual(['notify', 'high', false]);
  expect(merge({ kind: 'entry', path: site })).toEqual(['ask', null, false]);
  expect(merge({ kind: 'entry', path: site }, { merge: { upTo: 'low' } })).toEqual(['notify', 'low', true]);
});

it('an own level asks where it leaves an action out, and above the risk an answer goes up to', () => {
  const level = { kind: 'level', name: 'careful' } as const;
  expect(merge(level, { merge: { upTo: 'low', answer: 'allow' } })).toEqual(['allow', 'low', true]);
  expect(merge(level, {})).toEqual(['ask', null, false]);
});

it('cedarloom.json shows its own answers over what applies without it, stricter by its level', () => {
  expect(merge(at())).toEqual(['notify', 'high', false]);
  expect(merge(at('low'))).toEqual(['notify', 'low', false]);
  expect(merge(at(), { merge: { upTo: 'low', answer: 'allow' } })).toEqual(['notify', 'low', true]);
  // A looser answer that it holds does not count, so what does is shown.
  const questions = table(at(), { questions: { upTo: 'critical', answer: 'allow' } }).rows.find(
    ({ action }) => action === 'questions',
  );
  expect(questions).toMatchObject({ answer: 'notify', upTo: 'medium', isOwn: true });
});

it('cedarloom.json answers no looser than what applies without it, whatever it holds', () => {
  expect(most(at(), 'merge')).toEqual({ answer: 'notify', upTo: 'high' });
  expect(most(at(), 'questions')).toEqual({ answer: 'notify', upTo: 'medium' });
  expect(most(at('low'), 'questions')).toEqual({ answer: 'notify', upTo: 'low' });
  expect(most(at('none'), 'merge')).toEqual({ answer: 'ask', upTo: null });
  const held = { merge: { upTo: 'critical' } };
  expect(merge({ kind: 'project', path: site, level: undefined }, held)).toEqual(['ask', null, true]);
});

it('an entry that lets the guard pass an action says that it asks where another place asks', () => {
  const entry = { kind: 'entry', path: site } as const;
  const narrowed = (action: string, actions: JsonValue) =>
    table(entry, actions).rows.find((row) => row.action === action)?.narrowed;
  expect(narrowed('dispatch', { dispatch: 'notify' })).toBe(true);
  expect(narrowed('dispatch', {})).toBe(false);
  expect(narrowed('merge', { merge: { upTo: 'critical' } })).toBe(false);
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
