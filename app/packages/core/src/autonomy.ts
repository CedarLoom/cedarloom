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

/** What may merge by itself, as the level of autonomy whose merge row lets it: from nothing to everything. */
export const MERGE_CHOICES = AUTONOMY;
export type MergeChoice = Autonomy;
export type { Action, Answer, Disorder, Risk };

/** The groups the table of actions shows, in order. */
export const ACTION_GROUPS = ['merges', 'work', 'other'] as const;
type ActionGroup = (typeof ACTION_GROUPS)[number];

const GROUP_OF: Record<Action, ActionGroup> = {
  merge: 'merges',
  sensitivePaths: 'merges',
  dependencies: 'merges',
  ciPaths: 'merges',
  hookPaths: 'merges',
  gatePaths: 'merges',
  trustPaths: 'merges',
  providerPaths: 'merges',
  supplyChainPaths: 'merges',
  questions: 'work',
  cappedStop: 'work',
  ready: 'work',
  plans: 'work',
  closes: 'other',
  removals: 'other',
  release: 'other',
  dispatch: 'other',
  configEdits: 'other',
};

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
  cells: ActionCell[];
  /** The one risk the action is always read at, null for one read at several. */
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

/** An action's answers and lists as its row sets them, one answer standing for every risk. */
export const setCells = (row: JsonValue | undefined): Record<string, JsonValue> =>
  typeof row === 'string' ? Object.fromEntries(RISKS.map((risk) => [risk, row])) : objectOf(row);

const actionsIn = (user: SettingValues): Record<string, JsonValue> => objectOf(objectOf(user['autonomy'])['actions']);

/** A row per action, in groups: `resolve` gives what applies of it, `actions` what the table's own place sets. */
export const rowsOf = (
  actions: JsonValue | undefined,
  resolve: (
    action: Action,
  ) => Pick<ActionRow, 'scope'> & Partial<Pick<ActionRow, 'narrowed' | 'narrowable'>> & { row: Record<Risk, Answer> },
): ActionRow[] =>
  ACTIONS.map((action) => {
    const { row, scope, narrowed = false, narrowable = false } = resolve(action);
    const own = setCells(objectOf(actions)[action]);
    const cells = RISKS.map((risk) => ({ risk, answer: row[risk], isOwn: own[risk] !== undefined }));
    return {
      action,
      title: ACTION_TITLES[action],
      group: GROUP_OF[action],
      cells,
      readAt: READ_AT[action] ?? null,
      scope,
      narrowed,
      narrowable,
    };
  }).toSorted((a, b) => ACTION_GROUPS.indexOf(a.group) - ACTION_GROUPS.indexOf(b.group));

/** Each action as the user config answers it, by the rules cedarloom's loader resolves it with. */
export const actionRows = (user: SettingValues): ActionRow[] =>
  rowsOf(actionsIn(user), (action) => userRow(user, action));

/** The actions with one cell set: a row of one answer for every risk is spelled out, any other keeps its other cells. */
export const withCell = (
  actions: JsonValue | undefined,
  { action, risk, answer }: { action: Action; risk: Risk; answer: Answer },
): Record<string, JsonValue> => {
  const all = objectOf(actions);
  return { ...all, [action]: { ...setCells(all[action]), [risk]: answer } };
};

/** What merges by itself where the merge row holds `cells`. */
export const mergeChoice = (cells: readonly Pick<ActionCell, 'risk' | 'answer'>[]): MergeChoice =>
  levelOf({ ...presetRow('none'), ...Object.fromEntries(cells.map(({ risk, answer }) => [risk, answer])) });

/** The actions with the merge row that lets `choice` merge by itself. */
export const withMergeChoice = (actions: JsonValue | undefined, choice: MergeChoice): Record<string, JsonValue> => {
  const all = objectOf(actions);
  const [row, held] = [presetRow(choice), all['merge']];
  if (row.low === row.critical && typeof held !== 'object') return { ...all, merge: row.low };
  return { ...all, merge: { ...setCells(held), ...row } };
};

/** The actions without the answers of `action`, whose level's then apply; its lists stay. */
export const withoutCells = (actions: JsonValue | undefined, action: Action): Record<string, JsonValue> => {
  const { [action]: row, ...others } = objectOf(actions);
  const kept = Object.entries(objectOf(row)).filter(([key]) => !RISKS.some((risk) => risk === key));
  return kept.length === 0 ? others : { ...others, [action]: Object.fromEntries(kept) };
};

/** What a change of the actions does: the cell it sets, or the whole row (risk null) it changes or takes out, and its one write. */
export interface ActionChange {
  title: string;
  risk: Risk | null;
  /** The answer the cell gets, null where its level's applies again and for a row. */
  answer: Answer | null;
  /** What merges by itself then, null for another action and where the row leaves a risk out. */
  merges: MergeChoice | null;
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
const rowOver = (from: JsonValue | undefined, to: JsonValue | undefined): JsonValue => {
  const held = objectOf(from);
  const comments = Object.entries(held).filter(([key]) => isComment(key));
  if (typeof to === 'string' && comments.length === 0) return to;
  const set = Object.entries(setCells(to)).filter(([key]) => !isComment(key));
  const kept = [
    ...comments,
    ...set.map(([key, value]) => [key, sameSaved(held[key], value) ? (held[key] ?? value) : value]),
  ];
  return kept.length === 0 ? null : Object.fromEntries(kept);
};

// The actions that differ between `before` and `after`, their comments aside.
const changedActions = (from: Record<string, JsonValue>, to: Record<string, JsonValue>): Action[] =>
  ACTIONS.filter((one) => keysThatDiffer(setCells(from[one]), setCells(to[one])).length > 0);

/** How many actions differ between `before` and `after`. */
export const actionsChanged = (before: JsonValue | undefined, after: JsonValue | undefined): number =>
  changedActions(objectOf(before), objectOf(after)).length;

/** The names of the actions that `actions` sets answers or lists of. */
export const actionTitles = (actions: JsonValue | undefined): string[] =>
  Object.keys(objectOf(actions))
    .filter((action) => !isComment(action))
    .map(actionTitle);

// What a merge row lets merge, null where it leaves a risk out.
const choiceIn = (row: Record<string, JsonValue>): MergeChoice | null => {
  const cells = RISKS.flatMap((risk) =>
    ANSWERS.filter((answer) => answer === row[risk]).map((answer) => ({ risk, answer })),
  );
  return cells.length === RISKS.length ? mergeChoice(cells) : null;
};

/**
 * The change of the one action that differs between `before` and `after`, null for none. `cedarloom config set` takes a single cell only
 * of a row that holds its answers by risk, so a row of one answer for every risk is written whole. Comments are no change and stay.
 */
export const actionChange = (before: JsonValue | undefined, after: JsonValue | undefined): ActionChange | null => {
  const [from, to] = [objectOf(before), objectOf(after)];
  const [action] = changedActions(from, to);
  if (action === undefined) return null;
  const now = setCells(to[action]);
  const changed = keysThatDiffer(setCells(from[action]), now);
  const risk = changed.length === 1 ? (RISKS.find((one) => one === changed[0]) ?? null) : null;
  const answer = ANSWERS.find((one) => risk !== null && one === now[risk]) ?? null;
  const row = ['autonomy', 'actions', action];
  const isCell = risk !== null && typeof from[action] !== 'string' && isObject(to[action]);
  const words = {
    title: ACTION_TITLES[action],
    risk,
    answer,
    merges: action === 'merge' ? choiceIn(now) : null,
    isList: changed.every((key) => !RISKS.some((one) => one === key)),
    isLifted: changed.includes('allow') && now['allow'] === undefined,
    followsLevel: changed.every((key) => now[key] === undefined),
  };
  return isCell
    ? { ...words, path: [...row, risk], value: answer }
    : { ...words, path: row, value: rowOver(from[action], to[action]) };
};

/** An answer a cell may take, and the risk to change first where a higher risk would answer looser than a lower one. */
export interface CellAnswer {
  answer: Answer;
  first: { risk: Risk; of: string | null } | null;
}

/** Each answer a cell at `risk` may take, the strictest first; `disordersOf` finds what an answer would leave out of order. */
export const answersAt = (
  risk: Risk,
  disordersOf: (answer: Answer) => readonly Pick<Disorder, 'lower' | 'higher' | 'of'>[],
): CellAnswer[] =>
  ANSWERS.toReversed().map((answer) => {
    const found = disordersOf(answer);
    // The lowest of the stricter risks below, or the highest of the looser ones above, is the one that can change now.
    const below = found.find(({ higher }) => higher === risk);
    const above = found.findLast(({ lower }) => lower === risk);
    if (below !== undefined) return { answer, first: { risk: below.lower, of: below.of } };
    return { answer, first: above === undefined ? null : { risk: above.higher, of: above.of } };
  });

/** Each answer a cell of the user config may take. */
export const cellAnswers = (user: SettingValues, { action, risk }: { action: Action; risk: Risk }): CellAnswer[] =>
  answersAt(risk, (answer) =>
    disorders(withAutonomy(user, { actions: withCell(actionsIn(user), { action, risk, answer }) }), action),
  );

/** Why the user config cannot take the level it holds: an action whose own answers leave a higher risk looser than a lower one. */
export const levelDisorder = (user: SettingValues): (Disorder & { title: string }) | null => {
  const [found] = ACTIONS.flatMap((action) => disorders(user, action));
  return found === undefined ? null : { ...found, title: ACTION_TITLES[found.action] };
};
