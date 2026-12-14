// The command of a user config's session provider (docs/providers/session.md#choose-a-provider), for the watcher.
// Usage: node run.mts <provider> <subcommand> [arguments]: runs the provider with its stdout, stderr and exit status.
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

// The providers that ship in this folder, each as <name>.mts.
export const PROVIDERS = ['plain', 'terminal', 'orca'];

// The program and its leading arguments: a name of PROVIDERS runs its provider here, a .mts, .mjs or .js path runs with this Node.js,
// any other path as an executable. Throws when there is nothing to run.
export function command(provider: string): [string, string[]] {
  if (PROVIDERS.includes(provider)) return [process.execPath, [fileURLToPath(new URL(`${provider}.mts`, import.meta.url))]];
  if (!isAbsolute(provider)) throw new Error(`the session provider ${provider} is none of ${PROVIDERS.join(', ')} and no absolute path`);
  // The loader checks only that a path is absolute: the file may come and go.
  if (!existsSync(provider)) throw new Error(`the session provider ${provider} is no file: set session in the user config to the provider's current path`);
  return /\.(mts|mjs|js)$/.test(provider) ? [process.execPath, [provider]] : [provider, []];
}

// The watcher imports command; only the command line runs the provider.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  const [provider, ...args] = process.argv.slice(2);
  try {
    if (!provider) throw new Error('usage: node run.mts <provider> <subcommand> [arguments]');
    const [file, lead] = command(provider);
    const run = spawnSync(file, [...lead, ...args], { stdio: 'inherit' });
    if (run.error) throw run.error;
    process.exit(run.status ?? 2);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(2);
  }
}
