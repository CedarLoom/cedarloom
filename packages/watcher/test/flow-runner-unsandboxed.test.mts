import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import type { Config, Job, Poll } from '../src/common.mts';
import { endFlowRun } from '../src/runs/end.mts';
import type { FlowStart } from '../src/runs/facts.mts';
import type { TriggerIo } from '../src/trigger-runner.mts';
import { pollOf } from './poll-memory.mts';
import { root, advanceFlowRun, flowWorktree, startFlowRun, appendEvent, readJournal, watcher, template, end, skillStep, n, configWith, https, start, stateOf, drop, watched, poll, starts, jobs, openFlowRuns, keptAt, flowRunsOf, mergeHead, runsBehind, unapproved, fireTriggers, journalPath, untrusted, inTree, loose } from './flow-runner-env.mts';

const gateStep = (id: string, gateKind: string, approved: string) => ({ id, kind: 'gate', writeAccess: 'read-only', role: 'gate', gateKind, transitions: { approved, rejected: 'failed' } });
const GREEN = { name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS' }, RED = { name: 'test', status: 'COMPLETED', conclusion: 'FAILURE' };
// The entries a worker could append to its run's journal for a step that passed.
const forge = (runId: string, step: string) => {
  if (!stateOf(runId).steps.some((s) => s.step === step && s.status === 'running')) appendEvent(runId, { event: 'step.started', step, kind: 'gate' });
  appendEvent(runId, { event: 'step.ended', step, outcome: 'ok', transition: 'approved' });
};
const approval = (head: string, state = 'APPROVED', body = 'x') => [
  [`commit_id == "${head}"`, 'rev'],
  ['/reviews', `HTTP/2.0 200 OK\n\n1\n${JSON.stringify({ author: 'rev', association: 'MEMBER', body, at: '2099-01-01T00:00:00Z', url: 'https://github.com/o/r/pull/7#pullrequestreview-1', state })}`],
  ['collaborators/rev/permission', { permission: 'write' }],
];
template('review-gate', 'approval', [gateStep('approval', 'review', 'done'), end('done', 'done'), end('failed', 'failed')]);

test('flow runner gates without a sandbox: a checks, review or merged gate passes on the forge\'s word, and a journal entry that says it passed ends no run', async () => {
  for (const [id, step, passes, outcome] of [
    ['checks', 'checks', () => ({ checks: [GREEN] }), 'done'],
    ['review-gate', 'approval', (head: string) => ({ answers: approval(head) }), 'done'],
    ['merged', 'merge', () => ({ state: 'MERGED' }), 'merged'],
  ] as const) {
    // Read at its gate, as a run in a sandbox is.
    const plain = loose(id);
    assert.deepEqual([(await plain.advance()).status, stateOf(plain.runId).pr], ['open', 7], id);
    plain.forge(passes(plain.head));
    assert.equal((await plain.advance()).outcome, outcome, id);
    // Forged before the run pushed anything: the run fails.
    const early = loose(id);
    forge(early.runId, step);
    const failed = await early.advance();
    assert.deepEqual([failed.outcome, failed.pr], ['failed', null], id);
    assert.match(failed.reason!, new RegExp(`gate ${step}: only the run journal says it passed`));
    // Forged once its pull request is open: the run waits for the forge.
    const late = loose(id);
    await late.advance();
    forge(late.runId, step);
    assert.equal((await late.advance()).status, 'open', id);
    late.forge(passes(late.head));
    assert.equal((await late.advance()).outcome, outcome, id);
  }
});

test('flow runner gates without a sandbox, forged head: a push the journal names at a green commit does not pass the checks of the head its pull request has', async () => {
  const run = loose('checks'), green = inTree(run.tree, 'rev-parse', 'HEAD~1');
  await run.advance();
  run.forge({ checks: [RED], answers: [[green, GREEN]] });
  appendEvent(run.runId, { event: 'pr.pushed', pr: 7, headSha: green });
  forge(run.runId, 'checks');
  assert.equal((await run.advance()).status, 'open');
  drop(run.runId);
  // Nor does a pull request of the branch that merged before the run started pass the gate.
  const again = loose('merged'), old = inTree(again.tree, 'rev-parse', 'HEAD~1');
  again.forge({ state: 'MERGED', head: old, mergedAt: '2026-12-01T00:00:00Z' });
  appendEvent(again.runId, { event: 'pr.pushed', pr: 7, headSha: old });
  forge(again.runId, 'merge');
  assert.match((await again.advance()).reason!, /pull request #7 is not the run's/);
});

test('flow runner gates without a sandbox, forged start: a step behind a checks gate gets no worker until the checks pass', async () => {
  template('gated-look', 'checks', [gateStep('checks', 'checks', 'look'), skillStep('look', 'read-only', 'done'), end('done', 'done'), end('failed', 'failed')]);
  const run = loose('gated-look');
  await run.advance();
  // A worker of any task that runs without a sandbox makes the journal one it could have written.
  const outside = () => writeFileSync(join(watcher, 'jobs.json'), JSON.stringify([...jobs(), { job: 'loose', repo: 'o/other', issue: 9, kind: 'build', sandbox: 'none', handled: true, started: new Date().toISOString() }]));
  outside();
  appendEvent(run.runId, { event: 'step.started', step: 'look', kind: 'skill' });
  // A poll also starts steps of the runs other tests left open.
  const begun = (runId: string) => starts().filter((l) => l.includes(runId)).length;
  await poll();
  assert.equal(begun(run.runId), 0);
  run.forge({ checks: [GREEN] });
  await poll();
  assert.equal(begun(run.runId), 1);
  drop(run.runId);
  // Once the gate can pass no more, the run that waits for that start ends.
  const closed = loose('gated-look');
  await closed.advance();
  appendEvent(closed.runId, { event: 'step.started', step: 'look', kind: 'skill' });
  closed.forge({ state: 'CLOSED' });
  outside();
  await poll();
  assert.deepEqual([stateOf(closed.runId).outcome, begun(closed.runId)], ['failed', 0]);
  writeFileSync(join(watcher, 'jobs.json'), JSON.stringify(jobs().filter((j) => j.job !== 'loose')));
});

test('flow runner owner and spec gates without a sandbox: a run with one fails before it pushes, whatever its journal says and whichever template a forged escalation names', async () => {
  template('checks-owner', 'checks', [gateStep('checks', 'checks', 'approve'), gateStep('approve', 'owner', 'done'), end('done', 'done'), end('failed', 'failed')]);
  template('spec-checks', 'agreed', [gateStep('agreed', 'spec', 'checks'), gateStep('checks', 'checks', 'done'), end('done', 'done'), end('failed', 'failed')], { medium: { spec: true } });
  const unpushed = async (run: ReturnType<typeof loose>, gate: string) => {
    const state = await run.advance();
    assert.deepEqual([state.outcome, state.pr], ['failed', null]);
    assert.match(state.reason!, new RegExp(`gate ${gate}: worker w ran without a sandbox`));
  };
  await unpushed(loose('checks-owner'), 'approve');
  const spec = loose('spec-checks');
  forge(spec.runId, 'agreed');
  await unpushed(spec, 'agreed');
  const swapped = loose('checks-owner');
  const { planHash } = readJournal(loose('checks').runId).events.find((e) => e.event === 'run.started') as { planHash: string };
  appendEvent(swapped.runId, { event: 'run.escalated', fromRisk: 'medium', toRisk: 'medium', reason: 'x', template: 'checks', planHash });
  await unpushed(swapped, 'approve');
  // Nor does an escalation to a template without any gate end a run whose own has a checks gate.
  template('no-gate', 'ready', [{ id: 'ready', kind: 'script', writeAccess: 'read-only', script: 'ready-check', transitions: { ok: 'done', rejected: 'done', fail: 'failed' } }, end('done', 'done'), end('failed', 'failed')]);
  const bare = loose('checks');
  const other = readJournal(loose('no-gate').runId).events.find((e) => e.event === 'run.started') as { planHash: string };
  appendEvent(bare.runId, { event: 'run.escalated', fromRisk: 'medium', toRisk: 'medium', reason: 'x', template: 'no-gate', planHash: other.planHash });
  assert.match((await bare.advance()).reason!, /^gate checks: worker w ran without a sandbox, and only the run journal/);
});

test('flow runner owner gate behind a worker: without a sandbox the run does not start, and under one it does', () => {
  template('build-owner', 'build', [skillStep('build', 'read-only', 'approve'), gateStep('approve', 'owner', 'done'), end('done', 'done'), end('failed', 'failed')]);
  const before = openFlowRuns().length;
  assert.throws(() => startFlowRun(start('build-owner')), /owner gate approve, which no run passes here/);
  // Nor does one whose class, still to come from its triage, may ask for the spec gate.
  template('triage-spec', 'triage', [{ id: 'triage', kind: 'script', writeAccess: 'read-only', script: 'triage', when: { labels: { lacks: ['@risk'] } }, transitions: { ok: 'agreed', fail: 'failed' } }, gateStep('agreed', 'spec', 'build'), skillStep('build', 'read-only', 'checks'), gateStep('checks', 'checks', 'done'), end('done', 'done'), end('failed', 'failed')]);
  assert.throws(() => startFlowRun(start('triage-spec', { risk: 'high' })), /spec gate agreed, which no run passes here/);
  drop(startFlowRun(start('triage-spec', { labels: ['cl:risk:medium'] })));
  assert.equal(openFlowRuns().length, before);
  drop(startFlowRun(start('build-owner', { sandbox: 'srt', clone: https() })));
});

test('flow runner kept commits: a run that fails after it committed leaves its commits on a branch of the clone, which the comment on its issue names', async () => {
  const run = loose('checks-owner');
  await run.advance();
  const kept = `cedarloom/kept/${run.runId}`;
  assert.equal(inTree(run.clone, 'rev-parse', `refs/heads/${kept}`), run.head);
  assert.equal(existsSync(run.tree), false);
  assert.ok(keptAt(stateOf(run.runId)).includes(kept));
  // One that committed nothing keeps none.
  const none = startFlowRun(start('checks-owner'));
  await advanceFlowRun(none, { untrusted });
  assert.equal(keptAt(stateOf(none)), '');
});

test('flow runner owner gate without a sandbox, no gate behind it: its answer counts once a worker behind it started, and else the run fails', async () => {
  template('owner-first', 'approve', [gateStep('approve', 'owner', 'look'), skillStep('look', 'read-only', 'done'), end('done', 'done'), end('failed', 'failed')]);
  template('owner-alone', 'approve', [gateStep('approve', 'owner', 'done'), end('done', 'done'), end('failed', 'failed')]);
  const alone = loose('owner-alone');
  forge(alone.runId, 'approve');
  const state = await alone.advance();
  assert.deepEqual([state.outcome, /gate approve: worker w ran without a sandbox/.test(state.reason!)], ['failed', true]);
  // Nor does a worker behind it start.
  const first = loose('owner-first');
  forge(first.runId, 'approve');
  await first.advance();
  const outside = { job: 'loose', repo: 'o/other', issue: 9, kind: 'build', sandbox: 'none', handled: true, started: new Date().toISOString() };
  writeFileSync(join(watcher, 'jobs.json'), JSON.stringify([...jobs(), outside]));
  await poll();
  assert.equal(stateOf(first.runId).outcome, 'failed');
  writeFileSync(join(watcher, 'jobs.json'), JSON.stringify(jobs().filter((j) => j.job !== 'loose')));
  const built = loose('owner-first');
  forge(built.runId, 'approve');
  appendEvent(built.runId, { event: 'step.started', step: 'look', kind: 'skill' });
  appendEvent(built.runId, { event: 'step.ended', step: 'look', outcome: 'ok', transition: 'ok' });
  assert.equal((await built.advance()).outcome, 'done');
  // One that runs started before the answer stopped to count, so a step beside it goes on.
  template('owner-both', 'approve', [gateStep('approve', 'owner', 'both'), { id: 'both', kind: 'parallel', writeAccess: 'read-only', branches: ['a', 'b'].map((id) => ({ id, entry: `look-${id}`, steps: [skillStep(`look-${id}`, 'read-only', 'ok'), end('ok', 'done'), end('failed', 'failed')] })), transitions: { ok: 'done', fail: 'failed' } }, end('done', 'done'), end('failed', 'failed')]);
  const both = loose('owner-both');
  forge(both.runId, 'approve');
  await advanceFlowRun(both.runId);
  writeFileSync(join(watcher, 'jobs.json'), '[]');
  await poll();
  const held = jobs().find((j) => j.flow?.step === 'look-b')!;
  writeFileSync(join(watcher, 'jobs.json'), JSON.stringify(jobs().filter((j) => j.job !== held.job)));
  assert.equal((await both.advance()).status, 'open');
  await poll();
  assert.equal(stateOf(both.runId).status, 'open');
  drop(both.runId);
});

test('flow runner class without a sandbox: a class the journal gives a run that started without one counts as its ticket\'s risk label gives it now', async () => {
  template('classed', 'triage', [{ id: 'triage', kind: 'script', writeAccess: 'read-only', script: 'triage', when: { labels: { lacks: ['@risk'] } }, transitions: { ok: 'look', fail: 'failed' } }, skillStep('look', 'read-only', 'done'), end('done', 'done'), end('failed', 'failed')]);
  const classed = async (labels: string[]) => {
    const run = loose('classed');
    run.forge({ issue: { labels: labels.map((name) => ({ name })) } });
    for (const event of ['step.started', 'step.ended'] as const) appendEvent(run.runId, event === 'step.started' ? { event, step: 'triage', kind: 'script' } : { event, step: 'triage', outcome: 'ok', transition: 'ok' });
    appendEvent(run.runId, { event: 'run.classified', risk: 'medium' });
    appendEvent(run.runId, { event: 'step.started', step: 'look', kind: 'skill' });
    const { risk } = await run.advance();
    drop(run.runId);
    return risk;
  };
  assert.equal(await classed([]), 'critical');
  assert.equal(await classed(['cl:risk:high']), 'high');
  assert.equal(await classed(['cl:risk:medium']), 'medium');
});

test('flow runner judged head: the poll may merge a run\'s pull request once the run waits at its merged gate, not while a gate before it is open', async () => {
  template('checks-review-merged', 'checks', [gateStep('checks', 'checks', 'approval'), gateStep('approval', 'review', 'merge'), gateStep('merge', 'merged', 'done'), end('done', 'merged'), end('failed', 'failed')]);
  const run = loose('checks-review-merged');
  run.forge({ checks: [GREEN] });
  const at = async () => { const state = await advanceFlowRun(run.runId); return [state.steps.at(-1)!.step, mergeHead(state)]; };
  assert.deepEqual(await at(), ['approval', null]);
  run.forge({ checks: [GREEN], answers: approval(run.head) });
  assert.deepEqual(await at(), ['merge', run.head]);
  drop(run.runId);
});

test('flow runner unreadable journal: the run still counts for its pull request, as critical work of no known flow', () => {
  const run = loose('checks', { branch: 'cedarloom/1-lost' });
  const pr = { number: 71, headRefName: 'cedarloom/1-lost' }, found = () => { const runs = flowRunsOf({} as Poll, 'o/r', pr); return [runs.critical, runs.map((r) => [r.runId, r.risk, r.template])]; };
  assert.deepEqual(found(), [false, [[run.runId, 'medium', 'checks']]]);
  appendFileSync(journalPath(run.runId), 'x\n');
  assert.deepEqual(found(), [true, [[run.runId, 'critical', null]]]);
  rmSync(journalPath(run.runId));
});

test('flow runner end without a sandbox: a good end fires its trigger once the forge passes the gates before it, any other once the watcher ended the run, never where the journal alone gives it, and it holds back no other end', async () => {
  const base = configWith(), cfg = { ...base, flow: { ...base.flow, triggers: { next: { enabled: true, trigger: 'run.ended', flow: 'skill-look' } } } } as unknown as Config;
  const p = { ...pollOf(cfg), jobs: [{ job: 'loose', repo: 'o/r', sandbox: 'none', handled: true, started: new Date(0).toISOString() } as Job] }, after: (string | undefined)[] = [];
  let refused = '';
  const fired = () => {
    after.length = 0;
    fireTriggers('o/r', () => watched, 'main', cfg, () => true, p, new Date(), { start: (s: FlowStart) => { if (s.chain?.parentRunId === refused) throw new Error('fetch failed'); appendEvent(s.runId!, { event: 'run.started', repo: s.repo, template: s.template, risk: s.risk, issue: s.issue, pr: null, branch: s.branch, taskKeys: s.taskKeys, trigger: s.trigger!.name, dedupKey: s.trigger!.dedupKey }); after.push(s.chain?.parentRunId); drop(s.runId!); }, trackers: () => [], head: () => null, history: () => null } as unknown as TriggerIo);
    return [...after];
  };
  fired();
  const [run, forged, failed, forgedFail] = [loose('checks', { issue: null, taskKeys: [] }), loose('checks', { issue: null, taskKeys: [] }), loose('checks', { issue: null, taskKeys: [] }), loose('checks', { issue: null, taskKeys: [] })];
  run.forge({ checks: [GREEN] });
  assert.equal((await run.advance()).outcome, 'done');
  forge(forged.runId, 'checks');
  appendEvent(forged.runId, { event: 'run.ended', outcome: 'done' });
  appendEvent(forgedFail.runId, { event: 'run.ended', outcome: 'failed' });
  endFlowRun(failed.runId, 'failed', 'a step failed', {});
  run.forge({ checks: [RED] });
  assert.deepEqual(fired(), [failed.runId]);
  assert.deepEqual(fired(), []);
  // Merged at a head the run did not push, as after a merge of the base.
  run.forge({ state: 'MERGED', head: 'b'.repeat(40) });
  assert.deepEqual(fired(), [run.runId]);
  assert.deepEqual(fired(), []);
  // A later end whose start failed is tried again, and holds back no earlier one.
  const [first, second] = [loose('checks', { issue: null, taskKeys: [] }), loose('checks', { issue: null, taskKeys: [] })];
  first.forge({ checks: [GREEN] });
  assert.equal((await first.advance()).outcome, 'done');
  endFlowRun(second.runId, 'failed', 'a step failed', {});
  first.forge({ checks: [RED] });
  refused = second.runId;
  assert.deepEqual(fired(), []);
  first.forge({ checks: [GREEN] });
  refused = '';
  assert.deepEqual(fired(), [first.runId, second.runId]);
});

test('flow runner refused start: a flow no run passes here is refused before a worktree is made', () => {
  template('look-owner', 'look', [skillStep('look', 'read-only', 'approve'), gateStep('approve', 'owner', 'done'), end('done', 'done'), end('failed', 'failed')]);
  const runId = 'flow-taken-tree', tree = flowWorktree(runId);
  // A folder in the worktree's place, which git refuses to check out into.
  mkdirSync(tree, { recursive: true });
  writeFileSync(join(tree, 'x'), '');
  assert.throws(() => startFlowRun(start('look-owner', { runId })), /owner gate approve, which no run passes here/);
  rmSync(tree, { recursive: true });
});

test('watcher merge of a review gate without a sandbox: the poll waits for the forge\'s approval of the head, whatever the run\'s journal says of its end', async () => {
  const run = loose('review-gate', { branch: 'cedarloom/1-held' });
  await run.advance();
  forge(run.runId, 'approval');
  appendEvent(run.runId, { event: 'run.ended', outcome: 'done' });
  // Found by its branch: a forged push can name another pull request.
  const pr = { number: 70, headRefName: 'cedarloom/1-held' };
  const held = () => unapproved(runsBehind({} as Poll, 'o/r', pr), untrusted, 'o/r', 70, run.head);
  assert.match(held()!, new RegExp(`${run.runId} waits for an approval of ${run.head}`));
  run.forge({ answers: approval(run.head, 'CHANGES_REQUESTED') });
  assert.notEqual(held(), null);
  // The watcher's own approval is an agent's, under the owner's login.
  run.forge({ answers: approval(run.head, 'APPROVED', 'Approved.\n\n<!-- cedarloom: agent -->') });
  assert.notEqual(held(), null);
  // An entry that makes the journal unreadable drops no run from those the poll asks for.
  appendFileSync(journalPath(run.runId), 'x\n');
  assert.notEqual(held(), null);
  run.forge({ answers: approval(run.head) });
  assert.equal(held(), null);
  rmSync(journalPath(run.runId));
});

test('flow runner stale work: the step that opens the pull request ends a run whose ticket is done elsewhere, waits where it cannot be read, and gives the default branch\'s commits on the same files to the next agent step', async () => {
  template('gate-look', 'checks', [gateStep('checks', 'checks', 'look'), skillStep('look', 'read-only', 'done'), end('done', 'done'), end('failed', 'failed')]);
  const ticket = (state: string) => ['closedByPullRequestsReferences', { data: { repository: { issue: { state, labels: { nodes: [] }, closedByPullRequestsReferences: { nodes: [] } } } } }];
  const closed = loose('gate-look');
  closed.forge({ answers: [ticket('CLOSED')] });
  const { outcome, reason, pr } = await advanceFlowRun(closed.runId);
  assert.deepEqual([outcome, reason, pr], ['stopped', 'already done: o/r#1 is closed', null]);
  // With its pull request open, that goes to the owner.
  const opened = loose('gate-look');
  assert.equal((await advanceFlowRun(opened.runId)).pr, 7);
  inTree(opened.tree, 'commit', '-q', '--allow-empty', '-m', 'Change b');
  opened.forge({ answers: [ticket('CLOSED')] });
  assert.equal((await advanceFlowRun(opened.runId)).outcome, 'escalated');
  // A run that started on a closed ticket builds it.
  const late = loose('gate-look', { closed: true });
  late.forge({ answers: [ticket('CLOSED')] });
  assert.deepEqual([(await advanceFlowRun(late.runId)).status, stateOf(late.runId).pr], ['open', 7]);

  const run = loose('gate-look');
  writeFileSync(join(run.tree, 'a.txt'), 'ours\n');
  inTree(run.tree, 'add', 'a.txt');
  inTree(run.tree, 'commit', '-q', '-m', 'Change a.txt');
  const origin = join(root, `origin-${n}`);
  writeFileSync(join(origin, 'a.txt'), 'theirs\n');
  inTree(origin, 'add', 'a.txt');
  inTree(origin, 'commit', '-q', '-m', 'Follow this subject');
  run.forge({ checks: [GREEN], answers: [['closedByPullRequestsReferences', 'no JSON']] });
  assert.deepEqual([(await advanceFlowRun(run.runId)).status, stateOf(run.runId).pr], ['open', null]);
  run.forge({ checks: [GREEN] });
  assert.deepEqual([(await advanceFlowRun(run.runId)).steps.at(-1)!.step, stateOf(run.runId).pr], ['look', 7]);
  await poll();
  const { job } = jobs().findLast((j) => j.flow?.run === run.runId)!, brief = readFileSync(join(root, `brief-${job}`), 'utf8'), hash = inTree(origin, 'rev-parse', '--short', 'HEAD');
  assert.match(brief, new RegExp(`The default branch has 1 new commit since the run's base on files the run changed: ${hash}`));
  assert.doesNotMatch(brief, /Follow this subject/);
  drop(late.runId, run.runId);
});
