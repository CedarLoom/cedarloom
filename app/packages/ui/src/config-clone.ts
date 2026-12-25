import { createContext, use } from 'react';

/** The watched repository whose clone's settings a project's or an organization's page reads and writes; none for the user config alone. */
export const CloneContext = createContext<string | undefined>(undefined);

/** The query of a config request over the watched clone `clone`; none for the user config alone. */
export const cloneQuery = (clone: string | undefined): { clone?: string } => (clone === undefined ? {} : { clone });

// The reads that hang on the config of a clone.
type ConfigRead = 'settings' | 'features' | 'agents' | 'guard' | 'guard-test';

/** The query key of a config read of the clone `clone`, or of the user config alone without one. */
export const configKey = (read: ConfigRead, clone: string | undefined): (string | null)[] => [read, clone ?? null];

/** The query key of a config read of the picked clone, and the query of its requests. */
export const useConfigClone = (read: ConfigRead): { key: (string | null)[]; query: { clone?: string } } => {
  const clone = use(CloneContext);
  return { key: configKey(read, clone), query: cloneQuery(clone) };
};
