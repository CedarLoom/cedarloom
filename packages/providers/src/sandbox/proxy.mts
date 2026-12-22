// The open network of an srt job (srt.mts): a pass-through HTTP proxy on the host, which srt points the worker at (httpProxyPort), as
// srt 0.0.83 has no open mode of its own; CedarLoom/cedarloom#1618 drops it once srt has one. It forwards CONNECT tunnels, HTTPS
// and any other TCP, to any public host on any port, and answers every other request 501: plain HTTP is not forwarded. It resolves
// each host on the host, refuses one with any address that is not public or lies on a network of this host's own, then connects to
// the addresses it checked, in turn. It binds 127.0.0.1 alone and logs nothing of the traffic. The job's runner (runner.mts run)
// hosts it for the job's life; launch's probe gets one in a thread of its own (proxyThread).
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { createServer } from 'node:http';
import { BlockList, connect, type AddressInfo, type Socket } from 'node:net';
import { networkInterfaces } from 'node:os';
import { isMainThread, Worker, workerData } from 'node:worker_threads';

const MAX_CONNECTIONS = 256;
// An upstream that does not take the connection within CONNECT_MS, and a socket silent for IDLE_MS, go: a model's answer can pause
// for minutes.
const CONNECT_MS = 10_000;
const IDLE_MS = 10 * 60_000;
const MAX_HEADER_BYTES = 16 << 10;

// Every address that is not a public one: unspecified, loopback, RFC 1918, CGNAT, link-local (cloud metadata), documentation,
// benchmarking, multicast and reserved; in IPv6 also NAT64, 6to4, Teredo, ULA and site-local. BlockList checks an IPv4 address against
// the IPv6 rules too, mapped, so no rule names ::ffff:0:0/96: an IPv4-mapped IPv6 address is refused by its form (mapped).
const NOT_PUBLIC = new BlockList();
for (const [net, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]] as const) NOT_PUBLIC.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [['::', 127], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['100::', 64], ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]] as const) NOT_PUBLIC.addSubnet(net, prefix, 'ipv6');

const mapped = /^::ffff:/i;
// What a request other than CONNECT gets: plain HTTP would reach a host unencrypted, and the proxy forwards none.
const REASON = 'the sandbox\'s open network forwards CONNECT tunnels only, no plain HTTP\n';
const HTTPS_ONLY = `HTTP/1.1 501 Not Implemented\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(REASON)}\r\nConnection: close\r\n\r\n${REASON}`;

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
  // The addresses to connect to for host, in the resolver's order, when every address it has is public; else null.
  const checked = (host: string) => new Promise<string[] | null>((done) => {
    lookup(host, { all: true, verbatim: true }, (error, found) => {
      const all = error ? [] : found;
      const own = ownNetworks(interfaces);
      const refused = (a: LookupAddress) => mapped.test(a.address) || [blocked, own].some((list) => list.check(a.address, a.family === 6 ? 'ipv6' : 'ipv4'));
      done(all.length > 0 && !all.some(refused) ? all.map((a) => a.address) : null);
    });
  });

  const server = createServer({ maxHeaderSize: MAX_HEADER_BYTES, insecureHTTPParser: false, headersTimeout: 30_000, requestTimeout: 60_000 }, (req) => {
    req.socket.end(HTTPS_ONLY);
  });
  server.maxConnections = MAX_CONNECTIONS;
  server.on('connection', (socket: Socket) => {
    if (socket.remoteAddress !== '127.0.0.1' && socket.remoteAddress !== '::ffff:127.0.0.1') return void socket.destroy();
    keep(socket, IDLE_MS);
  });
  server.on('clientError', (_error, socket) => socket.destroy());
  // An upgrade over plain HTTP is plain HTTP too; over a CONNECT tunnel WebSocket passes as any TLS traffic.
  server.on('upgrade', (_req, socket: Socket) => socket.end(HTTPS_ONLY));
  server.on('connect', async (req, client: Socket, head: Buffer) => {
    const refuse = (status: string) => void client.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    const target = /^(?:\[([0-9a-f:.]+)\]|([a-z0-9.-]+)):(\d{1,5})$/i.exec(req.url ?? '');
    const port = Number(target?.[3]);
    if (!target || port < 1 || port > 65535) return refuse('400 Bad Request');
    const to = await checked((target[1] ?? target[2])!);
    if (!to) return refuse('403 Forbidden');
    // Each checked address in turn, CONNECT_MS each, so a host whose first address this network cannot reach (IPv6 on an IPv4-only
    // network) still opens on the next.
    let upstream: Socket | null = null;
    client.once('close', () => upstream?.destroy());
    const attempt = (at: number) => {
      if (client.destroyed) return;
      const socket = connect({ host: to[at]!, port });
      upstream = socket;
      keep(socket, CONNECT_MS);
      let opened = false;
      socket.once('connect', () => {
        opened = true;
        socket.setTimeout(IDLE_MS);
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length) socket.write(head);
        socket.pipe(client);
        client.pipe(socket);
      });
      socket.once('close', () => (opened ? client.destroy() : at + 1 < to.length ? attempt(at + 1) : refuse('502 Bad Gateway')));
    };
    attempt(0);
    return undefined;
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
