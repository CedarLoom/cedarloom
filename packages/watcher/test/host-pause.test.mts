import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { initRepo } from '../../shared/test/git-repo.mts';
import { fakeForge } from './fake-forge.mts';
import { memory } from './poll-memory.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'host-pause-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
mkdirSync(join(root, 'state', 'cedarloom', 'watcher'), { recursive: true });
Object.assign(process.env, { HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data') });

// o/tea lives on a Gitea with one open pull request of a colleague, o/hub on GitHub, where gh logs each call.
const old = '2026-12-01T00:00:00Z', head = 'a'.repeat(40), base = 'b'.repeat(40), tea = '/api/v1/repos/o/tea';
const requests = join(root, 'tea.log'), limited = join(root, 'limited'), calls = join(root, 'gh.log');
for (const file of [requests, limited, calls]) writeFileSync(file, '');
const pull = {
  id: 3, number: 3, title: 'feat: x', body: '', state: 'open', draft: false, merged: false, mergeable: true, labels: [], user: { login: 'colleague' }, html_url: '', created_at: old, updated_at: old, changed_files: 0,
  head: { ref: 'feat/x', sha: head, repo: { full_name: 'o/tea' } }, base: { ref: 'main', sha: base, repo: { full_name: 'o/tea' } }, merge_base: base,
};
const commit = (sha: string) => ({ sha, commit: { message: 'feat: x', author: { email: 'me@example.com', date: old }, committer: { email: 'me@example.com', date: old } }, parents: [] });
const forge = await fakeForge({
  log: requests, limited,
  answers: {
    '/api/v1/user': { id: 1, login: 'me' },
    [tea]: { full_name: 'o/tea', default_branch: 'main', empty: false, owner: { id: 1, login: 'o' }, permissions: { admin: true, push: true, pull: true } },
    [`${tea}/commits`]: [commit(base)],
    [`${tea}/branches/main`]: { name: 'main', protected: false, commit: { id: base, timestamp: old } },
    [`${tea}/collaborators/colleague/permission`]: { permission: 'write' },
    [`${tea}/pulls`]: [pull],
    [`${tea}/pulls/3`]: pull,
    [`${tea}/pulls/3/commits`]: [commit(head)],
    [`${tea}/git/commits/${head}`]: commit(head),
    [`${tea}/commits/${head}/status`]: { state: 'success', statuses: [] },
    [`${tea}/commits/${base}/status`]: { state: 'success', statuses: [] },
  },
});
Object.assign(process.env, { GITEA_HOST: forge.host, GITEA_TOKEN: 'test-token' });
const provider = installSessionProvider(`const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false, worktree: true })); process.exit(0); }
console.log(JSON.stringify({ job: args[1], stopped: true }));
`);
const bin = join(root, 'bin');
mkdirSync(bin);
const target = `{"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"},"history":{"nodes":[{"oid":"${'d'.repeat(40)}","author":{"email":"me@example.com"}}]}}}`;
writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
echo "$*" >> '${calls}'
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${target}}}}' ;;
  *"files(first: 100)"*) echo '{"data":{"repository":{}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${target.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *--slurp*) echo '[[]]' ;;
  *matching-refs*) echo '[]' ;;
  *"/comments --jq"* | *"/comments --paginate"* | */dependencies/*) ;;
  "pr list"* | "issue list"* | "label list"*) echo '[]' ;;
  *) ;;
esac
`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;
const clone = (name: string, url: string) => {
  const path = join(root, name);
  mkdirSync(path);
  initRepo(path)('remote', 'add', 'origin', url);
  return { path };
};
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({
  maxWorkers: 1, session: provider, sandbox: 'none', flow: { triggers: { implement: { enabled: false }, shape: { enabled: false } } },
  trustedAuthors: ['colleague'],
  repos: { 'o/tea': { providers: { repository: 'gitea', issues: 'gitea' } } },
  watch: { repos: { 'o/tea': clone('tea', `${forge.host}/o/tea.git`), 'o/hub': clone('hub', 'https://github.com/o/hub.git') } },
}));

const { cycle } = await import('../src/poll/cycle.mts');
const { notes } = await import('../src/common.mts');
const REGISTRY = new URL('../../providers/src/registry.mts', import.meta.url).href;

const mind = memory();
// One poll: the requests its Gitea got, and how many calls went to GitHub.
async function poll() {
  const log = console.log;
  for (const file of [requests, calls]) writeFileSync(file, '');
  console.log = () => {};
  try { await cycle(mind); } finally { console.log = log; }
  const read = (file: string) => readFileSync(file, 'utf8').split('\n').filter(Boolean);
  return { tea: read(requests), hub: read(calls) };
}
const hubPolled = (hub: string[]) => hub.some((l) => l.includes('name: "hub"'));

test('a host that limits the calls pauses its own repositories for every process, the others go on, and no step counts as failed', async () => {
  try {
    // The limit comes in the middle of the pull request's step.
    writeFileSync(limited, '/issues/3/\n');
    const met = await poll();
    assert.equal(met.tea.at(-1), `GET ${tea}/issues/3/comments`);
    assert.ok(hubPolled(met.hub));
    assert.match(notes.get('o/tea#3')?.text ?? '', /^HTTP 429: /);
    // The pause holds the next poll, though the host would answer again.
    writeFileSync(limited, '');
    const held = await poll();
    assert.deepEqual(held.tea, []);
    assert.ok(hubPolled(held.hub));
    assert.match(notes.get('o/tea')?.text ?? '', / calls paused after a rate limit, /);
    assert.deepEqual([...notes.values()].filter((n) => n.hold === 'owner' || n.text.startsWith('step failed')), []);
    // Another process knows of it without a request of its own.
    const other = `const { pausedAt } = await import(${JSON.stringify(REGISTRY)}); console.log(JSON.stringify([pausedAt('gitea') !== null, pausedAt('github')]));`;
    assert.deepEqual(JSON.parse(execFileSync(process.execPath, ['--input-type=module', '--eval', other], { encoding: 'utf8' })), [true, null]);
  } finally { forge.stop(); }
});
