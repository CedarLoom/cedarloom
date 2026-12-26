import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { Flow } from '@cedarloom/config/flow';
import { gitProgram } from '@cedarloom/shared/git';
import { looserThan } from '../src/runs/plan.mts';
import { advanceFlowRun, clone, end, pickAt, pickTemplate, resolveConfig, start, startFlowRun } from './flow-runner-env.mts';

// A repository whose main holds the flow template .cedarloom/flows/<id>.flow.json, which its clone has not fetched yet.
function withProjectFlow(id: string, gates?: object, link = false) {
  const dir = clone(), origin = dir.replace('clone-', 'origin-');
  const git = (cwd: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  mkdirSync(join(origin, '.cedarloom', 'flows'), { recursive: true });
  const steps = [{ id: 'look', kind: 'instruction', writeAccess: 'read-only', agent: 'claude', model: 'opus', effort: 'medium', text: 'List the stale issues by age.', transitions: { ok: 'done', fail: 'failed' } }, end('done', 'done'), end('failed', 'failed')];
  const file = join(origin, '.cedarloom', 'flows', `${id}.flow.json`);
  if (link) symlinkSync('/etc/hosts', file); else writeFileSync(file, JSON.stringify({ schemaVersion: 1, id, name: id, description: id, entry: 'look', steps, ...(gates ? { gates } : {}) }));
  git(origin, 'add', '.');
  git(origin, 'commit', '-q', '-m', 'flow');
  return dir;
}

test('project flow: a run follows the template the repository\'s main holds, and the pick reads it from there', async () => {
  const dir = withProjectFlow('project-only');
  const flow: Flow = { ...resolveConfig({ project: null, skipProject: true }).flow, select: [{ when: {}, template: 'project-only', layer: 'user' }] };
  assert.equal(pickTemplate(flow, { risk: 'medium', repo: 'o/r', paths: [], labels: [] }, pickAt(dir, 'main', 'o/r')).template, 'project-only');
  const runId = startFlowRun(start('project-only', { clone: dir }));
  const state = await advanceFlowRun(runId);
  assert.equal(state.template, 'project-only');
  assert.deepEqual(state.steps.map((s) => [s.step, s.status]), [['look', 'running']]);
});

test('project flow: a template that loosens the gates is refused at the start and at the pick', () => {
  const dir = withProjectFlow('loose', { critical: { review: 0 } });
  assert.throws(() => startFlowRun(start('loose', { clone: dir })), /gates\.critical\.review: 0 is looser/);
  const flow: Flow = { ...resolveConfig({ project: null, skipProject: true }).flow, select: [{ when: {}, template: 'loose', layer: 'user' }] };
  assert.throws(() => pickTemplate(flow, { risk: 'medium', repo: 'o/r', paths: [], labels: [] }, pickAt(dir, 'main', 'o/r')), /gates\.critical\.review: 0 is looser/);
});

test('project flow: a flow without reviews runs looser than one whose only checks are reviews in a parallel step', () => {
  const { flow } = resolveConfig({ project: null, skipProject: true });
  const only = { review: 1, fixRounds: 0, recheck: 'never', spec: false, securityReview: true } as const;
  const gates = { low: only, medium: only, high: only, critical: only };
  const at = pickAt(clone(), 'main', 'o/r');
  assert.equal(looserThan('builtin/implement', 'builtin/implement-review', { ...flow, gates }, at), true);
  assert.equal(looserThan('builtin/implement-review', 'builtin/implement', { ...flow, gates }, at), false);
});

test('project flow: a project template never replaces a user template of its id, and a link in its place is no template', async () => {
  const user = withProjectFlow('check-approve');
  const flow = (id: string): Flow => ({ ...resolveConfig({ project: null, skipProject: true }).flow, select: [{ when: {}, template: id, layer: 'user' }] });
  const input: Parameters<typeof pickTemplate>[1] = { risk: 'medium', repo: 'o/r', paths: [], labels: [] };
  const runId = startFlowRun(start('check-approve', { clone: user }));
  assert.deepEqual((await advanceFlowRun(runId)).steps.map((s) => s.step), ['ready', 'approve']);
  const linked = withProjectFlow('linked', undefined, true);
  assert.throws(() => pickTemplate(flow('linked'), input, pickAt(linked, 'main', 'o/r')), /linked\.flow\.json: not a plain file/);
});

test('project flow: a continued branch that changes .cedarloom/flows against main does not start a project template', () => {
  const dir = withProjectFlow('project-only'), origin = dir.replace('clone-', 'origin-');
  const git = (...args: string[]) => execFileSync(gitProgram()!, ['-C', origin, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  git('checkout', '-q', '-b', 'cedarloom/1-x');
  writeFileSync(join(origin, '.cedarloom', 'flows', 'other.flow.json'), '{}');
  git('add', '.');
  git('commit', '-q', '-m', 'branch');
  git('checkout', '-q', 'main');
  assert.throws(() => startFlowRun(start('project-only', { clone: dir, continues: true })), /changes \.cedarloom\/flows against main/);
});
