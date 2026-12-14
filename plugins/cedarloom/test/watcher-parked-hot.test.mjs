import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { initRepo } from './git-repo.mjs';
import { SPEC } from './spec.mjs';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-parked-hot-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
// A home that does not exist: the host check cannot read the machine and allows 2, so maxWorkers 1 leaves exactly one slot.
Object.assign(process.env, { HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data') });

const path = join(root, 'a');
mkdirSync(path);
initRepo(path)('remote', 'add', 'origin', 'https://github.com/o/a.git');
const adapter = join(root, 'adapter.mjs');
writeFileSync(adapter, `const args = process.argv.slice(2);
console.log(JSON.stringify(args[0] === 'start' ? { job: 'job-' + args[args.indexOf('--branch') + 1].split('-').pop() } : args[0] === 'status' ? { job: args[1], status: 'running', result: null } : { job: args[1], stopped: true }));
`);
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, runtime: adapter, readyIssues: { enabled: true }, hotFiles: ['docs/watcher.md', 'README.md'], watch: { repos: { 'o/a': { path } } } }));

// gh: the default branch is green; the open pull requests are those in the file prs: #7 changes docs/watcher.md and README.md, #13
// changes README.md. Ready issue #1 names docs/watcher.md; me marked it ready and has write access; it has no blocker.
const bin = join(root, 'bin');
mkdirSync(bin);
const prs = join(root, 'prs');
const HEAD = 'c'.repeat(40);
const head = '{"target":{"oid":"' + 'd'.repeat(40) + '","statusCheckRollup":{"state":"SUCCESS"},"history":{"nodes":[{"oid":"' + 'd'.repeat(40) + '","author":{"email":"me@example.com"}}]}}}';
writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head}}}}' ;;
  *"pullRequest(number"*) echo '{"data":{"repository":{"p7":{"headRefOid":"${HEAD}","files":{"nodes":[{"path":"docs/watcher.md"},{"path":"README.md"}]}},"p13":{"headRefOid":"${HEAD}","files":{"nodes":[{"path":"README.md"}]}}}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${head.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "pr list -R o/a --state open"*) cat '${prs}' ;;
  "issue list -R o/a"*) printf '%s\\n' '[{"number":1,"title":"Issue 1","labels":[],"createdAt":"2026-11-01T00:00:00Z","updatedAt":"2026-12-09T00:00:00Z","body":${JSON.stringify(`${SPEC}Change docs/watcher.md.\n`)}}]' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *git/trees/*) printf '%s\\n' docs/watcher.md README.md ;;
  *timeline*) echo '{"label":"cl:ready","actor":"me"}' ;;
  *--slurp*) echo '[[]]' ;;
  *matching-refs*) echo '[]' ;;
  "api repos/o/a/issues/1") echo '{"number":1,"title":"Issue 1","state":"open","labels":[{"name":"cl:ready"}],"repository_url":"https://api.github.com/repos/o/a","user":{"login":"me"},"author_association":"OWNER","body":"Change docs/watcher.md.","created_at":"2026-11-01T00:00:00Z","html_url":"https://github.com/o/a/issues/1"}' ;;
  "pr list"*) echo '[]' ;;
  *) ;;
esac
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;

const green = [{ name: 'checks', workflowName: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const pr = (number, over) => ({ number, url: `https://github.com/o/a/pull/${number}`, title: 'x', author: { login: 'stranger' }, headRefName: `feat/${number}-x`, headRefOid: HEAD, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: green, updatedAt: '2026-12-09T00:00:00Z', ...over });

const { cycle } = await import('../watcher/cedarloom.mts');
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Set(), machine: { incident: null } });
// The log lines of one cycle on the open pull requests open, and the issues of the build workers it started.
const run = (open) => {
  writeFileSync(prs, JSON.stringify(open));
  writeFileSync(join(dir, 'jobs.json'), '[]');
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  try { cycle(memory()); } finally { console.log = log; }
  return { lines, started: JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')).flatMap((j) => (j.ready ? [j.issue] : [])) };
};

test('watcher ready issues: a waiting parked draft holds no file, so a ready issue on that file starts; a ready pull request on it holds the issue', () => {
  const parked = run([pr(7, { author: { login: 'me' }, isDraft: true, labels: [{ name: 'cl:parked' }], mergeStateStatus: 'DRAFT' }), pr(13)]);
  assert.ok(parked.lines.includes('o/a#7: skip: parked: #13 changes hot file README.md'), parked.lines.join('\n'));
  assert.deepEqual(parked.started, [1], parked.lines.join('\n'));

  const ready = run([pr(7), pr(13)]);
  assert.deepEqual(ready.started, [], ready.lines.join('\n'));
  assert.ok(ready.lines.includes('o/a#1: not picked: #7 changes docs/watcher.md'), ready.lines.join('\n'));
});
