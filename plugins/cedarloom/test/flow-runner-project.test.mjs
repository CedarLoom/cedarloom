import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { gitProgram } from '../core/git.mts';
import { advanceFlowRun, clone, end, pickAt, pickTemplate, resolveConfig, start, startFlowRun } from './flow-runner-env.mjs';

// A repository whose main holds the flow template .cedarloom/flows/<id>.flow.json, which the run's clone has fetched.
function withProjectFlow(id, gates) {
  const dir = clone(), origin = dir.replace('clone-', 'origin-');
  const git = (cwd, ...args) => execFileSync(gitProgram(), ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  mkdirSync(join(origin, '.cedarloom', 'flows'), { recursive: true });
  const steps = [{ id: 'look', kind: 'instruction', writeAccess: 'read-only', agent: 'claude', model: 'opus', text: 'List the stale issues by age.', transitions: { ok: 'done', fail: 'failed' } }, end('done', 'done'), end('failed', 'failed')];
  writeFileSync(join(origin, '.cedarloom', 'flows', `${id}.flow.json`), JSON.stringify({ schemaVersion: 1, id, name: id, description: id, entry: 'look', steps, ...(gates ? { gates } : {}) }));
  git(origin, 'add', '.');
  git(origin, 'commit', '-q', '-m', 'flow');
  git(dir, 'fetch', '-q', 'origin', '+refs/heads/main:refs/remotes/origin/main');
  return dir;
}

test('project flow: a run follows the template the repository\'s main holds, and the pick reads it from there', async () => {
  const dir = withProjectFlow('project-only');
  const flow = { ...resolveConfig({ project: null, skipProject: true }).flow, select: [{ when: {}, template: 'project-only', layer: 'user' }] };
  assert.equal(pickTemplate(flow, { risk: 'routine', repo: 'o/r', paths: [], labels: [] }, pickAt(dir, 'main', 'o/r')).template, 'project-only');
  const runId = startFlowRun(start('project-only', { clone: dir }));
  const state = await advanceFlowRun(runId);
  assert.equal(state.template, 'project-only');
  assert.deepEqual(state.steps.map((s) => [s.step, s.status]), [['look', 'running']]);
});

test('project flow: a template that loosens the gates is refused at the start and at the pick', () => {
  const dir = withProjectFlow('loose', { critical: { review: 0 } });
  assert.throws(() => startFlowRun(start('loose', { clone: dir })), /gates\.critical\.review: 0 is looser/);
  const flow = { ...resolveConfig({ project: null, skipProject: true }).flow, select: [{ when: {}, template: 'loose', layer: 'user' }] };
  assert.throws(() => pickTemplate(flow, { risk: 'routine', repo: 'o/r', paths: [], labels: [] }, pickAt(dir, 'main', 'o/r')), /gates\.critical\.review: 0 is looser/);
});
