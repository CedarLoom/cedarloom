// The command of a user config's session provider (docs/providers/session.md#choose-a-provider), for the watcher.
// Usage: node run.mts <provider> <subcommand> [arguments]: runs the provider with its stdout, stderr and exit status.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stateFolder } from '../../core/state.mts';
import { parseExtensionProvider } from '../../extensions/manifest.mts';
import { escapeLines, runExtensionProvider, safeJson } from '../../extensions/run.mts';
import { escaped } from '../../watcher/policy.mts';

// The providers that ship in this folder, each as <name>.mts.
export const PROVIDERS = ['plain', 'terminal', 'orca'];

// The capability flags a session provider's `capabilities --agent <agent>` prints, each true or false; an optional one it leaves out is
// false.
export const CAPABILITY_KEYS = ['permissionMode', 'plugins', 'worktreesBesideClone', 'terminalCommand', 'needsYou', 'limit', 'link', 'account'] as const;
// read: start takes --read <folder>, each a folder of earlier flow steps' outputs the worker may read and never write.
const OPTIONAL_CAPABILITY_KEYS = ['worktree', 'read'] as const;
export type Capabilities = Record<(typeof CAPABILITY_KEYS)[number], boolean> & Partial<Record<(typeof OPTIONAL_CAPABILITY_KEYS)[number], boolean>>;

// A worker's own session link in a provider's status: the tool's session id and a shell command that shows it.
export type SessionLink = { id: string; open: string };

const SELF = fileURLToPath(import.meta.url);

// Parses a provider's capabilities JSON object; throws if a key is missing, but an optional one, or not a boolean.
export function parseCapabilities(raw: unknown): Capabilities {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('capabilities printed no JSON object');
  const obj = raw as Record<string, unknown>;
  for (const key of [...CAPABILITY_KEYS, ...OPTIONAL_CAPABILITY_KEYS]) {
    if (typeof obj[key] !== 'boolean' && !(obj[key] === undefined && (OPTIONAL_CAPABILITY_KEYS as readonly string[]).includes(key))) throw new Error(`capabilities: ${key} must be true or false`);
  }
  return Object.fromEntries([...CAPABILITY_KEYS, ...OPTIONAL_CAPABILITY_KEYS].map((key) => [key, obj[key] === true])) as Capabilities;
}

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
