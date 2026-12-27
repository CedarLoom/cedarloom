// Where an Azure DevOps work item and its links lie: the collection and project of a repository name, and the ids a link holds.
export type AzurePr = {
  pullRequestId: number;
  title?: string;
  status: string;
  closedDate?: string;
  url?: string;
  sourceRefName?: string;
  lastMergeSourceCommit?: { commitId?: string };
  lastMergeTargetCommit?: { commitId?: string };
  lastMergeCommit?: { commitId?: string };
  repository?: { name?: string; project?: { name?: string } };
  forkSource?: unknown;
};

const PR_ARTIFACT_PREFIX = 'vstfs:///Git/PullRequestId/';

// Resolves organization/collection base URL, project and git repository name from AZURE_DEVOPS_ORG_URL and repo.
export function targetOf(repo: string) {
  const parts = repo.split('/').filter(Boolean);
  const envRaw = process.env['AZURE_DEVOPS_ORG_URL']?.trim().replace(/\/+$/, '');
  const envUrl = envRaw ? (/^https?:\/\//i.test(envRaw) ? envRaw : `https://${envRaw}`) : undefined;
  if (envUrl) {
    const parsed = new URL(envUrl);
    const segs = parsed.pathname.split('/').filter(Boolean);
    if (parts.length >= 3 && segs.length === 0) {
      return { base: `${envUrl}/${encodeURIComponent(parts[0]!)}`, project: parts[1]!, gitRepo: parts[2]! };
    }
    if (parts.length >= 3) {
      return { base: envUrl, project: parts[1]!, gitRepo: parts[2]! };
    }
    if (parts.length === 2) {
      return segs.length === 0
        ? { base: `${envUrl}/${encodeURIComponent(parts[0]!)}`, project: parts[1]!, gitRepo: parts[1]! }
        : { base: envUrl, project: parts[0]!, gitRepo: parts[1]! };
    }
    return { base: envUrl, project: parts[0] ?? repo, gitRepo: parts[0] ?? repo };
  }
  const [org = '', project = '', gitRepo = project] = parts;
  return { base: `https://dev.azure.com/${encodeURIComponent(org)}`, project, gitRepo };
}

export function workItemIdFromUrl(url: string): number | null {
  const m = /\/workitems\/(\d+)(?:[/?#]|$)/i.exec(url);
  return m?.[1] ? Number(m[1]) : null;
}

export function prArtifactParts(url: string): { projectId: string; repoId: string; prId: number } | null {
  if (!url.startsWith(PR_ARTIFACT_PREFIX)) return null;
  const decoded = decodeURIComponent(url.slice(PR_ARTIFACT_PREFIX.length));
  const [projectId, repoId, prRaw] = decoded.split('/');
  const prId = Number(prRaw);
  if (!projectId || !repoId || !Number.isSafeInteger(prId) || prId < 1) return null;
  return { projectId, repoId, prId };
}

export function repoForProject(currentRepo: string, teamProject: string | undefined): string {
  if (!teamProject) return currentRepo;
  const parts = currentRepo.split('/').filter(Boolean);
  const envRaw = process.env['AZURE_DEVOPS_ORG_URL']?.trim().replace(/\/+$/, '');
  const envUrl = envRaw ? (/^https?:\/\//i.test(envRaw) ? envRaw : `https://${envRaw}`) : undefined;
  const hasOrgInEnv = envUrl ? new URL(envUrl).pathname.split('/').filter(Boolean).length > 0 : false;
  if (parts.length >= 3) return `${parts[0]}/${teamProject}/${parts[2]}`;
  if (parts.length === 2) return hasOrgInEnv ? `${teamProject}/${parts[1]}` : `${parts[0]}/${teamProject}`;
  return teamProject;
}

export function prBaseRepo(currentRepo: string, pr: AzurePr): string | null {
  const projName = pr.repository?.project?.name;
  const repoName = pr.repository?.name;
  if (!projName || !repoName) return null;
  const parts = currentRepo.split('/').filter(Boolean);
  const envRaw = process.env['AZURE_DEVOPS_ORG_URL']?.trim().replace(/\/+$/, '');
  const envUrl = envRaw ? (/^https?:\/\//i.test(envRaw) ? envRaw : `https://${envRaw}`) : undefined;
  const hasOrgInEnv = envUrl ? new URL(envUrl).pathname.split('/').filter(Boolean).length > 0 : false;
  if (parts.length >= 3 && !hasOrgInEnv) return `${parts[0]}/${projName}/${repoName}`;
  if (parts.length >= 3) return `${parts[0]}/${projName}/${repoName}`;
  return `${projName}/${repoName}`;
}
