import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gitProgram } from '@cedarloom/shared/git';
import { advanceFlowRun, end, jobs, poll, root, start, startFlowRun, starts } from './flow-runner-env.mts';

const EXT = fileURLToPath(new URL('../../extensions/src/ext.mts', import.meta.url));
const ext = (...args: string[]) => execFileSync(process.execPath, [EXT, ...args], { encoding: 'utf8' });

test('extension flow: a worker gets the skill of the approved commit, and a run ends before its next step once another commit is approved', async () => {
  const repo = join(root, 'acme');
  const git = (...args: string[]) => execFileSync(gitProgram()!, ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  const publish = (skill: string) => { writeFileSync(join(repo, 'skills', 'look', 'SKILL.md'), skill); git('add', '.'); git('commit', '-q', '-m', 'x'); };
  for (const folder of ['flows', join('skills', 'look')]) mkdirSync(join(repo, folder), { recursive: true });
  execFileSync(gitProgram()!, ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify({ id: 'acme', version: '1.0.0', description: 'Test extension.', flows: [{ name: 'audit' }] }));
  writeFileSync(join(repo, 'flows', 'audit.flow.json'), JSON.stringify({ schemaVersion: 1, id: 'acme/audit', name: 'Audit', description: 'Audits.', entry: 'look', steps: [
    { id: 'look', kind: 'skill', writeAccess: 'read-only', skill: 'acme/look', agent: 'claude', model: 'opus', effort: 'medium', transitions: { ok: 'done', fail: 'failed' } }, end('done', 'done'), end('failed', 'failed'),
  ] }));
  publish('Look at version one.\n');
  ext('add', pathToFileURL(repo).href);
  assert.throws(() => startFlowRun(start('acme/audit')), /no approved extension ships it/);
  ext('approve', 'acme', '--confirm', 'acme');

  const first = startFlowRun(start('acme/audit'));
  await advanceFlowRun(first);
  poll();
  const job = jobs().find((j) => j.flow?.run === first)!;
  assert.match(readFileSync(join(root, `brief-${job.job}`), 'utf8'), /Skill: acme\/look \(layer: extension,[\s\S]*Look at version one\./);

  const second = startFlowRun(start('acme/audit', { branch: 'cedarloom/2-x', issue: 2 }));
  publish('Look at version two.\n');
  ext('update', 'acme');
  ext('approve', 'acme', '--confirm', 'acme');
  const ended = await advanceFlowRun(second);
  assert.deepEqual([ended.status, ended.outcome, ended.steps.length, starts().length], ['ended', 'failed', 0, 1]);
});
