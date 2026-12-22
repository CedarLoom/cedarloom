// The model servers of approved extensions that the user config's modelServers names (docs/providers/models.md#extension-model-servers),
// run as a command of their own so the watcher reaches them with a synchronous child process: runs the up, status or down subcommand of
// <extension id>/<provider> through runExtensionProvider, which checks the input and the answer against core's schema
// (packages/providers/src/model/extension.schema.json), and prints the answer. A failure prints its reason on stderr and exits 1.
// Usage: node model.mts up <extension id>/<provider> <model> | status <extension id>/<provider> | down <extension id>/<provider>
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { help } from '@cedarloom/shared/help';
import { stateFolder } from '@cedarloom/shared/state';
import { parseExtensionProvider } from '@cedarloom/contracts/names';
import { escapeLines, runExtensionProvider } from './run.mts';

const USAGE = 'usage: node model.mts up <extension id>/<provider> <model> | status <extension id>/<provider> | down <extension id>/<provider>';
// up and status answer within the extension default; a down that stops a GPU machine may take longer.
export const DOWN_MS = 90_000;

const SELF = fileURLToPath(import.meta.url);
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SELF); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  const [sub, name = '', ...rest] = process.argv.slice(2);
  const ref = parseExtensionProvider(name);
  if (!ref || !(sub === 'up' ? rest.length === 1 : (sub === 'status' || sub === 'down') && rest.length === 0)) {
    console.error(USAGE);
    process.exit(2);
  }
  const args = sub === 'up' ? ['up', JSON.stringify({ model: rest[0] })] : [sub!];
  try {
    const res = await runExtensionProvider(join(stateFolder(process.env), 'extensions'), ref.id, ref.provider, 'model', args, sub === 'down' ? { timeoutMs: DOWN_MS } : {});
    // Only a session provider's start and continue refuse with exit 3.
    if (!('output' in res)) throw new Error(`${name} ${sub} refused`);
    console.log(JSON.stringify(res.output));
  } catch (e) {
    console.error(escapeLines((e as Error).message).replaceAll('\n', '; '));
    process.exit(1);
  }
}
