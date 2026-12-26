// The links of a Gitea or Forgejo repository, without the provider's code. One call reaches the API here: a Forgejo run's page is
// numbered apart from the run.
import { gitProgram, hookFreeGit } from '@cedarloom/shared/git';
import { giteaBase, type GiteaFlavor, giteaOrigin, isGiteaName } from '@cedarloom/contracts/origins';
import type { Page, RepositoryLinks } from '@cedarloom/contracts/tracker';
import { httpClient, httpRunner } from '@cedarloom/providers/tracker/http';
import { giteaAccess, positiveId, repoPath } from './api.mts';

const pagePath = (page: Page): string => {
  switch (page.kind) {
    case 'issue': return `issues/${page.number}`;
    case 'pullRequest': return `pulls/${page.number}`;
    case 'run': return `actions/runs/${page.number}`;
    case 'commit': return `commit/${page.sha}`;
    case 'checks': return `commit/${page.sha}`;
    case 'alert': return `security/advisories/${page.number}`;
    case 'rules': return 'settings/branches';
    case 'settings': return 'settings';
  }
};

// The page of a Forgejo run, by the address the run names; where the run cannot be read, the list of runs, never another run's page.
const forgejoRunPage = (repo: string, id: number): string => {
  const own = `${giteaBase('forgejo').base}/${repo}/actions`;
  try {
    const { html_url } = httpClient(httpRunner(), giteaAccess('forgejo')).get<{ html_url?: string }>(`/repos/${repoPath(repo)}/actions/runs/${positiveId(id, 'run id')}`);
    const page = /\/actions\/runs\/([1-9]\d*)$/.exec(html_url ?? '')?.[1];
    return page === undefined ? own : `${own}/runs/${page}`;
  } catch {
    return own;
  }
};

function makeLinks(flavor: GiteaFlavor): RepositoryLinks {
  return {
    webUrl: (repo, page) => (flavor === 'forgejo' && page.kind === 'run' ? forgejoRunPage(repo, page.number) : `${giteaBase(flavor).base}/${repo}/${pagePath(page)}`),
    cloneUrl: (repo) => `${giteaBase(flavor).base}/${repo}.git`,
    origin: () => giteaBase(flavor).url.origin,
    closingLine: (repo, n) => `Closes ${repo}#${n}`,
    parseRepository: (url) => giteaOrigin(url, flavor),
    parseWebUrl: (url) => {
      let parsed: URL;
      let own: URL;
      try { parsed = new URL(url); own = giteaBase(flavor).url; } catch { return undefined; }
      if (parsed.origin.toLowerCase() !== own.origin.toLowerCase()) return undefined;
      const prefix = `${own.pathname.replace(/\/+$/, '')}/`;
      if (!parsed.pathname.startsWith(prefix)) return undefined;
      const rest = parsed.pathname.slice(prefix.length);
      const [, repo = '', kind, n, run] = /^([^/?#]+\/[^/?#]+)\/(?:(issues|pulls)\/([1-9][0-9]{0,15})$|actions\/runs\/([1-9][0-9]{0,15})(?:\/|$))/.exec(rest) ?? [];
      if (!run && (parsed.search || parsed.hash)) return undefined;
      const number = Number(n ?? run);
      // A Forgejo run's page does not name the run's id.
      if (!isGiteaName(repo) || !Number.isSafeInteger(number) || (run && flavor === 'forgejo')) return undefined;
      return { repo, kind: run ? 'run' : kind === 'pulls' ? 'pullRequest' : 'issue', number };
    },
  };
}

export const giteaLinks: RepositoryLinks = makeLinks('gitea');
export const forgejoLinks: RepositoryLinks = makeLinks('forgejo');

export const linksOf = (flavor: GiteaFlavor): RepositoryLinks => (flavor === 'forgejo' ? forgejoLinks : giteaLinks);

// Resolves the current checkout's origin repository using hookFreeGit without importing packages/config/src/config.mts.
export function originFromCwd(links: RepositoryLinks): string {
  const git = gitProgram();
  if (!git) throw new Error('git is not on PATH to resolve the current repository');
  const url = hookFreeGit(process.cwd(), git, 10_000)('remote', 'get-url', 'origin').trim();
  const repo = links.parseRepository(url);
  if (!repo) throw new Error('origin URL names no repository on the configured Gitea/Forgejo host');
  return repo;
}
