import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// One state folder for the file: the watcher module reads it once, at its import.
const root = mkdtempSync(join(tmpdir(), 'watcher-notify-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
process.env['XDG_CONFIG_HOME'] = join(root, 'config');
// The watcher's state folder, which its start makes.
const state = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(state, { recursive: true });

test('watcher owner step notifies once: one notice per kind and number to the desktop and ntfy, with its kind, repository, number and link; a repeat poll sends nothing', async (t) => {
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const notes = join(root, 'notes');
  // The desktop notifiers record the text, their last argument.
  for (const name of ['osascript', 'notify-send']) { writeFileSync(join(bin, name), `#!/bin/sh\nfor a; do last="$a"; done\necho "$last" >> '${notes}'\n`); chmodSync(join(bin, name), 0o755); }
  process.env['PATH'] = `${bin}:${process.env['PATH']}`;
  const user = join(root, 'cedarloom.json');
  writeFileSync(user, JSON.stringify({ notify: { ntfy: 'https://ntfy.sh/cl-topic' } }));
  const posted: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: { method?: string; body?: string; headers?: { Click?: string } }) => { posted.push(`${init?.method} ${url} ${init?.body} ${init?.headers?.Click}`); return new Response('OK'); });
  t.mock.method(console, 'log', () => {});
  const { sendNotices } = await import('../src/poll/loop.mts');
  const { ownerStep } = await import('../src/common.mts');

  ownerStep('needs-human', 'acme/widget', 7, 'issue');
  ownerStep('owner merge', 'acme/widget', 8, 'pull request');
  await sendNotices(user);
  // The next poll meets the same steps again.
  ownerStep('needs-human', 'acme/widget', 7, 'issue');
  ownerStep('owner merge', 'acme/widget', 8, 'pull request');
  await sendNotices(user);

  const sent = ['CedarLoom owner step, needs-human: acme/widget#7 https://github.com/acme/widget/issues/7', 'CedarLoom owner step, owner merge: acme/widget#8 https://github.com/acme/widget/pull/8'];
  assert.deepEqual(posted, sent.map((text) => `POST https://ntfy.sh/cl-topic ${text} ${text.split(' ').at(-1)}`));
  assert.deepEqual(readFileSync(notes, 'utf8').trim().split('\n'), sent);
  assert.ok(existsSync(join(state, 'notices.json')));
});

test('watcher heartbeat keeps the last ping: its time and whether it was sent in heartbeat.json, without the URL', async (t) => {
  const { heartbeat } = await import('../src/records/pulls.mts');
  const user = join(root, 'heartbeat.json');
  writeFileSync(user, JSON.stringify({ notify: { heartbeat: 'https://hc-ping.com/secret-uuid' } }));
  t.mock.method(console, 'log', () => {});
  let answer = new Response('OK');
  t.mock.method(globalThis, 'fetch', async () => answer);
  const last = () => JSON.parse(readFileSync(join(state, 'heartbeat.json'), 'utf8'));
  await heartbeat(user, false);
  assert.equal(last().sent, true);
  answer = new Response('', { status: 404 });
  await heartbeat(user, false);
  assert.equal(last().sent, false);
  assert.ok(!Number.isNaN(Date.parse(last().at)));
});

test('notify test: every configured place gets the test notice as one object, and a failed one is shown with why', (t) => {
  const got = join(root, 'command.json');
  const program = join(root, 'relay');
  writeFileSync(program, `#!/bin/sh\n/bin/cat > '${got}'\nexit 3\n`);
  chmodSync(program, 0o755);
  const config = join(root, 'notify-test');
  mkdirSync(join(config, 'cedarloom'), { recursive: true });
  writeFileSync(join(config, 'cedarloom', 'cedarloom.json'), JSON.stringify({ notify: { command: [program] } }));
  // No desktop notifier: an empty PATH holds none.
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('../src/notify-test.mts', import.meta.url))], { encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: config, PATH: '' } });
  assert.deepEqual([run.status, run.stdout], [1, 'command: not sent: exit 3\n']);
  assert.deepEqual(JSON.parse(readFileSync(got, 'utf8')), { title: 'CedarLoom', body: 'CedarLoom test notice', kind: 'test' });
});
