import {
  type Action,
  type AnswerRow,
  contextsOf,
  isGuarded,
  isNarrowed,
  isScoped,
  MATCH_FIELDS,
  mergedRow,
  presetRow,
  rowOver,
  scopeOf,
  settingOf,
  stricter,
  upToOf,
  userRow,
} from '@cedarloom/config/action-rows';
import { AUTONOMY, type Risk } from '@cedarloom/shared/ranks';
import { type ActionRow, objectOf, rowObject, rowsOf, setsAnswer } from './autonomy.ts';
import type { JsonValue } from './canonical-json.ts';
import { isComment, sameSaved } from './same-saved.ts';
import type { SchemaNode, SettingValues } from './settings.ts';

/**
 * Whose actions a table sets, under what applies without them: those of the `watch` entry at `path`, of the user config's own level
 * `name`, or of the cedarloom.json, with its `level`, of the repository whose entry is at `path`.
 */
export type ActionsOf =
  | { kind: 'entry'; path: readonly string[] }
  | { kind: 'level'; name: string }
  | { kind: 'project'; path: readonly string[]; level: JsonValue | undefined };

/** What each action answers with a table's actions in place. */
export interface ActionTable {
  rows: ActionRow[];
  /** The highest risk that may merge by itself, null for none, where what applies without the table's actions bounds it. */
  mergesUpTo?: Risk | null;
}

const withAt = (
  from: JsonValue | undefined,
  [key, ...rest]: readonly string[],
  value: JsonValue | undefined,
): SettingValues => {
  const at = objectOf(from);
  if (key === undefined) return at;
  const next = rest.length === 0 ? value : withAt(at[key], rest, value);
  return next === undefined ? at : { ...at, [key]: next };
};

// The path of an entry as contextsOf names its layers: watch.owners["acme"].repos["acme/app"].
const layerOf = (path: readonly string[]): string =>
  `${path.map((key, at) => (at === 0 || at % 2 === 1 ? `${at === 0 ? '' : '.'}${key}` : `[${JSON.stringify(key)}]`)).join('')}.autonomy.actions`;

// The level of the entry at `path` and the layers of actions that apply there, the most specific last.
const contextAt = (user: SettingValues, path: readonly string[]) => {
  const found = contextsOf(user).find(([, layers]) => layers.at(-1)?.[0] === layerOf(path));
  if (found === undefined) throw new RangeError(`no watch entry at ${path.join('.')}`);
  const [level, layers] = found;
  return { level, layers: layers.map(([, actions]) => actions) };
};

type Resolved = Pick<ActionRow, 'scope'> & { row: AnswerRow };

// What applies with whether the guard, which decides some actions for every repository at once, asks all the same.
const guardedAt = (user: SettingValues, action: Action, resolved: Resolved) => ({
  ...resolved,
  narrowed: isNarrowed(user, action, resolved),
  narrowable: isGuarded(action),
});

// What applies of an action in the entry at `path`.
const resolvedAt = (user: SettingValues, path: readonly string[]): ((action: Action) => Resolved) => {
  const { level, layers } = contextAt(user, path);
  const { levels = {} } = settingOf(user);
  return (action) => ({
    row: mergedRow(level, levels, layers, action),
    scope: isScoped(action) ? scopeOf(action, [levels[level], ...layers]) : { allow: [], block: [] },
  });
};

const entryTable = (user: SettingValues, path: readonly string[], actions: JsonValue | undefined): ActionTable => {
  const shown = withAt(user, [...path, 'autonomy', 'actions'], actions ?? {});
  const applies = resolvedAt(shown, path);
  return { rows: rowsOf(actions, (action) => guardedAt(shown, action, applies(action))) };
};

const levelTable = (user: SettingValues, name: string, actions: JsonValue | undefined): ActionTable => {
  const { levels = {} } = objectOf(withAt(user, ['autonomy', 'levels', name], actions ?? {})['autonomy']);
  return { rows: rowsOf(actions, (action) => userRow({ autonomy: { level: name, levels } }, action)) };
};

// The stricter answer of two rows at each risk.
const strictest = (one: AnswerRow, other: AnswerRow): AnswerRow => ({
  low: stricter(one.low, other.low),
  medium: stricter(one.medium, other.medium),
  high: stricter(one.high, other.high),
  critical: stricter(one.critical, other.critical),
});
const ANYTHING: AnswerRow = { low: 'allow', medium: 'allow', high: 'allow', critical: 'allow' };

// cedarloom.json only asks more than what applies without it, so an action it leaves out shows that, under its own level.
const projectTable = (
  user: SettingValues,
  { path, level }: Extract<ActionsOf, { kind: 'project' }>,
  actions: JsonValue | undefined,
): ActionTable => {
  const entry = objectOf(path.reduce<JsonValue | undefined>((at, key) => objectOf(at)[key], user));
  const watched = withAt(user, path, entry);
  const applies = resolvedAt(watched, path);
  const named = AUTONOMY.find((one) => one === level);
  const floor = named === undefined ? ANYTHING : presetRow(named);
  const own = settingOf({ autonomy: { actions: objectOf(actions) } }).actions;
  const most = upToOf('merge', strictest(applies('merge').row, floor));
  return {
    mergesUpTo: most === 'ask' ? null : most.upTo,
    rows: rowsOf(actions, (action) => {
      const { row, scope } = applies(action);
      const held = rowOver(ANYTHING, own?.[action]);
      // The merge answer shows what merges, also where cedarloom.json holds a looser one that does not count.
      const isHeld = action !== 'merge' && setsAnswer(objectOf(actions)[action]);
      const lists = isScoped(action) ? scopeOf(action, [own]) : { allow: [], block: [] };
      const added = lists.block.filter(
        (one) => !scope.block.some((other) => JSON.stringify(other) === JSON.stringify(one)),
      );
      return guardedAt(watched, action, {
        row: isHeld ? held : strictest(strictest(row, floor), held),
        scope: { allow: scope.allow, block: [...scope.block, ...added] },
      });
    }),
  };
};

/** The table of the actions of `of`, as `actions` in place of those it holds would answer in the user config `user`. */
export const actionTable = (user: SettingValues, of: ActionsOf, actions: JsonValue | undefined): ActionTable => {
  if (of.kind === 'entry') return entryTable(user, of.path, actions);
  return of.kind === 'level' ? levelTable(user, of.name, actions) : projectTable(user, of, actions);
};

/** The lists that narrow an action: the only things it may take, and those it always asks about. */
export const ACTION_LISTS = ['allow', 'block'] as const;
export type ActionList = (typeof ACTION_LISTS)[number];

/** What a list of an action holds in `actions`, undefined for none. */
export const listOf = (actions: JsonValue | undefined, action: Action, list: ActionList): JsonValue | undefined =>
  rowObject(objectOf(actions)[action])[list];

/** The actions with a list of one of them set, or without it where it is empty. */
export const withList = (
  actions: JsonValue | undefined,
  { action, list, items }: { action: Action; list: ActionList; items: JsonValue[] },
): Record<string, JsonValue> => {
  const { [action]: row, ...others } = objectOf(actions);
  const { [list]: _held, ...kept } = rowObject(row);
  const next = items.length === 0 ? kept : { ...kept, [list]: items };
  return Object.keys(next).length === 0 ? others : { ...others, [action]: next };
};

/** The schema of a list of an action, from the schema `node` of the actions; undefined where they take none, as `allow` in cedarloom.json. */
export const listNode = (node: SchemaNode, action: Action, list: ActionList): SchemaNode | undefined => {
  if (!isScoped(action)) return undefined;
  const fields = MATCH_FIELDS[action].join(' ');
  const isList = (one: SchemaNode | undefined): boolean =>
    Object.keys(one?.items?.properties ?? {}).join(' ') === fields;
  const find = (at: SchemaNode | undefined): SchemaNode | undefined => {
    const held = at?.properties?.[list];
    if (isList(held)) return held;
    for (const form of at?.anyOf ?? []) {
      const found = find(form);
      if (found !== undefined) return found;
    }
    return undefined;
  };
  const other = node.additionalProperties;
  return find(node.properties?.[action] ?? (typeof other === 'object' ? other : undefined));
};

/** What a change of the own levels does: the one level it adds, changes or takes out, undefined where it is not there before or after; null for none. */
export const levelChange = (
  before: JsonValue | undefined,
  after: JsonValue | undefined,
): { name: string; before: JsonValue | undefined; after: JsonValue | undefined } | null => {
  const [from, to] = [objectOf(before), objectOf(after)];
  const name = [...new Set([...Object.keys(from), ...Object.keys(to)])].find(
    (one) => !isComment(one) && (Object.hasOwn(from, one) !== Object.hasOwn(to, one) || !sameSaved(from[one], to[one])),
  );
  return name === undefined ? null : { name, before: from[name], after: to[name] };
};
