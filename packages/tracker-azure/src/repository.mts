// The Azure DevOps repository provider (packages/contracts/src/tracker.mts), for Azure DevOps Services (dev.azure.com) and Azure DevOps Server
// (collection URL in AZURE_DEVOPS_ORG_URL). Keeps its contract against Azure DevOps REST API 7.1 (test/fixtures/azure/repo-*.json).
import type { RepositoryProvider, Run } from '@cedarloom/contracts/tracker';
import { azureLinks } from './links.mts';
import { azureApi } from './repository-api.mts';
import { azurePulls } from './repository-pulls.mts';
import { azureReads } from './repository-reads.mts';
import { azureRules } from './repository-rules.mts';
import { azureWrites } from './repository-writes.mts';

export { azureLinks };

export const azureRepository = (customRun?: Run, now: () => number = Date.now): RepositoryProvider => {
  const api = azureApi(customRun, now);
  const self = (): RepositoryProvider => provider;
  const provider: RepositoryProvider = { ...azureLinks, ...azureRules(api, self), ...azureReads(api, self), ...azurePulls(api, self), ...azureWrites(api) };
  return provider;
};
