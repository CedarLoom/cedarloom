// The writes to Azure DevOps: pull requests and their merge, labels, comments, reviewers and threads, and the rerun of a build.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { asOneComment, type RepositoryProvider } from '@cedarloom/contracts/tracker';
import { httpError, uploadBelow, uploadImages } from '@cedarloom/providers/tracker/http';
import { azureLinks, originFromCwd } from './links.mts';
import { API_VERSION, type AzureApi, type AzurePr, type AzureThread, enc, isSystemComment, NIL_GUID, targetOf, validateId, validateSha } from './repository-api.mts';
import { teamMembersOf } from './repository-rules.mts';

const THREAD_REF = /^azure:([^#]+)#([1-9]\d*):([1-9]\d*)$/;

export const azureWrites = (api: AzureApi) => {
  const { reqJson, getPr } = api;
  const listProjectTeamMembers = teamMembersOf(api);

  return {
    createPullRequest: (repo, head, base, title, body) => {
      const t = targetOf(repo);
      const created = reqJson<AzurePr>('POST', `${t.gitApi}/pullrequests?api-version=${API_VERSION}`, {
        body: { sourceRefName: `refs/heads/${head}`, targetRefName: `refs/heads/${base}`, title, description: body },
      });
      return azureLinks.webUrl(repo, { kind: 'pullRequest', number: created.pullRequestId });
    },

    // https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-attachments/create: the host reads an attachment by its
    // name, so each upload has a name of its own.
    uploadPullRequestImages: (repo, n, bodyFile, files) => {
      const t = targetOf(repo), pr = `${t.gitApi}/pullrequests/${validateId(n, 'pull request')}`;
      uploadImages(bodyFile, files,
        (file) => uploadBelow(t.base, reqJson<{ url?: string }>('POST', `${pr}/attachments/${enc(`${randomUUID()}-${basename(file)}`)}?api-version=${API_VERSION}`, { headers: { 'Content-Type': 'application/octet-stream' }, body: readFileSync(file) }).url),
        (body) => { reqJson('PATCH', `${pr}?api-version=${API_VERSION}`, { body: { description: body } }); });
    },
    stackPullRequest: () => { throw new Error('Azure DevOps has no stacked pull requests'); },
    pageReads: () => { throw new Error('the Azure DevOps provider reads no page data in one call'); },
    projectFacts: () => { throw new Error('the Azure DevOps provider reads no project facts'); },
    mergeStack: () => { throw new Error('Azure DevOps has no stacked pull requests'); },

    editPullRequestBody: (repo, n, body) => {
      const t = targetOf(repo);
      reqJson('PATCH', `${t.gitApi}/pullrequests/${validateId(n, 'pull request')}?api-version=${API_VERSION}`, {
        body: { description: body },
      });
    },

    mergePullRequest: (repo, n, head) => {
      const t = targetOf(repo);
      const id = validateId(n, 'pull request');
      const expected = validateSha(head);
      const before = getPr(repo, id);
      if (before.status.toLowerCase() !== 'active') {
        throw new Error(`Refusing to complete pull request #${id}: status is ${before.status}`);
      }
      const beforeHead = before.lastMergeSourceCommit?.commitId ?? '';
      if (beforeHead.toLowerCase() !== expected.toLowerCase()) {
        throw new Error(`Refusing to complete pull request #${id}: head commit ${beforeHead} does not match expected ${expected}`);
      }
      reqJson('PATCH', `${t.gitApi}/pullrequests/${id}?api-version=${API_VERSION}`, {
        body: {
          status: 'completed',
          lastMergeSourceCommit: { commitId: expected },
          completionOptions: { mergeStrategy: 'squash' },
        },
      });
      const after = getPr(repo, id);
      const afterHead = after.lastMergeSourceCommit?.commitId ?? '';
      if (after.status.toLowerCase() !== 'completed' || afterHead.toLowerCase() !== expected.toLowerCase()) {
        throw new Error(`Pull request #${id} completion check failed: status=${after.status}, head=${afterHead}`);
      }
    },

    disableAutoMerge: (repo, n) => {
      const t = targetOf(repo);
      reqJson('PATCH', `${t.gitApi}/pullrequests/${validateId(n, 'pull request')}?api-version=${API_VERSION}`, {
        body: { autoCompleteSetBy: { id: NIL_GUID } },
      });
    },

    // A pull request has labels and threads of its own, apart from the work items of its number.
    addPullRequestLabel: (repo, n, name) => {
      reqJson('POST', `${targetOf(repo).gitApi}/pullrequests/${validateId(n, 'pull request')}/labels?api-version=${API_VERSION}`, { body: { name } });
    },
    removePullRequestLabel: (repo, n, name) => {
      const t = targetOf(repo);
      const id = validateId(n, 'pull request');
      const on = reqJson<{ value?: { name: string }[] }>('GET', `${t.gitApi}/pullrequests/${id}/labels?api-version=${API_VERSION}`).value ?? [];
      const label = on.find((l) => l.name.toLowerCase() === name.toLowerCase());
      if (!label) throw httpError(404, `Label ${name} is not on pull request ${id}`);
      reqJson('DELETE', `${t.gitApi}/pullrequests/${id}/labels/${encodeURIComponent(label.name)}?api-version=${API_VERSION}`);
    },
    commentPullRequest: (repo, n, body) => {
      const t = targetOf(repo);
      const id = validateId(n, 'pull request');
      const thread = reqJson<{ id: number }>('POST', `${t.gitApi}/pullrequests/${id}/threads?api-version=${API_VERSION}`, {
        body: { comments: [{ parentCommentId: 0, content: body, commentType: 1 }], status: 1 },
      });
      return `${t.repoWeb}/pullrequest/${id}?_a=overview&discussionId=${thread.id}`;
    },

    setPullRequestDraft: (repo, n, draft) => {
      reqJson('PATCH', `${targetOf(repo).gitApi}/pullrequests/${validateId(n, 'pull request')}?api-version=${API_VERSION}`, { body: { isDraft: draft } });
    },

    enqueuePullRequest: () => { throw new Error('Azure DevOps has no merge queue (unsupported)'); },

    dequeuePullRequest: () => { throw new Error('Azure DevOps has no merge queue (unsupported)'); },

    requestReviewers: (repo, n, { users, teams }) => {
      const t = targetOf(repo);
      const id = validateId(n, 'pull request');
      if (!users.length && !teams.length) return;
      const on = new Set((getPr(repo, id).reviewers ?? []).map((r) => (r?.id ?? '').toLowerCase()));
      const members = users.length ? listProjectTeamMembers(repo) : [];
      const teamList = teams.length
        ? (reqJson<{ value?: { id: string; name: string }[] }>('GET', `${t.base}/_apis/projects/${enc(t.project)}/teams?api-version=${API_VERSION}`).value ?? [])
        : [];
      for (const u of users) {
        const match = members.find((m) => m.login.toLowerCase() === u.toLowerCase() || m.id.toLowerCase() === u.toLowerCase());
        const reviewerId = match?.id ?? u;
        if (on.has(reviewerId.toLowerCase())) continue;
        reqJson('PUT', `${t.gitApi}/pullrequests/${id}/reviewers/${enc(reviewerId)}?api-version=${API_VERSION}`, { body: { vote: 0 } });
      }
      for (const team of teams) {
        const match = teamList.find((tm) => tm.name.toLowerCase() === team.toLowerCase() || tm.id.toLowerCase() === team.toLowerCase());
        const reviewerId = match?.id ?? team;
        if (on.has(reviewerId.toLowerCase())) continue;
        reqJson('PUT', `${t.gitApi}/pullrequests/${id}/reviewers/${enc(reviewerId)}?api-version=${API_VERSION}`, { body: { vote: 0 } });
      }
    },

    approvePullRequest: () => { throw new Error('the watcher approves no pull request of Azure DevOps'); },
    dismissApprovals: () => { throw new Error('the watcher approves no pull request of Azure DevOps'); },
    reviewPullRequest(repo, n, _head, body, comments) { this.commentPullRequest!(repo, n, asOneComment(body, comments)); },
    replyInThread: (repo, n, comment, body) => {
      const resolved = repo ?? originFromCwd();
      const t = targetOf(resolved);
      const prId = validateId(n, 'pull request');
      const threadId = validateId(comment, 'thread');
      const res = reqJson<{ value?: AzureThread[] }>('GET', `${t.gitApi}/pullrequests/${prId}/threads?api-version=${API_VERSION}`);
      const thread = (res.value ?? []).find((th) => th.id === threadId && !th.isDeleted);
      if (!thread) throw new Error(`Azure DevOps pull request #${prId} has no thread ${threadId}`);
      const opening = (thread.comments ?? []).find((c) => !c.isDeleted && !isSystemComment(c));
      const parentCommentId = opening?.id ?? 1;
      reqJson('POST', `${t.gitApi}/pullrequests/${prId}/threads/${threadId}/comments?api-version=${API_VERSION}`, {
        body: { parentCommentId, content: body, commentType: 'text' },
      });
      return `${t.repoWeb}/pullrequest/${prId}?_a=overview&discussionId=${threadId}`;
    },

    resolveThread: (id) => {
      const m = THREAD_REF.exec(id);
      if (!m) throw new Error(`Invalid Azure DevOps thread id: ${id}`);
      const [, repo = '', prStr = '', threadStr = ''] = m;
      const t = targetOf(repo);
      const prId = validateId(prStr, 'pull request');
      const threadId = validateId(threadStr, 'thread');
      reqJson('PATCH', `${t.gitApi}/pullrequests/${prId}/threads/${threadId}?api-version=${API_VERSION}`, {
        body: { status: 'fixed' },
      });
    },

    rerunFailed: (repo, id) => {
      const t = targetOf(repo);
      reqJson('PATCH', `${t.projectApi}/build/builds/${validateId(id, 'build')}?retry=true&api-version=${API_VERSION}`, { body: {} });
    },

  } satisfies Partial<RepositoryProvider>;
};
