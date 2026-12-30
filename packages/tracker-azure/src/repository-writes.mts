// The writes to Azure DevOps: pull requests and their merge, labels, comments, reviewers and threads, and the rerun of a build.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { asOneComment, type RepositoryProvider } from '@cedarloom/contracts/tracker';
import { firstErrorLine, httpError, uploadBelow, uploadImages } from '@cedarloom/providers/tracker/http';
import { cutDescription, isCut, restOf } from './description.mts';
import { azureLinks, originFromCwd } from './links.mts';
import { API_VERSION, type AzureApi, type AzurePr, type AzureThread, enc, isSystemComment, NIL_GUID, targetOf, validateId, validateSha } from './repository-api.mts';
import { teamMembersOf } from './repository-rules.mts';

// How long a merge the host has queued is read again, and the wait between two reads.
const MERGE_WAIT = 15_000;
const MERGE_PAUSE = 500;
const isQueued = (pr: AzurePr) => pr.status.toLowerCase() === 'active' && pr.mergeStatus?.toLowerCase() === 'queued';

const THREAD_REF = /^azure:([^#]+)#([1-9]\d*):([1-9]\d*)$/;

export const azureWrites = (api: AzureApi) => {
  const { reqJson, getPr, viewerId, now } = api;
  const listProjectTeamMembers = teamMembersOf(api);

  // A thread is closed from its start: the rest of a description asks for no answer, and an open one can block the merge.
  const postRest = (repo: string, id: number, content: string) => {
    reqJson('POST', `${targetOf(repo).gitApi}/pullrequests/${id}/threads?api-version=${API_VERSION}`, { body: { comments: [{ parentCommentId: 0, content, commentType: 1 }], status: 4 } });
  };
  // Sets the description of pull request n, with the comment of its rest written, changed or removed to match.
  const describe = (repo: string, n: number, body: string) => {
    const id = validateId(n, 'pull request'), pr = getPr(repo, id), url = `${targetOf(repo).gitApi}/pullrequests/${id}`;
    const { description, rest } = cutDescription(body);
    const old = rest !== null || isCut(pr.description) ? restOf(pr, reqJson<{ value?: AzureThread[] }>('GET', `${url}/threads?api-version=${API_VERSION}`).value ?? [], () => viewerId(repo)) : undefined;
    const comment = old && `${url}/threads/${old.thread}/comments/${old.comment}?api-version=${API_VERSION}`;
    if (rest !== null && comment) reqJson('PATCH', comment, { body: { content: rest } });
    else if (rest !== null) postRest(repo, id, rest);
    reqJson('PATCH', `${url}?api-version=${API_VERSION}`, { body: { description } });
    if (rest === null && comment) reqJson('DELETE', comment);
  };

  return {
    createPullRequest: (repo, head, base, title, body) => {
      const t = targetOf(repo), { description, rest } = cutDescription(body);
      const created = reqJson<AzurePr>('POST', `${t.gitApi}/pullrequests?api-version=${API_VERSION}`, {
        body: { sourceRefName: `refs/heads/${head}`, targetRefName: `refs/heads/${base}`, title, description },
      });
      const n = created.pullRequestId, url = azureLinks.webUrl(repo, { kind: 'pullRequest', number: n });
      if (rest !== null) try { postRest(repo, n, rest); } catch {
        // The host may have taken the comment before the failure: describe looks for it, so the second try makes no other.
        try { describe(repo, n, body); } catch (e) { throw new Error(`pull request ${url} was created, but the rest of its description was not posted, so set its description again: ${firstErrorLine(e)}`, { cause: e }); }
      }
      return url;
    },

    // https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-attachments/create: the host reads an attachment by its
    // name, so each upload has a name of its own.
    uploadPullRequestImages: (repo, n, bodyFile, files) => {
      const t = targetOf(repo), pr = `${t.gitApi}/pullrequests/${validateId(n, 'pull request')}`;
      uploadImages(bodyFile, files,
        (file) => uploadBelow(t.base, reqJson<{ url?: string }>('POST', `${pr}/attachments/${enc(`${randomUUID()}-${basename(file)}`)}?api-version=${API_VERSION}`, { headers: { 'Content-Type': 'application/octet-stream' }, body: readFileSync(file) }).url),
        (body) => describe(repo, n, body));
    },
    stackPullRequest: () => { throw new Error('Azure DevOps has no stacked pull requests'); },
    pageReads: () => { throw new Error('the Azure DevOps provider reads no page data in one call'); },
    projectFacts: () => { throw new Error('the Azure DevOps provider reads no project facts'); },
    mergeStack: () => { throw new Error('Azure DevOps has no stacked pull requests'); },
    stackBelow: () => null,

    editPullRequestBody: describe,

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
      // Azure DevOps completes a pull request after its answer.
      let after = getPr(repo, id);
      for (const end = now() + MERGE_WAIT; isQueued(after) && now() < end; after = getPr(repo, id)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, MERGE_PAUSE);
      const afterHead = after.lastMergeSourceCommit?.commitId ?? '';
      if (after.status.toLowerCase() !== 'completed' || afterHead.toLowerCase() !== expected.toLowerCase()) {
        throw new Error(`Pull request #${id} completion check failed: status=${after.status}, merge=${after.mergeStatus ?? 'unknown'}, head=${afterHead}`);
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
