import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { initRepo } from '../../shared/test/git-repo.mts';
import { buildFirst, sshOrigin } from './flow-start.mts';
import { SPEC } from '../../shared/test/spec.mts';
import { UNEDITED } from './unedited.mts';
import { memory } from './poll-memory.mts';
import type { Job } from '../src/common.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-order-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
// A home that does not exist: the host check cannot read the machine and allows 2, so maxWorkers 1 leaves exactly one slot.
Object.assign(process.env, { HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data') });

// o/hi (priority high) and o/lo (low), each a clone whose origin names it, served from a local copy (sshOrigin), where a flow run
// fetches its default branch.
const clone = (name: string) => {
  const path = join(root, name);
  mkdirSync(path);
  initRepo(path);
  Object.assign(process.env, sshOrigin(root, path, `o/${name}`));
  return path;
};
const provider = installSessionProvider(`const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false })); process.exit(0); }
console.log(JSON.stringify(args[0] === 'start' ? { job: 'job-' + args[args.indexOf('--branch') + 1].split('-').pop() } : args[0] === 'status' ? { job: args[1], status: args[1] === 'ended' ? 'done' : 'running', result: null } : { job: args[1], stopped: true }));
`);
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, flow: { triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hi': { workMode: 'build', path: clone('hi'), priority: 'high' }, 'o/lo': { workMode: 'build', path: clone('lo'), priority: 'low' } } } }));

// gh: both default branches green, no pull requests or alerts but o/lo's Dependabot alerts of alerts-lo.json, what Dependabot did for them in tool-lo.json and updates-lo.json, refused without the file; o/hi has ready issue #2 (no priority label), or those of
// issues-hi.json, whose labels a read of one issue gives too, o/lo ready issue #1 (cl:p1) and open issue #3 without the label; me marked each ready and has write access; no issue
// has a blocker; each body passes the ready check. o/hi#2's comments, as the watcher's retry check reads them, are those of comments-hi-2.json, one per line. o/lo's open pull requests are those of prs-lo.json, none without it. Issue comments
// go to the file comments, each its arguments and body.
const bin = join(root, 'bin');
mkdirSync(bin);
const head = '{"target":{"oid":"' + 'd'.repeat(40) + '","statusCheckRollup":{"state":"SUCCESS"},"history":{"nodes":[{"oid":"' + 'd'.repeat(40) + '","author":{"email":"me@example.com"}}]}}}';
const issue = (n: number, labels: string[], createdAt: string, body = SPEC) => `{"number":${n},"title":"Issue ${n}","labels":[${labels.map((l: string) => `{"name":"${l}"}`).join(',')}],"createdAt":"${createdAt}","updatedAt":"2026-12-09T00:00:00Z","body":${JSON.stringify(body)}}`;
writeFileSync(join(bin, 'gh'), `#!/bin/sh
in=$(cat)
case "$*" in
  "api user --jq .login") echo me ;;
  "label list"*) echo '[]' ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head}},"r1":{"defaultBranchRef":${head}}}}' ;;
  *userContentEdits*) cat '${join(root, 'edits.json')}' 2>/dev/null || echo '${UNEDITED}' ;;
  *closedByPullRequestsReferences*name=tracker*) printf '%s\\n' '{"data":{"repository":{"issue":{"state":"OPEN","title":"Issue 5","createdAt":"2026-12-08T00:00:00Z","updatedAt":"2026-12-09T00:00:00Z","body":${JSON.stringify(SPEC)},"labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  *"repos/o/tracker/issues/"*"/labels"*) printf '%s\\n' "$*" >> '${join(root, 'tracker-labels')}' ;;
  *closedByPullRequestsReferences*n=3*) printf '%s\\n' '{"data":{"repository":{"issue":{"state":"OPEN","title":"Issue 3","createdAt":"2026-12-08T00:00:00Z","updatedAt":"2026-12-09T00:00:00Z","body":${JSON.stringify(SPEC)},"labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  *closedByPullRequestsReferences*) echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  *"files(first: 100)"*) echo '{"data":{"repository":{}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${head.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "issue list -R o/hi"*) cat '${join(root, 'issues-hi.json')}' 2>/dev/null || printf '%s\\n' '[${issue(2, [], '2026-11-01T00:00:00Z')}]' ;;
  "issue list -R o/lo"*) printf '%s\\n' '[${issue(1, ['cl:p1'], '2026-10-01T00:00:00Z')}]' ;;
  "issue comment"*) printf '%s\\n%s\\n' "$*" "$in" >> '${join(root, 'comments')}' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *timeline*) echo '{"event":"labeled","label":"cl:ready-for-agent","actor":"me","at":"2026-12-01T00:00:00Z"}' ;;
  *repos/o/lo/dependabot/alerts*) printf 'HTTP/2.0 200 OK\\r\\n\\r\\n1\\n'; cat '${join(root, 'alerts-lo.json')}' 2>/dev/null ;;
  *repos/o/lo/rules/branches/main*) printf 'HTTP/2.0 200 OK\\r\\n\\r\\n1\\n%s\\n' '{"type":"required_status_checks","parameters":{"required_status_checks":[{"context":"ci","integration_id":15}]}}' ;;
  *oid=${'8'.repeat(40)}*) cat '${join(root, 'checks-lo.json')}' ;;
  *repos/o/lo/automated-security-fixes*) cat '${join(root, 'tool-lo.json')}' 2>/dev/null || { echo 'HTTP 403' >&2; exit 1; } ;;
  *vulnerabilityAlerts*name=lo*) cat '${join(root, 'updates-lo.json')}' 2>/dev/null || { echo 'HTTP 403' >&2; exit 1; } ;;
  *--slurp*) echo '[[]]' ;;
  *matching-refs*) echo '[]' ;;
  *"repos/o/hi/issues/2/comments --paginate"*) cat '${join(root, 'comments-hi-2.json')}' 2>/dev/null || true ;;
  *"/comments --jq"* | *"/comments --paginate"* | */dependencies/*) ;;
  "api repos/o/"*"/issues/"*) n=\${2##*/}; r=\${2#repos/}; l=$(sed -n 's/.*"title":"Issue '"$n"'","labels":\\[\\([^]]\\{1,\\}\\)\\].*/,\\1/p' '${join(root, 'issues-hi.json')}' 2>/dev/null); echo "{\\"number\\":$n,\\"title\\":\\"Issue $n\\",\\"state\\":\\"OPEN\\",\\"labels\\":[{\\"name\\":\\"cl:ready-for-agent\\"}$l],\\"repo\\":\\"\${r%/issues/*}\\",\\"pullRequest\\":false,\\"author\\":\\"me\\",\\"association\\":\\"OWNER\\",\\"body\\":\\"Body $n\\",\\"at\\":\\"2026-12-01T00:00:00Z\\",\\"url\\":\\"https://github.com/$r\\"}" ;;
  "pr list -R o/lo"*) cat '${join(root, 'prs-lo.json')}' 2>/dev/null || echo '[]' ;;
  "pr list"*) echo '[]' ;;
  *) ;;
esac
`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;

const { cycle } = await import('../src/poll/cycle.mts');
const { logAt } = await import('../src/common.mts');
const { acquireClaim, appendEvent, listRuns } = await import('@cedarloom/flow/journal');
const { advanceFlowRun, alertsOf } = await import('../src/flow-runner.mts');
// An open draft of o/lo by me on branch headRefName, as gh pr list gives it.
const pr = (number: number, headRefName: string) => ({ number, url: `https://github.com/o/lo/pull/${number}`, title: `PR ${number}`, author: { login: 'me' }, headRefName, headRefOid: 'e'.repeat(40), baseRefName: 'main', isDraft: true, isCrossRepository: false, labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'DRAFT', reviewDecision: '', statusCheckRollup: [], createdAt: '2026-12-01T00:00:00Z', updatedAt: new Date().toISOString() });
// The log lines of one cycle from the running jobs given, and the flow runs it started for issues, as [repository, issue], each cycle
// without the runs of the one before unless it keeps them.
const run = (jobs: object[] = [], keep = false, mem = memory()) => {
  if (!keep) rmSync(join(dir, 'runs'), { recursive: true, force: true });
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify(jobs));
  const lines: string[] = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  // A fresh memory is a new watcher run, and so is the log's hold tracking.
  logAt('info');
  try { cycle(mem); } finally { console.log = log; }
  return { lines, started: listRuns().runs.filter((r) => r.issue !== null).sort((a, b) => a.runId.localeCompare(b.runId)).map((r) => [r.repo, r.issue]) };
};

// A flow run of no issue whose build step ended and whose pull request #6 of o/lo is open.
const built = () => {
  rmSync(join(dir, 'runs'), { recursive: true, force: true });
  appendEvent('flow-9', { event: 'run.started', repo: 'o/lo', template: 'builtin/implement', risk: 'medium', issue: null, pr: null, branch: 'issue-9', taskKeys: [] });
  appendEvent('flow-9', { event: 'pr.pushed', pr: 6, headSha: 'e'.repeat(40) });
};

// The agents of the build steps the next cycle starts for the runs of the last one, as [issue, agent], of the template build-first.
buildFirst(process.env['XDG_CONFIG_HOME']!);
const buildAgents = async () => {
  for (const r of listRuns().runs) await advanceFlowRun(r.runId);
  run(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')), true);
  return JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')).filter((j: Job) => j.flow?.step === 'build').map((j: Job) => [j.issue, j.agent]);
};

test('watcher start order: with one slot free, the high repository\'s ready issue starts before the low repository\'s cl:p1 issue, order.json holds both starts and ready.json the issue not started, without a repository the watcher does not poll', () => {
  rmSync(join(dir, 'queue.json'), { force: true });
  writeFileSync(join(dir, 'ready.json'), JSON.stringify({ 'o/gone': { repo: 'o/gone', read: '2026-12-01T00:00:00.000Z', issues: [] } }));
  const { lines, started } = run();
  assert.deepEqual(started, [['o/hi', 2]]);
  assert.ok(lines.includes('o/lo#1: not picked: it waits for room under the worker cap, behind o/hi#2'), lines.join('\n'));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'order.json'), 'utf8')), [
    { class: 'ready', source: 'label', repo: 'o/hi', number: 2, issue: 'o/hi#2', title: 'Issue 2', priority: 'high', held: null },
    { class: 'ready', source: 'label', repo: 'o/lo', number: 1, issue: 'o/lo#1', title: 'Issue 1', priority: 'low', held: 'not picked: it waits for room under the worker cap' },
  ]);
  const ready = JSON.parse(readFileSync(join(dir, 'ready.json'), 'utf8'));
  assert.deepEqual(Object.keys(ready).sort(), ['o/hi', 'o/lo']);
  assert.deepEqual([ready['o/hi'].issues, ready['o/lo'].issues], [
    [],
    [{ number: 1, title: 'Issue 1', priority: 'cl:p1', size: 'S', labels: ['cl:p1'], assignees: [], risk: null, goal: 'A thing works.', done: ['It works.'], blockers: [] }],
  ]);
});

test('watcher queue: a queued issue without the ready label in the low repository starts before both ready issues', () => {
  writeFileSync(join(dir, 'queue.json'), JSON.stringify(['o/lo#3']));
  const { lines, started } = run();
  assert.deepEqual(started, [['o/lo', 3]]);
  assert.ok(lines.includes('o/hi#2: not picked: it waits for room under the worker cap, behind o/lo#3'), lines.join('\n'));
});

test('watcher queue: an outside tracker\'s entry starts a flow run in the repository providers.issueMap maps it to, claims the tracker\'s issue, and trusts its text only by trustedAuthors', () => {
  const config = (trustedAuthors: string[]) => writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, flow: { triggers: { implement: { enabled: false } } }, trustedAuthors, providers: { issueMap: { 'o/tracker': { issues: 'github', repo: 'o/lo' } } }, watch: { repos: { 'o/hi': { workMode: 'off' }, 'o/lo': { workMode: 'build', path: join(root, 'lo'), priority: 'low' } } } }));
  writeFileSync(join(dir, 'queue.json'), JSON.stringify(['o/tracker#5']));
  // The issue's author, me, has write access to o/lo: an outside tracker's text counts only by trustedAuthors all the same.
  config([]);
  const untrusted = run();
  assert.deepEqual(untrusted.started, []);
  assert.ok(untrusted.lines.some((l) => l.startsWith('o/tracker#5: not started: its body is by me, whose text does not count')), untrusted.lines.join('\n'));
  config(['me']);
  rmSync(join(root, 'tracker-labels'), { force: true });
  run();
  assert.deepEqual(listRuns().runs.map((r) => [r.repo, r.tracker, r.issue, r.branch]), [['o/lo', 'o/tracker', 5, 'feat/o-tracker-5-issue-5']]);
  assert.match(readFileSync(join(root, 'tracker-labels'), 'utf8'), /repos\/o\/tracker\/issues\/5\/labels -f labels\[\]=cl:session/);
});

test('watcher queue: an outside edit of a trusted author\'s title or body by an account that is not trusted, or unknown, holds the issue; an edit by a trusted one does not', () => {
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, flow: { triggers: { implement: { enabled: false } } }, trustedAuthors: ['me'], providers: { issueMap: { 'o/tracker': { issues: 'github', repo: 'o/lo' } } }, watch: { repos: { 'o/hi': { workMode: 'off' }, 'o/lo': { workMode: 'build', path: join(root, 'lo'), priority: 'low' } } } }));
  const edits = (nodes: object[], renames: object[] = [], more = false) => writeFileSync(join(root, 'edits.json'), JSON.stringify({ data: { repository: { issueOrPullRequest: { userContentEdits: { pageInfo: { hasNextPage: false }, nodes }, timelineItems: { pageInfo: { hasNextPage: more }, nodes: renames } } } } }));
  try {
    const me = { login: 'me' };
    const rewrites: [object[], object[]?, boolean?][] = [[[{ editor: me }, { editor: { login: 'mallory' } }]], [[{ editor: me }, { editor: null }]], [[], [{ actor: me }, { actor: { login: 'mallory' } }]], [[], [{ actor: null }]], [[], [], true]];
    for (const [nodes, renames, more] of rewrites) {
      writeFileSync(join(dir, 'queue.json'), JSON.stringify(['o/tracker#5']));
      edits(nodes, renames, more);
      const { lines, started } = run();
      assert.deepEqual(started, []);
      assert.ok(lines.some((l) => l.startsWith('o/tracker#5: not started: its body is by me')), lines.join('\n'));
    }
    writeFileSync(join(dir, 'queue.json'), JSON.stringify(['o/tracker#5']));
    edits([{ editor: me }], [{ actor: me }]);
    run();
    assert.deepEqual(listRuns().runs.map((r) => [r.tracker, r.issue]), [['o/tracker', 5]]);
  } finally { rmSync(join(root, 'edits.json'), { force: true }); }
});

test('watcher start order: with one slot free, a low repository with nothing in hand starts before a high one with an open pull request, which starts first without it', () => {
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, flow: { triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hi': { workMode: 'build', path: join(root, 'hi'), priority: 'low' }, 'o/lo': { workMode: 'build', path: join(root, 'lo'), priority: 'high' } } } }));
  writeFileSync(join(dir, 'queue.json'), '[]');
  assert.deepEqual(run().started, [['o/lo', 1]]);
  writeFileSync(join(root, 'prs-lo.json'), JSON.stringify([pr(6, 'issue-9')]));
  try {
    built();
    assert.deepEqual(run([], true).started, [['o/hi', 2]]);
  } finally { rmSync(join(root, 'prs-lo.json')); }
});

test('watcher limits: a low repository without a number starts as many issues as the host has room for, and its own maxWorkers holds the second, which the log names', () => {
  const config = (limits: object) => writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 2, session: provider, flow: { triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hi': { workMode: 'off' }, 'o/lo': { workMode: 'build', path: join(root, 'lo'), priority: 'low', ...limits } } } }));
  writeFileSync(join(dir, 'queue.json'), JSON.stringify(['o/lo#3']));
  config({});
  assert.deepEqual(run().started.map(([, n]) => n).sort((a, b) => Number(a) - Number(b)), [1, 3]);
  config({ maxWorkers: 1 });
  const { lines, started } = run();
  assert.deepEqual(started, [['o/lo', 3]]);
  assert.ok(lines.some((l) => l.startsWith('o/lo#1: not picked: it waits for room under repo o/lo maxWorkers 1 (')), lines.join('\n'));
});

test('watcher limits: only a pull request a worker opened counts toward maxOpenPullRequests, not a release or the owner\'s own', () => {
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 2, session: provider, flow: { triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hi': { workMode: 'off' }, 'o/lo': { workMode: 'build', path: join(root, 'lo'), maxWorkers: 3, maxOpenPullRequests: 1 } } } }));
  writeFileSync(join(dir, 'queue.json'), JSON.stringify(['o/lo#3']));
  writeFileSync(join(root, 'prs-lo.json'), JSON.stringify([pr(4, 'release-please--branches--main'), pr(5, 'my-own-change')]));
  try {
    assert.deepEqual(run().started, [['o/lo', 3]]);
    writeFileSync(join(root, 'prs-lo.json'), JSON.stringify([pr(4, 'release-please--branches--main'), pr(5, 'my-own-change'), pr(6, 'issue-9')]));
    built();
    const { lines, started } = run([], true);
    assert.deepEqual(started, []);
    assert.ok(lines.includes('o/lo#3: not picked: it waits for room under repo o/lo maxOpenPullRequests 1 (1 open, 0 starting)'), lines.join('\n'));
  } finally { rmSync(join(root, 'prs-lo.json')); }
});

test('watcher limits: an alert fix skips open limit, so in a low repository at its open limit a critical alert\'s fix starts and a ready issue stays held; it waits while what Dependabot did is unread or its pull request passes, and starts once that fails a required check', () => {
  const config = (alerts: object = {}) => writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 3, session: provider, flow: { triggers: { implement: { enabled: true }, alerts: { enabled: true, ...alerts } } }, watch: { repos: { 'o/hi': { workMode: 'off' }, 'o/lo': { workMode: 'build', path: join(root, 'lo'), priority: 'low', maxWorkers: 3, maxOpenPullRequests: 1 } } } }));
  writeFileSync(join(dir, 'queue.json'), JSON.stringify(['o/lo#3']));
  // Dependabot's pull request #8 for the alert: its check ci, which main requires of the app 15, is in state, and lint and another app's ci fail. The list holds none.
  const bump = (state: string) => writeFileSync(join(root, 'checks-lo.json'), [['ci', state], ['lint', 'FAILURE']].map(([context, s]) => `${JSON.stringify({ context, state: s, createdAt: '2026-12-01T00:00:00Z', targetUrl: '' })}\n`).join('') + `${JSON.stringify({ name: 'ci', status: 'COMPLETED', conclusion: 'FAILURE', startedAt: '2026-12-01T00:00:00Z', completedAt: '2026-12-01T00:01:00Z', detailsUrl: '', checkSuite: { app: { slug: 'other', databaseId: 99 }, workflowRun: null } })}\n`);
  writeFileSync(join(root, 'prs-lo.json'), JSON.stringify([pr(6, 'issue-9'), { ...pr(8, 'dependabot/npm_and_yarn/multi-1'), author: { login: 'app/dependabot' }, headRefOid: '8'.repeat(40), isDraft: false, mergeStateStatus: 'BLOCKED' }]));
  bump('SUCCESS');
  writeFileSync(join(root, 'alerts-lo.json'), `${JSON.stringify({ number: 7, severity: 'critical', ecosystem: 'npm', package: 'lodash', manifest: 'package.json', patched: '4.17.21', createdAt: '2026-12-01T00:00:00Z' })}\n`);
  built();
  try {
    config();
    const gap = run([], true).lines;
    for (const line of ['o/lo security updates setting: not read: HTTP 403', 'o/lo security updates: not read: HTTP 403', 'o/lo dependabot alert #7: fix held: whether Dependabot brings a fix was not read']) assert.ok(gap.includes(line), gap.join('\n'));
    writeFileSync(join(root, 'tool-lo.json'), '{"enabled":true,"paused":false}');
    // The hours the config gives, not the default 2, hold an alert of 5 hours ago.
    writeFileSync(join(root, 'updates-lo.json'), '{"number":7,"dependabotUpdate":null}\n');
    writeFileSync(join(root, 'alerts-lo.json'), readFileSync(join(root, 'alerts-lo.json'), 'utf8').replace('2026-12-01T00:00:00Z', new Date(Date.now() - 5 * 3_600_000).toISOString()));
    config({ waitHours: 6 });
    const early = run([], true).lines;
    assert.ok(early.includes('o/lo dependabot alert #7: fix held: Dependabot has 6 h from the alert to open its own pull request'), early.join('\n'));
    writeFileSync(join(root, 'updates-lo.json'), `${JSON.stringify({ number: 7, dependabotUpdate: { error: null, pullRequest: { number: 8, state: 'OPEN', closedAt: null } } })}\n`);
    const covered = run([], true).lines;
    assert.ok(covered.includes("o/lo dependabot alert #7: fix skipped: Dependabot's open pull request #8 bumps lodash"), covered.join('\n'));
    assert.deepEqual(listRuns().runs.filter((r) => r.issue === null && r.runId !== 'flow-9'), []);
    bump('FAILURE');
    // Outside the trigger's activeHours the fix waits.
    const hour = new Date().getHours(), at = (h: number) => `${String((hour + h) % 24).padStart(2, '0')}:00`;
    config({ activeHours: `${at(2)}-${at(3)}` });
    const waits = run([], true).lines;
    assert.ok(waits.includes(`o/lo dependabot alert #7: fix held: outside activeHours ${at(2)}-${at(3)} of the trigger alerts`), waits.join('\n'));
    // Its fix is critical work, which the second build candidate does not take.
    config();
    const user = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json');
    writeFileSync(user, JSON.stringify({ ...JSON.parse(readFileSync(user, 'utf8')), workerPermissionMode: 'auto', models: { build: [{ agent: 'claude', model: 'opus', effort: 'high' }, { agent: 'antigravity', model: 'gemini-x-high' }] } }));
    writeFileSync(join(dir, 'limits.json'), JSON.stringify({ claude: '2099-12-03T14:00:00.000Z' }));
    const limited = run([], true).lines;
    assert.ok(limited.some((l) => l.startsWith('o/lo dependabot alert #7: fix held: no agent starts: claude at its usage limit')), limited.join('\n'));
    rmSync(join(dir, 'limits.json'));
    config();
    const { lines, started } = run([], true);
    assert.deepEqual(started, []);
    assert.deepEqual(listRuns().runs.filter((r) => r.issue === null && r.runId !== 'flow-9').map((r) => [r.branch, alertsOf(r).alerts]), [['cedarloom/dependabot-7', ['o/lo dependabot-7-fix']]]);
    assert.ok(lines.some((l) => l.endsWith("started for #7 on cedarloom/dependabot-7, as Dependabot's pull request #8 fails ci")), lines.join('\n'));
    assert.ok(lines.includes('o/lo#3: not picked: it waits for room under repo o/lo maxOpenPullRequests 1 (1 open, 1 starting), behind o/lo dependabot alert #7'), lines.join('\n'));
  } finally { for (const f of [...['prs-lo.json', 'alerts-lo.json', 'tool-lo.json', 'updates-lo.json', 'checks-lo.json'].map((name) => join(root, name)), join(dir, 'alerts.json'), join(dir, 'limits.json')]) rmSync(f, { force: true }); }
});

test('watcher queue: the poll that ends a model server\'s job reads the queue, though the last read was a moment ago', () => {
  const gpu = installSessionProvider("console.log(JSON.stringify(process.argv[2] === 'status' ? { state: 'up', model: 'm' } : { stopped: true }));", { id: 'gpu-ext', provider: 'vllm', capability: 'model' });
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, modelServers: { gpu }, flow: { triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hi': { workMode: 'off' }, 'o/lo': { workMode: 'build', path: join(root, 'lo') } } } }));
  const servers = join(root, 'state', 'cedarloom', 'model');
  mkdirSync(servers, { recursive: true });
  writeFileSync(join(servers, 'servers.json'), JSON.stringify([{ id: 'gpu', ref: gpu }]));
  writeFileSync(join(dir, 'queue.json'), JSON.stringify(['o/lo#3']));
  const read = memory();
  read.issuesRead.set('queue', Date.now());
  const { started } = run([{ job: 'ended', sessionProvider: provider, repo: 'o/x', pr: 5, followUp: true, branch: 'feat/5-x', started: new Date().toISOString(), agent: 'opencode', model: 'gpu/m' }], false, read);
  assert.deepEqual(started, [['o/lo', 3]]);
});

test('watcher ready comment: an issue whose body fails the ready check waits with one comment per body version, none again after a restart', () => {
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, flow: { default: 'builtin/implement-review', triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hi': { workMode: 'build', path: join(root, 'hi') }, 'o/lo': { workMode: 'off' } } } }));
  writeFileSync(join(dir, 'queue.json'), '[]');
  const body = (text: string) => writeFileSync(join(root, 'issues-hi.json'), `[${issue(2, ['cl:risk:high'], '2026-11-01T00:00:00Z', text)}]`);
  const comments = join(root, 'comments');
  body('**Size:** XL\n');
  try {
    // Each run starts with an empty memory, as a restarted watcher does.
    const { lines, started } = run();
    assert.deepEqual(started, []);
    assert.ok(lines.includes('o/hi#2: not picked: its body fails the ready check: size: XL, not S, M or L; done: 0 items, not 1 to 6'), lines.join('\n'));
    run();
    const posts = () => readFileSync(comments, 'utf8').split('issue comment 2 -R o/hi --body-file -\n').slice(1);
    assert.equal(posts().length, 1);
    assert.ok(posts()[0]!.includes('```text\nsize: XL, not S, M or L\ndone: 0 items, not 1 to 6\n```'), posts()[0]);
    body('**Size:** M\n');
    run();
    run();
    assert.equal(posts().length, 2);
    assert.ok(posts()[1]!.includes('```text\ndone: 0 items, not 1 to 6\n```'), posts()[1]);
  } finally { rmSync(join(root, 'issues-hi.json')); rmSync(comments, { force: true }); }
});

test('watcher critical issue: a ready issue labelled critical waits alone while the first build candidate is at its usage limit, and one of another risk takes the one slot on the next candidate', async () => {
  const config = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json');
  writeFileSync(config, JSON.stringify({ maxWorkers: 1, session: provider, workerPermissionMode: 'auto', models: { build: [{ agent: 'claude', model: 'opus', effort: 'high' }, { agent: 'antigravity', model: 'gemini-x-high' }] }, flow: { select: [{ when: {}, template: 'build-first' }], triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hi': { workMode: 'build', path: join(root, 'hi'), priority: 'high' }, 'o/lo': { workMode: 'off' } } } }));
  writeFileSync(join(dir, 'queue.json'), '[]');
  writeFileSync(join(dir, 'limits.json'), JSON.stringify({ claude: '2099-12-03T14:00:00.000Z' }));
  // #2, the older, is critical by the higher of its two labels, whatever its text says; #3's text alone says critical.
  writeFileSync(join(root, 'issues-hi.json'), `[${issue(2, ['cl:risk:critical', 'cl:risk:medium'], '2026-11-01T00:00:00Z', `${SPEC}\nRisk: medium\n`)},${issue(3, ['cl:risk:high'], '2026-11-02T00:00:00Z', `${SPEC}\nRisk: critical\n`)}]`);
  try {
    run();
    assert.deepEqual(await buildAgents(), [[3, 'antigravity']]);
  } finally { rmSync(join(root, 'issues-hi.json')); rmSync(join(dir, 'limits.json')); }
});

test('watcher critical issue: while the first build candidate is at its usage limit, a critical issue starts on the next one only where the bench shows it within the margin', async () => {
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, workerPermissionMode: 'auto', models: { build: [{ agent: 'claude', model: 'opus', effort: 'high' }, { agent: 'antigravity', model: 'gemini-x-high' }] }, flow: { select: [{ when: {}, template: 'build-first' }], triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hi': { workMode: 'build', path: join(root, 'hi'), priority: 'high' }, 'o/lo': { workMode: 'off' } } } }));
  writeFileSync(join(dir, 'queue.json'), '[]');
  writeFileSync(join(dir, 'limits.json'), JSON.stringify({ claude: '2099-12-03T14:00:00.000Z' }));
  writeFileSync(join(root, 'issues-hi.json'), `[${issue(2, ['cl:risk:critical'], '2026-11-01T00:00:00Z')}]`);
  // Two runs of each configuration on 6 tasks, task i solved claude[i] and antigravity[i] times, Antigravity's under variant, and a
  // line whose repo is no string.
  const bench = (claude: number[], antigravity: number[], variant: string | string[] = 'full') => writeFileSync(join(root, 'state', 'cedarloom', 'bench.jsonl'), Array.from({ length: 6 }, (_, i) => ([[{ agent: 'claude', model: 'opus', effort: 'high', variant: 'full' }, claude], [{ agent: 'antigravity', model: 'gemini-x-high', variant }, antigravity]] as const).flatMap(([configuration, solved]) => [0, 1].map((r) => JSON.stringify({ at: '2026-12-02T00:00:00.000Z', suite: 'core', task: `t${i}`, configuration, solved: r < solved[i]!, error: null, tokens: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } })))).flat().join('\n') + `\n${JSON.stringify({ at: 'x', repo: 5, suite: 'core', task: 't0', configuration: {}, solved: true, error: null })}\n`);
  try {
    // Antigravity ahead only in runs whose variant is no text, which count for nothing.
    bench([0, 0, 0, 0, 0, 0], [2, 2, 2, 2, 2, 2], ['full']);
    run();
    assert.deepEqual(await buildAgents(), []);
    // Antigravity 0.5 behind on five tasks, then ahead by 1 on each: its bound starts at 1 - 3/6 = 0.5.
    bench([2, 2, 2, 2, 2, 2], [1, 1, 1, 1, 1, 2]);
    run();
    assert.deepEqual(await buildAgents(), []);
    bench([0, 0, 0, 0, 0, 0], [2, 2, 2, 2, 2, 2]);
    // A retry of it waits for the first candidate alone, whatever the bench shows.
    writeFileSync(join(root, 'comments-hi-2.json'), `${JSON.stringify({ author: 'me', body: 'CedarLoom retries this issue once: its CedarLoom worker stalled without a pull request.\n\n<!-- cedarloom: agent -->' })}\n`);
    run();
    assert.deepEqual(await buildAgents(), []);
    rmSync(join(root, 'comments-hi-2.json'));
    run();
    assert.deepEqual(await buildAgents(), [[2, 'antigravity']]);
  } finally { for (const f of [join(root, 'issues-hi.json'), join(dir, 'limits.json'), join(root, 'state', 'cedarloom', 'bench.jsonl'), join(root, 'comments-hi-2.json')]) rmSync(f, { force: true }); }
});

test('watcher critical issue: a critical issue starts on the first build candidate that can run in workerPermissionMode', async () => {
  const config = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json');
  writeFileSync(config, JSON.stringify({ maxWorkers: 1, session: provider, workerPermissionMode: 'acceptEdits', models: { build: [{ agent: 'antigravity', model: 'gemini-x-high' }, { agent: 'claude', model: 'opus', effort: 'high' }] }, flow: { select: [{ when: {}, template: 'build-first' }], triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hi': { workMode: 'build', path: join(root, 'hi'), priority: 'high' }, 'o/lo': { workMode: 'off' } } } }));
  writeFileSync(join(dir, 'queue.json'), '[]');
  writeFileSync(join(root, 'issues-hi.json'), `[${issue(2, ['cl:risk:critical'], '2026-11-01T00:00:00Z')}]`);
  try {
    run();
    assert.deepEqual(await buildAgents(), [[2, 'claude']]);
  } finally { rmSync(join(root, 'issues-hi.json')); }
});

test('watcher retry: an issue with the watcher\'s retry comment waits alone for the first build candidate at its usage limit, and one without it takes the one slot on the next', async () => {
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, workerPermissionMode: 'auto', models: { build: [{ agent: 'claude', model: 'opus', effort: 'high' }, { agent: 'antigravity', model: 'gemini-x-high' }] }, flow: { select: [{ when: {}, template: 'build-first' }], triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hi': { workMode: 'build', path: join(root, 'hi'), priority: 'high' }, 'o/lo': { workMode: 'off' } } } }));
  writeFileSync(join(dir, 'queue.json'), '[]');
  writeFileSync(join(dir, 'limits.json'), JSON.stringify({ claude: '2099-12-03T14:00:00.000Z' }));
  writeFileSync(join(root, 'issues-hi.json'), `[${issue(2, ['cl:risk:high'], '2026-11-01T00:00:00Z')},${issue(3, ['cl:risk:high'], '2026-11-02T00:00:00Z')}]`);
  writeFileSync(join(root, 'comments-hi-2.json'), `${JSON.stringify({ author: 'me', body: 'CedarLoom retries this issue once: its CedarLoom worker stalled without a pull request.\n\n<!-- cedarloom: agent -->' })}\n`);
  try {
    run();
    assert.deepEqual(await buildAgents(), [[3, 'antigravity']]);
  } finally { for (const f of ['issues-hi.json', 'comments-hi-2.json']) rmSync(join(root, f)); rmSync(join(dir, 'limits.json')); }
});

test('watcher: an issue whose class or whole models.build lost every candidate to the loader\'s skip waits alone, with its reason, and holds no kaizen run', () => {
  const config = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json');
  const skipped = [{ agent: 'opencode', model: 'colab/Qwen/Qwen3.8-27B-FP8' }];
  writeFileSync(join(dir, 'queue.json'), '[]');
  writeFileSync(join(root, 'issues-hi.json'), `[${issue(2, [], '2026-11-01T00:00:00Z', '**Goal:** A thing works.\n\n**Done when:**\n- It works. Check: `true`\n\n**Size:** S\n\n**Risk:** high (a test)\n')}]`);
  // The third has an override that names no build model, so its build list stays the emptied one.
  for (const [build, texts] of [[{ high: skipped }], [skipped], [skipped, ['effort:review:max']]]) {
    writeFileSync(join(dir, 'overrides.json'), JSON.stringify(texts ? { 'o/hi#2': { from: 'cli', at: new Date().toISOString(), texts } } : {}));
    writeFileSync(config, JSON.stringify({ maxWorkers: 1, session: provider, models: { build }, features: { judge: true }, kaizen: { auto: { tokensPerWeek: 1 } }, flow: { triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hi': { workMode: 'build', path: join(root, 'hi') }, 'o/lo': { workMode: 'off' } } } }));
    const { lines, started } = run();
    assert.deepEqual(started, []);
    assert.ok(lines.includes('o/hi#2: not picked: models.build names no candidate for high work'), lines.join('\n'));
    assert.deepEqual(lines.filter((l) => l.includes('a start waits')), []);
  }
  for (const f of [join(root, 'issues-hi.json'), join(dir, 'overrides.json')]) rmSync(f);
});

test('watcher: with one slot free, an older issue whose class lost every build candidate leaves the slot to a newer issue of another class', () => {
  writeFileSync(join(dir, 'queue.json'), '[]');
  writeFileSync(join(root, 'issues-hi.json'), `[${issue(2, ['cl:risk:medium'], '2026-11-01T00:00:00Z')},${issue(3, ['cl:risk:high'], '2026-11-02T00:00:00Z')}]`);
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, models: { build: { medium: [{ agent: 'opencode', model: 'colab/Qwen/Qwen3.8-27B-FP8' }], high: [{ agent: 'claude', model: 'sonnet', effort: 'medium' }] } }, flow: { triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hi': { workMode: 'build', path: join(root, 'hi') }, 'o/lo': { workMode: 'off' } } } }));
  try {
    const { lines, started } = run();
    assert.deepEqual(started, [['o/hi', 3]]);
    assert.ok(lines.includes('o/hi#2: not picked: models.build names no candidate for medium work'), lines.join('\n'));
  } finally { rmSync(join(root, 'issues-hi.json')); }
});

test('watcher: an issue with an emptied build list and an override that names no build model holds no kaizen run while its repository is at a limit of its own', () => {
  writeFileSync(join(dir, 'queue.json'), '[]');
  writeFileSync(join(dir, 'overrides.json'), JSON.stringify({ 'o/lo#1': { from: 'cli', at: new Date().toISOString(), texts: ['effort:review:max'] } }));
  writeFileSync(join(root, 'prs-lo.json'), JSON.stringify([pr(6, 'issue-9')]));
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, models: { build: [{ agent: 'opencode', model: 'colab/Qwen/Qwen3.8-27B-FP8' }] }, features: { judge: true }, kaizen: { auto: { tokensPerWeek: 1 } }, flow: { triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hi': { workMode: 'off' }, 'o/lo': { workMode: 'build', path: join(root, 'lo'), maxOpenPullRequests: 1 } } } }));
  try {
    built();
    const { lines, started } = run([], true);
    assert.deepEqual(started, []);
    assert.ok(lines.includes('o/lo#1: not picked: it waits for room under repo o/lo maxOpenPullRequests 1 (1 open, 0 starting)'), lines.join('\n'));
    assert.deepEqual(lines.filter((l) => l.includes('a start waits')), []);
  } finally { for (const f of [join(root, 'prs-lo.json'), join(dir, 'overrides.json')]) rmSync(f); }
});

test('watcher new steps: the runs a round begins get their first workers once advanced, no more than the room allows, and no held step is taken twice', async () => {
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 2, session: provider, flow: { select: [{ when: {}, template: 'build-first' }], triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hi': { workMode: 'build', path: join(root, 'hi'), priority: 'high' }, 'o/lo': { workMode: 'off' } } } }));
  writeFileSync(join(dir, 'queue.json'), '[]');
  writeFileSync(join(root, 'issues-hi.json'), `[${[2, 3, 4].map((n) => issue(n, ['cl:risk:high'], `2026-11-0${n}T00:00:00Z`)).join(',')}]`);
  rmSync(join(dir, 'runs'), { recursive: true, force: true });
  writeFileSync(join(dir, 'jobs.json'), '[]');
  const jobs = () => (JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')) as Job[]).map((j) => [j.repo, j.issue]);
  const log = console.log;
  console.log = () => {};
  logAt('info');
  try {
    const round = cycle(memory());
    assert.deepEqual(jobs(), []);
    for (const r of listRuns().runs) await advanceFlowRun(r.runId);
    round.startNewSteps();
    assert.deepEqual(jobs().sort((a, b) => Number(a[1]) - Number(b[1])), [['o/hi', 2], ['o/hi', 3]]);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'order.json'), 'utf8')).map((r: { class: string }) => r.class).filter((c: string) => c === 'flow'), ['flow', 'flow']);
    round.startNewSteps();
    assert.equal(jobs().length, 2);
  } finally { console.log = log; rmSync(join(root, 'issues-hi.json')); }
});

test('watcher new steps: a run whose pull request opened as it advanced holds its slot no more, so its next step takes the one worker', async () => {
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, flow: { select: [{ when: {}, template: 'build-first' }], triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hi': { workMode: 'build', path: join(root, 'hi') }, 'o/lo': { workMode: 'off' } } } }));
  writeFileSync(join(dir, 'queue.json'), '[]');
  writeFileSync(join(root, 'issues-hi.json'), `[${issue(2, ['cl:risk:high'], '2026-11-02T00:00:00Z')}]`);
  rmSync(join(dir, 'runs'), { recursive: true, force: true });
  writeFileSync(join(dir, 'jobs.json'), '[]');
  const log = console.log;
  console.log = () => {};
  logAt('info');
  try {
    const round = cycle(memory());
    const { runId } = listRuns().runs[0]!;
    await advanceFlowRun(runId);
    appendEvent(runId, { event: 'pr.pushed', pr: 6, headSha: 'e'.repeat(40) });
    round.startNewSteps();
    assert.deepEqual((JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')) as Job[]).map((j) => j.issue), [2]);
  } finally { console.log = log; rmSync(join(root, 'issues-hi.json')); }
});

test('watcher new steps: a take that lands after the poll marked its jobs holds the run\'s new step', async () => {
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 2, session: provider, flow: { select: [{ when: {}, template: 'build-first' }], triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hi': { workMode: 'build', path: join(root, 'hi') }, 'o/lo': { workMode: 'off' } } } }));
  writeFileSync(join(dir, 'queue.json'), '[]');
  writeFileSync(join(root, 'issues-hi.json'), `[${issue(2, ['cl:risk:high'], '2026-11-02T00:00:00Z')}]`);
  rmSync(join(dir, 'runs'), { recursive: true, force: true });
  writeFileSync(join(dir, 'jobs.json'), '[]');
  const log = console.log;
  console.log = () => {};
  logAt('info');
  try {
    const round = cycle(memory());
    const { runId, branch } = listRuns().runs[0]!;
    await advanceFlowRun(runId);
    // The worker of another branch of the run, which the owner takes.
    writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'beside', sessionProvider: provider, repo: 'o/hi', issue: 2, branch, started: new Date().toISOString(), agent: 'claude', flow: { run: runId, step: 'beside', occurrence: 1, kind: 'build' } }]));
    const { generation } = acquireClaim('beside.take', { holder: 'owner', taskKeys: ['o/hi#2'], repo: 'o/hi', issue: 2, branch: branch!, jobId: 'beside' });
    appendEvent('beside.take', { event: 'claim.taken', generation });
    round.startNewSteps();
    assert.deepEqual((JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')) as Job[]).map((j) => [j.job, typeof j.takenAt]), [['beside', 'string']]);
  } finally { console.log = log; rmSync(join(root, 'issues-hi.json')); }
});

test('watcher ready read: a repository whose pull request left the open list has its ready issues read in that round, another not before they are due', () => {
  writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 4, session: provider, flow: { triggers: { implement: { enabled: true } } }, watch: { repos: { 'o/hi': { workMode: 'build', path: join(root, 'hi') }, 'o/lo': { workMode: 'build', path: join(root, 'lo') } } } }));
  writeFileSync(join(dir, 'queue.json'), '[]');
  writeFileSync(join(root, 'prs-lo.json'), JSON.stringify([pr(6, 'issue-9')]));
  const mem = memory();
  const readNow = () => {
    writeFileSync(join(dir, 'ready.json'), '{}');
    run([], false, mem);
    return Object.keys(JSON.parse(readFileSync(join(dir, 'ready.json'), 'utf8')));
  };
  try {
    assert.deepEqual(readNow().sort(), ['o/hi', 'o/lo']);
    assert.deepEqual(readNow(), []);
    rmSync(join(root, 'prs-lo.json'));
    assert.deepEqual(readNow(), ['o/lo']);
    assert.deepEqual(readNow(), []);
  } finally { rmSync(join(root, 'prs-lo.json'), { force: true }); }
});
