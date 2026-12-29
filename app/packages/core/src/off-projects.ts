import { entriesIn, entryOf, modeOf, ownerOf, watchesOwner, watchesRepo } from '@cedarloom/shared/order';
import { isComment } from './same-saved.ts';
import type { SettingValues } from './settings.ts';

/**
 * The repositories with an entry of the user config whose work mode, their own or their owner's, is off, by name: the watcher does
 * not poll them, so the list of the watched ones lacks them.
 */
export const offProjects = (user: SettingValues): string[] => {
  const set = entriesIn(user);
  return Object.keys(set.repos)
    .filter((name) => !isComment(name) && (watchesRepo(entryOf(set, name)) || watchesOwner(ownerOf(set, name))))
    .filter((name) => modeOf(set, name) === 'off')
    .toSorted((a, b) => a.localeCompare(b));
};
