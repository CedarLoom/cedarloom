// The notify providers (docs/decisions/0009-providers-by-capability.md): where a notification goes beyond the watcher's log. desktop
// shows it on this machine; ntfy posts it to the user config's notify.ntfy topic; command hands it to the user config's notify.command.
// No config names one: each sends where it is set up. An approved extension's notify providers, which the user config's notify.providers
// names, come from the caller (extensions/notify.mts). url.mts beside this file reads the user config's notify values and requests a
// notify URL, which the watcher's heartbeat shares; it is no provider of this contract.
import { command } from './command.mts';
import { desktop } from './desktop.mts';
import { ntfy } from './ntfy.mts';

// The watcher's log: a line and its level.
export type Log = (line: string, level?: 'info' | 'warn') => void;
// send shows or sends text; userFile is the user config, which holds a provider's secret URL. It logs a failure and never throws.
export type NotifyProvider = { name: string; send: (text: string, userFile: string | undefined, log: Log) => Promise<void> };

export const NOTIFIERS: NotifyProvider[] = [desktop, ntfy, command];

// A notification: to the log, then to each provider and each of more.
export async function notify(text: string, userFile: string | undefined, log: Log, ...more: NotifyProvider[]) {
  log(text);
  for (const provider of [...NOTIFIERS, ...more]) await provider.send(text, userFile, log);
}
