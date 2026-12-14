import type { Machine } from './watcher-api.ts';

/** A machine without cedarloom, gh or CedarLoom's files, for a server that answers no watcher or bench route. */
export const idleMachine: Machine = {
  exec: async () => null,
  report: '',
  bench: '',
  exists: () => false,
  read: async () => '',
  open: () => undefined,
  now: () => 0,
  version: '',
};
