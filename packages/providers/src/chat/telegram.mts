// Telegram as a chat service, through its Bot API (https://core.telegram.org/bots/api). It asks for messages (getUpdates), so the machine
// needs no public address. The token stands in each address, so no error holds an address.
import { CHAT_TITLES, type ChatEvent, type ChatService } from '@cedarloom/contracts/chat';
import { escaped } from '@cedarloom/shared/child';

// <bot id>:<secret>
const TOKEN = /^(\d{1,20}):[\w-]{20,}$/;
// How long Telegram holds a call that waits for messages, and how long any call may take beyond that.
const WAIT_S = 50, CALL_MS = 20_000;

const botId = (token: string) => {
  const id = TOKEN.exec(token)?.[1];
  if (id === undefined) throw new Error('it gives no Telegram bot token, which @BotFather makes');
  return id;
};
async function call<T>(token: string, method: string, body: object, signal?: AbortSignal, ms = CALL_MS): Promise<T> {
  botId(token);
  const time = AbortSignal.timeout(ms);
  let status: number, doc: { ok?: boolean; result?: T; description?: string };
  try {
    // No redirect: one would send the token elsewhere.
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), redirect: 'error', signal: signal ? AbortSignal.any([signal, time]) : time });
    status = r.status;
    doc = await r.json() as typeof doc;
  } catch { throw new Error(`Telegram did not answer ${method}`); }
  if (doc.ok !== true) throw new Error(`Telegram refused ${method}: ${escaped(String(doc.description ?? `HTTP ${status}`)).replaceAll(token, '[token]')}`);
  return doc.result as T;
}

type User = { id: number; is_bot?: boolean };
type Message = { message_id: number; from?: User; chat: { id: number; type: string }; text?: string; forward_origin?: object; via_bot?: object };
type Update = { update_id: number; message?: Message; callback_query?: { id: string; from: User; message?: Message; data?: string } };
// A private chat has the id of the one account in it.
const alone = (from: User, message: Message | undefined) => message?.chat.type === 'private' && message.chat.id === from.id && !from.is_bot;
function eventOf({ message, callback_query: tap }: Update): ChatEvent[] {
  if (tap?.message && tap.data !== undefined) return [{ account: String(tap.from.id), private: alone(tap.from, tap.message), tap: { id: tap.id, message: String(tap.message.message_id), data: tap.data } }];
  if (message?.from && message.text !== undefined) return [{ account: String(message.from.id), private: alone(message.from, message) && !message.forward_origin && !message.via_bot, text: message.text }];
  return [];
}

export const telegram: ChatService = {
  name: 'telegram',
  title: CHAT_TITLES.telegram,
  async bot(token) {
    const { username } = await call<{ username: string }>(token, 'getMe', {});
    return { name: `@${username}`, reach: (code) => `or open https://t.me/${username}?start=${code} on the device you use Telegram on, and tap Start` };
  },
  // The cursor is <bot id>:<the next update's id>, as another bot counts its own.
  async receive(token, cursor, signal) {
    const id = botId(token), [bot, next] = cursor?.split(':') ?? [];
    const updates = await call<Update[]>(token, 'getUpdates', { timeout: WAIT_S, allowed_updates: ['message', 'callback_query'], ...(bot === id ? { offset: Number(next) } : {}) }, signal, WAIT_S * 1000 + CALL_MS);
    const last = updates.at(-1);
    return { events: updates.flatMap(eventOf), cursor: last ? `${id}:${last.update_id + 1}` : cursor };
  },
  async send(token, account, text, buttons = []) {
    const keyboard = buttons.map((b) => [{ text: b.label, callback_data: b.data }]);
    await call(token, 'sendMessage', { chat_id: Number(account), text, link_preview_options: { is_disabled: true }, ...(keyboard.length ? { reply_markup: { inline_keyboard: keyboard } } : {}) });
  },
  async arrived(token, tap) { await call(token, 'answerCallbackQuery', { callback_query_id: tap.id }); },
  async close(token, account, tap) { await call(token, 'editMessageReplyMarkup', { chat_id: Number(account), message_id: Number(tap.message) }); },
};
