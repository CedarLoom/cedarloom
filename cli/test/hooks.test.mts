import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { CLI, PLUGINS, VERSION } from './fixtures.mts';
import { testFolder } from '../../packages/shared/test/temp.mts';

const SECRET = 'example-shared-secret-1234567890';

function makeEnv(hooks?: object) {
  const home = testFolder('cli-hooks-'), config = join(home, 'config', 'cedarloom', 'cedarloom.json'), secret = join(home, 'secret');
  mkdirSync(join(home, 'claude', 'plugins'), { recursive: true });
  writeFileSync(join(home, 'claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'cedarloom@cedarloom': [{ scope: 'user', installPath: join(PLUGINS, 'cedarloom'), version: VERSION }] } }));
  mkdirSync(dirname(config), { recursive: true });
  writeFileSync(config, JSON.stringify({ repos: { 'acme/app': { workMode: 'active' } }, ...(hooks ? { hooks } : {}) }));
  writeFileSync(secret, `${SECRET}\n`);
  chmodSync(secret, 0o600);
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: join(home, 'claude'), XDG_CONFIG_HOME: join(home, 'config'), XDG_STATE_HOME: join(home, 'state'), XDG_DATA_HOME: join(home, 'data'), PATH: `${dirname(process.execPath)}:${process.env['PATH'] ?? ''}` };
  delete env['CLAUDE_CODE_PLUGIN_CACHE_DIR'];
  let printed = '';
  const cli = (...args: string[]) => new Promise<{ status: number | null; text: string }>((done) => {
    const child = spawn(process.execPath, [CLI, 'hooks', ...args], { cwd: home, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    for (const out of [child.stdout, child.stderr]) out.setEncoding('utf8').on('data', (d: string) => { text += d; });
    child.on('close', (status) => { printed += text; done({ status, text }); });
  });
  return { home, secret, cli, printed: () => printed, sources: () => JSON.parse(readFileSync(config, 'utf8')).hooks?.sources };
}
const FIELDS = ['--repo', 'acme/app', '--title', 'event.title'];

test('hooks cli: add, list, test and remove manage a sender and never print its secret', async (t) => {
  // Answers as the intake does a GET for a sender it knows.
  const intake = createServer((req, res) => res.writeHead(req.url === '/hooks/ci' && req.method === 'GET' ? 405 : 404).end());
  await new Promise<void>((done) => { intake.listen(0, '127.0.0.1', done); });
  t.after(() => { if (intake.listening) intake.close(); });
  const { port } = intake.address() as AddressInfo;
  const { home, secret, cli, printed, sources } = makeEnv({ port });
  const added = await cli('add', 'ci', ...FIELDS, '--link', 'event.url', '--hmac-header', 'X-Signature', '--secret-file', secret);
  assert.equal(added.status, 0, added.text);
  assert.deepEqual(sources(), { ci: { repo: 'acme/app', hmac: 'X-Signature', secret: { file: secret }, title: 'event.title', link: 'event.url' } });
  assert.notEqual((await cli('add', 'ci', ...FIELDS, '--standard', '--secret-file', secret)).status, 0);
  assert.match((await cli('list')).text, new RegExp(`^ci: http://127\\.0\\.0\\.1:${port}/hooks/ci -> acme/app; `));
  const payload = join(home, 'payload.json');
  writeFileSync(payload, JSON.stringify({ event: { title: 'Disk is full', url: 'https://ci.example.com/1' } }));
  const tested = await cli('test', 'ci', payload);
  assert.equal(tested.status, 0, tested.text);
  assert.match(tested.text, /Disk is full[\s\S]*https:\/\/ci\.example\.com\/1/);
  assert.deepEqual(JSON.parse((await cli('list', '--json')).text), { senders: [{ name: 'ci', url: `http://127.0.0.1:${port}/hooks/ci`, repo: 'acme/app' }] });
  assert.deepEqual(JSON.parse((await cli('test', 'ci', '--json')).text), { name: 'ci', url: `http://127.0.0.1:${port}/hooks/ci`, failed: null });
  intake.close();
  const down = await cli('test', 'ci', '--json');
  assert.equal(down.status, 1, down.text);
  assert.match(JSON.parse(down.text).failed, /^not listening for ci /);
  assert.equal((await cli('remove', 'ci')).status, 0);
  assert.deepEqual(sources(), {});
  assert.notEqual((await cli('test', 'ci')).status, 0);
  assert.doesNotMatch(printed(), new RegExp(SECRET));
});

test('hooks cli: a secret typed in place of a file, header or field, held in a command or refused by its check is never printed', async () => {
  const command = { file: process.execPath, args: ['-e', `console.log(${JSON.stringify(SECRET)})`] };
  const { secret, cli, printed, sources } = makeEnv({ port: 1024, sources: { ci: { repo: 'acme/app', standard: true, secret: { command: [command.file, ...command.args] }, title: 'title' } } });
  const wrong = [
    ['--standard', '--secret-file', SECRET],
    ['--standard', '--secret-file', secret, '--link', `${SECRET}!`],
    ['--token-header', `${SECRET}=`, '--secret-file', secret],
    ['--standard', '--secret-file', secret, SECRET],
  ];
  for (const args of wrong) assert.notEqual((await cli('add', 'other', ...FIELDS, ...args)).status, 0);
  assert.deepEqual(Object.keys(sources()), ['ci']);
  assert.match((await cli('list')).text, /secret command node/);
  // It is no Standard Webhooks secret, which the library's own error would quote.
  assert.notEqual((await cli('test', 'ci')).status, 0);
  assert.doesNotMatch(printed(), new RegExp(SECRET));
});
