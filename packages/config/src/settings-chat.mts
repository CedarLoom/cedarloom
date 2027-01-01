// Chat: the messaging services in which the owner answers questions and files ideas (chat), which the watcher's intake reads (packages/watcher/src/chat.mts).
import type { Secret } from '@cedarloom/contracts/session';
import { isSecret, secretSchema } from './settings-session.mts';
import { type Effect, entries, fields, type Layers, named, pattern, ruled, type Schema } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// token: the source of the bot's token, of both tokens for Slack; account: the one account that counts, by its id.
export type ChatLink = { token: Secret; account: string };
export type ChatSettings = { chat: Record<string, ChatLink> };

// The accounts of each service: a number, or a user in a workspace.
const ACCOUNTS: Record<string, RegExp> = { telegram: /^[1-9]\d{0,19}$/, discord: /^[1-9]\d{0,19}$/, slack: /^T[A-Z0-9]{2,20}:[UW][A-Z0-9]{2,20}$/ };
export const CHAT_EFFECTS: Record<string, Effect[]> = { chat: ['security'] };

export const resolveChat = ({ user }: Layers): ChatSettings => ({ chat: chatOf(user) });
// The services a user config's chat connects, also of a file the loader refuses for another key.
export const chatOf = (doc: unknown): Record<string, ChatLink> => {
  const chat = isObject(doc) ? doc['chat'] : undefined;
  return Object.fromEntries((isObject(chat) ? entries(chat) : []).filter((e): e is [string, ChatLink] => isObject(e[1]) && isSecret(e[1]['token']) && ACCOUNTS[e[0]]?.test(String(e[1]['account'])) === true));
};

const service = (name: string, title: string, bot: string, token: string, rule: string, account: string): Schema => named(title, {
  ...fields({
    token: named(`Token of the ${title} bot`, secretSchema(token)),
    account: named(`Your ${title} account`, ruled(`must be ${rule}, which cedarloom chat connect ${name} writes`, pattern(ACCOUNTS[name]!, account))),
  }, `${bot} cedarloom chat connect ${name} sets it up.`),
  required: ['token', 'account'],
});
export const chatForms = (): Record<string, Schema> => ({
  chat: named('Answers by message', fields({
    telegram: service('telegram', 'Telegram', 'Your Telegram bot.', 'The token of your Telegram bot: a file that holds it or a command that prints it.', 'the number of a Telegram account in quotes', 'The number of the one account whose messages count.'),
    discord: service('discord', 'Discord', 'Your Discord bot.', 'The token of your Discord bot: a file that holds it or a command that prints it.', 'the number of a Discord account in quotes', 'The number of the one account whose messages count.'),
    slack: service('slack', 'Slack', 'Your Slack app.', 'The app-level token and the bot token of your Slack app: a file that holds both or a command that prints both.', '"<workspace ID>:<user ID>"', 'The one user whose messages count, in the one workspace.'),
  }, 'Experimental. The messaging services in which you answer questions and file ideas.')),
});
