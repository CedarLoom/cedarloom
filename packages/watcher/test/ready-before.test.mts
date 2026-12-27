import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { breakPlugins, installSessionProvider } from '../../shared/test/ext-provider.mts';
import { gitAt, initRepo } from '../../shared/test/git-repo.mts';
import { SPEC } from '../../shared/test/spec.mts';
import { UNEDITED } from './unedited.mts';
import { memory } from './poll-memory.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'ready-before-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data') });

// o/a, a clone whose origin names it, with ready issue #2, which me marked ready with admin access; no pull request, alert or blocker.
// refine-list holds the issues with cl:refine, which me added. Issue #3 has cl:shape, added by the login in shape-by (me, an admin, or reader, who may only read). gh logs each call to gh.log.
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
const shapeBy = join(root, 'shape-by');
const refineList = join(root, 'refine-list');
writeFileSync(refineList, '[]');
writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
echo "$*" >> '${calls}'
case "$*" in
  *userContentEdits*) echo '${UNEDITED}' ;;
  "api user --jq .login") echo me ;;
  "label list"*) echo '[]' ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head}}}}' ;;
  *"files(first: 100)"*) echo '{"data":{"repository":{}}}' ;;
  *closedByPullRequestsReferences*) echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${head.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "issue list -R o/a --label cl:shape "*) echo '[{"number":3,"title":"Issue 3","labels":[{"name":"cl:shape"}],"createdAt":"2026-11-01T00:00:00Z","updatedAt":"2026-12-09T00:00:00Z","body":"Shape 3"}]' ;;
  "issue list -R o/a --label cl:refine "*) cat '${refineList}' ;;
  "issue list -R o/a"*) printf '%s\\n' '[{"number":2,"title":"Issue 2","labels":[{"name":"cl:risk:high"}],"createdAt":"2026-11-01T00:00:00Z","updatedAt":"2026-12-09T00:00:00Z","body":${JSON.stringify(SPEC)}}]' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *collaborators/reader/permission*) echo '{"permission":"read"}' ;;
  *issues/[45]/timeline*) echo '{"event":"labeled","label":"cl:refine","actor":"me","at":"2026-12-01T00:00:00Z"}' ;;
  *issues/3/timeline*) read -r by < '${shapeBy}'; echo '{"event":"labeled","label":"cl:shape","actor":"'"$by"'","at":"2026-12-01T00:00:00Z"}' ;;
  *timeline*) echo '{"event":"labeled","label":"cl:ready-for-agent","actor":"me","at":"2026-12-01T00:00:00Z"}' ;;
  *--slurp*) echo '[[]]' ;;
  *matching-refs*) echo '[]' ;;
  *"/comments --jq"* | *"/comments --paginate"* | */dependencies/*) ;;
  "api repos/o/a/issues/3 "*) echo '{"number":3,"title":"Issue 3","state":"OPEN","labels":[{"name":"cl:shape"}],"repo":"o/a","pullRequest":false,"author":"me","association":"OWNER","body":"Shape 3","at":"2026-12-01T00:00:00Z","url":"https://github.com/o/a/issues/3"}' ;;
  "api repos/o/a/issues/4 "*) echo '{"number":4,"title":"Issue 4","state":"OPEN","labels":[{"name":"cl:refine"}],"repo":"o/a","pullRequest":false,"author":"me","association":"OWNER","body":"Refine 4","at":"2026-12-01T00:00:00Z","url":"https://github.com/o/a/issues/4"}' ;;
  "api repos/o/a/issues/2 "*) echo '{"number":2,"title":"Issue 2","state":"OPEN","labels":[{"name":"cl:ready-for-agent"},{"name":"cl:risk:high"}],"repo":"o/a","pullRequest":false,"author":"me","association":"OWNER","body":"Body 2","at":"2026-12-01T00:00:00Z","url":"https://github.com/o/a/issues/2"}' ;;
  "pr list"*) echo '[]' ;;
  *) ;;
esac
`, { mode: 0o755 });
// A ready.before step on PATH: it writes its stdin to <name>.json and prints verdict, or exits 1 where verdict is empty.
const step = (name: string, verdict: string | null) => writeFileSync(join(bin, name), `#!/bin/sh\ncat > '${join(root, `${name}.json`)}'\n${verdict ? `printf '%s\\n' '${verdict}'` : 'exit 1'}\n`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;
const configWith = (steps: object[]) => writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, sandbox: 'none', watch: { repos: { 'o/a': { path: clone, workMode: 'build' } } }, flow: { triggers: { implement: { enabled: true } }, points: { ready: { before: steps } } } }));
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });

const { cycle } = await import('../src/poll/cycle.mts');
const { logAt } = await import('../src/common.mts');
const { openFlowRuns, stopFlowRun } = await import('../src/flow-runner.mts');
const { gitProgram } = await import('@cedarloom/shared/git');
// The log lines of one cycle with no job running, and the issues it started a flow run for.
const run = async () => {
  writeFileSync(join(dir, 'jobs.json'), '[]');
  const lines: string[] = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  logAt('info');
  let room;
  try { room = (await cycle(memory()))?.scopes.find((s) => s.name === 'host')?.room; } finally { console.log = log; }
  return { lines, room, started: lines.flatMap((l) => /^o\/a#(\d+): flow run \S+ of \S+ (?:started on|continues) /.exec(l)?.[1] ?? []).map(Number) };
};
const held = () => JSON.parse(readFileSync(join(dir, 'order.json'), 'utf8')).map((s: { held?: string }) => s.held);

// Runs fn while the clone's origin, an SSH alias that names o/a, reaches a repository of one commit here through a fake ssh.
const origin = join(root, 'a-origin');
mkdirSync(origin);
initRepo(origin);
writeFileSync(join(bin, 'fake-ssh'), `#!/bin/sh\nexec '${gitProgram()}' upload-pack '${origin}'\n`, { mode: 0o755 });
const withOrigin = async (fn: () => void | Promise<void>) => {
  Object.assign(process.env, { GIT_SSH_COMMAND: join(bin, 'fake-ssh'), GIT_SSH_VARIANT: 'simple' });
  gitAt(clone)('remote', 'set-url', 'origin', 'ghalias:o/a.git');
  try { await fn(); } finally {
    delete process.env['GIT_SSH_COMMAND'];
    delete process.env['GIT_SSH_VARIANT'];
    gitAt(clone)('remote', 'set-url', 'origin', 'https://github.com/o/a.git');
  }
};

test('ready before: a step that does not pass holds the start, with its reason in the log and order.json, and gets the issue as JSON', async () => {
  step('freeze', '{"pass":false,"text":"release freeze\\nuntil Monday"}');
  configWith([{ run: ['freeze', '--strict'] }]);
  const { lines, started } = await run();
  assert.deepEqual(started, []);
  assert.ok(lines.includes('o/a#2: not started: ready.before run freeze --strict (user): release freeze until Monday'), lines.join('\n'));
  assert.deepEqual(held(), ['not started: ready.before run freeze --strict (user): release freeze until Monday']);
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'freeze.json'), 'utf8')), { point: 'ready.before', repo: 'o/a', issue: 2, title: 'Issue 2', labels: ['cl:ready-for-agent', 'cl:risk:high'], risk: 'high', branch: 'feat/2-issue-2' });
});

test('ready before: a step that fails closed holds the start, and steps that pass let its flow run start', async () => {
  step('crash', '');
  step('ok', '{"pass":true}');
  configWith([{ run: ['ok'] }, { run: ['crash'] }]);
  assert.deepEqual((await run()).started, []);
  assert.deepEqual(held(), ['not started: ready.before run crash (user): no verdict: exit 1']);
  configWith([{ run: ['ok'] }]);
  await withOrigin(async () => assert.deepEqual((await run()).started, [2]));
  const runs = openFlowRuns().filter((r) => r.issue === 2);
  assert.deepEqual(runs.map((r) => r.template), ['builtin/implement']);
  stopFlowRun(runs[0]!.runId);
});

test('watcher: while an extension\'s agent plugin fails its check a ready issue starts no run, with the reason as the host\'s limit, and a later poll starts it', () => withOrigin(async () => {
  configWith([]);
  const mend = breakPlugins();
  const { started, room } = await run();
  mend();
  assert.deepEqual(started, []);
  assert.deepEqual(openFlowRuns().filter((r) => r.issue === 2), []);
  assert.deepEqual([room?.limit, room?.limitedBy], [0, 'fault']);
  assert.match(room!.reason, /^the agent plugins of the extensions were not loaded: .*acme/);
  assert.deepEqual((await run()).started, [2]);
  stopFlowRun(openFlowRuns().find((r) => r.issue === 2)!.runId);
}));

test('ready issue flow start, two-phase intake: a ready issue starts a flow run of the template flow.select picks by its risk, labels and repository, on its branch, and of the implement trigger\'s own flow where a layer sets one for the repository', () => withOrigin(async () => {
  const config = (repos: object) => writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, sandbox: 'none', repos, watch: { repos: { 'o/a': { path: clone, workMode: 'build' } } }, flow: { triggers: { implement: { enabled: true } }, select: [{ when: { risk: ['high'], repo: ['o/a'], labels: [' CL:Ready-For-Agent'] }, template: 'builtin/implement-review' }] } }));
  config({ 'o/a': { flow: { triggers: { implement: { flow: 'builtin/implement' } } } } });
  assert.deepEqual((await run()).started, [2]);
  const [own] = openFlowRuns().filter((r) => r.issue === 2);
  assert.equal(own!.template, 'builtin/implement');
  stopFlowRun(own!.runId);
  config({ 'o/b': { flow: { triggers: { implement: { flow: 'builtin/implement' } } } } });
  assert.deepEqual((await run()).started, [2]);
  assert.deepEqual(openFlowRuns().filter((r) => r.issue === 2).map((r) => [r.repo, r.issue, r.template, r.risk, r.branch]), [['o/a', 2, 'builtin/implement-review', 'high', 'feat/2-issue-2']]);
}));

test('shape trigger: an issue a writer labelled cl:shape starts one flow run while shape is on, and gets cl:session for cl:shape; off, labelled by a reader, or of a flow with an owner gate where workers run without a sandbox, it starts none', () => withOrigin(async () => {
  const shapeRuns = () => openFlowRuns().filter((r) => r.issue === 3).map((r) => [r.repo, r.issue, r.template, r.branch]);
  const configShape = (shape: object) => writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, sandbox: 'none', watch: { repos: { 'o/a': { path: clone, workMode: 'build' } } }, flow: { triggers: { shape } } }));
  writeFileSync(shapeBy, 'me\n');
  configShape({ enabled: false });
  writeFileSync(calls, '');
  await run();
  assert.deepEqual(shapeRuns(), []);
  assert.ok(!readFileSync(calls, 'utf8').includes('--label cl:shape'));

  configShape({ enabled: true });
  writeFileSync(shapeBy, 'reader\n');
  await run();
  assert.deepEqual(shapeRuns(), []);

  writeFileSync(shapeBy, 'me\n');
  writeFileSync(calls, '');
  const refused = (await run()).lines;
  assert.deepEqual(shapeRuns(), []);
  assert.ok(refused.some((l) => l.startsWith('o/a#3: ') && l.includes('flow builtin/shape has the owner gate')), refused.join('\n'));
  assert.ok(!readFileSync(calls, 'utf8').includes('labels/cl%3Ashape'));

  configShape({ enabled: true, flow: 'builtin/refine' });
  await run();
  assert.deepEqual(shapeRuns(), [['o/a', 3, 'builtin/refine', 'shape/3']]);
  const gh = readFileSync(calls, 'utf8').split('\n');
  assert.ok(gh.includes('api -X POST repos/o/a/issues/3/labels -f labels[]=cl:session'), gh.join('\n'));
  assert.ok(gh.includes('api -X DELETE repos/o/a/issues/3/labels/cl%3Ashape'), gh.join('\n'));
}));

test('refine trigger: an issue a writer labelled cl:refine starts one builtin/refine flow run while refine is on, and one that is ready too is left to its ready start', () => withOrigin(async () => {
  const refineRuns = () => openFlowRuns().filter((r) => r.issue === 4 || r.issue === 5).map((r) => [r.repo, r.issue, r.template, r.branch]);
  const configRefine = (refine: object) => writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, sandbox: 'none', watch: { repos: { 'o/a': { path: clone, workMode: 'build' } } }, flow: { triggers: { implement: { enabled: false }, refine } } }));
  const refine = (number: number, ...labels: string[]) => ({ number, title: `Issue ${number}`, labels: ['cl:refine', ...labels].map((name) => ({ name })), createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z', body: 'Refine it' });
  writeFileSync(refineList, JSON.stringify([refine(4), refine(5, 'cl:ready-for-agent')]));
  configRefine({ enabled: false });
  await run();
  assert.deepEqual(refineRuns(), []);
  configRefine({ enabled: true });
  await run();
  assert.deepEqual(refineRuns(), [['o/a', 4, 'builtin/refine', 'refine/4']]);
}));
