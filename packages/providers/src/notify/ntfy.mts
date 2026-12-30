// The ntfy notify provider: with notify.ntfy in the user config, one POST of the notice's text to the topic it names. Its link, where it has
// one, is the Click header: a tap opens it.
import type { NotifyProvider } from '@cedarloom/contracts/notify';
import { notifyUrl, send } from './url.mts';

export const ntfy: NotifyProvider = {
  name: 'ntfy',
  send: async ({ body, url: link }, userFile, log) => {
    let failed: string | null = null;
    const url = notifyUrl(userFile, 'ntfy', 'ntfy notification', (line, level) => { failed = line; log(line, level); });
    // As a URL's href, the link is percent-encoded: a header holds no other characters.
    if (url) failed = await send(url, { method: 'POST', body, ...(link ? { headers: { Click: new URL(link).href } } : {}) }, 'ntfy notification', log);
    return url || failed !== null ? [{ to: 'ntfy', failed }] : [];
  },
};
