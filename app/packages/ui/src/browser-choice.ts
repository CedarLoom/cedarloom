import { useSyncExternalStore } from 'react';

/** A preference of this browser, one of `values`, the first by default, in localStorage under `key`. */
export const browserChoice = <T extends string>(
  key: string,
  values: readonly [T, ...T[]],
): { use: () => T; choose: (value: T) => void } => {
  const changed = new Set<() => void>();
  // The choice a full or blocked storage did not keep, which holds until the page reloads.
  let unkept: T | null = null;
  const read = (): T => {
    const kept = unkept ?? localStorage.getItem(key);
    return values.find((value) => value === kept) ?? values[0];
  };
  // `storage` tells of a change in another tab, `changed` of one in this tab.
  const subscribe = (listener: () => void): (() => void) => {
    changed.add(listener);
    addEventListener('storage', listener);
    return () => {
      changed.delete(listener);
      removeEventListener('storage', listener);
    };
  };
  return {
    use: () => useSyncExternalStore(subscribe, read, read),
    choose: (value) => {
      try {
        localStorage.setItem(key, value);
        unkept = null;
      } catch (error) {
        console.warn(`The choice of ${key} was not saved.`, error);
        unkept = value;
      }
      for (const listener of changed) listener();
    },
  };
};
