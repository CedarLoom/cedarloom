// The notify providers of approved extensions that the user config's notify.providers names: each gets every notice through its send
// subcommand, with the Notice of @cedarloom/contracts/notify as its one JSON argument (packages/providers/src/notify/extension.schema.json).
import { join } from 'node:path';
import { isNotifyProviders } from '@cedarloom/config/config';
import { stateFolder } from '@cedarloom/shared/state';
import type { NotifyProvider, Sent } from '@cedarloom/contracts/notify';
import { userNotify } from '@cedarloom/providers/notify/url';
import { parseExtensionProvider } from '@cedarloom/contracts/names';
import { escapeLines, runExtensionProvider } from './run.mts';

const WHAT = 'extension notification';

export const extensionNotify: NotifyProvider = {
  name: 'extensions',
  send: async (notice, userFile, log) => {
    const names = userNotify(userFile, 'providers', WHAT, log);
    if (names === undefined) return [];
    if (!isNotifyProviders(names)) {
      const failed = 'notify.providers is no list of <extension id>/<provider>, as the config needs';
      log(`${WHAT} not sent: ${failed}`, 'warn');
      return [{ to: 'extensions', failed }];
    }
    const sent: Sent[] = [];
    const store = join(stateFolder(process.env), 'extensions');
    for (const name of names) {
      const { id, provider } = parseExtensionProvider(name)!;
      let failed: string | null = null;
      try {
        const res = await runExtensionProvider(store, id, provider, 'notify', ['send', JSON.stringify(notice)]);
        // The schema holds: { "sent": true } or { "sent": false, "reason" }.
        if ('output' in res && res.output['sent'] === false) failed = String(res.output['reason']);
      } catch (e) {
        failed = (e as Error).message;
      }
      if (failed !== null) {
        failed = escapeLines(failed).replaceAll('\n', '; ');
        log(`${name} notification not sent: ${failed}`, 'warn');
      }
      sent.push({ to: name, failed });
    }
    return sent;
  },
};
