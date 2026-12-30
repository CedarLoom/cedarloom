// Slack as a chat service, through its own packages: Socket Mode (https://docs.slack.dev/apis/events-api/using-socket-mode), in which the
// machine opens the connection and so needs no public address, and the Web API. No error holds a token, a message or the connection's address.
import { createRequire } from 'node:module';
import { CHAT_TITLES, type ChatButton, type ChatEvent, type ChatService } from '@cedarloom/contracts/chat';
import type { SocketModeOptions } from '@slack/socket-mode';

// Loaded at the first call: a watcher without Slack never needs them.
const load = createRequire(import.meta.url);
const WAIT_MS = 50_000, CALL_MS = 20_000, MINUTE = 60_000;
// The packages' own log lines hold messages and addresses.
const nothing = () => {};
const SILENT = { debug: nothing, info: nothing, warn: nothing, error: nothing, setLevel: nothing, setName: nothing, getLevel: () => 'error' } as unknown as NonNullable<SocketModeOptions['logger']>;
// Who calls makes the call again, so the packages do not.
const options = () => ({ retryConfig: { retries: 0 }, timeout: CALL_MS, rejectRateLimitedCalls: true });

// The app's token (xapp-), which opens the connection, and the bot's (xoxb-), which writes: the one secret holds both, in any order.
function tokensOf(secret: string) {
  const words = secret.split(/\s+/), app = words.find((w) => /^xapp-[\w-]{10,}$/.test(w)), bot = words.find((w) => /^xoxb-[\w-]{10,}$/.test(w));
  if (!app || !bot || words.length !== 2) throw new Error('it gives no two Slack tokens: the app-level token (xapp-...) and the bot token (xoxb-...), with a space or a line break between them');
  return { app, bot };
}
type Failed = { data?: { error?: unknown }; statusCode?: number; retryAfter?: number };
// Why a call failed, by Slack's error code alone.
function why(method: string, e: unknown): Error {
  const { data, statusCode, retryAfter } = e as Failed, code = /^[a-z_]{1,60}$/.exec(String(data?.error))?.[0] ?? (retryAfter !== undefined ? 'too many calls' : statusCode !== undefined ? `HTTP ${statusCode}` : undefined);
  return new Error(code === undefined ? `Slack did not answer ${method}` : `Slack refused ${method}: ${code}`);
}
async function call<T>(secret: string, method: string, body: Record<string, unknown> = {}): Promise<T> {
  const { bot } = tokensOf(secret), { WebClient } = load('@slack/web-api') as typeof import('@slack/web-api');
  try { return await new WebClient(bot, { ...options(), logger: SILENT }).apiCall(method, body) as T; } catch (e) { throw why(method, e); }
}

type Payload = {
  // A tap.
  type?: string; team?: { id: string } | null; user?: { id: string; team_id?: string }; channel?: { id: string }; message?: { ts: string; text?: string }; actions?: { value?: string; action_ts: string }[];
  // A message.
  team_id?: string; event_id?: string; event?: { type: string; subtype?: string; bot_id?: string; channel_type?: string; team?: string; user?: string; text?: string };
  // A command, which Slack shows to nobody but the one who sends it.
  command?: string; user_id?: string; channel_name?: string; text?: string; trigger_id?: string;
};
// key: the same for an event that Slack delivers again.
type Arrived = { key: string; event: ChatEvent };
// The account is one user in one workspace; team is the workspace of the app, sender's that of the user where Slack names it.
const accountOf = (team: string, user: string) => `${team}:${user}`;
const own = (team: string, sender: string | undefined) => sender === undefined || sender === team;
// Slack's markup of a link and of the three characters it escapes.
const plain = (text: string) => text.replace(/<(https?:[^|>]+)(?:\|[^>]*)?>/g, '$1').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
function arrivedOf(kind: string, p: Payload): Arrived | null {
  const { event, message, user, team } = p, action = p.actions?.[0];
  if (kind === 'interactive' && p.type === 'block_actions' && team && user && message && p.channel && action?.value !== undefined) {
    // The message as close writes it again, as Slack gives it only here.
    const tap = { id: action.action_ts, message: JSON.stringify([p.channel.id, message.ts, message.text ?? '']), data: action.value };
    return { key: `${user.id}/${action.action_ts}`, event: { account: accountOf(team.id, user.id), private: p.channel.id.startsWith('D') && own(team.id, user.team_id), tap } };
  }
  if (kind === 'events_api' && p.team_id && p.event_id && event?.type === 'message' && event.user && event.text !== undefined && !event.subtype && !event.bot_id) {
    return { key: p.event_id, event: { account: accountOf(p.team_id, event.user), private: event.channel_type === 'im' && own(p.team_id, event.team), text: plain(event.text) } };
  }
  if (kind === 'slash_commands' && p.team_id && p.user_id && p.trigger_id) {
    return { key: p.trigger_id, event: { account: accountOf(p.team_id, p.user_id), private: p.channel_name === 'directmessage', text: `${p.command} ${plain(p.text ?? '')}` } };
  }
  return null;
}

// The line to one app: what arrived and is not yet handed on, which outlives a connection, as Slack was told that it came; open: the
// connection and when it was opened, null without one; wake ends the wait of receive.
type Line = { arrived: Arrived[]; open: { since: number } | null; wake: () => void };
const lines = new Map<string, Line>();
// Opens the connection of line, which stays open between the calls of receive, until signal.
async function connect(secret: string, line: Line, signal: AbortSignal | undefined) {
  const { app } = tokensOf(secret), { SocketModeClient } = load('@slack/socket-mode') as typeof import('@slack/socket-mode');
  // Its own reconnecting ends the process where Slack refuses the token.
  const client = new SocketModeClient({ appToken: app, autoReconnectEnabled: false, logger: SILENT, clientOptions: options() });
  client.on('slack_event', ({ ack, type, body }: { ack: () => Promise<void>; type: string; body: Payload }) => {
    // At once, as Slack shows a tap as failed after 3 seconds. Where the connection ends before, Slack may send the event again.
    ack().catch(nothing);
    const arrived = arrivedOf(type, body);
    if (arrived) line.arrived.push(arrived);
    line.wake();
  });
  const open = { since: Date.now() };
  client.on('disconnected', () => { if (line.open === open) line.open = null; line.wake(); });
  const end = () => { void client.disconnect(); };
  signal?.addEventListener('abort', end, { once: true });
  const late = setTimeout(end, CALL_MS);
  line.open = open;
  try { await client.start(); } catch (e) { end(); throw why('apps.connections.open', e ?? {}); } finally { clearTimeout(late); }
}

// How many events the cursor remembers.
const KEPT = 100;
// The most characters Slack takes in the text of a block.
const BLOCK = 3000;
const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
const markup = (text: string) => Array.from(text, (c) => escapes[c] ?? c);
function blocksOf(text: string, buttons: ChatButton[]) {
  const parts = [''];
  for (const c of markup(text)) if (parts.at(-1)!.length + c.length > BLOCK) parts.push(c); else parts[parts.length - 1] += c;
  // Slack cuts the words on a button after about 30 characters, so they stand beside it.
  return [...parts.map((part) => ({ type: 'section', text: { type: 'mrkdwn', text: part } })), ...buttons.map((b) => ({
    type: 'section', text: { type: 'plain_text', text: b.label.slice(0, BLOCK), emoji: false },
    accessory: { type: 'button', action_id: 'answer', text: { type: 'plain_text', text: 'Choose' }, accessibility_label: b.label.slice(0, 75), value: b.data },
  }))];
}

// The description Slack makes the app from (https://docs.slack.dev/reference/app-manifest): its private chat, /idea, and the least rights for both.
const APP = {
  display_information: { name: 'CedarLoom', description: 'Answer questions of CedarLoom and send it ideas.' },
  features: {
    app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
    bot_user: { display_name: 'CedarLoom', always_online: false },
    slash_commands: [{ command: '/idea', description: 'File an idea as a ticket', usage_hint: 'owner/repo your idea', should_escape: false }],
  },
  oauth_config: { scopes: { bot: ['chat:write', 'commands', 'im:history'] } },
  settings: { event_subscriptions: { bot_events: ['message.im'] }, interactivity: { is_enabled: true }, org_deploy_enabled: false, socket_mode_enabled: true, token_rotation_enabled: false },
};

export const slack: ChatService = {
  name: 'slack',
  title: CHAT_TITLES.slack,
  app: JSON.stringify(APP, null, 2),
  async bot(secret) { return { name: `@${(await call<{ user: string }>(secret, 'auth.test')).user}` }; },
  // The cursor is the keys of the last events, so one that Slack delivers again, also on another connection or after a restart, is dropped.
  async receive(secret, cursor, signal) {
    const line = lines.get(secret) ?? { arrived: [], open: null, wake: nothing };
    lines.set(secret, line);
    if (!line.arrived.length && !line.open) await connect(secret, line, signal);
    const { open } = line;
    if (!line.arrived.length && open) {
      await new Promise<void>((done) => {
        const timer = setTimeout(done, WAIT_MS);
        line.wake = () => { clearTimeout(timer); done(); };
      });
    }
    const keys = new Set(cursor?.split(' ')), events = line.arrived.splice(0).flatMap(({ key, event }) => (keys.has(key) ? [] : (keys.add(key), [event])));
    // Slack ends each connection after some hours, and the next call opens another at once; one that ends early counts as a failure.
    if (!events.length && !line.open && (!open || Date.now() - open.since < MINUTE)) throw new Error('the connection to Slack ended');
    return { events, cursor: events.length ? [...keys].slice(-KEPT).join(' ') : cursor };
  },
  async send(secret, account, text, buttons = []) {
    await call(secret, 'chat.postMessage', { channel: account.split(':')[1], text: markup(text).join(''), unfurl_links: false, unfurl_media: false, ...(buttons.length ? { blocks: blocksOf(text, buttons) } : {}) });
  },
  // connect confirmed it when it came.
  async arrived() {},
  async close(secret, _account, tap) {
    const [channel, ts, text] = JSON.parse(tap.message) as string[];
    await call(secret, 'chat.update', { channel, ts, text, blocks: [] });
  },
};
