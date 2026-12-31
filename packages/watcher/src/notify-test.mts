// CLI backend for `cedarloom notify test`: sends one test notice to every place notifications go (the desktop, notify.ntfy, each
// chat of notify.chat, notify.command and notify.providers of the user config) and prints for each whether it was sent, and why not.
// Usage: node notify-test.mts [--json]; --json prints {places: [{to, failed}]}, failed null where it was sent.
// Exit 0 all sent, 1 one failed, none is set up or the user config is no JSON.
import { readFileSync } from 'node:fs';
import { userFile } from '@cedarloom/config/files';
import { notice } from '@cedarloom/contracts/notify';
import { extensionNotify } from '@cedarloom/extensions/notify';
import { notify } from '@cedarloom/providers/notify/registry';
import { help } from '@cedarloom/shared/help';
import { chatNotify } from './chat.mts';

if (!help(import.meta.url, process.argv.slice(2))) {
  const file = userFile(process.env);
  // The providers send nothing from a file they cannot read, so a test says it first; not the error's text, which quotes the file.
  try { JSON.parse(readFileSync(file, 'utf8')); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') { console.error(`${file} was not read as JSON`); process.exit(1); }
  }
  // Each failure is printed with its place below.
  const sent = await notify(notice('test', 'CedarLoom test notice'), file, () => {}, extensionNotify, chatNotify);
  if (process.argv.includes('--json')) console.log(JSON.stringify({ places: sent.map(({ to, failed }) => ({ to, failed })) }));
  else {
    for (const { to, failed } of sent) console.log(failed === null ? `${to}: sent` : `${to}: not sent: ${failed}`);
    if (!sent.length) console.log('no place is set up: notify in the user config, or a desktop notifier');
  }
  process.exitCode = sent.length && sent.every((s) => s.failed === null) ? 0 : 1;
}
