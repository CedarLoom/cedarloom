// The links of a Gitea or Forgejo repository, without the provider's code: no call reaches the API here.
import { gitProgram, hookFreeGit } from '@cedarloom/shared/git';
import { giteaBase, type GiteaFlavor, giteaOrigin, isGiteaName } from '@cedarloom/contracts/origins';
import type { Page, RepositoryLinks } from '@cedarloom/contracts/tracker';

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

function makeLinks(flavor: GiteaFlavor): RepositoryLinks {
  return {
    webUrl: (repo, page) => `${giteaBase(flavor).base}/${repo}/${pagePath(page)}`,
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
      if (!isGiteaName(repo) || !Number.isSafeInteger(number)) return undefined;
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
