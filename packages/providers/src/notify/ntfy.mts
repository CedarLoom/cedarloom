// The ntfy notify provider: with notify.ntfy in the user config, one POST of the text to that topic.
import type { NotifyProvider } from '@cedarloom/contracts/notify';
import { notifyUrl, send } from './url.mts';

export const ntfy: NotifyProvider = {
  name: 'ntfy',
  send: async (text, userFile, log) => {
    const url = notifyUrl(userFile, 'ntfy', 'ntfy notification', log);
    if (url) await send(url, { method: 'POST', body: text }, 'ntfy notification', log);
  },
};
