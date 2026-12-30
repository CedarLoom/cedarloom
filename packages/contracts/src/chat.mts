// The chat services (docs/watcher/chat.md): where the owner answers a question and files an idea by message. A service only moves messages:
// whose they are and what one may do is decided in packages/watcher/src/chat.mts, the same for each service.
// packages/providers/src/chat/registry.mts names them.

// The service's names in commands and the config (name) and in texts (title). No error of a call holds the token.
export type ChatService = {
  name: string;
  title: string;
  // The description the owner makes the bot's app from, where the service takes one.
  app?: string;
  // The bot's name, and the address that opens its chat with a one-time code ready to send, where the service has one.
  bot: (token: string) => Promise<{ name: string; link?: (code: string) => string }>;
  // The events after cursor, null for all that wait, once there is one or after about a minute, and the cursor after them. The next call with
  // that cursor tells the service they arrived. A connection kept open between the calls ends with signal.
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
