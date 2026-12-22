import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { httpClient, httpRunner } from '../src/tracker/http.mts';

// The caller waits without its event loop, so the server is a process of its own.
const SERVER = `require('node:http').createServer((q, r) => {
  let body = '';
  q.on('data', (d) => { body += d; }).on('end', () => {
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
  assert.throws(() => http.get('/missing'), { status: 404 });
  assert.throws(() => http.get('/moved'), /fetch failed/);
  assert.deepEqual(http.get('/echo'), { body: '', token: 'token t' });
  assert.throws(() => httpRunner()(['GET', 'http://example.com/']), /use https/);
  // A token with a line break is refused, and no error quotes it.
  assert.throws(() => http.send('GET', '/echo', { headers: { Authorization: 'token one\ntwo' } }), (e: Error) => /not valid/.test(e.message) && !/one|two/.test(e.message));
});
