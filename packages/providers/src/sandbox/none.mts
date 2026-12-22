// The none sandbox provider: the worker runs as it is, with the reach of the user who started the watcher.
import type { SandboxProvider } from '@cedarloom/contracts/sandbox';

export const none: SandboxProvider = { name: 'none', check: () => ({}), wrap: (command) => command };
