import { jobContainers, engine, removeContainers, stopContainers } from "./containers.mjs";
import { running } from "../../core/lock.mjs";
import { appBotLogin, configuredApp, excludeIn, sandboxOrigin, stateDir } from "./plain.mjs";
import { readJob } from "./process.mjs";
import { hiddenFiles, operations } from "./salvage.mjs";
import { clearRun, EXCLUDED, FLOW_DRAFT, PR_FIELDS, RESULT } from "./worker-files.mjs";
const unknown = { alive: () => null };
const HOSTS = {
  plain: { alive: (job) => running(readJob(stateDir("session/plain"), job)) },
  terminal: unknown,
  orca: unknown
};
const workerHost = (provider) => (Object.hasOwn(HOSTS, provider) ? HOSTS[provider] : void 0) ?? unknown;
const workerTools = { jobContainers, stopContainers, removeContainers, engine, operations, hiddenFiles, clearRun, excludeIn, sandboxOrigin, result: RESULT, pullRequestFields: PR_FIELDS, flowDraft: FLOW_DRAFT, excluded: EXCLUDED, configuredApp, appBotLogin };
export {
  workerHost,
  workerTools
};
