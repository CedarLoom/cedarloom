import {
  ACTION_TITLES,
  type Action,
  ACTIONS,
  disorders,
  type Disorder,
  isLevelName,
  levelOf,
  ownLevels,
  presetRow,
  READ_AT,
  userRow,
} from '@cedarloom/config/action-rows';
import { type Answer, ANSWERS, AUTONOMY, type Autonomy, type Risk, RISKS } from '@cedarloom/shared/ranks';
import type { JsonValue } from './canonical-json.ts';
import { isComment, sameSaved } from './same-saved.ts';
import type { SettingValues } from './settings.ts';

export { isLevelName };

/** Up to which risk an action needs no question, as the level of autonomy that reaches it: from none to all. */
export type Reach = Autonomy;
export type { Action, Answer, Disorder, Risk };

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

/** What an action answers at a risk, and whether the user config's own actions give that answer, over every level. */
interface ActionCell {
  risk: Risk;
  answer: Answer;
  isOwn: boolean;
}

/** An action as the user config answers it in every repository. */
export interface ActionRow {
  action: Action;
  title: string;
  group: ActionGroup;
  /** Its answer at each risk, or the one at `readAt`. */
  cells: ActionCell[];
  /** The one risk the action is always read at, so it takes one answer; null for one read at several. */
  readAt: Risk | null;
  /** The things it may take, of each list one, and those it always asks about, each by its fields. */
  scope: { allow: Record<string, string>[][]; block: Record<string, string>[] };
  /** Whether a project or an organization answers stricter than this row, which holds in every repository. */
  narrowed: boolean;
  /** Whether one may, as it sets its own autonomy. */
  narrowable: boolean;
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

// The keys of a row that hold an answer: one per risk, or the one of an action read at one risk.
const ANSWER_KEYS = [...RISKS, 'answer'] as const;

/** An action's answers and lists as its row sets them: an answer alone is its `answer`, or stands for every risk where it is read at several. */
export const setCells = (action: string, row: JsonValue | undefined): Record<string, JsonValue> => {
  if (typeof row !== 'string') return objectOf(row);
  return action in READ_AT ? { answer: row } : Object.fromEntries(RISKS.map((risk) => [risk, row]));
};

/** A row per action, in groups: `resolve` gives what applies of it, `actions` what the table's own place sets. */
export const rowsOf = (
  actions: JsonValue | undefined,
  resolve: (
    action: Action,
  ) => Pick<ActionRow, 'scope'> & Partial<Pick<ActionRow, 'narrowed' | 'narrowable'>> & { row: Record<Risk, Answer> },
): ActionRow[] =>
  ACTIONS.map((action) => {
    const { row, scope, narrowed = false, narrowable = false } = resolve(action);
    const own = setCells(action, objectOf(actions)[action]);
    const readAt = READ_AT[action] ?? null;
    const cells = RISKS.filter((risk) => readAt === null || risk === readAt).map((risk) => ({
      risk,
      answer: row[risk],
      isOwn: own[readAt === null ? risk : 'answer'] !== undefined,
    }));
    return {
      action,
      title: ACTION_TITLES[action],
      group: GROUP_OF[action],
      cells,
      readAt,
      scope,
      narrowed,
      narrowable,
    };
  }).toSorted((a, b) => SHOWN_AT.indexOf(a.action) - SHOWN_AT.indexOf(b.action));

/** Each action as the user config answers it, by the rules cedarloom's loader resolves it with. */
export const actionRows = (user: SettingValues): ActionRow[] =>
  rowsOf(objectOf(user['autonomy'])['actions'], (action) => userRow(user, action));

/** The actions with the one answer of an action read at one risk, beside its lists where it has some. */
export const withAnswer = (
  actions: JsonValue | undefined,
  action: Action,
  answer: Answer,
): Record<string, JsonValue> => {
  const all = objectOf(actions);
  const held = setCells(action, all[action]);
  const isAlone = Object.keys(held).every((key) => key === 'answer');
  return { ...all, [action]: isAlone ? answer : { ...held, answer } };
};

/** Where the slider of an action stops: a capped run counts as medium or critical alone. */
export const stopsOf = (action: Action): readonly Reach[] =>
  action === 'cappedStop' ? ['none', 'medium', 'full'] : AUTONOMY;

type Answered = Pick<ActionRow, 'action'> & { cells: readonly Pick<ActionCell, 'risk' | 'answer'>[] };

/** The stop up to which a row needs no question. */
export const reachOf = ({ action, cells }: Answered): Reach => {
  const level = levelOf({
    ...presetRow('none'),
    ...Object.fromEntries(cells.map(({ risk, answer }) => [risk, answer])),
  });
  return stopsOf(action).findLast((stop) => AUTONOMY.indexOf(stop) <= AUTONOMY.indexOf(level)) ?? 'none';
};

/** Whether the user is told of all, some or none of what a row does without a question; all where it asks at every risk. */
export const tellingOf = ({ cells }: Pick<Answered, 'cells'>): 'all' | 'some' | 'none' => {
  const done = cells.filter(({ answer }) => answer !== 'ask');
  const silent = done.filter(({ answer }) => answer === 'allow').length;
  if (silent === 0) return 'all';
  return silent === done.length ? 'none' : 'some';
};

// The actions with every answer of a row set, as one answer where all are the same and the row holds nothing else.
const withRow = (
  actions: JsonValue | undefined,
  { action, cells }: Answered,
  answerOf: (cell: Answered['cells'][number]) => Answer,
): Record<string, JsonValue> => {
  const all = objectOf(actions);
  const held = all[action];
  const row = cells.map((cell) => [cell.risk, answerOf(cell)] as const);
  const [[, first] = [null, 'ask' as const]] = row;
  if (typeof held !== 'object' && row.every(([, answer]) => answer === first)) return { ...all, [action]: first };
  return { ...all, [action]: { ...setCells(action, held), ...Object.fromEntries(row) } };
};

/** The actions with `row` asking only above `reach`; what it does already tells the user as before, and what is new as that does. */
export const withReach = (actions: JsonValue | undefined, row: Answered, reach: Reach): Record<string, JsonValue> => {
  const added = tellingOf(row) === 'none' ? 'allow' : 'notify';
  const upTo = presetRow(reach);
  return withRow(actions, row, ({ risk, answer }) => {
    if (upTo[risk] === 'ask') return 'ask';
    return answer === 'ask' ? added : answer;
  });
};

/** The actions with `row` telling the user what it does without a question, or only logging it. */
export const withTelling = (actions: JsonValue | undefined, row: Answered, tells: boolean): Record<string, JsonValue> =>
  withRow(actions, row, ({ answer }) => {
    if (answer === 'ask') return 'ask';
    return tells ? 'notify' : 'allow';
  });

/** The actions without the answers of `action`, whose level's then apply; its lists stay. */
export const withoutCells = (actions: JsonValue | undefined, action: Action): Record<string, JsonValue> => {
  const { [action]: row, ...others } = objectOf(actions);
  const kept = Object.entries(objectOf(row)).filter(([key]) => !ANSWER_KEYS.some((one) => one === key));
  return kept.length === 0 ? others : { ...others, [action]: Object.fromEntries(kept) };
};

/** What a change of the actions does: the one answer it sets, or the whole row (answer and risk null) it changes or takes out, and its one write. */
export interface ActionChange {
  action: Action;
  title: string;
  /** The risk of the answer, null for a row and for the one answer of an action read at one risk. */
  risk: Risk | null;
  /** The answer set, null where the level's applies again and for a row. */
  answer: Answer | null;
  /** Up to where it needs no question then and what it tells, null for an action read at one risk and where the row leaves a risk out. */
  reach: { upTo: Reach; tells: ReturnType<typeof tellingOf> } | null;
  /** Whether a list of the action changes, and no answer. */
  isList: boolean;
  /** Whether the list of the only things the action may take goes. */
  isLifted: boolean;
  /** Whether what changes follows the level again. */
  followsLevel: boolean;
  path: string[];
  value: JsonValue;
}

// The answers and lists of a row that differ, its comments aside.
const keysThatDiffer = (one: Record<string, JsonValue>, other: Record<string, JsonValue>): string[] =>
  [...new Set([...Object.keys(one), ...Object.keys(other)])].filter(
    (key) => !isComment(key) && !sameSaved(one[key], other[key]),
  );

// The row `to` as it is written over `from`, whose comments and unchanged lists stay as they are; null for none.
const rowOver = (action: Action, from: JsonValue | undefined, to: JsonValue | undefined): JsonValue => {
  const held = objectOf(from);
  const comments = Object.entries(held).filter(([key]) => isComment(key));
  if (typeof to === 'string' && comments.length === 0) return to;
  const set = Object.entries(setCells(action, to)).filter(([key]) => !isComment(key));
  const kept = [
    ...comments,
    ...set.map(([key, value]) => [key, sameSaved(held[key], value) ? (held[key] ?? value) : value]),
  ];
  return kept.length === 0 ? null : Object.fromEntries(kept);
};

// The actions that differ between `before` and `after`, their comments aside.
const changedActions = (from: Record<string, JsonValue>, to: Record<string, JsonValue>): Action[] =>
  ACTIONS.filter((one) => keysThatDiffer(setCells(one, from[one]), setCells(one, to[one])).length > 0);

/** How many actions differ between `before` and `after`. */
export const actionsChanged = (before: JsonValue | undefined, after: JsonValue | undefined): number =>
  changedActions(objectOf(before), objectOf(after)).length;

/** The names of the actions that `actions` sets answers or lists of. */
export const actionTitles = (actions: JsonValue | undefined): string[] =>
  Object.keys(objectOf(actions))
    .filter((action) => !isComment(action))
    .map(actionTitle);

// What a row reaches, null where it leaves a risk out.
const reachIn = (action: Action, row: Record<string, JsonValue>): ActionChange['reach'] => {
  const cells = RISKS.flatMap((risk) =>
    ANSWERS.filter((answer) => answer === row[risk]).map((answer) => ({ risk, answer })),
  );
  return cells.length === RISKS.length ? { upTo: reachOf({ action, cells }), tells: tellingOf({ cells }) } : null;
};

// The one answer among the `changed` keys of a row: its key, its risk and what it is `now`, each null for a list and for several.
const answerIn = (changed: readonly string[], now: Record<string, JsonValue>) => {
  const key = changed.length === 1 ? (ANSWER_KEYS.find((one) => one === changed[0]) ?? null) : null;
  const answer = ANSWERS.find((one) => key !== null && one === now[key]) ?? null;
  return { key, risk: key === 'answer' ? null : key, answer };
};

/**
 * The change of the one action that differs between `before` and `after`, null for none. `cedarloom config set` takes a single answer only
 * of a row that is an object, so a row that is an answer alone is written whole. Comments are no change and stay.
 */
export const actionChange = (before: JsonValue | undefined, after: JsonValue | undefined): ActionChange | null => {
  const [from, to] = [objectOf(before), objectOf(after)];
  const [action] = changedActions(from, to);
  if (action === undefined) return null;
  const now = setCells(action, to[action]);
  const changed = keysThatDiffer(setCells(action, from[action]), now);
  const { key, risk, answer } = answerIn(changed, now);
  const row = ['autonomy', 'actions', action];
  const isCell = key !== null && typeof from[action] !== 'string' && isObject(to[action]);
  const words = {
    action,
    title: ACTION_TITLES[action],
    risk,
    answer,
    reach: reachIn(action, now),
    isList: changed.every((name) => !ANSWER_KEYS.some((one) => one === name)),
    isLifted: changed.includes('allow') && now['allow'] === undefined,
    followsLevel: changed.every((name) => now[name] === undefined),
  };
  return isCell
    ? { ...words, path: [...row, key], value: answer }
    : { ...words, path: row, value: rowOver(action, from[action], to[action]) };
};

/** Why the user config cannot take the level it holds: an action whose own answers leave a higher risk looser than a lower one. */
export const levelDisorder = (user: SettingValues): (Disorder & { title: string }) | null => {
  const [found] = ACTIONS.flatMap((action) => disorders(user, action));
  return found === undefined ? null : { ...found, title: ACTION_TITLES[found.action] };
};
