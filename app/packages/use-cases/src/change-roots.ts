import { realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import type { WatchedClone } from './cedarloom.ts';
import { isTreeTop } from './tree-top.ts';

/** A watched repository and the real path of its clone, the top folder of a Git working tree. */
interface ChangeRoot {
  repo: string;
  root: string;
}

/**
 * The real path of `path` when it is the top folder of a Git working tree, as cedarloom compares both sides as real paths;
 * null for a relative path or one no file system takes, a folder that cannot be reached, one that is no repository and
 * one inside another tree.
 */
export const rootOf = (path: string): string | null => {
  if (!isAbsolute(path) || path.includes('\0')) return null;
  try {
    const real = realpathSync.native(path);
    return isTreeTop(real) ? real : null;
  } catch (error) {
    if (!(error instanceof Error && 'syscall' in error)) throw error;
    return null;
  }
};

/** The watched repository `repo` names, ignoring case as GitHub does, with the clone `changeRoots` finds; undefined without. */
export const watchedClone = (
  entries: readonly WatchedClone[],
  repo: string,
  rootOfClone: (path: string) => string | null,
): ChangeRoot | undefined =>
  changeRoots(
    entries.filter((entry) => entry.repo.toLowerCase() === repo.toLowerCase()),
    rootOfClone,
  )[0];

/** The watched repositories whose clone the watcher works in and whose path `rootOf` finds a working tree's top at. */
export const changeRoots = (
  entries: readonly WatchedClone[],
  rootOfClone: (path: string) => string | null,
): ChangeRoot[] =>
  entries.flatMap(({ repo, clone, cloned }) => {
    if (cloned !== true || clone === null || clone === undefined) return [];
    const root = rootOfClone(clone);
    return root === null ? [] : [{ repo, root }];
  });
