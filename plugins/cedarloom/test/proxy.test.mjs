import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, request } from 'node:http';
import { BlockList, connect, createServer, isIP } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startProxy } from '../providers/sandbox/proxy.mts';

const PLAIN = fileURLToPath(new URL('../providers/session/plain.mts', import.meta.url));
const PLUGIN = realpathSync(fileURLToPath(new URL('..', import.meta.url)));
// Nothing refused, and a host with no interfaces: the test's own servers listen on loopback.
const OPEN = new BlockList();
const NO_INTERFACES = () => ({});

// A server on 127.0.0.1 that echoes what it gets, or with reset destroys each socket at its first bytes; its port and close.
async function echo(t, reset = false) {
  const server = createServer((socket) => {
    socket.on('error', () => {});
    socket.on('data', (data) => (reset ? socket.destroy() : socket.write(data)));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  return server.address().port;
}

// A CONNECT to target through the proxy at port: the status line, and the socket after the answer.
function tunnel(port, target) {
  return new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1');
    let got = '';
    socket.on('error', () => resolve({ status: 'error', socket }));
    socket.on('data', function head(data) {
      got += data;
      if (!got.includes('\r\n\r\n')) return;
      socket.off('data', head);
      resolve({ status: got.split('\r\n')[0], socket });
    });
    socket.on('close', () => resolve({ status: got.split('\r\n')[0] || 'closed', socket }));
    socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
  });
}
// What a socket echoes back for text.
const echoed = (socket, text) => new Promise((resolve) => {
  socket.once('data', (data) => resolve(String(data)));
  socket.write(text);
});
// A request through the proxy at port for path, with headers: its status, body and the headers the upstream got.
const get = (port, path, headers = {}) => new Promise((resolve) => {
  const req = request({ host: '127.0.0.1', port, path, headers }, (res) => {
    let body = '';
    res.on('data', (data) => { body += data; });
    res.on('end', () => resolve({ status: res.statusCode, body }));
  });
  req.on('error', (e) => resolve({ status: e.code, body: '' }));
  req.end();
});
// Whether a TCP connection to host and port opens.
const opens = (host, port) => new Promise((resolve) => {
  const socket = connect(port, host);
  socket.on('connect', () => { socket.destroy(); resolve(true); });
  socket.on('error', () => resolve(false));
});

test('proxy: it listens on 127.0.0.1 alone at a free port, and forwards CONNECT tunnels and plain HTTP without the hop-by-hop headers', async (t) => {
  const proxy = await startProxy({ blocked: OPEN, interfaces: NO_INTERFACES });
  t.after(() => proxy.close());
  const other = await startProxy({ blocked: OPEN, interfaces: NO_INTERFACES });
  other.close();
  assert.ok(proxy.port > 0 && proxy.port !== other.port);
  assert.deepEqual([await opens('127.0.0.1', proxy.port), await opens('::1', proxy.port)], [true, false]);

  const port = await echo(t);
  const { status, socket } = await tunnel(proxy.port, `127.0.0.1:${port}`);
  assert.equal(status, 'HTTP/1.1 200 Connection Established');
  assert.equal(await echoed(socket, 'ping'), 'ping');
  socket.destroy();

  let seen;
  const web = createHttpServer((req, res) => { seen = { url: req.url, headers: req.headers }; res.end('hello'); });
  await new Promise((done) => web.listen(0, '127.0.0.1', done));
  t.after(() => web.close());
  const answer = await get(proxy.port, `http://127.0.0.1:${web.address().port}/x?y=1`, { 'proxy-authorization': 'Basic eDp4', connection: 'keep-alive, x-drop', 'x-drop': '1', 'x-keep': '1' });
  assert.deepEqual([answer.status, answer.body, seen.url, seen.headers.host, seen.headers['x-keep']], [200, 'hello', '/x?y=1', `127.0.0.1:${web.address().port}`, '1']);
  assert.deepEqual(['proxy-authorization', 'x-drop', 'keep-alive'].filter((name) => name in seen.headers), []);
});

test('proxy: it refuses loopback, private, CGNAT, link-local and ULA destinations after resolving them, origin-form requests and upgrades', async (t) => {
  // A resolver that gives a public-looking name a private address, and one that gives another name a public and a private one.
  // Each literal resolves to itself with its own family, so each address rule is tested alone; the host's own networks are none.
  const lookup = (host, options, done) => done(null, isIP(host) ? [{ address: host, family: isIP(host) }] : host === 'inside.example' ? [{ address: '192.168.1.10', family: 4 }] : host === 'mixed.example' ? [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }] : [{ address: '127.0.0.1', family: 4 }]);
  const proxy = await startProxy({ lookup, interfaces: NO_INTERFACES });
  t.after(() => proxy.close());
  const port = await echo(t);
  for (const target of [`127.0.0.1:${port}`, '[::1]:443', '10.0.0.1:443', '172.16.0.1:443', '192.168.1.1:443', '100.64.0.1:443', '169.254.169.254:80', '[fc00::1]:443', '[fe80::1]:443', '[::ffff:10.0.0.1]:443', 'inside.example:443', 'mixed.example:443', `localhost:${port}`]) {
    const { status, socket } = await tunnel(proxy.port, target);
    socket.destroy();
    assert.equal(status, 'HTTP/1.1 403 Forbidden', target);
  }
  assert.equal((await get(proxy.port, 'http://inside.example/')).status, 403);
  // Origin-form, a URL other than http://, a target with no port, and an upgrade.
  for (const path of ['/', 'https://example.com/']) assert.equal((await get(proxy.port, path)).status, 400, path);
  assert.equal((await tunnel(proxy.port, 'example.com')).status, 'HTTP/1.1 400 Bad Request');
  assert.equal((await get(proxy.port, 'http://example.com/', { connection: 'upgrade', upgrade: 'websocket' })).status, 501);
});

test('proxy: it refuses this host\'s own public addresses and the neighbours on their links', async (t) => {
  // A host with a public IPv4 address on a /28 and a global IPv6 address on a /64, as a Mac with SLAAC has.
  const interfaces = () => ({ en0: [{ address: '81.2.69.161', netmask: '255.255.255.240', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '81.2.69.161/28' }, { address: '2a01:4f8:1:2::abcd', netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', mac: '00:00:00:00:00:00', internal: false, cidr: '2a01:4f8:1:2::abcd/64', scopeid: 0 }] });
  const proxy = await startProxy({ interfaces });
  t.after(() => proxy.close());
  for (const target of ['81.2.69.161:22', '81.2.69.174:443', '[2a01:4f8:1:2::abcd]:22', '[2a01:4f8:1:2::1]:443']) {
    const { status, socket } = await tunnel(proxy.port, target);
    socket.destroy();
    assert.equal(status, 'HTTP/1.1 403 Forbidden', target);
  }
  // A VPN interface on 0.0.0.0/0: its own address stays refused, and the prefix is no link, so other hosts pass.
  const vpn = () => ({ utun4: [{ address: '127.0.0.2', netmask: '0.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '127.0.0.2/0' }] });
  const lookup = (host, options, done) => done(null, [{ address: isIP(host) ? host : '127.0.0.1', family: 4 }]);
  const wide = await startProxy({ lookup, blocked: OPEN, interfaces: vpn });
  t.after(() => wide.close());
  const port = await echo(t);
  const own = await tunnel(wide.port, `127.0.0.2:${port}`);
  own.socket.destroy();
  const other = await tunnel(wide.port, `elsewhere.invalid:${port}`);
  other.socket.destroy();
  assert.deepEqual([own.status, other.status], ['HTTP/1.1 403 Forbidden', 'HTTP/1.1 200 Connection Established']);
});

test('proxy: it connects to the address it checked, and survives an upstream reset and a client reset in the middle of a tunnel', async (t) => {
  // A name real DNS does not know: a tunnel to it opens only at the address the proxy's own lookup gave.
  const lookup = (host, options, done) => done(null, [{ address: '127.0.0.1', family: 4 }]);
  const proxy = await startProxy({ lookup, blocked: OPEN, interfaces: NO_INTERFACES });
  t.after(() => proxy.close());
  const port = await echo(t), resetting = await echo(t, true);
  const upstream = await tunnel(proxy.port, `checked.invalid:${resetting}`);
  assert.equal(upstream.status, 'HTTP/1.1 200 Connection Established');
  await new Promise((done) => { upstream.socket.on('close', done); upstream.socket.write('x'); });
  const client = await tunnel(proxy.port, `checked.invalid:${port}`);
  client.socket.resetAndDestroy();
  const after = await tunnel(proxy.port, `checked.invalid:${port}`);
  assert.equal(after.status, 'HTTP/1.1 200 Connection Established');
  assert.equal(await echoed(after.socket, 'still'), 'still');
  after.socket.destroy();
});

test('proxy: a job\'s runner hosts it through the resume, and it closes once the worker ends', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'proxy-')));
  const dir = join(root, 'job'), worktree = join(dir, 'worktree'), commonDir = join(root, 'clone', '.git');
  for (const folder of [worktree, join(dir, 'signing'), join(commonDir, 'objects'), join(root, 'bin'), join(root, 'config'), join(root, 'home')]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(dir, 'signing', 'key'), 'key\n', { mode: 0o400 });
  // An srt that runs the command it is given, with the proxy port of its settings as CEDARLOOM_PROXY_PORT.
  const pkg = join(root, 'srt', 'node_modules', '@anthropic-ai', 'sandbox-runtime');
  mkdirSync(join(pkg, 'dist'), { recursive: true });
  writeFileSync(join(pkg, 'package.json'), '{"type":"module"}\n');
  writeFileSync(join(pkg, 'dist', 'cli.js'), `import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
const [, settings, , file, ...args] = process.argv.slice(2);
const port = JSON.parse(readFileSync(settings, 'utf8')).network.httpProxyPort;
spawn(file, args, { stdio: 'inherit', env: { ...process.env, CEDARLOOM_PROXY_PORT: String(port) } }).on('exit', (code) => process.exit(code ?? 1));
`);
  // A worker that logs the proxy's port and its answer to a CONNECT to a private address, ends its first run on a session without a
  // result, and writes one when resumed.
  const log = join(root, 'proxy.log');
  writeFileSync(join(root, 'ask.mjs'), `import { connect } from 'node:net';
const port = Number(process.argv[2]);
const socket = connect(port, '127.0.0.1');
socket.on('error', () => console.log(port, 'down'));
socket.on('data', (data) => { console.log(port, String(data).split('\\r\\n')[0]); socket.destroy(); });
socket.write('CONNECT 10.0.0.1:443 HTTP/1.1\\r\\n\\r\\n');
`);
  const cli = join(root, 'bin', 'claude');
  writeFileSync(cli, `#!/bin/sh
'${process.execPath}' '${join(root, 'ask.mjs')}' "$CEDARLOOM_PROXY_PORT" >> '${log}'
case "$*" in *--resume*) mkdir -p .cedarloom && printf '{"pr":null,"summary":"resumed","followUps":[]}\\n' > .cedarloom/result.json ;;
*) echo '{"type":"result","session_id":"596beaa6-1d50-456c-aa11-aa29e85e6bcc"}' ;; esac
`, { mode: 0o755 });
  symlinkSync(cli, join(root, 'bin', 'gh'));
  const job = { dir, worktree, commonDir, plugin: PLUGIN, plugins: [], read: [process.execPath], configHome: join(root, 'config'), domains: [], program: join(pkg, 'dist', 'cli.js'), git: { gh: cli, name: 't', email: 't@example.com' } };
  const output = openSync(join(dir, 'output.jsonl'), 'a');
  const runner = spawn(process.execPath, [PLAIN, 'run', join(dir, 'output.jsonl'), cli, JSON.stringify({ agent: 'claude', mode: 'auto' }), 'srt', JSON.stringify(job)], { cwd: dir, env: { PATH: '/usr/bin:/bin', HOME: join(root, 'home') }, stdio: ['pipe', output, 'pipe'] });
  closeSync(output);
  let stderr = '';
  runner.stderr.on('data', (data) => { stderr += data; });
  runner.stdin.end(JSON.stringify({ claude: 'test-claude-token-XYZ', github: 'test-gh-token-XYZ' }));
  assert.equal(await new Promise((done) => runner.on('close', done)), 0, stderr);
  const lines = readFileSync(log, 'utf8').trim().split('\n');
  const [port] = lines[0].split(' ');
  assert.deepEqual(lines, [`${port} HTTP/1.1 403 Forbidden`, `${port} HTTP/1.1 403 Forbidden`], stderr);
  assert.equal(readFileSync(join(worktree, '.cedarloom', 'result.json'), 'utf8').includes('resumed'), true);
  assert.equal(await opens('127.0.0.1', Number(port)), false);
});
