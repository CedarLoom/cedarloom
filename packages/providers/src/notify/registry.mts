// The notify providers' registry for the watcher: a notification through each provider, the URL the user config's notify names and one
// request to it, which its heartbeat sends.
import { chat } from './chat.mts';
import { command } from './command.mts';
import type { Log, Notice, NotifyProvider, Sent } from '@cedarloom/contracts/notify';
import { desktop } from './desktop.mts';
import { ntfy } from './ntfy.mts';

export { notifyUrl, send, userDoc } from './url.mts';

const NOTIFIERS: NotifyProvider[] = [desktop, ntfy, chat, command];

// A notification: to the log, then to each provider and each of more. What each configured place did with it.
export async function notify(notice: Notice, userFile: string | undefined, log: Log, ...more: NotifyProvider[]): Promise<Sent[]> {
  log(notice.body);
  const sent: Sent[] = [];
  for (const provider of [...NOTIFIERS, ...more]) sent.push(...await provider.send(notice, userFile, log));
  return sent;
}
