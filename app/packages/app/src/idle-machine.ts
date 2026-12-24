import { EventEmitter } from 'node:events';
import type { Machine } from './route-context.ts';

/** A machine without cedarloom, gh or CedarLoom's files, for a server that answers no watcher or bench route. */
export const idleMachine: Machine = {
  exec: async () => null,
  execIn: () => async () => null,
  execBytes: async () => null,
  spawn: () => null,
  bench: '',
  benchState: '',
  alive: async () => false,
  startIn: () => async () => null,
  watcher: '',
  read: async () => '',
  config: async () => ({ ok: true, value: null }),
  now: () => 0,
  answered: new EventEmitter(),
  stored: {
    of: () => ({ load: () => null, begin: () => () => undefined, drop: () => undefined }),
    clear: () => undefined,
  },
  version: '',
  restart: async () => null,
};
