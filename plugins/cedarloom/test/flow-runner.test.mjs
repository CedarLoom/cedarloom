import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { gitProgram } from '../core/git.mts';

const root = mkdtempSync(join(tmpdir(), 'cedarloom-flow-runner-'));
process.env.XDG_STATE_HOME = join(root, 'state');
process.env.XDG_CONFIG_HOME = join(root, 'config');
test.after(() => rmSync(root, { recursive: true, force: true }));
const { advanceFlowRun, flowWorktree, startFlowRun } = await import('../watcher/flow-runner.mts');
const { appendEvent, readJournal, reduceRun } = await import('../core/journal.mts');

const flows = join(root, 'config', 'cedarloom', 'flows');
mkdirSync(flows, { recursive: true });
const template = (id, entry, steps) => writeFileSync(join(flows, `${id}.flow.json`), JSON.stringify({ schemaVersion: 1, id, name: id, description: id, entry, steps }));
const end = (id, outcome) => ({ id, kind: 'terminal', writeAccess: 'read-only', outcome });
// A ready check of the issue body, then the owner's gate.
template('check-approve', 'ready', [
  { id: 'ready', kind: 'script', writeAccess: 'read-only', scriptId: 'ready-check', transitions: { ok: 'approve', rejected: 'approve', fail: 'failed' } },
  { id: 'approve', kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind: 'owner', transitions: { approved: 'done', rejected: 'stopped' } },
  end('done', 'done'), end('stopped', 'stopped'), end('failed', 'failed'),
]);
// A ready check without a transition for rejected, which the check gives; a git-bisect, a workspace script.
template('no-rejected', 'ready', [
  { id: 'ready', kind: 'script', writeAccess: 'read-only', scriptId: 'ready-check', transitions: { ok: 'done', fail: 'failed' } },
  end('done', 'done'), end('failed', 'failed'),
]);
template('bisect', 'find', [
  { id: 'find', kind: 'script', writeAccess: 'workspace', scriptId: 'git-bisect', args: ['--good', 'main', '--bad', 'main'], transitions: { ok: 'found', fail: 'failed' } },
  end('found', 'escalated'), end('failed', 'failed'),
]);
// The behavior-free check, which fetches origin.
template('behavior', 'check', [
  { id: 'check', kind: 'script', writeAccess: 'read-only', scriptId: 'behavior-free', transitions: { approved: 'done', ok: 'done', fail: 'failed' } },
  end('done', 'done'), end('failed', 'failed'),
]);

let n = 0;
// A clone of a repository of one commit on main.
function clone() {
  const origin = join(root, `origin-${++n}`), dir = join(root, `clone-${n}`);
  mkdirSync(origin);
  const git = (...args) => execFileSync(gitProgram(), ['-C', origin, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  writeFileSync(join(origin, 'a.md'), 'a\n');
  git('add', '.');
  git('commit', '-q', '-m', 'one');
  execFileSync(gitProgram(), ['clone', '-q', origin, dir]);
  return dir;
}
const start = (id, extra = {}) => ({ repo: 'o/r', clone: clone(), base: 'main', branch: 'cedarloom/1-x', issue: 1, body: 'not a ready spec\n', risk: 'routine', taskKeys: ['o/r#1'], template: id, ...extra });
const stateOf = (runId) => reduceRun(runId, readJournal(runId).events);
const startsOf = (runId, step) => readJournal(runId).events.filter((e) => e.event === 'step.started' && e.step === step).length;

test('flow runner step advance: a script step runs once, a gate waits across polls and restarts, its decision ends the run, and a run can start at a later step', async () => {
  const ended = [];
  const runId = startFlowRun(start('check-approve'));
  let state = await advanceFlowRun(runId, { ended: (s) => ended.push(s.outcome) });
  // The ready check exits 1 on the body, whose transition is rejected; the owner's gate opens on the worktree's head.
  assert.deepEqual(state.steps.map((s) => [s.step, s.status, s.transition]), [['ready', 'ok', 'rejected'], ['approve', 'running', undefined]]);
  assert.equal(state.gates['approve.1'].status, 'open');
  assert.equal(state.status, 'open');
  assert.ok(existsSync(flowWorktree(runId)));
  // Polls after a restart replay the script and keep waiting on the gate.
  for (let i = 0; i < 2; i++) await advanceFlowRun(runId);
  assert.equal(startsOf(runId, 'ready'), 1);
  assert.equal(startsOf(runId, 'approve'), 1);
  assert.equal(stateOf(runId).status, 'open');
  appendEvent(runId, { event: 'gate.resolved', gateId: 'approve.1', decision: 'approved', actor: 'owner', authenticated: true, headSha: state.gates['approve.1'].headSha });
  state = await advanceFlowRun(runId, { ended: (s) => ended.push(s.outcome), untrusted: () => null });
  assert.equal(state.status, 'ended');
  assert.equal(state.outcome, 'done');
  assert.equal(state.steps.at(-1).transition, 'approved');
  assert.equal(existsSync(flowWorktree(runId)), false);
  assert.deepEqual(ended, ['done']);
  // A run that starts at the gate runs no ready check; one at a step its template lacks starts nothing.
  const later = startFlowRun(start('check-approve', { step: 'approve' }));
  await advanceFlowRun(later);
  assert.deepEqual(stateOf(later).steps.map((s) => s.step), ['approve']);
  assert.equal(stateOf(later).entry, 'approve');
  // A gate whose decision a worker outside a sandbox could write ends its run failed.
  const outside = await advanceFlowRun(later, { untrusted: () => 'worker w ran without a sandbox' });
  assert.deepEqual([outside.outcome, outside.reason], ['failed', "gate approve.1: worker w ran without a sandbox, so its decision would not be the owner's alone"]);
  assert.throws(() => startFlowRun(start('check-approve', { step: 'nowhere' })), /no step nowhere/);
  // A template with a step that needs a worker, a workspace script or a script step missing a transition its script gives is refused
  // before a run starts.
  assert.throws(() => startFlowRun(start('builtin/shape')), /step plan is an agent step/);
  assert.throws(() => startFlowRun(start('bisect')), /script git-bisect, which writes the workspace/);
  assert.throws(() => startFlowRun(start('no-rejected')), /step ready has no transition for rejected/);
});

test('flow runner read-only guard: a read-only script that changes the worktree ends with transition fail, naming the change', async (t) => {
  // A git on PATH that writes a file into the folder it runs in when it fetches, as behavior-free does.
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'git'), `#!${process.execPath}
const { spawnSync } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2);
const at = args.indexOf('-C');
if (args.includes('fetch')) writeFileSync(join(at === -1 ? process.cwd() : args[at + 1], 'touched'), 'x');
process.exit(spawnSync(${JSON.stringify(gitProgram())}, args, { stdio: 'inherit' }).status ?? 1);
`, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}${delimiter}${path}`;
  t.after(() => { process.env.PATH = path; });
  const state = await advanceFlowRun(startFlowRun(start('behavior')));
  const check = state.steps.find((s) => s.step === 'check');
  assert.equal(check.transition, 'fail');
  assert.match(check.reason, /touched changed/);
  assert.equal(state.outcome, 'failed');
});
