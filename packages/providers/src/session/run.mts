// The command of a user config's session provider (docs/providers/session.md#choose-a-provider), for the watcher.
// Usage: node run.mts <provider> <subcommand> [arguments]: runs the provider with its stdout, stderr and exit status.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseExtensionProvider } from '@cedarloom/contracts/names';
import { escaped } from '@cedarloom/shared/child';
import { PROVIDERS } from '@cedarloom/contracts/session';

const SELF = fileURLToPath(import.meta.url);
// Runs an extension's provider: it verifies the extension, scrubs its environment, limits it and checks its answers.
const BRIDGE = fileURLToPath(new URL('../../../extensions/src/session.mts', import.meta.url));
// The Orca provider, a child process as well: this package never imports its package.
const ORCA = fileURLToPath(new URL('../../../session-orca/src/orca.mts', import.meta.url));

// The program and its leading arguments: a name of PROVIDERS runs its provider here; an extension provider (<id>/<provider>)
// runs through this script, which starts packages/extensions/src/session.mts as a child process: this layer never imports the extensions layer.
export function command(provider: string): [string, string[]] {
  if (PROVIDERS.includes(provider)) return [process.execPath, [provider === 'orca' ? ORCA : fileURLToPath(new URL(`${provider}.mts`, import.meta.url))]];
  if (parseExtensionProvider(provider)) return [process.execPath, [SELF, provider]];
  throw new Error(`the session provider ${escaped(provider)} is none of ${PROVIDERS.join(', ')} and no <extension id>/<provider>`);
}

// The watcher imports command; only the command line runs the provider.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SELF); } catch { return false; } };
if (isMain()) {
  const [provider, ...args] = process.argv.slice(2);
  try {
    if (!provider || !args.length) throw new Error('usage: node run.mts <provider> <subcommand> [arguments]');
    const [file, lead] = command(provider);
    const run = spawnSync(file, [...(PROVIDERS.includes(provider) ? lead : [BRIDGE, provider]), ...args], { stdio: 'inherit', windowsHide: true });
    if (run.error) throw run.error;
    process.exitCode = run.status ?? 2;
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n`);
    process.exitCode = 2;
  }
}
