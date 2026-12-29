import { expect, it } from 'vitest';
import { actionChange, actionRows, withAnswer, withoutOwnAnswer } from './autonomy.ts';
import type { SettingValues } from './settings.ts';

const user = (autonomy: SettingValues, app?: SettingValues): SettingValues => ({
  autonomy,
  ...(app !== undefined && { repos: { 'acme/app': { workMode: 'fix', autonomy: app } } }),
});
const ready = (answer: string) => ({ actions: { ready: { upTo: 'low', answer } } });
const rowOf = (config: SettingValues, action: string) => actionRows(config).find((row) => row.action === action);
const answerOf = (config: SettingValues, action: string) => {
  const { answer, upTo, isOwn } = rowOf(config, action) ?? {};
  return [answer, upTo, isOwn];
};
const pick = (actions: SettingValues | undefined, upTo: 'low' | 'high') =>
  actionChange(actions, withAnswer(actions, { action: 'merge', answer: 'notify', upTo }));
const set = (actions: SettingValues, action: 'closes' | 'dispatch') =>
  actionChange(actions, withAnswer(actions, { action, answer: 'notify', upTo: null }));

it('a row answers as its level does, an own answer over it, and the steps no level takes ask at full', () => {
  const config = user({ level: 'medium', actions: { merge: { upTo: 'high' } } });
  expect(answerOf(config, 'merge')).toEqual(['notify', 'high', true]);
  expect(answerOf(config, 'questions')).toEqual(['notify', 'medium', false]);
  expect(answerOf(user({ level: 'high' }), 'cappedStop')).toEqual(['notify', 'medium', false]);
  expect(answerOf(user({ level: 'full' }), 'release')).toEqual(['ask', null, false]);
  const careful = {
    level: 'careful',
    levels: { careful: { merge: { upTo: 'low', answer: 'allow' }, removals: 'notify' } },
  };
  expect(answerOf(user(careful), 'merge')).toEqual(['allow', 'low', false]);
  expect(answerOf(user(careful), 'removals')).toEqual(['notify', null, false]);
  expect(answerOf(user(careful), 'questions')).toEqual(['ask', null, false]);
});

it('a stricter repository narrows what the guard decides everywhere, and no other action', () => {
  const config = user({ level: 'full' }, { level: 'low' });
  expect(rowOf(config, 'removals')?.narrowed).toBe(true);
  expect(rowOf(config, 'merge')?.narrowed).toBe(false);
  expect(rowOf(user({ level: 'low' }, { level: 'full' }), 'removals')?.narrowed).toBe(false);
  expect(rowOf(user(ready('allow'), ready('notify')), 'ready')?.narrowed).toBe(true);
  const listed = user({ level: 'low' }, { actions: { dispatch: { block: [{ workflow: 'deploy.yml' }] } } });
  expect(rowOf(listed, 'dispatch')?.narrowed).toBe(true);
});

it('an answer up to a risk is written as its whole row, notify left out, beside the lists and comments the row holds', () => {
  const path = ['autonomy', 'actions', 'merge'];
  const answer = { answer: 'notify', upTo: 'high' };
  expect(pick(undefined, 'low')).toMatchObject({ path, value: { upTo: 'low' } });
  expect(pick({ merge: 'ask', closes: 'ask' }, 'high')).toMatchObject({ path, answer, value: { upTo: 'high' } });
  expect(pick({ merge: { '//': 'mine', upTo: 'low', answer: 'allow' } }, 'high')).toMatchObject({
    path,
    value: { '//': 'mine', upTo: 'high' },
  });
  const block = [{ label: 'security' }];
  const held = { ready: { upTo: 'low', block } };
  const allow = withAnswer(held, { action: 'ready', answer: 'allow', upTo: 'medium' });
  expect(allow).toEqual({ ready: { upTo: 'medium', answer: 'allow', block } });
  expect(withAnswer(allow, { action: 'ready', answer: 'ask', upTo: null })).toEqual({
    ready: { answer: 'ask', block },
  });
  expect(withAnswer({ merge: { upTo: 'low' } }, { action: 'merge', answer: 'ask', upTo: null })).toEqual({
    merge: 'ask',
  });
  const commented = { merge: { '//': 'mine', upTo: 'low' } };
  expect(withAnswer(commented, { action: 'merge', answer: 'ask', upTo: null })).toEqual({
    merge: { '//': 'mine', answer: 'ask' },
  });
});

it('an action read at one risk has one answer, written alone or beside its lists', () => {
  expect(answerOf(user({ level: 'high' }), 'closes')).toEqual(['ask', null, false]);
  expect(answerOf(user({ actions: { closes: 'allow' } }), 'closes')).toEqual(['allow', null, true]);
  const block = [{ workflow: 'deploy.yml' }];
  expect(rowOf(user({ actions: { dispatch: { block } } }), 'dispatch')?.isOwn).toBe(false);
  const answer = { answer: 'notify', upTo: null };
  const closes = { answer, path: ['autonomy', 'actions', 'closes'], value: 'notify' };
  expect(set({}, 'closes')).toMatchObject(closes);
  expect(set({ closes: 'ask' }, 'closes')).toMatchObject(closes);
  const dispatch = ['autonomy', 'actions', 'dispatch', 'answer'];
  expect(set({ dispatch: { block } }, 'dispatch')).toMatchObject({ path: dispatch, value: 'notify' });
  expect(set({ dispatch: { answer: 'ask', block } }, 'dispatch')).toMatchObject({ path: dispatch, value: 'notify' });
});

it('the way back takes the answer out and keeps the lists, and Undo brings the row back', () => {
  const block = [{ workflow: 'deploy.yml' }];
  const actions = { merge: { upTo: 'low' }, dispatch: { answer: 'notify', block } };
  const path = ['autonomy', 'actions', 'dispatch', 'answer'];
  const change = actionChange(actions, withoutOwnAnswer(actions, 'dispatch'));
  expect(change).toMatchObject({ path, value: null, answer: null });
  expect(actionChange(actions, withoutOwnAnswer(actions, 'merge'))).toMatchObject({
    path: ['autonomy', 'actions', 'merge'],
    value: null,
    answer: null,
  });
  expect(actionChange({ ...actions, dispatch: { block } }, actions)).toMatchObject({ path, value: 'notify' });
});

it('a comment added since is no change and stays', () => {
  const before = { closes: 'ask', merge: { upTo: 'low' } };
  const commented = { closes: 'allow', merge: { '//': 'mine', upTo: 'low' } };
  expect(actionChange(commented, before)).toMatchObject({ path: ['autonomy', 'actions', 'closes'], value: 'ask' });
  const picked = { merge: { '//': 'mine', upTo: 'high' } };
  expect(actionChange(picked, { merge: { upTo: 'low' } })).toMatchObject({
    path: ['autonomy', 'actions', 'merge'],
    value: { '//': 'mine', upTo: 'low' },
  });
  const [label, branch] = ['x', 'a'];
  const listed = { release: { block: [{ label, branch }] }, ready: { upTo: 'low' } };
  expect(actionChange(listed, { release: { block: [{ branch, label }] } })).toMatchObject({
    path: ['autonomy', 'actions', 'ready'],
    value: null,
  });
  expect(actionChange(picked, {})).toMatchObject({ path: ['autonomy', 'actions', 'merge'], value: { '//': 'mine' } });
});
