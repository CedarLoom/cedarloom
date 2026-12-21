// The session providers' registry for the watcher (docs/providers/session.md#worker-host): each built-in provider's worker host, the
// worker tools all providers' jobs share, and the helpers for the watcher's own processes and the workers' GitHub App.
import { jobContainers, engine, removeContainers, stopContainers } from './containers.mts';
import type { WorkerHost, WorkerTools } from './contract.mts';
import { excludeIn, sandboxOrigin, stateDir } from './plain.mts';
import { readJob, running } from './process.mts';
import { hiddenFiles, operations } from './salvage.mts';
import { clearRun, EXCLUDED, PR_FIELDS, RESULT } from './worker-files.mts';

// The program lookup and liveness check of the watcher's own processes, and the GitHub App a sandboxed worker's token comes from.
export { program, running } from './process.mts';
export { appBotLogin, configuredApp } from './plain.mts';

// plain records each worker's process in its job.json; terminal and orca run theirs in a terminal or an Orca session, which this
// machine's watcher cannot see, so they cannot tell, and neither can an extension's provider.
const unknown: WorkerHost = { alive: () => null };
const HOSTS: Record<string, WorkerHost> = {
  plain: { alive: (job) => running(readJob<{ pid: number; started: string }>(stateDir('session/plain'), job)) },
  terminal: unknown,
  orca: unknown,
};
export const workerHost = (provider: string): WorkerHost => (Object.hasOwn(HOSTS, provider) ? HOSTS[provider] : undefined) ?? unknown;

export const workerTools: WorkerTools = { jobContainers, stopContainers, removeContainers, engine, operations, hiddenFiles, clearRun, excludeIn, sandboxOrigin, result: RESULT, pullRequestFields: PR_FIELDS, excluded: EXCLUDED };
