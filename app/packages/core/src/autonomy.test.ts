import { expect, it } from 'vitest';
import {
  actionChange,
  actionRows,
  cellAnswers,
  levelDisorder,
  mergeChoice,
  withAutonomy,
  withCell,
  withMergeChoice,
  withoutCells,
} from './autonomy.ts';
import type { SettingValues } from './settings.ts';

const user = (autonomy: SettingValues, app?: SettingValues): SettingValues => ({
  autonomy,
  ...(app !== undefined && { repos: { 'acme/app': { workMode: 'fix', autonomy: app } } }),
});
const ready = (answer: string) => ({ actions: { ready: answer } });
const rowOf = (config: SettingValues, action: string) => actionRows(config).find((row) => row.action === action);
const answersOf = (config: SettingValues, action: string) => rowOf(config, action)?.cells.map(({ answer }) => answer);
const choiceOf = (autonomy: SettingValues) => mergeChoice(rowOf(user(autonomy), 'merge')?.cells ?? []);
const pick = (actions: SettingValues | undefined, risk: 'low' | 'high') =>
  actionChange(actions, withCell(actions, { action: 'merge', risk, answer: 'notify' }));
const set = (actions: SettingValues, action: 'closes' | 'dispatch') =>
  actionChange(actions, withCell(actions, { action, risk: 'critical', answer: 'notify' }));
const first = (config: SettingValues, risk: 'low' | 'high' | 'critical') =>
  cellAnswers(config, { action: 'merge', risk }).map(({ answer, first: before }) => [answer, before]);

it('a row answers as its level does, an own cell over it, and the steps no level takes ask at full', () => {
  const config = user({ level: 'medium', actions: { merge: { high: 'notify' } } });
  expect(answersOf(config, 'merge')).toEqual(['notify', 'notify', 'notify', 'ask']);
  expect(rowOf(config, 'merge')?.cells.map(({ isOwn }) => isOwn)).toEqual([false, false, true, false]);
  expect(answersOf(config, 'questions')).toEqual(['notify', 'notify', 'ask', 'ask']);
  expect(answersOf(user({ level: 'full' }), 'release')).toEqual(['ask']);
  const careful = { level: 'careful', levels: { careful: { merge: { low: 'allow' }, removals: 'notify' } } };
  expect(answersOf(user(careful), 'merge')).toEqual(['allow', 'ask', 'ask', 'ask']);
  expect(answersOf(user(careful), 'removals')).toEqual(['notify']);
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

it('a picked cell is written alone, and a row of one answer whole', () => {
  expect(pick(undefined, 'low')).toMatchObject({ path: ['autonomy', 'actions', 'merge', 'low'], value: 'notify' });
  expect(pick({ merge: { low: 'notify' }, closes: 'ask' }, 'high')).toMatchObject({
    path: ['autonomy', 'actions', 'merge', 'high'],
    value: 'notify',
  });
  expect(pick({ merge: 'ask' }, 'low')).toMatchObject({
    risk: 'low',
    path: ['autonomy', 'actions', 'merge'],
    value: { low: 'notify', medium: 'ask', high: 'ask', critical: 'ask' },
  });
});

it('an action read at one risk has one answer, written alone or beside its lists', () => {
  expect(answersOf(user({ level: 'high' }), 'closes')).toEqual(['ask']);
  expect(rowOf(user({ actions: { closes: 'allow' } }), 'closes')?.cells).toEqual([
    { risk: 'critical', answer: 'allow', isOwn: true },
  ]);
  const block = [{ workflow: 'deploy.yml' }];
  expect(rowOf(user({ actions: { dispatch: { block } } }), 'dispatch')?.cells[0]?.isOwn).toBe(false);
  const closes = { risk: null, answer: 'notify', path: ['autonomy', 'actions', 'closes'], value: 'notify' };
  expect(set({}, 'closes')).toMatchObject(closes);
  expect(set({ closes: 'ask' }, 'closes')).toMatchObject(closes);
  const dispatch = ['autonomy', 'actions', 'dispatch', 'answer'];
  expect(set({ dispatch: { block } }, 'dispatch')).toMatchObject({ path: dispatch, value: 'notify' });
  expect(set({ dispatch: { answer: 'ask', block } }, 'dispatch')).toMatchObject({ path: dispatch, value: 'notify' });
});

it('the way back takes the answers out and keeps the lists, and Undo brings the row back', () => {
  const block = [{ workflow: 'deploy.yml' }];
  const actions = { merge: { low: 'notify' }, dispatch: { answer: 'notify', block } };
  const change = actionChange(actions, withoutCells(actions, 'dispatch'));
  expect(change).toMatchObject({
    path: ['autonomy', 'actions', 'dispatch', 'answer'],
    value: null,
    followsLevel: true,
  });
  expect(actionChange(actions, withoutCells(actions, 'merge'))).toMatchObject({
    path: ['autonomy', 'actions', 'merge'],
    value: null,
  });
  expect(actionChange({ ...actions, dispatch: { block } }, actions)).toMatchObject({
    path: ['autonomy', 'actions', 'dispatch', 'answer'],
    value: 'notify',
    followsLevel: false,
  });
});

it('a comment added since is no change and stays', () => {
  const before = { closes: 'ask', merge: { low: 'notify' } };
  const commented = { closes: 'allow', merge: { '//': 'mine', low: 'notify' } };
  expect(actionChange(commented, before)).toMatchObject({ path: ['autonomy', 'actions', 'closes'], value: 'ask' });
  const picked = { merge: { '//': 'mine', low: 'notify', high: 'notify' } };
  expect(actionChange(picked, { merge: { low: 'notify' } })).toMatchObject({
    path: ['autonomy', 'actions', 'merge', 'high'],
    value: null,
  });
  const [label, branch] = ['x', 'a'];
  const listed = { release: { block: [{ label, branch }] }, ready: { low: 'notify' } };
  expect(actionChange(listed, { release: { block: [{ branch, label }] } })).toMatchObject({
    path: ['autonomy', 'actions', 'ready'],
    value: null,
  });
  expect(actionChange(picked, {})).toMatchObject({ path: ['autonomy', 'actions', 'merge'], value: { '//': 'mine' } });
});

it('an answer that would leave a higher risk looser names the risk to change first, also of a repository', () => {
  const medium = user({ level: 'medium' });
  expect(first(medium, 'critical')).toEqual([
    ['ask', null],
    ['notify', { risk: 'high', of: null }],
    ['allow', { risk: 'low', of: null }],
  ]);
  expect(first(medium, 'low')[0]).toEqual(['ask', { risk: 'medium', of: null }]);
  expect(first(user({ level: 'medium' }, { level: 'low' }), 'high')[1]).toEqual([
    'notify',
    { risk: 'medium', of: 'acme/app' },
  ]);
  const own = withAutonomy(user({ actions: { merge: { high: 'ask' } } }), { level: 'full' });
  expect(levelDisorder(own)).toMatchObject({ action: 'merge', lower: 'high', higher: 'critical', of: null });
  expect(levelDisorder(withAutonomy(own, { level: 'high' }))).toBeNull();
});

it('the merge choice reads and writes the whole merge row', () => {
  expect(choiceOf({})).toBe('none');
  expect(choiceOf({ level: 'medium', actions: { merge: { high: 'allow' } } })).toBe('high');
  expect(choiceOf({ level: 'high', actions: { merge: 'allow' } })).toBe('full');
  const row = { low: 'notify', medium: 'notify', high: 'ask', critical: 'ask' };
  expect(withMergeChoice({ closes: 'ask', merge: 'notify' }, 'medium')).toEqual({ closes: 'ask', merge: row });
  expect(withMergeChoice(undefined, 'none')).toEqual({ merge: 'ask' });
  const held = { merge: { '//': 'mine', low: 'notify' } };
  expect(actionChange(held, withMergeChoice(held, 'medium'))).toMatchObject({
    path: ['autonomy', 'actions', 'merge'],
    value: { '//': 'mine', ...row },
    merges: 'medium',
  });
});
