// The open network of an srt job (srt.mts): a pass-through HTTP proxy on the host, which srt points the worker at (httpProxyPort), as
// srt 0.0.83 has no open mode of its own; CedarLoom/cedarloom#1618 drops it once srt has one. It forwards CONNECT tunnels and
// absolute-form http:// requests to any public host. It resolves each host on the host, refuses one with any address that is not
// public or lies on a network of this host's own, then connects to the address it checked. It binds 127.0.0.1 alone and logs nothing of the traffic. The job's runner
// (plain.mts run) hosts it for the job's life; launch's probe gets one in a thread of its own (proxyThread).
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { createServer, request, type IncomingHttpHeaders } from 'node:http';
import { BlockList, connect, type AddressInfo, type Socket } from 'node:net';
import { networkInterfaces } from 'node:os';
import { isMainThread, Worker, workerData } from 'node:worker_threads';

const MAX_CONNECTIONS = 256;
// An upstream that does not take the connection within CONNECT_MS, a plain HTTP one that sends no answer within ANSWER_MS, and a socket
// silent for IDLE_MS, go: a model's answer can pause for minutes.
const CONNECT_MS = 10_000;
const ANSWER_MS = 120_000;
const IDLE_MS = 10 * 60_000;
const MAX_HEADER_BYTES = 16 << 10;

// Every address that is not a public one: unspecified, loopback, RFC 1918, CGNAT, link-local (cloud metadata), documentation,
// benchmarking, multicast and reserved; in IPv6 also NAT64, 6to4, Teredo, ULA and site-local. BlockList checks an IPv4 address against
// the IPv6 rules too, mapped, so no rule names ::ffff:0:0/96: an IPv4-mapped IPv6 address is refused by its form (mapped).
export const NOT_PUBLIC = new BlockList();
for (const [net, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) NOT_PUBLIC.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [['::', 127], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]] as const) NOT_PUBLIC.addSubnet(net, prefix, 'ipv6');

const mapped = /^::ffff:/i;
// The headers of one hop, which a proxy drops, and each header the Connection header names. The rest pass on an object with no
// prototype, by names that are HTTP tokens and none an object property of its own.
const HOP = ['connection', 'keep-alive', 'proxy-authorization', 'proxy-authenticate', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade'];
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9a-z-]+$/;
const OWN = ['__proto__', 'constructor', 'prototype'];
const forwardable = (headers: IncomingHttpHeaders) => {
  const named = String(headers['connection'] ?? '').toLowerCase().split(',').map((name) => name.trim());
  const kept = Object.create(null) as Record<string, string | string[]>;
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined && HEADER_NAME.test(name) && !OWN.includes(name) && !HOP.includes(name) && !named.includes(name)) kept[name] = value;
  }
  return kept;
};

export type Proxy = { port: number; close: () => void };
type Lookup = (host: string, options: { all: true; verbatim: true }, done: (error: Error | null, found: LookupAddress[]) => void) => void;

// This host's networks, read at each request: each interface address, whose host services bound to every address it would reach, and
// its on-link prefix, the neighbours on that link. A prefix wider than /16 (IPv4) or /48 (IPv6), as a VPN's /0, is no link: left out.
const ownNetworks = (interfaces: typeof networkInterfaces) => {
  const own = new BlockList();
  for (const entry of Object.values(interfaces()).flat()) {
    if (!entry) continue;
    const family = entry.family === 'IPv6' ? 'ipv6' : 'ipv4';
    own.addAddress(entry.address, family);
    const prefix = Number(entry.cidr?.split('/')[1]);
    if (prefix >= (family === 'ipv6' ? 48 : 16)) own.addSubnet(entry.address, prefix, family);
  }
  return own;
};

// The proxy, listening on 127.0.0.1 at a free port. lookup, blocked and interfaces replace the resolver, the refused addresses and
// this host's interface list in tests.
export function startProxy({ lookup = dnsLookup, blocked = NOT_PUBLIC, interfaces = networkInterfaces }: { lookup?: Lookup; blocked?: BlockList; interfaces?: typeof networkInterfaces } = {}): Promise<Proxy> {
  const sockets = new Set<Socket>();
  const keep = (socket: Socket, ms: number) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => socket.destroy());
    socket.setTimeout(ms, () => socket.destroy());
  };
  // The address to connect to for host: its first, when every address it has is public; else null.
  const checked = (host: string) => new Promise<string | null>((done) => {
    lookup(host, { all: true, verbatim: true }, (error, found) => {
      const all = error ? [] : found;
      const own = ownNetworks(interfaces);
      const refused = (a: LookupAddress) => mapped.test(a.address) || [blocked, own].some((list) => list.check(a.address, a.family === 6 ? 'ipv6' : 'ipv4'));
      done(all.length > 0 && !all.some(refused) ? all[0]!.address : null);
    });
  });

  const server = createServer({ maxHeaderSize: MAX_HEADER_BYTES, insecureHTTPParser: false, headersTimeout: 30_000, requestTimeout: 60_000 }, async (req, res) => {
    // Absolute-form http:// only: an origin-form request names no host, and would reach the proxy itself.
    let url: URL | null = null;
    try { url = req.url?.startsWith('http://') ? new URL(req.url) : null; } catch { /* refused below */ }
    const end = (status: number) => { if (!res.headersSent) res.writeHead(status, { connection: 'close' }); res.end(); };
    if (!url) return end(400);
    const to = await checked(url.hostname.replace(/^\[|\]$/g, ''));
    if (!to) return end(403);
    const headers = forwardable(req.headers);
    headers['host'] = url.host;
    const upstream = request({ host: to, port: Number(url.port) || 80, method: req.method, path: `${url.pathname}${url.search}`, headers, setHost: false, agent: false, timeout: CONNECT_MS, insecureHTTPParser: false, maxHeaderSize: MAX_HEADER_BYTES });
    // A socket of its own (agent: false), so connect fires: from there the answer may take ANSWER_MS.
    upstream.on('socket', (socket) => socket.once('connect', () => upstream.setTimeout(ANSWER_MS)));
    upstream.on('response', (answer) => {
      upstream.setTimeout(IDLE_MS);
      res.writeHead(answer.statusCode ?? 502, forwardable(answer.headers));
      // An answer cut off before its end ends the client's too, which would otherwise wait for the rest.
      answer.once('close', () => { if (!answer.complete) res.destroy(); });
      answer.pipe(res);
    });
    upstream.on('timeout', () => upstream.destroy());
    upstream.on('error', () => (res.headersSent ? res.destroy() : end(502)));
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  });
  server.maxConnections = MAX_CONNECTIONS;
  server.on('connection', (socket: Socket) => {
    if (socket.remoteAddress !== '127.0.0.1' && socket.remoteAddress !== '::ffff:127.0.0.1') return void socket.destroy();
    keep(socket, IDLE_MS);
  });
  server.on('clientError', (_error, socket) => socket.destroy());
  // WebSocket and h2c upgrades over plain HTTP are not forwarded; over a CONNECT tunnel they pass as any TLS traffic.
  server.on('upgrade', (_req, socket: Socket) => socket.end('HTTP/1.1 501 Not Implemented\r\nConnection: close\r\n\r\n'));
  server.on('connect', async (req, client: Socket, head: Buffer) => {
    const refuse = (status: string) => void client.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    const target = /^(?:\[([0-9a-f:.]+)\]|([a-z0-9.-]+)):(\d{1,5})$/i.exec(req.url ?? '');
    const port = Number(target?.[3]);
    if (!target || port < 1 || port > 65535) return refuse('400 Bad Request');
    const to = await checked((target[1] ?? target[2])!);
    if (!to) return refuse('403 Forbidden');
    if (client.destroyed) return undefined;
    const upstream = connect({ host: to, port });
    keep(upstream, CONNECT_MS);
    let opened = false;
    upstream.once('connect', () => {
      opened = true;
      upstream.setTimeout(IDLE_MS);
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.once('close', () => (opened ? client.destroy() : refuse('502 Bad Gateway')));
    client.once('close', () => upstream.destroy());
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      server.on('error', () => {});
      resolve({ port: (server.address() as AddressInfo).port, close: () => { server.close(); for (const socket of sockets) socket.destroy(); } });
    });
  });
}

// A proxy in a thread of its own, for a caller that then blocks (launch's spawnSync probe): its port once it listens, and close.
export function proxyThread(): Proxy {
  const shared = new Int32Array(new SharedArrayBuffer(4));
  const thread = new Worker(new URL(import.meta.url), { workerData: { cedarloomProxy: shared } });
  thread.unref();
  const close = () => void thread.terminate();
  if (Atomics.wait(shared, 0, 0, 10_000) === 'timed-out' || shared[0]! <= 0) {
    close();
    throw new Error('the proxy for the probe did not start');
  }
  return { port: shared[0]!, close };
}
const given = isMainThread ? undefined : (workerData as { cedarloomProxy?: unknown } | null)?.cedarloomProxy;
if (given instanceof Int32Array) {
  const told = (port: number) => { Atomics.store(given, 0, port); Atomics.notify(given, 0); };
  startProxy().then(({ port }) => told(port), () => told(-1));
}
