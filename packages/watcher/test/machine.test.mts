import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readings, step } from '../src/machine.mts';

// A podman that answers each call by its first two arguments and records them; an Error with a status stands for a failed exit.
const podman = (answers: Record<string, string | Error>, calls: string[][] = []): Parameters<typeof readings>[0] => (args: string[]) => {
  calls.push(args);
  const out = answers[args.slice(0, 2).join(' ')] ?? answers[args[0]!];
  if (out instanceof Error) throw out;
  return out!;
};
const exit = (status: number) => Object.assign(new Error('Cannot connect to Podman at /Users/x/.local/share/containers/podman.sock'), { status });
const results = (list: ReturnType<typeof readings>) => list.map(({ check, ok }) => [check, ok]);

test('machine checks: Podman answers, and its running machine\'s disk is under 80 %', () => {
  const machine = { 'machine list': 'dev\ttrue\npodman-machine-default*\tfalse\n', info: 'arm64' };
  assert.deepEqual(results(readings(podman({ ...machine, info: exit(125) }), false)), [['Podman answers', false]]);
  const disk = (pcent: number, calls?: string[][]) => readings(podman({ ...machine, 'machine ssh': `Use%\n ${pcent}%\n` }, calls), false);
  const calls: string[][] = [];
  assert.deepEqual(results(disk(79, calls)), [['Podman answers', true], ['Podman VM disk', true]]);
  assert.deepEqual(calls.at(-1), ['machine', 'ssh', 'dev', 'df --output=pcent /']);
  assert.deepEqual(results(disk(80)), [['Podman answers', true], ['Podman VM disk', false]]);
  // No running Podman machine: Podman only answers, or not.
  assert.deepEqual(results(readings(podman({ 'machine list': '', info: exit(125) }), false)), [['Podman answers', false]]);
  // A failed machine list outside Linux is no empty list: Podman does not answer.
  assert.deepEqual(results(readings(podman({ 'machine list': exit(125), info: 'arm64' }), false)), [['Podman answers', false]]);
  assert.deepEqual(results(readings(podman({ 'machine list': exit(125), info: 'amd64' }), true)), [['Podman answers', true]]);
});

test('machine incident: one notification at its start and one at its recovery, with no path', () => {
  const failed = [{ check: 'Podman answers', ok: false, value: 'exit 125', command: 'podman info' }];
  const opened = step(null, failed);
  assert.ok(opened.incident);
  assert.match(opened.notification!, /Podman answers.*exit 125.*podman info/);
  assert.equal(step(opened.incident, failed).notification, null);
  // A poll that no longer reads the failed check, and reads no other failing, ends the incident.
  const disk = step(null, [{ check: 'Podman VM disk', ok: false, value: 'not read, no answer in time', command: 'podman machine ssh' }]);
  assert.deepEqual(step(disk.incident, [{ check: 'Podman answers', ok: true, value: 'answers', command: 'podman info' }]), { incident: null, notification: 'Machine incident over: Podman VM disk is no longer read, and no check fails. Look further: podman machine ssh' });
  const closed = step(opened.incident, [{ check: 'Podman answers', ok: true, value: 'answers', command: 'podman info' }]);
  assert.equal(closed.incident, null);
  assert.match(closed.notification!, /Podman answers.*podman info/);
  assert.equal(step(null, []).notification, null);
  assert.doesNotMatch(results(readings(podman({ 'machine list': 'x\ttrue', info: exit(125) }), false)).join() + opened.notification, /\/Users/);
});
