// The command of a user config's session provider (docs/providers/session.md#choose-a-provider), for the watcher.
// Usage: node run.mts <provider> <subcommand> [arguments]: runs the provider with its stdout, stderr and exit status.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateFolder } from '../../core/state.mts';
import { parseExtensionProvider } from '../../extensions/manifest.mts';
import { escapeLines, runExtensionProvider, safeJson } from '../../extensions/run.mts';
import { escaped } from '../../core/policy.mts';
import { parseCapabilities, PROVIDERS } from './contract.mts';

const SELF = fileURLToPath(import.meta.url);


// The program and its leading arguments: a name of PROVIDERS runs its provider here; an extension provider (<id>/<provider>)
// runs through this script so extension verification, scrubbed env, limits and schema validation always apply.
export function command(provider: string): [string, string[]] {
  if (PROVIDERS.includes(provider)) return [process.execPath, [fileURLToPath(new URL(`${provider}.mts`, import.meta.url))]];
  if (parseExtensionProvider(provider)) return [process.execPath, [SELF, provider]];
  throw new Error(`the session provider ${escaped(provider)} is none of ${PROVIDERS.join(', ')} and no <extension id>/<provider>`);
}

// The watcher imports command; only the command line runs the provider.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(SELF); } catch { return false; } };
async function runMain(): Promise<number> {
  const [provider, ...args] = process.argv.slice(2);
  try {
    if (!provider || !args.length) throw new Error('usage: node run.mts <provider> <subcommand> [arguments]');
    if (PROVIDERS.includes(provider)) {
      const [file, lead] = command(provider);
      const run = spawnSync(file, [...lead, ...args], { stdio: 'inherit', windowsHide: true });
      if (run.error) throw run.error;
      return run.status ?? 2;
    }
    const ext = parseExtensionProvider(provider);
    if (!ext) throw new Error(`the session provider ${escaped(provider)} is none of ${PROVIDERS.join(', ')} and no <extension id>/<provider>`);
    const store = join(stateFolder(process.env), 'extensions');
    const res = await runExtensionProvider(store, ext.id, ext.provider, 'session', args);
    if (res.status === 3) {
      process.stderr.write(`${res.stderr}\n`);
      return 3;
    }
    const output = res.status === 0 && args[0] === 'capabilities' ? parseCapabilities(res.output) : res.output;
    process.stdout.write(`${safeJson(output)}\n`);
    return res.status;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    process.stderr.write(`${escapeLines(msg)}\n`);
    return 2;
  }
}

if (isMain()) {
  process.exitCode = await runMain();
}
