// The chat notify provider: one POST of the notice to the incoming webhook of each chat in the user config's notify.chat, in its service's
// form. No server or public address of your own is needed.
import { setTimeout as sleep } from 'node:timers/promises';
import { CHAT_RULE } from '@cedarloom/config/config';
import { CHATS, type Log, type Notice, type NotifyProvider, type Sent } from '@cedarloom/contracts/notify';
import { failure, send, urlOf, userDoc } from './url.mts';

const SLACK: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
// The message of each service. None can ping anyone, whatever the notice's text holds.
const FORMS: Record<typeof CHATS[number], (notice: Notice) => unknown> = {
  // A mention, as <!channel>, needs an unescaped < (https://docs.slack.dev/messaging/formatting-message-text).
  slack: ({ body }) => ({ text: body.replace(/[&<>]/g, (c) => SLACK[c]!) }),
  // Discord refuses a longer text (https://docs.discord.com/developers/resources/webhook#execute-webhook).
  discord: ({ body }) => ({ content: body.slice(0, 2000), allowed_mentions: { parse: [] } }),
  // A mention needs an entity of the card that names it, and a card links no bare URL: the button opens it
  // (https://learn.microsoft.com/microsoftteams/platform/task-modules-and-cards/cards/cards-format).
  teams: ({ body, url }) => ({ type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: {
    type: 'AdaptiveCard', version: '1.4', body: [{ type: 'TextBlock', text: body, wrap: true }], ...(url ? { actions: [{ type: 'Action.OpenUrl', title: 'Open', url }] } : {}),
  } }] }),
  // Google Chat has no escape for <users/all>, so a zero-width space breaks it (https://developers.google.com/workspace/chat/format-messages).
  'google-chat': ({ body }) => ({ text: body.replaceAll('<', '<\u200b') }),
};

export const chat: NotifyProvider = {
  name: 'chat',
  send: async (notice, userFile, log) => {
    const doc = userDoc(userFile, 'chat notification', log), chats = doc?.notify?.['chat'];
    if (doc === undefined || chats === undefined) return [];
    const sent: Sent[] = [];
    // A value that is no list is one entry that fails.
    for (const [i, entry] of (Array.isArray(chats) ? chats : [null]).entries()) {
      const at = Array.isArray(chats) ? `notify.chat[${i}]` : 'notify.chat';
      const { service, ...source } = (entry ?? {}) as Record<string, unknown>;
      const known = CHATS.find((name) => name === service), to = known ? `${known} (${at})` : at;
      let failed: string | null;
      try {
        if (!known) throw new Error(CHAT_RULE);
        failed = await post(urlOf(at, source, doc, true), FORMS[known](notice));
      } catch (e) { failed = failure(e); }
      if (failed !== null) log(`${to} notification not sent: ${failed}`, 'warn');
      sent.push({ to, failed });
    }
    return sent;
  },
};

// The caller logs a failure, with its chat.
const quiet: Log = () => {};
// Posts message to url: why it failed, else null. A chat takes about one message a second, so one refused as too many goes out once more.
async function post(url: string, message: unknown): Promise<string | null> {
  const once = () => send(url, { method: 'POST', body: JSON.stringify(message), headers: { 'content-type': 'application/json' } }, '', quiet);
  const failed = await once();
  if (failed !== 'HTTP 429') return failed;
  await sleep(2000);
  return once();
}
