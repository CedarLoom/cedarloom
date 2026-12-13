import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { initRepo } from './git-repo.mjs';
import { SPEC } from './spec.mjs';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'areas-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
// A home that does not exist: the host check cannot read the machine and allows 2.
Object.assign(process.env, { HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data') });

// o/mono, a clone whose origin names it, with the areas web and cli (cli at most 1 worker) under a repository limit of 2.
const clone = join(root, 'mono');
mkdirSync(clone);
initRepo(clone)('remote', 'add', 'origin', 'https://github.com/o/mono.git');
const adapter = join(root, 'adapter.mjs');
writeFileSync(adapter, `const args = process.argv.slice(2);
console.log(JSON.stringify(args[0] === 'start' ? { job: 'job-' + args[args.indexOf('--branch') + 1].split('-').pop() } : args[0] === 'status' ? { job: args[1], status: 'running', result: null } : { job: args[1], stopped: true }));
`);
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 2, runtime: adapter, readyIssues: { enabled: true }, watch: { repos: { 'o/mono': {
  path: clone, maxWorkers: 2, maxOpenPullRequests: 2, areas: { web: ['apps/web/**'], cli: { paths: ['apps/cli/**', 'packages/cli-*/**'], maxWorkers: 1 } },
} } } }));

// gh: a green default branch with four files, no alerts; the ready issues of issues.json, each marked ready by me, who has write
// access, with no blocker; the open pull requests of prs.json, each changing apps/web/page.ts.
const bin = join(root, 'bin');
mkdirSync(bin);
const head = '{"target":{"oid":"' + 'd'.repeat(40) + '","statusCheckRollup":{"state":"SUCCESS"},"history":{"nodes":[{"oid":"' + 'd'.repeat(40) + '","author":{"email":"me@example.com"}}]}}}';
writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head}}}}' ;;
  *git/trees/*) printf '%s\n' apps/web/page.ts apps/cli/main.ts packages/cli-x/index.ts package.json ;;
  *"files(first: 100)"*) echo '{"data":{"repository":{"p10":{"headRefOid":"${'e'.repeat(40)}","files":{"nodes":[{"path":"apps/web/page.ts"}]}}}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${head.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "issue list -R o/mono"*) cat '${join(root, 'issues.json')}' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *timeline*) echo '{"label":"cl:ready","actor":"me"}' ;;
  *--slurp*) echo '[[]]' ;;
  *matching-refs*) echo '[]' ;;
  *"/comments --jq"* | */dependencies/*) ;;
  "api repos/o/"*"/issues/"*) n=\${2##*/}; echo "{\\"number\\":$n,\\"title\\":\\"Issue $n\\",\\"state\\":\\"open\\",\\"labels\\":[{\\"name\\":\\"cl:ready\\"}],\\"repository_url\\":\\"https://api.github.com/\${2%/issues/*}\\",\\"user\\":{\\"login\\":\\"me\\"},\\"author_association\\":\\"OWNER\\",\\"body\\":\\"Body $n\\",\\"created_at\\":\\"2026-12-01T00:00:00Z\\",\\"html_url\\":\\"https://github.com/\${2#repos/}\\"}" ;;
  "pr list"*) cat '${join(root, 'prs.json')}' 2>/dev/null || echo '[]' ;;
  *) ;;
esac
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;

const { cycle, logAt } = await import('../watcher/cedarloom.mts');
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Set(), refused: new Set(), machine: { incident: null } });
// Ready issues from number first on, each naming one file, the prose words e.g and and/or and a link, the oldest first.
const issues = (named, first = 1) => writeFileSync(join(root, 'issues.json'), JSON.stringify(named.map((file, i) => ({ number: first + i, title: `Issue ${first + i}`, labels: [], createdAt: `2026-11-0${first + i}T00:00:00Z`, updatedAt: '2026-12-09T00:00:00Z', body: `${SPEC}\nChanges ${file}, e.g. its exports and/or types, for https://github.com/o/mono/issues/7.\n` }))));
// The log lines of one cycle from the running jobs given, and the issues it has build workers for.
const run = (jobs = []) => {
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify(jobs));
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  // A fresh memory is a new watcher run, and so is the log's hold tracking.
  logAt('info');
  try { cycle(memory()); } finally { console.log = log; }
  const all = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
  return { lines, jobs: all, started: all.filter((j) => j.ready).map((j) => j.issue) };
};

test('watcher areas apart: two ready issues in different areas both start under a repository limit of 2, prose words and a link in both bodies naming no file', () => {
  issues(['apps/web/page.ts', 'apps/cli/main.ts']);
  const { lines, started } = run();
  assert.deepEqual(started, [1, 2], lines.join('\n'));
});

test('watcher areas overlap: two issues of one area naming one file start one after the other, the second held by the first\'s worker and then by its pull request', () => {
  issues(['apps/web/page.ts', 'apps/web/page.ts']);
  const first = run();
  assert.deepEqual(first.started, [1], first.lines.join('\n'));
  assert.ok(first.lines.includes('o/mono#2: not picked: #1 changes apps/web/page.ts in area web, behind o/mono#1'), first.lines.join('\n'));

  const worker = first.jobs.find((j) => j.issue === 1);
  const second = run([worker]);
  assert.deepEqual(second.started, [1], second.lines.join('\n'));
  assert.ok(second.lines.includes('o/mono#2: not picked: the worker of #1 changes apps/web/page.ts in area web'), second.lines.join('\n'));

  writeFileSync(join(root, 'prs.json'), JSON.stringify([{ number: 10, url: 'https://github.com/o/mono/pull/10', title: 'PR 10', author: { login: 'me' }, headRefName: worker.branch, headRefOid: 'e'.repeat(40), baseRefName: 'main', isDraft: true, isCrossRepository: false, labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'DRAFT', reviewDecision: '', statusCheckRollup: [], createdAt: '2026-12-01T00:00:00Z', updatedAt: new Date().toISOString() }]));
  try {
    const third = run([{ ...worker, pr: 10 }]);
    assert.ok(third.lines.includes('o/mono#2: not picked: #10 changes apps/web/page.ts in area web'), third.lines.join('\n'));
  } finally { rmSync(join(root, 'prs.json')); }

  // Once #10 merged and #1 closed, #2 starts.
  issues(['apps/web/page.ts'], 2);
  const last = run();
  assert.deepEqual(last.started, [2], last.lines.join('\n'));
});

test('watcher area limit: an area\'s maxWorkers of 1 holds its second issue below the repository\'s 2, while the other area starts', () => {
  // #2 names the trailing part of packages/cli-x/index.ts.
  issues(['apps/cli/main.ts', 'cli-x/index.ts', 'apps/web/page.ts']);
  const first = run();
  assert.deepEqual(first.started, [1, 3], first.lines.join('\n'));
  assert.ok(first.lines.includes('o/mono#2: not picked: it waits for room under area cli maxWorkers 1 (0 running), with #1 picked, behind o/mono#1'), first.lines.join('\n'));

  // #1's worker runs without a pull request yet and counts in area cli by the files its issue names.
  issues(['cli-x/index.ts'], 2);
  const { lines, started } = run(first.jobs.filter((j) => j.issue === 1));
  assert.deepEqual(started, [1], lines.join('\n'));
  assert.ok(lines.includes('o/mono#2: not picked: it waits for room under area cli maxWorkers 1 (1 running)'), lines.join('\n'));
});
