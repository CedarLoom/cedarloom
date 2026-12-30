// The hosts the live contract suite (live-contract.test.mts) runs on, one entry each: a throwaway project on the host, and what a test
// needs of the host that the provider contract has no operation for. A new provider is one more entry of HOSTS; an issue tracker alone
// gives no forge.
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

// What the suite needs of any host. repo: the test project as the provider names it; other: a second account that may write to it;
// lacks: the events, and the operations as "<capability> <operation>", that the provider has and this edition of the host does not;
// remove: takes away the project with all in it, and the account.
export type Project = {
  repo: string; other: string; version: string; lacks?: string[]; forge?: Forge;
  assign(issue: number, login: string): Promise<void>;
  remove(): Promise<void>;
};
// What the suite needs of a host with repositories. commit: writes new files to branch, made from main where it is new, and gives the
// commit; rewrite: one commit on branch, made from main where it is new, that removes the files of remove and writes each of write, moved
// from its from where it names one; requireCheck: main takes no merge before the check name passed; requireApproval: nor without an approval, absent
// where the host's free edition has no such rule; review: a review by the other account, with a comment on line 1 of path where one is named; workflow: a CI file named live.yml
// whose one job, wait, a push to branch starts and no runner takes; cancel: ends its run.
export type Forge = {
  commit(branch: string, files: Record<string, string>): Promise<string>;
  rewrite(branch: string, remove: string[], write: { path: string; from?: string; text: string }[]): Promise<string>;
  check(sha: string, name: string, state: 'pending' | 'success' | 'failure'): Promise<void>;
  requireCheck(name: string): Promise<void>;
  requireApproval?(): Promise<void>;
  review(pull: number, head: string, state: 'approved' | 'commented' | 'changes', body: string, path?: string): Promise<void>;
  close(pull: number): Promise<void>;
  release(tag: string): Promise<void>;
  workflow(branch: string): Record<string, string>;
  cancel(run: number): Promise<void>;
};
type Host = { url: string; token: string };

// A call of the host's API below api with its login headers, as the account as where one is named.
const caller = (api: string, login: Record<string, string>) => async <T,>(method: string, path: string, body?: unknown, as?: string): Promise<T> => {
  const headers = { ...login, 'Content-Type': 'application/json', ...(as ? { Sudo: as } : {}) };
  const res = await fetch(`${api}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status}: ${text.slice(0, 500)}`);
  return (text ? JSON.parse(text) : undefined) as T;
};

// Gitea and Forgejo: a repository of the token's account, and a second account the token makes, so it is an admin's of a throwaway instance.
const gitea = async ({ url, token }: Host): Promise<Project> => {
  const call = caller(`${url}/api/v1`, { Authorization: `token ${token}` });
  const other = `cl-live-${randomBytes(4).toString('hex')}`;
  const { version } = await call<{ version: string }>('GET', '/version');
  await call('POST', '/admin/users', { username: other, email: `${other}@example.invalid`, password: randomBytes(24).toString('base64url'), must_change_password: false });
  const removeOther = () => call<void>('DELETE', `/admin/users/${other}?purge=true`);
  let at = '';
  const remove = async () => {
    try { if (at) await call('DELETE', at); } finally { await removeOther(); }
  };
  const base64 = (text: string) => Buffer.from(text).toString('base64');
  try {
    const { full_name: repo } = await call<{ full_name: string }>('POST', '/user/repos', { name: other, auto_init: true, default_branch: 'main' });
    at = `/repos/${repo}`;
    await call('PUT', `${at}/collaborators/${other}`, { permission: 'write' });
    // One commit of the contents API on branch, which it makes from main where the branch is new.
    const changeFiles = async (branch: string, files: { path: string }[], message: string) => {
      const branches = await call<{ name: string }[]>('GET', `${at}/branches`);
      const on = branches.some((b) => b.name === branch) ? { branch } : { branch: 'main', new_branch: branch };
      return (await call<{ commit: { sha: string } }>('POST', `${at}/contents`, { ...on, message, files })).commit.sha;
    };
    const blobOf = async (path: string, branch: string) => (await call<{ sha: string }>('GET', `${at}/contents/${path}?ref=${branch}`).catch(() => call<{ sha: string }>('GET', `${at}/contents/${path}`))).sha;
    return {
      repo, other, version, remove,
      assign: (issue, login) => call('PATCH', `${at}/issues/${issue}`, { assignees: [login] }),
      forge: {
        commit: (branch, files) => changeFiles(branch, Object.entries(files).map(([path, text]) => ({ operation: 'create', path, content: base64(text) })), `Write ${Object.keys(files).join(', ')}`),
        rewrite: async (branch, remove, write) => changeFiles(branch, [
          ...await Promise.all(remove.map(async (path) => ({ operation: 'delete', path, sha: await blobOf(path, branch) }))),
          ...await Promise.all(write.map(async ({ path, from, text }) => ({ operation: 'update', path, content: base64(text), sha: await blobOf(from ?? path, branch), ...(from === undefined ? {} : { from_path: from }) }))),
        ], 'Rewrite files'),
        check: (sha, context, state) => call('POST', `${at}/statuses/${sha}`, { context, state }),
        requireCheck: (name) => call('POST', `${at}/branch_protections`, { rule_name: 'main', branch_name: 'main', enable_status_check: true, status_check_contexts: [name] }),
        requireApproval: () => call('POST', `${at}/branch_protections`, { rule_name: 'main', branch_name: 'main', required_approvals: 1 }),
        review: (pull, commit_id, state, body, path) => call('POST', `${at}/pulls/${pull}/reviews`, {
          commit_id, event: { approved: 'APPROVED', commented: 'COMMENT', changes: 'REQUEST_CHANGES' }[state], body, comments: path === undefined ? [] : [{ path, new_position: 1, body: `${body}, on a line` }],
        }, other),
        close: (pull) => call('PATCH', `${at}/pulls/${pull}`, { state: 'closed' }),
        release: (tag) => call('POST', `${at}/releases`, { tag_name: tag, name: tag, target_commitish: 'main' }),
        workflow: (branch) => ({ '.gitea/workflows/live.yml': `name: live\non: { push: { branches: [${branch}] } }\njobs: { wait: { runs-on: none, steps: [{ run: 'true' }] } }\n` }),
        cancel: (run) => call('POST', `${at}/actions/runs/${run}/cancel`),
      },
    };
  } catch (e) {
    await remove().catch(() => {});
    throw e;
  }
};

// What GitLab has in Premium alone (https://docs.gitlab.com/user/project/issues/related_issues/, .../ci/pipelines/merge_trains/,
// .../user/work_items/status/).
const PREMIUM = ['issues blockers', 'issues blocking', 'issues addBlocker', 'issues removeBlocker', 'issue.status-changed', 'repository enqueuePullRequest', 'repository dequeuePullRequest'];
// GitLab: a public project in a subgroup of a group the token's account makes, an administrator whose token has the scopes api and sudo, and a
// second account that is a Developer there. Its default branch starts without the protection GitLab gives one, as the suite sets the rules.
const gitlab = async ({ url, token }: Host): Promise<Project> => {
  const call = caller(`${url}/api/v4`, { 'PRIVATE-TOKEN': token });
  const other = `cl-live-${randomBytes(4).toString('hex')}`;
  const { version, enterprise, plan } = await call<{ version: string; enterprise: boolean; plan?: string | null }>('GET', '/metadata');
  // An Enterprise Edition without a license has the plan free. GitLab says the plan since 19.6; an older one counts as licensed.
  const premium = plan === undefined ? enterprise : plan === 'premium' || plan === 'ultimate';
  const { id: otherId } = await call<{ id: number }>('POST', '/users', { username: other, name: other, email: `${other}@example.invalid`, force_random_password: true, skip_confirmation: true });
  let at = '', group = 0;
  const remove = async () => {
    try {
      if (at) {
        // The first call marks the project for a later deletion under another path, the second deletes it now.
        await call('DELETE', at);
        const { path_with_namespace: path } = await call<{ path_with_namespace: string }>('GET', at);
        await call('DELETE', `${at}?permanently_remove=true&full_path=${encodeURIComponent(path)}`);
      }
    } finally {
      // GitLab deletes a top-level group, with the subgroup in it, only after its retention time.
      try { if (group) await call('DELETE', `/groups/${group}`); } finally { await call('DELETE', `/users/${otherId}?hard_delete=true`); }
    }
  };
  try {
    const groupIn = async (path: string, parent?: number) => (await call<{ id: number }>('POST', '/groups', { name: path, path, visibility: 'public', ...(parent === undefined ? {} : { parent_id: parent }) })).id;
    group = await groupIn(`${other}-group`);
    const { id, path_with_namespace: repo } = await call<{ id: number; path_with_namespace: string }>('POST', '/projects', { name: other, namespace_id: await groupIn('team', group), visibility: 'public', initialize_with_readme: true, default_branch: 'main' });
    at = `/projects/${id}`;
    await call('POST', `${at}/members`, { user_id: otherId, access_level: 30 });
    // GitLab protects the branch in the background, some time after it answered.
    for (let left = 60; ; left--) {
      try { await call('DELETE', `${at}/protected_branches/main`); break; } catch (e) { if (left === 0) throw e; }
      await sleep(500);
    }
    // One commit on branch, which it makes from main where the branch is new. GitLab's list of branches can lag behind, so made keeps them.
    const made = new Set(['main']);
    const change = async (branch: string, commit_message: string, actions: { action: string; file_path: string; previous_path?: string; content?: string }[]) => {
      const on = made.has(branch) ? {} : { start_branch: 'main' };
      const { id: sha } = await call<{ id: string }>('POST', `${at}/repository/commits`, { branch, ...on, commit_message, actions });
      made.add(branch);
      return sha;
    };
    const idOf = async (login: string) => (await call<[{ id: number }]>('GET', `/users?username=${login}`))[0].id;
    return {
      repo, other, version: `${version} ${enterprise ? 'Enterprise' : 'Community'} Edition`, lacks: premium ? [] : PREMIUM, remove,
      assign: async (issue, login) => { await call('PUT', `${at}/issues/${issue}`, { assignee_ids: [await idOf(login)] }); },
      forge: {
        commit: (branch, files) => change(branch, `Write ${Object.keys(files).join(', ')}`, Object.entries(files).map(([file_path, content]) => ({ action: 'create', file_path, content }))),
        rewrite: (branch, gone, write) => change(branch, 'Rewrite files', [
          ...gone.map((file_path) => ({ action: 'delete', file_path })),
          ...write.map(({ path, from, text }) => ({ action: from === undefined ? 'update' : 'move', file_path: path, content: text, ...(from === undefined ? {} : { previous_path: from }) })),
        ]),
        check: (sha, name, state) => call('POST', `${at}/statuses/${sha}`, { name, state: state === 'failure' ? 'failed' : state }),
        // GitLab requires a passed pipeline, not a check by its name.
        requireCheck: () => call('PUT', at, { only_allow_merge_if_pipeline_succeeds: true }),
        // A review's text is a note of its own, and an approval has none. Only a reviewer asks for changes, by a quick action.
        review: async (pull, sha, state, body, path) => {
          const mr = `${at}/merge_requests/${pull}`;
          if (state === 'approved') { await call('POST', `${mr}/approve`, { sha }, other); return; }
          await call('POST', `${mr}/notes`, { body }, other);
          if (state === 'changes') {
            await call('PUT', mr, { reviewer_ids: [otherId] });
            await call('POST', `${mr}/notes`, { body: '/submit_review requested_changes' }, other);
          }
          if (path === undefined) return;
          const { diff_refs: refs } = await call<{ diff_refs: { base_sha: string; start_sha: string; head_sha: string } }>('GET', mr);
          await call('POST', `${mr}/discussions`, { body: `${body}, on a line`, position: { ...refs, position_type: 'text', old_path: path, new_path: path, new_line: 1 } }, other);
        },
        close: (pull) => call('PUT', `${at}/merge_requests/${pull}`, { state_event: 'close' }),
        release: (tag_name) => call('POST', `${at}/releases`, { tag_name, name: tag_name, ref: 'main' }),
        workflow: (branch) => ({ '.gitlab-ci.yml': `workflow: { name: live.yml, rules: [{ if: '$CI_COMMIT_BRANCH == "${branch}"' }] }\nwait: { tags: [none], script: ['true'] }\n` }),
        cancel: (run) => call('POST', `${at}/pipelines/${run}/cancel`),
      },
    };
  } catch (e) {
    await remove().catch(() => {});
    throw e;
  }
};

export const HOSTS: Record<string, (host: Host) => Promise<Project>> = { gitea, forgejo: gitea, gitlab };
