// Discord as a chat service, with the packages of discord.js for its Gateway (@discordjs/ws) and its HTTP calls (@discordjs/rest). What the
// owner sends comes over a connection this machine opens, so it needs no public address. The connection stays open between the calls of
// receive; the package resumes a lost one, for which Discord sends again what was missed. An interaction's address holds a token of its
// own, so no error names an address.
import { EventEmitter, once } from 'node:events';
import { createRequire } from 'node:module';
import { CHAT_TITLES, type ChatEvent, type ChatService } from '@cedarloom/contracts/chat';
import { escaped } from '@cedarloom/shared/child';
import type { REST } from '@discordjs/rest';
import type { SessionInfo } from '@discordjs/ws';

// Loaded at the first call: only who uses Discord loads its packages, and the CLI, which bundles this file, has none of them.
const load = createRequire(import.meta.url);
const TOKEN = /^[\w-]{20,}\.[\w-]{5,}\.[\w-]{20,}$/;
// How long receive waits for an event, and how long the connection may be gone before it is given up and opened anew.
const WAIT_MS = 50_000, CALL_MS = 20_000;
// The one intent: messages in the bot's own private chats (https://docs.discord.com/developers/events/gateway). Taps need none.
const DIRECT_MESSAGES = 1 << 12;
// The characters Discord takes in a message and shows on a button.
const TEXT = 2000, LABEL = 80;

function client(token: string): REST {
  if (!TOKEN.test(token)) throw new Error('it gives no Discord bot token, which the Developer Portal makes');
  const { REST } = load('@discordjs/rest') as typeof import('@discordjs/rest');
  // No redirect: one would send the token elsewhere. No long wait: the watcher's poll waits for a notice.
  const makeRequest = (url: string, init: object) => fetch(url, { ...init, redirect: 'error' });
  return new REST({ makeRequest, hashSweepInterval: 0, handlerSweepInterval: 0, rejectOnRateLimit: ({ retryAfter }) => retryAfter > CALL_MS }).setToken(token);
}
const failure = (token: string, what: string, e: unknown) => new Error(`${what}: ${escaped((e as Error).message).replaceAll(token, '[token]')}`);
async function call<T>(token: string, method: 'get' | 'post' | 'patch', route: `/${string}`, body?: object, auth = true): Promise<T> {
  const rest = client(token);
  try { return await rest[method](route, { ...(body ? { body } : {}), auth, signal: AbortSignal.timeout(CALL_MS) }) as T; } catch (e) {
    throw failure(token, (e as { status?: number }).status ? 'Discord refused a call' : 'Discord did not answer', e);
  }
}
// The private chat of the bot with account, which Discord makes once.
const chatWith = async (token: string, account: string) => (await call<{ id: string }>(token, 'post', '/users/@me/channels', { recipient_id: account })).id;

type User = { id: string; bot?: boolean };
type Interaction = { id: string; token: string; type: number; context?: number; user?: User; member?: { user: User }; message?: { id: string }; data?: { custom_id?: string } };
type Message = { id: string; author: User; guild_id?: string; webhook_id?: string; content: string; message_reference?: { type?: number } };
const COMPONENT = 3, BOT_DM = 1, FORWARD = 1;
function eventOf(type: string, d: unknown): (ChatEvent & { id: string }) | null {
  if (type === 'INTERACTION_CREATE') {
    const { id, token, type: kind, context, user, member, message, data } = d as Interaction, from = user ?? member?.user;
    if (kind !== COMPONENT || !from || !message || data?.custom_id === undefined) return null;
    return { id, account: from.id, private: context === BOT_DM, tap: { id: `${id}/${token}`, message: message.id, data: data.custom_id } };
  }
  if (type !== 'MESSAGE_CREATE') return null;
  const { id, author, guild_id: guild, webhook_id: webhook, content, message_reference: about } = d as Message;
  return { id, account: author.id, private: guild === undefined && webhook === undefined && !author.bot && about?.type !== FORWARD, text: content };
}

// bell rings on an event and on the end of the connection. down: since when it is gone, null while it stands.
type Link = { events: ChatEvent[]; bell: EventEmitter; down: number | null; failed: Error | null; end: () => void };
const links = new Map<string, Link>();
// The events that came, as Discord may send one again on a resumed connection.
const seen = new Set<string>(), MOST_SEEN = 1000;
function connect(token: string): Link {
  const rest = client(token), { WebSocketManager, WebSocketShardEvents: on } = load('@discordjs/ws') as typeof import('@discordjs/ws');
  let session: SessionInfo | null = null, over = false;
  const manager = new WebSocketManager({
    token, rest,
    // oxlint-disable-next-line typescript/no-unsafe-enum-assignment -- the enum is in discord-api-types, which nothing else here needs
    intents: DIRECT_MESSAGES,
    // Private chats come on the first shard alone.
    shardCount: 1,
    updateSessionInfo: (_shard, info) => { session = info; },
    // The package asks for the session before each try to connect. Its destroy() ends no try that is still to come, so that one waits here.
    retrieveSessionInfo: () => (over ? new Promise<null>(() => {}) : session),
  });
  const link: Link = { events: [], bell: new EventEmitter(), down: Date.now(), failed: null, end: () => { over = true; void manager.destroy(); } };
  const fail = (e: unknown) => {
    link.failed ??= failure(token, 'Discord did not connect', e);
    link.bell.emit('ring');
  };
  const up = () => { link.down = null; };
  manager.on(on.Ready, up).on(on.Resumed, up).on(on.Closed, () => { link.down ??= Date.now(); }).on(on.Error, fail);
  manager.on(on.Dispatch, ({ t, d }) => {
    const event = eventOf(t, d);
    if (over || !event || seen.has(event.id)) return;
    seen.add(event.id);
    if (seen.size > MOST_SEEN) seen.delete(seen.values().next().value!);
    link.events.push(event);
    link.bell.emit('ring');
  });
  manager.connect().catch(fail);
  return link;
}

// Not waited for: the package's destroy() may never end where the connection was still being made.
function end(token: string) {
  links.get(token)?.end();
  links.delete(token);
}

export const discord: ChatService = {
  name: 'discord',
  title: CHAT_TITLES.discord,
  async bot(token) {
    const { id, name, bot } = await call<{ id: string; name: string; bot?: { username: string } }>(token, 'get', '/applications/@me');
    return { name: bot?.username ?? name, reach: () => `You can write to it once it shares a server with you. To add it to one of yours, open https://discord.com/oauth2/authorize?client_id=${id}&scope=bot&permissions=0` };
  },
  // No cursor: Discord keeps nothing for a bot that is not connected.
  async receive(token, _cursor, signal) {
    let link = links.get(token);
    if (!link) {
      link = connect(token);
      links.set(token, link);
      signal?.addEventListener('abort', () => end(token), { once: true });
    }
    const time = AbortSignal.timeout(WAIT_MS);
    if (!link.events.length && !link.failed) try { await once(link.bell, 'ring', { signal: signal ? AbortSignal.any([signal, time]) : time }); } catch { /* the wait is over */ }
    if (link.down !== null && Date.now() - link.down >= WAIT_MS) link.failed ??= new Error('Discord cannot be reached');
    if (link.failed && !link.events.length) {
      end(token);
      throw link.failed;
    }
    return { events: link.events.splice(0), cursor: null };
  },
  async send(token, account, text, buttons = []) {
    const channel = await chatWith(token, account), short = (label: string) => (Array.from(label).length > LABEL ? `${Array.from(label).slice(0, LABEL - 3).join('')}...` : label);
    // The text holds in full what a button cuts.
    const whole = [text, ...buttons.map((b) => b.label).filter((label) => short(label) !== label)].join('\n\n');
    // Cut at a line's end where one is near enough.
    const parts = (whole.match(new RegExp(`[^]{1,${TEXT}}(?=\\n|$)|[^]{1,${TEXT}}`, 'gu')) ?? []).map((part) => part.trim()).filter(Boolean);
    const components = buttons.map((b) => ({ type: 1, components: [{ type: 2, style: 2, label: short(b.label), custom_id: b.data }] }));
    for (const [i, content] of parts.entries()) {
      // flags: no preview of a link.
      await call(token, 'post', `/channels/${channel}/messages`, { content, flags: 4, allowed_mentions: { parse: [] }, ...(i === parts.length - 1 ? { components } : {}) });
    }
  },
  // Type 6 confirms a tap and changes nothing on the screen. Discord takes it for three seconds.
  async arrived(token, tap) { await call(token, 'post', `/interactions/${tap.id}/callback`, { type: 6 }, false); },
  async close(token, account, tap) { await call(token, 'patch', `/channels/${await chatWith(token, account)}/messages/${tap.message}`, { components: [] }); },
};
