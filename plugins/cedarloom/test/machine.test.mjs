import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readings, step } from '../watcher/machine.mts';

// A podman that answers each call by its first two arguments; an Error with a status stands for a failed exit.
const podman = (answers) => (args) => {
  const out = answers[args.slice(0, 2).join(' ')] ?? answers[args[0]];
  if (out instanceof Error) throw out;
  return out;
};
const exit = (status) => Object.assign(new Error('Cannot connect to Podman at /Users/x/.local/share/containers/podman.sock'), { status });

test('machine checks: Podman answers, and a Podman machine\'s disk is under 80 %', () => {
  assert.deepEqual(readings(podman({ info: exit(125) })), [{ check: 'Podman answers', ok: false, value: 'exit 125', command: 'podman info' }]);
  assert.deepEqual(readings(podman({ info: 'arm64', 'machine list': '' })), [{ check: 'Podman answers', ok: true, value: 'answers', command: 'podman info' }]);
  const disk = (pcent) => readings(podman({ info: 'arm64', 'machine list': 'podman-machine-default\n', 'machine ssh': `Use%\n ${pcent}%\n` }))[1];
  assert.deepEqual(disk(79), { check: 'Podman VM disk', ok: true, value: '79 % used, limit 80 %', command: 'podman machine ssh df -h /' });
  assert.equal(disk(80).ok, false);
});

test('machine incident: one notification at its start and one at its recovery', () => {
  const failed = [{ check: 'Podman VM disk', ok: false, value: '91 % used, limit 80 %', command: 'podman machine ssh df -h /' }];
  const opened = step(null, failed);
  assert.equal(opened.notification, 'Machine incident: Podman VM disk failed (91 % used, limit 80 %). Look further: podman machine ssh df -h /');
  assert.deepEqual(step(opened.incident, failed), { incident: opened.incident, notification: null });
  const passed = [{ check: 'Podman answers', ok: true, value: 'answers', command: 'podman info' }, { check: 'Podman VM disk', ok: true, value: '42 % used, limit 80 %', command: 'podman machine ssh df -h /' }];
  assert.deepEqual(step(opened.incident, passed), { incident: null, notification: 'Machine incident over: Podman VM disk passes (42 % used, limit 80 %). Look further: podman machine ssh df -h /' });
  assert.deepEqual(step(null, passed), { incident: null, notification: null });
});
