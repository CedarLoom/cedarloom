// The links of an Azure DevOps repository, without the provider's code: no call reaches the API here.
import { gitProgram, hookFreeGit } from '@cedarloom/shared/git';
import { AZURE_FIRST, type AzureConfig, azureConfig, azureOrigin, azurePair, azureRest, azureTriple } from '@cedarloom/contracts/origins';
import type { Page, RepositoryLinks } from '@cedarloom/contracts/tracker';
import { enc, POSITIVE_INT, targetOf, validateId, validateSha } from './repository-api.mts';

export const azureLinks: RepositoryLinks = {
  webUrl: (repo, page: Page) => {
    const t = targetOf(repo);
    switch (page.kind) {
      case 'issue': return `${t.base}/${enc(t.project)}/_workitems/edit/${validateId(page.number, 'work item')}`;
      case 'pullRequest': return `${t.repoWeb}/pullrequest/${validateId(page.number, 'pull request')}`;
      case 'run': return `${t.base}/${enc(t.project)}/_build/results?buildId=${validateId(page.number, 'build')}`;
      case 'commit':
      case 'checks': return `${t.repoWeb}/commit/${enc(validateSha(page.sha))}`;
      case 'alert': return `${t.repoWeb}/alerts/${validateId(page.number, 'alert')}`;
      case 'rules':
      case 'settings': return `${t.base}/${enc(t.project)}/_settings/repositories`;
    }
  },

  cloneUrl: (repo) => targetOf(repo).repoWeb,
  origin: () => azureConfig().origin,

  closingLine: (_repo, n) => `Fixes #${validateId(n, 'work item')}`,

  parseRepository: azureOrigin,

  parseWebUrl: (url) => {
    const trimmed = url.trim();
    if (!trimmed || /[\p{Cc}\p{Cf}]/u.test(trimmed)) return undefined;
    let cfg: AzureConfig;
    let u: URL;
    try {
      cfg = azureConfig();
      u = new URL(trimmed);
    } catch { return undefined; }

    const matched = azureRest(u, cfg);
    if (!matched) return undefined;
    const { org, rest } = matched;

    // Pull request: /{project}/_git/{repo}/pullrequest/{n}[/...]
    if (rest.length >= 5 && rest[1]!.toLowerCase() === '_git' && rest[3]!.toLowerCase() === 'pullrequest' && POSITIVE_INT.test(rest[4]!)) {
      const repo = org !== undefined ? azureTriple(org, rest[0]!, rest[2]!) : azurePair(rest[0]!, rest[2]!);
      const n = Number(rest[4]);
      if (repo && Number.isSafeInteger(n)) return { repo, kind: 'pullRequest', number: n };
      return undefined;
    }

    // Work item (issue): /{project}/_workitems/edit/{n}
    if (rest.length === 4 && rest[1]!.toLowerCase() === '_workitems' && rest[2]!.toLowerCase() === 'edit' && POSITIVE_INT.test(rest[3]!)) {
      const project = rest[0]!;
      const repo = org !== undefined ? azurePair(org, project) : (AZURE_FIRST.test(project) ? project : undefined);
      const n = Number(rest[3]);
      if (repo && Number.isSafeInteger(n)) return { repo, kind: 'issue', number: n };
      return undefined;
    }

    // Build run: /{project}/_build/results?buildId={n}
    if (rest.length === 3 && rest[1]!.toLowerCase() === '_build' && rest[2]!.toLowerCase() === 'results') {
      const buildIdStr = u.searchParams.get('buildId') ?? '';
      if (!POSITIVE_INT.test(buildIdStr)) return undefined;
      const project = rest[0]!;
      const repo = org !== undefined ? azurePair(org, project) : (AZURE_FIRST.test(project) ? project : undefined);
      const n = Number(buildIdStr);
      if (repo && Number.isSafeInteger(n)) return { repo, kind: 'run', number: n };
      return undefined;
    }

    return undefined;
  },
};

// The repository the origin of the current checkout names.
export function originFromCwd(): string {
  const git = gitProgram();
  if (!git) throw new Error('git not found on PATH');
  const remote = hookFreeGit(process.cwd(), git)('remote', 'get-url', 'origin').trim();
  const parsed = azureLinks.parseRepository(remote);
  if (!parsed) throw new Error('origin remote does not name an Azure DevOps repository');
  return parsed;
}
