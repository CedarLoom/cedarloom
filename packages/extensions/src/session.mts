// The session providers of approved extensions (docs/providers/session.md#other-providers), run as a command of their own so
// packages/providers/src/session/run.mts reaches them as a child process, never by import: runs one subcommand of <extension id>/<provider> with its
// arguments through runExtensionProvider, which checks the answer against core's schema (packages/providers/src/session/extension.schema.json), and
// prints it. It exits 1 with the answer of a cleanup that refuses, 3 with the reason on stderr where a start or continue refuses, and
// 2 with the reason on stderr where the provider fails.
// Usage: node session.mts <extension id>/<provider> <subcommand> [arguments]
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { printableJson } from '@cedarloom/shared/child';
import { help } from '@cedarloom/shared/help';
import { stateFolder } from '@cedarloom/shared/state';
import { parseCapabilities } from '@cedarloom/contracts/session';
import { parseExtensionProvider } from '@cedarloom/contracts/names';
import { escapeLines, runExtensionProvider } from './run.mts';

const USAGE = 'usage: node session.mts <extension id>/<provider> <subcommand> [arguments]';

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
// The first argument alone may ask for help: those after it are the provider's.
if (isMain() && !help(import.meta.url, process.argv.slice(2, 3))) {
  const [name = '', ...args] = process.argv.slice(2);
  const ref = parseExtensionProvider(name);
  if (!ref || !args.length) {
    console.error(USAGE);
    process.exit(2);
  }
  try {
    const res = await runExtensionProvider(join(stateFolder(process.env), 'extensions'), ref.id, ref.provider, 'session', args);
    if (res.status === 3) process.stderr.write(`${res.stderr}\n`);
    else process.stdout.write(`${printableJson(res.status === 0 && args[0] === 'capabilities' ? parseCapabilities(res.output) : res.output)}\n`);
    process.exitCode = res.status;
  } catch (e) {
    process.stderr.write(`${escapeLines(e instanceof Error ? e.message : String(e))}\n`);
    process.exitCode = 2;
  }
}
