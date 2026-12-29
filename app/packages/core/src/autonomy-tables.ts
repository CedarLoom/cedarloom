import {
  type Action,
  contextsOf,
  disorders,
  isGuarded,
  isNarrowed,
  isScoped,
  MATCH_FIELDS,
  mergedRow,
  presetRow,
  READ_AT,
  scopeOf,
  settingOf,
  stricter,
  userRow,
} from '@cedarloom/config/action-rows';
import { type Answer, ANSWERS, AUTONOMY, type Risk, RISKS } from '@cedarloom/shared/ranks';
import { type ActionRow, actionRows, objectOf, rowsOf, setCells, withAutonomy } from './autonomy.ts';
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

/** What each action answers with a place's actions set, and what stands against a change of them. */
export interface ActionTable {
  rows: ActionRow[];
  /**
   * What keeps `action` from what `actions` would set: the place `of` whose own answers would then be looser at a higher risk, or null
   * for a cedarloom.json, which only asks more than what applies without it.
   */
  refused: (action: Action, actions: JsonValue) => { of: string | null } | null;
}

// The place whose answers of `action` the user config `user` leaves out of order; `at` names its own actions.
const outOfOrder = (user: SettingValues, action: Action, at: string): { of: string } | null => {
  const [found] = disorders(user, action);
  return found === undefined ? null : { of: found.of ?? at };
};

/** The table of the user config's own actions, which hold in every repository. */
export const userTable = (user: SettingValues): ActionTable => ({
  rows: actionRows(user),
  refused: (action, actions) => outOfOrder(withAutonomy(user, { actions }), action, 'autonomy.actions'),
});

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

type Resolved = Pick<ActionRow, 'scope'> & { row: Record<Risk, Answer> };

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
  const holding = (held: JsonValue | undefined) => withAt(user, [...path, 'autonomy', 'actions'], held ?? {});
  const shown = holding(actions);
  const applies = resolvedAt(shown, path);
  return {
    rows: rowsOf(actions, (action) => guardedAt(shown, action, applies(action))),
    refused: (action, next) => outOfOrder(holding(next), action, path.join('.')),
  };
};

const levelTable = (user: SettingValues, name: string, actions: JsonValue | undefined): ActionTable => {
  const holding = (held: JsonValue | undefined) => withAt(user, ['autonomy', 'levels', name], held ?? {});
  const { levels = {} } = objectOf(holding(actions)['autonomy']);
  const alone: SettingValues = { autonomy: { level: name, levels } };
  return {
    rows: rowsOf(actions, (action) => userRow(alone, action)),
    refused: (action, next) => outOfOrder(holding(next), action, 'autonomy.actions'),
  };
};

// cedarloom.json only asks more than what applies without it, so a cell it leaves out shows that, under its own level.
const projectTable = (
  user: SettingValues,
  { path, level }: Extract<ActionsOf, { kind: 'project' }>,
  actions: JsonValue | undefined,
): ActionTable => {
  const entry = objectOf(path.reduce<JsonValue | undefined>((at, key) => objectOf(at)[key], user));
  const watched = withAt(user, path, entry);
  const applies = resolvedAt(watched, path);
  const named = AUTONOMY.find((one) => one === level);
  const own = settingOf({ autonomy: { actions: objectOf(actions) } }).actions;
  const floorAt = (risk: Risk): Answer => (named === undefined ? 'allow' : presetRow(named)[risk]);
  return {
    rows: rowsOf(actions, (action) => {
      const { row, scope } = applies(action);
      const set = setCells(action, objectOf(actions)[action]);
      // As the loader does, a risk answers at least as strict as the one below it.
      let below: Answer = 'allow';
      const cells = RISKS.map((risk): [Risk, Answer] => {
        const held = ANSWERS.find((answer) => answer === (set[risk] ?? set['answer']));
        below = [row[risk], floorAt(risk), held ?? 'allow'].reduce(stricter, below);
        // What counts, also where cedarloom.json holds a looser answer.
        return [risk, below];
      });
      const lists = isScoped(action) ? scopeOf(action, [own]) : { allow: [], block: [] };
      const added = lists.block.filter(
        (one) => !scope.block.some((held) => JSON.stringify(held) === JSON.stringify(one)),
      );
      return guardedAt(watched, action, {
        row: { ...row, ...Object.fromEntries(cells) },
        scope: { allow: scope.allow, block: [...scope.block, ...added] },
      });
    }),
    refused: (action, next) => {
      const { row } = applies(action);
      const set = setCells(action, objectOf(next)[action]);
      const isLooser = RISKS.filter((risk) => (READ_AT[action] ?? risk) === risk).some((risk) => {
        const held = ANSWERS.find((answer) => answer === (set[risk] ?? set['answer']));
        const most = stricter(row[risk], floorAt(risk));
        return held !== undefined && stricter(held, most) !== held;
      });
      return isLooser ? { of: null } : null;
    },
  };
};

/** The table of the actions of `of`, as `actions` in place of those it holds would answer in the user config `user`. */
export const actionTable = (user: SettingValues, of: ActionsOf, actions: JsonValue | undefined): ActionTable => {
  if (of.kind === 'entry') return entryTable(user, of.path, actions);
  return of.kind === 'level' ? levelTable(user, of.name, actions) : projectTable(user, of, actions);
};

/** An action that answers looser at a risk than before, by its answer or by one of its lists. */
export interface Loosened {
  action: Action;
  risk: Risk;
  from: Answer;
  to: Answer;
  /** Whether the table's own actions gave the answer before. */
  wasOwn: boolean;
}

type Scope = ActionRow['scope'];
const holdsAll = (list: Scope['block'], items: Scope['block']): boolean =>
  items.every((item) => list.some((held) => sameSaved(held, item)));

// Whether an action takes more things: one it always asked about goes, or a list of the only things it may take goes or grows.
const takesMore = (before: Scope, after: Scope): boolean =>
  !holdsAll(after.block, before.block) ||
  !before.allow.every((only) => after.allow.some((next) => holdsAll(only, next)));

/** Where the rows `after` let more happen without the user than the rows `before`; a list counts where its action does not ask anyway. */
export const loosenedCells = (before: readonly ActionRow[], after: readonly ActionRow[]): Loosened[] =>
  after.flatMap(({ action, cells, scope }) => {
    const held = before.find((row) => row.action === action);
    if (held === undefined) return [];
    const more = takesMore(held.scope, scope);
    return cells.flatMap(({ risk, answer: to }) => {
      const was = held.cells.find((cell) => cell.risk === risk);
      if (was === undefined) return [];
      const isLooser = ANSWERS.indexOf(to) < ANSWERS.indexOf(was.answer) || (more && to !== 'ask');
      return isLooser ? [{ action, risk, from: was.answer, to, wasOwn: was.isOwn }] : [];
    });
  });

/** The lists that narrow an action: the only things it may take, and those it always asks about. */
export const ACTION_LISTS = ['allow', 'block'] as const;
export type ActionList = (typeof ACTION_LISTS)[number];

/** What a list of an action holds in `actions`, undefined for none. */
export const listOf = (actions: JsonValue | undefined, action: Action, list: ActionList): JsonValue | undefined =>
  setCells(action, objectOf(actions)[action])[list];

/** The actions with a list of one of them set, or without it where it is empty. */
export const withList = (
  actions: JsonValue | undefined,
  { action, list, items }: { action: Action; list: ActionList; items: JsonValue[] },
): Record<string, JsonValue> => {
  const { [action]: row, ...others } = objectOf(actions);
  const { [list]: _held, ...kept } = setCells(action, row);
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
