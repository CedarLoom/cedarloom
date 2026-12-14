// The agent provider of OpenCode (contract.mts): an interactive agent only, so the watcher never starts it as a worker. It has no
// model list or usage reader.
import type { InteractiveProvider } from './contract.mts';

export const opencode = { program: 'opencode', worker: false } satisfies InteractiveProvider;
