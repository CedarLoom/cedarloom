// The session providers' registry for the watcher (docs/providers/session.md#worker-host): the worker host of each provider that can
// tell whether a worker runs, and the worker tools all providers' jobs share.
import { removeJob } from './cleanup.mts';
import { jobContainers, engine, removeContainers, removeFolderImages, stopContainers } from './containers.mts';
import type { WorkerHost, WorkerTools } from '@cedarloom/contracts/session';
import { running } from '@cedarloom/shared/lock';
import { appBotLogin, asApp, configSecret, configuredApp, providerToken } from './credentials.mts';
import { sandboxOrigin } from './origin.mts';
import { readJob } from './process.mts';
import { hiddenFiles, operations } from './salvage.mts';
import { clearRun, EXCLUDED, FLOW_DRAFT, METER, PR_FIELDS, RESULT, SCREENSHOTS, writeBrief, writeMeter } from './worker-files.mts';
import { stateDir } from './worker.mts';
import { excludeIn, placed } from './worktree.mts';

export { dispatchedWorker } from './dispatched.mts';

// plain records each worker's process in its job.json. A provider without an entry, an extension's included, records none the watcher can
// check on this machine, so it cannot tell.
const unknown: WorkerHost = { alive: () => null };
const HOSTS: Record<string, WorkerHost> = {
  plain: { alive: (job) => running(readJob<{ pid: number; started: string }>(stateDir('session/plain'), job)) },
};
export const workerHost = (provider: string): WorkerHost => (Object.hasOwn(HOSTS, provider) ? HOSTS[provider] : undefined) ?? unknown;

export const workerTools: WorkerTools = { jobContainers, stopContainers, removeContainers, removeJob, removeFolderImages, engine, operations, hiddenFiles, placed, clearRun, writeBrief, writeMeter, excludeIn, sandboxOrigin, result: RESULT, pullRequestFields: PR_FIELDS, screenshots: SCREENSHOTS, flowDraft: FLOW_DRAFT, meter: METER, excluded: EXCLUDED, configSecret, configuredApp, appBotLogin, providerToken, asApp };
