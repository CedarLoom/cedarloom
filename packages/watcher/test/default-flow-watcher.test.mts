import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { gitAt, initRepo } from '../../shared/test/git-repo.mts';
import { SPEC } from '../../shared/test/spec.mts';
import { memory } from './poll-memory.mts';
import { UNEDITED } from './unedited.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'default-flow-watcher-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data') });

// o/a, a clone whose origin names it, with ready issues #2 and #4, which me marked ready with admin access; no pull request, alert or
// blocker. gh logs each call to gh.log.
const clone = join(root, 'a');
mkdirSync(clone);
initRepo(clone)('remote', 'add', 'origin', 'https://github.com/o/a.git');
const provider = installSessionProvider(`const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false, worktree: true })); process.exit(0); }
console.log(JSON.stringify(args[0] === 'start' ? { job: 'job-' + args[args.indexOf('--branch') + 1].split('-').pop() } : args[0] === 'status' ? { job: args[1], status: 'running', result: null } : { job: args[1], stopped: true }));
`);
const bin = join(root, 'bin');
mkdirSync(bin);
const head = '{"target":{"oid":"' + 'd'.repeat(40) + '","statusCheckRollup":{"state":"SUCCESS"},"history":{"nodes":[{"oid":"' + 'd'.repeat(40) + '","author":{"email":"me@example.com"}}]}}}';
const calls = join(root, 'gh.log');
// While these files are there, issue 4 has no risk label and a body without the ready form.
const unclassed = join(root, 'unclassed'), thin = join(root, 'thin');
// While this file is there, the open issue 2 blocks issue 4.
const blocked = join(root, 'blocked');
// While the file closer-n=<number> is there, it is the answer on the pull requests that close that issue.
const closer = join(root, 'closer-');
// The open pull requests, none without the file.
const pulls = join(root, 'pulls');
writeFileSync(join(bin, 'gh'), `#!/bin/sh
input=$(cat)
echo "$*" >> '${calls}'
[ "$1 $2" = 'issue comment' ] && echo "$input" >> '${calls}'
risk4=',{"name":"cl:risk:high"}'
[ -e '${unclassed}' ] && risk4=''
body4='${JSON.stringify(SPEC)}'
[ -e '${thin}' ] && body4='"Goal: add it."'
case "$*" in
  *userContentEdits*) echo '${UNEDITED}' ;;
  "api user --jq .login") echo me ;;
  "label list"*) echo '[]' ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head}}}}' ;;
  *"files(first: 100)"*) echo '{"data":{"repository":{}}}' ;;
  *'issue(number: $n)'*) for last; do :; done; if [ -e '${closer}'"$last" ]; then cat '${closer}'"$last"; else echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}'; fi ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${head.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "issue list -R o/a --label cl:ready-for-agent "*) printf '%s\\n' '[{"number":2,"title":"Issue 2","labels":[{"name":"cl:batch:x"},{"name":"cl:risk:high"}],"createdAt":"2026-11-01T00:00:00Z","updatedAt":"2026-12-09T00:00:00Z","body":${JSON.stringify(SPEC)}},{"number":4,"title":"Issue 4","labels":[{"name":"cl:batch:x"}'"$risk4"'],"createdAt":"2026-11-02T00:00:00Z","updatedAt":"2026-12-09T00:00:00Z","body":'"$body4"'}]' ;;
  "issue list -R o/a"*) echo '[]' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *timeline*) echo '{"event":"labeled","label":"cl:ready-for-agent","actor":"me","at":"2026-12-01T00:00:00Z"}' ;;
  *--slurp*) echo '[[]]' ;;
  *matching-refs*) echo '[]' ;;
  *issues/4/dependencies/*) if [ -e '${blocked}' ]; then printf 'HTTP/2.0 200 OK\\n\\n1\\n{"number":2,"state":"OPEN","repo":"o/a"}\\n'; fi ;;
  *"/comments --jq"* | *"/comments --paginate"* | */dependencies/*) ;;
  "api repos/o/a/issues/2 "*) echo '{"number":2,"title":"Issue 2","state":"OPEN","labels":[{"name":"cl:ready-for-agent"},{"name":"cl:risk:high"}],"repo":"o/a","pullRequest":false,"author":"me","association":"OWNER","body":"Body 2","at":"2026-12-01T00:00:00Z","url":"https://github.com/o/a/issues/2"}' ;;
  "api repos/o/a/issues/4 "*) echo '{"number":4,"title":"Issue 4","state":"OPEN","labels":[{"name":"cl:ready-for-agent"}'"$risk4"'],"repo":"o/a","pullRequest":false,"author":"me","association":"OWNER","body":"Body 4","at":"2026-12-01T00:00:00Z","url":"https://github.com/o/a/issues/4"}' ;;
  "api repos/o/a/issues/5 "*) echo '{"number":5,"title":"Issue 5","state":"OPEN","labels":[],"repo":"o/a","pullRequest":false,"author":"x","association":"NONE","body":"Body 5","at":"2026-12-01T00:00:00Z","url":"https://github.com/o/a/issues/5"}' ;;
  "api repos/o/a/issues/9 "*) echo '{"number":9,"title":"Part 9","state":"OPEN","labels":[{"name":"cl:deferred"}],"repo":"o/a","pullRequest":false,"author":"me","association":"OWNER","body":"Body 9","at":"2099-01-01T00:00:00Z","url":"https://github.com/o/a/issues/9"}' ;;
  "api repos/o/a/issues/8 "*) echo 'HTTP 404: Not Found' >&2; exit 1 ;;
  "api repos/o/a/issues/6 "*) echo '{"number":6,"title":"Part 6","state":"OPEN","labels":[],"repo":"o/a","pullRequest":false,"author":"me","association":"OWNER","body":"Body 6","at":"2099-01-01T00:00:00Z","url":"https://github.com/o/a/issues/6"}' ;;
  "pr list"*) if [ -e '${pulls}' ]; then cat '${pulls}'; else echo '[]'; fi ;;
  *) ;;
esac
`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });

const { cycle } = await import('../src/poll/cycle.mts');
const { logAt } = await import('../src/common.mts');
const { openFlowRuns, stopFlowRun } = await import('../src/flow-runner.mts');
const { gitProgram } = await import('@cedarloom/shared/git');
const { appendEvent, readArtifact, recordArtifact } = await import('@cedarloom/flow/journal');
const { resolveConfig } = await import('@cedarloom/config/config');
const { startFlowRun } = await import('../src/flow-runner.mts');
const { batchCommand } = await import('../src/batch-command.mts');
const { flowEnded } = await import('../src/issues.mts');
const { reduceRun, readJournal } = await import('@cedarloom/flow/journal');
// The log lines of one cycle with no job running, and the issues it started a flow run for.
const run = async () => {
  writeFileSync(join(dir, 'jobs.json'), '[]');
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: unknown) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  logAt('info');
  try { await cycle(memory()); } finally { console.log = log; }
  return { lines, started: lines.flatMap((l) => /^o\/a#(\d+): flow run \S+ of \S+ (?:started on|continues) /.exec(l)?.[1] ?? []).map(Number) };
};

// Runs fn while the clone's origin, an SSH alias that names o/a, reaches a repository of one commit here through a fake ssh.
const origin = join(root, 'a-origin');
mkdirSync(origin);
initRepo(origin);
writeFileSync(join(bin, 'fake-ssh'), `#!/bin/sh\nexec '${gitProgram()!}' upload-pack '${origin}'\n`, { mode: 0o755 });
const withOrigin = async (fn: () => void | Promise<void>) => {
  Object.assign(process.env, { GIT_SSH_COMMAND: join(bin, 'fake-ssh'), GIT_SSH_VARIANT: 'simple' });
  gitAt(clone)('remote', 'set-url', 'origin', 'ghalias:o/a.git');
  try { await fn(); } finally {
    delete process.env['GIT_SSH_COMMAND'];
    delete process.env['GIT_SSH_VARIANT'];
    gitAt(clone)('remote', 'set-url', 'origin', 'https://github.com/o/a.git');
  }
};

// The user config: o/a watched in its clone, on the provider above, with the implement trigger on unless build is false, recheckShare 0.4 and the limits given.
const configure = (limits: { host: object; repo: object }, build = true, flow = {}) => writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ ...limits.host, session: provider, sandbox: 'none', watch: { repos: { 'o/a': { workMode: 'build', path: clone, ...limits.repo } } }, flow: { triggers: { implement: { enabled: build } }, recheckShare: 0.4, ...flow } }));
// The issues of the open flow runs.
const runIssues = () => openFlowRuns().map((r) => r.issue).sort((a, b) => a! - b!);
const stopAll = () => { for (const r of openFlowRuns()) stopFlowRun(r.runId); };

test('ready issue starts plain: a ready issue that flow.select leaves to flow.default starts a flow run of builtin/implement, which records the review config of the repository\'s default branch', () => withOrigin(async () => {
  configure({ host: { maxWorkers: 1 }, repo: {} });
  writeFileSync(calls, '');
  assert.deepEqual((await run()).started, [2]);
  const runs = openFlowRuns().filter((r) => r.issue === 2);
  assert.deepEqual(runs.map((r) => [r.repo, r.issue, r.template, r.risk, r.branch, r.taskKeys]), [['o/a', 2, 'builtin/implement', 'high', 'feat/2-issue-2', ['o/a#2']]]);
  assert.ok(readFileSync(calls, 'utf8').split('\n').includes('api -X POST repos/o/a/issues/2/labels -f labels[]=cl:session'));
  // The run keeps the review config the default branch's config gave at its start, which its review steps judge freshness by.
  const start = runs[0]!.artifacts.find((a) => a.name === 'start.json');
  assert.equal(JSON.parse(readArtifact(runs[0]!.runId, start!.id).toString('utf8')).review.recheckShare, 0.4);
  stopAll();
}));

test('ready issue of a flow with an owner gate: without a sandbox it starts no run, keeps its ready label and says why', () => withOrigin(async () => {
  configure({ host: { maxWorkers: 1 }, repo: {} }, true, { select: [{ when: {}, template: 'builtin/shape' }] });
  writeFileSync(calls, '');
  const { started, lines } = await run();
  assert.deepEqual([started, openFlowRuns().length], [[], 0]);
  assert.ok(lines.some((l) => l.startsWith('o/a#2: not started: flow builtin/shape has the owner gate approve')), lines.join('\n'));
  assert.doesNotMatch(readFileSync(calls, 'utf8'), /issues\/2\/labels/);
}));

test('batch run: with flow.batch on, ready issues of one cl:batch label start one flow run of the batch flow, which claims each, and with it off each starts alone', () => withOrigin(async () => {
  configure({ host: { maxWorkers: 2 }, repo: {} }, true, { batch: { enabled: true, flow: 'builtin/implement-review' } });
  writeFileSync(calls, '');
  assert.deepEqual((await run()).started, [2]);
  const batch = openFlowRuns()[0]!;
  assert.deepEqual([openFlowRuns().length, batch.issue, batch.template, batch.batch, batch.taskKeys, batch.risk], [1, 2, 'builtin/implement-review', { issues: [4], hardFiles: 100 }, ['o/a#2', 'o/a#4'], 'high']);
  const sent = readFileSync(calls, 'utf8').split('\n');
  assert.ok(sent.includes('api -X POST repos/o/a/issues/2/labels -f labels[]=cl:session') && sent.includes('api -X POST repos/o/a/issues/4/labels -f labels[]=cl:session'));
  assert.deepEqual(JSON.parse(readArtifact(batch.runId, batch.artifacts.find((a) => a.name === 'batch-issues.json')!.id).toString('utf8')).map((i: { number: number }) => i.number), [4]);
  stopAll();
  configure({ host: { maxWorkers: 2 }, repo: {} });
  assert.deepEqual((await run()).started, [2, 4]);
  assert.deepEqual(openFlowRuns().map((r) => r.batch), [null, null]);
  stopAll();
}));

test('batch run: a ready issue without a risk label starts alone first, for its triage, and joins no batch before it has a class', () => withOrigin(async () => {
  configure({ host: { maxWorkers: 2 }, repo: {} }, true, { batch: { enabled: true } });
  writeFileSync(unclassed, '');
  try {
    assert.deepEqual((await run()).started, [2, 4]);
    assert.deepEqual(openFlowRuns().map((r) => [r.issue, r.batch, r.risk]).sort((a, b) => String(a).localeCompare(String(b))), [[2, null, 'high'], [4, null, null]]);
  } finally { rmSync(unclassed); }
  stopAll();
}));

test('batch run: a ready issue with a risk label but without the ready form starts alone where only its own flow triages, and joins no batch', () => withOrigin(async () => {
  configure({ host: { maxWorkers: 2 }, repo: {} }, true, { batch: { enabled: true, flow: 'builtin/shape' } });
  writeFileSync(thin, '');
  try {
    assert.deepEqual((await run()).started, [2, 4]);
    assert.deepEqual(openFlowRuns().map((r) => [r.issue, r.batch, r.template]).sort((a, b) => String(a).localeCompare(String(b))), [[2, null, 'builtin/implement'], [4, null, 'builtin/implement']]);
  } finally { rmSync(thin); }
  stopAll();
}));

test('ready issue with an open pull request: one of the repository that closes it holds its start and keeps it out of a batch, one of a fork or on its own branch does not', () => withOrigin(async () => {
  const closedBy = (n: number, headRefName: string, isCrossRepository: boolean) => writeFileSync(`${closer}n=${n}`, JSON.stringify({ data: { repository: { issue: { state: 'OPEN', labels: { nodes: [] }, closedByPullRequestsReferences: { nodes: [{ number: 7, state: 'OPEN', headRefName, headRefOid: 'e'.repeat(40), isCrossRepository }] } } } } }));
  configure({ host: { maxWorkers: 2 }, repo: {} });
  try {
    closedBy(2, 'by-hand', false);
    const { started, lines } = await run();
    assert.deepEqual(started, [4]);
    assert.ok(lines.some((l) => l.startsWith('o/a#2: not started: an open pull request closes it')), lines.join('\n'));
    stopAll();
    for (const [branch, fork] of [['by-hand', true], ['feat/2-issue-2', false]] as const) {
      closedBy(2, branch, fork);
      assert.deepEqual((await run()).started, [2, 4], branch);
      stopAll();
    }
    // Held once, it leaves its room to the next issue while that pull request is open.
    closedBy(2, 'by-hand', false);
    configure({ host: { maxWorkers: 1 }, repo: {} });
    writeFileSync(pulls, JSON.stringify([{ number: 7, url: 'https://github.com/o/a/pull/7', title: 'x', author: { login: 'me' }, headRefName: 'by-hand', headRefOid: 'e'.repeat(40), baseRefName: 'main', isDraft: true, isCrossRepository: false, labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [], createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', files: [], changedFiles: 0 }]));
    await run();
    stopAll();
    assert.deepEqual((await run()).started, [4]);
    stopAll();
    rmSync(pulls);
    rmSync(`${closer}n=2`);
    closedBy(4, 'by-hand', false);
    configure({ host: { maxWorkers: 2 }, repo: {} }, true, { batch: { enabled: true, flow: 'builtin/implement-review' } });
    assert.deepEqual((await run()).started, [2]);
    assert.deepEqual(openFlowRuns().map((r) => [r.issue, r.batch]), [[2, null]]);
  } finally { for (const n of [2, 4]) rmSync(`${closer}n=${n}`, { force: true }); rmSync(pulls, { force: true }); }
  stopAll();
}));

// The list of the groups, the one batch command that gives the planned ones.
const listed = () => {
  const result = batchCommand(['list']);
  assert.ok('planned' in result);
  return result;
};

test('batch hand: a group started by hand needs flow.batch on, shows with what the last read planned until the next read finds none, ends when its batch starts, and drops by its issue', () => withOrigin(async () => {
  configure({ host: { maxWorkers: 2 }, repo: {} });
  assert.throws(() => batchCommand(['start', 'o/a#2', 'o/a#4']), /flow\.batch\.enabled is off/);
  configure({ host: { maxWorkers: 2 }, repo: {} }, true, { batch: { enabled: true } });
  assert.deepEqual(batchCommand(['start', 'o/a#2', 'o/a#4']).hand, [['o/a#2', 'o/a#4']]);
  assert.throws(() => batchCommand(['start', 'o/a#4', 'o/a#9']), /o\/a#4 is in a group started by hand already/);
  assert.throws(() => batchCommand(['start', 'o/a#1', 'o/b#2']), /one repository/);
  assert.deepEqual(batchCommand(['drop', 'o/a#4']).hand, []);
  assert.throws(() => batchCommand(['drop', 'o/a#4']), /in no group started by hand/);
  batchCommand(['start', 'o/a#2', 'o/a#4']);
  assert.deepEqual((await run()).started, [2]);
  const { planned, hand } = listed();
  assert.deepEqual(planned.map((p) => [p.repo, p.batches.map((b) => [b.issues, b.by.split(' ')[0]])]), [['o/a', [[[2, 4], 'hand']]]]);
  assert.deepEqual([hand, openFlowRuns().map((r) => r.batch?.issues)], [[], [[4]]]);
  await run();
  assert.deepEqual(listed().planned, []);
  stopAll();
}));

test('batch end: a batch run that ends failed gives each of its issues to the owner and drops each claim, a done one only the claims', () => {
  const ended = (outcome: 'failed' | 'done') => {
    const runId = `flow-${Date.now()}-${(++shaped).toString(16).padStart(8, '0')}`;
    appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'high', issue: 2, pr: null, branch: 'feat/2-issue-2', taskKeys: ['o/a#2', 'o/a#4'], batch: { issues: [4], hardFiles: 100 } });
    appendEvent(runId, { event: 'run.ended', outcome });
    writeFileSync(calls, '');
    flowEnded(reduceRun(runId, readJournal(runId).events));
    return readFileSync(calls, 'utf8').split('\n');
  };
  const failed = ended('failed');
  for (const n of [2, 4]) for (const call of [`api -X DELETE repos/o/a/issues/${n}/labels/cl%3Asession`, `api -X POST repos/o/a/issues/${n}/labels -f labels[]=cl:needs-human`]) assert.ok(failed.includes(call), call);
  const done = ended('done');
  for (const n of [2, 4]) assert.ok(done.includes(`api -X DELETE repos/o/a/issues/${n}/labels/cl%3Asession`) && !done.includes(`api -X POST repos/o/a/issues/${n}/labels -f labels[]=cl:needs-human`));
});

test('batch end: an end settled again leaves an issue that a later run took to that run, also once that one ended, and settles the others', () => {
  const run = (batch: number[], at: string, trigger?: string) => {
    const runId = `flow-${Date.now()}-${(++shaped).toString(16).padStart(8, '0')}`;
    appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'high', issue: 2, pr: null, branch: 'feat/2-issue-2', taskKeys: ['o/a#2', ...batch.map((n) => `o/a#${n}`)], ...(batch.length ? { batch: { issues: batch, hardFiles: 100 } } : {}), ...(trigger ? { trigger, dedupKey: 'k1' } : {}) }, { at });
    appendEvent(runId, { event: 'run.ended', outcome: 'failed' }, { at });
    return reduceRun(runId, readJournal(runId).events);
  };
  const old = run([4], '2099-01-01T10:00:00.000Z');
  run([], '2099-01-01T11:00:00.000Z');
  writeFileSync(calls, '');
  flowEnded(old, true);
  const sent = readFileSync(calls, 'utf8').split('\n').filter((l) => /-X (POST|DELETE)/.test(l));
  assert.ok(sent.includes('api -X POST repos/o/a/issues/4/labels -f labels[]=cl:needs-human') && !sent.some((l) => l.includes('issues/2/')), sent.join('\n'));
  // A trigger's run settles no label, so it takes no issue from an end still to settle.
  const failed = run([], '2099-01-01T12:00:00.000Z');
  run([], '2099-01-01T13:00:00.000Z', 'after-failure');
  writeFileSync(calls, '');
  flowEnded(failed, true);
  assert.ok(readFileSync(calls, 'utf8').split('\n').includes('api -X POST repos/o/a/issues/2/labels -f labels[]=cl:needs-human'));
});

test('batch end: a batch run whose ready check refused one issue gives that one to the owner with its problems, and the other gets its ready label back', () => {
  const runId = `flow-${Date.now()}-${(++shaped).toString(16).padStart(8, '0')}`;
  const body = '**Goal:** Build it.\n\n**Done when:**\n- It builds. Check: `true`\n\n**Risk:** medium\n\n**Size:** S\n';
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'high', issue: 2, pr: null, branch: 'feat/2-issue-2', taskKeys: ['o/a#2', 'o/a#4'], batch: { issues: [4], hardFiles: 100 } });
  for (const [name, kind, text] of [['issue.md', 'issue-body', body], ['batch-issues.json', 'batch-issues', JSON.stringify([{ number: 4, title: 'Issue 4', body: body.replace('**Size:** S\n', '') }])]] as const) {
    writeFileSync(join(root, name), text);
    recordArtifact(runId, { sourcePath: join(root, name), name, kind });
  }
  appendEvent(runId, { event: 'run.ended', outcome: 'not-ready' });
  writeFileSync(calls, '');
  flowEnded(reduceRun(runId, readJournal(runId).events));
  const sent = readFileSync(calls, 'utf8'), lines = sent.split('\n');
  for (const n of [2, 4]) assert.ok(lines.includes(`api -X DELETE repos/o/a/issues/${n}/labels/cl%3Asession`), `${n}`);
  assert.ok(lines.includes('api -X DELETE repos/o/a/issues/4/labels/cl%3Aready-for-agent') && lines.includes('api -X POST repos/o/a/issues/4/labels -f labels[]=cl:needs-human'), sent);
  assert.ok(lines.includes('api -X POST repos/o/a/issues/2/labels -f labels[]=cl:ready-for-agent') && !lines.some((l) => l.includes('issues/2/') && (l.includes('needs-human') || l.includes('comments'))), sent);
  assert.match(sent, /issue comment 4 [^]*Its body fails the ready check:[^]*size: no Size line, not S, M or L/);
});

// The Shape run of builtin/full on issue n of o/a that ended done, its file step naming filed where given and an earlier step naming
// earlier, settled by the watcher's end of a flow run (runs/ended.mts flowEnded).
let shaped = 0;
const shapeEnded = (n: number, filed?: number[], earlier?: number[], batch?: { issues: number[]; hardFiles: number }, next = 'builtin/implement-review') => {
  const runId = `flow-${Date.now()}-${(++shaped).toString(16).padStart(8, '0')}`;
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/shape', risk: 'medium', issue: n, pr: null, branch: `shape/${n}`, taskKeys: [`o/a#${n}`, ...(batch ? batch.issues.map((m) => `o/a#${m}`) : [])], ...(batch ? { batch } : {}), chainOf: 'builtin/full', next: [next] });
  if (batch) {
    const file = join(root, `batch-${shaped}.json`);
    writeFileSync(file, JSON.stringify(batch.issues.map((number) => ({ number, title: `Issue ${number}`, body: `Body ${number}` }))));
    recordArtifact(runId, { sourcePath: file, name: 'batch-issues.json', kind: 'batch-issues' });
  }
  if (earlier) {
    appendEvent(runId, { event: 'step.started', step: 'split', kind: 'skill' });
    appendEvent(runId, { event: 'step.ended', step: 'split', outcome: 'ok', transition: 'ok', filed: earlier });
  }
  appendEvent(runId, { event: 'step.started', step: 'file', kind: 'skill' });
  appendEvent(runId, { event: 'step.ended', step: 'file', outcome: 'ok', transition: 'ok', ...(filed ? { filed } : {}) });
  appendEvent(runId, { event: 'run.ended', outcome: 'done' });
  flowEnded(reduceRun(runId, readJournal(runId).events));
  return runId;
};
// The open runs a chain's run started, as [issue, template, depth, chain, next].
const followers = (parent: string) => openFlowRuns().filter((r) => r.parentRunId === parent).map((r) => [r.issue, r.template, r.chainDepth, r.chainOf, r.next]);

test('chain full runs shape then build: a start of builtin/full starts its Shape run with Implement with review to follow, and a done Shape run starts Implement with review on the same issue', () => withOrigin(async () => {
  configure({ host: { maxWorkers: 2 }, repo: {} }, false);
  const runId = startFlowRun({ repo: 'o/a', clone, base: 'main', branch: 'shape/2', issue: 2, body: 'Body 2', risk: 'medium', labels: [], taskKeys: ['o/a#2'], template: 'builtin/full', sandbox: 'none', files: [], config: resolveConfig({ project: clone, repo: 'o/a' }) }, { approve: () => false });
  assert.deepEqual(openFlowRuns().filter((r) => r.runId === runId).map((r) => [r.template, r.chainOf, r.next]), [['builtin/shape', 'builtin/full', ['builtin/implement-review']]]);
  stopAll();
  // A chain has no issue to go on with in a start of none.
  assert.throws(() => startFlowRun({ repo: 'o/a', clone, base: 'main', branch: 'cedarloom/full', issue: null, body: '', risk: 'medium', labels: [], taskKeys: [], template: 'builtin/full', sandbox: 'none', files: [], config: resolveConfig({ project: clone, repo: 'o/a' }) }), /flow chain builtin\/full starts on an issue/);
  writeFileSync(calls, '');
  const parent = shapeEnded(2);
  // The end keeps the issue claimed and leaves the next run to the poll.
  assert.ok(Object.hasOwn(JSON.parse(readFileSync(join(dir, 'unsettled.json'), 'utf8')), parent));
  assert.ok(readFileSync(calls, 'utf8').split('\n').includes('api -X POST repos/o/a/issues/2/labels -f labels[]=cl:session'));
  await run();
  assert.deepEqual(followers(parent), [[2, 'builtin/implement-review', 1, 'builtin/full', []]]);
  // Started once: the next poll starts no second.
  await run();
  assert.equal(followers(parent).length, 1);
  stopAll();
}));

test('batch chain: a done link of a chain goes on with its batch where its first issue does, and a batch issue no next run took goes to the owner', () => withOrigin(async () => {
  configure({ host: { maxWorkers: 3 }, repo: {} }, false);
  const batch = { issues: [4], hardFiles: 100 };
  const parent = shapeEnded(2, undefined, undefined, batch);
  await run();
  assert.deepEqual(openFlowRuns().filter((r) => r.parentRunId === parent).map((r) => [r.issue, r.batch, r.taskKeys]), [[2, batch, ['o/a#2', 'o/a#4']]]);
  stopAll();
  writeFileSync(calls, '');
  shapeEnded(2, [6], undefined, batch);
  await run();
  const sent = readFileSync(calls, 'utf8').split('\n');
  assert.ok(sent.includes('api -X POST repos/o/a/issues/4/labels -f labels[]=cl:needs-human'), 'the batch issue the split left goes to the owner');
  assert.deepEqual(openFlowRuns().map((r) => [r.issue, r.batch]), [[6, null]]);
  stopAll();
}));

test('batch chain: a batch issue that the run\'s own issue blocks goes on with it to the next run', () => withOrigin(async () => {
  configure({ host: { maxWorkers: 3 }, repo: {} }, false);
  writeFileSync(blocked, '');
  try {
    const parent = shapeEnded(2, undefined, undefined, { issues: [4], hardFiles: 100 });
    await run();
    assert.deepEqual(openFlowRuns().filter((r) => r.parentRunId === parent).map((r) => [r.issue, r.batch?.issues]), [[2, [4]]]);
  } finally { rmSync(blocked); }
  stopAll();
}));

test('chain split parts: each issue the Shape run\'s last step filed gets its Implement with review run, one an earlier step named, one gone or filed before that step gets none, and the split issue loses its claim', () => withOrigin(async () => {
  configure({ host: { maxWorkers: 3 }, repo: {} }, false);
  const parent = shapeEnded(2, [6, 4, 8], [7]);
  writeFileSync(calls, '');
  const { lines } = await run();
  assert.deepEqual(followers(parent), [[6, 'builtin/implement-review', 1, 'builtin/full', []]]);
  assert.ok(lines.some((l) => /^o\/a#4: no builtin\/implement-review run after flow run \S+: #4 was not filed by the step that ended the run/.test(l)), lines.join('\n'));
  assert.ok(lines.some((l) => /^o\/a#8: no builtin\/implement-review run after flow run /.test(l)), lines.join('\n'));
  assert.ok(readFileSync(calls, 'utf8').split('\n').some((l) => /api -X DELETE repos\/o\/a\/issues\/2\/labels\/cl%3Asession/.test(l)), 'the split issue keeps no claim');
  stopAll();
}));

test('chain last step: what an earlier step filed starts nothing when the step that ended the run filed none; its own issue goes on', () => withOrigin(async () => {
  configure({ host: { maxWorkers: 3 }, repo: {} }, false);
  const parent = shapeEnded(2, undefined, [6]);
  await run();
  assert.deepEqual(followers(parent), [[2, 'builtin/implement-review', 1, 'builtin/full', []]]);
  stopAll();
}));

test('chain refused: the run\'s own issue goes to the owner with the reason where the next flow is gone or its own text does not count, and one that is gone does not', () => withOrigin(async () => {
  configure({ host: { maxWorkers: 3 }, repo: {} }, false);
  const sent = async (n: number, next?: string) => {
    const parent = shapeEnded(n, undefined, undefined, undefined, next);
    writeFileSync(calls, '');
    await run();
    assert.deepEqual([followers(parent), Object.hasOwn(JSON.parse(readFileSync(join(dir, 'unsettled.json'), 'utf8')), parent)], [[], false]);
    const said = readFileSync(calls, 'utf8').split('\n');
    return [said.includes(`api -X POST repos/o/a/issues/${n}/labels -f labels[]=cl:needs-human`), said.filter((l) => l.startsWith('> ')).map((l) => l.slice(0, 40))];
  };
  assert.deepEqual(await sent(2, 'gone-flow'), [true, ['> #2: flow template gone-flow: not found']]);
  assert.deepEqual(await sent(5), [true, ['> #5: its title and body are not by trus']]);
  assert.deepEqual(await sent(8), [false, []]);
}));

test('chain hold: a filed part on hold waits for its Implement with review run, and the chain run stays pending', () => withOrigin(async () => {
  configure({ host: { maxWorkers: 3 }, repo: {} }, false);
  const parent = shapeEnded(2, [9]);
  const { lines } = await run();
  assert.deepEqual(followers(parent), []);
  assert.ok(lines.some((l) => /^o\/a#9: the builtin\/implement-review run after flow run \S+ waits: it is on hold \(cl:deferred\)/.test(l)), lines.join('\n'));
  const unsettled = join(dir, 'unsettled.json'), held = JSON.parse(readFileSync(unsettled, 'utf8'));
  assert.ok(Object.hasOwn(held, parent));
  delete held[parent];
  writeFileSync(unsettled, JSON.stringify(held));
  stopAll();
}));

test('chain dedup: with the implement trigger on, an issue a chain hands to Implement with review gets one run, the chain\'s, and another ready issue its own', () => withOrigin(async () => {
  configure({ host: { maxWorkers: 3 }, repo: {} });
  const parent = shapeEnded(2);
  await run();
  assert.deepEqual(openFlowRuns().filter((r) => r.issue === 2).map((r) => [r.template, r.parentRunId]), [['builtin/implement-review', parent]]);
  assert.deepEqual(runIssues(), [2, 4]);
  stopAll();
}));

test('default flow limits: a flow run without a pull request holds its slot from its start and between its steps, so a second ready issue waits under maxOpenPullRequests', () => withOrigin(async () => {
  configure({ host: { maxWorkers: 3 }, repo: { maxOpenPullRequests: 1 } });
  const first = await run();
  assert.deepEqual(runIssues(), [2]);
  assert.ok(first.lines.some((l) => /^o\/a#4: .*maxOpenPullRequests 1 \(0 open, 1 starting\)/.test(l)), first.lines.join('\n'));
  // The next poll, with no step job running: the run's slot still counts.
  await run();
  assert.deepEqual(runIssues(), [2]);
  stopAll();
}));
