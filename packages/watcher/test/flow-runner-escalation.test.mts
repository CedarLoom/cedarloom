import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { root, advanceFlowRun, startFlowRun, appendEvent, readJournal, watcher, clone, inTree, start, built } from './flow-runner-env.mts';

const { footprintBetween } = await import('../src/footprint.mts');


test('flow runner post-diff escalation: a build that changes a sensitive path raises the run to critical, whose security review then runs; one that does not keeps its class', async () => {
  const config = join(root, 'config', 'cedarloom', 'cedarloom.json'), before = readFileSync(config, 'utf8');
  const select = (rules: object[]) => writeFileSync(config, JSON.stringify({ ...JSON.parse(before), flow: { select: rules } }));
  try {
    select([{ when: { risk: ['critical'] }, template: 'guarded' }]);
    let state = await built('.github/workflows/ci.yml');
    assert.deepEqual(state.escalations.map((e) => [e.fromRisk, e.toRisk, e.changedPaths]), [['medium', 'critical', ['.github/workflows/ci.yml']]]);
    assert.equal(state.risk, 'critical');
    assert.deepEqual(state.steps.map((s) => [s.step, s.status]), [['build', 'ok'], ['security', 'running']]);
    state = await built('src/b.js');
    assert.deepEqual([state.risk, state.escalations, state.outcome], ['medium', [], 'escalated']);
    assert.deepEqual(state.steps.map((s) => s.step), ['build']);
    // flow.select picks again for the files the build changed: a template that asks for more is taken, at the same class, and one that
    // asks for less is not.
    select([{ when: { paths: ['docs/**'] }, template: 'guarded-strict' }, { when: { paths: ['src/**'] }, template: 'guarded' }]);
    state = await built('docs/a.md');
    assert.deepEqual([state.risk, state.template, state.escalations.map((e) => [e.fromRisk, e.toRisk, e.template])], ['medium', 'guarded-strict', [['medium', 'medium', 'guarded-strict']]]);
    assert.deepEqual(state.steps.map((s) => [s.step, s.status]), [['build', 'ok'], ['security', 'running']]);
    state = await built('src/c.js', 'guarded-strict');
    assert.deepEqual([state.template, state.escalations], ['guarded-strict', []]);
    assert.deepEqual(state.steps.map((s) => [s.step, s.status]), [['build', 'ok'], ['security', 'running']]);
  } finally { writeFileSync(config, before); }
});

test('flow runner footprint escalation: a diff over the threshold raises the run one class, whatever attributes its worker writes; a lockfile-only diff or no threshold does not', async () => {
  // The threshold, as an earlier run kept it for the hour.
  const threshold = (value: number | null) => writeFileSync(join(watcher, 'footprint.json'), JSON.stringify({ at: Date.now(), threshold: value }));
  const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}\n`).join('');
  threshold(5);
  let state = await built('src/big.js', 'guarded', lines(8));
  assert.deepEqual(state.escalations.map((e) => [e.fromRisk, e.toRisk]), [['medium', 'high']]);
  assert.equal(state.risk, 'high');
  // A diff at the threshold is not over it.
  state = await built('src/small.js', 'guarded', lines(5));
  assert.deepEqual([state.risk, state.escalations], ['medium', []]);
  // With no threshold nothing escalates.
  threshold(null);
  state = await built('src/big.js', 'guarded', lines(8));
  assert.deepEqual([state.risk, state.escalations], ['medium', []]);
  const dir = clone(), before = inTree(dir, 'rev-parse', 'HEAD');
  const footprint = (file: string, text: string) => {
    writeFileSync(join(dir, file), text);
    inTree(dir, 'add', file);
    inTree(dir, 'commit', '-q', '-m', file);
    const found = footprintBetween(dir, before, 'HEAD');
    inTree(dir, 'reset', '-q', '--hard', before);
    return found;
  };
  // A NUL byte makes git read a file as binary, which hides its lines: the footprint is unreadable, and over.
  assert.equal(footprint('src/nul.js', `${lines(8)}\0`), Infinity);
  assert.equal(footprint('package-lock.json', lines(50)), 0);
  // An untracked attributes file that hides the diff does not hide the lines.
  writeFileSync(join(dir, '.gitattributes'), '* -diff\n');
  assert.equal(footprint('src/hidden.js', lines(8)), 8);
});

test('flow runner config fingerprint: runs under one config end with the same fingerprint, and a changed gate changes it', async () => {
  const fingerprint = async () => {
    const runId = startFlowRun(start('check-approve'));
    const open = await advanceFlowRun(runId);
    appendEvent(runId, { event: 'gate.resolved', gateId: 'approve.1', decision: 'approved', actor: 'owner', authenticated: true, headSha: open.gates['approve.1']!.headSha });
    await advanceFlowRun(runId, { untrusted: () => null });
    return readJournal(runId).events.find((e) => e.event === 'run.ended')!.configFingerprint;
  };
  const config = join(root, 'config', 'cedarloom', 'cedarloom.json'), before = readFileSync(config, 'utf8');
  const first = await fingerprint();
  assert.match(first!, /^[0-9a-f]{16}$/);
  assert.equal(await fingerprint(), first);
  writeFileSync(config, JSON.stringify({ ...JSON.parse(before), flow: { gates: { high: { fixRounds: 3 } } } }));
  try {
    assert.notEqual(await fingerprint(), first);
  } finally { writeFileSync(config, before); }
});
