// The notify providers (docs/decisions/0009-providers-by-capability.md): where a notification goes beyond the watcher's log. desktop
// shows it on this machine; ntfy posts it to the user config's notify.ntfy topic; command hands it to the user config's notify.command.
// No config names one: each sends where it is set up. An approved extension's notify providers, which the user config's notify.providers
// names, come from the caller (packages/extensions/src/notify.mts). registry.mts sends through each. url.mts beside this
// file reads the user config's notify values and requests a notify URL, which the watcher's heartbeat shares; it is no provider of this
// contract.

// The watcher's log: a line and its level.
export type Log = (line: string, level?: 'info' | 'warn') => void;
// send shows or sends text; userFile is the user config, which holds a provider's secret URL. It logs a failure and never throws.
export type NotifyProvider = { name: string; send: (text: string, userFile: string | undefined, log: Log) => Promise<void> };
