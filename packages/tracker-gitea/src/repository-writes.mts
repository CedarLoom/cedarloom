// The writes to Gitea and Forgejo: pull requests and their merge, labels, comments, reviewers and threads, and the rerun of a run.
import { giteaBase, isGiteaName } from '@cedarloom/contracts/origins';
import { asOneComment, type RepositoryProvider } from '@cedarloom/contracts/tracker';
import { fileForm, httpError, uploadBelow, uploadImages } from '@cedarloom/providers/tracker/http';
import { COMMIT_SHA, DRAFT_TITLE, type GiteaApi, type GtLabel, type GtPr, type GtReviewComment, isUnsupportedStatus, positiveId, repoPath } from './api.mts';
import { linksOf } from './links.mts';
import { originFromCwd } from '@cedarloom/providers/tracker/origin';

const THREAD_ID = /^(gitea|forgejo):([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)#([1-9]\d*)$/;

export const giteaWrites = ({ flavor, http, get, send, all, getPr, getReviews }: GiteaApi) => ({
  createPullRequest: (repo, head, base, title, body) => send<GtPr>('POST', `/repos/${repoPath(repo)}/pulls`, { head, base, title, body }).data.html_url,
  // issueCreateIssueAttachment of the API: a pull request is an issue there.
  uploadPullRequestImages: (repo, n, bodyFile, files) => uploadImages(bodyFile, files,
    (file) => uploadBelow(giteaBase(flavor).base, http.send<{ browser_download_url?: string }>('POST', `/repos/${repoPath(repo)}/issues/${positiveId(n, 'pull request number')}/assets`, fileForm('attachment', file)).data.browser_download_url),
    (body) => { send('PATCH', `/repos/${repoPath(repo)}/pulls/${positiveId(n, 'pull request number')}`, { body }); }),
  stackPullRequest: () => { throw new Error(`${flavor} has no stacked pull requests`); },
  pageReads: () => { throw new Error(`the ${flavor} provider reads no page data in one call`); },
  projectFacts: () => { throw new Error(`the ${flavor} provider reads no project facts`); },
  mergeStack: () => { throw new Error(`${flavor} has no stacked pull requests`); },
  stackBelow: () => null,
  editPullRequestBody: (repo, n, body) => {
    send('PATCH', `/repos/${repoPath(repo)}/pulls/${positiveId(n, 'pull request number')}`, { body });
  },
  // head_commit_id pins the checked head; merge_when_checks_succeed is never sent (auto-merge cannot be pinned).
  mergePullRequest: (repo, n, head) => {
    if (!COMMIT_SHA.test(head)) throw new Error(`Invalid commit sha for pinned merge: ${head}`);
    try { send('POST', `/repos/${repoPath(repo)}/pulls/${positiveId(n, 'pull request number')}/merge`, { Do: 'squash', head_commit_id: head }); } catch (e) {
      // The host still tests the merge, which it words as a refusal: a server error, without its HTTP 405, is tried again on the next poll.
      const { status, message } = e as { status?: number; message: string };
      throw status === 405 && /try again later/i.test(message) ? httpError(503, 'the host still tests the merge, try again later') : e;
    }
  },

  enqueuePullRequest: () => { throw new Error(`enqueuePullRequest is unsupported on ${flavor}`); },
  dequeuePullRequest: () => { throw new Error(`dequeuePullRequest is unsupported on ${flavor}`); },
  disableAutoMerge: (repo, n) => {
    send('DELETE', `/repos/${repoPath(repo)}/pulls/${positiveId(n, 'pull request number')}/merge`, undefined, [404]);
  },
  // A pull request shares the issues' numbers, so its labels (by id, created where repo has none) and comments are the issue API's.
  addPullRequestLabel: (repo, n, name) => {
    const rp = repoPath(repo);
    const label = all<GtLabel>(`/repos/${rp}/labels`).find((l) => l.name.toLowerCase() === name.toLowerCase()) ?? send<GtLabel>('POST', `/repos/${rp}/labels`, { name, color: '#428bca' }).data;
    send('POST', `/repos/${rp}/issues/${positiveId(n, 'pull request number')}/labels`, { labels: [label.id] });
  },
  removePullRequestLabel: (repo, n, name) => {
    const rp = repoPath(repo);
    const id = positiveId(n, 'pull request number');
    const label = get<GtLabel[]>(`/repos/${rp}/issues/${id}/labels`).data.find((l) => l.name.toLowerCase() === name.toLowerCase());
    if (!label) throw httpError(404, `Label ${name} is not on ${repo}#${id}`);
    send('DELETE', `/repos/${rp}/issues/${id}/labels/${label.id}`);
  },
  commentPullRequest: (repo, n, body) => send<{ html_url: string }>('POST', `/repos/${repoPath(repo)}/issues/${positiveId(n, 'pull request number')}/comments`, { body }).data.html_url,

  // Gitea and Forgejo read a draft from the title's prefix, which a server can set.
  setPullRequestDraft: (repo, n, draft) => {
    const { title, draft: is } = getPr(repo, n);
    if (Boolean(is) === draft) return;
    const retitle = (to: string) => send<GtPr>('PATCH', `/repos/${repoPath(repo)}/pulls/${positiveId(n, 'pull request number')}`, { title: to }).data;
    if (Boolean(retitle(draft ? `WIP: ${title}` : title.replace(DRAFT_TITLE, '')).draft) === draft) return;
    retitle(title);
    throw new Error(`this ${flavor} server reads no draft from the title prefix WIP:`);
  },

  requestReviewers: (repo, n, { users, teams }) => {
    send('POST', `/repos/${repoPath(repo)}/pulls/${positiveId(n, 'pull request number')}/requested_reviewers`, { reviewers: users, team_reviewers: teams });
  },

  approvePullRequest: () => { throw new Error(`the watcher approves no pull request of ${flavor}`); },
  dismissApprovals: () => { throw new Error(`the watcher approves no pull request of ${flavor}`); },
  reviewPullRequest(repo, n, _head, body, comments) { this.commentPullRequest!(repo, n, asOneComment(body, comments)); },
  replyInThread: (repo, n, comment, body) => {
    const own = repo ?? originFromCwd(linksOf(flavor));
    const id = positiveId(comment, 'review comment id'), pull = `/repos/${repoPath(own)}/pulls/${positiveId(n, 'pull request number')}`;
    if (flavor === 'forgejo') {
      // Forgejo has no reply: a comment of the same review on the same line joins the thread.
      for (const r of getReviews(own, n)) {
        const comments = `${pull}/reviews/${r.id}/comments`, on = all<GtReviewComment>(comments).find((c) => String(c.id) === id);
        if (!on) continue;
        if (!on.position && !on.original_position) throw new Error(`comment ${id} is on no line of the diff any more, so nothing can join its thread`);
        return send<GtReviewComment>('POST', comments, { path: on.path, body, ...(on.position ? { new_position: on.position } : { old_position: on.original_position }) }).data.html_url ?? '';
      }
      throw httpError(404, `Review comment ${id} is not on ${own}#${n}`);
    }
    try {
      return send<GtReviewComment>('POST', `${pull}/comments/${id}/replies`, { body }).data.html_url ?? '';
    } catch (e) {
      if (isUnsupportedStatus(e)) throw new Error(`replyInThread is unsupported on this ${flavor} server`);
      throw e;
    }
  },
  resolveThread: (id) => {
    const match = THREAD_ID.exec(id);
    if (!match || match[1] !== flavor || !isGiteaName(match[2]!)) throw new Error(`Invalid ${flavor} thread id: ${id}`);
    const [, , repo, commentId] = match;
    try {
      send('POST', `/repos/${repoPath(repo!)}/pulls/comments/${commentId}/resolve`);
    } catch (e) {
      if (isUnsupportedStatus(e)) throw new Error(`resolveThread is unsupported on this ${flavor} server`);
      throw e;
    }
  },

  rerunFailed: (repo, id) => {
    const rp = repoPath(repo);
    const rid = positiveId(id, 'run id');
    try {
      send('POST', `/repos/${rp}/actions/runs/${rid}/rerun-failed-jobs`);
    } catch (e) {
      if (!isUnsupportedStatus(e)) throw e;
      try {
        send('POST', `/repos/${rp}/actions/runs/${rid}/rerun`);
      } catch (e2) {
        if (isUnsupportedStatus(e2)) throw new Error(`rerunFailed is unsupported on this ${flavor} server`);
        throw e2;
      }
    }
  },

}) satisfies Partial<RepositoryProvider>;
