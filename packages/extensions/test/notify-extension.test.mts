import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';

test('notify.providers: each approved extension notify provider gets the notice; one that fails or is unapproved is logged and stops none', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'notify-ext-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, XDG_STATE_HOME: join(root, 'state') };
  // extensionNotify reads the extension store of this process's state folder.
  const before = process.env['XDG_STATE_HOME'];
  t.after(() => { if (before === undefined) delete process.env['XDG_STATE_HOME']; else process.env['XDG_STATE_HOME'] = before; });
  process.env['XDG_STATE_HOME'] = env.XDG_STATE_HOME;
  const got = join(root, 'got.json');
  const unapprovedRan = join(root, 'unapproved-ran');
  installSessionProvider('console.log(JSON.stringify({ sent: false, reason: "no channel" }));\n', { id: 'fails', provider: 'p', capability: 'notify', env });
  installSessionProvider(`import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(unapprovedRan)}, 'ran'); console.log('{"sent":true}');\n`, { id: 'unapproved', provider: 'p', capability: 'notify', approved: false, env });
  installSessionProvider(`import { writeFileSync } from 'node:fs'; writeFileSync(${JSON.stringify(got)}, JSON.stringify(process.argv.slice(2))); console.log('{"sent":true}');\n`, { id: 'chat', provider: 'post', capability: 'notify', env });
  const user = join(root, 'cedarloom.json');
  writeFileSync(user, JSON.stringify({ notify: { providers: ['fails/p', 'unapproved/p', 'chat/post'] } }));
  const { extensionNotify } = await import('../src/notify.mts');

  const logged: [string | undefined, string][] = [];
  const given = { title: 'CedarLoom', body: 'acme/widget#7 needs you', kind: 'needs-human', repo: 'acme/widget', number: 7, url: 'https://github.com/acme/widget/issues/7' };
  const sent = await extensionNotify.send(given, user, (line, level) => logged.push([level, line]));

  assert.deepEqual(JSON.parse(readFileSync(got, 'utf8')), ['send', JSON.stringify(given)]);
  assert.deepEqual(sent.map((s) => [s.to, s.failed === null]), [['fails/p', false], ['unapproved/p', false], ['chat/post', true]]);
  assert.throws(() => readFileSync(unapprovedRan), { code: 'ENOENT' });
  assert.deepEqual(logged.map(([level, line]) => [level, line.split(':')[0]]), [['warn', 'fails/p notification not sent'], ['warn', 'unapproved/p notification not sent']]);
  assert.match(logged[0]![1], /no channel$/);
});
