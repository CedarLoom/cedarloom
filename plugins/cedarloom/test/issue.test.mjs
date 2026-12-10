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

// Runs issue.mts in a clone of acme/app (holding clone, a cedarloom.json of its own when given) against a fake GitHub; with step, as the
// pipeline's issue step on a job folder for issue 12.
function run(github, { repo = 'acme/app', number = ['12'], clone: cloneConfig, step = false } = {}) {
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
  const r = spawnSync(process.execPath, step ? [SCRIPT, job] : [SCRIPT, repo, ...number, '--json'], { cwd: clone, env, encoding: 'utf8' });
  return { status: r.status, stderr: r.stderr, value: r.status === 0 ? JSON.parse(r.stdout) : null, clone, job };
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
  assert.deepEqual(run({ issue: outsider }).value, { number: 12, state: 'open', author: 'outsider', reason: 'untrusted-issue' });
  assert.deepEqual(run({ issue: outsider }, { clone: { trustedAuthors: ['outsider'] } }).value.reason, 'untrusted-issue');
  // The default branch's list counts, for the issue and its comments.
  const listed = run({ issue: outsider, comments: [comment(2, 'helper', 'NONE')], config: JSON.stringify({ trustedAuthors: ['outsider', 'helper'] }) }).value;
  assert.deepEqual([listed.reason, listed.thread.map((e) => e.author)], [null, ['outsider', 'helper']]);
  // A folder named cedarloom.json on the default branch (a tree, no text) is no config, as for the watcher.
  assert.equal(run({ issue: issue(), config: {} }).value.reason, null);
  assert.deepEqual(run({ issue: issue({ state: 'closed' }) }).value, { number: 12, state: 'closed', author: 'owner', reason: 'issue-closed' });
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

test('issue: a repository other than the clone\'s origin, or no plain name, exits 1 naming both, and without a number the clone\'s gives its default branch', () => {
  for (const [repo, number] of [['evil/app', ['12']], ['acme/app;id', ['12']], ['evil/app', []]]) {
    const { status, stderr } = run({ issue: issue() }, { repo, number });
    assert.equal(status, 1);
    assert.match(stderr, new RegExp(`${repo.replace(';', '.')}.*acme/app`));
  }
  assert.deepEqual(run({}, { number: [] }).value, { repo: 'acme/app', base: 'main' });
  assert.match(run({ name: 'other/app' }, { number: [] }).stderr, /acme\/app is now other\/app/);
});

test('issue: the pipeline step writes the trusted value to issue.json of its job folder, and a closed issue refuses the job', () => {
  const open = run({ issue: issue() }, { step: true });
  assert.deepEqual(open.value, { kind: 'done' });
  const written = JSON.parse(readFileSync(join(open.job, 'issue.json'), 'utf8'));
  assert.deepEqual([written.branch, written.base, written.thread.map((e) => e.text)], ['feat/12-read-issues-in-code', 'main', ['Goal.']]);
  const closed = run({ issue: issue({ state: 'closed' }) }, { step: true });
  assert.deepEqual(closed.value, { kind: 'refused', reason: 'issue-closed' });
  assert.equal(existsSync(join(closed.job, 'issue.json')), false);
});
