import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { buildFirst, sshOrigin } from './flow-start.mts';
import { initRepo } from '../../shared/test/git-repo.mts';
import { SPEC } from '../../shared/test/spec.mts';
import { UNEDITED } from './unedited.mts';
import { memory } from './poll-memory.mts';
import type { Job } from '../src/common.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'areas-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
// A home that does not exist: the host check cannot read the machine and allows 2.
Object.assign(process.env, { HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data') });

// o/mono, a clone whose origin names it, served from a local copy (sshOrigin), with the areas web and cli (cli at most 1 worker) under
// a repository limit of 2.
const clone = join(root, 'mono');
mkdirSync(clone);
initRepo(clone);
Object.assign(process.env, sshOrigin(root, clone, 'o/mono'));
buildFirst(process.env['XDG_CONFIG_HOME']!);
const provider = installSessionProvider(`const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false })); process.exit(0); }
console.log(JSON.stringify(args[0] === 'start' ? { job: 'job-' + args[args.indexOf('--branch') + 1].split('-').pop() } : args[0] === 'status' ? { job: args[1], status: 'running', result: null } : { job: args[1], stopped: true }));
`);
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 2, session: provider, flow: { triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/mono': {
  path: clone, workMode: 'build', maxWorkers: 2, maxOpenPullRequests: 2, areas: { web: ['apps/web/**'], cli: { paths: ['apps/cli/**', 'packages/cli-*/**'], maxWorkers: 1 } },
} } } }));

// gh: a green default branch with four files, no alerts; the ready issues of issues.json, each marked ready by me, who has write
// access, with no blocker; no open pull request.
const bin = join(root, 'bin');
mkdirSync(bin);
const head = '{"target":{"oid":"' + 'd'.repeat(40) + '","statusCheckRollup":{"state":"SUCCESS"},"history":{"nodes":[{"oid":"' + 'd'.repeat(40) + '","author":{"email":"me@example.com"}}]}}}';
writeFileSync(join(bin, 'gh'), `#!/bin/sh
case "$*" in
  *userContentEdits*) echo '${UNEDITED}' ;;
  "api user --jq .login") echo me ;;
  "label list"*) echo '[]' ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head}}}}' ;;
  *git/trees/*) printf '%s\n' apps/web/page.ts apps/cli/main.ts packages/cli-x/index.ts package.json ;;
  *closedByPullRequestsReferences*) echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${head.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "issue list -R o/mono"*) cat '${join(root, 'issues.json')}' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *timeline*) echo '{"event":"labeled","label":"cl:ready-for-agent","actor":"me","at":"2026-12-01T00:00:00Z"}' ;;
  *--slurp*) echo '[[]]' ;;
  *matching-refs*) echo '[]' ;;
  *"/issues/1/comments --paginate"* | *"/issues/2/comments --paginate"*) cat '${join(root, 'comments.json')}' 2>/dev/null || true ;;
  *"/comments --jq"* | *"/comments --paginate"* | */dependencies/*) ;;
  "api repos/o/"*"/issues/"*) n=\${2##*/}; r=\${2#repos/}; echo "{\\"number\\":$n,\\"title\\":\\"Issue $n\\",\\"state\\":\\"OPEN\\",\\"labels\\":[{\\"name\\":\\"cl:ready-for-agent\\"},{\\"name\\":\\"cl:risk:high\\"}],\\"repo\\":\\"\${r%/issues/*}\\",\\"pullRequest\\":false,\\"author\\":\\"me\\",\\"association\\":\\"OWNER\\",\\"body\\":\\"Body $n\\",\\"at\\":\\"2026-12-01T00:00:00Z\\",\\"url\\":\\"https://github.com/$r\\"}" ;;
  "pr list"*) echo '[]' ;;
  *) ;;
esac
`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;

const { cycle } = await import('../src/poll/cycle.mts');
const { logAt } = await import('../src/common.mts');
const { listRuns } = await import('@cedarloom/flow/journal');
const { advanceFlowRun } = await import('../src/flow-runner.mts');
// Ready issues from number first on, each naming one file, the prose words e.g and and/or and a link, with the labels given beside it, the oldest first.
const issues = (named: (string | string[])[], first = 1) => writeFileSync(join(root, 'issues.json'), JSON.stringify(named.map((entry, i) => {
  const [file, ...labels] = Array.isArray(entry) ? entry : [entry];
  return { number: first + i, title: `Issue ${first + i}`, labels: labels.map((name) => ({ name })), createdAt: `2026-11-0${first + i}T00:00:00Z`, updatedAt: '2026-12-09T00:00:00Z', body: `${SPEC}\nChanges ${file}, e.g. its exports and/or types, for https://github.com/o/mono/issues/7.\n` };
})));
// The log lines of one cycle from the running jobs given, and the issues it has flow runs for, without the runs of the cycle before
// unless it keeps them.
const run = async (jobs = [], keep = false) => {
  if (!keep) rmSync(join(dir, 'runs'), { recursive: true, force: true });
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify(jobs));
  const lines: string[] = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  // A fresh memory is a new watcher run, and so is the log's hold tracking.
  logAt('info');
  try { await cycle(memory()); } finally { console.log = log; }
  const all = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
  return { lines, jobs: all, started: listRuns().runs.sort((a, b) => a.runId.localeCompare(b.runId)).map((r) => r.issue) };
};
// The agents of the build steps the next cycle starts for the open runs, as [issue, agent].
const buildAgents = async () => {
  for (const r of listRuns().runs) await advanceFlowRun(r.runId);
  return (await run(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')), true)).jobs.filter((j: Job) => j.flow?.step === 'build').map((j: Job) => [j.issue, j.agent]);
};

test('watcher areas apart: two ready issues in different areas both start under a repository limit of 2, prose words and a link in both bodies naming no file', async () => {
  issues(['apps/web/page.ts', 'apps/cli/main.ts']);
  const { lines, started } = await run();
  assert.deepEqual(started, [1, 2], lines.join('\n'));
});

test('watcher areas: two ready issues of one area naming one file both start under a repository limit of 2', async () => {
  issues(['apps/web/page.ts', 'apps/web/page.ts']);
  const { lines, started } = await run();
  assert.deepEqual(started, [1, 2], lines.join('\n'));
});

test('watcher area limit: an area\'s maxWorkers of 1 holds its second issue below the repository\'s 2, while the other area starts', async () => {
  // #2 names the trailing part of packages/cli-x/index.ts.
  issues(['apps/cli/main.ts', 'cli-x/index.ts', 'apps/web/page.ts']);
  const first = await run();
  assert.deepEqual(first.started, [1, 3], first.lines.join('\n'));
  assert.ok(first.lines.includes('o/mono#2: not picked: it waits for room under area cli maxWorkers 1 (0 running), with #1 picked, behind o/mono#1'), first.lines.join('\n'));

  // #1's run, without a pull request yet, counts in area cli by the files its issue names.
  rmSync(join(dir, 'runs', listRuns().runs.find((r) => r.issue === 3)!.runId), { recursive: true });
  issues(['cli-x/index.ts'], 2);
  const { lines, started } = await run([], true);
  assert.deepEqual(started, [1], lines.join('\n'));
  assert.ok(lines.includes('o/mono#2: not picked: it waits for room under area cli maxWorkers 1 (1 running)'), lines.join('\n'));
});

test('watcher area limit: when waiting issues share an area of maxWorkers 1, both wait for the first build candidate and an ordinary issue of another area starts', async () => {
  const config = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json');
  const saved = readFileSync(config, 'utf8');
  writeFileSync(config, JSON.stringify({
    maxWorkers: 1, session: provider, workerPermissionMode: 'auto',
    models: { build: [{ agent: 'claude', model: 'opus', effort: 'high' }, { agent: 'antigravity', model: 'gemini-x-high' }] },
    flow: { select: [{ when: {}, template: 'build-first' }], triggers: { implement: { enabled: true } } },
    watch: { repos: { 'o/mono': { workMode: 'build', path: clone, maxWorkers: 2, maxOpenPullRequests: 2, areas: { web: ['apps/web/**'], cli: { paths: ['apps/cli/**', 'packages/cli-*/**'], maxWorkers: 1 } } } } },
  }));
  writeFileSync(join(dir, 'limits.json'), JSON.stringify({ claude: '2099-12-03T14:00:00.000Z' }));
  try {
    issues([['apps/cli/main.ts', 'cl:risk:critical'], ['cli-x/index.ts', 'cl:risk:critical'], 'apps/web/page.ts']);
    const critical = await run();
    assert.deepEqual(critical.started, [3], critical.lines.join('\n'));
    assert.deepEqual(await buildAgents(), [[3, 'antigravity']], critical.lines.join('\n'));
    assert.ok(critical.lines.some((l) => l.startsWith('o/mono#1: not picked: critical work waits for ')), critical.lines.join('\n'));
    assert.ok(critical.lines.some((l) => l.startsWith('o/mono#2: not picked: critical work waits for ')), critical.lines.join('\n'));

    writeFileSync(join(root, 'comments.json'), `${JSON.stringify({ author: 'me', body: 'CedarLoom retries this issue once: its CedarLoom worker stalled without a pull request.\n\n<!-- cedarloom: agent -->' })}\n`);
    issues(['apps/cli/main.ts', 'cli-x/index.ts', 'apps/web/page.ts']);
    const retried = await run();
    assert.deepEqual(retried.started, [3], retried.lines.join('\n'));
    assert.deepEqual(await buildAgents(), [[3, 'antigravity']], retried.lines.join('\n'));
    assert.ok(retried.lines.some((l) => l.startsWith('o/mono#1: not picked: a retry waits for ')), retried.lines.join('\n'));
    assert.ok(retried.lines.some((l) => l.startsWith('o/mono#2: not picked: a retry waits for ')), retried.lines.join('\n'));
  } finally {
    writeFileSync(config, saved);
    rmSync(join(dir, 'limits.json'), { force: true });
    rmSync(join(root, 'comments.json'), { force: true });
  }
});
