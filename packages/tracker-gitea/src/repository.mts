// The Gitea and Forgejo repository provider (packages/contracts/src/tracker.mts), over the shared REST API v1 (/api/v1).
// One implementation serves both names: `gitea` (GITEA_HOST default gitea.com, GITEA_TOKEN) and `forgejo` (FORGEJO_HOST default
// codeberg.org, FORGEJO_TOKEN). Tested against the responses in test/fixtures/gitea/ and
// weekly against both hosts in containers (packages/providers/test/live-contract.test.mts), from ticket to merge too (packages/watcher/test/live-loop.test.mts).
import type { GiteaFlavor } from '@cedarloom/contracts/origins';
import type { RepositoryProvider, Run } from '@cedarloom/contracts/tracker';
import { httpRunner } from '@cedarloom/providers/tracker/http';
import { giteaApi } from './api.mts';
import { linksOf } from './links.mts';
import { giteaPulls } from './repository-pulls.mts';
import { giteaReads } from './repository-reads.mts';
import { giteaRules } from './repository-rules.mts';
import { giteaWrites } from './repository-writes.mts';

export { forgejoLinks, giteaLinks } from './links.mts';

export const giteaRepository = (run: Run = httpRunner(), flavor: GiteaFlavor = 'gitea'): RepositoryProvider => {
  const api = giteaApi(run, flavor);
  const provider: RepositoryProvider = { ...linksOf(flavor), ...giteaRules(api), ...giteaReads(api), ...giteaPulls(api, () => provider), ...giteaWrites(api) };
  return provider;
};

export const forgejoRepository = (run: Run = httpRunner()): RepositoryProvider => giteaRepository(run, 'forgejo');
