import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { gitProgram } from '@cedarloom/shared/git';
import type { Risk } from '@cedarloom/shared/ranks';
import { root, status, advanceFlowRun, flowWorktree, pickAt, pickTemplate, startFlowRun, resolveConfig, ruleHashOf, VERDICTS, clone, start, poll, jobs } from './flow-runner-env.mts';


test('flow runner review standing: a review step ends by the standing of the run\'s verdicts, which it records: its own verdict under another rule or on a base the worktree\'s ref moved to fails it, a fail gives findings; the build before it runs the gate and no review', async () => {
  const git = (tree: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', tree, ...args], { encoding: 'utf8' }).trim();
  // A run of reviewed whose build commits and whose review's worker records a verdict on the head per reviewer, under the routine gates
  // with fixRounds changed by loose, on the merge base with the worktree's origin/main, which moved moves to the build's first of two
  // commits, and with the worktree's own config gates where tight names them; gives the run's state.
  let built: string | undefined;
  const reviewed = async (verdicts: [string, string][], loose = 0, moved = false, tight?: object) => {
    const runId = startFlowRun(start('reviewed'));
    await advanceFlowRun(runId);
    poll();
    const tree = flowWorktree(runId);
    writeFileSync(join(tree, 'b.js'), 'x\n');
    git(tree, 'add', 'b.js');
    git(tree, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'build');
    if (tight) writeFileSync(join(tree, 'cedarloom.json'), JSON.stringify({ flow: { gates: { routine: tight } } }));
    if (moved) {
      git(tree, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'more');
      git(tree, 'update-ref', 'refs/remotes/origin/main', 'HEAD~1');
    }
    built = jobs().find((j) => j.flow!.run === runId && j.flow!.step === 'build')!.job;
    status(built, { status: 'done', result: { summary: 'built', reason: null } });
    poll();
    await advanceFlowRun(runId);
    poll();
    const head = git(tree, 'rev-parse', 'HEAD');
    const at = { headSha: head, treeSha: git(tree, 'rev-parse', 'HEAD^{tree}'), baseSha: git(tree, 'merge-base', 'HEAD', 'refs/remotes/origin/main'), ruleHash: ruleHashOf('routine', { ...resolveConfig({ project: tree, repo: 'o/r' }).flow.gates.routine, fixRounds: resolveConfig({ project: tree, repo: 'o/r' }).flow.gates.routine.fixRounds + loose }) };
    // The session provider's start keeps the verdicts file out of the worktree's changes, as worker-files.mts EXCLUDED does.
    const exclude = git(tree, 'rev-parse', '--path-format=absolute', '--git-path', 'info/exclude');
    mkdirSync(join(exclude, '..'), { recursive: true });
    appendFileSync(exclude, `/${VERDICTS}\n`);
    mkdirSync(join(tree, '.cedarloom'), { recursive: true });
    const counted = (verdict: string) => {
      const items = verdict === 'pass' ? [] : [{ key: '0'.repeat(16), id: 'a-1', severity: 'Blocking', file: 'b.js', line: 1, text: 'broken', taken: true }];
      const findings = { blocking: items.length, important: 0, minor: 0 };
      return { findings, raised: findings, items };
    };
    writeFileSync(join(tree, VERDICTS), verdicts.map(([reviewer, verdict]) => JSON.stringify({ at: new Date().toISOString(), reviewer, round: 0, verdict, ...at, ...counted(verdict) })).join('\n') + '\n');
    status(jobs().find((j) => j.flow!.run === runId && j.flow!.step === 'review')!.job, { status: 'done', result: { summary: 'reviewed', reason: null } });
    poll();
    return advanceFlowRun(runId);
  };
  let state = await reviewed([['a', 'pass']], 1);
  assert.equal(state.outcome, 'failed');
  assert.match(state.steps.at(-1)!.reason!, /its verdict on [0-9a-f]{40} does not count: rule [0-9a-f]{64} is the gates of no risk level/);
  assert.deepEqual(state.verdicts, []);
  state = await reviewed([['a', 'pass'], ['b', 'pass']], 0, true);
  assert.equal(state.outcome, 'failed');
  assert.match(state.steps.at(-1)!.reason!, /its verdict on [0-9a-f]{40} does not count: base [0-9a-f]{40} is not the run's base/);
  // Verdicts under the gates the worktree's config tightens count.
  state = await reviewed([['a', 'pass'], ['b', 'pass']], 0, false, { recheck: 'always' });
  assert.equal(state.outcome, 'escalated');
  state = await reviewed([['a', 'pass'], ['b', 'pass']]);
  assert.equal(state.outcome, 'escalated');
  // The build, which the review follows, leaves its own review to it and runs the gate.
  assert.match(readFileSync(join(root, `brief-${built}`), 'utf8'), /gate\.mts --risk routine --changed origin\/main --/);
  assert.deepEqual(state.verdicts.map((v) => [v.step, v.reviewer, v.verdict]), [['review', 'a', 'pass'], ['review', 'b', 'pass']]);
  state = await reviewed([['a', 'pass'], ['b', 'fail']]);
  assert.equal(state.outcome, 'stopped');
});

test('flow runner forged blob: a review step whose worktree gives a blob of the build other content than its ID fails, naming the blob, though its verdict passes, also where the base holds that blob', async () => {
  const git = (tree: string, ...args: string[]) => execFileSync(gitProgram()!, ['-C', tree, ...args], { encoding: 'utf8' }).trim();
  // A run of reviewed whose build commits b.js with text and whose review's worker records a passing verdict on the head; forged: the
  // worktree's loose object of b.js then holds as much other text under its ID, which the reviewer reads. Gives the run's state and the blob.
  const reviewed = async (text: string, forged: boolean) => {
    const runId = startFlowRun(start('reviewed'));
    await advanceFlowRun(runId);
    poll();
    const tree = flowWorktree(runId);
    writeFileSync(join(tree, 'b.js'), text);
    git(tree, 'add', 'b.js');
    git(tree, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'build');
    status(jobs().find((j) => j.flow!.run === runId && j.flow!.step === 'build')!.job, { status: 'done', result: { summary: 'built', reason: null } });
    poll();
    await advanceFlowRun(runId);
    poll();
    const blob = git(tree, 'rev-parse', 'HEAD:b.js');
    if (forged) {
      const file = join(git(tree, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'objects', blob.slice(0, 2), blob.slice(2));
      rmSync(file, { force: true });
      mkdirSync(join(file, '..'), { recursive: true });
      writeFileSync(file, deflateSync(Buffer.from(`blob ${text.length}\0${'z'.repeat(text.length - 1)}\n`)));
    }
    const config = resolveConfig({ project: tree, repo: 'o/r' });
    const at = { headSha: git(tree, 'rev-parse', 'HEAD'), treeSha: git(tree, 'rev-parse', 'HEAD^{tree}'), baseSha: git(tree, 'merge-base', 'HEAD', 'refs/remotes/origin/main'), ruleHash: ruleHashOf('routine', config.flow.gates.routine) };
    const exclude = git(tree, 'rev-parse', '--path-format=absolute', '--git-path', 'info/exclude');
    mkdirSync(join(exclude, '..'), { recursive: true });
    appendFileSync(exclude, `/${VERDICTS}\n`);
    mkdirSync(join(tree, '.cedarloom'), { recursive: true });
    writeFileSync(join(tree, VERDICTS), `${JSON.stringify({ at: new Date().toISOString(), reviewer: 'a', round: 0, verdict: 'pass', ...at, findings: { blocking: 0, important: 0, minor: 0 }, raised: { blocking: 0, important: 0, minor: 0 }, items: [] })}\n`);
    status(jobs().find((j) => j.flow!.run === runId && j.flow!.step === 'review')!.job, { status: 'done', result: { summary: 'reviewed', reason: null } });
    poll();
    return { state: await advanceFlowRun(runId), blob };
  };
  assert.equal((await reviewed('built by the run\n', false)).state.outcome, 'escalated');
  // A new blob, and one the base holds already as src/a.js, which origin would keep whatever the worktree shows.
  for (const text of ['built by the run\n', 'x\n']) {
    const { state, blob } = await reviewed(text, true);
    assert.equal(state.outcome, 'failed', text);
    assert.match(state.steps.at(-1)!.reason!, new RegExp(`blob ${blob} of b\\.js reads otherwise than its ID`), text);
  }
});

test('flow runner template pick: a project rule is held to the owner\'s pick by the template its id gives, as the run follows it', () => {
  const config = join(root, 'config', 'cedarloom', 'cedarloom.json'), before = readFileSync(config, 'utf8');
  writeFileSync(config, JSON.stringify({ ...JSON.parse(before), flow: { select: [{ when: {}, template: 'guarded-strict' }] } }));
  // The user's guarded does not ask for the security review at routine, as guarded-strict does.
  const project = clone();
  writeFileSync(join(project, 'cedarloom.json'), JSON.stringify({ flow: { select: [{ when: {}, template: 'guarded' }] } }));
  try {
    assert.throws(() => pickTemplate(resolveConfig({ project, repo: 'o/r' }).flow, { risk: 'routine', repo: 'o/r', paths: [], labels: [] }, pickAt(project, 'main', 'o/r')), /the project rule picking guarded: gates\.routine\.securityReview: false is looser/);
  } finally { writeFileSync(config, before); }
});

test('flow runner template pick: a project rule picks a template that runs no reviews only where the owner\'s pick does', () => {
  const project = clone();
  writeFileSync(join(project, 'cedarloom.json'), JSON.stringify({ flow: { select: [{ when: {}, template: 'builtin/implement' }] } }));
  const pick = (risk: Risk = 'routine') => pickTemplate(resolveConfig({ project, repo: 'o/r' }).flow, { risk, repo: 'o/r', paths: [], labels: [] }, pickAt(project, 'main', 'o/r'));
  // The owner's pick, flow.default, is builtin/implement at every class, which the rule may pick too.
  for (const risk of ['routine', 'elevated', 'critical'] as const) assert.equal(pick(risk).template, 'builtin/implement', risk);
  const config = join(root, 'config', 'cedarloom', 'cedarloom.json'), before = readFileSync(config, 'utf8');
  writeFileSync(config, JSON.stringify({ ...JSON.parse(before), flow: { default: 'builtin/implement-review' } }));
  try { assert.throws(pick, /the project rule picking builtin\/implement: it runs no reviews, which builtin\/implement-review does not/); } finally { writeFileSync(config, before); }
});
