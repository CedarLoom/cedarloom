import { lookup as dnsLookup } from "node:dns";
import { createServer } from "node:http";
import { BlockList, connect } from "node:net";
import { networkInterfaces } from "node:os";
import { isMainThread, Worker, workerData } from "node:worker_threads";
const MAX_CONNECTIONS = 256;
const CONNECT_MS = 1e4;
const IDLE_MS = 10 * 6e4;
const MAX_HEADER_BYTES = 16 << 10;
const NOT_PUBLIC = new BlockList();
for (const [net, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]]) NOT_PUBLIC.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [["::", 127], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8]]) NOT_PUBLIC.addSubnet(net, prefix, "ipv6");
const mapped = /^::ffff:/i;
const REASON = "the sandbox's open network forwards CONNECT tunnels only, no plain HTTP\n";
const HTTPS_ONLY = `HTTP/1.1 501 Not Implemented\r
Content-Type: text/plain\r
Content-Length: ${Buffer.byteLength(REASON)}\r
Connection: close\r
\r
${REASON}`;
const ownNetworks = (interfaces) => {
  const own = new BlockList();
  for (const entry of Object.values(interfaces()).flat()) {
    if (!entry) continue;
    const family = entry.family === "IPv6" ? "ipv6" : "ipv4";
    own.addAddress(entry.address, family);
    const prefix = Number(entry.cidr?.split("/")[1]);
    if (prefix >= (family === "ipv6" ? 48 : 16)) own.addSubnet(entry.address, prefix, family);
  }
  return own;
};
function startProxy({ lookup = dnsLookup, blocked = NOT_PUBLIC, interfaces = networkInterfaces } = {}) {
  const sockets = /* @__PURE__ */ new Set();
  const keep = (socket, ms) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    socket.setTimeout(ms, () => socket.destroy());
  };
  const checked = (host) => new Promise((done) => {
    lookup(host, { all: true, verbatim: true }, (error, found) => {
      const all = error ? [] : found;
      const own = ownNetworks(interfaces);
      const refused = (a) => mapped.test(a.address) || [blocked, own].some((list) => list.check(a.address, a.family === 6 ? "ipv6" : "ipv4"));
      done(all.length > 0 && !all.some(refused) ? all.map((a) => a.address) : null);
    });
  });
  const server = createServer({ maxHeaderSize: MAX_HEADER_BYTES, insecureHTTPParser: false, headersTimeout: 3e4, requestTimeout: 6e4 }, (req) => {
    req.socket.end(HTTPS_ONLY);
  });
  server.maxConnections = MAX_CONNECTIONS;
  server.on("connection", (socket) => {
    if (socket.remoteAddress !== "127.0.0.1" && socket.remoteAddress !== "::ffff:127.0.0.1") return void socket.destroy();
    keep(socket, IDLE_MS);
  });
  server.on("clientError", (_error, socket) => socket.destroy());
  server.on("upgrade", (_req, socket) => socket.end(HTTPS_ONLY));
  server.on("connect", async (req, client, head) => {
    const refuse = (status) => void client.end(`HTTP/1.1 ${status}\r
Connection: close\r
\r
`);
    const target = /^(?:\[([0-9a-f:.]+)\]|([a-z0-9.-]+)):(\d{1,5})$/i.exec(req.url ?? "");
    const port = Number(target?.[3]);
    if (!target || port < 1 || port > 65535) return refuse("400 Bad Request");
    const to = await checked(target[1] ?? target[2]);
    if (!to) return refuse("403 Forbidden");
    let upstream = null;
    client.once("close", () => upstream?.destroy());
    const attempt = (at) => {
      if (client.destroyed) return;
      const socket = connect({ host: to[at], port });
      upstream = socket;
      keep(socket, CONNECT_MS);
      let opened = false;
      socket.once("connect", () => {
        opened = true;
        socket.setTimeout(IDLE_MS);
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) socket.write(head);
        socket.pipe(client);
        client.pipe(socket);
      });
      socket.once("close", () => opened ? client.destroy() : at + 1 < to.length ? attempt(at + 1) : refuse("502 Bad Gateway"));
    };
    attempt(0);
    return void 0;
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      server.on("error", () => {
      });
      resolve({ port: server.address().port, close: () => {
        server.close();
        for (const socket of sockets) socket.destroy();
      } });
    });
  });
}
function proxyThread() {
  const shared = new Int32Array(new SharedArrayBuffer(4));
  const thread = new Worker(new URL(import.meta.url), { workerData: { cedarloomProxy: shared } });
  thread.unref();
  const close = () => void thread.terminate();
  if (Atomics.wait(shared, 0, 0, 1e4) === "timed-out" || shared[0] <= 0) {
    close();
    throw new Error("the proxy for the probe did not start");
  }
  return { port: shared[0], close };
}
const given = isMainThread ? void 0 : workerData?.cedarloomProxy;
if (given instanceof Int32Array) {
  const told = (port) => {
    Atomics.store(given, 0, port);
    Atomics.notify(given, 0);
  };
  startProxy().then(({ port }) => told(port), () => told(-1));
}
export {
  proxyThread,
  startProxy
};
