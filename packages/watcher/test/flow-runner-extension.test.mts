import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gitProgram } from '@cedarloom/shared/git';
import { FLOW } from '@cedarloom/config/flow';
import { GitFailed } from '@cedarloom/extensions/verify';
import { readJournal, reduceRun } from '@cedarloom/flow/journal';
import { runsNoReviews } from '../src/runs/facts.mts';
import { pickable } from '../src/runs/plan.mts';
import { unapproved } from '../src/runs/trust.mts';
import { advanceFlowRun, end, flowEnded, gh, jobs, poll, root, start, startFlowRun, starts, status } from './flow-runner-env.mts';

const EXT = fileURLToPath(new URL('../../extensions/src/ext.mts', import.meta.url));
const ext = (...args: string[]) => execFileSync(process.execPath, [EXT, ...args], { encoding: 'utf8' });

test('extension flow: a worker gets the skill of the approved commit, and a run ends before its next step once another commit is approved, which decides no gate of it', async () => {
  const repo = join(root, 'acme');
  const git = (...args: string[]) => execFileSync(gitProgram()!, ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  const publish = (skill: string) => { writeFileSync(join(repo, 'skills', 'look', 'SKILL.md'), skill); git('add', '.'); git('commit', '-q', '-m', 'x'); };
  for (const folder of ['flows', join('skills', 'look')]) mkdirSync(join(repo, folder), { recursive: true });
  execFileSync(gitProgram()!, ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'cedarloom-extension.json'), JSON.stringify({ id: 'acme', version: '1.0.0', description: 'Test extension.', flows: [{ name: 'audit' }] }));
  writeFileSync(join(repo, 'flows', 'audit.flow.json'), JSON.stringify({ schemaVersion: 1, id: 'acme/audit', name: 'Audit', description: 'Audits.', entry: 'look', noReviews: true, steps: [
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
  const run = reduceRun(second, readJournal(second).events);
  assert.equal(runsNoReviews(run), true);
  // Its gates, where a worker without a sandbox could write its journal: neither version has a review gate.
  const held = () => { gh({ answers: [['/reviews', 'HTTP/2.0 200 OK\n\n']] }); return unapproved([run], () => 'worker w ran without a sandbox', 'o/r', 7, 'a'.repeat(40)); };
  assert.equal(held(), null);
  // A failed git of the store ends no run, and passes for no template that is gone, which would leave the run on a looser one.
  const bin = join(root, 'broken-bin'), path = process.env['PATH'];
  mkdirSync(bin);
  writeFileSync(join(bin, 'git'), '#!/bin/sh\nexit 128\n');
  chmodSync(join(bin, 'git'), 0o755);
  process.env['PATH'] = `${bin}:${path}`;
  try {
    assert.throws(() => pickable('acme/audit', FLOW, { git: () => '', ref: 'HEAD', modelFloor: {} }), GitFailed);
    await assert.rejects(advanceFlowRun(second), GitFailed);
  } finally { process.env['PATH'] = path; }
  publish('Look at version two.\n');
  ext('update', 'acme');
  ext('approve', 'acme', '--confirm', 'acme');
  // The version approved since does not take the review from a pull request of the older one.
  assert.equal(runsNoReviews(run), false);
  assert.match(held()!, /acme\/audit is no longer at the version the run followed.*waits for an approval/);
  const ended = await advanceFlowRun(second);
  assert.deepEqual([ended.status, ended.outcome, ended.steps.length, starts().length], ['ended', 'failed', 0, 1]);
});

test('ponytail audit: a read-only worker with the extension\'s skill, whose drafts the run\'s end files as one plan of the flow, its security findings as a number', async () => {
  const user = join(root, 'config', 'cedarloom', 'cedarloom.json');
  writeFileSync(user, JSON.stringify({ ...JSON.parse(readFileSync(user, 'utf8')), features: { ponytail: true } }));
  gh({ answers: [['issue create', 'https://github.com/o/r/issues/90']] });
  const runId = startFlowRun(start('ponytail/audit', { issue: null, taskKeys: [], body: 'Flow trigger audit fired on schedule.\n', branch: 'cedarloom/audit', trigger: { name: 'audit', event: 'schedule', dedupKey: 'schedule:2026-12-21T04:00:00.000Z' } }));
  await advanceFlowRun(runId);
  poll();
  const audit = jobs().find((j) => j.flow?.run === runId)!;
  const brief = readFileSync(join(root, `brief-${audit.job}`), 'utf8');
  assert.match(brief, /Skill: ponytail\/ponytail-audit \(layer: extension,/);
  assert.match(brief, /The step is read-only/);
  // The command the brief gives prints the pinned skill.
  const [script, ...args] = /`node (\S+ skill ponytail-audit)`/.exec(brief)![1]!.split(' ');
  assert.match(execFileSync(process.execPath, [script!, ...args], { encoding: 'utf8' }), /^---\nname: ponytail-audit\n/);
  const drafts = [{ security: 2, body: 'The token leaks in src/login.ts.' }, { key: 'lean:src/a.ts', title: 'Delete a', why: 'w', impact: 'i', evidence: 'src/a.ts:1', removal: true, risk: 'low', body: 'Delete a.' }];
  status(audit.job, { status: 'done', result: { summary: 'audited all, 3 findings, 2 of them security', drafts, reason: null } });
  poll();
  assert.equal((await advanceFlowRun(runId, { ended: flowEnded })).outcome, 'proposals-only');
  const created = readFileSync(join(root, 'gh.log'), 'utf8').split('\n').filter((l) => l.startsWith('issue create'));
  assert.equal(created.length, 1);
  assert.match(created[0]!, /--title Plan: ponytail\/audit \d{4}-\d{2}-\d{2}/);
});
