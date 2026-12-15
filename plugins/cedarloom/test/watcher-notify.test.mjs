import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('watcher owner step notifies once: one notice per kind and number to the desktop and ntfy, with its kind, repository, number and link; a repeat poll sends nothing', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'watcher-notify-'));
  process.env.XDG_STATE_HOME = join(root, 'state');
  process.env.XDG_CONFIG_HOME = join(root, 'config');
  // The watcher's state folder, which its start makes.
  mkdirSync(join(root, 'state', 'cedarloom', 'watcher'), { recursive: true });
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const notes = join(root, 'notes');
  // The desktop notifiers record the text, their last argument.
  for (const name of ['osascript', 'notify-send']) { writeFileSync(join(bin, name), `#!/bin/sh\nfor a; do last="$a"; done\necho "$last" >> '${notes}'\n`); chmodSync(join(bin, name), 0o755); }
  process.env.PATH = `${bin}:${process.env.PATH}`;
  const user = join(root, 'cedarloom.json');
  writeFileSync(user, JSON.stringify({ notify: { ntfy: 'https://ntfy.sh/cl-topic' } }));
  const posted = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => { posted.push(`${init.method} ${url} ${init.body}`); return new Response('OK'); });
  t.mock.method(console, 'log', () => {});
  const { ownerStep, sendNotices } = await import('../watcher/cedarloom.mts');

  ownerStep('needs-owner', 'acme/widget', 7);
  ownerStep('owner merge', 'acme/widget', 8);
  await sendNotices(user);
  // The next poll meets the same steps again.
  ownerStep('needs-owner', 'acme/widget', 7);
  ownerStep('owner merge', 'acme/widget', 8);
  await sendNotices(user);

  const sent = ['CedarLoom owner step, needs-owner: acme/widget#7 https://github.com/acme/widget/issues/7', 'CedarLoom owner step, owner merge: acme/widget#8 https://github.com/acme/widget/issues/8'];
  assert.deepEqual(posted, sent.map((text) => `POST https://ntfy.sh/cl-topic ${text}`));
  assert.deepEqual(readFileSync(notes, 'utf8').trim().split('\n'), sent);
  assert.ok(existsSync(join(root, 'state', 'cedarloom', 'watcher', 'notices.json')));
});
