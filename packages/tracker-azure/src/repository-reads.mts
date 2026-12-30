// The reads of an Azure DevOps repository apart from its pull requests: commits, files, builds, alerts and the default branch.
import { SEVERITIES } from '@cedarloom/shared/order';
import { azureConfig } from '@cedarloom/contracts/origins';
import type { AlertKind } from '@cedarloom/contracts/alerts';
import { REPOSITORY_GONE } from '@cedarloom/contracts/names';
import { type CiRun, type ComparedFile, type DefaultBranch, mayBeNamed, type RepositoryProvider, type RunJob, type RunStep, type StoppedJob } from '@cedarloom/contracts/tracker';
import { isNotFound } from '@cedarloom/providers/tracker/http';
import { azureLinks } from './links.mts';
import { API_VERSION, type AzureAlert, type AzureApi, type AzureBuild, type AzureCommit, type AzureTimelineRecord, enc, safePath, stripRef, targetOf, validateId, validateSha, versionType } from './repository-api.mts';
import { summarizeChecks } from './repository-rules.mts';

const JOB_LOG_STRIDE = 1_000_000;

function encodeJobLogId(buildId: number, logId: number): number {
  if (!Number.isSafeInteger(buildId) || buildId < 1) throw new Error(`Invalid Azure build id: ${buildId}`);
  if (!Number.isSafeInteger(logId) || logId < 0 || logId >= JOB_LOG_STRIDE) throw new Error(`Invalid Azure build log id: ${logId}`);
  const encoded = buildId * JOB_LOG_STRIDE + logId;
  if (!Number.isSafeInteger(encoded)) throw new Error(`Azure build job id exceeds safe integer range: ${buildId}:${logId}`);
  return encoded;
}

function decodeJobLogId(id: number): { buildId: number; logId: number } {
  const valid = validateId(id, 'job id');
  return { buildId: Math.floor(valid / JOB_LOG_STRIDE), logId: valid % JOB_LOG_STRIDE };
}

// The alert type of Advanced Security each AlertKind is read as.
const ALERT_TYPES: Record<AlertKind, string> = { dependabot: 'dependency', 'code-scanning': 'code', 'secret-scanning': 'secret' };
const ALERT_SEVERITIES = new Set<string>(SEVERITIES);

function mapBuildStatus(status?: string): string {
  const s = (status ?? '').toLowerCase();
  if (s === 'completed') return 'completed';
  if (s === 'inprogress' || s === 'cancelling') return 'in_progress';
  return 'queued';
}

export function mapBuildResult(result?: string): string | null {
  const r = (result ?? '').toLowerCase();
  if (!r || r === 'none') return null;
  if (r === 'succeeded' || r === 'partiallysucceeded' || r === 'succeededwithissues') return 'success';
  if (r === 'failed') return 'failure';
  if (r === 'canceled' || r === 'cancelled' || r === 'abandoned') return 'cancelled';
  if (r === 'skipped') return 'skipped';
  return r;
}

function mapBuildReason(reason?: string): string {
  const r = (reason ?? '').toLowerCase();
  if (r === 'pullrequest') return 'pull_request';
  if (r === 'individualci' || r === 'batchedci') return 'push';
  if (r === 'schedule' || r === 'scheduleforced') return 'schedule';
  if (r === 'manual') return 'workflow_dispatch';
  return r || 'push';
}

function mapChangeStatus(changeType?: string): string {
  const ct = (changeType ?? '').toLowerCase().split(',')[0]?.trim() ?? '';
  if (ct === 'add') return 'added';
  if (ct === 'delete') return 'removed';
  if (ct === 'edit') return 'modified';
  if (ct === 'rename') return 'renamed';
  return 'changed';
}

export const azureReads = ({ reqJson, reqCachedJson, reqText, getRepoMeta }: AzureApi, self: () => RepositoryProvider) => {

  // Every entry of a commit's tree, its path without the leading slash.
  const treeOf = (repo: string, sha: string): { path: string; sha: string; type: string; mode: string }[] => {
    const t = targetOf(repo);
    const c = reqJson<AzureCommit>('GET', `${t.gitApi}/commits/${validateSha(sha)}?api-version=${API_VERSION}`);
    if (!c.treeId) return [];
    const tree = reqJson<{ treeEntries?: { relativePath?: string; objectId?: string; mode?: string; gitObjectType?: string }[] }>(
      'GET',
      `${t.gitApi}/trees/${enc(c.treeId)}?recursive=true&api-version=${API_VERSION}`,
    );
    return (tree.treeEntries ?? []).flatMap((e) => (e.relativePath && e.objectId ? [{ path: e.relativePath.replace(/^\/+/, ''), sha: e.objectId, type: e.gitObjectType ?? '', mode: e.mode ?? '' }] : []));
  };

  const buildHeadRepo = (repo: string, b: AzureBuild): string | null => {
    const t = targetOf(repo);
    if (!b.repository) return null;
    if (b.repository.type && b.repository.type.toLowerCase() !== 'tfsgit') return '';
    if (b.repository.id) {
      const meta = getRepoMeta(repo);
      if (b.repository.id.toLowerCase() === meta.id.toLowerCase()) return repo;
      return '';
    }
    if (!b.repository.name) return null;
    const last = /[^/]+/y;
    last.lastIndex = repo.lastIndexOf('/') + 1;
    return b.repository.name.toLowerCase() === t.gitRepo.toLowerCase() ? repo : repo.replace(last, b.repository.name);
  };

  const toCiRun = (repo: string, b: AzureBuild): CiRun => {
    const status = mapBuildStatus(b.status);
    const conclusion = status === 'completed' ? mapBuildResult(b.result) : null;
    const headRepository = buildHeadRepo(repo, b);
    return {
      id: b.id,
      name: b.definition?.name ?? b.buildNumber ?? String(b.id),
      path: b.definition?.path ?? 'azure-pipelines.yml',
      workflowId: b.definition?.id ?? 0,
      event: mapBuildReason(b.reason),
      status,
      conclusion,
      attempt: 1,
      headSha: b.triggerInfo?.['pr.sourceSha'] || b.sourceVersion || '',
      headRepository,
      createdAt: b.queueTime ?? b.startTime ?? '',
      updatedAt: b.lastChangedDate ?? b.finishTime ?? b.startTime ?? b.queueTime ?? '',
      url: b['_links']?.web?.href ?? azureLinks.webUrl(repo, { kind: 'run', number: b.id }),
    };
  };

  return {
    // Azure Repos has no releases.
    latestRelease: (repo) => {
      targetOf(repo);
      return null;
    },

    previewUrl: () => null,

    branchTip: (repo, branch) => {
      const oid = self().branchHead(repo, branch);
      if (!oid) throw new Error(`Branch not found: ${branch}`);
      return oid;
    },

    branchHead: (repo, branch) => {
      const t = targetOf(repo);
      try {
        const res = reqJson<{ value?: { name?: string; objectId?: string }[] }>(
          'GET',
          `${t.gitApi}/refs?filter=${enc(`heads/${branch}`)}&api-version=${API_VERSION}`,
        );
        const target = `refs/heads/${branch}`;
        const found = (res.value ?? []).find((r) => r.name === target);
        return found?.objectId ?? null;
      } catch (e) {
        if (isNotFound(e)) return null;
        throw e;
      }
    },

    commit: (repo, sha) => {
      const t = targetOf(repo);
      const c = reqJson<AzureCommit>('GET', `${t.gitApi}/commits/${validateSha(sha)}?api-version=${API_VERSION}`);
      return { message: c.comment ?? '', date: c.committer?.date ?? c.author?.date ?? null };
    },

    commitDate: (repo, sha) => self().commit(repo, sha).date ?? '',

    commitParents: (repo, sha) => {
      const t = targetOf(repo);
      const c = reqJson<AzureCommit>('GET', `${t.gitApi}/commits/${validateSha(sha)}?api-version=${API_VERSION}`);
      return c.parents ?? [];
    },

    compareStatus: (repo, base, head, _onePage) => {
      const t = targetOf(repo);
      const diff = reqJson<{ aheadCount?: number; behindCount?: number }>(
        'GET',
        `${t.gitApi}/diffs/commits?baseVersion=${enc(base)}&baseVersionType=${versionType(base)}&targetVersion=${enc(head)}&targetVersionType=${versionType(head)}&api-version=${API_VERSION}`,
      );
      const ahead = diff.aheadCount ?? 0;
      const behind = diff.behindCount ?? 0;
      if (ahead > 0 && behind > 0) return 'diverged';
      if (ahead > 0) return 'ahead';
      if (behind > 0) return 'behind';
      return 'identical';
    },

    comparedFiles: (repo, base, head): ComparedFile[] | null => {
      const t = targetOf(repo);
      const diff = reqJson<{ allChangesIncluded?: boolean; changes?: { item?: { path?: string; isFolder?: boolean; gitObjectType?: string }; changeType?: string; originalPath?: string; sourceServerItem?: string }[] }>(
        'GET',
        `${t.gitApi}/diffs/commits?baseVersion=${enc(base)}&baseVersionType=${versionType(base)}&targetVersion=${enc(head)}&targetVersionType=${versionType(head)}&$top=300&api-version=${API_VERSION}`,
      );
      if (diff.allChangesIncluded === false || !Array.isArray(diff.changes)) return null;
      return diff.changes
        .filter((c) => !c.item?.isFolder && c.item?.gitObjectType !== 'tree')
        .map((c): ComparedFile => {
          const prev = c.originalPath ?? c.sourceServerItem;
          return {
            path: (c.item?.path ?? '').replace(/^\/+/, ''),
            previousPath: prev ? prev.replace(/^\/+/, '') : null,
            status: mapChangeStatus(c.changeType),
            additions: 0,
            patch: null,
          };
        });
    },

    treeFiles: (repo, ref) => {
      const t = targetOf(repo);
      const res = reqJson<{ value?: { path?: string; isFolder?: boolean; gitObjectType?: string }[] }>(
        'GET',
        `${t.gitApi}/items?recursionLevel=Full&versionDescriptor.version=${enc(ref)}&versionDescriptor.versionType=${versionType(ref)}&api-version=${API_VERSION}`,
      );
      return (res.value ?? [])
        .filter((i) => !i.isFolder && i.gitObjectType !== 'tree' && i.path && i.path !== '/')
        .map((i) => i.path!.replace(/^\/+/, ''));
    },

    treeLinks: (repo, sha) => ({ truncated: false, links: treeOf(repo, sha).filter((e) => e.mode === '120000').map((e) => [e.path, e.sha]) }),
    treeBlobs: (repo, sha, name) => ({ truncated: false, blobs: treeOf(repo, sha).filter((e) => e.type === 'blob' && e.mode !== '120000' && mayBeNamed(e.path, name)).map((e) => [e.path, e.sha]) }),

    blobText: (repo, sha) => {
      const t = targetOf(repo);
      return reqText(`${t.gitApi}/blobs/${validateSha(sha)}?$format=text&api-version=${API_VERSION}`);
    },

    folderFiles: (repo, path) => {
      const t = targetOf(repo);
      const norm = safePath(path);
      const res = reqJson<{ value?: { path?: string; isFolder?: boolean; gitObjectType?: string }[] }>(
        'GET',
        `${t.gitApi}/items?scopePath=${enc(norm)}&recursionLevel=OneLevel&api-version=${API_VERSION}`,
      );
      return (res.value ?? [])
        .filter((i) => !i.isFolder && i.gitObjectType !== 'tree' && i.path && i.path !== norm)
        .map((i) => i.path!.split('/').pop()!)
        .filter(Boolean);
    },

    rawFile: (repo, path) => {
      const t = targetOf(repo);
      return reqText(`${t.gitApi}/items?path=${enc(safePath(path))}&api-version=${API_VERSION}`);
    },

    runHeadRepository: (repo, id) => {
      const t = targetOf(repo);
      try {
        const b = reqJson<AzureBuild>('GET', `${t.projectApi}/build/builds/${validateId(id, 'build')}?api-version=${API_VERSION}`);
        return buildHeadRepo(repo, b) ?? '';
      } catch (e) {
        if (isNotFound(e)) return '';
        throw e;
      }
    },

    headRuns: (repo, head) => {
      const t = targetOf(repo);
      const sha = validateSha(head).toLowerCase();
      const meta = getRepoMeta(repo);
      const res = reqJson<{ value?: AzureBuild[] }>(
        'GET',
        `${t.projectApi}/build/builds?repositoryId=${enc(meta.id)}&repositoryType=TfsGit&api-version=${API_VERSION}`,
      );
      return (res.value ?? [])
        .filter((b) => (b.sourceVersion ?? '').toLowerCase() === sha || (b.triggerInfo?.['pr.sourceSha'] ?? '').toLowerCase() === sha)
        .map((b) => toCiRun(repo, b));
    },

    branchRuns: (repo, branch) => {
      const t = targetOf(repo);
      const meta = getRepoMeta(repo);
      const res = reqJson<{ value?: AzureBuild[] }>(
        'GET',
        `${t.projectApi}/build/builds?repositoryId=${enc(meta.id)}&repositoryType=TfsGit&branchName=${enc(`refs/heads/${branch}`)}&api-version=${API_VERSION}`,
      );
      return (res.value ?? []).map((b) => toCiRun(repo, b));
    },

    completedRuns: (repo, branch) => {
      const t = targetOf(repo);
      const meta = getRepoMeta(repo);
      const res = reqCachedJson<{ value?: AzureBuild[] }>(
        `${t.projectApi}/build/builds?repositoryId=${enc(meta.id)}&repositoryType=TfsGit&branchName=${enc(`refs/heads/${branch}`)}&statusFilter=completed&$top=100&api-version=${API_VERSION}`,
        true,
      );
      return (res.value ?? []).map((b) => toCiRun(repo, b));
    },

    activeWorkflows: (repo) => {
      const t = targetOf(repo);
      const res = reqCachedJson<{ value?: { id: number; queueStatus?: string }[] }>(
        `${t.projectApi}/build/definitions?api-version=${API_VERSION}`,
        true,
      );
      return (res.value ?? []).filter((d) => (d.queueStatus ?? '').toLowerCase() !== 'disabled').map((d) => d.id);
    },

    runJobs: (repo, id): RunJob[] => {
      const t = targetOf(repo);
      const buildId = validateId(id, 'build');
      const timeline = reqJson<{ records?: AzureTimelineRecord[] }>(
        'GET',
        `${t.projectApi}/build/builds/${buildId}/timeline?api-version=${API_VERSION}`,
      );
      const records = timeline.records ?? [];
      const jobs = records.filter((r) => r.type === 'Job');
      return jobs.map((job): RunJob => {
        const steps: RunStep[] = records
          .filter((r) => r.type === 'Task' && r.parentId === job.id)
          .map((s) => ({
            name: s.name ?? s.id,
            conclusion: mapBuildResult(s.result),
            startedAt: s.startTime ?? null,
            completedAt: s.finishTime ?? null,
          }));
        return {
          id: encodeJobLogId(buildId, job.log?.id ?? 0),
          name: job.name ?? job.id,
          conclusion: mapBuildResult(job.result),
          startedAt: job.startTime ?? null,
          completedAt: job.finishTime ?? null,
          steps,
        };
      });
    },

    // A job without an agent (workerName) whose error says that none can take it. The timeline names no other cause.
    stoppedJobs: (repo, id) => {
      const t = targetOf(repo);
      const { records = [] } = reqJson<{ records?: AzureTimelineRecord[] }>('GET', `${t.projectApi}/build/builds/${validateId(id, 'build')}/timeline?api-version=${API_VERSION}`);
      return records.flatMap((job): StoppedJob[] => {
        const says = (text: RegExp) => job.issues?.some((i) => text.test(i.message ?? '')) === true;
        if (job.type !== 'Job' || job.result !== 'failed' || job.workerName || records.some((s) => s.type === 'Task' && s.parentId === job.id)) return [];
        const why = says(/^No hosted parallelism has been purchased or granted/) ? 'the organization has no parallel job' : says(/^No agent found in pool /) ? 'no agent in its pool meets its demands' : null;
        return why === null ? [] : [{ name: job.name ?? job.id, endedAt: job.finishTime ?? null, by: 'blocked', why }];
      });
    },

    jobLog: (repo, id) => {
      const t = targetOf(repo);
      const { buildId, logId } = decodeJobLogId(id);
      if (buildId < 1 || logId < 1) throw new Error(`Azure build job ${id} has no log`);
      return reqText(`${t.projectApi}/build/builds/${buildId}/logs/${logId}?api-version=${API_VERSION}`);
    },

    // The active alerts of Advanced Security (an add-on, on Azure DevOps Services alone): none where the project lacks it or the token may not read it.
    // shortcut: the first 100 alerts of the default branch; page on the x-ms-continuationtoken header once a repository has more open ones.
    alerts: (repo, kind) => {
      const t = targetOf(repo), cfg = azureConfig();
      const host = t.base.startsWith('https://dev.azure.com/') ? t.base.replace('https://dev.azure.com/', 'https://advsec.dev.azure.com/') : cfg.kind === 'services-vs' ? `https://advsec.dev.azure.com/${enc(cfg.org)}` : null;
      if (host === null) return [];
      const q = new URLSearchParams({ 'criteria.alertType': ALERT_TYPES[kind], 'criteria.states': 'active', top: '100', 'api-version': '7.2-preview.1' });
      let found: AzureAlert[];
      try {
        // The docs list a bare array; a list the API wraps elsewhere comes as { value }.
        const read = reqJson<AzureAlert[] | { value?: AzureAlert[] }>('GET', `${host}/${enc(t.project)}/_apis/alert/repositories/${enc(t.gitRepo)}/alerts?${q.toString()}`);
        found = Array.isArray(read) ? read : read.value ?? [];
      } catch (e) {
        if (isNotFound(e) || (e as { status?: number }).status === 403) return [];
        throw e;
      }
      return found.map((a) => ({
        number: a.alertId, severity: ALERT_SEVERITIES.has(a.severity ?? '') ? a.severity! : null, ecosystem: null,
        package: kind === 'dependabot' ? a.logicalLocations?.find((l) => l.kind === 'vulnerableDependency')?.fullyQualifiedName ?? a.title ?? null : null,
        manifest: kind === 'dependabot' ? a.physicalLocations?.[0]?.filePath ?? null : null, patched: null, tool: a.tools?.[0]?.name ?? null, createdAt: null,
      }));
    },
    // Azure names no patched version, so nothing asks which fix it brings itself.
    alertTool: () => 'none',
    alertUpdates: () => ({}),

    defaultBranch: (repo, paths): DefaultBranch | null => {
      const t = targetOf(repo);
      let meta: ReturnType<typeof getRepoMeta>;
      try { meta = getRepoMeta(repo); } catch (e) { throw isNotFound(e) ? new Error(REPOSITORY_GONE) : e; }
      const name = stripRef(meta.defaultBranch) || 'main';
      // Azure answers no other read of a disabled repository.
      if (meta.isDisabled) return { archived: true, name, head: null, files: paths.map(() => null) };
      const headOid = self().branchHead(repo, name);
      if (!headOid) return null;
      const commitsRes = reqJson<{ value?: AzureCommit[] }>(
        'GET',
        `${t.gitApi}/commits?searchCriteria.itemVersion.version=${enc(headOid)}&searchCriteria.itemVersion.versionType=commit&$top=100&api-version=${API_VERSION}`,
      );
      const history = (commitsRes.value ?? []).map((c) => ({
        oid: c.commitId,
        bot: /\[bot\]$/i.test(c.author?.name ?? '') || /\[bot\]$/i.test(c.author?.email ?? ''),
      }));
      const state = summarizeChecks(self().commitChecks(repo, headOid));
      const files = paths.map((p): string | null | false => {
        try {
          const content = reqText(
            `${t.gitApi}/items?path=${enc(safePath(p))}&versionDescriptor.version=${enc(headOid)}&versionDescriptor.versionType=commit&api-version=${API_VERSION}`,
          );
          return content.includes('\0') ? false : content;
        } catch (e) {
          if (isNotFound(e)) return null;
          throw e;
        }
      });
      return { name, head: { oid: headOid, state, history }, files };
    },

    defaultBranchHead: (repo) => {
      const meta = getRepoMeta(repo);
      return self().branchHead(repo, stripRef(meta.defaultBranch) || 'main');
    },

  } satisfies Partial<RepositoryProvider>;
};
