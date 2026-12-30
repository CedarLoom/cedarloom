// A fake Discord for the chat tests: its HTTP calls, answered in place of fetch, and its Gateway, a WebSocket server on this machine. One
// session, which a lost connection resumes. Imported after chat-env.mts, which sets the folders and the fake gh.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { userConfig } from './chat-env.mts';

type Socket = { send: (text: string) => void; terminate: () => void; on: (event: 'message', listener: (data: Buffer) => void) => void };
type Gateway = { on: (event: 'connection', listener: (socket: Socket) => void) => void; clients: Set<Socket>; close: () => void };
// The ws the package of the connection brings.
const { default: { WebSocketServer } } = await import(pathToFileURL(createRequire(createRequire(import.meta.url).resolve('@discordjs/ws')).resolve('ws')).href) as { default: { WebSocketServer: new (options: { server: Server }) => Gateway } };

export const TOKEN = 'example-discord-bot-token.for-the.tests-that-opens-nothing', OWNER = '900100200300400500', STRANGER = '900100200300400501';
const API = 'https://discord.com/api/v10';
type Sent = { content: string; allowed_mentions: object; components?: { components: { label: string; custom_id: string }[] }[] };
type Payload = { op: number; d: { token?: string; intents?: number; session_id?: string } | null };
// No two events of Discord have the same id.
let eventId = 1000;

export async function discordOf(t: TestContext) {
  const file = join(mkdtempSync(join(tmpdir(), 'discord-')), 'token'), chat = { discord: { token: { file }, account: OWNER } };
  writeFileSync(file, `${TOKEN}\n`, { mode: 0o600 });
  writeFileSync(userConfig, JSON.stringify({ repos: { 'acme/app': { workMode: 'active' } }, chat }));

  // log: what reached Discord, in its order: a confirmed tap, a message, and buttons taken off.
  const log: string[] = [], sent: Sent[] = [], opened: Payload[] = [], missed: object[] = [];
  let changed = () => {}, sequence = 1;
  const note = (line: string) => { log.push(line); changed(); };
  const http = createServer(), gateway = new WebSocketServer({ server: http });
  await new Promise<void>((listening) => { http.listen(0, '127.0.0.1', listening); });
  const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}`;
  gateway.on('connection', (socket) => {
    const give = (op: number, d: unknown, more = {}) => socket.send(JSON.stringify({ op, d, s: null, t: null, ...more }));
    give(10, { heartbeat_interval: 45_000 });
    socket.on('message', (data) => {
      const payload = JSON.parse(String(data)) as Payload;
      if (payload.op !== 2 && payload.op !== 6) return;
      opened.push(payload);
      if (payload.d?.token !== TOKEN) return;
      if (payload.op === 2) give(0, { session_id: 'session', resume_gateway_url: url }, { t: 'READY', s: sequence++ });
      else {
        for (const event of missed.splice(0)) socket.send(JSON.stringify(event));
        give(0, {}, { t: 'RESUMED', s: sequence++ });
      }
      changed();
    });
  });
  t.after(() => { for (const socket of gateway.clients) socket.terminate(); gateway.close(); http.close(); });

  t.mock.method(globalThis, 'fetch', async (address: string, init: { method: string; body?: string; headers: Record<string, string> }) => {
    const call = `${init.method} ${address.replace(API, '')}`, body = init.body ? JSON.parse(init.body) : null;
    if (address.startsWith(`${API}/interactions/`)) { note(`confirmed ${/^POST \/interactions\/(\d+)\/secret-\1\/callback$/.exec(call)?.[1]} with ${body.type}`); return new Response(null, { status: 204 }); }
    if (new Headers(init.headers).get('authorization') !== `Bot ${TOKEN}`) return Response.json({ code: 0, message: '401: Unauthorized' }, { status: 401 });
    if (call === 'GET /gateway/bot') return Response.json({ url, shards: 1, session_start_limit: { total: 1000, remaining: 1000, reset_after: 60_000, max_concurrency: 1 } });
    if (call === 'GET /applications/@me') return Response.json({ id: '100200300400500600', name: 'Example', bot: { username: 'example_bot' } });
    if (call === 'POST /users/@me/channels') return Response.json({ id: `7${body.recipient_id}` });
    if (call === `POST /channels/7${OWNER}/messages`) { sent.push(body); note(`message ${body.content}`); return Response.json({ id: '55' }); }
    if (call === `PATCH /channels/7${OWNER}/messages/55`) { note('buttons gone'); return Response.json({ id: '55' }); }
    return Response.json({ code: 0, message: `unexpected call: ${call}` }, { status: 404 });
  });

  const dispatch = (type: string, d: object) => ({ op: 0, t: type, s: sequence++, d });
  const deliver = (event: object) => { for (const socket of gateway.clients) socket.send(JSON.stringify(event)); };
  return {
    chat, log, sent, opened, missed, deliver,
    tap: (data: string, account = OWNER, context = 1) => {
      const id = String(eventId++), user = { id: account };
      return dispatch('INTERACTION_CREATE', { id, token: `secret-${id}`, type: 3, context, ...(context === 1 ? { user } : { guild_id: '1', member: { user } }), message: { id: '55' }, data: { custom_id: data } });
    },
    text: (content: string, account = OWNER, more = {}) => dispatch('MESSAGE_CREATE', { id: String(eventId++), author: { id: account }, content, ...more }),
    drop: () => { for (const socket of gateway.clients) socket.terminate(); },
    // Waits until what reached Discord fits.
    until: async (fits: () => boolean) => {
      const late = AbortSignal.timeout(8000);
      while (!fits()) await new Promise<void>((go, stop) => { changed = go; late.addEventListener('abort', () => stop(new Error(`it did not come; so far: ${log.join(' | ')}`)), { once: true }); });
    },
  };
}
