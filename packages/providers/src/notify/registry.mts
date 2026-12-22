// The notify providers' registry for the watcher: a notification through each provider, the user config's notify URL and one request to
// it, which its heartbeat sends.
import { command } from './command.mts';
import type { Log, NotifyProvider } from '@cedarloom/contracts/notify';
import { desktop } from './desktop.mts';
import { ntfy } from './ntfy.mts';

export { notifyUrl, send } from './url.mts';

const NOTIFIERS: NotifyProvider[] = [desktop, ntfy, command];

// A notification: to the log, then to each provider and each of more.
export async function notify(text: string, userFile: string | undefined, log: Log, ...more: NotifyProvider[]) {
  log(text);
  for (const provider of [...NOTIFIERS, ...more]) await provider.send(text, userFile, log);
}
