import { useRouterState } from '@tanstack/react-router';

/** The history entry the shown search is of: the location names the next entry before the page follows it. */
export const useVisit = (): number =>
  useRouterState({ select: ({ resolvedLocation, location }) => (resolvedLocation ?? location).state['__TSR_index'] });
