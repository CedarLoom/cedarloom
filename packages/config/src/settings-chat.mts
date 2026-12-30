// Chat: the messaging services in which the owner answers questions and files ideas (chat), which the watcher's intake reads (packages/watcher/src/chat.mts).
import { CHAT_TITLES } from '@cedarloom/contracts/chat';
import type { Secret } from '@cedarloom/contracts/session';
import { isSecret, secretSchema } from './settings-session.mts';
import { type Effect, entries, fields, isObject, type Layers, named, pattern, ruled, type Schema } from './values.mts';

// token: the source of the bot's token; account: the one account that counts, by its id.
export type ChatLink = { token: Secret; account: string };
export type ChatSettings = { chat: Record<string, ChatLink> };

const ACCOUNT = /^[1-9]\d{0,19}$/;
export const CHAT_EFFECTS: Record<string, Effect[]> = { chat: ['security'] };

export const resolveChat = ({ user }: Layers): ChatSettings => ({ chat: chatOf(user) });
// The services a user config's chat connects, also of a file the loader refuses for another key.
export const chatOf = (doc: unknown): Record<string, ChatLink> => {
  const chat = isObject(doc) ? doc['chat'] : undefined;
  return Object.fromEntries((isObject(chat) ? entries(chat) : []).filter((e): e is [string, ChatLink] => isObject(e[1]) && isSecret(e[1]['token']) && ACCOUNT.test(String(e[1]['account']))));
};

export const chatForms = (): Record<string, Schema> => ({
  chat: named('Answers by message', fields(Object.fromEntries(Object.entries(CHAT_TITLES).map(([name, title]) => [name, named(title, {
    ...fields({
      token: named('Token of the bot', secretSchema(`The token of your ${title} bot: a file that holds it or a command that prints it.`)),
      account: named('Your account', ruled(`must be the number of a ${title} account in quotes, which cedarloom chat connect ${name} writes`, pattern(ACCOUNT, 'The number of the one account whose messages count.'))),
    }, `Your ${title} bot. cedarloom chat connect ${name} sets it up.`),
    required: ['token', 'account'],
  })])), 'Experimental. The messaging services in which you answer questions and file ideas.')),
});
