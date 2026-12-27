import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import type { Resolved } from '@cedarloom/config/resolve';
import { gitProgram } from '@cedarloom/shared/git';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { UNEDITED } from './unedited.mts';
import type { Job, Memory } from '../src/common.mts';
import type { FlowStart } from '../src/runs/facts.mts';

const git = gitProgram()!;

export const root = mkdtempSync(join(tmpdir(), 'cedarloom-flow-runner-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
process.env['XDG_CONFIG_HOME'] = join(root, 'config');
// A home that does not exist: the host check cannot read the machine and allows 2, whatever this machine's memory and load; git keeps its config.
Object.assign(process.env, { HOME: join(root, 'no-home'), GIT_CONFIG_GLOBAL: join(root, '.gitconfig'), XDG_DATA_HOME: join(root, 'data'), CLAUDE_CONFIG_DIR: join(root, 'claude') });
test.after(() => rmSync(root, { recursive: true, force: true }));
// gh answers a call whose arguments hold a part of gh.json's answers with its output, refused where that is REFUSED and failed as in an outage where OUTAGE; else it knows the watcher's login, logs each call to gh.log, gives issue 1 of o/r, by its owner unless gh.json sets another, with the
// comments gh.json sets, gives the default branch, with a cedarloom.json of the autonomy gh.json sets where it sets one, and answers every other call with nothing, except as gh.json sets: of pull request 7, on the branch it names in the repository origin, which the branch's head is read from, it opens and views that, writes
// the body it opened with, or an edit gave it, to pr-body.md, each attached image it names as an uploaded one, where gh.json sets uploads only that many before it fails, fails to view it where gh.json sets unread, gives it the merge state gh.json sets (mergeState), and gives its checks.
const ghBin = join(root, 'gh-bin');
mkdirSync(ghBin);
// A poll's reads that nothing answers but gh.json's answers take a shell, not a Node.js start.
writeFileSync(join(ghBin, 'gh'), `#!/bin/sh
ctl=
[ -f '${root}/gh.json' ] && IFS= read -r ctl < '${root}/gh.json'
case "$ctl" in *'"answers"'*) ;; *)
  case "$*" in *userContentEdits*) ;; "api user "*) printf '%s\\n' "$*" >> '${root}/gh.log'; echo me; exit 0 ;;
    "issue list "*|"pr list "*|"label create "*|"api "*"/alerts?"*|"api "*"/actions/runs?"*|"api "*"/rules/branches/"*|"api "*"/dependencies/"*) printf '%s\\n' "$*" >> '${root}/gh.log'; echo '[]'; exit 0 ;; esac ;;
esac
exec '${process.execPath}' '${join(ghBin, 'gh.cjs')}' "$@"
`, { mode: 0o755 });
writeFileSync(join(ghBin, 'gh.cjs'), `
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const args = process.argv.slice(2), file = (name) => ${JSON.stringify(root)} + '/' + name;
let input = '';
try { input = readFileSync(0, 'utf8'); } catch {}
appendFileSync(file('gh.log'), args.join(' ') + '\\n');
let ctl = {};
try { ctl = JSON.parse(readFileSync(file('gh.json'), 'utf8')); } catch {}
const head = (b) => { try { return execFileSync(${JSON.stringify(git)}, ['-C', ctl.origin, 'rev-parse', '--verify', '-q', 'refs/heads/' + b], { encoding: 'utf8' }).trim(); } catch { return null; } };
const out = (v) => console.log(typeof v === 'string' ? v : JSON.stringify(v));
const answer = (ctl.answers ?? []).find(([part]) => args.join(' ').includes(part));
if (answer?.[1] === 'REFUSED') { console.error('gh: Resource not accessible by integration (HTTP 403)'); process.exit(1); }
else if (answer?.[1] === 'OUTAGE') { console.error('HTTP 502: Bad Gateway (https://api.github.com/)'); process.exit(1); }
else if (answer) out(answer[1]);
else if (args.join(' ').includes('userContentEdits')) out(${JSON.stringify(UNEDITED)});
else if (args[0] === 'api' && args[1] === 'user') out('me');
else if (args[0] === 'api' && ['repos/o/r/issues/1', 'repos/o/r/issues/2'].includes(args[1])) out({ author: 'me', association: 'OWNER', body: 'Goal: build it.', at: '2026-12-01T00:00:00Z', url: 'https://github.com/o/r/issues/' + args[1].at(-1), number: Number(args[1].at(-1)), title: 'x', state: 'OPEN', labels: [], repo: 'o/r', pullRequest: false, ...ctl.issue });
else if (args[0] === 'api' && ['repos/o/r/issues/1/comments', 'repos/o/r/issues/2/comments'].includes(args[1])) { for (const c of ctl.comments ?? []) out(c); }
else if (args[0] === 'api' && args[1].startsWith('repos/o/r/collaborators/')) out({ permission: 'read' });
else if (args[1] === 'graphql' && args.join(' ').includes('defaultBranchRef')) out({ data: { repository: { defaultBranchRef: { name: 'main', target: { oid: 'a'.repeat(40), statusCheckRollup: { state: 'SUCCESS' }, history: { nodes: [] } } }, f0: ctl.autonomy ? { text: JSON.stringify({ autonomy: ctl.autonomy }), isTruncated: false } : null } } });
else if (ctl.origin && args[0] === 'api' && args[1].includes('/git/matching-refs/heads/')) { const b = args[1].split('/git/matching-refs/heads/')[1], h = head(b); out(h ? [{ ref: 'refs/heads/' + b, object: { sha: h } }] : []); }
else if (ctl.origin && args[0] === 'pr' && args[1] === 'create') { writeFileSync(file('pr-body.md'), input); out('https://github.com/o/r/pull/7'); }
else if (ctl.origin && args[0] === 'pr' && args[1] === 'edit') {
  const from = args[args.indexOf('--body-file') + 1], attached = args.filter((a, i) => args[i - 1] === '--attach');
  let body = from === '-' ? input : readFileSync(from, 'utf8');
  for (const path of attached.slice(0, ctl.uploads ?? attached.length)) body = body.replaceAll('](' + path.slice(from.length - 'body.md'.length) + ')', '](https://github.com/user-attachments/assets/' + readFileSync(path).length + ')');
  writeFileSync(file('pr-body.md'), body);
  if (attached.length > (ctl.uploads ?? attached.length)) { console.error('upload refused: ' + attached.at(-1)); process.exit(1); }
}
else if (ctl.origin && args[0] === 'pr' && args[1] === 'view' && ctl.unread) { console.error('HTTP 502'); process.exit(1); }
else if (ctl.origin && args[0] === 'pr' && args[1] === 'view') out({ number: 7, url: 'https://github.com/o/r/pull/7', state: ctl.state ?? 'OPEN', author: { login: 'me' }, body: ctl.uploads === undefined ? '' : readFileSync(file('pr-body.md'), 'utf8'), headRefName: ctl.branch, headRefOid: ctl.head ?? head(ctl.branch), baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: ctl.labels ?? [], mergeStateStatus: ctl.mergeState ?? 'BLOCKED', reviewDecision: '', autoMergeRequest: null, createdAt: '2026-12-01T00:00:00Z', closedAt: ctl.state === 'MERGED' ? new Date().toISOString() : null, mergedAt: ctl.state === 'MERGED' ? ctl.mergedAt ?? new Date().toISOString() : null, mergeCommit: null });
else if (ctl.origin && args[0] === 'api' && args[1] === 'graphql' && args.join(' ').includes('statusCheckRollup')) { for (const c of ctl.checks ?? []) out(c); }
else if (args.join(' ').includes('closedByPullRequestsReferences')) out({ data: { repository: { issue: { state: 'OPEN', labels: { nodes: [] }, closedByPullRequestsReferences: { nodes: [] } } } } });
else out('[]');
`);
// New answers drop the branch rules the watcher kept from the old ones (packages/watcher/src/branch-rules.mts).
export const gh = (ctl: object) => { rmSync(join(root, 'state', 'cedarloom', 'watcher', 'branch-rules.json'), { force: true }); writeFileSync(join(root, 'gh.json'), JSON.stringify(ctl)); writeFileSync(join(root, 'gh.log'), ''); };
process.env['PATH'] = `${ghBin}${delimiter}${process.env['PATH']}`;
// A session provider that starts worker job-<n> in the worktree its caller names, keeping its brief as brief-<job>, or continues a
// worker as job-<n> in its worktree, logging each start, continue and stop, and refuses one in a worktree that
// another job's folder names until that job's cleanup, as the built-in providers do; a worker's status is the file status-<job>.json,
// else running.
export const calls = join(root, 'provider.log');
writeFileSync(calls, '');
const provider = installSessionProvider(`import { appendFileSync, copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const file = (name) => ${JSON.stringify(root)} + '/' + name;
const at = (name) => args[args.indexOf(name) + 1];
const status = (id) => { try { return JSON.parse(readFileSync(file('status-' + id + '.json'), 'utf8')); } catch { return { status: 'running', result: null }; } };
const holder = (tree) => file('holder-' + tree.replaceAll('/', '_'));
if (args[0] === 'start') {
  if (existsSync(holder(at('--worktree')))) { console.error('the worktree is held by job ' + readFileSync(holder(at('--worktree')), 'utf8') + ': clean it up first'); process.exit(1); }
  appendFileSync(${JSON.stringify(calls)}, args.join(' ') + '\\n');
  const job = 'job-' + readFileSync(${JSON.stringify(calls)}, 'utf8').split('\\n').filter(Boolean).length;
  writeFileSync(holder(at('--worktree')), job);
  writeFileSync(file(job), at('--worktree'));
  copyFileSync(at('--brief-file'), file('brief-' + job));
  console.log(JSON.stringify({ job, worktree: at('--worktree') }));
} else if (args[0] === 'continue') {
  appendFileSync(${JSON.stringify(calls)}, args.join(' ') + '\\n');
  const job = 'job-' + readFileSync(${JSON.stringify(calls)}, 'utf8').split('\\n').filter(Boolean).length, tree = readFileSync(file(args[1]), 'utf8');
  writeFileSync(holder(tree), job);
  writeFileSync(file(job), tree);
  if (args.includes('--brief-file')) copyFileSync(at('--brief-file'), file('brief-' + job));
  console.log(JSON.stringify({ job, worktree: tree }));
} else if (args[0] === 'cleanup') {
  rmSync(holder(readFileSync(file(args[1]), 'utf8')), { force: true });
  console.log(JSON.stringify({ removed: true }));
} else {
  if (args[0] === 'stop') appendFileSync(${JSON.stringify(calls)}, args.join(' ') + '\\n');
  console.log(JSON.stringify(args[0] === 'capabilities' ? { permissionMode: true, plugins: false, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: false, link: false, account: false, worktree: true, read: true }
  : args[0] === 'status' ? { job: args[1], ...status(args[1]) } : { job: args[1], stopped: true }));
}
`);
export const status = (job: string, s: object) => writeFileSync(join(root, `status-${job}.json`), JSON.stringify(s));
export const { advanceFlowRun, flowWorktree, localSteps, openFlowRuns, pickAt, pickTemplate, RERUN_ASKED, startFlowRun, stopFlowRun } = await import('../src/flow-runner.mts');
export const { resolveConfig } = await import('@cedarloom/config/config');
const journal = await import('@cedarloom/flow/journal');
const { reduceRun } = journal;
export const { acquireClaim, appendEvent, readArtifact, readJournal, recordArtifact, releaseClaim } = journal;
export const { cycle } = await import('../src/poll/cycle.mts');
export const { QUESTION } = await import('@cedarloom/shared/question');
export const { ruleHashOf, VERDICTS } = await import('@cedarloom/config/verdict');
export const { AGENT_LINE } = await import('@cedarloom/shared/thread');
export const { flowEnded } = await import('../src/issues.mts');
export const { keptAt } = await import('../src/runs/end.mts');
export const { fireTriggers } = await import('../src/trigger-runner.mts');
export const { unapproved } = await import('../src/runs/trust.mts');
export const { flowRunsOf, runsBehind } = await import('../src/records/flow-runs.mts');
export const { mergeHead } = await import('../src/runs/facts.mts');
export const { journalPath } = journal;
export const watcher = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(watcher, { recursive: true });
writeFileSync(join(watcher, 'jobs.json'), '[]');

export const flows = join(root, 'config', 'cedarloom', 'flows');
mkdirSync(flows, { recursive: true });
export const template = (id: string, entry: string, steps: object[], gates?: object) => writeFileSync(join(flows, `${id}.flow.json`), JSON.stringify({ schemaVersion: 1, id, name: id, description: id, entry, steps, ...(gates ? { gates } : {}) }));
export const end = (id: string, outcome: string) => ({ id, kind: 'end', writeAccess: 'read-only', outcome });
// A ready check of the issue body, then the owner's gate.
template('check-approve', 'ready', [
  { id: 'ready', kind: 'script', writeAccess: 'read-only', script: 'ready-check', transitions: { ok: 'approve', rejected: 'approve', fail: 'failed' } },
  { id: 'approve', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'owner', transitions: { approved: 'done', rejected: 'stopped' } },
  end('done', 'done'), end('stopped', 'stopped'), end('failed', 'failed'),
]);
// A ready check without a transition for rejected, which the check gives; a backlog-fetch, a workspace script.
template('no-rejected', 'ready', [
  { id: 'ready', kind: 'script', writeAccess: 'read-only', script: 'ready-check', transitions: { ok: 'done', fail: 'failed' } },
  end('done', 'done'), end('failed', 'failed'),
]);
template('fetch', 'find', [
  { id: 'find', kind: 'script', writeAccess: 'workspace', script: 'backlog-fetch', transitions: { ok: 'found', fail: 'failed' } },
  end('found', 'escalated'), end('failed', 'failed'),
]);
// Two ready checks side by side, a parallel step.
const branch = (id: string) => ({ id, entry: `${id}-check`, steps: [{ id: `${id}-check`, kind: 'script', writeAccess: 'read-only', script: 'ready-check', transitions: { ok: `${id}-end`, rejected: `${id}-end`, fail: `${id}-end` } }, end(`${id}-end`, 'done')] });
template('two', 'both', [
  { id: 'both', kind: 'parallel', writeAccess: 'read-only', branches: [branch('one'), branch('two')], transitions: { ok: 'done', fail: 'failed' } },
  end('done', 'done'), end('failed', 'failed'),
]);
// The behavior-free check, on the commit the run started at.
template('behavior', 'check', [
  { id: 'check', kind: 'script', writeAccess: 'read-only', script: 'behavior-free', transitions: { approved: 'done', ok: 'done', fail: 'failed' } },
  end('done', 'done'), end('failed', 'failed'),
]);

export let n = 0;
// A clone of a repository of one commit on main.
export function clone() {
  const origin = join(root, `origin-${++n}`), dir = join(root, `clone-${n}`);
  mkdirSync(origin);
  const inOrigin = (...args: string[]) => execFileSync(git, ['-C', origin, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  inOrigin('init', '-q', '-b', 'main');
  writeFileSync(join(origin, 'a.md'), 'a\n');
  mkdirSync(join(origin, 'src'));
  writeFileSync(join(origin, 'src', 'a.js'), 'x\n');
  inOrigin('add', '.');
  inOrigin('commit', '-q', '-m', 'one');
  execFileSync(git, ['clone', '-q', origin, dir]);
  return dir;
}
// A clone as clone() makes, whose HTTPS origin, as a sandboxed run needs, the user's git config sends to its local repository.
export const https = () => {
  const dir = clone(), url = `https://git.example.invalid/o/r-${n}.git`;
  execFileSync(git, ['-C', dir, 'remote', 'set-url', 'origin', url]);
  appendFileSync(join(root, '.gitconfig'), `[url "${join(root, `origin-${n}`)}"]\n\tinsteadOf = ${url}\n`);
  return dir;
};
// The config of o/r as a start reads it, with over set.
export const configWith = (over: Partial<Resolved> = {}): Resolved => ({ ...resolveConfig({ project: null, repo: 'o/r' }), ...over });
export const start = (id: string, extra: Partial<FlowStart> = {}): FlowStart => ({ repo: 'o/r', clone: clone(), base: 'main', branch: 'cedarloom/1-x', issue: 1, body: 'not a ready spec\n', risk: 'medium', labels: [], taskKeys: ['o/r#1'], template: id, sandbox: 'none', files: [], config: configWith(), ...extra });
export const stateOf = (runId: string) => reduceRun(runId, readJournal(runId).events);
export const startsOf = (runId: string, step: string) => readJournal(runId).events.filter((e) => e.event === 'step.started' && e.step === step).length;
// Stops each open run of runIds and drops their jobs, so no later poll starts or reads their steps.
export const drop = (...runIds: string[]) => {
  for (const r of runIds) if (stateOf(r).status !== 'ended') stopFlowRun(r);
  writeFileSync(join(watcher, 'jobs.json'), JSON.stringify(jobs().filter((j) => !(j.flow && runIds.includes(j.flow.run)))));
};

// o/r, watched in a clone of its own, whose workers run on the session provider above. A run starts from another clone, as this one's
// origin is on GitHub.
export const watched = join(root, 'watched');
mkdirSync(watched);
execFileSync(git, ['-C', watched, 'init', '-q']);
execFileSync(git, ['-C', watched, 'remote', 'add', 'origin', 'https://github.com/o/r.git']);
mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ session: provider, watch: { repos: { 'o/r': { path: watched, workMode: 'build' } } } }));
mkdirSync(watcher, { recursive: true });
// One watcher poll, each with the memory of a watcher just started; the provider's starts, each a line of its arguments.
// The labels made, kept over the polls of a file: making them again costs a dozen processes a poll.
const made = { labelled: new Set<string>(), readyLabelled: new Set<string>() };
export const memory = (): Memory => ({ ...made, scoped: new Map(), seen: new Map(), green: new Map(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } });
export const poll = async () => {
  const log = console.log;
  console.log = () => {};
  try { await cycle(memory()); } finally { console.log = log; }
};
export const starts = () => readFileSync(calls, 'utf8').split('\n').filter((l) => l.startsWith('start '));
export const jobs = (): Job[] => JSON.parse(readFileSync(join(watcher, 'jobs.json'), 'utf8'));
// A skill step that builds and one that then looks, the run going to the owner as no checks gate follows, and a look alone; each step
// on its own agent and model.
export const skillStep = (id: string, writeAccess: string, ok: string) => ({ id, kind: 'skill', skill: 'workflow', writeAccess, agent: 'claude', model: 'opus', text: `Do ${id}.`, transitions: { ok, fail: 'failed' } });
template('skill-build', 'build', [skillStep('build', 'workspace', 'look'), skillStep('look', 'read-only', 'built'), end('built', 'escalated'), end('failed', 'failed')]);
template('skill-look', 'look', [skillStep('look', 'read-only', 'done'), end('done', 'done'), end('failed', 'failed')]);
template('instruction-look', 'look', [{ id: 'look', kind: 'instruction', writeAccess: 'read-only', agent: 'claude', model: 'opus', text: 'List the stale issues by age.', transitions: { ok: 'done', fail: 'failed' } }, end('done', 'done'), end('failed', 'failed')]);
// A build whose security review runs where the gates of its run's class ask for one: critical work, not medium; and one whose
// template asks for it at medium too.
const guarded = [
  skillStep('build', 'workspace', 'security'),
  { id: 'security', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'securityReview', agent: 'claude', model: 'opus', text: 'Review.', transitions: { approved: 'built', findings: 'failed', fail: 'failed' } },
  end('built', 'escalated'), end('failed', 'failed'),
];
template('guarded', 'build', guarded);
// A reviewed build: a valid standing ends it built, a fail found.
template('reviewed', 'build', [
  { ...skillStep('build', 'workspace', 'review'), role: 'build' },
  { id: 'review', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', agent: 'claude', model: 'opus', text: 'Review.', transitions: { approved: 'built', findings: 'found', fail: 'failed' } },
  end('built', 'escalated'), end('found', 'stopped'), end('failed', 'failed'),
]);
// The same on CedarLoom's review skill: the change read by the agent's own review command, or by the skill where the step says so.
for (const [id, own] of [['commanded', { reviewCommand: true }], ['uncommanded', { reviewCommand: false }]] as const) template(id, 'build', [
  { ...skillStep('build', 'workspace', 'review'), role: 'build' },
  { id: 'review', kind: 'skill', skill: 'flow-review', writeAccess: 'read-only', role: 'review', agent: 'claude', model: 'opus', ...own, transitions: { approved: 'built', findings: 'found', fail: 'failed' } },
  end('built', 'escalated'), end('found', 'stopped'), end('failed', 'failed'),
]);
template('guarded-strict', 'build', guarded, { medium: { securityReview: true } });
// Two tries at a build side by side, each on its own model; the same, then a pick of one, a pick that changes nothing, or a combination of them.
const fan = (next: string) => ({ id: 'fan', kind: 'fanOut', writeAccess: 'workspace', text: 'Build it.', targets: [{ agent: 'claude', model: 'opus' }, { agent: 'claude', model: 'sonnet' }], transitions: { ok: next, fail: 'failed' } });
template('fan', 'fan', [fan('built'), end('built', 'escalated'), end('failed', 'failed')]);
const merge = (strategy: string, ok: string, id = strategy, writeAccess = 'workspace') => ({ id, kind: 'merge', writeAccess, from: 'fan', strategy, transitions: { ok, fail: 'failed' } });
template('fan-pick', 'fan', [
  fan('pick'), merge('pick', 'built'),
  end('built', 'escalated'), end('failed', 'failed'),
]);
template('fan-look', 'fan', [fan('look'), merge('pick', 'built', 'look', 'read-only'), end('built', 'escalated'), end('failed', 'failed')]);
template('fan-combine', 'fan', [fan('combine'), merge('combine', 'built'), end('built', 'escalated'), end('failed', 'failed')]);
// A build beside a look, each branch's skill step on its own worker; the build's branch, unreviewed, ends escalated, and so does the run.
const leg = (id: string, writeAccess: string) => ({ id, entry: `${id}-step`, steps: [{ ...skillStep(`${id}-step`, writeAccess, `${id}-end`), transitions: { ok: `${id}-end`, fail: `${id}-end` } }, end(`${id}-end`, writeAccess === 'workspace' ? 'escalated' : 'done')] });
template('pair', 'both', [
  { id: 'both', kind: 'parallel', writeAccess: 'workspace', branches: [leg('make', 'workspace'), leg('look', 'read-only')], transitions: { ok: 'built', fail: 'built' } },
  end('built', 'escalated'),
]);
// A checks gate.
template('merged', 'merge', [
  { id: 'merge', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'merged', transitions: { approved: 'done', rejected: 'stopped' } },
  end('done', 'merged'), end('stopped', 'stopped'),
]);
// A build whose pull request a checks gate opens.
template('shipped', 'build', [
  { ...skillStep('build', 'workspace', 'checks'), role: 'build' },
  { id: 'checks', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { approved: 'done', rejected: 'failed' } },
  end('done', 'escalated'), end('failed', 'failed'),
]);
// A checks gate whose head no longer stands by the run's verdicts goes back to the recheck where it suffices, else to the review, whose
// findings a fix takes.
template('rereview', 'checks', [
  { id: 'checks', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { approved: 'done', findings: 'recheck', retry: 'review', rejected: 'failed' } },
  { id: 'review', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', agent: 'claude', model: 'opus', text: 'Review.', transitions: { approved: 'checks', findings: 'fix', fail: 'failed' } },
  { id: 'recheck', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'recheck', agent: 'claude', model: 'opus', text: 'Recheck.', transitions: { approved: 'checks', findings: 'fix', fail: 'failed' } },
  { ...skillStep('fix', 'workspace', 'recheck'), role: 'fix' },
  end('done', 'done'), end('failed', 'failed'),
]);
template('checks', 'checks', [
  { id: 'checks', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { approved: 'done', rejected: 'failed' } },
  end('done', 'done'), end('failed', 'failed'),
]);

// A run of id whose build's worker commits file holding text in the run's worktree and ends done; gives the run's state after the next advance, the run then stopped.
export async function built(file: string, id = 'guarded', text = 'x\n') {
  const runId = startFlowRun(start(id));
  await advanceFlowRun(runId);
  await poll();
  const tree = flowWorktree(runId);
  mkdirSync(join(tree, file, '..'), { recursive: true });
  writeFileSync(join(tree, file), text);
  execFileSync(git, ['-C', tree, 'add', file]);
  execFileSync(git, ['-C', tree, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'build']);
  status(jobs().find((j) => j.flow?.run === runId)!.job, { status: 'done', result: { summary: 'built', reason: null } });
  await poll();
  const state = await advanceFlowRun(runId);
  drop(runId);
  return state;
}

// The worktree each worker of the run started in, by the step its job names (with its target), as the provider's start log gives it.
export const startedIn = (runId: string) => Object.fromEntries(jobs().flatMap(({ flow, worktree }) => (flow?.run === runId ? [[`${flow.step}${flow.target === undefined ? '' : `.t${flow.target}`}`, worktree] as const] : [])));

// o/r, watched in a clone whose origin, an SSH alias that names o/r, reaches its local repository through a fake ssh, which the
// environment keeps until the caller's done(); gh's answers for a poll of o/r and of issue 5 of o/tracker, a ready issue of size S by me.
export const queuedTracker = () => {
  const dir = clone(), origin = join(root, `origin-${n}`), ssh = join(ghBin, 'fake-ssh');
  writeFileSync(ssh, `#!/bin/sh\ncase "$*" in *receive-pack*) exec '${git}' receive-pack '${origin}' ;; *) exec '${git}' upload-pack '${origin}' ;; esac\n`, { mode: 0o755 });
  execFileSync(git, ['-C', dir, 'remote', 'set-url', 'origin', 'ghalias:o/r.git']);
  Object.assign(process.env, { GIT_SSH_COMMAND: ssh, GIT_SSH_VARIANT: 'simple' });
  const head = { name: 'main', target: { oid: 'd'.repeat(40), statusCheckRollup: { state: 'SUCCESS' }, history: { nodes: [] } } };
  const issue = { state: 'OPEN', title: 'Issue 5', createdAt: '2026-12-08T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z', body: '**Goal:** A thing works.\n\n**Done when:**\n- It works. Check: `true`\n\n**Size:** S\n', labels: { nodes: [{ name: 'cl:risk:high' }] }, closedByPullRequestsReferences: { nodes: [] } };
  const answers: [string, object][] = [
    ['r0: repository', { data: { r0: { defaultBranchRef: head } } }],
    ['files(first: 100)', { data: { repository: {} } }],
    ['defaultBranchRef', { data: { repository: { defaultBranchRef: head, f0: null, f1: null, f2: null, f3: null } } }],
    ['closedByPullRequestsReferences', { data: { repository: { issue } } }],
    ['api repos/o/tracker/issues/5 --jq', { author: 'me', association: 'OWNER', body: issue.body, at: '2026-12-08T00:00:00Z', url: 'https://github.com/o/tracker/issues/5', number: 5, title: 'Issue 5', state: 'OPEN', labels: [{ name: 'cl:risk:high' }], repo: 'o/tracker', pullRequest: false }],
  ];
  const done = () => {
    delete process.env['GIT_SSH_COMMAND'];
    delete process.env['GIT_SSH_VARIANT'];
  };
  return { dir, origin, issue, answers, done };
};

// A build step on the build role, whose candidates the run's class, its issue's size and a retry pick.
template('sized', 'build', [{ id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', text: 'Build it.', transitions: { ok: 'built', fail: 'failed' } }, end('built', 'escalated'), end('failed', 'failed')]);

// A look at an alert fix's task in the build role, which writes nothing, so the template needs no review; the checks gate that opens its
// pull request.
template('alert-fix', 'build', [
  { ...skillStep('build', 'read-only', 'checks'), role: 'build' },
  { id: 'checks', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { approved: 'done', rejected: 'failed' } },
  end('done', 'done'), end('failed', 'failed'),
]);

// A build on the build role's candidates, its review, the checks gate that opens its pull request, without the
// security review a shipping end needs at critical.
template('handed', 'build', [
  { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', text: 'Build it.', transitions: { ok: 'review', fail: 'failed' } },
  { id: 'review', kind: 'skill', skill: 'workflow', writeAccess: 'read-only', role: 'review', agent: 'claude', model: 'opus', text: 'Review.', transitions: { approved: 'checks', findings: 'failed', fail: 'failed' } },
  { id: 'checks', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'checks', transitions: { approved: 'done', rejected: 'failed' } },
  end('done', 'escalated'), end('failed', 'failed'),
]);


// Why a run's journal is not the watcher's alone, as the hooks of a machine whose workers run without a sandbox give it.
export const untrusted = () => 'worker w ran without a sandbox';
export const inTree = (dir: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
// A run of id whose worktree holds a commit no gate read yet, and what the forge answers of its pull request.
export const loose = (id: string, extra: Partial<FlowStart> = {}) => {
  const s = start(id, extra), origin = join(root, `origin-${n}`), forge = (more: object = {}) => gh({ origin, branch: s.branch, checks: [], ...more });
  forge();
  const runId = startFlowRun(s), tree = flowWorktree(runId);
  inTree(tree, 'commit', '-q', '--allow-empty', '-m', 'Change a');
  return { runId, tree, clone: s.clone, forge, head: inTree(tree, 'rev-parse', 'HEAD'), advance: () => advanceFlowRun(runId, { untrusted }) };
};
