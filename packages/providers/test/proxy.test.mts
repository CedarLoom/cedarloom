import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, request } from 'node:http';
import { BlockList, connect, createServer, isIP, type AddressInfo, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startProxy } from '../src/sandbox/proxy.mts';

const PLAIN = fileURLToPath(new URL('../src/session/plain.mts', import.meta.url));
const PLUGIN = realpathSync(fileURLToPath(new URL('../../../plugins/cedarloom/', import.meta.url)));
// Nothing refused, and a host with no interfaces: the test's own servers listen on loopback.
const OPEN = new BlockList();
const NO_INTERFACES = () => ({});
type Options = NonNullable<Parameters<typeof startProxy>[0]>;
type Lookup = NonNullable<Options['lookup']>;

// A server on 127.0.0.1 that echoes what it gets, or with reset destroys each socket at its first bytes; its port and close.
async function echo(t: TestContext, reset = false) {
  const server = createServer((socket) => {
    socket.on('error', () => {});
    socket.on('data', (data) => (reset ? socket.destroy() : socket.write(data)));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  return (server.address() as AddressInfo).port;
}

// A CONNECT to target through the proxy at port: the status line, and the socket after the answer.
function tunnel(port: number, target: string) {
  return new Promise<{ status: string | undefined; socket: Socket }>((resolve) => {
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
const echoed = (socket: Socket, text: string) => new Promise((resolve) => {
  socket.once('data', (data) => resolve(String(data)));
  socket.write(text);
});
// A request through the proxy at port for path, with headers: its status and body.
const get = (port: number, path: string, headers = {}) => new Promise<{ status: number | string | undefined; body: string }>((resolve) => {
  const req = request({ host: '127.0.0.1', port, path, headers }, (res) => {
    let body = '';
    res.on('data', (data) => { body += data; });
    res.on('end', () => resolve({ status: res.statusCode, body }));
  });
  req.on('error', (e) => resolve({ status: (e as NodeJS.ErrnoException).code, body: '' }));
  req.end();
});
// Whether a TCP connection to host and port opens.
const opens = (host: string, port: number) => new Promise((resolve) => {
  const socket = connect(port, host);
  socket.on('connect', () => { socket.destroy(); resolve(true); });
  socket.on('error', () => resolve(false));
});

test('proxy: it listens on 127.0.0.1 alone at a free port, and forwards CONNECT tunnels', async (t) => {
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
});

test('proxy: it forwards no plain HTTP: an absolute-form, origin-form or upgrade request gets 501, and no upstream connection', async (t) => {
  const proxy = await startProxy({ blocked: OPEN, interfaces: NO_INTERFACES });
  t.after(() => proxy.close());
  let reached = 0;
  const web = createHttpServer((_req, res) => res.end('hello'));
  web.on('connection', () => { reached++; });
  await new Promise<void>((done) => web.listen(0, '127.0.0.1', done));
  t.after(() => web.close());
  const { port } = web.address() as AddressInfo;
  for (const [path, headers] of [[`http://127.0.0.1:${port}/x`, {}], ['/', {}], [`http://127.0.0.1:${port}/`, { connection: 'upgrade', upgrade: 'websocket' }]] as const) {
    assert.equal((await get(proxy.port, path, headers)).status, 501, path);
  }
  assert.equal(reached, 0);
});

test('proxy: it refuses loopback, private, CGNAT, link-local and ULA destinations after resolving them, and a target with no port', async (t) => {
  // A resolver that gives a public-looking name a private address, and one that gives another name a public and a private one.
  // Each literal resolves to itself with its own family, so each address rule is tested alone; the host's own networks are none.
  const lookup: Lookup = (host, _options, done) => done(null, isIP(host) ? [{ address: host, family: isIP(host) }] : host === 'inside.example' ? [{ address: '192.168.1.10', family: 4 }] : host === 'mixed.example' ? [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }] : [{ address: '127.0.0.1', family: 4 }]);
  const proxy = await startProxy({ lookup, interfaces: NO_INTERFACES });
  t.after(() => proxy.close());
  const port = await echo(t);
  for (const target of [`127.0.0.1:${port}`, '[::1]:443', '10.0.0.1:443', '172.16.0.1:443', '192.168.1.1:443', '100.64.0.1:443', '169.254.169.254:80', '[fc00::1]:443', '[fe80::1]:443', '[::ffff:10.0.0.1]:443', 'inside.example:443', 'mixed.example:443', `localhost:${port}`]) {
    const { status, socket } = await tunnel(proxy.port, target);
    socket.destroy();
    assert.equal(status, 'HTTP/1.1 403 Forbidden', target);
  }
  // A target with no port.
  assert.equal((await tunnel(proxy.port, 'example.com')).status, 'HTTP/1.1 400 Bad Request');
});

test('proxy: it refuses this host\'s own public addresses and the neighbours on their links', async (t) => {
  // A host with a public IPv4 address on a /28 and a global IPv6 address on a /64, as a Mac with SLAAC has.
  const interfaces: NonNullable<Options['interfaces']> = () => ({ en0: [{ address: '81.2.69.161', netmask: '255.255.255.240', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '81.2.69.161/28' }, { address: '2a01:4f8:1:2::abcd', netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', mac: '00:00:00:00:00:00', internal: false, cidr: '2a01:4f8:1:2::abcd/64', scopeid: 0 }] });
  const proxy = await startProxy({ interfaces });
  t.after(() => proxy.close());
  for (const target of ['81.2.69.161:22', '81.2.69.174:443', '[2a01:4f8:1:2::abcd]:22', '[2a01:4f8:1:2::1]:443']) {
    const { status, socket } = await tunnel(proxy.port, target);
    socket.destroy();
    assert.equal(status, 'HTTP/1.1 403 Forbidden', target);
  }
  // A VPN interface on 0.0.0.0/0: its own address stays refused, and the prefix is no link, so other hosts pass.
  const vpn: NonNullable<Options['interfaces']> = () => ({ utun4: [{ address: '127.0.0.2', netmask: '0.0.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: '127.0.0.2/0' }] });
  const lookup: Lookup = (host, _options, done) => done(null, [{ address: isIP(host) ? host : '127.0.0.1', family: 4 }]);
  const wide = await startProxy({ lookup, blocked: OPEN, interfaces: vpn });
  t.after(() => wide.close());
  const port = await echo(t);
  const own = await tunnel(wide.port, `127.0.0.2:${port}`);
  own.socket.destroy();
  const other = await tunnel(wide.port, `elsewhere.invalid:${port}`);
  other.socket.destroy();
  assert.deepEqual([own.status, other.status], ['HTTP/1.1 403 Forbidden', 'HTTP/1.1 200 Connection Established']);
});

test('proxy: it connects to the addresses it checked, the next when one refuses, and survives an upstream reset and a client reset in the middle of a tunnel', async (t) => {
  // Names real DNS does not know: a tunnel to one opens only at an address the proxy's own lookup gave. second.invalid resolves to
  // ::1 first, where nothing listens on the test server's port.
  const lookup: Lookup = (host, _options, done) => done(null, [...(host === 'second.invalid' ? [{ address: '::1', family: 6 }] : []), { address: '127.0.0.1', family: 4 }]);
  const proxy = await startProxy({ lookup, blocked: OPEN, interfaces: NO_INTERFACES });
  t.after(() => proxy.close());
  const port = await echo(t), resetting = await echo(t, true);
  const second = await tunnel(proxy.port, `second.invalid:${port}`);
  assert.equal(second.status, 'HTTP/1.1 200 Connection Established');
  assert.equal(await echoed(second.socket, 'next'), 'next');
  second.socket.destroy();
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
  const dir = join(root, 'job'), worktree = join(dir, 'worktree');
  for (const folder of [worktree, join(dir, 'signing'), join(root, 'bin'), join(root, 'config'), join(root, 'home')]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(dir, 'signing', 'key'), 'key\n', { mode: 0o400 });
  writeFileSync(join(dir, 'settings.json'), '{}\n');
  execFileSync('git', ['init', '-q', worktree]);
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
  const job = { dir, worktree, plugin: PLUGIN, scripts: PLUGIN, plugins: [], read: [process.execPath], configHome: join(root, 'config'), domains: [], program: join(pkg, 'dist', 'cli.js'), git: { gh: cli, name: 't', email: 't@example.com', provider: 'github', origin: 'https://github.com' } };
  const output = openSync(join(dir, 'output.jsonl'), 'a');
  const runner = spawn(process.execPath, [PLAIN, 'run', join(dir, 'output.jsonl'), cli, JSON.stringify({ agent: 'claude', mode: 'auto' }), 'srt', JSON.stringify(job)], { cwd: dir, env: { PATH: '/usr/bin:/bin', HOME: join(root, 'home') }, stdio: ['pipe', output, 'pipe'] });
  closeSync(output);
  let stderr = '';
  assert.ok(runner.stderr && runner.stdin);
  runner.stderr.on('data', (data) => { stderr += data; });
  runner.stdin.end(JSON.stringify({ agent: { value: 'test-claude-token-XYZ' }, providers: { github: 'test-gh-token-XYZ' } }));
  assert.equal(await new Promise((done) => runner.on('close', done)), 0, stderr);
  const lines = readFileSync(log, 'utf8').trim().split('\n');
  const [port] = lines[0]?.split(' ') ?? [];
  assert.deepEqual(lines, [`${port} HTTP/1.1 403 Forbidden`, `${port} HTTP/1.1 403 Forbidden`], stderr);
  assert.equal(readFileSync(join(worktree, '.cedarloom', 'result.json'), 'utf8').includes('resumed'), true);
  assert.equal(await opens('127.0.0.1', Number(port)), false);
});
