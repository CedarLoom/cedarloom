import {
  ACTION_TITLES,
  type Action,
  ACTIONS,
  type AnswerRow,
  isLevelName,
  ownLevels,
  READ_AT,
  risksOf,
  upToOf,
  userRow,
} from '@cedarloom/config/action-rows';
import { type Answer, ANSWERS, AUTONOMY, type Risk, RISKS } from '@cedarloom/shared/ranks';
import type { JsonValue } from './canonical-json.ts';
import { isComment, sameSaved } from './same-saved.ts';
import type { SettingValues } from './settings.ts';

export { isLevelName };

export type { Action };

/** Where a slider stops: the highest risk that needs no question, or none. */
export type Reach = Risk | 'none';

/** The groups the actions show in, in order: up to a risk, always counted as one risk, and what no built-in level reaches. */
export const ACTION_GROUPS = ['byRisk', 'oneRisk', 'optIn'] as const;
type ActionGroup = (typeof ACTION_GROUPS)[number];

// In the order they show.
const GROUP_OF: Record<Action, ActionGroup> = {
  merge: 'byRisk',
  questions: 'byRisk',
  cappedStop: 'byRisk',
  ready: 'byRisk',
  sensitivePaths: 'oneRisk',
  dependencies: 'oneRisk',
  closes: 'oneRisk',
  removals: 'oneRisk',
  dispatch: 'oneRisk',
  configEdits: 'oneRisk',
  ciPaths: 'optIn',
  hookPaths: 'optIn',
  gatePaths: 'optIn',
  trustPaths: 'optIn',
  providerPaths: 'optIn',
  supplyChainPaths: 'optIn',
  release: 'optIn',
  plans: 'optIn',
};
const SHOWN_AT = Object.keys(GROUP_OF);

const isObject = (value: unknown): value is Record<string, JsonValue> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
/** The object a value is, an empty one for any other. */
export const objectOf = (value: JsonValue | undefined): Record<string, JsonValue> => (isObject(value) ? value : {});

/** What an action answers: at the one risk it is read at, or up to the risk `upTo`, above which it asks; `upTo` is null for the first and where it always asks. */
export interface ActionAnswer {
  answer: Answer;
  upTo: Risk | null;
}

/** An action as the user config answers it in every repository. */
export interface ActionRow extends ActionAnswer {
  action: Action;
  title: string;
  group: ActionGroup;
  /** Whether the table's own actions give the answer. */
  isOwn: boolean;
  /** The risks the action is read at: one of a single one takes an answer without `upTo`. */
  risks: readonly Risk[];
  /** The things it may take, of each list one, and those it always asks about, each by its fields. */
  scope: { allow: Record<string, string>[][]; block: Record<string, string>[] };
  /** Whether a project or an organization answers stricter than this row, which holds in every repository. */
  narrowed: boolean;
  /** Whether one may, as it sets its own autonomy. */
  narrowable: boolean;
  /** The loosest answer that takes effect, where what applies without the table's actions bounds it. */
  most?: ActionAnswer;
}

/** An action's name for a reader; one this app does not know as cedarloom names it. */
export const actionTitle = (action: string): string => {
  const known = ACTIONS.find((one) => one === action);
  return known === undefined ? action : ACTION_TITLES[known];
};

/** The levels a user config may take: the built-in ones, the strictest first, then its own by name. */
export const autonomyLevels = (user: SettingValues): string[] => [...AUTONOMY, ...ownLevels(user)];

/** Whether a level is built in, so not one of a user config's own. */
export const isBuiltInLevel = (level: string): boolean => AUTONOMY.some((one) => one === level);

/** The level of autonomy a user config gives every repository. */
export const autonomyLevel = (user: SettingValues): string => {
  const { level } = objectOf(user['autonomy']);
  return typeof level === 'string' ? level : AUTONOMY[0];
};

/** The user config with other autonomy keys. */
export const withAutonomy = (
  user: SettingValues,
  { level, actions }: { level?: string; actions?: JsonValue },
): SettingValues => ({
  ...user,
  autonomy: {
    ...objectOf(user['autonomy']),
    ...(level !== undefined && { level }),
    ...(actions !== undefined && { actions }),
  },
});

// The keys of a row that hold its answer, beside its lists.
const ANSWER_KEYS = ['answer', 'upTo'] as const;

/** An action's answer and lists as its row sets them: an answer alone is its `answer`. */
export const rowObject = (row: JsonValue | undefined): Record<string, JsonValue> =>
  typeof row === 'string' ? { answer: row } : objectOf(row);

/** Whether a row sets an answer, and not only lists. */
export const setsAnswer = (row: JsonValue | undefined): boolean =>
  ANSWER_KEYS.some((key) => rowObject(row)[key] !== undefined);

const actionsIn = (user: SettingValues): Record<string, JsonValue> => objectOf(objectOf(user['autonomy'])['actions']);

// The answer of a resolved row, as one value.
const answerOf = (action: Action, row: AnswerRow): ActionAnswer => {
  const readAt = READ_AT[action];
  if (readAt !== undefined) return { answer: row[readAt], upTo: null };
  const set = upToOf(action, row);
  return set === 'ask' ? { answer: set, upTo: null } : { answer: set.answer ?? 'notify', upTo: set.upTo };
};

/** A row per action, in groups: `resolve` gives what applies of it, `actions` what the table's own place sets. */
export const rowsOf = (
  actions: JsonValue | undefined,
  resolve: (
    action: Action,
  ) => Pick<ActionRow, 'scope'> &
    Partial<Pick<ActionRow, 'narrowed' | 'narrowable'>> & { row: AnswerRow; most?: AnswerRow },
): ActionRow[] =>
  ACTIONS.map((action) => {
    const { row, scope, most, narrowed = false, narrowable = false } = resolve(action);
    return {
      action,
      title: ACTION_TITLES[action],
      group: GROUP_OF[action],
      ...answerOf(action, row),
      isOwn: setsAnswer(objectOf(actions)[action]),
      risks: risksOf(action),
      scope,
      narrowed,
      narrowable,
      ...(most !== undefined && { most: answerOf(action, most) }),
    };
  }).toSorted((a, b) => SHOWN_AT.indexOf(a.action) - SHOWN_AT.indexOf(b.action));

/** Each action as the user config answers it, by the rules cedarloom's loader resolves it with. */
export const actionRows = (user: SettingValues): ActionRow[] =>
  rowsOf(actionsIn(user), (action) => userRow(user, action));

// A row without its answer: its lists and comments.
const withoutAnswer = (row: JsonValue | undefined): Record<string, JsonValue> =>
  Object.fromEntries(Object.entries(objectOf(row)).filter(([key]) => !ANSWER_KEYS.some((one) => one === key)));

/** The actions with the answer of one set, beside its lists where it has some. */
export const withAnswer = (
  actions: JsonValue | undefined,
  { action, answer, upTo }: { action: Action } & ActionAnswer,
): Record<string, JsonValue> => {
  const all = objectOf(actions);
  const kept = withoutAnswer(all[action]);
  if (upTo !== null) {
    return { ...all, [action]: { ...kept, upTo, ...(answer !== 'notify' && { answer }) } };
  }
  return { ...all, [action]: Object.keys(kept).length === 0 ? answer : { ...kept, answer } };
};

/** The answer of `row` moved to a stop of its slider: it tells the user as before, and always where what bounds it tells. */
export const answerUpTo = ({ answer, most }: Pick<ActionRow, 'answer' | 'most'>, reach: Reach): ActionAnswer =>
  reach === 'none'
    ? { answer: 'ask', upTo: null }
    : { answer: answer === 'allow' && (most?.answer ?? 'allow') === 'allow' ? 'allow' : 'notify', upTo: reach };

/** Whether an answer is looser than any that takes effect. */
export const isOver = ({ most, risks }: Pick<ActionRow, 'most' | 'risks'>, { answer, upTo }: ActionAnswer): boolean => {
  if (most === undefined || answer === 'ask') return false;
  if (ANSWERS.indexOf(answer) < ANSWERS.indexOf(most.answer)) return true;
  return upTo !== null && most.upTo !== null && risks.indexOf(upTo) > risks.indexOf(most.upTo);
};

/** The actions without the answer of `action`, whose level's then applies; its lists stay. */
export const withoutOwnAnswer = (actions: JsonValue | undefined, action: Action): Record<string, JsonValue> => {
  const { [action]: row, ...others } = objectOf(actions);
  const kept = withoutAnswer(row);
  return Object.keys(kept).length === 0 ? others : { ...others, [action]: kept };
};

/** What a change of the actions does to the one action it changes, and its one write. */
export interface ActionChange {
  action: Action;
  title: string;
  /** Whether it answers up to a risk, so it has a slider. */
  isSlid: boolean;
  /** The answer the action has then, null where what applies without the row counts again. */
  answer: ActionAnswer | null;
  /** Whether a list of the action changes, and no answer. */
  isList: boolean;
  /** Whether the list of the only things the action may take goes. */
  isLifted: boolean;
  path: string[];
  value: JsonValue;
}

// The answers and lists of a row that differ, its comments aside.
const keysThatDiffer = (one: Record<string, JsonValue>, other: Record<string, JsonValue>): string[] =>
  [...new Set([...Object.keys(one), ...Object.keys(other)])].filter(
    (key) => !isComment(key) && !sameSaved(one[key], other[key]),
  );

// The row `to` as it is written over `from`, whose comments and unchanged lists stay as they are; null for none.
const rowOver = (from: JsonValue | undefined, to: JsonValue | undefined): JsonValue => {
  const held = objectOf(from);
  const comments = Object.entries(held).filter(([key]) => isComment(key));
  if (typeof to === 'string' && comments.length === 0) return to;
  const set = Object.entries(rowObject(to)).filter(([key]) => !isComment(key));
  const kept = [
    ...comments,
    ...set.map(([key, value]) => [key, sameSaved(held[key], value) ? (held[key] ?? value) : value]),
  ];
  return kept.length === 0 ? null : Object.fromEntries(kept);
};

// The actions that differ between `before` and `after`, their comments aside.
const changedActions = (from: Record<string, JsonValue>, to: Record<string, JsonValue>): Action[] =>
  ACTIONS.filter((one) => keysThatDiffer(rowObject(from[one]), rowObject(to[one])).length > 0);

/** How many actions differ between `before` and `after`. */
export const actionsChanged = (before: JsonValue | undefined, after: JsonValue | undefined): number =>
  changedActions(objectOf(before), objectOf(after)).length;

/** The names of the actions that `actions` sets answers or lists of. */
export const actionTitles = (actions: JsonValue | undefined): string[] =>
  Object.keys(objectOf(actions))
    .filter((action) => !isComment(action))
    .map(actionTitle);

// The answer a row sets, null for one of lists alone.
const answerIn = (row: Record<string, JsonValue>): ActionAnswer | null => {
  const [answer, upTo] = [ANSWERS.find((one) => one === row['answer']), RISKS.find((one) => one === row['upTo'])];
  if (upTo !== undefined) return { answer: answer ?? 'notify', upTo };
  return answer === undefined ? null : { answer, upTo: null };
};

/**
 * The change of the one action that differs between `before` and `after`, null for none. An answer beside lists is written alone, any other
 * row whole, as an answer up to a risk is two keys. Comments are no change and stay.
 */
export const actionChange = (before: JsonValue | undefined, after: JsonValue | undefined): ActionChange | null => {
  const [from, to] = [objectOf(before), objectOf(after)];
  const [action] = changedActions(from, to);
  if (action === undefined) return null;
  const now = rowObject(to[action]);
  const changed = keysThatDiffer(rowObject(from[action]), now);
  const row = ['autonomy', 'actions', action];
  const words = {
    action,
    isSlid: READ_AT[action] === undefined,
    title: ACTION_TITLES[action],
    answer: answerIn(now),
    isList: changed.every((name) => !ANSWER_KEYS.some((one) => one === name)),
    isLifted: changed.includes('allow') && now['allow'] === undefined,
  };
  const isAlone =
    !words.isSlid && changed.join(' ') === 'answer' && typeof from[action] !== 'string' && isObject(to[action]);
  return isAlone
    ? { ...words, path: [...row, 'answer'], value: now['answer'] ?? null }
    : { ...words, path: row, value: rowOver(from[action], to[action]) };
};
