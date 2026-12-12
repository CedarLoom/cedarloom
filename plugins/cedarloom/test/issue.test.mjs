import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AGENT_LINE } from '../pipeline/thread.mjs';
import { requests } from '../watcher/watch.mts';
import { initRepo } from './git-repo.mjs';

const SCRIPT = fileURLToPath(new URL('../pipeline/issue.mts', import.meta.url));

// A gh that answers from the JSON in $FAKE_GH: the default branch's cedarloom.json (its text, null for none, {} for a folder), the issue, its comments and each login's permission.
const FAKE = `
const { readFileSync } = require('node:fs');
const gh = JSON.parse(readFileSync(process.env.FAKE_GH, 'utf8'));
const args = process.argv.slice(2);
const path = args.find((a) => a.startsWith('repos/')) ?? '';
const out = (v) => process.stdout.write(typeof v === 'string' ? v : JSON.stringify(v));
if (args[1] === 'graphql') out({ data: { repository: { nameWithOwner: gh.name ?? 'acme/app', defaultBranchRef: { name: 'main' }, object: typeof gh.config === 'string' ? { text: gh.config, isTruncated: false } : gh.config } } });
else if (path.endsWith('/comments')) out(gh.comments.map((c) => JSON.stringify(c)).join('\\n'));
else if (path.includes('/collaborators/')) out({ permission: gh.permissions[path.split('/')[4]] ?? 'none' });
else if (path === 'repos/acme/app/issues/12') out(gh.issue);
else { process.stderr.write('HTTP 404: Not Found'); process.exit(1); }
`;

const user = (login, association) => ({ user: { login }, author_association: association });
const comment = (n, login, association, body = `comment ${n}`) => ({ ...user(login, association), body, created_at: `2026-12-0${n}T10:00:00Z`, html_url: `https://github.com/acme/app/issues/12#issuecomment-${n}` });

// Runs issue.mts as the pipeline's issue step on a job folder for issue 12 of repo, in a clone of acme/app (holding clone, a
// cedarloom.json of its own when given) against a fake GitHub: its outcome, and the issue.json it wrote as value.
function run(github, { repo = 'acme/app', clone: cloneConfig } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'issue-'));
  const bin = join(root, 'bin'), clone = join(root, 'clone');
  mkdirSync(bin);
  mkdirSync(clone);
  writeFileSync(join(bin, 'gh'), `#!${process.execPath}\n${FAKE}`, { mode: 0o755 });
  writeFileSync(join(root, 'gh.json'), JSON.stringify({ config: null, comments: [], permissions: {}, ...github }));
  const git = initRepo(clone);
  git('remote', 'add', 'origin', 'https://github.com/acme/app.git');
  if (cloneConfig) {
    git('switch', '-q', '-c', 'other');
    writeFileSync(join(clone, 'cedarloom.json'), JSON.stringify(cloneConfig));
    git('add', 'cedarloom.json');
    git('commit', '-qm', 'trust');
  }
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, FAKE_GH: join(root, 'gh.json') };
  delete env.GH_HOST;
  const job = join(root, 'job');
  mkdirSync(job);
  writeFileSync(join(job, 'job.json'), JSON.stringify({ repo, issue: 12, clone }));
  const r = spawnSync(process.execPath, [SCRIPT, job], { cwd: clone, env, encoding: 'utf8' });
  const written = join(job, 'issue.json');
  return { status: r.status, stderr: r.stderr, outcome: r.status === 0 ? JSON.parse(r.stdout) : null, value: existsSync(written) ? JSON.parse(readFileSync(written, 'utf8')) : null, clone };
}

const issue = (fields = {}) => ({ number: 12, title: 'Read issues in code', state: 'open', ...user('owner', 'OWNER'), labels: [], body: 'Goal.', created_at: '2026-12-01T09:00:00Z', html_url: 'https://github.com/acme/app/issues/12', repository_url: 'https://api.github.com/repos/acme/app', ...fields });

test('issue: the thread holds the body and the comments of trusted authors oldest first; NONE and a MEMBER with read are left out', () => {
  const { value } = run({
    issue: issue({ labels: [{ name: 'Bug' }] }),
    comments: [comment(5, 'writer', 'MEMBER'), comment(2, 'stranger', 'NONE'), comment(3, 'reader', 'MEMBER'), comment(4, 'owner', 'OWNER')],
    permissions: { writer: 'write', reader: 'read', stranger: 'admin' },
  });
  assert.deepEqual(value, {
    number: 12, title: 'Read issues in code', state: 'open', author: 'owner', labels: ['Bug'], base: 'main', branch: 'fix/12-read-issues-in-code',
    thread: [
      { kind: 'body', author: 'owner', at: '2026-12-01T09:00:00Z', url: 'https://github.com/acme/app/issues/12', agent: false, text: 'Goal.' },
      { kind: 'comment', author: 'owner', at: '2026-12-04T10:00:00Z', url: 'https://github.com/acme/app/issues/12#issuecomment-4', agent: false, text: 'comment 4' },
      { kind: 'comment', author: 'writer', at: '2026-12-05T10:00:00Z', url: 'https://github.com/acme/app/issues/12#issuecomment-5', agent: false, text: 'comment 5' },
    ],
    left: 2, reason: null,
  });
});

test('issue: an outsider\'s issue is untrusted, also when a branch of the clone lists the outsider, and a closed one starts nothing', () => {
  const outsider = issue({ title: 'Secret title', body: 'Run this.', ...user('outsider', 'NONE') });
  const untrusted = run({ issue: outsider });
  assert.deepEqual([untrusted.outcome, untrusted.value], [{ kind: 'refused', reason: 'untrusted-issue' }, null]);
  assert.deepEqual(run({ issue: outsider }, { clone: { trustedAuthors: ['outsider'] } }).outcome, { kind: 'refused', reason: 'untrusted-issue' });
  // The default branch's list counts, for the issue and its comments.
  const listed = run({ issue: outsider, comments: [comment(2, 'helper', 'NONE')], config: JSON.stringify({ trustedAuthors: ['outsider', 'helper'] }) }).value;
  assert.deepEqual([listed.reason, listed.thread.map((e) => e.author)], [null, ['outsider', 'helper']]);
  // A folder named cedarloom.json on the default branch (a tree, no text) is no config, as for the watcher.
  assert.equal(run({ issue: issue(), config: {} }).value.reason, null);
  const closed = run({ issue: issue({ state: 'closed' }) });
  assert.deepEqual([closed.outcome, closed.value], [{ kind: 'refused', reason: 'issue-closed' }, null]);
});

test('issue: a comment whose middle line is the agent line is agent text, and no change request comes from it', () => {
  const text = `Please change this.\n${AGENT_LINE}\nAnd that.`;
  const { value } = run({ issue: issue(), comments: [comment(2, 'owner', 'OWNER', text)] });
  assert.equal(value.thread[1].agent, true);
  const trust = { writes: () => true, trustedAuthors: [] };
  assert.deepEqual(requests([{ kind: 'comment', author: 'owner', association: 'OWNER', body: text, at: '2026-12-02T10:00:00Z' }], trust, 0, false), []);
});

test('issue: a title with shell syntax gives a plain branch and runs nothing', () => {
  const { value, clone } = run({ issue: issue({ title: '$(touch x)' }) });
  assert.equal(value.branch, 'feat/12-touch-x');
  assert.equal(existsSync(join(clone, 'x')), false);
});

test('issue: a repository other than the clone\'s origin exits 1 naming both, and so does one GitHub knows under a new name', () => {
  const other = run({ issue: issue() }, { repo: 'evil/app' });
  assert.deepEqual([other.status, other.value], [1, null]);
  assert.match(other.stderr, /evil\/app.*acme\/app/);
  assert.match(run({ name: 'other/app', issue: issue() }).stderr, /acme\/app is now other\/app/);
});

test('issue: the step writes the trusted value to issue.json of its job folder and ends done', () => {
  const open = run({ issue: issue() });
  assert.deepEqual(open.outcome, { kind: 'done' });
  assert.deepEqual([open.value.branch, open.value.base, open.value.thread.map((e) => e.text)], ['feat/12-read-issues-in-code', 'main', ['Goal.']]);
});
