// The chat services (docs/watcher/chat.md): where the owner answers a question and files an idea by message. A service only moves messages:
// whose they are and what one may do is decided in packages/watcher/src/chat.mts, the same for each service.
// packages/providers/src/chat/registry.mts has the code of each.

// Each service by its name in commands and the config, with its name in texts.
export const CHAT_TITLES = { telegram: 'Telegram', discord: 'Discord', slack: 'Slack' } as const;
export type ChatName = keyof typeof CHAT_TITLES;

// No error of a call holds the token.
export type ChatService = {
  name: ChatName;
  title: string;
  // The description the owner makes the bot's app from, where the service takes one.
  app?: string;
  // The bot's name, and a line that says how the owner reaches its chat to send a one-time code, where the name alone does not.
  bot: (token: string) => Promise<{ name: string; reach?: (code: string) => string }>;
  // The events after cursor, null for all that wait, once there is one or after about a minute, and the cursor after them. The next call with
  // that cursor tells the service they arrived. A service that keeps no messages gives null. A connection kept open between the calls ends with
  // signal.
  receive: (token: string, cursor: string | null, signal?: AbortSignal) => Promise<{ events: ChatEvent[]; cursor: string | null }>;
  // Sends account a message of at most 4000 characters in its private chat with the bot, with a row per button.
  send: (token: string, account: string, text: string, buttons?: ChatButton[]) => Promise<void>;
  // Tells the app that tap arrived.
  arrived: (token: string, tap: Tap) => Promise<void>;
  // Takes the buttons off the message of tap.
  close: (token: string, account: string, tap: Tap) => Promise<void>;
};
// A button, which gives data, at most 64 bytes, back when tapped.
export type ChatButton = { label: string; data: string };
type Tap = { id: string; message: string; data: string };
// What an account sent: private: in its own chat with the bot, where nobody else reads or writes, and in its own words, not passed on from
// another account. A tap or message the service delivers again is one event.
export type ChatEvent = { account: string; private: boolean } & ({ text: string } | { tap: Tap });
