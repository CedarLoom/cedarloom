import { useSyncExternalStore } from 'react';

/** A phone's width, where the navigation moves into a drawer and a pane fills the window. */
export const NARROW = '(max-width: 56.25em)';

/** Whether the window matches the media query `query`, followed as it changes. */
export const useMediaQuery = (query: string): boolean =>
  useSyncExternalStore(
    (changed) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', changed);
      return () => list.removeEventListener('change', changed);
    },
    () => window.matchMedia(query).matches,
  );
