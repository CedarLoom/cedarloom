import { z } from 'zod';
import type { JsonValue } from './canonical-json.ts';
import { Finding } from './finding.ts';
import type { SettingValues } from './settings.ts';

/** The settings that watched repositories (owner/repo) and organizations (a login) set for themselves, by dotted key. */
export const SettingOverrides = z.strictObject({
  overrides: z.array(z.strictObject({ key: z.string(), by: z.array(z.string()) })),
  findings: z.array(Finding),
});
export type SettingOverrides = z.infer<typeof SettingOverrides>;

// The settings of a watch entry that a top-level key of the user config also sets; its others are limits of their own.
const OF_ENTRY = ['session', 'actions', 'needsHuman'] as const;

const isObject = (value: JsonValue | undefined): value is SettingValues =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const section = (value: JsonValue | undefined): SettingValues => (isObject(value) ? value : {});

// The dotted key of each value under `value`; comments (//) and $schema set nothing.
const keysOf = (value: JsonValue, path: readonly string[] = []): string[] =>
  isObject(value)
    ? Object.entries(value).flatMap(([key, child]) =>
        key.startsWith('//') || key === '$schema' ? [] : keysOf(child, [...path, key]),
      )
    : [path.join('.')];

// `values` without the needsHuman that one of the user config holds over.
const underUser = ({ needsHuman, ...values }: SettingValues, user: SettingValues): SettingValues =>
  needsHuman === undefined || user['needsHuman'] !== undefined ? values : { ...values, needsHuman };

// The settings a watch entry holds over the user config's.
const ofEntry = (entry: JsonValue, user: SettingValues): SettingValues =>
  underUser(
    Object.fromEntries(
      OF_ENTRY.flatMap((name) => {
        const value = section(entry)[name];
        return value === undefined ? [] : [[name, value]];
      }),
    ),
    user,
  );

/**
 * Which of the watched `repos` and their organizations set a key themselves: in the user config, in its `owners`, `repos`
 * and `watch` sections, or in the repository's cedarloom.json, by repository in `projects`.
 */
export const overridesOf = (
  user: SettingValues,
  projects: ReadonlyMap<string, SettingValues>,
  repos: readonly string[],
): SettingOverrides['overrides'] => {
  const names = new Map(
    repos.flatMap((repo) => [repo, repo.split('/')[0] ?? '']).map((name) => [name.toLowerCase(), name]),
  );
  const watch = section(user['watch']);
  const owners = Object.entries(section(watch['owners']));
  const held: [string, JsonValue][] = [
    ...Object.entries(section(user['owners'])),
    ...Object.entries(section(user['repos'])),
    ...[...owners, ...owners.flatMap(([, owner]) => Object.entries(section(section(owner)['repos'])))].map(
      ([name, entry]): [string, JsonValue] => [name, ofEntry(entry, user)],
    ),
    ...Object.entries(section(watch['repos'])).map(([name, entry]): [string, JsonValue] => [
      name,
      ofEntry(entry, user),
    ]),
    ...[...projects].map(([name, values]): [string, JsonValue] => [name, underUser(values, user)]),
  ];
  const by = new Map<string, Set<string>>();
  for (const [given, values] of held) {
    const name = names.get(given.toLowerCase());
    if (name === undefined) continue;
    for (const key of keysOf(values)) if (key !== '') by.set(key, (by.get(key) ?? new Set()).add(name));
  }
  return [...by].map(([key, set]) => ({ key, by: [...set].toSorted((a, b) => a.localeCompare(b)) }));
};
