import assert from 'node:assert/strict';
import type { SpawnSyncReturns } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parses, setup } from './fixtures.mts';

test('gate: its arguments, and the wrong ones refused', async () => {
  await parses([
    [['gate', 'approve', 'o/r#5', '--reason', '-1 point'], { name: 'gate', args: ['approve', 'o/r#5', '--reason=-1 point'] }],
    [['gate', 'approve', 'o/r#5'], { name: 'gate', args: ['approve', 'o/r#5'] }],
    [['gate', 'reject', 'o/r#5', '--head', 'abc', '--reason', 'not this one', '--json'], { name: 'gate', args: ['reject', 'o/r#5', '--head=abc', '--reason=not this one'], json: true }],
  ], [
    ['gate'], ['gate', 'approve'], ['gate', 'merge', 'o/r#5'], ['gate', 'approve', 'o/r'], ['gate', 'approve', 'o/r#5', 'x'],
    ['gate', 'approve', 'o/r#5', '--head'], ['gate', 'approve', 'o/r#5', '--reason', 'a', '--reason', 'b']
  ]);
});

// A home with the owner gate of o/r#9 at head a (gates), and gh reading the pull request's head from head.txt.
function ownerGate() {
  const { home, cli: plain } = setup('{}\n');
  const [a, b] = ['a'.repeat(40), 'b'.repeat(40)];
  const dir = join(home, 'state', 'cedarloom', 'watcher');
  // The owner gate the poll opened at head a in flow run flow-5 of issue 5, which pull request #9 holds, as the watcher writes it
  // (run-journal.mts ownerGate): its build worker j1 and the follow-up j2, each in sandbox as given, and j3 of another task; gh reads
  // the head from head.txt.
  const gates = (build?: string, followUp = build, other = 'srt') => {
    const job = (id: string, sandbox: string | undefined, over: object) => ({ job: id, sessionProvider: 'plain', repo: 'o/r', branch: 'feat/5-x', issue: 5, pr: 9, started: '2026-12-16T11:00:00Z', handled: true, ...(sandbox ? { sandbox } : {}), ...over });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'jobs.json'), JSON.stringify([job('j1', build, { flow: { run: 'flow-5', step: 'build', occurrence: 1 } }), job('j2', followUp, { followUp: true }), job('j3', other, { issue: 77, pr: 78, branch: 'feat/77-y' })]));
    const run = join(dir, 'runs', 'flow-5');
    rmSync(run, { recursive: true, force: true });
    mkdirSync(run, { recursive: true, mode: 0o700 });
    const at = '2026-12-16T10:00:00.000Z';
    writeFileSync(join(run, 'journal.jsonl'), [
      { event: 'run.started', repo: 'o/r', template: 'builtin/implement-review', risk: 'routine', issue: 5, pr: null, branch: 'feat/5-x', taskKeys: ['o/r#5'] },
      { event: 'pr.pushed', pr: 9, headSha: a },
      { event: 'gate.opened', gateId: `owner-${a}`, kind: 'owner', headSha: a },
    ].map((e, i) => `${JSON.stringify({ seq: i + 1, at, ...e })}\n`).join(''), { mode: 0o600 });
    return () => readFileSync(join(run, 'journal.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  };
  const bin = join(home, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\nread -r head < '${join(home, 'head.txt')}'\ncase "$*" in\n  "pr view 9 -R o/r --json "*) echo '{"number":9,"url":"https://github.com/o/r/pull/9","state":"OPEN","author":{"login":"me"},"body":"","headRefName":"feat/5-x","headRefOid":"'"$head"'","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"CLEAN","reviewDecision":"","autoMergeRequest":null,"createdAt":"2026-12-16T00:00:00Z","closedAt":null,"mergedAt":null,"mergeCommit":null}' ;;\n  *) exit 1 ;;\nesac\n`, { mode: 0o755 });
  const cli = plain.env({ PATH: `${bin}:${process.env['PATH']}` });
  const refused = (r: SpawnSyncReturns<string>, text: RegExp) => { assert.equal(r.status, 2, r.stderr); assert.match(r.stderr, text); };
  writeFileSync(join(home, 'head.txt'), `${a}\n`);
  return { home, dir, a, b, gates, cli, refused };
}

test('cli: gate refusals: gate refuses, exit 2, a task with no open gate, a gate on an older head, a --head that is not the gate\'s head and a task one of whose workers ran without a sandbox; approve resolves the open gate', () => {
  const { home, a, b, gates, cli, refused } = ownerGate();
  gates('srt');
  refused(cli('gate', 'approve', 'o/r#6'), /no open gate/);
  refused(cli('gate', 'approve', 'o/r#9', '--head', b), new RegExp(`--head ${b} is not the head of its gate, ${a}`));
  writeFileSync(join(home, 'head.txt'), `${b}\n`);
  refused(cli('gate', 'approve', 'o/r#5'), new RegExp(`its gate is on ${a}, an older head than ${b}`));
  writeFileSync(join(home, 'head.txt'), `${a}\n`);
  gates(undefined);
  refused(cli('gate', 'approve', 'o/r#5'), /worker j1 ran without a sandbox/);
  gates('srt', 'none');
  refused(cli('gate', 'reject', 'o/r#5'), /worker j2 ran without a sandbox/);
  // A worker of another task outside a sandbox could write this run journal too.
  let events = gates('srt', 'srt', 'none');
  refused(cli('gate', 'approve', 'o/r#5'), /worker j3 ran without a sandbox/);
  assert.equal(events().length, 3);
  events = gates('srt');
  refused(cli('gate', 'approve', 'o/r#5', '--head', 'abc'), /--head takes a full commit hash/);
  const approved = cli('gate', 'approve', 'o/r#5', '--head', a, '--json');
  assert.equal(approved.status, 0, approved.stderr);
  assert.deepEqual(JSON.parse(approved.stdout), { task: 'o/r#5', pr: 9, run: 'flow-5', gate: `owner-${a}`, head: a, decision: 'approved' });
  assert.deepEqual(events().slice(3).map((e) => [e.event, e.decision, e.headSha, e.authenticated]), [['gate.resolved', 'approved', a, true]]);
  refused(cli('gate', 'reject', 'o/r#5'), /no open gate/);
});

test('cli: gate refuses after a cleaned unsandboxed job: a worker without a sandbox that left jobs.json after the flow run started refuses approve, exit 2, and one that left before it does not', () => {
  const { dir, a, gates, cli, refused } = ownerGate();
  const record = join(dir, 'unsandboxed.json');
  // Every listed worker ran in a sandbox; #9's flow run flow-5 started 2026-12-16T10:00:00.000Z.
  gates('srt');
  writeFileSync(record, JSON.stringify({ job: 'loose', until: '2026-12-17T00:00:00.000Z' }));
  refused(cli('gate', 'approve', 'o/r#5'), /worker loose ran without a sandbox until 2026-12-17T00:00:00.000Z/);
  writeFileSync(record, '{');
  refused(cli('gate', 'approve', 'o/r#5'), /the record of the workers that ran without a sandbox is unreadable/);
  writeFileSync(record, JSON.stringify({ job: 'loose', until: '2026-12-15T00:00:00.000Z' }));
  const approved = cli('gate', 'approve', 'o/r#5', '--json');
  assert.equal(approved.status, 0, approved.stderr);
  assert.deepEqual(JSON.parse(approved.stdout), { task: 'o/r#5', pr: 9, run: 'flow-5', gate: `owner-${a}`, head: a, decision: 'approved' });
});
