import { useSyncExternalStore } from 'react';

// Whether the keys of one character act, a preference of this browser, as the theme is.
const STORED = 'cedarloom.keys';
const changed = new Set<() => void>();

// The choice a full or blocked storage did not keep, which holds until the page reloads.
let unkept: boolean | null = null;

/** Whether the keys of one character act; they do until switched off. */
export const singleKeys = (): boolean => unkept ?? localStorage.getItem(STORED) !== 'off';

export const setSingleKeys = (on: boolean): void => {
  try {
    localStorage.setItem(STORED, on ? 'on' : 'off');
    unkept = null;
  } catch (error) {
    console.warn('The choice of the keys was not saved.', error);
    unkept = on;
  }
  for (const listener of changed) listener();
};

const subscribe = (listener: () => void): (() => void) => {
  changed.add(listener);
  return () => void changed.delete(listener);
};

export const useSingleKeys = (): boolean => useSyncExternalStore(subscribe, singleKeys, singleKeys);
