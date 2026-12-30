// The reads of a Gitea or Forgejo repository apart from its pull requests: commits, files, workflow runs and the default branch.
import type { AlertKind } from '@cedarloom/contracts/alerts';
import { type CiRun, type ComparedFile, type DefaultBranch, mayBeNamed, type RepositoryProvider, type RunJob } from '@cedarloom/contracts/tracker';
import { isNotFound } from '@cedarloom/providers/tracker/http';
import { type GiteaApi, type GtActionJob, type GtActionRun, type GtBlob, type GtBranch, type GtCommit, type GtCompare, type GtContent, type GtForgejoRun, type GtPr, type GtPrFile, type GtTree, type GtWorkflow, isBotLogin, isConflictStatus, positiveId, repoPath, safeCompareRef, safePath, safeSegment, safeTreeRef } from './api.mts';
import { diffFiles } from './diff.mts';
import { linksOf } from './links.mts';
import { checksOf } from './repository-rules.mts';

const runStatusOf = (status?: string, conclusion?: string | null): string => {
  if (conclusion) return 'completed';
  switch ((status ?? '').toLowerCase()) {
    case 'completed':
    case 'success':
    case 'failure':
    case 'cancelled':
    case 'skipped': return 'completed';
    case 'in_progress':
    case 'running': return 'in_progress';
    default: return 'queued';
  }
};

export const runConclusionOf = (status?: string, conclusion?: string | null): string | null => {
  if (conclusion) return conclusion.toLowerCase();
  switch ((status ?? '').toLowerCase()) {
    case 'success': return 'success';
    case 'failure': return 'failure';
    case 'cancelled': return 'cancelled';
    case 'skipped': return 'skipped';
    default: return null;
  }
};

// Both hosts name a workflow by its file alone, so a number made of that name stands for its id.
const workflowIdOf = (file: string): number => {
  let hash = 0;
  for (let i = 0; i < file.length; i++) hash = ((hash * 31) + file.charCodeAt(i)) | 0;
  return Math.abs(hash) || 1;
};
export const workflowFile = (r: GtActionRun): string => (r.path ?? '').replace(/@refs\/.*$/, '');

const decodeBase64 = (content: string | undefined): string =>
  Buffer.from((content ?? '').replace(/\s+/g, ''), 'base64').toString('utf8');

// The diff's files where they are the ones listed names, else null: a list the host gives apart from its diff shows one cut short.
const listedDiff = (diff: string, listed: { filename: string; previous_filename?: string }[] | null | undefined): ComparedFile[] | null => {
  const files = diffFiles(diff);
  if (!files || !listed) return files;
  const names = (paths: (string | null | undefined)[]) => JSON.stringify([...new Set(paths.filter(Boolean))].sort((a, b) => a!.localeCompare(b!)));
  return names(files.flatMap((f) => [f.path, f.previousPath])) === names(listed.flatMap((f) => [f.filename, f.previous_filename])) ? files : null;
};
// A diff the host does not give is no list of files.
const unlessUnread = (read: () => ComparedFile[] | null): ComparedFile[] | null => {
  try { return read(); } catch { return null; }
};

// The workflow runs a query names, as the API gives them.
export const rawRunsOf = ({ http, unlessUnsupported }: GiteaApi) => <R = GtActionRun,>(repo: string, query: string, limit = Infinity): R[] => unlessUnsupported([], () => {
  const res = http.send<{ workflow_runs?: R[] } | R[]>('GET', `/repos/${repoPath(repo)}/actions/runs${query}`);
  return (Array.isArray(res.data) ? res.data : (res.data?.workflow_runs ?? [])).slice(0, limit);
});

type Head = { ref?: unknown; repo?: { full_name?: unknown } | null };
// A Forgejo run's event payload: a push's and a dispatch's name their full ref, a created tag's its ref_type, a release its release.
type Payload = { ref?: unknown; ref_type?: unknown; release?: unknown; pull_request?: { head?: Head | null } | null };
const payloadOf = (r: GtForgejoRun): Payload => {
  try {
    return JSON.parse(r.event_payload || '{}') ?? {};
  } catch {
    return {};
  }
};
// The head a payload names: only a pull request's run has one.
const payloadHead = (r: GtForgejoRun): Head => payloadOf(r).pull_request?.head ?? {};
// The head branch a Forgejo run ran on; a tag's run has none, though its prettyref is the tag's name. A delete run runs on the
// default branch, though its payload names what was deleted.
export const runBranch = (r: GtForgejoRun): string | null => {
  const p = payloadOf(r);
  const ref = p.pull_request?.head?.ref;
  if (typeof ref === 'string' && ref) return ref;
  if (r.event !== 'delete' && (p.ref_type === 'tag' || p.release || (typeof p.ref === 'string' && p.ref.startsWith('refs/tags/')))) return null;
  return r.prettyref && !r.prettyref.startsWith('#') ? r.prettyref : null;
};
// The fork flag decides: a fork's run is never repo's own, also where its payload names repo (an AGit pull request's does), and a
// run without the flag is repo's, though a comment's payload names a fork.
const headRepositoryOf = (repo: string, r: GtForgejoRun): string => {
  if (!r.is_fork_pull_request) return repo;
  const name = payloadHead(r).repo?.full_name;
  return typeof name === 'string' && name.toLowerCase() !== repo.toLowerCase() ? name : '';
};
const toForgejoRun = (repo: string, r: GtForgejoRun): CiRun => {
  const conclusion = runConclusionOf(r.status);
  return {
    id: r.id, name: r.workflow_id, path: r.workflow_id, workflowId: workflowIdOf(r.workflow_id), event: r.trigger_event || r.event,
    status: runStatusOf(r.status, conclusion), conclusion, attempt: 1, headSha: r.commit_sha, headRepository: headRepositoryOf(repo, r),
    createdAt: r.created, updatedAt: r.updated, url: r.html_url,
  };
};

export const giteaReads = (api: GiteaApi) => {
  const { flavor, http, get, all, unlessNotFound, unlessUnsupported, getRepo, getPr } = api;
  const links = linksOf(flavor);
  const rawRuns = rawRunsOf(api);
  const { combinedStatus } = checksOf(api);

  // Every entry of a commit's tree.
  const treeOf = (repo: string, sha: string) => get<GtTree>(`/repos/${repoPath(repo)}/git/trees/${safeSegment(sha, 'commit ref')}?recursive=1`).data;

  const getCommit = (repo: string, sha: string) => get<GtCommit>(`/repos/${repoPath(repo)}/git/commits/${safeSegment(sha, 'commit ref')}`).data;

  const toRun = (repo: string, r: GtActionRun): CiRun => {
    const conclusion = runConclusionOf(r.status, r.conclusion), file = workflowFile(r);
    return {
      id: r.id, name: file, path: file, workflowId: workflowIdOf(file),
      event: r.event ?? 'push', status: runStatusOf(r.status, conclusion), conclusion, attempt: r.run_attempt ?? 1,
      headSha: r.head_sha ?? '', headRepository: r.head_repository?.full_name ?? r.repository?.full_name ?? repo,
      createdAt: r.created_at ?? '', updatedAt: r.updated_at ?? r.created_at ?? '', url: r.html_url || links.webUrl(repo, { kind: 'run', number: r.id }),
    };
  };

  const listRuns = (repo: string, query: string, limit = Infinity): CiRun[] => rawRuns(repo, query, limit).map((r) => toRun(repo, r));

  // Forgejo's newest runs a query names, at most pages of 50: it pages only when asked, and counts the matches in total_count.
  const forgejoRuns = (repo: string, query: string, pages = Infinity, keep: (r: GtForgejoRun) => boolean = () => true): CiRun[] => unlessUnsupported([], () => {
    const runs = new Map<number, CiRun>();
    for (let page = 1, seen = 0; page <= pages; page++) {
      const { data } = http.send<{ workflow_runs?: GtForgejoRun[]; total_count?: number }>('GET', `/repos/${repoPath(repo)}/actions/runs?${query}${query && '&'}limit=50&page=${page}`);
      const batch = data?.workflow_runs ?? [];
      for (const r of batch) if (keep(r)) runs.set(r.id, toForgejoRun(repo, r));
      seen += batch.length;
      if (!batch.length || seen >= (data?.total_count ?? 0)) break;
    }
    return [...runs.values()];
  });
  const forgejo = flavor === 'forgejo';
  const byRef = (ref: string) => `ref=${encodeURIComponent(ref)}`;
  // Forgejo filters by no head branch, and a pull request's run has the ref refs/pull/<n>/head, so the branch is matched here.
  // Once that branch is deleted, Forgejo names the pull request's head refs/pull/<n>/head: its own runs have that ref, the push runs
  // the branch's, which the pull request still names in head.label (empty for an AGit one, which has no branch).
  const deletedBranchRuns = (repo: string, ref: string, n: string): CiRun[] => {
    const head = getPr(repo, n).head;
    const pushed = head?.label && head.repo?.full_name?.toLowerCase() === repo.toLowerCase() ? forgejoRuns(repo, byRef(`refs/heads/${head.label}`)) : [];
    return [...forgejoRuns(repo, byRef(ref)), ...pushed].sort((a, b) => b.id - a.id);
  };
  // shortcut: the 200 newest runs of the repository; page further once a closed pull request's runs are older than that.
  const forgejoBranchRuns = (repo: string, branch: string): CiRun[] => {
    const n = /^refs\/pull\/(\d+)\/head$/.exec(branch)?.[1];
    return n === undefined ? forgejoRuns(repo, '', 4, (r) => runBranch(r) === branch) : deletedBranchRuns(repo, branch, n);
  };
  // Forgejo lists no workflows: they are the files, at any depth, of the first of these folders its default branch has, each named by
  // its path in the folder. It names no disabled one.
  const filesUnder = (repo: string, folder: string): string[] | null => {
    const items = unlessNotFound(null, () => get<GtContent[]>(`/repos/${repoPath(repo)}/contents/${safePath(folder, 'folder path')}`).data);
    if (!Array.isArray(items)) return null;
    return items.flatMap((e) => (e.type === 'dir' ? (filesUnder(repo, `${folder}/${e.name}`) ?? []).map((name) => `${e.name}/${name}`) : e.type === 'file' ? [e.name] : []));
  };
  const forgejoWorkflows = (repo: string): number[] => {
    for (const folder of ['.forgejo/workflows', '.gitea/workflows', '.github/workflows']) {
      const files = filesUnder(repo, folder);
      if (files) return files.filter((name) => /\.ya?ml$/.test(name)).map(workflowIdOf);
    }
    return [];
  };
  // A scheduled run's ref is the bare branch name, every other run's the full one.
  const forgejoCompletedRuns = (repo: string, branch: string): CiRun[] => [`refs/heads/${branch}`, branch]
    .flatMap((ref) => forgejoRuns(repo, `${byRef(ref)}&status=success&status=failure&status=cancelled&status=skipped`, 2))
    .sort((a, b) => b.id - a.id).slice(0, 100);

  // Forgejo lists a run's jobs without steps: 17 gives them with the job alone, where none means no runner ran it. 16 gives none at
  // all, so there the job stands for its one failed step: nothing tells a lost runner from a real failure there.
  const forgejoSteps = (repo: string, job: GtActionJob): NonNullable<GtActionJob['steps']> => unlessUnsupported(
    [{ name: job.name, conclusion: 'failure' }],
    () => get<GtActionJob>(`/repos/${repoPath(repo)}/actions/jobs/${positiveId(job.id, 'job id')}`).data.steps ?? [],
  );

  const comparison = (repo: string, base: string, head: string): GtCompare =>
    get<GtCompare>(`/repos/${repoPath(repo)}/compare/${safeCompareRef(base, 'base ref')}...${safeCompareRef(head, 'head ref')}`).data;

  // Forgejo serves no diff of two commits, only of one commit and of a pull request: a comparison that is neither has no files.
  const forgejoCompared = (repo: string, base: string, head: string, cmp: GtCompare, only: string | undefined): ComparedFile[] | null => {
    const at = `/repos/${repoPath(repo)}`;
    // Two histories with no commit in common compare as no commits too, in both directions.
    if (cmp.total_commits === 0) return base === head || (comparison(repo, head, base).total_commits ?? 0) > 0 ? [] : null;
    if (only !== undefined) return listedDiff(http.text(`${at}/git/commits/${safeSegment(only, 'commit ref')}.diff`), cmp.files);
    const isOf = (p: GtPr) => p.head?.sha === head && (p.base?.ref === base || p.base?.sha === base);
    const pull = all<GtPr>(`${at}/pulls?state=open`).find(isOf);
    if (!pull?.merge_base) return null;
    const own = `${at}/pulls/${positiveId(pull.number, 'pull request number')}`;
    // A pull request's diff runs from the merge base Forgejo stored to its own ref of the head, and both follow a push late: the ref must be
    // at head, and the merge base the one of base and head, which leaves the same commits.
    const shas = (c: GtCompare) => JSON.stringify((c.commits ?? []).map((x) => x.sha).sort());
    if (all<GtCommit>(`${own}/commits`, 1)[0]?.sha !== head || shas(comparison(repo, pull.merge_base, head)) !== shas(cmp)) return null;
    const files = listedDiff(http.text(`${own}.diff`), all<GtPrFile>(`${own}/files`));
    const now = getPr(repo, pull.number);
    return isOf(now) && now.merge_base === pull.merge_base ? files : null;
  };

  return {
    latestRelease: (repo) => unlessNotFound(null, () => get<{ tag_name: string }>(`/repos/${repoPath(repo)}/releases/latest`).data.tag_name),
    previewUrl: () => null,
    branchTip: (repo, branch) => get<GtBranch>(`/repos/${repoPath(repo)}/branches/${safePath(branch, 'branch')}`).data.commit.id,
    branchHead: (repo, branch) => unlessNotFound(null, () => get<GtBranch>(`/repos/${repoPath(repo)}/branches/${safePath(branch, 'branch')}`).data.commit.id),
    commit: (repo, sha) => {
      const c = getCommit(repo, sha);
      return { message: c.commit.message, date: c.commit.committer?.date ?? c.commit.author?.date ?? null };
    },
    commitDate: (repo, sha) => {
      const c = getCommit(repo, sha);
      return c.commit.committer?.date ?? c.commit.author?.date ?? '';
    },
    commitParents: (repo, sha) => (getCommit(repo, sha).parents ?? []).map((p) => p.sha),
    compareStatus: (repo, base, head) => {
      if (base === head) return 'identical';
      const rp = repoPath(repo);
      const b = safeCompareRef(base, 'base ref');
      const h = safeCompareRef(head, 'head ref');
      const fwd = get<GtCompare>(`/repos/${rp}/compare/${b}...${h}`).data.total_commits ?? 0;
      const rev = get<GtCompare>(`/repos/${rp}/compare/${h}...${b}`).data.total_commits ?? 0;
      return fwd === 0 && rev === 0 ? 'identical' : fwd > 0 && rev === 0 ? 'ahead' : fwd === 0 && rev > 0 ? 'behind' : 'diverged';
    },
    comparedFiles: (repo, base, head) => {
      const cmp = comparison(repo, base, head);
      const only = cmp.total_commits === 1 && cmp.commits?.[0]?.parents?.length === 1 ? cmp.commits[0] : undefined;
      return unlessUnread(() => {
        if (forgejo) return forgejoCompared(repo, base, head, cmp, only?.sha);
        const files = listedDiff(http.text(`/repos/${repoPath(repo)}/compare/${safeCompareRef(base, 'base ref')}...${safeCompareRef(head, 'head ref')}?output=diff`), only?.files);
        return files && !files.length && cmp.commits?.some((c) => c.files?.length) ? null : files;
      });
    },
    treeFiles: (repo, ref) => get<GtTree>(`/repos/${repoPath(repo)}/git/trees/${safeTreeRef(ref, 'tree ref')}?recursive=1`).data.tree.filter((t) => t.type === 'blob').map((t) => t.path),
    treeLinks: (repo, sha) => {
      const t = treeOf(repo, sha);
      return { truncated: Boolean(t.truncated), links: t.tree.filter((e) => e.mode === '120000').map((e): [string, string] => [e.path, e.sha]) };
    },
    treeBlobs: (repo, sha, name) => {
      const t = treeOf(repo, sha);
      return { truncated: Boolean(t.truncated), blobs: t.tree.filter((e) => e.type === 'blob' && e.mode !== '120000' && mayBeNamed(e.path, name)).map((e): [string, string] => [e.path, e.sha]) };
    },
    blobText: (repo, sha) => decodeBase64(get<GtBlob>(`/repos/${repoPath(repo)}/git/blobs/${safeSegment(sha, 'blob sha')}`).data.content),
    folderFiles: (repo, folder) => {
      const encoded = safePath(folder, 'folder path', true);
      const items = get<GtContent[]>(`/repos/${repoPath(repo)}/contents${encoded ? `/${encoded}` : ''}`).data;
      return (Array.isArray(items) ? items : []).filter((e) => e.type === 'file').map((e) => e.name);
    },
    rawFile: (repo, name) => http.text(`/repos/${repoPath(repo)}/raw/${safePath(name, 'file path')}`),

    runHeadRepository: (repo, id) => unlessUnsupported('', () => {
      const path = `/repos/${repoPath(repo)}/actions/runs/${positiveId(id, 'run id')}`;
      if (forgejo) return headRepositoryOf(repo, get<GtForgejoRun>(path).data);
      const r = get<GtActionRun>(path).data;
      return r.head_repository?.full_name ?? r.repository?.full_name ?? repo;
    }),
    headRuns: (repo, head) => (forgejo ? forgejoRuns(repo, `head_sha=${encodeURIComponent(head)}`) : listRuns(repo, `?head_sha=${encodeURIComponent(head)}`)),
    branchRuns: (repo, branch) => (forgejo ? forgejoBranchRuns(repo, branch) : listRuns(repo, `?branch=${encodeURIComponent(branch)}`)),
    completedRuns: (repo, branch) => (forgejo
      ? forgejoCompletedRuns(repo, branch)
      : listRuns(repo, `?branch=${encodeURIComponent(branch)}&status=completed`, 100)),
    activeWorkflows: (repo) => (forgejo ? forgejoWorkflows(repo) : unlessUnsupported([], () => {
      const data = get<{ workflows?: GtWorkflow[] } | GtWorkflow[]>(`/repos/${repoPath(repo)}/actions/workflows`).data;
      const list = Array.isArray(data) ? data : (data?.workflows ?? []);
      return list.filter((w) => w.state === undefined || w.state === 'active').map((w) => workflowIdOf(w.id));
    })),
    runJobs: (repo, id) => unlessUnsupported([], (): RunJob[] => {
      const data = get<{ jobs?: GtActionJob[] } | GtActionJob[]>(`/repos/${repoPath(repo)}/actions/runs/${positiveId(id, 'run id')}/jobs`).data;
      const jobs = Array.isArray(data) ? data : (data?.jobs ?? []);
      return jobs.map((j): RunJob => {
        const conclusion = runConclusionOf(j.status, j.conclusion);
        const steps = forgejo && conclusion === 'failure' && !j.steps?.length ? forgejoSteps(repo, j) : (j.steps ?? []);
        return {
          id: j.id, name: j.name, conclusion, startedAt: j.started_at ?? null, completedAt: j.completed_at ?? null,
          steps: steps.map((s) => ({ name: s.name, conclusion: s.conclusion ?? runConclusionOf(s.status), startedAt: s.started_at ?? s.started ?? null, completedAt: s.completed_at ?? s.stopped ?? null })),
        };
      });
    }),
    // Neither host tells a job no runner took from one a person cancelled.
    stoppedJobs: () => [],
    jobLog: (repo, id) => http.text(`/repos/${repoPath(repo)}/actions/jobs/${positiveId(id, 'job id')}/logs`),

    // Neither Gitea nor Forgejo exposes a security-alerts API.
    alerts: (_repo, _kind: AlertKind) => [],
    alertTool: () => 'none',
    alertUpdates: () => ({}),

    defaultBranch: (repo, paths): DefaultBranch | null => {
      const r = getRepo(repo);
      const name = r.default_branch;
      if (r.empty || !name) return null;
      let commits: GtCommit[];
      try {
        commits = all<GtCommit>(`/repos/${repoPath(repo)}/commits?sha=${encodeURIComponent(name)}`, 100);
      } catch (e) {
        if (isConflictStatus(e) || isNotFound(e)) return null;
        throw e;
      }
      const oid = commits[0]?.sha;
      if (!oid) return null;
      const files = paths.map((file): string | null | false => {
        const encoded = safePath(file, 'file path');
        const entry = unlessNotFound<GtContent | null, null>(null, () => get<GtContent>(`/repos/${repoPath(repo)}/contents/${encoded}?ref=${encodeURIComponent(oid)}`).data);
        if (!entry) return null;
        if (entry.encoding !== 'base64' || typeof entry.content !== 'string') return false;
        const decoded = decodeBase64(entry.content);
        return /[\0\uFFFD]/.test(decoded) ? false : decoded;
      });
      return {
        name,
        head: { oid, state: combinedStatus(repo, oid), history: commits.map((c) => ({ oid: c.sha, bot: isBotLogin(c.author?.login) })) },
        files,
      };
    },
    defaultBranchHead: (repo) => {
      const r = getRepo(repo);
      const name = r.default_branch;
      return !r.empty && name ? unlessNotFound(null, () => get<GtBranch>(`/repos/${repoPath(repo)}/branches/${safePath(name, 'branch')}`).data.commit.id) : null;
    },

  } satisfies Partial<RepositoryProvider>;
};
