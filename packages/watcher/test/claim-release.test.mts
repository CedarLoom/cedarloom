import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { initRepo } from '../../shared/test/git-repo.mts';
import { fakeForge } from './fake-forge.mts';
import { memory, pollOf } from './poll-memory.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'claim-release-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data') });

// o/a has cl:session on #5 (labelled long ago, no heartbeat), #6 (labelled long ago, a heartbeat of its owner just now), #7 (a worker
// of jobs.json holds it) and #8 (a heartbeat comment of an outsider just now). gh logs each call to gh.log.
const clone = join(root, 'a');
mkdirSync(clone);
initRepo(clone)('remote', 'add', 'origin', 'https://github.com/o/a.git');
const provider = installSessionProvider(`const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false, worktree: true })); process.exit(0); }
console.log(JSON.stringify(args[0] === 'status' ? { job: args[1], status: 'running', result: null } : { job: args[1], stopped: true }));
`);
const bin = join(root, 'bin');
mkdirSync(bin);
const head = '{"target":{"oid":"' + 'd'.repeat(40) + '","statusCheckRollup":{"state":"SUCCESS"},"history":{"nodes":[{"oid":"' + 'd'.repeat(40) + '","author":{"email":"me@example.com"}}]}}}';
const calls = join(root, 'gh.log');
const listed = [5, 6, 7, 8].map((n) => `{"number":${n},"title":"Issue ${n}","labels":[{"name":"cl:session"}],"createdAt":"2026-11-01T00:00:00Z","updatedAt":"2026-12-01T00:00:00Z","body":"b"}`).join(',');
const claim = (association: string) => `{"author":"me","association":"${association}","editors":[],"body":"CedarLoom claim by \`alice\` at x.\\n\\n<!-- cedarloom: agent -->","at":"'"$now"'","url":""}`;
writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
echo "$*" >> '${calls}'
now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head}}}}' ;;
  *"files(first: 100)"*) echo '{"data":{"repository":{}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${head.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "issue list -R o/a --label cl:session "*) echo '[${listed}]' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *issues/[5678]/events*) printf 'HTTP/2 200\\n\\n1\\n%s\\n' '{"event":"labeled","label":"cl:session","actor":"me","at":"2026-12-01T00:00:00Z"}' ;;
  *issues/6/comments*) echo '${claim('OWNER')}' ;;
  *issues/8/comments*) echo '${claim('NONE')}' ;;
  *--slurp*) echo '[[]]' ;;
  *matching-refs*) echo '[]' ;;
  *"/comments --jq"* | *"/comments --paginate"* | */dependencies/*) ;;
  "pr list"*) echo '[]' ;;
  "issue list"*|"label list"*) echo '[]' ;;
  *) ;;
esac
`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;
// GitLab's repository provider asks glab who may write: me may, outsider only reads.
writeFileSync(join(bin, 'glab'), `#!/bin/sh
case "$*" in
  *users?username=me) echo '[{"id":1,"username":"me"}]' ;;
  *users?username=outsider) echo '[{"id":2,"username":"outsider"}]' ;;
  *members/all/1) echo '{"username":"me","state":"active","access_level":40}' ;;
  *members/all/2) echo '{"username":"outsider","state":"active","access_level":10}' ;;
esac
`, { mode: 0o755 });
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, sandbox: 'none', repos: { 'o/a': { path: clone }, ...Object.fromEntries(['gitea', 'forgejo', 'gitlab', 'jira'].map((issues) => [`o/${issues}`, { workMode: 'off', providers: { repository: issues === 'jira' ? 'gitea' : issues, issues } }])) }, flow: { triggers: { implement: { enabled: false }, shape: { enabled: false } } } }));

const { cycle } = await import('../src/poll/cycle.mts');
const { loader } = await import('../src/common.mts');
const { releaseStaleClaims } = await import('../src/issues.mts');
const { hosted } = await import('../../providers/src/registry.mts');
const { writers } = await import('@cedarloom/shared/precheck');

test('stale issue claim: a poll removes cl:session, with a comment, from a claim no worker or heartbeat holds, and keeps the others', async () => {
  const started = new Date(Date.now() - 600_000).toISOString();
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'job-7', sessionProvider: provider, repo: 'o/a', branch: 'fix/7-x', issue: 7, started, flow: { run: 'r7', step: 'build', occurrence: 1, kind: 'build' } }]));
  writeFileSync(calls, '');
  const log = console.log;
  console.log = () => {};
  try { await cycle(memory()); } finally { console.log = log; }
  const gh = readFileSync(calls, 'utf8').split('\n');
  const removed = gh.filter((l) => l.startsWith('api -X DELETE repos/o/a/issues/') && l.endsWith('/labels/cl%3Asession'));
  assert.deepEqual(removed, ['api -X DELETE repos/o/a/issues/5/labels/cl%3Asession']);
  assert.deepEqual(gh.filter((l) => l.startsWith('issue comment')), ['issue comment 5 -R o/a --body-file -']);
});

// On each of these hosts #5 (no heartbeat), #6 (a heartbeat of an account that may write, just now) and #7 (one of an account that only
// reads) have cl:session, labelled long ago.
const old = '2026-11-01T00:00:00Z', now = new Date().toISOString();
const beat = (owner: string) => `CedarLoom claim by \`${owner}\` at x.\n\n<!-- cedarloom: agent -->`;
const beats = { 5: [], 6: [{ by: 'me', body: beat('alice') }], 7: [{ by: 'outsider', body: beat('mallory') }] };
const perIssue = (paths: (n: string, posts: { by: string; body: string }[]) => Record<string, unknown>) => Object.assign({}, ...Object.entries(beats).map(([n, posts]) => paths(n, posts))) as Record<string, unknown>;
const giteaAt = (repo: string) => {
  const at = `/api/v1/repos/${repo}`, label = { id: 9, name: 'cl:session' };
  return {
    [`${at}/issues`]: [5, 6, 7].map((number) => ({ id: number, number, title: 'T', state: 'open', labels: [label], html_url: '', created_at: old, updated_at: old })),
    [`${at}/collaborators/me/permission`]: { permission: 'write' },
    [`${at}/collaborators/outsider/permission`]: { permission: 'read' },
    ...perIssue((n, posts) => ({
      [`${at}/issues/${n}/labels`]: [label],
      [`${at}/issues/${n}/timeline`]: [{ id: 1, type: 'label', body: '1', label, user: { login: 'me' }, created_at: old }],
      [`${at}/issues/${n}/comments`]: posts.map(({ by, body }) => ({ id: 1, body, user: { login: by }, html_url: '', created_at: now, updated_at: now })),
    })),
  };
};
const gitlabAt = (repo: string) => {
  const at = `/api/v4/projects/${encodeURIComponent(repo)}`;
  const issue = (iid: number) => ({ iid, title: 'T', state: 'opened', labels: ['cl:session'], web_url: '', created_at: old, updated_at: old });
  return {
    [`${at}/issues`]: [5, 6, 7].map(issue),
    ...perIssue((n, posts) => ({
      [`${at}/issues/${n}`]: issue(Number(n)),
      [`${at}/issues/${n}/resource_label_events`]: [{ id: 1, action: 'add', label: { name: 'cl:session' }, user: { username: 'me' }, created_at: old }],
      [`${at}/issues/${n}/notes`]: posts.map(({ by, body }) => ({ id: 1, system: false, body, author: { username: by }, created_at: now, updated_at: now })),
    })),
  };
};
// Releases the claims of repo there; the writes it was sent and the lines the watcher logged.
async function released(name: string, answers: Record<string, unknown>, polls = 1): Promise<{ writes: string[]; lines: string[] }> {
  const repo = `o/${name}`, log = join(root, `${name}.log`), limited = join(root, 'none-limited'), lines: string[] = [];
  for (const file of [log, limited]) writeFileSync(file, '');
  const cfg = loader(repo), poll = pollOf(cfg), print = console.log;
  const forge = await fakeForge({ answers, log, limited });
  const variable = name === 'jira' ? 'GITEA' : name.toUpperCase();
  Object.assign(process.env, { [`${variable}_HOST`]: forge.host, [`${variable}_TOKEN`]: 'test-token' });
  console.log = (line: string) => { lines.push(line); };
  try {
    for (let n = 0; n < polls; n++) releaseStaleClaims(repo, cfg, writers((login) => hosted(cfg.providers).repository.permission(repo, login)), poll);
  } finally { console.log = print; forge.stop(); }
  return { writes: readFileSync(log, 'utf8').split('\n').filter((l) => l && !l.startsWith('GET ')), lines };
}

for (const name of ['gitea', 'forgejo']) test(`stale issue claim: ${name} frees one without a heartbeat or with an outsider's alone, and a live one stays`, async () => {
  const at = `/api/v1/repos/o/${name}/issues`;
  assert.deepEqual((await released(name, giteaAt(`o/${name}`))).writes, [`DELETE ${at}/5/labels/9`, `POST ${at}/5/comments`, `DELETE ${at}/7/labels/9`, `POST ${at}/7/comments`]);
});

test("stale issue claim: gitlab frees one without a heartbeat or with an outsider's alone, and a live one stays", async () => {
  const at = '/api/v4/projects/o%2Fgitlab/issues';
  assert.deepEqual((await released('gitlab', gitlabAt('o/gitlab'))).writes, [`PUT ${at}/5`, `POST ${at}/5/notes`, `PUT ${at}/7`, `POST ${at}/7/notes`]);
});

test('stale issue claim: a tracker that does not tell who may write to the repository frees none, and the log says so once', async () => {
  const { writes, lines } = await released('jira', {}, 2);
  assert.deepEqual([writes, lines.length], [[], 1]);
  assert.match(lines[0]!, /o\/jira issue claims: .*jira/);
});
