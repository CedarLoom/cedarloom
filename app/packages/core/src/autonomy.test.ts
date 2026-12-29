import { userErrors } from '@cedarloom/config/config';
import { ACTIONS, rowOrderErrors } from '@cedarloom/config/action-rows';
import { expect, it } from 'vitest';
import {
  actionChange,
  actionRows,
  levelDisorder,
  objectOf,
  reachOf,
  stopsOf,
  tellingOf,
  withAnswer,
  withAutonomy,
  withoutCells,
  withReach,
  withTelling,
} from './autonomy.ts';
import type { SettingValues } from './settings.ts';

const user = (autonomy: SettingValues, app?: SettingValues): SettingValues => ({
  autonomy,
  ...(app !== undefined && { watch: { repos: { 'acme/app': { autonomy: app } } } }),
});
const ready = (answer: string) => ({ actions: { ready: answer } });
const rowOf = (config: SettingValues, action: string) => actionRows(config).find((row) => row.action === action);
const answersOf = (config: SettingValues, action: string) => rowOf(config, action)?.cells.map(({ answer }) => answer);
type Slid = 'merge' | 'questions' | 'cappedStop' | 'ready';
const slid = (config: SettingValues, action: Slid) => {
  const row = rowOf(config, action);
  if (row === undefined) throw new Error(`no row of ${action}`);
  return row;
};
const actionsOf = (config: SettingValues) => objectOf(objectOf(config['autonomy'])['actions']);
// The user config with `action` up to `reach`.
const reached = (config: SettingValues, action: Slid, reach: 'none' | 'low' | 'medium' | 'high' | 'full') =>
  withAutonomy(config, { actions: withReach(actionsOf(config), slid(config, action), reach) });
const set = (actions: SettingValues, action: 'closes' | 'dispatch') =>
  actionChange(actions, withAnswer(actions, action, 'notify'));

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

it('a level that an own answer would leave out of order says where', () => {
  const own = withAutonomy(user({ actions: { merge: { high: 'ask' } } }), { level: 'full' });
  expect(levelDisorder(own)).toMatchObject({ action: 'merge', lower: 'high', higher: 'critical', of: null });
  expect(levelDisorder(withAutonomy(own, { level: 'high' }))).toBeNull();
});

const at = (autonomy: SettingValues, action: Slid) => reachOf(slid(user(autonomy), action));

it('a slider reads the highest risk that needs no question, and one of a capped run stops at medium and critical alone', () => {
  expect(at({}, 'merge')).toBe('none');
  expect(at({ level: 'medium', actions: { merge: { high: 'allow' } } }, 'merge')).toBe('high');
  expect(at({ level: 'high', actions: { questions: 'allow' } }, 'questions')).toBe('full');
  expect(stopsOf('cappedStop')).toEqual(['none', 'medium', 'full']);
  expect(['none', 'low', 'medium', 'high', 'full'].map((level) => at({ level }, 'cappedStop'))).toEqual([
    'none',
    'none',
    'medium',
    'medium',
    'full',
  ]);
});

it('a stop writes the whole row, tells as the row did and keeps its lists and comments', () => {
  const row = { low: 'notify', medium: 'notify', high: 'ask', critical: 'ask' };
  const actions = { closes: 'ask', merge: 'notify' };
  expect(actionsOf(reached(user({ actions }), 'merge', 'medium'))).toEqual({ closes: 'ask', merge: row });
  expect(actionsOf(reached(user({}), 'merge', 'none'))).toEqual({ merge: 'ask' });
  const silent = user({ actions: { questions: { low: 'allow' } } });
  expect(answersOf(reached(silent, 'questions', 'high'), 'questions')).toEqual(['allow', 'allow', 'allow', 'ask']);
  const some = user({ actions: { questions: { low: 'allow', medium: 'notify' } } });
  expect(answersOf(reached(some, 'questions', 'high'), 'questions')).toEqual(['allow', 'notify', 'notify', 'ask']);
  const block = [{ label: 'ready' }];
  const held = { merge: { '//': 'mine', low: 'notify' }, ready: { block } };
  expect(actionsOf(reached(user({ actions: held }), 'ready', 'medium'))).toEqual({ ...held, ready: { block, ...row } });
  expect(actionChange(held, actionsOf(reached(user({ actions: held }), 'merge', 'medium')))).toMatchObject({
    path: ['autonomy', 'actions', 'merge'],
    value: { '//': 'mine', ...row },
    reach: { upTo: 'medium', tells: 'all' },
  });
});

it('telling changes only what the action does without a question', () => {
  const config = user({ level: 'medium' });
  const silent = withAutonomy(config, { actions: withTelling(undefined, slid(config, 'merge'), false) });
  expect(answersOf(silent, 'merge')).toEqual(['allow', 'allow', 'ask', 'ask']);
  expect(tellingOf(slid(silent, 'merge'))).toBe('none');
  expect(actionsOf(silent)).toEqual({ merge: { low: 'allow', medium: 'allow', high: 'ask', critical: 'ask' } });
  const told = withAutonomy(silent, { actions: withTelling(actionsOf(silent), slid(silent, 'merge'), true) });
  expect(answersOf(told, 'merge')).toEqual(['notify', 'notify', 'ask', 'ask']);
});

const LEVELS = ['none', 'low', 'medium', 'high', 'full', 'careful'].map((level) =>
  user({ level, levels: { careful: { merge: { low: 'allow' }, ready: { low: 'allow', medium: 'notify' } } } }),
);
// Every stop of every slider, over each level.
const everyStop = LEVELS.flatMap((config) =>
  (['merge', 'questions', 'cappedStop', 'ready'] as const).flatMap((action) =>
    stopsOf(action).map((reach) => ({ action, reach, config: reached(config, action, reach) })),
  ),
);
const refused = (configs: readonly SettingValues[]): string[] =>
  configs.flatMap((config) => [...userErrors(config), ...rowOrderErrors(config)]);

it('cedarloom loads every answer a pick writes, over each level', () => {
  const silent = everyStop.map(({ action, config }) =>
    withAutonomy(config, { actions: withTelling(actionsOf(config), slid(config, action), false) }),
  );
  const answered = LEVELS.flatMap((config) =>
    actionRows(config)
      .filter(({ readAt }) => readAt !== null)
      .flatMap(({ action }) =>
        (['ask', 'notify', 'allow'] as const).map((answer) =>
          withAutonomy(config, { actions: withAnswer(undefined, action, answer) }),
        ),
      ),
  );
  expect(refused([...everyStop.map(({ config }) => config), ...silent, ...answered])).toEqual([]);
  expect(refused([user({ actions: { merge: { critical: 'notify' } } })])).toHaveLength(1);
});

it('critical work asks at every stop but the last', () => {
  for (const { action, reach, config } of everyStop)
    expect([action, reach, answersOf(config, action)?.at(-1) === 'ask']).toEqual([action, reach, reach !== 'full']);
});

it('the group of what no built-in level reaches holds each action that asks at full, and no other', () => {
  const rows = actionRows(user({ level: 'full' }));
  expect(rows).toHaveLength(ACTIONS.length);
  for (const { action, group, cells } of rows)
    expect([action, cells.every(({ answer }) => answer === 'ask')]).toEqual([action, group === 'optIn']);
});
