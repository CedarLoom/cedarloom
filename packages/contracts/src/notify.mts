// The notify providers (docs/decisions/0009-providers-by-capability.md): where a notification goes beyond the watcher's log. desktop
// shows it on this machine; ntfy posts it to the topic the user config's notify.ntfy names; chat posts it to each chat of its notify.chat;
// command hands it to its notify.command.
// No config names one: each sends where it is set up. An approved extension's notify providers, which the user config's notify.providers
// names, come from the caller (packages/extensions/src/notify.mts). packages/providers/src/notify/registry.mts sends through each.
// packages/providers/src/notify/url.mts reads the user config's notify values and requests a notify URL, which the watcher's heartbeat
// shares; it is no provider of this contract.

// The services a chat of notify.chat may be of.
export const CHATS = ['slack', 'discord', 'teams', 'google-chat'] as const;
// The watcher's log: a line and its level.
export type Log = (line: string, level?: 'info' | 'warn') => void;
// What a provider gets: kind is the owner step or what else the notice reports; repo, number and url name its issue or pull request
// where there is one. No other ticket text.
export type Notice = { title: string; body: string; kind: string; repo?: string; number?: number; url?: string };
export const notice = (kind: string, body: string, about: Pick<Notice, 'repo' | 'number' | 'url'> = {}): Notice => ({ title: 'CedarLoom', body, kind, ...about });
// What one configured place did with a notice: failed says why, else null.
export type Sent = { to: string; failed: string | null };
// send shows or sends a notice and returns one Sent per place it is set up for, none where it is not; userFile is the user config,
// which names a provider's secret URL. It logs a failure and never throws.
export type NotifyProvider = { name: string; send: (notice: Notice, userFile: string | undefined, log: Log) => Promise<Sent[]> };
