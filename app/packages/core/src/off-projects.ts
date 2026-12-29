import { modeOf, type Watch } from '@cedarloom/shared/order';
import { objectOf } from './autonomy.ts';
import { isComment } from './same-saved.ts';
import type { SettingValues } from './settings.ts';

/**
 * The repositories with a `watch` entry of the user config, under their owner or alone, whose work mode is off, by name: the
 * watcher does not poll them, so the list of the watched ones lacks them.
 */
export const offProjects = (user: SettingValues): string[] => {
  const watch: Watch = { owners: {}, repos: {}, ...objectOf(user['watch']) };
  const names = [watch, ...Object.values(watch.owners)].flatMap(({ repos }) => Object.keys(repos ?? {}));
  // GitHub names repositories without case, so two entries can name one.
  return [...new Map(names.map((name) => [name.toLowerCase(), name])).values()]
    .filter((name) => !isComment(name) && modeOf(watch, name) === 'off')
    .toSorted((a, b) => a.localeCompare(b));
};
