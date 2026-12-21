// The session providers' registry for the watcher: the worker host (contract.mts WorkerHost) of the built-in providers, which plain,
// terminal and orca share, as each runs its workers as local processes in worktrees of this machine.
import { jobContainers, engine, removeContainers, stopContainers } from './containers.mts';
import type { WorkerHost } from './contract.mts';
import { appBotLogin, configuredApp, excludeIn, sandboxOrigin } from './plain.mts';
import { program, readJob, running } from './process.mts';
import { hiddenFiles, operations } from './salvage.mts';
import { clearRun, EXCLUDED, PR_FIELDS, RESULT } from './worker-files.mts';

export const workerHost: WorkerHost = { program, running, readJob, jobContainers, stopContainers, removeContainers, engine, operations, hiddenFiles, clearRun, excludeIn, sandboxOrigin, configuredApp, appBotLogin, result: RESULT, pullRequestFields: PR_FIELDS, excluded: EXCLUDED };
