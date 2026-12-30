import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { linkGit } from '../../shared/test/ext-provider.mts';
import { fakeForge } from './fake-forge.mts';
import { memory, pollOf } from './poll-memory.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-login-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
mkdirSync(join(root, 'state', 'cedarloom', 'watcher'), { recursive: true });
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
// The user config is on GitHub, as by default; o/lab has its code on GitLab and its issues on GitHub.
const gitlab = { providers: { repository: 'gitlab', issues: 'github' } };
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ repos: { 'o/lab': { ...gitlab, workMode: 'watch' }, 'o/hub': { workMode: 'watch' } } }));
const mr = (iid: number, username: string) => ({ iid, title: `feat: ${iid}`, state: 'opened', author: { username }, source_branch: `feat/${iid}`, target_branch: 'main', sha: 'a'.repeat(40), source_project_id: 1, target_project_id: 1, project_id: 1, labels: [], draft: false, web_url: `https://gitlab.com/o/lab/-/merge_requests/${iid}`, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', detailed_merge_status: 'mergeable' });
const mrs = [mr(1, 'hub-me'), mr(2, 'lab-me')];
const commit = { id: 'b'.repeat(40), committed_date: '2026-12-01T00:00:00Z', created_at: '2026-12-01T00:00:00Z', title: 'x', message: 'x', parent_ids: [], author_name: 'x', author_email: 'x@y' };
const bin = join(root, 'bin');
mkdirSync(bin);
// The account of the GitLab token is lab-me, and o/lab has a merge request of hub-me and one of lab-me.
const lab = '/api/v4/projects/o%2Flab', log = join(root, 'gitlab.log'), limited = join(root, 'limited');
for (const file of [log, limited]) writeFileSync(file, '');
const forge = await fakeForge({ log, limited, answers: {
  '/api/v4/user': { username: 'lab-me' },
  [lab]: { id: 1, default_branch: 'main', path_with_namespace: 'o/lab' },
  [`${lab}/merge_requests`]: mrs,
  [`${lab}/repository/commits/main`]: commit,
  [`${lab}/repository/commits/${commit.id}`]: commit,
  [`${lab}/repository/commits`]: [commit],
  ...Object.fromEntries(mrs.map((m) => [`${lab}/merge_requests/${m.iid}/approvals`, { approved_by: [] }])),
} });
after(forge.stop);
Object.assign(process.env, { GITLAB_HOST: forge.host, GITLAB_TOKEN: 'invented' });
// gh knows the login hub-me while signed in, gives issue 1 a retry comment of hub-me and issue 2 one of lab-me, and finds nothing else.
const signedIn = join(root, 'signed-in');
const retryBy = (author: string) => JSON.stringify({ author, body: 'CedarLoom retries this issue once: its worker stalled.\n\n<!-- cedarloom: agent -->', edited: false });
writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  "api user"*) [ -e '${signedIn}' ] || { echo 'gh: not signed in' >&2; exit 1; }; echo hub-me ;;
  *"/issues/1/comments"*) printf '%s\\n' '${retryBy('hub-me')}' ;;
  *"/issues/2/comments"*) printf '%s\\n' '${retryBy('lab-me')}' ;;
  *) echo '[]' ;;
esac
`, { mode: 0o755 });
linkGit(bin);
process.env['PATH'] = `${bin}:/usr/bin:/bin`;
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data'), CLAUDE_CONFIG_DIR: join(root, 'claude') });
const { cycle } = await import('../src/poll/cycle.mts');
const { loader, setUserConfig } = await import('../src/common.mts');
const { retried } = await import('../src/select/ready-list.mts');
const { resolveConfig } = await import('@cedarloom/config/config');

test('watcher login: a repository on GitLab is polled as the account of its token, whether or not gh is signed in', async () => {
  // The repositories whose poll failed, the merge requests of o/lab taken for another account's, and the errors of o/lab.
  const poll = async () => {
    const lines: string[] = [], log = console.log;
    console.log = (line) => lines.push(String(line));
    try {
      const { unread } = await cycle(memory());
      return { unread, others: lines.flatMap((l) => /(o\/lab#\d+): skip: its author/.exec(l)?.[1] ?? []), failed: lines.filter((l) => / error o\/lab/.test(l)) };
    } finally { console.log = log; }
  };
  assert.deepEqual(await poll(), { unread: ['o/hub'], others: ['o/lab#1'], failed: [] });
  writeFileSync(signedIn, '');
  const { others, failed } = await poll();
  assert.deepEqual({ others, failed }, { others: ['o/lab#1'], failed: [] });
});

test('watcher login: a retry comment on a GitHub issue of a repository on GitLab counts by the gh login, and an unread login holds the issue as a retry', () => {
  setUserConfig(loader());
  const poll = pollOf(resolveConfig({ project: null, repo: 'o/lab' }), { self: 'lab-me' });
  const list = { home: 'o/lab', poll, inside: true, ref: (n: number) => `o/lab#${n}` } as unknown as Parameters<typeof retried>[0];
  const retry = (number: number) => retried(list, { number, updatedAt: '2026-12-01T00:00:00Z' } as Parameters<typeof retried>[1]);
  rmSync(signedIn, { force: true });
  assert.deepEqual([retry(1), retry(2)], [true, true]);
  writeFileSync(signedIn, '');
  assert.deepEqual([retry(1), retry(2)], [true, false]);
});
