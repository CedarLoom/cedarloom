import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import type { Incident } from '../src/machine.mts';

test('watcher machine check: with containerEngine podman, a Podman that does not answer gets one machine start and a notification at the incident\'s start and end', async () => {
  const root = mkdtempSync(join(tmpdir(), 'watcher-machine-'));
  process.env['XDG_STATE_HOME'] = join(root, 'state');
  process.env['XDG_CONFIG_HOME'] = join(root, 'config');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const calls = join(root, 'calls');
  const notes = join(root, 'notes');
  const up = join(root, 'up');
  // podman info fails until `podman machine start` has run.
  const script = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  script('podman', `echo "$*" >> '${calls}'\ncase "$1 $2" in\n  "machine list") printf 'dev\\ttrue\\n' ;;\n  "machine start") touch '${up}' ;;\n  "machine ssh") echo ' 10%' ;;\n  *) [ -f '${up}' ] || exit 125 ;;\nesac`);
  // The desktop notifiers record the text, their last argument.
  for (const name of ['osascript', 'notify-send']) script(name, `for a; do last="$a"; done\necho "$last" >> '${notes}'`);
  process.env['PATH'] = `${bin}:${process.env['PATH']}`;
  const { checkMachine } = await import('../src/poll/machine-checks.mts');
  const machine: { incident: Incident | null } = { incident: null };
  // Read through a call, as the null assertion below narrows the property.
  const incident = (): Incident | null => machine.incident;
  // Without containerEngine the failing Podman is not this machine's engine: nothing is checked.
  await checkMachine(machine);
  assert.equal(machine.incident, null);
  assert.equal(existsSync(calls), false);
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ containerEngine: 'podman' }));
  await checkMachine(machine);
  assert.equal(incident()?.reading.check, 'Podman answers');
  for (let i = 0; i < 100 && !existsSync(up); i++) await sleep(50);
  await checkMachine(machine);
  assert.equal(machine.incident, null);
  assert.equal(readFileSync(calls, 'utf8').split('\n').filter((c) => c === 'machine start').length, 1);
  assert.deepEqual(readFileSync(notes, 'utf8').trim().split('\n'), [
    'Machine incident: Podman answers failed (exit 125). Look further: podman info',
    'Machine incident over: Podman answers passes (answers). Look further: podman info',
  ]);
});

test('watcher machine check: with containerEngine docker, a Podman incident ends, a Docker that does not answer opens an incident on docker info and runs no machine start', async () => {
  const root = mkdtempSync(join(tmpdir(), 'watcher-docker-'));
  process.env['XDG_STATE_HOME'] = join(root, 'state');
  process.env['XDG_CONFIG_HOME'] = join(root, 'config');
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const calls = join(root, 'calls');
  const up = join(root, 'up');
  const script = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  script('docker', `echo "docker $*" >> '${calls}'\n[ -f '${up}' ] || exit 1`);
  script('podman', `echo "podman $*" >> '${calls}'`);
  for (const name of ['osascript', 'notify-send']) script(name, 'exit 0');
  process.env['PATH'] = `${bin}:${process.env['PATH']}`;
  mkdirSync(join(root, 'config', 'cedarloom'), { recursive: true });
  writeFileSync(join(root, 'config', 'cedarloom', 'cedarloom.json'), JSON.stringify({ containerEngine: 'docker' }));
  const { checkMachine } = await import('../src/poll/machine-checks.mts');
  // An incident Podman left open, before containerEngine named Docker, ends.
  const machine = { incident: { reading: { check: 'Podman VM disk', ok: false, value: '97% used', command: 'podman machine list, then podman machine ssh <running machine> df -h /' }, started: true } };
  await checkMachine(machine);
  assert.deepEqual(machine.incident?.reading, { check: 'Docker answers', ok: false, value: 'exit 1', command: 'docker info' });
  writeFileSync(up, '');
  await checkMachine(machine);
  assert.equal(machine.incident, null);
  assert.equal(readFileSync(calls, 'utf8').includes('podman'), false);
});

test('watcher heartbeat: one GET to the URL notify.heartbeat names, to <url>/fail during a machine incident, none without the key; a failed ping is logged without the URL', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'watcher-heartbeat-'));
  process.env['XDG_STATE_HOME'] = join(root, 'state');
  process.env['XDG_CONFIG_HOME'] = join(root, 'config');
  const { heartbeat } = await import('../src/records/pulls.mts');
  const file = join(root, 'cedarloom.json');
  const sent: string[] = [];
  let answer = () => new Response('OK');
  t.mock.method(globalThis, 'fetch', async (url: string, init?: { method?: string; body?: string }) => { sent.push(`${init?.method ?? 'GET'} ${url}`); return answer(); });
  const logged = t.mock.method(console, 'log', () => {});
  writeFileSync(file, JSON.stringify({}));
  await heartbeat(file, false);
  await heartbeat(undefined, false);
  const address = join(root, 'ping-url');
  writeFileSync(address, 'https://hc-ping.com/secret-uuid\n', { mode: 0o600 });
  writeFileSync(file, JSON.stringify({ notify: { heartbeat: { file: address } } }));
  await heartbeat(file, false);
  await heartbeat(file, true);
  assert.deepEqual(sent, ['GET https://hc-ping.com/secret-uuid', 'GET https://hc-ping.com/secret-uuid/fail']);
  answer = () => { throw new Error('getaddrinfo ENOTFOUND hc-ping.com'); };
  await heartbeat(file, false);
  answer = () => new Response('', { status: 404 });
  await heartbeat(file, false);
  // A file that holds no https URL sends nothing, and the ping counts as failed.
  writeFileSync(address, 'http://hc-ping.com/secret-uuid');
  const { HEARTBEAT } = await import('../src/common.mts');
  mkdirSync(dirname(HEARTBEAT), { recursive: true });
  await heartbeat(file, true);
  assert.equal(JSON.parse(readFileSync(HEARTBEAT, 'utf8')).sent, false);
  assert.ok(sent.every((s) => !s.includes('http://')), sent.join('\n'));
  const lines = logged.mock.calls.map((c) => String(c.arguments[0]));
  assert.ok(lines.some((l) => l.endsWith('heartbeat not sent: getaddrinfo ENOTFOUND hc-ping.com')), lines.join('\n'));
  assert.ok(lines.some((l) => l.endsWith('heartbeat not sent: HTTP 404')), lines.join('\n'));
  assert.ok(lines.some((l) => l.endsWith('heartbeat not sent: notify.heartbeat gives no https URL with a path and no user, query or fragment')), lines.join('\n'));
  assert.ok(lines.every((l) => !l.includes('secret-uuid')), lines.join('\n'));
});

test('watcher command notice: notify.command gets the notice as one JSON line on stdin; a failing command is logged by its exit alone', async () => {
  const root = mkdtempSync(join(tmpdir(), 'watcher-command-'));
  const out = join(root, 'out');
  const program = join(root, 'notice');
  writeFileSync(program, `#!/bin/sh\ncat >> '${out}'\nexit "$1"\n`);
  chmodSync(program, 0o755);
  const user = join(root, 'cedarloom.json');
  const lines: string[] = [];
  const log = (line: string) => lines.push(line);
  const { command } = await import('@cedarloom/providers/notify/command');
  writeFileSync(user, JSON.stringify({ notify: { command: [program, '0'] } }));
  const given = { title: 'CedarLoom', body: 'CedarLoom owner step, needs-human: owner/repo#7', kind: 'needs-human', repo: 'owner/repo', number: 7, url: 'https://github.com/owner/repo/issues/7' };
  await command.send(given, user, log);
  assert.deepEqual(readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)), [given]);
  assert.deepEqual(lines, []);
  writeFileSync(user, JSON.stringify({ notify: { command: [program, '3', 'https://hooks.example/secret-token'] } }));
  await command.send({ title: 'CedarLoom', body: 'Machine incident over', kind: 'machine recovery' }, user, log);
  assert.deepEqual(lines, ['command notification not sent: exit 3']);
});
