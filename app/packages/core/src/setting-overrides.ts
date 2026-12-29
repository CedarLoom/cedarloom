import { ENTRY_KEYS } from '@cedarloom/config/setting-keys';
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

// Of what the watcher reads of an entry, the settings that hold over the user config's top-level key; the others are limits of their own.
const OF_ENTRY: ReadonlySet<string> = new Set(['session', 'autonomy']);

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

// The settings an owners or repos entry holds over the user config's.
const ofEntry = (entry: JsonValue): SettingValues =>
  Object.fromEntries(
    Object.entries(section(entry)).filter(([name]) => OF_ENTRY.has(name) || !ENTRY_KEYS.includes(name)),
  );

/**
 * Which of the watched `repos` and their organizations set a key themselves: in the user config, in its `owners` and `repos`
 * sections, or in the repository's cedarloom.json, by repository in `projects`.
 */
export const overridesOf = (
  user: SettingValues,
  projects: ReadonlyMap<string, SettingValues>,
  repos: readonly string[],
): SettingOverrides['overrides'] => {
  const names = new Map(
    repos.flatMap((repo) => [repo, repo.split('/')[0] ?? '']).map((name) => [name.toLowerCase(), name]),
  );
  const held: [string, JsonValue][] = [
    ...['owners', 'repos'].flatMap((key) =>
      Object.entries(section(user[key])).map(([name, entry]): [string, JsonValue] => [name, ofEntry(entry)]),
    ),
    ...[...projects].map(([name, values]): [string, JsonValue] => [name, values]),
  ];
  const by = new Map<string, Set<string>>();
  for (const [given, values] of held) {
    const name = names.get(given.toLowerCase());
    if (name === undefined) continue;
    for (const key of keysOf(values)) if (key !== '') by.set(key, (by.get(key) ?? new Set()).add(name));
  }
  return [...by].map(([key, set]) => ({ key, by: [...set].toSorted((a, b) => a.localeCompare(b)) }));
};
