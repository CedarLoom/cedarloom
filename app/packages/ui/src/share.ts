import {
  EntrySetting,
  isComment,
  type JsonValue,
  rowObject,
  sameSaved,
  type SchemaNode,
  type SettingField,
  settingFields,
  settingRefusal,
  type SettingsRead,
  type SharedFile,
} from '@cedarloom/core';
import { actionsRate } from './autonomy-actions.tsx';
import { changedSince, inOrder } from './setting-change.tsx';
import { settingWrites } from './setting-map.ts';
import { loosening } from './setting-rank.ts';
import { text } from './message.ts';
import { backFrom, inFile, rowOver, valueAt } from './setting-rows.ts';
import { isObject } from '@cedarloom/core';

/** Why cedarloom.json cannot take a value: it never holds the setting or such a value, or the value is looser. */
export type Bar = 'never' | 'looser';

/** A setting of a project that cedarloom.json may hold for everyone. */
export interface ShareItem {
  key: string;
  /** What applies without the user's own value and without cedarloom.json. */
  inherited: JsonValue | undefined;
  effects?: SettingField['effects'];
  /** Why cedarloom.json cannot hold a switch of a feature, null where it can; the config schema tells for any other setting. */
  bar?: Bar | null;
}

/** The config a project's settings are read from, and the path of its entry in the user config. */
export interface ShareRead {
  read: SettingsRead;
  entry: readonly string[];
}

/** What applies of the setting at `path` of a project without the user's own value and without cedarloom.json; `fallback` is its default. */
export const withoutFile = (
  read: SettingsRead,
  path: readonly string[],
  fallback: JsonValue | undefined,
): JsonValue | undefined =>
  backFrom({ ...read, values: { ...read.values, project: {} } }, 'local', path, fallback).value;

/** What the user set for the project alone. */
export const ownAt = ({ read, entry }: ShareRead, key: string): JsonValue | undefined =>
  EntrySetting.safeParse(key).success
    ? valueAt(read.values.user, [...entry, ...key.split('.')])
    : valueAt(read.values.local, key.split('.'));

// A comment is the user's own and stays with them.
const withoutComments = (value: JsonValue): JsonValue => {
  if (Array.isArray(value)) return value.map(withoutComments);
  if (!isObject<JsonValue>(value)) return value;
  const kept = Object.entries(value).filter(([key]) => !isComment(key));
  return Object.fromEntries(kept.map(([key, held]) => [key, withoutComments(held)]));
};

interface Part {
  path: string[];
  node: SchemaNode;
  value: JsonValue;
}

// Where cedarloom.json holds `own`: at one key or, as the limits of a path, at one for each of its fields; null where it cannot.
const partsOf = (read: SettingsRead, key: string, own: JsonValue): Part[] | null => {
  const fields = settingFields(read, 'project');
  const at = (path: string[], value: JsonValue): Part[] | null => {
    // A switch of a feature is no setting of the schema's fields.
    const takes =
      path[0] === 'features' ||
      settingRefusal({ ...read, repo: read.repo ?? key }, { path, scope: 'project', value }) === null;
    const node = fields.find((field) => field.path.join('.') === path.join('.'))?.node ?? {};
    return takes ? [{ path, node, value }] : null;
  };
  const path = inFile(key);
  const whole = at(path, own);
  if (whole !== null || !isObject<JsonValue>(own)) return whole;
  const parts = Object.entries(own).map(([name, value]) => at([...path, name], value));
  return parts.length > 0 && parts.every((part) => part !== null) ? parts.flat() : null;
};

const partsAt = (from: ShareRead, key: string): Part[] | null => {
  const own = ownAt(from, key);
  return own === undefined ? null : partsOf(from.read, key, withoutComments(own));
};

// The lists every config adds to, so the entries the file holds stay, and the maps whose entries count one by one.
const ADDED =
  /^(?:sensitivePaths|generated|trustedAuthors|reviewBots\.logins|ownerPaths\.\w+\.block|branchRules\.(?:requiredChecks|\w+Pattern|pathLimits\.(?:paths|extensions))|models\.review|flow\.(?:select|points\..+))$/;
const MAPS = /^(?:guard\.(?:rules|tools)|flow\.triggers)$/;

const merged = (held: JsonValue, own: JsonValue): JsonValue => {
  if (!isObject<JsonValue>(held) || !isObject<JsonValue>(own)) return own;
  const next = Object.entries(own).map(([key, value]) => {
    const under = held[key];
    return [key, under === undefined ? value : merged(under, value)];
  });
  return { ...held, ...Object.fromEntries(next) };
};

// What cedarloom.json holds at `key` once it takes `own` beside what it `held`.
const withOwn = (key: string, held: JsonValue | undefined, own: JsonValue): JsonValue => {
  if (held === undefined) return own;
  if (ADDED.test(key) && Array.isArray(held) && Array.isArray(own))
    return [...held, ...own.filter((item) => !held.some((one) => sameSaved(one, item)))];
  if (key === 'autonomy.actions' && isObject<JsonValue>(held) && isObject<JsonValue>(own))
    return {
      ...held,
      ...Object.fromEntries(Object.entries(own).map(([name, row]) => [name, rowOver(held[name], row)])),
    };
  return MAPS.test(key) ? merged(held, own) : own;
};

/** Whether the user's own value of `key` stands in the cedarloom.json `file`. */
export const isShared = (from: ShareRead, key: string, file: JsonValue = from.read.values.project): boolean =>
  partsAt(from, key)?.every(({ path, value }) => {
    const held = valueAt(file, path);
    return held !== undefined && sameSaved(withOwn(path.join('.'), held, value), held);
  }) ?? false;

const PRIORITIES: readonly (JsonValue | undefined)[] = ['low', 'normal', 'high'];

// Whether `own` is looser than `inherited` for the settings whose looser value asks no question.
const isOver = (key: string, inherited: JsonValue | undefined, own: JsonValue): boolean => {
  if (key === 'priority') return PRIORITIES.indexOf(own) > PRIORITIES.indexOf(inherited ?? 'normal');
  return inFile(key)[0] === 'limits' && typeof inherited === 'number' && Number(own) > inherited;
};

// Whether a model value names another agent than Claude or a command, which cedarloom.json never holds.
const isForeign = (value: JsonValue): boolean => {
  if (Array.isArray(value)) return value.some(isForeign);
  if (!isObject<JsonValue>(value)) return false;
  const { agent, command } = value;
  return command !== undefined || (agent !== undefined && agent !== 'claude') || Object.values(value).some(isForeign);
};

// Whether cedarloom.json takes a value of this form at all.
const isHeld = (key: string, own: JsonValue, parts: readonly Part[]): boolean => {
  if (inFile(key)[0] === 'limits') return typeof own === 'number';
  if (key.startsWith('models.') && isForeign(own)) return false;
  if (key === 'autonomy.actions')
    return Object.values(rowObject(own)).every((row) => rowObject(row)['allow'] === undefined);
  return parts.every(({ node, value }) => typeof value === 'boolean' || node.enum?.includes(value) !== false);
};

// Whether the user's own value lets more happen than what applies without it, by the page's tables of looser values.
const loosens = ({ read, entry }: ShareRead, { key, inherited, effects = [] }: ShareItem, own: JsonValue): boolean => {
  const { user } = read.values;
  const rated =
    key === 'autonomy.actions'
      ? actionsRate(user, { kind: 'entry', path: entry })(null, own)
      : loosening({ path: key.split('.'), effects }, inherited ?? null, own, valueAt(user, ['autonomy', 'levels']));
  return rated !== null || isOver(key, inherited, own);
};

/** Why cedarloom.json cannot take the user's own value of a setting, null where it can or there is none. */
export const barOf = (from: ShareRead, item: ShareItem): Bar | null => {
  const own = ownAt(from, item.key);
  if (own === undefined) return null;
  const parts = partsAt(from, item.key);
  if (parts === null) return 'never';
  if (item.bar !== undefined) return item.bar;
  if (!isHeld(item.key, own, parts)) return 'never';
  const isRefused = parts.some(({ node, value }) => node.enum?.includes(value) === false);
  return isRefused || loosens(from, item, own) ? 'looser' : null;
};

/** Whether cedarloom.json can take the values of a row's settings, by the first that it cannot. */
export const barOfAll = (from: ShareRead, items: readonly ShareItem[]): Bar | null => {
  const bars = new Set(items.map((item) => barOf(from, item)));
  return (['never', 'looser'] as const).find((one) => bars.has(one)) ?? null;
};

/** Where a row stands: set nowhere here, only with the user, or in cedarloom.json, not committed, not merged, for everyone, or unknown where Git does not tell. */
export type Standing = 'none' | 'you' | 'waits' | 'unmerged' | 'unknown' | 'file';

/** Where the settings `keys` of a row stand by `git`, what is committed and merged of the file, null while it is not read. */
export const standingOf = (from: ShareRead, keys: readonly string[], git: SharedFile | null): Standing => {
  if (keys.some((key) => ownAt(from, key) !== undefined && !isShared(from, key))) return 'you';
  const { project } = from.read.values;
  const held = keys.map(inFile).filter((path) => valueAt(project, path) !== undefined);
  if (held.length === 0) return 'none';
  if (git === null) return 'file';
  const { committed, merged: main } = git;
  const isAt = (file: NonNullable<SharedFile['merged']>): boolean =>
    held.every((path) => sameSaved(valueAt(file, path), valueAt(project, path)));
  if (committed !== null && !isAt(committed)) return 'waits';
  if (committed === null || main === null) return 'unknown';
  return isAt(main) ? 'file' : 'unmerged';
};

/** Whether cedarloom.json holds the user's own value of `key` for everyone, here and on the main branch, so it can go. */
export const isForEveryone = (from: ShareRead, key: string, { merged: file }: SharedFile): boolean =>
  file !== null && isShared(from, key) && isShared(from, key, file);

/** Reads the config anew and writes it; each write gives its refusal, or null once made. */
export interface ShareConfig {
  read: () => Promise<{ from: ShareRead } | { refused: string }>;
  writeFile: (path: string[], value: JsonValue) => Promise<string | null>;
  /** With `when`, only where that holds once every save before it is made. */
  writeOwn: (key: string, value: JsonValue, when?: () => Promise<boolean>) => Promise<string | null>;
}

interface FilePut {
  path: string[];
  node: SchemaNode;
  before: JsonValue | undefined;
  after: JsonValue | undefined;
}

/** What was shared: the user's own values, which stay, and what the file held before and after. */
export interface SharedChange {
  own: { key: string; value: JsonValue }[];
  file: (FilePut & { after: JsonValue })[];
}

const putFile = ({ writeFile }: ShareConfig, read: SettingsRead, put: FilePut): Promise<string | null> =>
  inOrder(settingWrites(read, 'project', { ...put, value: put.before }, put.after ?? null), ({ path, value }) =>
    writeFile(path, value),
  );

/**
 * Writes the user's own values of `items` into cedarloom.json; the user's config stays, so they hold until the file is merged.
 * A refusal takes back what was written before it; `left` is what could not be, for `takeBack`.
 */
export const share = async (
  config: ShareConfig,
  items: readonly ShareItem[],
): Promise<{ made: SharedChange } | { refused: string; left: SharedChange | null }> => {
  const now = await config.read();
  if ('refused' in now) return { ...now, left: null };
  const { from } = now;
  const bar = barOfAll(from, items);
  if (bar !== null) return { refused: text('ui.share.barred', { bar }), left: null };
  const own = items.flatMap(({ key }) => {
    const value = ownAt(from, key);
    return value === undefined ? [] : [{ key, value }];
  });
  const file = own.flatMap(({ key }) =>
    (partsAt(from, key) ?? []).map(({ path, node, value }) => {
      const before = valueAt(from.read.values.project, path);
      return { path, node, before, after: withOwn(path.join('.'), before, value) };
    }),
  );
  const written: SharedChange['file'] = [];
  const refused = await inOrder(file, (put) => {
    // Before its write, which may be made although its answer is lost.
    written.push(put);
    return putFile(config, from.read, put);
  });
  if (refused === null) return { made: { own, file } };
  const left = { own, file: written };
  return { refused, left: (await takeBack(config, left)) === null ? null : left };
};

/**
 * Takes a share back in both places, unless the file changed since: what it held before, and the user's own values where they went.
 * What a refused try took back already is passed over, so the next one ends it.
 */
export const takeBack = async (config: ShareConfig, { own, file }: SharedChange): Promise<string | null> => {
  const now = await config.read();
  if ('refused' in now) return now.refused;
  const { from } = now;
  const heldAt = (path: readonly string[]): JsonValue | undefined => valueAt(from.read.values.project, path);
  const open = file.filter(({ path, before }) => !sameSaved(heldAt(path), before));
  const changed = open
    .map(({ path, after }) => changedSince(path.join('.'), heldAt(path), after))
    .find((why) => why !== null);
  if (changed !== undefined) return changed;
  // The user's own first, so at no moment neither holds.
  const gone = own.filter(({ key }) => ownAt(from, key) === undefined);
  return (
    (await inOrder(gone, ({ key, value }) => config.writeOwn(key, value))) ??
    (await inOrder(open.toReversed(), ({ before, after, ...part }) =>
      putFile(config, from.read, { ...part, before: after, after: before }),
    ))
  );
};
