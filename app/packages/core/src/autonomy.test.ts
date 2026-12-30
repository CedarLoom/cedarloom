import { ACTIONS } from '@cedarloom/config/action-rows';
import { userErrors } from '@cedarloom/config/config';
import { expect, it } from 'vitest';
import {
  actionChange,
  actionRows,
  answerUpTo,
  isOver,
  withAnswer,
  withAutonomy,
  withoutOwnAnswer,
} from './autonomy.ts';
import type { SettingValues } from './settings.ts';

const user = (autonomy: SettingValues, app?: SettingValues): SettingValues => ({
  autonomy,
  ...(app !== undefined && { repos: { 'acme/app': { workMode: 'maintain', autonomy: app } } }),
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

it('a stop tells as the row did, always where what bounds it tells, and none looser than that can be picked', () => {
  const most = { answer: 'notify', upTo: 'medium' } as const;
  const risks = ['low', 'medium', 'high', 'critical'] as const;
  expect(answerUpTo({ answer: 'ask' }, 'medium')).toEqual({ answer: 'notify', upTo: 'medium' });
  expect(answerUpTo({ answer: 'allow' }, 'high')).toEqual({ answer: 'allow', upTo: 'high' });
  expect(answerUpTo({ answer: 'allow' }, 'none')).toEqual({ answer: 'ask', upTo: null });
  expect(answerUpTo({ answer: 'allow', most }, 'low')).toEqual({ answer: 'notify', upTo: 'low' });
  expect(isOver({ most, risks }, { answer: 'notify', upTo: 'medium' })).toBe(false);
  expect(isOver({ most, risks }, { answer: 'notify', upTo: 'high' })).toBe(true);
  expect(isOver({ most, risks }, { answer: 'allow', upTo: 'low' })).toBe(true);
  expect(isOver({ most: { answer: 'ask', upTo: null }, risks }, { answer: 'notify', upTo: 'low' })).toBe(true);
  expect(isOver({ risks }, { answer: 'allow', upTo: 'critical' })).toBe(false);
});

const LEVELS = ['none', 'low', 'medium', 'high', 'full', 'careful'].map((level) =>
  user({ level, levels: { careful: { merge: { upTo: 'low', answer: 'allow' }, ready: { upTo: 'medium' } } } }),
);
// Every stop of every slider, telling or not, over each level.
const everyStop = LEVELS.flatMap((config) =>
  actionRows(config)
    .filter(({ risks }) => risks.length > 1)
    .flatMap(({ action, risks }) =>
      (['none', ...risks] as const).flatMap((reach) =>
        (['notify', 'allow'] as const).map((answer) => {
          const actions = withAnswer(undefined, { action, ...answerUpTo({ answer }, reach) });
          return { action, reach, config: withAutonomy(config, { actions }) };
        }),
      ),
    ),
);

it('cedarloom loads every answer a pick writes, over each level', () => {
  const answered = LEVELS.flatMap((config) =>
    actionRows(config)
      .filter(({ risks }) => risks.length === 1)
      .flatMap(({ action }) =>
        (['ask', 'notify', 'allow'] as const).map((answer) =>
          withAutonomy(config, { actions: withAnswer(undefined, { action, answer, upTo: null }) }),
        ),
      ),
  );
  expect([...everyStop.map(({ config }) => config), ...answered].flatMap((config) => userErrors(config))).toEqual([]);
  expect(userErrors(user({ actions: { merge: 'notify' } }))).not.toEqual([]);
});

it('critical work asks at every stop but the last', () => {
  expect(new Set(everyStop.map(({ action }) => action))).toEqual(
    new Set(['merge', 'questions', 'cappedStop', 'ready']),
  );
  for (const { action, reach, config } of everyStop)
    expect([action, reach, rowOf(config, action)?.upTo ?? 'none']).toEqual([action, reach, reach]);
});

it('the group of what no built-in level reaches holds each action that asks at full, and no other', () => {
  const rows = actionRows(user({ level: 'full' }));
  expect(rows).toHaveLength(ACTIONS.length);
  for (const { action, group, answer } of rows) expect([action, answer === 'ask']).toEqual([action, group === 'optIn']);
});
