import { EventEmitter } from 'node:events';
import type { Machine } from './route-context.ts';

/** A machine without cedarloom or CedarLoom's files, for a server that answers no watcher or bench route. */
export const idleMachine: Machine = {
  exec: async () => null,
  execIn: () => async () => null,
  execBytes: async () => null,
  started: '.',
  spawn: () => null,
  startIn: () => async () => null,
  watcher: '',
  userConfig: '',
  config: async () => ({ ok: true, value: null }),
  open: async () => true,
  now: () => 0,
  answered: new EventEmitter(),
  stored: {
    of: () => ({ load: () => null, begin: () => () => undefined, drop: () => undefined }),
    clear: () => undefined,
  },
  version: '',
  restart: async () => null,
};
