import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileForm, httpClient, httpRunner, uploadBelow, uploadImages } from '../src/tracker/http.mts';

// The caller waits without its event loop, so the server is a process of its own.
const SERVER = `require('node:http').createServer((q, r) => {
  let body = '';
  q.setEncoding('latin1').on('data', (d) => { body += d; }).on('end', () => {
    if (q.url === '/moved') { r.writeHead(302, { location: '/echo' }); r.end(); return; }
    r.writeHead(q.url === '/missing' ? 404 : 200, { 'X-Method': q.method });
    r.end(JSON.stringify({ body, token: q.headers.authorization ?? null }));
  });
}).listen(0, '127.0.0.1', function () { console.log(this.address().port); });`;

test('tracker http: the default runner answers each request in turn with its status, headers and body, and follows no redirect', async (t) => {
  const server = spawn(process.execPath, ['-e', SERVER], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => server.kill());
  const [port] = await once(server.stdout, 'data') as [Buffer];
  const http = httpClient(httpRunner(), () => ({ api: `http://127.0.0.1:${port.toString().trim()}`, headers: { Authorization: 'token t' } }));
  const sent = http.send<{ body: string; token: string }>('POST', '/echo', { body: { a: 1 } });
  assert.deepEqual([sent.status, sent.headers['x-method'], sent.data], [200, 'POST', { body: '{"a":1}', token: 'token t' }]);
  const dir = mkdtempSync(join(tmpdir(), 'http-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'a.png'), Buffer.from([0x89, 0x50, 0x00, 0xff, 0x0a]));
  const form = http.send<{ body: string }>('POST', '/echo', fileForm('attachment', join(dir, 'a.png'))).data.body;
  assert.match(form, /^--(\S+)\r\nContent-Disposition: form-data; name="attachment"; filename="a\.png"\r\nContent-Type: application\/octet-stream\r\n\r\n\x89P\0\xff\n\r\n--\1--\r\n$/);
  assert.throws(() => http.get('/missing'), { status: 404 });
  assert.throws(() => http.get('/moved'), { status: 302 });
  assert.deepEqual(http.get('/echo'), { body: '', token: 'token t' });
  assert.throws(() => httpRunner()(['GET', 'http://example.com/']), /use https/);
  // A token with a line break is refused, and no error quotes it.
  assert.throws(() => http.send('GET', '/echo', { headers: { Authorization: 'token one\ntwo' } }), (e: Error) => /not valid/.test(e.message) && !/one|two/.test(e.message));
});

test('tracker http: a 429 holds the calls of every client to that host until its Retry-After has passed, and none to another host', () => {
  const asked: string[] = [];
  let clock = 1_797_400_000_000, limited = true;
  const run = (args: string[]) => {
    asked.push(args[1]!);
    return JSON.stringify(limited && args[1]!.includes('//a.example/') ? { status: 429, headers: { 'Retry-After': '45' }, body: '' } : { status: 200, headers: {}, body: '{}' });
  };
  const client = () => httpClient(run, () => ({ api: '', headers: {} }), { now: () => clock });
  assert.throws(() => client().get('https://a.example/1'), /HTTP 429.*Retry-After: 45s/);
  limited = false;
  clock += 44_000;
  assert.throws(() => client().send('POST', 'https://a.example/2'), /HTTP 429.*Retry-After: 1s/);
  assert.throws(() => client().get('https://a.example/3', { cached: true }), /HTTP 429/);
  assert.throws(() => client().text('https://a.example/4'), /HTTP 429/);
  client().get('https://b.example/5');
  clock += 1000;
  client().get('https://a.example/6');
  assert.deepEqual(asked, ['https://a.example/1', 'https://b.example/5', 'https://a.example/6']);
});

test('tracker http: an upload address counts only below the configured forge, and no error quotes it', () => {
  assert.equal(uploadBelow('https://git.example.com/gitea', 'https://git.example.com/gitea/attachments/1'), 'https://git.example.com/gitea/attachments/1');
  for (const address of ['https://evil.example/gitea/secret', 'https://git.example.com.evil.example/gitea/secret', 'https://git.example.com/gitea@evil.example/secret', 'https://git.example.com/gitea/../secret',
    'https://user:secret@git.example.com/gitea/a', 'http://git.example.com/gitea/secret', 'https://git.example.com/gitea/a)[secret](b', '/gitea/secret', undefined])
    assert.throws(() => uploadBelow('https://git.example.com/gitea', address), (e: Error) => /not below/.test(e.message) && !/secret|evil/.test(e.message), String(address));
});

test('tracker http: an upload that fails part way still writes the body, with the links made until then', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'http-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'body.md'), '![A](pics/a.png) ![A](<./pics/a.png>) ![B](pics/b.png) ![Other](pics/xa.png) pics/a.png');
  let saved = '';
  const upload = (file: string) => { if (file.endsWith('b.png')) throw new Error('413'); return 'https://git.example.com/$&'; };
  assert.throws(() => uploadImages(join(dir, 'body.md'), [join(dir, 'pics/a.png'), join(dir, 'pics/b.png')], upload, (body) => { saved = body; }), /413/);
  assert.equal(saved, '![A](https://git.example.com/$&) ![A](<https://git.example.com/$&>) ![B](pics/b.png) ![Other](pics/xa.png) pics/a.png');
});
