// Slack as a chat service, against a fake Slack: its Web API in place of fetch, and a WebSocket server on this machine for Socket Mode.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { ask, posted, userConfig } from './chat-env.mts';

const { notice } = await import('@cedarloom/contracts/notify');
const { slack } = await import('@cedarloom/providers/chat/slack');
const { chatNotify, handle, pair } = await import('../src/chat.mts');
const { doAct } = await import('../src/chat-acts.mts');
type Act = Parameters<typeof handle>[1]['act'];

const TEAM = 'T0EXAMPLE1', USER = 'U0EXAMPLE1', ACCOUNT = `${TEAM}:${USER}`, SECRET = 'xoxb-example-bot-token\nxapp-example-app-token';
const file = join(mkdtempSync(join(tmpdir(), 'chat-slack-')), 'tokens');
writeFileSync(file, SECRET, { mode: 0o600 });
writeFileSync(userConfig, JSON.stringify({ repos: { 'acme/app': { workMode: 'active' } }, chat: { slack: { token: { file }, account: ACCOUNT } } }));
const question = notice('needs-human', 'CedarLoom owner step, needs-human: acme/app#7', { repo: 'acme/app', number: 7, url: 'https://github.com/acme/app/issues/7' });

type Block = { text: { text: string }; accessory?: { value: string } };
// The text frames of a client, which masks each; every one the tests see is shorter than 126 bytes or 64 KiB.
function* framesOf(data: Buffer) {
  for (let at = 0; at + 6 <= data.length;) {
    const short = data[at + 1]! & 127, head = short === 126 ? 4 : 2, length = short === 126 ? data.readUInt16BE(at + 2) : short, body = at + head + 4;
    if ((data[at]! & 15) === 1) yield Buffer.from(data.subarray(body, body + length).map((b, i) => b ^ data[at + head + (i % 4)]!)).toString();
    at = body + length;
  }
}
async function slackOf(t: TestContext) {
  const calls: { method: string; body: Record<string, string> }[] = [], acks: string[] = [], sockets: Duplex[] = [];
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  let n = 0;
  const send = (doc: object) => {
    const text = Buffer.from(JSON.stringify(doc)), head = Buffer.from(text.length < 126 ? [0x81, text.length] : [0x81, 126, text.length >> 8, text.length & 255]);
    sockets.at(-1)!.write(Buffer.concat([head, text]));
  };
  server.on('upgrade', (req, socket) => {
    socket.on('error', () => {});
    socket.on('data', (data: Buffer) => { for (const text of framesOf(data)) acks.push(JSON.parse(text).envelope_id); });
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sockets.push(socket);
    send({ type: 'hello' });
    server.emit('connected');
  });
  t.mock.method(globalThis, 'fetch', async (url: string, init: { body: string }) => {
    const method = url.replace('https://slack.com/api/', '');
    calls.push({ method, body: Object.fromEntries(new URLSearchParams(init.body)) });
    return Response.json({ ok: true, user: 'cedarloom', url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}/` });
  });
  t.after(() => { for (const socket of sockets) socket.destroy(); server.close(); });
  const envelope = (type: string, payload: object) => { const envelope_id = `envelope-${++n}`; send({ envelope_id, type, payload, accepts_response_payload: false }); return envelope_id; };
  return {
    calls, acks, sockets, connected: () => once(server, 'connected'),
    sent: () => calls.filter((c) => c.method === 'chat.postMessage').map((c) => c.body),
    tap: (value: string, at: string, { team = TEAM, user = USER, home = team, channel = 'D0EXAMPLE1' }: Record<string, string> = {}) => envelope('interactive', {
      type: 'block_actions', team: { id: team }, user: { id: user, team_id: home }, channel: { id: channel }, message: { ts: '1.1', text: 'Which name?' }, actions: [{ type: 'button', value, action_ts: at }],
    }),
    idea: (text: string, { team = TEAM, user = USER, channel = 'directmessage' } = {}) => envelope('slash_commands', { command: '/idea', text, team_id: team, user_id: user, channel_name: channel, trigger_id: `trigger-${n}` }),
    message: (text: string, { team = TEAM, user = USER, channel = 'im', ...more }: Record<string, string> = {}) => envelope('events_api', { type: 'event_callback', team_id: team, event_id: `event-${n}`, event: { type: 'message', channel_type: channel, user, text, ...more } }),
  };
}
async function until(done: () => boolean) {
  for (let tries = 0; !done(); tries++) { assert.ok(tries < 400, 'it did not happen within 2 seconds'); await sleep(5); }
}
// Reads as followChats does, until done.
async function follow(secret: string, act: Act, done: () => boolean) {
  for (let cursor: string | null = null, tries = 0; !done(); tries++) {
    assert.ok(tries < 50, 'the events did not arrive');
    const got: Awaited<ReturnType<typeof slack.receive>> | null = await slack.receive(secret, cursor).catch(() => null);
    if (!got) continue;
    ({ cursor } = got);
    for (const event of got.events) await handle(event, { service: slack, token: secret, account: ACCOUNT, act });
  }
}
async function buttonsOf(app: Awaited<ReturnType<typeof slackOf>>) {
  ask();
  await chatNotify.send(question, userConfig, (line) => { throw new Error(line); });
  const message = app.sent().at(-1)!, blocks = JSON.parse(message['blocks']!) as Block[];
  return { message, blocks, values: blocks.flatMap((b) => b.accessory?.value ?? []) };
}

test('chat slack: a tap is confirmed at once and answered on the ticket, and nobody else in the workspace or outside it does anything', async (t) => {
  const app = await slackOf(t), { message, blocks, values: [a, b] } = await buttonsOf(app), open = app.connected();
  assert.equal(message['channel'], USER);
  assert.match(blocks[0]!.text.text, /acme\/app#7[\s\S]*Which name\?/);
  assert.deepEqual(blocks.slice(1).map((block) => block.text.text), ['A: Use foo', 'B: Use bar (Recommended)']);
  const acts: string[] = [];
  let last = '';
  const read = follow(SECRET, async (act) => {
    // Before the answer, not after it.
    await until(() => app.acks.includes(last));
    acts.push('letter' in act ? act.letter : act.idea);
    return doAct(act);
  }, () => app.sent().length === 3);
  await open;
  app.tap(a!, '1.01', { user: 'U0STRANGER' });
  app.tap(a!, '1.02', { team: 'T0STRANGER' });
  app.tap(a!, '1.03', { home: 'T0STRANGER' });
  app.tap(a!, '1.04', { channel: 'C0EXAMPLE1' });
  app.idea('acme/app Not mine', { user: 'U0STRANGER' });
  app.idea('acme/app Not mine', { team: 'T0STRANGER' });
  app.idea('acme/app Not here', { channel: 'general' });
  app.message('hello', { bot_id: 'B0EXAMPLE1' });
  last = app.tap(b!, '1.05');
  app.idea('acme/app Show rain &amp; wind');
  await read;
  assert.deepEqual(acts, ['B', 'acme/app Show rain & wind']);
  const [answer, idea, ...more] = posted();
  assert.deepEqual([answer, idea?.['title'], more], [{ comment: 'B' }, 'Show rain & wind', []]);
  assert.deepEqual(app.sent().slice(1).map((m) => [m['channel'], m['text']]), [[USER, 'Answered B (Use bar) https://github.com/acme/app/issues/7#issuecomment-2'], [USER, 'Filed https://github.com/acme/app/issues/8']]);
  // The buttons go, the question stays.
  assert.deepEqual(app.calls.filter((c) => c.method === 'chat.update').map((c) => c.body), [{ channel: 'D0EXAMPLE1', ts: '1.1', text: 'Which name?', blocks: '[]' }]);
});

test('chat slack: after a lost connection it connects again, loses no confirmed tap and handles none twice', async (t) => {
  const app = await slackOf(t), { values: [a, b] } = await buttonsOf(app), secret = `${SECRET}-2`, letters: string[] = [];
  let open = app.connected();
  // Nothing was posted, so the buttons stay and only the tap itself tells a second delivery.
  const read = follow(secret, async (act) => {
    letters.push('letter' in act ? act.letter : '');
    // It arrives while the first one is answered, and the connection is lost before the next call.
    if (letters.length === 1) {
      const id = app.tap(b!, '2.02');
      await until(() => app.acks.includes(id));
      open = app.connected();
      app.sockets[0]!.destroy();
      void open.then(() => { app.tap(a!, '2.01'); app.tap(b!, '2.02'); app.tap(a!, '2.03'); });
    }
    return { text: 'not posted', again: true };
  }, () => letters.length >= 3);
  await open;
  app.tap(a!, '2.01');
  await read;
  assert.deepEqual(letters, ['A', 'B', 'A']);
  assert.equal(app.sockets.length, 2);
});

test('chat slack: the one-time code connects one user of one workspace, and the connection ends with it', async (t) => {
  const app = await slackOf(t), open = app.connected(), shown: string[] = [];
  const paired = pair(slack, `${SECRET}-3`, (line) => shown.push(line), mkdtempSync(join(tmpdir(), 'chat-pair-')), 'ABCDEFGH23');
  await open;
  const closed = once(app.sockets[0]!, 'end');
  app.message('WRONGCODE1', { user: 'U0STRANGER' });
  app.message('ABCDEFGH23', { user: 'U0STRANGER', channel: 'channel' });
  app.message('abcdefgh23');
  assert.equal(await paired, ACCOUNT);
  assert.match(shown.join('\n'), /to @cedarloom in Slack: ABCDEFGH23$/);
  await closed;
});

test('chat slack: no error holds a token or the address of a connection', async (t) => {
  const clean = (e: Error) => !/xoxb|xapp|wss?:/.test(String(e.stack)) && e.cause === undefined;
  t.mock.method(globalThis, 'fetch', async () => { throw new Error(`failed: ${SECRET}`); });
  await assert.rejects(slack.bot(SECRET), clean);
  await assert.rejects(slack.receive(`${SECRET}-4`, null), clean);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: false, error: 'invalid_auth' }));
  await assert.rejects(slack.receive(`${SECRET}-4`, null), /Slack refused apps\.connections\.open: invalid_auth/);
  await assert.rejects(slack.receive('xoxb-example-bot-token', null), (e: Error) => /no two Slack tokens/.test(e.message) && !e.message.includes('example'));
});
