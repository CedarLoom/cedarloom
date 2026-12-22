// The session providers' registry for the watcher (docs/providers/session.md#worker-host): each built-in provider's worker host, the
// worker tools all providers' jobs share.
import { jobContainers, engine, removeContainers, stopContainers } from './containers.mts';
import type { WorkerHost, WorkerTools } from '@cedarloom/contracts/session';
import { running } from '@cedarloom/shared/lock';
import { appBotLogin, configuredApp } from './credentials.mts';
import { sandboxOrigin } from './origin.mts';
import { readJob } from './process.mts';
import { hiddenFiles, operations } from './salvage.mts';
import { clearRun, EXCLUDED, FLOW_DRAFT, PR_FIELDS, RESULT } from './worker-files.mts';
import { stateDir } from './worker.mts';
import { excludeIn } from './worktree.mts';

// plain records each worker's process in its job.json; terminal and orca run theirs in a terminal or an Orca session, which this
// machine's watcher cannot see, so they cannot tell, and neither can an extension's provider.
const unknown: WorkerHost = { alive: () => null };
const HOSTS: Record<string, WorkerHost> = {
  plain: { alive: (job) => running(readJob<{ pid: number; started: string }>(stateDir('session/plain'), job)) },
  terminal: unknown,
  orca: unknown,
};
export const workerHost = (provider: string): WorkerHost => (Object.hasOwn(HOSTS, provider) ? HOSTS[provider] : undefined) ?? unknown;

export const workerTools: WorkerTools = { jobContainers, stopContainers, removeContainers, engine, operations, hiddenFiles, clearRun, excludeIn, sandboxOrigin, result: RESULT, pullRequestFields: PR_FIELDS, flowDraft: FLOW_DRAFT, excluded: EXCLUDED, configuredApp, appBotLogin };
