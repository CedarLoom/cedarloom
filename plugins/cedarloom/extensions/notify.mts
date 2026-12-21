// The notify providers of approved extensions that the user config's notify.providers names: each gets every notice through its send
// subcommand, with { "title": "CedarLoom", "body": <the notice> } as its one JSON argument (providers/notify/extension.schema.json).
import { join } from 'node:path';
import { isNotifyProviders } from '../core/config.mts';
import { stateFolder } from '../core/state.mts';
import type { NotifyProvider } from '../providers/notify/contract.mts';
import { userNotify } from '../providers/notify/url.mts';
import { parseExtensionProvider } from './manifest.mts';
import { escapeLines, runExtensionProvider } from './run.mts';

const WHAT = 'extension notification';

export const extensionNotify: NotifyProvider = {
  name: 'extensions',
  send: async (text, userFile, log) => {
    const names = userNotify(userFile, 'providers', WHAT, log);
    if (names === undefined) return;
    if (!isNotifyProviders(names)) { log(`${WHAT} not sent: notify.providers is no list of <extension id>/<provider>, as the config needs`, 'warn'); return; }
    const store = join(stateFolder(process.env), 'extensions');
    for (const name of names) {
      const { id, provider } = parseExtensionProvider(name)!;
      try {
        const res = await runExtensionProvider(store, id, provider, 'notify', ['send', JSON.stringify({ title: 'CedarLoom', body: text })]);
        // The schema holds: { "sent": true } or { "sent": false, "reason" }.
        if ('output' in res && res.output['sent'] === false) log(`${name} notification not sent: ${escapeLines(String(res.output['reason'])).replaceAll('\n', '; ')}`, 'warn');
      } catch (e) {
        log(`${name} notification not sent: ${escapeLines((e as Error).message).replaceAll('\n', '; ')}`, 'warn');
      }
    }
  },
};
