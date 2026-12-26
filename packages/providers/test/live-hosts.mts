// The hosts the live contract suite (live-contract.test.mts) runs on, one entry each: a throwaway project on the host, and what a test
// needs of the host that the provider contract has no operation for. A new provider is one more entry of HOSTS; an issue tracker alone
// gives no forge.
import { randomBytes } from 'node:crypto';

// What the suite needs of any host. repo: the test project as the provider names it; other: a second account that may write to it;
// remove: takes away the project with all in it, and the account.
export type Project = {
  repo: string; other: string; version: string; forge?: Forge;
  assign(issue: number, login: string): Promise<void>;
  remove(): Promise<void>;
};
// What the suite needs of a host with repositories. commit: writes new files to branch, made from main where it is new, and gives the
// commit; rewrite: one commit on branch, made from main where it is new, that removes the files of remove and writes each of write, moved
// from its from where it names one; review: a review by the other account, with a comment on line 1 of path where one is named; workflow: a CI file named live.yml
// whose one job, wait, a push to branch starts and no runner takes; cancel: ends its run.
export type Forge = {
  commit(branch: string, files: Record<string, string>): Promise<string>;
  rewrite(branch: string, remove: string[], write: { path: string; from?: string; text: string }[]): Promise<string>;
  check(sha: string, name: string, state: 'pending' | 'success' | 'failure'): Promise<void>;
  review(pull: number, head: string, state: 'approved' | 'commented', body: string, path?: string): Promise<void>;
  close(pull: number): Promise<void>;
  release(tag: string): Promise<void>;
  workflow(branch: string): Record<string, string>;
  cancel(run: number): Promise<void>;
};
type Host = { url: string; token: string };

// Gitea and Forgejo: a repository of the token's account, and a second account the token makes, so it is an admin's of a throwaway instance.
const gitea = async ({ url, token }: Host): Promise<Project> => {
  const call = async <T,>(method: string, path: string, body?: unknown, as?: string): Promise<T> => {
    const headers = { Authorization: `token ${token}`, 'Content-Type': 'application/json', ...(as ? { Sudo: as } : {}) };
    const res = await fetch(`${url}/api/v1${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status}: ${text.slice(0, 500)}`);
    return (text ? JSON.parse(text) : undefined) as T;
  };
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
        review: (pull, commit_id, state, body, path) => call('POST', `${at}/pulls/${pull}/reviews`, {
          commit_id, event: state === 'approved' ? 'APPROVED' : 'COMMENT', body, comments: path === undefined ? [] : [{ path, new_position: 1, body: `${body}, on a line` }],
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

export const HOSTS: Record<string, (host: Host) => Promise<Project>> = { gitea, forgejo: gitea };
