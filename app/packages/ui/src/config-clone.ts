import { createContext, use } from 'react';

/** The watched repository whose clone Settings reads and writes, from its address; none for the user config alone. */
export const CloneContext = createContext<string | undefined>(undefined);

/** The query of a config request over the watched clone `clone`; none for the user config alone. */
export const cloneQuery = (clone: string | undefined): { clone?: string } => (clone === undefined ? {} : { clone });

/** The query key of a config read of the clone `clone`, or of the user config alone without one. */
export const configKey = (
  read: 'settings' | 'features' | 'agents' | 'config',
  clone: string | undefined,
): (string | null)[] => [read, clone ?? null];

/** The query key of a config read of the picked clone, and the query of its requests. */
export const useConfigClone = (
  read: 'settings' | 'features' | 'agents' | 'config',
): { key: (string | null)[]; query: { clone?: string } } => {
  const clone = use(CloneContext);
  return { key: configKey(read, clone), query: cloneQuery(clone) };
};
